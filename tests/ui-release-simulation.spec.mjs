import { readFileSync } from 'node:fs';
import { test, expect, selectWithKeyboard, verifyUiControls } from './ui-regression-fixture.mjs';

const agentVersion = JSON.parse(readFileSync(new URL('../RELEASE_MANIFEST.json', import.meta.url))).agentVersion;
const signaturePath = value => String(value || '').trim().replace(/\//g, '\\').replace(/[\\/]+$/g, '').toUpperCase();

// The Agent reports the configuration signature of its preloaded runtime. This mirrors that
// calculation so the browser keeps the runtime ready while status polling continues.
function runtimeSignature(request) {
  const mode = String(request?.mode || 'green').toLowerCase();
  const options = mode === 'green' ? request.green || {} : request.blue || {};
  let signature = `${mode}|${options.useGpu ? 'True' : 'False'}|${String(options.gpuDevices || '')}`;
  signature += `|P:${request.parallelPositions ? 'True' : 'False'}|A:${request.autoDistributeGpu ? 'True' : 'False'}`;
  signature += `|D:${mode === 'green' && options.detailedDiagnostics !== false ? 'True' : 'False'}`;
  signature += `|M:${mode === 'green' && options.disableOptimizedGpuMemory ? 'True' : 'False'}`;
  const positions = [...request.positions].sort((a, b) => {
    const left = String(a.key).toUpperCase(), right = String(b.key).toUpperCase();
    return left < right ? -1 : left > right ? 1 : 0;
  });
  for (const position of positions) {
    signature += `|${position.key}`;
    if (mode !== 'blue') signature += `|G:${signaturePath(position.greenWorkspacePath)}`;
    if (mode !== 'green') signature += `|B:${signaturePath(position.blueWorkspacePath)}`;
  }
  return signature;
}

const workspaceStreams = [
  { name: 'Default', tools: [{ name: 'Crack', type: 'GreenStandard' }, { name: 'Locate', type: 'Blue' }] },
  { name: 'Alternate', tools: [{ name: 'Weld', type: 'GreenStandard' }, { name: 'Align', type: 'Blue' }, { name: 'Edge', type: 'Blue' }] },
];

async function mockAgent(page) {
  const agent = { online: true, preload: null, running: false, runId: '', requests: [] };
  await page.route('http://127.0.0.1:*/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    try { body = route.request().postDataJSON() || {}; } catch (_) { body = {}; }
    agent.requests.push({ path, body });
    if (!agent.online || path === '/api/events') return route.abort();
    if (path === '/api/status') {
      return route.fulfill({ json: {
        ok: true, agentVersion, analysisApiVersion: 2, vpdlAvailable: true, instanceId: 'ui-release-agent',
        engineVersion: 'fixture', license: 'OK', gpu: 'Fixture GPU', gpuDeviceIndices: [0],
        runtimePreloaded: !!agent.preload, runtimePreloadMode: agent.preload?.mode || '',
        runtimePreloadToken: agent.preload ? 'runtime-token' : '',
        runtimePreloadSignature: agent.preload ? runtimeSignature(agent.preload) : '',
        state: { running: agent.running, simulationRunId: agent.runId, processed: agent.running ? 3 : 0, total: 10 },
      } });
    }
    if (path === '/api/runtime/check') {
      return route.fulfill({ json: { ok: true, preloaded: !!agent.preload, token: agent.preload ? 'runtime-token' : '' } });
    }
    if (path === '/api/runtime/preload') {
      agent.preload = body;
      const kinds = body.mode === 'green' ? ['green'] : body.mode === 'blue' ? ['blue'] : ['green', 'blue'];
      const items = body.positions.flatMap(position => kinds.map(kind => ({
        positionKey: position.key, kind,
        info: { ok: true, path: kind === 'green' ? position.greenWorkspacePath : position.blueWorkspacePath,
          workspaceName: `${kind}.vrws`, streams: workspaceStreams },
      })));
      return route.fulfill({ json: { ok: true, items, token: 'runtime-token', signature: runtimeSignature(body),
        mode: body.mode, elapsedMs: 1200 } });
    }
    if (path === '/api/simulation/start') {
      agent.running = true; agent.runId = 'ui-release-run';
      return route.fulfill({ json: { ok: true, state: { running: true, simulationRunId: agent.runId, processed: 0, total: 10 } } });
    }
    if (path === '/api/simulation/stop') {
      agent.running = false;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/api/agent/exit') {
      agent.online = false;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/api/pick/start') {
      return route.fulfill({ json: { ok: true, path: 'C:\\Fixture\\sample.png', paths: ['C:\\Fixture\\sample.png'] } });
    }
    if (path === '/api/blue/fallback/preview') {
      const image = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="teal"/></svg>');
      return route.fulfill({ json: { ok: true, original: image, crop: image, roi: image } });
    }
    return route.fulfill({ json: { ok: false, error: 'not used in this test' } });
  });
  return agent;
}

