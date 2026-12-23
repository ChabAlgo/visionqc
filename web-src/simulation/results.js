import { simulationAnalysisRow } from "./run.js";
import { numberText } from "../shared/format.js";
import { state } from "../app/state.js";
import { appendRowsToLiveAnalysisAccumulator, applyAnalysisModel, liveAnalysisModel, rebuildModel } from "../analysis/model.js";
import { queueLiveUiRender } from "../analysis/controls.js";
import { updateSimulationStatusDom } from "./execution.js";
import { agentFetch } from "../platform/agent.js";
import { agentAnalysisOperation, refreshAgentDashboard, syncAgentActualNg, waitAnalysisOperation } from "../analysis/jobs.js";
import { appendSimulationLog } from "./status.js";
import { saveAnalysisSnapshot, scheduleAnalysisSnapshot } from "../platform/storage.js";
import { addNotification, showToast } from "../app/shell.js";
  function replaceSimulationAnalysisRecords(records, runId, expectedTotal = null, resultCsv = '') {
    const nextInputs = {};
    let accepted = 0;
    (Array.isArray(records) ? records : []).forEach((record) => {
      const row = simulationAnalysisRow(record, accepted + 1);
      if (!row) return;
      if (!nextInputs[row.position]) nextInputs[row.position] = { position:row.position, simulationRunId:String(runId || ''), resultCsv:String(resultCsv || ''), fileName:'LIVE Simulation', fileSize:0, rows:[], warnings:[], updatedAt:Date.now() };
      nextInputs[row.position].rows.push(row);
      accepted += 1;
    });
    if (expectedTotal !== null && expectedTotal !== undefined && Number.isFinite(Number(expectedTotal)) && accepted !== Number(expectedTotal))
      throw new Error(`완료 결과 변환 수가 맞지 않습니다. 저장 ${numberText(expectedTotal)}건 / 반영 ${numberText(accepted)}건`);
    state.dashboardDate = '';
    state.resultInputs = nextInputs;
    state.simulationLiveRows = accepted;
    state.simulationSyncedRunId = String(runId || '');
    state.simulationLiveAccumulator = null;
    rebuildModel(false);
    if (state.page === 'main' || state.page === 'analysis') queueLiveUiRender(true);
    updateSimulationStatusDom();
    return accepted;
  }

  function appendSimulationAnalysisRecords(records) {
    if(state.simulationAgent.analysisApiVersion>=1)return 0;
    let accepted = 0;
    const appendedRows = [];
    (Array.isArray(records) ? records : []).forEach((record) => {
      const row = simulationAnalysisRow(record, state.simulationLiveRows + 1);
      if (!row) return;
      if (!state.resultInputs[row.position]) state.resultInputs[row.position] = { position:row.position, fileName:'LIVE Simulation', fileSize:0, rows:[], warnings:[], updatedAt:Date.now() };
      state.resultInputs[row.position].rows.push(row);
      appendedRows.push(row);
      state.simulationLiveRows += 1;
      accepted += 1;
    });
    if (accepted) {
      if (state.simulationLiveActive && state.simulationLiveAccumulator) {
        appendRowsToLiveAnalysisAccumulator(state.simulationLiveAccumulator, appendedRows);
        applyAnalysisModel(liveAnalysisModel(state.simulationLiveAccumulator));
      } else rebuildModel(false);
      if (state.page === 'main' || state.page === 'analysis') queueLiveUiRender();
    }
    return accepted;
  }

  async function syncAgentSimulation(simulationState, final) {
    const runId=String(simulationState?.simulationRunId || state.simulationLiveRunId || '');
    if(simulationState?.mode==='blue'){if(final)state.simulationSyncedRunId=runId;return;}
    if(!runId || runId!==state.simulationLiveRunId || state.simulationSyncedRunId===runId)return;
    if(state.simulationDbLiveSyncPromise){
      await state.simulationDbLiveSyncPromise;
      if(final)return syncAgentSimulation(simulationState,true);
      return;
    }
    if(!final && Date.now()<(state.agentLiveNextAt||0))return;
    const observed=Number(simulationState?.processed);
    if(!final&&Number.isFinite(observed)&&state.agentLiveCompletedRunId===runId&&state.agentLiveCompletedProcessed>=observed&&state.remoteAnalysis?.runId===runId&&!state.remoteAnalysis.needsRestore&&!state.remoteAnalysis.error)return;
    const task=(async()=>{
      const current=state.remoteAnalysis;
      if(current?.refreshing)await current.refreshing;
      if(current?.scoresLoading)return;
      const started=await agentFetch(simulationState?.mode==='neurocle'?'/api/neurocle/analysis':'/api/simulation/analysis',{method:'POST',body:{runId},timeout:15000});
      if(!started?.ok)throw new Error(started?.error || '실시간 분석 연결 실패');
      const completed=await waitAnalysisOperation(started);
      if(runId!==state.simulationLiveRunId)return;
      if(!state.remoteAnalysis || state.remoteAnalysis.analysisId!==completed.analysisId){
        state.remoteAnalysis={analysisId:completed.analysisId,runId,inputs:{},filePaths:[],live:true,engine:simulationState?.mode};
        await syncAgentActualNg(completed.analysisId);
        const thresholds=Object.entries(state.thresholds).map(([key,value])=>{const split=key.indexOf('|');return {position:key.slice(0,split),tool:key.slice(split+1),value};});
        await agentAnalysisOperation('thresholds',{analysisId:completed.analysisId,thresholds});
      }
      await refreshAgentDashboard({actual:false,thresholds:false});
      if(state.remoteAnalysis?.error)throw new Error(state.remoteAnalysis.error);
      if(runId!==state.simulationLiveRunId)return;
      state.simulationLiveRows=Number(state.model.rawRowCount||0);
      if(Number.isFinite(observed)&&state.simulationLiveRows>=observed){state.agentLiveCompletedRunId=runId;state.agentLiveCompletedProcessed=observed;}
      for(const p of state.model.positionSummaries){
        state.resultInputs[p.position]={position:p.position,remote:true,rows:[],rowCount:p.rawRows ?? p.total,
          warnings:[],simulationRunId:runId,resultCsv:simulationState?.resultCsv||'',fileName:simulationState?.resultCsv?.split(/[\\/]/).pop()||'LIVE Simulation',updatedAt:Date.now()};
      }
      if(final){
        const expected=Number(simulationState?.processed);
        if(Number.isFinite(expected)&&expected!==state.simulationLiveRows)throw new Error(`처리 ${numberText(expected)}건 / 분석 ${numberText(state.simulationLiveRows)}건: 재동기화가 필요합니다.`);
        state.simulationSyncedRunId=runId;
        state.simulationLiveActive=false;
        appendSimulationLog({level:'INFO',message:`에이전트 완료 결과 검증 · ${numberText(state.simulationLiveRows)}건`});
      }
      if(final||!state.remoteAnalysis.snapshotSaved){await saveAnalysisSnapshot();state.remoteAnalysis.snapshotSaved=true;}else scheduleAnalysisSnapshot();updateSimulationStatusDom();
    })().catch(error=>{
      if(final)showToast(`완료 결과 확인 실패: ${error.message}`,true);
      else console.warn('VisionQC agent live analysis',error);
    }).finally(()=>{state.agentLiveNextAt=Date.now()+3000;if(state.simulationDbLiveSyncPromise===task)state.simulationDbLiveSyncPromise=null;});
    state.simulationDbLiveSyncPromise=task;return task;
  }

  async function syncSimulationLiveResults(simulationState) {
    if(state.simulationAgent.analysisApiVersion>=1)return syncAgentSimulation(simulationState,false);
    const runId = String(simulationState?.simulationRunId || state.simulationLiveRunId || '');
    if (!state.simulationDbLiveEnabled || !runId || state.simulationLiveRunId !== runId) return;
    if (state.simulationDbLiveSyncPromise) return state.simulationDbLiveSyncPromise;
    const task = (async () => {
      const records = [];
      let afterImageId = Number(state.simulationDbLiveAfterImageId || 0);
      while (true) {
        const page = await agentFetch('/api/simulation/results', { method:'POST', body:{ runId, afterImageId, pageSize:1000 }, timeout:15000 });
        if (!page?.ok) throw new Error(page?.error || '실시간 결과를 읽지 못했습니다.');
        const batch = Array.isArray(page.records) ? page.records : [];
        records.push(...batch);
        const nextImageId = Number(page.nextImageId || afterImageId);
        if (page.hasMore && (!batch.length || nextImageId <= afterImageId)) throw new Error('실시간 결과 페이지 순서가 올바르지 않습니다.');
        afterImageId = nextImageId;
        if (!page.hasMore) break;
      }
      if (!state.simulationDbLiveEnabled || state.simulationLiveRunId !== runId) return;
      appendSimulationAnalysisRecords(records);
      state.simulationDbLiveAfterImageId = afterImageId;
      updateSimulationStatusDom();
    })().catch((error) => {
      if (state.simulationDbLiveEnabled && state.simulationLiveRunId === runId)
        console.warn('VisionQC live DB sync error', error);
    }).finally(() => {
      if (state.simulationDbLiveSyncPromise === task) state.simulationDbLiveSyncPromise = null;
    });
    state.simulationDbLiveSyncPromise = task;
    return task;
  }

  async function reconcileSimulationResults(simulationState) {
    if(state.simulationAgent.analysisApiVersion>=1)return syncAgentSimulation(simulationState,true);
    const runId = String(simulationState?.simulationRunId || state.simulationLiveRunId || '');
    if (!runId || state.simulationLiveRunId !== runId || state.simulationSyncedRunId === runId) return;
    state.simulationDbLiveEnabled = false;
    if (Date.now() < Number(state.simulationResultSyncRetryAt || 0)) return;
    if (state.simulationResultSyncPromise) return state.simulationResultSyncPromise;
    const task = (async () => {
      const records = [];
      let afterImageId = 0;
      let expectedTotal = 0;
      let pageCount = 0;
      while (true) {
        pageCount += 1;
        if (pageCount > 100000) throw new Error('완료 결과 페이지 수가 비정상적으로 많습니다.');
        const page = await agentFetch('/api/simulation/results', { method:'POST', body:{ runId, afterImageId, pageSize:1000 }, timeout:15000 });
        if (!page?.ok) throw new Error(page?.error || '완료 결과를 읽지 못했습니다.');
        const batch = Array.isArray(page.records) ? page.records : [];
        records.push(...batch);
        expectedTotal = Number(page.totalCount || expectedTotal || 0);
        const nextImageId = Number(page.nextImageId || 0);
        if (page.hasMore && (!batch.length || nextImageId <= afterImageId)) throw new Error('완료 결과 페이지 순서가 올바르지 않습니다.');
        afterImageId = nextImageId;
        if (!page.hasMore) break;
      }
      if (expectedTotal !== records.length) throw new Error(`완료 결과 수가 맞지 않습니다. 저장 ${numberText(expectedTotal)}건 / 조회 ${numberText(records.length)}건`);
      const processedTotal = Number(simulationState?.processed);
      if (Number.isFinite(processedTotal) && processedTotal >= 0 && processedTotal !== expectedTotal)
        throw new Error(`완료 처리 수와 DB 저장 수가 맞지 않습니다. 처리 ${numberText(processedTotal)}건 / 저장 ${numberText(expectedTotal)}건`);
      if (state.simulationLiveRunId !== runId) return;
      const accepted = replaceSimulationAnalysisRecords(records, runId, expectedTotal, simulationState?.resultCsv || '');
      state.simulationResultSyncRetryAt = 0;
      state.simulationResultSyncFailureNotifiedRunId = '';
      appendSimulationLog({ level:'INFO', message:`대시보드 완료 결과 재동기화 · ${numberText(accepted)}건` });
    })().catch((error) => {
      if (state.simulationLiveRunId !== runId) return;
      state.simulationResultSyncRetryAt = Date.now() + 5000;
      if (state.simulationResultSyncFailureNotifiedRunId !== runId) {
        state.simulationResultSyncFailureNotifiedRunId = runId;
        appendSimulationLog({ level:'WARN', message:`대시보드 완료 결과 재동기화 실패: ${error.message}` });
        addNotification(`대시보드 결과 재동기화 실패: ${error.message}`, 'WARN');
      }
    }).finally(() => {
      if (state.simulationResultSyncPromise === task) state.simulationResultSyncPromise = null;
    });
    state.simulationResultSyncPromise = task;
    return task;
  }

  function applySimulationAnalysisBatch(data) {
    const records = Array.isArray(data?.records) ? data.records : [];
    if (data?.state && typeof data.state === 'object') state.simulationProgress = { ...state.simulationProgress, ...data.state };
    else if (Number.isFinite(Number(data?.processed))) state.simulationProgress.processed = Number(data.processed);
    if (!state.simulationDbLiveEnabled) appendSimulationAnalysisRecords(records);
    updateSimulationStatusDom();
  }

export {
  appendSimulationAnalysisRecords,
  applySimulationAnalysisBatch,
  reconcileSimulationResults,
  replaceSimulationAnalysisRecords,
  syncAgentSimulation,
  syncSimulationLiveResults
};
