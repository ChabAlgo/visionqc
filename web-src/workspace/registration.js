import { ensureSimulationForm } from "../simulation/form.js";
import { workspaceTools } from "./catalog.js";
  function syncDetectedGreenTools(form = ensureSimulationForm()) {
    const tools = Array.isArray(form?.green?.tools) ? form.green.tools : [];
    const existing = new Set(tools.map(tool => String(tool?.toolName || '').trim().toLowerCase()).filter(Boolean));
    const discovered = [...new Set(Object.values(form?.positions || {}).flatMap(position =>
      workspaceTools(position.greenWorkspaceInfo, position.greenStreamName || '', 'Green')
        .filter(tool => !String(tool.path || '').includes('/'))
        .map(tool => String(tool.name || '').trim())
    ).filter(Boolean))];
    const judgementNames = (form?.green?.judgements || []).map(item => String(item?.name || '').trim()).filter(Boolean);
    const defaultJudgement = judgementNames.find(name => name.toLowerCase() === 'scrap') || judgementNames.find(name => name.toUpperCase() !== 'ERROR') || 'Scrap';
    const added = [];
    discovered.forEach((toolName) => {
      const key = toolName.toLowerCase();
      if (existing.has(key)) return;
      tools.push({ toolName, threshold:0.5, judgement:defaultJudgement, selected:false });
      existing.add(key);
      added.push(toolName);
    });
    return added;
  }

export { syncDetectedGreenTools };
