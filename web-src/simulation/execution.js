import { runtimeLogPlan, runtimeMonitorText, runtimeSdkHtml } from "./runtime-log.js";
import { agentFetch } from "../platform/agent.js";
import { state } from "../app/state.js";
import { showToast } from "../app/shell.js";
import { checkSimulationRuntime, launchSimulationAgent, offerSimulationHistorySave } from "../platform/monitor.js";
import { EXPECTED_AGENT_VERSION } from "../app/config.js";
import {
  applySimulationLockDom,
  ensureSimulationForm,
  flushSimulationControls,
  persistSimulationForm
} from "./form.js";
import { requiredSimulationWorkspaceTargets, workspacePathMatches } from "../workspace/inspection.js";
import { buildSimulationRequest } from "./request.js";
import { clearSimulationRuntimeReadiness, isCompatiblePreloadedRuntime, prepareLiveSimulationData } from "./run.js";
import { refreshActualNgFolders } from "../analysis/actual-ng.js";
import { appendSimulationLog, formatDuration } from "./status.js";
import { rebuildModel } from "../analysis/model.js";
import { syncSimulationLiveResults } from "./results.js";
import { $, escapeHtml, numberText } from "../shared/format.js";
  async function requestSimulationStart(request, previousRunId) {
    try {
      return await agentFetch('/api/simulation/start', { method:'POST', body:request, timeout:60000 });
    } catch (error) {
      if (!['REQUEST_TIMEOUT','AGENT_NETWORK'].includes(error.code)) throw error;
      // A lost acknowledgement does not cancel the Agent run. Never resend a start.
      try {
        const actual = await agentFetch('/api/simulation/state', { timeout:15000 });
        if (actual.simulationRunId && actual.simulationRunId !== previousRunId)
          return { ok:!actual.error, error:actual.error, state:actual };
      } catch (_) { }
      const uncertain = new Error('Simulation 시작 응답이 지연되고 있습니다. Agent 실행 상태를 확인 중입니다.');
      uncertain.code = 'SIMULATION_START_UNCONFIRMED';
      throw uncertain;
    }
  }

  async function startSimulation() {
    if(state.simulationMode==='neurocle')return showToast('뉴로클 API 문서와 SDK 연동을 확인한 후 검사를 실행할 수 있습니다.',true);
    if (state.simulationStartPending || state.simulationProgress?.running) {
      showToast('Simulation 시작 요청이 이미 처리 중이거나 실행 중입니다.');
      return;
    }
    if (state.simulationAgent.status !== 'connected') { launchSimulationAgent(); return; }
    if (state.simulationProgress?.historyDecision === 'pending') {
      offerSimulationHistorySave(state.simulationProgress);
      showToast('이전 Simulation 결과의 DB 저장 여부를 먼저 선택하세요.', true); return;
    }
    if (state.simulationAgent.version !== EXPECTED_AGENT_VERSION) {
      showToast(`완료 후 DB 저장 선택에는 Agent ${EXPECTED_AGENT_VERSION}가 필요합니다. Agent를 업데이트하세요.`, true); return;
    }
    if (state.simulationAgent.vpdlAvailable === false) { showToast('VPDL이 설치되어 있지 않아 Simulation을 실행할 수 없습니다.', true); return; }
    if (state.simulationWorkspaceLoading) { showToast('Runtime File Load가 끝날 때까지 기다려 주세요.', true); return; }
    state.simulationStartPending = true;
    applySimulationLockDom();
    try {
      flushSimulationControls();
      persistSimulationForm();
      const targets = requiredSimulationWorkspaceTargets();
      const notReady = targets.filter((target) => !target.path || !target.info?.ok || !workspacePathMatches(target.info.path, target.path));
      if (notReady.length) throw new Error(`Runtime File Load를 먼저 완료하세요: ${notReady.map((target) => `${target.displayName} ${target.kind.toUpperCase()}`).join(', ')}`);
      const request = buildSimulationRequest();
      if (!request.positions.length) throw new Error('현재 시뮬레이션 모드에서 사용할 Position을 1개 이상 체크하세요.');
      if (request.mode === 'green' && (request.green.originalProcess || request.green.disableTensorRt || request.green.freshRuntime || request.green.detailedDiagnostics || request.green.disableOptimizedGpuMemory) && state.simulationAgent.version !== EXPECTED_AGENT_VERSION) {
        throw new Error(`Green 호환 옵션은 Agent ${EXPECTED_AGENT_VERSION}에서 확인되었습니다. 먼저 해당 Agent로 업데이트하세요.`);
      }
      const runtimeReady = !!state.simulationRuntimeToken &&
        isCompatiblePreloadedRuntime(request) &&
        state.simulationRuntimeAgentInstance === String(state.simulationAgent.instanceId || '') &&
        state.simulationAgent.runtimePreloaded !== false &&
        (!state.simulationAgent.runtimePreloadToken || state.simulationAgent.runtimePreloadToken === state.simulationRuntimeToken);
      if (!runtimeReady) {
        clearSimulationRuntimeReadiness();
        throw new Error('현재 설정과 일치하는 사전 로드 Runtime이 없습니다. Workspace Runtime Structure의 Runtime File Load를 다시 실행하세요.');
      }
      const runtime = await checkSimulationRuntime({ silent:true, reason:'simulation-start' });
      if (!runtime?.ok) throw new Error(runtime?.error || 'Simulation 시작 전 Runtime/License 확인 실패');
      if (runtime.preloaded === false || (runtime.token && runtime.token !== state.simulationRuntimeToken)) {
        clearSimulationRuntimeReadiness();
        throw new Error('Agent의 Runtime 세션이 변경되었습니다. Runtime File Load를 다시 실행하세요.');
      }
      let logging;
      try {
        if (request.vpdlChain) {
          const caps = await agentFetch('/api/status',{timeout:5000});
          if (caps.vpdlChainVersion !== 1) throw Error('VPDL 체인을 지원하는 Local Agent로 업데이트한 후 다시 로드하세요.');
          const info = targets[0].info;
          if (!info.fingerprint || info.warnings?.length) throw Error(info.warnings?.join(' · ') || 'Workspace 식별 실패 · 다시 로드하세요.');
          if (!request.green.tools.length) throw Error('선택한 Stream에 판정할 Green 또는 Red Tool이 없습니다.');
        }
        logging = state.simulationMode === 'green' ? [] : runtimeLogPlan(request, ensureSimulationForm());
      }
      catch (error) {
        if (!error.storageUnavailable || !window.confirm(error.message+' 이번 실행은 추가 기록 없이 진행할까요?')) throw error;
        logging = [];
      }
      if (logging.length) {
        const caps = await agentFetch('/api/status', {timeout:5000});
        if (logging.some(s=>s.fields.some(f=>f.metric.startsWith('sdk.'))) && caps.sdkResultsVersion !== 1)
          throw Error('SDK 원본 결과와 검사 영역을 지원하는 Agent로 업데이트하세요.');
        if (!caps?.ok || caps.runtimeLogVersion !== 1 || caps.instanceId !== state.simulationAgent.instanceId)
          throw Error('이 Agent는 선택 기록을 지원하지 않습니다. 설정을 초기화하거나 Agent를 확인하세요.');
        if (request.parallelPositions && request.positions.length > 1) throw Error('선택 기록은 Position 병렬 실행을 끄고 사용하세요.');
        request.runtimeLogJson = JSON.stringify(logging);
      }
      await refreshActualNgFolders(true, false);
      document.querySelector('.vq-roi')?.resetResult?.();
      prepareLiveSimulationData(request);
      appendSimulationLog({level:'START',message:`Simulation 시작 요청 · Mode=${request.vpdlChain?'VPDL':request.mode} · Position=${request.positions.map(p=>p.displayName).join(', ')} · Batch=${request.mode==='blue'?request.blue.printEvery:request.green.printEvery}`});
      state.simulationProgress = { ...state.simulationProgress, running:true, message:'Simulation 시작 요청 중...', error:'' };
      updateSimulationStatusDom();
      const data = await requestSimulationStart(request, String(state.simulationProgress?.simulationRunId || ''));
      if (!data.ok) throw new Error(data.error || 'Simulation 시작 실패');
      state.simulationProgress = { ...state.simulationProgress, ...(data.state || {}), running:data.state?.running !== false };
      state.simulationLiveRunId = String(data.state?.simulationRunId || '');
      if (state.simulationLiveRunId) {
        Object.values(state.resultInputs).forEach(input => { input.rows = []; });
        state.simulationLiveRows = 0;
        state.simulationDbLiveAfterImageId = 0;
        state.simulationDbLiveEnabled = true;
        rebuildModel(false);
        syncSimulationLiveResults(data.state);
      }
      updateSimulationStatusDom();
    } catch (error) {
      if (error.code === 'SIMULATION_START_UNCONFIRMED') {
        state.simulationProgress = { ...state.simulationProgress, running:true, message:error.message, error:'' };
        updateSimulationStatusDom();
        showToast(error.message);
        return;
      }
      state.simulationLiveActive = false;
      state.simulationProgress = { ...state.simulationProgress, running:false, message:'Simulation 시작 실패', error:error.message || String(error) };
      updateSimulationStatusDom();
      showToast(error.message, true);
    } finally {
      state.simulationStartPending = false;
      updateSimulationStatusDom();
    }
  }

  async function stopSimulation() {
    try { await agentFetch('/api/simulation/stop', { method:'POST', body:{}, timeout:5000 }); }
    catch (error) { showToast(`중지 실패: ${error.message}`, true); }
  }

  function updateGlobalSimulationProgress() {
    const element = $('#vq43-global-sim-progress');
    if (!element) return;
    const s = state.simulationProgress || {};
    const live = $('#vq-rl-live');
    const sdk = $('#vq-rl-sdk');
    if (sdk && sdk.dataset.instance !== String(state.simulationAgent.instanceId)) {
      sdk.dataset.instance = String(state.simulationAgent.instanceId);
      sdk.innerHTML = runtimeSdkHtml(state.simulationAgent);
    }
    if (live) live.textContent = runtimeMonitorText(s, state.simulationAgent);
    const total = Number(s.total || 0), processed = Number(s.processed || 0);
    const rate = total > 0 ? Math.min(100, Math.max(0, processed * 100 / total)) : 0;
    const active = Boolean(s.running);
    element.hidden = !active;
    element.classList.toggle('show', active);
    if (!active) return;
    const current = $('#vq43-global-sim-current'); if (current) current.textContent = s.current || s.message || '검사 중';
    const count = $('#vq43-global-sim-count'); if (count) count.textContent = `${numberText(processed)} / ${numberText(total)}`;
    const percent = $('#vq43-global-sim-percent'); if (percent) percent.textContent = `${rate.toFixed(2)}%`;
    const bar = $('#vq43-global-sim-bar'); if (bar) bar.style.width = `${rate}%`;
  }

  function updateSimulationStatusDom() {
    updateGlobalSimulationProgress();
    if (state.page !== 'simulation') return;
    const s = state.simulationProgress || {};
    const total = Number(s.total || 0), processed = Number(s.processed || 0);
    const rate = total > 0 ? Math.min(100, Math.max(0, processed * 100 / total)) : 0;
    const count = $('#vq43-sim-progress-count'); if (count) count.textContent = `${numberText(processed)} / ${numberText(total)}`;
    const pct = $('#vq43-sim-progress-pct'); if (pct) pct.textContent = `${rate.toFixed(2)}%`;
    const bar = $('#vq43-sim-progress-bar'); if (bar) bar.style.width = `${rate}%`;
    const ok = $('#vq43-sim-ok'); if (ok) ok.textContent = numberText(s.ok || 0);
    const ng = $('#vq43-sim-ng'); if (ng) ng.textContent = numberText(s.ng || 0);
    const cur = $('#vq43-sim-current'); if (cur) cur.textContent = s.current || '-';
    const live = $('#vq43-sim-live-count'); if (live) live.textContent = numberText(state.simulationLiveRows || 0);
    const log = $('#vq43-sim-log'); if (log) log.innerHTML = `<span>${s.error ? '[ERROR]' : s.running ? '[RUN]' : '[READY]'}</span> ${escapeHtml(s.message || 'Ready')}`;
    const elapsed=$('#vq43-sim-elapsed'); if(elapsed) elapsed.textContent=formatDuration(s.elapsedSeconds);
    const eta=$('#vq43-sim-eta'); if(eta) eta.textContent=formatDuration(s.etaSeconds);
    const speed=$('#vq43-sim-speed'); if(speed) speed.textContent=`${Number(s.imagesPerSecond||0).toFixed(2)} img/s`;
    const batch=$('#vq43-sim-batch'); if(batch) batch.textContent=numberText(s.batchSize || (state.simulationMode==='blue'?ensureSimulationForm().blue.printEvery:ensureSimulationForm().green.printEvery));
    const start = $('#vq43-sim-start'); if (start) start.disabled = !!s.running || state.simulationAgent.status !== 'connected';
    const stop = $('#vq43-sim-stop'); if (stop) stop.disabled = !s.running;
    applySimulationLockDom();
  }

  function simulationModeLabel(mode) {
    if (mode === 'vpdl') return 'VPDL';
    if (mode === 'neurocle') return '뉴로클 시뮬레이션';
    if (mode === 'green') return 'Green Simulation';
    if (mode === 'blue') return 'Blue Crop';
    return 'Integrated Simulation';
  }

export {
  requestSimulationStart,
  simulationModeLabel,
  startSimulation,
  stopSimulation,
  updateGlobalSimulationProgress,
  updateSimulationStatusDom
};
