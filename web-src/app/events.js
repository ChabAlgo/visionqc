import { setPage } from "./shell.js";
import { runAction } from "./actions.js";
import { state } from "./state.js";
import { renderAnalysis } from "../analysis/scores.js";
  function handleDelegatedClick(event) {
    const hostLoadControl = event.target.closest?.('.vq43-actions button, .vq43-actions label');
    if (hostLoadControl) {
      const label = (hostLoadControl.textContent || '').replace(/\s+/g, ' ').trim();
      if (/^(Input Cell ID|Load Folder|Load Files)/i.test(label)) setPage('classification');
    }

    // body[data-vq-page]는 현재 화면을 CSS에 알리는 상태값이다. 이를 navigation으로
    // 오인하면 Simulation 내부의 모든 click이 setPage()를 호출해 전체 DOM을 교체한다.
    const pageButton = event.target.closest?.('.vq43-nav-item[data-vq-page]');
    if (pageButton) {
      event.preventDefault();
      setPage(pageButton.dataset.vqPage);
      return;
    }
    const actionTarget = event.target.closest?.('[data-vq-action]');
    if (!actionTarget) return;
    event.preventDefault();
    runAction(actionTarget);
  }

  function handleDelegatedChange(event) {
    if (event.target.id === 'vq43-analysis-tool') state.analysisTool = event.target.value;
    else if (event.target.id === 'vq43-analysis-scope') state.analysisScope = event.target.value;
    else if (event.target.id === 'vq43-analysis-position') state.analysisPosition = event.target.value;
    else return;
    renderAnalysis();
  }

export { handleDelegatedClick };
