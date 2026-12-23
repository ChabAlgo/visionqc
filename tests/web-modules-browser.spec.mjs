import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = /<script src="\.\/visionqc-extension\.js[^"]*"><\/script>/;

for (const native of [false, true]) {
  test((native ? 'native modules' : 'classic bundle') + ' initialize and reattach to the host header', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('http://127.0.0.1:*/api/**', route => route.fulfill({ json: { ok: false } }));
    if (native) {
      expect(index).toMatch(script);
      await page.route('**/index.html?*', route => route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: index.replace(script, '<script type="module" src="./web-src/app/bootstrap.js"></script>')
      }));
    }
    await page.goto('/index.html?vqDebug=1&browserRegression=1');
    await page.waitForFunction(() => window.__VISIONQC_DEBUG__?.analysisRestoreReady());
    await expect(page.locator('#vq43-shell')).toBeHidden();
    await page.evaluate(() => window.__VISIONQC_DEBUG__.setPage('main'));
    await expect(page.locator('#vq43-page')).not.toBeEmpty();
    const header = page.locator('#root > div > header.vq43-host-header');
    await expect(header).toHaveCount(1);
    await header.evaluate(el => {
      const copy = el.cloneNode(true);
      copy.classList.remove('vq43-host-header');
      el.replaceWith(copy);
    });
    await expect(header).toHaveCount(1);
    if (native) await page.evaluate(async () => { await import('/web-src/app/bootstrap.js'); });
    await expect(page.locator('#vq43-drawer')).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}

test('Simulation shows SDK catalog, preserves field settings and compares two logs', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://127.0.0.1:*/api/**', route => route.fulfill({json:{ok:false}}));
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(() => window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await page.evaluate(() => window.__VISIONQC_DEBUG__.setPage('simulation'));
  await page.locator('[data-vq-mode="green"]').click();
  await expect(page.locator('[data-rl-key],#vq-rl-live')).toHaveCount(0);
  await page.locator('[data-vq-mode="vpdl"]').click();
  await expect(page.locator('#vq-rl-live')).toHaveCount(1);
  await expect(page.locator('#vq-rl-sdk')).toHaveCount(1);
  await page.locator('[data-rc-panel] summary').click();
  for (const [side,score] of [['a',0.3],['b',0.8]]) {
    const row={position:'TOP',sourcePath:'D:/sample.jpg',ordinal:1,cellId:'ID-01',time:'2026-01-01',status:'OK',values:{'Surface|maxScore':score},errors:[]};
    await page.locator('[data-rc-file="'+side+'"]').setInputFiles({name:side+'.jsonl',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(row)+'\n')});
  }
  await page.locator('[data-rc-action="run"]').click();
  await expect(page.locator('[data-rc-summary-host]')).not.toBeEmpty();
  await page.locator('button[data-rc-action="inspect-row"]').first().click();
  await expect(page.locator('[data-rc-inspector-host]')).toContainText('Surface');
  const key = await page.evaluate(async () => {
    const mod=await import('/web-src/simulation/runtime-log.js');
    const stream={name:'s',tools:[{name:'red',path:'loc/red',type:'RedStandard'}]};
    const host=document.createElement('div');
    host.innerHTML=mod.runtimeDesigner({kind:'green',path:'sample',info:{fingerprint:'abc'}},stream);
    document.body.appendChild(host);
    mod.bindRuntimeDesigner(host);
    host.querySelector('input').click();
    const storageKey=host.querySelector('details').dataset.rlKey;
    const original=Storage.prototype.setItem;
    const second=host.querySelectorAll('input')[1];
    try {
      Storage.prototype.setItem=()=>{ throw new Error('quota'); };
      second.click();
      if (second.checked || !host.querySelector('output').textContent.includes('실패')) throw Error('profile rollback');
    } finally { Storage.prototype.setItem=original; }
    const saved=JSON.parse(localStorage.getItem(storageKey));
    localStorage.setItem(storageKey,'{');
    host.innerHTML=mod.runtimeDesigner({kind:'green',path:'sample',info:{fingerprint:'abc'}},stream);
    host.querySelector('[data-rl-clear]').click();
    if(localStorage.getItem(storageKey)!==null) throw Error('profile reset');
    const variant=storageKey.replace(',"s"]',',"S"]');
    localStorage.setItem(variant,JSON.stringify(saved));
    const render=()=>{host.innerHTML=mod.runtimeDesigner({kind:'green',path:'sample',info:{fingerprint:'abc'}},stream);};
    render();
    if(host.querySelector('details')?.dataset.rlKey!==variant || !host.querySelector('input').checked) throw Error('legacy profile');
    localStorage.setItem(storageKey,JSON.stringify(saved));
    const req={mode:'green',positions:[{key:'p',greenWorkspacePath:'sample',greenStreamName:'s'}]};
    const plan=streams=>mod.runtimeLogPlan(req,{positions:{p:{greenWorkspaceInfo:{ok:true,fingerprint:'abc',streams}}}});
    for (const streams of [[stream],[stream,{...stream,name:'S'}]]) {
      let rejected=false;
      try {plan(streams);} catch(error) {rejected=error.message.includes('Stream');}
      if(!rejected) throw Error('ambiguous Stream');
    }
    render();
    host.querySelector('[data-rl-clear]').click();
    if(localStorage.getItem(storageKey)!==null || localStorage.getItem(variant)!==null || plan([stream]).length) throw Error('ambiguous reset');
    return saved;
  });
  expect(key.fields[0].path).toBe('loc/red');
  expect(errors).toEqual([]);
});

