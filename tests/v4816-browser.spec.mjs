import {test,expect,verifyUiControls} from './ui-regression-fixture.mjs';
import {readFileSync} from 'node:fs';
const agentVersion=JSON.parse(readFileSync(new URL('../RELEASE_MANIFEST.json',import.meta.url))).agentVersion;
async function open(page){
 await page.route('http://127.0.0.1:*/api/**',route=>route.abort());
 await page.goto('/index.html?vqDebug=1&browserRegression=1');
 await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
}

test('NG registrations preserve same-name different roots, refresh new cells, restore and remove one root only',async({page})=>{
 await open(page);
 const before=await page.evaluate(async()=>{
  const d=window.__VISIONQC_DEBUG__,root=await navigator.storage.getDirectory();
  const paths=[];
  for(const name of ['one','two']){const p=await root.getDirectoryHandle(name,{create:true});const dir=await p.getDirectoryHandle('SameName',{create:true});paths.push(dir);
   const h=await dir.getFileHandle('20260203080000_P163GG22M2100001.png',{create:true});const w=await h.createWritable();await w.write('fixture');await w.close();}
  for(const dir of paths){window.showDirectoryPicker=async()=>dir;await d.chooseNgPositionFolder('AN(TOP)');}
  window.showDirectoryPicker=async()=>paths[0];await d.chooseNgPositionFolder('AN(TOP)');
  const h=await paths[1].getFileHandle('20260203080001_P163GG22M2100002.png',{create:true});const w=await h.createWritable();await w.write('fixture');await w.close();
  // This prior CSV contains only the old ID; refresh must still index the newly added ID.
  await d.seedCsv('Cell ID,Total_result,Crack_result,Crack_score\nP163GG22M2100001,NG,NG,0.8');
  await d.refreshActualNgFolders();d.setPage('settings');await d.saveAnalysisSnapshot();
  return {sources:d.ngSources(),images:d.analysisInputSnapshot().images};
 });
 expect(before.sources).toHaveLength(2);expect(before.images).toHaveLength(3);
 expect(before.images.some(x=>x.cellId==='P163GG22M2100002')).toBe(true);
 await expect(page.locator('.vq4816-ng-source')).toHaveCount(2);
 await page.reload();await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
 await expect(page.locator('.vq4816-ng-source')).toHaveCount(2);
 const removeKey=before.images.find(image=>before.images.filter(other=>other.rootHandleKey===image.rootHandleKey).length===1).rootHandleKey;
 await page.locator(`[data-ng-source="${removeKey}"]`).click();
 await expect(page.locator('.vq4816-ng-source')).toHaveCount(1);
 const after=await page.evaluate(async()=>{
  const d=window.__VISIONQC_DEBUG__,root=await navigator.storage.getDirectory();const p=await root.getDirectoryHandle('one');const dir=await p.getDirectoryHandle('SameName');
  return {images:d.analysisInputSnapshot().images,originalStillPresent:!!await dir.getFileHandle('20260203080000_P163GG22M2100001.png')};
 });expect(after.images).toHaveLength(2);expect(after.originalStillPresent).toBe(true);
 verifyUiControls('data-vq-action=remove-ng-source');
});

test('failed NG refresh leaves all previous registrations and labels intact',async({page})=>{
 await open(page);
 const result=await page.evaluate(async()=>{
  const d=window.__VISIONQC_DEBUG__,root=await navigator.storage.getDirectory();const dir=await root.getDirectoryHandle('unavailable',{create:true});
  const h=await dir.getFileHandle('20260203080000_P163GG22M2100001.png',{create:true});const w=await h.createWritable();await w.write('fixture');await w.close();
  window.showDirectoryPicker=async()=>dir;await d.chooseNgPositionFolder('AN(TOP)');
  const before=d.analysisInputSnapshot().images;await root.removeEntry('unavailable',{recursive:true});
  let failed=false;try{await d.refreshActualNgFolders();}catch{failed=true;}
  return {failed,before,after:d.analysisInputSnapshot().images,sources:d.ngSources()};
 });expect(result.failed).toBe(true);expect(result.after).toEqual(result.before);expect(result.sources).toHaveLength(1);
});

