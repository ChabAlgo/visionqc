import { showToast } from "../app/shell.js";
import { dashboardDateForRecord, strictCaptureTimestamp } from "../dashboard/overview.js";
import { state } from "../app/state.js";
import { csvCell } from "../shared/csv.js";
import { $, analysisRecordCount, numberText, positionNames } from "../shared/format.js";
import { renderCurrentPage } from "../app/router.js";
import { agentAnalysisOperation, analysisApi } from "../analysis/jobs.js";
import { clampScore, getThreshold, persistThresholds } from "../analysis/values.js";
import { EXPECTED_AGENT_VERSION, PERSISTED_HISTORY_SOURCE_TYPES } from "../app/config.js";
import { ensureSimulationForm } from "../simulation/form.js";
import { requestSimulationPicker } from "../platform/picker.js";
import { renderHistory } from "../history/browser.js";
import { bindPageControls } from "../app/bindings.js";
import { agentFetch } from "../platform/agent.js";
import { positionDefinitions } from "../settings/positions.js";
import { agentScoreRequest, analysisScorePointOptions, scorePoints } from "../analysis/scores.js";
import { rebuildModel } from "../analysis/model.js";
  async function saveCsvFile(fileName, lines, successMessage) {
    const content = `\uFEFF${lines.join('\r\n')}`;
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    if (window.showSaveFilePicker && window.isSecureContext) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: [{ description: 'CSV 파일', accept: { 'text/csv': ['.csv'] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        showToast(successMessage || `${fileName} 저장 완료`);
        return true;
      } catch (error) {
        if (error?.name === 'AbortError') return false;
        console.warn('showSaveFilePicker failed; falling back to browser download.', error);
      }
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.dispatchEvent(new MouseEvent('click', { view: window, bubbles: false, cancelable: true }));
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    showToast(successMessage || `${fileName} 다운로드를 시작했습니다.`);
    return true;
  }

  function csvCaptureParts(timestamp) {
    const normalized = strictCaptureTimestamp(timestamp);
    return normalized ? [normalized.slice(0,10), normalized.slice(11,19)] : ['', ''];
  }

  function downloadMissCsv(position) {
    if(state.remoteAnalysis)return exportAgentAnalysis('misses',position);
    const misses = ((state.page === 'main' ? state.dashboardModel : state.model)?.misses || []).filter((item) => item.position === position);
    if (!misses.length) return showToast(`${position} 미검 데이터가 없습니다.`, true);
    const tools = [...new Set(misses.flatMap((miss) => Object.keys(miss.record.tools)))].sort();
    const headers = ['Date', 'Time', 'Cell ID', 'Position', 'Simulated_Total_result'];
    tools.forEach((tool) => headers.push(`${tool}_result`, `${tool}_score`, `${tool}_threshold`));
    headers.push('Actual_Image_Count', 'Actual_Image_Path', 'Summary_Date', 'Source_Row_Count', 'Source_Paths');
    const lines = [headers.map(csvCell).join(',')];
    misses.forEach((miss) => {
      const source = miss.record.sourceRows?.[0] || {};
      const timestamp = source.captureTimestamp || (dashboardDateForRecord(miss.record) ? `${dashboardDateForRecord(miss.record)}T00:00:00` : '');
      const row = [...csvCaptureParts(timestamp), miss.cellId, miss.position, miss.record.totalResult];
      tools.forEach((tool) => {
        const observation = miss.record.tools[tool];
        row.push(observation?.result || '', Number.isFinite(observation?.representativeScore) ? observation.representativeScore.toFixed(4) : '', observation ? observation.threshold.toFixed(2) : '');
      });
      row.push(miss.images.length, miss.images.map((image) => image.relativePath).join(' | '), dashboardDateForRecord(miss.record), miss.record.sourceRows.length, miss.record.sourceRows.map(source => source.fullPath || '').join(' | '));
      lines.push(row.map(csvCell).join(','));
    });
    saveCsvFile(`VisionQC_${position.replace(/[^A-Z]/g, '_')}_미검_${misses.length}건.csv`, lines, `${position} 미검 ${numberText(misses.length)}건 CSV 저장 완료`);
  }

  async function saveAgentAnalysisHistory() {
    const remote=state.remoteAnalysis;
    if(!remote||state.historyImporting||state.simulationProgress?.running)return;
    state.historyImporting=true;renderCurrentPage();
    try {
      await agentAnalysisOperation('save-history',{analysisId:remote.analysisId});
      if(state.remoteAnalysis===remote)remote.saved=true;
      state.historyLoaded=false;showToast('현재 분석 결과를 검사 이력 DB에 저장했습니다.');
    }catch(error){showToast(`DB 저장 실패: ${error.message}`,true);}
    finally{state.historyImporting=false;renderCurrentPage();}
  }

  async function downloadSelectedResults(position='',tool='') {
    if(state.remoteAnalysis){
      if(state.simulationAgent.analysisApiVersion<2)return showToast('선택 CSV 저장에는 새 Agent 업데이트가 필요합니다.',true);
      return exportAgentAnalysis(tool?'tool-ng':'selection',position,{tool,positions:state.dashboardPositions});
    }
    const records=(state.dashboardModel?.records||[]).filter(record=>tool
      ?record.position===position&&record.tools[tool]?.result==='NG'
      :state.dashboardPositions==null||state.dashboardPositions.includes(record.position));
    const tools=state.model?.tools||[];
    const headers=['Date','Time','Cell ID','Position','Total_result','Source_Row_Count'];
    tools.forEach(name=>headers.push(`${name}_result`,`${name}_score`,`${name}_threshold`));
    const lines=[headers.map(csvCell).join(',')];
    for(const record of records){
      const row=[dashboardDateForRecord(record),'',record.cellId,record.position,record.totalResult,record.sourceRows?.length||1];
      for(const name of tools){const observation=record.tools[name];row.push(observation?.result||'',Number.isFinite(observation?.representativeScore)?String(observation.representativeScore):'',observation?.threshold??'');}
      lines.push(row.map(csvCell).join(','));
    }
    const name=`VisionQC_${exportConditionLabel(tool?'tool-ng':'selection',position,{tool,positions:state.dashboardPositions,date:state.dashboardDate})}_${records.length}.csv`.replace(/[<>:"/\\|?*]/g,'_');
    return saveCsvFile(name,lines,`${numberText(records.length)}개 Cell 결과 CSV 저장 완료`);
  }

  function exportConditionLabel(kind,position,extra={}) {
    const positions=extra.positions==null?'전체포지션':extra.positions.length?extra.positions.join('+'):'선택없음';
    const date=kind==='all'?'전체날짜':extra.date||'전체날짜';
    if(kind==='score')return `${extra.position||'전체포지션'}_${extra.tool}_${extra.scope}_Score${extra.compare==='LTE'?'이하':'이상'}${Number(extra.cutoff).toFixed(2)}${extra.excludeOtherToolNg?'_타툴NG제외'+extra.exclusionThreshold:''}`;
    if(kind==='tool-ng')return `${position}_${extra.tool}_NG_Threshold${getThreshold(position,extra.tool).toFixed(2)}_${date}`;
    if(kind==='history')return `검사이력_${position||positions}_${extra.tool||'전체툴'}_${extra.totalResult||'전체결과'}${extra.toolResult?'_Tool'+extra.toolResult:''}_${extra.fromDate||'시작전체'}~${extra.toDate||'종료전체'}`;
    return `${position||positions}_${kind==='misses'?'미검':kind==='all'?'원본전체결과':'Threshold적용_선택결과'}_${date}`;
  }
  function exportProgress(cancel) {
    const bar=document.createElement('div');bar.className='vq4811-export-progress';bar.innerHTML='<span>저장 목록 준비 중…</span><button class="vq43-btn">취소</button>';document.body.append(bar);
    bar.querySelector('button').onclick=()=>{Promise.resolve(cancel()).catch(error=>showToast(error.message,true));bar.querySelector('button').disabled=true;};
    return {update:job=>{bar.querySelector('span').textContent=job.phase==='preparing'?`CSV 및 복사 목록 준비 중…${job.copyPrepared?` · ${numberText(job.copyPrepared)}개 확인`:''}`:job.copyTotal?`이미지 복사 ${numberText(job.copyProcessed)} / ${numberText(job.copyTotal)}`:'CSV 및 복사 목록 준비 중…';},remove:()=>bar.remove()};
  }
  function exportCompletion(result,path){const im=result.images;return `${numberText(result.count)}행 CSV 저장 완료${im?` · 이미지 ${numberText(im.copied)}개 복사 / ${numberText(im.failed)}개 실패${im.cancelled?' (취소됨)':''}`:''}: ${im?.directory||path}`;}

  async function exportHistoryCsv(copyImages=false) {
    if(copyImages&&state.simulationAgent.version!==EXPECTED_AGENT_VERSION)return showToast(`이미지 복사에는 Agent ${EXPECTED_AGENT_VERSION} 업데이트가 필요합니다.`,true);
    if(state.historyExporting)return;
    if(state.simulationAgent.analysisApiVersion<2)return showToast('검사 이력 CSV 저장에는 새 Agent 업데이트가 필요합니다.',true);
    // Freeze the search before opening the folder picker; subsequent UI changes cannot alter this export.
    if(state.historyLoading)return showToast('검사 이력 조회가 끝난 뒤 저장하세요.',true);
    const filters=JSON.parse(JSON.stringify(state.historyAppliedFilters||{...state.historyFilters,sourceTypes:PERSISTED_HISTORY_SOURCE_TYPES}));
    state.historyExporting=true;
    let copyProgress;
    try{
      const form=ensureSimulationForm();
      const picked=await requestSimulationPicker('/api/pick/folder',{initialPath:form.outputRoot||''});
      if(!picked?.ok||!picked.path)return;
      if(state.page==='history'){renderHistory();bindPageControls();}
      let job=await agentFetch('/api/history/export/start',{method:'POST',body:{copyImages,imageGroup:imageCopyGroup('history',filters),exportLabel:exportConditionLabel('history',filters.position,filters),filters:{...filters,positionDefinitions:positionDefinitions()},outputDirectory:picked.path,maxRows:form.csvMaxRows,splitByDate:form.csvSplitByDate}});
      if(!job.ok)throw new Error(job.error||'CSV 저장 시작 실패');
      const jobId=job.jobId;
      if(copyImages)copyProgress=exportProgress(()=>agentFetch('/api/history/export/cancel',{method:'POST',body:{jobId}}));
      do{
        await new Promise(resolve=>setTimeout(resolve,500));
        job=await agentFetch('/api/history/export/status',{method:'POST',body:{jobId}});
        if(!job.ok)throw new Error(job.error||'CSV 저장 실패');
        copyProgress?.update(job);
      }while(job.running);
      if(!job.completed)throw new Error('CSV 저장이 완료되지 않았습니다.');
      showToast(exportCompletion(job.result,picked.path));
    }catch(error){showToast(`CSV 저장 실패: ${error.message}`,true);}
    finally{copyProgress?.remove();state.historyExporting=false;if(state.page==='history'){renderHistory();bindPageControls();}}
  }

  function originalImageFileName(image) {
    return image.file?.name||image.fileHandle?.name||String(image.fullPath||image.relativePath||image.name||'image.png').split(/[\\/]/).pop()||'image.png';
  }
  function imageCopyGroup(kind,extra={}) {
    if(kind==='misses')return '미검Cell';
    if(kind==='tool-ng'||kind==='score')return extra.tool||'Tool';
    if(kind==='all')return '전체결과';
    if(kind==='history')return `검사이력_${extra.tool||'전체툴'}_${extra.totalResult||'전체결과'}_${extra.fromDate||'전체'}~${extra.toDate||'전체'}`;
    return `Threshold적용_${extra.date||'전체날짜'}`;
  }
  async function copySingleModalImage(image,position,button) {
    if(button.disabled)return;button.disabled=true;
    try {
      const suggestedName=originalImageFileName(image);
      if(image.file||image.fileHandle){
        if(!window.showSaveFilePicker)throw new Error('현재 브라우저에서 파일 저장을 지원하지 않습니다. Chrome 또는 Edge를 사용하세요.');
        const target=await window.showSaveFilePicker({suggestedName});
        if(image.fileHandle&&await target.isSameEntry(image.fileHandle))throw new Error('원본과 다른 저장 위치를 선택하세요.');
        const original=image.file||await image.fileHandle.getFile();
        const output=await target.createWritable();try{await output.write(original);await output.close();}catch(error){await output.abort().catch(()=>{});throw error;}
        showToast('현재 이미지 한 장을 복사했습니다.');return;
      }
      if(!image.fullPath)throw new Error('원본 이미지 경로가 없습니다.');
      const picked=await requestSimulationPicker('/api/pick/save-image',{initialPath:ensureSimulationForm().outputRoot||'',suggestedName});if(!picked?.ok||!picked.path)return;
      const result=await agentFetch('/api/image/copy-single',{method:'POST',body:{sourcePath:image.fullPath,targetPath:picked.path,overwrite:!!picked.overwrite},timeout:120000});
      if(!result.ok)throw new Error(result.error||'이미지를 저장하지 못했습니다.');
      showToast('이미지 한 장 저장 완료: '+result.path);
    }catch(error){if(error.name!=='AbortError')showToast('이미지 복사 실패: '+error.message,true);}finally{button.disabled=false;}
  }

  async function copyBrowserSelection(kind,position,extra) {
    if(state.simulationAgent.version!==EXPECTED_AGENT_VERSION)return showToast(`이미지 복사에는 Agent ${EXPECTED_AGENT_VERSION} 실행이 필요합니다.`,true);
    let entries=[];const body={...extra,date:state.dashboardDate};
    if(kind==='score'){
      Object.assign(body,agentScoreRequest(),{cutoff:clampScore($('#vq43-score-cutoff')?.value??state.analysisScoreCutoff,.8),compare:state.analysisScoreCompare});
      entries=scorePoints(state.analysisTool,state.analysisScope,state.analysisPosition,analysisScorePointOptions()).filter(p=>body.compare==='LTE'?p.score<=body.cutoff:p.score>=body.cutoff).map(p=>({path:p.fullPath||'',position:p.position}));
    }else{
      const model=kind==='all'?state.model:state.dashboardModel||state.model;
      const records=kind==='misses'?(model.misses||[]).filter(r=>r.position===position).map(miss=>miss.record):(model.records||[]).filter(r=>kind==='all'||(kind==='tool-ng'?r.position===position&&r.tools[extra.tool]?.result==='NG':extra.positions==null||extra.positions.includes(r.position)));
      entries=records.flatMap(r=>(r.sourceRows||[]).filter(row=>{
        if(kind!=='tool-ng')return true;
        const observation=row.tools?.[extra.tool];
        return observation?.result==='NG'&&(!Number.isFinite(observation.score)||observation.score>=getThreshold(r.position,extra.tool));
      }).map(row=>({path:row.originalFullPath||row.fullPath||'',position:r.position})));
    }
    if(!entries.length)return showToast('복사할 이미지가 없습니다.',true);
    if(!entries.some(e=>/^(?:[A-Za-z]:[\\/]|\\\\)/.test(e.path)))return showToast('CSV에 원본 이미지의 절대 경로(FullPath)가 없어 복사할 수 없습니다.',true);
    let progress;
    try{
      const picked=await requestSimulationPicker('/api/pick/folder',{initialPath:ensureSimulationForm().outputRoot||''});if(!picked?.ok||!picked.path)return;
      let job=await agentFetch('/api/history/export/start',{method:'POST',body:{copyImages:true,imagePaths:entries,imageGroup:imageCopyGroup(kind,body),outputDirectory:picked.path,exportLabel:exportConditionLabel(kind,position,body)}});
      if(!job.ok)throw new Error(job.error);const jobId=job.jobId;progress=exportProgress(()=>agentFetch('/api/history/export/cancel',{method:'POST',body:{jobId}}));
      do{await new Promise(r=>setTimeout(r,500));job=await agentFetch('/api/history/export/status',{method:'POST',body:{jobId}});if(!job.ok)throw new Error(job.error);progress.update(job);}while(job.running);
      const im=job.result.images;showToast(`이미지 ${numberText(im.copied)}개 복사 / ${numberText(im.failed)}개 실패${im.cancelled?' (취소됨)':''}: ${im.directory}`);
    }catch(error){showToast('이미지 복사 실패: '+error.message,true);}finally{progress?.remove();}
  }

  async function exportAgentAnalysis(kind='all',position='',extra={}) {
    const remote=state.remoteAnalysis;if(!remote)return extra.copyImages?copyBrowserSelection(kind,position,extra):undefined;
    if(extra.copyImages&&state.simulationAgent.version!==EXPECTED_AGENT_VERSION)return showToast(`이미지 복사에는 Agent ${EXPECTED_AGENT_VERSION} 업데이트가 필요합니다.`,true);
    if(remote.exporting)return showToast('진행 중인 CSV·이미지 저장을 완료하거나 취소하세요.',true);
    remote.exporting=true;
    let copyProgress;
    try {
      const form=ensureSimulationForm();
      const body=JSON.parse(JSON.stringify({analysisId:remote.analysisId,independent:true,maxRows:form.csvMaxRows,splitByDate:form.csvSplitByDate,kind,position,date:state.dashboardDate,...extra}));
      if(kind==='score')Object.assign(body,agentScoreRequest(),{cutoff:clampScore($('#vq43-score-cutoff')?.value ?? state.analysisScoreCutoff,.8),compare:state.analysisScoreCompare});
      body.exportLabel=exportConditionLabel(kind,position,body);
      body.imageGroup=imageCopyGroup(kind,body);
      const picked=await requestSimulationPicker('/api/pick/folder',{initialPath:form.outputRoot||''});
      if(!picked?.ok||!picked.path)return;body.outputDirectory=picked.path;
      let activeExport=null,cancelRequested=false,cancelSent=false;
      const cancelExport=()=>{cancelRequested=true;if(!activeExport)return;cancelSent=true;return analysisApi(activeExport.exportId?'export/cancel':'cancel',{analysisId:remote.analysisId,...(activeExport.exportId?{exportId:activeExport.exportId}:{})});};
      if(body.copyImages)copyProgress=exportProgress(cancelExport);
      const done=await agentAnalysisOperation('export',body,job=>{activeExport=job;copyProgress?.update(job);if(cancelRequested&&!cancelSent)Promise.resolve(cancelExport()).catch(error=>showToast(error.message,true));});
      showToast(exportCompletion(done.result,picked.path));
    }catch(error){showToast(`저장 실패: ${error.message}`,true);}
    finally{copyProgress?.remove();remote.exporting=false;}
  }

  function downloadAllResultsCsv() {
    if(state.remoteAnalysis)return exportAgentAnalysis();
    const model = state.model;
    if (!analysisRecordCount(model)) return showToast('저장할 결과 데이터가 없습니다.', true);
    const tools = model.tools;
    const headers = ['Date', 'Time', 'Cell ID', 'Position', 'Total_result', 'FullPath', 'ProcessedPath', 'Source_File', 'Source_Row', 'WorkspaceType', 'WorkspaceName', 'WorkspaceKey'];
    tools.forEach((tool) => headers.push(`${tool}_result`, `${tool}_score`));
    const lines = [headers.map(csvCell).join(',')];
    const positions = positionNames();
    const sorted = [...model.records].sort((a, b) => dashboardDateForRecord(a).localeCompare(dashboardDateForRecord(b)) || positions.indexOf(a.position) - positions.indexOf(b.position) || a.cellId.localeCompare(b.cellId));
    sorted.forEach((record) => (record.sourceRows || []).forEach((source) => {
      const timestamp = source.captureTimestamp || '';
      const row = [...csvCaptureParts(timestamp), record.cellId, record.position, source.totalResult, source.originalFullPath || source.fullPath || '', source.processedPath || '', source.sourceFileName || '', source.sourceRowNumber || '', source.workspaceType || '', source.workspaceName || '', source.workspaceKey || ''];
      tools.forEach((toolName) => {
        const tool = source.tools[toolName];
        row.push(tool?.result || '', Number.isFinite(tool?.score) ? String(tool.score) : '');
      });
      lines.push(row.map(csvCell).join(','));
    }));
    saveCsvFile(`VisionQC_전체_Position_결과_${lines.length - 1}건.csv`, lines, `전체 Position 원본 결과 ${numberText(lines.length - 1)}행 CSV 저장 완료`);
  }

  function resetThresholds() {
    if (!window.confirm('모든 Position과 Tool의 Threshold를 0.50으로 초기화할까요?')) return;
    state.thresholds = {};
    persistThresholds();
    rebuildModel();
    showToast('모든 Tool Threshold를 0.50으로 초기화했습니다.');
  }

  function actualNgDetectedExclusion(point, threshold) {
    return Array.isArray(point?.otherToolNgScores) && point.otherToolNgScores.some((item) => item.score >= threshold);
  }

  // CSV 중복 행에 Tool 결과가 나뉘어 있어도 Cell ID + Position 전체 기준으로 비교한다.
export {
  actualNgDetectedExclusion,
  copySingleModalImage,
  downloadAllResultsCsv,
  downloadMissCsv,
  downloadSelectedResults,
  exportAgentAnalysis,
  exportHistoryCsv,
  resetThresholds,
  saveAgentAnalysisHistory,
  saveCsvFile
};
