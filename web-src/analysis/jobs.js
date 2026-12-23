import { agentFetch } from "../platform/agent.js";
import { state } from "../app/state.js";
import { deleteHandle, saveAnalysisSnapshot, saveHandle, scheduleAnalysisSnapshot } from "../platform/storage.js";
import { renderSettings } from "../settings/page.js";
import { dashboardDateForImage } from "../dashboard/overview.js";
import { positionDefinitions } from "../settings/positions.js";
import { neurocleStatus, runNeurocleApiAction } from "../neurocle/runtime.js";
import { showToast } from "../app/shell.js";
import { requestSimulationPicker } from "../platform/picker.js";
import { $, analysisRecordCount, numberText, positionNames } from "../shared/format.js";
import { EXPECTED_AGENT_VERSION, RESULT_PREFIX, VERSION } from "../app/config.js";
import { datedResultKey } from "./values.js";
import { renderCurrentPage } from "../app/router.js";
import { parsePositionFile } from "./input.js";
import { rebuildModel } from "./model.js";
import { saveAgentAnalysisHistory } from "../export/files.js";
import { offerSimulationHistorySave } from "../platform/monitor.js";
  async function analysisApi(path, body, timeout = 30000) {
    const result = await agentFetch(`/api/analysis/${path}`, {method:'POST', body, timeout});
    if (!result?.ok) throw Object.assign(new Error(result?.error || '분석 요청 실패'), {busy:!!result?.busy,analysisRejected:true});
    return result;
  }

  async function waitAnalysisOperation(started, onProgress = null) {
    let status = started;
    const operationId = started.operationId;
    while (status.running) {
      if (onProgress) onProgress(status);
      await new Promise(resolve=>setTimeout(resolve, 250));
      status = await analysisApi(started.exportId?'export/status':'status', {analysisId:started.analysisId,...(started.exportId?{exportId:started.exportId}:{})}, 8000);
      if (operationId && status.operationId !== operationId) throw new Error('분석 요청이 교체되었습니다. 현재 결과를 다시 조회하세요.');
    }
    if (!status.completed) throw new Error(status.error || '분석을 완료하지 못했습니다.');
    return status;
  }

  async function agentAnalysisOperation(path, body, onProgress) {
    const started = await analysisApi(path, body);
    return waitAnalysisOperation(started, onProgress);
  }

  function publishCommittedImport(imported,pending) {
    const {position,chosen,inputs,filePaths,excludedPositions}=pending;
    state.remoteAnalysis={analysisId:imported.analysisId,runId:imported.runId,inputs,filePaths,excludedPositions,needsRestore:true};
    state.resultInputs={...(pending.incremental||pending.remove?state.resultInputs:{})};
    if(pending.remove)delete state.resultInputs[position];
    else state.resultInputs[position]={position,remote:true,rowCount:imported.imported,rows:[],warnings:[],fileName:chosen.map(path=>path.split(/[\\/]/).pop()).join(', '),updatedAt:Date.now()};
    state.dashboardDate='';state.pendingResultImport=null;scheduleAnalysisSnapshot();
  }

  async function startResultImport(body,pending,onProgress,endpoint='import/start') {
    let acknowledged=false;
    try {
      const started=await analysisApi(endpoint,{...body,importRequestId:pending.requestId});acknowledged=true;
      const result=await waitAnalysisOperation(started,onProgress);
      if(result.importRequestId!==undefined&&(result.importRequestId!==pending.requestId||!result.importCommitted))throw new Error('파일 입력 반영을 확인하지 못했습니다.');
      return result;
    }catch(error){
      if(!acknowledged&&error.analysisRejected){error.importRejected=true;throw error;}
      // Query the same request only. Never POST the upload again after a lost acknowledgement.
      try{
        let status=await agentFetch('/api/analysis/status',{method:'POST',body:{analysisId:pending.analysisId,action:'restore'},timeout:5000});
        if(status?.importRequestId===pending.requestId){
          if(!status.running&&!status.importCommitted){error.importRejected=true;throw error;}
          status=await waitAnalysisOperation(status,onProgress);
          if(status.importCommitted)return status;
          error.importRejected=true;
        }
      }catch{}
      throw error;
    }
  }

  let pendingImportRecovery=null;
  function recoverPendingResultImport() {
    if(pendingImportRecovery)return pendingImportRecovery;
    const pending=state.pendingResultImport;if(!pending||state.loading)return Promise.resolve();
    pendingImportRecovery=(async()=>{
      try{
        let status=await agentFetch('/api/analysis/status',{method:'POST',body:{analysisId:pending.analysisId,action:'restore'},timeout:5000});
        if(state.pendingResultImport!==pending)return;
        if(!status?.ok&&!status?.importRequestId&&String(status?.error||'').includes('저장된 분석을 찾을 수 없습니다.')){state.pendingResultImport=null;scheduleAnalysisSnapshot();return;}
        if(status?.importRequestId!==pending.requestId)return;
        if(status.running)status=await waitAnalysisOperation(status);
        if(state.pendingResultImport!==pending)return;
        if(!status.importCommitted){state.pendingResultImport=null;scheduleAnalysisSnapshot();return;}
        publishCommittedImport(status,pending);
        await refreshAgentDashboard();if(state.page==='settings')renderSettings();
      }catch{/* Retain the request reference for the next connection/reload. */}
    })().finally(()=>{pendingImportRecovery=null;});
    return pendingImportRecovery;
  }

  function emptyRemoteModel(data) {
    return {...data, records:[], misses:[], duplicates:[], recordMap:new Map(), actualMap:new Map(),
      detectedActual:new Set(), resultCellIdSamples:[], actualCellIdSamples:[]};
  }

  async function syncAgentActualNg(analysisId) {
    const batchId = crypto.randomUUID().replaceAll('-', '');
    await analysisApi('actual-ng', {analysisId,batchId,action:'begin'});
    for (let offset=0; offset<state.ngImages.length; offset+=1000) {
      const actualNg=state.ngImages.slice(offset,offset+1000).map(image=>({
        day:dashboardDateForImage(image),cell:image.cellId,position:image.position,
        path:image.fullPath || image.relativePath || image.name || '',wildcard:!!image.csvOnly
      }));
      await analysisApi('actual-ng', {analysisId,batchId,action:'append',actualNg});
    }
    await analysisApi('actual-ng', {analysisId,batchId,action:'commit'});
  }

  async function fetchAgentDashboard(analysisId, date='') {
    const status=await agentAnalysisOperation('dashboard',{analysisId,date,positionDefinitions:positionDefinitions(),exclusionThreshold:state.actualNgOtherToolExclusionScore});
    return emptyRemoteModel(status.result);
  }

  async function chooseAgentResultFiles(position) {
    if(neurocleStatus?.busy)return showToast('뉴로클 작업 완료 후 결과 파일을 선택하세요.',true);
    if (state.loading) return;
    if(state.pendingResultImport){await recoverPendingResultImport();if(state.pendingResultImport)return showToast('이전 파일 입력의 완료 여부를 확인 중입니다. Agent 연결을 확인하세요.',true);if(state.loading)return;}
    const previous=state.remoteAnalysis;
    const incremental=!!previous && !previous.live;
    let committed=false;
    try {
      state.loading=`result:${position}`;renderSettings();
      if(previous?.refreshing)await previous.refreshing;
      if(previous?.needsRestore){await refreshAgentDashboard();if(previous.error)throw new Error(previous.error);}
      const picked=await requestSimulationPicker('/api/pick/file',{fileType:'result',multiple:true});
      const chosen=picked?.paths?.length ? picked.paths : picked?.path ? [picked.path] : [];
      if (!picked?.ok || !chosen.length) return;
      if(!positionNames().includes(position))throw new Error('선택 중 Position 구성이 변경되었습니다. 해당 Position에서 다시 선택하세요.');
      if((previous?.live || (!previous && Object.values(state.resultInputs).some(input=>input?.rows?.length))) && !window.confirm('선택한 CSV로 현재 분석 결과를 교체합니다. 원본 로그와 저장한 DB 이력은 유지됩니다. 계속할까요?'))return;
      state.loading=`result:${position}`;renderSettings();
      const progressBar=document.createElement('div');progressBar.id='vq43-analysis-import-progress';progressBar.className='vq43-agent-import-progress';
      progressBar.innerHTML='<span>선택한 포지션의 결과 파일을 읽고 있습니다…</span><button class="vq43-btn">취소</button>';document.body.append(progressBar);
      const inputs={...(previous?.inputs || {}),[position]:chosen};
      const excludedPositions=(previous?.excludedPositions||[]).filter(value=>value!==position);
      const filePaths=[...new Set(Object.values(inputs).flat())];
      const changedInputs=incremental?{[position]:chosen}:inputs;
      const changedPaths=[...new Set(Object.values(changedInputs).flat())];
      const filePositions=Object.fromEntries(Object.entries(changedInputs).flatMap(([key,paths])=>paths.map(path=>[path,key])));
      const fileAssignments=Object.entries(changedInputs).flatMap(([position,paths])=>paths.map(path=>({path,position})));
      const requestId=crypto.randomUUID().replaceAll('-','');
      const pending={requestId,analysisId:incremental?previous.analysisId:requestId,incremental,position,chosen,inputs,filePaths,excludedPositions};
      state.pendingResultImport=pending;
      let cancelRequested=false,cancelAcknowledged=false;
      const cancelButton=progressBar.querySelector('button');
      cancelButton.onclick=()=>{cancelRequested=true;cancelButton.disabled=true;analysisApi('cancel',{analysisId:pending.analysisId}).catch(()=>{});};
      try{await saveAnalysisSnapshot();}catch(error){showToast(`입력 요청 보관 실패: ${error.message}`,true);}
      const imported=await startResultImport({
        ...(incremental?{analysisId:previous.analysisId,position}:{}),
        filePaths:changedPaths,filePositions,fileAssignments,excludedPositions,options:{defaultPosition:position,namingProfile:state.namingProfile,positionDefinitions:positionDefinitions(),webVersion:VERSION,mode:'csv-analysis'}
      },pending,status=>{
        const progress=$('#vq43-analysis-import-progress');
        if(progress){progress.querySelector('span').textContent=`읽기 ${numberText(status.imported)}행 · 집계 ${numberText(status.projectedCursor)}행`;
          if(cancelRequested&&!cancelAcknowledged){cancelAcknowledged=true;analysisApi('cancel',{analysisId:status.analysisId}).catch(()=>{});}}
      });
      // The Agent has committed this revision. Persist its file labels before optional
      // follow-up requests, so a dropped response cannot restore old labels over new data.
      committed=true;
      publishCommittedImport(imported,pending);
      if(!incremental || previous.actualInput!==state.ngImages || previous.actualInputCount!==state.ngImages.length)await syncAgentActualNg(imported.analysisId);
      const thresholds=Object.entries(state.thresholds).map(([key,value])=>{const split=key.indexOf('|');return {position:key.slice(0,split),tool:key.slice(split+1),value};});
      const thresholdSignature=JSON.stringify(thresholds);
      if(!incremental || previous.thresholdSignature!==thresholdSignature)await agentAnalysisOperation('thresholds',{analysisId:imported.analysisId,thresholds});
      const model=await fetchAgentDashboard(imported.analysisId);
      // Publish only after the entire import and projection succeed. The old view survives failure.
      state.remoteAnalysis={analysisId:imported.analysisId,runId:imported.runId,inputs,filePaths,excludedPositions,
        actualInput:state.ngImages,actualInputCount:state.ngImages.length,thresholdSignature,positionDefinitionsSignature:JSON.stringify(positionDefinitions())};
      state.resultInputs=Object.fromEntries(model.positionSummaries.filter(p=>p.input).map(p=>[p.position,{
        position:p.position,remote:true,rowCount:p.rawRows ?? p.total,rows:[],warnings:[],fileName:(inputs[p.position] || []).map(path=>path.split(/[\\/]/).pop()).join(', '),updatedAt:Date.now()
      }]));
      state.dashboardDate='';state.model=model;state.dashboardModel=model;
      state.remoteAnalysis.dateWindow=(await analysisApi('dates',{analysisId:imported.analysisId,positions:state.dashboardPositions,date:state.dashboardDate})).page;
      if(!model.tools.includes(state.analysisTool))state.analysisTool=model.tools[0]||'';
      await loadAgentMissPage();
      scheduleAnalysisSnapshot();
      showToast(`${position} ${numberText(imported.imported)}행을 분석했습니다. 전체 ${numberText(model.rawRowCount)}행`);
    } catch(error) {
      if(error.importRejected){state.pendingResultImport=null;scheduleAnalysisSnapshot();}
      // A failed/cancelled staged replacement leaves the committed analysis intact.
      if(incremental&&state.remoteAnalysis===previous){try{await fetchAgentDashboard(previous.analysisId);}catch{}}
      if(committed&&state.remoteAnalysis){
        state.remoteAnalysis.needsRestore=true;
        try{await fetchAgentDashboard(state.remoteAnalysis.analysisId);await refreshAgentDashboard();}catch{}
        scheduleAnalysisSnapshot();
        showToast(state.remoteAnalysis.needsRestore?`파일 입력은 완료되었습니다. 집계 화면을 다시 갱신하세요: ${error.message}`:'파일 입력을 완료하고 집계 화면을 다시 갱신했습니다.',!!state.remoteAnalysis.needsRestore);
      }else showToast(`결과 파일 분석 실패: ${error.message}`,true);
    }
    finally {$('#vq43-analysis-import-progress')?.remove();state.loading='';renderSettings();}
  }

  async function loadAgentMissPage(afterDay='',afterCell='') {
    const remote=state.remoteAnalysis;if(!remote)return;
    const positions=(state.dashboardModel || state.model)?.positionSummaries || [];
    if(!positions.some(p=>p.position===state.selectedMissPosition))state.selectedMissPosition=positions[0]?.position||'';
    const position=state.selectedMissPosition;
    const selection=`${state.dashboardDate}|${position}`;
    if(remote.missSelection!==selection){remote.missSelection=selection;remote.missCursors=[];}
    if(!afterDay&&!afterCell)remote.missCursors=[];
    const response=await analysisApi('misses',{analysisId:remote.analysisId,date:state.dashboardDate,position,afterDay,afterCell,pageSize:100});
    if(state.remoteAnalysis!==remote || selection!==`${state.dashboardDate}|${state.selectedMissPosition}`)return;
    remote.missPage=response.page;
    remote.missCursor={day:afterDay,cell:afterCell};
    const model=state.dashboardModel || state.model;
    model.misses=(response.page?.records || []).map(row=>{
      const key=datedResultKey(row.position,row.cellId,row.day);
      const record={key,cellId:row.cellId,position:row.position,totalResult:'OK',tools:Object.fromEntries((row.tools||[]).map(tool=>[tool.tool,tool])),sourceRows:[]};
      return {key,day:row.day,position:row.position,cellId:row.cellId,record,images:[]};
    });
  }

  async function changeAgentMissPage(direction) {
    const remote=state.remoteAnalysis;if(!remote||remote.missLoading)return false;
    const stack=remote.missCursors||[];
    if(direction>0&&!remote.missPage?.hasMore)return false;
    if(direction<0&&!stack.length)return false;
    remote.missLoading=true;
    try{
      const cursor=direction>0?{day:remote.missPage.nextDay,cell:remote.missPage.nextCell}:stack[stack.length-1];
      const nextStack=direction>0?[...stack,remote.missCursor]:stack.slice(0,-1);
      await loadAgentMissPage(cursor.day,cursor.cell);
      remote.missCursors=nextStack;renderCurrentPage();return true;
    }catch(error){showToast(error.message,true);return false;}
    finally{remote.missLoading=false;}
  }

  async function hydrateAgentMiss(miss, afterId=null) {
    if(miss.hydrated&&afterId===null)return miss;
    const remote=state.remoteAnalysis;
    const response=await analysisApi('detail',{analysisId:remote.analysisId,day:miss.day,cellId:miss.cellId,position:miss.position,afterId:afterId||0,pageSize:200});
    if(state.remoteAnalysis!==remote)return null;
    const page=response.page;
    miss.record.sourceRows=(page.records||[]).map(row=>({...row,tools:Object.fromEntries((row.tools||[]).map(tool=>[tool.tool,tool]))}));
    // Keep original FileSystem handles so excluding an image remains available.
    miss.images=state.ngImages.filter(image=>image.position===miss.position&&image.cellId===miss.cellId&&(image.csvOnly||dashboardDateForImage(image)===miss.day));
    miss.hydrated=true;miss.detailPage=page;miss.detailCursor=afterId||0;
    return miss;
  }

  async function refreshAgentDashboard({actual=true,thresholds=true}={}) {
    const remote=state.remoteAnalysis;if(!remote)return;
    // Queue one update at a time and coalesce rapid edits into the newest requested state.
    remote.revision=(remote.revision||0)+1;
    remote.syncActual=remote.syncActual||actual;remote.syncThresholds=remote.syncThresholds||thresholds;
    if(remote.refreshing)return remote.refreshing;
    remote.refreshing=(async()=>{
      remote.error='';
      let applied=-1;
      while(state.remoteAnalysis===remote && applied!==remote.revision) {
        const revision=remote.revision;
        await waitAnalysisOperation(await analysisApi('status',{analysisId:remote.analysisId,...(remote.needsRestore?{action:'restore'}:{})}));
        const definitionsSignature=JSON.stringify(positionDefinitions());
        if(remote.positionDefinitionsSignature!==definitionsSignature){await agentAnalysisOperation('dashboard',{analysisId:remote.analysisId,positionDefinitions:positionDefinitions()});remote.positionDefinitionsSignature=definitionsSignature;remote.actualInput=null;remote.syncActual=true;remote.syncThresholds=true;}
        if(remote.syncActual){remote.syncActual=false;
          if(remote.actualInput!==state.ngImages||remote.actualInputCount!==state.ngImages.length){await syncAgentActualNg(remote.analysisId);remote.actualInput=state.ngImages;remote.actualInputCount=state.ngImages.length;}}
        if(remote.syncThresholds){
          remote.syncThresholds=false;
          const values=Object.entries(state.thresholds).map(([key,value])=>{const split=key.indexOf('|');return {position:key.slice(0,split),tool:key.slice(split+1),value};});
          const signature=JSON.stringify(values);
          if(remote.thresholdSignature!==signature){await agentAnalysisOperation('thresholds',{analysisId:remote.analysisId,thresholds:values});remote.thresholdSignature=signature;}
        }
        const full=await fetchAgentDashboard(remote.analysisId);
        const selected=state.dashboardDate?await fetchAgentDashboard(remote.analysisId,state.dashboardDate):full;
        if(revision!==remote.revision)continue;
        state.model=full;state.dashboardModel=selected;if(!full.tools.includes(state.analysisTool))state.analysisTool=full.tools[0]||'';await loadAgentMissPage();applied=revision;remote.needsRestore=false;
        remote.dateWindow=(await analysisApi('dates',{analysisId:remote.analysisId,positions:state.dashboardPositions,date:state.dashboardDate,dateStart:remote.dateWindow?.start ?? -1})).page;
        scheduleAnalysisSnapshot();if(state.page==='main'||state.page==='analysis')renderCurrentPage();
      }
    })().catch(error=>{remote.error=error.message;showToast(`분석 갱신 실패: ${error.message}`,true);}).finally(()=>{remote.refreshing=null;if(state.remoteAnalysis===remote&&state.page==='analysis'&&!remote.error)renderCurrentPage();});
    return remote.refreshing;
  }

  async function chooseResultFile(position) {
    if(!positionNames().includes(position))return showToast('입력할 Position을 확인하세요.',true);
    if(state.simulationProgress?.running||neurocleStatus?.busy)return showToast('시뮬레이션 완료 후 결과 파일을 선택하세요.',true);
    if(state.simulationAgent.analysisApiVersion>=1){
      const installed=String(state.simulationAgent.version||'').split('.').map(Number),required=EXPECTED_AGENT_VERSION.split('.').map(Number);
      const different=required.findIndex((value,index)=>installed[index]!==value);
      if(installed.length<3||installed.some(value=>!Number.isFinite(value))||(different>=0&&installed[different]<required[different]))return showToast(`결과 파일의 Position 지정과 CSV/XLSX 다중 선택을 사용하려면 Agent ${EXPECTED_AGENT_VERSION}로 업데이트하세요.`,true);
      return chooseAgentResultFiles(position);
    }
    if (state.loading) return;
    try {
      state.loading = `result:${position}`;renderSettings();
      let files, handles=[];
      if (window.showOpenFilePicker) {
        try {
          handles = await window.showOpenFilePicker({ multiple: true, types: [{ description: 'Simulation Result', accept: { 'text/csv': ['.csv'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }] });
          files=[];for(const handle of handles)files.push(await handle.getFile());
        } catch (error) {
          if (error.name === 'AbortError') return;
          throw error;
        }
      } else files = await pickFile('.csv,.xlsx',false,true);
      if(!files?.length)return;
      if(!positionNames().includes(position))throw new Error('선택 중 Position 구성이 변경되었습니다. 다시 선택하세요.');
      if(files.reduce((size,file)=>size+file.size,0)>50*1024*1024)throw new Error('Agent 미연결 시 선택한 결과 파일의 합계는 50MB 이하만 지원합니다. Agent 연결 후 다시 선택하세요.');
      const parsed={position,fileName:files.map(file=>file.name).join(', '),fileSize:files.reduce((n,file)=>n+file.size,0),rows:[],warnings:[],handles,updatedAt:Date.now()};
      for(let index=0;index<files.length;index++){
        const part=await parsePositionFile(files[index],position,handles[index]);
        for(const row of part.rows)parsed.rows.push(row);parsed.warnings.push(...part.warnings.map(warning=>`${files[index].name}: ${warning}`));
      }
      if(state.remoteAnalysis){
        if(!window.confirm('Excel 브라우저 분석으로 전환하여 현재 대시보드 입력을 교체합니다. 원본 파일과 저장한 DB 이력은 유지됩니다. 계속할까요?'))return;
        state.remoteAnalysis=null;state.resultInputs={};
      }
      state.resultInputs[position] = parsed;
      if (handles.length) await saveHandle(`${RESULT_PREFIX}${position}`, handles.length===1?handles[0]:handles);
      state.dashboardDate = '';
      rebuildModel();
      showToast(`${position} 결과 파일 ${numberText(state.resultInputs[position].rows.length)}행을 불러왔습니다.`);
    } catch (error) {
      if(error.name==='AbortError')return;
      console.error(error);
      showToast(`결과 파일을 읽지 못했습니다: ${error.message || error}`, true);
    } finally {
      state.loading = '';
      renderSettings();
    }
  }

  function pickFile(accept, directory = false, multiple = false) {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = accept || ''; input.multiple = directory || multiple;
      if (directory) { input.webkitdirectory = true; input.setAttribute('directory', ''); }
      input.onchange = () => directory || multiple ? resolve(Array.from(input.files || [])) : resolve(input.files?.[0]);
      input.oncancel = () => reject(new DOMException('Cancelled', 'AbortError'));
      input.click();
    });
  }

  async function removeResultInput(position) {
    if(neurocleStatus?.busy)return showToast('뉴로클 작업 완료 후 입력을 제거하세요.',true);
    if(state.remoteAnalysis){
      if(state.pendingResultImport){await recoverPendingResultImport();if(state.pendingResultImport)return showToast('이전 입력 요청의 완료 여부를 확인 중입니다.',true);}
      const previous=state.remoteAnalysis;
      if(state.simulationProgress?.running)return showToast('시뮬레이션 완료 후 입력을 제거할 수 있습니다.',true);
      if(state.loading)return;
      state.loading=`result:${position}`;renderSettings();
      try{
        const inputs={...previous.inputs};delete inputs[position];
        const requestId=crypto.randomUUID().replaceAll('-','');
        const pending={requestId,analysisId:previous.live?requestId:previous.analysisId,remove:true,incremental:!previous.live,position,chosen:[],inputs,filePaths:[...new Set(Object.values(inputs).flat())],excludedPositions:[...new Set([...(previous.excludedPositions||[]),position])]};
        state.pendingResultImport=pending;try{await saveAnalysisSnapshot();}catch{}
        const done=await startResultImport({analysisId:previous.analysisId,position},pending,null,'remove-position');
        publishCommittedImport(done,pending);
        await refreshAgentDashboard();
      }catch(error){if(error.importRejected){state.pendingResultImport=null;scheduleAnalysisSnapshot();}state.remoteAnalysis=previous;showToast(`입력 제거 실패: ${error.message}`,true);}
      finally{state.loading='';renderSettings();}return;
    }
    delete state.resultInputs[position];
    try { await deleteHandle(`${RESULT_PREFIX}${position}`); } catch (error) { console.error(error); }
    state.dashboardDate = '';
    rebuildModel();
    renderSettings();
  }

  function dashboardHistoryContext() {
    if(state.remoteAnalysis)return {inputs:Object.values(state.resultInputs),runId:state.remoteAnalysis.runId,saved:!!state.remoteAnalysis.saved,
      disabled:!analysisRecordCount(state.model)||!!state.simulationProgress?.running||!!neurocleStatus?.busy||state.historyImporting||!!state.remoteAnalysis.saved};
    const inputs = Object.values(state.resultInputs || {}).filter(input=>input?.rows?.length);
    const runId = inputs[0]?.simulationRunId || '';
    const exactRun = !!runId && inputs.every(input=>input.simulationRunId === runId) && state.simulationProgress?.simulationRunId === runId;
    const savedInputs = state.historySavedInputs || [];
    const saved = (exactRun && state.simulationProgress.historyDecision === 'saved') || (inputs.length > 0 && savedInputs.length === inputs.length && inputs.every(input=>savedInputs.some(s=>s.input === input && s.rows === input.rows && s.count === input.rows.length)));
    const incomplete = inputs.some(input=>input.fileName === 'LIVE Simulation' && !input.simulationRunId);
    return {inputs,runId:exactRun ? runId : '',saved,disabled:!inputs.length || state.simulationProgress?.running || state.historyImporting || saved || incomplete};
  }

  function dashboardHistorySaveButton() {
    const context = dashboardHistoryContext();
    return `<button class="vq43-btn vq43-btn-green" data-vq-action="save-dashboard-history" ${context.disabled?'disabled':''}>${state.historyImporting?'DB 저장 중…':context.saved?'DB 저장 완료':'현재 결과 DB 저장'}</button>`;
  }

  async function saveDashboardHistory() {
    if(state.remoteAnalysis?.engine==='neurocle')return runNeurocleApiAction('history',state.remoteAnalysis.runId);
    if(state.remoteAnalysis)return saveAgentAnalysisHistory();
    const context = dashboardHistoryContext();
    if (context.disabled) return;
    if (!context.runId) return saveCsvAnalysisHistory();
    state.historyImporting = true; renderCurrentPage();
    try {
      const response = await agentFetch('/api/simulation/history-decision',{method:'POST',timeout:120000,body:{runId:context.runId,decision:'save'}});
      if (!response?.ok || response.historyDecision !== 'saved') throw new Error(response?.error || 'Agent 업데이트 후 다시 저장하세요.');
      if (state.simulationProgress?.simulationRunId === context.runId) state.simulationProgress.historyDecision = 'saved';
      state.historyLoaded = false;
      offerSimulationHistorySave(state.simulationProgress);
      showToast('현재 시뮬레이션 결과를 검사 이력 DB에 저장했습니다.');
    } catch (error) { showToast(`DB 저장 실패: ${error.message}`,true); }
    finally { state.historyImporting = false; renderCurrentPage(); }
  }

  async function saveCsvAnalysisHistory() {
    if(state.remoteAnalysis)return saveAgentAnalysisHistory();
    if (state.historyImporting) return;
    const inputs = Object.values(state.resultInputs || {}).filter((input) => Array.isArray(input?.rows) && input.rows.length);
    const total = inputs.reduce((sum, input) => sum + input.rows.length, 0);
    if (!total) return showToast('SQLite에 저장할 CSV 분석 행이 없습니다.', true);

    const importId = `csv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const sourceName = inputs.map((input) => input.fileName || input.position || 'CSV').join(' / ').slice(0, 500);
    const toRecord = (row) => ({
      sourceFileName:String(row.sourceFileName || ''), sourceRowNumber:Number(row.sourceRowNumber || 0),
      fullPath:String(row.fullPath || ''), processedPath:String(row.processedPath || ''), cellId:String(row.cellId || ''), position:String(row.position || ''),
      totalResult:String(row.totalResult || ''), judgement:String(row.judgement || ''),
      captureTimestamp:String(row.captureTimestamp || ''), workspaceType:String(row.workspaceType || ''), workspaceName:String(row.workspaceName || ''), workspaceKey:String(row.workspaceKey || ''),
      tools:Object.values(row.tools || {}).map((tool) => ({ tool:String(tool.tool || ''), result:String(tool.result || ''), score:Number.isFinite(tool.score) ? tool.score : null, overlayPath:String(tool.overlayPath || '') }))
    });
    let saved = 0;
    let started = false;
    state.historyImporting = true;
    renderCurrentPage();
    try {
      let batch = [];
      const send = async (records, complete = false) => {
        const response = await agentFetch('/api/history/import', {
          method:'POST', timeout:60000,
          body:{ importId, begin:!started, complete, sourceName, mode:'csv-analysis', webVersion:VERSION, namingProfile:state.namingProfile, records }
        });
        if (!response?.ok) throw new Error(response?.error || 'CSV 이력 저장 응답을 확인하지 못했습니다.');
        started = true;
        saved = Number(response.saved || saved + records.length);
      };
      for (const input of inputs) {
        for (const row of input.rows) {
          batch.push(toRecord(row));
          if (batch.length >= 200) { await send(batch); batch = []; }
        }
      }
      await send(batch, true);
      state.historyLoaded = false;
      state.historySavedInputs = inputs.map(input=>({input,rows:input.rows,count:input.rows.length}));
      showToast(`CSV 분석 이력 ${numberText(saved)}행을 SQLite에 저장했습니다. 원본 이미지는 복사하지 않고 경로만 기록합니다.`);
    } catch (error) {
      console.error(error);
      showToast(`SQLite 이력 저장 실패: ${error.message || error}`, true);
    } finally {
      state.historyImporting = false;
      renderCurrentPage();
    }
  }

export {
  agentAnalysisOperation,
  analysisApi,
  changeAgentMissPage,
  chooseResultFile,
  dashboardHistorySaveButton,
  hydrateAgentMiss,
  loadAgentMissPage,
  pickFile,
  recoverPendingResultImport,
  refreshAgentDashboard,
  removeResultInput,
  saveCsvAnalysisHistory,
  saveDashboardHistory,
  syncAgentActualNg,
  waitAnalysisOperation
};
