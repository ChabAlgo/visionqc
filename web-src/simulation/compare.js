import { escapeHtml } from '../shared/format.js';

const runtimeCompareMaxFileBytes = 50 * 1024 * 1024;
const runtimeCompareMaxLines = 200000;
const runtimeCompareMaxLineLength = 2 * 1024 * 1024;
const runtimeCompareChunkBytes = 512 * 1024;
const runtimeCompareBatchSize = 2000;
const runtimeCompareDefaultPageSize = 50;
const runtimeCompareAllowedPageSizes = [25, 50, 100, 200];
const runtimeCompareMaxParseErrorSamples = 50;
const runtimeCompareMaxStatusTransitions = 12;

function runtimeCompareIsPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function runtimeCompareIsFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function runtimeCompareIsUnsafeProp(key) {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

function runtimeCompareNormalizePath(value) {
  return String(value ?? '').trim().replace(/\\/g, '/');
}

function runtimeCompareNormalizeOrdinal(value) {
  if (value === null || value === undefined) return { text: '', numeric: null, missing: true };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { text: String(value), numeric: null, missing: false };
    return { text: String(value), numeric: value, missing: false };
  }
  const trimmed = String(value).trim();
  if (!trimmed) return { text: '', numeric: null, missing: true };
  if (/^-?\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isSafeInteger(num)) return { text: String(num), numeric: num, missing: false };
  }
  return { text: trimmed, numeric: null, missing: false };
}

function runtimeCompareBuildKey(record) {
  const position = String(record?.position ?? '').trim();
  const sourcePath = runtimeCompareNormalizePath(record?.sourcePath ?? '');
  const ord = runtimeCompareNormalizeOrdinal(record?.ordinal);
  const missingKeyFields = [];
  if (!position) missingKeyFields.push('position');
  if (!sourcePath) missingKeyFields.push('sourcePath');
  if (ord.missing) missingKeyFields.push('ordinal');
  return {
    key: JSON.stringify([position, sourcePath, ord.text]),
    position,
    sourcePath,
    ordinal: ord.text,
    ordinalNum: ord.numeric,
    missingKeyFields,
    hasIncompleteKey: missingKeyFields.length > 0
  };
}

function runtimeCompareParseMetricKey(metricKey) {
  const raw = String(metricKey ?? '');
  const idx = raw.lastIndexOf('|');
  if (idx === -1) return { key: raw, path: '(경로 없음)', metric: raw || '(메트릭 없음)' };
  const path = raw.slice(0, idx).trim() || '(경로 없음)';
  const metric = raw.slice(idx + 1).trim() || '(메트릭 없음)';
  return { key: raw, path, metric };
}

function runtimeCompareNormalizeErrors(rawErrors) {
  if (rawErrors === null || rawErrors === undefined) return [];
  const items = Array.isArray(rawErrors) ? rawErrors : [rawErrors];
  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item === null || item === undefined) continue;
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed) out.push(trimmed);
    } else if (typeof item === 'object') {
      try {
        const parts = [];
        if (item.code !== undefined && item.code !== null && String(item.code).trim()) parts.push(`[${String(item.code).trim()}]`);
        if (item.path !== undefined && item.path !== null && String(item.path).trim()) parts.push(String(item.path).trim());
        if (item.field !== undefined && item.field !== null && String(item.field).trim()) parts.push(String(item.field).trim());
        const msg = item.message ?? item.error ?? item.reason ?? '';
        if (String(msg).trim()) parts.push(String(msg).trim());
        out.push(parts.length ? parts.join(' ') : JSON.stringify(item));
      } catch (_) {
        out.push(String(item));
      }
    } else {
      out.push(String(item));
    }
  }
  return out;
}

function runtimeCompareNormalizeValues(rawValues) {
  const out = Object.create(null);
  if (!runtimeCompareIsPlainObject(rawValues)) return out;
  const keys = Object.keys(rawValues);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (runtimeCompareIsUnsafeProp(key)) continue;
    out[key] = rawValues[key];
  }
  return out;
}

function runtimeCompareNormalizeRecord(raw, lineNumber = 0) {
  if (!runtimeCompareIsPlainObject(raw)) return null;
  const keyInfo = runtimeCompareBuildKey(raw);
  const rawSourcePath = String(raw.sourcePath ?? '');
  const cellId = raw.cellId === null || raw.cellId === undefined ? '' : String(raw.cellId).trim();
  const time = raw.time === null || raw.time === undefined ? '' : String(raw.time).trim();
  const status = raw.status === null || raw.status === undefined ? '' : String(raw.status).trim();
  return {
    lineNumber,
    key: keyInfo.key,
    position: keyInfo.position,
    sourcePath: keyInfo.sourcePath,
    rawSourcePath,
    ordinal: keyInfo.ordinal,
    ordinalNum: keyInfo.ordinalNum,
    missingKeyFields: keyInfo.missingKeyFields,
    hasIncompleteKey: keyInfo.hasIncompleteKey,
    cellId,
    time,
    status,
    values: runtimeCompareNormalizeValues(raw.values),
    errors: runtimeCompareNormalizeErrors(raw.errors)
  };
}

function runtimeCompareCreateJsonlParser(options = {}) {
  const maxLines = Number.isFinite(Number(options.maxLines)) && Number(options.maxLines) > 0
    ? Math.trunc(Number(options.maxLines))
    : runtimeCompareMaxLines;
  const maxLineLength = Number.isFinite(Number(options.maxLineLength)) && Number(options.maxLineLength) > 0
    ? Math.trunc(Number(options.maxLineLength))
    : runtimeCompareMaxLineLength;
  const maxErrorSamples = Number.isFinite(Number(options.maxErrorSamples)) && Number(options.maxErrorSamples) >= 0
    ? Math.trunc(Number(options.maxErrorSamples))
    : runtimeCompareMaxParseErrorSamples;
  return {
    maxLines,
    maxLineLength,
    maxErrorSamples,
    remainder: '',
    oversizedLine: false,
    started: false,
    lineNumber: 0,
    blankLines: 0,
    malformedCount: 0,
    incompleteKeyCount: 0,
    truncated: false,
    parseErrors: [],
    records: []
  };
}

function runtimeComparePushParseError(parser, lineNumber, message) {
  parser.malformedCount += 1;
  if (parser.parseErrors.length < parser.maxErrorSamples) {
    parser.parseErrors.push({ lineNumber, message });
  }
}

function runtimeCompareProcessLine(parser, rawLine) {
  if (parser.truncated) return;
  parser.lineNumber += 1;
  if (parser.lineNumber > parser.maxLines) {
    parser.truncated = true;
    return;
  }
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  if (!line.trim()) {
    parser.blankLines += 1;
    return;
  }
  if (line.length > parser.maxLineLength) {
    runtimeComparePushParseError(parser, parser.lineNumber, `단일 줄 길이 제한(${parser.maxLineLength.toLocaleString('ko-KR')}자)을 초과했습니다.`);
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch (err) {
    runtimeComparePushParseError(parser, parser.lineNumber, `JSON 구문 오류: ${err?.message || '파싱 실패'}`);
    return;
  }
  const normalized = runtimeCompareNormalizeRecord(parsed, parser.lineNumber);
  if (!normalized) {
    runtimeComparePushParseError(parser, parser.lineNumber, 'JSON 객체({}) 형식이 아닙니다.');
    return;
  }
  if (normalized.hasIncompleteKey) parser.incompleteKeyCount += 1;
  parser.records.push(normalized);
}

function runtimeCompareFeedJsonlChunk(parser, chunkText) {
  if (parser.truncated || !chunkText) return;
  let text = String(chunkText);
  if (!parser.started) {
    parser.started = true;
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  }
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) !== 10) continue;
    const segment = text.slice(start, i);
    start = i + 1;
    if (parser.oversizedLine) {
      parser.lineNumber += 1;
      if (parser.lineNumber > parser.maxLines) {
        parser.truncated = true;
        parser.remainder = '';
        parser.oversizedLine = false;
        return;
      }
      runtimeComparePushParseError(parser, parser.lineNumber, `단일 줄 길이 제한(${parser.maxLineLength.toLocaleString('ko-KR')}자)을 초과했습니다.`);
      parser.remainder = '';
      parser.oversizedLine = false;
    } else {
      const fullLine = parser.remainder ? parser.remainder + segment : segment;
      parser.remainder = '';
      runtimeCompareProcessLine(parser, fullLine);
      if (parser.truncated) return;
    }
  }
  if (start < text.length) {
    const tail = text.slice(start);
    if (parser.oversizedLine) return;
    if (parser.remainder.length + tail.length > parser.maxLineLength) {
      parser.oversizedLine = true;
      parser.remainder = '';
    } else {
      parser.remainder += tail;
    }
  }
}

function runtimeCompareFinishJsonlParser(parser) {
  if (!parser.truncated) {
    if (parser.oversizedLine) {
      parser.lineNumber += 1;
      if (parser.lineNumber > parser.maxLines) {
        parser.truncated = true;
      } else {
        runtimeComparePushParseError(parser, parser.lineNumber, `단일 줄 길이 제한(${parser.maxLineLength.toLocaleString('ko-KR')}자)을 초과했습니다.`);
      }
      parser.oversizedLine = false;
      parser.remainder = '';
    } else if (parser.remainder) {
      const lastLine = parser.remainder;
      parser.remainder = '';
      runtimeCompareProcessLine(parser, lastLine);
    }
  }
  return {
    records: parser.records,
    totalLines: parser.truncated ? parser.maxLines : parser.lineNumber,
    blankLines: parser.blankLines,
    parsedCount: parser.records.length,
    malformedCount: parser.malformedCount,
    incompleteKeyCount: parser.incompleteKeyCount,
    truncated: parser.truncated,
    maxLines: parser.maxLines,
    parseErrors: parser.parseErrors
  };
}

function runtimeCompareParseJsonl(text, options = {}) {
  const parser = runtimeCompareCreateJsonlParser(options);
  runtimeCompareFeedJsonlChunk(parser, String(text ?? ''));
  return runtimeCompareFinishJsonlParser(parser);
}

function runtimeCompareValueEquals(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!runtimeCompareValueEquals(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!runtimeCompareValueEquals(a[key], b[key])) return false;
  }
  return true;
}

function runtimeCompareKahanAdd(acc, value) {
  const y = value - acc.c;
  const t = acc.sum + y;
  acc.c = (t - acc.sum) - y;
  acc.sum = t;
}

function runtimeCompareFormatNumber(value, maxDecimals = 6) {
  if (!runtimeCompareIsFiniteNumber(value)) return String(value);
  if (Object.is(value, -0)) return '0';
  if (Number.isInteger(value)) return value.toLocaleString('ko-KR');
  const abs = Math.abs(value);
  if (abs !== 0 && (abs < 1e-6 || abs >= 1e12)) return value.toExponential(4);
  return Number(value.toFixed(maxDecimals)).toLocaleString('ko-KR', { maximumFractionDigits: maxDecimals });
}

function runtimeCompareFormatValue(value) {
  if (value === undefined) return '-';
  if (value === null) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value);
    return runtimeCompareFormatNumber(value, 6);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value === '' ? '(빈 문자열)' : value;
  try {
    return JSON.stringify(value);
  } catch (_) {
    return String(value);
  }
}

function runtimeCompareFormatDelta(delta) {
  if (!runtimeCompareIsFiniteNumber(delta)) return '-';
  if (delta === 0) return '0';
  const sign = delta > 0 ? '+' : '-';
  return `${sign}${runtimeCompareFormatNumber(Math.abs(delta), 6)}`;
}