test('viewer previous and next controls stay separate at desktop and small widths with keyboard navigation',async({page})=>{
 await open(page);await page.evaluate(()=>window.__VISIONQC_DEBUG__.openMissSequenceRegression());
 for(const width of [1920,800]){
  await page.setViewportSize({width,height:900});
  const left=await page.locator('#vq43-modal [data-vq-action="modal-prev"]').boundingBox(),right=await page.locator('#vq43-modal [data-vq-action="modal-next"]').boundingBox();
  expect(right.x-left.x-left.width).toBeGreaterThan(24);expect(Math.abs(right.y-left.y)).toBeLessThan(2);
 }
 const index=()=>page.evaluate(()=>window.__VISIONQC_DEBUG__.modalSequenceSnapshot().index);
 await expect.poll(index).toBe(0);
 await page.locator('#vq43-modal [data-vq-action="modal-next"]').click();
 await expect.poll(index).toBe(1);
 await page.locator('#vq43-modal [data-vq-action="modal-prev"]').click();
 await expect.poll(index).toBe(0);
 await page.keyboard.press('ArrowRight');
 await expect.poll(index).toBe(1);
 verifyUiControls('data-vq-action=modal-next','data-vq-action=modal-prev');
});

test('simulation folder addition retains previous paths, deduplicates and preserves cancel',async({page})=>{
 const choices=[{ok:true,paths:['C:\\A','D:\\B']},{ok:true,paths:['E:\\C','c:\\a']},{ok:false,path:''}];let picks=0;
 await page.route('http://127.0.0.1:*/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  const json=path==='/api/status'?{ok:true,agentVersion,vpdlAvailable:true,instanceId:'test',gpuDeviceIndices:[0,1],state:{running:false}}:path==='/api/pick/start'?choices[picks++]:{ok:true};
  await route.fulfill({json});
 });
 await page.goto('/index.html?vqDebug=1&browserRegression=1');await page.waitForFunction(()=>window.__VISIONQC_DEBUG__?.analysisRestoreReady());
 await page.evaluate(()=>window.__VISIONQC_DEBUG__.openSimulation());
 await page.locator('[data-vq-action="simulation-mode"][data-vq-mode="green"]').click();
 await expect(page.locator('[data-vq-action="simulation-mode"][data-vq-mode="green"]')).toHaveAttribute('aria-pressed','true');
 const row=page.locator('.vq43-sim-path').filter({has:page.locator('input[data-sim-field="greenImageRoot"]')}).first();
 await expect(row.locator('button').first()).toBeEnabled();await row.locator('button').first().click();
 await expect(row.locator('input')).toHaveValue('C:\\A; D:\\B');
 await row.locator('[data-sim-append="1"]').click();await expect(row.locator('input')).toHaveValue('C:\\A; D:\\B; E:\\C');
 await row.locator('[data-sim-append="1"]').click();await expect(row.locator('input')).toHaveValue('C:\\A; D:\\B; E:\\C');
 const request=await page.evaluate(()=>window.__VISIONQC_DEBUG__.simulationRequestSnapshot());
 expect(request.positions[0].greenImageRoots).toEqual(['C:\\A','D:\\B','E:\\C']);
 expect(picks).toBe(3);
 verifyUiControls('data-vq-action=simulation-mode','data-vq-action=simulation-browse');
});

test('miss navigation preserves the zoomed and dragged viewport until reset or close',async({page})=>{
 await open(page);
 const start=()=>page.evaluate(()=>window.__VISIONQC_DEBUG__.openMissSequenceRegression());
 await start();
 const viewport=page.locator('#vq43-modal-viewport'),image=page.locator('#vq43-modal-zoom-image');
 await viewport.hover();await page.mouse.wheel(0,-120);
 await expect(page.locator('#vq43-modal-zoom-value')).toHaveText('116%');
 const box=await viewport.boundingBox();
 await page.mouse.move(box.x+80,box.y+80);await page.mouse.down();await page.mouse.move(box.x+124,box.y+111);await page.mouse.up();
 const transform=()=>image.evaluate(el=>el.style.transform);
 const before=await transform();expect(before).toContain('44px, 31px');
 await page.keyboard.press('ArrowDown');
 await expect(page.locator('.vq43-modal-head strong')).toContainText('MISS-CELL-002');
 expect(await transform()).toBe(before);
 await page.locator('[data-vq-action="modal-prev"]').click();expect(await transform()).toBe(before);
 await page.locator('[data-vq-action="modal-reset"]').click();expect(await transform()).toBe('translate(0px, 0px) scale(1)');
 await viewport.hover();await page.mouse.wheel(0,-120);await expect(page.locator('#vq43-modal-zoom-value')).toHaveText('116%');
 await page.keyboard.press('Escape');await start();expect(await transform()).toBe('translate(0px, 0px) scale(1)');
});

