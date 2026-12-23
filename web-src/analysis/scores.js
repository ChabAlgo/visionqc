import { clampScore, mean, median } from "./values.js";
import { actualNgDetectedExclusion, exportAgentAnalysis, saveCsvFile } from "../export/files.js";
import { state } from "../app/state.js";
import { $, $$, analysisRecordCount, escapeHtml, numberText, positionNames, scoreText } from "../shared/format.js";
import { showToast } from "../app/shell.js";
import { csvCell } from "../shared/csv.js";
import { agentAnalysisOperation, analysisApi, waitAnalysisOperation } from "./jobs.js";
import { emptyPage, renderCurrentPage } from "../app/router.js";
import { showModalBoundary } from "../viewer/modal.js";
import { kpi } from "../dashboard/overview.js";
  function recordOtherToolNgScores(record, selectedTool) {
    const selected = String(selectedTool || '').toLowerCase();
    const highestByTool = new Map();
    (record?.sourceRows || []).forEach((sourceRow) => {
      Object.entries(sourceRow?.tools || {}).forEach(([tool, observation]) => {
        const score = observation?.score;
        if (String(tool).toLowerCase() === selected || observation?.result !== 'NG' || !Number.isFinite(score)) return;
        const prior = highestByTool.get(tool);
        if (!Number.isFinite(prior) || score > prior) highestByTool.set(tool, score);
      });
    });
    return Array.from(highestByTool.entries()).map(([tool, score]) => ({ tool, score }));
  }

  // 메인 화면과 Score 분석이 같은 실제 NG 최소 Score 규칙을 사용한다.
  function actualNgScoreCandidates(records, selectedTool, otherToolExclusionScore) {
    const threshold = clampScore(otherToolExclusionScore, 0.80);
    const eligible = [], excluded = [];
    (records || []).forEach((record) => {
      const excludedByOtherTool = actualNgDetectedExclusion({ otherToolNgScores:recordOtherToolNgScores(record, selectedTool) }, threshold);
      (record.sourceRows || []).forEach((row) => {
        const observation = row?.tools?.[selectedTool];
        if (observation?.result !== 'NG' || !Number.isFinite(observation.score)) return;
        (excludedByOtherTool ? excluded : eligible).push(observation.score);
      });
    });
    return { eligible, excluded, threshold };
  }

  function scorePoints(tool, scope, position, { excludeOtherToolNg = false, otherToolNgScoreThreshold = state.actualNgOtherToolExclusionScore } = {}) {
    const model = state.model;
    const points = [];
    model.records.forEach((record) => {
      if (position !== 'ALL' && record.position !== position) return;
      const hasActualImage = model.actualMap.has(record.key);
      if ((scope === 'ACTUAL_NG_TOOL_NG' || scope === 'ACTUAL_NG_TOOL_OK') && !hasActualImage) return;
      // Match the dashboard's final Cell·Position miss, including threshold-filtered NG observations.
      if (scope === 'ACTUAL_NG_TOOL_OK' && record.totalResult !== 'OK') return;
      record.sourceRows.forEach((row, index) => {
        const observation = row.tools[tool];
        if (!observation || !Number.isFinite(observation.score)) return;
        if (scope === 'TOOL_OK' && observation.result !== 'OK') return;
        if (scope === 'TOOL_NG' && observation.result !== 'NG') return;
        if (scope === 'ACTUAL_NG_TOOL_NG' && observation.result !== 'NG') return;
        const key = `${record.key}|${tool}|${index}`;
        const otherToolNgScores = recordOtherToolNgScores(record, tool);
        const point = { key, recordKey: record.key, sourceRowIndex:index, cellId: record.cellId, position: record.position, result: observation.result, score: observation.score, hasActualImage, hasCsvImage:!!row.fullPath, fullPath:row.fullPath || '', sourceFileName: row.sourceFileName || '', sourceRowNumber: row.sourceRowNumber || '', otherToolNgScores };
        if (excludeOtherToolNg && scope === 'ACTUAL_NG_TOOL_NG' && actualNgDetectedExclusion(point, clampScore(otherToolNgScoreThreshold, 0.80))) return;
        points.push(point);
      });
    });
    return points;
  }

  function analysisScorePointOptions(scope = state.analysisScope) {
    return scope === 'ACTUAL_NG_TOOL_NG'
      ? { excludeOtherToolNg:true, otherToolNgScoreThreshold:state.actualNgOtherToolExclusionScore }
      : {};
  }

  function actualNgMinimumScore(tool, position, otherToolExclusionScore) {
    const candidates = scorePoints(tool, 'ACTUAL_NG_TOOL_NG', position);
    const threshold = clampScore(otherToolExclusionScore, 0.80);
    const excluded = candidates.filter((point) => actualNgDetectedExclusion(point, threshold));
    const eligible = candidates.filter((point) => !actualNgDetectedExclusion(point, threshold));
    return {
      candidates,
      eligible,
      excluded,
      threshold,
      min:eligible.length ? Math.min(...eligible.map((point) => point.score)) : null
    };
  }

  function downloadScoreFilterCsv() {
    if(state.remoteAnalysis)return exportAgentAnalysis('score');
    const cutoffInput = $('#vq43-score-cutoff');
    state.analysisScoreCutoff = clampScore(cutoffInput?.value ?? state.analysisScoreCutoff, 0.80);
    const points = sortAnalysisScorePoints(scorePoints(state.analysisTool, state.analysisScope, state.analysisPosition, analysisScorePointOptions()));
    const filtered = points.filter((point) => state.analysisScoreCompare === 'LTE' ? point.score <= state.analysisScoreCutoff : point.score >= state.analysisScoreCutoff);
    if (!filtered.length) return showToast('조건에 맞는 Score 데이터가 없습니다.', true);
    const lines = [['Cell ID', 'Position', 'Tool', 'Result', 'Score', 'Condition', 'FullPath', 'Source_File', 'Source_Row'].map(csvCell).join(',')];
    const condition = `Score ${state.analysisScoreCompare === 'LTE' ? '<=' : '>='} ${state.analysisScoreCutoff.toFixed(2)}`;
    filtered.forEach((point) => lines.push([point.cellId, point.position, state.analysisTool, point.result, point.score.toFixed(4), condition, point.fullPath || '', point.sourceFileName, point.sourceRowNumber].map(csvCell).join(',')));
    const scopeLabel = state.analysisScope === 'TOOL_OK' ? 'TOOL_OK' : state.analysisScope === 'TOOL_NG' ? 'TOOL_NG' : state.analysisScope === 'ACTUAL_NG_TOOL_NG' ? 'ACTUAL_NG_DETECTED' : 'ACTUAL_NG_MISSED';
    saveCsvFile(`VisionQC_${state.analysisPosition}_${state.analysisTool}_${scopeLabel}_${state.analysisScoreCompare}_${state.analysisScoreCutoff.toFixed(2)}_${filtered.length}건.csv`, lines, `Score 조건 ${numberText(filtered.length)}건 CSV 저장 완료`);
  }

  function customDropdown(kind, label, value, options) {
    const selected = options.find((option) => option.value === value) || options[0];
    return `<div class="vq43-dropdown-field"><label>${escapeHtml(label)}</label><div class="vq43-dropdown" data-vq-dropdown="${kind}"><button type="button" class="vq43-dropdown-button" data-vq-dropdown-toggle="${escapeHtml(kind)}" title="${escapeHtml(label)} 선택" aria-haspopup="listbox" aria-expanded="false"><span>${escapeHtml(selected?.label || '')}</span><b aria-hidden="true">⌄</b></button><div class="vq43-dropdown-menu" role="listbox">${options.map((option) => `<button type="button" class="vq43-dropdown-option ${option.value === value ? 'selected' : ''}" data-value="${escapeHtml(option.value)}" role="option" aria-selected="${option.value === value}">${escapeHtml(option.label)}</button>`).join('')}</div></div></div>`;
  }

  function sortAnalysisScorePoints(points) {
    return [...(points || [])].sort((left, right) =>
      Number(left.score || 0) - Number(right.score || 0) ||
      String(left.position || '').localeCompare(String(right.position || '')) ||
      String(left.cellId || '').localeCompare(String(right.cellId || '')) ||
      Number(left.sourceRowNumber || 0) - Number(right.sourceRowNumber || 0) ||
      String(left.key || '').localeCompare(String(right.key || ''))
    );
  }

  function agentScoreRequest() {
    return {analysisId:state.remoteAnalysis.analysisId,tool:state.analysisTool,position:state.analysisPosition,scope:state.analysisScope,
      excludeOtherToolNg:state.analysisScope==='ACTUAL_NG_TOOL_NG',exclusionThreshold:state.actualNgOtherToolExclusionScore,pageSize:300};
  }

  function adoptAgentScorePage(page) {
    state.analysisPoints=(page.records || []).map(row=>({ ...row,key:`agent-score:${row.observationId}`,recordKey:`agent-score:${row.observationId}`,
      sourceRowIndex:0,hasCsvImage:!!row.fullPath,hasActualImage:!!row.hasActualImage,otherToolNgScores:[] }));
    state.analysisPointMap=new Map(state.analysisPoints.map(point=>[point.key,point]));
    state.model.recordMap=new Map();state.model.actualMap=new Map();
    state.analysisPoints.forEach(point=>{
      const source={...point,tools:{[state.analysisTool]:{tool:state.analysisTool,result:point.result,score:point.score,overlayPath:point.overlayPath}},totalResult:point.result};
      state.model.recordMap.set(point.recordKey,{key:point.recordKey,cellId:point.cellId,position:point.position,tools:source.tools,sourceRows:[source],totalResult:point.result});
    });
  }

  async function loadAgentScores() {
    const remote=state.remoteAnalysis;if(!remote||remote.scoresLoading||remote.refreshing)return;
    const request=agentScoreRequest(),key=JSON.stringify({...request,revision:remote.revision||0});
    remote.scoresLoading=true;remote.scoreError='';remote.scoreErrorKey='';
    try {
      await waitAnalysisOperation(await analysisApi('status',{analysisId:remote.analysisId}));
      const stats=(await agentAnalysisOperation('statistics',request)).result;
      let minimum={min:null,eligible:0,total:0};
      if(state.model.actualUniqueCount){
        const all=(await agentAnalysisOperation('statistics',{...request,scope:'ACTUAL_NG_TOOL_NG',excludeOtherToolNg:false})).result;
        const eligible=(await agentAnalysisOperation('statistics',{...request,scope:'ACTUAL_NG_TOOL_NG',excludeOtherToolNg:true})).result;
        minimum={min:eligible.total.min,eligible:eligible.total.count,total:all.total.count};
      }
      const response=await analysisApi('score-window',{...request,afterScore:-1,afterId:0});
      if(state.remoteAnalysis!==remote||JSON.stringify({...agentScoreRequest(),revision:remote.revision||0})!==key)return;
      remote.scores={key,requestKey:JSON.stringify(request),stats,minimum,page:response.page,offset:0};adoptAgentScorePage(response.page);
    } catch(error){if(state.remoteAnalysis===remote&&JSON.stringify({...agentScoreRequest(),revision:remote.revision||0})===key){remote.scoreError=error.message;remote.scoreErrorKey=key;showToast(`Score 조회 실패: ${error.message}`,true);}}
    finally {
      remote.scoresLoading=false;
      if(state.remoteAnalysis===remote&&state.page==='analysis'){
        renderCurrentPage();
      }
    }
  }

  async function changeAgentScorePage(direction) {
    const remote=state.remoteAnalysis,view=remote?.scores;if(!view||remote.scoresLoading)return;
    const key=JSON.stringify({...agentScoreRequest(),revision:remote.revision||0});if(view.key!==key)return;
    if(direction<0&&view.offset===0)return showModalBoundary(-1);
    if(direction>0&&!view.page.hasMore)return showModalBoundary(1);
    remote.scoresLoading=true;
    try {
      const previous=direction<0;
      const response=await analysisApi('score-window',{...agentScoreRequest(),previous,
        afterScore:previous?view.page.previousScore:view.page.nextScore,afterId:previous?view.page.previousId:view.page.nextId});
      if(state.remoteAnalysis!==remote||remote.scores!==view||JSON.stringify({...agentScoreRequest(),revision:remote.revision||0})!==key)return;
      view.offset=Math.max(0,view.offset+(previous?-response.page.records.length:view.page.records.length));
      view.page={...response.page,hasMore:previous?true:response.page.hasMore};adoptAgentScorePage(view.page);
      return true;
    }catch(error){showToast(error.message,true);}finally{remote.scoresLoading=false;if(state.remoteAnalysis===remote&&state.page==='analysis')renderCurrentPage();}
  }

  function renderAgentAnalysis() {
    const remote=state.remoteAnalysis,model=state.model;
    if((!analysisRecordCount(model)||!model.tools.length)&&!remote.needsRestore&&!remote.refreshing)return emptyPage('Score 분석 데이터가 없습니다','Tool 결과를 포함한 CSV를 입력하세요.');
    if(!model.tools.includes(state.analysisTool))state.analysisTool=model.tools[0];
    const scopes=[{value:'TOOL_OK',label:'선택 Tool의 OK Score'},{value:'TOOL_NG',label:'선택 Tool의 NG Score'},{value:'ACTUAL_NG_TOOL_NG',label:'NG Image를 NG로 검출한 Score'},{value:'ACTUAL_NG_TOOL_OK',label:'실제 미검 Cell의 Tool Score'}];
    const key=JSON.stringify({...agentScoreRequest(),revision:remote.revision||0});
    if(remote.scoreError&&remote.scoreErrorKey!==key){remote.scoreError='';remote.scoreErrorKey='';}
    const ready=remote.scores?.key===key;
    const cached=remote.scores?.requestKey===JSON.stringify(agentScoreRequest())?remote.scores:null;
    const view=ready?remote.scores:cached;
    const statusText=ready?'':remote.scoreError||'에이전트에서 최신 Score를 집계하고 있습니다.';
    const displayed=$('#vq43-page .vq43-analysis-page');
    // Keep the last complete frame during live refresh; never replace it with a different loading layout.
    if(!ready&&view&&!remote.scoreError&&displayed?.dataset.scoreKey===view.key){
      const status=$('#vq43-agent-score-status');if(status)status.textContent=statusText;
      if(!remote.scoreError)loadAgentScores();return;
    }
    const filters=`<div class="vq43-filter">${customDropdown('position','Position',state.analysisPosition,[{value:'ALL',label:'전체 Position'},...model.positionSummaries.map(p=>({value:p.position,label:p.position}))])}${customDropdown('tool','Tool',state.analysisTool,model.tools.map(tool=>({value:tool,label:tool})))}${customDropdown('scope','분석 범위',state.analysisScope,scopes)}</div>`;
    const total=view?.stats.total||{count:0},minimum=view?.minimum||{min:null,eligible:0,total:0};
    const scorePoints=view?state.analysisPoints:[];
    const scopeInfo = {
      TOOL_OK: { text: '실제 NG 이미지 경로와 관계없이 선택 Tool의 원본 OK 판정 Score만 표시합니다.', label: '선택 Tool의 OK Score', color: '초록: Tool OK Score' },
      TOOL_NG: { text: '실제 NG 이미지 경로와 관계없이 선택 Tool의 원본 NG 판정 Score만 표시합니다.', label: '선택 Tool의 NG Score', color: '빨강: Tool NG Score' },
      ACTUAL_NG_TOOL_NG: { text: `NG 이미지 폴더에 동일 Cell ID + Position 이미지가 있고, 선택 Tool이 NG로 판정한 Score만 표시합니다. 다른 Tool이 NG이고 ${state.actualNgOtherToolExclusionScore.toFixed(2)} 이상인 행은 모든 차트·KPI·CSV에서 제외합니다.`, label: 'NG Image를 NG로 검출한 Score', color: '빨강: 실제 NG 이미지 중 Tool NG Score' },
      ACTUAL_NG_TOOL_OK: { text: '동일 날짜 · Cell ID · Position의 실제 NG 이미지가 있고, Threshold 적용 후 최종 시뮬레이션 판정이 OK인 미검 Cell의 선택 Tool Score를 표시합니다. 점의 OK/NG는 원본 Tool 판정입니다.', label: '실제 미검 Cell의 Tool Score', color: '실제 미검 Cell · 색상은 원본 Tool 판정' }
    }[state.analysisScope];

    const summaryRow=label=>{const r=(view?.stats.byResult||[]).find(r=>r.result===label)||{count:0};return `<div class="vq43-table-row"><span class="tool ${label === 'NG' ? 'vq43-red' : 'vq43-green'}">${label}</span><span>${numberText(r.count)}</span><span class="vq43-mono">${scoreText(r.mean)}</span><span class="vq43-mono vq43-amber">${scoreText(r.min)}</span><span class="vq43-mono">${scoreText(r.max)}</span><span class="vq43-mono">${scoreText(r.median)}</span></div>`;};
    const weighted=(view?.stats.bins||[]).map(bin=>({score:(Number(bin.bin)+.5)/20,result:bin.result,weight:Number(bin.count)}));
    $('#vq43-page').innerHTML = `
      <div class="vq43-content vq43-analysis-page" data-score-key="${escapeHtml(view?.key||'')}"><div class="vq43-eyebrow" style="color:#a78bfa">Detailed Analysis</div><h1 class="vq43-title">Tool별 Score 분석</h1><p class="vq43-subtitle">Tool 판정 결과와 Score를 조건별로 분리하여 분석합니다.</p>
        <div class="vq43-analysis-upper-grid"><div class="vq43-analysis-left"><div class="vq43-filter">${customDropdown('position', 'Position', state.analysisPosition, [{ value: 'ALL', label: '전체 Position' }, ...model.positionSummaries.map(p=>p.position).map((position) => ({ value: position, label: position }))])}${customDropdown('tool', 'Tool', state.analysisTool, model.tools.map((tool) => ({ value: tool, label: tool })))}${customDropdown('scope', '분석 범위', state.analysisScope, [{ value: 'TOOL_OK', label: '선택 Tool의 OK Score' }, { value: 'TOOL_NG', label: '선택 Tool의 NG Score' }, { value: 'ACTUAL_NG_TOOL_NG', label: 'NG Image를 NG로 검출한 Score' }, { value: 'ACTUAL_NG_TOOL_OK', label: '실제 미검 Cell의 Tool Score' }])}</div><div class="vq43-note vq43-analysis-scope-note">${escapeHtml(scopeInfo.text)}<div id="vq43-agent-score-status" role="status" style="min-height:16px">${escapeHtml(statusText)}</div></div><div class="vq43-kpi-grid">${kpi('Score 데이터', view?numberText(total.count):'—', `OK ${numberText((view?.stats.byResult||[]).find(r=>r.result==='OK')?.count||0)} · NG ${numberText((view?.stats.byResult||[]).find(r=>r.result==='NG')?.count||0)}`)}${kpi('평균 Score', scoreText(total.mean), '그래프 파란 점선', 'blue')}${kpi('최소 Score', scoreText(total.min), '그래프 노란 강조', 'amber')}${kpi('최대 / 중앙값', scoreText(total.max), `Median ${scoreText(total.median)}`)}</div></div><div class="vq43-analysis-right"><div class="vq43-analysis-export"><div><strong>Score 조건 CSV 저장</strong><span>현재 Position · Tool · 분석 범위 안에서 Score 조건으로 필터합니다.</span></div><label>Score<input id="vq43-score-cutoff" type="number" inputmode="decimal" min="0.50" max="1.00" step="0.01" value="${state.analysisScoreCutoff.toFixed(2)}"></label>${customDropdown('compare', '조건', state.analysisScoreCompare, [{ value: 'GTE', label: '이상 (≥)' }, { value: 'LTE', label: '이하 (≤)' }])}<div class="vq4812-export-actions"><button class="vq43-btn vq43-btn-green" data-vq-action="download-score-filter" title="선택 Position·Tool·분석 범위·Score 조건으로 CSV 저장">CSV 저장</button><button class="vq43-btn" data-vq-action="copy-score-images" title="같은 Score 조건의 CSV와 원본 이미지 복사">이미지 복사</button></div></div><section class="vq43-actual-ng-minimum"><div><strong>실제 NG 검출 최소 Score</strong><p>선택 Tool이 실제 NG 이미지를 NG로 검출한 점수만 대상으로 계산합니다. 다른 Tool이 함께 NG이고 아래 기준 이상이면 그 행은 최소값 후보에서 제외합니다.</p></div><label>다른 Tool NG 제외 기준<input id="vq43-actual-ng-exclusion-score" type="number" inputmode="decimal" min="0.50" max="1.00" step="0.01" value="${state.actualNgOtherToolExclusionScore.toFixed(2)}"></label><div class="vq43-actual-ng-minimum-value"><span>조건 적용 최소</span><b>${scoreText(minimum.min)}</b><small>후보 ${numberText(minimum.eligible)} · 제외 ${numberText(minimum.total-minimum.eligible)} / 전체 ${numberText(minimum.total)}</small></div></section><div class="vq43-table vq43-summary-table"><div class="vq43-table-row head"><span>구분</span><span>개수</span><span>평균</span><span>최소</span><span>최대</span><span>중앙값</span></div>${summaryRow('OK')}${summaryRow('NG')}</div></div></div>
        <div class="vq43-chart-grid"><div class="vq43-chart-card"><div class="vq43-chart-head"><div><h3>Score 분포</h3><p>${escapeHtml(scopeInfo.color)}</p></div><span>▥</span></div><div class="vq43-chart-area">${total.count ? histogramSvg(weighted) : '<div class="vq43-chart-empty">해당 조건의 Score가 없습니다.</div>'}</div></div><div class="vq43-chart-card"><div class="vq43-chart-head"><div><h3>Cell별 Score</h3><p>낮은 Score부터 정렬 · 점 클릭 시 CSV FullPath 또는 실제 NG 이미지를 표시합니다.</p></div><button class="vq43-chart-expand-btn" type="button" data-vq-action="open-chart-modal" ${scorePoints.length ? '' : 'disabled'}>⛶ 확대 보기</button></div><div class="vq43-history-navigation"><span>${numberText((view?.offset||0)+(scorePoints.length?1:0))}–${numberText((view?.offset||0)+scorePoints.length)} / ${numberText(total.count)}</span><button class="vq43-btn" data-agent-score-page="-1" ${(view?.offset||0)===0?'disabled':''}>이전</button><button class="vq43-btn" data-agent-score-page="1" ${!view?.page.hasMore?'disabled':''}>다음</button></div><div class="vq43-chart-area vq43-analysis-scatter">${scorePoints.length ? scatterSvg(scorePoints,{interactive:true}) : '<div class="vq43-chart-empty">해당 조건의 Score가 없습니다.</div>'}</div></div></div>
      </div>`;
    if(!ready&&!remote.scoreError&&model.tools.length&&!remote.needsRestore)loadAgentScores();
    $$('[data-agent-score-page]').forEach(button=>button.onclick=()=>changeAgentScorePage(Number(button.dataset.agentScorePage)));
    if(remote.scoreError){const status=$('#vq43-agent-score-status');if(status){const button=document.createElement('button');button.className='vq43-btn';button.dataset.agentScoreRetry='';button.textContent='다시 조회';button.title='현재 Position·Tool·분석 범위를 유지하고 Score를 다시 조회합니다.';button.onclick=()=>{remote.scoreError='';remote.scoreErrorKey='';renderCurrentPage();};status.append(' ',button);}}
  }

  function renderAnalysis() {
    if(state.remoteAnalysis)return renderAgentAnalysis();
    const model = state.model;
    if (!analysisRecordCount(model) || !model.tools.length) return emptyPage('Score 분석 데이터가 없습니다', '설정에서 *_result 및 *_score 열이 포함된 Position 결과 파일을 입력하세요.');
    if (!model.tools.includes(state.analysisTool)) state.analysisTool = model.tools[0];
    const allowedScopes = ['TOOL_OK', 'TOOL_NG', 'ACTUAL_NG_TOOL_NG', 'ACTUAL_NG_TOOL_OK'];
    if (!allowedScopes.includes(state.analysisScope)) state.analysisScope = 'TOOL_NG';
    // 그래프와 이미지 뷰어가 같은 낮은 Score -> 높은 Score 순서를 공유해야 한다.
    const points = sortAnalysisScorePoints(scorePoints(state.analysisTool, state.analysisScope, state.analysisPosition, analysisScorePointOptions()));
    state.analysisPoints = points;
    state.analysisPointMap = new Map(points.map((point) => [point.key, point]));
    const values = points.map((point) => point.score);
    const avg = mean(values), min = values.length ? Math.min(...values) : null, max = values.length ? Math.max(...values) : null, med = median(values);
    const okValues = points.filter((point) => point.result === 'OK').map((point) => point.score);
    const ngValues = points.filter((point) => point.result === 'NG').map((point) => point.score);
    const actualNgMinimum = actualNgMinimumScore(state.analysisTool, state.analysisPosition, state.actualNgOtherToolExclusionScore);
    const scopeInfo = {
      TOOL_OK: { text: '실제 NG 이미지 경로와 관계없이 선택 Tool의 원본 OK 판정 Score만 표시합니다.', label: '선택 Tool의 OK Score', color: '초록: Tool OK Score' },
      TOOL_NG: { text: '실제 NG 이미지 경로와 관계없이 선택 Tool의 원본 NG 판정 Score만 표시합니다.', label: '선택 Tool의 NG Score', color: '빨강: Tool NG Score' },
      ACTUAL_NG_TOOL_NG: { text: `NG 이미지 폴더에 동일 Cell ID + Position 이미지가 있고, 선택 Tool이 NG로 판정한 Score만 표시합니다. 다른 Tool이 NG이고 ${state.actualNgOtherToolExclusionScore.toFixed(2)} 이상인 행은 모든 차트·KPI·CSV에서 제외합니다.`, label: 'NG Image를 NG로 검출한 Score', color: '빨강: 실제 NG 이미지 중 Tool NG Score' },
      ACTUAL_NG_TOOL_OK: { text: '동일 날짜 · Cell ID · Position의 실제 NG 이미지가 있고, Threshold 적용 후 최종 시뮬레이션 판정이 OK인 미검 Cell의 선택 Tool Score를 표시합니다. 점의 OK/NG는 원본 Tool 판정입니다.', label: '실제 미검 Cell의 Tool Score', color: '실제 미검 Cell · 색상은 원본 Tool 판정' }
    }[state.analysisScope];
    $('#vq43-page').innerHTML = `
      <div class="vq43-content vq43-analysis-page"><div class="vq43-eyebrow" style="color:#a78bfa">Detailed Analysis</div><h1 class="vq43-title">Tool별 Score 분석</h1><p class="vq43-subtitle">Tool 판정 결과와 Score를 조건별로 분리하여 분석합니다.</p>
        <div class="vq43-analysis-upper-grid"><div class="vq43-analysis-left"><div class="vq43-filter">${customDropdown('position', 'Position', state.analysisPosition, [{ value: 'ALL', label: '전체 Position' }, ...positionNames().map((position) => ({ value: position, label: position }))])}${customDropdown('tool', 'Tool', state.analysisTool, model.tools.map((tool) => ({ value: tool, label: tool })))}${customDropdown('scope', '분석 범위', state.analysisScope, [{ value: 'TOOL_OK', label: '선택 Tool의 OK Score' }, { value: 'TOOL_NG', label: '선택 Tool의 NG Score' }, { value: 'ACTUAL_NG_TOOL_NG', label: 'NG Image를 NG로 검출한 Score' }, { value: 'ACTUAL_NG_TOOL_OK', label: '실제 미검 Cell의 Tool Score' }])}</div><div class="vq43-note vq43-analysis-scope-note">${escapeHtml(scopeInfo.text)}</div><div class="vq43-kpi-grid">${kpi('Score 데이터', numberText(points.length), `OK ${okValues.length} · NG ${ngValues.length}`)}${kpi('평균 Score', scoreText(avg), '그래프 파란 점선', 'blue')}${kpi('최소 Score', scoreText(min), '그래프 노란 강조', 'amber')}${kpi('최대 / 중앙값', scoreText(max), `Median ${scoreText(med)}`)}</div></div><div class="vq43-analysis-right"><div class="vq43-analysis-export"><div><strong>Score 조건 CSV 저장</strong><span>현재 Position · Tool · 분석 범위 안에서 Score 조건으로 필터합니다.</span></div><label>Score<input id="vq43-score-cutoff" type="number" inputmode="decimal" min="0.50" max="1.00" step="0.01" value="${state.analysisScoreCutoff.toFixed(2)}"></label>${customDropdown('compare', '조건', state.analysisScoreCompare, [{ value: 'GTE', label: '이상 (≥)' }, { value: 'LTE', label: '이하 (≤)' }])}<div class="vq4812-export-actions"><button class="vq43-btn vq43-btn-green" data-vq-action="download-score-filter" title="선택 Position·Tool·분석 범위·Score 조건으로 CSV 저장">CSV 저장</button><button class="vq43-btn" data-vq-action="copy-score-images" title="같은 Score 조건의 CSV와 원본 이미지 복사">이미지 복사</button></div></div><section class="vq43-actual-ng-minimum"><div><strong>실제 NG 검출 최소 Score</strong><p>선택 Tool이 실제 NG 이미지를 NG로 검출한 점수만 대상으로 계산합니다. 다른 Tool이 함께 NG이고 아래 기준 이상이면 그 행은 최소값 후보에서 제외합니다.</p></div><label>다른 Tool NG 제외 기준<input id="vq43-actual-ng-exclusion-score" type="number" inputmode="decimal" min="0.50" max="1.00" step="0.01" value="${actualNgMinimum.threshold.toFixed(2)}"></label><div class="vq43-actual-ng-minimum-value"><span>조건 적용 최소</span><b>${scoreText(actualNgMinimum.min)}</b><small>후보 ${numberText(actualNgMinimum.eligible.length)} · 제외 ${numberText(actualNgMinimum.excluded.length)} / 전체 ${numberText(actualNgMinimum.candidates.length)}</small></div></section><div class="vq43-table vq43-summary-table"><div class="vq43-table-row head"><span>구분</span><span>개수</span><span>평균</span><span>최소</span><span>최대</span><span>중앙값</span></div>${scoreSummaryRow('OK', okValues)}${scoreSummaryRow('NG', ngValues)}</div></div></div>
        <div class="vq43-chart-grid"><div class="vq43-chart-card"><div class="vq43-chart-head"><div><h3>Score 분포</h3><p>${escapeHtml(scopeInfo.color)}</p></div><span>▥</span></div><div class="vq43-chart-area">${points.length ? histogramSvg(points) : '<div class="vq43-chart-empty">해당 조건의 Score가 없습니다.</div>'}</div></div><div class="vq43-chart-card"><div class="vq43-chart-head"><div><h3>Cell별 Score</h3><p>낮은 Score부터 정렬 · 점 클릭 시 CSV FullPath 또는 실제 NG 이미지를 표시합니다.</p></div><button class="vq43-chart-expand-btn" type="button" data-vq-action="open-chart-modal" ${points.length ? '' : 'disabled'}>⛶ 확대 보기</button></div><div class="vq43-chart-area vq43-analysis-scatter">${points.length ? scatterSvg(points,{interactive:true}) : '<div class="vq43-chart-empty">해당 조건의 Score가 없습니다.</div>'}</div></div></div>
      </div>`;
  }

  function scoreSummaryRow(label, values) {
    return `<div class="vq43-table-row"><span class="tool ${label === 'NG' ? 'vq43-red' : 'vq43-green'}">${label}</span><span>${values.length}</span><span class="vq43-mono">${scoreText(mean(values))}</span><span class="vq43-mono vq43-amber">${scoreText(values.length ? Math.min(...values) : null)}</span><span class="vq43-mono">${scoreText(values.length ? Math.max(...values) : null)}</span><span class="vq43-mono">${scoreText(median(values))}</span></div>`;
  }

  function histogramSvg(points) {
    const width = 900, height = 280, left = 54, right = 18, top = 24, bottom = 44;
    const minScore = 0.50, maxScore = 1.00, step = 0.05;
    const bucketCount = Math.round((maxScore - minScore) / step);
    const plotW = width - left - right, plotH = height - top - bottom;
    const buckets = Array.from({ length: bucketCount }, (_, i) => ({ start: minScore + i * step, end: minScore + (i + 1) * step, ok: 0, ng: 0 }));
    points.forEach((point) => {
      const clamped = Math.max(minScore, Math.min(maxScore, point.score));
      const index = Math.min(bucketCount - 1, Math.max(0, Math.floor((clamped - minScore) / step)));
      if (point.result === 'NG') buckets[index].ng += Number(point.weight ?? 1); else buckets[index].ok += Number(point.weight ?? 1);
    });
    const maxCount = Math.max(1, ...buckets.flatMap((bucket) => [bucket.ok, bucket.ng]));
    const groupW = plotW / bucketCount, barW = groupW * .31;
    const countGrid = [0,.25,.5,.75,1].map((ratio) => {
      const y = top + plotH * (1-ratio);
      return `<line x1="${left}" x2="${width-right}" y1="${y}" y2="${y}" stroke="#1e293b"/><text x="${left-9}" y="${y+4}" text-anchor="end" font-size="13" fill="#64748b">${Math.round(maxCount*ratio)}</text>`;
    }).join('');
    const bars = buckets.map((bucket, i) => {
      const center = left + groupW*i + groupW/2;
      const okH = plotH*bucket.ok/maxCount, ngH = plotH*bucket.ng/maxCount;
      return `<rect x="${center-barW-1}" y="${top+plotH-okH}" width="${barW}" height="${okH}" rx="2" fill="#10b981"><title>${bucket.start.toFixed(2)}~${bucket.end.toFixed(2)} OK ${bucket.ok}</title></rect><rect x="${center+1}" y="${top+plotH-ngH}" width="${barW}" height="${ngH}" rx="2" fill="#ef4444"><title>${bucket.start.toFixed(2)}~${bucket.end.toFixed(2)} NG ${bucket.ng}</title></rect><text x="${center}" y="${height-15}" text-anchor="middle" font-size="12" fill="#64748b">${bucket.start.toFixed(2)}</text>`;
    }).join('');
    return `<svg viewBox="0 0 ${width} ${height}">${countGrid}${bars}<line x1="${left}" x2="${width-right}" y1="${top+plotH}" y2="${top+plotH}" stroke="#475569"/><text x="${width-right}" y="${height-3}" text-anchor="end" font-size="12" fill="#64748b">Score (0.05 간격)</text></svg>`;
  }

  function scatterSvg(points, options = {}) {
    const sorted = sortAnalysisScorePoints(points), values = sorted.map((point) => point.score), avg = mean(values), min = values.length ? Math.min(...values) : null;
    const width=options.width || 900,height=options.height || 300,left=options.large?72:54,right=options.large?34:20,top=options.large?38:24,bottom=options.large?58:42,plotW=width-left-right,plotH=height-top-bottom;
    const minScore = 0.50, maxScore = 1.00, step = 0.05;
    const y = (score) => {
      const clamped = Math.max(minScore, Math.min(maxScore, score));
      return top + plotH * (1 - (clamped - minScore) / (maxScore - minScore));
    };
    const x = (index) => left+(sorted.length<=1?plotW/2:plotW*index/(sorted.length-1));
    const ticks = Array.from({ length: 11 }, (_, i) => minScore + i * step);
    const tickFont = options.large ? 17 : 12;
    const grid=ticks.map((value)=>`<line x1="${left}" x2="${width-right}" y1="${y(value)}" y2="${y(value)}" stroke="#1e293b"/><text x="${left-11}" y="${y(value)+5}" text-anchor="end" font-size="${tickFont}" fill="#7c8da8">${value.toFixed(2)}</text>`).join('');
    const lines=`${avg!==null?`<line x1="${left}" x2="${width-right}" y1="${y(avg)}" y2="${y(avg)}" stroke="#38bdf8" stroke-width="2" stroke-dasharray="6 5"/><text x="${width-right}" y="${y(avg)-8}" text-anchor="end" font-size="${options.large?18:13}" fill="#7dd3fc">AVG ${avg.toFixed(4)}</text>`:''}${min!==null?`<line x1="${left}" x2="${width-right}" y1="${y(min)}" y2="${y(min)}" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="3 4"/><text x="${left+5}" y="${y(min)-8}" font-size="${options.large?18:13}" fill="#fbbf24">MIN ${min.toFixed(4)}</text>`:''}`;
    const poly=sorted.length>1?`<polyline points="${sorted.map((point,i)=>`${x(i)},${y(point.score)}`).join(' ')}" fill="none" stroke="#334155" stroke-width="${options.large?1.5:1}"/>`:'';
    const dots=sorted.map((point,i)=>{
      const attrs = options.interactive ? ` class="vq43-scatter-point" data-vq-point-key="${escapeHtml(point.key)}" tabindex="0" role="button" aria-label="${escapeHtml(point.cellId)} ${escapeHtml(point.position)} Score ${point.score.toFixed(4)}"` : '';
      const radius = point.score===min ? (options.large?8:5) : (options.large?6:3.5);
      const imageStroke = point.hasActualImage ? '#a78bfa' : '#0f172a';
      return `<circle${attrs} cx="${x(i)}" cy="${y(point.score)}" r="${radius}" fill="${point.result==='NG'?'#ef4444':'#10b981'}" stroke="${point.score===min?'#fbbf24':imageStroke}" stroke-width="${point.score===min?3:(point.hasActualImage?2:1)}"><title>${escapeHtml(point.cellId)} · ${escapeHtml(point.position)} · ${point.result} · Score ${point.score.toFixed(4)}${point.hasActualImage?' · 이미지 있음':''}</title></circle>`;
    }).join('');
    return `<svg viewBox="0 0 ${width} ${height}" data-vq-scatter-svg="1">${grid}${lines}${poly}${dots}<text x="${left}" y="${height-(options.large?18:12)}" font-size="${options.large?17:13}" fill="#7c8da8">낮은 Score</text><text x="${width-right}" y="${height-(options.large?18:12)}" text-anchor="end" font-size="${options.large?17:13}" fill="#7c8da8">높은 Score</text></svg>`;
  }

export {
  actualNgScoreCandidates,
  agentScoreRequest,
  analysisScorePointOptions,
  changeAgentScorePage,
  downloadScoreFilterCsv,
  renderAnalysis,
  scatterSvg,
  scorePoints
};
