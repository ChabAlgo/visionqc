import { safeJsonParse, safePositiveInt, safeStorageGet, safeStorageSet, state } from "../app/state.js";
import { agentFetch } from "../platform/agent.js";
import { EXPECTED_AGENT_VERSION, VERSION } from "../app/config.js";
import { checkSimulationRuntime, offerSimulationHistorySave } from "../platform/monitor.js";
import { localAgentOfflineMessage, markSimulationAgentOffline, resetSimulationPickerState } from "../platform/connection.js";
import {
  clearSimulationLoadedWorkspaces,
  clearSimulationRuntimeReadiness,
  isCompatiblePreloadedRuntime,
  prepareLiveSimulationData
} from "../simulation/run.js";
import { recoverPendingResultImport, refreshAgentDashboard } from "../analysis/jobs.js";
import { reconcileSimulationResults, syncAgentSimulation, syncSimulationLiveResults } from "../simulation/results.js";
import { buildSimulationRequest } from "../simulation/request.js";
import { simulationRuntimeSignature } from "../simulation/signatures.js";
import { connectSimulationEvents } from "../platform/events.js";
import {
  appendSimulationLog,
  formatDuration,
  simulationLogLineHtml,
  simulationModeTabsHtml,
  simulationTopActionsHtml,
  updateSimulationAgentDom
} from "../simulation/status.js";
import { updateSimulationStatusDom } from "../simulation/execution.js";
import { $, escapeHtml, numberText } from "../shared/format.js";
import {
  bindSimulationLogControls,
  bindSimulationOptionsScrollState,
  normalizeImageRoots,
  simulationPositionDefs
} from "../simulation/form.js";
import { bindPageControls } from "../app/bindings.js";
import { simulationPositionToolbar } from "../simulation/options.js";
import { exclusionSettings } from "../settings/exclusions.js";
import { setPage, showToast } from "../app/shell.js";
import { refreshActualNgFolders } from "../analysis/actual-ng.js";
import { requestSimulationPicker } from "../platform/picker.js";
  async function pollSimulationAgentStatus() {
    if (state.simulationAgentPollInFlight) return;
    state.simulationAgentPollInFlight = true;
    const wasConnected = state.simulationAgent?.status === 'connected';
    const wasRunning = !!state.simulationProgress?.running;
    const previousInstance = state.simulationAgent?.instanceId || '';
    const previousSignature = JSON.stringify(state.simulationAgent || {});
    try {
      const data = await agentFetch('/api/status', { timeout:1800 });
      state.simulationAgentPollFailures = 0;
      const detectedVersion = data.agentVersion || '-';
      const versionMismatch = detectedVersion !== EXPECTED_AGENT_VERSION;
      const runtimePreloaded = !!data.runtimePreloaded;
      const runtimeActive = runtimePreloaded || !!data.running || !!data.state?.running;
      const vpdlAvailable = data.vpdlAvailable !== false;
      const installedVpdl = vpdlAvailable ? (data.installedVpdlVersion || data.vpdlVersion || '-') : '-';
      state.simulationAgent = {
        status:'connected', version:detectedVersion,
        analysisApiVersion:Number(data.analysisApiVersion || 0),
        runtimeToolTypes:data.runtimeToolTypes || [], runtimeResults:data.runtimeResults || [], runtimeLogVersion:data.runtimeLogVersion || 0,
        vpdlAvailable,
        installedVpdl,
        vpdl:vpdlAvailable ? (runtimeActive ? (data.vpdlVersion || installedVpdl) : '미로드') : '미설치',
        license:data.license || '확인 중', gpu:data.gpu || '-', gpuDeviceIndices:Array.isArray(data.gpuDeviceIndices) ? data.gpuDeviceIndices : [],
        positionGpuAssignments:data.positionGpuAssignments || {}, instanceId:data.instanceId || '',
        activeVpdlApiVersion:String(data.activeVpdlApiVersion || '-'),
        availableVpdl:Array.isArray(data.availableVpdlVersions) ? data.availableVpdlVersions : [],
        runtimePreloaded,
        runtimePreloadMode:String(data.runtimePreloadMode || ''),
        runtimePreloadToken:String(data.runtimePreloadToken || ''),
        runtimePreloadSignature:String(data.runtimePreloadSignature || ''),
        runtimePreloadControlSignature:String(data.runtimePreloadControlSignature || ''),
        runtimePreloadGreenWorkspaceSignature:String(data.runtimePreloadGreenWorkspaceSignature || ''),
        message:versionMismatch
          ? `Agent ${detectedVersion} 실행 중 · 현재 Web 권장 ${EXPECTED_AGENT_VERSION}. Agent 업데이트를 누르고 설치 파일을 실행하세요.`
          : `${data.runtimeMessage || '실시간 연결됨'} · Engine ${data.engineVersion || '-'}`
      };
      if(data.neurocle)acceptNeurocleStatus(data.neurocle);else {neurocleStatus=null;neurocleStatusRenderKey="";}
      if (data.state) { state.simulationProgress = { ...state.simulationProgress, ...data.state }; offerSimulationHistorySave(data.neurocle?.stage==='completed'?{...data.neurocle,mode:'neurocle',simulationRunId:data.neurocle.runId,running:false}:data.state); }
      const newInstance = state.simulationAgent.instanceId || '';
      const restarted = !!previousInstance && !!newInstance && previousInstance !== newInstance;
      if (restarted) {
        resetSimulationPickerState();
        clearSimulationLoadedWorkspaces({ render:true });
      }
      const nowRunning = !!data.state?.running;
      const runId = String(data.state?.simulationRunId || '');
      if(state.pendingResultImport&&!state.loading)recoverPendingResultImport();
      else if(state.remoteAnalysis?.needsRestore&&!state.remoteAnalysis.refreshing&&state.simulationAgent.analysisApiVersion>=1)refreshAgentDashboard({actual:false,thresholds:false});
      if(nowRunning&&runId&&state.simulationAgent.analysisApiVersion>=1)state.simulationDbLiveEnabled=true;
      if (nowRunning && runId) state.simulationLiveRunId = runId;
      if (nowRunning && runId && state.simulationDbLiveEnabled) syncSimulationLiveResults(data.state);
      if (!nowRunning && runId && state.simulationLiveRunId === runId && state.simulationSyncedRunId !== runId)
        reconcileSimulationResults(data.state);
      if (state.simulationMode!=='neurocle' && !nowRunning && data.runtimePreloaded && data.runtimePreloadToken) {
        const request = buildSimulationRequest();
        if (isCompatiblePreloadedRuntime(request, state.simulationAgent)) {
          state.simulationRuntimeToken = String(data.runtimePreloadToken);
          state.simulationRuntimeSignature = String(data.runtimePreloadSignature || simulationRuntimeSignature(request));
          state.simulationRuntimeAgentInstance = newInstance;
        } else {
          clearSimulationRuntimeReadiness();
        }
      } else if (state.simulationMode!=='neurocle' && !nowRunning && !data.runtimePreloaded && !wasRunning) {
        if (!wasConnected) clearSimulationLoadedWorkspaces({ render:true });
        else clearSimulationRuntimeReadiness();
      }
      if (!wasConnected || restarted) {
        connectSimulationEvents();
        if (vpdlAvailable && state.simulationMode!=='neurocle') checkSimulationRuntime({ silent:true, reason:'agent-start' });
      } else if (!state.simulationEvents) connectSimulationEvents();
    } catch (_) {
      state.simulationAgentPollFailures += 1;
      if (!wasConnected || state.simulationAgentPollFailures >= 2) {
        markSimulationAgentOffline(await localAgentOfflineMessage());
      }
    } finally {
      state.simulationAgentPollInFlight = false;
      if (state.page === 'simulation') {
        const changed = previousSignature !== JSON.stringify(state.simulationAgent || {});
        if (changed) updateSimulationAgentDom();
        else updateSimulationStatusDom();
      }
    }
  }