async function openSimulation(page, mode) {
  await page.goto('/index.html?vqDebug=1&browserRegression=1');
  await page.waitForFunction(() => window.__VISIONQC_DEBUG__?.analysisRestoreReady());
  await page.evaluate(() => window.__VISIONQC_DEBUG__.openSimulation());
  await expect(page.locator('.vq43-sim-page')).toBeVisible();
  await page.locator(`[data-vq-mode="${mode}"]`).click();
  await expect(page.locator('[data-vq-action="simulation-agent-stop"]')).toBeEnabled();
}

const request = page => page.evaluate(() => window.__VISIONQC_DEBUG__.simulationRequestSnapshot());
const positionField = (page, key, field) => page.locator(`:is(input,select)[data-sim-key="${key}"][data-sim-field="${field}"]`);

test('integrated Runtime File Load, start, stop and log controls send the edited Position configuration', async ({ page }) => {
  const agent = await mockAgent(page);
  await openSimulation(page, 'integrated');
  for (const key of ['AN_TOP', 'CA_BOT', 'AN_BOT']) {
    await page.locator(`[data-sim-active-position="${key}"]`).uncheck();
  }
  await expect.poll(async () => (await request(page)).positions.map(position => position.key)).toEqual(['CA_TOP']);
  await positionField(page, 'CA_TOP', 'greenWorkspacePath').fill('C:\\Fixture\\green.vrws');
  await positionField(page, 'CA_TOP', 'blueWorkspacePath').fill('C:\\Fixture\\blue.vrws');
  await positionField(page, 'CA_TOP', 'blueImageRoot').fill('C:\\Fixture\\images');
  await page.locator('[data-vq-action="simulation-runtime-load"]').click();
  await expect(page.locator('#vq43-sim-detail-log')).toContainText('Runtime File Load 완료');
  const preload = agent.requests.find(item => item.path === '/api/runtime/preload').body;
  expect(preload.positions).toHaveLength(1);
  expect(preload.positions[0]).toMatchObject({ key: 'CA_TOP', greenWorkspacePath: 'C:\\Fixture\\green.vrws',
    blueWorkspacePath: 'C:\\Fixture\\blue.vrws', blueImageRoot: 'C:\\Fixture\\images' });

  // The loaded workspace exposes two streams; choosing another stream changes the request.
  await selectWithKeyboard(positionField(page, 'CA_TOP', 'greenStreamName'), 'Alternate');
  await selectWithKeyboard(positionField(page, 'CA_TOP', 'blueStreamName'), 'Alternate');
  // Locate does not exist in the Alternate stream, so the Blue Tool follows the new stream.
  await expect(positionField(page, 'CA_TOP', 'blueToolName')).toHaveValue('Align');
  expect(await positionField(page, 'CA_TOP', 'blueToolName').locator('option').allTextContents()).toEqual(['Align', 'Edge']);
  await selectWithKeyboard(positionField(page, 'CA_TOP', 'blueToolName'), 'Edge');
  await expect.poll(async () => (await request(page)).positions[0]).toMatchObject({
    greenStreamName: 'Alternate', blueStreamName: 'Alternate', blueToolName: 'Edge' });
  expect((await request(page)).blue.fallbacks.find(row => row.slotKey === 'CA_TOP').toolName).toBe('Edge');

  await page.locator('[data-vq-action="simulation-start"]').click();
  await expect.poll(() => agent.requests.filter(item => item.path === '/api/simulation/start').length).toBe(1);
  const start = agent.requests.find(item => item.path === '/api/simulation/start').body;
  expect(start.mode).toBe('integrated');
  expect(start.positions[0]).toMatchObject({ key: 'CA_TOP', blueToolName: 'Edge', blueStreamName: 'Alternate', greenStreamName: 'Alternate' });
  await expect(page.locator('#vq43-sim-detail-log')).toContainText('Simulation 시작 요청');
  const stop = page.locator('[data-vq-action="simulation-stop"]');
  await expect(stop).toBeEnabled();
  await stop.click();
  await expect.poll(() => agent.requests.some(item => item.path === '/api/simulation/stop')).toBe(true);
  await expect(page.locator('[data-vq-action="simulation-start"]')).toBeEnabled();

  // Auto Scroll off keeps the reader's position while new log lines arrive.
  const log = page.locator('#vq43-sim-detail-log');
  await page.evaluate(() => { for (let i = 0; i < 80; i += 1) window.__VISIONQC_DEBUG__.appendSimulationLog(`fixture line ${i}`); });
  const autoScroll = page.locator('#vq43-sim-log-autoscroll');
  await autoScroll.uncheck();
  await log.evaluate(node => { node.scrollTop = 0; });
  await page.evaluate(() => window.__VISIONQC_DEBUG__.appendSimulationLog('after manual scroll'));
  await page.waitForTimeout(100);
  expect(await log.evaluate(node => node.scrollTop)).toBe(0);
  await autoScroll.check();
  await expect.poll(() => log.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(2);
  await page.locator('[data-vq-action="simulation-log-clear"]').click();
  await expect(log.locator('.vq43-sim-log-line')).toHaveCount(0);

  verifyUiControls('data-sim-active-position', 'data-sim-field=greenWorkspacePath', 'data-sim-field=blueWorkspacePath',
    'data-sim-field=blueImageRoot', 'data-sim-field=greenStreamName', 'data-sim-field=blueStreamName',
    'data-sim-field=blueToolName', 'data-vq-action=simulation-runtime-load', 'data-vq-action=simulation-start',
    'data-vq-action=simulation-stop', '#vq43-sim-log-autoscroll', 'data-vq-action=simulation-log-clear');
});

test('Green image folder and stream reach the Green-only runtime request', async ({ page }) => {
  const agent = await mockAgent(page);
  await openSimulation(page, 'green');
  for (const key of ['AN_TOP', 'CA_BOT', 'AN_BOT']) await page.locator(`[data-sim-active-position="${key}"]`).uncheck();
  await positionField(page, 'CA_TOP', 'greenWorkspacePath').fill('C:\\Fixture\\green-only.vrws');
  await positionField(page, 'CA_TOP', 'greenImageRoot').fill('C:\\Fixture\\green-images');
  await page.locator('[data-vq-action="simulation-runtime-load"]').click();
  await expect(page.locator('#vq43-sim-detail-log')).toContainText('Runtime File Load 완료');
  const preload = agent.requests.find(item => item.path === '/api/runtime/preload').body;
  expect(preload.mode).toBe('green');
  expect(preload.positions[0]).toMatchObject({ greenWorkspacePath: 'C:\\Fixture\\green-only.vrws', greenImageRoot: 'C:\\Fixture\\green-images' });
  verifyUiControls('data-sim-field=greenImageRoot');
});

test('Agent stop confirms, calls exit and the download buttons fetch the release files', async ({ page }) => {
  const agent = await mockAgent(page);
  const dialogs = [];
  page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.accept(); });
  await openSimulation(page, 'integrated');
  const installer = page.waitForEvent('download');
  await page.locator('[data-vq-action="simulation-agent-download"]').first().click();
  expect((await installer).suggestedFilename()).toBe(`VisionQC_Agent_Installer_v${agentVersion}.exe`);
  const offline = page.waitForEvent('download');
  await page.locator('[data-vq-action="simulation-offline-download"]').first().click();
  expect((await offline).suggestedFilename()).toMatch(/^VisionQC_Offline_v[\d.]+\.zip$/);
  await page.locator('[data-vq-action="simulation-agent-stop"]').click();
  await expect.poll(() => agent.requests.some(item => item.path === '/api/agent/exit')).toBe(true);
  await expect(page.locator('#vq43-toast')).toContainText('Local Agent를 종료했습니다.');
  expect(dialogs.some(message => message.includes('Local Agent를 종료할까요'))).toBe(true);
  await expect(page.locator('[data-vq-action="simulation-agent-stop"]')).toBeDisabled();

  // Launch asks the browser to open the registered protocol and immediately polls the Agent again.
  agent.online = true;
  const before = agent.requests.filter(item => item.path === '/api/status').length;
  const protocol = page.waitForRequest(item => item.url().startsWith('visionqc-agent://'), { timeout: 5000 }).catch(() => null);
  await page.locator('[data-vq-action="simulation-agent-launch"]').click();
  await expect(page.locator('#vq43-toast')).toContainText('Local Agent 실행');
  await expect.poll(() => agent.requests.filter(item => item.path === '/api/status').length).toBeGreaterThan(before);
  await protocol;
  await expect(page.locator('[data-vq-action="simulation-agent-stop"]')).toBeEnabled();
  verifyUiControls('data-vq-action=simulation-agent-download', 'data-vq-action=simulation-offline-download',
    'data-vq-action=simulation-agent-stop', 'data-vq-action=simulation-agent-launch');
});

