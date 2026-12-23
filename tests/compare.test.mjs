import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bindRuntimeComparison,
  renderRuntimeComparison,
  runtimeCompareBuildKey,
  runtimeCompareCreateJsonlParser,
  runtimeCompareDatasets,
  runtimeCompareDatasetsAsync,
  runtimeCompareFeedJsonlChunk,
  runtimeCompareFilterRows,
  runtimeCompareFinishJsonlParser,
  runtimeCompareMaxFileBytes,
  runtimeComparePaginateRows,
  runtimeCompareParseJsonl,
  runtimeCompareParseMetricKey,
  runtimeCompareReadFileAsync
} from '../web-src/simulation/compare.js';

function createMockElement(tag = 'div', attrs = {}) {
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    attributes: { ...attrs },
    dataset: {},
    innerHTML: '',
    textContent: '',
    value: '',
    checked: false,
    disabled: false,
    hidden: false,
    files: [],
    parentElement: null,
    children,
    appendChild(child) {
      child.parentElement = el;
      children.push(child);
      return child;
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(el.attributes, name) ? el.attributes[name] : null;
    },
    setAttribute(name, value) {
      el.attributes[name] = String(value);
    },
    matches(selector) {
      const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(selector);
      if (!m) return false;
      const val = el.getAttribute(m[1]);
      return m[2] === undefined ? val !== null : val === m[2];
    },
    closest(selector) {
      let cur = el;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(selector) {
      for (const child of children) {
        if (child.matches(selector)) return child;
        const found = child.querySelector(selector);
        if (found) return found;
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, event = {}) {
      const handlers = listeners.get(type) || [];
      for (const fn of handlers) fn({ target: el, ...event });
    }
  };
  return el;
}

function createMockPanelTree() {
  const panel = createMockElement('details', { 'data-rc-panel': '1' });
  const elements = {
    panel,
    fileA: createMockElement('input', { 'data-rc-file': 'a' }),
    fileB: createMockElement('input', { 'data-rc-file': 'b' }),
    fileMetaA: createMockElement('div', { 'data-rc-file-meta': 'a' }),
    fileMetaB: createMockElement('div', { 'data-rc-file-meta': 'b' }),
    runBtn: createMockElement('button', { 'data-rc-action': 'run' }),
    swapBtn: createMockElement('button', { 'data-rc-action': 'swap' }),
    cancelBtn: createMockElement('button', { 'data-rc-action': 'cancel' }),
    resetBtn: createMockElement('button', { 'data-rc-action': 'reset' }),
    statusEl: createMockElement('div', { 'data-rc-status': '' }),
    badgeEl: createMockElement('span', { 'data-rc-badge': '' }),
    resultsEl: createMockElement('div', { 'data-rc-results': '' }),
    summaryHost: createMockElement('div', { 'data-rc-summary-host': '' }),
    metricsHost: createMockElement('div', { 'data-rc-metrics-host': '' }),
    filterCountEl: createMockElement('span', { 'data-rc-filter-count': '' }),
    tableHost: createMockElement('div', { 'data-rc-table-host': '' }),
    inspectorHost: createMockElement('div', { 'data-rc-inspector-host': '' }),
    filterCategory: createMockElement('select', { 'data-rc-filter': 'category' }),
    filterPosition: createMockElement('select', { 'data-rc-filter': 'position' }),
    filterMetricKey: createMockElement('select', { 'data-rc-filter': 'metricKey' }),
    filterSortBy: createMockElement('select', { 'data-rc-filter': 'sortBy' }),
    filterQuery: createMockElement('input', { 'data-rc-filter': 'query' }),
    filterPageSize: createMockElement('select', { 'data-rc-filter': 'pageSize' })
  };
  elements.resultsEl.hidden = true;
  for (const [name, node] of Object.entries(elements)) {
    if (name !== 'panel') panel.appendChild(node);
  }
  return elements;
}

test('runtimeCompareParseJsonl parses BOM, CRLF, malformed lines, oversized lines, truncation, and ordinal 0', () => {
  const input = '\uFEFF' + [
    JSON.stringify({ position: 'CA(TOP)', sourcePath: 'D:\\img\\c0.jpg', ordinal: 0, cellId: 'C0', time: '2026-12-22T01:00:00Z', status: 'OK', values: { 'Surface|area': 12 }, errors: [] }),
    '',
    'not-valid-json',
    '[1, 2, 3]',
    '{"position":"CA(TOP)","sourcePath":"D:/img/c1.jpg","ordinal":"1","cellId":"C1","time":"","status":"NO_REGION","values":{"__proto__":"evil","Surface|area":0},"errors":["warn 1"]}'
  ].join('\r\n');

  const parsed = runtimeCompareParseJsonl(input);
  assert.equal(parsed.parsedCount, 2);
  assert.equal(parsed.blankLines, 1);
  assert.equal(parsed.malformedCount, 2);
  assert.equal(parsed.parseErrors.length, 2);
  assert.equal(parsed.records[0].ordinal, '0');
  assert.equal(parsed.records[0].ordinalNum, 0);
  assert.equal(parsed.records[0].sourcePath, 'D:/img/c0.jpg');
  assert.equal(parsed.records[0].hasIncompleteKey, false);
  assert.equal(parsed.records[1].ordinal, '1');
  assert.equal(Object.prototype.hasOwnProperty.call(parsed.records[1].values, '__proto__'), false);
  assert.equal(parsed.records[1].values['Surface|area'], 0);
  assert.deepEqual(parsed.records[1].errors, ['warn 1']);

  const oversized = runtimeCompareParseJsonl('{"position":"A","sourcePath":"a","ordinal":1,"values":{"k":"' + 'x'.repeat(200) + '"}}\n{"position":"A","sourcePath":"b","ordinal":2}', { maxLineLength: 80 });
  assert.equal(oversized.malformedCount, 1);
  assert.equal(oversized.parsedCount, 1);
  assert.equal(oversized.records[0].sourcePath, 'b');

  const truncated = runtimeCompareParseJsonl('{"position":"A","sourcePath":"1","ordinal":1}\n{"position":"A","sourcePath":"2","ordinal":2}\n{"position":"A","sourcePath":"3","ordinal":3}\n', { maxLines: 2 });
  assert.equal(truncated.truncated, true);
  assert.equal(truncated.parsedCount, 2);
});

test('streaming JSONL parser matches single-shot parser across arbitrary chunk splits', () => {
  const text = [
    JSON.stringify({ position: 'CA(TOP)', sourcePath: 'D:/a.jpg', ordinal: 1, status: 'OK', values: { 'Red|score': 0.5 } }),
    JSON.stringify({ position: 'AN(TOP)', sourcePath: 'D:/한글경로/b.jpg', ordinal: 2, status: 'PARTIAL', values: { 'Red|score': 0.9 } })
  ].join('\n');
  const parser = runtimeCompareCreateJsonlParser();
  for (let i = 0; i < text.length; i += 7) {
    runtimeCompareFeedJsonlChunk(parser, text.slice(i, i + 7));
  }
  const streamed = runtimeCompareFinishJsonlParser(parser);
  const direct = runtimeCompareParseJsonl(text);
  assert.equal(streamed.parsedCount, direct.parsedCount);
  assert.deepEqual(streamed.records.map(r => r.key), direct.records.map(r => r.key));
  assert.equal(streamed.records[1].sourcePath, 'D:/한글경로/b.jpg');
});

test('runtimeCompareParseMetricKey and runtimeCompareBuildKey handle edge cases safely', () => {
  assert.deepEqual(runtimeCompareParseMetricKey('Surface/Class|best_score'), {
    key: 'Surface/Class|best_score',
    path: 'Surface/Class',
    metric: 'best_score'
  });
  assert.deepEqual(runtimeCompareParseMetricKey('A|B|score'), {
    key: 'A|B|score',
    path: 'A|B',
    metric: 'score'
  });
  assert.deepEqual(runtimeCompareParseMetricKey('plain_metric'), {
    key: 'plain_metric',
    path: '(경로 없음)',
    metric: 'plain_metric'
  });

  const k1 = runtimeCompareBuildKey({ position: 'CA(TOP)', sourcePath: 'D:\\dir\\a.jpg', ordinal: 1 });
  const k2 = runtimeCompareBuildKey({ position: 'CA(TOP)', sourcePath: 'D:/dir/a.jpg', ordinal: '1' });
  const k3 = runtimeCompareBuildKey({ position: 'CA(TOP)', sourcePath: 'D:/dir/a.jpg', ordinal: 2 });
  assert.equal(k1.key, k2.key);
  assert.notEqual(k1.key, k3.key);

  const incomplete = runtimeCompareBuildKey({ position: 'CA(TOP)', sourcePath: '', ordinal: null });
  assert.equal(incomplete.hasIncompleteKey, true);
  assert.deepEqual(incomplete.missingKeyFields, ['sourcePath', 'ordinal']);
});

test('runtimeCompareDatasets compares matched metrics, status transitions, unmatched, duplicates, and avoids ground-truth assumptions', () => {
  const logsA = [
    // Identical matched
    { position: 'CA(TOP)', sourcePath: 'D:\\img\\01.jpg', ordinal: 1, cellId: 'C01', time: 't1', status: 'OK', values: { 'Red|area': 10, 'Green|tag': '0012' }, errors: [] },
    // Changed metric + status + type mismatch
    { position: 'CA(TOP)', sourcePath: 'D:/img/02.jpg', ordinal: 2, cellId: 'C02', time: 't2', status: 'OK', values: { 'Red|area': 20, 'Blue|code': '00123', 'Red|onlyA': 1 }, errors: [] },
    // Same sourcePath re-input with different ordinal (must stay separate!)
    { position: 'CA(TOP)', sourcePath: 'D:/img/02.jpg', ordinal: 3, cellId: 'C02', time: 't3', status: 'NO_REGION', values: { 'Red|area': 0 }, errors: [] },
    // Only in A
    { position: 'AN(TOP)', sourcePath: 'D:/img/onlyA.jpg', ordinal: 4, cellId: 'C04', time: 't4', status: 'OK', values: { 'Red|area': 5 }, errors: [] },
    // Duplicate key in A (2 occurrences)
    { position: 'CA(BOT)', sourcePath: 'D:/img/dup.jpg', ordinal: 5, cellId: 'C05a', time: 't5a', status: 'OK', values: { 'Red|area': 100 }, errors: [] },
    { position: 'CA(BOT)', sourcePath: 'D:/img/dup.jpg', ordinal: 5, cellId: 'C05b', time: 't5b', status: 'PARTIAL', values: { 'Red|area': 200 }, errors: ['dup err'] }
  ];
  const logsB = [
    { position: 'CA(TOP)', sourcePath: 'D:/img/01.jpg', ordinal: 1, cellId: 'C01', time: 't1b', status: 'OK', values: { 'Red|area': 10, 'Green|tag': '0012' }, errors: [] },
    { position: 'CA(TOP)', sourcePath: 'D:/img/02.jpg', ordinal: 2, cellId: 'C02', time: 't2b', status: 'PARTIAL', values: { 'Red|area': 35, 'Blue|code': 123, 'Red|onlyB': 2 }, errors: ['Area read failed'] },
    { position: 'CA(TOP)', sourcePath: 'D:/img/02.jpg', ordinal: 3, cellId: 'C02', time: 't3b', status: 'NO_REGION', values: { 'Red|area': 0 }, errors: [] },
    // Only in B
    { position: 'AN(BOT)', sourcePath: 'D:/img/onlyB.jpg', ordinal: 6, cellId: 'C06', time: 't6', status: 'NOT_RUN', values: { 'Red|area': 1 }, errors: [] },
    // Single occurrence in B for the duplicate key
    { position: 'CA(BOT)', sourcePath: 'D:/img/dup.jpg', ordinal: 5, cellId: 'C05a', time: 't5c', status: 'OK', values: { 'Red|area': 150 }, errors: [] }
  ];

  const cmp = runtimeCompareDatasets(logsA, logsB);
  assert.equal(cmp.summary.groundTruthAssumed, false);
  assert.equal(cmp.summary.statusImpliesJudgement, false);
  assert.deepEqual(cmp.summary.identityBasis, ['position', 'sourcePath', 'ordinal']);
  assert.equal(cmp.summary.matchedCount, 3);
  assert.equal(cmp.summary.identicalCount, 2);
  assert.equal(cmp.summary.changedCount, 1);
  assert.equal(cmp.summary.statusChangedCount, 1);
  assert.ok(Math.abs(cmp.summary.disagreementRate - (1 / 3)) < 1e-12);
  assert.equal(cmp.summary.onlyACount, 1);
  assert.equal(cmp.summary.onlyBCount, 1);
  assert.equal(cmp.summary.unmatchedCount, 2);
  assert.equal(cmp.summary.duplicateKeyCount, 1);
  assert.equal(cmp.summary.duplicateRecordCountA, 2);
  assert.equal(cmp.summary.duplicateRecordCountB, 1);
  assert.deepEqual(cmp.statusTransitions, [{ transition: 'OK → PARTIAL', count: 1 }]);

  // Duplicate values (100/200/150) must NOT pollute 1:1 metric statistics for Red|area!
  // Matched Red|area pairs: (10,10), (20,35), (0,0) -> meanA = 10, meanB = 15, meanDelta = +5, maxAbsDelta = 15
  const redArea = cmp.metrics.find(m => m.key === 'Red|area');
  assert.ok(redArea);
  assert.equal(redArea.comparedCount, 3);
  assert.equal(redArea.changedCount, 1);
  assert.equal(redArea.meanA, 10);
  assert.equal(redArea.meanB, 15);
  assert.equal(redArea.meanDelta, 5);
  assert.equal(redArea.maxAbsDelta, 15);

  // String "00123" vs number 123 must be flagged as typeMismatch and NOT coerced!
  const blueCode = cmp.metrics.find(m => m.key === 'Blue|code');
  assert.ok(blueCode);
  assert.equal(blueCode.typeMismatchCount, 1);
  assert.equal(blueCode.numericPairCount, 0);
  assert.equal(blueCode.changedCount, 1);

  const dupRow = cmp.rows.find(r => r.matchKind === 'duplicate');
  assert.ok(dupRow);
  assert.equal(dupRow.recordsA.length, 2);
  assert.equal(dupRow.recordsB.length, 1);
});

test('runtimeCompareDatasets reports null disagreementRate when matchedCount is 0', () => {
  const cmp = runtimeCompareDatasets(
    [{ position: 'CA(TOP)', sourcePath: 'a.jpg', ordinal: 1, status: 'OK', values: {} }],
    [{ position: 'CA(TOP)', sourcePath: 'b.jpg', ordinal: 1, status: 'OK', values: {} }]
  );
  assert.equal(cmp.summary.matchedCount, 0);
  assert.equal(cmp.summary.disagreementRate, null);
  assert.equal(cmp.summary.statusDisagreementRate, null);
});

test('runtimeCompareFilterRows and runtimeComparePaginateRows filter, sort, and paginate accurately', () => {
  const rowsA = [];
  const rowsB = [];
  for (let i = 1; i <= 15; i += 1) {
    rowsA.push({ position: i % 2 === 0 ? 'AN(TOP)' : 'CA(TOP)', sourcePath: `D:/img/${String(i).padStart(2, '0')}.jpg`, ordinal: i, cellId: `CELL_${i}`, status: 'OK', values: { 'Red|score': i * 0.01 } });
    rowsB.push({ position: i % 2 === 0 ? 'AN(TOP)' : 'CA(TOP)', sourcePath: `D:/img/${String(i).padStart(2, '0')}.jpg`, ordinal: i, cellId: `CELL_${i}`, status: i === 5 ? 'ERROR' : 'OK', values: { 'Red|score': i % 3 === 0 ? i * 0.01 + i * 0.1 : i * 0.01 } });
  }
  const cmp = runtimeCompareDatasets(rowsA, rowsB);

  const statusChanged = runtimeCompareFilterRows(cmp, { category: 'statusChanged' });
  assert.equal(statusChanged.length, 1);
  assert.equal(statusChanged[0].ordinal, '5');

  const deltaSorted = runtimeCompareFilterRows(cmp, { category: 'changed', sortBy: 'deltaDesc' });
  assert.equal(deltaSorted[0].ordinal, '15');

  const byPos = runtimeCompareFilterRows(cmp, { position: 'AN(TOP)' });
  assert.equal(byPos.length, 7);

  const page2 = runtimeComparePaginateRows(cmp.rows, 2, 6);
  assert.equal(page2.page, 2);
  assert.equal(page2.totalPages, 3);
  assert.equal(page2.startIndex, 6);
  assert.equal(page2.endIndex, 12);
  assert.equal(page2.items.length, 6);

  const clamped = runtimeComparePaginateRows(cmp.rows, 999, 6);
  assert.equal(clamped.page, 3);
  assert.equal(clamped.items.length, 3);
});

test('runtimeCompareReadFileAsync enforces file size bounds, reads chunks asynchronously, and supports cancellation', async () => {
  await assert.rejects(
    () => runtimeCompareReadFileAsync({ name: 'huge.jsonl', size: runtimeCompareMaxFileBytes + 1 }),
    /허용 한도/
  );

  const payload = [
    JSON.stringify({ position: 'CA(TOP)', sourcePath: 'a.jpg', ordinal: 1, status: 'OK', values: { 'Red|a': 1 } }),
    JSON.stringify({ position: 'CA(TOP)', sourcePath: 'b.jpg', ordinal: 2, status: 'OK', values: { 'Red|a': 2 } })
  ].join('\n');
  const bytes = new TextEncoder().encode(payload);
  const mockFile = {
    name: 'sample.jsonl',
    size: bytes.byteLength,
    slice(start, end) {
      const sub = bytes.slice(start, end);
      return {
        async arrayBuffer() {
          return sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength);
        }
      };
    }
  };
  const progressEvents = [];
  const parsed = await runtimeCompareReadFileAsync(mockFile, {
    chunkBytes: 32,
    onProgress: (ev) => progressEvents.push(ev)
  });
  assert.equal(parsed.fileName, 'sample.jsonl');
  assert.equal(parsed.parsedCount, 2);
  assert.ok(progressEvents.length >= 2);

  await assert.rejects(
    () => runtimeCompareReadFileAsync(mockFile, { chunkBytes: 16, isCancelled: () => true }),
    /취소/
  );

  const asyncCmp = await runtimeCompareDatasetsAsync(parsed, parsed, { batchSize: 1 });
  const syncCmp = runtimeCompareDatasets(parsed, parsed);
  assert.deepEqual(asyncCmp.summary, syncCmp.summary);
});