test('Stream reset preserves other workspaces with identical uppercase paths', async ({ page }) => {
  await page.route('**/reset-test', route => route.fulfill({contentType:'text/html',body:'<main></main>'}));
  await page.goto('/reset-test');
  const remaining = await page.evaluate(async () => {
    const {runtimeDesigner,bindRuntimeDesigner}=await import('/web-src/simulation/runtime-log.js');
    const host=document.querySelector('main');
    const profile=(file,stream)=>'visionqc.runtime.v1.'+JSON.stringify(['c:\\'+file+'.vrws',stream]);
    const keys=[profile('straße','s'),profile('straße','S'),profile('strasse','s'),
      profile('straße','other'),profile('control','s')];
    keys.forEach((key,i)=>localStorage.setItem(key,JSON.stringify({fields:[],fingerprint:String(i)})));
    host.innerHTML=runtimeDesigner({path:'C:/Straße.vrws',info:{fingerprint:'0'}},{name:'s',tools:[]});
    bindRuntimeDesigner(host);
    host.querySelector('[data-rl-clear]').click();
    return keys.map(key=>JSON.parse(localStorage.getItem(key))?.fingerprint ?? null);
  });
  expect(remaining).toEqual([null,null,'2','3','4']);
});

test('VPDL isolates Green settings and displays the complete SDK tree', async ({page}) => {
  await page.route('http://127.0.0.1:*/api/**', r=>r.fulfill({json:{ok:false}}));
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('simulation'));
  const tab = mode => page.locator('[data-vq-mode="'+mode+'"]').click();
  await tab('green');
  const first = page.locator('[data-sim-tool-field="toolName"]').first();
  await first.fill('Crack');
  await first.blur();
  await tab('vpdl');
  await expect(page.locator('[data-sim-tool-field="toolName"]')).toHaveCount(0);
  await expect(page.locator('input[data-sim-field="blueWorkspacePath"]')).toHaveCount(0);
  await page.evaluate(async()=>{
    const {runtimeDesigner,bindRuntimeDesigner}=await import('/web-src/simulation/runtime-log.js');
    const tools = ['Analyze','Classify','Locate','Locate/Classify2','Locate/Classify2/Analyze2'].map((path,i)=>({
      path,name:path.split('/').pop(),parentPath:path.split('/').slice(0,-1).join('/'),
      type:['RedStandard','GreenStandard','Blue','GreenStandard','RedStandard'][i]
    }));
    const host=document.createElement('div');
    host.id='tree-test';
    host.innerHTML=runtimeDesigner({path:'W',info:{fingerprint:'test'}},{name:'S',tools});
    if (host.innerText.includes('모든 분기') || host.textContent.includes('모든 분기')) throw Error('legacy mode incorrectly advertises full chain');
    document.querySelector('#vq43-page .vq43-workspace-panel').replaceWith(host);
  });
  const tree=page.locator('#tree-test');
  await expect(tree.locator('[data-rl-field]')).toHaveCount(19);
  await expect(tree.locator('li li li header')).toContainText('Analyze2');
  await tree.locator('li li li label').filter({hasText:'Regions.Count'}).click();
  await expect(tree.locator(':checked')).toHaveCount(1);
  await tab('green');
  await expect(first).toHaveValue('Crack');
  await expect(page.locator('#vq43-page [data-rl-field]')).toHaveCount(0);
});

