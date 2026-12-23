// Image identity never uses Cell ID, processed Crop path, or a bare filename.
function originalKey(path) {
  return String(path || '').replaceAll('\\','/').replace(/[A-Z]/g,c=>c.toLowerCase());
}
function originalVerdict(values) {
  if (!values.length || values.some(x=>x!=='NG' && x!=='OK')) return 'UNKNOWN';
  return values.includes('NG')?'NG':'OK';
}
function originalDecode(row) {
  if (!row.payload) return row;
  try {
    const log=JSON.parse(row.payload);
    if (originalKey(log.sourcePath)!==originalKey(row.path) || !row.path || log.position!==row.position ||
        Number(log.ordinal)!==Number(row.seq) || !log.values || typeof log.values!=='object') throw Error();
    return {...row,payload:undefined,log};
  } catch { return {...row,payload:undefined,log:{status:'연결 불가',values:{}}}; }
}
function originalGroups(rows) {
  const groups=new Map();
  for (const raw of rows) {
    const row=originalDecode(raw);
    const path=originalKey(row.path);
    const key=path && row.processed && row.processed!==row.path ? JSON.stringify([row.position||'',path]) : {};
    if (!groups.has(key)) groups.set(key,{path:row.path,seq:row.seq,cell:row.cell,parts:[]});
    groups.get(key).parts.push(row);
  }
  const seen=new Set(),ambiguous=new Set();
  for(const g of groups.values()){
    const path=originalKey(g.path);
    if(seen.has(path))ambiguous.add(path);
    seen.add(path);
  }
  return Array.from(groups.values(),g=>({...g,ambiguous:ambiguous.has(originalKey(g.path)),result:originalVerdict(g.parts.map(p=>p.result))}));
}
function originalStats(groups) {
  const total=groups.length,ng=groups.filter(x=>x.result==='NG').length,ok=groups.filter(x=>x.result==='OK').length;
  return {total,ng,ok,unknown:total-ok-ng};
}
function originalCompare(a,b) {
  const index=items=>{
    const map=new Map();
    for(const g of items){
      const k=originalKey(g.path);
      if(/^(?:[a-z]:\/|\/)/.test(k))map.set(k,g.ambiguous||map.has(k)?null:g);
    }
    return map;
  };
  const left=index(a),right=index(b);
  let both=0,changed=0,unknown=0;
  for (const [key,g] of left) {
    if (!g||!right.get(key)) continue;
    const other=right.get(key);
    both++;
    if (g.result==='UNKNOWN'||other.result==='UNKNOWN') unknown++;
    else if (g.result!==other.result) changed++;
  }
  return {both,changed,onlyA:a.length-both,onlyB:b.length-both,unknown};
}
function originalTruth(groups,truth) {
  let falsePositive=0,miss=0,positive=0,negative=0;
  const seen=new Set(),duplicates=new Set();
  for(const g of groups){
    const key=originalKey(g.path);
    if(seen.has(key))duplicates.add(key);
    seen.add(key);
  }
  for (const g of groups) {
    if(g.ambiguous||duplicates.has(originalKey(g.path)))continue;
    const actual=g.path && truth.get(originalKey(g.path));
    if (g.result==='UNKNOWN') continue;
    if (actual==='OK') { negative++; if(g.result==='NG') falsePositive++; }
    if (actual==='NG') { positive++; if(g.result==='OK') miss++; }
  }
  return {falsePositive,miss,positive,negative};
}
function originalParseValue(v) {
  if (typeof v==='string' && (v.startsWith('[')||v.startsWith('{'))) {
    try {return JSON.parse(v);} catch {return v;}
  }
  return v;
}
// RuntimeLogField.Key = path | metric [ | kind ]. A malformed key cannot prove a binding.
function originalLogKey(key) {
  const parts=key.split('|');
  const [path,metric,kind='']=parts;
  if(parts.length<2||parts.length>3||path.split('/').some(x=>/^[\u0009-\u000D\u0020\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*$/.test(x))||
      (parts.length===3&&kind!=='green'&&kind!=='blue')||
      !/^(?:count|maxArea|representativeScore|maxScore|meanScore|bestTag|sdk\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)$/.test(metric))return null;
  return {path,metric,kind,id:kind?path+'|'+kind:path};
}
function originalSdk(group,path,metric,kind='') {
  const key=path+'|'+metric+(kind?'|'+kind:'');
  if(metric==='count'){
    const counts=group.parts.map(p=>p.log?.values?.[key]).map(v=>
      typeof v==='string'&&/^\d+$/.test(v)?Number(v):v);
    if(!counts.length||counts.some(n=>!Number.isSafeInteger(n)||n<0))return [];
    if(new Set(group.parts.map(p=>JSON.stringify([p.position,p.workspace]))).size!==1)return [];
    const sum=counts.reduce((a,b)=>a+b,0);
    return Number.isSafeInteger(sum)?[sum]:[];
  }
  return group.parts.flatMap(p=>{
    const v=p.log?.values?.[key];
    return v==null?[]:[originalParseValue(v)];
  });
}
function originalCatalog(groups) {
  const map=new Map(),rawNames=new Map(),scopes=new Map(),blocked=new Set();
  function observe(name,p){
    const scope=JSON.stringify([p.position,p.workspace]);
    if(scopes.has(name)&&scopes.get(name)!==scope)blocked.add(name);
    scopes.set(name,scope);
  }
  const byPart=new Map();
  let malformed=false;
  for(const g of groups)for(const p of g.parts){
    const ids=new Set();
    byPart.set(p,ids);
    if(p.log?.status==='연결 불가')malformed=true;
    for(const key of Object.keys(p.log?.values||{})){
      const parsed=originalLogKey(key);
      if(!parsed){malformed=true;continue;}
      const {path,metric,kind,id}=parsed,name=path.split('/').pop();
      ids.add(id);
      observe(name,p);
      if(!map.has(id))map.set(id,{id,path,kind,metrics:new Set(),base:false});
      map.get(id).metrics.add(metric);
      if(rawNames.has(name)&&rawNames.get(name)!==id)blocked.add(name);
      rawNames.set(name,id);
    }
  }
  // Keep SDK fields visible when a legacy name alone cannot identify their stage.
  if(!malformed)for(const g of groups)for(const p of g.parts){
    const seen=new Set();
    for(const t of p.tools||[]){
      observe(t.name,p);
      const id=rawNames.get(t.name);
      if(seen.has(t.name)||(id&&!byPart.get(p).has(id)))blocked.add(t.name);
      seen.add(t.name);
    }
  }
  if(!malformed)for(const g of groups)for(const p of g.parts)for(const t of p.tools||[]){
    if(blocked.has(t.name))continue;
    const id=rawNames.get(t.name)||t.name;
    if(!map.has(id))map.set(id,{id,path:t.name,kind:'',metrics:new Set(),base:false});
    const e=map.get(id);
    e.base=true;e.name=t.name;
  }
  return Array.from(map.values(),e=>({...e,metrics:[...e.metrics]}));
}
function originalTool(g,entry) {
  const tools=entry?.base?g.parts.flatMap(p=>(p.tools||[]).filter(t=>t.name===entry.name)):[];
  const complete=entry?.base && g.parts.every(p=>(p.tools||[]).some(t=>t.name===entry.name));
  return {result:complete?originalVerdict(tools.map(t=>t.result)):'UNKNOWN',scores:tools.map(t=>t.score).filter(Number.isFinite),tools};
}
// Same direction as legacy NG filtering. This is a tool-only preview, never a new chain verdict.
function originalPolicy(group,name,threshold) {
  const {tools,result}=originalTool(group,{base:true,name});
  if(result==='UNKNOWN')return result;
  return originalVerdict(tools.map(t=>t.result!=='NG'?t.result:!Number.isFinite(t.score)?'UNKNOWN':t.score>=threshold?'NG':'OK'));
}
function originalAccept(previous,next) {
  return !previous || next.attempt>previous.attempt ||
    (next.attempt===previous.attempt && next.revision>previous.revision && !previous.terminal);
}
function originalLabels(text) {
  const labels=new Map();
  for(const line of text.replace(/^\uFEFF/,'').split(/\r?\n/)) {
    if(!line.trim()) continue;
    const m=line.match(/^(.+)[,\t](OK|NG)$/i);
    if(!m) throw Error('정답은 한 줄에 전체 경로와 OK 또는 NG를 쉼표로 구분하세요.');
    const key=originalKey(m[1].replace(/^"|"$/g,''));
    if(!/^(?:[a-z]:\/|\/)/.test(key)||labels.has(key)) throw Error('전체 경로 누락 또는 정답 중복입니다.');
    labels.set(key,m[2].toUpperCase());
  }
  return labels;
}
export {originalLogKey,originalGroups,originalStats,originalCompare,originalTruth,originalPolicy,originalAccept,originalSdk,originalCatalog,originalTool,originalLabels,originalKey,originalParseValue};
