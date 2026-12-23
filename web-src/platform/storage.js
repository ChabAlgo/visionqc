import { DB_NAME, DB_VERSION, RESULT_PREFIX, STORE_NAME } from "../app/config.js";
import { state } from "../app/state.js";
import { setPage, showToast } from "../app/shell.js";
import { refreshActualNgFolders, refreshNgSourceList } from "../analysis/actual-ng.js";
import { positionNames } from "../shared/format.js";
import { parsePositionFile } from "../analysis/input.js";
import { rebuildModel } from "../analysis/model.js";
  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB open failed.'));
      request.onblocked = () => reject(new Error('IndexedDB가 다른 탭에서 사용 중입니다.'));
    });
  }

  function requestPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed.'));
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted.'));
    });
  }

  async function saveHandle(key, handle) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ key, handle, name: handle?.name || '', updatedAt: Date.now() });
      await transactionDone(tx);
    } finally { db.close(); }
  }

  async function loadHandleByKey(key) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const value = await requestPromise(tx.objectStore(STORE_NAME).get(key));
      await transactionDone(tx);
      return value?.handle || null;
    } finally { db.close(); }
  }

  async function deleteHandle(key) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      await transactionDone(tx);
    } finally { db.close(); }
  }

  async function clearHandles() {
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      await transactionDone(tx);
    } finally { db.close(); }
  }

  async function loadHandles() {
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const values = await requestPromise(tx.objectStore(STORE_NAME).getAll());
      await transactionDone(tx);
      return values || [];
    } finally { db.close(); }
  }

  async function hasPermission(handle) {
    if (!handle?.queryPermission) return true;
    return (await handle.queryPermission({ mode: 'read' })) === 'granted';
  }

  const ANALYSIS_SNAPSHOT_KEY = 'analysis-snapshot-v1';
  let snapshotReady = false, snapshotTimer = null, snapshotWrites = Promise.resolve();
  function scheduleAnalysisSnapshot() {
    if (!snapshotReady || state.simulationLiveActive) return;
    clearTimeout(snapshotTimer);
    snapshotTimer = setTimeout(async () => { if (state.simulationLiveActive) return; try { await saveAnalysisSnapshot(); } catch (error) { showToast('분석 정보 보관 실패: ' + error.message, true); } }, 500);
  }
  function saveAnalysisSnapshot() {
    clearTimeout(snapshotTimer);
    const remote=state.remoteAnalysis;
    const reference=remote ? {analysisId:remote.analysisId,runId:remote.runId,inputs:remote.inputs,filePaths:remote.filePaths,excludedPositions:remote.excludedPositions,saved:!!remote.saved,live:!!remote.live} : null;
    const data = structuredClone({ remoteAnalysis:reference,pendingResultImport:state.pendingResultImport||null,resultInputs:state.resultInputs, ngImages:state.ngImages,
      ngRootName:state.ngRootName, ngFolderNames:state.ngFolderNames, ngWarnings:state.ngWarnings, ngSources:state.ngSources,
      thresholds:state.thresholds, dashboardDate:state.dashboardDate, dashboardPositions:state.dashboardPositions, page:state.page });
    const write = snapshotWrites.catch(()=>{}).then(()=>saveHandle(ANALYSIS_SNAPSHOT_KEY, data));
    snapshotWrites = write;
    return write;
  }

  async function restoreInputs() {
    try {
      const handles = await loadHandles();
      const snapshot = handles.find(item=>item.key===ANALYSIS_SNAPSHOT_KEY)?.handle;
      if (snapshot?.resultInputs && Array.isArray(snapshot.ngImages)) {
        Object.assign(state, snapshot);
        await refreshNgSourceList(handles);
        state.simulationLiveActive = false;
        if(state.remoteAnalysis){state.remoteAnalysis.needsRestore=true;if(state.remoteAnalysis.live)state.simulationLiveRunId=state.remoteAnalysis.runId;}
        return;
      }
      for (const position of positionNames()) {
        const saved = handles.find((item) => item.key === `${RESULT_PREFIX}${position}`);
        if (saved?.handle) {
          if (!(await hasPermission(saved.handle))) state.restoreWarnings.push(`${position}: 저장된 결과 파일 권한이 해제되어 다시 선택해야 합니다.`);
          else {
            try {
              const handles=Array.isArray(saved.handle)?saved.handle:[saved.handle];
              const parsed={position,fileName:'',fileSize:0,rows:[],warnings:[],handles,updatedAt:Date.now()};
              const names=[];
              for(const handle of handles){
                if(!(await hasPermission(handle)))throw new Error('저장된 결과 파일을 다시 선택하세요.');
                const file=await handle.getFile(),part=await parsePositionFile(file,position,handle);
                names.push(file.name);parsed.fileSize+=file.size;for(const row of part.rows)parsed.rows.push(row);parsed.warnings.push(...part.warnings);
              }
              parsed.fileName=names.join(', ');state.resultInputs[position]=parsed;
            } catch (error) { state.restoreWarnings.push(`${position}: ${error.message || '복원 실패'}`); }
          }
        }
      }

      try { await refreshActualNgFolders(false, false); }
      catch (error) { state.restoreWarnings.push(error.message || '실제 NG 폴더를 다시 선택하세요.'); }

    } catch (error) {
      console.error(error);
    } finally {
      snapshotReady = true;
      state.initialized = true;
      rebuildModel();
      setPage(state.page);
    }
  }

export {
  clearHandles,
  deleteHandle,
  loadHandleByKey,
  loadHandles,
  restoreInputs,
  saveAnalysisSnapshot,
  saveHandle,
  scheduleAnalysisSnapshot,
  snapshotReady
};
