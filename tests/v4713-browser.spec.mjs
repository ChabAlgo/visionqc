import { expect, test, verifyUiControls } from './ui-regression-fixture.mjs';

async function open(page) {
  await page.goto('/index.html?vqDebug=1&browserRegression=1', { waitUntil:'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__VISIONQC_DEBUG__), null, { timeout:15000 });
}

const svgFile = (index) => ({
  name:`classification-${String(index).padStart(2, '0')}.svg`,
  mimeType:'image/svg+xml',
  buffer:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${2400 + index * 80}" height="1600"><rect width="100%" height="100%" fill="#${index % 2 ? '345678' : '765432'}"/><text x="2100" y="800" fill="white" font-size="90">${index}</text></svg>`)
});

async function normalizedFocus(page) {
  return page.locator('main .cursor-grab').evaluate((viewport) => ({
    x:(viewport.scrollLeft + viewport.clientWidth / 2) / Math.max(1, viewport.scrollWidth),
    y:(viewport.scrollTop + viewport.clientHeight / 2) / Math.max(1, viewport.scrollHeight),
    left:viewport.scrollLeft,
    width:viewport.scrollWidth
  }));
}

test('classification preserves a right-side focus above 100 percent during normal and rapid navigation', async ({ page }) => {
  await open(page);
  const files = Array.from({ length:10 }, (_, index) => svgFile(index + 1));
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles(files);
  await expect(page.locator('main img[alt="classification-01.svg"]').first()).toBeVisible();
  await page.waitForFunction(() => {
    const image = document.querySelector('main img[alt="classification-01.svg"]');
    return image?.complete && image.naturalWidth > 0;
  });
  await page.getByTitle('Toggle Fit/Zoom').click();
  await page.getByTitle('Zoom In').click();
  await page.getByTitle('Zoom In').click();
  await expect(page.getByText('120%', { exact:true })).toBeVisible();
  const viewport = page.locator('main .cursor-grab');
  await viewport.evaluate(async (element) => {
    // Wait for zoom layout, then for the browser to deliver the scroll event that saves focus.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const scrolled = new Promise(resolve => element.addEventListener('scroll', resolve, { once:true }));
    element.scrollLeft = element.scrollWidth - element.clientWidth;
    element.scrollTop = element.scrollHeight * .35;
    await scrolled;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const before = await normalizedFocus(page);
  expect(before.x).toBeGreaterThan(.75);

  await page.keyboard.press('ArrowRight');
  await expect(page.locator('main img[alt="classification-02.svg"]').first()).toBeVisible();
  await page.waitForFunction(() => {
    const image = document.querySelector('main img[alt="classification-02.svg"]');
    return image?.complete && image.naturalWidth > 0;
  });
  await expect.poll(async () => Math.abs((await normalizedFocus(page)).x - before.x), { timeout:5000 }).toBeLessThan(.04);
  await expect.poll(async () => Math.abs((await normalizedFocus(page)).y - before.y), { timeout:5000 }).toBeLessThan(.04);

  for (let index = 0; index < 8; index += 1) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(12);
  }
  await expect(page.locator('main img[alt="classification-10.svg"]').first()).toBeVisible();
  await expect.poll(async () => (await normalizedFocus(page)).x, { timeout:5000 }).toBeGreaterThan(.72);
  await expect.poll(async () => Math.abs((await normalizedFocus(page)).x - before.x), { timeout:5000 }).toBeLessThan(.06);
  await expect.poll(async () => Math.abs((await normalizedFocus(page)).y - before.y), { timeout:5000 }).toBeLessThan(.06);
});

test('classification arrow and thumbnail tooltips lead to the expected image', async ({ page }) => {
  await open(page);
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles([svgFile(1), svgFile(2)]);
  const next = page.locator('button').filter({ has: page.locator('svg.lucide-chevron-right') }).first();
  await expect(next).toHaveAttribute('title', '다음 이미지');
  await expect(page.locator('main img[alt="classification-01.svg"]').first()).toBeVisible();
  await next.click();
  await expect(page.locator('main img[alt="classification-02.svg"]').first()).toBeVisible();
  const imageRow = name => page.locator('button').filter({ has: page.locator('img[loading="lazy"][alt="' + name + '"]') });
  await imageRow('classification-01.svg').click();
  await expect(page.locator('main img[alt="classification-01.svg"]').first()).toBeVisible();
  await imageRow('classification-02.svg').click();
  await expect(page.locator('main img[alt="classification-02.svg"]').first()).toBeVisible();
  verifyUiControls('classification:select-image');
});

test('dashboard chart, Position cards, misses and Threshold inputs fit the requested geometry', async ({ page }) => {
  await page.setViewportSize({ width:1920, height:1080 });
  await open(page);
  await page.evaluate(() => window.__VISIONQC_DEBUG__.seedReport());
  const result = await page.evaluate(() => {
    const svg = document.querySelector('.vq43-main-history-dashboard .vq43-history-line');
    const dots = svg?.querySelectorAll('circle');
    const positionGrid = document.querySelector('.vq43-main-position .vq43-position-grid');
    const threshold = document.querySelector('.vq43-main-tools .vq43-threshold-input');
    const labels = [...document.querySelectorAll('.vq43-main-position .vq43-mini-grid span')].slice(0,4).map((node) => node.textContent);
    return {
      points:dots?.length || 0,
      segments:svg?.querySelectorAll('.vq43-history-segment').length || 0,
      positionColumns:getComputedStyle(positionGrid).gridTemplateColumns.split(' ').length,
      labels,
      missesNested:document.querySelector('.vq43-main-misses')?.parentElement?.classList.contains('vq43-main-column-left'),
      thresholdWidth:threshold?.getBoundingClientRect().width || 0,
      thresholdFont:parseFloat(getComputedStyle(threshold).fontSize)
    };
  });
  expect(result.points).toBeGreaterThan(0);
  expect(result.segments).toBe(result.points-1);
  expect(result.positionColumns).toBe(2);
  expect(result.labels).toEqual(['실제 NG','CSV 매칭','정상 검출','미검']);
  expect(result.missesNested).toBe(true);
  expect(result.thresholdWidth).toBeGreaterThanOrEqual(47);
  expect(result.thresholdWidth).toBeLessThanOrEqual(49);
  expect(result.thresholdFont).toBeLessThanOrEqual(10);
});

test('analysis uses the requested left-right order and readable compact light text', async ({ page }) => {
  await page.setViewportSize({ width:1920, height:1080 });
  await open(page);
  await page.evaluate(() => window.__VISIONQC_DEBUG__.seedAnalysis());
  const dark = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const left = box('.vq43-analysis-left'), right = box('.vq43-analysis-right');
    return {
      leftBeforeRight:left.left < right.left,
      filterInLeft:document.querySelector('.vq43-analysis-left>.vq43-filter') !== null,
      kpiInLeft:document.querySelector('.vq43-analysis-left>.vq43-kpi-grid') !== null,
      rightOrder:[...document.querySelector('.vq43-analysis-right').children].map((node) => node.className),
      titleSize:parseFloat(getComputedStyle(document.querySelector('.vq43-analysis-page .vq43-title')).fontSize),
      noOverflow:document.querySelector('.vq43-analysis-upper-grid').scrollWidth <= document.querySelector('.vq43-analysis-upper-grid').clientWidth + 1
    };
  });
  expect(dark.leftBeforeRight).toBe(true);
  expect(dark.filterInLeft).toBe(true);
  expect(dark.kpiInLeft).toBe(true);
  expect(dark.rightOrder).toEqual(['vq43-analysis-export','vq43-actual-ng-minimum','vq43-table vq43-summary-table']);
  expect(dark.titleSize).toBeLessThanOrEqual(25);
  expect(dark.noOverflow).toBe(true);

  await page.locator('[data-vq-action="theme-toggle"]').click();
  const lightColor = await page.locator('.vq43-analysis-page .vq43-subtitle').evaluate((node) => getComputedStyle(node).color);
  expect(lightColor).toBe('rgb(54, 81, 108)');
});

test('running Simulation progress remains fixed while moving between menus', async ({ page }) => {
  // A real idle Agent's SSE status must not overwrite this synthetic running state.
  await page.route('http://127.0.0.1:*/api/**', route => route.abort());
  await page.route('**/api/status', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ ok:true, agentVersion:'1.4.7', vpdlAvailable:true }) }));
  await open(page);
  await page.evaluate(() => window.__VISIONQC_DEBUG__.seedRunningProgress());
  const progress = page.locator('#vq43-global-sim-progress');
  await expect(progress).toBeVisible();
  await expect(page.locator('#vq43-global-sim-percent')).toHaveText('37.00%');
  await page.locator('[data-vq-page="analysis"]').click();
  await expect(progress).toBeVisible();
  const fixed = await progress.evaluate((node) => ({ position:getComputedStyle(node).position, bottom:getComputedStyle(node).bottom }));
  expect(fixed.position).toBe('fixed');
  expect(parseFloat(fixed.bottom)).toBeGreaterThanOrEqual(0);
  await progress.getByRole('button', { name:'시뮬레이션 보기' }).click();
  await expect(page.locator('.vq43-nav-item[data-vq-page="simulation"]')).toHaveClass(/active/);
  await page.evaluate(() => window.__VISIONQC_DEBUG__.stopRunningProgress());
  await expect(progress).toBeHidden();
});

