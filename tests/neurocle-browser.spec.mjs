import {test,expect,selectWithKeyboard,verifyUiControls} from './ui-regression-fixture.mjs';
import {readFileSync} from 'node:fs';
const agentVersion=JSON.parse(readFileSync(new URL('../RELEASE_MANIFEST.json',import.meta.url))).agentVersion;
async function open(page,neuro=false,{startStatuses=[],modelType=1,flowchartStages=null,runtime=null,failRuntimeDirectory='',legacySdk=false,reportDevice=false}={}){
 let native={ok:true,apiVersion:1,busy:false,ready:false,stage:"idle",models:[],
  ...(legacySdk?{}:{runtimeDirectory:"",sdkVersion:""}),...runtime};
 let started=false;
 const requests=[];
 await page.route('http://127.0.0.1:*/api/**',async route=>{
  const path=new URL(route.request().url()).pathname,body=route.request().postDataJSON()||{};requests.push({path,body});
  let json={ok:true};
  if(path==='/api/status'){
   if(started&&startStatuses.length)native={...native,...startStatuses.shift()};
   json={ok:true,agentVersion:legacySdk?'1.4.25':agentVersion,analysisApiVersion:2,vpdlAvailable:false,instanceId:'neurocle-test',state:{running:false},...(neuro?{neurocle:native}:{})};
  }
  if(path==='/api/pick/start')json=body.kind==='file'?{ok:true,path:'C:\\Models\\inspection.model'}:{ok:true,paths:['C:\\Images\\Same','D:\\Other\\Same']};
  if(path==='/api/neurocle/load'){
   if(failRuntimeDirectory && body.runtimeDirectory===failRuntimeDirectory){
    native={...native,ready:false,stage:'failed',jobId:'failed-manual-load',error:'Neuro-R SDK 로드 실패',models:[]};
    return route.fulfill({json:{ok:true,jobId:'failed-manual-load'}});
   }
   native={...native,...(reportDevice?{runtime:{device:body.device,deviceIndex:body.deviceIndex}}:{}),ready:true,stage:'loaded',jobId:'load-job',models:body.positions.flatMap(p=>p.models.map(m=>({id:m.id,name:'검증된 SDK 모델',modelType,flowchartStages,classes:[{index:0,name:'NORMAL'},{index:1,name:'Crack'}]})))};json={ok:true,jobId:'load-job'};}
  if(path==='/api/neurocle/start'){started=true;native={...native,busy:true,stage:'scanning',jobId:'start-job'};json={ok:true,jobId:'start-job',busy:true};}
  if(path==='/api/neurocle/stop')native={...native,busy:false,ready:false,stage:'cancelled'};
  if(path==='/api/events')return route.abort();
  await route.fulfill({json});
 });
 await page.goto('/index.html?vqDebug=1&browserRegression=1');await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
 await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('simulation'));return requests;
}

test('Neurocle displays the detected SDK and removes the manual inspection name', async ({ page }) => {
 const runtime = { runtimeDirectory: 'C:\\Fixture\\Neuro-R', sdkVersion: '5.0.4' };
 const failRuntimeDirectory = 'D:\\Invalid\\Neuro-R';
 const requests = await open(page, true, { runtime, failRuntimeDirectory });
 await page.locator('[data-vq-mode="neurocle"]').click();
 const simulation = page.locator('.vq43-neurocle-page');
 await expect(simulation).toContainText('5.0.4');
 await expect(simulation.locator('input[data-neuro-field="sdkVersion"]:not([readonly])')).toHaveCount(0);
 await expect(simulation.locator('[data-neuro-field="runtimeDirectory"]')).toBeHidden();
 await expect(simulation.locator('[data-neuro-model-field="name"]')).toHaveCount(0);
 await expect(simulation).not.toContainText('검사 이름');
 await enableFirstNeuroclePosition(page);
 await simulation.locator('[data-neuro-model-field="path"]').first().fill('C:\\Fixture\\Flowchart.nrfc');
 await simulation.locator('[data-neuro-action="load"]').click();
 await expect.poll(() => requests.find(request => request.path === '/api/neurocle/load')?.body.runtimeDirectory).toBe('');
 await expect(simulation.locator('.vq43-sim-output-main [data-neuro-field="saveFlowchartCam"]')).toHaveCount(0);
 const cam=simulation.locator('.vq43-sim-options [data-neuro-field="saveFlowchartCam"]');
 await expect(cam).toBeChecked();
 await cam.uncheck();
 await expect(cam).not.toBeChecked();
 await simulation.getByText('SDK 폴더 수동 지정', { exact:true }).click();
 const manual = simulation.locator('[data-neuro-field="runtimeDirectory"]');
 await manual.fill(failRuntimeDirectory);
 await simulation.locator('[data-neuro-action="load"]').click();
 await expect.poll(() => requests.filter(request => request.path === '/api/neurocle/load').at(-1)?.body)
   .toMatchObject({runtimeDirectory:failRuntimeDirectory,saveFlowchartCam:false});
 await expect(simulation.locator('#vq43-neurocle-progress')).toContainText('Neuro-R SDK 로드 실패');
 await expect(manual).toBeVisible();
 await manual.fill('D:\\Alternative\\Neuro-R');
 await simulation.locator('[data-neuro-action="load"]').click();
 await expect.poll(() => requests.filter(request => request.path === '/api/neurocle/load').at(-1)?.body.runtimeDirectory).toBe('D:\\Alternative\\Neuro-R');
 verifyUiControls('data-neuro-field=saveFlowchartCam', 'data-neuro-field=runtimeDirectory');
});

