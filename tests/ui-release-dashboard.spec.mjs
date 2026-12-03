import { readFileSync } from 'node:fs';
import { test, expect, typeDateWithKeyboard, verifyUiControls } from './ui-regression-fixture.mjs';

const agentVersion = JSON.parse(readFileSync(new URL('../RELEASE_MANIFEST.json', import.meta.url))).agentVersion;

async function open(page, route = r => r.abort()) {
  await page.route('http://127.0.0.1:*/api/**', route);
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(() => window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  // CSV downloads use the Chrome save picker; back it with a real private file to read the saved bytes.
  await page.evaluate(() => {
    window.__uiSaved = [];
    window.showSaveFilePicker = async ({ suggestedName }) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle('ui-save-' + window.__uiSaved.length + '.csv', { create: true });
      window.__uiSaved.push({ name: suggestedName, handle });
      return handle;
    };
  });
}

const savedFiles = page => page.evaluate(async () => Promise.all(window.__uiSaved.map(async item => ({
  name: item.name, text: (await (await item.handle.getFile()).text()).replace(/^\uFEFF/, '') }))));
const debug = (page, call) => page.evaluate(call);
const pageName = page => page.evaluate(() => window.__VISIONQC_DEBUG__.snapshot().page);

test('navigation rail, dashboard shortcuts and the global simulation progress open the intended page', async ({ page }) => {
  await open(page);
  await debug(page, () => window.__VISIONQC_DEBUG__.seedDashboard());
  for (const target of ['analysis', 'simulation', 'classification', 'settings', 'history', 'main']) {
    await page.locator(`button[data-vq-page="${target}"]`).click();
    await expect.poll(() => pageName(page)).toBe(target);
  }
  await expect(page.locator('button[data-vq-page="main"]')).toHaveClass(/\bactive\b/);
  await page.locator('[data-vq-action="open-settings"]').click();
  await expect.poll(() => pageName(page)).toBe('settings');
  await page.locator('button[data-vq-page="main"]').click();
  await page.locator('[data-vq-action="history-open"]').click();
  await expect.poll(() => pageName(page)).toBe('history');
  await page.locator('button[data-vq-page="main"]').click();
  await debug(page, () => window.__VISIONQC_DEBUG__.seedRunningProgress());
  const progress = page.locator('#vq43-global-sim-progress');
  await expect(progress).toBeVisible();
  await expect(progress).toContainText('37 / 100');
  await progress.locator('[data-vq-action="simulation-open-page"]').click();
  await expect.poll(() => pageName(page)).toBe('simulation');
  await debug(page, () => window.__VISIONQC_DEBUG__.stopRunningProgress());
  verifyUiControls(...['analysis', 'simulation', 'classification', 'settings', 'history', 'main'].map(name => 'data-vq-page=' + name),
    'data-vq-action=open-settings', 'data-vq-action=history-open', 'data-vq-action=simulation-open-page');
});

