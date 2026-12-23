import { state } from "../app/state.js";
import { $, $$, escapeHtml, numberText, rateText } from "../shared/format.js";
import { bindPageControls } from "../app/bindings.js";
import { analysisApi } from "../analysis/jobs.js";
import { renderCurrentPage } from "../app/router.js";
import { showToast } from "../app/shell.js";
import { chartPositionControls, renderDashboard } from "../dashboard/overview.js";
import { PERSISTED_HISTORY_SOURCE_TYPES, VERSION } from "../app/config.js";
import { agentFetch } from "../platform/agent.js";
import { positionDefinitions } from "../settings/positions.js";
import { requestSimulationPicker } from "../platform/picker.js";
import { originalPathForViewer, renderModal, startModalSession } from "../viewer/modal.js";
  function parseHistoryCellIds(value) {
    const source = Array.isArray(value) ? value : String(value || '').split(/[\r\n,;\t ]+/);
    const seen = new Set();
    const ids = [];
    source.forEach((item) => {
      const id = String(item || '').trim().toUpperCase();
      if (!id || seen.has(id) || ids.length >= 10000) return;
      seen.add(id);
      ids.push(id);
    });
    return ids;
  }

  function applyMainDashboardLayout() {
    if (state.page !== 'main') return;
    const content = $('#vq43-page > .vq43-content');
    if (!content) return;
    if (content.querySelector(':scope > .vq43-main-column')) return;
    content.classList.add('vq43-main-dashboard');
    $$('.vq43-section', content).forEach((section) => {
      const title = section.querySelector('.vq43-section-title h3')?.textContent?.trim() || '';
      if (title === 'Cell별 NG') section.classList.add('vq43-main-cell');
      else if (title === 'Position별 NG') section.classList.add('vq43-main-position');
      else if (title === 'Position별 Tool NG 구성') section.classList.add('vq43-main-tools');
      else if (title === 'Position별 미검 Cell ID') section.classList.add('vq43-main-misses');
    });
    const cell = $('.vq43-main-cell', content), position = $('.vq43-main-position', content);
    const history = $('.vq43-main-history-dashboard', content), tools = $('.vq43-main-tools', content);
    if (cell && position && history && tools) {
      const left = document.createElement('div'), right = document.createElement('div');
      left.className = 'vq43-main-column vq43-main-column-left';
      right.className = 'vq43-main-column vq43-main-column-right';
      content.insertBefore(left, cell);
      content.insertBefore(right, cell);
      left.append(cell, position);
      const misses = $('.vq43-main-misses', content);
      if (misses) left.append(misses);
      right.append(history, tools);
    }
  }

  function openHistoryCellIdDialog() {
    state.historyCellIdDraft = (state.historyFilters.cellIds || []).join('\n');
    state.historyCellDialogOpen = true;
    renderHistory();
    bindPageControls();
    setTimeout(() => $('#vq43-history-cell-id-draft')?.focus(), 0);
  }

  function closeHistoryCellIdDialog() {
    state.historyCellDialogOpen = false;
    renderHistory();
    bindPageControls();
  }

  function applyHistoryCellIds() {
    const input = $('#vq43-history-cell-id-draft');
    const ids = parseHistoryCellIds(input?.value ?? state.historyCellIdDraft);
    state.historyFilters.cellIds = ids;
    state.historyFilters.cellId = '';
    state.historyCellIdDraft = ids.join('\n');
    state.historyCellDialogOpen = false;
    refreshHistory(true);
  }

  function clearHistoryCellIds() {
    state.historyFilters.cellIds = [];
    state.historyFilters.cellId = '';
    state.historyCellIdDraft = '';
    state.historyCellDialogOpen = false;
    refreshHistory(true);
  }

  function historySelectOptions(items, selected, allLabel = '전체') {
    const normalized = (Array.isArray(items) ? items : []).map((item) => typeof item === 'string'
      ? { value:item, label:item }
      : { value:String(item?.value ?? item?.key ?? ''), label:String(item?.label ?? item?.name ?? item?.value ?? '') })
      .filter((item) => item.value);
    if (selected && !normalized.some((item) => item.value === selected)) normalized.unshift({ value:selected, label:selected });
    return '<option value="">' + escapeHtml(allLabel) + '</option>' + normalized.map((item) =>
      '<option value="' + escapeHtml(item.value) + '" ' + (item.value === selected ? 'selected' : '') + '>' + escapeHtml(item.label) + '</option>').join('');
  }

  function historyWorkspaceType(item) {
    const explicit = String(item?.workspaceType ?? item?.type ?? '').trim().toLowerCase();
    if (explicit) return explicit;
    return String(item?.label ?? '').split('·')[0].trim().toLowerCase();
  }

  function historyWorkspacesForType(items, workspaceType) {
    const type = String(workspaceType || '').trim().toLowerCase();
    return (Array.isArray(items) ? items : []).filter((item) => !type || historyWorkspaceType(item) === type);
  }

  function bindHistoryControls(shell) {
    if (state.page !== 'history') return;
    $$('[data-history-field]', shell).forEach((input) => {
      const field = input.dataset.historyField;
      const sync = () => { state.historyFilters[field] = input.value; };
      input.oninput = sync;
      input.onchange = () => {
        sync();
        if (['position','workspaceType','workspaceKey'].includes(field)) {
          if (field === 'position') { state.historyFilters.workspaceType = ''; state.historyFilters.positions=null; }
          if (field !== 'workspaceKey') state.historyFilters.workspaceKey = '';
          if (state.historyData?.filterOptions) {
            state.historyData.filterOptions.tools = [];
            state.historyData.filterOptions.workspaces = field === 'workspaceType' ? historyWorkspacesForType(state.historyData.filterOptions.workspaces, input.value) : field === 'position' ? [] : state.historyData.filterOptions.workspaces;
            if (field === 'position') state.historyData.filterOptions.workspaceTypes = [];
          }
          state.historyFilters.tool = '';
          refreshHistory(true);
        }
      };
      input.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') { event.preventDefault(); refreshHistory(true); }
      };
      input.onclick = (event) => { event.stopPropagation(); if (input.type === 'date') { try { input.showPicker?.(); } catch (_) {} } };
    });
    const draft = $('#vq43-history-cell-id-draft', shell);
    if (draft) {
      draft.oninput = () => { state.historyCellIdDraft = draft.value; };
      draft.onclick = (event) => event.stopPropagation();
      draft.onkeydown = (event) => event.stopPropagation();
    }
  }

  function historyCountBarsLegacy(daily) {
    const rows = Array.isArray(daily) ? daily : [];
    if (!rows.length) return '<div class="vq43-history-empty">표시할 날짜별 이력이 없습니다.</div>';
    const max = Math.max(1, ...rows.map((row) => Number(row.total || 0)));
    return `<div class="vq43-history-bars">${rows.map((row) => {
      const total = Number(row.total || 0), ng = Number(row.ng || 0);
      const ngHeight = Math.max(2, Math.round(ng / max * 100));
      const totalHeight = Math.max(4, Math.round(total / max * 100));
      return `<button type="button" class="vq43-history-bar" title="${escapeHtml(row.date)} · 전체 ${numberText(total)} · NG ${numberText(ng)} (${rateText(row.ngRate)})" data-vq-action="history-day" data-vq-history-day="${escapeHtml(row.date)}"><i style="height:${totalHeight}%"></i><b style="height:${ngHeight}%"></b><span>${escapeHtml(String(row.date || '').slice(5))}</span></button>`;
    }).join('')}</div>`;
  }

  function historyNgAxisMax(rows) {
    const peakPercent = Math.max(0, ...rows.map((row) => {
      const rate = Number(row.ngRate || 0);
      return (Number.isFinite(rate) ? Math.max(0, Math.min(1, rate)) : 0) * 100;
    }));
    return Math.min(100, Math.max(3, Math.ceil(peakPercent + 3))) / 100;
  }

  // 날짜별 최고 NG율보다 3%p 높은 범위만 표시해 낮은 NG율의 변화도 선명하게 비교합니다.
  const historyChartWindows = {};
  function changeHistoryChartWindow(scope, action, date, step = 10) {
    if(scope==='main' && state.remoteAnalysis){
      const remote=state.remoteAnalysis;
      const start=action==='history-chart-latest'||(action==='date'&&!date)?-1:action==='date'?0:(remote.dateWindow?.start||0)+(action==='history-chart-prev'?-step:step);
      analysisApi('dates',{analysisId:remote.analysisId,positions:state.dashboardPositions,date:state.dashboardDate,dateStart:action==='history-chart-latest'||(action==='date'&&!date)?-1:Math.max(0,start),dateAnchor:action==='date'?date:''}).then(response=>{
        if(state.remoteAnalysis===remote&&response.page){remote.dateWindow=response.page;renderCurrentPage();}
      }).catch(error=>showToast(error.message,true));return;
    }
    const view = historyChartWindows[scope];
    if (!view?.rows.length) return;
    if (action === 'history-chart-latest' || (action === 'date' && !date)) view.anchor = null;
    else if (action === 'date') view.anchor = date;
    else {
      const next = Math.max(0, Math.min(Math.max(0,view.rows.length-10), view.start + (action === 'history-chart-prev' ? -step : step)));
      view.anchor = view.rows[next].date;
    }
    renderCurrentPage();
  }

  function historyDateBars(daily) {
    const remoteWindow=state.page==='main'?state.remoteAnalysis?.dateWindow:null;
    if(remoteWindow)daily=remoteWindow.rows;
    const allRows = (Array.isArray(daily) ? daily : []).slice().sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    if (!allRows.length) return '<div class="vq43-history-empty">표시할 날짜별 이력이 없습니다.</div>';
    const height = 220, mainCompact = state.page === 'main', scope = mainCompact ? 'main' : 'history';
    const view = historyChartWindows[scope] || (historyChartWindows[scope] = {anchor:null});
    const found = !remoteWindow && view.anchor ? allRows.findIndex(row=>row.date >= view.anchor) : -1;
    const lastStart = Math.max(0,allRows.length-10);
    const start = view.anchor ? Math.min(lastStart, found < 0 ? lastStart : found) : lastStart;
    view.rows = allRows; view.start = start;
    const rows = allRows.slice(start,start+10), slots = 10;
    const navStart=remoteWindow?remoteWindow.start:start,navCount=remoteWindow?remoteWindow.count:allRows.length;
    const controls = `<div class="vq43-history-navigation"><span>그래프 표시 범위 · ${navStart+1}–${navStart+rows.length} / ${navCount}일</span><div><label>시작 날짜 <input type="date" aria-label="그래프 시작 날짜" data-history-chart-start="${scope}" min="${escapeHtml(remoteWindow?.firstDate || allRows[0].date)}" max="${escapeHtml(remoteWindow?.lastDate || allRows.at(-1).date)}" value="${escapeHtml(rows[0].date)}"></label><button class="vq43-btn" data-vq-action="history-chart-prev" data-chart-scope="${scope}" ${navStart===0?'disabled':''}>이전 10개</button><button class="vq43-btn" data-vq-action="history-chart-next" data-chart-scope="${scope}" ${navStart+10>=navCount?'disabled':''}>다음 10개</button><button class="vq43-btn" data-vq-action="history-chart-latest" data-chart-scope="${scope}">최신</button></div></div>`;
    // Percentage x coordinates resize without scaling the text; ten fixed slots per viewport.
    const left = 0, right = 0, top = 30, bottom = 42;
    const plotW = 100 - left - right, plotH = height - top - bottom;
    const axisMax = historyNgAxisMax(rows);
    const slotWidth = plotW / slots;
    const x = (index) => left + slotWidth * ((slots - rows.length) / 2 + index + 0.5);
    const hitLeft = (index) => x(index) - slotWidth / 2;
    const hitRight = (index) => x(index) + slotWidth / 2;
    const y = (rate) => top + plotH * (1 - Math.max(0, Math.min(axisMax, Number(rate || 0))) / axisMax);
    const grid = [0, .25, .5, .75, 1].map((ratio) => {
      const rate = axisMax * ratio;
      return '<line x1="0%" x2="100%" y1="' + y(rate) + '" y2="' + y(rate) + '"/>';
    }).join('');
    const segments = rows.slice(1).map((row, index) => '<line class="vq43-history-segment" x1="' + x(index) + '%" x2="' + x(index+1) + '%" y1="' + y(rows[index].ngRate) + '" y2="' + y(row.ngRate) + '"/>').join('');
    const dots = rows.map((row, index) => {
      const total = Number(row.total || 0), ng = Number(row.ng || 0), rate = Number(row.ngRate || 0);
      const date = escapeHtml(row.date || '');
      const dateLabel = '<text class="date" x="' + x(index) + '%" y="' + (height-15) + '" text-anchor="middle">' + escapeHtml(String(row.date || '').slice(5)) + '</text>';
      return '<g class="vq43-history-point" data-vq-action="' + (mainCompact ? 'dashboard-day' : 'history-day') + '" data-vq-history-day="' + date + '" role="button" aria-label="' + date + ' 선택" aria-pressed="' + (mainCompact && state.dashboardDate === row.date) + '" tabindex="0"><title>' + date + ' · 전체 ' + numberText(total) + ' · NG ' + numberText(ng) + ' (' + rateText(rate) + ')</title><rect x="' + hitLeft(index) + '%" y="0" width="' + (hitRight(index) - hitLeft(index)) + '%" height="' + height + '" fill="' + (mainCompact && state.dashboardDate === row.date ? 'rgba(59,130,246,.12)' : 'transparent') + '" pointer-events="all"/><circle cx="' + x(index) + '%" cy="' + y(rate) + '" r="5"/><text class="rate" x="' + x(index) + '%" y="' + Math.max(14,y(rate)-10) + '" text-anchor="middle">' + rateText(rate) + '</text>' + dateLabel + '</g>';
    }).join('');
    const axis = [0,.25,.5,.75,1].map(ratio=>'<text x="54" y="'+(y(axisMax*ratio)+4)+'" text-anchor="end">'+Number((axisMax*ratio*100).toFixed(2))+'%</text>').join('');
    const arrows = `<button class="vq43-history-arrow prev" data-vq-action="history-chart-prev" data-chart-scope="${scope}" data-chart-step="5" aria-label="이전 5개 날짜" title="이전 5개 날짜" ${navStart===0?'disabled':''}>‹</button><button class="vq43-history-arrow next" data-vq-action="history-chart-next" data-chart-scope="${scope}" data-chart-step="5" aria-label="다음 5개 날짜" title="다음 5개 날짜" ${navStart+10>=navCount?'disabled':''}>›</button>`;
    return controls + '<div class="vq43-history-line-scroll vq43-history-ten-slots vq43-history-paged"><svg class="vq43-history-axis" width="60" height="220" aria-label="NG율 퍼센트 축">'+axis+'</svg><svg class="vq43-history-line" height="220" style="--history-width:100%;--history-min-width:0px">' + grid + segments + dots + '</svg>' + arrows + '</div>';

  }

  function historyRecordRowsLegacy(items) {
    if (!items?.length) return '<div class="vq43-history-empty">조건에 맞는 검사 이력이 없습니다.</div>';
    return `<div class="vq43-history-table"><div class="vq43-history-row head"><span>촬영/검사 시각</span><span>Cell ID</span><span>Position</span><span>결과</span><span>Tool Score</span><span>이미지</span></div>${items.map((item) => {
      const toolText = (item.tools || []).map((tool) => `<small class="${String(tool.result).toUpperCase()==='NG'?'ng':''}">${escapeHtml(tool.tool)} ${escapeHtml(tool.result || '-')} ${Number.isFinite(tool.score)?Number(tool.score).toFixed(4):'-'}</small>`).join('');
      const result = String(item.totalResult || '-').toUpperCase();
      return `<div class="vq43-history-row" data-vq-history-row="${item.imageId}"><span title="${escapeHtml(item.inspectedAtUtc || '')}">${escapeHtml(formatHistoryTimestamp(item.captureTimestamp || item.inspectedAtUtc))}</span><strong>${escapeHtml(item.cellId || '-')}</strong><span>${escapeHtml(item.position || '-')}</span><b class="${result==='NG'?'ng':'ok'}">${escapeHtml(result)}</b><span class="vq43-history-tools">${toolText || '-'}</span><button class="vq43-btn" data-vq-action="history-open-image" data-vq-history-image-id="${item.imageId}" ${item.fullPath || (item.tools || []).some((tool)=>tool.overlayPath)?'':'disabled'}>이미지</button></div>`;
    }).join('')}</div>`;
  }

  function formatHistoryTimestamp(value) {
    const text = String(value || '').trim();
    const match = text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
    return match ? `${match[1]} / ${match[2]}` : (text || '-');
  }

  function historyRecordRows(items) {
    if (!items?.length) return '<div class="vq43-history-empty">조건에 맞는 검사 이력이 없습니다.</div>';
    const head = '<div class="vq43-history-row head"><span>촬영/검사 시각</span><span>Cell ID</span><span>Position</span><span>Workspace</span><span>결과</span><span>Tool Score</span><span>이미지</span></div>';
    const rows = items.map((item) => {
      const toolText = (item.tools || []).map((tool) => '<small class="' + (String(tool.result).toUpperCase() === 'NG' ? 'ng' : '') + '">' + escapeHtml(tool.tool) + ' ' + escapeHtml(tool.result || '-') + ' ' + (Number.isFinite(tool.score) ? Number(tool.score).toFixed(4) : '-') + '</small>').join('');
      const result = String(item.totalResult || '-').toUpperCase();
      const workspace = [item.workspaceType, item.workspaceName].filter(Boolean).join(' · ') || '-';
      const imageEnabled = item.fullPath || (item.tools || []).some((tool) => tool.overlayPath);
      return '<div class="vq43-history-row" data-vq-history-row="' + item.imageId + '"><span title="' + escapeHtml(item.inspectedAtUtc || '') + '">' + escapeHtml(formatHistoryTimestamp(item.captureTimestamp || item.inspectedAtUtc)) + '</span><strong>' + escapeHtml(item.cellId || '-') + '</strong><span>' + escapeHtml(item.position || '-') + '</span><span class="vq43-history-workspace" title="' + escapeHtml(item.workspaceKey || workspace) + '">' + escapeHtml(workspace) + '</span><b class="' + (result === 'NG' ? 'ng' : 'ok') + '">' + escapeHtml(result) + '</b><span class="vq43-history-tools">' + (toolText || '-') + '</span><button class="vq43-btn" data-vq-action="history-open-image" data-vq-history-image-id="' + item.imageId + '" ' + (imageEnabled ? '' : 'disabled') + '>이미지</button></div>';
    }).join('');
    return '<div class="vq43-history-table">' + head + rows + '</div>';
  }

  function historyResultOptions(selected) {
    return '<option value="" ' + (!selected ? 'selected' : '') + '>전체</option><option value="NG" ' + (selected === 'NG' ? 'selected' : '') + '>NG</option><option value="OK" ' + (selected === 'OK' ? 'selected' : '') + '>OK</option>';
  }

  function renderHistory() {
    const data = state.historyData || { totalCount:0, ngCount:0, uniqueCellCount:0, daily:[], items:[], filterOptions:{} };
    const f = state.historyFilters;
    const options = data.filterOptions || {};
    const workspaceOptions = historyWorkspacesForType(options.workspaces, f.workspaceType);
    if (!state.historyLoading && f.workspaceKey && !workspaceOptions.some((item) => String(item?.value ?? item?.key ?? '') === f.workspaceKey)) f.workspaceKey = '';
    const totalPages = Math.max(1, Math.ceil(Number(data.totalCount || 0) / Number(f.pageSize || 50)));
    const page = Math.max(1, Math.min(Number(f.page || 1), totalPages));
    const status = state.historyLoading ? 'SQLite 이력 조회 중...' : (state.historyFileImport?.running
      ? '대용량 CSV 저장 중 · ' + numberText(state.historyFileImport.processed) + '행'
      : 'SQLite DB · ' + escapeHtml(data.databasePath || 'Local Agent 연결 후 확인'));
    const cellIds = parseHistoryCellIds(f.cellIds || []);
    const cellLabel = cellIds.length ? numberText(cellIds.length) + '개 Cell ID' : '여러 Cell ID 입력';
    const filter = '<section class="vq43-history-filter">'
      + '<label>시작일<input type="date" data-history-field="fromDate" value="' + escapeHtml(f.fromDate) + '"></label>'
      + '<label>종료일<input type="date" data-history-field="toDate" value="' + escapeHtml(f.toDate) + '"></label>'
      + '<label>Cell ID<button type="button" class="vq43-history-cell-button ' + (cellIds.length ? 'active' : '') + '" data-vq-action="history-cell-ids-open">' + cellLabel + '</button></label>'
      + '<label>Position<select data-history-field="position">' + historySelectOptions(options.positions, f.position) + '</select></label>'
      + '<label>Tool<select data-history-field="tool">' + historySelectOptions(options.tools, f.tool) + '</select></label>'
      + '<label>검사 모드<select data-history-field="workspaceType">' + historySelectOptions(options.workspaceTypes, f.workspaceType) + '</select></label>'
      + '<label>Workspace<select data-history-field="workspaceKey">' + historySelectOptions(workspaceOptions, f.workspaceKey) + '</select></label>'
      + '<label>Tool 결과<select data-history-field="toolResult">' + historyResultOptions(f.toolResult) + '</select></label>'
      + '<label>Position 결과<select data-history-field="totalResult">' + historyResultOptions(f.totalResult) + '</select></label>'
      + '</section>';
    const historyBusy = state.historyLoading || state.historyFileImport?.running;
    const top = '<div class="vq43-topline"><div><div class="vq43-eyebrow">Persistent Inspection History</div><h1 class="vq43-title">검사 이력 · 날짜별 NG율</h1><p class="vq43-subtitle">Cell ID를 최대 10,000개까지 한 번에 조회하고, DB에 저장된 Position·Tool·Workspace 조건으로 결과를 구분합니다. Simulation 통합 results CSV는 Position·Workspace·Tool 정보를 포함해 대용량 CSV 직접 저장에 그대로 사용할 수 있습니다.</p></div><div class="vq43-top-actions"><button class="vq43-btn vq43-btn-blue" data-vq-action="history-refresh" ' + (state.historyLoading ? 'disabled' : '') + '>' + (state.historyLoading ? '조회 중...' : '조회') + '</button><button class="vq43-btn vq43-btn-green" data-vq-action="history-import-file" ' + (state.historyFileImport?.running ? 'disabled' : '') + '>대용량 CSV 직접 저장</button><button class="vq43-btn vq43-btn-red" data-vq-action="history-delete-all" ' + (historyBusy ? 'disabled' : '') + '>DB 전체 삭제</button></div></div>';
    const kpis = '<section class="vq43-history-kpis"><div><span>검사 Cell·Position</span><strong>' + numberText(data.totalCount) + '</strong></div><div class="ng"><span>NG Cell·Position</span><strong>' + numberText(data.ngCount) + '</strong></div><div><span>고유 Cell·Position</span><strong>' + numberText(data.uniqueCellCount) + '</strong></div><div class="ng"><span>NG율</span><strong>' + rateText(data.totalCount ? data.ngCount / data.totalCount : 0) + '</strong></div></section>';
    const chart = '<section class="vq43-section vq43-history-chart"><div class="vq43-section-title"><div><h3>날짜별 NG율</h3><p>촬영 시각이 없으면 검사 시각을 사용합니다. 세로축은 최고 NG율에 3%p 여유를 더해 자동 확대되며, 각 점에 NG율을 직접 표시합니다.</p></div></div>' + chartPositionControls('history') + historyDateBars(data.daily) + '</section>';
    const records = '<section class="vq43-section vq43-history-records"><div class="vq43-section-title"><div><h3>Cell 이미지 탐색</h3><p>원본 FullPath와 검사 때 저장된 Green Tool Heatmap Overlay를 같은 Viewer에서 전환합니다.</p></div><span>' + numberText(data.totalCount) + '건 · ' + page + ' / ' + totalPages + ' 페이지</span></div>' + historyRecordRows(data.items) + '<div class="vq43-history-pagination"><button class="vq43-btn" data-vq-action="history-page" data-vq-history-page="' + (page-1) + '" ' + (page <= 1 ? 'disabled' : '') + '>이전</button><span>' + page + ' / ' + totalPages + '</span><button class="vq43-btn" data-vq-action="history-page" data-vq-history-page="' + (page+1) + '" ' + (page >= totalPages ? 'disabled' : '') + '>다음</button></div></section>';
    const cellDialog = state.historyCellDialogOpen
      ? '<div class="vq43-history-cell-modal"><div class="vq43-history-cell-card"><header><div><strong>Cell ID 다중 검색</strong><small>줄바꿈·쉼표·공백으로 구분 · 최대 10,000개</small></div><button data-vq-action="history-cell-ids-cancel">×</button></header><textarea id="vq43-history-cell-id-draft" placeholder="P163GG23M2100004&#10;P163GG23M2100005">' + escapeHtml(state.historyCellIdDraft) + '</textarea><footer><button class="vq43-btn" data-vq-action="history-cell-ids-clear">초기화</button><button class="vq43-btn vq43-btn-blue" data-vq-action="history-cell-ids-apply">적용</button></footer></div></div>'
      : '';
    $('#vq43-page').innerHTML = '<div class="vq43-content vq43-history-page">' + top + filter + '<p class="vq43-history-status">' + status + '</p>' + kpis + chart + records + '</div>' + cellDialog;
    if (!state.historyLoaded && !state.historyLoading && !state.historyAttempted) setTimeout(() => refreshHistory(false, false), 0);
  }

  async function refreshHistory(resetPage = false, notifyOnError = true) {
    if (state.historyLoading) { state.historyRefreshPending = true; return; }
    if (resetPage) state.historyFilters.page = 1;
    state.historyAttempted = true;
    state.historyLoading = true;
    if (state.page === 'history') renderHistory();
    try {
      const requestedFilters=JSON.parse(JSON.stringify({ ...state.historyFilters, sourceTypes:PERSISTED_HISTORY_SOURCE_TYPES }));
      const data = await agentFetch('/api/history/search', { method:'POST', timeout:30000, body:{...requestedFilters,positionDefinitions:positionDefinitions()} });
      if (!data.ok) throw new Error(data.error || 'SQLite 이력 조회 실패');
      state.historyData = data;
      state.historyAppliedFilters = requestedFilters;
      state.historyLoaded = true;
      state.historyLastError = '';
      const maxPage = Math.max(1, Math.ceil(Number(data.totalCount || 0) / Number(state.historyFilters.pageSize || 50)));
      state.historyFilters.page = Math.min(Math.max(1, Number(data.page || 1)), maxPage);
    } catch (error) {
      state.historyLastError = String(error.message || error);
      if (notifyOnError) showToast(`SQLite 이력 조회 실패: ${state.historyLastError}`, true);
    } finally {
      state.historyLoading = false;
      if (state.historyRefreshPending) { state.historyRefreshPending = false; refreshHistory(true); }
      if (state.page === 'history') { renderHistory(); bindPageControls(); }
      else if (state.page === 'main') { renderDashboard(); bindPageControls(); }
    }
  }

  function changeHistoryPage(page) {
    const total = Number(state.historyData?.totalCount || 0);
    const last = Math.max(1, Math.ceil(total / Number(state.historyFilters.pageSize || 50)));
    state.historyFilters.page = Math.max(1, Math.min(Number(page || 1), last));
    refreshHistory(false);
  }

  async function chooseHistoryCsvImport() {
    if (state.simulationAgent.status !== 'connected') return showToast('대용량 CSV 저장에는 실행 중인 Local Agent가 필요합니다.', true);
    try {
      const picked = await requestSimulationPicker('/api/pick/file', { fileType:'csv', initialPath:state.historyFileImport?.filePath || '' });
      if (!picked?.ok || !picked.path) return;
      const started = await agentFetch('/api/history/import-file/start', { method:'POST', timeout:10000, body:{ filePath:picked.path, mode:'csv-analysis', webVersion:VERSION, namingProfile:state.namingProfile, positionDefinitions:positionDefinitions() } });
      if (!started.ok) throw new Error(started.error || '대용량 CSV 저장 시작 실패');
      state.historyFileImport = started;
      if (state.page === 'history') renderHistory();
      pollHistoryFileImport(started.jobId);
    } catch (error) { showToast(`대용량 CSV 저장 실패: ${error.message || error}`, true); }
  }

  async function pollHistoryFileImport(jobId) {
    while (jobId) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      try {
        const status = await agentFetch('/api/history/import-file/status', { method:'POST', timeout:8000, body:{ jobId } });
        state.historyFileImport = status;
        if (state.page === 'history') renderHistory();
        if (!status.running) {
          if (status.ok && status.completed) {
            showToast(`대용량 CSV 저장 완료: ${numberText(status.processed)}행`);
            state.historyLoaded = false;
            if (state.page === 'history') refreshHistory(true);
          }
          else showToast(status.error || '대용량 CSV 저장이 중단되었습니다.', true);
          return;
        }
      } catch (error) { showToast(`대용량 CSV 상태 확인 실패: ${error.message || error}`, true); return; }
    }
  }

  async function deleteHistoryDatabase() {
    if (state.simulationAgent.status !== 'connected') return showToast('DB 삭제에는 실행 중인 Local Agent가 필요합니다.', true);
    if (state.historyFileImport?.running) return showToast('대용량 CSV 저장이 끝난 뒤 삭제하세요.', true);
    if (!window.confirm('SQLite 검사 이력을 모두 삭제할까요?\n\nSimulation 및 CSV에서 저장한 모든 검사·Tool 결과가 삭제되며 되돌릴 수 없습니다. 원본 이미지와 CSV 파일은 삭제하지 않습니다.')) return;
    try {
      const result = await agentFetch('/api/history/delete', { method:'POST', timeout:30000, body:{ confirm:'DELETE_ALL_HISTORY' } });
      if (!result.ok) throw new Error(result.error || 'SQLite 검사 이력 삭제 실패');
      state.historyData = null;
      state.historyLoaded = false;
      state.historyAttempted = false;
      showToast(`SQLite 검사 이력 ${numberText(result.deletedImages)}건을 삭제했습니다.`);
      await refreshHistory(true);
    } catch (error) { showToast(`SQLite 검사 이력 삭제 실패: ${error.message || error}`, true); }
  }

  function historyModalItem(item) {
    const images = [];
    const overlayImages = [];
    const storedSourcePath = String(item.fullPath || '').trim();
    const sourcePath = originalPathForViewer(storedSourcePath);
    if (sourcePath) images.push({ fullPath:sourcePath, relativePath:sourcePath, historyLookupPath:storedSourcePath, name:sourcePath.split(/[\\/]/).pop() || sourcePath, kind:'원본', viewKind:'source' });
    if (item.processedPath && String(item.processedPath).toLowerCase() !== String(item.fullPath || '').toLowerCase())
      images.push({ fullPath:item.processedPath, relativePath:item.processedPath, name:item.processedPath.split(/[\\/]/).pop() || item.processedPath, kind:'Crop', viewKind:'crop' });
    (item.tools || []).forEach((tool) => {
      if (!tool.overlayPath) return;
      overlayImages.push({ fullPath:tool.overlayPath, relativePath:tool.overlayPath, name:`${tool.tool} Heatmap Overlay`, kind:'Heatmap Overlay', toolName:tool.tool });
    });
    if (!images.length && !overlayImages.length) return null;
    const tools = Object.fromEntries((item.tools || []).map((tool) => [tool.tool, { tool:tool.tool, result:tool.result, representativeScore:tool.score }]));
    return { key:`history-${item.imageId}`, cellId:item.cellId || '-', position:item.position || '-', record:{ tools }, images, overlayImages, label:'SQLite History Image' };
  }

  function openHistoryImage(imageId) {
    state.toolNgViewer=null;
    const sequence = (state.historyData?.items || []).map(historyModalItem).filter(Boolean);
    const index = sequence.findIndex((item) => item.key === `history-${Number(imageId)}`);
    if (index < 0) return showToast('저장된 원본 또는 Overlay 이미지 경로가 없습니다.', true);
    startModalSession();
    state.modalMissKey = null;
    state.modalSequence = sequence;
    state.modalSequenceIndex = index;
    state.modalSequenceKind = '검사 이력';
    state.modalItem = sequence[index];
    state.modalIndex = 0;
    renderModal();
  }

export {
  applyHistoryCellIds,
  applyMainDashboardLayout,
  bindHistoryControls,
  changeHistoryChartWindow,
  changeHistoryPage,
  chooseHistoryCsvImport,
  clearHistoryCellIds,
  closeHistoryCellIdDialog,
  deleteHistoryDatabase,
  formatHistoryTimestamp,
  historyDateBars,
  historyNgAxisMax,
  openHistoryCellIdDialog,
  openHistoryImage,
  refreshHistory,
  renderHistory
};
