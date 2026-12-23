import { normalizeHeader, normalizeHeaderKey, numberText } from "../shared/format.js";
import { extractCellId, normalizeResult, parseCsvScore } from "./values.js";
import { normalizePosition } from "../settings/positions.js";
import { strictCaptureTimestamp } from "../dashboard/overview.js";
  function parseCsv(text) {
    const rows = [];
    let row = [], cell = '', quoted = false, closed = false;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i], next = text[i + 1];
      if (char === '"') {
        if (quoted && next === '"') { cell += '"'; i += 1; }
        else if (quoted) { quoted = false; closed = true; }
        else {
          if (closed || cell.length) throw new Error('CSV 따옴표 형식이 잘못되었습니다.');
          quoted = true;
        }
      } else if (!quoted && char === ',') {
        row.push(cell); cell = ''; closed = false;
      } else if (!quoted && (char === '\n' || char === '\r')) {
        if (char === '\r' && next === '\n') i += 1;
        row.push(cell); cell = ''; closed = false;
        if (row.some((item) => String(item).trim())) rows.push(row);
        row = [];
      } else {
        if (closed) throw new Error('CSV 닫는 따옴표 뒤의 문자가 잘못되었습니다.');
        cell += char;
      }
    }
    if (quoted) throw new Error('CSV 따옴표가 닫히지 않았습니다.');
    row.push(cell);
    if (row.some((item) => String(item).trim())) rows.push(row);
    return rows;
  }

  function columnIndex(letters) {
    let value = 0;
    for (const char of letters.toUpperCase()) value = value * 26 + char.charCodeAt(0) - 64;
    return value - 1;
  }

  async function parseXlsx(file) {
    if (!window.JSZip) throw new Error('XLSX 모듈을 불러오지 못했습니다.');
    const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
    const workbookText = await zip.file('xl/workbook.xml')?.async('text');
    const relsText = await zip.file('xl/_rels/workbook.xml.rels')?.async('text');
    if (!workbookText || !relsText) throw new Error('XLSX workbook 정보를 읽을 수 없습니다.');
    const parser = new DOMParser();
    const workbookDoc = parser.parseFromString(workbookText, 'application/xml');
    const relsDoc = parser.parseFromString(relsText, 'application/xml');
    const firstSheet = workbookDoc.querySelector('sheet');
    const relId = firstSheet?.getAttribute('r:id') || firstSheet?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const relationship = Array.from(relsDoc.querySelectorAll('Relationship')).find((node) => node.getAttribute('Id') === relId);
    const target = relationship?.getAttribute('Target');
    if (!target) throw new Error('XLSX 첫 시트 경로를 찾지 못했습니다.');
    const shared = [];
    const sharedText = await zip.file('xl/sharedStrings.xml')?.async('text');
    if (sharedText) {
      const sharedDoc = parser.parseFromString(sharedText, 'application/xml');
      Array.from(sharedDoc.querySelectorAll('si')).forEach((node) => shared.push(Array.from(node.querySelectorAll('t')).map((part) => part.textContent || '').join('')));
    }
    let sheetPath = target.replace(/^\//, '');
    if (!sheetPath.startsWith('xl/')) sheetPath = `xl/${sheetPath.replace(/^\.\//, '')}`;
    const sheetText = await zip.file(sheetPath)?.async('text');
    if (!sheetText) throw new Error('XLSX 첫 시트를 읽지 못했습니다.');
    const sheetDoc = parser.parseFromString(sheetText, 'application/xml');
    const rows = [];
    Array.from(sheetDoc.querySelectorAll('sheetData > row')).forEach((rowNode) => {
      const output = [];
      Array.from(rowNode.children).filter((node) => node.localName === 'c').forEach((cellNode) => {
        const reference = cellNode.getAttribute('r') || 'A1';
        const letters = reference.match(/[A-Z]+/i)?.[0] || 'A';
        const index = columnIndex(letters);
        const type = cellNode.getAttribute('t') || '';
        const valueNode = Array.from(cellNode.children).find((node) => node.localName === 'v');
        const inlineNode = Array.from(cellNode.querySelectorAll('is t')).map((node) => node.textContent || '').join('');
        const raw = valueNode?.textContent ?? inlineNode;
        let value = raw;
        if (type === 's') value = shared[Number(raw)] ?? '';
        else if (type === 'b') value = raw === '1';
        else if (!['inlineStr', 'str'].includes(type) && raw !== '' && Number.isFinite(Number(raw))) value = Number(raw);
        while (output.length <= index) output.push('');
        output[index] = value;
      });
      if (output.some((item) => String(item ?? '').trim())) rows.push(output);
    });
    return rows;
  }

  async function parseTableFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (ext === 'xlsx') return parseXlsx(file);
    if (ext === 'csv') {
      const buffer = await file.arrayBuffer();
      let text = new TextDecoder('utf-8').decode(buffer);
      if (text.includes('\uFFFD')) {
        try { text = new TextDecoder('euc-kr').decode(buffer); } catch (_) { /* keep UTF-8 */ }
      }
      return parseCsv(text.replace(/^\uFEFF/, ''));
    }
    throw new Error('CSV 또는 XLSX 파일만 지원합니다.');
  }

  function csvFullPathValue(value) {
    const path = String(value ?? '').trim().replace(/^"|"$/g, '');
    // 드라이브 경로와 UNC만 FullPath로 인정한다. 일반적인 "Path" 열의 짧은 값은 오인하지 않는다.
    return /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path) ? path : '';
  }

  function findFullPathColumn(keys) {
    // The explicit inspection path wins even when a preview/image column appears first.
    for(const key of ['fullpath','sourceimagepath','sourcefilepath','filepath','imagepath']){
      const index=keys.indexOf(key);if(index>=0)return index;
    }
    return -1;
  }

  function findProcessedPathColumn(keys) {
    const aliases = new Set(['processedpath','greeninputpath','bluecroppath','croppath']);
    return keys.findIndex((key) => aliases.has(key));
  }

  async function parsePositionFile(file, selectedPosition, handle) {
    const table = await parseTableFile(file);
    const headerRow = table.findIndex((row) => row.some((value) => normalizeHeaderKey(value) === 'cellid') && row.some((value) => normalizeHeaderKey(value) === 'total_result'));
    if (headerRow < 0) throw new Error('Cell ID와 Total_result 열을 찾지 못했습니다.');
    const headers = table[headerRow].map(normalizeHeader);
    const keys = headers.map(normalizeHeaderKey);
    if (new Set(keys).size !== keys.length) throw new Error('CSV/XLSX 열 이름이 중복되었습니다.');
    const cellIndex = keys.indexOf('cellid');
    const positionIndex = keys.indexOf('position');
    const totalIndex = keys.indexOf('total_result');
    const fullPathIndex = findFullPathColumn(keys);
    const processedPathIndex = findProcessedPathColumn(keys);
    const timestampIndex = keys.findIndex(key => ['capturetimestamp','capture_timestamp','datetime','timestamp'].includes(key));
    const dateIndex = keys.findIndex(key => ['date','capturedate','capture_date'].includes(key));
    const timeIndex = keys.findIndex(key => ['time','capturetime','capture_time'].includes(key));
    const resultColumns = [];
    const scoreMap = new Map();
    const overlayMap = new Map();
    const neurocleCsv = keys.includes('neuroclerawjson');
    headers.forEach((header, index) => {
      const resultMatch = header.match(/^(.*?)_result$/i);
      if (resultMatch && normalizeHeaderKey(header) !== 'total_result') resultColumns.push({ tool: resultMatch[1].trim(), index });
      const scoreMatch = header.match(/^(.*?)_score$/i);
      if (scoreMatch) scoreMap.set(scoreMatch[1].trim().toLowerCase(), index);
      const overlayMatch = header.match(/^(.*?)_overlaypath$/i);
      if (overlayMatch) overlayMap.set(overlayMatch[1].trim().toLowerCase(), index);
    });
    const warnings = [];
    if (!resultColumns.length) warnings.push('Tool별 *_result 열이 없습니다.');
    let invalidCell = 0, mismatch = 0;
    const rows = [];
    table.slice(headerRow + 1).forEach((row, offset) => {
      if (!row.some((value) => String(value ?? '').trim())) return;
      if (/\.csv$/i.test(file.name) && row.length !== headers.length) throw new Error(`CSV ${headerRow + offset + 2}행의 열 수가 일치하지 않습니다.`);
      const cellId = extractCellId(row[cellIndex]);
      if (!cellId) { invalidCell += 1; return; }
      const inFilePosition = positionIndex >= 0 ? normalizePosition(row[positionIndex]) : null;
      if (inFilePosition && inFilePosition !== selectedPosition) mismatch += 1;
      const tools = {};
      resultColumns.forEach((column) => {
        const toolKey = column.tool.toLowerCase();
        const score = parseCsvScore(row[scoreMap.get(toolKey)]);
        const overlayPath = csvFullPathValue(row[overlayMap.get(toolKey)]);
        if (neurocleCsv && !String(row[column.index] ?? '').trim() && score === null && !overlayPath) return;
        tools[column.tool] = { tool: column.tool, result: normalizeResult(row[column.index]), score, ...(overlayPath ? { overlayPath } : {}) };
      });
      const dateValue = dateIndex >= 0 ? String(row[dateIndex] || '').trim() : '';
      const timeValue = timeIndex >= 0 ? String(row[timeIndex] || '').trim() : '';
      const captureTimestamp = strictCaptureTimestamp(timestampIndex >= 0 ? row[timestampIndex] : '') ||
        (fullPathIndex >= 0 && csvFullPathValue(row[fullPathIndex]) && !(keys.includes('inspectiondate') || /^\d{4}-\d{2}-\d{2}$/.test(dateValue)) ? '' :
          strictCaptureTimestamp(dateValue && timeValue ? dateValue + (dateValue.includes('-') ? 'T' : '_') + timeValue : dateValue));
      const metadata = {};
      for (const [field, column] of Object.entries({ workspaceType:'workspacetype', workspaceName:'workspacename', workspaceKey:'workspacekey' })) {
        const index = keys.indexOf(column);
        metadata[field] = index >= 0 ? String(row[index] ?? '') : '';
      }
      rows.push({ ...metadata, captureTimestamp, sourceFileName: file.name, sourceRowNumber: headerRow + offset + 2, fullPath: fullPathIndex >= 0 ? csvFullPathValue(row[fullPathIndex]) : '', processedPath: processedPathIndex >= 0 ? csvFullPathValue(row[processedPathIndex]) : '', cellId, position: selectedPosition, totalResult: normalizeResult(row[totalIndex]), tools });
    });
    if (invalidCell) warnings.push(`Cell ID 추출 실패 ${numberText(invalidCell)}행 제외`);
    if (mismatch) warnings.push(`Position 불일치 ${numberText(mismatch)}행을 ${selectedPosition}으로 처리`);
    if (!rows.length) warnings.push('분석 가능한 데이터가 없습니다.');
    return { position: selectedPosition, fileName: file.name, fileSize: file.size, rows, warnings, handle, updatedAt: Date.now() };
  }

export { csvFullPathValue, parsePositionFile, parseTableFile };
