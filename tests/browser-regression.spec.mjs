import { expect, selectWithKeyboard, test, verifyUiControls } from './ui-regression-fixture.mjs';

async function openSimulation(page) {
  await page.goto('/index.html?vqDebug=1&browserRegression=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__VISIONQC_DEBUG__), null, { timeout: 15000 });
  await page.evaluate(() => window.__VISIONQC_DEBUG__.openSimulation());
  await expect(page.locator('.vq43-sim-page')).toBeVisible();
  await expect(page.locator('.vq43-sim-options-scroll')).toBeVisible();
}

test('Notifications has a functional menu, read counter, clear and close', async ({ page }) => {
  const notice = '실행 실패 기록';
  await page.addInitScript(value => {
    const key = 'visionqc-v4428-notifications';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([
      { id: 'test-alert', createdAt: 1, level: 'ERROR', message: value, read: false },
    ]));
  }, notice);
  await openSimulation(page);
  const menu = page.locator('#vq43-menu-button');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  const badge = page.locator('#vq43-notification-count');
  await expect(badge).toHaveText('1');
  await page.locator('[data-vq-action="notifications-open"]').click();
  const panel = page.locator('#vq43-notification-panel');
  await expect(panel).toHaveClass(/\bopen\b/);
  await expect(panel).toContainText(notice);
  await expect(badge).toBeHidden();
  await panel.locator('[data-vq-notification-action="clear"]').click();
  await expect(panel).toContainText('기록된 오류·경고가 없습니다.');
  await panel.locator('[data-vq-notification-action="close"]').click();
  await expect(panel).not.toHaveClass(/\bopen\b/);
  await page.reload();
  expect(await page.evaluate(() => localStorage.getItem('visionqc-v4428-notifications'))).toBe('[]');
  verifyUiControls('#vq43-menu-button', 'data-vq-action=notifications-open',
    'data-vq-notification-action=clear', 'data-vq-notification-action=close');
});

test('VPDL options, filter and output edits survive mode changes and reload', async ({ page }) => {
  await page.route('http://127.0.0.1:*/api/**', route => route.fulfill({ json: { ok: false } }));
  await openSimulation(page);
  const sets = [
    { mode: 'green', scope: 'green', values: {
      keepSubfolders: false, useGpu: false, gpuDevices: '2', jpegQuality: 82, printEvery: 27,
      heatmapImageSave: false, forceJet: false, heatmapAlpha: 63, heatmapAlphaCut: 40,
      cellIdCsvPath: 'C:\\Fixture\\cell-filter.csv', keywordMode: true, keywordInputRoot: 'C:\\Fixture\\green',
    } },
    { mode: 'blue', scope: 'blue', values: {
      saveAsJpeg: false, skipExisting: true, expectedXMin: 31, expectedXMax: 93, maxYDiff: 33,
      cropHeight: 71, cropWidth: 141,
    } },
    { mode: 'integrated', scope: 'integrated', values: { keepCropImages: false, keywordMode: true,
      keywordInputRoot: 'C:\\Fixture\\integrated' } },
    { mode: 'integrated', scope: 'execution', values: { parallelPositions: true, autoDistributeGpu: false,
      maxParallelPositions: 3 } },
    { mode: 'integrated', scope: 'root', values: { outputRoot: 'C:\\Fixture\\output', csvMaxRows: 50,
      csvSplitByDate: true } },
  ];
  const switchMode = async mode => page.locator('[data-vq-mode="' + mode + '"]').click();
  const field = (scope, name) => page.locator('input[data-sim-scope="' + scope + '"][data-sim-field="' + name + '"]').first();
  const positionKeyword = name => field('position', name);
  for (const { mode, scope, values } of sets) {
    await switchMode(mode);
    for (const [name, value] of Object.entries(values)) {
      if (typeof value === 'boolean') {
        // A value equal to the default is still entered by the user: toggle away and back.
        const box = field(scope, name);
        if (await box.isChecked() === value) await box.setChecked(!value);
        await box.setChecked(value);
      }
      else await field(scope, name).fill(String(value));
    }
    if (mode === 'green') {
      await positionKeyword('greenKeyword').fill('green-fixture');
    }
  }
  await positionKeyword('integratedKeyword').fill('integrated-fixture');
  // Changing modes renders fresh form controls bound to saved state.
  await page.reload();
  await expect(page.locator('.vq43-sim-page')).toBeVisible();
  for (const { mode, scope, values } of sets) {
    await switchMode(mode);
    for (const [name, value] of Object.entries(values)) {
      const control = field(scope, name);
      if (value === true) await expect(control).toBeChecked();
      else if (value === false) await expect(control).not.toBeChecked();
      else await expect(control).toHaveValue(String(value));
    }
    if (mode === 'green') await expect(positionKeyword('greenKeyword')).toHaveValue('green-fixture');
  }
  await expect(positionKeyword('integratedKeyword')).toHaveValue('integrated-fixture');
  verifyUiControls(...[...new Set(sets.flatMap(({ values }) => Object.keys(values)),
  ), 'greenKeyword', 'integratedKeyword'].map(name => 'data-sim-field=' + name));
});