test('Green tool and judgement rows edit, reorder, remove and reset in the request', async ({ page }) => {
  await mockAgent(page);
  await openSimulation(page, 'green');
  const tools = () => request(page).then(value => value.green.tools);
  const judgements = () => request(page).then(value => value.green.judgements);
  const before = (await tools()).length;
  await page.locator('[data-vq-action="simulation-tool-add"]').click();
  const last = before;
  await page.locator(`[data-sim-tool-index="${last}"][data-sim-tool-field="toolName"]`).fill('FixtureTool');
  await page.locator(`[data-sim-tool-index="${last}"][data-sim-tool-field="threshold"]`).fill('0.73');
  await selectWithKeyboard(page.locator(`[data-sim-tool-index="${last}"][data-sim-tool-field="judgement"]`), 'Damage');
  await expect.poll(async () => (await tools()).at(-1)).toEqual({ toolName: 'FixtureTool', threshold: 0.73, judgement: 'Damage' });
  await page.locator(`[data-sim-tool-index="${last}"][data-sim-tool-field="selected"]`).check();
  await page.locator('[data-vq-action="simulation-tool-remove"]').click();
  await expect.poll(async () => (await tools()).map(tool => tool.toolName)).not.toContain('FixtureTool');
  expect((await tools()).length).toBe(before);

  await page.locator('[data-vq-action="simulation-judgement-add"]').click();
  const added = (await judgements()).length - 2;
  await page.locator(`[data-sim-judgement-index="${added}"][data-sim-judgement-field="name"]`).fill('Review');
  await expect.poll(async () => (await judgements()).map(item => item.name)).toEqual(['Crack', 'Damage', 'Scrap', 'Review', 'ERROR']);
  await page.locator(`[data-vq-action="simulation-judgement-up"][data-index="${added}"]`).click();
  await expect.poll(async () => (await judgements()).map(item => item.name)).toEqual(['Crack', 'Damage', 'Review', 'Scrap', 'ERROR']);
  await page.locator(`[data-vq-action="simulation-judgement-down"][data-index="${added - 1}"]`).click();
  await expect.poll(async () => (await judgements()).map(item => item.name)).toEqual(['Crack', 'Damage', 'Scrap', 'Review', 'ERROR']);
  const priority = page.locator(`[data-sim-judgement-index="${added}"][data-sim-judgement-field="priority"]`);
  const persistedJudgements = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('visionqc-v4425-simulation-config')).green.judgements);
  const original = await persistedJudgements();
  for (const invalid of ['', '0', '2.5', '5']) {
    await priority.fill(invalid);
    await priority.press('Tab');
    await expect.poll(judgements).toEqual(original);
    await expect(priority).toHaveValue('4');
    expect(await persistedJudgements()).toEqual(original);
  }
  // A valid edit moves Review and renumbers the Agent request.
  await priority.fill('1');
  await priority.press('Enter');
  await expect.poll(async () => await judgements()).toEqual([{ priority: 1, name: 'Review' }, { priority: 2, name: 'Crack' },
    { priority: 3, name: 'Damage' }, { priority: 4, name: 'Scrap' }, { priority: 99, name: 'ERROR' }]);
  await expect(page.locator('[data-sim-judgement-index="0"][data-sim-judgement-field="name"]')).toHaveValue('Review');
  await page.locator('[data-vq-action="simulation-judgement-remove"][data-index="0"]').click();
  await expect.poll(async () => (await judgements()).map(item => item.name)).toEqual(['Crack', 'Damage', 'Scrap', 'ERROR']);

  await page.locator('[data-sim-tool-index="0"][data-sim-tool-field="threshold"]').fill('0.91');
  await expect.poll(async () => (await tools())[0].threshold).toBe(0.91);
  await page.locator('[data-vq-action="simulation-tool-reset"]').click();
  await expect.poll(async () => (await tools())[0].threshold).toBe(0.5);
  verifyUiControls('data-vq-action=simulation-tool-add', 'data-sim-tool-field=toolName', 'data-sim-tool-field=threshold',
    'data-sim-tool-field=judgement', 'data-sim-tool-field=selected', 'data-vq-action=simulation-tool-remove',
    'data-vq-action=simulation-judgement-add', 'data-sim-judgement-field=name', 'data-vq-action=simulation-judgement-up',
    'data-vq-action=simulation-judgement-down', 'data-sim-judgement-field=priority', 'data-vq-action=simulation-judgement-remove',
    'data-vq-action=simulation-tool-reset');
});