test('ROI keeps healthy View polygons around a malformed View', async ({page}) => {
  const good={pose:[1,0,0,1,10,5],size:[20,20]};
  await page.route('http://127.0.0.1:*/api/**',async route=>{
    const url=route.request().url();
    if(url.endsWith('/api/simulation/runtime-log')) {
      const {offset}=route.request().postDataJSON();
      const bad=offset===0?{...good,size:[0,20]}:{...good,pose:[1,0,0,0,0,0]};
      const row={status:'PARTIAL',sourcePath:'sample.jpg',values:{'Red|sdk.ROI':JSON.stringify([good,bad,good])}};
      return route.fulfill({json:{ok:true,runId:'demo',total:2,row:JSON.stringify(row)}});
    }
    if(url.endsWith('/api/image/preview')) return route.fulfill({json:{ok:true,sourceWidth:80,sourceHeight:80,dataUrl:'data:image/jpeg;base64,/9j/2Q=='}});
    return route.fulfill({json:{ok:false}});
  });
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await page.evaluate(async()=>{
    const {bindRoi,roiPanel}=await import('/web-src/simulation/runtime-log.js');
    const host=document.createElement('div');
    document.body.append(host);
    host.innerHTML=roiPanel();
    bindRoi(host,()=>({simulationRunId:'demo'}));
  });
  for(const button of ['load','next']){
    await page.locator('[data-roi-'+button+']').click();
    await expect(page.locator('.vq-roi polygon')).toHaveCount(2);
    await expect(page.locator('.vq-roi li').nth(1)).toContainText('View 2 · 추출 오류');
    await expect(page.locator('.vq-roi li').last()).toContainText('View 3');
  }
});

test('original dashboard holds analysis until completion and latest truth request wins', async ({page})=>{
  let running=true, release, started;
  const barrier=new Promise(r=>release=r), first=new Promise(r=>started=r);
  await page.route('http://127.0.0.1:*/api/**',async route=>{
    if(!route.request().url().endsWith('/api/dashboard/originals'))return route.fulfill({json:{ok:false}});
    const body=route.request().postDataJSON();
    const run={id:'test',mode:'vpdl',status:running?'running':'completed'};
    if(body.labels){
      const slow=body.labels[0][1]==='OK';
      if(slow){started();await barrier;}
      return route.fulfill({json:{ok:true,total:1,positive:0,negative:1,miss:0,falsePositive:slow?1:0}});
    }
    return route.fulfill({json:body.runId?{ok:true,run,positions:['A'],scope:1,stats:{total:1,ng:0,ok:1,unknown:0},
      rows:[{seq:1,path:'C:/x.jpg',result:'OK',position:'A',tools:[{name:'Inspect',result:'OK',score:.4}]}]}:{ok:true,runs:[run]}});
  });
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('main'));
  const board=page.locator('.ob-board');
  await expect(board.locator('[data-source]')).toHaveAttribute('aria-description',/분석할 출처/);
  await expect(board.locator('.ob-kpi [data-vq-tooltip]').first()).toHaveAttribute('data-vq-tooltip',/원본/);
  await expect(board.getByText(/진행 중에는 잠정 집계/)).toBeVisible();
  await expect(board.locator('.ob-analysis')).toHaveCount(0);
  running=false;
  await board.locator('[data-reload]').click();
  await board.locator('.ob-analysis summary').click();
  const upload=label=>board.locator('.ob-truth').setInputFiles({name:label+'.csv',mimeType:'text/csv',buffer:Buffer.from('C:/x.jpg,'+label)});
  await upload('OK');await first;await upload('NG');
  await expect(board.locator('.ob-matrix')).toContainText('과검 0/1');
  const done=page.waitForResponse(r=>r.url().endsWith('/api/dashboard/originals')&&r.request().postData()?.includes('labels'));
  release();await (await done).finished();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await expect(board.locator('.ob-matrix')).toContainText('과검 0/1');
});

