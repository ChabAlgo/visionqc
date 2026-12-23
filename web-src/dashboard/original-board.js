import { metricHelp } from "../host/metric-help.js";
import { state } from "../app/state.js";
import { escapeHtml } from "../shared/format.js";
import { agentFetch } from "../platform/agent.js";
import { roiCorners } from "../simulation/runtime-log.js";
import { originalLogKey,originalGroups,originalStats,originalCompare,originalTruth,originalPolicy,originalAccept,originalSdk,originalCatalog,originalTool,originalLabels,originalKey,originalParseValue } from "./original-data.js";

const obEsc=value=>escapeHtml(String(value??''));
const obRate=(n,total)=>total?(100*n/total).toFixed(1)+'%':'산출 불가';
const obNum=value=>Number.isFinite(value)?String(Number(value.toFixed(6))):'—';
const obSource={current:'최근 Cognex',neurocle:'최근 Neurocle',history:'저장 이력',local:'현재 Web 입력'};
const obSettings={source:'',run:'',tool:'',selection:'',offset:0,position:'',verdict:'',search:''};
let obSerial=0;
let obRefresh=null;
const obPrefs=new Map();
function obOptions(items,selected) {
  return items.map(([id,label])=>`<option value="${obEsc(id)}" ${id===selected?'selected':''}>${obEsc(label)}</option>`).join('');
}
const obCountUnit='Red는 결함 영역, Blue는 특징, Green은 검사 View를 셉니다. 정상 분류도 포함되므로 NG 건수와 구분하세요. 같은 위치·Workspace의 Crop은 합산하며 값이 누락·유효하지 않거나 Workspace가 섞인 원본은 제외합니다.';
const obCardHelp={
  '조회 원본':'현재 검색 조건에 맞는 전체 원본 수입니다. 한 원본에서 나온 여러 Crop은 한 장으로 셉니다.',
  '최종 OK':'조회한 원본 중 최종 판정이 OK인 수입니다.',
  '최종 NG':'최종 NG 원본 수입니다. NG율은 NG 수를 OK와 NG의 합으로 나눕니다. 미판정은 제외합니다.',
  '미판정':'오류 또는 결과 누락 등으로 최종 OK·NG를 정하지 못한 원본 수입니다.',
  '실행 처리량':'실행 범위의 원본 수를 경과 시간(초)으로 나눈 값입니다.',
  '툴 NG':'현재 페이지에서 선택한 툴이 NG인 원본 수입니다.',
  '관측값이 있는 원본':'현재 페이지에서 count가 1 이상인 원본 수입니다. '+obCountUnit,
  '관측 합계':'현재 페이지에서 유효한 count를 모두 더한 값입니다. '+obCountUnit
};
function obCard(label,value,note='') {
  return `<div data-vq-tooltip="${obEsc(obCardHelp[label])}"><small>${obEsc(label)}</small><strong>${obEsc(value)}</strong><small>${obEsc(note)}</small></div>`;
}
function obLocal() {
  const rows=[];
  for(const input of Object.values(state.resultInputs||{})) for(const r of input.rows||[]) rows.push({
    seq:rows.length+1,path:r.fullPath,processed:r.processedPath,file:r.sourceFileName,position:r.position,cell:r.cellId,
    result:r.totalResult,workspace:r.workspaceName,tools:Object.entries(r.tools||{}).map(([name,t])=>({name,result:t.result,score:t.score}))
  });
  return rows;
}
function obName(g) {
  return String(g.path||g.parts[0].file||'경로 없음').split(/[\\/]/).pop();
}
function obField(g,entry,field) {
  if(field==='reason') return g.parts.map(p=>p.reason).filter(Boolean);
  if(field==='score') return originalTool(g,entry).scores;
  if(field==='verdict') return [originalTool(g,entry).result];
  if(!entry) return [];
  return originalSdk(g,entry.path,field,entry.kind);
}
function obFmt(values) {
  return values.map(v=>typeof v==='number'?obNum(v):typeof v==='string'?v:JSON.stringify(v)).join(' / ')||'—';
}
const obLabels={score:'판정 점수',verdict:'툴 판정',reason:'처리 결과',count:'관측 수',bestTag:'분류명','sdk.Score':'검사 점수','sdk.BestTag.Name':'분류명','sdk.BestTag.Score':'분류 점수','sdk.Tags.Score':'분류별 점수','sdk.Scores':'클래스별 점수','sdk.ROI':'검사 영역','sdk.Marking.Duration':'처리시간 (SDK)','sdk.Regions.Area':'결함 면적','sdk.Features.Position':'검출 위치'};
// Log keys identify a pipeline stage, not the SDK tool type.
function obMetricHelp(field,entry) {
  const help=metricHelp(field);
  return help && entry?.kind ? entry.kind+' 단계 · '+help : help;
}
function obFieldLabel(f) {return obLabels[f]||f.replace(/^sdk\./,'');}
function obFields(entry,mode) {
  const keys=entry?.metrics||[];
  const priority=['sdk.Score','sdk.BestTag.Name','sdk.BestTag.Score','bestTag','count','sdk.Features.Score'];
  return [...new Set([...priority.filter(k=>keys.includes(k)),...(entry?.base?['verdict','score']:[]),...(mode==='blue'||mode==='integrated'?['reason']:[]),...keys])];
}
function obChart(groups,entry,metric) {
  if(!metric) return '';
  const values=groups.map(g=>obField(g,entry,metric));
  const valid=values.filter(v=>v.length===1&&['string','number','boolean'].includes(typeof v[0])).map(v=>v[0]);
  if(!valid.length) return '<p>배열·좌표와 다중 결과는 원본별 상세에서 확인하세요. 임의로 평균을 내지 않습니다.</p>';
  const bins=new Map();
  const numeric=valid.every(Number.isFinite);
  const min=numeric?Math.min(...valid):0,max=numeric?Math.max(...valid):0;
  const bucket=numeric && new Set(valid).size>8 && max>min;
  const label=v=>{
    if(!bucket) return String(v);
    const step=(max-min)/6, n=Math.min(5,Math.floor((v-min)/step));
    return '['+obNum(min+n*step)+', '+obNum(min+(n+1)*step)+(n===5?']':')');
  };
  values.forEach((v,i)=>{
    if(v.length!==1||!['string','number','boolean'].includes(typeof v[0]))return;
    const k=label(v[0]);
    if(!bins.has(k))bins.set(k,[]);
    bins.get(k).push(i);
  });
  return `<small>원본당 단일값 ${valid.length} / ${groups.length}장 · 막대를 누르면 해당 원본만 표시</small><div class="ob-bars">`+
    [...bins.entries()].sort((a,b)=>numeric?values[a[1][0]][0]-values[b[1][0]][0]:b[1].length-a[1].length).map(([k,ids])=>
      `<button data-ids="${ids.join(',')}"><span>${obEsc(k)}</span><i style="width:${ids.length/valid.length*100}%"></i><b>${ids.length}장</b></button>`).join('')+'</div>';
}
function obLogStatus(g) {
  const statuses=[...new Set(g.parts.map(p=>p.log?.status||'기록 없음'))];
  return statuses.join(' / ');
}
function obDetail(g,entry,fields,host,canPreview) {
  const e=obEsc;
  const active=entry?.path;
  const toolRows=g.parts.flatMap(p=>(p.tools||[]).map(t=>[t.name,t.result,t.score,p.position]));
  const roi=entry?originalSdk(g,active,'sdk.ROI',entry.kind).flat():[];
  const metadata=g.parts.flatMap(p=>Object.entries(p.log?.values||{}).filter(([k])=>{const parsed=originalLogKey(k);return parsed&&(!active||parsed.id===entry.id);})
    .map(([k,v])=>[p.position,k,originalParseValue(v)]));
  const errors=g.parts.flatMap(p=>p.log?.errors||[]);
  host.innerHTML=`<header><b>원본 #${e(g.seq)} · ${e(g.result)}</b><small>기록 ${e(obLogStatus(g))}</small></header>
    <div class="ob-path">${e(g.path||obName(g))}</div>
    <small>Cell ID ${e(g.cell||'—')} · ${g.parts.length}개 처리 행 · ${e([...new Set(g.parts.map(p=>p.position))].join(', '))}</small>
    <div class="ob-preview"></div>
    <div class="ob-pairs">${fields.map(k=>`<div><span data-vq-tooltip="${e(obMetricHelp(k,entry))}">${e(obFieldLabel(k))}</span><b>${e(obFmt(obField(g,entry,k)).slice(0,220))}</b></div>`).join('')}</div>
    <h4>원본 판정 경로</h4>${toolRows.map(([name,result,score,pos])=>`<div class="ob-line"><span>${e(pos)} · ${e(name)}</span><b>${e(result)}　${obNum(score)}</b></div>`).join('')||'<small>판정 Tool 없음</small>'}
    ${errors.length?'<p role="alert">'+e(errors.map(x=>x.key+' '+x.code).join(' · '))+'</p>':''}
    <details><summary>원본 / Crop 경로와 SDK 값</summary><pre></pre></details>`;
  host.querySelector('pre').textContent=JSON.stringify({inputs:g.parts.map(p=>({position:p.position,crop:p.processed,reason:p.reason})),metadata,errors},null,2);
  const preview=host.querySelector('.ob-preview');
  if(!g.path||!canPreview){preview.textContent='원본 경로를 확인할 수 없거나 외부 입력입니다.';return;}
  preview.innerHTML='<button type="button">원본 보기'+(roi.length?' · 선택 Tool 검사 영역':'')+'</button><small>현재 경로 파일 · 검사 당시와 동일 여부 미확인</small>';
  preview.querySelector('button').onclick=async()=>{
    preview.textContent='원본 읽는 중…';
    try {
      const image=await agentFetch('/api/image/preview',{method:'POST',timeout:30000,body:{imagePath:g.path,maxDimension:1600}});
      if(!preview.isConnected)return;
      const {sourceWidth:w,sourceHeight:h}=image;
      if(!image.ok||!image.dataUrl?.startsWith('data:image/jpeg;base64,')||![w,h].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error(image.error||'원본 크기 확인 실패');
      const shapes=[];
      if(roi.length) for(const v of roi) {
        try { shapes.push('<polygon points="'+roiCorners(v).join(' ')+'" fill="#32d9ef1f" stroke="#32d9ef" vector-effect="non-scaling-stroke" stroke-width="2"/>'); } catch {}
      }
      preview.innerHTML=`<svg viewBox="0 0 ${w} ${h}" aria-label="원본"><image width="${w}" height="${h}"/>${shapes.join('')}</svg><small>현재 파일 · 원본 동일성 미확인 · View 경계 ${shapes.length}/${roi.length} · 마스크 제외</small>`;
      preview.querySelector('image').setAttribute('href',image.dataUrl);
    } catch(err){preview.textContent=err.message;}
  };
}
function obExplore(host,groups,run,describe,compare,analysis) {
  const s=obSettings,e=obEsc;
  const catalog=originalCatalog(analysis.local||groups);
  // An unqualified metric in a mixed log has no recoverable stage.
  const qualified=new Set(catalog.filter(x=>x.kind).map(x=>x.path));
  const stage=x=>x.kind||(qualified.has(x.path)?'단계 미지정':'');
  const live=run.status==='running';
  const chosen=catalog.find(x=>x.id===s.tool)||catalog[0];
  s.tool=chosen?.id||'';
  const fields=obFields(chosen,run.mode);
  const profile='visionqc.original.v1.'+JSON.stringify([run.mode,s.position,groups[0]?.parts[0]?.workspace,s.tool,fields]);
  let saved=obPrefs.get(profile);
  try { saved=saved||JSON.parse(localStorage.getItem(profile)||'null'); } catch {}
  let visible=Array.isArray(saved)?saved.filter(f=>fields.includes(f)):fields.slice(0,3);
  if(!visible.length)visible=fields.slice(0,3);
  const draw=()=>{
    const metric=visible[0];
    const stats=originalStats(groups);
    const toolStats=originalStats(groups.map(g=>originalTool(g,chosen)));
    const grouping=groups.map(g=>obField(g,chosen,'count'));
    const counts=grouping.filter(v=>v.length===1&&Number.isFinite(v[0])).map(v=>v[0]);
    const chart=metric?obChart(groups,chosen,metric):'';
    const ng=groups.filter(g=>g.parts.some(p=>p.log&& !['OK','NO_REGION','NOT_APPLICABLE','NOT_SELECTED'].includes(p.log.status))).length;
    host.innerHTML=`<div class="ob-scope">${e(describe)} · 기록 주의 ${ng}장</div>
      <div class="ob-grid"><aside><strong>Tool 선택</strong>
      ${catalog.map((x,i)=>`<button data-tool="${i}" aria-pressed="${x===chosen}" data-vq-tooltip="${e(x.path)}${stage(x)?' · '+e(stage(x)):''} 툴의 기록과 분포를 확인합니다. 원본의 최종 판정은 바뀌지 않습니다." style="padding-left:${10+Math.min(4,x.path.split('/').length-1)*12}px">${x.path.includes('/')?'↳ ':''}${e(x.path.split('/').pop())}${stage(x)?' · '+e(stage(x)):''}</button>`).join('')||'<small>검사 결과</small>'}
      </aside><section><header><b>${e(chosen?chosen.path+(stage(chosen)?' · '+stage(chosen):''):run.mode)}</b><small>${e(run.mode)} · ${stats.total}장</small></header>
      ${chosen&&!chosen.base?'<small>SDK 기록 전용 · 툴 판정 연결 근거가 없어 가상 판정은 제공하지 않습니다.</small>':''}
      <div class="ob-kpi">${chosen?.base?obCard('툴 NG',toolStats.ng+'장','유효 '+(toolStats.ng+toolStats.ok)+'장'):''}
      ${counts.length?obCard('관측값이 있는 원본',counts.filter(n=>n>0).length+'장','유효 '+counts.length+'장')+obCard('관측 합계',counts.reduce((a,b)=>a+b,0)+'개','원본 수와 별도'):''}</div>
      <details class="ob-fields"><summary>표시 항목 · ${visible.length}개 선택</summary><p>선택한 첫 항목으로 분포를 그립니다. ↑로 맨 앞으로 옮길 수 있습니다. 미기록 SDK 값은 다음 실행의 체인 설정에서 선택하세요.</p>
      <div>${fields.map((f,i)=>`<label data-vq-tooltip="${e(obMetricHelp(f,chosen))}"><input type="checkbox" data-field="${i}" ${visible.includes(f)?'checked':''}>${e(obFieldLabel(f))} <small>${e(f)}</small><button type="button" data-first="${i}" aria-label="${e(f)} 맨 앞으로">↑</button></label>`).join('')}</div>
      <button data-reset>추천 구성 복원</button><output></output></details>
      <h4>${e(obFieldLabel(metric||''))} 분포</h4>${chart}
      <div class="ob-line"><b>원본 목록</b><button data-all>분포 필터 해제</button></div><div class="ob-list"></div>
      </section><section class="ob-detail"></section></div>
      ${live?'<p>진행 중에는 잠정 집계만 표시합니다. 실행 종료 후 가상 판정·정답 대조·이력 비교를 사용할 수 있습니다.</p>':''}
      <details class="ob-analysis" ${live?'hidden':''}><summary>분석 · 가상 임계값 / 정답 대조 / 실행 비교</summary>
        <p>정답과 실행 비교는 필터 전체 기준 · 아래 분석은 원판정과 저장된 이력을 변경하지 않습니다.</p>
        ${chosen?.base?`<label>기존 NG 중 판정 점수가 다음 값 이상인 경우만 NG 유지 <input type="number" step="0.01" value="0.5" class="ob-cut"></label><output class="ob-what"></output><small>선택 툴 한정 · 점수 없는 NG는 미확정 · 체인 재추론 제외</small>`:''}
        <p>검수 정답 불러오기 · 헤더 없는 UTF-8, 한 줄에 원본 전체 경로,OK 또는 NG</p><input type="file" class="ob-truth" accept=".csv,.txt,.tsv"><output class="ob-matrix"></output>
        <p>저장 실행과 대조 · 동일 경로 기준, 파일 내용 변경 여부는 확인할 수 없습니다.</p><div class="ob-baseline"></div>
      </details>`;
    const find=q=>host.querySelector(q);
    function list(ids) {
      const box=find('.ob-list');
      box.innerHTML=ids.map(i=>`<button data-row="${i}" title="${e(groups[i].path)}"><b>#${e(groups[i].seq)}</b><span>${e(obName(groups[i]))}</span><span>${e(obFmt(obField(groups[i],chosen,metric)).slice(0,40))}</span><strong>${e(groups[i].result)}</strong></button>`).join('')||'일치 원본 없음';
      const select=i=>{
        const g=groups[i];
        if(!g)return;
        s.selection='#'+g.seq;
        for(const b of box.querySelectorAll('[data-row]'))b.setAttribute('aria-pressed',String(Number(b.dataset.row)===i));
        obDetail(g,chosen,visible,find('.ob-detail'),s.source!=='local'&&run.source==='simulation');
      };
      box.onclick=event=>{const b=event.target.closest('[data-row]');if(b)select(Number(b.dataset.row));};
      select(ids.find(i=>('#'+groups[i].seq)===s.selection)??ids[0]);
      const selected=box.querySelector('[aria-pressed=true]');
      if(selected)box.scrollTop=selected.offsetTop-box.offsetTop;
    }
    find('[data-all]').onclick=()=>list(groups.map((_,i)=>i));
    find('[data-all]').click();
    for(const b of host.querySelectorAll('[data-ids]'))b.onclick=()=>list(b.dataset.ids.split(',').map(Number));
    for(const b of host.querySelectorAll('[data-tool]'))b.onclick=()=>{
      s.tool=catalog[Number(b.dataset.tool)].id;
      obExplore(host,groups,run,describe,compare,analysis);
    };
    const save=()=>{
      obPrefs.set(profile,visible);
      let warning='';
      try {localStorage.setItem(profile,JSON.stringify(visible));}catch{warning='브라우저 저장 실패 · 이번 세션에만 적용';}
      draw();find('.ob-fields').open=true;find('.ob-fields output').textContent=warning;
    };
    for(const b of host.querySelectorAll('[data-field]'))b.onchange=()=>{
      const f=fields[Number(b.dataset.field)];
      if(!b.checked&&visible.length===1){b.checked=true;find('.ob-fields output').textContent='한 항목 이상 선택하세요.';return;}
      visible=b.checked?[...visible,f]:visible.filter(k=>k!==f);save();
    };
    for(const b of host.querySelectorAll('[data-first]'))b.onclick=()=>{
      const f=fields[Number(b.dataset.first)];visible=[f,...visible.filter(k=>k!==f)];save();
    };
    find('[data-reset]').onclick=()=>{visible=fields.slice(0,3);save();};
    if(live){ find('.ob-analysis').remove(); return; }
    const cut=find('.ob-cut');
    if(cut) {
      cut.oninput=()=>{
        const threshold=cut.valueAsNumber;
        const x=originalStats((analysis.local||groups).map(g=>({result:originalPolicy(g,chosen.name,threshold)})));
        find('.ob-what').textContent=Number.isFinite(threshold)?'가상 NG '+x.ng+'장 · OK '+x.ok+'장 · 미확정 '+x.unknown+'장':'숫자를 입력하세요.';
      };
      cut.oninput();
      if(analysis.full){
        const calculate=document.createElement('button');
        calculate.disabled=!analysis.stageKeys;
        calculate.textContent=analysis.stageKeys?'필터 전체에 가상 기준 적용':'전체 분석은 단계 구분을 지원하는 Agent가 필요합니다';
        cut.parentElement.after(calculate);
        const localInput=cut.oninput;
        cut.oninput=()=>{localInput();find('.ob-what').textContent='현재 페이지 · '+find('.ob-what').textContent;};
        cut.oninput();
        calculate.onclick=async()=>{
          const result=find('.ob-what'),value=cut.value;
          if(!Number.isFinite(cut.valueAsNumber))return;
          calculate.disabled=cut.disabled=true;
          try {
            const x=await analysis.fetch({tool:chosen.name,toolPath:chosen.path,toolKind:chosen.kind,cut:value});
            result.textContent='전체 '+x.total+'장 · 가상 NG '+x.ng+'장 · OK '+x.good+'장 · 미확정 '+x.unknown+'장';
          }catch(err){result.textContent=err.message;}
          finally{calculate.disabled=cut.disabled=false;}
        };
      }
    }
    let truthRequest=0;
    const matrix=find('.ob-matrix');
    find('.ob-truth').onchange=async event=>{
      const request=++truthRequest;
      const file=event.target.files[0];
      matrix.textContent=file?'정답 대조 중…':'';
      if(!file)return;
      try {
        if(file.size>16777216)throw Error('정답 파일은 16 MiB 이하로 선택하세요.');
        const labels=originalLabels(await file.text());
        if(request!==truthRequest)return;
        const x=!analysis.local?await analysis.fetch({labels:[...labels]}):originalTruth(analysis.local||groups,labels);
        if(request!==truthRequest)return;
        matrix.textContent='판정·정답 유효 '+(x.positive+x.negative)+'/'+(x.total??analysis.local?.length??groups.length)+'장 · 미검 '+x.miss+'/'+x.positive+' ('+obRate(x.miss,x.positive)+') · 과검 '+x.falsePositive+'/'+x.negative+' ('+obRate(x.falsePositive,x.negative)+') · 매칭 부분집합 기준';
      }catch(err){if(request===truthRequest)matrix.textContent=err.message;}
    };
    compare(find('.ob-baseline'),groups);
  };
  draw();
}
function mountOriginalBoard(page) {
  const s=obSettings,token=++obSerial;
  const mode=state.simulationMode;
  if(!s.source||s.lastMode!==mode) {
    s.lastMode=mode;
    s.source=mode==='neurocle'?'neurocle':'current';
    s.run='';
  }
  const host=document.createElement('section');
  host.className='ob-board';
  host.dataset.mode=mode;
  host.dataset.run=state.simulationProgress?.simulationRunId||'';
  page.prepend(host);
  host.innerHTML=`<header><div><small>VISIONQC　/　ORIGINALS</small><h2>원본 이미지 대시보드</h2></div><button data-reload>새로 고침</button></header>
    <div class="ob-controls"><select aria-label="결과 출처" data-source>${obOptions(Object.entries(obSource),s.source)}</select><select aria-label="실행" data-run></select>
    <select aria-label="Position" data-pos></select><select aria-label="최종 판정" data-verdict>${obOptions([['','모든 판정'],['NG','최종 NG'],['OK','최종 OK'],['UNKNOWN','미판정']],s.verdict)}</select>
    <input type="search" placeholder="원본 경로 검색 후 Enter" aria-label="원본 경로" value="${obEsc(s.search)}"></div>
    <output role="status"></output><div class="ob-stats ob-kpi"></div><div class="ob-page"></div><div class="ob-body"></div>`;
  const find=q=>host.querySelector(q),out=find('output'),body=find('.ob-body'),source=find('[data-source]'),runs=find('[data-run]'),pos=find('[data-pos]');
  const active=()=>host.isConnected&&token===obSerial;
  const query=async payload=>{
    const data=await agentFetch('/api/dashboard/originals',{method:'POST',timeout:25000,body:payload});
    if(!data?.ok)throw Error(data?.error||'원본 조회를 지원하는 Agent를 확인하세요.');
    return data;
  };
  const label=r=>[r.mode,r.started?.slice(0,19).replace('T',' ')+' UTC',r.status,r.id.slice(0,8)].join(' · ');
  let version=0,last=null;
  const reset=()=>{s.offset=0;s.position=s.search=s.verdict=s.selection=s.tool='';find('input').value='';find('[data-verdict]').value='';};
  const refresh=async (poll=false)=>{
    const revision=++version;
    const current=()=>active()&&revision===version;
    clearTimeout(obRefresh);
    if(!poll) {
      out.textContent='원본 조회 중…';body.replaceChildren();find('.ob-stats').replaceChildren();find('.ob-page').replaceChildren();
    }
    const local=s.source==='local';
    try {
      const localRows=local?obLocal():[];
      const list=local?[{id:'web',mode:localRows[0]?.workspace||'Web',status:'local'}]:(await query({source:s.source})).runs||[];
      if(!current())return;
      const run=list.find(x=>x.id===s.run)||list[0];
      runs.innerHTML=obOptions(list.map(r=>[r.id,local?'현재 Web 입력':label(r)]),run?.id);
      if(!run) {
        out.textContent='조회할 실행이 없습니다. 저장 이력 또는 현재 Web 입력을 선택하세요.';
        pos.replaceChildren();body.replaceChildren();find('.ob-stats').replaceChildren();find('.ob-page').replaceChildren();return;
      }
      if(s.run!==run.id){reset();last=null;s.run=run.id;}
      const filters={position:s.position,verdict:s.verdict,search:s.search};
      let data,groups,localMatches;
      if(local) {
        const all=originalGroups(localRows.filter(r=>!s.position||r.position===s.position));
        const matches=all.filter(g=>(!s.verdict||g.result===s.verdict)&&originalKey(g.path).includes(originalKey(s.search)));
        localMatches=matches;
        data={stats:originalStats(matches),scope:all.length,positions:[...new Set(localRows.map(r=>r.position))],run};
        groups=matches.slice(s.offset,s.offset+100);
      }else {
        data=await query({source:s.source,runId:run.id,offset:String(s.offset),...filters});
        if(!current())return;
        if(data.run?.id!==run.id)throw Error('실행이 교체되었습니다. 새로 고침하세요.');
        groups=originalGroups(data.rows);
      }
      const snapshot={attempt:token,revision,terminal:data.run.status!=='running'};
      if(poll&&!originalAccept(last,snapshot))return;
      last=snapshot;
      pos.innerHTML=obOptions([['','모든 위치'],...data.positions.filter(Boolean).map(p=>[p,p])],s.position);
      const stats=data.stats,judged=stats.ok+stats.ng,live=!snapshot.terminal;
      const seconds=((live?Date.now():Date.parse(data.run.ended))-Date.parse(data.run.started))/1000;
      out.textContent=[data.run.mode,live?'진행 중 · 잠정 집계':data.run.status==='completed'?'완료':data.run.status,'원본 입력별 집계 · 같은 위치·원본 경로의 Crop 통합','조회 '+new Date().toTimeString().slice(0,8)].join('　·　');
      find('.ob-stats').innerHTML=obCard('조회 원본',stats.total+'장','위치 범위 '+data.scope+'장')+
        obCard('최종 OK',stats.ok+'장')+obCard('최종 NG',stats.ng+'장','NG율 '+obRate(stats.ng,judged)+' · 유효 '+judged+'장')+
        obCard('미판정',stats.unknown+'장','오류·판정 없음 포함')+
        (seconds>0&&!s.position&&run.source==='simulation'?obCard('실행 처리량',(data.scope/seconds).toFixed(2)+'장/s','실행 경과 '+seconds.toFixed(1)+'초'):'');
      const describe=stats.total>100?'현재 페이지 '+(s.offset+1)+'–'+(s.offset+groups.length)+' / '+stats.total+'장':'조회 결과 전체 '+stats.total+'장';
      find('.ob-page').innerHTML=stats.total>100?`<button data-step="-100" ${!s.offset?'disabled':''}>이전 100장</button><button data-step="100" ${s.offset+100>=stats.total?'disabled':''}>다음 100장</button><small>상단은 전체 집계 · 툴 그래프는 현재 페이지 기준</small>`:'';
      for(const b of host.querySelectorAll('[data-step]'))b.onclick=()=>{s.offset+=Number(b.dataset.step);refresh();};
      const analysis={stageKeys:data.stageKeys===true,full:!local&&stats.total>100,local:localMatches,
        fetch:async extra=>{
          const response=await query({source:s.source,runId:run.id,...filters,...extra});
          if(!current()||response.runs)throw Error('실행이 변경됐습니다. 다시 열어 주세요.');
          return response;
        }};
      const compare=(target,currentGroups)=>{
        target.innerHTML='<button>비교할 저장 이력 선택</button>';
        target.querySelector('button').onclick=async()=>{
          try {
            const candidates=(await query({source:'history'})).runs.filter(x=>x.id!==run.id);
            if(!candidates.length)throw Error('비교할 다른 저장 이력이 없습니다.');
            target.innerHTML='<select aria-label="비교 이력">'+obOptions(candidates.map(r=>[r.id,label(r)]),'')+'</select><button>비교</button><output></output>';
            const response=target.querySelector('output');
            target.querySelector('button').onclick=async event=>{
              const btn=event.target;btn.disabled=true;
              const selected=target.querySelector('select');selected.disabled=true;
              try {
                let x;
                if(local){
                  const baseline=await query({source:'history',runId:selected.value,offset:'0',...filters,verdict:''});
                  if(baseline.stats.total>100)throw Error('Web 입력과 비교할 이력을 100장 이하로 좁혀 주세요.');
                  x=originalCompare(localMatches,originalGroups(baseline.rows));
                }else x=await analysis.fetch({compare:selected.value});
                response.textContent='전체 경로 기준 · 파일 동일성 미확인 · 중복 경로 매칭 제외 · 비교 이력 판정 필터 제외 · 공통 '+x.both+'장 · 판정 변화 '+x.changed+'장 · 미판정 포함 '+x.unknown+'장 · 현재만 '+x.onlyA+'장 · 비교만 '+x.onlyB+'장';
              } catch(err){response.textContent=err.message;}
              finally{btn.disabled=selected.disabled=false;}
            };
          }catch(err){target.textContent=err.message;}
        };
      };
      if(groups.length)obExplore(body,groups,data.run,describe,compare,analysis);
      else body.textContent=live?'아직 수집된 원본이 없습니다.':'해당 조건의 원본이 없습니다.';
      if(live&&s.source!=='history')obRefresh=setTimeout(()=>{if(current())refresh(true);},2500);
    }catch(err){
      if(current())out.textContent=(poll?'갱신 중단 · 이전 집계 유지 · ':'')+err.message+' · 저장 이력 또는 현재 Web 입력을 선택하세요.';
    }
  };
  source.onchange=()=>{s.source=source.value;s.run='';reset();refresh();};
  runs.onchange=()=>{s.run=runs.value;reset();refresh();};
  pos.onchange=()=>{s.position=pos.value;s.offset=0;refresh();};
  find('[data-verdict]').onchange=event=>{s.verdict=event.target.value;s.offset=0;refresh();};
  find('input').onkeydown=event=>{if(event.key==='Enter'){s.search=event.target.value.trim();s.offset=0;refresh();}};
  find('[data-reload]').onclick=()=>refresh();
  refresh();
}
export { mountOriginalBoard };
