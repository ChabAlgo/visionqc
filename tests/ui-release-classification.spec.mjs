import { readFile } from 'node:fs/promises';
import { test, expect, selectWithKeyboard, verifyUiControls } from './ui-regression-fixture.mjs';

const names = ['20260203080000_P163GG22M2100001.svg', '20260203080001_P163GG22M2100002.svg'];
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#345"/></svg>';

async function open(page) {
  await page.route('http://127.0.0.1:*/api/**', route => route.abort());
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(() => window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  // Real directory handles from the origin private file system back the Chrome folder pickers.
  await page.evaluate(async ({ names, svg }) => {
    const root = await navigator.storage.getDirectory();
    for (const name of ['ui-class-source', 'ui-class-output', 'ui-class-filtered']) await root.removeEntry(name, { recursive: true }).catch(() => {});
    const source = await root.getDirectoryHandle('ui-class-source', { create: true });
    for (const name of names) {
      const writer = await (await source.getFileHandle(name, { create: true })).createWritable();
      await writer.write(svg); await writer.close();
    }
    // Input Cell ID scans raster images only; give it two PNG files, one matching the pasted ID.
    const filtered = await root.getDirectoryHandle('ui-class-filtered', { create: true });
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='), c => c.charCodeAt(0));
    for (const name of ['20260203080002_P163GG22M2100009.png', '20260203080003_P163GG22M2100010.png']) {
      const writer = await (await filtered.getFileHandle(name, { create: true })).createWritable();
      await writer.write(png); await writer.close();
    }
    window.__uiClassFolders = { source, filtered, output: await root.getDirectoryHandle('ui-class-output', { create: true }) };
    window.__uiNextFolder = 'source';
    window.showDirectoryPicker = async () => window.__uiClassFolders[window.__uiNextFolder];
  }, { names, svg });
}

async function loadFolder(page) {
  await page.locator('[data-vq-header-role="folder"]').click();
  await expect(page.locator(`main img[alt="${names[0]}"]`).first()).toBeVisible();
}

async function labels(page) {
  return page.evaluate(() => new Promise(resolve => {
    window.addEventListener('visionqc:label-cells-data', event => resolve(event.detail.items.map(item => item.labels)), { once: true });
    window.dispatchEvent(new CustomEvent('visionqc:export-label-cells'));
  }));
}

const listFolder = (page, folder, child) => page.evaluate(async ({ folder, child }) => {
  let dir = window.__uiClassFolders[folder];
  if (child) dir = await dir.getDirectoryHandle(child).catch(() => null);
  const entries = [];
  if (dir) for await (const [name, handle] of dir.entries()) entries.push(handle.kind === 'directory' ? name + '/' : name);
  return entries.sort();
}, { folder, child });

test('header folder, ZIP, organize, export, label reset and Input Cell ID act on the classified images', async ({ page }, testInfo) => {
  const dialogs = [];
  page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.accept(); });
  await open(page);
  await loadFolder(page);
  await page.getByRole('button', { name: 'OK (O)', exact: true }).click();
  await expect.poll(() => labels(page)).toEqual([['OK'], []]);

  const zip = page.waitForEvent('download');
  await page.locator('[data-vq-header-role="zip"]').click();
  const archive = await zip;
  expect(archive.suggestedFilename()).toMatch(/^VisionQC_Result_\d{4}-\d{2}-\d{2}\.zip$/);
  const bytes = Array.from(await readFile(await archive.path()));
  const zipped = await page.evaluate(async bytes => Object.keys((await JSZip.loadAsync(new Uint8Array(bytes))).files).sort(), bytes);
  expect(zipped.some(name => name.endsWith('OK/' + names[0]))).toBe(true);
  expect(zipped.some(name => name.includes(names[1]))).toBe(false);

  await page.locator('[data-vq-header-role="organize"]').click();
  await page.getByRole('button', { name: /^복사/ }).click();
  await expect.poll(() => listFolder(page, 'source', 'OK')).toEqual([names[0]]);
  expect(await listFolder(page, 'source')).toEqual([...names, 'OK/']);

  await page.evaluate(() => { window.__uiNextFolder = 'output'; });
  await page.locator('[data-vq-header-role="export"]').click();
  await expect.poll(() => listFolder(page, 'output', 'OK')).toEqual([names[0]]);

  const beforeReset = dialogs.length;
  await page.locator('[data-vq-header-role="reset"]').click();
  await expect.poll(() => labels(page)).toEqual([[], []]);
  expect(dialogs.length).toBeGreaterThan(beforeReset);

  // Input Cell ID loads only images whose Cell ID was pasted, from the selected folder.
  await page.locator('[data-vq-header-role="input"]').click();
  const dialog = page.getByRole('heading', { name: 'Input Cell ID', exact: true });
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('input-cell-id.png') });
  await page.evaluate(() => { window.__uiNextFolder = 'filtered'; });
  await page.locator('textarea').filter({ visible: true }).fill('P163GG22M2100009');
  await page.getByRole('button', { name: 'Select Folder', exact: true }).click();
  await expect(page.getByText('ui-class-filtered', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Load Matched Images', exact: true }).click();
  const matched = page.locator('div').filter({ hasText: /^Matched Images/i }).last();
  await expect(matched).toContainText('1');
  await page.getByTitle('Input Cell ID 창을 닫습니다.', { exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('main img[alt="20260203080002_P163GG22M2100009.png"]').first()).toBeVisible();
  await expect(page.locator('main img[alt="20260203080003_P163GG22M2100010.png"]')).toHaveCount(0);
  verifyUiControls('data-vq-header-role=folder', 'data-vq-header-role=zip', 'data-vq-header-role=organize',
    'data-vq-header-role=export', 'data-vq-header-role=reset', 'data-vq-header-role=input',
    'BUTTON:button:복사원본 유지', 'TEXTAREA:textarea:J4037F26P6106475 J4037F28P6107026 J4037F2PP6113281',
    'BUTTON:button:Select Folder', 'BUTTON:submit:Load Matched Images', 'BUTTON:submit:Input Cell ID 창을 닫습니다.');
});

test('viewer navigation and zoom buttons change the shown image and zoom level', async ({ page }) => {
  await open(page);
  await loadFolder(page);
  const heading = name => page.getByRole('heading', { name, exact: true });
  await expect(heading(names[0])).toBeVisible();
  await page.getByTitle('다음 이미지', { exact: true }).click();
  await expect(heading(names[1])).toBeVisible();
  await page.getByTitle('이전 이미지', { exact: true }).click();
  await expect(heading(names[0])).toBeVisible();

  const zoomIn = page.getByTitle('Zoom In', { exact: true }), zoomOut = page.getByTitle('Zoom Out', { exact: true });
  await expect(zoomIn).toBeDisabled();
  await page.getByTitle('Toggle Fit/Zoom', { exact: true }).click();
  await expect(page.getByText('100%', { exact: true })).toBeVisible();
  await zoomIn.click();
  await expect(page.getByText('110%', { exact: true })).toBeVisible();
  await zoomOut.click();
  await zoomOut.click();
  await expect(page.getByText('90%', { exact: true })).toBeVisible();
  verifyUiControls('BUTTON:submit:다음 이미지', 'BUTTON:submit:이전 이미지', 'BUTTON:submit:Toggle Fit/Zoom',
    'BUTTON:submit:Zoom In', 'BUTTON:submit:Zoom Out');
});

test('Class Settings edits, adds, deletes, restores and saves classes and shortcuts', async ({ page }) => {
  await open(page);
  await loadFolder(page);
  const dialogs = [];
  page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.accept(); });
  const openSettings = () => page.getByRole('button', { name: 'Class Settings', exact: true }).click();
  const modal = page.locator('.vq-class-settings');
  const rows = modal.locator('.vq-class-row').filter({ visible: true });
  const className = row => rows.nth(row).getByTitle('분류에 표시할 클래스 이름을 입력합니다.');
  const classKey = row => rows.nth(row).getByTitle('이 클래스를 선택할 단축키를 입력합니다.');

  // The X icon and Close discard unsaved edits.
  await openSettings();
  await className(0).fill('DISCARDED');
  await modal.getByTitle('클래스 설정을 닫습니다.').click();
  await expect(modal).toHaveCount(0);
  await openSettings();
  await expect(className(0)).toHaveValue('OK');
  await className(0).fill('DISCARDED');
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'OK (O)', exact: true })).toBeVisible();

  await openSettings();
  const before = await rows.count();
  await className(0).fill('GOOD');
  await classKey(1).fill('9');
  await modal.getByRole('button', { name: 'Add Class', exact: true }).click();
  await expect(rows).toHaveCount(before + 1);
  await className(before).fill('NEWCLASS');
  await classKey(before).fill('N');
  await modal.getByTitle('한 이미지에 여러 라벨을 지정할 때 사용할 단축키입니다.').fill('K');
  await selectWithKeyboard(modal.getByLabel('현재 이미지 라벨 해제 키'), 'X');
  await modal.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'GOOD (O)', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'CRACK (9)', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'NEWCLASS (N)', exact: true })).toBeVisible();
  // Renamed and added class buttons assign their own class to the current image.
  const firstRow = page.locator('button').filter({ has: page.locator(`img[loading="lazy"][alt="${names[0]}"]`) });
  const assigned = [];
  for (const button of ['GOOD (O)', 'CRACK (9)', 'NEWCLASS (N)']) {
    await firstRow.click();
    await page.getByRole('button', { name: button, exact: true }).click();
    const [first] = await labels(page);
    expect(first).toHaveLength(1);
    assigned.push(first[0]);
  }
  expect(assigned.slice(0, 2)).toEqual(['OK', 'CRACK']);
  expect(new Set(assigned).size).toBe(3);
  await firstRow.click();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('x');
  expect((await labels(page))[0]).toEqual([]);

  // The configured multi-label key adds labels; the configured clear key removes them.
  await page.keyboard.down('k');
  await page.keyboard.press('o');
  await page.keyboard.press('9');
  await page.keyboard.up('k');
  expect((await labels(page))[0]).toHaveLength(2);
  await page.keyboard.press('x');
  expect((await labels(page))[0]).toEqual([]);

  await openSettings();
  await expect(rows).toHaveCount(before + 1);
  await rows.nth(before).getByTitle('이 클래스 설정 행을 삭제합니다.').click();
  await expect(rows).toHaveCount(before);
  await modal.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(page.getByRole('button', { name: 'NEWCLASS (N)', exact: true })).toHaveCount(0);

  await openSettings();
  await modal.getByRole('button', { name: 'Restore Defaults', exact: true }).click();
  await expect(className(0)).toHaveValue('OK');
  await modal.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(page.getByRole('button', { name: 'OK (O)', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'CRACK (1)', exact: true })).toBeVisible();
  verifyUiControls('BUTTON:submit:Class Settings', 'BUTTON:submit:클래스 설정을 닫습니다.', 'BUTTON:submit:Close',
    'INPUT:text:분류에 표시할 클래스 이름을 입력합니다.', 'INPUT:text:이 클래스를 선택할 단축키를 입력합니다.',
    'BUTTON:submit:Add Class', 'INPUT:text:한 이미지에 여러 라벨을 지정할 때 사용할 단축키입니다.',
    'SELECT:select-one:현재 이미지 라벨 해제 키', 'BUTTON:submit:Save', 'BUTTON:submit:이 클래스 설정 행을 삭제합니다.',
    'BUTTON:submit:Restore Defaults', 'BUTTON:submit:GOOD (O)', 'BUTTON:submit:CRACK (9)', 'BUTTON:submit:NEWCLASS (N)');
});

