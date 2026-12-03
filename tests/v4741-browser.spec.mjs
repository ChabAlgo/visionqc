import { test, expect, selectWithKeyboard, verifyUiControls } from './ui-regression-fixture.mjs';
import { readFile } from 'node:fs/promises';

async function open(page) {
  await page.route('http://127.0.0.1:*/api/**', route => route.fulfill({contentType:'application/json',body:'{"ok":false}'}));
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(()=>window.__VISIONQC_DEBUG__);
}

test('label export preserves text Cell IDs, deduplicates each label, makes valid unique sheet names',async({page})=>{
  await open(page);
  const result=await page.evaluate(async()=>{
    const d=window.__VISIONQC_DEBUG__;
    const items=[{fileName:'20260202_104601_P163GG22M210013608_TN1006.jpg',labels:['A','B']},
      {fileName:'20260202_104602_P163GG22M210013608_TN1006.jpg',labels:['A']},
      {fileName:'20260202_104603_P163GG22M210013717_TN1007.jpg',labels:[]}];
    const sheets=d.classificationCellSheets(items,[{id:'A',label:'Crack/NG'},{id:'B',label:'Crack:NG'}]);
    const zip=await JSZip.loadAsync(await (await d.buildClassificationWorkbook(sheets)).arrayBuffer());
    const xml=await zip.file('xl/worksheets/sheet1.xml').async('text');
    let missing='';try {d.classificationCellSheets([{fileName:'unknown.jpg',labels:['A']}],[]);}catch(e){missing=e.message;}
    return {sheets,xml,missing,workbook:await zip.file('xl/workbook.xml').async('text')};
  });
  expect(result.sheets).toEqual([{name:'Crack_NG',ids:['P163GG22M2100136']},{name:'Crack_NG_1',ids:['P163GG22M2100136']}]);
  expect(result.xml).toContain('t="inlineStr"');
  expect(result.xml).not.toContain('<f>');
  expect(result.missing).toContain('내보내기를 중단');
  expect(result.workbook).toContain('sheetId="2"');
});