test('dashboard CSV buttons save the visible results and misses, and threshold reset restores 0.50', async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  await open(page);
  await debug(page, () => window.__VISIONQC_DEBUG__.seedDashboard());
  await page.locator('[data-vq-action="download-all-results"]').click();
  await expect.poll(async () => (await savedFiles(page)).length).toBe(1);
  let [all] = await savedFiles(page);
  expect(all.text.split('\r\n')[0]).toContain('Cell ID');
  for (const cell of ['P163GG22M2100001', 'P163GG22M2100002', 'P163GG22M2100003', 'P163GG22M2100004']) expect(all.text).toContain(cell);

  await page.locator('[data-vq-action="miss-tab"][data-vq-position="CA(TOP)"]').click();
  await page.locator('[data-vq-action="download-misses"]').click();
  await expect.poll(async () => (await savedFiles(page)).length).toBe(2);
  const misses = (await savedFiles(page))[1];
  expect(misses.text).toContain('P163GG22M2100002');
  expect(misses.text).not.toContain('P163GG22M2100001');

  const threshold = page.locator('.vq43-threshold-input[data-position="CA(TOP)"][data-tool="Crack"]');
  await threshold.fill('0.90');
  await threshold.press('Tab');
  await expect.poll(() => debug(page, () => window.__VISIONQC_DEBUG__.getThreshold('CA(TOP)', 'Crack'))).toBe(0.9);
  await page.locator('[data-vq-action="reset-thresholds"]').click();
  await expect(page.locator('#vq43-toast')).toContainText('0.50으로 초기화');
  await expect.poll(() => debug(page, () => window.__VISIONQC_DEBUG__.getThreshold('CA(TOP)', 'Crack'))).toBe(0.5);
  await expect(page.locator('.vq43-threshold-input[data-position="CA(TOP)"][data-tool="Crack"]')).toHaveValue('0.50');
  verifyUiControls('data-vq-action=download-all-results', 'data-vq-action=download-misses', 'data-vq-action=reset-thresholds');
});

test('analysis filters, score cutoff, exclusion, CSV and score points act on the selected scores', async ({ page }) => {
  await open(page);
  await debug(page, () => window.__VISIONQC_DEBUG__.seedAnalysis());
  const choose = async (kind, value) => {
    await page.locator(`[data-vq-dropdown-toggle="${kind}"]`).click();
    await page.locator(`[data-vq-dropdown="${kind}"] [data-value="${value}"]`).click();
  };
  const points = page.locator('[data-vq-point-key]');
  await choose('tool', 'Edge');
  await expect(page.locator('[data-vq-dropdown-toggle="tool"]')).toContainText('Edge');
  await choose('tool', 'Crack');
  await choose('scope', 'TOOL_OK');
  await expect.poll(() => page.evaluate(() => window.__VISIONQC_DEBUG__.snapshot().analysisScope)).toBe('TOOL_OK');
  await choose('scope', 'TOOL_NG');
  const ngCount = await points.count();
  expect(ngCount).toBeGreaterThan(0);

  // Score >= 0.70 keeps only Crack NG scores at or above the cutoff in the saved CSV.
  await page.locator('#vq43-score-cutoff').fill('0.70');
  await page.locator('#vq43-score-cutoff').press('Enter');
  await page.locator('[data-vq-action="download-score-filter"]').click();
  await expect.poll(async () => (await savedFiles(page)).length).toBe(1);
  let csv = (await savedFiles(page))[0];
  expect(csv.name).toContain('_GTE_0.70_');
  expect(csv.text).toContain('Score >= 0.70');
  expect(csv.text).toContain('P163GG22M2100001');
  expect(csv.text).not.toContain('P163GG22M2100003');
  await choose('compare', 'LTE');
  await page.locator('[data-vq-action="download-score-filter"]').click();
  await expect.poll(async () => (await savedFiles(page)).length).toBe(2);
  csv = (await savedFiles(page))[1];
  expect(csv.text).toContain('Score <= 0.70');
  expect(csv.text).toContain('P163GG22M2100003');
  expect(csv.text).not.toContain('P163GG22M2100001');

  // In the detected actual-NG scope, an Edge NG score of 0.72 excludes P...03 once the limit drops to 0.60.
  await choose('compare', 'GTE');
  await page.locator('#vq43-score-cutoff').fill('0.00');
  await page.locator('#vq43-score-cutoff').press('Enter');
  await choose('scope', 'ACTUAL_NG_TOOL_NG');
  const p3 = page.locator('[data-vq-point-key^="AN(TOP)|P163GG22M2100003|Crack"]');
  await expect(p3).toHaveCount(1);
  const exclusion = page.locator('#vq43-actual-ng-exclusion-score');
  await exclusion.fill('0.60');
  await exclusion.press('Enter');
  await expect(exclusion).toHaveValue('0.60');
  await expect(p3).toHaveCount(0);
  await exclusion.fill('0.80');
  await exclusion.press('Enter');
  await expect(p3).toHaveCount(1);

  await points.first().click();
  await expect(page.locator('#vq43-modal')).toHaveClass(/\bopen\b/);
  await expect(page.locator('#vq43-modal')).toContainText('P163GG22M21000');
  verifyUiControls('data-vq-dropdown-toggle=tool', 'data-vq-dropdown-toggle=scope', 'data-vq-dropdown-toggle=compare',
    'data-value', '#vq43-score-cutoff', 'data-vq-action=download-score-filter', '#vq43-actual-ng-exclusion-score',
    'data-vq-point-key');
});

