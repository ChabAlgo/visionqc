import { PICKER_CLIENT_ID, state } from "../app/state.js";
import { EXPECTED_AGENT_VERSION, PICKER_POLL_INTERVAL_MS } from "../app/config.js";
import { applySimulationLockDom } from "../simulation/form.js";
import { agentFetch } from "./agent.js";
import { showToast } from "../app/shell.js";
import { markSimulationAgentOffline, resetSimulationPickerState } from "./connection.js";
  async function requestSimulationPicker(path, body) {
    if (state.simulationPickerPending) {
      const error = new Error('이미 파일 또는 폴더 선택 창이 열려 있습니다. 먼저 열린 선택 창을 완료하거나 취소하세요.');
      error.code = 'PICKER_BUSY';
      throw error;
    }
    if (state.simulationAgent.version !== EXPECTED_AGENT_VERSION) {
      throw new Error(`파일 선택 안정화 API는 Agent v${EXPECTED_AGENT_VERSION}가 필요합니다. 현재 Agent ${state.simulationAgent.version || '-'}를 종료하고 새 Agent를 실행하세요.`);
    }
    const requestId = globalThis.crypto?.randomUUID?.() || `pick-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const pickerKind = path.endsWith('/save-image')?'save-image':path.endsWith('/file') ? 'file' : 'folder';
    const requestBody = { ...(body || {}), kind:pickerKind, clientId:PICKER_CLIENT_ID, requestId };
    const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
    state.simulationPickerPending = true;
    state.simulationPickerRequestId = requestId;
    applySimulationLockDom();
    try {
      let data = null;
      // 시작 요청은 requestId로 멱등 처리됩니다. 응답만 유실된 경우 한 번 재전송해도
      // Windows 선택 창이 중복으로 열리지 않습니다.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          data = await agentFetch('/api/pick/start', {
            method:'POST', body:requestBody, timeout:6000,
            timeoutMessage:'파일 선택 시작 요청에 Agent가 응답하지 않았습니다.'
          });
          break;
        } catch (error) {
          if (error.code !== 'AGENT_NETWORK' || attempt > 0) throw error;
          await wait(300);
        }
      }
      if (data?.busy && data?.recoverable && data?.requestId) {
        showToast('이 탭에 남은 이전 선택 창을 취소하고 새 선택 창으로 복구합니다.');
        await agentFetch('/api/pick/cancel', {
          method:'POST', body:{ clientId:PICKER_CLIENT_ID, requestId:data.requestId }, timeout:4000
        });
        for (let attempt = 0; attempt < 15; attempt += 1) {
          await wait(200);
          data = await agentFetch('/api/pick/start', {
            method:'POST', body:requestBody, timeout:6000,
            timeoutMessage:'이전 선택 창을 닫은 뒤 새 선택 창을 시작하지 못했습니다.'
          });
          if (!data?.busy) break;
        }
      }
      if (data?.busy || (!data?.ok && !data?.pending)) throw new Error(data?.error || '파일 선택 창을 시작하지 못했습니다.');
      if (!data?.pending) return data || { ok:false, path:'' };

      let consecutiveNetworkFailures = 0;
      // Windows 선택창은 사용자가 선택하거나 취소할 때까지 유지합니다. Web이 임의로
      // 5분 뒤 정상 Dialog를 닫지 않으며, Agent 통신 단절만 별도로 감지합니다.
      while (true) {
        await wait(PICKER_POLL_INTERVAL_MS);
        try {
          data = await agentFetch('/api/pick/status', {
            method:'POST', body:{ clientId:PICKER_CLIENT_ID, requestId }, timeout:4000,
            timeoutMessage:'파일 선택 상태 확인에 Agent가 응답하지 않았습니다.'
          });
          consecutiveNetworkFailures = 0;
        } catch (error) {
          if (error.code === 'AGENT_NETWORK' && consecutiveNetworkFailures < 3) {
            consecutiveNetworkFailures += 1;
            continue;
          }
          throw error;
        }
        if (data?.pending) continue;
        return data || { ok:false, path:'' };
      }

    } catch (error) {
      if (error.code === 'AGENT_NETWORK') markSimulationAgentOffline(error.message);
      throw error;
    } finally {
      if (state.simulationPickerRequestId === requestId || !state.simulationPickerRequestId) resetSimulationPickerState();
      applySimulationLockDom();
    }
  }

export { requestSimulationPicker };
