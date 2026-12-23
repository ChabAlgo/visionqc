import { state } from "../app/state.js";
import {
  ensureSimulationForm,
  simulationActivePositions,
  simulationPositionDefs,
  simulationScopeObject
} from "./form.js";
import { escapeHtml, numberText } from "../shared/format.js";
import { simPathField } from "../workspace/structure.js";
import { workspaceInfoSummary, workspaceSelectHtml } from "../workspace/panel.js";
import { SIMULATION_TOOLTIPS } from "../host/tooltips.js";
import { workspaceTools } from "../workspace/catalog.js";
  function simulationPositionRows() {
    const mode = state.simulationMode || 'integrated';
    const form = ensureSimulationForm();
    const active = simulationActivePositions(mode, form);
    if (mode === 'vpdl') {
      const key = active[0], p = form.positions[key];
      if (!p) return '<p>설정에서 Position을 추가하세요.</p>';
      return `<div class="vq-vpdl-paths"><label class="vq43-sim-compact-field"><span>Position</span><select data-vpdl-position>${simulationPositionDefs().map(d=>`<option value="${escapeHtml(d.key)}" ${key===d.key?'selected':''}>${escapeHtml(d.label)}</option>`).join('')}</select></label>
        ${simPathField('position',key,'greenWorkspacePath','Workspace','Runtime Workspace (.vrws)','file','workspace')}
        ${simPathField('position',key,'greenImageRoot','Image Folder','원본 이미지 폴더','folder','folder')}
        ${workspaceSelectHtml(key,'green','greenStreamName',p.greenStreamName)}</div>`;
    }
    const keywordMode = mode === 'green' ? !!form.green.keywordMode : mode === 'integrated' ? !!form.integrated.keywordMode : false;
    return simulationPositionDefs().map(({key,label}) => {
      const p = form.positions[key], enabled = active.includes(key);
      const head = `<div class="vq43-sim-position-ident"><label class="vq43-sim-position-enable"><input type="checkbox" data-sim-active-position="${key}" data-sim-mode="${mode}" ${enabled?'checked':''}><strong>${escapeHtml(label)}</strong></label><button class="vq43-sim-remove-position" data-vq-action="simulation-remove-position" data-sim-key="${key}" title="Position 전체 제거">×</button></div>`;
      if (mode === 'green') {
        return `<div class="vq43-sim-position-row-new">${head}${simPathField('position',key,'greenWorkspacePath','Workspace','Green Runtime Workspace','file','workspace')}${simPathField('position',key,'greenImageRoot','Image Folder','Green 이미지 폴더','folder','folder',keywordMode)}${workspaceSelectHtml(key,'green','greenStreamName',p.greenStreamName,'Green')}${keywordMode?`<label class="vq43-sim-compact-field"><span>Keyword</span><input data-sim-scope="position" data-sim-field="greenKeyword" data-sim-key="${key}" value="${escapeHtml(p.greenKeyword)}"></label>`:''}${workspaceInfoSummary(key,'green')}</div>`;
      }
      if (mode === 'blue') {
        return `<div class="vq43-sim-position-row-new">${head}${simPathField('position',key,'blueWorkspacePath','Workspace','Blue Runtime Workspace','file','workspace')}${simPathField('position',key,'blueImageRoot','Image Folder','Blue 원본 이미지 폴더','folder','folder')}${workspaceSelectHtml(key,'blue','blueStreamName',p.blueStreamName,'Blue')}${workspaceSelectHtml(key,'blue','blueToolName',p.blueToolName,'Blue')}${workspaceInfoSummary(key,'blue')}</div>`;
      }
      return `<div class="vq43-sim-position-row-new integrated">${head}${simPathField('position',key,'greenWorkspacePath','Green Workspace','Green Runtime Workspace','file','workspace')}${simPathField('position',key,'blueWorkspacePath','Blue Workspace','Blue Runtime Workspace','file','workspace')}${simPathField('position',key,'blueImageRoot','Image Folder','Blue Crop와 공유되는 원본 이미지 폴더','folder','folder',keywordMode)}${workspaceSelectHtml(key,'green','greenStreamName',p.greenStreamName,'Green')}${workspaceSelectHtml(key,'blue','blueStreamName',p.blueStreamName,'Blue')}${workspaceSelectHtml(key,'blue','blueToolName',p.blueToolName,'Blue')}${keywordMode?`<label class="vq43-sim-compact-field"><span>Keyword</span><input data-sim-scope="position" data-sim-field="integratedKeyword" data-sim-key="${key}" value="${escapeHtml(p.integratedKeyword)}"></label>`:''}<div class="vq43-workspace-summary-pair">${workspaceInfoSummary(key,'green')}${workspaceInfoSummary(key,'blue')}</div></div>`;
    }).join('');
  }

  function simulationPositionToolbar() {
    return `<div class="vq43-sim-position-toolbar"><div><strong>Position 구성</strong><span>체크박스는 현재 모드의 사용 여부입니다. Position 추가/삭제는 메인·분석·설정에도 공통 반영됩니다.</span></div><div><input id="vq43-sim-new-position-name" placeholder="대표 이름"><input id="vq43-sim-new-position-aliases" placeholder="별칭 (쉼표 구분)" title="대표 이름과 같은 포지션으로 매칭할 별칭입니다."><button class="vq43-btn vq43-btn-blue" data-vq-action="simulation-add-position">+ Position 추가</button></div></div>`;
  }

  function simulationCheck(scope, field, label, tooltip = '') {
    const target = simulationScopeObject(scope, '');
    const help = tooltip || SIMULATION_TOOLTIPS[field] || '';
    const title = help ? ` title="${escapeHtml(help)}"` : '';
    const dataTooltip = help ? ` data-vq-tooltip="${escapeHtml(help)}"` : '';
    return `<label class="vq43-sim-check"${title}${dataTooltip}><input type="checkbox" data-sim-scope="${scope}" data-sim-field="${field}"${title}${dataTooltip} ${target?.[field]?'checked':''}><span>${escapeHtml(label)}</span></label>`;
  }

  function simulationNumber(scope, field, label, min='', max='', step='1') {
    const target = simulationScopeObject(scope,'');
    return `<label class="vq43-sim-option-field"><span>${escapeHtml(label)}</span><input type="number" data-sim-scope="${scope}" data-sim-field="${field}" value="${escapeHtml(target?.[field] ?? '')}" ${min!==''?`min="${min}"`:''} ${max!==''?`max="${max}"`:''} step="${step}"></label>`;
  }

  function simulationText(scope, field, label, placeholder='') {
    const target = simulationScopeObject(scope,'');
    return `<label class="vq43-sim-option-field"><span>${escapeHtml(label)}</span><input data-sim-scope="${scope}" data-sim-field="${field}" value="${escapeHtml(target?.[field] ?? '')}" placeholder="${escapeHtml(placeholder)}"></label>`;
  }

  function positionParallelOptions() {
    const execution = ensureSimulationForm().execution;
    const activeCount = simulationActivePositions().length;
    const detected = Array.isArray(state.simulationAgent?.gpuDeviceIndices) ? state.simulationAgent.gpuDeviceIndices : [];
    const gpuText = detected.length ? detected.join(', ') : 'Agent 연결 후 확인';
    return `<section class="vq43-sim-option-section"><h3>Position 병렬 실행</h3><div class="vq43-sim-option-grid">
      ${simulationCheck('execution','parallelPositions','Position 독립 병렬 실행')}${simulationCheck('execution','autoDistributeGpu','GPU 자동 균등 배분')}
      ${simulationNumber('execution','maxParallelPositions','최대 동시 Position',1,10)}<label class="vq43-sim-option-field"><span>감지 GPU</span><input value="${escapeHtml(gpuText)}" readonly></label>
    </div><p class="vq43-sim-option-note">활성 Position ${numberText(activeCount)}개를 각각 독립 Runtime으로 실행합니다. GPU 1개면 모든 Worker가 GPU 0을 공유하고, 여러 GPU면 0·1·0·1 순서로 균등 배분합니다. Runtime File Load에서 Worker별 Workspace를 한 번만 준비해 Simulation과 AI SUGGEST에서 재사용합니다.</p></section>`;
  }

  function greenFilterOptions(integrated=false) {
    const scope = integrated ? 'integrated' : 'green';
    const obj = simulationScopeObject(scope,'');
    return `<section class="vq43-sim-option-section"><h3>${integrated?'Integrated Filter / Save':'Green Filter'}</h3>
      ${simPathField(scope,'','cellIdCsvPath','Cell ID CSV','비워두면 전체 검사','file','csv')}
      ${simulationCheck(scope,'keywordMode','Keyword 모드')}
      ${simPathField(scope,'','keywordInputRoot','Keyword Input Root','Keyword 모드 공통 이미지 입력 폴더','folder','folder',!obj.keywordMode)}
      ${integrated?`${simulationCheck('integrated','keepCropImages','결과 Crop 이미지 유지 (Viewer용)')}<p class="vq43-sim-option-note">통합 결과의 원본·Heatmap Viewer를 위해 Crop 이미지를 Output 아래에 보존합니다. 해제하면 원본 Viewer는 계속 사용할 수 있지만, Crop 및 Green Heatmap 재생성은 사용할 수 없습니다.</p>`:''}
    </section>`;
  }

  function greenRuntimeOptions(integrated=false) {
    return `<section class="vq43-sim-option-section"><h3>Green Runtime / HeatMap</h3><div class="vq43-sim-option-grid">
      ${simulationCheck('green','useGpu','GPU 사용')}${simulationText('green','gpuDevices','GPU Devices','0')}
      ${simulationNumber('green','jpegQuality','JPEG Quality',1,100)}${simulationNumber('green','printEvery','Progress Update',1,1000000)}
      ${simulationCheck('green','keepSubfolders','하위 폴더 구조 유지')}${!integrated?simulationCheck('green','heatmapImageSave','NG 원본 위 Heatmap Overlay 저장'):''}
      ${!integrated?`${simulationCheck('green','forceJet','Gray HeatMap → Jet 변환')}${simulationNumber('green','heatmapAlpha','HeatMap Alpha %',0,100)}`:''}
      ${!integrated?simulationNumber('green','heatmapAlphaCut','Alpha Cut',0,255):''}
    </div>${!integrated?'<p class="vq43-sim-option-note">Runtime File Load에서 준비한 Workspace와 Runtime을 Simulation 및 AI SUGGEST가 재사용합니다. 원본 Workspace 파일은 변경하지 않습니다.</p>':''}<p class="vq43-sim-option-note">Progress Update 수만큼 상세 결과를 Agent가 메모리에 모아서 Web 분석 모델로 한 번에 전송합니다.</p></section>`;
  }



  function detectedGreenToolNames() {
    const form = ensureSimulationForm();
    return [...new Set(Object.values(form.positions || {}).flatMap(p =>
      workspaceTools(p.greenWorkspaceInfo, p.greenStreamName || '', 'Green').map(x => String(x.name || '').trim())
    ).filter(Boolean))];
  }

export {
  detectedGreenToolNames,
  greenFilterOptions,
  greenRuntimeOptions,
  positionParallelOptions,
  simulationCheck,
  simulationNumber,
  simulationPositionRows,
  simulationPositionToolbar,
  simulationText
};
