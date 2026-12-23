import { mountOriginalBoard } from "./original-board.js";
import { state } from "../app/state.js";
import {
  $,
  analysisMissCount,
  analysisRecordCount,
  escapeHtml,
  numberText,
  positionNames,
  rateText,
  scoreText
} from "../shared/format.js";
import { packageDownloadActionsHtml } from "../simulation/status.js";
import { dashboardHistorySaveButton } from "../analysis/jobs.js";
import { rateBar } from "../app/router.js";
import { configuredPositionOrder } from "../settings/positions.js";
import { analysisCellKey } from "../analysis/values.js";
import { aggregateRows, applyThresholdSimulation } from "../analysis/model.js";
import { EXPECTED_AGENT_VERSION } from "../app/config.js";
import { historyDateBars } from "../history/browser.js";
  function renderDashboard() {
    const page=$('#vq43-page');
    const board=page.querySelector('.ob-board');
    renderLegacyOverview();
    if (board && board.dataset.mode===state.simulationMode && board.dataset.run===(state.simulationProgress?.simulationRunId||'') && !board.querySelector('[data-source]')?.value.includes('local')) page.prepend(board);
    else mountOriginalBoard(page);
  }
  function renderLegacyOverview() {
    const model = state.dashboardModel || state.model;
    const persistedHistory = mainHistoryDashboardPanel();
    if (!analysisRecordCount(model)) {
      $('#vq43-page').innerHTML = `<div class="vq43-content"><div class="vq43-topline"><div><div class="vq43-eyebrow">Main Dashboard</div><h1 class="vq43-title">검사 결과 전체 View</h1><p class="vq43-subtitle">CSV 분석 결과와 Local Agent SQLite 검사 이력을 한 화면에서 확인합니다.</p></div><div class="vq43-top-actions">${packageDownloadActionsHtml()}<button class="vq43-btn" data-vq-action="open-settings">Input 변경</button></div></div>${persistedHistory}<section class="vq43-section"><div class="vq43-empty"><div class="vq43-empty-card"><div class="vq43-empty-symbol">◌</div><h2>분석 Input이 없습니다</h2><p>설정 메뉴에서 Position별 시뮬레이션 결과 파일과 실제 NG 이미지 폴더를 입력하세요. 결과 파일은 1개 Position만 입력해도 분석할 수 있습니다.</p></div></div></section></div>`;
      return;
    }
    const positions = positionNames();
    const inputCount = positions.filter((position) => state.resultInputs[position]).length;
    const misses = model.misses.filter((item) => item.position === state.selectedMissPosition);
    $('#vq43-page').innerHTML = `
      <div class="vq43-content">
        ${persistedHistory}
        <div class="vq43-topline"><div><div class="vq43-eyebrow">Main Dashboard</div><h1 class="vq43-title">시뮬레이션 결과 전체 View</h1><p class="vq43-subtitle">Tool별 Threshold를 적용해 Position·Cell NG율과 실제 NG 기준 미검을 다시 계산합니다.</p></div><div class="vq43-top-actions">${packageDownloadActionsHtml()}${dashboardHistorySaveButton()}<button class="vq43-btn vq43-btn-blue" data-vq-action="export-summary-report">요약 PDF 리포트</button><button class="vq43-btn vq43-btn-green" data-vq-action="download-all-results" title="전체 원본 결과 CSV 저장">전체 결과 CSV 저장</button><button class="vq43-btn" data-vq-action="copy-all-images" title="전체 원본 결과 CSV와 원본 이미지 복사">전체 이미지 복사</button><button class="vq43-btn" data-vq-action="open-settings">Input 변경</button></div></div>
        <section class="vq43-section"><div class="vq43-section-title"><span class="vq43-step">1</span><div><h3>Cell별 NG</h3><p>입력 Position 중 한 곳이라도 Threshold 적용 후 NG인 Cell</p></div></div><div class="vq43-kpi-grid">
          ${kpi('검사 Cell', numberText(model.uniqueCellCount), `Position ${inputCount}개 입력`)}
          ${kpi('NG Cell', numberText(model.ngCellCount), '한 Position 이상 NG', 'red')}
          ${kpi('Cell NG율', rateText(model.ngCellRate), rateBar(model.ngCellRate, true), 'blue', true)}
          ${kpi('미검 Cell·Position', numberText(analysisMissCount(model)), '실제 NG + 시뮬레이션 OK', 'amber')}
        </div></section>
        <section class="vq43-section"><div class="vq43-section-title"><span class="vq43-step">2</span><div><h3>Position별 NG</h3><p>Threshold 적용 결과이며 입력하지 않은 Position은 미입력으로 구분</p></div></div><div class="vq43-position-grid">${configuredPositionOrder(model.positionSummaries).map(positionCard).join('')}</div></section>
        <section class="vq43-section"><div class="vq43-section-title vq43-threshold-section-title"><span class="vq43-step">3</span><div><h3>Position별 Tool NG 구성</h3><p>원래 NG 결과 중 Score가 Threshold 이상인 Tool만 NG로 유지하여 재계산</p></div><button class="vq43-btn vq43-btn-amber" data-vq-action="reset-thresholds">Threshold 0.50 초기화</button></div>${positionToolCharts(configuredPositionOrder(model.positionToolSummaries))}<div class="vq43-note" style="margin-top:12px">Threshold는 CSV에서 원래 NG로 판정된 결과만 필터링합니다. 원래 OK 결과를 NG로 전환하지 않습니다. 동일 Cell에서 여러 Tool이 동시에 NG일 수 있어 Tool 비율 합계는 100%를 초과할 수 있습니다.</div></section>
        ${matchDiagnostic(model)}
        <section class="vq43-section" style="padding-bottom:28px"><div class="vq43-section-title"><span class="vq43-step amber">!</span><div><h3>Position별 미검 Cell ID</h3><p>실제 NG 이미지가 존재하지만 Threshold 적용 시뮬레이션 결과가 OK인 Cell</p></div></div>
          <div class="vq43-miss-toolbar"><div class="vq43-tabs">${positions.map((position) => `<button class="vq43-tab ${state.selectedMissPosition === position ? 'active' : ''}" data-vq-action="miss-tab" data-vq-position="${position}">${position}<b>${(model.remote ? model.positionSummaries.find(p=>p.position===position)?.misses || 0 : model.misses.filter((item) => item.position === position).length)}</b></button>`).join('')}</div><div class="vq4812-export-actions"><button class="vq43-btn vq43-btn-green" data-vq-action="download-misses" ${misses.length ? '' : 'disabled'}>선택 Position 미검 CSV</button><button class="vq43-btn" data-vq-action="copy-miss-images" title="현재 날짜와 선택 Position의 미검 CSV 및 검사 원본 이미지 복사">미검 이미지 복사</button></div></div>
          <div class="vq43-miss-table"><div class="vq43-miss-row head"><span>Cell ID</span><span>시뮬레이션</span><span>Tool별 Score</span><span>실제 이미지</span></div>${misses.length ? misses.map(missRow).join('') : `<div class="vq43-no-data">${state.selectedMissPosition} 미검 없음</div>`}</div>
          ${model.remote?`<div class="vq43-miss-toolbar"><button class="vq43-btn" data-vq-action="agent-miss-prev" ${state.remoteAnalysis.missCursors?.length?'':'disabled'}>이전 100개</button><span>${numberText((state.remoteAnalysis.missCursors?.length||0)*100+ (misses.length?1:0))}–${numberText((state.remoteAnalysis.missCursors?.length||0)*100+misses.length)} / ${numberText(model.positionSummaries.find(p=>p.position===state.selectedMissPosition)?.misses||0)}</span><button class="vq43-btn" data-vq-action="agent-miss-next" ${state.remoteAnalysis.missPage?.hasMore?'':'disabled'}>다음 100개</button></div>`:''}
        </section>
        ${(model.duplicateCount ?? model.duplicates.length) ? `<div class="vq43-note">⚠ 중복 Cell ID + Position ${numberText((model.duplicateCount ?? model.duplicates.length))}건은 하나라도 NG이면 NG로 통합했습니다.</div>` : ''}
      </div>`;
  }

  function strictCaptureTimestamp(value) {
    const text = String(value || '').trim();
    const m = /^(?:([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[T ]([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})?)?|([0-9]{4})([0-9]{2})([0-9]{2})_?([0-9]{2})([0-9]{2})([0-9]{2}))$/.exec(text);
    if (!m) return '';
    const [y,mo,d,h,mi,se] = (m[1] ? m.slice(1,7) : m.slice(7,13)).map(n => Number(n || 0));
    const test = new Date(0);
    test.setUTCFullYear(y, mo - 1, d); test.setUTCHours(h, mi, se, 0);
    if (y < 1 || y > 9999 || test.getUTCFullYear() !== y || test.getUTCMonth() !== mo-1 || test.getUTCDate() !== d ||
        test.getUTCHours() !== h || test.getUTCMinutes() !== mi || test.getUTCSeconds() !== se) return '';
    return String(y).padStart(4,'0') + '-' + String(mo).padStart(2,'0') + '-' + String(d).padStart(2,'0') +
      'T' + String(h).padStart(2,'0') + ':' + String(mi).padStart(2,'0') + ':' + String(se).padStart(2,'0');
  }

  function filenameCaptureTimestamp(value, profile = state.namingProfile) {
    const name = String(value || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
    const tokens = name.split(profile.delimiter || '_').map(s => s.trim()).filter(Boolean);
    const rule = profile.dateTime || { mode:'compact' };
    const candidates = [];
    const add = raw => { const parsed = strictCaptureTimestamp(raw); if (parsed) candidates.push(parsed); };
    if (rule.mode === 'token') {
      const index = Number(rule.tokenIndex)-1, token = tokens[index] || '';
      if (/^[0-9]{14}$/.test(token)) add(token);
      else if (/^[0-9]{8}$/.test(token) && /^[0-9]{6}$/.test(tokens[index+1] || '')) add(token+'_'+tokens[index+1]);
    } else if (rule.mode === 'legacy') {
      const date = profile.date?.mode === 'token' ? [tokens[profile.date.tokenIndex-1]] : tokens.filter(t=>/^[0-9]{8}$/.test(t));
      const time = profile.time?.mode === 'token' ? [tokens[profile.time.tokenIndex-1]] : tokens.filter(t=>/^[0-9]{6}$/.test(t));
      if (date.length === 1 && time.length === 1) add(date[0]+'_'+time[0]);
    } else {
      const expression = rule.mode === 'split'
        ? /(?:^|[^A-Za-z0-9])([0-9]{8}_[0-9]{6})(?![A-Za-z0-9])/g
        : /(?:^|[^A-Za-z0-9])([0-9]{14})(?![A-Za-z0-9])/g;
      for (const match of name.matchAll(expression)) add(match[1]);
    }
    return candidates.length === 1 ? candidates[0] : '';
  }

  function dashboardDateFromText(value) {
    return strictCaptureTimestamp(value).slice(0,10);
  }

  function dashboardDateForRow(row) {
    return dashboardDateFromText(row?.captureTimestamp) ||
      filenameCaptureTimestamp(row?.fullPath || row?.sourceFileName).slice(0,10);
  }

  function dashboardDateForImage(image) {
    return dashboardDateFromText(image?.captureTimestamp) ||
      filenameCaptureTimestamp(image?.fullPath || image?.relativePath || image?.name).slice(0,10);
  }

  function dashboardDateForRecord(record) {
    const dates = [...new Set((record?.sourceRows || [record]).map(dashboardDateForRow).filter(Boolean))].sort();
    return dates[0] || '';
  }

  // 메인 대시보드는 SQLite 누적 이력이 아니라, 현재 화면에서 분석 중인 하나의 결과 집합만 표시한다.
  // aggregateRows()는 같은 날짜의 Cell ID + Position 중복만 하나의 record로 통합한다.
  // 날짜가 다른 동일 Cell ID는 서로 다른 검사 건이므로 전체보기에서 각각 계산한다.
  function cellNgCounts(records) {
    const cells=new Map();
    records.forEach(record=>{const key=analysisCellKey(record);cells.set(key,!!cells.get(key)||record.totalResult==='NG');});
    return {total:cells.size,ng:[...cells.values()].filter(Boolean).length};
  }

  function currentAnalysisDashboardData() {
    if(state.remoteAnalysis && state.model?.remote){
      const model=state.dashboardModel || state.model;
      const summary=state.remoteAnalysis.dateWindow?.summary;
      return {totalCount:summary?.totalCount??model.uniqueCellCount,ngCount:summary?.ngCount??model.ngCellCount,uniqueCellCount:summary?.totalCount??model.uniqueCellCount,daily:state.model.daily,unknown:summary?.unknown??model.unknownRows};
    }
    const records = (Array.isArray(state.dashboardModel?.records) ? state.dashboardModel.records : (state.model?.records || [])).filter(r=>state.dashboardPositions===null||state.dashboardPositions.includes(r.position));
    const live = state.simulationLiveAccumulator;
    if (live && !state.dashboardDate && state.dashboardPositions===null) {
      const daily = [...live.dashboardDates.entries()]
        .map(([date, bucket]) => ({ date, total:bucket.cells.size, ng:bucket.cellNg, ngRate:bucket.cells.size ? bucket.cellNg / bucket.cells.size : 0 }))
        .sort((a, b) => a.date.localeCompare(b.date));
      return {
        totalCount:live.cellStats.size,
        ngCount:Number(live.ngCellCount || 0),
        uniqueCellCount:live.cellStats.size,
        daily,
        unknown:Number(live.dashboardUnknownRows || 0)
      };
    }
    const allRows = positionNames().filter(p=>state.dashboardPositions===null||state.dashboardPositions.includes(p)).flatMap(position => state.resultInputs[position]?.rows || []);
    const dailyRows = new Map();
    allRows.forEach(row => { const date = dashboardDateForRow(row); if (date) {
      if (!dailyRows.has(date)) dailyRows.set(date, []); dailyRows.get(date).push(row);
    } });
    const dailyMap = new Map();
    dailyRows.forEach((rows,date) => {
      const items = aggregateRows(rows); applyThresholdSimulation(items);
      dailyMap.set(date, { date, ...cellNgCounts(items) });
    });
    const daily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)).map((item) => ({ ...item, ngRate:item.total ? item.ng / item.total : 0 }));
    const counts=cellNgCounts(records);
    return { totalCount:counts.total, ngCount:counts.ng, uniqueCellCount:counts.total, daily, unknown:allRows.filter(row=>!dashboardDateForRow(row)).length };
  }

  function chartPositionControls(scope) {
    const history=scope==='history';
    const positions=history?(state.historyData?.filterOptions?.positions||[]):(state.model?.positionSummaries||[]).filter(p=>p.input).map(p=>p.position);
    const selected=history?(state.historyFilters.positions??(state.historyFilters.position?[state.historyFilters.position]:null)):state.dashboardPositions;
    return `<div class="vq482-chart-selection"><div aria-label="그래프 Position 선택">${configuredPositionOrder(positions, p=>p).map(p=>`<label><input type="checkbox" data-chart-scope="${scope}" data-chart-position="${escapeHtml(p)}" ${(selected==null||selected.includes(p))?'checked':''}>${escapeHtml(p)}</label>`).join('')}</div><div class="vq4812-export-actions"><button class="vq43-btn vq43-btn-green" data-vq-action="download-chart-csv" data-chart-scope="${scope}" ${state.historyExporting&&history?'disabled':''}>${state.historyExporting&&history?'저장 중…':'CSV Download'}</button><button class="vq43-btn" data-vq-action="copy-chart-images" data-chart-scope="${scope}" title="선택 날짜·포지션 조건의 CSV와 원본 이미지를 함께 저장합니다.">이미지 복사</button></div></div>`;
  }

  function mainHistoryDashboardPanel() {
    if(state.model?.remote&&state.model.dailyUnit!=='cell')return `<section class="vq43-section vq43-main-history-dashboard"><h3>날짜별 검사 NG율 · Cell 기준</h3><p class="vq43-note">Cell ID 기준 날짜 집계를 사용하려면 Agent ${EXPECTED_AGENT_VERSION}로 업데이트하세요. 이전 Agent의 Position 기준 수치는 표시하지 않습니다.</p></section>`;
    const data = currentAnalysisDashboardData();
    return `<section class="vq43-section vq43-main-history-dashboard"><div class="vq43-section-title"><span class="vq43-step blue">H</span><div><h3>날짜별 검사 NG율 · 현재 분석 결과</h3><p>현재 실행한 시뮬레이션 또는 현재 불러온 CSV 분석 결과만 집계합니다. 같은 날짜의 Cell ID는 Position 수와 관계없이 한 번만 계산합니다. 선택한 Position 중 하나라도 Threshold 적용 후 NG이면 해당 Cell을 NG로 계산하며, 날짜가 다르면 별도 검사 건입니다. 날짜를 누르면 메인 대시보드 전체가 해당 날짜로 집계됩니다. 전체보기로 모든 날짜 결과를 합산합니다.</p></div><button class="vq43-btn" data-vq-action="dashboard-all">전체보기</button><button class="vq43-btn vq43-btn-blue" data-vq-action="history-open">검사 이력 열기</button></div><div class="vq43-main-history-kpis"><span>검사 Cell <b>${numberText(data.totalCount)}</b></span><span class="ng">NG Cell <b>${numberText(data.ngCount)}</b></span><span>고유 Cell <b>${numberText(data.uniqueCellCount)}</b></span><span class="ng">NG율 <b>${rateText(data.totalCount ? data.ngCount / data.totalCount : 0)}</b></span></div>${state.dashboardDate ? '<p class="vq43-note">선택 날짜: '+escapeHtml(state.dashboardDate)+'</p>' : ''}${data.unknown ? '<p class="vq43-note">날짜 미인식 '+numberText(data.unknown)+'행: 전체 집계에는 포함되며 날짜 그래프에서는 제외됩니다. 파일명 규칙을 확인하세요.</p>' : ''}${chartPositionControls('main')}${historyDateBars(data.daily)}</section>`;
  }



  function kpi(label, value, detail, tone = '', rawDetail = false) {
    return `<div class="vq43-kpi ${tone}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${rawDetail ? detail : `<small>${escapeHtml(detail)}</small>`}</div>`;
  }

  function positionCard(summary) {
    if (!summary.input) return `<div class="vq43-position-card disabled"><div class="vq43-card-head"><strong>${summary.position}</strong><span class="vq43-pill">미입력</span></div><div class="vq43-no-data">설정에서 결과 파일을 선택하세요.</div></div>`;
    const matched = Math.max(0, summary.actualNg - summary.unmatched);
    return `<div class="vq43-position-card"><div class="vq43-card-head"><strong>${summary.position}</strong><span class="vq43-pill ready">입력됨</span></div><div class="vq43-flex-between"><div><div class="vq43-rate-label">NG Rate</div><div class="vq43-rate-value">${rateText(summary.ngRate)}</div></div><div class="vq43-count"><b>${numberText(summary.ng)}</b> / ${numberText(summary.total)}</div></div>${rateBar(summary.ngRate, true)}<div class="vq43-mini-grid four"><div><span>실제 NG</span><b>${numberText(summary.actualNg)}</b></div><div><span>CSV 매칭</span><b class="blue">${numberText(matched)}</b></div><div><span>정상 검출</span><b class="green">${numberText(summary.detected)}</b></div><div><span>미검</span><b class="amber">${numberText(summary.misses)}</b></div></div>${summary.unmatched ? `<div class="vq43-unmatched warn">CSV Cell ID와 미매칭 실제 NG ${numberText(summary.unmatched)}건</div>` : ''}</div>`;
  }

  function positionToolCharts(summaries) {
    const available = summaries.filter((summary) => summary.input);
    if (!available.length) return '<div class="vq43-note" style="margin-top:15px">Tool별 *_result 열을 찾지 못했습니다.</div>';
    return `<div class="vq43-tool-position-grid">${available.map((summary) => {
      const maxRate = summary.tools.length ? Math.max(...summary.tools.map((tool) => tool.rate)) : -1;
      const body = summary.tools.length
        ? summary.tools.map((tool) => toolDonut(summary.position, tool, Math.abs(tool.rate - maxRate) < 1e-12)).join('')
        : '<div class="vq43-no-data">Tool별 *_result 열이 없습니다.</div>';
      const columns = Math.max(1, Math.min(5, summary.tools.length));
      return `<div class="vq43-tool-position-card"><div class="vq43-card-head"><strong>${summary.position}</strong><span class="vq43-pill ready">Position NG ${numberText(summary.totalNg)}</span></div><div class="vq43-tool-donut-grid tool-count-${columns}">${body}</div></div>`;
    }).join('')}</div>`;
  }

  function toolDonut(position, tool, isMax = false) {
    const percent = Math.max(0, Math.min(100, tool.rate * 100));
    return `<div class="vq43-tool-donut-item ${isMax ? 'is-max' : ''}">${isMax ? '<span class="vq43-max-badge">최고</span>' : ''}<div class="vq43-donut" style="--vq-rate:${percent.toFixed(2)}"><div><strong>${percent.toFixed(1)}%</strong><span>${numberText(tool.ng)} / ${numberText(tool.denominator)}</span></div></div><b>${escapeHtml(tool.tool)}</b><div class="vq43-tool-score-meta"><span>실제 NG 최소 <strong>${scoreText(tool.minNgScore)}</strong></span><label>Threshold<input class="vq43-threshold-input" type="number" inputmode="decimal" min="0.50" max="1.00" step="0.01" value="${tool.threshold.toFixed(2)}" data-position="${escapeHtml(position)}" data-tool="${escapeHtml(tool.tool)}" aria-label="${escapeHtml(position)} ${escapeHtml(tool.tool)} Threshold"></label><button class="vq482-tool-csv" data-vq-action="download-tool-ng" data-position="${escapeHtml(position)}" data-tool="${escapeHtml(tool.tool)}" aria-label="${escapeHtml(position)} ${escapeHtml(tool.tool)} NG CSV Download" title="현재 날짜·포지션·Tool·Threshold 조건의 NG CSV 저장">CSV<br>Download</button><button class="vq482-tool-csv" data-vq-action="view-tool-images" data-position="${escapeHtml(position)}" data-tool="${escapeHtml(tool.tool)}" title="현재 날짜·포지션·Tool·Threshold 조건의 NG 검사 원본을 봅니다. 방향키로 이동합니다.">이미지<br>보기</button><button class="vq482-tool-csv" data-vq-action="copy-tool-images" data-position="${escapeHtml(position)}" data-tool="${escapeHtml(tool.tool)}" title="같은 NG 조건의 CSV와 원본 이미지를 함께 저장합니다. 중복 원본은 한 번만 복사합니다.">이미지<br>복사</button></div></div>`;
  }

  function matchDiagnostic(model) {
    if (!model.actualUniqueCount) return '';
    const zeroMatch = model.matchedActualCount === 0;
    const resultSample = model.resultCellIdSamples.join(', ') || '-';
    const actualSample = model.actualCellIdSamples.join(', ') || '-';
    return `<div class="vq43-match-status ${zeroMatch ? 'error' : 'ok'}"><div><strong>${zeroMatch ? 'Cell ID 매칭 0건' : `실제 NG 매칭 ${numberText(model.matchedActualCount)}건`}</strong><span>실제 NG 고유 Cell·Position ${numberText(model.actualUniqueCount)}건 중 미매칭 ${numberText(model.unmatchedActualCount)}건</span></div>${zeroMatch ? `<p>결과 CSV와 이미지 폴더의 Cell ID가 서로 다릅니다. 랜덤으로 만든 테스트 CSV는 실제 이미지 파일과 자동으로 매칭되지 않습니다.</p><code>CSV 예: ${escapeHtml(resultSample)}</code><code>이미지 예: ${escapeHtml(actualSample)}</code>` : ''}</div>`;
  }

  function missRow(miss) {
    const scores = Object.values(miss.record.tools).map((tool) => `<span class="vq43-score-chip">${escapeHtml(tool.tool)} <b>${scoreText(tool.representativeScore)}</b></span>`).join('');
    return `<div class="vq43-miss-row"><button class="vq43-cell-link" data-vq-action="open-miss" data-vq-key="${escapeHtml(miss.key)}">${escapeHtml(miss.cellId)}</button><span class="vq43-result-ok">OK</span><span class="vq43-score-list">${scores || '-'}</span><button class="vq43-btn vq43-btn-blue vq43-image-view-btn" data-vq-action="open-miss" data-vq-key="${escapeHtml(miss.key)}">이미지 보기</button></div>`;
  }

export {
  cellNgCounts,
  chartPositionControls,
  currentAnalysisDashboardData,
  dashboardDateForImage,
  dashboardDateForRecord,
  dashboardDateForRow,
  kpi,
  matchDiagnostic,
  renderDashboard,
  strictCaptureTimestamp
};