test('Neurocle distinguishes a legacy Agent from an SDK discovery failure',async({page})=>{
 await open(page,true,{legacySdk:true});
 await page.locator('[data-vq-mode="neurocle"]').click();
 const simulation=page.locator('.vq43-neurocle-page');
 await expect(simulation.locator('#vq43-neuro-agent-badge')).toContainText('Agent 업데이트 필요');
 await expect(simulation).not.toContainText('SDK 자동 감지 실패');
 await expect(simulation.locator('[data-neuro-field="runtimeDirectory"]')).toBeVisible();
 await expect(simulation.getByRole('button',{name:'Agent 업데이트'})).toBeVisible();
});

test('Neurocle tab opens a separate settings screen without requiring VPDL or claiming that models are loaded',async({page})=>{
 const requests=await open(page);
 const vpdl=await page.evaluate(()=>localStorage.getItem('visionqc-v4425-simulation-config'));
 await page.locator('[data-vq-mode="neurocle"]').click();
 await expect(page.locator('.vq43-neurocle-page')).toBeVisible();await expect(page.locator('#vq43-page h1')).toHaveText('뉴로클 시뮬레이션');
 await expect(page.locator('[data-neuro-action="load"]')).toBeVisible();
 await expect(page.locator('[data-neuro-action="start"]')).toBeDisabled();
 expect(await page.evaluate(()=>localStorage.getItem('visionqc-v4425-simulation-config'))).toBe(vpdl);
 await page.locator('[data-vq-mode="green"]').click();await expect(page.locator('#vq43-runtime-file-load')).toBeVisible();
 expect(requests.some(r=>r.path==='/api/simulation/start')).toBeFalsy();
});

test('Neurocle models, CPU/GPU, output and same-name image folders persist independently after reload',async({page})=>{
 await open(page);await page.locator('[data-vq-mode="neurocle"]').click();
 await selectWithKeyboard(page.locator('[data-neuro-field="device"]'),'cpu');await page.locator('[data-neuro-field="csvMaxRows"]').fill('250000');
 const first=page.locator('.vq43-neuro-position').first();await first.locator('[data-neuro-model-field="path"]').fill('C:\\Models\\Crack.net');
 await first.locator('[data-neuro-action="model-add"]').click();await expect(first.locator('.vq43-neuro-model')).toHaveCount(2);
 await first.locator('[data-neuro-model-field="path"]').last().fill('C:\\Models\\Edge.net');
 for(const path of ['C:\\Images\\Same','D:\\Other\\Same','c:\\images\\same']){await first.locator('[data-neuro-folder-input]').fill(path);await first.locator('[data-neuro-action="images-manual"]').click();}
 await expect(first.locator('.vq43-neuro-roots>div')).toHaveCount(2);await page.locator('[data-neuro-action="save"]').click();
 await expect(page.locator('#vq43-toast')).toContainText('뉴로클 설정을 저장했습니다');
 await page.reload();await expect(page.locator('.vq43-neurocle-page')).toBeVisible();
 await expect(page.locator('[data-neuro-field="device"]')).toHaveValue('cpu');await expect(page.locator('[data-neuro-field="csvMaxRows"]')).toHaveValue('250000');
 expect(await first.locator('[data-neuro-model-field="path"]').evaluateAll(inputs=>inputs.map(input=>input.value))).toEqual(['C:\\Models\\Crack.net','C:\\Models\\Edge.net']);
 await first.locator('[data-neuro-action="images-remove"]').first().click();await expect(first.locator('.vq43-neuro-roots>div')).toHaveCount(1);
 await first.locator('[data-neuro-action="model-remove"]').last().click();await expect(first.locator('.vq43-neuro-model')).toHaveCount(1);
 await expect(first.locator('[data-neuro-model-field="path"]')).toHaveValue('C:\\Models\\Crack.net');
 verifyUiControls('data-neuro-field=device','data-neuro-field=csvMaxRows',
   'data-neuro-model-field=path','data-neuro-action=model-add','data-neuro-folder-input','data-neuro-action=images-manual',
   'data-neuro-action=save','data-neuro-action=images-remove','data-neuro-action=model-remove');
});

test('Neurocle picker uses model file type and multiple folders without starting a VPDL runtime',async({page})=>{
 const requests=await open(page,true);await page.locator('[data-vq-mode="neurocle"]').click();
 const first=page.locator('.vq43-neuro-position').first();
 await first.locator('[data-neuro-action="model-pick"]').click();await expect(first.locator('[data-neuro-model-field="path"]')).toHaveValue('C:\\Models\\inspection.model');
 await first.locator('[data-neuro-action="images-add"]').click();await expect(first.locator('.vq43-neuro-roots>div')).toHaveCount(2);
 await page.locator('[data-neuro-action="runtime-pick"]').click();
 await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('visionqc-neurocle-config-v1'))?.runtimeDirectory))
   .toBe('C:\\Images\\Same');
 await page.locator('[data-neuro-action="output-pick"]').click();
 await expect(page.locator('[data-neuro-field="outputRoot"]')).toHaveValue('C:\\Images\\Same');
 verifyUiControls('data-neuro-action=model-pick', 'data-neuro-action=images-add',
   'data-neuro-action=runtime-pick', 'data-neuro-action=output-pick');
 expect(requests.find(r=>r.path==='/api/pick/start'&&r.body.kind==='file').body.fileType).toBe('neurocle-model');
 expect(requests.find(r=>r.path==='/api/pick/start'&&r.body.kind==='folder').body.multiple).toBe(true);
 expect(requests.filter(r=>r.path==='/api/runtime/preload'||r.path==='/api/simulation/start')).toHaveLength(0);
});