test('Blue fallback values, sample picker, preview and list refresh use the edited row', async ({ page }) => {
  const agent = await mockAgent(page);
  await openSimulation(page, 'blue');
  const values = { fallbackShiftX: '11', fallbackShiftY: '22', previewRoiX: '33', previewRoiY: '44', previewRoiW: '555', previewRoiH: '66' };
  for (const [field, value] of Object.entries(values)) {
    await page.locator(`[data-sim-fallback-index="0"][data-sim-fallback-field="${field}"]`).fill(value);
  }
  await page.locator('[data-vq-action="simulation-fallback-sample"][data-index="0"]').click();
  const sample = page.locator('[data-sim-fallback-index="0"][data-sim-fallback-field="sampleImagePath"]');
  await expect(sample).toHaveValue('C:\\Fixture\\sample.png');
  await sample.fill('C:\\Fixture\\typed-sample.png');
  await page.locator('[data-vq-action="simulation-fallback-preview"][data-index="0"]').click();
  const modal = page.locator('#vq43-sim-preview-modal');
  await expect(modal).toHaveClass(/\bopen\b/);
  await expect(modal).toContainText('Fallback Preview');
  const preview = agent.requests.find(item => item.path === '/api/blue/fallback/preview').body;
  expect(preview).toMatchObject({ sampleImagePath: 'C:\\Fixture\\typed-sample.png', fallbackShiftX: 11, fallbackShiftY: 22,
    previewRoiX: 33, previewRoiY: 44, previewRoiW: 555, previewRoiH: 66 });
  await modal.locator('[data-vq-action="simulation-preview-close"]').click();
  await expect(modal).not.toHaveClass(/\bopen\b/);

  // A Position added elsewhere (no re-render here) appears in the fallback list only after refresh.
  const rows = page.locator('[data-vq-action="simulation-fallback-sample"]');
  await expect(rows).toHaveCount(4);
  await page.evaluate(() => window.__VISIONQC_DEBUG__.addPositionDefinition('QB(TOP)', []));
  await expect(rows).toHaveCount(4);
  await page.locator('[data-vq-action="simulation-fallback-sync"]').click();
  await expect(rows).toHaveCount(5);
  await expect(page.locator('[data-sim-fallback-index="0"][data-sim-fallback-field="fallbackShiftX"]')).toHaveValue('11');
  verifyUiControls(...Object.keys(values).map(field => 'data-sim-fallback-field=' + field),
    'data-sim-fallback-field=sampleImagePath', 'data-vq-action=simulation-fallback-sample',
    'data-vq-action=simulation-fallback-preview', 'data-vq-action=simulation-preview-close',
    'data-vq-action=simulation-fallback-sync');
});

