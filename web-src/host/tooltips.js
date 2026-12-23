import { $, $$ } from "../shared/format.js";
import { state } from "../app/state.js";
import { ensureSimulationForm } from "../simulation/form.js";
  const SIMULATION_TOOLTIPS = {
    outputRoot:'Simulation 결과와 CSV를 저장할 로컬 폴더입니다.',
    greenWorkspacePath:'Green Tool이 포함된 VPDL Runtime Workspace 파일입니다.',
    blueWorkspacePath:'Locate Blue Tool이 포함된 VPDL Runtime Workspace 파일입니다.',
    greenImageRoot:'Green 검사에 사용할 원본 이미지 폴더입니다.',
    blueImageRoot:'Blue Crop에 사용할 원본 이미지 폴더입니다.',
    greenStreamName:'Green Tool을 실행할 Workspace Stream입니다.',
    blueStreamName:'Blue Tool을 실행할 Workspace Stream입니다.',
    blueToolName:'Crop 기준점을 찾는 Blue Tool 이름입니다.',
    cellIdCsvPath:'비워두면 전체 이미지를 검사하며, 지정하면 CSV의 Cell ID만 검사합니다.',
    keywordMode:'공통 입력 폴더에서 파일명 키워드로 Position 이미지를 구분합니다.',
    keywordInputRoot:'Keyword 모드가 공통으로 검색할 이미지 루트 폴더입니다.',
    useGpu:'켜면 지정한 NVIDIA GPU로 VPDL Tool을 실행합니다.',
    gpuDevices:'사용할 GPU 장치 번호입니다. 여러 장치는 쉼표로 구분합니다.',
    parallelPositions:'활성 Position마다 독립 Runtime Worker를 준비해 동시에 검사합니다.',
    autoDistributeGpu:'Agent가 감지한 NVIDIA GPU 번호를 Position Worker에 순서대로 균등 배분합니다.',
    maxParallelPositions:'동시에 실행할 Position Worker의 최대 개수입니다. 1~10 범위에서 제한합니다.',
    disableTensorRt:'Green 단독 검사에서 TensorRT를 끕니다. GPU별 최적화 문제를 구분하는 호환 옵션이며 속도·Score가 달라질 수 있습니다. 원본 Workspace는 저장하지 않으며 검사 후 다시 로드해야 합니다.',
    detailedDiagnostics:'단계별 실행 로그를 서버 내부에 저장합니다. 독립 Green 검사는 원본 SDK 생성자를 유지하며 SDK debug 옵션은 강제하지 않습니다. 기존 실행 방식에서는 SDK debug 로그도 켭니다. 로그 경로는 Agent logs의 cognex-sdk-log-locations.txt에서 확인하세요. 경로 정보가 포함되며 변경 후 Runtime File Load가 필요합니다.',
    disableOptimizedGpuMemory:'Green 단독 검사에서 GPU 메모리 선할당을 0으로 명시합니다. Green Standard 메모리 문제를 비교하는 선택 옵션이며 해결을 보장하지 않습니다. Workspace와 드라이버는 변경하지 않습니다. 변경 후 Runtime File Load가 필요합니다.',
    freshRuntime:'Green 단독 검사 시작 때 Runtime을 새로 열어 사전 로드 재사용 영향을 구분합니다. GPU 선택은 유지하며 검사 후 다시 로드해야 합니다.',
    originalProcess:'Green 검사를 독립 프로세스에서 원본 DL_Simulation 방식으로 실행합니다. Runtime File Load는 구성 확인용이며 검사 시 새로 로드합니다. 저장된 Workspace 설정을 그대로 사용하고 TensorRT·메모리 변경 옵션은 적용하지 않습니다. 검사 종료 후 Runtime File Load를 다시 누르세요.',
    jpegQuality:'저장 JPEG 품질입니다. 1~100 범위입니다.',
    printEvery:'이 수만큼 처리할 때마다 상세 결과와 진행률을 Web으로 전송합니다.',
    keepSubfolders:'입력 폴더의 하위 디렉터리 구조를 출력에도 유지합니다.',
    saveAsJpeg:'켜면 Blue Crop 결과를 JPEG(.jpg)로 저장하고 JPEG Quality 값을 적용합니다. 끄면 원본 확장자 기준으로 저장합니다.',
    skipExisting:'켜면 같은 출력 경로에 Crop 파일이 이미 있을 때 Blue Crop을 다시 계산·저장하지 않습니다. 원본 또는 Crop 조건을 바꿨다면 끄고 다시 실행하세요.',
    heatmapImageSave:'Green 단독 검사에서만 NG 원본 위에 HeatMap을 합성해 결과 폴더에 저장합니다. 원본 파일은 변경하지 않습니다.',
    forceJet:'회색 HeatMap을 Jet 컬러맵으로 변환해 표시합니다.',
    heatmapAlpha:'원본 이미지 위 HeatMap의 투명도 비율입니다.',
    heatmapAlphaCut:'이 밝기보다 낮은 HeatMap 픽셀을 투명하게 처리합니다.',
    cropWidth:'Blue 기준점을 중심으로 자를 이미지 너비입니다.',
    cropHeight:'Blue 기준점을 중심으로 자를 이미지 높이입니다.',
    expectedXMin:'정상으로 인정할 p1-p2 X 거리의 최솟값입니다.',
    expectedXMax:'정상으로 인정할 p1-p2 X 거리의 최댓값입니다.',
    maxYDiff:'정상으로 인정할 p1-p2 Y 거리 차이의 최댓값입니다.',
    fallbackShiftX:'Blue 기준점 검출 실패 시 사용할 X 이동값입니다.',
    fallbackShiftY:'Blue 기준점 검출 실패 시 사용할 Y 이동값입니다.',
    previewRoiX:'미리보기 ROI의 시작 X 좌표입니다.',
    previewRoiY:'미리보기 ROI의 시작 Y 좌표입니다.',
    previewRoiW:'미리보기 ROI 너비입니다.',
    previewRoiH:'미리보기 ROI 높이입니다.',
    sampleImagePath:'Fallback Crop과 ROI를 확인할 샘플 이미지입니다.',
    selected:'제거할 Tool 행을 선택합니다.',
    toolName:'Workspace Stream 안의 실제 Green Tool 이름입니다.',
    threshold:'이 점수 기준으로 Tool의 OK/NG를 판정합니다.',
    judgement:'이 Tool이 NG일 때 적용할 최종 판정 이름입니다.',
    priority:'여러 Tool이 NG일 때 우선 적용할 판정 순서입니다.',
    name:'결과 CSV와 화면에 표시할 판정 이름입니다.'
  };

  const CONTROL_TOOLTIP_SELECTOR = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], label.vq43-sim-check';
  const ACTION_TOOLTIP_TEXT = {
    'close-modal':'이미지 뷰어를 닫습니다.',
    'close-chart-modal':'확대 Score 그래프를 닫습니다.',
    'chart-modal-reset':'Score 그래프의 확대 및 이동을 초기화합니다.',
    'modal-reset':'이미지 확대 및 이동을 초기화합니다.',
    'modal-prev':'목록에 있는 이전 이미지를 표시합니다.',
    'modal-next':'목록에 있는 다음 이미지를 표시합니다.',
    'modal-move-delet':'현재 이미지를 제외 폴더로 이동합니다.',
    'simulation-preview-close':'Crop 미리보기를 닫습니다.',
    'position-add':'입력한 이름과 별칭을 Position 목록에 추가합니다.',
    'save-csv-history':'현재 분석 결과를 SQLite 검사 이력에 저장합니다.',
    'history-cell-ids-cancel':'편집한 Cell ID 검색 조건을 적용하지 않고 닫습니다.'
  };

  const CLASS_SETTINGS_TOOLTIP_TEXT = {
    'Name':'분류에 표시할 클래스 이름을 입력합니다.',
    'Hotkey':'이 클래스를 선택할 단축키를 입력합니다.',
    'Multi Label Key':'한 이미지에 여러 라벨을 지정할 때 사용할 단축키입니다.',
    'Delete':'이 클래스 설정 행을 삭제합니다.'
  };

  function controlTooltipLabel(element) {
    const label = Array.from(element.labels || [], item => {
      const copy = item.cloneNode(true);
      copy.querySelectorAll('input, select, textarea, button').forEach(control => control.remove());
      return copy.textContent;
    }).join(' ');
    const ownText = element.matches('input, select, textarea') ? '' : element.textContent;
    let name = element.getAttribute('aria-label') || label.trim() || element.placeholder || ownText;
    if (!String(name || '').trim() && element.closest('.vq-class-settings')) {
      const heading = element.previousElementSibling;
      if (heading?.tagName === 'P') name = CLASS_SETTINGS_TOOLTIP_TEXT[heading.textContent.trim()];
      if (!name && element.matches('button') && element.querySelector('svg.lucide-x')) name = '클래스 설정을 닫습니다.';
    }
    if (!String(name || '').trim() && element.matches('button')) {
      if (element.querySelector('svg.lucide-chevron-left')) name = '이전 이미지';
      if (element.querySelector('svg.lucide-chevron-right')) name = '다음 이미지';
      // Icon-only close buttons of classification dialogs (for example Input Cell ID) name their dialog.
      if (!name && element.querySelector('svg.lucide-x')) {
        const title = element.parentElement?.closest('div')?.parentElement?.querySelector('h2')?.textContent?.trim();
        name = title ? `${title} 창을 닫습니다.` : '창을 닫습니다.';
      }
    }
    return String(name || '').replace(/\s+/g, ' ').trim();
  }

  function applySimulationTooltips(root = document) {
    const controls = $$(CONTROL_TOOLTIP_SELECTOR, root);
    if (root.matches?.(CONTROL_TOOLTIP_SELECTOR)) controls.unshift(root);
    const originalGreen = state.page === 'simulation' && state.simulationMode === 'green' && ensureSimulationForm().green.originalProcess;
    controls.forEach((element) => {
      const input = element.matches('label.vq43-sim-check') ? element.querySelector('input') : element;
      const field = input?.dataset.simFallbackField || input?.dataset.simToolField || input?.dataset.simJudgementField || input?.dataset.simField;
      const action = element.dataset.vqAction;
      const noticeAction = element.dataset.vqNotificationAction;
      const actionText = action === 'simulation-runtime-load' ? (originalGreen ? '선택한 Workspace 구성을 확인합니다. 검사는 독립 프로세스에서 새 Runtime으로 실행합니다.' : '선택한 Workspace를 VPDL Runtime에 실제로 로드해 Simulation 시작 시 재사용합니다.')
        : action === 'simulation-start' ? (originalGreen ? '독립 Green 프로세스에서 Runtime 생성·Workspace 로드 후 검사를 시작합니다.' : '사전 로드된 Runtime으로 즉시 Simulation을 시작합니다.')
        : action === 'simulation-tool-remove' ? '선택 열에 체크된 Tool 행을 설정에서 삭제합니다.'
        : action === 'simulation-browse' ? 'Windows 파일 또는 폴더 선택 창을 엽니다.'
        : noticeAction === 'close' ? '알림 목록을 닫습니다.'
        : noticeAction === 'clear' ? '알림 목록의 모든 기록을 지웁니다.'
        : ACTION_TOOLTIP_TEXT[action] || '';
      const text = element.dataset.vqTooltip || input?.dataset.vqTooltip || SIMULATION_TOOLTIPS[field] || actionText;
      if (!text) {
        if (element.title?.trim()) return;
        const label = controlTooltipLabel(element);
        if (/[\p{L}\p{N}]/u.test(label)) element.title = label;
        return;
      }
      element.dataset.vqTooltip = text;
      if (element.dataset.vqTooltipBound === '1') return;
      element.dataset.vqTooltipBound = '1';
      element.addEventListener('pointerenter', () => showSimulationTooltip(element));
      element.addEventListener('pointerleave', hideSimulationTooltip);
      element.addEventListener('focus', () => showSimulationTooltip(element));
      element.addEventListener('blur', hideSimulationTooltip);
    });
  }

  function showSimulationTooltip(element) {
    const tooltip = $('#vq43-param-tooltip');
    const text = element?.dataset?.vqTooltip;
    if (!tooltip || !text) return;
    tooltip.textContent = text;
    tooltip.classList.add('show');
    const rect = element.getBoundingClientRect();
    const maxLeft = Math.max(12, window.innerWidth - tooltip.offsetWidth - 12);
    tooltip.style.left = `${Math.max(12, Math.min(maxLeft, rect.left))}px`;
    const above = rect.top - tooltip.offsetHeight - 9;
    tooltip.style.top = `${above >= 8 ? above : Math.min(window.innerHeight - tooltip.offsetHeight - 8, rect.bottom + 9)}px`;
  }

  function hideSimulationTooltip() {
    $('#vq43-param-tooltip')?.classList.remove('show');
  }

export { SIMULATION_TOOLTIPS, applySimulationTooltips };