test('Neurocle survives corrupt saved data and treats model names as text in both themes',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('visionqc-neurocle-config-v1','{"positions":[]}'));
 await open(page);await page.locator('[data-vq-mode="neurocle"]').click();
 await page.locator('[data-neuro-model-field="path"]').first().fill('<img src=x onerror="window.neuroInjected=true">');
 await page.locator('[data-neuro-action="model-add"]').first().click();expect(await page.evaluate(()=>window.neuroInjected)).toBeUndefined();
 await page.locator('[data-vq-action="theme-toggle"]').first().click();await expect(page.locator('[data-neuro-field="device"]')).toBeVisible();
 const overflow=await page.locator('.vq43-neurocle-page').evaluate(node=>node.scrollWidth>node.clientWidth+2);expect(overflow).toBe(false);
});

test('Neurocle loads actual class metadata, sends policy and output settings to its own API and can stop',async({page})=>{
 const requests=await open(page,true);await page.locator('[data-vq-mode="neurocle"]').click();
 const cards=page.locator('.vq43-neuro-position');for(let i=1;i<await cards.count();i++)await cards.nth(i).locator('[data-neuro-enabled]').uncheck();
 await page.locator('[data-neuro-field="outputRoot"]').fill('C:\\Output');await page.locator('[data-neuro-field="device"]').selectOption('cpu');
 const first=cards.first();await first.locator('[data-neuro-model-field="path"]').fill('C:\\model.net');
 await page.locator('[data-neuro-action="load"]').click();await expect(first.locator('.vq43-neuro-policy')).toBeVisible();
 await first.locator('[data-neuro-model-field="okClasses"]').fill('0');await first.locator('[data-neuro-model-field="policyConfirmed"]').check();
 await page.locator('[data-neuro-action="start"]').click();await expect(page.locator('[data-neuro-action="stop"]')).toBeEnabled();
 const start=requests.find(r=>r.path==='/api/neurocle/start');expect(start.body.positions).toHaveLength(1);expect(start.body).toMatchObject({outputRoot:'C:\\Output'});expect(start.body.positions[0].models[0].path).toBe('C:\\model.net');expect(start.body.positions[0].models[0].okClasses).toEqual([0]);expect(start.body.positions[0].models[0].policyConfirmed).toBe(true);expect(start.body.deviceIndex).toBe(0);expect(start.body.csvMaxRows).toBe(1000000);expect(start.body.namingProfile).toBeTruthy();
 await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('settings'));const beforePick=requests.filter(r=>r.path==='/api/pick/start').length;await page.locator('[data-vq-action="choose-result"]').first().click();expect(requests.filter(r=>r.path==='/api/pick/start')).toHaveLength(beforePick);
 await page.evaluate(()=>window.__VISIONQC_DEBUG__.setPage('simulation'));await page.locator('[data-neuro-action="stop"]').click();await expect(page.locator('#vq43-neurocle-progress')).toContainText('중지됨');
 expect(requests.some(r=>r.path==='/api/neurocle/stop')).toBe(true);
 expect(requests.some(r=>r.path==='/api/simulation/start'||r.path==='/api/runtime/preload')).toBe(false);
 verifyUiControls('data-neuro-enabled','data-neuro-field=outputRoot','data-neuro-model-field=path',
   'data-neuro-model-field=okClasses','data-neuro-action=stop');
});

test('Neurocle progress polling preserves the active form and typed input',async({page})=>{
 await open(page,true);await page.locator('[data-vq-mode="neurocle"]').click();
 const field=page.locator('[data-neuro-model-field="path"]').first();await field.fill('C:\\typed-model.net');const node=await field.elementHandle();await field.focus();
 await page.waitForTimeout(2300);expect(await field.evaluate((value,original)=>value===original,node)).toBe(true);await expect(field).toBeFocused();await expect(field).toHaveValue('C:\\typed-model.net');
});

