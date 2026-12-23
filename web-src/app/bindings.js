import { $, $$ } from "../shared/format.js";
import { changeExclusionFolders, saveExclusionFolder } from "../settings/exclusions.js";
import { runAction } from "./actions.js";
import { applyMainDashboardLayout, bindHistoryControls, changeHistoryChartWindow, refreshHistory } from "../history/browser.js";
import { state } from "./state.js";
import { showToast } from "./shell.js";
import { refreshAgentDashboard } from "../analysis/jobs.js";
import { renderCurrentPage } from "./router.js";
import { scheduleAnalysisSnapshot } from "../platform/storage.js";
import { importNamingProfileFile } from "../settings/naming.js";
import { bindAnalysisDropdowns, bindInlineScoreChartControls } from "../analysis/controls.js";
import { clampScore, setThreshold } from "../analysis/values.js";
import { rebuildModel } from "../analysis/model.js";
import { renderAnalysis } from "../analysis/scores.js";
import {
  applySimulationLockDom,
  bindSimulationComplexControls,
  ensureSimulationForm,
  persistSimulationForm,
  syncSimulationActiveCheckbox,
  syncSimulationField
} from "../simulation/form.js";
import { clearWorkspaceInspectStatus, workspacePathMatches } from "../workspace/inspection.js";
import { refreshWorkspaceInspectionUi } from "../workspace/panel.js";
import { updatePositionAliases } from "../settings/positions.js";
import { addCustomPosition, addSimulationPosition, renameCustomPosition } from "../simulation/controls.js";
import { applySimulationTooltips } from "../host/tooltips.js";
  function bindPageControls() {
    const shell = $('#vq43-shell');
    if (!shell) return;
    const exclusionAdd=$('#vq4812-exclusion-add');if(exclusionAdd)exclusionAdd.onclick=()=>saveExclusionFolder($('#vq4810-exclusion-folder'));
    const exclusionInput=$('#vq4810-exclusion-folder');if(exclusionInput)exclusionInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();saveExclusionFolder(e.target);}};
    document.querySelectorAll('[data-exclusion-delete]').forEach(button=>button.onclick=()=>changeExclusionFolders('delete',button.dataset.exclusionDelete));
    document.querySelectorAll('[data-exclusion-destination]').forEach(input=>input.onchange=()=>changeExclusionFolders('select',input.dataset.exclusionDestination));

    $$('[data-vq-action]', shell).forEach((control) => {
      control.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        runAction(control);
      };
    });
    $$('[data-history-chart-start]', shell).forEach(input => {
      input.onclick = () => { try { input.showPicker?.(); } catch (_) {} };
      input.onkeydown = event => event.stopPropagation();
      input.onchange = () => changeHistoryChartWindow(input.dataset.historyChartStart, 'date', input.value);
    });
    $$('[data-chart-position]', shell).forEach(input => {
      input.onchange = async () => {
        if((state.remoteAnalysis||input.dataset.chartScope==='history') && state.simulationAgent.analysisApiVersion<2){input.checked=!input.checked;return showToast('Position 선택에는 새 Agent 업데이트가 필요합니다.',true);}
        const scope=input.dataset.chartScope;
        const selected=$$('[data-chart-position]',shell).filter(el=>el.dataset.chartScope===scope&&el.checked).map(el=>el.dataset.chartPosition);
        if(scope==='history'){
          Object.assign(state.historyFilters,{positions:selected,position:'',workspaceType:'',workspaceKey:'',tool:''});
          await refreshHistory(true);
        }else{
          state.dashboardPositions=selected;
          if(state.remoteAnalysis)await refreshAgentDashboard({actual:false,thresholds:false});else renderCurrentPage();
          scheduleAnalysisSnapshot();
        }
      };
    });
    $$('[data-naming-key="mode"]', shell).forEach(select => {
      select.onchange = () => {
        const input = select.closest('fieldset')?.querySelector('[data-naming-key="tokenIndex"]');
        if (input) input.disabled = select.value !== 'token';
      };
    });
    const namingImport = $('#vq43-naming-import', shell);
    if (namingImport) namingImport.onchange = () => importNamingProfileFile(namingImport);
    $$('.vq43-history-point', shell).forEach(point => {
      point.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); runAction(point); } };
    });
    bindAnalysisDropdowns();
    bindInlineScoreChartControls(shell);
    applyMainDashboardLayout();

    const cutoffInput = $('#vq43-score-cutoff', shell);
    if (cutoffInput) {
      cutoffInput.onchange = () => {
        state.analysisScoreCutoff = clampScore(cutoffInput.value, 0.80);
        cutoffInput.value = state.analysisScoreCutoff.toFixed(2);
      };
    }

    const actualNgExclusionInput = $('#vq43-actual-ng-exclusion-score', shell);
    if (actualNgExclusionInput) {
      const syncActualNgExclusion = () => {
        state.actualNgOtherToolExclusionScore = clampScore(actualNgExclusionInput.value, 0.80);
        actualNgExclusionInput.value = state.actualNgOtherToolExclusionScore.toFixed(2);
        rebuildModel(false); renderAnalysis();
        bindPageControls();
      };
      actualNgExclusionInput.onchange = syncActualNgExclusion;
      actualNgExclusionInput.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') { event.preventDefault(); syncActualNgExclusion(); }
      };
      actualNgExclusionInput.onclick = (event) => event.stopPropagation();
    }

    $$('.vq43-threshold-input', shell).forEach((input) => {
      let timer = null;
      const commit = (restoreFocus = false) => {
        const position = input.dataset.position;
        const tool = input.dataset.tool;
        if (!position || !tool) return;
        const raw = Number(input.value);
        if (!Number.isFinite(raw)) return;
        const value = clampScore(raw, 0.50);
        setThreshold(position, tool, value);
        rebuildModel();
        if (restoreFocus) {
          requestAnimationFrame(() => {
            const next = $(`.vq43-threshold-input[data-position="${CSS.escape(position)}"][data-tool="${CSS.escape(tool)}"]`);
            if (next) {
              next.focus({ preventScroll: true });
              try { next.select(); } catch (_) { /* number inputs may not expose selection APIs */ }
            }
          });
        }
      };
      input.oninput = () => {
        const raw = Number(input.value);
        input.classList.toggle('invalid', input.value !== '' && (!Number.isFinite(raw) || raw < 0.50 || raw > 1.00));
        clearTimeout(timer);
        if (Number.isFinite(raw) && raw >= 0.50 && raw <= 1.00) timer = setTimeout(() => commit(true), 900);
      };
      input.onchange = () => {
        clearTimeout(timer);
        commit(false);
      };
      input.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          clearTimeout(timer);
          commit(false);
        }
      };
      input.onclick = (event) => event.stopPropagation();
    });

    // data-sim-field는 입력 요소뿐 아니라 경로 '선택' 버튼에도 붙어 있습니다.
    // 버튼까지 여기서 onclick을 덮어쓰면 simulation-browse 액션이 사라지므로
    // 실제 편집 가능한 입력 요소에만 값 동기화 핸들러를 연결합니다.
    $$('input[data-sim-field], select[data-sim-field], textarea[data-sim-field]', shell).forEach((input) => {
      const sync = () => syncSimulationField(input);
      const syncWorkspaceEdit = (refresh = false) => {
        sync();
        const field = input.dataset.simField || '';
        const key = input.dataset.simKey || '';
        if (input.dataset.simScope === 'position' && key && (field === 'greenWorkspacePath' || field === 'blueWorkspacePath')) {
          const kind = field.startsWith('blue') ? 'blue' : 'green';
          const current = ensureSimulationForm().positions?.[key];
          if (current) {
            const info = kind === 'blue' ? current.blueWorkspaceInfo : current.greenWorkspaceInfo;
            if (info && workspacePathMatches(info.path, input.value)) return;
            if (kind === 'blue') current.blueWorkspaceInfo = null; else current.greenWorkspaceInfo = null;
            clearWorkspaceInspectStatus(key, kind, false);
            persistSimulationForm();
            if (refresh) refreshWorkspaceInspectionUi(key, kind);
          }
        }
      };
      if (input.type === 'checkbox' || input.tagName === 'SELECT') {
        input.oninput = null;
        input.onchange = sync;
      } else {
        const workspacePath = input.dataset.simField === 'greenWorkspacePath' || input.dataset.simField === 'blueWorkspacePath';
        input.oninput = workspacePath ? () => syncWorkspaceEdit(false) : sync;
        input.onchange = workspacePath ? () => syncWorkspaceEdit(true) : sync;
      }
      input.onclick = (event) => event.stopPropagation();
      input.onkeydown = (event) => event.stopPropagation();
    });
    $$('input[data-sim-active-position]', shell).forEach((input) => {
      input.onchange = () => syncSimulationActiveCheckbox(input);
      input.onclick = (event) => event.stopPropagation();
    });
    $$('input[data-position-alias-key]', shell).forEach(input=>{input.onchange=()=>updatePositionAliases(input.dataset.positionAliasKey,input.value);});
    $$('input[data-position-name-key]', shell).forEach((input) => {
      input.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
      };
      input.onchange = () => renameCustomPosition(input.dataset.positionNameKey || '', input.value);
      ['pointerdown','mousedown','mouseup','click'].forEach(type => input.addEventListener(type, (event) => event.stopPropagation()));
    });
    ['#vq43-new-position-name','#vq43-sim-new-position-name'].forEach((selector) => {
      const input = $(selector, shell);
      if (!input) return;
      ['pointerdown','mousedown','mouseup','click'].forEach(type => input.addEventListener(type, (event) => event.stopPropagation()));
      input.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          if (selector.includes('sim-')) addSimulationPosition(); else addCustomPosition();
        }
      };
    });
    bindSimulationComplexControls();
    bindHistoryControls(shell);
    applySimulationTooltips(shell);
    applySimulationLockDom();
  }

export { bindPageControls };
