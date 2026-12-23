import { LOCAL_AGENT_URL } from "../app/config.js";
import { state } from "../app/state.js";
import { offerSimulationHistorySave } from "./monitor.js";
import { clearSimulationRuntimeReadiness } from "../simulation/run.js";
import { applySimulationAnalysisBatch, reconcileSimulationResults } from "../simulation/results.js";
import { pollSimulationAgentStatus } from "../neurocle/runtime.js";
import { updateSimulationStatusDom } from "../simulation/execution.js";
import { appendSimulationLog } from "../simulation/status.js";
import { addNotification } from "../app/shell.js";
import { updateRuntimeLoadButtonDom } from "../workspace/inspection.js";
  function connectSimulationEvents() {
    closeSimulationEvents();
    try {
      const events = new EventSource(`${LOCAL_AGENT_URL}/api/events`);
      ['status','progress','completed','stopped','error'].forEach((name) => events.addEventListener(name, (event) => {
        try {
          const update = JSON.parse(event.data);
          state.simulationProgress = { ...state.simulationProgress, ...update };
          offerSimulationHistorySave(update);
          const runId = String(update?.simulationRunId || '');
          if (update?.running && runId) state.simulationLiveRunId = runId;
          if (name === 'completed' || name === 'stopped' || name === 'error') {
            state.simulationLiveActive = false;
            state.simulationDbLiveEnabled = false;
          }
          if (name === 'error') clearSimulationRuntimeReadiness();
          if (name === 'completed' || name === 'stopped') {
            reconcileSimulationResults(update);
            setTimeout(pollSimulationAgentStatus, 100);
          }
          updateSimulationStatusDom();
        } catch (_) { }
      }));
      events.addEventListener('analysis', (event) => {
        try { applySimulationAnalysisBatch(JSON.parse(event.data)); } catch (error) { console.error('VisionQC live analysis error', error); }
      });
      events.addEventListener('log', (event) => {
        try {
          const item = JSON.parse(event.data);
          appendSimulationLog(item);
          const level = String(item?.level || '').toUpperCase();
          if (level === 'ERROR' || level === 'WARN') addNotification(item.message, level);
          const preloadProgress = String(item?.message || '').match(/Runtime File Load 진행\s+(\d+)\/(\d+)/i);
          if (preloadProgress && state.simulationWorkspaceLoading) {
            state.simulationWorkspaceLoadProgress = { completed:Number(preloadProgress[1]), total:Number(preloadProgress[2]) };
            updateRuntimeLoadButtonDom();
          }
        } catch (_) { }
      });
      events.onerror = () => { /* explicit connect button handles reconnect */ };
      state.simulationEvents = events;
    } catch (_) { }
  }

  function closeSimulationEvents() {
    try { state.simulationEvents?.close(); } catch (_) { }
    state.simulationEvents = null;
  }

export { closeSimulationEvents, connectSimulationEvents };
