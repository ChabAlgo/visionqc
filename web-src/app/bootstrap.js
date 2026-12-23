import { applyTheme, createExtensionDom, installInteractionGuards, setPage } from "./shell.js";
import { installLegacyAiSuggestRuntimeBridge } from "../host/ai-suggest.js";
import { patchReactHeader } from "../host/header.js";
import { $ } from "../shared/format.js";
import { applySimulationTooltips, dismissDetachedTooltip, hideSimulationTooltip, repositionSimulationTooltip } from "../host/tooltips.js";
import { state } from "./state.js";
import { rebuildModel } from "../analysis/model.js";
import { installDebugApi } from "./debug.js";
import { startSimulationAgentMonitor } from "../platform/monitor.js";
import { restoreInputs } from "../platform/storage.js";
import { renderCurrentPage } from "./router.js";
  async function init() {
    applyTheme();
    createExtensionDom();
    installInteractionGuards();

    installLegacyAiSuggestRuntimeBridge();
    patchReactHeader();
    const observer = new MutationObserver(() => patchReactHeader());
    const root = $('#root');
    if (root) observer.observe(root, { childList: true, subtree: true });
    applySimulationTooltips();
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') hideSimulationTooltip();
    });
    document.addEventListener('scroll', repositionSimulationTooltip, true);
    window.addEventListener('resize', hideSimulationTooltip);
    const controlObserver = new MutationObserver((changes) => {
      dismissDetachedTooltip();
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) applySimulationTooltips(node);
        }
      }
    });
    controlObserver.observe(document.body, { childList: true, subtree: true });

    // 저장 데이터 복원이 끝날 때까지 화면을 막지 않습니다.
    // Chrome 프로필마다 IndexedDB/폴더 핸들 상태가 달라도 즉시 기본 화면으로 진입합니다.
    state.initialized = true;
    rebuildModel();
    setPage(state.page);
    installDebugApi();
    startSimulationAgentMonitor();

    restoreInputs().catch((error) => {
      console.error('Background restore failed:', error);
      state.restoreWarnings.push(error?.message || '저장된 Input 복원 실패');
      rebuildModel();
      if (state.page !== 'classification') renderCurrentPage();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
