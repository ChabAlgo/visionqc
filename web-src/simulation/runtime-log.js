import { agentFetch } from "../platform/agent.js";
import { escapeHtml } from "../shared/format.js";
  const runtimeMetrics = { count:'검출 수', maxArea:'최대 면적', representativeScore:'대표 점수', maxScore:'최고 점수', meanScore:'평균 점수', bestTag:'분류명' };
  function runtimeToolMetrics(tool) {
    if (/^(red|anomalydetection$)/i.test(tool.type)) return ['count','maxArea','representativeScore','maxScore','meanScore'];
    if (/^blue(read)?$/i.test(tool.type)) return ['count','maxScore','meanScore'];
    if (/^green/i.test(tool.type)) return ['bestTag','maxScore','meanScore'];
    return [];
  }
  const runtimeProfilePrefix = 'visionqc.runtime.v1.';
  function runtimeProfileKey(path, stream) {
    return runtimeProfilePrefix + JSON.stringify([String(path).replaceAll('/','\\').toLowerCase(),stream]);
  }
  function runtimeReadProfile(key) {
    let text;
    try { text=localStorage.getItem(key); } catch { throw Object.assign(Error('기록 설정 저장소에 접근할 수 없습니다.'), {storageUnavailable:true}); }
    if (!text) return null;
    const profile = JSON.parse(text);
    if (!Array.isArray(profile?.fields) || profile.fields.some(f => !f?.path || !f.type || !runtimeToolMetrics(f).includes(f.metric))) throw Error('기록 설정을 다시 선택하세요.');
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
      const key = runtimeProfileKey(workspacePath,name);
      const keys = read === runtimeReadProfile ? runtimeWorkspaceKeys(workspacePath) : [];
      if (!stream && (keys.length || info?.streams?.some(x => read(runtimeProfileKey(workspacePath,x.name))?.fields.length)))
        throw Error(p.key+' · 기록 설정이 있는 Stream을 직접 선택하세요.');
      const profile = read(runtimeStoredKey(keys,key));
      if (!profile?.fields.length) continue;
      if (!info?.ok || !info.fingerprint || info.fingerprint !== profile.fingerprint || !stream || info.warnings?.length)
        throw Error(p.key+' · Workspace 변경 또는 읽기 경고가 있습니다. 기록 항목을 다시 확인하세요.');
      for (const field of profile.fields) {
        const matches = stream.tools.filter(t => t.path === field.path);
        if (matches.length !== 1 || matches[0].type !== field.type || !runtimeToolMetrics(matches[0]).includes(field.metric)
          || stream.tools.filter(t => String(t.name).toLowerCase() === String(matches[0].name).toLowerCase()).length !== 1)
          throw Error('기록할 툴을 고유하게 확인할 수 없습니다. '+field.path);
      }
      plan.push({position:p.key, kind,workspacePath,stream:name,fields:profile.fields,fingerprint:info.fingerprint});
    }
    return plan;
  }
  function runtimeDesigner(item, stream) {
    let key = runtimeProfileKey(item.path,stream.name);
    let profile;
    try {
      const keys = runtimeWorkspaceKeys(item.path);
      key = runtimeStoredKey(keys,key);
      profile = runtimeReadProfile(key);
    } catch { return '<div data-rl-key="'+escapeHtml(key)+'"><p>기록 설정을 읽지 못했습니다. 초기화한 뒤 화면을 다시 여세요.</p><button type="button" data-rl-clear>선택 초기화</button><output></output></div>'; }
    const stamp = item.info.fingerprint;
    const stale = profile && stamp !== profile.fingerprint;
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
      const options = fields.map(metric => {
        const checked = !stale && profile?.fields.some(f => f.path === t.path && f.type === t.type && f.metric === metric);
        return '<label><input type="checkbox" data-rl-field="'+esc(JSON.stringify({path:t.path,type:t.type,metric}))+'" '+(checked?'checked':'')+'> '+runtimeMetrics[metric]+'<code>'+api[metric]+'</code></label>';
      }).join('');
      const children = tools.filter(child => child.parentPath === t.path && t.path);
      return `<li><section class="vq-node ${green?'green':blue?'blue':'red'}"><header><b>${esc(t.name || t.path)}</b><small>${esc(t.type)} · ${green?'IGreenView':blue?'IBlueView':'IRedView'}</small></header>
        <div>${options || '기록할 수 있는 필드가 없습니다.'}</div></section>${children.length?'<ul>'+children.map(renderNode).join('')+'</ul>':''}</li>`;
    };
    const problem = item.info.warnings?.join(' · ') || (!stamp && 'Workspace 식별 정보가 없습니다.');
    if (problem) return '<p role="alert">'+esc(problem)+' · Agent 업데이트 및 Runtime File Load가 필요합니다.</p>';
    return `<details open class="vq-rl vq-vpdl" data-rl-key="${esc(key)}" data-rl-stamp="${esc(stamp)}"><summary>체인 · 결과 기록 설정 · ${tools.length} Tools</summary>
      <p>${item.vpdlChain?'Input부터 연결된 모든 분기를 실행합니다. Green·Red는 판정에 사용합니다.':'현재 모드의 검사 설정에 따라 실행합니다.'} 체크한 결과만 기본 열에 추가하며 같은 Workspace와 Stream에 자동 저장됩니다.</p>
      ${stale?'<p role="alert">모델이 변경되었습니다. 기록 항목을 다시 선택하세요.</p>':''}
      <strong>Input</strong><ul>${tools.filter(t=>!t.parentPath).map(renderNode).join('')}</ul>
      <button type="button" class="vq43-btn" data-rl-clear>선택 초기화</button> <output aria-live="polite">선택 ${stale?0:profile?.fields.length || 0}개</output></details>`;
  }
  function bindRuntimeDesigner(page) {
    if (page.dataset.rlBound) return;
    page.dataset.rlBound = '1';
    function save(event) {
      const panel = event.target.closest('[data-rl-key]');
      if (!panel || !event.target.matches('[data-rl-field],[data-rl-clear]')) return;
      const clear = event.target.hasAttribute('data-rl-clear');
      if (clear !== (event.type === 'click')) return;
      const fields = clear ? [] : Array.from(panel.querySelectorAll('[data-rl-field]:checked'), el => JSON.parse(el.dataset.rlField));
      const key = panel.dataset.rlKey;
      try {
        if (fields.length) localStorage.setItem(key,JSON.stringify({fields,fingerprint:panel.dataset.rlStamp}));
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

export { runtimeMonitorPanel, runtimeSdkHtml, bindRuntimeHistory, runtimeToolMetrics, runtimeLogPlan, runtimeDesigner, bindRuntimeDesigner, runtimeMonitorText };