// @resume
  const NEUROCLE_CONFIG_KEY='visionqc-neurocle-config-v1';
  let neurocleForm=null,neuroclePicking=false,neurocleStatus=null,neurocleActiveRunId="",neurocleStatusRenderKey="";
  let neurocleStartJobId='';
  const neurocleHeatmapLimits = {
    heatmapAlpha: {defaultValue:55, max:100},
    heatmapAlphaCut: {defaultValue:25, max:255}
  };
  function neurocleHeatmapValue(field, value) {
    const {defaultValue, max} = neurocleHeatmapLimits[field];
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return defaultValue;
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(0, Math.round(number))) : defaultValue;
  }
  // 동시 실행 모델 수: .net만 1~5 범위로 병렬 실행한다. .nrfc Flowchart는 단계 순서대로 실행하므로
  // .nrfc·.nrpd·혼합·모델 미선택이면 요청은 항상 1이다. 저장된 .net 선호값은 덮어쓰지 않는다.
  const NEUROCLE_MAX_PARALLELISM = 5;
  function neurocleStoredParallelism(value) {
    const number = Number(value);
    return Number.isInteger(number) && number >= 1 && number <= NEUROCLE_MAX_PARALLELISM ? number : 1;
  }
  function neurocleParallelismScope() {
    const form = ensureNeurocleForm();
    const paths = Object.values(form.positions).filter(position => position.enabled)
      .flatMap(position => position.models.map(model => String(model.path || '').trim()));
    if (!paths.some(Boolean)) return 'none';
    return paths.every(path => /\.net$/i.test(path)) ? 'net' : 'sequential';
  }
  // 연결된 Agent의 Native Status가 netParallelism 기능과 maxParallelism을 알릴 때만 2 이상을 허용한다.
  // 이전 Agent는 값을 받아도 무시하고 순차 실행할 수 있으므로 미연결·미지원·미확인이면 1(순차)로 요청한다.
  function neurocleAgentParallelismLimit() {
    if (state.simulationAgent?.status !== 'connected') return 0;
    const capabilities = Array.isArray(neurocleStatus?.capabilities) ? neurocleStatus.capabilities : [];
    const max = Number(neurocleStatus?.maxParallelism);
    return capabilities.includes('netParallelism') && Number.isInteger(max) && max >= 1 ? Math.min(NEUROCLE_MAX_PARALLELISM, max) : 0;
  }
  function neurocleParallelismEditable() {
    return neurocleParallelismScope() === 'net' && neurocleAgentParallelismLimit() > 1;
  }
  function neurocleEffectiveParallelism() {
    const limit = neurocleParallelismScope() === 'net' ? neurocleAgentParallelismLimit() : 0;
    return limit ? Math.min(limit, neurocleStoredParallelism(ensureNeurocleForm().parallelism)) : 1;
  }
  function neurocleParallelismNote() {
    const scope = neurocleParallelismScope(), saved = neurocleStoredParallelism(ensureNeurocleForm().parallelism);
    const kept = saved > 1 ? ` 저장한 .net 설정 ${saved}은 유지됩니다.` : '';
    if (scope === 'none') return '모델 선택 전 · 1(순차)로 요청합니다.';
    if (scope !== 'net') return `.nrfc Flowchart·.nrpd·혼합 선택 또는 빈 모델 경로 · 1(순차)로 실행합니다.${kept}`;
    const limit = neurocleAgentParallelismLimit();
    if (limit) return `.net 모델 · 최대 ${limit}개까지 제한해 동시 실행합니다. 변경해도 모델을 다시 로드하지 않습니다.`;
    if (state.simulationAgent?.status !== 'connected') return `Agent 연결 확인 전 · 1(순차)로 표시합니다.${kept}`;
    return `현재 Agent는 .net 동시 실행을 지원하지 않아 1(순차)로 실행합니다. Agent 업데이트 후 사용할 수 있습니다.${kept}`;
  }
  function neurocleDurationText(ms) {
    return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
  }
  // Agent가 완료 상태에 함께 보낸 benchmark만 표시한다. 진행 중·중지·실패 상태나 형식이 맞지 않으면
  // 숨기고, 보고서는 전체 로컬 경로 대신 파일 이름만 보여 준다(파일을 직접 읽지 않는다).
  function neurocleBenchmarkSummary(status = neurocleStatus) {
    const bench = status?.benchmark;
    if (!bench || typeof bench !== 'object' || Array.isArray(bench) || status.busy || status.stage !== 'completed') return null;
    const metric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
    const count = value => Number.isInteger(value) && value >= 0 ? value : null;
    const boundedCount = value => Number.isInteger(value) && value >= 1 && value <= NEUROCLE_MAX_PARALLELISM ? value : null;
    const parallelism = boundedCount(bench.parallelism), effective = boundedCount(bench.effectiveParallelism);
    const elapsedMs = metric(bench.elapsedMs), processed = count(bench.processed);
    if (parallelism == null || elapsedMs == null || processed == null) return null;
    const loadMs = metric(bench.loadMs), predictMs = metric(bench.predictMs), speed = metric(bench.imagesPerSecond);
    const failed = count(bench.failed), total = count(bench.total), tools = count(bench.toolExecutions);
    const deviceIndex = count(bench.deviceIndex);
    const device = bench.device === 'cpu' ? 'CPU' : bench.device === 'gpu' ? (deviceIndex == null ? 'GPU' : `GPU ${deviceIndex}`) : '';
    const mode = typeof bench.mode === 'string' ? bench.mode.trim().slice(0, 40) : '';
    // 요청한 동시 실행 수는 실제 모델 수보다 클 수 있으므로, Agent가 보낸 실제 값이 있을 때만 그것을 동시 수로 표시한다.
    const concurrency = effective == null ? `요청 동시 ${parallelism}`
      : effective === parallelism ? `동시 ${effective}` : `동시 ${effective} (요청 ${parallelism})`;
    const parts = [mode, device, concurrency,
      loadMs == null ? '' : `로드 ${neurocleDurationText(loadMs)}`,
      `검사 ${neurocleDurationText(elapsedMs)}`,
      predictMs == null ? '' : `추론 요청 ${neurocleDurationText(predictMs)}`,
      speed == null ? '' : `${speed.toFixed(2)} img/s`,
      `성공 ${numberText(processed)}${failed == null ? '' : ` · 오류 ${numberText(failed)}`}${total == null ? '' : ` / 전체 ${numberText(total)}`}`,
      tools == null ? '' : `Tool 실행 ${numberText(tools)}`].filter(Boolean);
    const reportFile = typeof bench.reportFile === 'string' ? bench.reportFile.trim().split(/[\\/]/).pop() : '';
    // 리포트 오류는 로컬 경로를 파일 이름으로 줄이고 한 줄 120자로 제한한다.
    const reportError = !reportFile && typeof bench.reportError === 'string'
      ? bench.reportError.replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\s"'<>|]*/g, path => path.split(/[\\/]/).filter(Boolean).pop() || '')
        .replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    return {text:parts.join(' · '), reportFile, reportError};
  }
  function ensureNeurocleForm() {
    if(!neurocleForm){
      const value=safeJsonParse(safeStorageGet(NEUROCLE_CONFIG_KEY),{}),stored=value&&typeof value==='object'&&!Array.isArray(value)?value:{};
      neurocleForm={schemaVersion:1,engine:'neurocle',runtimeDirectory:String(stored.runtimeDirectory||''),saveFlowchartCam:stored.saveFlowchartCam!==false,
        heatmapAlpha:neurocleHeatmapValue('heatmapAlpha', stored.heatmapAlpha),
        heatmapAlphaCut:neurocleHeatmapValue('heatmapAlphaCut', stored.heatmapAlphaCut),
        fp16:stored.fp16===true,thresholdFlag:stored.thresholdFlag!==false,channels:stored.channels===1?1:3,device:stored.device==='cpu'?'cpu':'gpu',deviceIndex:safePositiveInt(stored.deviceIndex,0,255),
        parallelism:neurocleStoredParallelism(stored.parallelism),
        outputRoot:String(stored.outputRoot||''),csvMaxRows:safePositiveInt(stored.csvMaxRows,1000000,2147483647),csvSplitByDate:stored.csvSplitByDate===true,
        positions:stored.positions&&typeof stored.positions==='object'&&!Array.isArray(stored.positions)?stored.positions:{}};
    }
    const defs=simulationPositionDefs();
    for(const {key} of defs){
      const old=neurocleForm.positions[key]||{};
      neurocleForm.positions[key]={enabled:old.enabled!==false,imageRoots:normalizeImageRoots(old.imageRoots),models:(Array.isArray(old.models)&&old.models.length?old.models:[{}]).map((model)=>({id:String(model?.id||crypto.randomUUID()),path:String(model?.path||''),okClasses:Array.isArray(model?.okClasses)?model.okClasses.filter(Number.isInteger):[],scoreScale:model?.scoreScale==null?1:Number(model.scoreScale),anomalyThreshold:Number(model?.anomalyThreshold)||0,policyConfirmed:model?.policyConfirmed===true}))};
    }
    for(const key of Object.keys(neurocleForm.positions))if(!defs.some(def=>def.key===key))delete neurocleForm.positions[key];
    return neurocleForm;
  }
  function saveNeurocleForm() {safeStorageSet(NEUROCLE_CONFIG_KEY,JSON.stringify(ensureNeurocleForm()));}
  function neurocleModelDisplayLabel(model) {
    const meta=neurocleStatus?.models?.find(value=>value.id===model.id);
    if(meta?.name)return String(meta.name);
    const fileName=String(model?.path||'').trim().split(/[\\/]/).pop()||'';
    return fileName;
  }
  function neurocleSdkInfo() {
    const agent=state.simulationAgent||{};
    const connected=agent.status==='connected';
    const checking=agent.status==='checking';
    const supported=!!neurocleStatus?.apiVersion;
    const detectedDir=String(neurocleStatus?.runtimeDirectory||'').trim();
    const detectedVer=String(neurocleStatus?.sdkVersion||'').trim();
    const supportsSdkDiscovery=supported&&Object.hasOwn(neurocleStatus,'runtimeDirectory');
    const updateRequired=connected&&!supportsSdkDiscovery;
    const discoveryFailed=connected&&supportsSdkDiscovery&&!detectedDir;
    const statusClass=!connected?(checking?'checking':'offline'):(updateRequired||discoveryFailed)?'checking':'ready';
    const statusText=!connected?(checking?'Checking...':'Stopped'):updateRequired?'Connected · Agent 업데이트 필요':discoveryFailed?'Connected · SDK 미감지':'Connected';
    return {agent,connected,supported,detectedDir,detectedVer,supportsSdkDiscovery,updateRequired,discoveryFailed,statusClass,statusText};
  }
  function neurocleStageLabel(stage) {
    return ({idle:'대기',compiling:'SDK 연결 모듈 준비',loading:'모델 최적화·로드',loaded:'모델 로드 완료',scanning:'이미지 목록 확인',running:'검사 중',completed:'검사 완료',cancelled:'중지됨',failed:'실패'})[stage]||'연결 확인 중';
  }
  function neurocleDeviceMatches() {
    if (!neurocleStatus?.ready) return false;
    if (!Object.hasOwn(neurocleStatus, 'runtime')) return true;
    const form = ensureNeurocleForm();
    return neurocleStatus.runtime?.device === form.device &&
      (form.device === 'cpu' || Number(neurocleStatus.runtime.deviceIndex) === Number(form.deviceIndex));
  }

  function neurocleModelState(info) {
    if (!info.supported) return '-';
    if (!neurocleStatus?.ready) return '미로드';
    return neurocleDeviceMatches() ? '로드 완료' : '선택 장치로 다시 로드 필요';
  }

  function neurocleProgressCounts() {
    const processed = Number(neurocleStatus?.processed || 0);
    const failed = Number(neurocleStatus?.failed || 0);
    const total = Number(neurocleStatus?.total || 0);
    const attempted = processed + failed;
    return {processed, failed, total, attempted, rate:total ? Math.min(100, attempted * 100 / total) : 0};
  }

  function neurocleAgentCardHtml() {
    const info=neurocleSdkInfo();
    const sdkLabel=info.detectedVer?`v${info.detectedVer}`:info.detectedDir?'감지됨':info.discoveryFailed?'미감지':'-';
    const modelState=neurocleModelState(info);
    return `<section id="vq43-neurocle-agent-card" class="vq43-sim-agent-card ${info.statusClass}"><div class="vq43-sim-agent-title"><div><span class="vq43-sim-dot"></span><strong>Local Engine</strong></div><b id="vq43-neuro-agent-badge">${escapeHtml(info.statusText)}</b></div><div class="vq43-sim-agent-grid"><div><span>Agent</span><strong id="vq43-neuro-agent-ver">${escapeHtml(info.agent.version||'-')}</strong></div><div title="${escapeHtml(info.detectedDir||'Neuro-R SDK 자동 감지')}"><span>Neurocle SDK</span><strong id="vq43-neuro-sdk-ver">${escapeHtml(sdkLabel)}</strong></div><div><span>Model State</span><strong id="vq43-neuro-model-state">${escapeHtml(modelState)}</strong></div><div><span>GPU</span><strong id="vq43-neuro-gpu">${escapeHtml(info.agent.gpu||'-')}</strong></div></div><p id="vq43-neurocle-connection" role="status"></p></section>`;
  }
  function neuroclePolicyConfirmed() {
    const positions=Object.values(ensureNeurocleForm().positions).filter(position=>position.enabled);
    return positions.length>0&&positions.every(position=>position.models.length>0
      && position.models.every(model=>model.policyConfirmed));
  }
  function updateNeurocleConnectionDom() {
    const info=neurocleSdkInfo();
    const card=$('#vq43-neurocle-agent-card');
    if(card){
      card.className=`vq43-sim-agent-card ${info.statusClass}`;
      const badge=$('#vq43-neuro-agent-badge',card);if(badge)badge.textContent=info.statusText;
      const ver=$('#vq43-neuro-agent-ver',card);if(ver)ver.textContent=info.agent.version||'-';
      const sdk=$('#vq43-neuro-sdk-ver',card);if(sdk){sdk.textContent=info.detectedVer?`v${info.detectedVer}`:info.detectedDir?'감지됨':info.discoveryFailed?'미감지':'-';if(sdk.parentElement)sdk.parentElement.title=info.detectedDir||'Neuro-R SDK 자동 감지';}
      const modelState=$('#vq43-neuro-model-state',card);if(modelState)modelState.textContent=neurocleModelState(info);
      const gpu=$('#vq43-neuro-gpu',card);if(gpu)gpu.textContent=info.agent.gpu||'-';
    }
    const node=$('#vq43-neurocle-connection');
    if(node)node.textContent=info.connected?`Local Agent ${info.agent.version} · ${info.updateRequired?'SDK 자동 감지를 지원하는 Agent로 업데이트하세요.':neurocleStatus?.ready?('뉴로클 모델 '+neurocleModelState(info)):info.discoveryFailed?'SDK 자동 감지 실패 · 우측 Runtime에서 SDK 폴더를 선택하세요.':'뉴로클 지원 · 모델 미로드'}`:'Local Agent 미연결 · 경로를 직접 입력하거나 Agent 연결 후 선택하세요.';
    const busy=!!neurocleStatus?.busy;
    const {processed,failed,total,attempted,rate}=neurocleProgressCounts();
    const countNode=$('#vq43-neurocle-progress-count');if(countNode)countNode.textContent=`${numberText(attempted)} / ${numberText(total)}`;
    const pctNode=$('#vq43-neurocle-progress-pct');if(pctNode)pctNode.textContent=`${rate.toFixed(2)}%`;
    const barNode=$('#vq43-neurocle-progress-bar');if(barNode)barNode.style.width=`${rate}%`;
    const elapsedNode=$('#vq43-neuro-elapsed');if(elapsedNode)elapsedNode.textContent=formatDuration(neurocleStatus?.elapsedSeconds);
    const procNode=$('#vq43-neuro-processed');if(procNode)procNode.textContent=numberText(processed);
    const failedNode=$('#vq43-neuro-failed');if(failedNode)failedNode.textContent=numberText(failed);
    const totalNode=$('#vq43-neuro-total');if(totalNode)totalNode.textContent=numberText(total);
    const stageNode=$('#vq43-neuro-stage');if(stageNode)stageNode.textContent=neurocleStageLabel(neurocleStatus?.stage);
    const progress=$('#vq43-neurocle-progress');
    if(progress){
      const tag=neurocleStatus?.error?'[ERROR]':failed?'[WARN]':busy?'[RUN]':'[READY]';
      // A stop that had to end the SDK process (the in-flight image did not answer in time) leaves no loaded models.
      const unloadedNote=neurocleStatus?.stage==='cancelled'&&!busy&&!neurocleStatus?.ready?' · 모델 해제됨 (Runtime File Load 필요)':'';
      const msg=neurocleStatus?.error||`${neurocleStageLabel(neurocleStatus?.stage)}${unloadedNote} · ${numberText(attempted)} / ${numberText(total)} · ${Math.floor(neurocleStatus?.elapsedSeconds||0)}초`;
      const lastFailure=neurocleStatus?.failures?.at(-1);
      const lastError=lastFailure && [lastFailure.position,lastFailure.fileName,lastFailure.message || lastFailure.kind].filter(Boolean).join(' · ');
      progress.innerHTML=`<span>${tag}</span> ${escapeHtml(msg)}${failed && lastError ? ' · 최근 이미지 오류: '+escapeHtml(lastError) : ''}`;
    }
    const benchmarkNode=$('#vq43-neuro-benchmark');
    if(benchmarkNode){
      const summary=neurocleBenchmarkSummary(),key=summary?JSON.stringify(summary):'';
      if(benchmarkNode.dataset.benchmarkKey!==key){
        benchmarkNode.dataset.benchmarkKey=key;
        benchmarkNode.hidden=!summary;benchmarkNode.style.display=summary?'':'none';
        benchmarkNode.title=summary?'추론 요청: 모델 추론 호출 시간(통신·대기 포함)의 합계입니다.':'';
        const report=!summary?'':summary.reportFile?`리포트 파일 <code>${escapeHtml(summary.reportFile)}</code> · 선택한 Output 폴더에서 확인하세요.`
          :summary.reportError?`리포트 생성 실패 · ${escapeHtml(summary.reportError)}`:'리포트 파일 없음';
        benchmarkNode.innerHTML=summary?`<strong>Benchmark</strong> ${escapeHtml(summary.text)}<br>${report}`:'';
      }
    }
    const parallelismNote=$('#vq43-neuro-parallelism-note');if(parallelismNote)parallelismNote.textContent=neurocleParallelismNote();
    const page=$('.vq43-neurocle-page');if(!page)return;
    const actions=$('.vq43-top-actions',page);
    const actionKey=JSON.stringify([info.connected,info.agent.version]);
    if(actions&&actions.dataset.agentActionKey!==actionKey){
      actions.innerHTML=simulationTopActionsHtml();
      actions.dataset.agentActionKey=actionKey;
      bindPageControls();
    }
    page.querySelectorAll('[data-vq-action="simulation-add-position"],[data-vq-action="simulation-remove-position"],#vq43-sim-new-position-name,#vq43-sim-new-position-aliases')
      .forEach(input=>input.disabled=busy||!!state.simulationProgress?.running);
    page.querySelectorAll('[data-neuro-field],[data-neuro-enabled],[data-neuro-model-field],[data-neuro-folder-input],[data-neuro-action]').forEach(input=>{
      const action=input.dataset.neuroAction;
      input.disabled=busy||!!state.simulationProgress?.running;
      if(input.dataset.neuroField==='deviceIndex'){
        const form=ensureNeurocleForm();
        input.disabled ||= form.device==='cpu';
        const index=form.device==='cpu'?'0':String(form.deviceIndex);
        if(document.activeElement!==input && input.value!==index)input.value=index;
      }
      if(input.dataset.neuroField==='parallelism'){
        input.disabled ||= !neurocleParallelismEditable();
        const count=String(neurocleEffectiveParallelism());
        if(document.activeElement!==input && input.value!==count)input.value=count;
      }
      if(action==='stop')input.disabled=!busy;
      if(action==='start')input.disabled=input.disabled||!neurocleDeviceMatches()||!neuroclePolicyConfirmed()
        ||state.simulationAgent?.status!=='connected';
      if(action==='load')input.disabled=busy||!neurocleStatus?.apiVersion||!!state.simulationProgress?.running;
      if(action==='results')input.disabled=busy||!neurocleStatus?.runId;
      if(action==='history')input.disabled=busy||neurocleStatus?.stage!=='completed'||!neurocleStatus.runId;
      if(action==='model-remove' && ensureNeurocleForm().positions[input.dataset.neuroKey]?.models.length<2)input.disabled=true;
    });
  }
  function renderNeurocleSimulation(page=$('#vq43-page')) {
    if(!page)return;const form=ensureNeurocleForm();const info=neurocleSdkInfo();
    const positionRows=simulationPositionDefs().map(({key,label})=>{
      const p=form.positions[key];
      const modelsHtml=p.models.map(model=>{
        const modelLabel=neurocleModelDisplayLabel(model);
        const titleLabel=modelLabel?`모델 파일 · ${modelLabel}`:'모델 파일';
        return `<div class="vq43-neuro-model" data-neuro-model-id="${escapeHtml(model.id)}"><div class="vq43-sim-path"><span title="${escapeHtml(modelLabel||'모델 파일 미선택')}">${escapeHtml(titleLabel)}</span><div><input data-neuro-model-field="path" data-neuro-key="${escapeHtml(key)}" data-neuro-id="${escapeHtml(model.id)}" value="${escapeHtml(model.path)}" placeholder="뉴로클 실행용 모델 파일 (.net / .nrpd / .nrfc)" title="학습 프로젝트가 아닌 실행용 모델 파일의 원본 경로를 입력합니다. Neuro-R의 .net, GPU용 .nrpd Predictor 또는 순차 이진 분류용 .nrfc Flowchart를 선택합니다."><button type="button" data-neuro-action="model-pick" data-neuro-key="${escapeHtml(key)}" data-neuro-id="${escapeHtml(model.id)}" title="이 검사에 사용할 모델 파일 한 개를 선택합니다.">${model.path?'변경':'선택'}</button><button type="button" class="vq43-btn-red" data-neuro-action="model-remove" data-neuro-key="${escapeHtml(key)}" data-neuro-id="${escapeHtml(model.id)}" ${p.models.length<2?'disabled':''} title="이 모델 설정만 제거합니다. 원본 파일은 삭제하지 않습니다.">제거</button></div></div>${neurocleModelPolicyHtml(key,model)}</div>`;
      }).join('');
      const rootsHtml=p.imageRoots.map((path,index)=>`<div><span title="${escapeHtml(path)}">${escapeHtml(path)}</span><button type="button" class="vq43-btn" data-neuro-action="images-remove" data-neuro-key="${escapeHtml(key)}" data-neuro-index="${index}" title="이 폴더의 설정만 제거합니다. 원본 이미지는 유지합니다.">제거</button></div>`).join('')||'<p class="vq43-sim-option-note">추가한 폴더가 없습니다.</p>';
      return `<div class="vq43-sim-position-row-new vq43-neuro-position" data-neuro-position="${escapeHtml(key)}"><div class="vq43-sim-position-ident"><label class="vq43-sim-position-enable"><input type="checkbox" data-neuro-enabled="${escapeHtml(key)}" ${p.enabled?'checked':''} title="이 Position을 뉴로클 설정에 포함합니다."><strong>${escapeHtml(label)}</strong></label><button type="button" class="vq43-sim-remove-position" data-vq-action="simulation-remove-position" data-sim-key="${escapeHtml(key)}" title="Position 전체 제거">×</button></div><div class="vq43-neuro-models">${modelsHtml}<button type="button" class="vq43-btn" data-neuro-action="model-add" data-neuro-key="${escapeHtml(key)}" title="이 Position에 사용할 검사 모델을 하나 더 추가합니다.">+ 모델 추가</button></div><div class="vq43-neuro-images"><div class="vq43-sim-path"><span>Image Folder (다중 선택)</span><div><input data-neuro-folder-input="${escapeHtml(key)}" placeholder="이미지 폴더 경로 직접 입력 또는 폴더 추가" title="폴더의 전체 경로를 입력하고 추가를 누릅니다."><button type="button" data-neuro-action="images-manual" data-neuro-key="${escapeHtml(key)}" title="입력한 경로를 폴더 목록에 추가합니다.">+ 추가</button><button type="button" data-neuro-action="images-add" data-neuro-key="${escapeHtml(key)}" title="다른 경로의 폴더도 추가할 수 있습니다. 같은 이름의 폴더는 전체 경로로 구분합니다.">선택</button></div></div><div class="vq43-neuro-roots">${rootsHtml}</div></div></div>`;
    }).join('');
    const loadedModels=Array.isArray(neurocleStatus?.models)?neurocleStatus.models:[];
    const runtimeSummaryHtml=loadedModels.length
      ? `<div class="vq43-workspace-card-grid">${loadedModels.map(meta=>{const typeLabel=meta.flowchartStages?.length?'Flowchart':({1:'분류',2:'분할',7:'이상 분류',8:'이상 분할'})[meta.modelType]||meta.modelType;const detail=meta.flowchartStages?.length?meta.flowchartStages.map(stage=>stage.defectLabel).join(' → '):(meta.classes||[]).map(c=>`${c.index}: ${c.name}`).join(' / ');return `<article class="vq43-workspace-position-card ok"><header><strong>${escapeHtml(meta.name||'-')}</strong><span>${escapeHtml(String(typeLabel||'-'))}</span></header><p class="vq43-sim-option-note">${escapeHtml(detail||'클래스 정보 없음')}</p></article>`;}).join('')}</div>`
      : '<p class="vq43-note">감지된 Neuro-R SDK C# API를 사용합니다. Runtime File Load → 정상 클래스·Score 기준 확인 → Simulation Start 순서로 진행하세요. 모델에 저장된 ROI·전처리를 그대로 사용합니다.</p>';
    const {processed,failed,total,attempted,rate}=neurocleProgressCounts();
    const detectedDirDisplay=info.detectedDir||(info.updateRequired?'Agent 업데이트 필요':info.discoveryFailed?'자동 감지 실패':'Agent 연결 후 자동 감지');
    const detectedVerDisplay=info.detectedVer||(info.detectedDir?'모델 로드 후 확인':'-');
    const sdkFallbackHtml=info.connected&&info.supported
      ? `<details ${info.updateRequired||info.discoveryFailed||form.runtimeDirectory?'open':''}><summary title="표준 위치와 다른 곳에 설치된 Neuro-R SDK를 지정합니다.">SDK 폴더 수동 지정</summary><p class="vq43-sim-option-note">${info.supportsSdkDiscovery?'비워 두면 Local Agent가 SDK를 자동으로 찾습니다.':'현재 Agent에서는 SDK 경로를 직접 지정하세요.'}</p><div class="vq43-sim-path"><span>SDK / Runtime 폴더</span><div><input data-neuro-field="runtimeDirectory" value="${escapeHtml(form.runtimeDirectory)}" placeholder="Neuro-R SDK 설치 폴더" title="이 경로를 입력하면 자동 감지보다 우선합니다. 비워 두면 자동 감지를 사용합니다."><button type="button" data-neuro-action="runtime-pick" title="뉴로클 SDK·Runtime이 있는 폴더를 선택합니다.">선택</button></div></div></details>`
      : '';
    page.innerHTML=`<div class="vq43-content vq43-sim-page vq43-neurocle-page">
      <div class="vq43-topline"><div><div class="vq43-eyebrow">Neurocle Local Simulation · Web v${VERSION} · Agent v${EXPECTED_AGENT_VERSION}</div><h1 class="vq43-title">뉴로클 시뮬레이션</h1><p class="vq43-subtitle">Position별 모델·이미지와 뉴로클 Runtime 설정을 별도로 관리합니다.</p></div><div class="vq43-top-actions">${simulationTopActionsHtml()}</div></div>
      ${neurocleAgentCardHtml()}
      ${simulationModeTabsHtml('neurocle')}
      <div class="vq43-sim-layout">
        <main class="vq43-sim-maincol">
          <section class="vq43-sim-panel"><div class="vq43-sim-panel-head"><div><strong>뉴로클 시뮬레이션</strong><span>Position별 실행용 모델 파일과 검사 이미지 폴더를 설정합니다.</span></div><span class="vq43-sim-local-badge">LOCAL PC</span></div>${simulationPositionToolbar()}<div class="vq43-sim-position-list">${positionRows}</div></section>
          <section class="vq43-sim-panel vq43-sim-output-main"><div class="vq43-sim-panel-head"><div><strong>Output</strong><span>뉴로클 결과의 로컬 저장 위치</span></div></div><div class="vq43-sim-output-row"><input data-neuro-field="outputRoot" value="${escapeHtml(form.outputRoot)}" placeholder="결과 저장 폴더" title="결과 CSV와 Heatmap을 저장할 폴더의 전체 경로입니다."><button type="button" data-neuro-action="output-pick" title="뉴로클 결과 CSV를 저장할 폴더를 지정합니다.">선택</button></div><div class="vq48-output-partition"><label>CSV당 최대 행 수 <input type="number" min="1" max="2147483647" step="1" data-neuro-field="csvMaxRows" value="${form.csvMaxRows}" title="제목 행을 제외한 파일당 최대 데이터 행 수입니다. 기본값은 1,000,000입니다."></label><label class="vq43-sim-check" title="날짜별로 결과 CSV를 나누도록 설정합니다."><input type="checkbox" data-neuro-field="csvSplitByDate" ${form.csvSplitByDate?'checked':''}><span>날짜별로 파일 나누기</span></label><small>제목 행 제외 · 날짜 미확인은 별도 저장</small></div></section>
          <section class="vq43-sim-panel vq43-workspace-panel"><div class="vq43-sim-panel-head"><div><strong>Model Runtime Structure</strong><span>Runtime File Load 완료 후 모델 클래스·Flowchart 구조를 표시합니다.</span></div><button type="button" class="vq43-btn vq43-btn-blue" data-neuro-action="load" title="SDK 연결 모듈을 준비하고 선택 모델의 실제 클래스 정보를 읽습니다.">Runtime File Load</button></div>${runtimeSummaryHtml}</section>
          <section class="vq43-sim-panel"><div class="vq43-sim-panel-head"><div><strong>Simulation Status</strong><span>뉴로클 검사 진행 상태 및 결과 작업</span></div><div class="vq43-sim-status-actions"><button type="button" class="vq43-btn" data-neuro-action="results" title="현재 뉴로클 결과를 에이전트에서 집계하여 대시보드에 표시합니다.">결과 보기</button><button type="button" class="vq43-btn" data-neuro-action="history" title="완료된 현재 결과를 검사 이력 DB에 저장합니다.">DB 저장</button><button type="button" class="vq43-btn vq43-btn-red" data-neuro-action="stop" title="진행 중인 뉴로클 작업만 중지합니다.">Stop</button><button type="button" class="vq43-btn vq43-btn-blue" data-neuro-action="start" title="로드된 모델과 확인한 정상 클래스 기준으로 이미지 검사를 시작합니다.">Simulation Start</button></div></div><div class="vq43-sim-progress-head"><strong id="vq43-neurocle-progress-count">${numberText(attempted)} / ${numberText(total)}</strong><b id="vq43-neurocle-progress-pct">${rate.toFixed(2)}%</b></div><div class="vq43-sim-progress"><i id="vq43-neurocle-progress-bar" style="width:${rate}%"></i></div><div class="vq43-sim-log" id="vq43-neurocle-progress" role="status"></div><div id="vq43-neuro-benchmark" class="vq43-sim-option-note" role="status" hidden style="display:none"></div></section>
          <section class="vq43-sim-panel vq43-sim-execution"><div class="vq43-sim-panel-head"><div><strong>Progress Log</strong><span>Local Neurocle 상세 진행상황 · 최대 1,500줄</span></div><div class="vq43-log-controls"><label><input id="vq43-sim-log-autoscroll" type="checkbox" ${state.simulationAutoScroll!==false?'checked':''}> Auto Scroll</label><button type="button" data-vq-action="simulation-log-clear">Clear</button></div></div><div class="vq43-sim-runtime-metrics"><div><span>Elapsed</span><b id="vq43-neuro-elapsed">${formatDuration(neurocleStatus?.elapsedSeconds)}</b></div><div><span>검사 성공</span><b id="vq43-neuro-processed">${numberText(processed)}</b></div><div><span>이미지 오류</span><b id="vq43-neuro-failed">${numberText(failed)}</b></div><div><span>Total</span><b id="vq43-neuro-total">${numberText(total)}</b></div><div><span>Stage</span><b id="vq43-neuro-stage">${escapeHtml(neurocleStageLabel(neurocleStatus?.stage))}</b></div></div><div id="vq43-sim-detail-log" class="vq43-sim-detail-log">${state.neurocleLogs.map(simulationLogLineHtml).join('')}</div></section>
        </main>
        <aside class="vq43-sim-options">
          <div class="vq43-sim-options-head"><div><strong>Simulation Options</strong><span>뉴로클 Runtime 상세 설정</span></div><div><button type="button" data-neuro-action="save" title="뉴로클 설정을 이 브라우저에 저장합니다. VPDL 설정은 변경하지 않습니다.">설정 저장</button></div></div>
          <div class="vq43-sim-options-scroll">
            <section class="vq43-sim-option-section"><h3>Neurocle SDK / Runtime</h3><div class="vq43-sim-option-grid"><label class="vq43-sim-option-field"><span>감지된 SDK</span><input value="${escapeHtml(detectedDirDisplay)}" title="${escapeHtml(info.detectedDir||'Neuro-R SDK 자동 감지 경로')}" readonly></label><label class="vq43-sim-option-field"><span>SDK 버전</span><input value="${escapeHtml(detectedVerDisplay)}" title="모델 로드 시 실제로 연결한 Neuro-R Runtime 버전입니다." readonly></label></div>${sdkFallbackHtml}</section>
            <section class="vq43-sim-option-section"><h3>Execution / Device</h3><div class="vq43-sim-option-grid"><label class="vq43-sim-option-field"><span>실행 장치</span><select data-neuro-field="device" title="뉴로클 모델 실행에 사용할 CPU 또는 GPU를 지정합니다."><option value="gpu" ${form.device==='gpu'?'selected':''}>GPU</option><option value="cpu" ${form.device==='cpu'?'selected':''}>CPU</option></select></label><label class="vq43-sim-option-field"><span>GPU 번호</span><input data-neuro-field="deviceIndex" type="number" min="0" step="1" value="${escapeHtml(String(form.deviceIndex))}" title="GPU 모드에서 사용할 장치 번호입니다. Neuro-R CUDA GPU의 장치 번호입니다. CPU 모드에서는 0을 사용합니다."></label><label class="vq43-sim-option-field"><span>동시 실행 모델 수</span><input data-neuro-field="parallelism" type="number" min="1" max="${NEUROCLE_MAX_PARALLELISM}" step="1" value="${neurocleEffectiveParallelism()}" ${neurocleParallelismEditable()?'':'disabled'} aria-describedby="vq43-neuro-parallelism-note" title="동시 실행을 지원하는 Agent에서 활성 Position의 모델이 모두 .net일 때만 1~${NEUROCLE_MAX_PARALLELISM}개를 제한해 동시에 실행합니다. .nrfc Flowchart는 단계 순서대로 실행하므로 .nrfc·.nrpd·혼합 선택이나 모델 미선택 시 1(순차)로 실행하며, 저장한 .net 값은 유지됩니다. 변경해도 모델을 다시 로드하지 않습니다."></label><label class="vq43-sim-option-field"><span>이미지 채널</span><select data-neuro-field="channels" title="SDK Input.extend에 전달할 채널 수입니다. 학습 조건에 맞춰 선택하세요."><option value="3" ${form.channels===3?'selected':''}>3 채널</option><option value="1" ${form.channels===1?'selected':''}>1 채널 (회색조)</option></select></label><label class="vq43-sim-check" title="Neuro-R 모델에 저장된 Threshold를 SDK에서 적용합니다."><input type="checkbox" data-neuro-field="thresholdFlag" ${form.thresholdFlag?'checked':''}><span>모델 Threshold 적용</span></label><label class="vq43-sim-check" title="모델 최적화 시 FP16 사용 여부입니다. 기본은 FP32입니다."><input type="checkbox" data-neuro-field="fp16" ${form.fp16?'checked':''}><span>FP16</span></label></div><p id="vq43-neuro-parallelism-note" class="vq43-sim-option-note">${escapeHtml(neurocleParallelismNote())}</p><p class="vq43-sim-option-note">분류·분할·이상 분류·이상 분할 모델을 지원합니다. 첫 모델 최적화에는 몇 분이 걸릴 수 있습니다.</p></section>
            <section class="vq43-sim-option-section"><h3>Heatmap</h3><label class="vq43-sim-check" title="뉴로클 Flowchart에서 불량이 확정된 단계의 CAM을 저장합니다. 적용하려면 Runtime File Load를 다시 실행합니다."><input type="checkbox" data-neuro-field="saveFlowchartCam" ${form.saveFlowchartCam?'checked':''}><span>NG Heatmap 저장 (CAM)</span></label>
              <div class="vq43-sim-option-grid">
                <label class="vq43-sim-option-field"><span>HeatMap Alpha % (불투명도)</span><input data-neuro-field="heatmapAlpha" type="number" min="0" max="100" step="1" value="${form.heatmapAlpha}" title="다음 검사에서 저장할 히트맵의 불투명도입니다. 0%이면 원본만 보이고 100%이면 히트맵 색상이 가장 진합니다."></label>
                <label class="vq43-sim-option-field"><span>Alpha Cut (표시 하한)</span><input data-neuro-field="heatmapAlphaCut" type="number" min="0" max="255" step="1" value="${form.heatmapAlphaCut}" title="다음 검사에서 이 값보다 강도가 낮은 히트맵 픽셀을 숨깁니다. 0부터 255까지 지정할 수 있습니다."></label>
              </div>
            </section>
          </div>
        </aside>
      </div>
    </div>`;
    updateNeurocleConnectionDom();bindNeurocleControls(page);bindPageControls();bindSimulationLogControls(page);bindSimulationOptionsScrollState();
  }
  function neurocleModelPolicyHtml(key,model) {
    const meta=neurocleStatus?.models?.find(value=>value.id===model.id);if(!meta)return '';
    if (meta.flowchartStages?.length) return neurocleFlowchartPolicyHtml(key, model, meta);
    const attr=`data-neuro-key="${escapeHtml(key)}" data-neuro-id="${escapeHtml(model.id)}"`;
    return `<div class="vq43-neuro-policy"><strong>${escapeHtml(meta.name)} · ${({1:'분류',2:'분할',7:'이상 분류',8:'이상 분할'})[meta.modelType]||meta.modelType}</strong><p>${(meta.classes||[]).map(value=>`${value.index}: ${escapeHtml(value.name)}`).join(' / ')}</p>${meta.modelType===7?`<label>NG 원시 점수 기준 <input type="number" step="any" data-neuro-model-field="anomalyThreshold" ${attr} value="${model.anomalyThreshold}" title="이상 분류는 원시 점수가 이 값 이상이면 NG로 판정합니다."></label>`:`<label>정상 클래스 번호 <input data-neuro-model-field="okClasses" ${attr} value="${escapeHtml(model.okClasses.join(', '))}" placeholder="예: 0 또는 0, 2" title="위 실제 클래스 중 정상으로 판정할 번호를 쉼표로 구분합니다. 임의로 정상 클래스를 지정하지 않습니다."></label>`}<label>Score 배율 <input type="number" min="0.000001" step="any" data-neuro-model-field="scoreScale" ${attr} value="${model.scoreScale}" title="대시보드 Score = SDK 원시 Score ÷ 배율. 확률 0~1이면 1입니다. 분류는 정상 외 클래스의 최대 확률, 분할은 정상 외 Blob의 최대 확률입니다. 원시 점수는 CSV에도 보존합니다."></label><label class="vq43-sim-check" title="정상 클래스·원시 점수 기준·Score 배율을 확인했습니다."><input type="checkbox" data-neuro-model-field="policyConfirmed" ${attr} ${model.policyConfirmed?'checked':''}><span>판정 기준 확인</span></label></div>`;
  }
  function neurocleFlowchartPolicyHtml(key, model, meta) {
    const stages = meta.flowchartStages.map(stage => escapeHtml(stage.defectLabel)).join(' → ');
    return `<div class="vq43-neuro-policy">
      <strong>${escapeHtml(meta.name)} · Flowchart</strong>
      <p>${stages}</p>
      <p>각 단계가 OK일 때 다음 단계로 진행합니다. NG는 첫 불량 단계의 확률, 전체 OK는 검사한 단계의 최대 불량 확률을 Score로 사용합니다.</p>
      <label class="vq43-sim-check" title="Flowchart의 검사 순서와 불량 판정·Score 기준을 확인했습니다."><input type="checkbox" data-neuro-model-field="policyConfirmed"
        data-neuro-key="${escapeHtml(key)}" data-neuro-id="${escapeHtml(model.id)}"
        ${model.policyConfirmed?'checked':''}><span>판정 기준 확인</span></label>
    </div>`;
  }
  function neurocleRequest() {
    const form=ensureNeurocleForm();return {...form,positions:simulationPositionDefs().filter(p=>form.positions[p.key].enabled).map(p=>{const position=form.positions[p.key];return {...position,key:p.key,name:p.label,models:position.models.map(model=>({...model,name:neurocleModelDisplayLabel(model)}))};}),deviceIndex:form.device==='cpu'?0:form.deviceIndex,parallelism:neurocleEffectiveParallelism(),namingProfile:state.namingProfile,exclusionFolderNames:exclusionSettings().names,webVersion:VERSION};
  }
  function acceptNeurocleStatus(value) {
    const previous=neurocleStatus;
    neurocleStatus=value;const key=JSON.stringify({job:value?.jobId||'',models:value?.models||[],runtime:value?.runtime,apiVersion:value?.apiVersion||'',supportsSdkDiscovery:neurocleSdkInfo().supportsSdkDiscovery,runtimeDirectory:value?.runtimeDirectory||'',sdkVersion:value?.sdkVersion||''}),changed=key!==neurocleStatusRenderKey;neurocleStatusRenderKey=key;
    if(state.page==='simulation'&&state.simulationMode==='neurocle'&&changed)renderNeurocleSimulation();
    updateNeurocleConnectionDom();
    if(value.stage&&value.stage!=='idle'&&(value.stage!==previous?.stage||value.jobId!==previous?.jobId)){
      const count=value.total?(' · '+numberText(neurocleProgressCounts().attempted)+' / '+numberText(value.total)):'';
      appendSimulationLog({level:value.error?'ERROR':'INFO',message:value.error||neurocleStageLabel(value.stage)+count},'neurocle');
    }
    if(!value.runId||!['running','completed','cancelled','failed'].includes(value.stage))return;
    // A short run can finish before the first status response that includes its run ID.
    const completedRequestedJob=value.stage==='completed'&&neurocleStartJobId&&value.jobId===neurocleStartJobId;
    if(value.stage==='running'||completedRequestedJob)neurocleActiveRunId=value.runId;
    if(value.runId!==neurocleActiveRunId)return;
    state.simulationLiveRunId=value.runId;
    syncAgentSimulation({mode:'neurocle',simulationRunId:value.runId,processed:value.processed,resultCsv:value.outputFiles?.[0]||''},!value.busy);
  }
  async function runNeurocleApiAction(action, historyRunId=neurocleStatus?.runId) {
    if(state.simulationAgent?.status!=='connected')return showToast('Local Agent 연결이 필요합니다.',true);
    try {
      if(action==='results'){
        const run=neurocleStatus;
        if(!run?.runId)throw new Error('표시할 검사 결과가 없습니다.');
        state.simulationLiveRunId=run.runId;state.simulationSyncedRunId='';
        await syncAgentSimulation({mode:'neurocle',simulationRunId:run.runId,processed:run.processed,resultCsv:run.outputFiles?.[0]||''},true);
        if(state.simulationSyncedRunId===run.runId&&state.remoteAnalysis?.runId===run.runId)setPage('main');
        return;
      }
      if(action==='history'){
        const runId=historyRunId;
        if(!runId)throw new Error('저장할 뉴로클 검사 결과가 없습니다.');
        const result=await agentFetch('/api/neurocle/save-history',{method:'POST',timeout:120000,body:{runId,decision:'save'}});if(!result?.ok)throw new Error(result?.error||'DB 저장 실패');
        if(state.remoteAnalysis?.runId===runId)state.remoteAnalysis.saved=true;state.historyLoaded=false;showToast('뉴로클 결과를 검사 이력 DB에 저장했습니다.');return;
      }
      if(action==='start'){
        if(!neurocleDeviceMatches())throw new Error('선택 장치로 모델을 다시 로드하세요.');
        if(!neuroclePolicyConfirmed())throw new Error('활성 Position의 모든 모델 판정 기준을 확인하세요.');
        await refreshActualNgFolders(true,false);
      }
      const request=neurocleRequest(),result=await agentFetch(`/api/neurocle/${action}`,{method:'POST',timeout:15000,body:request});
      if(!result?.ok)throw new Error(result?.error||'뉴로클 요청 실패');
      if(action==='load'){for(const position of Object.values(ensureNeurocleForm().positions))for(const model of position.models)model.policyConfirmed=false;saveNeurocleForm();}
      if(action==='start'){
        prepareLiveSimulationData({mode:'neurocle',positions:request.positions.map(p=>({displayName:p.name}))});
        neurocleActiveRunId='';
        neurocleStartJobId=result.jobId||'';
      }
      acceptNeurocleStatus({...neurocleStatus,...result,...(action==='load'?{ready:false,busy:true,models:[]} : {}),stage:action==='load'?'compiling':'scanning',error:''});
      await pollSimulationAgentStatus();
    }catch(error){showToast(`뉴로클: ${error.message}`,true);}
  }
  function bindNeurocleControls(root) {
    root.querySelectorAll('[data-neuro-field],[data-neuro-enabled],[data-neuro-model-field]').forEach(input=>{
      const sync=event=>{if(state.simulationProgress?.running||neurocleStatus?.busy)return;const form=ensureNeurocleForm();
        if(input.dataset.neuroEnabled)form.positions[input.dataset.neuroEnabled].enabled=input.checked;
        else if(input.dataset.neuroModelField){const model=form.positions[input.dataset.neuroKey]?.models.find(model=>model.id===input.dataset.neuroId);if(model){const field=input.dataset.neuroModelField;model[field]=field==='okClasses'?input.value.split(/[ ,]+/).filter(Boolean).map(Number):field==='policyConfirmed'?input.checked:['scoreScale','anomalyThreshold'].includes(field)?Number(input.value):input.value;if(field!=='policyConfirmed'){model.policyConfirmed=false;input.closest('.vq43-neuro-model')?.querySelector('[data-neuro-model-field="policyConfirmed"]')?.removeAttribute('checked');const confirmation=input.closest('.vq43-neuro-model')?.querySelector('[data-neuro-model-field="policyConfirmed"]');if(confirmation)confirmation.checked=false;}}}
        else if(Object.hasOwn(neurocleHeatmapLimits,input.dataset.neuroField)){
          const field=input.dataset.neuroField;
          form[field]=neurocleHeatmapValue(field,input.value);
          if(event.type==='change')input.value=String(form[field]);
        }
        else if(input.dataset.neuroField==='parallelism'){
          if(!neurocleParallelismEditable())return;
          const number=Number(input.value);
          if(input.value.trim()&&Number.isFinite(number))form.parallelism=Math.min(NEUROCLE_MAX_PARALLELISM,Math.max(1,Math.round(number)));
          if(event.type==='change')input.value=String(neurocleEffectiveParallelism());
        }
        else {const field=input.dataset.neuroField;form[field]=input.type==='checkbox'?input.checked:input.type==='number'?safePositiveInt(input.value,field==='csvMaxRows'?1000000:0,field==='csvMaxRows'?2147483647:255):field==='channels'?Number(input.value):input.value;}
        saveNeurocleForm();updateNeurocleConnectionDom();};input.oninput=sync;input.onchange=sync;
    });
    root.querySelectorAll('[data-neuro-action]').forEach(button=>button.onclick=()=>runNeurocleAction(button));
  }
  async function runNeurocleAction(button) {
    if(neuroclePicking)return;
    if(button.dataset.neuroAction==='stop'){try{const result=await agentFetch('/api/neurocle/stop',{method:'POST',body:{}});if(!result?.ok)throw new Error(result?.error||'중지 요청 실패');await pollSimulationAgentStatus();}catch(error){showToast(error.message,true);}return;}
    if(state.simulationProgress?.running||neurocleStatus?.busy)return;
    const form=ensureNeurocleForm(),action=button.dataset.neuroAction,key=button.dataset.neuroKey,p=form.positions[key];
    const addRoots=paths=>{p.imageRoots=normalizeImageRoots([...p.imageRoots,...paths]);saveNeurocleForm();renderNeurocleSimulation();};
    if(['load','start','results','history'].includes(action))return runNeurocleApiAction(action);
    if(action==='save'){saveNeurocleForm();return showToast('뉴로클 설정을 저장했습니다. 모델을 로드하고 정상 클래스·Score 기준을 확인하세요.');}
    if(action==='model-add'){p.models.push({id:crypto.randomUUID(),path:'',okClasses:[],scoreScale:1,anomalyThreshold:0,policyConfirmed:false});saveNeurocleForm();return renderNeurocleSimulation();}
    if(action==='model-remove'){if(p.models.length>1)p.models=p.models.filter(model=>model.id!==button.dataset.neuroId);saveNeurocleForm();return renderNeurocleSimulation();}
    if(action==='images-remove'){p.imageRoots.splice(Number(button.dataset.neuroIndex),1);saveNeurocleForm();return renderNeurocleSimulation();}
    if(action==='images-manual'){const input=[...$('#vq43-page').querySelectorAll('[data-neuro-folder-input]')].find(input=>input.dataset.neuroFolderInput===key);const path=input?.value.trim();if(path)addRoots([path]);return;}
    if(state.simulationAgent?.status!=='connected')return showToast('파일·폴더 선택에는 Local Agent 연결이 필요합니다. 경로는 직접 입력할 수 있습니다.',true);
    try{
      neuroclePicking=true;button.disabled=true;
      const isModel=action==='model-pick',field=action==='runtime-pick'?'runtimeDirectory':'outputRoot';
      const picked=await requestSimulationPicker(isModel?'/api/pick/file':'/api/pick/folder',{...(isModel?{fileType:'neurocle-model'}:{}),multiple:action==='images-add',initialPath:isModel?p.models.find(model=>model.id===button.dataset.neuroId)?.path:action==='images-add'?p.imageRoots[0]:form[field]});
      if(!picked?.ok)return;const paths=picked.paths?.length?picked.paths:picked.path?[picked.path]:[];if(!paths.length)return;
      const current=ensureNeurocleForm(),position=current.positions[key];
      if(action==='images-add'){if(!position)return;position.imageRoots=normalizeImageRoots([...position.imageRoots,...paths]);}
      else if(isModel){const model=position?.models.find(model=>model.id===button.dataset.neuroId);if(!model)return;model.path=paths[0];}
      else current[field]=paths[0];saveNeurocleForm();
      if(state.page==='simulation'&&state.simulationMode==='neurocle')renderNeurocleSimulation();
    }catch(error){showToast(`뉴로클 경로 선택 실패: ${error.message}`,true);}finally{neuroclePicking=false;if(button.isConnected)button.disabled=false;}
  }

export {
  neuroclePicking,
  neurocleStatus,
  pollSimulationAgentStatus,
  renderNeurocleSimulation,
  runNeurocleApiAction,
  updateNeurocleConnectionDom
};
