import { cloneSimulation, ensureSimulationForm, imageRootsForPosition, simulationActivePositions } from "./form.js";
import { syncSimulationFallbackRows } from "./controls.js";
import { state } from "../app/state.js";
import { VERSION } from "../app/config.js";
import { exclusionSettings } from "../settings/exclusions.js";
import { positionDefByKey } from "../settings/positions.js";
  function buildSimulationRequest() {
    const form = ensureSimulationForm();
    syncSimulationFallbackRows(false);
    const green = cloneSimulation(form.green);
    green.tools = (green.tools || []).map(tool => ({
      toolName:String(tool.toolName || ''), threshold:Number(tool.threshold), judgement:String(tool.judgement || '')
    }));
    const vpdlChain = state.simulationMode === 'vpdl';
    if (vpdlChain) {
      const p = form.positions[simulationActivePositions('vpdl',form)[0]];
      const stream = p?.greenWorkspaceInfo?.streams?.find(x => x.name === p.greenStreamName);
      green.tools = (stream?.tools || []).filter(t => /^(green|red|anomalydetection$)/i.test(t.type))
        .map(t => ({toolName:t.name, threshold:0, judgement:'NG'}));
      green.judgements = [{priority:1,name:'ERROR'},{priority:2,name:'NG'}];
    }
    return {
      vpdlChain,
      mode:vpdlChain ? 'green' : state.simulationMode || 'integrated', webVersion:VERSION, agentAnalysis:state.simulationAgent.analysisApiVersion>=1, exclusionFolderNames:exclusionSettings().names, outputRoot:form.outputRoot, csvMaxRows:form.csvMaxRows, csvSplitByDate:form.csvSplitByDate, namingProfile:state.namingProfile,
      parallelPositions:!vpdlChain && form.execution.parallelPositions !== false,
      autoDistributeGpu:form.execution.autoDistributeGpu !== false,
      maxParallelPositions:Math.max(1, Math.min(10, Number(form.execution.maxParallelPositions || 10))),
      green, blue:cloneSimulation(form.blue), integrated:cloneSimulation(form.integrated),
      positions:simulationActivePositions(state.simulationMode || 'integrated', form).map(key => {
        const p = form.positions[key];
        return {
          key:p.key, displayName:p.displayName, aliases:positionDefByKey(p.key)?.aliases||[], enabled:true,
          greenWorkspacePath:p.greenWorkspacePath, blueWorkspacePath:p.blueWorkspacePath,
          greenImageRoot:p.greenImageRoot, blueImageRoot:p.blueImageRoot,
          greenImageRoots:imageRootsForPosition(p, 'greenImageRoot'), blueImageRoots:imageRootsForPosition(p, 'blueImageRoot'),
          greenStreamName:p.greenStreamName, blueStreamName:p.blueStreamName, blueToolName:p.blueToolName,
          greenKeyword:p.greenKeyword, integratedKeyword:p.integratedKeyword
        };
      })
    };
  }

export { buildSimulationRequest };
