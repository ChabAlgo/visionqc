import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
const agentVersion=JSON.parse(readFileSync(new URL('../RELEASE_MANIFEST.json',import.meta.url))).agentVersion;
async function open(page,neuro=false){
 let native={ok:true,apiVersion:1,busy:false,ready:false,stage:"idle",models:[]};
 const requests=[];
 await page.route('http://127.0.0.1:*/api/**',async route=>{
  const path=new URL(route.request().url()).pathname,body=route.request().postDataJSON()||{};requests.push({path,body});
  let json={ok:true};
  if(path==='/api/status')json={ok:true,agentVersion,analysisApiVersion:2,vpdlAvailable:false,instanceId:'neurocle-test',state:{running:false},...(neuro?{neurocle:native}:{})};
  if(path==='/api/pick/start')json=body.kind==='file'?{ok:true,path:'C:\\Models\\inspection.model'}:{ok:true,paths:['C:\\Images\\Same','D:\\Other\\Same']};
  if(path==='/api/neurocle/load'){native={...native,ready:true,stage:'loaded',jobId:'load-job',models:body.positions.flatMap(p=>p.models.map(m=>({id:m.id,name:m.name,modelType:1,classes:[{index:0,name:'NORMAL'},{index:1,name:'Crack'}]})))};json={ok:true,jobId:'load-job'};}
  if(path==='/api/neurocle/start'){native={...native,busy:true,stage:'scanning',jobId:'start-job'};json={ok:true,jobId:'start-job',busy:true};}
  if(path==='/api/neurocle/stop')native={...native,busy:false,ready:false,stage:'cancelled'};
  if(path==='/api/events')return route.abort();
  await route.fulfill({json});
 });
 await page.goto('/index.html?vqDebug=1&browserRegression=1');await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
 await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('simulation'));return requests;
}

test('Neurocle tab opens a separate settings screen without requiring VPDL or claiming that models are loaded',async({page})=>{
 const requests=await open(page);
 const vpdl=await page.evaluate(()=>localStorage.getItem('visionqc-v4425-simulation-config'));
 await page.locator('[data-vq-mode="neurocle"]').click();
 await expect(page.locator('.vq43-neurocle-page')).toBeVisible();await expect(page.locator('#vq43-page h1')).toHaveText('뉴로클 시뮬레이션');
 await expect(page.locator('#vq43-runtime-file-load')).toHaveCount(0);await expect(page.locator('[data-neuro-field="runtimeDirectory"]')).toBeVisible();
 await expect(page.locator('[data-neuro-action="start"]')).toBeDisabled();
 expect(await page.evaluate(()=>localStorage.getItem('visionqc-v4425-simulation-config'))).toBe(vpdl);
 await page.locator('[data-vq-mode="green"]').click();await expect(page.locator('#vq43-runtime-file-load')).toBeVisible();
 expect(requests.some(r=>r.path==='/api/simulation/start')).toBeFalsy();
});

test('Neurocle models, CPU/GPU, output and same-name image folders persist independently after reload',async({page})=>{
 await open(page);await page.locator('[data-vq-mode="neurocle"]').click();
 await page.locator('[data-neuro-field="runtimeDirectory"]').fill('C:\\NeuroSDK');await page.locator('[data-neuro-field="sdkVersion"]').fill('test-sdk');
 await page.locator('[data-neuro-field="device"]').selectOption('cpu');await page.locator('[data-neuro-field="csvMaxRows"]').fill('250000');
 const first=page.locator('.vq43-neuro-position').first();await first.locator('[data-neuro-model-field="name"]').fill('Crack');
 await first.locator('[data-neuro-action="model-add"]').click();await expect(first.locator('.vq43-neuro-model')).toHaveCount(2);
 await first.locator('[data-neuro-model-field="name"]').last().fill('Edge');
 for(const path of ['C:\\Images\\Same','D:\\Other\\Same','c:\\images\\same']){await first.locator('[data-neuro-folder-input]').fill(path);await first.locator('[data-neuro-action="images-manual"]').click();}
 await expect(first.locator('.vq43-neuro-roots>div')).toHaveCount(2);await page.locator('[data-neuro-action="save"]').click();
 await page.reload();await expect(page.locator('.vq43-neurocle-page')).toBeVisible();
 await expect(page.locator('[data-neuro-field="runtimeDirectory"]')).toHaveValue('C:\\NeuroSDK');await expect(page.locator('[data-neuro-field="device"]')).toHaveValue('cpu');await expect(page.locator('[data-neuro-field="csvMaxRows"]')).toHaveValue('250000');
 expect(await page.locator('.vq43-neuro-position').first().locator('[data-neuro-model-field="name"]').evaluateAll(inputs=>inputs.map(input=>input.value))).toEqual(['Crack','Edge']);
 await first.locator('[data-neuro-action="images-remove"]').first().click();await expect(first.locator('.vq43-neuro-roots>div')).toHaveCount(1);
 await first.locator('[data-neuro-action="model-remove"]').last().click();await expect(first.locator('.vq43-neuro-model')).toHaveCount(1);
});