test('Neurocle sends the selected GPU, CSV, image and anomaly settings', async ({ page }) => {
 const requests = await open(page, true, { modelType: 7 });
 await page.locator('[data-vq-mode="neurocle"]').click();
 await enableFirstNeuroclePosition(page);
 const field = name => page.locator('[data-neuro-field="' + name + '"]');
 // GPU and the threshold flag are the defaults, so change each value with real input.
 await selectWithKeyboard(field('device'), 'cpu');
 await selectWithKeyboard(field('device'), 'gpu');
 await field('deviceIndex').fill('2');
 await selectWithKeyboard(field('channels'), '1');
 await field('thresholdFlag').uncheck();
 await field('fp16').check();
 await field('csvMaxRows').fill('8');
 await field('csvSplitByDate').check();

 const model = page.locator('.vq43-neuro-model').first();
 await model.locator('[data-neuro-model-field="path"]').fill('C:\\anomaly.net');
 await page.locator('[data-neuro-action="load"]').click();
 const policy = model.locator('.vq43-neuro-policy');
 await expect(policy).toContainText('이상 분류');
 await policy.locator('[data-neuro-model-field="anomalyThreshold"]').fill('28.5');
 await policy.locator('[data-neuro-model-field="scoreScale"]').fill('100');
 const confirmed = policy.locator('[data-neuro-model-field="policyConfirmed"]');
 await confirmed.check();
 await policy.locator('[data-neuro-model-field="anomalyThreshold"]').fill('29.5');
 await expect(confirmed).not.toBeChecked();
 await expect(page.locator('[data-neuro-action="start"]')).toBeDisabled();
 await confirmed.check();
 await page.locator('[data-neuro-action="start"]').click();

 await expect.poll(() => requests.find(request => request.path === '/api/neurocle/start')?.body)
   .toMatchObject({ device: 'gpu', deviceIndex: 2, channels: 1, thresholdFlag: false,
     fp16: true, csvMaxRows: 8, csvSplitByDate: true });
 expect(requests.find(request => request.path === '/api/neurocle/start').body.positions[0].models[0])
   .toMatchObject({ anomalyThreshold: 29.5, scoreScale: 100, policyConfirmed: true });
 verifyUiControls('data-neuro-field=device', 'data-neuro-field=deviceIndex', 'data-neuro-field=channels',
   'data-neuro-field=thresholdFlag', 'data-neuro-field=fp16', 'data-neuro-field=csvMaxRows',
   'data-neuro-field=csvSplitByDate', 'data-neuro-model-field=anomalyThreshold',
   'data-neuro-model-field=scoreScale', 'data-neuro-model-field=policyConfirmed',
   'data-neuro-action=load', 'data-neuro-action=start');
});

test('Neurocle labels runtime, device and model inputs with tooltip help',async({page})=>{
 await open(page,true);
 await page.locator('[data-vq-mode="neurocle"]').click();
 const panel=page.locator('.vq43-neurocle-page');
 await expect(panel.locator('#vq43-neurocle-connection')).toContainText('SDK 자동 감지 실패');
 for(const selector of ['[data-neuro-action="runtime-pick"]','[data-neuro-field="device"]',
                       '[data-neuro-model-field="path"]','[data-neuro-action="model-pick"]']){
  await expect(panel.locator(selector).first()).toHaveAttribute('title',/\S/);
 }
 await panel.locator('[data-neuro-field="device"]').selectOption('cpu');
 await expect(panel.locator('[data-neuro-field="device"]')).toHaveValue('cpu');
 await panel.locator('[data-neuro-model-field="path"]').first().fill('C:\\Fixtures\\sample.net');
 await expect(panel.locator('[data-neuro-model-field="path"]').first()).toHaveValue('C:\\Fixtures\\sample.net');
});

test('Flowchart exposes its real branch labels and requires explicit policy confirmation', async ({ page }) => {
 const requests = await open(page, true, { flowchartStages: ['Crack', 'FoilDamage'].map((defectLabel, modelIndex) =>
   ({ modelIndex, okIndex: 0, defectIndex: 1, defectLabel })) });
 await page.locator('[data-vq-mode="neurocle"]').click();
 await enableFirstNeuroclePosition(page);
 await page.locator('[data-neuro-model-field="path"]').first().fill('C:\\Fixtures\\Graph.nrfc');
 await page.locator('[data-neuro-action="load"]').click();
 const policy = page.locator('.vq43-neuro-policy').first();
 await expect(policy).toContainText('Flowchart');
 await expect(policy).toContainText('Crack → FoilDamage');
 await expect(policy).toContainText('최대 불량 확률');
 await expect(policy.locator('[data-neuro-model-field="okClasses"]')).toHaveCount(0);
 const start = page.locator('[data-neuro-action="start"]');
 await expect(start).toBeDisabled();
 await policy.getByLabel('판정 기준 확인').check();
 await start.click();
 await expect.poll(() => requests.find(request => request.path === '/api/neurocle/start')?.body.positions[0].models[0])
   .toMatchObject({ path: 'C:\\Fixtures\\Graph.nrfc', policyConfirmed: true });
});

test('Neurocle persists heatmap settings and applies edits at start without reloading models', async ({ page }) => {
 const requests = await open(page, true);
 await page.locator('[data-vq-mode="neurocle"]').click();
 const heatmap = page.locator('.vq43-sim-option-section').filter({ has: page.getByRole('heading', { name: 'Heatmap', exact: true }) });
 const alpha = heatmap.getByRole('spinbutton', {name: /불투명도/});
 const cut = heatmap.getByRole('spinbutton', {name: /표시 하한/});
 await expect(alpha).toHaveValue('55');
 await expect(cut).toHaveValue('25');
 await alpha.fill('0');
 await cut.fill('0');
 await cut.press('Tab');
 await page.reload();
 await page.waitForFunction(() => window.__VISIONQC_DEBUG__?.analysisRestoreReady());
 await page.evaluate(() => window.__VISIONQC_DEBUG__.setPage('simulation'));
 await expect(alpha).toHaveValue('0');
 await expect(cut).toHaveValue('0');
 await enableFirstNeuroclePosition(page);
 await page.locator('[data-neuro-model-field="path"]').first().fill('C:\\Fixtures\\heatmap.net');
 await page.locator('[data-neuro-action="load"]').click();
 const policy = page.locator('.vq43-neuro-policy').first();
 await policy.locator('[data-neuro-model-field="okClasses"]').fill('0');
 await policy.locator('[data-neuro-model-field="policyConfirmed"]').check();
 await alpha.fill('101');
 await alpha.press('Tab');
 await expect(alpha).toHaveValue('100');
 await cut.fill('87');
 await page.locator('[data-neuro-action="start"]').click();
 await expect.poll(() => requests.find(request => request.path === '/api/neurocle/start')?.body)
   .toMatchObject({heatmapAlpha:100, heatmapAlphaCut:87, saveFlowchartCam:true});
 expect(requests.filter(request => request.path === '/api/neurocle/load')).toHaveLength(1);
 verifyUiControls('data-neuro-field=heatmapAlpha', 'data-neuro-field=heatmapAlphaCut');
});