test('classification header exports the labels currently assigned in the image UI',async({page},testInfo)=>{
  await open(page);
  const name='20260202_104601_P163GG22M210013608_TN1006.svg';
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({name,mimeType:'image/svg+xml',buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>')});
  await expect(page.locator(`main img[alt="${name}"]`).first()).toBeVisible();
  await page.keyboard.press('o');
  await expect(page.locator('#vq43-export-label-cells')).toBeVisible();
  const download=page.waitForEvent('download');
  await page.locator('#vq43-export-label-cells').click();
  const file=await download;
  await file.saveAs(testInfo.outputPath('classified-cell-ids.xlsx'));
  await page.screenshot({path:testInfo.outputPath('classification-header.png')});
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
  const bytes=Array.from(await readFile(await file.path()));
  const contents=await page.evaluate(async bytes=>{
    const zip=await JSZip.loadAsync(new Uint8Array(bytes));
    return {workbook:await zip.file('xl/workbook.xml').async('text'),sheet:await zip.file('xl/worksheets/sheet1.xml').async('text')};
  },bytes);
  expect(contents.workbook).toContain('name="OK"');
  expect(contents.sheet).toContain('P163GG22M2100136');
  verifyUiControls('data-vq-header-role=cells');
});

test('completion prompt requires explicit choice, retries failures and sends the exact run ID',async({page})=>{
  await open(page); let attempts=[];
  await page.route('**/api/simulation/history-decision',async route=>{
    attempts.push(route.request().postDataJSON());
    await route.fulfill({contentType:'application/json',body:JSON.stringify(attempts.length===1?{ok:false,error:'Retry test'}:{ok:true,historyDecision:'saved'})});
  });
  await page.evaluate(()=>window.__VISIONQC_DEBUG__.offerSimulationHistorySave({running:false,historyDecision:'pending',simulationRunId:'run-test'}));
  expect(attempts).toHaveLength(0);
  await page.getByRole('button',{name:'Yes · 저장'}).click();
  await expect(page.locator('#vq43-history-save-prompt')).toContainText('Retry test');
  await page.getByRole('button',{name:'Yes · 저장'}).click();
  await expect(page.locator('#vq43-history-save-prompt')).toHaveCount(0);
  expect(attempts).toEqual([{runId:'run-test',decision:'save'},{runId:'run-test',decision:'save'}]);
});

test('No declines saving, and merely loading a runtime does not show the prompt',async({page})=>{
  await open(page); const decisions=[];
  await page.route('**/api/simulation/history-decision',async route=>{
    decisions.push(route.request().postDataJSON());await route.fulfill({contentType:'application/json',body:'{"ok":true,"historyDecision":"declined"}'});
  });
  await page.evaluate(()=>window.__VISIONQC_DEBUG__.offerSimulationHistorySave({running:false,simulationRunId:'runtime-only'}));
  await expect(page.locator('#vq43-history-save-prompt')).toHaveCount(0);
  await page.evaluate(()=>window.__VISIONQC_DEBUG__.offerSimulationHistorySave({running:false,historyDecision:'pending',simulationRunId:'run-no'}));
  await page.getByRole('button',{name:'No · 저장 안 함'}).click();
  await expect(page.locator('#vq43-history-save-prompt')).toHaveCount(0);
  expect(decisions).toEqual([{runId:'run-no',decision:'discard'}]);
});

test('Position changes refresh dependent lists and clicking date input invokes calendar',async({page},testInfo)=>{
  await open(page);
  await page.route('**/api/history/search',async route=>{
    const f=route.request().postDataJSON();
    await route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,totalCount:1,page:1,items:[{imageId:1,cellId:'CELL',position:f.position,inspectedAtUtc:'2026-09-16T08:34:26.5892578Z',tools:[]}],daily:[],filterOptions:{positions:['AN(TOP)','CA(TOP)'],tools:f.position==='AN(TOP)'?['Crack']:['Edge'],workspaceTypes:['green'],workspaces:[{value:f.position,label:f.position+' Workspace',workspaceType:'green'}]}})});
  });
  await page.evaluate(()=>window.__VISIONQC_DEBUG__.seedHistoryFilters());
  await selectWithKeyboard(page.locator('[data-history-field="position"]'),'AN(TOP)');
  await expect(page.locator('[data-history-field="tool"] option')).toHaveText(['전체','Crack']);
  await expect(page.locator('[data-history-field="workspaceKey"] option')).toHaveText(['전체','AN(TOP) Workspace']);
  await expect(page.locator('.vq43-history-table')).toContainText('2026-09-16 / 08:34:26');
  await page.screenshot({path:testInfo.outputPath('history-filters.png')});
  await page.evaluate(()=>{window.pickerCount=0;HTMLInputElement.prototype.showPicker=function(){window.pickerCount++;};});
  await page.locator('[data-history-field="fromDate"]').click({position:{x:20,y:15}});
  expect(await page.evaluate(()=>window.pickerCount)).toBe(1);
  verifyUiControls('data-history-field=position');
});

test('History result filters show specific tooltips and preserve exact query values', async ({ page }) => {
  await open(page);
  const calls = [];
  await page.route('**/api/history/search', route => {
    const filters = route.request().postDataJSON();
    calls.push(filters);
    return route.fulfill({ json: { ok: true, totalCount: 1, page: filters.page,
      items: [{ cellId: 'FILTERED-CELL', position: 'AN(TOP)', tools: [] }], daily: [] } });
  });
  await page.evaluate(() => window.__VISIONQC_DEBUG__.seedHistoryFilters());
  const tool = page.locator('[data-history-field="toolResult"]');
  const position = page.locator('[data-history-field="totalResult"]');
  await expect(tool).toHaveAttribute('title', 'Tool 결과');
  await expect(position).toHaveAttribute('title', 'Position 결과');
  await selectWithKeyboard(tool, 'NG');
  await selectWithKeyboard(position, 'OK');
  await page.locator('[data-vq-action="history-refresh"]').click();
  await expect.poll(() => calls.at(-1)).toMatchObject({ toolResult: 'NG', totalResult: 'OK' });
  await expect(page.locator('.vq43-history-table')).toContainText('FILTERED-CELL');
  verifyUiControls('data-history-field=toolResult', 'data-history-field=totalResult',
    'data-vq-action=history-refresh');
});

