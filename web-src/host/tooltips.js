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

  const CONTROL_TOOLTIP_SELECTOR = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], label.vq43-sim-check, summary, [data-vq-tooltip]';
  const ACTION_TOOLTIP_TEXT = {
    'add-ng-folder':'추가할 NG 이미지 폴더를 선택합니다.',
    'agent-miss-next':'Agent가 조회한 다음 누락 목록을 표시합니다.',
    'agent-miss-prev':'Agent가 조회한 이전 누락 목록을 표시합니다.',
    'choose-ng-csv':'NG 목록을 읽을 CSV 파일을 선택합니다.',
    'choose-ng-folder':'실제 NG 이미지와 검사 결과를 대조할 폴더를 선택합니다.',
    'choose-ng-position':'해당 Position에 사용할 실제 NG 이미지 폴더를 선택합니다.',
    'choose-result':'해당 Position의 분석에 사용할 검사 결과 파일을 선택합니다.',
    'clear-inputs':'현재 분석에 사용 중인 입력을 초기화합니다.',
    'copy-all-images':'전체 분석 결과에 연결된 이미지를 복사합니다.',
    'copy-chart-images':'현재 차트 조건에 해당하는 이미지를 복사합니다.',
    'copy-miss-images':'누락 목록에 해당하는 이미지를 복사합니다.',
    'copy-score-images':'점수 필터에 해당하는 이미지를 복사합니다.',
    'copy-single-image':'현재 선택한 이미지를 복사합니다.',
    'copy-tool-images':'선택한 툴의 NG 조건에 해당하는 이미지를 복사합니다.',
    'dashboard-day':'선택한 날짜의 분석 결과만 표시합니다.',
    'dashboard-all':'날짜 선택을 해제하고 전체 기간의 분석 결과를 표시합니다.',
    'download-all-results':'전체 분석 결과를 파일로 내보냅니다.',
    'download-chart-csv':'차트에 해당하는 결과를 CSV로 내려받습니다.',
    'download-misses':'누락으로 분류한 결과를 파일로 내보냅니다.',
    'download-score-filter':'현재 점수 범위로 걸러낸 결과를 내보냅니다.',
    'download-tool-ng':'선택한 툴의 NG 결과를 내보냅니다.',
    'export-summary-report':'현재 분석의 주요 지표를 보고서로 내보냅니다.',
    'history-cell-ids-apply':'입력한 Cell ID 목록을 이력 검색 조건에 적용합니다.',
    'history-cell-ids-clear':'Cell ID 조건을 해제하고 이력을 다시 조회합니다. 저장 이력은 유지됩니다.',
    'history-cell-ids-open':'여러 Cell ID를 한 번에 검색할 목록을 편집합니다.',
    'history-chart-latest':'이력 차트를 가장 최근 기간으로 이동합니다.',
    'history-chart-next':'이력 차트에서 다음 기간을 표시합니다.',
    'history-chart-prev':'이력 차트에서 이전 기간을 표시합니다.',
    'history-day':'선택한 날짜의 검사 이력을 조회합니다.',
    'history-delete-all':'확인 문구를 입력하면 검색 범위와 관계없이 전체 검사 이력을 삭제합니다.',
    'history-import-file':'검사 결과 파일을 이력 DB로 가져옵니다.',
    'history-open':'저장한 검사 이력을 조회할 화면으로 이동합니다.',
    'history-open-image':'이력에 기록된 경로에서 검사 이미지를 엽니다.',
    'history-page':'현재 조회 조건을 유지하고 지정한 이력 페이지로 이동합니다.',
    'history-refresh':'현재 검색 조건으로 이력을 다시 읽습니다.',
    'maintenance-clean':'미리 본 정리 계획에 따라 대상 파일을 삭제합니다. 완료 후 건너뛴 파일도 확인하세요.',
    'maintenance-preview':'파일을 삭제하기 전에 정리 대상 수와 확보 가능한 용량을 계산합니다.',
    'maintenance-save':'로그 보관 및 정리 설정을 저장합니다.',
    'miss-tab':'선택한 구분에 해당하는 누락 목록을 표시합니다.',
    'modal-crop-image':'원본에서 잘라낸 검사 이미지를 표시합니다.',
    'modal-original-image':'잘라내기 전 원본 이미지를 표시합니다.',
    'modal-overlay-image':'검사 결과가 표시된 이미지를 엽니다.',
    'naming-profile-export':'파일명 해석 규칙을 다른 환경에서 불러올 수 있도록 내보냅니다.',
    'naming-profile-import':'파일에서 파일명 해석 규칙을 가져옵니다.',
    'naming-profile-load':'저장해 둔 파일명 해석 규칙을 불러옵니다.',
    'naming-profile-preview':'예시 파일명이 현재 규칙으로 어떻게 분리되는지 확인합니다.',
    'naming-profile-save':'현재 파일명 해석 규칙을 저장합니다.',
    'notifications-open':'최근 알림과 처리 메시지를 확인합니다.',
    'open-chart-modal':'점수 분포 차트를 확대해 확인합니다.',
    'open-miss':'누락된 검사 결과를 확인할 화면을 엽니다.',
    'open-settings':'Position과 파일명 규칙 등 프로그램 설정을 엽니다.',
    'position-remove':'해당 Position을 설정 목록에서 제거합니다.',
    'remove-ng-position':'이 Position의 NG 입력을 분석 대상에서 제외합니다.',
    'remove-ng-source':'선택한 NG 입력을 현재 분석에서 제외합니다.',
    'remove-result':'해당 Position의 결과 입력을 현재 분석에서 제외합니다.',
    'reset-thresholds':'분석용 임계값 조정을 초기화합니다.',
    'save-dashboard-history':'현재 분석 결과를 검사 이력 DB에 저장합니다.',
    'simulation-add-position':'검사 대상 위치를 추가합니다.',
    'simulation-agent-download':'이 PC에서 검사 요청을 처리할 Local Agent 설치 파일을 내려받습니다.',
    'simulation-agent-launch':'이 PC에 등록된 Local Agent 실행을 요청합니다.',
    'simulation-agent-stop':'확인 후 이 PC의 Local Agent를 종료합니다. 설치 파일과 실행 등록은 유지됩니다.',
    'simulation-fallback-preview':'Blue 검출 실패 시 사용할 대체 Crop 위치를 샘플로 확인합니다.',
    'simulation-fallback-sample':'대체 Crop 위치를 확인할 샘플 이미지를 선택합니다.',
    'simulation-fallback-sync':'대체 Crop 설정 행을 현재 검사 위치 구성에 맞춥니다.',
    'simulation-judgement-add':'툴의 NG 결과에 연결할 판정 이름을 추가합니다.',
    'simulation-judgement-down':'이 판정의 우선순위를 한 단계 내립니다.',
    'simulation-judgement-remove':'선택한 판정 항목을 설정에서 제거합니다.',
    'simulation-judgement-up':'이 판정의 우선순위를 한 단계 올립니다.',
    'simulation-log-clear':'화면에 쌓인 실행 메시지를 비웁니다. 저장된 검사 이력은 유지됩니다.',
    'simulation-mode':'검사 방식에 맞는 입력과 실행 설정으로 전환합니다.',
    'simulation-offline-download':'오프라인에서 사용할 패키지를 내려받습니다.',
    'simulation-open-page':'시뮬레이션 설정과 실행 상태를 확인합니다.',
    'simulation-remove-position':'해당 위치를 이번 시뮬레이션 구성에서 제거합니다.',
    'simulation-restore-defaults':'저장한 기본 설정을 불러옵니다. 저장한 값이 없으면 초기 설정을 사용합니다.',
    'simulation-save-defaults':'현재 구성을 이 브라우저에서 다시 불러올 기본 설정으로 저장합니다.',
    'simulation-stop':'진행 중인 시뮬레이션에 중단을 요청합니다. 종료 상태를 확인하세요.',
    'simulation-tool-add':'Green 검사에 사용할 툴 이름과 판정 조건을 추가합니다.',
    'simulation-tool-reset':'Green 툴 목록을 기본 구성으로 교체합니다.',
    'simulation-vpdl-select':'설치된 Cognex 버전에 맞춰 선택한 VPDL Worker로 전환합니다.',
    'theme-toggle':'밝은 화면과 어두운 화면을 전환합니다.',
    'view-tool-images':'선택한 툴에 해당하는 검사 이미지를 봅니다.',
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

  const controlHelp = {
    '[data-rl-roi]':'한 번에 모든 툴의 검사 영역 기록을 선택합니다. 다음 검사부터 원본 위에 영역을 표시할 수 있습니다.',
    '[data-rl-clear]':'이 Workspace와 Stream의 기록 항목 선택을 지웁니다. 이전 검사 결과는 유지됩니다.',
    '[data-rl-run]':'조회할 저장 이력의 실행 ID를 입력하세요.',
    '[data-rl-fetch]':'입력한 실행 ID로 저장된 원본별 로그를 조회합니다.',
    '[data-rl-next]':'같은 실행에서 다음 원본 로그를 최대 100건 읽습니다.',
    '[data-roi-load]':'최근 검사에서 기록한 View 위치와 크기를 불러옵니다.',
    '[data-roi-prev]':'이전 검사 행의 영역을 확인합니다.',
    '[data-roi-next]':'다음 검사 행의 영역을 확인합니다.',
    '.roi-controls input':'1부터 시작하는 검사 행 번호를 입력합니다.',
    '.roi-controls select':'원본 위에 검사 범위를 표시할 툴을 선택합니다.',
    '.ob-board [data-source]':'최근 시뮬레이션, 저장 이력 또는 현재 Web 입력 중 분석할 출처를 고릅니다.',
    '.ob-board select[data-run]':'선택한 출처에서 확인할 검사 실행을 고릅니다.',
    '.ob-board [data-pos]':'선택한 검사 위치의 원본만 조회합니다.',
    '.ob-board [data-verdict]':'원본의 최종 판정으로 거릅니다. 선택한 툴만의 판정과 구분하세요.',
    '.ob-controls input':'원본 경로의 일부를 입력하고 Enter를 눌러 검색합니다.',
    '.ob-board [data-reload]':'현재 조건으로 결과를 다시 읽습니다. 검사를 다시 실행하지 않습니다.',
    '.ob-board [data-step]':'조회 결과를 원본 100장씩 이동합니다. 툴 분포도 해당 페이지 기준으로 바뀝니다.',
    '.ob-fields summary':'이미 기록된 값 중 화면에 표시할 항목을 고릅니다. 첫 항목의 단일값으로 분포를 그립니다.',
    '.ob-board [data-first]':'이 항목을 선택해 분포 기준으로 사용합니다. 배열은 원본 상세에서 확인하세요.',
    '.ob-board [data-reset]':'현재 툴의 표시 항목을 추천 구성으로 되돌립니다. 기록 설정은 유지됩니다.',
    '.ob-board [data-ids]':'이 구간에 속하는 원본만 아래 목록에 표시합니다.',
    '.ob-board [data-all]':'막대 선택을 해제하고 현재 페이지의 원본 목록을 복원합니다.',
    '.ob-preview button':'현재 경로에서 원본을 엽니다. 기록된 검사 영역이 있으면 함께 그립니다.',
    '.ob-analysis summary':'판정 기준을 가상으로 바꾸거나 정답·다른 실행과 대조합니다. 저장된 판정은 유지됩니다.',
    '.ob-cut':'선택 툴의 기존 NG 중 이 점수 이상만 NG로 유지해 봅니다. 이미지 재검사는 하지 않습니다.',
    '.ob-truth':'헤더 없는 UTF-8 파일에 한 줄씩 원본 전체 경로와 OK 또는 NG를 쉼표로 구분하세요.',
    '.ob-baseline select':'동일한 원본 경로로 대조할 저장 이력을 선택합니다.',
    '.ob-baseline button':'저장 실행과 경로 기준으로 비교합니다. 파일 내용이 같은지는 확인하지 않습니다.'
  };
  const historyFilterHelp = {
    fromDate:'조회할 검사 기간의 시작 날짜입니다.',
    toDate:'조회할 검사 기간의 마지막 날짜입니다.',
    position:'선택한 검사 위치의 결과로 범위를 좁힙니다.',
    tool:'이력에서 대조할 검사 툴을 선택합니다.',
    workspaceType:'검사 방식에 따라 이력 범위를 좁힙니다.',
    workspaceKey:'검사에 사용한 Workspace로 결과를 구분합니다.',
    toolResult:'개별 툴 판정으로 이력을 거릅니다. 위치 전체 판정과 다를 수 있습니다.',
    totalResult:'Position 단위의 종합 판정으로 이력을 거릅니다.'
  };
  function contextualHelp(element, field) {
    if(element.dataset.historyField) return historyFilterHelp[element.dataset.historyField];
    if(state.simulationMode==='vpdl') {
      if(field==='greenWorkspacePath') return '실행할 전체 체인이 들어 있는 VPDL Runtime Workspace 파일입니다.';
      if(field==='greenImageRoot') return 'VPDL 체인에 입력할 원본 이미지 폴더입니다.';
      if(field==='greenStreamName') return '지정된 Stream의 연결된 모든 분기를 실행합니다. 체크박스는 기록 항목만 바꿉니다.';
      if(element.dataset.vqAction==='simulation-start') return '로드한 체인 전체를 실행하고 선택한 결과를 원본 한 장당 한 행으로 기록합니다.';
    }
    if(element.closest('.ob-board,.roi-controls,.vq-rl') || element.hasAttribute('data-rl-fetch') || element.hasAttribute('data-rl-run') || element.hasAttribute('data-rl-next')) {
      for(const [selector,help] of Object.entries(controlHelp)) if(element.matches(selector)) return help;
    }
    return '';
  }

  let activeTooltipControl;
  function dismissDetachedTooltip() {
    if(activeTooltipControl && !activeTooltipControl.isConnected) hideSimulationTooltip();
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
      const card = element.matches('input') ? element.closest('label[data-vq-tooltip]') : null;
      const text = element.dataset.vqTooltip || card?.dataset.vqTooltip || input?.dataset.vqTooltip || contextualHelp(element,field) || SIMULATION_TOOLTIPS[field] || actionText;
      if (!text) {
        if (element.title?.trim() || element.matches('summary')) return;
        const label = controlTooltipLabel(element);
        if (/[\p{L}\p{N}]/u.test(label)) element.title = label;
        return;
      }
      if (element.title && !element.dataset.vqTooltip) {
        // Preserve contextual paths, statistics and disabled reasons.
        if(!element.hasAttribute('aria-description')) element.setAttribute('aria-description',text);
        return;
      }
      element.dataset.vqTooltip = text;
      if (!element.hasAttribute('aria-description')) element.setAttribute('aria-description',text);
      if (element.dataset.vqTooltipBound === '1') return;
      element.dataset.vqTooltipBound = '1';
      if (element.title===text) element.removeAttribute('title');
      if (!card) {
        element.addEventListener('pointerenter', () => showSimulationTooltip(element));
        element.addEventListener('pointerleave', event => {
          if(activeTooltipControl!==element) return;
          const parent=element.parentElement?.closest('label[data-vq-tooltip]');
          if(parent && parent.contains(event.relatedTarget)) showSimulationTooltip(parent);
          else hideSimulationTooltip();
        });
      }
      element.addEventListener('focus', () => showSimulationTooltip(card || element));
      element.addEventListener('blur', () => {
        if(activeTooltipControl===(card || element)) hideSimulationTooltip();
      });
    });
  }

  function showSimulationTooltip(element) {
    const tooltip = $('#vq43-param-tooltip');
    const text = element?.dataset?.vqTooltip;
    if (!tooltip || !text) return;
    activeTooltipControl = element;
    if (tooltip.textContent !== text) tooltip.textContent = text;
    tooltip.classList.add('show');
    const rect = element.getBoundingClientRect();
    const maxLeft = Math.max(12, window.innerWidth - tooltip.offsetWidth - 12);
    tooltip.style.left = `${Math.max(12, Math.min(maxLeft, rect.left))}px`;
    const above = rect.top - tooltip.offsetHeight - 9;
    tooltip.style.top = `${above >= 8 ? above : Math.min(window.innerHeight - tooltip.offsetHeight - 8, rect.bottom + 9)}px`;
  }

  function repositionSimulationTooltip() {
    const element=activeTooltipControl;
    if (!element) return;
    const rect=element.getBoundingClientRect();
    if (!element.isConnected || rect.bottom<=0 || rect.top>=window.innerHeight ||
        rect.right<=0 || rect.left>=window.innerWidth ||
        !element.matches(':hover, :focus-within')) {
      hideSimulationTooltip();
      return;
    }
    showSimulationTooltip(element);
  }

  function hideSimulationTooltip() {
    activeTooltipControl = null;
    $('#vq43-param-tooltip')?.classList.remove('show');
  }

export { SIMULATION_TOOLTIPS, applySimulationTooltips, dismissDetachedTooltip, hideSimulationTooltip, repositionSimulationTooltip };