test('classification keeps region overlays ON and OFF through files without regions',async({page})=>{
  await open(page);
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles([svgFile(1),svgFile(2),svgFile(3)]);
  // Existing work sessions may have region suggestions even when the current local model supplies only scores.
  await page.evaluate(()=>{window.__VISIONQC_LOCAL_AI_SUGGEST__=async()=>({status:'CRACK',confidence:.9,reason:'fixture',regions:[{xmin:100,ymin:120,xmax:160,ymax:180}]});});
  const suggest=page.getByRole('button',{name:'AI Suggest',exact:true});
  const region=page.getByText('DEFECT DETECTED',{exact:true});
  const on=page.getByRole('button',{name:'Heatmap Active',exact:true}),off=page.getByRole('button',{name:'Heatmap Off',exact:true});
  await suggest.click();await expect(region).toBeVisible();
  await on.click();await expect(region).toHaveCount(0);
  await page.getByTitle('다음 이미지',{exact:true}).click();await expect(off).toHaveCount(0);
  await page.keyboard.press('ArrowRight');await suggest.click();await expect(off).toBeVisible();await expect(region).toHaveCount(0);
  await off.click();await expect(region).toBeVisible();
  await page.keyboard.press('ArrowLeft');await expect(region).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');await expect(on).toBeVisible();await expect(region).toBeVisible();
  verifyUiControls('BUTTON:submit:Heatmap Active','BUTTON:submit:Heatmap Off');
});
