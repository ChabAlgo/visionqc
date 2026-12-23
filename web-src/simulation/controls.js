import { safeJsonParse, safeStorageGet, safeStorageSet, state } from "../app/state.js";
import { showToast } from "../app/shell.js";
import {
  cloneSimulation,
  ensureSimulationForm,
  flushSimulationControls,
  isMultiFolderSelectionField,
  persistSimulationForm,
  refreshSimulationOptionsOnly,
  renderSimulationPreserveScroll,
  setSimulationFolderRoots,
  simulationDefaultFallback,
  simulationDefaultTools,
  simulationDefaults,
  simulationFolderRoots,
  simulationPositionDefs,
  simulationScopeObject
} from "./form.js";
import { clearWorkspaceInspectStatus, setWorkspaceInspectStatus } from "../workspace/inspection.js";
import { requestSimulationPicker } from "../platform/picker.js";
import { $, $$, escapeHtml, positionDefs, positionNames } from "../shared/format.js";
import { refreshWorkspaceInspectionUi } from "../workspace/panel.js";
import { persistThresholds } from "../analysis/values.js";
import { parsePositionAliases, persistPositions, positionDefByKey, validatePositionDefinition } from "../settings/positions.js";
import { rebuildModel } from "../analysis/model.js";
import { renderCurrentPage } from "../app/router.js";
import { bindPageControls } from "../app/bindings.js";
import { neurocleStatus } from "../neurocle/runtime.js";
import { deleteHandle, loadHandles, saveHandle } from "../platform/storage.js";
import { NG_POSITION_PREFIX, RESULT_PREFIX, SIM_DEFAULT_KEY, SIM_LEGACY_DEFAULT_KEY } from "../app/config.js";
import { agentFetch } from "../platform/agent.js";
  async function browseSimulationPath(control) {
    if (state.simulationAgent.status !== 'connected') { showToast('먼저 Local Agent를 실행/연결하세요.', true); return; }
    if (state.simulationPickerPending) { showToast('이미 열린 파일/폴더 선택 창을 먼저 완료하거나 취소하세요.', true); return; }
    const scope = control.dataset.simScope || (control.dataset.simKey ? 'position' : 'root');
    const key = control.dataset.simKey || '';
    const field = control.dataset.simField;
    const kind = control.dataset.simKind || 'folder';
    const fileType = control.dataset.simFileType || (kind === 'file' ? 'workspace' : 'folder');
    const target = simulationScopeObject(scope, key);
    if (!target || !field) return;
    const imageFolderList = kind === 'folder' && isMultiFolderSelectionField(scope, field);
    const current = imageFolderList ? simulationFolderRoots(target, scope, field)[0] || '' : target[field] || '';
    const workspaceKind = fileType === 'workspace' && scope === 'position' && key
      ? (field.toLowerCase().startsWith('blue') ? 'blue' : 'green')
      : '';
    const originalText = control.textContent;
    if (workspaceKind) {
      setWorkspaceInspectStatus(key, workspaceKind, current, 'picking', 'Workspace 선택 창을 여는 중...');
    } else {
      control.disabled = true;
      control.textContent = '여는 중...';
    }
    try {
      const data = await requestSimulationPicker(kind === 'file' ? '/api/pick/file' : '/api/pick/folder', { initialPath:current, fileType, multiple:imageFolderList });
      let selectedPaths = Array.isArray(data?.paths) ? data.paths.filter(Boolean) : (data?.path ? [data.path] : []);
      if (!data.ok || selectedPaths.length === 0) {
        if (workspaceKind) clearWorkspaceInspectStatus(key, workspaceKind, true);
        if (data.error) showToast(`선택 실패: ${data.error}`, true);
        return;
      }
      const currentTarget = simulationScopeObject(scope, key);
      if (!currentTarget) return;
      if (imageFolderList) {
        if (control.dataset.simAppend === '1') selectedPaths = [...simulationFolderRoots(currentTarget, scope, field), ...selectedPaths];
        selectedPaths = setSimulationFolderRoots(currentTarget, scope, field, selectedPaths);
      }
      else currentTarget[field] = selectedPaths[0];
      if (workspaceKind === 'green') currentTarget.greenWorkspaceInfo = null;
      else if (workspaceKind === 'blue') currentTarget.blueWorkspaceInfo = null;
      persistSimulationForm();
      if (workspaceKind) {
        // Runtime File Load 전에도 선택한 경로를 즉시 input에 보입니다.
        const selector = `input[data-sim-scope="${CSS.escape(scope)}"][data-sim-field="${CSS.escape(field)}"]${key?`[data-sim-key="${CSS.escape(key)}"]`:''}`;
        const input = $(selector, $('#vq43-page'));
        if (input) input.value = selectedPaths[0];
        clearWorkspaceInspectStatus(key, workspaceKind, false);
        refreshWorkspaceInspectionUi(key, workspaceKind);
      } else {
        const selector = `input[data-sim-scope="${CSS.escape(scope)}"][data-sim-field="${CSS.escape(field)}"]${key?`[data-sim-key="${CSS.escape(key)}"]`:''}`;
        const input = $(selector, $('#vq43-page'));
        if (input) input.value = imageFolderList ? selectedPaths.join('; ') : selectedPaths[0];
        if (imageFolderList && selectedPaths.length > 1) showToast(`Image Folder ${selectedPaths.length}개를 선택했습니다. 순서대로 모두 Simulation에 사용합니다.`);
      }
    } catch (error) {
      if (workspaceKind) clearWorkspaceInspectStatus(key, workspaceKind, true);
      showToast(`선택 실패: ${error.message}`, true);
    }
    finally {
      if (control && control.isConnected) { control.disabled = false; control.textContent = originalText || '선택'; }
    }
  }

  function createPositionKey(name) {
    const base = String(name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 28) || 'POSITION';
    let key = base, seq = 2;
    while (positionDefs().some(p => p.key.toUpperCase() === key.toUpperCase())) key = `${base}_${seq++}`;
    return key;
  }

  function migrateThresholdPosition(oldName, newName) {
    const next = {};
    Object.entries(state.thresholds || {}).forEach(([key,value]) => {
      if (key.startsWith(`${oldName}|`)) next[`${newName}|${key.slice(oldName.length + 1)}`] = value;
      else next[key] = value;
    });
    state.thresholds = next;
    persistThresholds();
  }

  function addPositionDefinition(name, aliases = []) {
    const clean = String(name || '').trim();
    if (!clean) { showToast('Position 이름을 입력하세요.', true); return null; }
    if (positionNames().some(x => x.toUpperCase() === clean.toUpperCase())) { window.alert('같은 Position 이름이 이미 있습니다.'); return null; }
    try {validatePositionDefinition(clean,aliases);} catch(error){window.alert(error.message);return null;}
    const def = { key:createPositionKey(clean), name:clean, aliases };
    state.positions.push(def);
    persistPositions();
    const form = ensureSimulationForm();
    form.positions[def.key] = simulationDefaults().positions[def.key] || {
      key:def.key, displayName:def.name, greenWorkspacePath:'', blueWorkspacePath:'', greenImageRoot:'', blueImageRoot:'',
      greenStreamName:'기본값', blueStreamName:'기본값', blueToolName:'Locate', greenWorkspaceInfo:null, blueWorkspaceInfo:null, greenKeyword:'', integratedKeyword:''
    };
    ['green','blue','integrated'].forEach(mode => {
      form.activePositionsByMode[mode] = Array.isArray(form.activePositionsByMode[mode]) ? form.activePositionsByMode[mode] : [];
      form.activePositionsByMode[mode].push(def.key);
    });
    syncSimulationFallbackRows(false, form);
    persistSimulationForm();
    if (!state.selectedMissPosition) state.selectedMissPosition = clean;
    rebuildModel(false);
    return def;
  }

  function addCustomPosition() {
    const input = $('#vq43-new-position-name') || $('#vq43-sim-new-position-name');
    const aliasInput=$('#vq43-new-position-aliases') || $('#vq43-sim-new-position-aliases');
    const def = addPositionDefinition(input?.value || '',parsePositionAliases(aliasInput?.value));
    if (!def) return;
    if (input) input.value = '';
    if(aliasInput)aliasInput.value='';
    if (state.page === 'simulation') renderSimulationPreserveScroll();
    else { renderCurrentPage(); bindPageControls(); }
    showToast(`${def.name} Position을 추가했습니다.`);
  }

  function addSimulationPosition() { addCustomPosition(); }

  async function renameCustomPosition(key, requestedName) {
    const def = positionDefByKey(key);
    if (!def) return;
    const oldName = def.name;
    const newName = String(requestedName || '').trim();
    if (!newName) { renderCurrentPage(); return showToast('Position 이름은 비워둘 수 없습니다.', true); }
    if (oldName === newName) return;
    if (positionNames().some(name => name !== oldName && name.toUpperCase() === newName.toUpperCase())) {
      renderCurrentPage(); window.alert('같은 Position 이름이 이미 있습니다.'); return;
    }

    if(state.simulationProgress?.running||neurocleStatus?.busy) {window.alert('시뮬레이션 종료 후 이름을 변경하세요.');renderCurrentPage();return;}
    const aliases=[...new Set([...(def.aliases||[]),oldName])].filter(x=>x!==newName);
    try {validatePositionDefinition(newName,aliases,key);}catch(error){window.alert(error.message);renderCurrentPage();return;}
    def.name = newName;def.aliases=aliases;
    persistPositions();
    const input = state.resultInputs[oldName];
    if (input) {
      delete state.resultInputs[oldName];
      input.position = newName;
      (input.rows || []).forEach(row => { row.position = newName; });
      state.resultInputs[newName] = input;
      try {
        if (input.handle) await saveHandle(`${RESULT_PREFIX}${newName}`, input.handle);
        await deleteHandle(`${RESULT_PREFIX}${oldName}`);
      } catch (_) { }
    }
    state.ngImages=state.ngImages.map(image=>image.position===oldName?{...image,position:newName}:image);
    if(state.dashboardPositions)state.dashboardPositions=state.dashboardPositions.map(p=>p===oldName?newName:p);
    if(state.historyFilters.position===oldName)state.historyFilters.position=newName;
    if(state.historyFilters.positions)state.historyFilters.positions=state.historyFilters.positions.map(p=>p===oldName?newName:p);
    if(state.remoteAnalysis){const remote=state.remoteAnalysis;if(remote.inputs?.[oldName]){remote.inputs[newName]=remote.inputs[oldName];delete remote.inputs[oldName];}remote.excludedPositions=(remote.excludedPositions||[]).map(p=>p===oldName?newName:p);}
    state.historyLoaded=false;
    if (state.ngFolderNames[oldName]) {
      state.ngFolderNames[newName] = state.ngFolderNames[oldName];
      delete state.ngFolderNames[oldName];
    }
    try {
      const handles = await loadHandles();
      const savedNg = handles.find(item => item.key === `${NG_POSITION_PREFIX}${oldName}`);
      if (savedNg?.handle) await saveHandle(`${NG_POSITION_PREFIX}${newName}`, savedNg.handle);
      await deleteHandle(`${NG_POSITION_PREFIX}${oldName}`);
    } catch (_) { }
    migrateThresholdPosition(oldName, newName);
    if (state.selectedMissPosition === oldName) state.selectedMissPosition = newName;
    if (state.analysisPosition === oldName) state.analysisPosition = newName;
    const form = ensureSimulationForm();
    if (form.positions[key]) form.positions[key].displayName = newName;
    const fallback = (form.blue.fallbacks || []).find(x => x.slotKey === key);
    if (fallback) fallback.displayName = newName;
    persistSimulationForm();
    rebuildModel(false);
    renderCurrentPage(); bindPageControls();
    showToast(`Position 이름을 ${oldName} → ${newName}(으)로 변경했습니다.`);
  }

  async function removeCustomPosition(key) {
    const def = positionDefByKey(key);
    if (!def) return;
    if (positionDefs().length <= 1) return showToast('Position은 최소 1개 유지해야 합니다.', true);
    const name = def.name;
    const hasData = !!state.resultInputs[name] || state.ngImages.some(x => x.position === name);
    if (hasData && !window.confirm(`${name} Position과 연결된 분석 Input/NG 이미지 설정도 함께 제거할까요?`)) return;
    state.positions = positionDefs().filter(p => p.key !== key);
    persistPositions();
    delete state.resultInputs[name];
    state.ngImages = state.ngImages.filter(x => x.position !== name);
    delete state.ngFolderNames[name];
    try { await deleteHandle(`${RESULT_PREFIX}${name}`); await deleteHandle(`${NG_POSITION_PREFIX}${name}`); } catch (_) { }
    const form = ensureSimulationForm();
    delete form.positions[key];
    ['green','blue','integrated'].forEach(mode => { form.activePositionsByMode[mode] = (form.activePositionsByMode[mode] || []).filter(x => x !== key); });
    form.blue.fallbacks = (form.blue.fallbacks || []).filter(x => x.slotKey !== key);
    persistSimulationForm();
    if (state.selectedMissPosition === name) state.selectedMissPosition = positionNames()[0] || '';
    if (state.analysisPosition === name) state.analysisPosition = 'ALL';
    rebuildModel(false);
    renderCurrentPage(); bindPageControls();
    showToast(`${name} Position을 제거했습니다.`);
  }

  function removeSimulationPosition(key) { removeCustomPosition(key); }

  function saveSimulationDefaults() {
    const form = ensureSimulationForm();
    safeStorageSet(SIM_DEFAULT_KEY, JSON.stringify(form));
    showToast('현재 시뮬레이션 설정을 기본값으로 저장했습니다.');
  }

  function restoreSimulationDefaults() {
    const saved = safeJsonParse(safeStorageGet(SIM_DEFAULT_KEY) || safeStorageGet(SIM_LEGACY_DEFAULT_KEY), null);
    state.simulationForm = saved && typeof saved === 'object' ? cloneSimulation(saved) : simulationDefaults();
    ensureSimulationForm(); persistSimulationForm();
    renderSimulationPreserveScroll();
    showToast(saved ? '저장한 기본값을 복원했습니다.' : '원본 DL_Simulation v1.13 기본값으로 복원했습니다.');
  }

  function addSimulationTool() {
    flushSimulationControls();
    const form = ensureSimulationForm();
    form.green.tools.push({ toolName:'',threshold:0.5,judgement:form.green.judgements[0]?.name || 'Scrap',selected:false });
    persistSimulationForm(); refreshSimulationOptionsOnly();
    showToast('Tool 행을 추가했습니다.');
  }

  function removeSelectedSimulationTools() {
    flushSimulationControls();
    const form = ensureSimulationForm();
    const selectedIndexes = new Set($$('input[data-sim-tool-field="selected"]:checked', $('#vq43-shell')).map(input => Number(input.dataset.simToolIndex)));
    const next = form.green.tools.filter((tool, index) => !tool.selected && !selectedIndexes.has(index));
    if (next.length === form.green.tools.length) { showToast('제거할 Tool의 선택 체크박스를 먼저 체크하세요.', true); return; }
    const removed = form.green.tools.length - next.length;
    form.green.tools = next;
    persistSimulationForm(); refreshSimulationOptionsOnly();
    showToast(`${removed}개 Tool을 제거했습니다.`);
  }

  function resetSimulationTools() {
    ensureSimulationForm().green.tools = simulationDefaultTools();
    persistSimulationForm(); refreshSimulationOptionsOnly();
  }

  function addSimulationJudgement() {
    const form = ensureSimulationForm();
    const nonError = form.green.judgements.filter(x => String(x.name).toUpperCase() !== 'ERROR');
    const nextPriority = nonError.reduce((m,x) => Math.max(m, Number(x.priority)||0), 0) + 1;
    form.green.judgements.splice(Math.max(0, form.green.judgements.findIndex(x => String(x.name).toUpperCase() === 'ERROR')), 0, {priority:nextPriority,name:''});
    renumberSimulationJudgements(form);
    persistSimulationForm(); refreshSimulationOptionsOnly();
  }

  function removeSimulationJudgement(index) {
    const form = ensureSimulationForm();
    if (!form.green.judgements[index]) return;
    if (String(form.green.judgements[index].name).toUpperCase() === 'ERROR') { showToast('ERROR Judgement는 유지합니다.', true); return; }
    form.green.judgements.splice(index,1); renumberSimulationJudgements(form); persistSimulationForm(); refreshSimulationOptionsOnly();
  }

  function moveSimulationJudgement(index, delta) {
    const form = ensureSimulationForm();
    const next = index + delta;
    if (index < 0 || next < 0 || index >= form.green.judgements.length || next >= form.green.judgements.length) return;
    const a = form.green.judgements[index], b = form.green.judgements[next];
    if (String(a.name).toUpperCase() === 'ERROR' || String(b.name).toUpperCase() === 'ERROR') return;
    form.green.judgements[index] = b; form.green.judgements[next] = a;
    renumberSimulationJudgements(form); persistSimulationForm(); refreshSimulationOptionsOnly();
  }

  function setSimulationJudgementPriority(index, requested) {
    const form = ensureSimulationForm();
    const item = form.green.judgements[index];
    const isError = (judgement) => String(judgement?.name).toUpperCase() === 'ERROR';
    const ordered = form.green.judgements.filter((judgement) => !isError(judgement));
    const target = Number(requested);
    if (item && !isError(item) && Number.isInteger(target) && target >= 1 && target <= ordered.length) {
      ordered.splice(ordered.indexOf(item), 1);
      ordered.splice(target - 1, 0, item);
      form.green.judgements = [...ordered, ...form.green.judgements.filter(isError)];
      renumberSimulationJudgements(form); persistSimulationForm();
    }
    refreshSimulationOptionsOnly();
  }

  function renumberSimulationJudgements(form = ensureSimulationForm()) {
    let p = 1;
    form.green.judgements.forEach(j => {
      if (String(j.name).toUpperCase() === 'ERROR') j.priority = 99;
      else j.priority = p++;
    });
  }

  function syncSimulationFallbackRows(rerender = true, suppliedForm = null) {
    const form = suppliedForm || (state.simulationMode === 'vpdl' ? state.vpdlForm : state.simulationForm) || simulationDefaults();
    form.blue = form.blue || simulationDefaults().blue;
    const existing = Array.isArray(form.blue.fallbacks) ? form.blue.fallbacks : [];
    const next = [];
    simulationPositionDefs().map(x => x.key).forEach(key => {
      const def = simulationPositionDefs().find(x => x.key === key); if (!def) return;
      const toolName = form.positions?.[key]?.blueToolName || 'Locate';
      const found = existing.find(x => x && x.slotKey === key && String(x.toolName || '').toLowerCase() === String(toolName).toLowerCase()) || existing.find(x => x && x.slotKey === key);
      next.push(Object.assign(simulationDefaultFallback(key,def.label,toolName), found || {}, {slotKey:key,displayName:def.label,toolName}));
    });
    form.blue.fallbacks = next;
    if (!suppliedForm) { persistSimulationForm(); if (rerender) renderSimulationPreserveScroll(); }
  }

  async function pickSimulationFallbackSample(index) {
    const form = ensureSimulationForm(); const row = form.blue.fallbacks[index]; if (!row) return;
    if (state.simulationPickerPending) { showToast('이미 열린 파일/폴더 선택 창을 먼저 완료하거나 취소하세요.', true); return; }
    const slotKey = row.slotKey;
    if (state.simulationAgent.status !== 'connected') { showToast('먼저 Local Agent를 연결하세요.', true); return; }
    const button = $(`[data-vq-action="simulation-fallback-sample"][data-index="${index}"]`);
    const originalText = button?.textContent || '선택';
    if (button) { button.disabled = true; button.textContent = '선택 중...'; }
    try {
      const data = await requestSimulationPicker('/api/pick/file', { initialPath:row.sampleImagePath || '',fileType:'image' });
      if (data.ok && data.path) {
        const current = ensureSimulationForm().blue.fallbacks.find((item) => item.slotKey === slotKey);
        if (!current) return;
        current.sampleImagePath = data.path;
        persistSimulationForm();
        const currentIndex = ensureSimulationForm().blue.fallbacks.findIndex((item) => item.slotKey === slotKey);
        const input = $(`[data-sim-fallback-index="${currentIndex}"][data-sim-fallback-field="sampleImagePath"]`);
        if (input) input.value = data.path;
        showToast(`${current.displayName} 미리보기 이미지를 선택했습니다.`);
      } else if (data.error) showToast(`샘플 선택 실패: ${data.error}`, true);
    } catch (error) { showToast(`샘플 선택 실패: ${error.message}`, true); }
    finally { if (button?.isConnected) { button.disabled = false; button.textContent = originalText; } }
  }

  async function previewSimulationFallback(index) {
    flushSimulationControls();
    const form = ensureSimulationForm(); const row = form.blue.fallbacks[index]; if (!row) return;
    const slotKey = row.slotKey;
    if (state.simulationAgent.status !== 'connected') { showToast('먼저 Local Agent를 연결하세요.', true); return; }
    if (!row.sampleImagePath) { showToast('샘플 이미지를 먼저 선택하세요.', true); return; }
    const button = $(`[data-vq-action="simulation-fallback-preview"][data-index="${index}"]`);
    const originalText = button?.textContent || '미리보기';
    if (button) { button.disabled = true; button.textContent = '생성 중...'; }
    try {
      const data = await agentFetch('/api/blue/fallback/preview', { method:'POST', timeout:120000, body:{
        sampleImagePath:row.sampleImagePath, cropWidth:Number(form.blue.cropWidth), cropHeight:Number(form.blue.cropHeight),
        fallbackShiftX:Number(row.fallbackShiftX), fallbackShiftY:Number(row.fallbackShiftY),
        previewRoiX:Number(row.previewRoiX), previewRoiY:Number(row.previewRoiY), previewRoiW:Number(row.previewRoiW), previewRoiH:Number(row.previewRoiH)
      }});
      if (!data.ok) throw new Error(data.error || 'Preview 실패');
      const current = ensureSimulationForm().blue.fallbacks.find((item) => item.slotKey === slotKey) || row;
      const modal = $('#vq43-sim-preview-modal');
      if (modal) {
        modal.innerHTML = `<div class="vq43-sim-preview-dialog"><div class="vq43-sim-preview-head"><strong>${escapeHtml(current.displayName)} · ${escapeHtml(current.toolName)} Fallback Preview</strong><button data-vq-action="simulation-preview-close">×</button></div><div class="vq43-sim-preview-grid"><figure><img src="${data.original}" alt="Original + Fallback Crop"><figcaption>Original + Fallback Crop</figcaption></figure><figure><img src="${data.crop}" alt="Fallback Crop + ROI"><figcaption>Fallback Crop + ROI</figcaption></figure><figure><img src="${data.roi}" alt="ROI"><figcaption>ROI</figcaption></figure></div></div>`;
        modal.classList.add('open'); bindPageControls();
      }
    } catch (error) { showToast(`Fallback Preview 실패: ${error.message}`, true); }
    finally { if (button?.isConnected) { button.disabled = false; button.textContent = originalText; } }
  }

  function closeSimulationPreview() {
    const modal = $('#vq43-sim-preview-modal'); if (modal) { modal.classList.remove('open'); modal.innerHTML = ''; }
  }

export {
  addCustomPosition,
  addPositionDefinition,
  addSimulationJudgement,
  addSimulationPosition,
  addSimulationTool,
  browseSimulationPath,
  closeSimulationPreview,
  moveSimulationJudgement,
  pickSimulationFallbackSample,
  previewSimulationFallback,
  removeCustomPosition,
  removeSelectedSimulationTools,
  removeSimulationJudgement,
  removeSimulationPosition,
  renameCustomPosition,
  renumberSimulationJudgements,
  resetSimulationTools,
  restoreSimulationDefaults,
  saveSimulationDefaults,
  setSimulationJudgementPriority,
  syncSimulationFallbackRows
};
