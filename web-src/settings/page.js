import { state } from "../app/state.js";
import {
  $,
  analysisMissCount,
  analysisRecordCount,
  escapeHtml,
  numberText,
  positionDefs,
  positionNames
} from "../shared/format.js";
import { positionAliasesInput } from "./positions.js";
import { ngSourceListHtml } from "../analysis/actual-ng.js";
import { matchDiagnostic } from "../dashboard/overview.js";
import { railIconSvg } from "../app/shell.js";
import { namingProfileCardHtml } from "./naming.js";
import { exclusionSettingsCard } from "./exclusions.js";
import { logMaintenanceCard, runLogMaintenance } from "../maintenance/cleanup.js";
import { formatBytes } from "../viewer/modal.js";
  function renderSettings() {
    const model = state.model || { uniqueCellCount:0, misses:[], duplicates:[] };
    const positions = positionNames();
    const warningList = [...state.restoreWarnings, ...positions.flatMap((position) => (state.resultInputs[position]?.warnings || []).map((warning) => `${position}: ${warning}`)), ...state.ngWarnings];
    const ngCounts = Object.fromEntries(positions.map((position) => [position, state.ngImages.filter((image) => image.position === position).length]));
    const positionRows = positionDefs().map(def => `<div class="vq43-position-config-row"><input data-position-name-key="${escapeHtml(def.key)}" value="${escapeHtml(def.name)}" aria-label="Position 이름">${positionAliasesInput(def)}<button class="vq43-icon-btn" data-vq-action="position-remove" data-position-key="${escapeHtml(def.key)}" title="Position 제거" ${positionDefs().length<=1?'disabled':''}>×</button></div>`).join('');
    const ngRows = positions.map(position => {
      const count = ngCounts[position] || 0;
      const loading = state.loading === `ng:${position}`;
      const folder = state.ngFolderNames[position] || (count ? `${state.ngRootName || '선택된 루트'} / ${position}` : '폴더 미입력');
      return `<div class="vq43-ng-position-row" data-vq-position="${escapeHtml(position)}"><div class="vq43-position-label">${escapeHtml(position)}</div><div><div class="vq43-input-name">${escapeHtml(folder)}</div>${ngSourceListHtml(position)}<div class="vq43-input-meta">실제 NG 이미지 ${numberText(count)}개</div></div><button class="vq43-btn vq43-btn-amber" data-vq-action="choose-ng-position" ${state.loading?'disabled':''}>${loading?'읽는 중...':count?'폴더 추가':'폴더 선택'}</button><button class="vq43-btn" data-vq-action="choose-ng-csv" ${state.loading?'disabled':''}>Cell ID CSV</button>${count||state.ngFolderNames[position]?'<button class="vq43-icon-btn" data-vq-action="remove-ng-position" title="해당 Position NG 경로 제거">×</button>':'<span></span>'}</div>`;
    }).join('');
    $('#vq43-page').innerHTML = `
      <div class="vq43-content"><div class="vq43-topline"><div><div class="vq43-eyebrow" style="color:#22d3ee">Input & Configuration</div><h1 class="vq43-title">분석 Input 설정</h1><p class="vq43-subtitle">Position 목록은 Simulation · Main · Analysis · 실제 NG 경로에 공통 적용됩니다.</p></div><button class="vq43-btn vq43-btn-red" data-vq-action="clear-inputs">Input 전체 초기화</button></div>
        <div class="vq4812-settings-grid"><div class="vq4812-settings-left">
        <section class="vq43-settings-card"><div class="vq43-settings-title"><span class="vq43-settings-icon green">✓</span><div><h3>분석 준비 상태</h3><p>현재 입력 데이터의 집계 결과</p></div></div><div class="vq43-ready-grid"><div><span>결과 Position</span><b>${positions.filter((position)=>state.resultInputs[position]).length} / ${positions.length}</b></div><div><span>고유 Cell</span><b>${numberText(model.uniqueCellCount)}</b></div><div><span>실제 NG 고유값</span><b>${numberText(model.actualUniqueCount || 0)}</b></div><div><span>CSV 매칭</span><b class="vq43-blue">${numberText(model.matchedActualCount || 0)}</b></div><div><span>미매칭</span><b class="vq43-red">${numberText(model.unmatchedActualCount || 0)}</b></div><div><span>미검</span><b class="vq43-amber">${numberText(analysisMissCount(model))}</b></div></div>${model.actualUniqueCount ? matchDiagnostic(model) : ''}</section>
        <section class="vq43-settings-card"><div class="vq43-settings-title"><span class="vq43-settings-icon cyan">${railIconSvg('settings')}</span><div><h3>1. Position 구성</h3><p>대표 이름은 표시·저장에, 별칭은 데이터 매칭에 사용합니다. 별칭은 쉼표로 구분하며 입력 후 다른 곳을 누르면 저장됩니다.</p></div></div><div class="vq43-position-config-list">${positionRows}</div><div class="vq43-position-add-row"><input id="vq43-new-position-name" placeholder="대표 이름: TCA"><input id="vq43-new-position-aliases" placeholder="별칭: CA(TOP), CA_TOP" title="선택 사항. 쉼표로 여러 별칭을 구분합니다."><button class="vq43-btn vq43-btn-blue" data-vq-action="position-add">+ Position 추가</button></div></section>
        <section class="vq43-settings-card"><div class="vq43-settings-title"><span class="vq43-settings-icon amber">▣</span><div><h3>2. 실제 최종 NG 이미지 경로</h3><p>다른 경로의 폴더를 추가할 수 있습니다. ×는 해당 폴더 등록만 해제합니다. 시뮬레이션 시작 전 모든 등록 폴더를 다시 읽습니다.</p></div><button class="vq43-btn vq43-btn-amber" data-vq-action="choose-ng-folder" title="기존 실제 NG 입력을 선택한 전체 루트로 교체합니다." ${state.loading?'disabled':''}>${state.loading==='ng'?'◌ 전체 루트 읽는 중...':'▣ 전체 NG 루트 선택'}</button><button class="vq43-btn vq43-btn-amber" data-vq-action="add-ng-folder" title="기존 입력을 유지하고 전체 NG 루트를 추가합니다. 이름이 같아도 다른 경로의 폴더는 각각 추가됩니다. 같은 폴더를 다시 선택하면 다시 읽습니다." ${state.loading?'disabled':''}>＋ 전체 NG 루트 추가</button></div>${ngSourceListHtml()}<div class="vq43-ng-position-list">${ngRows}</div></section>
        <section class="vq43-settings-card"><div class="vq43-settings-title"><span class="vq43-settings-icon">▦</span><div><h3>3. Position별 시뮬레이션 결과 파일</h3><p>CSV 또는 XLSX · Cell ID, Total_result, Tool_result, Tool_score 열 자동 인식</p></div></div><div class="vq43-input-list">${positions.map(resultInputRow).join('')}</div></section>
        </div><div class="vq4812-settings-right">
        ${namingProfileCardHtml()}
        ${exclusionSettingsCard()}
        </div></div>
        ${logMaintenanceCard()}
        <section class="vq43-settings-card"><div class="vq43-settings-title"><span class="vq43-settings-icon green">▤</span><div><h3>SQLite 분석 이력</h3><p>CSV 분석 결과를 명시적으로 영구 저장합니다. 원본 이미지 파일은 복사하지 않고 FullPath·Cell ID·결과·Tool Score·파일명 규칙만 보관합니다.</p></div><button class="vq43-btn vq43-btn-green" data-vq-action="save-csv-history" ${state.historyImporting || !(state.remoteAnalysis?analysisRecordCount(state.model):Object.values(state.resultInputs || {}).some(input=>input?.rows?.length))?'disabled':''}>${state.historyImporting?'SQLite 저장 중...':'현재 CSV 이력 저장'}</button></div></section>
        ${(warningList.length || (model.duplicateCount ?? model.duplicates.length)) ? `<section class="vq43-warning"><strong>⚠ 확인 필요</strong>${warningList.map((warning)=>`<div>• ${escapeHtml(warning)}</div>`).join('')}${(model.duplicateCount ?? model.duplicates.length)?`<div>• 중복 Cell ID + Position ${numberText((model.duplicateCount ?? model.duplicates.length))}건: 하나라도 NG이면 NG로 통합하고 Score 원본 행은 유지합니다.</div>`:''}</section>`:''}
      </div>`;
    if (!state.logMaintenance.loaded && !state.logMaintenance.loading && state.simulationAgent.status === 'connected') queueMicrotask(() => runLogMaintenance('status'));
  }

  function resultInputRow(position) {
    const input = state.resultInputs[position], loading = state.loading === `result:${position}`;
    const meta=input?.remote?`${numberText(input.rowCount)}행 · Agent 분석 · Tool ${state.model?.positionToolSummaries?.find(p=>p.position===position)?.tools.length||0}개`:`${numberText(input?.rows.length||0)}행 · ${formatBytes(input?.fileSize||0)} · Tool ${Object.keys(input?.rows[0]?.tools || {}).length}개`;
    return `<div class="vq43-input-row" data-vq-position="${escapeHtml(position)}"><div class="vq43-position-label">${escapeHtml(position)}</div><div>${input?`<div class="vq43-input-name">${escapeHtml(input.fileName)}</div><div class="vq43-input-meta">${meta}</div>`:'<div class="vq43-input-name" style="color:#475569">결과 파일 미입력</div>'}</div><div><button class="vq43-btn vq43-btn-blue" data-vq-action="choose-result" data-vq-tooltip="CSV와 XLSX를 여러 개 선택할 수 있습니다. 선택한 Position에만 적용하며 해당 칸의 기존 파일을 교체합니다. Agent 연결 시 변경한 Position만 새로 읽고 집계하며 다른 Position의 결과는 유지합니다. XLSX는 파일당 50MB 이하·첫 시트만 읽습니다. Agent 미연결 시 선택 파일 합계 50MB 이하를 브라우저에서 읽습니다." title="CSV / XLSX 다중 선택 · 선택한 Position에 적용" ${state.loading?'disabled':''}>${loading?'읽는 중...':'파일 선택'}</button></div>${input?'<button class="vq43-icon-btn" data-vq-action="remove-result" title="제거">×</button>':'<span></span>'}</div>`;
  }

export { renderSettings };
