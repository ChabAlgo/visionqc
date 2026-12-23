import { state } from "../app/state.js";
import { neurocleStatus, pollSimulationAgentStatus } from "../neurocle/runtime.js";
import { showToast } from "../app/shell.js";
import { $ } from "../shared/format.js";
import { agentFetch } from "./agent.js";
import { clearSimulationRuntimeReadiness } from "../simulation/run.js";
import { appendSimulationLog, downloadFile, updateSimulationAgentDom } from "../simulation/status.js";
import { AGENT_INSTALLER_URL, EXPECTED_AGENT_VERSION } from "../app/config.js";
import { closeSimulationEvents } from "./events.js";
import { markSimulationAgentOffline } from "./connection.js";
import { ensureSimulationForm } from "../simulation/form.js";
import { renderDashboard } from "../dashboard/overview.js";
import { bindPageControls } from "../app/bindings.js";
  function startSimulationAgentMonitor() {
    if (state.simulationAgentPollTimer) return;
    pollSimulationAgentStatus();
    state.simulationAgentPollTimer = window.setInterval(pollSimulationAgentStatus, 2000);
  }

  async function switchSimulationVpdlWorker(control) {
    if (state.simulationAgent?.status !== 'connected') return showToast('먼저 Local Agent를 실행하세요.', true);
    if (state.simulationProgress?.running || neurocleStatus?.busy || state.simulationWorkspaceLoading) return showToast('Simulation 또는 Runtime File Load가 끝난 뒤 VPDL 버전을 전환하세요.', true);
    const select = $('#vq43-vpdl-worker-select');
    const apiVersion = String(select?.value || '');
    if (!apiVersion) return showToast('선택할 VPDL Worker가 없습니다.', true);
    try {
      const result = await agentFetch('/api/vpdl/select', { method:'POST', body:{ apiVersion }, timeout:5000 });
      if (!result?.ok) throw new Error(result?.error || 'VPDL Worker 전환 실패');
      if (result.restarting) {
        clearSimulationRuntimeReadiness();
        appendSimulationLog({ level:'INFO', message:`VPDL ${result.selectedVpdlVersion || apiVersion} Worker로 전환 중입니다.` });
        showToast('VPDL Worker를 전환하고 있습니다. 잠시 후 자동으로 다시 연결됩니다.');
        setTimeout(pollSimulationAgentStatus, 1200);
        setTimeout(pollSimulationAgentStatus, 2800);
      } else {
        showToast(result.message || '이미 선택된 VPDL Worker가 실행 중입니다.');
      }
    } catch (error) {
      showToast(`VPDL Worker 전환 실패: ${error.message || error}`, true);
    }
  }
  function launchSimulationAgent() {
    const detectedVersion = String(state.simulationAgent?.version || '');
    if (state.simulationAgent?.status === 'connected' && detectedVersion && detectedVersion !== '-' && detectedVersion !== EXPECTED_AGENT_VERSION) {
      downloadFile(
        AGENT_INSTALLER_URL,
        `Agent ${detectedVersion}를 종료·제거하고 ${EXPECTED_AGENT_VERSION}로 교체하는 설치 파일을 받습니다. 다운로드한 EXE를 실행하세요.`,
        'Agent 업데이트 설치 파일'
      );
      return;
    }
    // Chrome loopback-network 권한은 사용자 동작에서 요청해야 안내창이 안정적으로 표시됩니다.
    // Agent가 이미 실행 중인 경우에도 이 클릭으로 연결 권한을 다시 요청할 수 있습니다.
    pollSimulationAgentStatus();
    showToast('Local Agent 실행 및 Chrome 로컬 연결 권한을 요청합니다. Chrome 확인창이 나오면 허용하세요.');
    window.location.href = 'visionqc-agent://start';
    setTimeout(pollSimulationAgentStatus, 800);
    setTimeout(pollSimulationAgentStatus, 2200);
  }

  async function stopSimulationAgent() {
    if (state.simulationAgent.status !== 'connected') {
      showToast('실행 중인 Agent가 없습니다.');
      return;
    }
    if (!window.confirm('현재 Local Agent를 종료할까요?\n\n프로토콜 등록과 Agent 파일은 유지됩니다.')) return;
    try {
      await agentFetch('/api/agent/exit', { method:'POST', body:{}, timeout:4000 });
      closeSimulationEvents();
      markSimulationAgentOffline('사용자가 Agent를 종료했습니다.');
      state.simulationProgress = { running:false, processed:0, total:0, ok:0, ng:0, current:'-', message:'Ready', error:'' };
      showToast('Local Agent를 종료했습니다.');
    } catch (error) {
      showToast(`Agent 종료 실패: ${error.message}`, true);
    }
  }

  async function checkSimulationRuntime({ silent=false, reason='automatic' } = {}) {
    if(state.simulationMode==='neurocle')return {ok:false,error:'뉴로클 SDK 연동 정보를 먼저 확인하세요.'};
    if (state.simulationAgent?.vpdlAvailable === false)
      return { ok:false, vpdlAvailable:false, error:'VPDL이 설치되어 있지 않아 Runtime 기능을 사용할 수 없습니다.' };
    if (state.simulationRuntimeCheckPromise) return state.simulationRuntimeCheckPromise;
    state.simulationRuntimeChecking = true;
    const task = (async () => {
      const form = ensureSimulationForm();
      const mode = state.simulationMode || 'integrated';
      const opt = mode === 'blue' ? form.blue : form.green;
      try {
        const data = await agentFetch('/api/runtime/check', { method:'POST', body:{ useGpu:!!opt.useGpu, gpuDevices:String(opt.gpuDevices || '0') }, timeout:12000 });
        state.simulationAgent.license = data.license || (data.ok ? 'Runtime OK' : 'Runtime Error');
        state.simulationAgent.installedVpdl = data.installedVpdlVersion || data.vpdlVersion || state.simulationAgent.installedVpdl || '-';
        if (state.simulationAgent.runtimePreloaded)
          state.simulationAgent.vpdl = data.vpdlVersion || state.simulationAgent.installedVpdl;
        state.simulationAgent.gpu = data.gpu || state.simulationAgent.gpu;
        state.simulationAgent.message = data.ok ? (data.message || (data.preloaded ? 'Runtime 로드 완료 · 검사 시작 가능' : data.busy ? '검사 엔진 사용 중' : 'Agent 연결 확인 완료')) : (data.error || 'Runtime 확인 실패');
        updateSimulationAgentDom();
        return data;
      } catch (error) {
        state.simulationAgent.license = 'Runtime Error';
        state.simulationAgent.message = `Runtime 확인 실패: ${error.message}`;
        if (state.page === 'simulation') updateSimulationAgentDom();
        if (!silent) showToast(`Runtime 확인 실패: ${error.message}`, true);
        return { ok:false, error:error.message || String(error) };
      } finally {
        state.simulationRuntimeChecking = false;
        state.simulationRuntimeCheckPromise = null;
      }
    })();
    state.simulationRuntimeCheckPromise = task;
    return task;
  }

  function offerSimulationHistorySave(update) {
    const existing = $('#vq43-history-save-prompt');
    if (existing && (existing.dataset.runId !== String(update?.simulationRunId || '') || update?.historyDecision !== 'pending')) existing.remove();
    if (update?.running || update?.historyDecision !== 'pending' || !update?.simulationRunId || $('#vq43-history-save-prompt')) return;
    const runId = String(update.simulationRunId);
    const panel = document.createElement('section');
    panel.id = 'vq43-history-save-prompt'; panel.dataset.runId = runId;
    panel.setAttribute('role','dialog'); panel.setAttribute('aria-label','시뮬레이션 결과 DB 저장');
    panel.innerHTML = '<div><strong>시뮬레이션 완료 · DB에 올리겠습니까?</strong><p>검사 이력에 결과를 영구 저장합니다. No를 선택해도 CSV와 현재 대시보드는 유지됩니다.</p></div><button class="vq43-btn vq43-btn-green" data-history-decision="save">Yes · 저장</button><button class="vq43-btn" data-history-decision="discard">No · 저장 안 함</button><small role="status"></small>';
    panel.addEventListener('click', async event => {
      const button = event.target.closest('[data-history-decision]'); if (!button) return;
      panel.querySelectorAll('button').forEach(b=>b.disabled=true);
      try {
        const response = await agentFetch(update.mode==='neurocle'?'/api/neurocle/save-history':'/api/simulation/history-decision', {method:'POST',timeout:120000,body:{runId,decision:button.dataset.historyDecision}});
        if (!response?.ok) throw new Error(response?.error || '저장 선택을 처리하지 못했습니다.');
        if (state.simulationProgress?.simulationRunId === runId) state.simulationProgress.historyDecision = response.historyDecision;
        state.historyLoaded = false;
        panel.remove();
        if (state.page === 'main') { renderDashboard(); bindPageControls(); }
        showToast(response.historyDecision === 'saved' ? '검사 이력 DB에 저장했습니다.' : '검사 이력 DB에 저장하지 않았습니다. CSV는 유지됩니다.');
      } catch (error) { panel.querySelector('small').textContent = error.message; panel.querySelectorAll('button').forEach(b=>b.disabled=false); }
    });
    document.body.appendChild(panel);
  }

export {
  checkSimulationRuntime,
  launchSimulationAgent,
  offerSimulationHistorySave,
  startSimulationAgentMonitor,
  stopSimulationAgent,
  switchSimulationVpdlWorker
};
