import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join, sep } from 'node:path';
import { linkWeb, modulePath } from '../scripts/link-web.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceStreams, workspaceTools } from '../web-src/workspace/catalog.js';
import { simulationRuntimeSignature } from '../web-src/simulation/signatures.js';
import { agentFetch } from '../web-src/platform/agent.js';
import { csvCell } from '../web-src/shared/csv.js';

const parent = { name: 'Surface', path: 'Surface', type: 'RedAnalyze' };
const child = { name: 'Class', path: 'Surface/Class', type: 'Green' };
const other = { ...child, path: 'Other/Class' };
const info = { streams: [
  { name: 'main', tools: [parent, child, other] },
  { name: 'second', tools: [{ name: 'Locate', type: 'Blue' }] }
] };

test('catalog preserves child paths and the legacy case-sensitive Red opt-in', () => {
  const before = structuredClone(info);
  assert.deepEqual(workspaceStreams(null), []);
  assert.deepEqual(workspaceTools(info, 'missing'), []);
  assert.deepEqual(workspaceTools(info, 'main', 'Green'), [parent, child, other]);
  assert.deepEqual(workspaceTools(info, 'main', 'green'), [child, other]);
  assert.equal(workspaceTools(info).length, 4);
  assert.deepEqual(info, before);
});

test('ES module graph initializes once and automatic registration only adds distinct top-level tools', async t => {
  const events = [];
  const listener = name => events.push(name);
  globalThis.window = { addEventListener: listener };
  globalThis.document = { readyState: 'loading', addEventListener: listener };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  await import('../web-src/app/bootstrap.js');
  await import('../web-src/app/bootstrap.js');
  assert.deepEqual(events, ['visionqc:label-cells-data', 'DOMContentLoaded']);
  const { syncDetectedGreenTools } = await import('../web-src/workspace/registration.js');
  const form = {
    green: { tools: [], judgements: [{ name: 'Other' }, { name: 'Scrap' }] },
    positions: {
      a: { greenWorkspaceInfo: info, greenStreamName: 'main' },
      b: { greenWorkspaceInfo: { streams: [{ tools: [
        { ...parent, name: ' surface ' }, { ...child, path: 'Other\\Class' }
      ] }] } }
    }
  };
  assert.deepEqual(syncDetectedGreenTools(form), ['Surface', 'Class']);
  assert.deepEqual(form.green.tools, ['Surface', 'Class'].map(toolName =>
    ({ toolName, threshold: 0.5, judgement: 'Scrap', selected: false })));
  form.green.tools[0].selected = true;
  assert.deepEqual(syncDetectedGreenTools(form), []);
  assert.equal(form.green.tools[0].selected, true);
  form.green = { tools: [], judgements: [{ name: 'ERROR' }] };
  syncDetectedGreenTools(form);
  assert.equal(form.green.tools[0].judgement, 'Scrap');
});

test('runtime signatures ignore position order and CSV quoting preserves exact data', () => {
  const positions = [{ key: 'B', greenWorkspacePath: 'D:/b' }, { key: 'A', greenWorkspacePath: 'D:/a' }];
  const signature = simulationRuntimeSignature({ positions });
  assert.equal(positions[0].key, 'B');
  assert.equal(signature, simulationRuntimeSignature({ positions: [...positions].reverse() }));
  assert.equal(csvCell('A,"B"'), '"A,""B"""');
});

test('Agent transport sends one loopback request and preserves application failures', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, text: async () => '{"ok":false,"busy":true}'
  }));
  const body = { path: 'D:/sample.vrws' };
  const data = await agentFetch('/api/workspace/inspect', { method: 'POST', body });
  assert.deepEqual(data, { ok: false, busy: true });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'http://127.0.0.1:17891/api/workspace/inspect');
  assert.equal(options.method, 'POST');
  assert.equal(options.body, JSON.stringify(body));
  assert.equal(options.credentials, 'omit');
  assert.equal(options.targetAddressSpace, 'loopback');
});

