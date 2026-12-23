import { $, $$, numberText, positionDefs } from "../shared/format.js";
import { safePositiveInt, safeStorageSet, state } from "../app/state.js";
import { normalizeStoredWorkspaceInfo } from "../workspace/inspection.js";
import { renumberSimulationJudgements, setSimulationJudgementPriority, syncSimulationFallbackRows } from "./controls.js";
import { positionDefByKey } from "../settings/positions.js";
import { SIM_CONFIG_KEY } from "../app/config.js";
import { renderSimulation } from "./page.js";
import { bindPageControls } from "../app/bindings.js";
import {
  refreshAllToolNameValidation,
  scrollSimulationLogToBottom,
  simulationOptionsPanel,
  updateToolNameValidation
} from "./status.js";
import { simulationPositionRows } from "./options.js";
import { workspaceTools } from "../workspace/catalog.js";
import { refreshWorkspaceInspectionUi } from "../workspace/panel.js";
  const simulationPositionDefs = () => positionDefs().map(x => ({ key:x.key, label:x.name }));

  function simulationDefaultTools() {
    return [
      ['Crack',0.5,'Crack'],['Crack2',0.5,'Crack'],
      ['FoilDamage',0.5,'Damage'],['FoilDamage2',0.5,'Damage'],['FoilDamage3',0.5,'Damage'],
      ['ETC',0.5,'Scrap'],['Separator',0.5,'Scrap'],['Welding',0.5,'Scrap'],['Welding2',0.5,'Scrap'],
      ['Trimming',0.6,'Scrap'],['Trimming2',0.5,'Scrap'],['Trimming3',0.5,'Scrap'],['Trimming4',0.5,'Scrap'],
      ['SideEdge',0.5,'Scrap'],['SideEdge2',0.5,'Scrap']
    ].map(([toolName,threshold,judgement]) => ({
      toolName,threshold,judgement,selected:false
    }));
  }

  function simulationDefaultJudgements() {
    return [
      { priority:1, name:'Crack' },
      { priority:2, name:'Damage' },
      { priority:3, name:'Scrap' },
      { priority:99, name:'ERROR' }
    ];
  }

  function simulationDefaultFallback(key, label, toolName='Locate') {
    return {
      slotKey:key, displayName:label, toolName:toolName || 'Locate', fallbackShiftX:0, fallbackShiftY:200,
      previewRoiX:400, previewRoiY:570, previewRoiW:1658, previewRoiH:589, sampleImagePath:''
    };
  }

  function imageRootListField(field) {
    if (field === 'greenImageRoot') return 'greenImageRoots';
    if (field === 'blueImageRoot') return 'blueImageRoots';
    return '';
  }

  function normalizeImageRoots(value, legacyValue='') {
    const source = Array.isArray(value) && value.length ? value : [Array.isArray(value) ? legacyValue : value || legacyValue];
    const seen = new Set();
    return source.flatMap(item => String(item || '').split(';')).map(item => item.trim()).filter(item => {
      const key = item.toLowerCase();
      if (!item || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function imageRootsForPosition(position, field) {
    const listField = imageRootListField(field);
    if (!position || !listField) return [];
    return normalizeImageRoots(position[listField], position[field] || position.imageRoot || '');
  }

  function setImageRootsForPosition(position, field, paths) {
    const listField = imageRootListField(field);
    const normalized = normalizeImageRoots(paths, '');
    if (position && listField) position[listField] = normalized;
    if (position) position[field] = normalized[0] || '';
    return normalized;
  }

  function isMultiFolderSelectionField(scope, field) {
    return (scope === 'position' && !!imageRootListField(field)) ||
      ((scope === 'green' || scope === 'integrated') && field === 'keywordInputRoot');
  }

  function simulationFolderRoots(target, scope, field) {
    if (!target) return [];
    if (scope === 'position') return imageRootsForPosition(target, field);
    if ((scope === 'green' || scope === 'integrated') && field === 'keywordInputRoot') {
      return normalizeImageRoots(target.keywordInputRoots, target.keywordInputRoot || '');
    }
    return [];
  }

  function setSimulationFolderRoots(target, scope, field, paths) {
    const normalized = normalizeImageRoots(paths, '');
    if (!target) return normalized;
    if (scope === 'position') return setImageRootsForPosition(target, field, normalized);
    if ((scope === 'green' || scope === 'integrated') && field === 'keywordInputRoot') {
      target.keywordInputRoots = normalized;
      target.keywordInputRoot = normalized[0] || '';
    }
    return normalized;
  }

  function simulationDefaults() {
    const positions = {};
    simulationPositionDefs().forEach(({key,label}) => {
      positions[key] = {
        key, displayName:label,
        greenWorkspacePath:'', blueWorkspacePath:'',
        greenImageRoot:'', blueImageRoot:'', greenImageRoots:[], blueImageRoots:[],
        greenStreamName:'기본값', blueStreamName:'기본값', blueToolName:'Locate',
        greenWorkspaceInfo:null, blueWorkspaceInfo:null,
        greenKeyword:'', integratedKeyword:''
      };
    });
    return {
      outputRoot:'', csvMaxRows:1000000, csvSplitByDate:false,
      execution:{ parallelPositions:true, autoDistributeGpu:true, maxParallelPositions:10 },
      activePositionsByMode:{
        green:simulationPositionDefs().map(x => x.key),
        blue:simulationPositionDefs().map(x => x.key),
        integrated:simulationPositionDefs().map(x => x.key)
      },
      positions,
      green:{
        cellIdCsvPath:'', keywordMode:false, keywordInputRoot:'', keywordInputRoots:[], keepSubfolders:false,
        useGpu:true, gpuDevices:'0', jpegQuality:80, heatmapAlpha:55, heatmapAlphaCut:25,
        heatmapImageSave:true, forceJet:true, printEvery:100, originalProcess:false, disableTensorRt:false, freshRuntime:false, detailedDiagnostics:false, disableOptimizedGpuMemory:false,
        tools:simulationDefaultTools(), judgements:simulationDefaultJudgements()
      },
      blue:{
        useGpu:true, gpuDevices:'0', keepSubfolders:true, saveAsJpeg:true, skipExisting:false,
        jpegQuality:80, printEvery:100, cropWidth:2448, cropHeight:2048,
        expectedXMin:1100, expectedXMax:1500, maxYDiff:300,
        fallbacks:simulationPositionDefs().map(({key,label}) => simulationDefaultFallback(key,label,'Locate'))
      },
      integrated:{
        cellIdCsvPath:'', keywordMode:false, keywordInputRoot:'', keywordInputRoots:[], keepCropImages:true, heatmapImageSave:false
      }
    };
  }

  function cloneSimulation(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function mergeSimulationSection(defaults, legacy, current) {
    const legacyValues = Object.fromEntries(Object.entries(legacy || {}).filter(([, value]) => value !== undefined));
    const currentValues = current && typeof current === 'object' ? { ...current } : {};
    return Object.assign({}, defaults || {}, legacyValues, currentValues);
  }

  function ensureSimulationForm() {
    const defaults = simulationDefaults();
    const formKey = state.simulationMode === 'vpdl' ? 'vpdlForm' : 'simulationForm';
    const old = state[formKey] && typeof state[formKey] === 'object' ? state[formKey] : {};
    const form = old;
    form.outputRoot = typeof form.outputRoot === 'string' ? form.outputRoot : '';
    form.csvMaxRows = safePositiveInt(form.csvMaxRows,1000000,2147483647);
    form.csvSplitByDate = form.csvSplitByDate === true;
    form.positions = form.positions && typeof form.positions === 'object' ? form.positions : {};

    const currentDefs = simulationPositionDefs();
    currentDefs.forEach(({key,label}) => {
      const p = form.positions[key] || {};
      const greenImageRoots = normalizeImageRoots(p.greenImageRoots, p.greenImageRoot || p.imageRoot || '');
      const blueImageRoots = normalizeImageRoots(p.blueImageRoots, p.blueImageRoot || p.imageRoot || '');
      Object.assign(p, {
        key,
        displayName:label,
        greenWorkspacePath:String(p.greenWorkspacePath || p.workspacePath || ''),
        blueWorkspacePath:String(p.blueWorkspacePath || p.workspacePath || ''),
        greenImageRoot:greenImageRoots[0] || '', blueImageRoot:blueImageRoots[0] || '',
        greenImageRoots, blueImageRoots,
        greenStreamName:String(p.greenStreamName || p.streamName || '기본값'),
        blueStreamName:String(p.blueStreamName || p.streamName || '기본값'),
        blueToolName:String(p.blueToolName || 'Locate'),
        greenWorkspaceInfo:normalizeStoredWorkspaceInfo(p.greenWorkspaceInfo),
        blueWorkspaceInfo:normalizeStoredWorkspaceInfo(p.blueWorkspaceInfo),
        greenKeyword:String(p.greenKeyword || p.keyword || ''),
        integratedKeyword:String(p.integratedKeyword || p.keyword || '')
      });
      form.positions[key] = p;
    });
    Object.keys(form.positions).forEach(key => { if (!currentDefs.some(x => x.key === key)) delete form.positions[key]; });

    const legacyActive = Array.isArray(form.activePositions) ? form.activePositions.slice() : currentDefs.filter(({key}) => form.positions[key]?.enabled !== false).map(x => x.key);
    form.activePositionsByMode = form.activePositionsByMode && typeof form.activePositionsByMode === 'object' ? form.activePositionsByMode : {};
    ['green','blue','integrated'].forEach(mode => {
      const source = Array.isArray(form.activePositionsByMode[mode]) ? form.activePositionsByMode[mode] : (legacyActive.length ? legacyActive : defaults.activePositionsByMode[mode]);
      form.activePositionsByMode[mode] = source.filter(key => currentDefs.some(x => x.key === key));
    });
    delete form.activePositions;

    const legacyGreen = {
      useGpu:typeof old.useGpu === 'boolean' ? old.useGpu : undefined,
      gpuDevices:old.gpuDevices,
      jpegQuality:old.jpegQuality,
      printEvery:old.printEvery,
      keepSubfolders:typeof old.keepSubfolders === 'boolean' ? old.keepSubfolders : undefined,
      heatmapImageSave:typeof old.heatmapImageSave === 'boolean' ? old.heatmapImageSave : undefined
    };
    const legacyBlue = {
      useGpu:typeof old.useGpu === 'boolean' ? old.useGpu : undefined,
      gpuDevices:old.gpuDevices,
      jpegQuality:old.jpegQuality,
      printEvery:old.printEvery,
      keepSubfolders:typeof old.keepSubfolders === 'boolean' ? old.keepSubfolders : undefined
    };
    const legacyIntegrated = {
      keepCropImages:typeof old.keepCropImages === 'boolean' ? old.keepCropImages : undefined,
      heatmapImageSave:typeof old.heatmapImageSave === 'boolean' ? old.heatmapImageSave : undefined
    };
    // 기존에는 target과 마지막 source가 같은 객체였습니다.
    // Object.assign(target, defaults, ..., target)은 defaults가 target을 먼저 덮기 때문에
    // ensureSimulationForm()을 호출할 때마다 사용자가 편집한 Tool/파라미터가 초기화됩니다.
    // 현재 값을 먼저 복사한 뒤 새 객체로 병합해야 기존 설정이 항상 마지막에 남습니다.
    form.green = mergeSimulationSection(defaults.green, legacyGreen, form.green);
    // Retire experimental settings from saved forms; retain user's inspection/ROI/GPU options.
    Object.assign(form.green, { originalProcess:false, disableTensorRt:false, freshRuntime:false,
      disableOptimizedGpuMemory:false, detailedDiagnostics:false });
    form.blue = mergeSimulationSection(defaults.blue, legacyBlue, form.blue);
    form.integrated = mergeSimulationSection(defaults.integrated, legacyIntegrated, form.integrated);
    form.execution = mergeSimulationSection(defaults.execution, {}, form.execution);
    form.execution.parallelPositions = form.execution.parallelPositions !== false;
    form.execution.autoDistributeGpu = form.execution.autoDistributeGpu !== false;
    form.execution.maxParallelPositions = Math.max(1, Math.min(10, Number(form.execution.maxParallelPositions || 10)));
    // v4.7.9 이전 설정은 Crop 결과를 임시 파일로 삭제했습니다. 기존 기본값(false)을
    // 한 번만 Viewer 보존 기본값(true)으로 이관하고, 이후 사용자가 끈 값은 그대로 유지합니다.
    if (Number(form.integrated.viewerImageRetentionSchema || 0) < 1) {
      form.integrated.keepCropImages = true;
      form.integrated.viewerImageRetentionSchema = 1;
    }
    form.green.keywordInputRoots = normalizeImageRoots(form.green.keywordInputRoots, form.green.keywordInputRoot || '');
    form.green.keywordInputRoot = form.green.keywordInputRoots[0] || '';
    form.integrated.keywordInputRoots = normalizeImageRoots(form.integrated.keywordInputRoots, form.integrated.keywordInputRoot || '');
    form.integrated.keywordInputRoot = form.integrated.keywordInputRoots[0] || '';

    if (!Array.isArray(form.green.tools)) form.green.tools = simulationDefaultTools();
    else form.green.tools = form.green.tools.map(t => {
      const tool = Object.assign({toolName:'',threshold:0.5,judgement:'Scrap',selected:false}, t || {});
      delete tool.positionEnabled; delete tool.positionKeys;
      delete tool.useCaTop; delete tool.useCaBot; delete tool.useAnTop; delete tool.useAnBot;
      return tool;
    });
    if (!Array.isArray(form.green.judgements) || !form.green.judgements.length) form.green.judgements = simulationDefaultJudgements();
    form.green.judgements = form.green.judgements.map((j,i) => ({ priority:Number(j.priority || i + 1), name:String(j.name || '') }));
    if (!form.green.judgements.some(j => String(j.name || '').trim().toUpperCase() === 'ERROR')) {
      form.green.judgements.push({ priority:99, name:'ERROR' });
    }
    renumberSimulationJudgements(form);
    if (!Array.isArray(form.blue.fallbacks)) form.blue.fallbacks = [];
    syncSimulationFallbackRows(false, form);
    state[formKey] = form;
    return form;
  }

  function simulationActivePositions(mode = state.simulationMode || 'integrated', form = ensureSimulationForm()) {
    if (mode === 'vpdl') {
      const keys = Object.keys(form.positions);
      return keys.includes(form.vpdlPosition) ? [form.vpdlPosition] : keys.slice(0,1);
    }
    const key = ['green','blue','integrated'].includes(mode) ? mode : 'integrated';
    const list = form.activePositionsByMode?.[key];
    return Array.isArray(list) ? list.filter(key => positionDefByKey(key)) : [];
  }

  function persistSimulationForm() {
    const form = ensureSimulationForm();
    safeStorageSet(state.simulationMode === 'vpdl' ? 'visionqc-vpdl-form-v1' : SIM_CONFIG_KEY, JSON.stringify(form));
  }

  function simulationScopeObject(scope, key) {
    const form = ensureSimulationForm();
    if (scope === 'green') return form.green;
    if (scope === 'blue') return form.blue;
    if (scope === 'integrated') return form.integrated;
    if (scope === 'execution') return form.execution;
    if (scope === 'position') return form.positions[key] || null;
    return form;
  }

  function simulationFocusDescriptor() {
    const el = document.activeElement;
    if (!el || !el.closest?.('#vq43-page')) return null;
    const attrs = ['id','data-sim-field','data-sim-scope','data-sim-key','data-sim-tool-index','data-sim-tool-field','data-sim-judgement-index','data-sim-judgement-field','data-sim-fallback-index','data-sim-fallback-field'];
    const parts = [];
    attrs.forEach((name) => {
      const value = name === 'id' ? el.id : el.getAttribute?.(name);
      if (value !== null && value !== undefined && value !== '') parts.push({ name, value:String(value) });
    });
    if (!parts.length) return null;
    return {
      parts,
      start:typeof el.selectionStart === 'number' ? el.selectionStart : null,
      end:typeof el.selectionEnd === 'number' ? el.selectionEnd : null
    };
  }

  function findSimulationFocusTarget(desc) {
    if (!desc?.parts?.length) return null;
    const selectors = desc.parts.map(({name,value}) => name === 'id'
      ? `#${CSS.escape(value)}`
      : `[${name}="${CSS.escape(value)}"]`);
    return $(selectors.join(''));
  }

  function captureSimulationViewport() {
    const options = $('.vq43-sim-options-scroll') || $('.vq43-sim-options');
    const shell = $('#vq43-shell');
    const page = $('#vq43-page');
    if (options) state.simulationOptionsScrollTop = options.scrollTop;
    return {
      windowX:window.scrollX, windowY:window.scrollY,
      shellTop:shell?.scrollTop || 0, shellLeft:shell?.scrollLeft || 0,
      pageTop:page?.scrollTop || 0, pageLeft:page?.scrollLeft || 0,
      optionsTop:options?.scrollTop ?? state.simulationOptionsScrollTop ?? 0, optionsLeft:options?.scrollLeft || 0,
      focus:simulationFocusDescriptor()
    };
  }

  function restoreSimulationViewport(view) {
    if (!view) return;
    const restore = () => {
      try { window.scrollTo(view.windowX, view.windowY); } catch (_) { }
      const shell = $('#vq43-shell'), page = $('#vq43-page'), options = $('.vq43-sim-options-scroll') || $('.vq43-sim-options');
      if (shell) { shell.scrollTop=view.shellTop; shell.scrollLeft=view.shellLeft; }
      if (page) { page.scrollTop=view.pageTop; page.scrollLeft=view.pageLeft; }
      if (options) {
        options.scrollTop=view.optionsTop;
        options.scrollLeft=view.optionsLeft;
        state.simulationOptionsScrollTop = options.scrollTop;
      }
      const target = findSimulationFocusTarget(view.focus);
      if (target && !target.disabled) {
        try { target.focus({preventScroll:true}); } catch (_) { try { target.focus(); } catch(__){} }
        if (view.focus?.start !== null && typeof target.setSelectionRange === 'function') {
          try { target.setSelectionRange(view.focus.start, view.focus.end ?? view.focus.start); } catch (_) { }
        }
      }
      applySimulationLockDom();
    };
    restore();
    requestAnimationFrame(restore);
  }

  function bindSimulationOptionsScrollState() {
    const options = $('.vq43-sim-options-scroll');
    if (!options) return;
    if (options.dataset.vqScrollState !== '1') {
      options.dataset.vqScrollState = '1';
      options.addEventListener('scroll', () => {
        state.simulationOptionsScrollTop = options.scrollTop;
      }, { passive:true });
      options.addEventListener('wheel', (event) => {
        const atTop = options.scrollTop <= 0 && event.deltaY < 0;
        const atBottom = options.scrollTop + options.clientHeight >= options.scrollHeight - 1 && event.deltaY > 0;
        if (!atTop && !atBottom) return;
        const outer = $('#vq43-page');
        if (!outer || outer.scrollHeight <= outer.clientHeight) return;
        event.preventDefault();
        outer.scrollTop += event.deltaY;
      }, { passive:false });
    }
    if (options.scrollTop === 0 && state.simulationOptionsScrollTop > 0)
      options.scrollTop = state.simulationOptionsScrollTop;
  }

  function renderSimulationPreserveScroll() {
    if (state.page !== 'simulation') return;
    const view = captureSimulationViewport();
    renderSimulation(); bindPageControls();
    restoreSimulationViewport(view);
  }

  function refreshSimulationOptionsOnly() {
    if (state.page !== 'simulation') return;
    const old = $('.vq43-sim-options');
    if (!old) return renderSimulationPreserveScroll();
    // 버튼 클릭 후 해당 DOM을 교체하면 브라우저가 focus target을 잃으며 window/page까지
    // 맨 위로 스크롤할 수 있다. 따라서 옵션 내부뿐 아니라 전체 Simulation viewport를 함께 보존한다.
    const view = captureSimulationViewport();
    const holder=document.createElement('div'); holder.innerHTML=simulationOptionsPanel();
    const next=holder.firstElementChild; old.replaceWith(next);
    bindPageControls();
    restoreSimulationViewport(view);
  }

  function refreshSimulationPositionListOnly() {
    if (state.page !== 'simulation') return;
    const list = $('.vq43-sim-position-list');
    if (!list) return renderSimulationPreserveScroll();
    const view = captureSimulationViewport();
    list.innerHTML = simulationPositionRows();
    bindPageControls();
    restoreSimulationViewport(view);
    refreshAllToolNameValidation();
  }

  function syncSimulationField(input, allowStructuralRender = true) {
    if (state.simulationProgress?.running) return;
    const field = input.dataset.simField;
    if (!field) return;
    const scope = input.dataset.simScope || (input.dataset.simKey ? 'position' : 'root');
    const key = input.dataset.simKey || '';
    const target = simulationScopeObject(scope, key);
    if (!target) return;
    const value = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
    if (isMultiFolderSelectionField(scope, field)) setSimulationFolderRoots(target, scope, field, value);
    else target[field] = value;
    if (field === 'printEvery') {
      if (!state.simulationProgress?.running) state.simulationProgress.batchSize = Math.max(1, Number(value) || 1);
      const batch = $('#vq43-sim-batch');
      if (batch) batch.textContent = numberText(Math.max(1, Number(value) || 1));
    }
    // A Blue Tool belongs to one Stream. Keep the selected Tool valid for the newly chosen Stream,
    // using the same choice as Runtime File Load, so the Agent never receives a Tool from another Stream.
    let blueToolChanged = false;
    if (scope === 'position' && field === 'blueStreamName') {
      const blueTools = workspaceTools(target.blueWorkspaceInfo, value, 'Blue');
      if (blueTools.length && !blueTools.some(tool => tool.name === target.blueToolName)) {
        target.blueToolName = blueTools.find(tool => tool.name === 'Locate')?.name || blueTools[0].name;
        blueToolChanged = true;
      }
    }
    if (scope === 'position' && (field === 'blueToolName' || blueToolChanged)) syncSimulationFallbackRows(false);
    persistSimulationForm();
    const keywordStructure = (scope === 'green' || scope === 'integrated') && field === 'keywordMode';
    const streamStructure = scope === 'position' && (field === 'greenStreamName' || field === 'blueStreamName');
    if (allowStructuralRender && keywordStructure) {
      refreshSimulationOptionsOnly();
      refreshSimulationPositionListOnly();
    } else if (allowStructuralRender && scope === 'green' && field === 'originalProcess') refreshSimulationOptionsOnly();
    else if (allowStructuralRender && field === 'greenStreamName' && state.simulationMode === 'vpdl') renderSimulationPreserveScroll();
    else if (allowStructuralRender && field === 'blueStreamName') refreshWorkspaceInspectionUi(key, 'blue');
    else if (allowStructuralRender && streamStructure) refreshAllToolNameValidation();
  }

  function syncSimulationActiveCheckbox(input) {
    if (state.simulationProgress?.running) return;
    const key = input.dataset.simActivePosition;
    const mode = input.dataset.simMode || state.simulationMode || 'integrated';
    if (!key || !['green','blue','integrated'].includes(mode)) return;
    const form = ensureSimulationForm();
    const list = Array.isArray(form.activePositionsByMode[mode]) ? form.activePositionsByMode[mode] : [];
    if (input.checked && !list.includes(key)) list.push(key);
    if (!input.checked) form.activePositionsByMode[mode] = list.filter(x => x !== key);
    else form.activePositionsByMode[mode] = list;
    persistSimulationForm();
  }

  function flushSimulationControls() {
    const shell = $('#vq43-shell');
    if (!shell) return;
    $$('input[data-sim-field], select[data-sim-field], textarea[data-sim-field]', shell).forEach(input => syncSimulationField(input, false));
    $$('input[data-sim-active-position]', shell).forEach(syncSimulationActiveCheckbox);
    const form = ensureSimulationForm();
    $$('[data-sim-tool-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simToolIndex), field = input.dataset.simToolField;
      if (!Number.isInteger(index) || !form.green.tools[index] || !field) return;
      form.green.tools[index][field] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
    });
    $$('[data-sim-judgement-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simJudgementIndex), field = input.dataset.simJudgementField;
      if (!Number.isInteger(index) || !form.green.judgements[index] || !field) return;
      form.green.judgements[index][field] = input.type === 'number' ? Number(input.value) : input.value;
    });
    $$('[data-sim-fallback-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simFallbackIndex), field = input.dataset.simFallbackField;
      if (!Number.isInteger(index) || !form.blue.fallbacks[index] || !field) return;
      form.blue.fallbacks[index][field] = input.type === 'number' ? Number(input.value) : input.value;
    });
    persistSimulationForm();
  }

  function bindSimulationComplexControls() {
    const shell = $('#vq43-shell');
    if (!shell) return;
    const form = ensureSimulationForm();
    $$('[data-sim-tool-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simToolIndex);
      const field = input.dataset.simToolField;
      if (!Number.isInteger(index) || !form.green.tools[index] || !field) return;
      const sync = () => {
        if (state.simulationProgress?.running) return;
        form.green.tools[index][field] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
        persistSimulationForm();
        if (field === 'toolName') updateToolNameValidation(input);
      };
      if (input.type === 'checkbox' || input.tagName === 'SELECT') input.onchange = sync;
      else { input.oninput = sync; input.onchange = sync; }
      input.onclick = (e) => e.stopPropagation(); input.onkeydown = (e) => e.stopPropagation();
    });
    $$('[data-sim-judgement-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simJudgementIndex);
      const field = input.dataset.simJudgementField;
      if (!Number.isInteger(index) || !form.green.judgements[index] || !field) return;
      const sync = () => {
        if (state.simulationProgress?.running) return;
        form.green.judgements[index][field] = input.type === 'number' ? Number(input.value) : input.value;
        persistSimulationForm();
      };
      if (field === 'priority') {
        // Keep draft values out of the saved order until the user commits the edit.
        input.oninput = null;
        input.onchange = () => {
          if (!state.simulationProgress?.running) setSimulationJudgementPriority(index, input.value);
        };
      } else {
        input.oninput = sync;
        input.onchange = sync;
      }
      input.onclick = (e) => e.stopPropagation(); input.onkeydown = (e) => e.stopPropagation();
    });
    $$('[data-sim-fallback-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simFallbackIndex);
      const field = input.dataset.simFallbackField;
      if (!Number.isInteger(index) || !form.blue.fallbacks[index] || !field) return;
      const sync = () => {
        if (state.simulationProgress?.running) return;
        form.blue.fallbacks[index][field] = input.type === 'number' ? Number(input.value) : input.value;
        persistSimulationForm();
      };
      input.oninput = sync; input.onchange = sync; input.onclick = (e) => e.stopPropagation(); input.onkeydown = (e) => e.stopPropagation();
    });
    bindSimulationLogControls(shell);
    bindSimulationOptionsScrollState();
  }

  function bindSimulationLogControls(shell) {
    const autoScroll = $('#vq43-sim-log-autoscroll', shell);
    if (autoScroll) {
      autoScroll.checked = state.simulationAutoScroll !== false;
      autoScroll.onchange = () => { state.simulationAutoScroll = !!autoScroll.checked; if (state.simulationAutoScroll) scrollSimulationLogToBottom(); };
      autoScroll.onclick = (e) => e.stopPropagation();
    }
  }

  function applySimulationLockDom() {
    if (state.page !== 'simulation') return;
    const running = !!state.simulationProgress?.running;
    const loading = !!state.simulationWorkspaceLoading || !!state.simulationPickerPending || !!state.simulationStartPending;
    const page = $('#vq43-page');
    if (!page) return;
    page.classList.toggle('vq43-sim-running-lock', running);
    const selectors = [
      '[data-vpdl-position]','[data-rl-field]','[data-rl-clear]','[data-sim-field]','[data-sim-active-position]','[data-sim-tool-index]',
      '[data-sim-judgement-index]','[data-sim-fallback-index]',
      '[data-vq-action="simulation-browse"]','[data-vq-action="simulation-add-position"]','[data-vq-action="simulation-remove-position"]',
      '[data-vq-action="simulation-save-defaults"]','[data-vq-action="simulation-restore-defaults"]',
      '[data-vq-action="simulation-tool-add"]','[data-vq-action="simulation-tool-remove"]','[data-vq-action="simulation-tool-reset"]',
      '[data-vq-action="simulation-judgement-add"]','[data-vq-action="simulation-judgement-remove"]','[data-vq-action="simulation-judgement-up"]','[data-vq-action="simulation-judgement-down"]',
      '[data-vq-action="simulation-fallback-sync"]','[data-vq-action="simulation-fallback-sample"]','[data-vq-action="simulation-fallback-preview"]',
      '[data-vq-action="simulation-mode"]','#vq43-sim-new-position-name'
    ];
    $$(selectors.join(','), page).forEach((el) => {
      const contextDisabled = el.dataset.vqBaseDisabled === '1';
      el.disabled = contextDisabled || running || loading || el.dataset.vqWorkspaceBusy === '1';
    });
    const vpdlMissing = state.simulationAgent?.vpdlAvailable === false;
    const load = $('#vq43-runtime-file-load'); if (load) load.disabled = running || loading || state.simulationAgent.status !== 'connected' || vpdlMissing;
    const start = $('#vq43-sim-start'); if (start) start.disabled = running || loading || state.simulationAgent.status !== 'connected' || vpdlMissing;
    const stop = $('#vq43-sim-stop'); if (stop) stop.disabled = !running;
  }

export {
  applySimulationLockDom,
  bindSimulationComplexControls,
  bindSimulationLogControls,
  bindSimulationOptionsScrollState,
  captureSimulationViewport,
  cloneSimulation,
  ensureSimulationForm,
  flushSimulationControls,
  imageRootsForPosition,
  isMultiFolderSelectionField,
  normalizeImageRoots,
  persistSimulationForm,
  refreshSimulationOptionsOnly,
  renderSimulationPreserveScroll,
  restoreSimulationViewport,
  setSimulationFolderRoots,
  simulationActivePositions,
  simulationDefaultFallback,
  simulationDefaultTools,
  simulationDefaults,
  simulationFolderRoots,
  simulationPositionDefs,
  simulationScopeObject,
  syncSimulationActiveCheckbox,
  syncSimulationField
};
