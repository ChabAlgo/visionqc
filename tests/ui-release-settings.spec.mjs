import { test, expect, verifyUiControls } from './ui-regression-fixture.mjs';

async function openSettings(page, route = r => r.abort()) {
  await page.route('http://127.0.0.1:*/api/**', route);
  await page.addInitScript(() => localStorage.setItem('visionqc-v43-active-page', 'settings'));
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(() => window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await expect(page.locator('.vq43-naming-card')).toBeVisible();
}

// Creates real browser directory handles (origin private file system) for the NG folder pickers.
async function createNgFolders(page) {
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const write = async (dir, name) => {
      const handle = await dir.getFileHandle(name, { create: true });
      const writer = await handle.createWritable(); await writer.write('fixture'); await writer.close();
    };
    const first = await root.getDirectoryHandle('ui-ng-root-1', { create: true });
    await write(await first.getDirectoryHandle('CA(TOP)', { create: true }), '20260203080000_P163GG22M2100001.png');
    const second = await root.getDirectoryHandle('ui-ng-root-2', { create: true });
    await write(await second.getDirectoryHandle('CA_BOT', { create: true }), '20260203080000_P163GG22M2100002.png');
    const position = await root.getDirectoryHandle('ui-ng-position', { create: true });
    await write(position, '20260203080000_P163GG22M2100003.png');
    window.__uiNgFolders = { first, second, position };
  });
}

const images = page => page.evaluate(() => window.__VISIONQC_DEBUG__.analysisInputSnapshot().images
  .map(image => image.cellId).sort());
const pickNext = (page, name) => page.evaluate(folder => { window.showDirectoryPicker = async () => window.__uiNgFolders[folder]; }, name);

test('NG root, added root, Position folder, Cell ID CSV, Position removal and full reset change the analysis inputs', async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  await openSettings(page);
  await createNgFolders(page);
  await pickNext(page, 'first');
  await page.locator('[data-vq-action="choose-ng-folder"]').click();
  await expect.poll(() => images(page)).toEqual(['P163GG22M2100001']);
  await pickNext(page, 'second');
  await page.locator('[data-vq-action="add-ng-folder"]').click();
  await expect.poll(() => images(page)).toEqual(['P163GG22M2100001', 'P163GG22M2100002']);

  const anTop = page.locator('[data-vq-position="AN(TOP)"].vq43-ng-position-row');
  await pickNext(page, 'position');
  await anTop.locator('[data-vq-action="choose-ng-position"]').click();
  await expect.poll(() => images(page)).toEqual(['P163GG22M2100001', 'P163GG22M2100002', 'P163GG22M2100003']);
  await expect(anTop).toContainText('실제 NG 이미지 1개');

  const chooser = page.waitForEvent('filechooser');
  await anTop.locator('[data-vq-action="choose-ng-csv"]').click();
  await (await chooser).setFiles({ name: 'ng.csv', mimeType: 'text/csv', buffer: Buffer.from('Cell ID\nP163GG22M2100009\nP163GG22M2100010\n') });
  await expect(page.locator('#vq43-toast')).toContainText('AN(TOP): 실제 NG Cell ID 2개를 추가했습니다.');

  await anTop.locator('[data-vq-action="remove-ng-position"]').click();
  await expect.poll(() => images(page)).toEqual(['P163GG22M2100001', 'P163GG22M2100002']);

  await page.locator('[data-vq-action="clear-inputs"]').click();
  await expect.poll(() => images(page)).toEqual([]);
  expect(await page.evaluate(() => window.__VISIONQC_DEBUG__.ngSources())).toEqual([]);
  verifyUiControls('data-vq-action=choose-ng-folder', 'data-vq-action=add-ng-folder', 'data-vq-action=choose-ng-position',
    'data-vq-action=choose-ng-csv', 'data-vq-action=remove-ng-position', 'data-vq-action=clear-inputs');
});

