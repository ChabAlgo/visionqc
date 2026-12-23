import { ensureSimulationForm, persistSimulationForm, renderSimulationPreserveScroll } from "../simulation/form.js";
import { state } from "../app/state.js";
import { setWorkspaceInspectStatus, workspacePathFor, workspacePathMatches, workspaceStatusKey } from "./inspection.js";
import { requestWorkspaceInspection, workspaceInspectGeneration, workspaceInspectRequestKey } from "./queue.js";
import { preferredWorkspaceStream, refreshWorkspaceInspectionUi } from "./panel.js";
import { workspaceStreams, workspaceTools } from "./catalog.js";
import { syncSimulationFallbackRows } from "../simulation/controls.js";
import { syncDetectedGreenTools } from "./registration.js";
import { appendSimulationLog } from "../simulation/status.js";
import { showToast } from "../app/shell.js";
  async function inspectSimulationWorkspace(positionKey, kind, path, preserveScroll = true) {
    const form = ensureSimulationForm();
    if (!form.positions?.[positionKey] || !path || state.simulationAgent.status !== 'connected') return;
    const opt = kind === 'blue' ? form.blue : form.green;
    const targetKey = workspaceStatusKey(positionKey, kind);
    const generation = (workspaceInspectGeneration.get(targetKey) || 0) + 1;
    workspaceInspectGeneration.set(targetKey, generation);
    const isCurrent = () => workspaceInspectGeneration.get(targetKey) === generation
      && workspacePathMatches(workspacePathFor(positionKey, kind), path);
    const onPhase = (phase) => {
      if (!isCurrent()) return;
      if (phase === 'queued') setWorkspaceInspectStatus(positionKey, kind, path, 'queued', 'Agent 순차 처리 대기 중');
      else if (phase === 'reading' || phase === 'cached') setWorkspaceInspectStatus(positionKey, kind, path, 'reading', phase === 'cached' ? '최근 읽은 구조를 불러오는 중' : 'VPDL Runtime 구조 분석 중');
    };

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const data = await requestWorkspaceInspection(path, opt, onPhase);
        if (!isCurrent()) return;
        if (!data?.ok) throw Object.assign(new Error(data?.error || 'Workspace 구조 확인 실패'), { workspaceData:data });
        const currentForm = ensureSimulationForm();
        const currentPosition = currentForm.positions?.[positionKey];
        if (!currentPosition) return;
        if (kind === 'green') {
          currentPosition.greenWorkspaceInfo = data;
          currentPosition.greenStreamName = preferredWorkspaceStream(data, 'Green', currentPosition.greenStreamName);
        } else {
          currentPosition.blueWorkspaceInfo = data;
          currentPosition.blueStreamName = preferredWorkspaceStream(data, 'Blue', currentPosition.blueStreamName);
          const blueTools = workspaceTools(data, currentPosition.blueStreamName, 'Blue');
          if (!blueTools.some(x => x.name === currentPosition.blueToolName)) currentPosition.blueToolName = blueTools.find(x => x.name === 'Locate')?.name || blueTools[0]?.name || currentPosition.blueToolName || 'Locate';
          syncSimulationFallbackRows(false, currentForm);
        }
        const addedTools = kind === 'green' ? syncDetectedGreenTools(currentForm) : [];
        setWorkspaceInspectStatus(positionKey, kind, path, 'success', '', false);
        persistSimulationForm();
        appendSimulationLog({ level:'INFO', message:`Workspace 화면 반영 완료: ${data.workspaceName || path} · Method=${data.loadMethod || data.method || 'Agent'} · Stream ${data.streamCount ?? workspaceStreams(data).length} · Tool ${data.toolCount ?? 0}` });
        if (state.page === 'simulation') {
          if (addedTools.length) renderSimulationPreserveScroll();
          else refreshWorkspaceInspectionUi(positionKey, kind);
        }
        return data;
      } catch (error) {
        if (!isCurrent()) return;
        if (error?.code === 'REQUEST_TIMEOUT' && attempt === 0) {
          setWorkspaceInspectStatus(positionKey, kind, path, 'queued', 'Agent 완료 확인을 한 번 더 시도합니다.');
          appendSimulationLog({ level:'WARN', message:`Workspace 응답 확인 재시도: ${path.split(/[\\/]/).pop() || path} · Agent 작업은 계속 진행 중` });
          continue;
        }
        const failInfo = { ok:false, path, error:error.message || String(error), streams:[], workspaceName:path.split(/[\\/]/).pop() || path };
        const currentPosition = ensureSimulationForm().positions?.[positionKey];
        if (currentPosition) {
          if (kind === 'green') currentPosition.greenWorkspaceInfo = failInfo;
          else currentPosition.blueWorkspaceInfo = failInfo;
        }
        setWorkspaceInspectStatus(positionKey, kind, path, 'error', failInfo.error, false);
        persistSimulationForm();
        appendSimulationLog({ level:'ERROR', message:`Workspace 구조 읽기 실패: ${failInfo.workspaceName} · ${failInfo.error}` });
        const noticeKey = `${workspaceInspectRequestKey(path, opt)}|${failInfo.error}`;
        const now = Date.now();
        if (!inspectSimulationWorkspace.lastNotice || inspectSimulationWorkspace.lastNotice.key !== noticeKey || now - inspectSimulationWorkspace.lastNotice.time > 2000) {
          inspectSimulationWorkspace.lastNotice = { key:noticeKey, time:now };
          showToast(`Workspace 구조 읽기 실패: ${failInfo.error}`, true);
        }
        if (state.page === 'simulation') refreshWorkspaceInspectionUi(positionKey, kind);
        return null;
      }
    }
    return null;
  }