async function enableFirstNeuroclePosition(page) {
 const cards = page.locator('.vq43-neuro-position');
 for (let index = 1; index < await cards.count(); index++) {
   await cards.nth(index).locator('[data-neuro-enabled]').uncheck();
 }
}

async function startNeurocle(page){
 await page.locator('[data-vq-mode="neurocle"]').click();
 await enableFirstNeuroclePosition(page);
 await page.locator('[data-neuro-model-field="path"]').first().fill('C:\\model.net');
 await page.locator('[data-neuro-action="load"]').click();
 const policy=page.locator('.vq43-neuro-policy').first();
 await policy.locator('[data-neuro-model-field="okClasses"]').fill('0');
 await policy.locator('[data-neuro-model-field="policyConfirmed"]').check();
 await page.locator('[data-neuro-action="start"]').click();
}

async function waitForNextStatusPoll(requests){
 const count=()=>requests.filter(request=>request.path==='/api/status').length;
 const observed=count();
 await expect.poll(count).toBeGreaterThan(observed);
}

test('Neurocle reconciles a completed run without observing running status',async({page})=>{
 const completed={busy:false,stage:'completed',processed:1,total:1};
 const requests=await open(page,true,{startStatuses:[
  {...completed,jobId:'previous-job',runId:'previous-run',historyDecision:'saved'},
  {...completed,jobId:'start-job',runId:'fast-run',historyDecision:'pending'}
 ]});
 const binds=[];
 await page.route('http://127.0.0.1:*/api/neurocle/analysis',async route=>{
  binds.push(route.request().postDataJSON().runId);
  await route.fulfill({json:{ok:true,completed:true,analysisId:'fast-analysis'}});
 });
 await page.route('http://127.0.0.1:*/api/analysis/**',route=>route.fulfill({json:{
  ok:true,completed:true,result:{rawRowCount:1,recordCount:1,tools:[],positionSummaries:[]},page:{records:[]}
 }}));
 await startNeurocle(page);
 await expect(page.locator('#vq43-history-save-prompt')).toHaveAttribute('data-run-id','fast-run');
 await expect.poll(()=>binds,{timeout:5000}).toEqual(['fast-run']);
 await expect.poll(()=>page.evaluate(()=>window.__VISIONQC_DEBUG__.agentAnalysisSnapshot().total)).toBe(1);
 await waitForNextStatusPoll(requests);
 expect(binds).toEqual(['fast-run']);
 expect(requests.filter(request=>request.path==='/api/neurocle/start')).toHaveLength(1);
});

test('Neurocle simulation saves and opens the current result even when the dashboard shows an older run', async ({ page }) => {
 const status = { busy: false, stage: 'completed', processed: 1, total: 1, historyDecision: 'saved' };
 const statuses = [{ ...status, jobId: 'start-job', runId: 'first-run' }];
 const requests = await open(page, true, { startStatuses: statuses });
 const opened = [];
 await page.route('http://127.0.0.1:*/api/neurocle/analysis', async route => {
   const { runId } = route.request().postDataJSON();
   opened.push(runId);
   await route.fulfill({ json: { ok: true, completed: true, analysisId: runId + '-analysis' } });
 });
 await page.route('http://127.0.0.1:*/api/analysis/**', route => route.fulfill({ json: {
   ok: true, completed: true, result: { rawRowCount: 1, recordCount: 1, tools: [], positionSummaries: [] },
   page: { records: [] },
 } }));
 await startNeurocle(page);
 await expect.poll(() => opened).toEqual(['first-run']);
 await expect.poll(() => page.evaluate(() => window.__VISIONQC_DEBUG__.agentAnalysisSnapshot().total)).toBe(1);
 statuses.push({ ...status, jobId: 'another-job', runId: 'current-run' });
 await waitForNextStatusPoll(requests);
 await page.locator('[data-neuro-action="history"]').click();
 await expect.poll(() => requests.find(request => request.path === '/api/neurocle/save-history')?.body)
   .toEqual({ runId: 'current-run', decision: 'save' });
 await page.route('http://127.0.0.1:*/api/neurocle/analysis', route =>
   route.fulfill({ json: { ok: false, error: '검사 결과 연결 실패' } }), { times: 1 });
 await page.locator('[data-neuro-action="results"]').click();
 await expect(page.locator('#vq43-toast')).toContainText('검사 결과 연결 실패');
 await expect(page.locator('body')).toHaveAttribute('data-vq-page', 'simulation');
 await page.locator('[data-neuro-action="results"]').click();
 await expect.poll(() => opened).toEqual(['first-run', 'current-run']);
 await expect(page.locator('body')).toHaveAttribute('data-vq-page', 'main');
 verifyUiControls('data-neuro-action=history', 'data-neuro-action=results');
});