test('history retains the selected tool and crop through gaps, stale responses and explicit OFF',async({page})=>{
 await open(page);
 const url=(name)=>'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="420" height="260"><title>'+name+'</title></svg>');
 let releasePreview;
 const blocked=new Promise(resolve=>{releasePreview=resolve;});
 await page.route('**/api/image/preview',async route=>{
  const path=route.request().postDataJSON().imagePath;
  if(path==='first-Crack.svg')await blocked;
  if(path==='unavailable.svg')await route.fulfill({json:{ok:false,error:'fixture file missing'}});
  else await route.fulfill({json:{ok:true,dataUrl:url(path)}});
 });
 const items=['first','second','third','fourth'].map((id,i)=>({
  imageId:101+i,cellId:id,position:'AN(TOP)',fullPath:id+'.svg',processedPath:i===1?'':id+'-crop.svg',
  tools:[{tool:'Other',overlayPath:id+'-Other.svg'},...(i===1?[]:[{tool:'Crack',overlayPath:i===2?'unavailable.svg':id+'-Crack.svg'}])]
 }));
 const start=()=>page.evaluate(rows=>window.__VISIONQC_DEBUG__.openHistorySequenceRegression(rows),items);
 const image=page.locator('#vq43-modal-zoom-image');
 const active=(name)=>page.getByRole('button',{name,exact:true});
 const displayed=(path)=>expect(image).toHaveAttribute('src',url(path));
 await start();await active('Crop').click();await displayed('first-crop.svg');
 await page.locator('#vq43-modal-viewport').hover();await page.mouse.wheel(0,-120);
 await expect(page.locator('#vq43-modal-zoom-value')).toHaveText('116%');
 const pending=page.waitForRequest(req=>req.url().endsWith('/api/image/preview')&&req.postDataJSON().imagePath==='first-Crack.svg');
 await active('Crack Heatmap').click();await pending;
 await page.keyboard.press('ArrowRight');await displayed('second.svg');
 releasePreview();await expect(active('Other Heatmap')).not.toHaveClass(/active/);
 await page.keyboard.press('ArrowDown');await displayed('third-crop.svg');
 await page.locator('[data-vq-action="modal-next"]').click();await displayed('fourth-Crack.svg');
 await expect(active('Crack Heatmap')).toHaveClass(/active/);
 await expect(page.locator('#vq43-modal-zoom-value')).toHaveText('116%');
 await active('원본').click();await page.keyboard.press('ArrowUp');await displayed('third.svg');
 await page.keyboard.press('ArrowDown');await displayed('fourth.svg');
 await page.keyboard.press('Escape');await start();await displayed('first.svg');
 await expect(page.locator('#vq43-modal-zoom-value')).toHaveText('100%');
});

test('multiple observations in one missed cell use only that source row’s tool overlay',async({page})=>{
 await open(page);
 await page.route('**/api/image/preview',route=>route.fulfill({json:{ok:true,dataUrl:'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22100%22 height=%2270%22/%3E'}}));
 const rows=['left','middle','right'].map((id,i)=>({fullPath:id+'/original.jpg',processedPath:i===1?'':id+'/crop.jpg',
  tools:{Crack:{tool:'Crack',result:'NG',score:.8,overlayPath:i===1?'':id+'/crack.jpg'}}}));
 const item={key:'miss-fixture',position:'CA(TOP)',cellId:'fixture',images:[],record:{sourceRows:rows,tools:rows[0].tools}};
 await page.evaluate(item=>window.__VISIONQC_DEBUG__.openMissSequenceRegression([item]),item);
 const path=page.locator('.vq43-modal-path span');
 await page.getByRole('button',{name:'Crack Heatmap'}).click();await expect(path).toHaveText('left/crack.jpg');
 await page.keyboard.press('ArrowRight');await expect(path).toHaveText('middle/original.jpg');
 await page.keyboard.press('ArrowRight');await expect(path).toHaveText('right/crack.jpg');
 await page.getByRole('button',{name:'Crop',exact:true}).click();await expect(path).toHaveText('right/crop.jpg');
 await page.keyboard.press('ArrowLeft');await expect(path).toHaveText('middle/original.jpg');
 await expect(page.getByRole('button',{name:'원본',exact:true})).toHaveClass(/active/);
 await page.keyboard.press('ArrowLeft');await expect(path).toHaveText('left/crop.jpg');
 await page.keyboard.press('ArrowRight');
 await page.getByRole('button',{name:'원본',exact:true}).click();await expect(path).toHaveText('middle/original.jpg');
});
