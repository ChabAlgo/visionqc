import { metricHelp } from "../host/metric-help.js";
import { agentFetch } from "../platform/agent.js";
import { escapeHtml } from "../shared/format.js";
  const runtimeMetrics = { count:'검출 수', maxArea:'최대 면적', representativeScore:'대표 점수', maxScore:'최고 점수', meanScore:'평균 점수', bestTag:'분류명' };
  function runtimeToolMetrics(tool) {
    if (/^(red|anomalydetection$)/i.test(tool.type)) return ['count','maxArea','representativeScore','maxScore','meanScore'];
    if (/^blue(read)?$/i.test(tool.type)) return ['count','maxScore','meanScore'];
    if (/^green/i.test(tool.type)) return ['bestTag','maxScore','meanScore'];
    return [];
  }
  const sdkFields = {
    "common": "ROI Pose Size RefPose ProcessingError HasMask Group InvalidMessage IsLabeled Bookmark Memo Marking.Duration Marking.DurationProcessOnly Marking.DurationPostProcess Marking.Processed Marking.Added Marking.ToolName Marking.ToolType Marking.HasSets Marking.HasProduct",
    "green": "BestTag.Score BestTag.Name BestTag.Color Tags.Name Tags.Score Tags.Color Threshold TagThresholds Exclusive Uncertainty OutlierScore",
    "blue": "Features.Score Features.Name Features.Id Features.Position Features.Angle Features.Size Features.IsSelected Features.Covers Matches.Score Matches.ModelName Matches.Pose Matches.Position Matches.Orientation Matches.Scale Matches.AspectRatio Matches.Shear Matches.FeatureString Matches.PrettifiedString Matches.Points Matches.Features Matches.IsSelected Matches.Covers OrientedFeatures ScaledFeatures AspectRatioFeatures ShowFeatureChiclets ShowRectangularFeatures",
    "red": "Score FilteredScore Scores FilteredScores RegionThresholds Deviation Uncertainty HasHeatMap ALEncoded Regions.Name Regions.Color Regions.Area Regions.Score Regions.Deviation Regions.Perimeter Regions.Compactness Regions.Coverage Regions.Width Regions.Height Regions.Center Regions.Outer Regions.Inners Regions.IsSelected Regions.Covers"
};
  function sdkMetrics(tool) {
    const family = /^green/i.test(tool.type)?'green':/^blue/i.test(tool.type)?'blue':'red';
    return runtimeToolMetrics(tool).length ? (sdkFields[family]+' '+sdkFields.common).split(' ').map(name=>'sdk.'+name) : [];
  }
  const sdkLabels = {
    ROI:'검사 영역 표시', Score:'검사 점수', 'Features.Score':'검출별 점수', 'BestTag.Score':'분류 점수', 'BestTag.Name':'View별 분류명',
    'Tags.Name':'전체 분류명', 'Tags.Score':'분류별 점수', Scores:'클래스별 점수', FilteredScores:'필터 후 클래스별 점수',
    FilteredScore:'필터 후 점수', RegionThresholds:'클래스별 임계값', Threshold:'임계값', TagThresholds:'분류별 임계값',
    'Regions.Score':'결함별 점수','Regions.Name':'결함별 이름','Regions.Area':'결함별 면적','Regions.Center':'결함별 중심',
    'Features.Position':'검출별 위치','Features.Name':'검출별 이름', Pose:'좌표 변환', Size:'검사 크기', ProcessingError:'처리 상태',
    'Marking.Duration':'처리 시간','Regions.Covers':'겹침 참조 수','Features.Covers':'겹침 참조 유무','Matches.Covers':'겹침 참조 유무','Matches.Features':'Feature ID 목록'
  };
  function sdkProfilePath(path, vpdl) {
    // Keep existing selections until the first VPDL edit. Never send raw fields to a Crop pipeline.
    return vpdl ? 'vpdl:'+path : path;
  }
  function sdkProfile(path, name, vpdl, read) {
    const target = sdkProfilePath(path,vpdl);
    const keys = read === runtimeReadProfile ? runtimeWorkspaceKeys(target) : [];
    const key = runtimeStoredKey(keys,runtimeProfileKey(target,name));
    const profile = read(key);
    return {key, profile:profile || (vpdl ? sdkProfile(path,name,false,read).profile : null)};
  }
  const runtimeProfilePrefix = 'visionqc.runtime.v1.';
  function runtimeProfileKey(path, stream) {
    return runtimeProfilePrefix + JSON.stringify([String(path).replaceAll('/','\\').toLowerCase(),stream]);
  }
  function itemKeyIsVpdl(key) {
    return JSON.parse(key.slice(runtimeProfilePrefix.length))[0].startsWith('vpdl:');
  }
  function runtimeReadProfile(key) {
    let text;
    try { text=localStorage.getItem(key); } catch { throw Object.assign(Error('기록 설정 저장소에 접근할 수 없습니다.'), {storageUnavailable:true}); }
    if (!text) return null;
    const profile = JSON.parse(text);
    if (!Array.isArray(profile?.fields) || profile.fields.some(f => !f?.path || !f.type || ![...runtimeToolMetrics(f),...sdkMetrics(f)].includes(f.metric))) throw Error('기록 설정을 다시 선택하세요.');
    return profile;
  }
  function runtimeWorkspaceKeys(path) {
    const prefix = runtimeProfileKey(path,'').slice(0,-3);
    try { return Object.keys(localStorage).filter(key => key.startsWith(prefix)); }
    catch { throw Object.assign(Error('기록 설정 저장소에 접근할 수 없습니다.'), {storageUnavailable:true}); }
  }
  function runtimeMatchingKeys(keys, key) {
    const [path, stream] = JSON.parse(key.slice(runtimeProfilePrefix.length));
    const target = stream.toUpperCase();
    return keys.filter(candidate => {
      if (!candidate.startsWith(runtimeProfilePrefix)) return false;
      let parts;
      try { parts = JSON.parse(candidate.slice(runtimeProfilePrefix.length)); } catch { return false; }
      return Array.isArray(parts) && parts.length === 2 && parts[0] === path &&
        typeof parts[1] === 'string' && parts[1].toUpperCase() === target;
    });
  }
  function runtimeStoredKey(keys, key) {
    const matches = runtimeMatchingKeys(keys, key);
    if (matches.length > 1) throw Error('대소문자만 다른 Stream 설정이 여러 개입니다. 초기화한 뒤 다시 선택하세요.');
    return matches[0] || key;
  }
  function runtimeLogPlan(request, form, read = runtimeReadProfile) {
    const plan = [];
    const kinds = request.mode === 'integrated' ? ['blue','green'] : [request.mode];
    for (const p of request.positions) for (const kind of kinds) {
      const info = form.positions[p.key]?.[kind+'WorkspaceInfo'];
      const workspacePath = p[kind+'WorkspacePath'];
      const explicit = p[kind+'StreamName']?.trim() || p.streamName?.trim();
      const requested = explicit || '기본값';
      const candidates = (info?.streams || []).filter(x => x.name.toUpperCase() === requested.toUpperCase());
      const stream = candidates.length === 1 ? candidates[0] : null;
      const name = stream?.name || requested;
      const vpdl = request.vpdlChain === true;
      const keys = read === runtimeReadProfile ? runtimeWorkspaceKeys(workspacePath).concat(vpdl?runtimeWorkspaceKeys(sdkProfilePath(workspacePath,true)):[]) : [];
      if (!stream && (keys.length || info?.streams?.some(x => read(runtimeProfileKey(workspacePath,x.name))?.fields.length)))
        throw Error(p.key+' · 기록 설정이 있는 Stream을 직접 선택하세요.');
      const {profile} = sdkProfile(workspacePath,name,vpdl,read);
      if (!profile?.fields.length) continue;
      if (!info?.ok || !info.fingerprint || info.fingerprint !== profile.fingerprint || !stream || info.warnings?.length)
        throw Error(p.key+' · Workspace 변경 또는 읽기 경고가 있습니다. 기록 항목을 다시 확인하세요.');
      for (const field of profile.fields) {
        const matches = stream.tools.filter(t => t.path === field.path);
        if (matches.length !== 1 || matches[0].type !== field.type || ![...runtimeToolMetrics(matches[0]),...(vpdl?sdkMetrics(matches[0]):[])].includes(field.metric)
          || stream.tools.filter(t => String(t.name).toLowerCase() === String(matches[0].name).toLowerCase()).length !== 1)
          throw Error('기록할 툴을 고유하게 확인할 수 없습니다. '+field.path);
      }
      plan.push({position:p.key, kind,workspacePath,stream:name,fields:profile.fields,fingerprint:info.fingerprint});
    }
    return plan;
  }
  function runtimeDesigner(item, stream) {
    let key = runtimeProfileKey(sdkProfilePath(item.path,item.vpdlChain),stream.name);
    let profile;
    try {
      ({key, profile} = sdkProfile(item.path,stream.name,item.vpdlChain,runtimeReadProfile));
    } catch { return '<div data-rl-key="'+escapeHtml(key)+'"><p>기록 설정을 읽지 못했습니다. 초기화한 뒤 화면을 다시 여세요.</p><button type="button" data-rl-clear>선택 초기화</button><output></output></div>'; }
    const stamp = item.info.fingerprint;
    const stale = profile?.fields.length > 0 && stamp !== profile.fingerprint;
    const esc = escapeHtml;
    const tools = stream.tools || [];
    const paths = new Set(tools.map(t=>t.path));
    if (paths.size !== tools.length || tools.some(t=>!t.path || (t.parentPath && (!paths.has(t.parentPath) || !t.path.startsWith(t.parentPath+'/')))))
      return '<p role="alert">체인 경로가 중복되거나 상위 Tool을 찾을 수 없습니다.</p>';
    const renderNode = t => {
      const fields = stamp && !item.info.warnings?.length ? runtimeToolMetrics(t) : [];
      const green = /^green/i.test(t.type), blue = /^blue/i.test(t.type);
      const score = green ? 'BestTag.Score' : blue ? 'Features[].Score' : 'Regions[].Score';
      const api = {count:blue?'Features.Count':'Regions.Count',maxArea:'max(Regions[].Area)',representativeScore:'Region.Score @ max Area',
        maxScore:'max('+score+')',meanScore:'avg('+score+')',bestTag:'BestTag.Name'};
      const option = metric => {
        const checked = !stale && profile?.fields.some(f => f.path === t.path && f.type === t.type && f.metric === metric);
        const name = metric.slice(4);
        const label = item.vpdlChain && metric==='bestTag' ? '최고 점수 분류명' : runtimeMetrics[metric] || sdkLabels[name] || name.split('.').pop();
        const prop = api[metric] || (name==='ROI'?'Pose + Size':name.replace(/^(Tags|Regions|Matches|Features)\./,'$1[].'));
        return '<label data-vq-tooltip="'+esc(metricHelp(metric,t.type))+'"><input type="checkbox" data-rl-field="'+esc(JSON.stringify({path:t.path,type:t.type,metric}))+'" '+(checked?'checked':'')+'> '+esc(label)+'<code>'+esc(prop)+'</code></label>';
      };
      const raw = item.vpdlChain && fields.length ? sdkMetrics(t) : [];
      const primary = green ? ['sdk.BestTag.Name','sdk.BestTag.Score','sdk.ROI'] : ['count',blue?'sdk.Features.Score':'sdk.Score','sdk.ROI'];
      const options = (raw.length ? primary : fields).map(option).join('');
      const group = (title, list) => '<details><summary>'+title+' · '+list.length+'</summary><div>'+list.map(option).join('')+'</div></details>';
      const extra = raw.length ? group('SDK 상세 결과',raw.filter(x=>!primary.includes(x)))+group('요약 통계',fields.filter(x=>!primary.includes(x))) : '';
      const children = tools.filter(child => child.parentPath === t.path && t.path);
      return `<li><section class="vq-node ${green?'green':blue?'blue':'red'}"><header><b>${esc(t.name || t.path)}</b><small>${esc(t.type)} · ${green?'IGreenView':blue?'IBlueView':'IRedView'}</small></header>
        <div>${options || '기록할 수 있는 필드가 없습니다.'}</div>${extra}</section>${children.length?'<ul>'+children.map(renderNode).join('')+'</ul>':''}</li>`;
    };
    const problem = item.info.warnings?.join(' · ') || (!stamp && 'Workspace 식별 정보가 없습니다.');
    if (problem) return '<p role="alert">'+esc(problem)+' · Agent 업데이트 및 Runtime File Load가 필요합니다.</p>';
    return `<details open class="vq-rl vq-vpdl" data-rl-key="${esc(key)}" data-rl-stamp="${esc(stamp)}"><summary>체인 · 결과 기록 설정 · ${tools.length} Tools</summary>
      <p>${item.vpdlChain?'Input부터 연결된 모든 분기를 실행합니다. Green·Red는 판정에 사용합니다.':'현재 모드의 검사 설정에 따라 실행합니다.'} 체크한 결과만 기본 열에 추가하며 같은 Workspace와 Stream에 자동 저장됩니다.</p>
      ${stale?'<p role="alert">모델이 변경되었습니다. 기록 항목을 다시 선택하세요.</p>':''}
      ${item.vpdlChain?'<p>원본 한 장당 한 행 · 여러 View나 검출은 SDK 순서대로 배열에 기록합니다. Red 검사 점수는 결함 수가 0이어도 있습니다. 요약 통계는 선택 사항입니다. 이미지·히트맵과 객체 자체는 제외합니다.</p><button type="button" class="vq43-btn" data-rl-roi>모든 Tool 검사 영역 선택</button>':''}
      <strong>Input</strong><ul>${tools.filter(t=>!t.parentPath).map(renderNode).join('')}</ul>
      <button type="button" class="vq43-btn" data-rl-clear>선택 초기화</button> <output aria-live="polite">선택 ${stale?0:profile?.fields.length || 0}개</output></details>`;
  }
  function bindRuntimeDesigner(page) {
    if (page.dataset.rlBound) return;
    page.dataset.rlBound = '1';
    function save(event) {
      const panel = event.target.closest('[data-rl-key]');
      if (event.type==='click' && panel && event.target.matches('[data-rl-roi]')) {
        for (const el of panel.querySelectorAll('[data-rl-field]')) if (!el.checked && JSON.parse(el.dataset.rlField).metric==='sdk.ROI') el.click();
        return;
      }
      if (!panel || !event.target.matches('[data-rl-field],[data-rl-clear]')) return;
      const clear = event.target.hasAttribute('data-rl-clear');
      if (clear !== (event.type === 'click')) return;
      const fields = clear ? [] : Array.from(panel.querySelectorAll('[data-rl-field]:checked'), el => JSON.parse(el.dataset.rlField));
      const key = panel.dataset.rlKey;
      try {
        if (clear && itemKeyIsVpdl(key)) {
          for (const candidate of runtimeMatchingKeys(Object.keys(localStorage),key)) if (candidate!==key) localStorage.removeItem(candidate);
        }
        if (fields.length || itemKeyIsVpdl(key)) localStorage.setItem(key,JSON.stringify({fields,fingerprint:panel.dataset.rlStamp}));
        else if (clear) {
          const matching = runtimeMatchingKeys(Object.keys(localStorage),key);
          for (const candidate of matching) localStorage.removeItem(candidate);
        } else localStorage.removeItem(key);
      } catch { if (!clear) event.target.checked = !event.target.checked; panel.querySelector('output').textContent=clear?'초기화 실패 · 설정을 다시 확인하세요':'설정 저장 실패 · 기존 설정 유지'; return; }
      for (const other of page.querySelectorAll('[data-rl-key]')) if (other.dataset.rlKey === key) {
        for (const el of other.querySelectorAll('[data-rl-field]')) el.checked=fields.some(f => JSON.stringify(f) === el.dataset.rlField);
        other.querySelector('output').textContent=fields.length?'선택 '+fields.length+'개 · 자동 저장됨':'추가 기록 꺼짐';
      }
    }
    page.addEventListener('change',save);
    page.addEventListener('click',save);
  }
  function runtimeMonitorText(s, agent) {
    if (agent.status !== 'connected' || agent.vpdlAvailable === false) return '상태 확인 불가';
    const rate = Number(s.imagesPerSecond || 0);
    const memory = s.managedBytes ? 'Agent 관리 메모리 '+(s.managedBytes/1048576).toFixed(1)+' MiB' : '';
    const batch = s.batchSize ? '배치 '+s.batchSize : '';
    return [agent.activeVpdlApiVersion || '-', s.running?'실행 중':s.error?'오류':s.simulationRunId?'최근 실행':'대기',
      rate.toFixed(2)+' 장/s', 'Worker '+Number(s.activePositionWorkers || 0), '잔여 '+Math.max(0,(s.total||0)-(s.processed||0))+' 장',
      batch, memory, s.runtimeLogStatus || '', s.simulationRunId || ''].filter(Boolean).join('  ·  ');
  }

  function runtimeMonitorPanel(s,agent) {
    const esc = escapeHtml;
    return '<section class="vq43-sim-panel vq-rl"><strong>Runtime Monitor</strong><output id="vq-rl-live">'+esc(runtimeMonitorText(s,agent))+'</output>'+
      '<details><summary>SDK 지원 정보 · API '+esc(agent.activeVpdlApiVersion || '-')+'</summary><p>로드된 SDK의 선언 목록입니다. 실모델 검증 결과와 구분하세요.</p><div id="vq-rl-sdk">'+runtimeSdkHtml(agent)+'</div></details>'+
      '<details><summary>저장된 실행 기록 조회</summary><input data-rl-run placeholder="실행 ID" value="'+esc(s.simulationRunId || '')+'"><button type="button" data-rl-fetch>조회</button><button type="button" data-rl-next disabled>다음 100건</button><pre data-rl-rows></pre></details></section>';
  }
  function runtimeSdkHtml(agent) {
    return escapeHtml((agent.runtimeToolTypes || []).join(' · ') || 'Agent 연결 또는 SDK 확인 필요')+
      (agent.runtimeResults || []).map(r=>'<p><b>'+escapeHtml(r.name)+'</b> '+escapeHtml(r.fields.join(', '))+'</p>').join('');
  }
  function bindRuntimeHistory(page) {
    const field=page.querySelector('[data-rl-run]'), next=page.querySelector('[data-rl-next]'), first=page.querySelector('[data-rl-fetch]'), output=page.querySelector('[data-rl-rows]');
    let offset=0;
    async function load(start) {
      const runId=field.value.trim();
      if (!runId) { output.textContent='저장한 실행 ID를 입력하세요.'; return; }
      field.disabled=first.disabled=next.disabled=true;
      try {
        const data=await agentFetch('/api/history/runtime-log',{method:'POST',body:{runId,offset:start}});
        if (!data?.ok || !Array.isArray(data.rows)) throw Error(data?.error || '이력 조회 미지원');
        output.textContent=data.rows.map(line=>JSON.stringify(JSON.parse(line),null,2)).join('\n') || '저장된 추가 기록이 없습니다.';
        offset=start+data.rows.length;
        next.disabled=data.rows.length!==100;
      } catch(error) { output.textContent=error.message; next.disabled=start===0; }
      finally { field.disabled=first.disabled=false; }
    }
    field.oninput=()=>{next.disabled=true;};
    next.onclick=()=>load(offset);
    first.onclick=()=>load(0);
  }

  function roiPanel() {
    return `<section class="vq43-sim-panel vq-roi">
      <div class="vq43-sim-panel-head"><div><strong>Tool별 검사 영역</strong><span>검사 영역 표시를 선택하고 실행한 뒤 원본 경로의 현재 이미지에 View 경계를 그립니다. 마스크 내부와 결함 윤곽은 제외됩니다.</span></div></div>
      <div class="roi-controls"><button type="button" class="vq43-btn" data-roi-load>최근 검사 열기</button>
      <button type="button" class="vq43-btn" data-roi-prev disabled>이전</button><input aria-label="검사 행" type="number" min="1" value="1"><button type="button" class="vq43-btn" data-roi-next disabled>다음</button>
      <select aria-label="검사 Tool" hidden></select></div>
      <output aria-live="polite"></output><div class="roi-display"></div></section>`;
  }

  function roiCorners({pose, size}) {
    if (!Array.isArray(pose) || !Array.isArray(size) || pose.length!==6 || size.length!==2 ||
        ![...pose,...size].every(Number.isFinite) || size.some(n=>n<=0)) throw Error('유효하지 않은 검사 영역입니다.');
    const [a,b,c,d,x,y]=pose, [w,h]=size;
    if (!Number.isFinite(a*d-b*c) || a*d===b*c) throw Error('좌표 변환을 확인하세요.');
    return [[0,0],[w,0],[w,h],[0,h]].map(([u,v])=>[a*u+c*v+x,b*u+d*v+y]);
  }

  function bindRoi(page, progress) {
    const panel=page.querySelector('.vq-roi');
    if (!panel) return;
    const find=s=>panel.querySelector(s);
    const input=find('input'), select=find('select'), out=find('output'), display=find('.roi-display');
    const prev=find('[data-roi-prev]'), next=find('[data-roi-next]');
    let serial=0, index=0;
    const load = async number=>{
      const token=++serial, runId=progress()?.simulationRunId;
      const current=()=>token===serial && panel.isConnected && runId===progress()?.simulationRunId && !progress()?.running;
      const previous=select.value;
      select.onchange=null;
      display.replaceChildren();
      select.hidden=prev.disabled=next.disabled=true;
      out.textContent='검사 결과 조회 중…';
      try {
        if (!runId || progress().running) throw Error('VPDL 검사 완료 후 열어 주세요.');
        if (!Number.isSafeInteger(number)||number<1) throw Error('1 이상의 행 번호를 입력하세요.');
        const data=await agentFetch('/api/simulation/runtime-log',{method:'POST',body:{runId,offset:number-1}});
        if (!current()) { if (token===serial) out.textContent='최근 검사를 다시 열어 주세요.'; return; }
        if (!data.ok || data.runId!==runId) throw Error(data.error || '현재 실행의 기록을 확인하세요.');
        const row=JSON.parse(data.row);
        index=number;
        input.value=number;
        input.max=data.total;
        prev.disabled=index<=1;
        next.disabled=index>=data.total;
        const groups=Object.entries(row.values).filter(([key])=>key.endsWith('|sdk.ROI'));
        if (!groups.length) throw Error('검사 영역이 기록되지 않았습니다. 체인에서 모든 Tool 검사 영역 선택 후 실행하세요.');
        const file=row.sourcePath.split(/[\\/]/).pop();
        const description=number+' / '+data.total+' · '+file+' · '+row.status;
        const image=await agentFetch('/api/image/preview',{method:'POST',timeout:60000,body:{imagePath:row.sourcePath,maxDimension:2560}});
        if (!current()) { if (token===serial) out.textContent='최근 검사를 다시 열어 주세요.'; return; }
        const {sourceWidth:w,sourceHeight:h}=image;
        if (!image.ok || ![w,h].every(n=>Number.isSafeInteger(n)&&n>0) || !image.dataUrl?.startsWith('data:image/jpeg;base64,')) throw Error(image.error || '원본 크기를 확인할 수 없습니다.');
        const colors=['#ff6969','#60ffc8','#49baff','#ffca54','#da93ff'];
        select.replaceChildren(new window.Option('전체 Tool',''),...groups.map(([key])=>new window.Option(key.slice(0,-8),key)));
        if (groups.some(([key])=>key===previous)) select.value=previous;
        select.hidden=false;
        const paint=()=>{
          display.replaceChildren();
          if (!current()) {out.textContent='최근 검사를 다시 열어 주세요.';return;}
          out.textContent=description+' · '+w+' × '+h;
          const polygons=[], legend=[];
          groups.forEach(([key,value],i)=>{
            if (select.value && select.value!==key) return;
            const name=escapeHtml(key.slice(0,-8)), color=colors[i%colors.length];
            try {
              const raw=JSON.parse(value);
              const views=Array.isArray(raw)?raw:[raw];
              const shapes=views.map(v=>{
                try { return {...v,points:roiCorners(v)}; }
                catch { return null; }
              });
              for (const [j,shape] of shapes.entries()) {
                if (!shape) { legend.push('<li>'+name+' · View '+(j+1)+' · 추출 오류</li>'); continue; }
                const [x,y]=shape.points[0];
                polygons.push(`<polygon points="${shape.points.join(' ')}" fill="${color}" fill-opacity=".075" stroke="${color}" stroke-width="3" vector-effect="non-scaling-stroke"/>`);
                legend.push(`<li style="border-color:${color}">${name} · View ${j+1} · 시작 (${x.toFixed(1)}, ${y.toFixed(1)}) · ${shape.size.map(n=>n.toFixed(1)).join(' × ')}${shape.masked?' · 마스크 있음':''}</li>`);
              }
            } catch { legend.push('<li>'+name+' · '+escapeHtml(row.errors?.find(e=>e.key===key)?.code || 'View 없음')+'</li>'); }
          });
          display.innerHTML=`<svg role="img" aria-label="원본 위 검사 영역" viewBox="0 0 ${w} ${h}"><image width="${w}" height="${h}"/>${polygons.join('')}</svg><aside>겹친 영역은 Tool을 선택해 분리하세요.<ul>${legend.join('')}</ul><details><summary>이 행의 SDK 결과</summary><pre></pre></details></aside>`;
          find('image').setAttribute('href',image.dataUrl);
          find('pre').textContent=JSON.stringify({values:row.values,errors:row.errors},null,2);
        };
        select.onchange=paint;
        paint();
      } catch(e) { if (token===serial) out.textContent=e.message; }
    };
    find('[data-roi-load]').onclick=()=>load(Number(input.value));
    prev.onclick=()=>load(index-1);
    next.onclick=()=>load(index+1);
    input.onkeydown=e=>{if(e.key==='Enter')load(Number(input.value));};
    panel.resetResult=()=>{serial++;index=0;input.value=1;select.hidden=prev.disabled=next.disabled=true;display.replaceChildren();out.textContent='';select.onchange=null;};
  }

export { roiPanel, bindRoi, roiCorners, runtimeMonitorPanel, runtimeSdkHtml, bindRuntimeHistory, runtimeToolMetrics, runtimeLogPlan, runtimeDesigner, bindRuntimeDesigner, runtimeMonitorText };