test('Neurocle picker uses model file type and multiple folders without starting a VPDL runtime',async({page})=>{
 const requests=await open(page);await page.locator('[data-vq-mode="neurocle"]').click();
 const first=page.locator('.vq43-neuro-position').first();
 await first.locator('[data-neuro-action="model-pick"]').click();await expect(first.locator('[data-neuro-model-field="path"]')).toHaveValue('C:\\Models\\inspection.model');
 await first.locator('[data-neuro-action="images-add"]').click();await expect(first.locator('.vq43-neuro-roots>div')).toHaveCount(2);
 expect(requests.find(r=>r.path==='/api/pick/start'&&r.body.kind==='file').body.fileType).toBe('neurocle-model');
 expect(requests.find(r=>r.path==='/api/pick/start'&&r.body.kind==='folder').body.multiple).toBe(true);
 expect(requests.filter(r=>r.path==='/api/runtime/preload'||r.path==='/api/simulation/start')).toHaveLength(0);
});

test('Neurocle survives corrupt saved data and treats model names as text in both themes',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('visionqc-neurocle-config-v1','{"positions":[]}'));
 await open(page);await page.locator('[data-vq-mode="neurocle"]').click();
 await page.locator('[data-neuro-model-field="name"]').first().fill('<img src=x onerror="window.neuroInjected=true">');
 await page.locator('[data-neuro-action="model-add"]').first().click();expect(await page.evaluate(()=>window.neuroInjected)).toBeUndefined();
 await page.locator('[data-vq-action="theme-toggle"]').first().click();await expect(page.locator('[data-neuro-field="runtimeDirectory"]')).toBeVisible();
 const overflow=await page.locator('.vq43-neurocle-page').evaluate(node=>node.scrollWidth>node.clientWidth+2);expect(overflow).toBe(false);
});

test('Neurocle loads actual class metadata, sends policy and output settings to its own API and can stop',async({page})=>{
 const requests=await open(page,true);await page.locator('[data-vq-mode="neurocle"]').click();
 const cards=page.locator('.vq43-neuro-position');for(let i=1;i<await cards.count();i++)await cards.nth(i).locator('[data-neuro-enabled]').uncheck();
 await page.locator('[data-neuro-field="runtimeDirectory"]').fill('C:\\SDK');await page.locator('[data-neuro-field="outputRoot"]').fill('C:\\Output');await page.locator('[data-neuro-field="device"]').selectOption('cpu');
 const first=cards.first();await first.locator('[data-neuro-model-field="path"]').fill('C:\\model.net');
 await page.locator('[data-neuro-action="load"]').click();await expect(first.locator('.vq43-neuro-policy')).toBeVisible();
 await first.locator('[data-neuro-model-field="okClasses"]').fill('0');await first.locator('[data-neuro-model-field="policyConfirmed"]').check();
 await page.locator('[data-neuro-action="start"]').click();await expect(page.locator('[data-neuro-action="stop"]')).toBeEnabled();
 const start=requests.find(r=>r.path==='/api/neurocle/start');expect(start.body.positions).toHaveLength(1);expect(start.body.positions[0].models[0].okClasses).toEqual([0]);expect(start.body.positions[0].models[0].policyConfirmed).toBe(true);expect(start.body.deviceIndex).toBe(0);expect(start.body.csvMaxRows).toBe(1000000);expect(start.body.namingProfile).toBeTruthy();
 await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('settings'));const beforePick=requests.filter(r=>r.path==='/api/pick/start').length;await page.locator('[data-vq-action="choose-result"]').first().click();expect(requests.filter(r=>r.path==='/api/pick/start')).toHaveLength(beforePick);
 await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('simulation'));await page.locator('[data-neuro-action="stop"]').click();await expect(page.locator('#vq43-neurocle-progress')).toContainText('중지됨');
 expect(requests.some(r=>r.path==='/api/simulation/start'||r.path==='/api/runtime/preload')).toBe(false);
});

test('Neurocle progress polling preserves the active form and typed input',async({page})=>{
 await open(page,true);await page.locator('[data-vq-mode="neurocle"]').click();
 const field=page.locator('[data-neuro-field="runtimeDirectory"]');await field.fill('C:\\typed-sdk');const node=await field.elementHandle();await field.focus();
 await page.waitForTimeout(2300);expect(await field.evaluate((value,original)=>value===original,node)).toBe(true);await expect(field).toBeFocused();await expect(field).toHaveValue('C:\\typed-sdk');
});