test('VPDL Worker selection survives status polling and switches to the selected version', async ({ page }) => {
  const workerVersions = [
    { apiVersion: '8.0', workerInstalled: true, displayName: 'VPDL 4.0' },
    { apiVersion: '8.2', workerInstalled: true, displayName: 'VPDL 4.2' },
  ];
  let selected = '8.0';
  const switches = [];
  await page.route('http://127.0.0.1:*/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/status') return route.fulfill({ json: {
      ok: true, vpdlAvailable: true, agentVersion: '1.4.25', activeVpdlApiVersion: selected,
      availableVpdlVersions: workerVersions,
    } });
    if (path === '/api/vpdl/select') {
      const body = route.request().postDataJSON();
      selected = body.apiVersion;
      switches.push(selected);
      return route.fulfill({ json: { ok: true, restarting: true } });
    }
    return route.fulfill({ json: { ok: false } });
  });
  await openSimulation(page);
  const menu = page.locator('#vq43-vpdl-worker-select');
  await expect(menu).toHaveValue('8.0');
  await expect(menu).toHaveAttribute('title', 'VPDL Worker 버전');
  await selectWithKeyboard(menu, '8.2');
  const editedNode = await menu.elementHandle();
  await page.waitForFunction(node => !node.isConnected, editedNode);
  await expect(menu).toHaveValue('8.2');
  await page.locator('[data-vq-action="simulation-vpdl-select"]').click();
  await expect.poll(() => switches).toEqual(['8.2']);
  await expect(page.locator('#vq43-toast')).toContainText('VPDL Worker를 전환');
  await expect(menu.locator('option[selected]')).toHaveAttribute('value', '8.2');
  verifyUiControls('#vq43-vpdl-worker-select', 'data-vq-action=simulation-vpdl-select');
});

