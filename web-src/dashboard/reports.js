import { state } from "../app/state.js";
import { analysisMissCount, analysisRecordCount, escapeHtml, numberText, rateText } from "../shared/format.js";
import { getThreshold } from "../analysis/values.js";
import { cellNgCounts, dashboardDateForRecord } from "./overview.js";
import { historyNgAxisMax } from "../history/browser.js";
import { showToast } from "../app/shell.js";
import { analysisApi } from "../analysis/jobs.js";
import { EXPECTED_AGENT_VERSION } from "../app/config.js";
  function reportDateText(date = new Date()) {
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function reportFileName(date = new Date()) {
    const pad = (value) => String(value).padStart(2, '0');
    return `VisionQC_Summary_Report_${date.getFullYear()}${pad(date.getMonth()+1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  }

  function buildSummaryReportHtml(model, generatedAt = new Date()) {
    const baseName = value => String(value || '').split(/[\\/]/).pop();
    const unique = values => [...new Set(values.filter(Boolean))];
    const positions = model.positionSummaries.filter(item=>item.total || item.actualNg);
    const palette = ['#2878b8','#11a095','#8664c0','#d79932'];
    const colorFor = position=>palette[Math.max(0,positions.findIndex(p=>p.position===position))%palette.length];
    const reportFiles=[];
    const metadata = positions.map(item=>{
      const input = state.resultInputs[item.position] || {};
      const sources = model.records.filter(record=>record.position===item.position).flatMap(record=>record.sourceRows || []);
      const sameRun = input.simulationRunId && input.simulationRunId === state.simulationProgress?.simulationRunId;
      const csv = input.resultCsv || (sameRun ? state.simulationProgress?.resultCsv : '');
      const files = csv ? [baseName(csv)] : unique([input.fileName,...sources.map(row=>row.sourceFileName)].filter(name=>name && /\.csv$/i.test(name)).map(baseName));
      const workspaces = unique((model.remote?(model.workspaces||[]).filter(row=>row.position===item.position):sources).map(row=>baseName(row.workspaceName || row.workspaceKey)));
      reportFiles.push(...files);
      return `<tr><td style="color:${colorFor(item.position)}">${escapeHtml(item.position)}</td><td>${workspaces.length ? workspaces.map(escapeHtml).join('<br>') : '기록 없음'}</td></tr>`;
    }).join('');
    const tableRows = positions.map(item=>`<tr><td>${escapeHtml(item.position)}</td><td>${numberText(item.total)}</td><td>${numberText(item.ng)}</td><td class="ng">${rateText(item.ngRate)}</td><td>${numberText(item.actualNg)}</td><td>${numberText(item.detected)}</td><td class="miss">${numberText(item.misses)}</td>${positions.some(p=>p.unmatched)?`<td>${numberText(item.unmatched)}</td>`:''}</tr>`).join('');
    const tools = `<table class="tool-table"><thead><tr><th>Position</th><th>Tool</th><th>Threshold</th><th>NG</th><th>구성 비율</th></tr></thead><tbody>${model.positionToolSummaries.filter(item=>positions.some(p=>p.position===item.position)).map((item,pi)=>item.tools.map((tool,ti)=>`<tr style="--accent:${colorFor(item.position)};background:${pi%2?'#fff':'#f3f7fc'}"><td>${ti===0?escapeHtml(item.position):''}</td><td>${escapeHtml(tool.tool)}</td><td class="threshold">${Number(tool.threshold ?? getThreshold(item.position,tool.tool)).toFixed(4)}</td><td>${numberText(tool.ng)}</td><td><div class="tool-ratio"><i><em style="width:${Math.min(100,tool.rate*100)}%"></em></i><b>${rateText(tool.rate)}</b></div></td></tr>`).join('')).join('')}</tbody></table>`;
    const days = new Map();
    model.records.forEach(record=>{const date=dashboardDateForRecord(record);if(!date)return;const day=days.get(date)||{date,records:[]};day.records.push(record);days.set(date,day);});
    const daily=model.remote?(model.dailyUnit==='cell'?(model.daily||[]):[]):[...days.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(day=>{const counts=cellNgCounts(day.records);return {date:day.date,...counts,ngRate:counts.ng/counts.total};});
    const max=historyNgAxisMax(daily),w=700,h=230,top=44,bottom=55,left=55,plot=630;
    const charts=[];
    for(let offset=0;offset<daily.length;offset+=20){
      const shown=daily.slice(offset,offset+20);
      const x=i=>left+plot/20*((20-shown.length)/2+i+.5),y=r=>top+(h-top-bottom)*(1-r/max);
      const grid=[0,.25,.5,.75,1].map(r=>`<line x1="${left}" x2="${w-10}" y1="${y(max*r)}" y2="${y(max*r)}" stroke="#d9e2ee"/><text x="${left-8}" y="${y(max*r)+5}" text-anchor="end">${Number((max*r*100).toFixed(2))}%</text>`).join('');
      const lines=shown.slice(1).map((d,i)=>`<line x1="${x(i)}" x2="${x(i+1)}" y1="${y(shown[i].ngRate)}" y2="${y(d.ngRate)}" stroke="#d9465d" stroke-width="2"/>`).join('');
      const points=shown.map((d,i)=>`<circle data-date="${escapeHtml(d.date)}" cx="${x(i)}" cy="${y(d.ngRate)}" r="4" fill="#d9465d"/><text x="${x(i)}" y="${Math.max(15,y(d.ngRate)-9-(i%2?18:0))}" text-anchor="middle">${(d.ngRate*100).toFixed(1)}%</text><text x="${x(i)}" y="${h-38}" transform="rotate(-45 ${x(i)} ${h-38})" text-anchor="end">${escapeHtml(d.date.slice(5))}</text>`).join('');
      charts.push(`<section class="chart"><h2><i>2</i>날짜별 NG율 <small>${escapeHtml(shown[0].date)} ~ ${escapeHtml(shown.at(-1).date)}</small></h2><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="날짜별 NG율">${grid}${lines}${points}</svg></section>`);
    }
    const chart=charts.join('');
    const positionBars = `<section class="position-bars"><h3>Position별 NG율</h3>${positions.map(p=>`<div class="bar-row" style="--accent:${colorFor(p.position)}"><b>${escapeHtml(p.position)}</b><i><em style="width:${p.ngRate/Math.max(.01,...positions.map(p=>p.ngRate))*100}%"></em></i><strong>${rateText(p.ngRate)}</strong></div>`).join('')}</section>`;
    let cursor=0;
    const stops=positions.map(p=>{const start=cursor;cursor+=analysisMissCount(model)?p.misses/analysisMissCount(model)*100:0;return `${colorFor(p.position)} ${start}% ${cursor}%`;}).join(',');
    const missMix=analysisMissCount(model)?`<section class="miss-mix"><h3>미검 구성 비율</h3><div class="donut" style="background:conic-gradient(${stops})"><span><b>${numberText(analysisMissCount(model))}</b><small>미검</small></span></div><div class="legend">${positions.filter(p=>p.misses).map(p=>`<div style="--accent:${colorFor(p.position)}"><i></i><span>${escapeHtml(p.position)}</span><b>${numberText(p.misses)}건 · ${rateText(p.misses/analysisMissCount(model))}</b></div>`).join('')}</div></section>`:'';
    const missLists=positions.map(p=>{const ids=unique(model.misses.filter(m=>m.position===p.position).map(m=>m.cellId));return ids.length?`<section class="miss-list" style="--accent:${colorFor(p.position)}"><h2>${escapeHtml(p.position)} <small>${ids.length}개</small><button class="copy" onclick="navigator.clipboard.writeText(this.parentElement.nextElementSibling.textContent).then(()=>this.textContent='복사 완료').catch(()=>this.textContent='목록을 선택해 복사해 주세요')">Cell ID 복사</button></h2><pre>${escapeHtml(ids.join('\n'))}</pre></section>`:'';}).join('');
    const dateRange=model.remote&&model.dateRange?.firstDate?`${model.dateRange.firstDate} ~ ${model.dateRange.lastDate}`:daily.length?`${daily[0].date} ~ ${daily.at(-1).date}`:'날짜 기록 없음';
    const header = `<header><div class="report-brand"><b>VisionQC</b><h1>검사 요약 리포트</h1></div><div class="metadata"><dl><dt>생성 시각</dt><dd>${reportDateText(generatedAt)}</dd><dt>결과 파일</dt><dd>${unique(reportFiles).map(escapeHtml).join('<br>') || '저장된 로그 확인 불가'}</dd><dt>분석 기간</dt><dd>${escapeHtml(dateRange)}</dd></dl><table><thead><tr><th>Position</th><th>워크스페이스</th></tr></thead><tbody>${metadata}</tbody></table></div></header>`;
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${reportFileName(generatedAt)}</title><style>
    @page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;background:#e8edf5;color:#21354d;font:14px/1.4 Arial,"Malgun Gothic",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}.report{width:186mm;margin:16px auto;background:#fff;box-shadow:0 3px 20px #0002}.content{padding:6mm}header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;border-bottom:2px solid #143d70;padding-bottom:10px;margin-bottom:10px}.report-brand{flex:0 0 40%;padding-top:6px}.report-brand>b{font-size:14px;color:#143d70}h1{font-size:27px;margin:14px 0;color:#143d70;white-space:nowrap}.metadata{flex:1;min-width:0;background:#f3f7fc;border:1px solid #d8e2ee;border-radius:9px;padding:8px;font-size:13px}.metadata dl{display:grid;grid-template-columns:72px minmax(0,1fr);gap:3px;margin:0 0 5px}.metadata dt{font-weight:bold;color:#64748b}.metadata dd{margin:0;overflow-wrap:anywhere}.metadata table{font-size:13px}.metadata th,.metadata td{text-align:left;padding:2px 2px}.metadata th:first-child{width:30%}.metadata td:first-child{font-weight:bold}h2{font-size:18px;margin:14px 0 8px;color:#143d70;display:flex;align-items:center;gap:9px}h2>i{font-size:14px;font-style:normal;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;width:25px;height:25px;background:#143d70;color:#fff}h3{font-size:16px;color:#143d70;margin:0 0 14px}small{font-size:12px;font-weight:400;color:#64748b}.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:12px 0}.kpis div{border:1px solid #d8e2ee;border-left:4px solid #143d70;border-radius:7px;padding:8px}.kpis span{display:block;font-size:14px;color:#64748b}.kpis b{display:block;font-size:28px;color:#143d70;margin-top:4px}.kpis .ng{border-left-color:#d74a61}.kpis .ng b{color:#d74a61}.kpis .miss{border-left-color:#d98721}.kpis .miss b{color:#d98721}table{width:100%;border-collapse:collapse;font-size:14px;table-layout:fixed}th,td{border-bottom:1px solid #d8e2ee;padding:5px 5px;text-align:center;overflow-wrap:anywhere}th{background:#143d70;color:#fff;font-weight:bold}td:first-child,th:first-child{text-align:left}.metadata th{background:transparent;color:#64748b}.metadata tr:last-child td{border:0}.results tbody tr:nth-child(odd){background:#f3f7fc}.ng{color:#d74a61}.miss{color:#d98721}.threshold{font-weight:bold;color:#143d70}.comparisons{display:grid;grid-template-columns:1.35fr 1fr;gap:14px;margin:12px 0}.comparisons.single{grid-template-columns:1fr}.position-bars,.miss-mix{border:1px solid #d8e2ee;border-radius:9px;padding:12px}.bar-row{display:grid;grid-template-columns:90px minmax(0,1fr) 68px;gap:10px;align-items:center;margin:12px 0;font-size:13px}.bar-row>i,.tool-ratio>i{height:12px;background:#edf3fa;border-radius:4px;overflow:hidden}.bar-row em,.tool-ratio em{display:block;height:100%;background:var(--accent);border-radius:4px}.bar-row strong{color:var(--accent);text-align:right}.donut{width:80px;height:80px;border-radius:50%;display:grid;place-items:center;margin:0 auto 12px}.donut>span{width:56px;height:56px;border-radius:50%;background:#fff;text-align:center;display:flex;flex-direction:column;justify-content:center}.donut b{font-size:24px;color:#143d70}.legend>div{display:flex;gap:7px;align-items:center;margin:3px 0;font-size:12px}.legend i{width:8px;height:8px;background:var(--accent);border-radius:2px}.legend b{margin-left:auto;color:var(--accent)}.chart svg{width:100%;display:block;font-size:14px;fill:#64748b;border:1px solid #d8e2ee;border-radius:9px;padding:6px}.chart,.comparisons,.kpis{break-inside:avoid}.details{break-before:page;padding-top:4px}.tool-table th:nth-child(1){width:17%}.tool-table th:nth-child(2){width:23%}.tool-table th:nth-child(3){width:16%}.tool-table th:nth-child(4){width:10%}.tool-table th:nth-child(5){width:34%}.tool-table td{padding-top:3px;padding-bottom:3px}.tool-table td:first-child{color:var(--accent);font-weight:bold}.tool-ratio{display:flex;align-items:center;gap:8px}.tool-ratio i{flex:1;min-width:0;height:10px}.tool-ratio b{width:64px;color:var(--accent);font-size:13px}.ratio-note{font-size:12px;color:#64748b;margin:9px 0}.miss-lists{display:grid;grid-template-columns:1fr 1fr;gap:10px}.miss-lists.long{display:block}.miss-list{border:1px solid #d8e2ee;border-radius:8px;overflow:hidden;margin-bottom:12px}.miss-list h2{font-size:15px;color:var(--accent);background:#f3f7fc;padding:9px 12px;margin:0}.miss-list pre{font:16px/1.7 Consolas,"Malgun Gothic",monospace;margin:0;padding:8px 12px;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}.actions{position:sticky;top:0;display:flex;justify-content:flex-end;gap:10px;padding:10px;background:#10213a}button{font:inherit;border:1px solid #6683a8;border-radius:7px;padding:7px 12px;cursor:pointer}.actions button{background:#214d81;color:#fff}.copy{margin-left:auto;font-size:11px;padding:4px 6px;background:#fff;color:#214d81}thead{display:table-header-group}tr{break-inside:avoid}@media print{body{background:#fff}.actions,.copy{display:none}.report{width:auto;margin:0;box-shadow:none}.content{padding:0}h2,h3{break-after:avoid}.miss-list{overflow:visible}.miss-lists:not(.long) .miss-list{break-inside:avoid}}
    </style></head><body><div class="actions"><button onclick="window.close()">닫기</button><button onclick="window.print()">PDF로 저장</button></div><main class="report"><div class="content">${header}<div class="kpis"><div><span>검사 Cell</span><b>${numberText(model.uniqueCellCount)}</b></div><div class="ng"><span>NG Cell</span><b>${numberText(model.ngCellCount)}</b></div><div class="ng"><span>Cell NG율</span><b>${rateText(model.ngCellRate)}</b></div><div class="miss"><span>미검 Cell·Position</span><b>${numberText(analysisMissCount(model))}</b></div></div><section class="position-results"><h2><i>1</i>Position별 검사 결과</h2><table class="results"><thead><tr><th>Position</th><th>검사</th><th>NG</th><th>NG율</th><th>실제 NG</th><th>검출</th><th>미검</th>${positions.some(p=>p.unmatched)?'<th>미매칭</th>':''}</tr></thead><tbody>${tableRows}</tbody></table><div class="comparisons ${analysisMissCount(model)?'':'single'}">${positionBars}${missMix}</div></section>${chart}<section class="details"><h2><i>3</i>Tool별 NG 구성 · 적용 Threshold</h2>${tools}<p class="ratio-note">구성 비율 = Tool NG / Position NG</p>${missLists?`<h2><i>4</i>미검 Cell ID</h2><div class="miss-lists ${analysisMissCount(model)>20?'long':''}">${missLists}</div>`:''}</section></div></main></body></html>`;
  }

  async function exportSummaryReport() {
    const model = state.page === 'main' ? state.dashboardModel || state.model : state.model;
    if (!model || !analysisRecordCount(model)) {
      showToast('리포트로 내보낼 분석 결과가 없습니다.', true);
      return;
    }
    const reportWindow = window.open('', '_blank', 'width=1280,height=900');
    if (!reportWindow) {
      showToast('리포트 창이 차단되었습니다. 브라우저 팝업 허용을 확인하십시오.', true);
      return;
    }
    const now = new Date();
    reportWindow.opener = null;
    let reportModel=model;
    if(model.remote){
      const remote=state.remoteAnalysis;
      reportWindow.document.body.textContent='에이전트에서 리포트 정보를 준비하고 있습니다…';
      try{
        const datePage=(await analysisApi('dates',{analysisId:remote.analysisId,allDates:true})).page;
        if(!datePage||datePage.rows.length!==Number(datePage.count))throw new Error(`전체 날짜 리포트를 위해 Agent ${EXPECTED_AGENT_VERSION}로 업데이트한 뒤 다시 생성하세요.`);
        const misses=[];
        // A summary PDF must not allocate millions of DOM nodes. Large ID lists stay in
        // the lossless streaming CSV export, with an explicit count in the report.
        if(analysisMissCount(model)<=5000){
          for(const position of model.positionSummaries.filter(p=>p.misses)){
            let afterDay='',afterCell='';
            do{
              const page=(await analysisApi('misses',{analysisId:remote.analysisId,date:state.dashboardDate,position:position.position,afterDay,afterCell,pageSize:500})).page;
              if(!page)throw new Error('미검 목록 갱신 중입니다. 다시 시도하세요.');
              misses.push(...page.records);if(!page.hasMore)break;
              if(page.nextDay===afterDay&&page.nextCell===afterCell)throw new Error('미검 목록 페이지가 진행되지 않습니다.');
              afterDay=page.nextDay;afterCell=page.nextCell;
            }while(true);
          }
          if(misses.length!==analysisMissCount(model))throw new Error('리포트 미검 수량이 변경되었습니다. 다시 생성하세요.');
        }
        if(state.remoteAnalysis!==remote)throw new Error('분석 결과가 교체되었습니다.');
        reportModel={...model,misses,daily:datePage.rows};
      }catch(error){reportWindow.document.body.textContent=`리포트 생성 실패: ${error.message}`;showToast(error.message,true);return;}
    }
    reportWindow.document.open();
    let reportHtml=buildSummaryReportHtml(reportModel, now);
    if(model.remote&&analysisMissCount(model)>5000)reportHtml=reportHtml.replace('</main>',`<section style="padding:24px"><h2>미검 Cell ID ${numberText(analysisMissCount(model))}건</h2><p>대용량 미검 목록은 대시보드의 ‘선택 Position 미검 CSV’에서 전체 건수를 저장할 수 있습니다. 이 요약 리포트의 검사·미검 수량과 비율은 전체 데이터를 기준으로 집계했습니다.</p></section></main>`);
    reportWindow.document.write(reportHtml);
    reportWindow.document.close();
    showToast('요약 리포트를 열었습니다. PDF로 저장 버튼을 누르십시오.');
  }

export { buildSummaryReportHtml, exportSummaryReport };