for(const [stage,label] of [['failed','실패'],['cancelled','중지됨']]){
 test(`Neurocle does not bind an unobserved run that is immediately ${stage}`,async({page})=>{
  const requests=await open(page,true,{startStatuses:[
   {busy:false,stage,processed:0,total:1,jobId:'start-job',runId:'unobserved-run'}
  ]});
  await startNeurocle(page);
  await expect(page.locator('#vq43-neurocle-progress')).toContainText(label);
  await waitForNextStatusPoll(requests);
  expect(requests.filter(request=>request.path==='/api/neurocle/analysis')).toHaveLength(0);
 });
}

test('Neurocle requires a matching loaded device and counts image errors separately',async({page})=>{
 const requests=await open(page,true,{reportDevice:true,startStatuses:[{
  busy:false,stage:'completed',runId:'fixture-run',processed:3,total:4,failed:1,failures:[{position:'AN(TOP)',fileName:'fixture.svg',kind:'decode',message:'fixture unreadable image'}]
 }]});
 await page.locator('[data-vq-mode="neurocle"]').click();
 await enableFirstNeuroclePosition(page);
 const field=name=>page.locator('[data-neuro-field="'+name+'"]'),action=name=>page.locator('[data-neuro-action="'+name+'"]');
 const index=field('deviceIndex'),state=page.locator('#vq43-neuro-model-state'),first=page.locator('.vq43-neuro-position').first();
 await index.fill('2');await first.locator('[data-neuro-model-field="path"]').fill('C:/fixture/model.net');
 const confirm=first.locator('[data-neuro-model-field="policyConfirmed"]');
 await action('load').click();await confirm.check();await expect(action('start')).toBeEnabled();
 await index.fill('3');await expect(state).toContainText('다시 로드');await expect(action('start')).toBeDisabled();
 await index.fill('2');await expect(action('start')).toBeEnabled();
 await field('device').selectOption('cpu');await expect(index).toBeDisabled();await expect(index).toHaveValue('0');
 await expect(action('start')).toBeDisabled();await expect(state).toContainText('다시 로드');
 await action('load').click();await expect(state).toHaveText('로드 완료');await confirm.check();await expect(action('start')).toBeEnabled();
 expect(requests.filter(r=>r.path==='/api/neurocle/load').at(-1).body).toMatchObject({device:'cpu',deviceIndex:0});
 await field('device').selectOption('gpu');await expect(index).toBeEnabled();await expect(index).toHaveValue('2');
 await expect(action('start')).toBeDisabled();await field('device').selectOption('cpu');
 await action('start').click();await expect(page.locator('#vq43-neurocle-progress-count')).toHaveText('4 / 4');
 await expect(page.locator('#vq43-neurocle-progress-pct')).toHaveText('100.00%');
 await expect(page.locator('#vq43-neuro-processed')).toHaveText('3');await expect(page.locator('#vq43-neuro-failed')).toHaveText('1');
 await expect(page.locator('#vq43-neurocle-progress')).toContainText('fixture unreadable image');
 await expect(action('results')).toBeEnabled();
});

const parallelAgent = { capabilities: ['netParallelism', 'benchmark'], maxParallelism: 5 };

test('Neurocle bounds .net parallelism, runs .nrfc and mixed models sequentially and keeps the saved .net choice', async ({ page }) => {
 const requests = await open(page, true, { runtime: parallelAgent });
 await page.locator('[data-vq-mode="neurocle"]').click();
 await enableFirstNeuroclePosition(page);
 const parallelism = page.locator('[data-neuro-field="parallelism"]');
 const note = page.locator('#vq43-neuro-parallelism-note');
 const first = page.locator('.vq43-neuro-position').first();
 const modelPath = first.locator('[data-neuro-model-field="path"]');
 const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('visionqc-neurocle-config-v1'))?.parallelism);
 const loads = () => requests.filter(request => request.path === '/api/neurocle/load');
 await expect(parallelism).toHaveAttribute('title', /\.nrfc/);
 // No model selected: safe default 1 and the control stays locked.
 await expect(parallelism).toBeDisabled();
 await expect(parallelism).toHaveValue('1');
 await expect(note).toContainText('1(순차)');
 // .net only: the value is bounded to 1–5 and persisted.
 await modelPath.first().fill('C:\\Fixtures\\Crack.net');
 await expect(parallelism).toBeEnabled();
 await parallelism.fill('9');
 await parallelism.press('Tab');
 await expect(parallelism).toHaveValue('5');
 await parallelism.fill('3');
 await parallelism.press('Tab');
 await expect(parallelism).toHaveValue('3');
 await expect.poll(saved).toBe(3);
 // .nrfc forces sequential requests without discarding the saved .net preference.
 await modelPath.first().fill('C:\\Fixtures\\Graph.nrfc');
 await expect(parallelism).toBeDisabled();
 await expect(parallelism).toHaveValue('1');
 await expect(note).toContainText('.nrfc');
 await expect(note).toContainText('3');
 expect(await saved()).toBe(3);
 await page.locator('[data-neuro-action="load"]').click();
 await expect.poll(() => loads().at(-1)?.body.parallelism).toBe(1);
 await modelPath.first().fill('C:\\Fixtures\\Crack.net');
 await expect(parallelism).toBeEnabled();
 await expect(parallelism).toHaveValue('3');
 // Mixed .net + .nrpd is also sequential; removing the .nrpd model restores the saved value.
 await first.locator('[data-neuro-action="model-add"]').click();
 await modelPath.last().fill('C:\\Fixtures\\Edge.nrpd');
 await expect(parallelism).toBeDisabled();
 await expect(parallelism).toHaveValue('1');
 await first.locator('[data-neuro-action="model-remove"]').last().click();
 await expect(parallelism).toBeEnabled();
 await expect(parallelism).toHaveValue('3');
 await page.reload();
 await page.waitForFunction(() => window.__VISIONQC_DEBUG__?.analysisRestoreReady());
 await page.evaluate(() => window.__VISIONQC_DEBUG__.setPage('simulation'));
 await expect(parallelism).toHaveValue('3');
 await expect(parallelism).toBeEnabled();
 // The load request carries the bounded value with the selected device.
 await page.locator('[data-neuro-action="load"]').click();
 await expect.poll(() => loads().at(-1)?.body).toMatchObject({ parallelism: 3, device: 'gpu' });
 const loadCount = loads().length;
 const policy = page.locator('.vq43-neuro-policy').first();
 await policy.locator('[data-neuro-model-field="okClasses"]').fill('0');
 await policy.locator('[data-neuro-model-field="policyConfirmed"]').check();
 // Changing the count after loading neither invalidates readiness nor requires another load.
 await parallelism.fill('2');
 await parallelism.press('Tab');
 await expect(page.locator('#vq43-neuro-model-state')).toHaveText('로드 완료');
 await expect(page.locator('[data-neuro-action="start"]')).toBeEnabled();
 await page.locator('[data-neuro-action="start"]').click();
 await expect.poll(() => requests.find(request => request.path === '/api/neurocle/start')?.body)
   .toMatchObject({ parallelism: 2, device: 'gpu', deviceIndex: 0 });
 expect(loads()).toHaveLength(loadCount);
 verifyUiControls('data-neuro-field=parallelism', 'data-neuro-model-field=path',
   'data-neuro-action=model-add', 'data-neuro-action=model-remove', 'data-neuro-action=load',
   'data-neuro-action=start');
});

