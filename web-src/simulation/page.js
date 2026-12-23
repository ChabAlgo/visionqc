import { renderRuntimeComparison, bindRuntimeComparison } from "./compare.js";
import { roiPanel, bindRoi, bindRuntimeDesigner, runtimeMonitorPanel, bindRuntimeHistory } from "./runtime-log.js";
import { $ } from "../shared/format.js";
import { state } from "../app/state.js";
import { renderNeurocleSimulation } from "../neurocle/runtime.js";
import { ensureSimulationForm, persistSimulationForm, renderSimulationPreserveScroll } from "./form.js";
import { simulationModeLabel } from "./execution.js";
import { EXPECTED_AGENT_VERSION, VERSION } from "../app/config.js";
import {
  simulationAgentCardHtml,
  simulationExecutionLogPanel,
  simulationModeTabsHtml,
  simulationOptionsPanel,
  simulationOutputPanel,
  simulationStatusPanel,
  simulationTopActionsHtml
} from "./status.js";
import { simulationPositionRows, simulationPositionToolbar } from "./options.js";
import { simulationWorkspaceInspectorPanel } from "../workspace/structure.js";
  function renderSimulation() {
    const page = $('#vq43-page'); if (!page) return;
    if(state.simulationMode==='neurocle'){renderNeurocleSimulation(page);return;}
    const form = ensureSimulationForm();
    const connected = state.simulationAgent?.status === 'connected';
    const mode = state.simulationMode || 'integrated';
    const modeText = simulationModeLabel(mode);
    const s = state.simulationProgress || {};
    const modeDescription = mode === 'vpdl' ? 'Workspace와 이미지 폴더를 선택하고 Runtime File Load를 누르세요. 선택한 Stream 전체를 실행합니다.' : mode === 'integrated' ? 'Blue Crop → Green 검사를 사용자 PC VPDL Runtime에서 연속 실행합니다.' : mode === 'green' ? 'Green Tool 단독 시뮬레이션입니다.' : 'Blue Tool Locate 결과 기준 Crop 시뮬레이션입니다.';

    page.innerHTML = `<div class="vq43-content vq43-sim-page">
      <div class="vq43-topline"><div><div class="vq43-eyebrow">VPDL Local Simulation · Web v${VERSION} · Agent v${EXPECTED_AGENT_VERSION}</div><h1 class="vq43-title">VPDL 시뮬레이션</h1><p class="vq43-subtitle">DL_Simulation v1.13의 Runtime/Tool/Filter/Crop/Fallback 설정을 Web GUI에서 제어합니다.</p></div><div class="vq43-top-actions">${simulationTopActionsHtml()}</div></div>
      ${simulationAgentCardHtml()}
      ${simulationModeTabsHtml(mode)}
      <div class="vq43-sim-layout"><main class="vq43-sim-maincol"><section class="vq43-sim-panel"><div class="vq43-sim-panel-head"><div><strong>${modeText}</strong><span>${modeDescription}</span></div><span class="vq43-sim-local-badge">LOCAL PC</span></div>${mode==='vpdl'?'':simulationPositionToolbar()}<div class="vq43-sim-position-list">${simulationPositionRows()}</div></section>${simulationOutputPanel()}${mode!=='green'?runtimeMonitorPanel(state.simulationProgress || {},state.simulationAgent):''}${simulationWorkspaceInspectorPanel()}${mode==='vpdl'?roiPanel():''}${simulationStatusPanel()}${simulationExecutionLogPanel()}${mode!=='green'?renderRuntimeComparison():''}</main>${simulationOptionsPanel()}</div>
      <div id="vq43-sim-preview-modal" class="vq43-sim-preview-modal"></div>
    </div>`;
    const position = page.querySelector('[data-vpdl-position]');
    if (position) position.onchange = () => {
      if (state.simulationWorkspaceLoading || state.simulationStartPending || state.simulationProgress?.running) return;
      form.vpdlPosition = position.value;
      persistSimulationForm();
      renderSimulationPreserveScroll();
    };
    bindRuntimeDesigner(page);
    bindRoi(page,()=>state.simulationProgress);
    if (mode !== 'green') {
      bindRuntimeHistory(page);
      bindRuntimeComparison(page);
    }
  }


export { renderSimulation };