test('class preset slot Save, Load and JSON export keep the saved slot contents', async ({ page }) => {
  await open(page);
  await loadFolder(page);
  page.on('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Class Settings', exact: true }).click();
  const modal = page.locator('.vq-class-settings');
  const firstName = modal.locator('.vq-class-row').filter({ visible: true }).first().getByTitle('분류에 표시할 클래스 이름을 입력합니다.');
  const slotLoad = modal.getByRole('button', { name: 'Load', exact: true }).first();
  await expect(slotLoad).toBeDisabled();
  await firstName.fill('SLOT_OK');
  await modal.getByRole('button', { name: 'Save', exact: true }).first().click();
  await expect(slotLoad).toBeEnabled();
  await firstName.fill('CHANGED');
  await slotLoad.click();
  await expect(firstName).toHaveValue('SLOT_OK');
  const download = page.waitForEvent('download');
  await modal.getByRole('button', { name: 'JSON 내보내기', exact: true }).click();
  const backup = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(JSON.stringify(backup.presets)).toContain('SLOT_OK');
  expect(backup.current.classConfigs[0].label).toBe('SLOT_OK');
  verifyUiControls('BUTTON:button:Save', 'BUTTON:button:Load', 'BUTTON:button:JSON 내보내기');
});

test('Organize Folder cancel leaves the folder unchanged and move relocates the classified image', async ({ page }) => {
  await open(page);
  await loadFolder(page);
  await page.getByRole('button', { name: 'OK (O)', exact: true }).click();
  await expect.poll(() => labels(page)).toEqual([['OK'], []]);
  await page.locator('[data-vq-header-role="organize"]').click();
  await page.getByRole('button', { name: /^취소/ }).click();
  await expect(page.getByRole('button', { name: /^이동/ })).toHaveCount(0);
  expect(await listFolder(page, 'source')).toEqual(names);
  await page.locator('[data-vq-header-role="organize"]').click();
  await page.getByRole('button', { name: /^이동/ }).click();
  await expect.poll(() => listFolder(page, 'source', 'OK')).toEqual([names[0]]);
  expect(await listFolder(page, 'source')).toEqual([names[1], 'OK/']);
  verifyUiControls('BUTTON:button:취소작업 안 함', 'BUTTON:button:이동원본 삭제');
});