test('dashboard separates green and blue counts, details and legacy verdicts', async ({page})=>{
  const run={id:'mixed',mode:'integrated',status:'completed'};
  const path='C:/original.jpg';
  const payload=JSON.stringify({sourcePath:path,position:'A',ordinal:1,status:'OK',
    values:{'X|count|green':3,'X|count|blue':'0','X|sdk.ROI':'[1,2]'}});
  await page.route('http://127.0.0.1:*/api/**',async route=>{
    if(!route.request().url().endsWith('/api/dashboard/originals'))return route.fulfill({json:{ok:false}});
    return route.fulfill({json:route.request().postDataJSON().runId?{ok:true,run,positions:['A'],scope:1,
      stats:{total:1,ng:1,ok:0,unknown:0},rows:[{seq:1,path,result:'NG',position:'A',payload,
      tools:[{name:'X',result:'NG',score:.9}]}]}:{ok:true,runs:[run]}});
  });
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('main'));
  const board=page.locator('.ob-board');
  for(const [kind,n,other] of [['green',3,'blue'],['blue',0,'green']]){
    await board.locator('[data-tool]').filter({hasText:'X · '+kind}).click();
    await expect(board.locator('.ob-grid .ob-kpi')).toContainText(n+'개');
    const cards=board.locator('.ob-grid .ob-kpi [data-vq-tooltip]');
    await expect(cards).toHaveCount(2);
    for(const card of await cards.all())
      await expect(card).toHaveAttribute('data-vq-tooltip',/Red는 결함 영역.*Blue는 특징.*Green은 검사 View.*정상 분류.*NG/);
    await expect(cards.first()).toContainText('관측값이 있는 원본'+(n>0?1:0)+'장');
    await expect(cards.last()).toContainText('관측 합계'+n+'개');
    const countHelp=new RegExp(kind+' 단계 .*원본.*Red 결함 영역.*Blue 특징.*Green 검사 View');
    await expect(board.locator('.ob-fields [data-field]').first()).toHaveAttribute('aria-description',countHelp);
    await expect(board.locator('.ob-pairs span').first()).toHaveAttribute('data-vq-tooltip',countHelp);
    await expect(board.locator('.ob-fields [data-first]').first()).toHaveAttribute('aria-description',/분포 기준/);
    await expect(board.locator('.ob-detail pre')).toContainText('X|count|'+kind);
    await expect(board.locator('.ob-detail pre')).not.toContainText('X|count|'+other);
    await expect(board.locator('.ob-cut')).toHaveCount(0);
    await expect(board.locator('.ob-stats')).toContainText('최종 NG1장');
    await expect(board.locator('.ob-detail pre')).not.toContainText('X|sdk.ROI');
  }
  await board.locator('[data-tool]').filter({hasText:'X · 단계 미지정'}).click();
  await expect(board.locator('.ob-detail pre')).toContainText('X|sdk.ROI');
  await expect(board.locator('.ob-detail pre')).not.toContainText('X|count');
  await expect(board.locator('.ob-cut')).toHaveCount(0);
});