test('Simulation Position add/remove and default save/restore change the stored configuration', async ({ page }) => {
  await mockAgent(page);
  page.on('dialog', dialog => dialog.accept());
  await openSimulation(page, 'integrated');
  await page.locator('#vq43-sim-new-position-name').fill('QA(TOP)');
  await page.locator('#vq43-sim-new-position-aliases').fill('QA_TOP, QA-T');
  await page.locator('[data-vq-action="simulation-add-position"]').click();
  await expect(page.locator('#vq43-toast')).toContainText('QA(TOP) Position을 추가');
  const added = await page.evaluate(() => window.__VISIONQC_DEBUG__.positionDefinitions().find(item => item.name === 'QA(TOP)'));
  expect(added.aliases).toEqual(['QA_TOP', 'QA-T']);
  await expect(page.locator(`[data-sim-active-position="${added.key}"]`)).toHaveCount(1);
  await page.locator(`[data-vq-action="simulation-remove-position"][data-sim-key="${added.key}"]`).click();
  await expect(page.locator(`[data-sim-active-position="${added.key}"]`)).toHaveCount(0);
  expect(await page.evaluate(() => window.__VISIONQC_DEBUG__.positionDefinitions().map(item => item.name))).not.toContain('QA(TOP)');

  const quality = page.locator('input[data-sim-scope="green"][data-sim-field="jpegQuality"]');
  await quality.fill('77');
  await page.locator('[data-vq-action="simulation-save-defaults"]').click();
  await expect(page.locator('#vq43-toast')).toContainText('기본값으로 저장');
  await quality.fill('55');
  await expect.poll(async () => (await request(page)).green.jpegQuality).toBe(55);
  await page.locator('[data-vq-action="simulation-restore-defaults"]').click();
  await expect(page.locator('#vq43-toast')).toContainText('저장한 기본값을 복원');
  await expect(quality).toHaveValue('77');
  expect((await request(page)).green.jpegQuality).toBe(77);
  verifyUiControls('#vq43-sim-new-position-name', '#vq43-sim-new-position-aliases', 'data-vq-action=simulation-add-position',
    'data-vq-action=simulation-remove-position', 'data-vq-action=simulation-save-defaults',
    'data-vq-action=simulation-restore-defaults');
});