function runtimeCompareFormatRate(rate) {
  if (!runtimeCompareIsFiniteNumber(rate)) return '-';
  return `${(rate * 100).toFixed(2)}%`;
}

function runtimeCompareFormatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '-';
  if (n < 1024) return `${Math.trunc(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function runtimeCompareStatusLabel(status) {
  return status ? status : '(없음)';
}

function runtimeCompareNormalizeInput(input) {
  if (Array.isArray(input)) {
    const records = [];
    let malformedCount = 0;
    let incompleteKeyCount = 0;
    for (let i = 0; i < input.length; i += 1) {
      const item = input[i];
      if (item && typeof item === 'object' && typeof item.key === 'string' && runtimeCompareIsPlainObject(item.values) && Array.isArray(item.errors)) {
        records.push(item);
        if (item.hasIncompleteKey) incompleteKeyCount += 1;
      } else {
        const normalized = runtimeCompareNormalizeRecord(item, i + 1);
        if (normalized) {
          records.push(normalized);
          if (normalized.hasIncompleteKey) incompleteKeyCount += 1;
        } else {
          malformedCount += 1;
        }
      }
    }
    return {
      records,
      totalLines: input.length,
      blankLines: 0,
      parsedCount: records.length,
      malformedCount,
      incompleteKeyCount,
      truncated: false,
      parseErrors: []
    };
  }
  if (input && typeof input === 'object' && Array.isArray(input.records)) {
    const base = runtimeCompareNormalizeInput(input.records);
    return {
      ...base,
      totalLines: Number.isFinite(Number(input.totalLines)) ? Number(input.totalLines) : base.totalLines,
      blankLines: Number.isFinite(Number(input.blankLines)) ? Number(input.blankLines) : 0,
      malformedCount: Number.isFinite(Number(input.malformedCount)) ? Number(input.malformedCount) : base.malformedCount,
      incompleteKeyCount: Number.isFinite(Number(input.incompleteKeyCount)) ? Number(input.incompleteKeyCount) : base.incompleteKeyCount,
      truncated: Boolean(input.truncated),
      maxLines: Number.isFinite(Number(input.maxLines)) ? Number(input.maxLines) : runtimeCompareMaxLines,
      parseErrors: Array.isArray(input.parseErrors) ? input.parseErrors : [],
      fileName: typeof input.fileName === 'string' ? input.fileName : '',
      fileSize: Number.isFinite(Number(input.fileSize)) ? Number(input.fileSize) : null
    };
  }
  return {
    records: [],
    totalLines: 0,
    blankLines: 0,
    parsedCount: 0,
    malformedCount: 0,
    incompleteKeyCount: 0,
    truncated: false,
    parseErrors: []
  };
}

function runtimeCompareCreateAccumulator(parsedA, parsedB, options = {}) {
  const numericTolerance = runtimeCompareIsFiniteNumber(Number(options.numericTolerance)) && Number(options.numericTolerance) >= 0
    ? Number(options.numericTolerance)
    : 0;
  const mapA = new Map();
  const mapB = new Map();
  const keyOrder = [];
  const seenKeys = new Set();

  for (let i = 0; i < parsedA.records.length; i += 1) {
    const rec = parsedA.records[i];
    let list = mapA.get(rec.key);
    if (!list) {
      list = [];
      mapA.set(rec.key, list);
    }
    list.push(rec);
    if (!seenKeys.has(rec.key)) {
      seenKeys.add(rec.key);
      keyOrder.push(rec.key);
    }
  }
  for (let i = 0; i < parsedB.records.length; i += 1) {
    const rec = parsedB.records[i];
    let list = mapB.get(rec.key);
    if (!list) {
      list = [];
      mapB.set(rec.key, list);
    }
    list.push(rec);
    if (!seenKeys.has(rec.key)) {
      seenKeys.add(rec.key);
      keyOrder.push(rec.key);
    }
  }

  return {
    parsedA,
    parsedB,
    numericTolerance,
    mapA,
    mapB,
    keyOrder,
    rows: [],
    positions: new Set(),
    metricStats: new Map(),
    pathStats: new Map(),
    statusTransitions: new Map(),
    counts: {
      matchedCount: 0,
      identicalCount: 0,
      changedCount: 0,
      statusChangedCount: 0,
      metricChangedRowCount: 0,
      errorsChangedRowCount: 0,
      cellIdChangedCount: 0,
      onlyACount: 0,
      onlyBCount: 0,
      duplicateKeyCount: 0,
      duplicateRecordCountA: 0,
      duplicateRecordCountB: 0,
      errorRowCountA: 0,
      errorRowCountB: 0,
      incompleteKeyRowCount: 0
    }
  };
}

function runtimeCompareGetMetricStat(acc, metricKey) {
  let stat = acc.metricStats.get(metricKey);
  if (!stat) {
    const parsed = runtimeCompareParseMetricKey(metricKey);
    stat = {
      key: metricKey,
      path: parsed.path,
      metric: parsed.metric,
      comparedCount: 0,
      bothPresentCount: 0,
      onlyACount: 0,
      onlyBCount: 0,
      changedCount: 0,
      numericPairCount: 0,
      typeMismatchCount: 0,
      increasedCount: 0,
      decreasedCount: 0,
      equalNumericCount: 0,
      sumA: { sum: 0, c: 0 },
      sumB: { sum: 0, c: 0 },
      sumDelta: { sum: 0, c: 0 },
      minDelta: Number.POSITIVE_INFINITY,
      maxDelta: Number.NEGATIVE_INFINITY,
      maxAbsDelta: -1
    };
    acc.metricStats.set(metricKey, stat);
  }
  return stat;
}

function runtimeCompareGetPathStat(acc, path) {
  let stat = acc.pathStats.get(path);
  if (!stat) {
    stat = {
      path,
      metricKeys: new Set(),
      changedMetricEntries: 0,
      affectedRowCount: 0,
      maxAbsDelta: -1
    };
    acc.pathStats.set(path, stat);
  }
  return stat;
}

function runtimeCompareProcessKey(acc, key, rowIndex) {
  const listA = acc.mapA.get(key) || [];
  const listB = acc.mapB.get(key) || [];
  const sample = listA[0] || listB[0];
  if (sample.position) acc.positions.add(sample.position);
  if (sample.hasIncompleteKey) acc.counts.incompleteKeyRowCount += 1;

  if (listA.length > 1 || listB.length > 1) {
    acc.counts.duplicateKeyCount += 1;
    acc.counts.duplicateRecordCountA += listA.length;
    acc.counts.duplicateRecordCountB += listB.length;
    const hasErrA = listA.some(r => r.errors.length > 0);
    const hasErrB = listB.some(r => r.errors.length > 0);
    if (hasErrA) acc.counts.errorRowCountA += 1;
    if (hasErrB) acc.counts.errorRowCountB += 1;
    acc.rows.push({
      id: `rc-row-${rowIndex}`,
      key,
      matchKind: 'duplicate',
      position: sample.position,
      sourcePath: sample.sourcePath,
      ordinal: sample.ordinal,
      ordinalNum: sample.ordinalNum,
      hasIncompleteKey: sample.hasIncompleteKey,
      missingKeyFields: sample.missingKeyFields,
      cellIdA: listA[0]?.cellId || '',
      cellIdB: listB[0]?.cellId || '',
      statusA: listA[0]?.status || '',
      statusB: listB[0]?.status || '',
      statusChanged: false,
      cellIdChanged: false,
      errorsChanged: false,
      hasErrors: hasErrA || hasErrB,
      recordA: listA[0] || null,
      recordB: listB[0] || null,
      recordsA: listA,
      recordsB: listB,
      countA: listA.length,
      countB: listB.length,
      metrics: [],
      changedMetricCount: 0,
      onlyAMetricCount: 0,
      onlyBMetricCount: 0,
      maxAbsDelta: null,
      changedPaths: [],
      presentMetricKeys: [],
      changedMetricKeys: []
    });
    return;
  }

  if (listA.length === 1 && listB.length === 0) {
    const recA = listA[0];
    acc.counts.onlyACount += 1;
    if (recA.errors.length > 0) acc.counts.errorRowCountA += 1;
    const keysA = Object.keys(recA.values).sort();
    const metrics = keysA.map((mKey) => {
      const parsed = runtimeCompareParseMetricKey(mKey);
      return {
        key: mKey,
        path: parsed.path,
        metric: parsed.metric,
        hasA: true,
        hasB: false,
        valA: recA.values[mKey],
        valB: undefined,
        delta: null,
        absDelta: null,
        typeMismatch: false,
        state: 'onlyA',
        changed: true
      };
    });
    acc.rows.push({
      id: `rc-row-${rowIndex}`,
      key,
      matchKind: 'onlyA',
      position: recA.position,
      sourcePath: recA.sourcePath,
      ordinal: recA.ordinal,
      ordinalNum: recA.ordinalNum,
      hasIncompleteKey: recA.hasIncompleteKey,
      missingKeyFields: recA.missingKeyFields,
      cellIdA: recA.cellId,
      cellIdB: '',
      statusA: recA.status,
      statusB: '',
      statusChanged: false,
      cellIdChanged: false,
      errorsChanged: false,
      hasErrors: recA.errors.length > 0,
      recordA: recA,
      recordB: null,
      recordsA: listA,
      recordsB: [],
      countA: 1,
      countB: 0,
      metrics,
      changedMetricCount: 0,
      onlyAMetricCount: metrics.length,
      onlyBMetricCount: 0,
      maxAbsDelta: null,
      changedPaths: [],
      presentMetricKeys: keysA,
      changedMetricKeys: []
    });
    return;
  }

  if (listA.length === 0 && listB.length === 1) {
    const recB = listB[0];
    acc.counts.onlyBCount += 1;
    if (recB.errors.length > 0) acc.counts.errorRowCountB += 1;
    const keysB = Object.keys(recB.values).sort();
    const metrics = keysB.map((mKey) => {
      const parsed = runtimeCompareParseMetricKey(mKey);
      return {
        key: mKey,
        path: parsed.path,
        metric: parsed.metric,
        hasA: false,
        hasB: true,
        valA: undefined,
        valB: recB.values[mKey],
        delta: null,
        absDelta: null,
        typeMismatch: false,
        state: 'onlyB',
        changed: true
      };
    });
    acc.rows.push({
      id: `rc-row-${rowIndex}`,
      key,
      matchKind: 'onlyB',
      position: recB.position,
      sourcePath: recB.sourcePath,
      ordinal: recB.ordinal,
      ordinalNum: recB.ordinalNum,
      hasIncompleteKey: recB.hasIncompleteKey,
      missingKeyFields: recB.missingKeyFields,
      cellIdA: '',
      cellIdB: recB.cellId,
      statusA: '',
      statusB: recB.status,
      statusChanged: false,
      cellIdChanged: false,
      errorsChanged: false,
      hasErrors: recB.errors.length > 0,
      recordA: null,
      recordB: recB,
      recordsA: [],
      recordsB: listB,
      countA: 0,
      countB: 1,
      metrics,
      changedMetricCount: 0,
      onlyAMetricCount: 0,
      onlyBMetricCount: metrics.length,
      maxAbsDelta: null,
      changedPaths: [],
      presentMetricKeys: keysB,
      changedMetricKeys: []
    });
    return;
  }

  const recA = listA[0];
  const recB = listB[0];
  acc.counts.matchedCount += 1;
  if (recA.errors.length > 0) acc.counts.errorRowCountA += 1;
  if (recB.errors.length > 0) acc.counts.errorRowCountB += 1;

  const statusChanged = recA.status !== recB.status;
  const cellIdChanged = recA.cellId !== recB.cellId;
  const errorsChanged = !runtimeCompareValueEquals(recA.errors, recB.errors);
  if (statusChanged) {
    acc.counts.statusChangedCount += 1;
    const tKey = `${runtimeCompareStatusLabel(recA.status)} → ${runtimeCompareStatusLabel(recB.status)}`;
    acc.statusTransitions.set(tKey, (acc.statusTransitions.get(tKey) || 0) + 1);
  }
  if (cellIdChanged) acc.counts.cellIdChangedCount += 1;
  if (errorsChanged) acc.counts.errorsChangedRowCount += 1;

  const metricKeySet = new Set([...Object.keys(recA.values), ...Object.keys(recB.values)]);
  const sortedMetricKeys = Array.from(metricKeySet).sort();
  const metrics = [];
  const changedPathSet = new Set();
  const changedMetricKeys = [];
  let changedMetricCount = 0;
  let onlyAMetricCount = 0;
  let onlyBMetricCount = 0;
  let maxAbsDelta = null;

  for (let i = 0; i < sortedMetricKeys.length; i += 1) {
    const mKey = sortedMetricKeys[i];
    const hasA = Object.prototype.hasOwnProperty.call(recA.values, mKey);
    const hasB = Object.prototype.hasOwnProperty.call(recB.values, mKey);
    const valA = hasA ? recA.values[mKey] : undefined;
    const valB = hasB ? recB.values[mKey] : undefined;
    const mStat = runtimeCompareGetMetricStat(acc, mKey);
    const pStat = runtimeCompareGetPathStat(acc, mStat.path);
    pStat.metricKeys.add(mKey);
    mStat.comparedCount += 1;

    let state = 'equal';
    let changed = false;
    let delta = null;
    let absDelta = null;
    let typeMismatch = false;

    if (hasA && !hasB) {
      state = 'onlyA';
      changed = true;
      onlyAMetricCount += 1;
      mStat.onlyACount += 1;
    } else if (!hasA && hasB) {
      state = 'onlyB';
      changed = true;
      onlyBMetricCount += 1;
      mStat.onlyBCount += 1;
    } else {
      mStat.bothPresentCount += 1;
      const numA = runtimeCompareIsFiniteNumber(valA);
      const numB = runtimeCompareIsFiniteNumber(valB);
      if (numA && numB) {
        delta = valB - valA;
        absDelta = Math.abs(delta);
        changed = absDelta > acc.numericTolerance;
        state = changed ? 'changed' : 'equal';
        mStat.numericPairCount += 1;
        runtimeCompareKahanAdd(mStat.sumA, valA);
        runtimeCompareKahanAdd(mStat.sumB, valB);
        runtimeCompareKahanAdd(mStat.sumDelta, delta);
        if (delta < mStat.minDelta) mStat.minDelta = delta;
        if (delta > mStat.maxDelta) mStat.maxDelta = delta;
        if (absDelta > mStat.maxAbsDelta) mStat.maxAbsDelta = absDelta;
        if (delta > acc.numericTolerance) mStat.increasedCount += 1;
        else if (delta < -acc.numericTolerance) mStat.decreasedCount += 1;
        else mStat.equalNumericCount += 1;
        if (absDelta > pStat.maxAbsDelta) pStat.maxAbsDelta = absDelta;
        if (changed && (maxAbsDelta === null || absDelta > maxAbsDelta)) maxAbsDelta = absDelta;
      } else {
        if (valA !== null && valB !== null && typeof valA !== typeof valB) {
          typeMismatch = true;
          mStat.typeMismatchCount += 1;
        }
        changed = !runtimeCompareValueEquals(valA, valB);
        state = typeMismatch ? 'typeMismatch' : changed ? 'changed' : 'equal';
      }
    }

    if (changed) {
      changedMetricCount += 1;
      mStat.changedCount += 1;
      pStat.changedMetricEntries += 1;
      changedPathSet.add(mStat.path);
      changedMetricKeys.push(mKey);
    }

    metrics.push({
      key: mKey,
      path: mStat.path,
      metric: mStat.metric,
      hasA,
      hasB,
      valA,
      valB,
      delta,
      absDelta,
      typeMismatch,
      state,
      changed
    });
  }

  for (const p of changedPathSet) {
    const pStat = acc.pathStats.get(p);
    if (pStat) pStat.affectedRowCount += 1;
  }

  if (changedMetricCount > 0) acc.counts.metricChangedRowCount += 1;
  const anyDiff = statusChanged || changedMetricCount > 0 || errorsChanged;
  if (anyDiff) acc.counts.changedCount += 1;
  else acc.counts.identicalCount += 1;

  acc.rows.push({
    id: `rc-row-${rowIndex}`,
    key,
    matchKind: anyDiff ? 'changed' : 'identical',
    position: recA.position,
    sourcePath: recA.sourcePath,
    ordinal: recA.ordinal,
    ordinalNum: recA.ordinalNum,
    hasIncompleteKey: recA.hasIncompleteKey || recB.hasIncompleteKey,
    missingKeyFields: recA.missingKeyFields.length ? recA.missingKeyFields : recB.missingKeyFields,
    cellIdA: recA.cellId,
    cellIdB: recB.cellId,
    statusA: recA.status,
    statusB: recB.status,
    statusChanged,
    cellIdChanged,
    errorsChanged,
    hasErrors: recA.errors.length > 0 || recB.errors.length > 0,
    recordA: recA,
    recordB: recB,
    recordsA: listA,
    recordsB: listB,
    countA: 1,
    countB: 1,
    metrics,
    changedMetricCount,
    onlyAMetricCount,
    onlyBMetricCount,
    maxAbsDelta,
    changedPaths: Array.from(changedPathSet).sort(),
    presentMetricKeys: sortedMetricKeys,
    changedMetricKeys
  });
}

function runtimeCompareFinalizeAccumulator(acc) {
  const matched = acc.counts.matchedCount;
  const metrics = Array.from(acc.metricStats.values()).map((stat) => {
    const n = stat.numericPairCount;
    return {
      key: stat.key,
      path: stat.path,
      metric: stat.metric,
      comparedCount: stat.comparedCount,
      bothPresentCount: stat.bothPresentCount,
      onlyACount: stat.onlyACount,
      onlyBCount: stat.onlyBCount,
      changedCount: stat.changedCount,
      changeRate: stat.comparedCount > 0 ? stat.changedCount / stat.comparedCount : null,
      numericPairCount: n,
      typeMismatchCount: stat.typeMismatchCount,
      increasedCount: stat.increasedCount,
      decreasedCount: stat.decreasedCount,
      equalNumericCount: stat.equalNumericCount,
      meanA: n > 0 ? stat.sumA.sum / n : null,
      meanB: n > 0 ? stat.sumB.sum / n : null,
      meanDelta: n > 0 ? stat.sumDelta.sum / n : null,
      minDelta: n > 0 ? stat.minDelta : null,
      maxDelta: n > 0 ? stat.maxDelta : null,
      maxAbsDelta: n > 0 && stat.maxAbsDelta >= 0 ? stat.maxAbsDelta : null
    };
  }).sort((a, b) => {
    if (b.changedCount !== a.changedCount) return b.changedCount - a.changedCount;
    const dA = a.maxAbsDelta ?? -1;
    const dB = b.maxAbsDelta ?? -1;
    if (dB !== dA) return dB - dA;
    return a.key.localeCompare(b.key);
  });

  const paths = Array.from(acc.pathStats.values()).map((stat) => ({
    path: stat.path,
    metricCount: stat.metricKeys.size,
    changedMetricEntries: stat.changedMetricEntries,
    affectedRowCount: stat.affectedRowCount,
    maxAbsDelta: stat.maxAbsDelta >= 0 ? stat.maxAbsDelta : null
  })).sort((a, b) => {
    if (b.affectedRowCount !== a.affectedRowCount) return b.affectedRowCount - a.affectedRowCount;
    if (b.changedMetricEntries !== a.changedMetricEntries) return b.changedMetricEntries - a.changedMetricEntries;
    return a.path.localeCompare(b.path);
  });

  const statusTransitions = Array.from(acc.statusTransitions.entries())
    .map(([transition, count]) => ({ transition, count }))
    .sort((a, b) => b.count - a.count || a.transition.localeCompare(b.transition));

  return {
    summary: {
      totalRecordsA: acc.parsedA.parsedCount,
      totalRecordsB: acc.parsedB.parsedCount,
      malformedLinesA: acc.parsedA.malformedCount,
      malformedLinesB: acc.parsedB.malformedCount,
      truncatedA: acc.parsedA.truncated,
      truncatedB: acc.parsedB.truncated,
      incompleteKeyCountA: acc.parsedA.incompleteKeyCount,
      incompleteKeyCountB: acc.parsedB.incompleteKeyCount,
      incompleteKeyRowCount: acc.counts.incompleteKeyRowCount,
      uniqueKeyCount: acc.keyOrder.length,
      matchedCount: matched,
      identicalCount: acc.counts.identicalCount,
      changedCount: acc.counts.changedCount,
      disagreementRate: matched > 0 ? acc.counts.changedCount / matched : null,
      statusChangedCount: acc.counts.statusChangedCount,
      statusDisagreementRate: matched > 0 ? acc.counts.statusChangedCount / matched : null,
      metricChangedRowCount: acc.counts.metricChangedRowCount,
      errorsChangedRowCount: acc.counts.errorsChangedRowCount,
      cellIdChangedCount: acc.counts.cellIdChangedCount,
      onlyACount: acc.counts.onlyACount,
      onlyBCount: acc.counts.onlyBCount,
      unmatchedCount: acc.counts.onlyACount + acc.counts.onlyBCount,
      duplicateKeyCount: acc.counts.duplicateKeyCount,
      duplicateRecordCountA: acc.counts.duplicateRecordCountA,
      duplicateRecordCountB: acc.counts.duplicateRecordCountB,
      errorRowCountA: acc.counts.errorRowCountA,
      errorRowCountB: acc.counts.errorRowCountB,
      groundTruthAssumed: false,
      statusImpliesJudgement: false,
      identityBasis: ['position', 'sourcePath', 'ordinal']
    },
    parseInfo: {
      a: {
        fileName: acc.parsedA.fileName || '',
        fileSize: acc.parsedA.fileSize ?? null,
        totalLines: acc.parsedA.totalLines,
        parsedCount: acc.parsedA.parsedCount,
        malformedCount: acc.parsedA.malformedCount,
        truncated: acc.parsedA.truncated,
        parseErrors: acc.parsedA.parseErrors
      },
      b: {
        fileName: acc.parsedB.fileName || '',
        fileSize: acc.parsedB.fileSize ?? null,
        totalLines: acc.parsedB.totalLines,
        parsedCount: acc.parsedB.parsedCount,
        malformedCount: acc.parsedB.malformedCount,
        truncated: acc.parsedB.truncated,
        parseErrors: acc.parsedB.parseErrors
      }
    },
    positions: Array.from(acc.positions).sort(),
    statusTransitions,
    metrics,
    paths,
    rows: acc.rows
  };
}

function runtimeCompareDatasets(inputA, inputB, options = {}) {
  const parsedA = runtimeCompareNormalizeInput(inputA);
  const parsedB = runtimeCompareNormalizeInput(inputB);
  const acc = runtimeCompareCreateAccumulator(parsedA, parsedB, options);
  for (let i = 0; i < acc.keyOrder.length; i += 1) {
    runtimeCompareProcessKey(acc, acc.keyOrder[i], i);
  }
  return runtimeCompareFinalizeAccumulator(acc);
}

function runtimeCompareYield() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function runtimeCompareDatasetsAsync(inputA, inputB, options = {}) {
  const parsedA = runtimeCompareNormalizeInput(inputA);
  const parsedB = runtimeCompareNormalizeInput(inputB);
  const acc = runtimeCompareCreateAccumulator(parsedA, parsedB, options);
  const batchSize = Number.isFinite(Number(options.batchSize)) && Number(options.batchSize) > 0
    ? Math.trunc(Number(options.batchSize))
    : runtimeCompareBatchSize;
  const total = acc.keyOrder.length;
  for (let i = 0; i < total; i += 1) {
    if (options.isCancelled?.()) throw new Error('비교 작업이 취소되었습니다.');
    runtimeCompareProcessKey(acc, acc.keyOrder[i], i);
    if ((i + 1) % batchSize === 0 && i + 1 < total) {
      options.onProgress?.({ phase: 'compare', completed: i + 1, total });
      await runtimeCompareYield();
    }
  }
  if (options.isCancelled?.()) throw new Error('비교 작업이 취소되었습니다.');
  options.onProgress?.({ phase: 'compare', completed: total, total });
  return runtimeCompareFinalizeAccumulator(acc);
}

async function runtimeCompareReadFileAsync(file, options = {}) {
  if (!file) throw new Error('파일이 선택되지 않았습니다.');
  const maxFileBytes = Number.isFinite(Number(options.maxFileBytes)) && Number(options.maxFileBytes) > 0
    ? Math.trunc(Number(options.maxFileBytes))
    : runtimeCompareMaxFileBytes;
  const chunkBytes = Number.isFinite(Number(options.chunkBytes)) && Number(options.chunkBytes) > 0
    ? Math.trunc(Number(options.chunkBytes))
    : runtimeCompareChunkBytes;
  const size = Number(file.size ?? 0);
  if (Number.isFinite(size) && size > maxFileBytes) {
    throw new Error(`파일 크기(${runtimeCompareFormatBytes(size)})가 허용 한도(${runtimeCompareFormatBytes(maxFileBytes)})를 초과했습니다.`);
  }
  const parser = runtimeCompareCreateJsonlParser(options);
  if (typeof file.slice === 'function' && size > 0) {
    const decoder = new TextDecoder('utf-8');
    let offset = 0;
    while (offset < size) {
      if (options.isCancelled?.()) throw new Error('파일 읽기가 취소되었습니다.');
      const end = Math.min(size, offset + chunkBytes);
      const slice = file.slice(offset, end);
      let chunkText = '';
      if (typeof slice.arrayBuffer === 'function') {
        const buffer = await slice.arrayBuffer();
        chunkText = decoder.decode(buffer, { stream: end < size });
      } else if (typeof slice.text === 'function') {
        chunkText = await slice.text();
      } else {
        throw new Error('이 환경에서는 파일 조각 읽기를 지원하지 않습니다.');
      }
      runtimeCompareFeedJsonlChunk(parser, chunkText);
      offset = end;
      options.onProgress?.({ phase: 'read', loaded: offset, total: size });
      if (parser.truncated) break;
      if (offset < size) await runtimeCompareYield();
    }
    const tail = decoder.decode();
    if (tail && !parser.truncated) runtimeCompareFeedJsonlChunk(parser, tail);
  } else if (typeof file.text === 'function') {
    const text = await file.text();
    if (options.isCancelled?.()) throw new Error('파일 읽기가 취소되었습니다.');
    runtimeCompareFeedJsonlChunk(parser, text);
    options.onProgress?.({ phase: 'read', loaded: size, total: size });
  } else {
    throw new Error('파일 내용을 읽을 수 없는 객체입니다.');
  }
  const result = runtimeCompareFinishJsonlParser(parser);
  result.fileName = String(file.name || '');
  result.fileSize = Number.isFinite(size) ? size : null;
  return result;
}

function runtimeCompareRowPriority(row) {
  if (row.matchKind === 'duplicate') return 0;
  if (row.matchKind === 'changed') {
    if (row.statusChanged) return 1;
    if (row.errorsChanged) return 2;
    return 3;
  }
  if (row.matchKind === 'onlyA' || row.matchKind === 'onlyB') return 4;
  return 5;
}

function runtimeCompareFilterRows(comparison, filters = {}) {
  const rows = Array.isArray(comparison?.rows) ? comparison.rows : [];
  const category = String(filters.category || 'all');
  const position = String(filters.position || '');
  const metricKey = String(filters.metricKey || '');
  const pathFilter = String(filters.pathFilter || '');
  const query = String(filters.query || '').trim().toLowerCase();
  const sortBy = String(filters.sortBy || 'priority');

  const filtered = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (category === 'changed' && row.matchKind !== 'changed') continue;
    if (category === 'statusChanged' && !row.statusChanged) continue;
    if (category === 'metricChanged' && !(row.matchKind === 'changed' && row.changedMetricCount > 0)) continue;
    if (category === 'hasErrors' && !row.hasErrors) continue;
    if (category === 'identical' && row.matchKind !== 'identical') continue;
    if (category === 'onlyA' && row.matchKind !== 'onlyA') continue;
    if (category === 'onlyB' && row.matchKind !== 'onlyB') continue;
    if (category === 'unmatched' && row.matchKind !== 'onlyA' && row.matchKind !== 'onlyB') continue;
    if (category === 'duplicate' && row.matchKind !== 'duplicate') continue;

    if (position && position !== 'ALL' && row.position !== position) continue;
    if (metricKey) {
      const targetList = filters.metricChangedOnly ? row.changedMetricKeys : row.presentMetricKeys;
      if (!targetList || !targetList.includes(metricKey)) continue;
    }
    if (pathFilter) {
      const hasPath = row.changedPaths?.includes(pathFilter) || row.metrics?.some(m => m.path === pathFilter);
      if (!hasPath) continue;
    }
    if (query) {
      const dupCells = row.matchKind === 'duplicate'
        ? [...row.recordsA.map(r => r.cellId), ...row.recordsB.map(r => r.cellId)]
        : [];
      const dupStatuses = row.matchKind === 'duplicate'
        ? [...row.recordsA.map(r => r.status), ...row.recordsB.map(r => r.status)]
        : [];
      const allErrors = row.matchKind === 'duplicate'
        ? [...row.recordsA.flatMap(r => r.errors), ...row.recordsB.flatMap(r => r.errors)]
        : [...(row.recordA?.errors || []), ...(row.recordB?.errors || [])];
      const haystack = [
        row.position,
        row.sourcePath,
        row.ordinal,
        row.cellIdA,
        row.cellIdB,
        row.statusA,
        row.statusB,
        ...dupCells,
        ...dupStatuses,
        ...(row.changedPaths || []),
        ...allErrors
      ].join(' ').toLowerCase();
      if (!haystack.includes(query)) continue;
    }
    filtered.push(row);
  }

  filtered.sort((a, b) => {
    if (sortBy === 'deltaDesc') {
      const dA = a.maxAbsDelta ?? -1;
      const dB = b.maxAbsDelta ?? -1;
      if (dB !== dA) return dB - dA;
      if (b.changedMetricCount !== a.changedMetricCount) return b.changedMetricCount - a.changedMetricCount;
    } else if (sortBy === 'changedCountDesc') {
      if (b.changedMetricCount !== a.changedMetricCount) return b.changedMetricCount - a.changedMetricCount;
      const dA = a.maxAbsDelta ?? -1;
      const dB = b.maxAbsDelta ?? -1;
      if (dB !== dA) return dB - dA;
    } else if (sortBy === 'ordinalAsc') {
      const nA = a.ordinalNum;
      const nB = b.ordinalNum;
      if (nA !== null && nB !== null && nA !== nB) return nA - nB;
      const ordCmp = a.ordinal.localeCompare(b.ordinal);
      if (ordCmp !== 0) return ordCmp;
    } else if (sortBy === 'pathAsc') {
      const pCmp = a.sourcePath.localeCompare(b.sourcePath);
      if (pCmp !== 0) return pCmp;
    } else {
      const prA = runtimeCompareRowPriority(a);
      const prB = runtimeCompareRowPriority(b);
      if (prA !== prB) return prA - prB;
      if (b.changedMetricCount !== a.changedMetricCount) return b.changedMetricCount - a.changedMetricCount;
      const dA = a.maxAbsDelta ?? -1;
      const dB = b.maxAbsDelta ?? -1;
      if (dB !== dA) return dB - dA;
    }
    const posCmp = a.position.localeCompare(b.position);
    if (posCmp !== 0) return posCmp;
    const pathCmp = a.sourcePath.localeCompare(b.sourcePath);
    if (pathCmp !== 0) return pathCmp;
    if (a.ordinalNum !== null && b.ordinalNum !== null && a.ordinalNum !== b.ordinalNum) return a.ordinalNum - b.ordinalNum;
    return a.ordinal.localeCompare(b.ordinal);
  });

  return filtered;
}

function runtimeComparePaginateRows(rows, page = 1, pageSize = runtimeCompareDefaultPageSize) {
  const list = Array.isArray(rows) ? rows : [];
  const safeSize = Number.isFinite(Number(pageSize)) && Number(pageSize) > 0
    ? Math.min(500, Math.trunc(Number(pageSize)))
    : runtimeCompareDefaultPageSize;
  const totalRows = list.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / safeSize));
  const rawPage = Number.isFinite(Number(page)) ? Math.trunc(Number(page)) : 1;
  const safePage = Math.min(totalPages, Math.max(1, rawPage));
  const startIndex = totalRows === 0 ? 0 : (safePage - 1) * safeSize;
  const endIndex = Math.min(totalRows, startIndex + safeSize);
  return {
    page: safePage,
    pageSize: safeSize,
    totalRows,
    totalPages,
    startIndex,
    endIndex,
    items: list.slice(startIndex, endIndex)
  };
}

function runtimeCompareMatchBadgeHtml(matchKind) {
  if (matchKind === 'changed') return '<span class="vq-rc-badge vq-rc-badge-changed">변경</span>';
  if (matchKind === 'identical') return '<span class="vq-rc-badge vq-rc-badge-identical">동일</span>';
  if (matchKind === 'onlyA') return '<span class="vq-rc-badge vq-rc-badge-only-a">A만 존재</span>';
  if (matchKind === 'onlyB') return '<span class="vq-rc-badge vq-rc-badge-only-b">B만 존재</span>';
  if (matchKind === 'duplicate') return '<span class="vq-rc-badge vq-rc-badge-dup">중복 키</span>';
  return `<span class="vq-rc-badge">${escapeHtml(matchKind)}</span>`;
}

function runtimeCompareMetricStateHtml(state) {
  if (state === 'changed') return '<span class="vq-rc-badge vq-rc-badge-changed">값 변경</span>';
  if (state === 'equal') return '<span class="vq-rc-badge vq-rc-badge-identical">동일</span>';
  if (state === 'onlyA') return '<span class="vq-rc-badge vq-rc-badge-only-a">A만 존재</span>';
  if (state === 'onlyB') return '<span class="vq-rc-badge vq-rc-badge-only-b">B만 존재</span>';
  if (state === 'typeMismatch') return '<span class="vq-rc-badge vq-rc-badge-dup">타입 불일치</span>';
  return `<span class="vq-rc-badge">${escapeHtml(state)}</span>`;
}

function runtimeCompareRenderFileMetaHtml(sideLabel, file, parsed) {
  if (!file && !parsed) {
    return `<span class="vq-rc-file-empty">선택된 ${escapeHtml(sideLabel)} 로그 파일 없음</span>`;
  }
  const name = parsed?.fileName || file?.name || '(이름 없음)';
  const size = parsed?.fileSize ?? file?.size ?? null;
  const parts = [`<strong>${escapeHtml(name)}</strong>`];
  if (size !== null) parts.push(`<span>${escapeHtml(runtimeCompareFormatBytes(size))}</span>`);
  if (parsed) {
    parts.push(`<span>레코드 ${escapeHtml(parsed.parsedCount.toLocaleString('ko-KR'))}건</span>`);
    if (parsed.malformedCount > 0) {
      parts.push(`<span class="vq-rc-warn-text">파싱 오류 ${escapeHtml(parsed.malformedCount.toLocaleString('ko-KR'))}줄</span>`);
    }
    if (parsed.truncated) {
      parts.push(`<span class="vq-rc-warn-text">최대 줄 수(${escapeHtml((parsed.maxLines || runtimeCompareMaxLines).toLocaleString('ko-KR'))})에서 중단</span>`);
    }
  }
  return parts.join(' · ');
}

function runtimeCompareRenderSummaryHtml(comparison) {
  const s = comparison.summary;
  const warnings = [];
  if (s.malformedLinesA > 0 || s.malformedLinesB > 0) {
    warnings.push(`JSONL 파싱 오류 제외: A ${s.malformedLinesA.toLocaleString('ko-KR')}줄 / B ${s.malformedLinesB.toLocaleString('ko-KR')}줄`);
  }
  if (s.truncatedA || s.truncatedB) {
    warnings.push(`안전 한도(${runtimeCompareMaxLines.toLocaleString('ko-KR')}줄)를 초과해 일부 줄만 읽었습니다: ${[s.truncatedA ? 'A' : '', s.truncatedB ? 'B' : ''].filter(Boolean).join(', ')}`);
  }
  if (s.incompleteKeyRowCount > 0) {
    warnings.push(`키 필드(position/sourcePath/ordinal)가 비어 있는 항목이 ${s.incompleteKeyRowCount.toLocaleString('ko-KR')}건 있습니다.`);
  }
  if (s.duplicateKeyCount > 0) {
    warnings.push(`중복 키 ${s.duplicateKeyCount.toLocaleString('ko-KR')}건(A ${s.duplicateRecordCountA.toLocaleString('ko-KR')}행 / B ${s.duplicateRecordCountB.toLocaleString('ko-KR')}행)은 임의 병합을 막기 위해 1:1 메트릭 집계에서 제외했습니다.`);
  }

  const transitionChips = comparison.statusTransitions.slice(0, runtimeCompareMaxStatusTransitions).map((item) =>
    `<span class="vq-rc-chip">${escapeHtml(item.transition)} <b>${escapeHtml(item.count.toLocaleString('ko-KR'))}건</b></span>`
  ).join('');

  const parseSamples = [
    ...(comparison.parseInfo?.a?.parseErrors || []).slice(0, 5).map(e => `A 줄 ${e.lineNumber}: ${e.message}`),
    ...(comparison.parseInfo?.b?.parseErrors || []).slice(0, 5).map(e => `B 줄 ${e.lineNumber}: ${e.message}`)
  ];
  const parseSampleHtml = parseSamples.length
    ? `<details class="vq-rc-parse-errors"><summary>파싱 오류 상세 일부 보기 (${escapeHtml(String(parseSamples.length))}건)</summary><ul>${parseSamples.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul></details>`
    : '';

  return `
    ${warnings.length ? `<div class="vq-rc-warn-box">${warnings.map(w => `<div>• ${escapeHtml(w)}</div>`).join('')}${parseSampleHtml}</div>` : ''}
    <div class="vq-rc-kpi-grid">
      <div class="vq-rc-kpi">
        <span>1:1 매칭 건수</span>
        <strong>${escapeHtml(s.matchedCount.toLocaleString('ko-KR'))}</strong>
        <small>고유 키 ${escapeHtml(s.uniqueKeyCount.toLocaleString('ko-KR'))}건 · A ${escapeHtml(s.totalRecordsA.toLocaleString('ko-KR'))} / B ${escapeHtml(s.totalRecordsB.toLocaleString('ko-KR'))}</small>
      </div>
      <div class="vq-rc-kpi ${s.changedCount > 0 ? 'warn' : ''}">
        <span>불일치 건수 / 불일치율</span>
        <strong>${escapeHtml(s.changedCount.toLocaleString('ko-KR'))} <small class="vq-rc-kpi-rate">(${escapeHtml(runtimeCompareFormatRate(s.disagreementRate))})</small></strong>
        <small>동일 ${escapeHtml(s.identicalCount.toLocaleString('ko-KR'))}건 · 정답지 미가정(미검/과검 미산출)</small>
      </div>
      <div class="vq-rc-kpi ${s.statusChangedCount > 0 ? 'accent' : ''}">
        <span>기록 상태(status) 변경</span>
        <strong>${escapeHtml(s.statusChangedCount.toLocaleString('ko-KR'))} <small class="vq-rc-kpi-rate">(${escapeHtml(runtimeCompareFormatRate(s.statusDisagreementRate))})</small></strong>
        <small>메트릭 변경 행 ${escapeHtml(s.metricChangedRowCount.toLocaleString('ko-KR'))}건 · 오류 변경 ${escapeHtml(s.errorsChangedRowCount.toLocaleString('ko-KR'))}건</small>
      </div>
      <div class="vq-rc-kpi ${s.unmatchedCount > 0 || s.duplicateKeyCount > 0 ? 'danger' : ''}">
        <span>미매칭 / 중복 키</span>
        <strong>${escapeHtml(s.unmatchedCount.toLocaleString('ko-KR'))} / ${escapeHtml(s.duplicateKeyCount.toLocaleString('ko-KR'))}</strong>
        <small>A만 ${escapeHtml(s.onlyACount.toLocaleString('ko-KR'))} · B만 ${escapeHtml(s.onlyBCount.toLocaleString('ko-KR'))} · 중복(A ${escapeHtml(s.duplicateRecordCountA.toLocaleString('ko-KR'))}/B ${escapeHtml(s.duplicateRecordCountB.toLocaleString('ko-KR'))})</small>
      </div>
    </div>
    ${transitionChips ? `<div class="vq-rc-transitions"><span class="vq-rc-transitions-label">기록 상태 전이 (status A → B, OK/NG 판정 아님):</span>${transitionChips}</div>` : ''}
  `;
}

function runtimeCompareRenderMetricSummaryHtml(comparison, activeMetricKey, activePathFilter) {
  if (!comparison.metrics.length) {
    return '<div class="vq-rc-empty-note">1:1 매칭된 행에서 비교할 메트릭(values)이 없습니다.</div>';
  }
  const pathChips = comparison.paths.map((p) => {
    const active = activePathFilter === p.path ? ' active' : '';
    return `<button type="button" class="vq-rc-path-chip${active}" data-rc-action="filter-path" data-rc-path="${escapeHtml(p.path)}">
      <span>${escapeHtml(p.path)}</span>
      <b>${escapeHtml(p.affectedRowCount.toLocaleString('ko-KR'))}행 변경</b>
    </button>`;
  }).join('');

  const rowsHtml = comparison.metrics.map((m) => {
    const active = activeMetricKey === m.key ? ' is-selected' : '';
    const meanText = m.numericPairCount > 0
      ? `${runtimeCompareFormatNumber(m.meanA, 4)} → ${runtimeCompareFormatNumber(m.meanB, 4)} (${runtimeCompareFormatDelta(m.meanDelta)})`
      : '-';
    const maxDeltaText = m.maxAbsDelta !== null ? runtimeCompareFormatNumber(m.maxAbsDelta, 6) : '-';
    const missingText = (m.onlyACount || m.onlyBCount) ? `A만 ${m.onlyACount} / B만 ${m.onlyBCount}` : '-';
    return `<tr class="vq-rc-metric-row${active}" data-rc-action="filter-metric" data-rc-metric="${escapeHtml(m.key)}" title="클릭하면 이 메트릭으로 아래 행 목록을 필터링합니다.">
      <td class="vq-rc-mono">${escapeHtml(m.path)}</td>
      <td class="vq-rc-mono"><strong>${escapeHtml(m.metric)}</strong></td>
      <td class="vq-rc-num">${escapeHtml(m.comparedCount.toLocaleString('ko-KR'))}</td>
      <td class="vq-rc-num ${m.changedCount > 0 ? 'vq-rc-warn-text' : ''}">${escapeHtml(m.changedCount.toLocaleString('ko-KR'))} (${escapeHtml(runtimeCompareFormatRate(m.changeRate))})</td>
      <td class="vq-rc-num">${escapeHtml(missingText)}</td>
      <td class="vq-rc-mono">${escapeHtml(meanText)}</td>
      <td class="vq-rc-num vq-rc-mono">${escapeHtml(maxDeltaText)}</td>
    </tr>`;
  }).join('');

  return `
    <div class="vq-rc-subblock">
      <div class="vq-rc-subblock-head">
        <strong>노드(path) · 메트릭별 비교 요약</strong>
        <span>행 클릭 시 해당 메트릭으로 드릴다운 필터 적용 (1:1 매칭 건 기준)</span>
      </div>
      ${pathChips ? `<div class="vq-rc-path-chips"><button type="button" class="vq-rc-path-chip${!activePathFilter ? ' active' : ''}" data-rc-action="filter-path" data-rc-path="">전체 노드</button>${pathChips}</div>` : ''}
      <div class="vq-rc-table-wrap vq-rc-metric-table-wrap">
        <table class="vq-rc-table">
          <thead>
            <tr>
              <th>노드 경로 (path)</th>
              <th>메트릭 (metric)</th>
              <th class="vq-rc-num">비교 건수</th>
              <th class="vq-rc-num">변경 건수 (불일치율)</th>
              <th class="vq-rc-num">단독 존재</th>
              <th>평균 A → B (평균 Δ)</th>
              <th class="vq-rc-num">최대 |Δ|</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>
  `;
}

function runtimeCompareRenderTableHtml(pageData, selectedRowId) {
  if (!pageData.items.length) {
    return '<div class="vq-rc-empty-note">현재 필터 조건에 해당하는 행이 없습니다.</div>';
  }
  const rowsHtml = pageData.items.map((row) => {
    const selected = row.id === selectedRowId ? ' is-selected' : '';
    const cellText = row.matchKind === 'onlyA'
      ? (row.cellIdA || '-')
      : row.matchKind === 'onlyB'
        ? (row.cellIdB || '-')
        : row.cellIdChanged
          ? `${row.cellIdA || '(없음)'} → ${row.cellIdB || '(없음)'}`
          : (row.cellIdA || '-');
    const statusText = row.matchKind === 'onlyA'
      ? `${runtimeCompareStatusLabel(row.statusA)} (A)`
      : row.matchKind === 'onlyB'
        ? `${runtimeCompareStatusLabel(row.statusB)} (B)`
        : row.matchKind === 'duplicate'
          ? `A ${row.countA}행 / B ${row.countB}행`
          : row.statusChanged
            ? `${runtimeCompareStatusLabel(row.statusA)} → ${runtimeCompareStatusLabel(row.statusB)}`
            : runtimeCompareStatusLabel(row.statusA);
    let diffSummary = '-';
    if (row.matchKind === 'duplicate') {
      diffSummary = `중복 충돌 (A:${row.countA}, B:${row.countB})`;
    } else if (row.matchKind === 'onlyA') {
      diffSummary = `메트릭 ${row.onlyAMetricCount}개 (A 단독)`;
    } else if (row.matchKind === 'onlyB') {
      diffSummary = `메트릭 ${row.onlyBMetricCount}개 (B 단독)`;
    } else {
      const parts = [];
      if (row.changedMetricCount > 0) parts.push(`메트릭 ${row.changedMetricCount}건`);
      if (row.maxAbsDelta !== null) parts.push(`최대|Δ| ${runtimeCompareFormatNumber(row.maxAbsDelta, 4)}`);
      if (row.errorsChanged) parts.push('오류 변경');
      else if (row.hasErrors) parts.push('오류 있음');
      diffSummary = parts.length ? parts.join(' · ') : '차이 없음';
    }
    return `<tr class="vq-rc-data-row${selected}" data-rc-action="inspect-row" data-rc-row-id="${escapeHtml(row.id)}">
      <td>${runtimeCompareMatchBadgeHtml(row.matchKind)}${row.hasIncompleteKey ? '<span class="vq-rc-badge vq-rc-badge-warn" title="매칭 키 필드 일부 누락">키 누락</span>' : ''}</td>
      <td>${escapeHtml(row.position || '(없음)')}</td>
      <td class="vq-rc-num vq-rc-mono">${escapeHtml(row.ordinal || '(없음)')}</td>
      <td class="vq-rc-mono">${escapeHtml(cellText)}</td>
      <td class="vq-rc-path-cell vq-rc-mono" title="${escapeHtml(row.sourcePath || '(없음)')}">${escapeHtml(row.sourcePath || '(없음)')}</td>
      <td class="vq-rc-mono ${row.statusChanged ? 'vq-rc-warn-text' : ''}">${escapeHtml(statusText)}</td>
      <td>${escapeHtml(diffSummary)}</td>
      <td class="vq-rc-num"><button type="button" class="vq43-btn vq-rc-inspect-btn" data-rc-action="inspect-row" data-rc-row-id="${escapeHtml(row.id)}">상세</button></td>
    </tr>`;
  }).join('');

  return `
    <div class="vq-rc-table-wrap">
      <table class="vq-rc-table">
        <thead>
          <tr>
            <th>분류</th>
            <th>Position</th>
            <th class="vq-rc-num">순번</th>
            <th>Cell ID</th>
            <th>sourcePath</th>
            <th>기록 상태 (status)</th>
            <th>차이 요약</th>
            <th class="vq-rc-num">드릴다운</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    <div class="vq-rc-pagination">
      <span>총 ${escapeHtml(pageData.totalRows.toLocaleString('ko-KR'))}건 중 ${escapeHtml((pageData.startIndex + 1).toLocaleString('ko-KR'))}–${escapeHtml(pageData.endIndex.toLocaleString('ko-KR'))}건 표시 (${escapeHtml(String(pageData.page))} / ${escapeHtml(String(pageData.totalPages))} 페이지)</span>
      <div class="vq-rc-page-buttons">
        <button type="button" class="vq43-btn" data-rc-action="page-first" ${pageData.page <= 1 ? 'disabled' : ''}>처음</button>
        <button type="button" class="vq43-btn" data-rc-action="page-prev" ${pageData.page <= 1 ? 'disabled' : ''}>이전</button>
        <button type="button" class="vq43-btn" data-rc-action="page-next" ${pageData.page >= pageData.totalPages ? 'disabled' : ''}>다음</button>
        <button type="button" class="vq43-btn" data-rc-action="page-last" ${pageData.page >= pageData.totalPages ? 'disabled' : ''}>마지막</button>
      </div>
    </div>
  `;
}

function runtimeCompareRenderDuplicateListHtml(sideTitle, records) {
  if (!records.length) {
    return `<div class="vq-rc-dup-col"><h5>${escapeHtml(sideTitle)} (0건)</h5><div class="vq-rc-empty-note">이 파일에는 해당 키 레코드가 없습니다.</div></div>`;
  }
  const itemsHtml = records.map((rec, idx) => {
    const valKeys = Object.keys(rec.values).sort();
    const valRows = valKeys.length
      ? valKeys.map((k) => {
        const parsed = runtimeCompareParseMetricKey(k);
        return `<tr><td class="vq-rc-mono">${escapeHtml(parsed.path)}</td><td class="vq-rc-mono">${escapeHtml(parsed.metric)}</td><td class="vq-rc-mono">${escapeHtml(runtimeCompareFormatValue(rec.values[k]))}</td></tr>`;
      }).join('')
      : '<tr><td colspan="3" class="vq-rc-muted">값 없음</td></tr>';
    return `<article class="vq-rc-dup-item">
      <div class="vq-rc-dup-item-head">
        <strong>#${idx + 1} · 줄 ${escapeHtml(String(rec.lineNumber))}</strong>
        <span>status: <b>${escapeHtml(runtimeCompareStatusLabel(rec.status))}</b></span>
      </div>
      <div class="vq-rc-dup-meta">Cell ID: <code>${escapeHtml(rec.cellId || '-')}</code> · 시각: <code>${escapeHtml(rec.time || '-')}</code></div>
      ${rec.errors.length ? `<div class="vq-rc-error-list">오류: ${rec.errors.map(e => `<span>${escapeHtml(e)}</span>`).join('')}</div>` : ''}
      <table class="vq-rc-table vq-rc-table-compact">
        <thead><tr><th>path</th><th>metric</th><th>값</th></tr></thead>
        <tbody>${valRows}</tbody>
      </table>
    </article>`;
  }).join('');
  return `<div class="vq-rc-dup-col"><h5>${escapeHtml(sideTitle)} (${escapeHtml(String(records.length))}건)</h5>${itemsHtml}</div>`;
}

function runtimeCompareRenderInspectorHtml(row, onlyChangedMetrics) {
  if (!row) {
    return '<div class="vq-rc-inspector-empty">테이블에서 행을 선택하면 노드·메트릭 단위 상세 비교가 여기에 표시됩니다.</div>';
  }
  const metaHtml = `
    <div class="vq-rc-inspector-head">
      <div>
        <h4>선택 행 상세 드릴다운 ${runtimeCompareMatchBadgeHtml(row.matchKind)}</h4>
        <div class="vq-rc-inspector-key vq-rc-mono">
          키: position=<b>${escapeHtml(row.position || '(없음)')}</b> · ordinal=<b>${escapeHtml(row.ordinal || '(없음)')}</b> · sourcePath=<b>${escapeHtml(row.sourcePath || '(없음)')}</b>
        </div>
      </div>
      <button type="button" class="vq43-btn" data-rc-action="close-inspector">닫기</button>
    </div>
    <div class="vq-rc-inspector-note">
      매칭 기준은 (position, sourcePath, ordinal)이며 내용 해시·실행 ID 동일성을 보장하지 않습니다. 기록 상태(status)는 로그 상태 원문이며 제품 OK/NG 판정이나 정답을 의미하지 않습니다.
    </div>
  `;

  if (row.matchKind === 'duplicate') {
    return `${metaHtml}
      <div class="vq-rc-warn-box">동일 키가 한 파일 이상에서 복수 발견되어 1:1 매칭을 수행하지 않았습니다. 아래 각 출현 레코드를 직접 확인하세요.</div>
      <div class="vq-rc-dup-grid">
        ${runtimeCompareRenderDuplicateListHtml('기준 로그 A', row.recordsA)}
        ${runtimeCompareRenderDuplicateListHtml('비교 로그 B', row.recordsB)}
      </div>
    `;
  }

  const recA = row.recordA;
  const recB = row.recordB;
  const sideTable = `
    <table class="vq-rc-table vq-rc-table-compact">
      <thead><tr><th>항목</th><th>기준 로그 A</th><th>비교 로그 B</th></tr></thead>
      <tbody>
        <tr><td>줄 번호</td><td class="vq-rc-mono">${escapeHtml(recA ? String(recA.lineNumber) : '-')}</td><td class="vq-rc-mono">${escapeHtml(recB ? String(recB.lineNumber) : '-')}</td></tr>
        <tr><td>Cell ID</td><td class="vq-rc-mono">${escapeHtml(recA ? (recA.cellId || '-') : '-')}</td><td class="vq-rc-mono ${row.cellIdChanged ? 'vq-rc-warn-text' : ''}">${escapeHtml(recB ? (recB.cellId || '-') : '-')}</td></tr>
        <tr><td>시각 (time)</td><td class="vq-rc-mono">${escapeHtml(recA ? (recA.time || '-') : '-')}</td><td class="vq-rc-mono">${escapeHtml(recB ? (recB.time || '-') : '-')}</td></tr>
        <tr><td>기록 상태 (status)</td><td class="vq-rc-mono">${escapeHtml(recA ? runtimeCompareStatusLabel(recA.status) : '-')}</td><td class="vq-rc-mono ${row.statusChanged ? 'vq-rc-warn-text' : ''}">${escapeHtml(recB ? runtimeCompareStatusLabel(recB.status) : '-')}</td></tr>
        <tr><td>오류 (errors)</td><td>${recA?.errors?.length ? recA.errors.map(e => `<div class="vq-rc-err-line">${escapeHtml(e)}</div>`).join('') : '<span class="vq-rc-muted">없음</span>'}</td><td>${recB?.errors?.length ? recB.errors.map(e => `<div class="vq-rc-err-line">${escapeHtml(e)}</div>`).join('') : '<span class="vq-rc-muted">없음</span>'}</td></tr>
      </tbody>
    </table>
  `;

  const visibleMetrics = onlyChangedMetrics ? row.metrics.filter(m => m.changed) : row.metrics;
  const metricRows = visibleMetrics.length
    ? visibleMetrics.map((m) => `<tr class="${m.changed ? 'vq-rc-metric-diff-row' : ''}">
        <td class="vq-rc-mono">${escapeHtml(m.path)}</td>
        <td class="vq-rc-mono"><strong>${escapeHtml(m.metric)}</strong></td>
        <td class="vq-rc-mono">${escapeHtml(m.hasA ? runtimeCompareFormatValue(m.valA) : '-')}</td>
        <td class="vq-rc-mono">${escapeHtml(m.hasB ? runtimeCompareFormatValue(m.valB) : '-')}</td>
        <td class="vq-rc-num vq-rc-mono">${escapeHtml(m.delta !== null ? runtimeCompareFormatDelta(m.delta) : '-')}</td>
        <td>${runtimeCompareMetricStateHtml(m.state)}</td>
      </tr>`).join('')
    : `<tr><td colspan="6" class="vq-rc-muted">${onlyChangedMetrics ? '변경된 메트릭이 없습니다.' : '기록된 메트릭이 없습니다.'}</td></tr>`;

  return `${metaHtml}
    ${sideTable}
    <div class="vq-rc-inspector-toolbar">
      <strong>메트릭 비교 (${escapeHtml(String(visibleMetrics.length))} / ${escapeHtml(String(row.metrics.length))}개)</strong>
      ${row.matchKind === 'changed' || row.matchKind === 'identical'
        ? `<label class="vq-rc-checkbox"><input type="checkbox" data-rc-control="inspect-only-changed" ${onlyChangedMetrics ? 'checked' : ''}> 변경된 메트릭만 보기</label>`
        : ''}
    </div>
    <div class="vq-rc-table-wrap">
      <table class="vq-rc-table vq-rc-table-compact">
        <thead>
          <tr>
            <th>노드 경로 (path)</th>
            <th>메트릭 (metric)</th>
            <th>값 A</th>
            <th>값 B</th>
            <th class="vq-rc-num">차이 (B - A)</th>
            <th>비교 상태</th>
          </tr>
        </thead>
        <tbody>${metricRows}</tbody>
      </table>
    </div>
  `;
}

function renderRuntimeComparison() {
  return `<details class="vq43-sim-panel vq-rc-panel" data-rc-panel="1">
    <summary class="vq-rc-summary">
      <div class="vq-rc-summary-title">
        <strong>런타임 로그 A/B 비교 분석</strong>
        <span>두 JSONL 런타임 로그를 (position, sourcePath, ordinal) 기준으로 매칭해 상태·메트릭 차이와 미매칭·중복 키를 추적합니다.</span>
      </div>
      <span class="vq-rc-summary-badge" data-rc-badge>JSONL A/B</span>
    </summary>
    <div class="vq-rc-body" data-rc-body>
      <div class="vq-rc-notice">
        <strong>식별 한계 및 해석 기준</strong>
        <ul>
          <li>매칭 키는 <code>(position, sourcePath, ordinal)</code> 조합만 사용합니다. 파일 내용 지문(해시)이나 실행 ID를 검증하지 않으므로 경로 이동·파일 내용 교체·순번 변경 시 오매칭 또는 미매칭이 발생할 수 있습니다.</li>
          <li>정답(Ground Truth)을 가정하지 않으므로 미검·과검을 계산하지 않고 매칭 건 기준 불일치율과 수치 변화량만 표시합니다.</li>
          <li><code>status</code>는 런타임 기록/실행 상태 원문이며 제품 OK/NG 판정을 의미하지 않습니다. 동일 키 중복 레코드는 임의 병합하지 않고 별도 분류합니다.</li>
        </ul>
      </div>

      <div class="vq-rc-upload-grid">
        <div class="vq-rc-file-card">
          <div class="vq-rc-file-head">
            <strong>기준 로그 A (JSONL)</strong>
            <label class="vq43-btn vq43-btn-blue vq-rc-file-label">
              파일 선택
              <input type="file" accept=".jsonl,.ndjson,.txt,application/x-ndjson,application/json" data-rc-file="a">
            </label>
          </div>
          <div class="vq-rc-file-meta" data-rc-file-meta="a">${runtimeCompareRenderFileMetaHtml('A', null, null)}</div>
        </div>
        <div class="vq-rc-file-card">
          <div class="vq-rc-file-head">
            <strong>비교 로그 B (JSONL)</strong>
            <label class="vq43-btn vq43-btn-blue vq-rc-file-label">
              파일 선택
              <input type="file" accept=".jsonl,.ndjson,.txt,application/x-ndjson,application/json" data-rc-file="b">
            </label>
          </div>
          <div class="vq-rc-file-meta" data-rc-file-meta="b">${runtimeCompareRenderFileMetaHtml('B', null, null)}</div>
        </div>
      </div>

      <div class="vq-rc-actions-bar">
        <div class="vq-rc-actions-left">
          <button type="button" class="vq43-btn vq43-btn-blue" data-rc-action="run" disabled>A/B 비교 실행</button>
          <button type="button" class="vq43-btn" data-rc-action="swap" disabled>A ↔ B 교체</button>
          <button type="button" class="vq43-btn" data-rc-action="cancel" hidden>작업 취소</button>
          <button type="button" class="vq43-btn vq43-btn-red" data-rc-action="reset">초기화</button>
        </div>
        <span class="vq-rc-limit-hint">파일당 최대 ${escapeHtml(runtimeCompareFormatBytes(runtimeCompareMaxFileBytes))} · 최대 ${escapeHtml(runtimeCompareMaxLines.toLocaleString('ko-KR'))}줄</span>
      </div>

      <div class="vq-rc-status" data-rc-status role="status" aria-live="polite">기준 로그 A와 비교 로그 B JSONL 파일을 선택하면 비교를 시작할 수 있습니다.</div>

      <div class="vq-rc-results" data-rc-results hidden>
        <div data-rc-summary-host></div>
        <div data-rc-metrics-host></div>

        <div class="vq-rc-subblock">
          <div class="vq-rc-subblock-head">
            <strong>행 단위 비교 결과</strong>
            <span data-rc-filter-count></span>
          </div>
          <div class="vq-rc-filter-bar">
            <label>분류
              <select data-rc-filter="category">
                <option value="all">전체</option>
                <option value="changed">변경됨 (매칭)</option>
                <option value="statusChanged">기록 상태 변경</option>
                <option value="metricChanged">메트릭 값 변경</option>
                <option value="hasErrors">오류 포함</option>
                <option value="identical">동일 (매칭)</option>
                <option value="unmatched">미매칭 전체</option>
                <option value="onlyA">A만 존재</option>
                <option value="onlyB">B만 존재</option>
                <option value="duplicate">중복 키</option>
              </select>
            </label>
            <label>Position
              <select data-rc-filter="position"><option value="ALL">전체</option></select>
            </label>
            <label>메트릭 (path|metric)
              <select data-rc-filter="metricKey"><option value="">전체 메트릭</option></select>
            </label>
            <label>정렬
              <select data-rc-filter="sortBy">
                <option value="priority">변경·중복 우선</option>
                <option value="deltaDesc">최대 |Δ| 큰 순</option>
                <option value="changedCountDesc">변경 메트릭 많은 순</option>
                <option value="ordinalAsc">입력 순번 오름차순</option>
                <option value="pathAsc">sourcePath 오름차순</option>
              </select>
            </label>
            <label>검색
              <input type="search" placeholder="cellId, sourcePath, status, 오류…" data-rc-filter="query">
            </label>
            <label>페이지 크기
              <select data-rc-filter="pageSize">
                ${runtimeCompareAllowedPageSizes.map(n => `<option value="${n}" ${n === runtimeCompareDefaultPageSize ? 'selected' : ''}>${n}행</option>`).join('')}
              </select>
            </label>
          </div>
          <div data-rc-table-host></div>
        </div>

        <div class="vq-rc-inspector" data-rc-inspector-host></div>
      </div>
    </div>
  </details>`;
}

function bindRuntimeComparison(root = document, options = {}) {
  const container = root && typeof root.querySelector === 'function' ? root : document;
  if (!container || typeof container.querySelector !== 'function') return null;
  const panel = container.matches?.('[data-rc-panel="1"]')
    ? container
    : container.querySelector('[data-rc-panel="1"]');
  if (!panel) return null;
  if (panel.dataset && panel.dataset.runtimeCompareBound === '1') return null;
  if (panel.dataset) panel.dataset.runtimeCompareBound = '1';

  const fileInputA = panel.querySelector('[data-rc-file="a"]');
  const fileInputB = panel.querySelector('[data-rc-file="b"]');
  const fileMetaA = panel.querySelector('[data-rc-file-meta="a"]');
  const fileMetaB = panel.querySelector('[data-rc-file-meta="b"]');
  const runBtn = panel.querySelector('[data-rc-action="run"]');
  const swapBtn = panel.querySelector('[data-rc-action="swap"]');
  const cancelBtn = panel.querySelector('[data-rc-action="cancel"]');
  const statusEl = panel.querySelector('[data-rc-status]');
  const badgeEl = panel.querySelector('[data-rc-badge]');
  const resultsEl = panel.querySelector('[data-rc-results]');
  const summaryHost = panel.querySelector('[data-rc-summary-host]');
  const metricsHost = panel.querySelector('[data-rc-metrics-host]');
  const filterCountEl = panel.querySelector('[data-rc-filter-count]');
  const tableHost = panel.querySelector('[data-rc-table-host]');
  const inspectorHost = panel.querySelector('[data-rc-inspector-host]');

  const filterCategory = panel.querySelector('[data-rc-filter="category"]');
  const filterPosition = panel.querySelector('[data-rc-filter="position"]');
  const filterMetricKey = panel.querySelector('[data-rc-filter="metricKey"]');
  const filterSortBy = panel.querySelector('[data-rc-filter="sortBy"]');
  const filterQuery = panel.querySelector('[data-rc-filter="query"]');
  const filterPageSize = panel.querySelector('[data-rc-filter="pageSize"]');

  const localState = {
    fileA: null,
    fileB: null,
    parsedA: null,
    parsedB: null,
    comparison: null,
    filteredRows: [],
    rowIndexMap: new Map(),
    selectedRowId: '',
    onlyChangedMetrics: true,
    busy: false,
    runSeq: 0,
    queryTimer: null,
    filters: {
      category: 'all',
      position: 'ALL',
      metricKey: '',
      pathFilter: '',
      query: '',
      sortBy: 'priority',
      page: 1,
      pageSize: runtimeCompareDefaultPageSize
    }
  };

  function setStatus(message, tone = 'info') {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.dataset.tone = tone;
  }

  function syncControls() {
    if (fileMetaA) fileMetaA.innerHTML = runtimeCompareRenderFileMetaHtml('A', localState.fileA, localState.parsedA);
    if (fileMetaB) fileMetaB.innerHTML = runtimeCompareRenderFileMetaHtml('B', localState.fileB, localState.parsedB);
    const hasBoth = Boolean((localState.fileA || localState.parsedA) && (localState.fileB || localState.parsedB));
    if (runBtn) runBtn.disabled = localState.busy || !hasBoth;
    if (swapBtn) swapBtn.disabled = localState.busy || !((localState.fileA || localState.parsedA) || (localState.fileB || localState.parsedB));
    if (cancelBtn) cancelBtn.hidden = !localState.busy;
    if (badgeEl) {
      if (localState.busy) {
        badgeEl.textContent = '분석 중…';
      } else if (localState.comparison) {
        const s = localState.comparison.summary;
        badgeEl.textContent = `매칭 ${s.matchedCount.toLocaleString('ko-KR')} · 변경 ${s.changedCount.toLocaleString('ko-KR')}`;
      } else {
        badgeEl.textContent = 'JSONL A/B';
      }
    }
  }

  function syncDynamicFilterOptions() {
    const cmp = localState.comparison;
    if (!cmp) return;
    if (filterPosition) {
      const current = localState.filters.position;
      const opts = ['<option value="ALL">전체</option>']
        .concat(cmp.positions.map(pos => `<option value="${escapeHtml(pos)}">${escapeHtml(pos)}</option>`));
      filterPosition.innerHTML = opts.join('');
      filterPosition.value = cmp.positions.includes(current) ? current : 'ALL';
      localState.filters.position = filterPosition.value;
    }
    if (filterMetricKey) {
      const current = localState.filters.metricKey;
      const opts = ['<option value="">전체 메트릭</option>']
        .concat(cmp.metrics.map(m => `<option value="${escapeHtml(m.key)}">${escapeHtml(m.path)} | ${escapeHtml(m.metric)} (${m.changedCount})</option>`));
      filterMetricKey.innerHTML = opts.join('');
      const hasCurrent = cmp.metrics.some(m => m.key === current);
      filterMetricKey.value = hasCurrent ? current : '';
      localState.filters.metricKey = filterMetricKey.value;
    }
    if (localState.filters.pathFilter && !cmp.paths.some(p => p.path === localState.filters.pathFilter)) {
      localState.filters.pathFilter = '';
    }
  }

  function renderTableAndInspector() {
    const cmp = localState.comparison;
    if (!cmp) return;
    if (metricsHost) {
      metricsHost.innerHTML = runtimeCompareRenderMetricSummaryHtml(cmp, localState.filters.metricKey, localState.filters.pathFilter);
    }
    localState.filteredRows = runtimeCompareFilterRows(cmp, localState.filters);
    const pageData = runtimeComparePaginateRows(localState.filteredRows, localState.filters.page, localState.filters.pageSize);
    localState.filters.page = pageData.page;
    if (filterCountEl) {
      const activeTags = [];
      if (localState.filters.pathFilter) activeTags.push(`노드: ${localState.filters.pathFilter}`);
      if (localState.filters.metricKey) activeTags.push(`메트릭: ${localState.filters.metricKey}`);
      const suffix = activeTags.length ? ` (${activeTags.join(', ')})` : '';
      filterCountEl.textContent = `필터 결과 ${pageData.totalRows.toLocaleString('ko-KR')}건 / 전체 ${cmp.rows.length.toLocaleString('ko-KR')}건${suffix}`;
    }
    if (tableHost) {
      tableHost.innerHTML = runtimeCompareRenderTableHtml(pageData, localState.selectedRowId);
    }
    if (inspectorHost) {
      const selectedRow = localState.selectedRowId ? localState.rowIndexMap.get(localState.selectedRowId) || null : null;
      inspectorHost.innerHTML = runtimeCompareRenderInspectorHtml(selectedRow, localState.onlyChangedMetrics);
    }
  }

  function renderComparisonResults() {
    const cmp = localState.comparison;
    if (!cmp) {
      if (resultsEl) resultsEl.hidden = true;
      return;
    }
    localState.rowIndexMap = new Map(cmp.rows.map(r => [r.id, r]));
    if (resultsEl) resultsEl.hidden = false;
    if (summaryHost) summaryHost.innerHTML = runtimeCompareRenderSummaryHtml(cmp);
    syncDynamicFilterOptions();
    renderTableAndInspector();
  }

  async function executeComparison() {
    if (!(localState.fileA || localState.parsedA) || !(localState.fileB || localState.parsedB)) {
      setStatus('기준 로그 A와 비교 로그 B를 모두 선택해 주세요.', 'warn');
      return null;
    }
    const seq = ++localState.runSeq;
    const isCancelled = () => seq !== localState.runSeq;
    localState.busy = true;
    localState.selectedRowId = '';
    syncControls();
    try {
      if (!localState.parsedA && localState.fileA) {
        setStatus(`기준 로그 A (${localState.fileA.name}) 읽는 중…`, 'busy');
        localState.parsedA = await runtimeCompareReadFileAsync(localState.fileA, {
          ...options,
          isCancelled,
          onProgress: ({ loaded, total }) => {
            if (isCancelled()) return;
            const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 100;
            setStatus(`기준 로그 A 읽는 중… ${pct}% (${runtimeCompareFormatBytes(loaded)} / ${runtimeCompareFormatBytes(total)})`, 'busy');
          }
        });
        syncControls();
      }
      if (isCancelled()) return null;
      if (!localState.parsedB && localState.fileB) {
        setStatus(`비교 로그 B (${localState.fileB.name}) 읽는 중…`, 'busy');
        localState.parsedB = await runtimeCompareReadFileAsync(localState.fileB, {
          ...options,
          isCancelled,
          onProgress: ({ loaded, total }) => {
            if (isCancelled()) return;
            const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 100;
            setStatus(`비교 로그 B 읽는 중… ${pct}% (${runtimeCompareFormatBytes(loaded)} / ${runtimeCompareFormatBytes(total)})`, 'busy');
          }
        });
        syncControls();
      }
      if (isCancelled()) return null;
      setStatus('A/B 레코드 매칭 및 메트릭 비교 계산 중…', 'busy');
      const comparison = await runtimeCompareDatasetsAsync(localState.parsedA, localState.parsedB, {
        ...options,
        isCancelled,
        onProgress: ({ completed, total }) => {
          if (isCancelled()) return;
          const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 100;
          setStatus(`A/B 비교 계산 중… ${pct}% (${completed.toLocaleString('ko-KR')} / ${total.toLocaleString('ko-KR')} 키)`, 'busy');
        }
      });
      if (isCancelled()) return null;
      localState.comparison = comparison;
      localState.filters.page = 1;
      localState.busy = false;
      renderComparisonResults();
      syncControls();
      const s = comparison.summary;
      setStatus(`비교 완료 · 1:1 매칭 ${s.matchedCount.toLocaleString('ko-KR')}건 (불일치 ${s.changedCount.toLocaleString('ko-KR')}건, ${runtimeCompareFormatRate(s.disagreementRate)}) · 미매칭 ${s.unmatchedCount.toLocaleString('ko-KR')}건 · 중복 키 ${s.duplicateKeyCount.toLocaleString('ko-KR')}건`, 'done');
      return comparison;
    } catch (err) {
      if (isCancelled()) return null;
      localState.busy = false;
      syncControls();
      setStatus(`비교 실패: ${err?.message || '알 수 없는 오류'}`, 'error');
      return null;
    }
  }

  function resetAll() {
    localState.runSeq += 1;
    if (localState.queryTimer) {
      clearTimeout(localState.queryTimer);
      localState.queryTimer = null;
    }
    localState.fileA = null;
    localState.fileB = null;
    localState.parsedA = null;
    localState.parsedB = null;
    localState.comparison = null;
    localState.filteredRows = [];
    localState.rowIndexMap = new Map();
    localState.selectedRowId = '';
    localState.onlyChangedMetrics = true;
    localState.busy = false;
    localState.filters = {
      category: 'all',
      position: 'ALL',
      metricKey: '',
      pathFilter: '',
      query: '',
      sortBy: 'priority',
      page: 1,
      pageSize: runtimeCompareDefaultPageSize
    };
    if (fileInputA) fileInputA.value = '';
    if (fileInputB) fileInputB.value = '';
    if (filterCategory) filterCategory.value = 'all';
    if (filterPosition) filterPosition.innerHTML = '<option value="ALL">전체</option>';
    if (filterMetricKey) filterMetricKey.innerHTML = '<option value="">전체 메트릭</option>';
    if (filterSortBy) filterSortBy.value = 'priority';
    if (filterQuery) filterQuery.value = '';
    if (filterPageSize) filterPageSize.value = String(runtimeCompareDefaultPageSize);
    if (resultsEl) resultsEl.hidden = true;
    if (summaryHost) summaryHost.innerHTML = '';
    if (metricsHost) metricsHost.innerHTML = '';
    if (tableHost) tableHost.innerHTML = '';
    if (inspectorHost) inspectorHost.innerHTML = '';
    syncControls();
    setStatus('초기화되었습니다. 기준 로그 A와 비교 로그 B JSONL 파일을 선택해 주세요.', 'info');
  }

  panel.addEventListener('change', (event) => {
    const target = event.target;
    if (!target) return;
    const fileSide = target.getAttribute?.('data-rc-file');
    if (fileSide === 'a' || fileSide === 'b') {
      const picked = target.files && target.files[0] ? target.files[0] : null;
      localState.runSeq += 1;
      localState.busy = false;
      localState.comparison = null;
      if (fileSide === 'a') {
        localState.fileA = picked;
        localState.parsedA = null;
      } else {
        localState.fileB = picked;
        localState.parsedB = null;
      }
      syncControls();
      if (localState.fileA && localState.fileB) {
        executeComparison();
      } else {
        setStatus(`${fileSide.toUpperCase()} 파일이 선택되었습니다. 나머지 파일도 선택하면 자동으로 비교합니다.`, 'info');
      }
      return;
    }

    const filterName = target.getAttribute?.('data-rc-filter');
    if (filterName) {
      if (filterName === 'pageSize') {
        localState.filters.pageSize = Number(target.value) || runtimeCompareDefaultPageSize;
      } else {
        localState.filters[filterName] = target.value;
      }
      localState.filters.page = 1;
      renderTableAndInspector();
      return;
    }

    if (target.getAttribute?.('data-rc-control') === 'inspect-only-changed') {
      localState.onlyChangedMetrics = Boolean(target.checked);
      if (inspectorHost && localState.selectedRowId) {
        const selectedRow = localState.rowIndexMap.get(localState.selectedRowId) || null;
        inspectorHost.innerHTML = runtimeCompareRenderInspectorHtml(selectedRow, localState.onlyChangedMetrics);
      }
    }
  });

  panel.addEventListener('input', (event) => {
    const target = event.target;
    if (!target || target.getAttribute?.('data-rc-filter') !== 'query') return;
    localState.filters.query = target.value || '';
    localState.filters.page = 1;
    if (localState.queryTimer) clearTimeout(localState.queryTimer);
    localState.queryTimer = setTimeout(() => {
      localState.queryTimer = null;
      renderTableAndInspector();
    }, 120);
  });

  panel.addEventListener('click', (event) => {
    const actionEl = event.target?.closest?.('[data-rc-action]');
    if (!actionEl) return;
    const action = actionEl.getAttribute('data-rc-action');
    if (action === 'run') {
      executeComparison();
    } else if (action === 'cancel') {
      localState.runSeq += 1;
      localState.busy = false;
      syncControls();
      setStatus('진행 중인 비교 작업을 취소했습니다.', 'warn');
    } else if (action === 'reset') {
      resetAll();
    } else if (action === 'swap') {
      const tmpFile = localState.fileA;
      const tmpParsed = localState.parsedA;
      localState.fileA = localState.fileB;
      localState.parsedA = localState.parsedB;
      localState.fileB = tmpFile;
      localState.parsedB = tmpParsed;
      localState.comparison = null;
      syncControls();
      if ((localState.fileA || localState.parsedA) && (localState.fileB || localState.parsedB)) {
        executeComparison();
      } else {
        setStatus('A/B 파일 위치를 교체했습니다.', 'info');
      }
    } else if (action === 'filter-metric') {
      const mKey = actionEl.getAttribute('data-rc-metric') || '';
      localState.filters.metricKey = localState.filters.metricKey === mKey ? '' : mKey;
      localState.filters.page = 1;
      if (filterMetricKey) filterMetricKey.value = localState.filters.metricKey;
      renderTableAndInspector();
    } else if (action === 'filter-path') {
      const pVal = actionEl.getAttribute('data-rc-path') || '';
      localState.filters.pathFilter = localState.filters.pathFilter === pVal ? '' : pVal;
      localState.filters.page = 1;
      renderTableAndInspector();
    } else if (action === 'inspect-row') {
      const rowId = actionEl.getAttribute('data-rc-row-id') || '';
      if (!rowId) return;
      localState.selectedRowId = rowId;
      renderTableAndInspector();
    } else if (action === 'close-inspector') {
      localState.selectedRowId = '';
      renderTableAndInspector();
    } else if (action === 'page-first') {
      localState.filters.page = 1;
      renderTableAndInspector();
    } else if (action === 'page-prev') {
      localState.filters.page = Math.max(1, localState.filters.page - 1);
      renderTableAndInspector();
    } else if (action === 'page-next') {
      localState.filters.page += 1;
      renderTableAndInspector();
    } else if (action === 'page-last') {
      const totalPages = Math.max(1, Math.ceil(localState.filteredRows.length / localState.filters.pageSize));
      localState.filters.page = totalPages;
      renderTableAndInspector();
    }
  });

  syncControls();
  return {
    panel,
    run: executeComparison,
    reset: resetAll,
    setParsedInputs(parsedA, parsedB) {
      localState.fileA = null;
      localState.fileB = null;
      localState.parsedA = runtimeCompareNormalizeInput(parsedA);
      localState.parsedB = runtimeCompareNormalizeInput(parsedB);
      localState.comparison = null;
      syncControls();
      return executeComparison();
    }
  };
}

export {
  bindRuntimeComparison,
  renderRuntimeComparison,
  runtimeCompareBuildKey,
  runtimeCompareCreateJsonlParser,
  runtimeCompareDatasets,
  runtimeCompareDatasetsAsync,
  runtimeCompareFeedJsonlChunk,
  runtimeCompareFilterRows,
  runtimeCompareFinishJsonlParser,
  runtimeCompareFormatBytes,
  runtimeCompareFormatDelta,
  runtimeCompareFormatRate,
  runtimeCompareFormatValue,
  runtimeCompareMaxFileBytes,
  runtimeCompareMaxLineLength,
  runtimeCompareMaxLines,
  runtimeCompareNormalizeRecord,
  runtimeComparePaginateRows,
  runtimeCompareParseJsonl,
  runtimeCompareParseMetricKey,
  runtimeCompareReadFileAsync
};
