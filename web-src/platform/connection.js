import { state } from "../app/state.js";
import { clearSimulationLoadedWorkspaces } from "../simulation/run.js";
import { closeSimulationEvents } from "./events.js";
import { updateSimulationAgentDom } from "../simulation/status.js";
  function resetSimulationPickerState() {
    state.simulationPickerPending = false;
    state.simulationPickerRequestId = '';
  }

  function markSimulationAgentOffline(message = 'Local Agent가 중지되었거나 통신할 수 없습니다.') {
    state.simulationAgentPollFailures = 2;
    state.simulationAgent = { status:'offline', version:'-', vpdlAvailable:null, vpdl:'-', license:'-', gpu:'-', instanceId:'', message };
    resetSimulationPickerState();
    clearSimulationLoadedWorkspaces({ render:true });
    closeSimulationEvents();
    if (state.page === 'simulation') updateSimulationAgentDom();
  }

  async function localAgentOfflineMessage() {
    // Chrome 145+는 public HTTPS -> 127.0.0.1 접근에 loopback-network 권한을 요구합니다.
    // 지원하지 않는 브라우저는 기존 Agent 중지 메시지를 그대로 사용합니다.
    if (location.protocol !== 'https:' || !navigator.permissions?.query) return 'Local Agent가 중지되었습니다.';
    try {
      const permission = await navigator.permissions.query({ name:'loopback-network' });
      if (permission.state === 'denied') {
        return 'Chrome의 로컬 네트워크(이 기기의 앱) 권한이 차단되었습니다. 주소창 왼쪽 사이트 설정에서 허용한 뒤 이 페이지를 새로고침하세요.';
      }
      if (permission.state === 'prompt') {
        return 'Chrome이 Local Agent(127.0.0.1) 연결 권한을 요청합니다. 브라우저 권한 안내가 보이면 허용하세요.';
      }
    } catch (_) { }
    return 'Local Agent가 중지되었습니다.';
  }

export { localAgentOfflineMessage, markSimulationAgentOffline, resetSimulationPickerState };