test('101 originals require explicit Agent support before sending a full threshold request',async({page})=>{
  const run={id:'stages',mode:'integrated',status:'completed'};
  let supported=false;
  const sent=[];
  const rows=Array.from({length:100},(_,index)=>{
    const seq=index+1,path='C:/'+seq+'.jpg';
    const payload=JSON.stringify({ordinal:seq,sourcePath:path,position:'P',status:'OK',values:{'A/Inspect|count|green':1}});
    return {seq,path,position:'P',result:'NG',workspace:'W',payload,tools:[{name:'Inspect',result:'NG',score:.9}]};
  });
  await page.route('http://127.0.0.1:*/api/**',async route=>{
    if(!route.request().url().endsWith('/api/dashboard/originals'))return route.fulfill({json:{ok:false}});
    const req=route.request().postDataJSON();
    if(req.tool){
      sent.push([req.tool,req.toolPath,req.toolKind]);
      return route.fulfill({json:{ok:true,total:101,ng:101,good:0,unknown:0}});
    }
    return route.fulfill({json:req.runId?{ok:true,run,rows,positions:['P'],scope:101,
      stats:{total:101,ng:101,ok:0,unknown:0},...(supported?{stageKeys:true}:{})}:{ok:true,runs:[run]}});
  });
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('main'));
  const board=page.locator('.ob-board');
  await board.locator('.ob-analysis summary').click();
  const old=board.getByRole('button',{name:/단계 구분을 지원하는 Agent/});
  await expect(old).toBeDisabled();
  await board.locator('.ob-cut').fill('0.7');
  await old.evaluate(button=>button.click());
  await expect(board.locator('.ob-what')).toContainText('현재 페이지 · 가상 NG 100장');
  expect(sent).toEqual([]);
  supported=true;
  await board.locator('[data-reload]').click();
  await board.locator('.ob-analysis summary').click();
  await board.getByRole('button',{name:'필터 전체에 가상 기준 적용'}).click();
  await expect(board.locator('.ob-what')).toContainText('전체 101장');
  expect(sent).toEqual([['Inspect','A/Inspect','green']]);
});

test('VPDL metric help follows dynamic cards, focus and removal',async({page})=>{
  await page.route('http://127.0.0.1:*/api/**',r=>r.fulfill({json:{ok:false}}));
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('simulation'));
  await page.locator('[data-vq-mode="vpdl"]').click();
  await page.evaluate(async()=>{
    const {runtimeDesigner}=await import('/web-src/simulation/runtime-log.js');
    const tools=['RedStandard','GreenStandard','Blue'].map((type,i)=>({path:'T'+i,name:'T'+i,type,parentPath:''}));
    const host=document.createElement('div');
    host.id='tips';
    host.innerHTML=runtimeDesigner({path:'W',vpdlChain:true,info:{fingerprint:'test'}},{name:'S',tools});
    document.querySelector('#vq43-page .vq43-workspace-panel').replaceWith(host);
  });
  const tree=page.locator('#tips'),tip=page.locator('#vq43-param-tooltip');
  await expect(tree.locator('[data-rl-field][aria-description]')).toHaveCount(133);
  const card=tree.locator('.red label').filter({hasText:'검사 점수'}).first();
  await card.locator('code').hover();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('0개여도');
  // A deferred scroll event from revealing the card must not dismiss its help.
  await page.evaluate(()=>document.dispatchEvent(new Event('scroll')));
  await expect(tip).toHaveClass(/show/);
  await card.locator('input').hover();
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await card.locator('input').focus();
  await expect(tip).toBeVisible();
  await tree.evaluate(el=>el.remove());
  await expect(tip).toBeHidden();
});

test('count cards sum complete Crops and exclude incomplete and mixed workspaces',async({page})=>{
  const run={id:'crops',mode:'integrated',status:'completed'};
  const rows=[2,3,4,null,5,6].map((count,i)=>{
    const path='C:/source'+Math.floor(i/2)+'.jpg';
    return {seq:i+1,path,processed:'C:/crop'+i+'.jpg',position:'A',workspace:i===5?'W2':'W1',result:'OK',tools:[],
      payload:JSON.stringify({sourcePath:path,position:'A',ordinal:i+1,status:'OK',values:count===null?{}:{'X|count|green':count}})};
  });
  await page.route('http://127.0.0.1:*/api/**',route=>{
    if(!route.request().url().endsWith('/api/dashboard/originals'))return route.fulfill({json:{ok:false}});
    return route.fulfill({json:route.request().postDataJSON().runId?{ok:true,run,positions:['A'],scope:3,
      stats:{total:3,ng:0,ok:3,unknown:0},rows}:{ok:true,runs:[run]}});
  });
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('main'));
  const cards=page.locator('.ob-board .ob-grid .ob-kpi [data-vq-tooltip]');
  await expect(cards.first()).toContainText('관측값이 있는 원본1장유효 1장');
  await expect(cards.last()).toContainText('관측 합계5개');
  for(const card of await cards.all())await expect(card).toHaveAttribute('data-vq-tooltip',/Crop은 합산.*누락.*Workspace.*제외/);
});
