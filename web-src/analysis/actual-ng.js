import { escapeHtml, normalizePath, numberText, positionNames } from "../shared/format.js";
import { IMG_RE, NG_POSITION_PREFIX, NG_ROOT_KEY } from "../app/config.js";
import { clearHandles, deleteHandle, loadHandles, saveAnalysisSnapshot, saveHandle } from "../platform/storage.js";
import { state } from "../app/state.js";
import { rebuildModel } from "./model.js";
import { renderSettings } from "../settings/page.js";
import { showToast } from "../app/shell.js";
import { pickFile, refreshAgentDashboard } from "./jobs.js";
import { appendSimulationLog } from "../simulation/status.js";
import { isExcludedFolder } from "../settings/exclusions.js";
import { normalizePosition } from "../settings/positions.js";
import { analysisRowKey, extractCellId, resultKey } from "./values.js";
import { dashboardDateForRow } from "../dashboard/overview.js";
import { parseTableFile } from "./input.js";
import { bindPageControls } from "../app/bindings.js";
import { neurocleStatus } from "../neurocle/runtime.js";
  function ngSourcePosition(key) {
    return positionNames().find(position => key === `${NG_POSITION_PREFIX}${position}` || key.startsWith(`${NG_POSITION_PREFIX}${position}:`)) || '';
  }

  function isNgFolderEntry(entry) {
    return !entry.key.endsWith(':exclusion-parent') && (entry.key === NG_ROOT_KEY || entry.key.startsWith(`${NG_ROOT_KEY}:`) || entry.key.startsWith(NG_POSITION_PREFIX));
  }

  async function refreshNgSourceList(entries = null) {
    const saved = entries || await loadHandles();
    state.ngSources = saved.filter(isNgFolderEntry).map(entry => ({key:entry.key,name:entry.handle?.name || entry.name || 'NG',position:ngSourcePosition(entry.key)}));
    state.ngRootName = state.ngSources.filter(source => !source.position).map(source => source.name).join(' / ');
    positionNames().forEach(position => {
      const names = state.ngSources.filter(source => !source.position || source.position === position).map(source => source.name);
      const csvNames = state.ngImages.filter(image => image.position === position && image.csvOnly).map(image => image.sourceFileName).filter(Boolean);
      state.ngFolderNames[position] = [...new Set([...names,...csvNames])].join(' / ');
    });
  }

  function ngSourceListHtml(position = '') {
    return `<div class="vq4816-ng-sources">${(state.ngSources || []).filter(source => source.position === position).map(source => `<span class="vq4816-ng-source"><span title="${escapeHtml(source.name)}">${escapeHtml(source.name)}</span><button type="button" data-vq-action="remove-ng-source" data-ng-source="${escapeHtml(source.key)}" title="이 폴더 등록만 해제합니다. 원본 폴더와 이미지는 삭제하지 않습니다." aria-label="${escapeHtml(source.name)} 폴더 등록 해제" ${state.loading || state.simulationStartPending || state.simulationProgress?.running ? 'disabled' : ''}>×</button></span>`).join('')}</div>`;
  }

  async function removeNgSource(key) {
    if (!key || state.loading || state.simulationStartPending || state.simulationProgress?.running) return;
    await deleteHandle(key);
    state.ngImages = state.ngImages.filter(image => image.rootHandleKey !== key);
    await refreshNgSourceList();
    rebuildModel();
    await saveAnalysisSnapshot();
    renderSettings();
    showToast('선택한 NG 폴더 등록을 해제했습니다. 원본 파일은 유지됩니다.');
  }

  async function refreshActualNgFolders(requestPermission = true, updateModel = true) {
    const entries = (await loadHandles()).filter(isNgFolderEntry);
    if (!entries.length) return;
    const keys = new Set(entries.map(entry => entry.key));
    const images = [], warnings = [];
    // Stage every root before replacing the index. A denied/missing root must not silently remove NG labels.
    for (const entry of entries) {
      const position = ngSourcePosition(entry.key);
      const scanned = position
        ? await scanNgDirectoryForPosition(entry.handle, position, requestPermission, false)
        : await scanNgDirectory(entry.handle, requestPermission, entry.key, false);
      for (const image of scanned.images) {
        if (position) { image.rootHandleKey = entry.key; image.key = `${entry.key}|${image.key}`; }
        images.push(image);
      }
      warnings.push(...scanned.warnings);
    }
    state.ngImages = state.ngImages.filter(image => !keys.has(image.rootHandleKey)).concat(images);
    state.ngWarnings = warnings;
    await refreshNgSourceList();
    if (updateModel) {
      if (state.remoteAnalysis) await refreshAgentDashboard();
      else rebuildModel(false);
    }
    await saveAnalysisSnapshot();
    appendSimulationLog({level:'INFO',message:`실제 NG 폴더 재조회 완료 · ${entries.length}개 폴더 · ${numberText(images.length)}개 이미지`});
  }

  async function chooseNgFolder(append = false) {
    if (state.loading) return;
    try {
      state.loading = 'ng'; renderSettings();
      if (window.showDirectoryPicker) {
        let handle;
        try { handle = await window.showDirectoryPicker({ mode: 'read' }); }
        catch (error) { if (error.name === 'AbortError') return; throw error; }
        const saved = await loadHandles();
        const roots = saved.filter(entry => (entry.key === NG_ROOT_KEY || entry.key.startsWith(`${NG_ROOT_KEY}:`)) && !entry.key.endsWith(':exclusion-parent'));
        const existing = [];
        for (const entry of roots) {
          if (entry.handle?.isSameEntry && await entry.handle.isSameEntry(handle)) existing.push(entry.key);
        }
        const rootKey = existing[0] || `${NG_ROOT_KEY}:${crypto.randomUUID()}`;
        const scanned = await scanNgDirectory(handle, true, rootKey);
        await saveHandle(rootKey, handle);
        state.ngImages = (append ? state.ngImages.filter(image => !existing.includes(image.rootHandleKey)) : []).concat(scanned.images);
        state.ngRootName = append ? [state.ngRootName, scanned.rootName].filter(Boolean).join(' / ') : scanned.rootName;
        state.ngWarnings = (append ? state.ngWarnings : []).concat(scanned.warnings);
        if (!append) state.ngFolderNames = {};
        positionNames().forEach(position => {
          if (scanned.images.some(image => image.position === position)) state.ngFolderNames[position] = [append ? state.ngFolderNames[position] : '', `${scanned.rootName} / ${position}`].filter(Boolean).join(' / ');
        });
        if (!append) {
          for (const entry of saved) {
            if ((entry.key === NG_ROOT_KEY || entry.key.startsWith(`${NG_ROOT_KEY}:`) || entry.key.startsWith(NG_POSITION_PREFIX)) && entry.key !== rootKey && entry.key !== `${rootKey}:exclusion-parent`) await deleteHandle(entry.key);
          }
        }
      } else {
        const files = await pickFile('image/*', true);
        const scanned = scanNgFiles(files);
        const batchKey = crypto.randomUUID();
        scanned.images.forEach(image=>{image.key=`${batchKey}|${image.key}`;});
        state.ngRootName = scanned.rootName; state.ngImages = (append ? state.ngImages : []).concat(scanned.images); state.ngWarnings = [...(append ? state.ngWarnings : []), ...scanned.warnings, '새로고침 후 NG 폴더를 다시 선택해야 할 수 있습니다.'];
        state.ngFolderNames = {};
        positionNames().forEach(position => {
          if (scanned.images.some(image => image.position === position)) state.ngFolderNames[position] = `${scanned.rootName} / ${position}`;
        });
      }
      await refreshNgSourceList();
      rebuildModel();
      showToast(`실제 NG 이미지 ${numberText(state.ngImages.length)}개를 불러왔습니다.`);
    } catch (error) {
      if (error.name !== 'AbortError') { console.error(error); showToast(`NG 폴더를 읽지 못했습니다: ${error.message || error}`, true); }
    } finally { state.loading = ''; renderSettings(); }
  }

  async function scanNgDirectory(rootHandle, requestPermission = true, rootKey = NG_ROOT_KEY, filterLoadedResults = true) {
    if (rootHandle.queryPermission) {
      let permission = await rootHandle.queryPermission({ mode: 'read' });
      if (permission !== 'granted' && requestPermission && rootHandle.requestPermission) permission = await rootHandle.requestPermission({ mode: 'read' });
      if (permission !== 'granted') throw new Error('실제 NG 폴더 접근 권한이 없습니다.');
    }
    const images = [], warnings = [];
    // Index matching Cell IDs without reading image bytes; retain every date and image.
    // 실제 NG 원본을 미리 getFile()로 읽지 않아 대용량 루트의 메모리/지연을 크게 줄인다.
    const pendingTargets = filterLoadedResults ? actualNgTargetKeys() : new Set();
    const limitToLoadedResults = filterLoadedResults && pendingTargets.size > 0;
    let invalidCell = 0, unknownPosition = 0;
    async function walk(directory, parts) {
      if(isExcludedFolder(directory.name)) return;
      for await (const [name, handle] of directory.entries()) {
        const next = [...parts, name];
        if (handle.kind === 'directory') {
          if (isExcludedFolder(name)) continue;
          await walk(handle, next);
        }
        else if (handle.kind === 'file' && IMG_RE.test(name)) {
          const matches=[...new Set(next.map(normalizePosition).filter(Boolean))];
          if(matches.length>1)throw new Error(`포지션 매칭 충돌: ${next.join('/')} → ${matches.join(', ')}`);
          const position = matches[0];
          if (!position) { unknownPosition += 1; continue; }
          const cellId = extractCellId(name) || extractCellId(next.join('/'));
          if (!cellId) { invalidCell += 1; continue; }
          const targetKey = resultKey(position, cellId);
          if (limitToLoadedResults && !pendingTargets.has(targetKey)) continue;
          const relativePath = normalizePath(next.join('/'));
          images.push({ key: `${position}|${cellId}|${relativePath.toLowerCase()}`, position, cellId, fileHandle:handle, relativePath });
        }
      }
    }
    await walk(rootHandle, [rootHandle.name || '']);
    if (invalidCell) warnings.push(`Cell ID 추출 실패 이미지 ${numberText(invalidCell)}개 제외`);
    if (unknownPosition) warnings.push(`Position 폴더 밖 이미지 ${numberText(unknownPosition)}개 제외`);
    if (limitToLoadedResults) warnings.push(`불러온 결과 CSV에 있는 Cell ID만 빠르게 색인했습니다 (${numberText(images.length)}개).`);
    if (!images.length) warnings.push('분석 가능한 실제 NG 이미지가 없습니다.');
    images.forEach((image) => { image.actualNg = true; image.rootHandleKey = rootKey; image.key = `${rootKey}|${image.key}`; });
    return { rootName: rootHandle.name || 'NG Images', images, warnings };
  }


  async function scanNgDirectoryForPosition(rootHandle, position, requestPermission = true, filterLoadedResults = true) {
    if (!position) throw new Error('Position이 없습니다.');
    if (rootHandle.queryPermission) {
      let permission = await rootHandle.queryPermission({ mode:'read' });
      if (permission !== 'granted' && requestPermission && rootHandle.requestPermission) permission = await rootHandle.requestPermission({ mode:'read' });
      if (permission !== 'granted') throw new Error('실제 NG 폴더 접근 권한이 없습니다.');
    }
    const images = [], warnings = [];
    const pendingTargets = filterLoadedResults ? actualNgTargetKeys(position) : new Set();
    const limitToLoadedResults = filterLoadedResults && pendingTargets.size > 0;
    let invalidCell = 0;
    async function walk(directory, parts) {
      if(isExcludedFolder(directory.name)) return;
      for await (const [name, handle] of directory.entries()) {
        const next = [...parts, name];
        if (handle.kind === 'directory') {
          if (isExcludedFolder(name)) continue;
          await walk(handle, next);
        }
        else if (handle.kind === 'file' && IMG_RE.test(name)) {
          const cellId = extractCellId(name) || extractCellId(next.join('/'));
          if (!cellId) { invalidCell += 1; continue; }
          const targetKey = resultKey(position, cellId);
          if (limitToLoadedResults && !pendingTargets.has(targetKey)) continue;
          const relativePath = normalizePath(next.join('/'));
          images.push({ key:`${position}|${cellId}|${relativePath.toLowerCase()}`, position, cellId, fileHandle:handle, relativePath });
        }
      }
    }
    await walk(rootHandle, [rootHandle.name || '']);
    if (invalidCell) warnings.push(`Cell ID 추출 실패 이미지 ${numberText(invalidCell)}개 제외`);
    if (limitToLoadedResults) warnings.push(`불러온 결과 CSV에 있는 Cell ID만 빠르게 색인했습니다 (${numberText(images.length)}개).`);
    if (!images.length) warnings.push('분석 가능한 실제 NG 이미지가 없습니다.');
    images.forEach((image) => { image.actualNg = true; image.rootHandleKey = `${NG_POSITION_PREFIX}${position}`; });
    return { rootName:rootHandle.name || position, images, warnings };
  }

  function actualNgTargetKeys(position = '') {
    const targets = new Set();
    Object.entries(state.resultInputs || {}).forEach(([name, input]) => {
      if (position && name !== position) return;
      (input?.rows || []).forEach((row) => {
        const cellId = String(row?.cellId || '').trim().toUpperCase();
        const rowPosition = normalizePosition(row?.position) || name;
        if (cellId && rowPosition) targets.add(resultKey(rowPosition, cellId));
      });
    });
    return targets;
  }

  function csvNgImagesForRows(images, rows) {
    const targets = new Map(images.filter(image=>image.csvOnly).map(image=>[resultKey(image.position,image.cellId),image]));
    if (!targets.size) return images;
    const expanded = new Map();
    const matched = new Set();
    rows.forEach(row=>{
      const target = targets.get(resultKey(row.position,row.cellId));
      if (!target) return;
      matched.add(resultKey(row.position,row.cellId));
      const key=analysisRowKey(row);
      expanded.set(key,{...target,key:`csv:${key}`,captureTimestamp:dashboardDateForRow(row)});
    });
    return images.filter(image=>!image.csvOnly || !matched.has(resultKey(image.position,image.cellId))).concat([...expanded.values()]);
  }
  async function importNgCellCsv(file, position) {
    const table = await parseTableFile(file);
    const column = (table[0] || []).findIndex(value=>String(value).trim().replace(/^\uFEFF/,'').toLowerCase()==='cell id');
    if (column < 0) throw new Error('첫 행에 Cell ID 열이 필요합니다.');
    const ids = [...new Set(table.slice(1).map(row=>String(row[column] ?? '').trim()).filter(Boolean))];
    if (!ids.length) throw new Error('Cell ID 데이터가 없습니다.');
    const images = ids.map(cellId=>({key:`csv:${position}|${cellId}`,position,cellId,csvOnly:true,actualNg:true,sourceFileName:file.name}));
    state.ngImages = [...new Map([...state.ngImages,...images].map(image=>[image.key,image])).values()];
    state.ngFolderNames[position]=[state.ngFolderNames[position],file.name].filter(Boolean).join(' / ');
    rebuildModel();
    await saveAnalysisSnapshot();
    return ids.length;
  }
  async function chooseNgCellCsv(position) {
    if (!position || state.loading) return;
    try {
      const file=await pickFile('.csv'); if (!file) return;
      const count=await importNgCellCsv(file,position);
      showToast(`${position}: 실제 NG Cell ID ${numberText(count)}개를 추가했습니다.`);
    } catch(error) { if(error.name!=='AbortError') showToast(error.message || String(error),true); }
  }

  async function chooseNgPositionFolder(position) {
    if (!position || state.loading) return;
    try {
      state.loading = `ng:${position}`;
      renderSettings(); bindPageControls();
      let handle;
      if (window.showDirectoryPicker) {
        try { handle = await window.showDirectoryPicker({ mode:'read' }); }
        catch (error) { if (error.name === 'AbortError') return; throw error; }
        const saved = await loadHandles();
        const existing = [];
        for (const entry of saved.filter(entry=>!entry.key.endsWith(':exclusion-parent') && (entry.key===`${NG_POSITION_PREFIX}${position}` || entry.key.startsWith(`${NG_POSITION_PREFIX}${position}:`)))) {
          if (entry.handle?.isSameEntry && await entry.handle.isSameEntry(handle)) existing.push(entry.key);
        }
        const rootKey = existing[0] || `${NG_POSITION_PREFIX}${position}:${crypto.randomUUID()}`;
        const scanned = await scanNgDirectoryForPosition(handle, position, true);
        scanned.images.forEach(image=>{image.rootHandleKey=rootKey;image.key=`${rootKey}|${image.key}`;});
        state.ngImages = state.ngImages.filter(image=>!existing.includes(image.rootHandleKey)).concat(scanned.images);
        state.ngFolderNames[position] = [...new Set([state.ngFolderNames[position],scanned.rootName].filter(Boolean))].join(' / ');
        if (!state.ngRootName) state.ngRootName = 'Position별 개별 폴더';
        state.ngWarnings.push(...scanned.warnings.map(w=>`${position}: ${w}`));
        await saveHandle(rootKey, handle);
      } else {
        const files = await pickFile('image/*', true);
        const scanned = scanNgFilesForPosition(files, position);
        state.ngImages = [...new Map([...state.ngImages,...scanned.images].map(image=>[image.key,image])).values()];
        state.ngFolderNames[position] = [state.ngFolderNames[position],scanned.rootName].filter(Boolean).join(" / ");
        if (!state.ngRootName) state.ngRootName = 'Position별 개별 폴더';
        state.ngWarnings = state.ngWarnings.filter(w => !String(w).startsWith(`${position}:`)).concat(scanned.warnings.map(w => `${position}: ${w}`));
      }
      rebuildModel();
      await refreshNgSourceList();
      await saveAnalysisSnapshot();
      showToast(`${position} 실제 NG 이미지 ${numberText(state.ngImages.filter(x => x.position === position).length)}개를 불러왔습니다.`);
    } catch (error) {
      if (error.name !== 'AbortError') { console.error(error); showToast(`${position} NG 폴더를 읽지 못했습니다: ${error.message || error}`, true); }
    } finally {
      state.loading = '';
      renderSettings(); bindPageControls();
    }
  }

  async function removeNgPositionFolder(position) {
    if (!position) return;
    state.ngImages = state.ngImages.filter(image => image.position !== position);
    delete state.ngFolderNames[position];
    state.ngWarnings = state.ngWarnings.filter(w => !String(w).startsWith(`${position}:`));
    try { for (const entry of await loadHandles()) if (entry.key===`${NG_POSITION_PREFIX}${position}` || entry.key.startsWith(`${NG_POSITION_PREFIX}${position}:`)) await deleteHandle(entry.key); } catch (_) { }
    await refreshNgSourceList();
    rebuildModel();
    await saveAnalysisSnapshot();
    renderSettings(); bindPageControls();
  }

  function scanNgFilesForPosition(files, position) {
    const images = [], warnings = [];
    let invalidCell = 0;
    files.forEach(file => {
      const relativePath = normalizePath(file.webkitRelativePath || file.name);
      if (relativePath.split('/').slice(0,-1).some(isExcludedFolder)) return;
      const cellId = extractCellId(file.name) || extractCellId(relativePath);
      if (!cellId) { invalidCell += 1; return; }
      images.push({ key:`${position}|${cellId}|${relativePath.toLowerCase()}`, position, cellId, file, relativePath });
    });
    if (invalidCell) warnings.push(`Cell ID 추출 실패 이미지 ${numberText(invalidCell)}개 제외`);
    const firstPath = files[0]?.webkitRelativePath || '';
    return { rootName:firstPath.split('/')[0] || position, images, warnings };
  }

  function scanNgFiles(files) {
    const images = [], warnings = [];
    let invalidCell = 0, unknownPosition = 0;
    files.forEach((file) => {
      const relativePath = normalizePath(file.webkitRelativePath || file.name);
      if (relativePath.split('/').slice(0,-1).some(isExcludedFolder)) return;
      const matches = [...new Set(relativePath.split('/').map(normalizePosition).filter(Boolean))];
      if (matches.length > 1) throw new Error(`포지션 충돌: ${relativePath} (${matches.join(', ')})`);
      const position = matches[0];
      if (!position) { unknownPosition += 1; return; }
      const cellId = extractCellId(file.name) || extractCellId(relativePath);
      if (!cellId) { invalidCell += 1; return; }
      images.push({ key: `${position}|${cellId}|${relativePath.toLowerCase()}`, position, cellId, file, relativePath });
    });
    if (invalidCell) warnings.push(`Cell ID 추출 실패 이미지 ${numberText(invalidCell)}개 제외`);
    if (unknownPosition) warnings.push(`Position 폴더 밖 이미지 ${numberText(unknownPosition)}개 제외`);
    const firstPath = files[0]?.webkitRelativePath || '';
    return { rootName: firstPath.split('/')[0] || 'NG Images', images, warnings };
  }

  async function clearAnalysisInputs() {
    if(neurocleStatus?.busy)return showToast('뉴로클 작업 완료 후 분석을 초기화하세요.',true);
    if (!window.confirm('Position 결과 파일과 실제 NG 이미지 설정을 모두 초기화할까요?')) return;
    state.pendingResultImport=null;
    state.remoteAnalysis=null;
    state.resultInputs = {}; state.ngRootName = ''; state.ngImages = []; state.ngFolderNames = {}; state.ngWarnings = []; state.ngSources = []; state.restoreWarnings = [];
    try { await clearHandles(); } catch (error) { console.error(error); }
    state.dashboardDate = '';
    rebuildModel(); renderSettings();
  }

export {
  chooseNgCellCsv,
  chooseNgFolder,
  chooseNgPositionFolder,
  clearAnalysisInputs,
  csvNgImagesForRows,
  importNgCellCsv,
  ngSourceListHtml,
  refreshActualNgFolders,
  refreshNgSourceList,
  removeNgPositionFolder,
  removeNgSource,
  scanNgDirectoryForPosition
};