test('linker rejects invalid ownership, undeclared dependencies and partial sections', t => {
  const dir = mkdtempSync(join(tmpdir(), 'visionqc-web-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = pathToFileURL(dir + sep);
  const put = (name, text) => writeFileSync(new URL(name, root), text);
  const build = () => linkWeb(root).bundle;
  put('order.json', '["a.js","b.js"]');
  put('a.js', 'let sample = 1;\nexport { sample };\n');
  const use = "import { sample } from './a.js';\n";
  put('b.js', use + 'console.log(sample);\n');
  assert.equal(build(), "(() => {\n  'use strict';\n\nlet sample = 1;\nconsole.log(sample);\n})();\n");
  put('b.js', 'let x = 1, y = 2;\nx<!--y;\n');
  assert.throws(build, /HTML comment/);
  put('b.js', 'console.log("<!--"); // <!--\n');
  assert.doesNotThrow(build);
  put('b.js', 'console.log(sample);\n');
  assert.throws(build, /missing import sample/);
  for (const path of ['./missing//../a.js', './/a.js']) {
    put('b.js', use.replace('./a.js', path));
    assert.throws(build, /expected local named imports/);
  }
  put('b.js', use.replace('a.js', 'missing.js'));
  assert.throws(build, /invalid import sample/);
  put('b.js', 'let sample;\n');
  assert.throws(build, /duplicate binding sample/);
  put('b.js', use + 'sample++;\n');
  assert.throws(build, /cannot write/);
  put('b.js', 'function bad() {\n// @resume\n}\n');
  assert.throws(build, /invalid section marker/);
  put('b.js', "function load() { return import('./missing.js'); }\n");
  assert.throws(build, /dynamic import/);
  put('b.js', 'console.log\nexport {};\n(1);\n');
  assert.throws(build, /module directives must/);
  put('b.js', 'console.log(this);\n');
  assert.throws(build, /module-level this/);
  put('b.js', 'const capture = () => this;\n');
  assert.throws(build, /module-level this/);
  put('b.js', 'const obj = { method() { return () => this; } };\n');
  assert.doesNotThrow(build);
  put('a.js', '// swallow next module');
  assert.throws(build, /missing final newline/);
  put('a.js', 'console.log\n');
  put('b.js', '(1);\n');
  assert.throws(build, /statement crosses section boundary/);
  put('a.js', 'let sample;\n');
  put('b.js', 'let first;\n// @resume\nlet second;\n');
  assert.throws(build, /Unlinked section/);
  put('order.json', '["a.js","b.js","b.js","b.js"]');
  assert.throws(build, /repeated section/);
});

test('linker rejects ambiguous URL filenames before reading a different module', t => {
  const dir = mkdtempSync(join(tmpdir(), 'visionqc-path-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = pathToFileURL(dir + sep);
  writeFileSync(join(dir, 'a.js'), 'console.log(1);\n');
  for (const name of ['a.js#copy.js', '%61.js']) {
    writeFileSync(join(dir, name), 'console.log(2);\n');
    writeFileSync(join(dir, 'order.json'), JSON.stringify(['a.js', name]));
    assert.throws(() => linkWeb(root), /unsupported module path/);
    rmSync(join(dir, name));
  }
});

test('linker validates native path components before converting separators', () => {
  assert.equal(modulePath('app\\shell.js', '\\'), 'app/shell.js');
  assert.equal(modulePath('app/shell.js', '/'), 'app/shell.js');
  assert.throws(() => modulePath('..\\outside.js', '/'), /unsupported module path/);
  assert.throws(() => modulePath('..\\outside.js', '\\'), /unsupported module path/);
  assert.throws(() => modulePath('app/../outside.js', '/'), /unsupported module path/);
});

test('linker rejects an import that resolves to another existing file under URL rules', t => {
  const dir = mkdtempSync(join(tmpdir(), 'visionqc-import-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = pathToFileURL(dir + sep);
  mkdirSync(join(dir, 'missing'));
  const specifier = './missing//../a.js';
  assert.equal(new URL(specifier, root).href, new URL('missing/a.js', root).href);
  writeFileSync(join(dir, 'order.json'), '["a.js","missing/a.js","entry.js"]');
  writeFileSync(join(dir, 'a.js'), 'const sample = 1;\nexport { sample };\n');
  writeFileSync(join(dir, 'missing', 'a.js'), 'console.log(2);\n');
  writeFileSync(join(dir, 'entry.js'), "import { sample } from '" + specifier + "';\nconsole.log(sample);\n");
  assert.throws(() => linkWeb(root), /expected local named imports/);
});
