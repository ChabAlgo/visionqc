import { state } from "../app/state.js";
import {
  simulationGreenWorkspaceSignature,
  simulationRuntimeControlSignature,
  simulationRuntimeSignature
} from "./signatures.js";
import {
  workspaceInspectCache,
  workspaceInspectGeneration,
  workspaceInspectInflight,
  workspaceInspectStatus
} from "../workspace/queue.js";
import { ensureSimulationForm, persistSimulationForm, renderSimulationPreserveScroll } from "./form.js";
import { normalizePosition } from "../settings/positions.js";
import { rebuildModel } from "../analysis/model.js";
import { normalizeResult, parseNumber } from "../analysis/values.js";
  function isCompatiblePreloadedRuntime(request, runtime = state.simulationAgent) {
    if (!runtime?.runtimePreloaded) return false;
    // Browser checks configuration only; Agent validates the actual file hashes before reuse.
    const configurationSignature = value => String(value || '').replace(/#[A-Fa-f0-9]{64}(?=\||$)/g, '');
    const expectedSignature = simulationRuntimeSignature(request);
    if (configurationSignature(runtime.runtimePreloadSignature) === expectedSignature) return true;
    return String(request?.mode || '').toLowerCase() === 'green'
      && runtime.runtimePreloadMode === 'integrated'
      && runtime.runtimePreloadControlSignature === simulationRuntimeControlSignature(request)
      && configurationSignature(runtime.runtimePreloadGreenWorkspaceSignature) === simulationGreenWorkspaceSignature(request);
  }

  function clearSimulationRuntimeReadiness() {
    state.simulationRuntimeToken = '';
    state.simulationRuntimeSignature = '';
    state.simulationRuntimeAgentInstance = '';
  }

  function clearSimulationLoadedWorkspaces({ render=false } = {}) {
    let changed = !!state.simulationRuntimeToken || !!state.simulationRuntimeSignature || !!state.simulationWorkspaceLoading ||
      workspaceInspectStatus.size > 0 || workspaceInspectCache.size > 0;
    clearSimulationRuntimeReadiness();
    state.simulationWorkspaceLoading = false;
    state.simulationWorkspaceLoadProgress = { completed:0, total:0 };
    if (state.simulationAgent) {
      state.simulationAgent.runtimePreloaded = false;
      state.simulationAgent.runtimePreloadMode = '';
      state.simulationAgent.runtimePreloadToken = '';
      state.simulationAgent.runtimePreloadSignature = '';
      state.simulationAgent.runtimePreloadControlSignature = '';
      state.simulationAgent.runtimePreloadGreenWorkspaceSignature = '';
      if (state.simulationAgent.status === 'connected') state.simulationAgent.vpdl = '미로드';
    }
    workspaceInspectCache.clear();
    workspaceInspectInflight.clear();
    workspaceInspectStatus.clear();
    workspaceInspectGeneration.clear();
    const form = ensureSimulationForm();
    Object.values(form.positions || {}).forEach((position) => {
      if (position.greenWorkspaceInfo || position.blueWorkspaceInfo) changed = true;
      position.greenWorkspaceInfo = null;
      position.blueWorkspaceInfo = null;
    });
    if (changed) persistSimulationForm();
    if (render && changed && state.page === 'simulation') renderSimulationPreserveScroll();
    return changed;
  }

  function prepareLiveSimulationData(request) {
    if (!request || request.mode === 'blue') return;
    state.remoteAnalysis=null;
    state.dashboardDate = '';
    state.resultInputs = {};
    request.positions.forEach(p => {
      const position = normalizePosition(p.displayName);
      if (!position) return;
      state.resultInputs[position] = { position, fileName:'LIVE Simulation', fileSize:0, rows:[], warnings:[], updatedAt:Date.now() };
    });
    state.simulationLiveActive = true;
    state.simulationLiveRows = 0;
    state.simulationLiveRunId = '';
    state.simulationSyncedRunId = '';
    state.simulationResultSyncPromise = null;
    state.simulationResultSyncRetryAt = 0;
    state.simulationResultSyncFailureNotifiedRunId = '';
    state.simulationDbLiveEnabled = false;
    state.simulationDbLiveAfterImageId = 0;
    state.simulationDbLiveSyncPromise = null;
    state.simulationLiveAccumulator = null;
    rebuildModel(false);
  }

  function simulationAnalysisRow(record, sourceRowNumber) {
    const position = normalizePosition(record?.Position ?? record?.position);
    if (!position) return null;
    const cellId = String(record?.CellId ?? record?.cellId ?? '').trim().toUpperCase();
    if (!cellId) return null;
    const tools = {};
    const sourceTools = record?.Tools ?? record?.tools ?? {};
    Object.entries(sourceTools).forEach(([name, value]) => {
      const toolName = String(value?.Tool ?? value?.tool ?? name).trim();
      if (!toolName) return;
      tools[toolName] = { tool:toolName, result:normalizeResult(value?.Result ?? value?.result), score:parseNumber(value?.Score ?? value?.score), overlayPath:String(value?.OverlayPath ?? value?.overlayPath ?? '') };
    });
    return {
        sourceFileName:String(record.FileName ?? record.fileName ?? 'LIVE'),
        sourceRowNumber,
        captureTimestamp:String(record.CaptureTimestamp ?? record.captureTimestamp ?? ''),
        workspaceType:String(record.WorkspaceType ?? record.workspaceType ?? ''),
        workspaceName:String(record.WorkspaceName ?? record.workspaceName ?? ''),
        workspaceKey:String(record.WorkspaceKey ?? record.workspaceKey ?? ''),
        fullPath:String(record.FullPath ?? record.fullPath ?? ''),
        processedPath:String(record.ProcessingPath ?? record.processingPath ?? record.ProcessedPath ?? record.processedPath ?? ''),
        cellId, position,
        totalResult:normalizeResult(record.TotalResult ?? record.totalResult),
        tools
    };
  }

export {
  clearSimulationLoadedWorkspaces,
  clearSimulationRuntimeReadiness,
  isCompatiblePreloadedRuntime,
  prepareLiveSimulationData,
  simulationAnalysisRow
};