test('renderRuntimeComparison renders Korean details panel with identity & ground-truth disclaimers, and bindRuntimeComparison safely escapes untrusted values', async () => {
  const html = renderRuntimeComparison();
  assert.match(html, /^<details\b/);
  assert.match(html, /식별 한계/);
  assert.match(html, /position, sourcePath, ordinal/);
  assert.match(html, /Ground Truth/);
  assert.match(html, /OK\/NG/);

  const tree = createMockPanelTree();
  const handle = bindRuntimeComparison(tree.panel);
  assert.ok(handle);
  // Idempotent binding returns null on second call
  assert.equal(bindRuntimeComparison(tree.panel), null);

  const xssPath = 'D:/img/<script>alert(1)</script>.jpg';
  const xssStatus = '"><img src=x onerror=alert(2)>';
  const cmp = await handle.setParsedInputs(
    [{ position: '<b>CA</b>', sourcePath: xssPath, ordinal: 1, cellId: '<svg>', status: 'OK', values: { 'Node<1>|m<2>': '<script>x</script>' }, errors: ['<b>err</b>'] }],
    [{ position: '<b>CA</b>', sourcePath: xssPath, ordinal: 1, cellId: '<svg>', status: xssStatus, values: { 'Node<1>|m<2>': 'safe' }, errors: [] }]
  );
  assert.equal(cmp.summary.changedCount, 1);
  assert.equal(tree.resultsEl.hidden, false);
  assert.doesNotMatch(tree.tableHost.innerHTML, /<script>/);
  assert.doesNotMatch(tree.tableHost.innerHTML, /<img\s+src=x/);
  assert.match(tree.tableHost.innerHTML, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  // Trigger row inspect via delegated click
  const inspectTrigger = createMockElement('button', { 'data-rc-action': 'inspect-row', 'data-rc-row-id': cmp.rows[0].id });
  tree.panel.appendChild(inspectTrigger);
  tree.panel.dispatch('click', { target: inspectTrigger });
  assert.doesNotMatch(tree.inspectorHost.innerHTML, /<script>/);
  assert.match(tree.inspectorHost.innerHTML, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(tree.inspectorHost.innerHTML, /OK\/NG 판정이나 정답을 의미하지 않습니다/);
});

test('bindRuntimeComparison handles filtering, metric drilldown, duplicate inspection, swap, and reset', async () => {
  const tree = createMockPanelTree();
  const handle = bindRuntimeComparison(tree.panel);
  assert.ok(handle);

  const cmp = await handle.setParsedInputs(
    [
      { position: 'CA(TOP)', sourcePath: 'D:/a.jpg', ordinal: 1, cellId: 'C1', status: 'OK', values: { 'Red|score': 0.2 } },
      { position: 'CA(TOP)', sourcePath: 'D:/onlyA.jpg', ordinal: 2, cellId: 'C2', status: 'OK', values: { 'Red|score': 0.3 } },
      { position: 'AN(TOP)', sourcePath: 'D:/dup.jpg', ordinal: 3, cellId: 'C3a', status: 'OK', values: { 'Red|score': 0.4 } },
      { position: 'AN(TOP)', sourcePath: 'D:/dup.jpg', ordinal: 3, cellId: 'C3b', status: 'PARTIAL', values: { 'Red|score': 0.5 } }
    ],
    [
      { position: 'CA(TOP)', sourcePath: 'D:/a.jpg', ordinal: 1, cellId: 'C1', status: 'OK', values: { 'Red|score': 0.8 } },
      { position: 'AN(TOP)', sourcePath: 'D:/dup.jpg', ordinal: 3, cellId: 'C3a', status: 'OK', values: { 'Red|score': 0.4 } }
    ]
  );

  assert.equal(cmp.summary.matchedCount, 1);
  assert.equal(cmp.summary.onlyACount, 1);
  assert.equal(cmp.summary.duplicateKeyCount, 1);

  // Filter to duplicate rows and inspect duplicate row
  tree.filterCategory.value = 'duplicate';
  tree.panel.dispatch('change', { target: tree.filterCategory });
  assert.match(tree.filterCountEl.textContent, /1건/);
  const dupRow = cmp.rows.find(r => r.matchKind === 'duplicate');
  const dupBtn = createMockElement('button', { 'data-rc-action': 'inspect-row', 'data-rc-row-id': dupRow.id });
  tree.panel.appendChild(dupBtn);
  tree.panel.dispatch('click', { target: dupBtn });
  assert.match(tree.inspectorHost.innerHTML, /1:1 매칭을 수행하지 않았습니다/);
  assert.match(tree.inspectorHost.innerHTML, /C3a/);
  assert.match(tree.inspectorHost.innerHTML, /C3b/);

  // Swap A and B -> previous onlyA becomes onlyB
  tree.filterCategory.value = 'all';
  tree.panel.dispatch('change', { target: tree.filterCategory });
  tree.panel.dispatch('click', { target: tree.swapBtn });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.match(tree.statusEl.textContent, /비교 완료/);
  assert.match(tree.summaryHost.innerHTML, /B만 1/);

  // Reset clears results
  tree.panel.dispatch('click', { target: tree.resetBtn });
  assert.equal(tree.resultsEl.hidden, true);
  assert.equal(tree.tableHost.innerHTML, '');
});