test('History applies dates, workspace, tool, deduplicated Cell IDs and pagination to the request', async ({ page }) => {
  await open(page);
  const searches = [];
  await page.route('**/api/history/search', route => {
    const filters = route.request().postDataJSON();
    searches.push(filters);
    return route.fulfill({ json: { ok: true, totalCount: 101, page: filters.page, pageSize: 50,
      items: [{ cellId: 'PAGE-' + filters.page, position: 'AN(TOP)', tools: [] }],
      daily: [], filterOptions: { workspaceTypes: ['green'], tools: ['Crack'],
        workspaces: [{ value: 'fixture', label: 'Workspace A', workspaceType: 'green' }] } } });
  });
  await page.evaluate(() => window.__VISIONQC_DEBUG__.seedHistoryFilters());
  const field = name => page.locator('[data-history-field="' + name + '"]');
  const action = name => page.locator('[data-vq-action="' + name + '"]');
  await field('fromDate').fill('2026-09-01');
  await field('toDate').fill('2026-09-30');
  await selectWithKeyboard(field('workspaceType'), 'green');
  await expect.poll(() => searches.at(-1)?.workspaceType).toBe('green');
  await selectWithKeyboard(field('workspaceKey'), 'fixture');
  await expect.poll(() => searches.at(-1)?.workspaceKey).toBe('fixture');
  await selectWithKeyboard(field('tool'), 'Crack');
  await action('history-cell-ids-open').click();
  const draft = page.locator('#vq43-history-cell-id-draft');
  await expect(draft).toBeVisible();
  await draft.fill('ID-1, ID-2\nID-1');
  await action('history-cell-ids-apply').click();
  await expect.poll(() => searches.at(-1)).toMatchObject({ fromDate: '2026-09-01', toDate: '2026-09-30',
    workspaceType: 'green', workspaceKey: 'fixture', tool: 'Crack', cellIds: ['ID-1', 'ID-2'], page: 1 });
  await expect(page.locator('.vq43-history-table')).toContainText('PAGE-1');
  await action('history-page').last().click();
  await expect(page.locator('.vq43-history-table')).toContainText('PAGE-2');
  expect(searches.at(-1).page).toBe(2);
  await action('history-page').first().click();
  await expect(page.locator('.vq43-history-table')).toContainText('PAGE-1');
  await action('history-cell-ids-open').click();
  await expect(draft).toHaveValue('ID-1\nID-2');
  await draft.fill('changed-in-draft');
  await action('history-cell-ids-cancel').click();
  await action('history-cell-ids-open').click();
  await expect(draft).toHaveValue('ID-1\nID-2');
  await action('history-cell-ids-clear').click();
  await expect.poll(() => searches.at(-1)?.cellIds).toEqual([]);
  // Dates are set with fill() here; trusted keyboard entry for them is verified in ui-release-dashboard.spec.mjs.
  verifyUiControls('data-history-field=workspaceType',
    'data-history-field=workspaceKey', 'data-history-field=tool', 'data-vq-action=history-page',
    'data-vq-action=history-cell-ids-open', 'data-vq-action=history-cell-ids-apply', 'data-vq-action=history-cell-ids-cancel',
    'data-vq-action=history-cell-ids-clear', '#vq43-history-cell-id-draft');
});