test.describe('VisionQC v4.4.38 FHD interaction regression', () => {
  test('Tool add/remove preserves all edited runtime parameters', async ({ page }) => {
    await openSimulation(page);
    const progress = page.locator('input[data-sim-scope="green"][data-sim-field="printEvery"]');
    const quality = page.locator('input[data-sim-scope="green"][data-sim-field="jpegQuality"]');
    await progress.fill('3');
    await quality.fill('93');

    const toolRows = page.locator('.vq43-sim-table.tools tbody tr');
    const before = await toolRows.count();
    await page.locator('[data-vq-action="simulation-tool-add"]').click();
    await expect(toolRows).toHaveCount(before + 1);
    await expect(progress).toHaveValue('3');
    await expect(quality).toHaveValue('93');

    const firstTool = toolRows.first();
    const firstName = await firstTool.locator('[data-sim-tool-field="toolName"]').inputValue();
    await firstTool.locator('[data-sim-tool-field="selected"]').check();
    await page.locator('[data-vq-action="simulation-tool-remove"]').click();
    await expect(toolRows).toHaveCount(before);
    await expect(toolRows.first().locator('[data-sim-tool-field="toolName"]')).not.toHaveValue(firstName);
    await expect(progress).toHaveValue('3');
    await expect(quality).toHaveValue('93');
  });

  test('Keyword Input Root is disabled only while Keyword mode is off', async ({ page }) => {
    await openSimulation(page);
    const keywordMode = page.locator('input[data-sim-scope="integrated"][data-sim-field="keywordMode"]');
    const keywordRoot = page.locator('input[data-sim-scope="integrated"][data-sim-field="keywordInputRoot"]');
    const keywordBrowse = page.locator('button[data-sim-scope="integrated"][data-sim-field="keywordInputRoot"]:not([data-sim-append])');
    const keywordAdd = page.locator('button[data-sim-scope="integrated"][data-sim-field="keywordInputRoot"][data-sim-append]');

    await keywordMode.uncheck();
    await expect(keywordRoot).toBeDisabled();
    await expect(keywordBrowse).toBeDisabled();
    await expect(keywordAdd).toBeDisabled();
    await keywordMode.check();
    await expect(keywordRoot).toBeEnabled();
    await expect(keywordBrowse).toBeEnabled();
    await expect(keywordAdd).toBeEnabled();
    await keywordMode.uncheck();
    await expect(keywordRoot).toBeDisabled();
    await expect(keywordBrowse).toBeDisabled();
    await expect(keywordAdd).toBeDisabled();
  });

  test('disconnect cleanup removes loaded Workspace cards and preserves selected paths', async ({ page }) => {
    await openSimulation(page);
    const result = await page.evaluate(() => window.__VISIONQC_DEBUG__.testDisconnectWorkspaceClear());
    expect(result).toMatchObject({
      changed: true,
      greenInfoCleared: true,
      blueInfoCleared: true,
      pathsPreserved: true,
      loadedCards: 0
    });
  });

  test('debug regression covers scroll, selection, fallback and preview overflow', async ({ page }) => {
    await openSimulation(page);
    const result = await page.evaluate(() => window.__VISIONQC_DEBUG__.runSimulationUiRegression());

    expect(result, JSON.stringify(result, null, 2)).toMatchObject({
      scrollPreserved: true,
      simulationDomPreserved: true,
      selectionPreserved: true,
      optionsNoHorizontal: true,
      fallbackNoHorizontal: true,
      previewNoHorizontal: true,
      ok: true
    });
    expect(result.scrollBefore).toBeGreaterThan(0);
    expect(result.scrollAfter).toBe(result.scrollBefore);
  });

  test('real mouse release keeps text selected and a main click keeps Options scroll', async ({ page }) => {
    await openSimulation(page);

    const title = page.locator('.vq43-sim-options-head strong').first();
    const titleBox = await title.boundingBox();
    expect(titleBox).not.toBeNull();
    await page.mouse.move(titleBox.x + titleBox.width - 4, titleBox.y + titleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(titleBox.x + 4, titleBox.y + titleBox.height / 2, { steps: 12 });
    await page.mouse.up();

    const selectedOnRelease = await page.evaluate(() => window.getSelection()?.toString() || '');
    expect(selectedOnRelease.trim().length).toBeGreaterThan(3);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe(selectedOnRelease);

    const options = page.locator('.vq43-sim-options-scroll');
    const before = await options.evaluate((element) => {
      element.scrollTop = Math.min(520, Math.max(0, element.scrollHeight - element.clientHeight));
      return element.scrollTop;
    });
    expect(before).toBeGreaterThan(0);

    const main = page.locator('.vq43-sim-maincol');
    const mainBox = await main.boundingBox();
    expect(mainBox).not.toBeNull();
    await page.mouse.click(mainBox.x + Math.min(12, mainBox.width / 2), mainBox.y + Math.min(12, mainBox.height / 2));
    await page.waitForTimeout(100);
    const after = await options.evaluate((element) => element.scrollTop);
    expect(after).toBe(before);
  });

  test('FHD panels and preview do not overflow horizontally', async ({ page }) => {
    await openSimulation(page);
    await page.evaluate(() => window.__VISIONQC_DEBUG__.openSimulationPreview());
    await expect(page.locator('.vq43-sim-preview-dialog')).toBeVisible();

    const geometry = await page.evaluate(() => {
      const selectors = [
        '.vq43-sim-options-scroll',
        '.vq43-sim-tools-wrap',
        '.vq43-fallback-list',
        '.vq43-sim-preview-dialog',
        '.vq43-sim-preview-grid'
      ];
      return Object.fromEntries(selectors.map((selector) => {
        const element = document.querySelector(selector);
        return [selector, element ? {
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
          overflow: element.scrollWidth - element.clientWidth
        } : null];
      }));
    });

    for (const [selector, dimensions] of Object.entries(geometry)) {
      expect(dimensions, `${selector} is missing`).not.toBeNull();
      expect(dimensions.overflow, `${selector}: ${JSON.stringify(dimensions)}`).toBeLessThanOrEqual(1);
    }
  });

  test('FHD Options does not cover upper content and fallback controls align', async ({ page }) => {
    await openSimulation(page);
    const result = await page.evaluate(() => {
      const rect = (selector) => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const box = element.getBoundingClientRect();
        return { left:box.left, top:box.top, right:box.right, bottom:box.bottom, width:box.width, height:box.height };
      };
      const input = document.querySelector('.vq43-fallback-metrics input');
      const sampleButton = document.querySelector('.vq43-fallback-sample button');
      const style = input ? getComputedStyle(input) : null;
      return {
        options:rect('.vq43-sim-options'),
        workspace:rect('.vq43-workspace-panel'),
        actions:rect('.vq43-top-actions'),
        inputHeight:input?.getBoundingClientRect().height || 0,
        buttonHeight:sampleButton?.getBoundingClientRect().height || 0,
        inputBackground:style?.backgroundColor || '',
        koreanTime:window.__VISIONQC_DEBUG__.formatLogTime('17시 17분 4초'),
        agentTime:window.__VISIONQC_DEBUG__.formatLogTime('17:17:26.771')
      };
    });

    expect(result.options).not.toBeNull();
    expect(result.workspace).not.toBeNull();
    expect(result.actions).not.toBeNull();
    // At FHD the main workspace and Options are intentional two-column siblings;
    // only the top action rail must not be covered by Options.
    expect(result.options.top).toBeGreaterThanOrEqual(result.actions.bottom - 1);
    expect(result.inputHeight).toBe(32);
    expect(result.buttonHeight).toBe(32);
    expect(result.inputBackground).toBe('rgb(5, 13, 24)');
    expect(result.koreanTime).toBe('17:17:04.000');
    expect(result.agentTime).toBe('17:17:26.771');
  });

  test('SQLite History and Runtime AI Suggest bridge navigation render without an Agent connection', async ({ page }) => {
    await page.goto('/index.html?vqDebug=1&browserRegression=1', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__VISIONQC_DEBUG__), null, { timeout: 15000 });

    await page.evaluate(() => window.__VISIONQC_DEBUG__.seedDashboard());
    await expect(page.locator('.vq43-main-history-dashboard')).toBeVisible();
    await expect(page.locator('.vq43-main-dashboard')).toBeVisible();
    await expect(page.locator('.vq43-main-cell')).toBeVisible();
    await expect(page.locator('.vq43-main-position')).toBeVisible();
    await expect(page.locator('.vq43-main-tools')).toBeVisible();
    const mainLayout = await page.evaluate(() => {
      const content = document.querySelector('.vq43-main-dashboard');
      const history = document.querySelector('.vq43-main-history-dashboard')?.getBoundingClientRect();
      const cell = document.querySelector('.vq43-main-cell')?.getBoundingClientRect();
      return { display:getComputedStyle(content).display, sameRow:Math.abs((history?.y || 0) - (cell?.y || 0)) <= 1, noHorizontal:content.scrollWidth <= content.clientWidth + 1 };
    });
    expect(mainLayout).toEqual({ display:'grid', sameRow:true, noHorizontal:true });

    await page.locator('[data-vq-page="history"]').click();
    await expect(page.locator('.vq43-history-page')).toBeVisible();
    await expect(page.locator('[data-vq-action="history-cell-ids-open"]')).toBeVisible();
    await expect(page.locator('[data-history-field="position"]')).toBeVisible();
    await expect(page.locator('[data-history-field="tool"]')).toBeVisible();
    await expect(page.locator('[data-history-field="workspaceType"]')).toBeVisible();
    await expect(page.locator('[data-history-field="workspaceKey"]')).toBeVisible();
    await page.locator('[data-vq-action="history-cell-ids-open"]').click();
    await expect(page.locator('#vq43-history-cell-id-draft')).toBeVisible();
    await page.locator('#vq43-history-cell-id-draft').fill('P163GG23M2100004\nP163GG23M2100005');
    await page.locator('[data-vq-action="history-cell-ids-cancel"]').click();
    await expect(page.locator('.vq43-history-kpis')).toBeVisible();

    await expect(page.locator('[data-vq-page="inspection"]')).toHaveCount(0);
    const bridgeInstalled = await page.evaluate(() => Boolean(window.__VISIONQC_V471_AI_SUGGEST_BRIDGE__));
    expect(bridgeInstalled).toBe(true);

    const settingSvg = await page.locator('[data-vq-page="settings"] .vq43-icon-svg').count();
    expect(settingSvg).toBeGreaterThan(0);
  });

  test('viewer arrows keep the media centered and tabs preserve zoom and pan', async ({ page }) => {
    await page.goto('/index.html?vqDebug=1&browserRegression=1', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__VISIONQC_DEBUG__), null, { timeout: 15000 });
    await page.evaluate(() => window.__VISIONQC_DEBUG__.openViewerRegression());
    await expect(page.locator('#vq43-modal.open')).toBeVisible();
    await expect(page.locator('.vq43-modal-nav')).toHaveCount(2);
    const center = async () => page.locator('#vq43-modal-zoom-image').evaluate((img) => {
      const rect = img.getBoundingClientRect();
      return { x:Math.round(rect.x + rect.width / 2), y:Math.round(rect.y + rect.height / 2) };
    });
    const before = await center();
    await page.locator('[data-vq-action="modal-next"]').click();
    expect(await center()).toEqual(before);
    await page.locator('#vq43-modal-viewport').hover();
    await page.mouse.wheel(0, -220);
    const zoom = await page.locator('#vq43-modal-zoom-value').textContent();
    expect(zoom).not.toBe('100%');
    const shown = () => page.locator('#vq43-modal-zoom-image').getAttribute('src');
    const sourceImage = await shown();
    await page.getByRole('button', { name:'Crack Heatmap' }).click();
    await expect(page.locator('#vq43-modal-zoom-value')).toHaveText(zoom);
    await expect(page.locator('[data-vq-action="modal-overlay-image"]').first()).toHaveClass(/\bactive\b/);
    await expect.poll(shown).not.toBe(sourceImage);
    await page.getByRole('button', { name:'Crop', exact:true }).click();
    await expect(page.locator('[data-vq-action="modal-crop-image"]')).toHaveClass(/\bactive\b/);
    await expect(page.locator('#vq43-modal-zoom-value')).toHaveText(zoom);
    await page.getByRole('button', { name:'원본', exact:true }).click();
    await expect(page.locator('[data-vq-action="modal-original-image"]')).toHaveClass(/\bactive\b/);
    await expect(page.locator('#vq43-modal-zoom-value')).toHaveText(zoom);
    await page.locator('[data-vq-action="modal-reset"]').click();
    await expect(page.locator('#vq43-modal-zoom-value')).toHaveText('100%');
    verifyUiControls('data-vq-action=modal-overlay-image', 'data-vq-action=modal-crop-image',
      'data-vq-action=modal-original-image', 'data-vq-action=modal-reset');
  });

  test('split dark-white icon switches to a persisted white theme without rerendering state', async ({ page }) => {
    await page.goto('/index.html?vqDebug=1&browserRegression=1', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__VISIONQC_DEBUG__), null, { timeout: 15000 });
    const toggle = page.locator('[data-vq-action="theme-toggle"]');
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(page.locator('body')).toHaveClass(/vq43-theme-light/);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const palette = await page.evaluate(() => ({
      drawer:getComputedStyle(document.querySelector('#vq43-drawer')).backgroundColor,
      shell:getComputedStyle(document.querySelector('#vq43-shell')).color,
      stored:localStorage.getItem('visionqc-v472-theme')
    }));
    expect(palette.drawer).toBe('rgb(255, 255, 255)');
    expect(palette.shell).toBe('rgb(23, 32, 51)');
    expect(palette.stored).toBe('light');
    await toggle.click();
    await expect(page.locator('body')).not.toHaveClass(/vq43-theme-light/);
  });
});
