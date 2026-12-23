import { runtimeDesigner } from "../simulation/runtime-log.js";
import {
  ensureSimulationForm, simulationActivePositions,
  isMultiFolderSelectionField,
  simulationFolderRoots,
  simulationPositionDefs,
  simulationScopeObject
} from "../simulation/form.js";
import { state } from "../app/state.js";
import { workspaceInspectStatusFor, workspaceLoadingPresentation } from "./inspection.js";
import { workspaceStreams } from "./catalog.js";
import { escapeHtml } from "../shared/format.js";
  function simulationWorkspaceInspectorPanel() {
    const form = ensureSimulationForm();
    const revealStructure = !!state.simulationWorkspaceLoading ||
      (!!state.simulationRuntimeToken && (!!state.simulationAgent.runtimePreloaded || !!state.simulationProgress?.running));
    const progress = state.simulationWorkspaceLoadProgress || {completed:0,total:0};
    const buttonText = state.simulationWorkspaceLoading ? `Runtime 로드 중 ${progress.completed}/${progress.total}` : 'Runtime File Load';
    const loadButton = `<button id="vq43-runtime-file-load" class="vq43-btn vq43-btn-blue" data-vq-action="simulation-runtime-load" ${state.simulationWorkspaceLoading || state.simulationAgent.status !== 'connected' || state.simulationAgent.vpdlAvailable === false ? 'disabled' : ''}>${buttonText}</button>`;
    if (state.simulationMode === 'vpdl') {
      const p = form.positions[simulationActivePositions('vpdl',form)[0]];
      const info = p?.greenWorkspaceInfo;
      const stream = workspaceStreams(info).find(t => t.name === p?.greenStreamName);
      const ready = revealStructure && info?.ok && stream && !state.simulationWorkspaceLoading;
      const hint = state.simulationWorkspaceLoading ? '체인을 읽는 중…' : info?.error || 'Runtime File Load 후 연결 구조와 선택 가능한 API가 표시됩니다.';
      return `<section class="vq43-sim-panel vq43-workspace-panel vq-vpdl"><div class="vq43-sim-panel-head"><div><strong>VPDL 체인 · 결과 API</strong><span>${escapeHtml(p?.displayName || '')} / ${escapeHtml(p?.greenStreamName || '')}</span></div>${loadButton}</div>
        ${ready ? runtimeDesigner({path:p.greenWorkspacePath,info,vpdlChain:true},stream) : '<p>'+escapeHtml(hint)+'</p>'}</section>`;
    }
    if (!revealStructure) {
      return `<section class="vq43-sim-panel vq43-workspace-panel collapsed"><div class="vq43-sim-panel-head"><div><strong>Workspace Runtime Structure</strong><span>Runtime File Load 완료 후 Position별 구조를 표시합니다.</span></div>${loadButton}</div></section>`;
    }
    const cards = simulationPositionDefs().map(({key,label}) => {
      const position = form.positions[key];
      if (!position) return '';
      const kinds = [
        {kind:'green', title:'Green', info:position.greenWorkspaceInfo, path:position.greenWorkspacePath},
        {kind:'blue', title:'Blue', info:position.blueWorkspaceInfo, path:position.blueWorkspacePath}
      ].filter((item) => item.path || item.info || workspaceInspectStatusFor(key,item.kind,item.path));
      if (!kinds.length) return '';

      const sections = kinds.map((item) => {
        const loadState = workspaceInspectStatusFor(key,item.kind,item.path);
        const loading = workspaceLoadingPresentation(loadState);
        const status = loading ? 'loading' : !item.info ? 'pending' : item.info.ok ? 'ok' : 'error';
        const streamHtml = workspaceStreams(item.info).map((stream) => `<div class="vq43-workspace-stream"><strong>${escapeHtml(stream.name || '기본값')}</strong>${(stream.tools || []).map((tool) => {
          const meta=[];
          if (tool.tags?.length) meta.push(`Tags ${tool.tags.join(', ')}`);
          if (tool.classes?.length) meta.push(`Classes ${tool.classes.join(', ')}`);
          if (tool.features?.length) meta.push(`Features ${tool.features.join(', ')}`);
          const typeText = String(tool.type || '').toLowerCase();
          const color = typeText.includes('red') ? 'red' : typeText.includes('blue') ? 'blue' : typeText.includes('green') ? 'green' : item.kind;
          return `<span class="vq43-workspace-tool ${color}"><b>${escapeHtml(tool.type || 'Tool')}</b> ${escapeHtml(tool.name || '')}<small>${escapeHtml(meta.join(' · ') || '-')}</small></span>`;
        }).join('') || '<em>Tool 없음</em>'}${state.simulationMode==='green'?'':runtimeDesigner(item,stream)}</div>`).join('');
        const badge = loading?.badge || (status === 'ok' ? 'READ OK' : status === 'error' ? 'READ ERROR' : 'LOAD WAIT');
        const content = loading
          ? `<p>${escapeHtml(loading.detail)}</p>`
          : status === 'error'
            ? `<p>${escapeHtml(item.info?.error || '구조 읽기 실패')}</p>`
            : streamHtml || '<p>Runtime File Load를 누르면 Stream / Tool / Tag / Class / Feature를 표시합니다.</p>';
        return { status, html:`<section class="vq43-workspace-kind-card ${status}"><header><div><b>${item.title}</b><small title="${escapeHtml(item.path || '')}">${escapeHtml(item.path || 'Workspace 경로 미선택')}</small></div><span>${escapeHtml(badge)}</span></header>${content}</section>` };
      });

      const statuses = sections.map((section) => section.status);
      const status = statuses.includes('error') ? 'error' : statuses.includes('loading') ? 'loading' : statuses.every((value) => value === 'ok') ? 'ok' : 'pending';
      const badge = status === 'error' ? 'READ ERROR' : status === 'loading' ? 'LOADING' : status === 'ok' ? 'READY' : 'LOAD WAIT';
      return `<article class="vq43-workspace-position-card ${status}"><header><strong>${escapeHtml(label)}</strong><span>${badge}</span></header><div class="vq43-workspace-kind-grid">${sections.map((section) => section.html).join('')}</div></article>`;
    }).filter(Boolean);
    return `<section class="vq43-sim-panel vq43-workspace-panel"><div class="vq43-sim-panel-head"><div><strong>Workspace Runtime Structure</strong><span>Position별 Green · Blue 구조 · 실제 Simulation Runtime 선로딩</span></div>${loadButton}</div><div class="vq43-workspace-card-grid">${cards.join('') || '<div class="vq43-workspace-empty">Runtime File Load 결과가 없습니다.</div>'}</div></section>`;
  }

  function simPathField(scope, key, field, title, placeholder, kind='file', fileType='workspace', disabled=false) {
    const target = simulationScopeObject(scope, key);
    const multipleImageFolders = kind === 'folder' && isMultiFolderSelectionField(scope, field);
    const imageRoots = multipleImageFolders ? simulationFolderRoots(target, scope, field) : [];
    const value = multipleImageFolders ? imageRoots.join('; ') : target?.[field] || '';
    const workspaceKind = fileType === 'workspace' && scope === 'position' && key ? (field.toLowerCase().startsWith('blue') ? 'blue' : 'green') : '';
    const status = workspaceKind ? workspaceInspectStatusFor(key, workspaceKind, value) : null;
    const busy = !!status && ['picking','queued','reading'].includes(status.phase);
    const buttonText = status?.phase === 'picking' ? '선택 중' : status?.phase === 'queued' ? '대기 중' : status?.phase === 'reading' ? '읽는 중' : value ? '변경' : '선택';
    const displayTitle = multipleImageFolders ? `${title} (다중 선택)` : title;
    const displayPlaceholder = multipleImageFolders ? `${placeholder} — Ctrl/Shift로 여러 폴더 선택` : placeholder;
    return `<div class="vq43-sim-path ${disabled?'disabled':''}"><span>${escapeHtml(displayTitle)}</span><div><input data-sim-scope="${scope}" data-sim-field="${field}" data-vq-base-disabled="${disabled?'1':'0'}" ${key?`data-sim-key="${key}"`:''} value="${escapeHtml(value)}" placeholder="${escapeHtml(displayPlaceholder)}" ${disabled?'disabled':''}><button type="button" data-vq-action="simulation-browse" data-sim-scope="${scope}" data-sim-kind="${kind}" data-sim-file-type="${fileType}" data-sim-multiple="${multipleImageFolders?'1':'0'}" data-sim-field="${field}" data-vq-base-disabled="${disabled?'1':'0'}" ${key?`data-sim-key="${key}"`:''} data-vq-workspace-busy="${busy?'1':'0'}" ${disabled||busy?'disabled':''} aria-busy="${busy?'true':'false'}">${escapeHtml(buttonText)}</button>${multipleImageFolders?`<button type="button" data-vq-action="simulation-browse" data-sim-append="1" data-sim-scope="${scope}" data-sim-kind="folder" data-sim-file-type="folder" data-sim-multiple="1" data-sim-field="${field}" ${key?`data-sim-key="${key}"`:""} data-vq-base-disabled="${disabled?"1":"0"}" title="기존 폴더를 유지하고 다른 경로의 이미지 폴더를 추가합니다. 중복 경로는 한 번만 검사합니다." ${disabled?"disabled":""}>＋ 추가</button>`:""}</div></div>`;
  }

export { simPathField, simulationWorkspaceInspectorPanel };
