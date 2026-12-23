import { positionNames } from "../shared/format.js";
import { safeStorageSet, state } from "../app/state.js";
import { dashboardDateForImage, dashboardDateForRecord, dashboardDateForRow } from "../dashboard/overview.js";
import { THRESHOLD_KEY } from "../app/config.js";
  const ngFolderSummary = () => {
    const rows = positionNames().filter(position => state.ngFolderNames[position]).map(position => `${position}: ${state.ngFolderNames[position]}`);
    return rows.length ? rows.join(' | ') : (state.ngRootName || '미입력');
  };
  const extractCellId = (value) => {
    const match = String(value ?? '').match(/[JPB][A-Za-z0-9]{15}/);
    return match ? match[0].toUpperCase() : null;
  };
  const normalizeResult = (value) => {
    const text = String(value ?? '').trim().toUpperCase();
    if (['OK', 'PASS', 'GOOD'].includes(text)) return 'OK';
    if (['NG', 'FAIL', 'BAD'].includes(text)) return 'NG';
    return 'UNKNOWN';
  };
  const parseNumber = (value) => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const text = String(value ?? '').trim();
    if (!text) return null;
    const parsed = Number(text.replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : null;
  };
  const mean = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  function parseCsvScore(value) {
    const text = String(value ?? '').trim();
    if (!text) return null;
    // Older Agents wrote decimal commas under some Windows cultures.
    const normalized = /^[-+]?\d+,\d+(?:e[-+]?\d+)?$/i.test(text) ? text.replace(',', '.') : text;
    const score = Number(normalized);
    if (!Number.isFinite(score) || score < 0 || score > 1) throw new Error(`유효하지 않은 Score: ${text}`);
    return score;
  }
  const median = (values) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  const resultKey = (position, cellId) => `${position}|${cellId}`;

  // Cell ID는 날짜가 바뀌어도 다시 사용될 수 있다. 분석 집계에서는 같은 날짜 안의
  // Cell+Position만 중복으로 묶고, 서로 다른 날짜의 검사는 별도 검사 건으로 유지한다.
  const datedResultKey = (position, cellId, date) => date ? `${resultKey(position, cellId)}|${date}` : resultKey(position, cellId);

  function analysisRowKey(row) {
    return datedResultKey(row?.position, row?.cellId, dashboardDateForRow(row));
  }

  function analysisImageKey(image) {
    return datedResultKey(image?.position, image?.cellId, dashboardDateForImage(image));
  }

  function analysisCellKey(record) {
    const date = dashboardDateForRecord(record);
    return date ? `${record.cellId}|${date}` : record.cellId;
  }

  const thresholdKey = (position, tool) => `${position}|${tool}`;
  const clampScore = (value, fallback = 0.50) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(0.50, Math.min(1.00, parsed)) : fallback;
  };
  const getThreshold = (position, tool) => clampScore(state.thresholds[thresholdKey(position, tool)], 0.50);
  const persistThresholds = () => safeStorageSet(THRESHOLD_KEY, JSON.stringify(state.thresholds));
  const setThreshold = (position, tool, value) => {
    state.thresholds[thresholdKey(position, tool)] = clampScore(value, 0.50);
    persistThresholds();
  };

export {
  analysisCellKey,
  analysisImageKey,
  analysisRowKey,
  clampScore,
  datedResultKey,
  extractCellId,
  getThreshold,
  mean,
  median,
  normalizeResult,
  parseCsvScore,
  parseNumber,
  persistThresholds,
  resultKey,
  setThreshold,
  thresholdKey
};