test('settings Position removal deletes only that Position from every page', async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  await openSettings(page);
  await page.locator('[data-vq-action="position-remove"][data-position-key="CA_BOT"]').click();
  await expect(page.locator('#vq43-toast')).toContainText('CA(BOT) Position을 제거했습니다.');
  await expect(page.locator('[data-position-name-key="CA_BOT"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__VISIONQC_DEBUG__.positionDefinitions().map(item => item.name)))
    .toEqual(['CA(TOP)', 'AN(TOP)', 'AN(BOT)']);
  await page.reload();
  await page.waitForFunction(() => window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await expect(page.locator('[data-position-name-key="CA_BOT"]')).toHaveCount(0);
  verifyUiControls('data-vq-action=position-remove');
});

test('filename rule version and sample names are sent to the Agent preview and the result table is shown', async ({ page }) => {
  const previews = [];
  await openSettings(page, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path !== '/api/naming/preview') return route.abort();
    const body = route.request().postDataJSON();
    previews.push(body);
    return route.fulfill({ json: { ok: true, successCount: 1, partialCount: 0, ambiguousCount: 0, failedCount: 1,
      records: body.fileNames.map((fileName, index) => ({ fileName, status: index ? 'failed' : 'success',
        cellId: index ? '' : 'P163GG22M2100001', captureTimestamp: index ? '' : '2026-02-03T08:00:00' })) } });
  });
  const card = page.locator('.vq43-naming-card');
  await card.locator('#vq43-naming-version').fill('5');
  await card.locator('#vq43-naming-samples').fill('20260203_080000_P163GG22M210000199_A.png\nbad-name.png');
  await card.locator('[data-vq-action="naming-profile-preview"]').click();
  await expect(card.locator('.vq43-naming-summary')).toContainText('성공 1');
  await expect(card.locator('.vq43-naming-table tbody tr')).toHaveCount(2);
  await expect(card.locator('.vq43-naming-table')).toContainText('P163GG22M2100001');
  expect(previews).toHaveLength(1);
  expect(previews[0].profile.version).toBe(5);
  expect(previews[0].fileNames).toEqual(['20260203_080000_P163GG22M210000199_A.png', 'bad-name.png']);
  expect((await page.evaluate(() => JSON.parse(localStorage.getItem('visionqc-v450-naming-profile')))).version).toBe(5);
  verifyUiControls('#vq43-naming-version', '#vq43-naming-samples', 'data-vq-action=naming-profile-preview');
});

test('current CSV analysis is saved to the Agent SQLite history with each analysed row', async ({ page }) => {
  const imports = [];
  await openSettings(page, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path !== '/api/history/import') return route.abort();
    const body = route.request().postDataJSON();
    imports.push(body);
    return route.fulfill({ json: { ok: true, saved: imports.reduce((sum, item) => sum + item.records.length, 0) } });
  });
  await page.evaluate(() => window.__VISIONQC_DEBUG__.seedCsv(
    'Cell ID,Position,Total_result,Crack_result,Crack_score\nP163GG22M2100001,AN(TOP),NG,NG,0.81\nP163GG22M2100002,AN(TOP),OK,OK,0.12\n'));
  await page.evaluate(() => window.__VISIONQC_DEBUG__.setPage('settings'));
  const save = page.locator('[data-vq-action="save-csv-history"]');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.locator('#vq43-toast')).toContainText('CSV 분석 이력 2행을 SQLite에 저장했습니다.');
  expect(imports.at(-1).complete).toBe(true);
  expect(imports[0].begin).toBe(true);
  expect(imports.flatMap(item => item.records).map(record => [record.cellId, record.totalResult, record.tools[0].score]))
    .toEqual([['P163GG22M2100001', 'NG', 0.81], ['P163GG22M2100002', 'OK', 0.12]]);
  verifyUiControls('data-vq-action=save-csv-history');
});
