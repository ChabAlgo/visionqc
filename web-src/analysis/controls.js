import { state } from "../app/state.js";
import { $, $$ } from "../shared/format.js";
import { renderAnalysis } from "./scores.js";
import { bindPageControls } from "../app/bindings.js";
import { renderDashboard } from "../dashboard/overview.js";
import { openScorePointImage } from "../viewer/modal.js";
  function isAnalysisDropdownOpen() {
    return !!state.analysisDropdownOpenKind || !!$('.vq43-dropdown.open');
  }

  function renderAnalysisPreserveDropdown() {
    const current = $('.vq43-dropdown.open');
    const kind = state.analysisDropdownOpenKind || current?.dataset.vqDropdown || '';
    const menuScrollTop = current?.querySelector('.vq43-dropdown-menu')?.scrollTop || 0;
    renderAnalysis();
    bindPageControls();
    if (!kind) return;
    const restored = $(`.vq43-dropdown[data-vq-dropdown="${kind}"]`);
    if (!restored) { state.analysisDropdownOpenKind = ''; return; }
    restored.classList.add('open');
    restored.querySelector('.vq43-dropdown-button')?.setAttribute('aria-expanded', 'true');
    state.analysisDropdownOpenKind = kind;
    requestAnimationFrame(() => {
      const menu = restored.querySelector('.vq43-dropdown-menu');
      if (menu) menu.scrollTop = menuScrollTop;
    });
  }

  function flushPendingAnalysisRender() {
    if (state.page !== 'analysis' || !state.analysisLiveRenderPending || isAnalysisDropdownOpen()) return;
    state.analysisLiveRenderPending = false;
    renderAnalysisPreserveDropdown();
  }

  function liveUiRenderInterval() {
    const rows = Number(state.simulationLiveRows || 0);
    if (!state.simulationProgress?.running) return 0;
    if (rows >= 200000) return 12000;
    if (rows >= 50000) return 8000;
    if (rows >= 10000) return 5000;
    return 3000;
  }

  function schedulePendingLiveUiRender(delay) {
    if (state.liveUiRenderTimer) return;
    state.liveUiRenderTimer = setTimeout(() => {
      state.liveUiRenderTimer = null;
      flushPendingLiveUiRender();
    }, Math.max(0, Number(delay || 0)));
  }

  function flushPendingLiveUiRender(force = false) {
    if (!state.liveUiRenderPending || state.liveUiPointerActive) return;
    const mustRender = force || state.liveUiRenderForce;
    const remaining = liveUiRenderInterval() - (Date.now() - Number(state.liveUiLastRenderAt || 0));
    if (!mustRender && remaining > 0) {
      schedulePendingLiveUiRender(remaining);
      return;
    }
    state.liveUiRenderPending = false;
    state.liveUiRenderForce = false;
    if (state.liveUiRenderTimer) {
      clearTimeout(state.liveUiRenderTimer);
      state.liveUiRenderTimer = null;
    }
    if (state.page === 'main') {
      renderDashboard();
      bindPageControls();
    } else if (state.page === 'analysis') {
      if (isAnalysisDropdownOpen()) {
        state.analysisLiveRenderPending = true;
        return;
      }
      renderAnalysisPreserveDropdown();
    }
    state.liveUiLastRenderAt = Date.now();
  }

  function queueLiveUiRender() {
    const force = arguments[0] === true;
    state.liveUiRenderPending = true;
    state.liveUiRenderForce = state.liveUiRenderForce || force;
    if (force && state.liveUiRenderTimer) {
      clearTimeout(state.liveUiRenderTimer);
      state.liveUiRenderTimer = null;
    }
    schedulePendingLiveUiRender(force ? 0 : 100);
  }

  function closeAnalysisDropdowns(except = null) {
    $$('.vq43-dropdown.open').forEach((dropdown) => {
      if (dropdown === except) return;
      dropdown.classList.remove('open');
      dropdown.querySelector('.vq43-dropdown-button')?.setAttribute('aria-expanded', 'false');
    });
    state.analysisDropdownOpenKind = except?.classList.contains('open') ? (except.dataset.vqDropdown || '') : '';
  }

  function setAnalysisFilter(kind, value) {
    if (kind === 'position') state.analysisPosition = value;
    else if (kind === 'tool') state.analysisTool = value;
    else if (kind === 'scope') state.analysisScope = value;
    else if (kind === 'compare') state.analysisScoreCompare = value;
    else return;
    state.analysisLiveRenderPending = false;
    state.analysisDropdownOpenKind = '';
    closeAnalysisDropdowns();
    renderAnalysis();
    bindPageControls();
  }

  function bindAnalysisDropdowns() {
    $$('.vq43-dropdown').forEach((dropdown) => {
      const button = dropdown.querySelector('.vq43-dropdown-button');
      if (!button) return;
      button.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        const nextOpen = !dropdown.classList.contains('open');
        closeAnalysisDropdowns(dropdown);
        dropdown.classList.toggle('open', nextOpen);
        button.setAttribute('aria-expanded', String(nextOpen));
        state.analysisDropdownOpenKind = nextOpen ? (dropdown.dataset.vqDropdown || '') : '';
        if (!nextOpen) flushPendingAnalysisRender();
      };
      dropdown.querySelectorAll('.vq43-dropdown-option').forEach((option) => {
        option.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          setAnalysisFilter(dropdown.dataset.vqDropdown, option.dataset.value || '');
        };
      });
    });
  }

  // 축소된 Cell별 Score도 확대 화면과 동일하게 마우스/키보드로 이미지를 연다.
  function bindInlineScoreChartControls(shell) {
    $$('.vq43-analysis-scatter .vq43-scatter-point', shell).forEach((dot) => {
      const open = (event) => {
        event.preventDefault();
        event.stopPropagation();
        openScorePointImage(dot.dataset.vqPointKey || '');
      };
      dot.addEventListener('click', open);
      dot.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') open(event);
      });
    });
  }

export {
  bindAnalysisDropdowns,
  bindInlineScoreChartControls,
  closeAnalysisDropdowns,
  flushPendingAnalysisRender,
  flushPendingLiveUiRender,
  queueLiveUiRender
};
