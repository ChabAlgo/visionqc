import { state } from "../app/state.js";
import { DEFAULT_POSITION_DEFS } from "../app/config.js";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const escapeHtml = (value) => String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  const numberText = (value) => Number(value || 0).toLocaleString('ko-KR');
  const analysisRecordCount = model => model?.recordCount ?? model?.records?.length ?? 0;
  const analysisMissCount = model => model?.missCount ?? model?.misses?.length ?? 0;
  const rateText = (value) => `${(Number(value || 0) * 100).toFixed(2)}%`;
  const scoreText = (value) => Number.isFinite(value) ? Number(value).toFixed(4) : '-';
  const normalizeHeader = (value) => String(value ?? '').trim();
  const normalizeHeaderKey = (value) => normalizeHeader(value).replace(/\s+/g, '').toLowerCase();
  const normalizePath = (value) => String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const normalizePositionToken = (value) => String(value ?? '').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
  const positionDefs = () => state.positions?.length ? state.positions : DEFAULT_POSITION_DEFS;
  const positionNames = () => positionDefs().map(x => x.name);
export {
  $,
  $$,
  analysisMissCount,
  analysisRecordCount,
  escapeHtml,
  normalizeHeader,
  normalizeHeaderKey,
  normalizePath,
  normalizePositionToken,
  numberText,
  positionDefs,
  positionNames,
  rateText,
  scoreText
};
