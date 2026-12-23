import { safeStorageSet, state } from "./state.js";
import { neuroclePicking, neurocleStatus } from "../neurocle/runtime.js";
import { setPage, showToast, toggleMenu, toggleTheme } from "./shell.js";
import { renderSimulationPreserveScroll } from "../simulation/form.js";
import { launchSimulationAgent, stopSimulationAgent, switchSimulationVpdlWorker } from "../platform/monitor.js";
import { clearSimulationLogs, downloadAgentInstaller, downloadOfflinePackage } from "../simulation/status.js";
import {
  addCustomPosition,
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
  resetSimulationTools,
  restoreSimulationDefaults,
  saveSimulationDefaults,
  syncSimulationFallbackRows
} from "../simulation/controls.js";
import { loadSelectedRuntimeFiles } from "../workspace/inspection.js";
import { startSimulation, stopSimulation } from "../simulation/execution.js";
import {
  exportNamingProfileFromSettings,
  loadNamingProfileFromSettings,
  previewNamingProfile,
  saveNamingProfileFromSettings
} from "../settings/naming.js";
import { $ } from "../shared/format.js";
import {
  chooseNgCellCsv,
  chooseNgFolder,
  chooseNgPositionFolder,
  clearAnalysisInputs,
  removeNgPositionFolder,
  removeNgSource
} from "../analysis/actual-ng.js";
import {
  changeAgentMissPage,
  chooseResultFile,
  loadAgentMissPage,
  refreshAgentDashboard,
  removeResultInput,
  saveCsvAnalysisHistory,
  saveDashboardHistory
} from "../analysis/jobs.js";
import {
  applyHistoryCellIds,
  changeHistoryChartWindow,
  changeHistoryPage,
  chooseHistoryCsvImport,
  clearHistoryCellIds,
  closeHistoryCellIdDialog,
  deleteHistoryDatabase,
  openHistoryCellIdDialog,
  openHistoryImage,
  refreshHistory
} from "../history/browser.js";
import { rebuildModel } from "../analysis/model.js";
import {
  changeModalImage,
  closeChartModal,
  openChartModal,
  openMissModal,
  openToolNgViewer,
  resetChartModalView,
  resetModalView,
  selectModalCropImage,
  selectModalOriginalImage,
  selectModalOverlayImage
} from "../viewer/modal.js";
import { closeModal, moveCurrentActualNgImage } from "../viewer/move.js";
import { renderDashboard } from "../dashboard/overview.js";
import { bindPageControls } from "./bindings.js";
import {
  downloadAllResultsCsv,
  downloadMissCsv,
  downloadSelectedResults,
  exportAgentAnalysis,
  exportHistoryCsv,
  resetThresholds
} from "../export/files.js";
import { runLogMaintenance } from "../maintenance/cleanup.js";
import { exportSummaryReport } from "../dashboard/reports.js";
import { downloadScoreFilterCsv } from "../analysis/scores.js";
  function attachHorizontalWheel(element) {
    if (!element || element.dataset.vqWheel === '1') return;
    element.dataset.vqWheel = '1';
    element.addEventListener('wheel', (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const scrollTarget = element.classList.contains('vq43-stats') ? element.children[1] : element;
      if (!scrollTarget || scrollTarget.scrollWidth <= scrollTarget.clientWidth) return;
      event.preventDefault();
      scrollTarget.scrollLeft += event.deltaY;
    }, { passive: false });
  }

  function runAction(control) {
    if (!control) return;
    const action = control.dataset.vqAction;
    if (!action) return;
    const simulationConfigAction = action.startsWith('simulation-') && !['simulation-stop','simulation-agent-stop','simulation-agent-info','simulation-agent-download','simulation-offline-download','simulation-vpdl-select','simulation-log-clear','simulation-open-page'].includes(action);
    if ((state.simulationProgress?.running||neurocleStatus?.busy) && simulationConfigAction && action !== 'simulation-start') {
      showToast('Simulation 실행 중에는 옵션/Position/Workspace를 변경할 수 없습니다.', true);
      return;
    }
    if (action === 'close-menu') toggleMenu(false);
    else if (action === 'theme-toggle') toggleTheme();
    else if (action === 'open-settings') setPage('settings');
    else if (action === 'simulation-mode') {
      if (state.simulationProgress?.running || state.simulationWorkspaceLoading || state.simulationStartPending || neuroclePicking || neurocleStatus?.busy) return showToast('검사·Runtime 로드 또는 파일 선택이 끝난 후 모드를 변경하세요.', true);
      const nextMode=control.dataset.vqMode;
      if(!['integrated','green','blue','vpdl','neurocle'].includes(nextMode))return;
      state.simulationMode = nextMode;
      safeStorageSet('visionqc-simulation-engine',nextMode==='neurocle'?'neurocle':'vpdl');
      renderSimulationPreserveScroll();
    }
    else if (action === 'simulation-agent-launch') launchSimulationAgent();
    else if (action === 'simulation-vpdl-select') switchSimulationVpdlWorker(control);
    else if (action === 'simulation-agent-stop') stopSimulationAgent();
    else if (action === 'simulation-agent-download') downloadAgentInstaller();
    else if (action === 'simulation-open-page') setPage('simulation');
    else if (action === 'simulation-offline-download') downloadOfflinePackage();
    else if (action === 'simulation-agent-info') showToast('VisionQC Web은 GUI만 담당하고 VPDL Runtime · GPU · Workspace 처리는 사용자 PC의 Local Agent가 수행합니다.');
    else if (action === 'simulation-browse') browseSimulationPath(control);
    else if (action === 'simulation-runtime-load') loadSelectedRuntimeFiles();
    else if (action === 'simulation-start') startSimulation();
    else if (action === 'simulation-stop') stopSimulation();
    else if (action === 'simulation-add-position') addSimulationPosition();
    else if (action === 'simulation-remove-position') removeSimulationPosition(control.dataset.simKey || '');
    else if (action === 'position-add') addCustomPosition();
    else if (action === 'position-remove') removeCustomPosition(control.dataset.positionKey || '');
    else if (action === 'naming-profile-save') saveNamingProfileFromSettings();
    else if (action === 'naming-profile-load') loadNamingProfileFromSettings();
    else if (action === 'naming-profile-export') exportNamingProfileFromSettings();
    else if (action === 'naming-profile-import') $('#vq43-naming-import')?.click();
    else if (action === 'naming-profile-preview') previewNamingProfile();
    else if (action === 'choose-ng-position') chooseNgPositionFolder(control.closest('[data-vq-position]')?.dataset.vqPosition);
    else if (action === 'choose-ng-csv') chooseNgCellCsv(control.closest('[data-vq-position]')?.dataset.vqPosition);
    else if (action === 'remove-ng-position') removeNgPositionFolder(control.closest('[data-vq-position]')?.dataset.vqPosition);
    else if (action === 'simulation-save-defaults') saveSimulationDefaults();
    else if (action === 'simulation-restore-defaults') restoreSimulationDefaults();
    else if (action === 'simulation-tool-add') addSimulationTool();
    else if (action === 'simulation-tool-remove') removeSelectedSimulationTools();
    else if (action === 'simulation-tool-reset') resetSimulationTools();
    else if (action === 'simulation-judgement-add') addSimulationJudgement();
    else if (action === 'simulation-judgement-remove') removeSimulationJudgement(Number(control.dataset.index));
    else if (action === 'simulation-judgement-up') moveSimulationJudgement(Number(control.dataset.index), -1);
    else if (action === 'simulation-judgement-down') moveSimulationJudgement(Number(control.dataset.index), 1);
    else if (action === 'simulation-fallback-sync') syncSimulationFallbackRows(true);
    else if (action === 'simulation-fallback-sample') pickSimulationFallbackSample(Number(control.dataset.index));
    else if (action === 'simulation-fallback-preview') previewSimulationFallback(Number(control.dataset.index));
    else if (action === 'simulation-preview-close') closeSimulationPreview();
    else if (action === 'simulation-log-clear') clearSimulationLogs();
    else if (action === 'choose-result') chooseResultFile(control.closest('[data-vq-position]')?.dataset.vqPosition);
    else if (action === 'remove-result') removeResultInput(control.closest('[data-vq-position]')?.dataset.vqPosition);
    else if (action === 'save-csv-history') saveCsvAnalysisHistory();
    else if (action === 'history-refresh') refreshHistory(true);
    else if (action === 'history-open') setPage('history');
    else if (action === 'dashboard-day' || action === 'dashboard-all') {
      state.dashboardDate = action === 'dashboard-day' ? control.dataset.vqHistoryDay || '' : '';
      if(state.remoteAnalysis)refreshAgentDashboard({actual:false,thresholds:false});else rebuildModel();
    }
    else if (action === 'history-chart-prev' || action === 'history-chart-next' || action === 'history-chart-latest') changeHistoryChartWindow(control.dataset.chartScope, action, undefined, Number(control.dataset.chartStep) || 10);
    else if (action === 'history-day') { const day = control.dataset.vqHistoryDay || ''; state.historyFilters.fromDate = day; state.historyFilters.toDate = day; refreshHistory(true); }
    else if (action === 'history-page') changeHistoryPage(Number(control.dataset.vqHistoryPage));
    else if (action === 'history-open-image') openHistoryImage(Number(control.dataset.vqHistoryImageId));
    else if (action === 'history-import-file') chooseHistoryCsvImport();
    else if (action === 'history-delete-all') deleteHistoryDatabase();
    else if (action === 'history-cell-ids-open') openHistoryCellIdDialog();
    else if (action === 'history-cell-ids-clear') clearHistoryCellIds();
    else if (action === 'history-cell-ids-cancel') closeHistoryCellIdDialog();
    else if (action === 'history-cell-ids-apply') applyHistoryCellIds();
    else if (action === 'modal-original-image') selectModalOriginalImage();
    else if (action === 'modal-crop-image') selectModalCropImage();
    else if (action === 'modal-overlay-image') selectModalOverlayImage(control.dataset.vqModalOverlay || '');
    else if (action === 'modal-move-delet') moveCurrentActualNgImage();
    else if (action === 'choose-ng-folder') chooseNgFolder();
    else if (action === 'add-ng-folder') chooseNgFolder(true);
    else if (action === 'remove-ng-source') removeNgSource(control.dataset.ngSource);
    else if (action === 'clear-inputs') clearAnalysisInputs();
    else if (action === 'miss-tab') {
      state.selectedMissPosition = control.closest('[data-vq-position]')?.dataset.vqPosition || state.selectedMissPosition;
      if(state.remoteAnalysis){loadAgentMissPage().then(()=>{renderDashboard();bindPageControls();}).catch(error=>showToast(error.message,true));return;}
      renderDashboard();
      bindPageControls();
    } else if (action === 'open-miss') {
      openMissModal(control.closest('[data-vq-key]')?.dataset.vqKey);
    } else if (action === 'agent-miss-prev' || action === 'agent-miss-next') changeAgentMissPage(action==='agent-miss-prev'?-1:1);
    else if (action === 'download-misses') downloadMissCsv(state.selectedMissPosition);
    else if (action === 'save-dashboard-history') saveDashboardHistory();
    else if (action === 'download-all-results') downloadAllResultsCsv();
    else if (action === 'download-tool-ng') downloadSelectedResults(control.dataset.position,control.dataset.tool);
    else if (action === 'copy-tool-images') exportAgentAnalysis('tool-ng',control.dataset.position,{tool:control.dataset.tool,copyImages:true});
    else if (action === 'view-tool-images') openToolNgViewer(control.dataset.position,control.dataset.tool);
    else if (action === 'maintenance-preview') runLogMaintenance('preview');
    else if (action === 'maintenance-save') runLogMaintenance('settings');
    else if (action === 'maintenance-clean') runLogMaintenance('clean');
    else if (action === 'copy-chart-images') control.dataset.chartScope==='history'?exportHistoryCsv(true):exportAgentAnalysis('selection','',{positions:state.dashboardPositions,copyImages:true});
    else if (action === 'copy-score-images') exportAgentAnalysis('score','',{copyImages:true});
    else if (action === 'copy-all-images') exportAgentAnalysis('all','',{copyImages:true});
    else if (action === 'copy-miss-images') exportAgentAnalysis('misses',state.selectedMissPosition,{copyImages:true});
    else if (action === 'download-chart-csv') control.dataset.chartScope==='history'?exportHistoryCsv():downloadSelectedResults();
    else if (action === 'export-summary-report') exportSummaryReport();
    else if (action === 'download-score-filter') downloadScoreFilterCsv();
    else if (action === 'reset-thresholds') resetThresholds();
    else if (action === 'open-chart-modal') openChartModal();
    else if (action === 'close-chart-modal') closeChartModal();
    else if (action === 'chart-modal-reset') resetChartModalView();
    else if (action === 'close-modal') closeModal();
    else if (action === 'modal-prev') changeModalImage(-1);
    else if (action === 'modal-next') changeModalImage(1);
    else if (action === 'modal-reset') resetModalView();
  }

export { attachHorizontalWheel, runAction };