test('Neurocle keeps an Agent without netParallelism sequential and preserves the saved .net choice', async ({ page }) => {
 await page.addInitScript(() => localStorage.setItem('visionqc-neurocle-config-v1', JSON.stringify({ parallelism: 3 })));
 const requests = await open(page, true);
 await page.locator('[data-vq-mode="neurocle"]').click();
 await enableFirstNeuroclePosition(page);
 const parallelism = page.locator('[data-neuro-field="parallelism"]');
 const note = page.locator('#vq43-neuro-parallelism-note');
 await page.locator('[data-neuro-model-field="path"]').first().fill('C:\\model.net');
 await expect(note).toContainText('Agent 업데이트');
 await expect(note).toContainText('3');
 await expect(parallelism).toBeDisabled();
 await expect(parallelism).toHaveValue('1');
 await page.locator('[data-neuro-action="load"]').click();
 const policy = page.locator('.vq43-neuro-policy').first();
 await policy.locator('[data-neuro-model-field="okClasses"]').fill('0');
 await policy.locator('[data-neuro-model-field="policyConfirmed"]').check();
 await page.locator('[data-neuro-action="start"]').click();
 await expect.poll(() => requests.find(request => request.path === '/api/neurocle/start')?.body.parallelism).toBe(1);
 expect(requests.find(request => request.path === '/api/neurocle/load').body.parallelism).toBe(1);
 expect(await page.evaluate(() => JSON.parse(localStorage.getItem('visionqc-neurocle-config-v1'))?.parallelism)).toBe(3);
});

test('Neurocle shows the benchmark summary only after completion and names the report without its local path', async ({ page }) => {
 const benchmark = { mode: 'parallel', device: 'gpu', deviceIndex: 0, parallelism: 3, effectiveParallelism: 1, loadMs: 1250,
   elapsedMs: 4000, predictMs: 3200, processed: 3, failed: 1, total: 4, toolExecutions: 9,
   imagesPerSecond: 0.75, reportFile: 'C:\\Output\\Neurocle\\benchmark-report-bench-run.json' };
 const statuses = [{ busy: true, stage: 'running', jobId: 'start-job', runId: 'bench-run', processed: 1, total: 4, benchmark }];
 const requests = await open(page, true, { startStatuses: statuses });
 await page.route('http://127.0.0.1:*/api/neurocle/analysis', route =>
   route.fulfill({ json: { ok: true, completed: true, analysisId: 'bench-analysis' } }));
 await page.route('http://127.0.0.1:*/api/analysis/**', route => route.fulfill({ json: {
   ok: true, completed: true, result: { rawRowCount: 3, recordCount: 3, tools: [], positionSummaries: [] },
   page: { records: [] },
 } }));
 await startNeurocle(page);
 const summary = page.locator('#vq43-neuro-benchmark');
 await expect(page.locator('#vq43-neuro-stage')).toHaveText('검사 중');
 await expect(summary).toBeHidden();
 statuses.push({ busy: false, stage: 'completed', jobId: 'start-job', runId: 'bench-run', processed: 3, failed: 1, total: 4, benchmark });
 await waitForNextStatusPoll(requests);
 await expect(summary).toBeVisible();
 for (const text of ['parallel', 'GPU 0', '동시 1 (요청 3)', '로드 1.25s', '검사 4.00s', '추론 요청 3.20s', '0.75 img/s',
   '성공 3', '오류 1', '전체 4', 'Tool 실행 9', 'benchmark-report-bench-run.json', 'Output 폴더'])
  await expect(summary).toContainText(text);
 await expect(summary).not.toContainText('C:\\Output');
 expect(requests.some(request => /benchmark|report/i.test(request.path))).toBe(false);
});

