import { agentFetch } from "../platform/agent.js";
import { WORKSPACE_INSPECT_TIMEOUT_MS } from "../app/config.js";
  const WORKSPACE_INSPECT_CACHE_MS = 10 * 60 * 1000;
  const workspaceInspectCache = new Map();
  const workspaceInspectInflight = new Map();
  const workspaceInspectStatus = new Map();
  const workspaceInspectGeneration = new Map();
  let workspaceInspectQueueTail = Promise.resolve();
// @resume
  function workspaceInspectRequestKey(path, opt) {
    return `${String(path || '').replace(/\//g,'\\').toLowerCase()}|${opt.useGpu?'gpu':'cpu'}|${String(opt.gpuDevices || '0')}`;
  }

  function requestWorkspaceInspection(path, opt, onPhase = () => {}) {
    const requestKey = workspaceInspectRequestKey(path, opt);
    const cached = workspaceInspectCache.get(requestKey);
    if (cached && Date.now() - cached.time < WORKSPACE_INSPECT_CACHE_MS) {
      onPhase('cached');
      return Promise.resolve(cached.data);
    }
    if (cached) workspaceInspectCache.delete(requestKey);
    const existing = workspaceInspectInflight.get(requestKey);
    if (existing) {
      existing.listeners.add(onPhase);
      onPhase(existing.phase);
      return existing.promise;
    }

    const record = { phase:'queued', listeners:new Set([onPhase]), promise:null };
    const notify = (phase) => {
      record.phase = phase;
      record.listeners.forEach((listener) => { try { listener(phase); } catch (_) { } });
    };
    onPhase('queued');
    const started = workspaceInspectQueueTail.catch(() => undefined).then(() => {
      notify('reading');
      return agentFetch('/api/workspace/inspect', {
        method:'POST',
        body:{ path, useGpu:!!opt.useGpu, gpuDevices:String(opt.gpuDevices || '0') },
        timeout:WORKSPACE_INSPECT_TIMEOUT_MS,
        timeoutMessage:'Workspace 구조 읽기 제한 시간 초과 (180초)'
      });
    });
    const request = started.then((data) => {
      if (data?.ok) workspaceInspectCache.set(requestKey, { data, time:Date.now() });
      return data;
    }).finally(() => {
      if (workspaceInspectInflight.get(requestKey) === record) workspaceInspectInflight.delete(requestKey);
    });
    record.promise = request;
    workspaceInspectInflight.set(requestKey, record);
    workspaceInspectQueueTail = request.catch(() => undefined);
    return request;
  }

export {
  requestWorkspaceInspection,
  workspaceInspectCache,
  workspaceInspectGeneration,
  workspaceInspectInflight,
  workspaceInspectRequestKey,
  workspaceInspectStatus
};
