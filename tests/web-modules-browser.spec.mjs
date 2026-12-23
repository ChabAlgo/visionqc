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
