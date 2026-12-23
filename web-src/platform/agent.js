import { EXPECTED_AGENT_VERSION, LOCAL_AGENT_URL } from "../app/config.js";
  async function agentFetch(path, options = {}) {
    const controller = new AbortController();
    const timeout = options.timeout || 6000;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    try {
      const requestOptions = {
        method: options.method || 'GET', cache:'no-store',
        mode:'cors', credentials:'omit',
        // Agent가 127.0.0.1에만 바인딩되므로 Chrome에 실제 대상 주소 공간을 정확히 알립니다.
        // local을 쓰면 Chrome이 loopback 대상과 불일치로 CORS 요청을 차단합니다.
        targetAddressSpace:'loopback',
        headers: options.body ? { 'Content-Type':'text/plain;charset=UTF-8' } : undefined,
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: controller.signal
      };
      const response = await fetch(`${LOCAL_AGENT_URL}${path}`, requestOptions);
      const raw = await response.text();
      let data = {};
      if (raw) {
        try { data = JSON.parse(raw); }
        catch (_) { throw new Error(`Agent 응답 형식 오류 (HTTP ${response.status})`); }
      }
      if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      return data;
    } catch (error) {
      if (timedOut) {
        const timeoutError = new Error(options.timeoutMessage || `요청 제한 시간 초과 (${Math.ceil(timeout / 1000)}초)`);
        timeoutError.code = 'REQUEST_TIMEOUT';
        throw timeoutError;
      }
      if (error?.name === 'TypeError' || /Failed to fetch|NetworkError|Load failed/i.test(String(error?.message || error))) {
        const networkError = new Error(`Local Agent 통신이 끊겼습니다. Agent v${EXPECTED_AGENT_VERSION} 실행 상태와 Chrome 사이트 설정의 로컬 네트워크 접근 권한을 확인하세요.`);
        networkError.code = 'AGENT_NETWORK';
        networkError.originalMessage = String(error?.message || error);
        throw networkError;
      }
      throw error;
    } finally { clearTimeout(timer); }
  }

export { agentFetch };
