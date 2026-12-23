import { sanitizeNamingProfile, state } from "../app/state.js";
import { escapeHtml, numberText } from "../shared/format.js";
import { showToast } from "../app/shell.js";
  function classificationCellId(fileName, profile = state.namingProfile) {
    const naming = sanitizeNamingProfile(profile);
    const stem = String(fileName || '').split(/[\\/]/).pop().replace(/\.[^.]*$/, '');
    const tokens = stem.split(naming.delimiter).map(s=>s.trim()).filter(Boolean);
    const rule = naming.cellId;
    const valid = token => token && token.length === rule.candidateLength && /^[\p{L}\p{N}]+$/u.test(token) && (!rule.requireLetter || /\p{L}/u.test(token));
    const candidates = rule.mode === 'token' ? [tokens[rule.tokenIndex-1]].filter(valid) : tokens.filter(valid);
    return candidates.length === 1 ? candidates[0].slice(0,rule.extractLength).toUpperCase() : '';
  }

  function classificationCellSheets(items, classes) {
    const groups = new Map(); let missing = 0;
    for (const item of items || []) {
      const labels = [...new Set(item.labels || [])].filter(Boolean);
      if (!labels.length) continue;
      const cell = classificationCellId(item.fileName);
      if (!cell) { missing++; continue; }
      for (const label of labels) {
        if (!groups.has(label)) groups.set(label, new Set());
        groups.get(label).add(cell);
      }
    }
    if (missing) throw new Error(`라벨링된 이미지 ${numberText(missing)}개의 Cell ID를 추출하지 못했습니다. 설정의 파일명 규칙을 확인하세요. 누락 방지를 위해 내보내기를 중단했습니다.`);
    const used = new Set();
    return [...groups].map(([label,ids]) => {
      const title = String((classes || []).find(c=>c.id===label)?.label || label);
      const base = title.replace(/[\\/?*\[\]:\x00-\x1f]/g,'_').replace(/^'+|'+$/g,'').slice(0,31) || 'Label';
      let name = base, suffix = 1;
      while (used.has(name.toLowerCase()) || name.toLowerCase()==='history') { const tail=`_${suffix++}`; name=base.slice(0,31-tail.length)+tail; }
      used.add(name.toLowerCase());
      return {name,ids:[...ids].sort()};
    });
  }

  async function buildClassificationWorkbook(sheets) {
    if (!window.JSZip) throw new Error('엑셀 저장 모듈을 불러오지 못했습니다.');
    const zip = new window.JSZip();
    const xml = value => escapeHtml(String(value)).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
    const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+sheets.map((s,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>');
    zip.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
    zip.file('xl/workbook.xml', `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${sheets.map((s,i)=>`<sheet name="${xml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`);
    zip.file('xl/_rels/workbook.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}</Relationships>`);
    sheets.forEach((sheet,i)=>{
      if (sheet.ids.length > 1048575) throw new Error('한 시트의 Cell ID 수가 엑셀 한도를 초과했습니다.');
      const rows = ['Cell ID',...sheet.ids].map((id,j)=>`<row r="${j+1}"><c r="A${j+1}" t="inlineStr"><is><t xml:space="preserve">${xml(id)}</t></is></c></row>`).join('');
      zip.file(`xl/worksheets/sheet${i+1}.xml`, `<worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="28" customWidth="1"/></cols><sheetData>${rows}</sheetData><autoFilter ref="A1:A${sheet.ids.length+1}"/></worksheet>`);
    });
    return zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }

  window.addEventListener('visionqc:label-cells-data', async event => {
    try {
      const sheets = classificationCellSheets(event.detail?.items,event.detail?.classes);
      if (!sheets.length) return showToast('라벨링된 이미지가 없습니다.',true);
      const blob = await buildClassificationWorkbook(sheets);
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href=url; link.download=`VisionQC_Label_Cell_ID_${new Date().toISOString().slice(0,10)}.xlsx`;
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),3000);
      showToast(`${sheets.length}개 라벨 시트로 Cell ID를 저장했습니다. 같은 라벨의 중복 Cell ID는 한 번만 기록합니다.`);
    } catch (error) { showToast(error.message,true); }
  });

export { buildClassificationWorkbook, classificationCellSheets };
