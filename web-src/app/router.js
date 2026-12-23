import { state } from "./state.js";
import { $, escapeHtml } from "../shared/format.js";
import { renderDashboard } from "../dashboard/overview.js";
import { renderAnalysis } from "../analysis/scores.js";
import { renderHistory } from "../history/browser.js";
import { renderSimulation } from "../simulation/page.js";
import { renderSettings } from "../settings/page.js";
import { bindPageControls } from "./bindings.js";
  function renderCurrentPage() {
    if (!state.initialized) {
      $('#vq43-page').innerHTML = '<div class="vq43-empty"><div class="vq43-empty-card"><div class="vq43-empty-symbol">◌</div><h2>저장된 Input 확인 중</h2><p>분석 결과 파일과 실제 NG 폴더 연결 상태를 확인하고 있습니다.</p></div></div>';
      return;
    }
    if (state.page === 'main') renderDashboard();
    else if (state.page === 'analysis') renderAnalysis();
    else if (state.page === 'history') renderHistory();
    else if (state.page === 'simulation') renderSimulation();
    else if (state.page === 'settings') renderSettings();
    bindPageControls();
  }

  function emptyPage(title, description) {
    $('#vq43-page').innerHTML = `<div class="vq43-empty"><div class="vq43-empty-card"><div class="vq43-empty-symbol">▦</div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p><button class="vq43-btn vq43-btn-blue" style="margin-top:22px" data-vq-action="open-settings">Input 설정 열기</button></div></div>`;
    bindPageControls();
  }

  function rateBar(rate, red = false) {
    return `<div class="vq43-rate${red ? ' red' : ''}"><i style="width:${Math.max(0, Math.min(100, rate * 100))}%"></i></div>`;
  }


export { emptyPage, rateBar, renderCurrentPage };
