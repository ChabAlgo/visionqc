import {
  applySimulationLockDom,
  ensureSimulationForm,
  flushSimulationControls,
  persistSimulationForm,
  renderSimulationPreserveScroll,
  simulationActivePositions
} from "../simulation/form.js";
import { workspaceInspectStatus } from "./queue.js";
import { state } from "../app/state.js";
import { preferredWorkspaceStream, refreshWorkspaceInspectionUi } from "./panel.js";
import { positionDefByKey } from "../settings/positions.js";
import { $ } from "../shared/format.js";
import { showToast } from "../app/shell.js";
import { appendSimulationLog } from "../simulation/status.js";
import { buildSimulationRequest } from "../simulation/request.js";
import {
  simulationGreenWorkspaceSignature,
  simulationRuntimeControlSignature,
  simulationRuntimeSignature
} from "../simulation/signatures.js";
import { agentFetch } from "../platform/agent.js";
import { RUNTIME_PRELOAD_TIMEOUT_MS } from "../app/config.js";
import { workspaceTools } from "./catalog.js";
import { syncDetectedGreenTools } from "./registration.js";
import { syncSimulationFallbackRows } from "../simulation/controls.js";
import { clearSimulationRuntimeReadiness } from "../simulation/run.js";
  function workspaceInfoFor(positionKey, kind) {
    const p = ensureSimulationForm().positions?.[positionKey];
    return p ? (kind === 'green' ? p.greenWorkspaceInfo : p.blueWorkspaceInfo) : null;
  }

  function normalizeStoredWorkspaceInfo(info) {
    if (!info || typeof info !== 'object') return null;
    const error = String(info.error || '');
    if (!info.ok && /(signal is aborted without reason|aborterror|request_timeout|요청 제한 시간 초과)/i.test(error)) return null;
    return info;
  }

  function workspaceStatusKey(positionKey, kind) {
    return `${positionKey}:${kind}`;
  }

  function workspacePathFor(positionKey, kind) {
    const p = ensureSimulationForm().positions?.[positionKey];
    return p ? String(kind === 'green' ? p.greenWorkspacePath || '' : p.blueWorkspacePath || '') : '';
  }

  function workspacePathMatches(left, right) {
    return String(left || '').replace(/\//g, '\\').toLowerCase() === String(right || '').replace(/\//g, '\\').toLowerCase();
  }

  function workspaceInspectStatusFor(positionKey, kind, path = workspacePathFor(positionKey, kind)) {
    const status = workspaceInspectStatus.get(workspaceStatusKey(positionKey, kind)) || null;
    return status && workspacePathMatches(status.path, path) ? status : null;
  }

  function setWorkspaceInspectStatus(positionKey, kind, path, phase, message = '', refresh = true) {
    workspaceInspectStatus.set(workspaceStatusKey(positionKey, kind), {
      phase, path:String(path || ''), message:String(message || ''), updatedAt:Date.now()
    });
    if (refresh && state.page === 'simulation') refreshWorkspaceInspectionUi(positionKey, kind);
  }

  function clearWorkspaceInspectStatus(positionKey, kind, refresh = false) {
    workspaceInspectStatus.delete(workspaceStatusKey(positionKey, kind));
    if (refresh && state.page === 'simulation') refreshWorkspaceInspectionUi(positionKey, kind);
  }

  function workspaceLoadingPresentation(status) {
    if (!status) return null;
    if (status.phase === 'picking') return { cls:'loading', title:'파일 선택 중', badge:'FILE PICKER', detail:status.message || 'Workspace 선택 창을 확인하세요.' };
    if (status.phase === 'queued') return { cls:'loading', title:'읽기 대기 중', badge:'QUEUED', detail:status.message || '앞선 Workspace 작업이 끝나면 자동으로 읽습니다.' };
    if (status.phase === 'reading') return { cls:'loading', title:'구조 읽는 중', badge:'READING', detail:status.message || 'Agent가 VPDL Runtime으로 Workspace 구조를 읽고 있습니다.' };
    return null;
  }

  function requiredSimulationWorkspaceTargets(mode = state.simulationMode || 'integrated', form = ensureSimulationForm()) {
    const kinds = mode === 'green' || mode === 'vpdl' ? ['green'] : mode === 'blue' ? ['blue'] : ['green','blue'];
    return simulationActivePositions(mode, form).flatMap((positionKey) => kinds.map((kind) => {
      const position = form.positions?.[positionKey] || {};
      return {
        positionKey,
        displayName:position.displayName || positionDefByKey(positionKey)?.name || positionKey,
        kind,
        path:String(kind === 'green' ? position.greenWorkspacePath || '' : position.blueWorkspacePath || ''),
        info:kind === 'green' ? position.greenWorkspaceInfo : position.blueWorkspaceInfo
      };
    }));
  }

  function updateRuntimeLoadButtonDom() {
    const button = $('#vq43-runtime-file-load');
    if (!button) return;
    const progress = state.simulationWorkspaceLoadProgress || {completed:0,total:0};
    button.textContent = state.simulationWorkspaceLoading
      ? `Runtime 로드 중 ${progress.completed}/${progress.total}`
      : 'Runtime File Load';
    button.disabled = state.simulationWorkspaceLoading || !!state.simulationProgress?.running || state.simulationAgent.status !== 'connected' || state.simulationAgent.vpdlAvailable === false;
  }

  async function loadSelectedRuntimeFiles() {
    if(state.simulationMode==='neurocle')return showToast('뉴로클 API 문서와 SDK 연동을 먼저 확인하세요.',true);
    if (state.simulationAgent.status !== 'connected') { showToast('먼저 Local Agent를 실행하세요.', true); return; }
    if (state.simulationAgent.vpdlAvailable === false) { showToast('VPDL이 설치되어 있지 않아 Runtime File Load를 사용할 수 없습니다.', true); return; }
    if (state.simulationWorkspaceLoading || state.simulationProgress?.running) return;
    flushSimulationControls();
    const form = ensureSimulationForm();
    const targets = requiredSimulationWorkspaceTargets(state.simulationMode, form);
    if (!targets.length) { showToast('사용할 Position을 1개 이상 체크하세요.', true); return; }
    const missing = targets.filter((target) => !target.path);
    if (missing.length) {
      showToast(`Workspace 경로를 먼저 선택하세요: ${missing.map((target) => `${target.displayName} ${target.kind.toUpperCase()}`).join(', ')}`, true);
      return;
    }

    state.simulationWorkspaceLoading = true;
    state.simulationWorkspaceLoadProgress = { completed:0, total:targets.length };
    targets.forEach((target) => {
      const current = ensureSimulationForm().positions?.[target.positionKey];
      if (!current) return;
      if (target.kind === 'green') current.greenWorkspaceInfo = null;
      else current.blueWorkspaceInfo = null;
      clearWorkspaceInspectStatus(target.positionKey, target.kind, false);
      setWorkspaceInspectStatus(target.positionKey, target.kind, target.path, 'reading', 'VPDL Runtime 객체를 메모리에 선로딩 중', false);
    });
    persistSimulationForm();
    renderSimulationPreserveScroll();
    appendSimulationLog({level:'INFO', message:`Runtime File Load 시작 · ${targets.length}개 Workspace 실제 Runtime 선로딩`});

    try {
      const request = buildSimulationRequest();
      if (request.vpdlChain) {
        const caps = await agentFetch('/api/status', {timeout:5000});
        if (caps.vpdlChainVersion !== 1) throw Error('VPDL 체인을 지원하는 Local Agent로 업데이트하세요.');
      }
      const runtimeSignature = simulationRuntimeSignature(request);
      const data = await agentFetch('/api/runtime/preload', {
        method:'POST', body:request, timeout:RUNTIME_PRELOAD_TIMEOUT_MS,
        timeoutMessage:'Runtime File Load 응답 제한 시간 초과 (15분)'
      });
      if (!data?.ok) throw new Error(data?.error || 'Runtime File Load 실패');
      const items = Array.isArray(data.items) ? data.items : [];
      items.forEach((item) => {
        const current = ensureSimulationForm().positions?.[item.positionKey];
        const info = item.info;
        if (!current || !info?.ok) return;
        if (item.kind === 'green') {
          current.greenWorkspaceInfo = info;
          current.greenStreamName = preferredWorkspaceStream(info, 'Green', current.greenStreamName);
        } else {
          current.blueWorkspaceInfo = info;
          current.blueStreamName = preferredWorkspaceStream(info, 'Blue', current.blueStreamName);
          const blueTools = workspaceTools(info, current.blueStreamName, 'Blue');
          if (!blueTools.some(tool => tool.name === current.blueToolName)) current.blueToolName = blueTools.find(tool => tool.name === 'Locate')?.name || blueTools[0]?.name || current.blueToolName || 'Locate';
        }
        setWorkspaceInspectStatus(item.positionKey, item.kind, info.path, 'success', '', false);
      });
      const addedTools = state.simulationMode === 'vpdl' ? [] : syncDetectedGreenTools(ensureSimulationForm());
      syncSimulationFallbackRows(false, ensureSimulationForm());
      state.simulationWorkspaceLoadProgress = { completed:items.length, total:targets.length };
      state.simulationRuntimeToken = String(data.token || '');
      state.simulationRuntimeSignature = String(data.signature || runtimeSignature);
      state.simulationRuntimeAgentInstance = String(state.simulationAgent.instanceId || '');
      state.simulationAgent.runtimePreloaded = true;
      state.simulationAgent.runtimePreloadMode = String(data.mode || state.simulationMode || '');
      state.simulationAgent.runtimePreloadToken = state.simulationRuntimeToken;
      state.simulationAgent.runtimePreloadSignature = state.simulationRuntimeSignature;
      state.simulationAgent.runtimePreloadControlSignature = String(data.controlSignature || simulationRuntimeControlSignature(request));
      state.simulationAgent.runtimePreloadGreenWorkspaceSignature = String(data.greenWorkspaceSignature || simulationGreenWorkspaceSignature(request));
      state.simulationAgent.positionGpuAssignments = data.positionGpuAssignments || {};
      state.simulationAgent.installedVpdl = data.installedVpdlVersion || data.vpdlVersion || state.simulationAgent.installedVpdl || '-';
      state.simulationAgent.vpdl = data.vpdlVersion || state.simulationAgent.installedVpdl;
      persistSimulationForm();
      if (state.page === 'simulation') renderSimulationPreserveScroll();
      const elapsed = Number(data.elapsedMs || 0) / 1000;
      appendSimulationLog({level:'INFO', message:`Runtime File Load 완료 · ${items.length}개 Workspace가 실제 Simulation Runtime으로 준비됨 · ${elapsed.toFixed(1)}초`});
      const assignments = Object.entries(data.positionGpuAssignments || {}).map(([position,gpu]) => `${position}=GPU ${gpu}`).join(' · ');
      if (assignments) appendSimulationLog({level:'INFO', message:`Position Worker GPU 배분 · ${assignments.replaceAll('GPU CPU','CPU')}`});
      if (addedTools.length) appendSimulationLog({level:'INFO', message:`Runtime Tool 자동 반영 · ${addedTools.join(', ')}`});
      showToast(request.mode === 'green' && request.green.originalProcess
        ? '구성 확인 완료. 검사 시작 시 독립 Green 프로세스에서 원본 방식으로 다시 로드합니다.'
        : request.mode === 'green' && request.green.freshRuntime
        ? 'Runtime 확인 완료. 새 Runtime 진단 옵션에 따라 검사 시작 시 다시 로드합니다.'
        : 'Runtime 사전 로드가 완료되었습니다. Simulation Start는 Workspace를 다시 열지 않습니다.');
    } catch (error) {
      clearSimulationRuntimeReadiness();
      state.simulationAgent.runtimePreloaded = false;
      state.simulationAgent.vpdl = '미로드';
      targets.forEach((target) => {
        const current = ensureSimulationForm().positions?.[target.positionKey];
        if (!current) return;
        const info = { ok:false, path:target.path, workspaceName:target.path.split(/[\\/]/).pop() || target.path, error:error.message || String(error), streams:[] };
        if (target.kind === 'green') current.greenWorkspaceInfo = info; else current.blueWorkspaceInfo = info;
        setWorkspaceInspectStatus(target.positionKey, target.kind, target.path, 'error', info.error, false);
      });
      persistSimulationForm();
      appendSimulationLog({level:'ERROR', message:`Runtime File Load 실패 · ${error.message || error}`});
      if (state.page === 'simulation') renderSimulationPreserveScroll();
      showToast(`Runtime File Load 실패: ${error.message || error}`, true);
    } finally {
      state.simulationWorkspaceLoading = false;
      if (state.page === 'simulation') renderSimulationPreserveScroll();
      updateRuntimeLoadButtonDom();
      applySimulationLockDom();
    }
  }

export {
  clearWorkspaceInspectStatus,
  loadSelectedRuntimeFiles,
  normalizeStoredWorkspaceInfo,
  requiredSimulationWorkspaceTargets,
  setWorkspaceInspectStatus,
  updateRuntimeLoadButtonDom,
  workspaceInfoFor,
  workspaceInspectStatusFor,
  workspaceLoadingPresentation,
  workspacePathFor,
  workspacePathMatches,
  workspaceStatusKey
};