for (const [name, report, expected] of [
 ['a compact report error', { reportError: 'C:\\Output\\Neurocle\\benchmark-report.json 쓰기 거부됨' }, 'benchmark-report.json 쓰기 거부됨'],
 ['an absent report', {}, '리포트 파일 없음']]) {
 test(`Neurocle benchmark shows ${name} and labels unconfirmed parallelism as requested`, async ({ page }) => {
  const benchmark = { parallelism: 2, elapsedMs: 1000, processed: 1, ...report };
  await open(page, true, { startStatuses: [{ busy: false, stage: 'completed', jobId: 'start-job',
    runId: 'report-run', processed: 1, total: 1, benchmark }] });
  await startNeurocle(page);
  const summary = page.locator('#vq43-neuro-benchmark');
  await expect(summary).toBeVisible();
  await expect(summary).toContainText('요청 동시 2');
  await expect(summary).toContainText(expected);
  await expect(summary).not.toContainText('C:\\Output');
 });
}

test('Neurocle hides a completed benchmark whose values are not usable', async ({ page }) => {
 const requests = await open(page, true, { startStatuses: [{ busy: false, stage: 'completed', jobId: 'start-job',
   runId: 'odd-run', processed: 1, total: 1, benchmark: { parallelism: 9, elapsedMs: 'fast', processed: -1 } }] });
 await startNeurocle(page);
 await expect(page.locator('#vq43-neuro-stage')).toHaveText('검사 완료');
 await waitForNextStatusPoll(requests);
 await expect(page.locator('#vq43-neuro-benchmark')).toBeHidden();
});

const openVinoReady = { attemptable: true, verified: false, deviceType: 'DEVICE_OPEN_VINO_CPU', reason: '시도 가능' };

test('Neurocle offers OpenVINO CPU when attemptable, loads it at index 0 sequentially and explains a disabled Start', async ({ page }) => {
 const requests = await open(page, true, { reportDevice: true, runtime: { ...parallelAgent, openvino: openVinoReady } });
 await page.locator('[data-vq-mode="neurocle"]').click();
 await enableFirstNeuroclePosition(page);
 const field = name => page.locator(`[data-neuro-field="${name}"]`), action = name => page.locator(`[data-neuro-action="${name}"]`);
 const reason = page.locator('#vq43-neuro-start-reason');
 await page.locator('.vq43-neuro-position').first().locator('[data-neuro-model-field="path"]').fill('C:\\model.net');
 await field('deviceIndex').fill('2');
 await expect(page.locator('#vq43-neuro-openvino-note')).toContainText('검증되지 않았습니다');
 await expect(page.locator('#vq43-neuro-openvino-note')).toContainText('.net/.nrfc');
 await expect(field('device')).toHaveAttribute('title', /OpenVINO CPU.*자동 전환하지 않습니다/);
 await expect(reason).toContainText('Runtime File Load');
 await field('device').selectOption('openvino-cpu');
 await expect(field('deviceIndex')).toBeDisabled(); await expect(field('deviceIndex')).toHaveValue('0');
 await expect(field('parallelism')).toBeDisabled(); await expect(field('parallelism')).toHaveValue('1');
 await action('load').click();
 await expect.poll(() => requests.filter(r => r.path === '/api/neurocle/load').at(-1)?.body).toMatchObject({ device: 'openvino-cpu', deviceIndex: 0, parallelism: 1 });
 // Runtime File Load clears the confirmation: Start stays disabled and says which model still needs it.
 await expect(action('start')).toBeDisabled();
 await expect(reason).toContainText('판정 기준 확인');
 await expect(action('start')).toHaveAttribute('title', /판정 기준 확인/);
 const policy = page.locator('.vq43-neuro-policy').first();
 await policy.locator('[data-neuro-model-field="okClasses"]').fill('0');
 await policy.locator('[data-neuro-model-field="policyConfirmed"]').check();
 await expect(action('start')).toBeEnabled(); await expect(reason).toBeHidden();
 // Another device is never a silent reuse of the OpenVINO load.
 await field('device').selectOption('gpu');
 await expect(action('start')).toBeDisabled(); await expect(reason).toContainText('다시 실행');
 await field('device').selectOption('openvino-cpu');
 await action('start').click();
 await expect.poll(() => requests.filter(r => r.path === '/api/neurocle/start').at(-1)?.body).toMatchObject({ device: 'openvino-cpu', deviceIndex: 0, parallelism: 1 });
});

test('Neurocle keeps OpenVINO CPU unavailable with the Agent reason when it is not attemptable', async ({ page }) => {
 await open(page, true, { runtime: { openvino: { attemptable: false, verified: false, deviceType: '', reason: 'SDK C# API의 DevType에 DEVICE_OPEN_VINO_CPU가 없습니다.' } } });
 await page.locator('[data-vq-mode="neurocle"]').click();
 await expect(page.locator('[data-neuro-field="device"] option[value="openvino-cpu"]')).toHaveJSProperty('disabled',true);
 await expect(page.locator('#vq43-neuro-openvino-note')).toContainText('DevType');
 await expect(page.locator('#vq43-neuro-start-reason')).toContainText('Runtime File Load');
});
