import { workspaceInfoFor, workspaceInspectStatusFor, workspaceLoadingPresentation } from "./inspection.js";
import { captureSimulationViewport, ensureSimulationForm, restoreSimulationViewport } from "../simulation/form.js";
import { workspaceStreams, workspaceTools } from "./catalog.js";
import { $, $$, escapeHtml } from "../shared/format.js";
import { state } from "../app/state.js";
import { simulationWorkspaceInspectorPanel } from "./structure.js";
import { bindPageControls } from "../app/bindings.js";
import { refreshAllToolNameValidation } from "../simulation/status.js";
  function workspaceSelectHtml(positionKey, kind, field, value, typePrefix = '') {
    const info = workspaceInfoFor(positionKey, kind);
    const p = ensureSimulationForm().positions[positionKey];
    const isStream = field.toLowerCase().includes('stream');
    let options = [];
    if (isStream) options = workspaceStreams(info).map(x => String(x.name || '')).filter(Boolean);
    else {
      const streamField = kind === 'green' ? 'greenStreamName' : 'blueStreamName';
      options = workspaceTools(info, p?.[streamField] || '', typePrefix).map(x => String(x.name || '')).filter(Boolean);
    }
    if (value && !options.includes(value)) options.unshift(value);
    if (!options.length) options = [value || (isStream ? '기본값' : typePrefix === 'Blue' ? 'Locate' : '')].filter(Boolean);
    const label = isStream ? 'Stream' : (typePrefix === 'Blue' ? 'Blue Tool' : 'Tool');
    return `<label class="vq43-sim-compact-field" data-vq-workspace-select="${escapeHtml(`${positionKey}:${kind}:${field}`)}"><span>${label}</span><select data-sim-scope="position" data-sim-field="${field}" data-sim-key="${positionKey}">${options.map(x=>`<option value="${escapeHtml(x)}" ${x===value?'selected':''}>${escapeHtml(x)}</option>`).join('')}</select></label>`;
  }

  function workspaceInfoSummary(positionKey, kind) {
    const info = workspaceInfoFor(positionKey, kind);
    const marker = ` data-vq-workspace-summary="${escapeHtml(`${positionKey}:${kind}`)}"`;
    const loading = workspaceLoadingPresentation(workspaceInspectStatusFor(positionKey, kind));
    if (loading) return `<div class="vq43-workspace-inspect ${loading.cls}"${marker}><em>${kind.toUpperCase()}</em><span><b>${escapeHtml(loading.title)}</b><small>${escapeHtml(loading.detail)}</small></span></div>`;
    if (!info) return `<div class="vq43-workspace-inspect pending"${marker}><em>${kind.toUpperCase()}</em><span><b>로드 대기</b><small>경로 선택 후 Runtime File Load를 누르세요.</small></span></div>`;
    if (!info.ok) return `<div class="vq43-workspace-inspect error"${marker}><em>${kind.toUpperCase()}</em><span><b>구조 읽기 실패</b><small>${escapeHtml(info.error || '알 수 없는 오류')}</small></span></div>`;
    const p = ensureSimulationForm().positions[positionKey];
    const streamName = kind === 'green' ? p.greenStreamName : p.blueStreamName;
    const streams=workspaceStreams(info);
    const stream = streams.find(x => x.name === streamName) || streams[0];
    if (!stream) return `<div class="vq43-workspace-inspect error"${marker}><em>${kind.toUpperCase()}</em><span><b>Stream 없음</b><small>${escapeHtml(info.workspaceName || '')}</small></span></div>`;
    const chips = (stream.tools || []).map(t => {
      const details = [];
      if (Array.isArray(t.tags) && t.tags.length) details.push(`Tags: ${t.tags.join(', ')}`);
      if (Array.isArray(t.classes) && t.classes.length) details.push(`Classes: ${t.classes.join(', ')}`);
      if (Array.isArray(t.features) && t.features.length) details.push(`Features: ${t.features.join(', ')}`);
      return `<span><b>${escapeHtml(t.type || 'Tool')}</b> ${escapeHtml(t.name || '')}${details.length ? `<small>${escapeHtml(details.join(' · '))}</small>` : ''}</span>`;
    }).join('');
    return `<div class="vq43-workspace-inspect ok"${marker}><em>${escapeHtml(stream.name || '')}</em>${chips || '<span><b>Tool 없음</b></span>'}</div>`;
  }

  function preferredWorkspaceStream(info, typePrefix, current) {
    const streams = workspaceStreams(info);
    if (!streams.length) return current || '기본값';
    if (current && streams.some(x => x.name === current)) return current;
    const typed = streams.find(s => workspaceTools({streams:[s]}, '', typePrefix).length);
    return typed?.name || streams.find(s => s.name === '기본값')?.name || streams[0].name;
  }

  function elementByDataValue(attribute, value, root = document) {
    return $$(`[${attribute}]`, root).find((element) => element.getAttribute(attribute) === value) || null;
  }

  function refreshWorkspaceInspectionUi(positionKey, kind) {
    if (state.page !== 'simulation') return;
    const view = captureSimulationViewport();
    const oldPanel = $('.vq43-workspace-panel');
    if (oldPanel) {
      const holder = document.createElement('div'); holder.innerHTML = simulationWorkspaceInspectorPanel();
      oldPanel.replaceWith(holder.firstElementChild);
    }
    const summaryKey = `${positionKey}:${kind}`;
    const oldSummary = elementByDataValue('data-vq-workspace-summary', summaryKey, $('#vq43-page'));
    if (oldSummary) {
      const holder = document.createElement('div');
      holder.innerHTML = workspaceInfoSummary(positionKey, kind);
      oldSummary.replaceWith(holder.firstElementChild);
    }
    const form = ensureSimulationForm();
    const p = form.positions?.[positionKey];
    const selectFields = kind === 'green'
      ? [['greenStreamName', p?.greenStreamName || '기본값', 'Green']]
      : [['blueStreamName', p?.blueStreamName || '기본값', 'Blue'], ['blueToolName', p?.blueToolName || 'Locate', 'Blue']];
    selectFields.forEach(([field,value,typePrefix]) => {
      const selectKey = `${positionKey}:${kind}:${field}`;
      const oldField = elementByDataValue('data-vq-workspace-select', selectKey, $('#vq43-page'));
      if (!oldField) return;
      const holder = document.createElement('div');
      holder.innerHTML = workspaceSelectHtml(positionKey, kind, field, value, typePrefix);
      oldField.replaceWith(holder.firstElementChild);
    });
    const workspaceField = kind === 'green' ? 'greenWorkspacePath' : 'blueWorkspacePath';
    const pathInput = $(`input[data-sim-scope="position"][data-sim-key="${CSS.escape(positionKey)}"][data-sim-field="${workspaceField}"]`, $('#vq43-page'));
    const pathButton = pathInput?.parentElement?.querySelector('button[data-vq-action="simulation-browse"]');
    if (pathInput && pathButton) {
      const status = workspaceInspectStatusFor(positionKey, kind, pathInput.value);
      const busy = !!status && ['picking','queued','reading'].includes(status.phase);
      pathButton.dataset.vqWorkspaceBusy = busy ? '1' : '0';
      pathButton.setAttribute('aria-busy', busy ? 'true' : 'false');
      pathButton.textContent = status?.phase === 'picking' ? '선택 중' : status?.phase === 'queued' ? '대기 중' : status?.phase === 'reading' ? '읽는 중' : pathInput.value ? '변경' : '선택';
    }
    bindPageControls();
    restoreSimulationViewport(view);
    refreshAllToolNameValidation();
  }

export {
  preferredWorkspaceStream,
  refreshWorkspaceInspectionUi,
  workspaceInfoSummary,
  workspaceSelectHtml
};