test.describe('history page with an Agent', () => {
  test.use({ locale: 'en-US' });
  test('typed dates, CSV import and history image open use the Agent history API', async ({ page }) => {
    const calls = [];
    await open(page, async route => {
      const path = new URL(route.request().url()).pathname;
      let body = {};
      try { body = route.request().postDataJSON() || {}; } catch (_) { body = {}; }
      calls.push({ path, body });
      if (path === '/api/events') return route.abort();
      if (path === '/api/status') return route.fulfill({ json: { ok: true, agentVersion, analysisApiVersion: 2, vpdlAvailable: false, instanceId: 'history-ui', state: { running: false } } });
      if (path === '/api/history/search') return route.fulfill({ json: { ok: true, totalCount: 1, ngCount: 1, uniqueCellCount: 1, page: 1, pageSize: 50,
        items: [{ imageId: 41, cellId: 'HISTORY-IMAGE-41', position: 'AN(TOP)', fullPath: 'C:\\History\\image-41.png', inspectedAtUtc: '2026-09-02T08:00:00Z', tools: [] }],
        daily: [], filterOptions: { positions: ['AN(TOP)'], tools: [], workspaces: [], workspaceTypes: [] } } });
      if (path === '/api/pick/start') return route.fulfill({ json: { ok: true, path: 'C:\\History\\large.csv' } });
      if (path === '/api/history/import-file/start') return route.fulfill({ json: { ok: true, jobId: 'history-import', running: true } });
      if (path === '/api/history/import-file/status') return route.fulfill({ json: { ok: true, jobId: 'history-import', running: false, completed: true, imported: 12 } });
      return route.fulfill({ json: { ok: false } });
    });
    await expect.poll(() => calls.some(call => call.path === '/api/status')).toBe(true);
    await page.locator('button[data-vq-page="history"]').click();
    await expect(page.locator('.vq43-history-table')).toContainText('HISTORY-IMAGE-41');

    await typeDateWithKeyboard(page.locator('[data-history-field="fromDate"]'), '2026-09-01');
    await typeDateWithKeyboard(page.locator('[data-history-field="toDate"]'), '2026-09-30');
    await expect(page.locator('[data-history-field="fromDate"]')).toHaveValue('2026-09-01');
    await expect(page.locator('[data-history-field="toDate"]')).toHaveValue('2026-09-30');
    await page.locator('[data-vq-action="history-refresh"]').click();
    await expect.poll(() => calls.filter(call => call.path === '/api/history/search').at(-1)?.body)
      .toMatchObject({ fromDate: '2026-09-01', toDate: '2026-09-30' });

    await page.locator('[data-vq-action="history-import-file"]').click();
    await expect.poll(() => calls.find(call => call.path === '/api/history/import-file/start')?.body.filePath).toBe('C:\\History\\large.csv');

    await page.locator('[data-vq-action="history-open-image"]').first().click();
    await expect(page.locator('#vq43-modal')).toHaveClass(/\bopen\b/);
    await expect(page.locator('#vq43-modal')).toContainText('HISTORY-IMAGE-41');
    verifyUiControls('data-history-field=fromDate', 'data-history-field=toDate', 'data-vq-action=history-import-file',
      'data-vq-action=history-open-image');
  });
});
