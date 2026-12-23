(() => {
  'use strict';

  const VERSION = '4.8.34';
  const DEFAULT_POSITION_DEFS = [
    { key:'CA_TOP', name:'CA(TOP)' },
    { key:'AN_TOP', name:'AN(TOP)' },
    { key:'CA_BOT', name:'CA(BOT)' },
    { key:'AN_BOT', name:'AN(BOT)' }
  ];
  const PAGE_KEY = 'visionqc-v43-active-page';
  const DB_NAME = 'visionqc-analysis-input-db-v1';
  const DB_VERSION = 1;
  const STORE_NAME = 'handles';
  const NG_ROOT_KEY = 'ng-root';
  const RESULT_PREFIX = 'result:';
  const THRESHOLD_KEY = 'visionqc-v439-tool-thresholds';
  const SIM_CONFIG_KEY = 'visionqc-v4425-simulation-config';
  const SIM_DEFAULT_KEY = 'visionqc-v4425-simulation-defaults';
  const SIM_LEGACY_CONFIG_KEY = 'visionqc-v4424-simulation-config';
  const SIM_LEGACY_DEFAULT_KEY = 'visionqc-v4424-simulation-defaults';
  const THEME_KEY = 'visionqc-v472-theme';
  const POSITION_CONFIG_KEY = 'visionqc-v4421-position-config';
  const NAMING_PROFILE_KEY = 'visionqc-v450-naming-profile';
  const NAMING_PROFILE_FILE_FORMAT = 'visionqc-naming-profile';
  const NAMING_PROFILE_FILE_SCHEMA_VERSION = 1;
  const NG_POSITION_PREFIX = 'ng-position:';
  const IMG_RE = /\.(png|jpe?g|bmp|gif|webp|tif?f)$/i;
  const LOCAL_AGENT_URL = 'http://127.0.0.1:17891';
  const EXPECTED_AGENT_VERSION = '1.4.34';
  const AGENT_INSTALLER_URL = './downloads/VisionQC_Agent_Installer_v1.4.34.exe';
  const OFFLINE_PACKAGE_URL = './downloads/VisionQC_Offline_v4.8.34.zip';
  // SQLite에는 사용자가 명시적으로 남기려는 두 종류의 결과만 표시한다.
  // 이전 버전의 단발 검사(single-inspection) 이력은 보존하되 화면 집계에서는 제외한다.
  const PERSISTED_HISTORY_SOURCE_TYPES = ['simulation', 'csv-import', 'csv-file-stream'];
  const PICKER_POLL_INTERVAL_MS = 600;
  const RUNTIME_PRELOAD_TIMEOUT_MS = 15 * 60 * 1000;
  const NOTIFICATION_KEY = 'visionqc-v4428-notifications';
  const WORKSPACE_INSPECT_TIMEOUT_MS = 180000;
  const WORKSPACE_INSPECT_CACHE_MS = 10 * 60 * 1000;
  const workspaceInspectCache = new Map();
  const workspaceInspectInflight = new Map();
  const workspaceInspectStatus = new Map();
  const workspaceInspectGeneration = new Map();
  let workspaceInspectQueueTail = Promise.resolve();
  const safeStorageGet = (key) => { try { return localStorage.getItem(key); } catch (_) { return null; } };
  const safeStorageSet = (key, value) => { try { localStorage.setItem(key, value); } catch (_) { /* unavailable origin */ } };
  const safeSessionGet = (key) => { try { return sessionStorage.getItem(key); } catch (_) { return null; } };
  const safeSessionSet = (key, value) => { try { sessionStorage.setItem(key, value); } catch (_) { /* unavailable origin */ } };
  const PICKER_CLIENT_KEY = 'visionqc-picker-client-id';
  const createPickerClientId = () => {
    const saved = safeSessionGet(PICKER_CLIENT_KEY);
    if (saved) return saved;
    const id = globalThis.crypto?.randomUUID?.() || `vq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    safeSessionSet(PICKER_CLIENT_KEY, id);
    return id;
  };
  const PICKER_CLIENT_ID = createPickerClientId();
  const safeJsonParse = (value, fallback = {}) => { try { return value ? JSON.parse(value) : fallback; } catch (_) { return fallback; } };
  const sanitizePositionDefs = (value) => {
    const source = Array.isArray(value) ? value : [];
    const seenKeys = new Set(), seenNames = new Set(), out = [];
    source.forEach((item, index) => {
      const name = String(item?.name ?? item?.label ?? '').trim();
      if (!name) return;
      const nameKey = name.toUpperCase();
      if (seenNames.has(nameKey)) return;
      let key = String(item?.key || '').trim().replace(/[^A-Za-z0-9_-]/g, '_');
      if (!key || seenKeys.has(key.toUpperCase())) key = `POS_${Date.now().toString(36).toUpperCase()}_${index}`;
      seenKeys.add(key.toUpperCase()); seenNames.add(nameKey);
      out.push({ key, name, aliases:Array.isArray(item.aliases) ? item.aliases.map(String).map(x=>x.trim()).filter(Boolean) : [] });
    });
    return out.length ? out : DEFAULT_POSITION_DEFS.map(x => ({...x}));
  };
  const initialPositions = sanitizePositionDefs(safeJsonParse(safeStorageGet(POSITION_CONFIG_KEY), DEFAULT_POSITION_DEFS));
  const defaultNamingProfile = () => ({
    id:'default', name:'기본 파일명 규칙', version:1, delimiter:'_',
    cellId:{ mode:'auto', tokenIndex:3, candidateLength:18, extractLength:16, requireLetter:true },
    dateTime:{ mode:'compact', tokenIndex:3, format:'YYYYMMDDHHMMSS' },
    date:{ mode:'auto', tokenIndex:1, format:'YYYYMMDD' },
    time:{ mode:'auto', tokenIndex:2, format:'HHMMSS' }
  });
  const asRuleMode = (value) => String(value || '').toLowerCase() === 'token' ? 'token' : 'auto';
  const safePositiveInt = (value, fallback, max = 999) => {
    const n = Math.trunc(Number(value));
    return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
  };
  const sanitizeNamingProfile = (value) => {
    const defaults = defaultNamingProfile();
    const source = value && typeof value === 'object' ? value : {};
    const cell = source.cellId && typeof source.cellId === 'object' ? source.cellId : {};
    const date = source.date && typeof source.date === 'object' ? source.date : {};
    const time = source.time && typeof source.time === 'object' ? source.time : {};
    const dateTime = source.dateTime && typeof source.dateTime === 'object' ? source.dateTime : {};
    const dateTimeMode = dateTime.mode === 'legacy' || (!source.dateTime && (date.mode === 'token' || time.mode === 'token')) ? 'legacy' : ['compact','split','token'].includes(dateTime.mode) ? dateTime.mode : 'compact';
    const candidateLength = safePositiveInt(cell.candidateLength, defaults.cellId.candidateLength, 256);
    const extractLength = Math.min(safePositiveInt(cell.extractLength, defaults.cellId.extractLength, 256), candidateLength);
    return {
      id:String(source.id || defaults.id).trim() || defaults.id,
      name:String(source.name || defaults.name).trim() || defaults.name,
      version:safePositiveInt(source.version, defaults.version, 9999),
      delimiter:String(source.delimiter || defaults.delimiter).slice(0, 8) || defaults.delimiter,
      cellId:{ mode:asRuleMode(cell.mode), tokenIndex:safePositiveInt(cell.tokenIndex, defaults.cellId.tokenIndex), candidateLength, extractLength, requireLetter:cell.requireLetter !== false },
      dateTime:{ mode:dateTimeMode, tokenIndex:safePositiveInt(dateTime.tokenIndex, defaults.dateTime.tokenIndex), format:dateTimeMode === 'split' ? 'YYYYMMDD_HHMMSS' : 'YYYYMMDDHHMMSS' },
      date:{ mode:asRuleMode(date.mode), tokenIndex:safePositiveInt(date.tokenIndex, defaults.date.tokenIndex), format:'YYYYMMDD' },
      time:{ mode:asRuleMode(time.mode), tokenIndex:safePositiveInt(time.tokenIndex, defaults.time.tokenIndex), format:'HHMMSS' }
    };
  };
  const initialNamingProfile = sanitizeNamingProfile(safeJsonParse(safeStorageGet(NAMING_PROFILE_KEY), defaultNamingProfile()));
  const state = {
    page: safeStorageGet(PAGE_KEY) || 'classification',
    theme: safeStorageGet(THEME_KEY) === 'light' ? 'light' : 'dark',
    positions: initialPositions,
    namingProfile: initialNamingProfile,
    namingPreview: null,
    dashboardDate: '',
    dashboardPositions: null,
    dashboardModel: null,
    namingPreviewError: '',
    menuOpen: false,
    resultInputs: {},
    ngRootName: '',
    ngImages: [],
    ngFolderNames: {},
    ngWarnings: [],
    restoreWarnings: [],
    ngSources: [],
    model: null,
    selectedMissPosition: initialPositions[0]?.name || 'CA(TOP)',
    analysisTool: '',
    analysisScope: 'TOOL_NG',
    analysisPosition: 'ALL',
    analysisScoreCutoff: 0.80,
    analysisScoreCompare: 'GTE',
    actualNgOtherToolExclusionScore: 0.80,
    analysisPoints: [],
    analysisPointMap: new Map(),
    analysisLiveRenderPending: false,
    analysisDropdownOpenKind: '',
    liveUiPointerActive: false,
    liveUiRenderPending: false,
    liveUiRenderTimer: null,
    liveUiRenderForce: false,
    liveUiLastRenderAt: 0,
    historyImporting: false,
    historyLoaded: false,
    historyLoading: false,
    historyAttempted: false,
    historyLastError: '',
    historyData: null,
    historyFilters: { fromDate:'', toDate:'', cellId:'', cellIds:[], position:'', tool:'', workspaceType:'', workspaceKey:'', toolResult:'', totalResult:'', sourceName:'', page:1, pageSize:50 },
    historyCellDialogOpen: false,
    historyCellIdDraft: '',
    historyFileImport: null,
    modalOverlayPath: '', modalOverlayTool: '', modalImageView: 'source', agentViewerRequest: 0,
    simulationMode: safeStorageGet('visionqc-simulation-engine')==='neurocle'?'neurocle':'integrated',
    simulationAgent: { status: 'idle', version: '-', vpdlAvailable: null, vpdl: '-', installedVpdl: '-', activeVpdlApiVersion: '-', availableVpdl: [], license: '-', gpu: '-', message: 'Local Agent 연결 전' },
    simulationAgentPollInFlight: false,
    simulationAgentPollFailures: 0,
    simulationAgentPollTimer: null,
    simulationRuntimeChecking: false,
    simulationRuntimeCheckPromise: null,
    simulationRuntimeToken: '',
    simulationRuntimeSignature: '',
    simulationRuntimeAgentInstance: '',
    simulationPickerPending: false,
    simulationPickerRequestId: '',
    simulationStartPending: false,
    simulationWorkspaceLoading: false,
    simulationWorkspaceLoadProgress: { completed:0, total:0 },
    simulationEvents: null,
    simulationProgress: { running:false, processed:0, total:0, ok:0, ng:0, current:'-', message:'Ready', error:'' },
    vpdlForm: safeJsonParse(safeStorageGet('visionqc-vpdl-form-v1'), {}),
    simulationForm: safeJsonParse(safeStorageGet(SIM_CONFIG_KEY) || safeStorageGet(SIM_LEGACY_CONFIG_KEY), {}),
    simulationLiveActive: false,
    simulationLiveRows: 0,
    simulationLiveRunId: '',
    simulationSyncedRunId: '',
    simulationResultSyncPromise: null,
    simulationResultSyncRetryAt: 0,
    simulationResultSyncFailureNotifiedRunId: '',
    simulationDbLiveEnabled: false,
    simulationDbLiveAfterImageId: 0,
    simulationDbLiveSyncPromise: null,
    simulationLiveAccumulator: null,
    simulationLogs: [],
    notifications: safeJsonParse(safeStorageGet(NOTIFICATION_KEY), []),
    notificationPanelOpen: false,
    simulationAutoScroll: true,
    neurocleLogs: [],
    simulationOptionsScrollTop: 0,
    thresholds: safeJsonParse(safeStorageGet(THRESHOLD_KEY), {}),
    loading: '',
    modalMissKey: null,
    modalItem: null,
    modalSequence: [],
    modalSequenceIndex: -1,
    modalSequenceKind: '',
    toolNgViewer: null,
    logMaintenance: { loaded:false, loading:false, settings:{automatic:true,retentionDays:30,maxMegabytes:1024}, preview:null, error:'' },
    modalIndex: 0,
    modalUrl: '',
    modalImageRequestKey: '',
    modalZoom: 1,
    modalPanX: 0,
    modalPanY: 0,
    modalPanAnchor: null,
    modalDragging: false,
    modalMovePending: false,
    modalDragStartX: 0,
    modalDragStartY: 0,
    chartModalZoom: 1,
    chartModalPanX: 0,
    chartModalPanY: 0,
    chartModalDragging: false,
    chartModalDragStartX: 0,
    chartModalDragStartY: 0,
    initialized: false
  };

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
  function configuredPositionOrder(items, nameOf = item => item.position) {
    const ranks = new Map(positionNames().map((name, index) => [name.toUpperCase(), index]));
    return [...items].sort((a, b) => (ranks.get(String(nameOf(a)).toUpperCase()) ?? ranks.size) - (ranks.get(String(nameOf(b)).toUpperCase()) ?? ranks.size));
  }
  const positionDefByKey = (key) => positionDefs().find(x => x.key === key) || null;
  const positionDefByName = (name) => positionDefs().find(x => x.name === name) || null;
  let positionTokenIndex = null;
  const normalizePosition = (value) => {
    const text = String(value ?? '').trim();
    if (!text) return null;
    const token = normalizePositionToken(text);
    if (!token) return null;
    if(!positionTokenIndex){positionTokenIndex=new Map();for(const def of positionDefs())for(const name of [def.name,...(def.aliases||[])]){const key=normalizePositionToken(name);const bucket=positionTokenIndex.get(key)||[];if(!bucket.some(item=>item.key===def.key))bucket.push(def);positionTokenIndex.set(key,bucket);}}
    const matches = positionTokenIndex.get(token)||[];
    if (matches.length>1) throw new Error(`포지션 매칭 충돌: ${text} → ${matches.map(x=>x.name).join(', ')}`);
    return matches[0]?.name || null;
  };
  const positionDefinitions = () => positionDefs().map(def=>({key:def.key,name:def.name,aliases:[...(def.aliases||[])]}));
  const parsePositionAliases = value => [...new Set(String(value||'').split(/[,;\n]+/).map(x=>x.trim()).filter(Boolean))];
  function validatePositionDefinition(name, aliases, exceptKey='') {
    if (!name.trim()) throw new Error('Position 이름을 입력하세요.');
    for (const value of [name,...aliases]) {
      if (!normalizePositionToken(value) || /[\\/:*?"<>|\x00-\x1f]/.test(value) || /[. ]$/.test(value) || value.length>100 || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value)) throw new Error(`사용할 수 없는 포지션 이름/별칭: ${value}`);
      for (const def of positionDefs().filter(d=>d.key!==exceptKey)) {
        if ([def.name,...(def.aliases||[])].some(x=>normalizePositionToken(x)===normalizePositionToken(value))) throw new Error(`중복된 포지션 이름/별칭: ${value} — ${def.name}에서 사용 중입니다.`);
      }
    }
  }
  function updatePositionAliases(key,value) {
    const def=positionDefByKey(key);if(!def)return;
    if(state.simulationProgress?.running||neurocleStatus?.busy)return window.alert('시뮬레이션 종료 후 별칭을 변경하세요.');
    const aliases=parsePositionAliases(value);
    try {validatePositionDefinition(def.name,aliases,key);} catch(error){window.alert(error.message);renderCurrentPage();bindPageControls();return;}
    def.aliases=aliases;persistPositions();state.historyLoaded=false;
    rebuildModel();renderCurrentPage();bindPageControls();showToast(`${def.name} 별칭을 저장했습니다.`);
  }
  function positionAliasesInput(def) {
    return `<label class="vq489-position-aliases">매칭 별칭<input data-position-alias-key="${escapeHtml(def.key)}" aria-label="${escapeHtml(def.name)} 매칭 별칭" value="${escapeHtml((def.aliases||[]).join(', '))}" placeholder="예: CA(TOP), CA_TOP" title="쉼표로 여러 별칭을 구분합니다. 폴더·CSV·단일 이미지 검사에서 같은 포지션으로 인식합니다. 다른 포지션과 중복 등록할 수 없습니다."></label>`;
  }

  const persistPositions = () => {positionTokenIndex=null;safeStorageSet(POSITION_CONFIG_KEY, JSON.stringify(positionDefs()));};
  const positionColorMap = () => {
    const palette = ['#2563eb','#ef3340','#0f9f9a','#ff8500','#8b5cf6','#06b6d4','#84cc16','#ec4899','#f59e0b','#14b8a6','#6366f1','#f43f5e'];
    return Object.fromEntries(positionNames().map((name,index) => [name, palette[index % palette.length]]));
  };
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

  function notificationItems() {
    if (!Array.isArray(state.notifications)) state.notifications = [];
    return state.notifications;
  }

  function persistNotifications() {
    safeStorageSet(NOTIFICATION_KEY, JSON.stringify(notificationItems().slice(-300)));
  }

  function addNotification(message, level = 'ERROR') {
    const text = String(message || '').trim();
    if (!text) return;
    const normalizedLevel = String(level || 'ERROR').toUpperCase();
    const items = notificationItems();
    const previous = items[items.length - 1];
    if (previous && previous.message === text && previous.level === normalizedLevel && Date.now() - Number(previous.createdAt || 0) < 2000) return;
    items.push({ id:`n${Date.now()}_${Math.random().toString(36).slice(2,8)}`, createdAt:Date.now(), time:formatSimulationLogTime(new Date()), level:normalizedLevel, message:text, read:false });
    if (items.length > 300) items.splice(0, items.length - 300);
    persistNotifications();
    renderNotificationCenter();
  }

  function renderNotificationCenter() {
    const items = notificationItems();
    const unread = items.filter(item => !item.read).length;
    const badge = $('#vq43-notification-count');
    if (badge) {
      badge.textContent = unread > 99 ? '99+' : String(unread);
      badge.hidden = unread === 0;
    }
    const list = $('#vq43-notification-list');
    if (list) list.innerHTML = items.length ? [...items].reverse().map(item => `<article class="vq43-notification-row ${escapeHtml(String(item.level || 'info').toLowerCase())}"><header><time>${escapeHtml(item.time || '')}</time><b>[${escapeHtml(item.level || 'INFO')}]</b></header><p>${escapeHtml(item.message || '')}</p></article>`).join('') : '<div class="vq43-notification-empty">기록된 오류·경고가 없습니다.</div>';
  }

  function openNotificationCenter() {
    state.notificationPanelOpen = true;
    notificationItems().forEach(item => { item.read = true; });
    persistNotifications();
    $('#vq43-notification-panel')?.classList.add('open');
    renderNotificationCenter();
  }

  function closeNotificationCenter() {
    state.notificationPanelOpen = false;
    $('#vq43-notification-panel')?.classList.remove('open');
  }

  function clearNotifications() {
    state.notifications = [];
    persistNotifications();
    renderNotificationCenter();
  }

  function showToast(message, error = false) {
    const toast = $('#vq43-toast');
    if (!toast) return;
    if (error) addNotification(message, 'ERROR');
    toast.textContent = message;
    toast.classList.toggle('error', error);
    toast.classList.add('show');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove('show'), error ? 6500 : 4200);
  }

  function menuIconSvg() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
  }

  function railIconSvg(name) {
    const paths = {
      main:'<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="4" rx="1.4"/><rect x="14" y="11" width="7" height="10" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/>',
      analysis:'<path d="M4 19V5"/><path d="M4 19h16"/><path d="m7 15 4-4 3 2 5-6"/><circle cx="7" cy="15" r="1"/><circle cx="11" cy="11" r="1"/><circle cx="14" cy="13" r="1"/><circle cx="19" cy="7" r="1"/>',
      classification:'<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1.5"/><path d="m5 17 4-4 3 3 2-2 5 4"/><path d="m15 7 1.5 1.5L19 6"/>',
      history:'<path d="M7 3h8l3 3v15H7z"/><path d="M15 3v4h4"/><path d="M10 12h5M10 16h5"/>',
      simulation:'<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>',
      settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.12 2.12-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.55V20.3h-3v-.09A1.7 1.7 0 0 0 10.68 18.66a1.7 1.7 0 0 0-1.88.34l-.06.06-2.12-2.12.06-.06A1.7 1.7 0 0 0 7.02 15a1.7 1.7 0 0 0-1.55-1.03H5.4v-3h.07A1.7 1.7 0 0 0 7.02 9.94a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.12-2.12.06.06a1.7 1.7 0 0 0 1.88.34A1.7 1.7 0 0 0 11.71 4.73V4.65h3v.08a1.7 1.7 0 0 0 1.03 1.55 1.7 1.7 0 0 0 1.88-.34l.06-.06L19.8 8l-.06.06a1.7 1.7 0 0 0-.34 1.88 1.7 1.7 0 0 0 1.55 1.03h.08v3h-.08A1.7 1.7 0 0 0 19.4 15z"/>',
      bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
      theme:'<circle cx="12" cy="12" r="8.6" fill="#f8fafc" stroke="currentColor"/><path d="M12 3.4a8.6 8.6 0 0 0 0 17.2z" fill="#111827" stroke="currentColor"/><path d="M12 4v16" stroke="#64748b" stroke-width=".8"/>',
      language:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c3 3 4 6 4 9s-1 6-4 9c-3-3-4-6-4-9s1-6 4-9"/>',
      login:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'
    };
    return `<svg class="vq43-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.main}</svg>`;
  }

  function createExtensionDom() {
    if (!$('#vq43-drawer')) {
      document.body.insertAdjacentHTML('beforeend', `
        <aside id="vq43-drawer" class="vq43-side-rail" aria-hidden="false">
          <div class="vq43-rail-head">
            <button id="vq43-menu-button" type="button" title="메뉴 펼치기" aria-controls="vq43-drawer" aria-expanded="false">${menuIconSvg()}<span>Menu</span></button>
            <div class="vq43-rail-brand"><strong>VisionQC</strong><img src="./assets/toptec-logo.png" alt="TOPTEC"><small>WEB v${VERSION} · AGENT v${EXPECTED_AGENT_VERSION}</small></div>
          </div>
          <nav class="vq43-nav">
            ${navItem('main', 'main', '메인', 'Cell · Position · Tool NG율')}
            ${navItem('analysis', 'analysis', '분석', 'Tool별 Score 세부 분석')}
            ${navItem('simulation', 'simulation', '시뮬레이션', 'VPDL · Neuro-R Runtime')}
            ${navItem('classification', 'classification', '분류', '이미지 분류')}
            ${navItem('settings', 'settings', '설정', 'Input · 실제 NG 경로')}
            ${navItem('history', 'history', '검사 이력', 'SQLite · 날짜별 NG율 · 이미지')}
          </nav>
          <div class="vq43-rail-bottom" aria-label="향후 기능">
            <button type="button" class="vq43-rail-placeholder vq43-notification-item" data-vq-action="notifications-open" title="오류·경고 알림"><span class="vq43-rail-icon">${railIconSvg('bell')}<i id="vq43-notification-count" class="vq43-notification-count" hidden>0</i></span><b>알림</b></button>
            <button type="button" class="vq43-rail-placeholder vq43-theme-toggle" data-vq-action="theme-toggle" aria-pressed="${state.theme === 'light'}" title="${state.theme === 'light' ? '다크 모드로 전환' : '화이트 모드로 전환'}"><span class="vq43-rail-icon">${railIconSvg('theme')}</span><b data-vq-theme-label>${state.theme === 'light' ? '다크 모드' : '화이트 모드'}</b></button>
            <button type="button" class="vq43-rail-placeholder" title="언어 전환은 현재 사용할 수 없습니다." data-vq-unavailable disabled><span class="vq43-rail-icon">${railIconSvg('language')}</span><b>언어</b></button>
            <button type="button" class="vq43-rail-placeholder" title="로그인은 현재 사용할 수 없습니다." data-vq-unavailable disabled><span class="vq43-rail-icon">${railIconSvg('login')}</span><b>로그인</b></button>
            <div class="vq43-rail-version" title="VisionQC Web ${VERSION} · Local Agent ${EXPECTED_AGENT_VERSION}"><span>v${VERSION}</span><b>Web v${VERSION} · Agent v${EXPECTED_AGENT_VERSION}</b></div>
          </div>
        </aside>
        <section id="vq43-shell"><div id="vq43-page" class="vq43-page"></div></section>
        <div id="vq43-global-sim-progress" hidden><div><strong>Simulation</strong><span id="vq43-global-sim-current">준비 중</span></div><b id="vq43-global-sim-count">0 / 0</b><em id="vq43-global-sim-percent">0.00%</em><i><span id="vq43-global-sim-bar" style="width:0%"></span></i><button type="button" data-vq-action="simulation-open-page">시뮬레이션 보기</button></div>
        <div id="vq43-chart-modal"></div>
        <div id="vq43-modal"></div>
        <div id="vq43-toast"></div>
        <aside id="vq43-notification-panel" aria-label="알림 로그"><header><div><strong>알림 로그</strong><small>오류·경고 기록 · 열면 읽음 처리</small></div><div><button type="button" data-vq-notification-action="clear">전체 삭제</button><button type="button" data-vq-notification-action="close">×</button></div></header><div id="vq43-notification-list"></div></aside>
        <div id="vq43-param-tooltip" role="tooltip"></div>
      `);
    }

    const menuButton = $('#vq43-menu-button');
    const drawer = $('#vq43-drawer');
    if (menuButton) {
      menuButton.onclick = (event) => {
        event.preventDefault(); event.stopPropagation();
        toggleMenu(!state.menuOpen);
      };
    }
    $$('.vq43-nav-item', drawer || document).forEach((button) => {
      button.onclick = (event) => {
        event.preventDefault(); event.stopPropagation();
        if (button.dataset.vqAction === 'notifications-open') openNotificationCenter();
        else setPage(button.dataset.vqPage || 'classification');
      };
    });
    const notificationButton = $('[data-vq-action="notifications-open"]', drawer || document);
    if (notificationButton) notificationButton.onclick = (event) => { event.preventDefault(); event.stopPropagation(); openNotificationCenter(); };
    $('[data-vq-notification-action="close"]')?.addEventListener('click', closeNotificationCenter);
    $('[data-vq-notification-action="clear"]')?.addEventListener('click', clearNotifications);
    $$('.vq43-rail-placeholder:not([data-vq-action])', drawer || document).forEach((button) => {
      button.onclick = (event) => { event.preventDefault(); event.stopPropagation(); };
    });

    if (!window.__VISIONQC_V437_GLOBAL_EVENTS_BOUND__) {
      window.__VISIONQC_V437_GLOBAL_EVENTS_BOUND__ = true;
      document.body.addEventListener('click', handleDelegatedClick);
      document.addEventListener('click', () => { closeAnalysisDropdowns(); flushPendingAnalysisRender(); flushPendingLiveUiRender(); });
      document.addEventListener('pointerdown', (event) => {
        state.liveUiPointerActive = !!event.target?.closest?.('#vq43-page');
      }, true);
      const finishLiveUiPointer = () => {
        if (!state.liveUiPointerActive) return;
        state.liveUiPointerActive = false;
        setTimeout(flushPendingLiveUiRender, 0);
      };
      document.addEventListener('pointerup', finishLiveUiPointer, true);
      document.addEventListener('pointercancel', finishLiveUiPointer, true);
      window.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          if (state.notificationPanelOpen) closeNotificationCenter();
          else if ($('#vq43-modal')?.classList.contains('open')) closeModal();
          else if ($('#vq43-chart-modal')?.classList.contains('open')) closeChartModal();
          else if (state.menuOpen) toggleMenu(false);
        }
      });
      window.addEventListener('keydown', (event) => {
        const target = event.target;
        const isTyping = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
        if (isTyping || event.ctrlKey || event.metaKey || event.altKey) return;
        const modalOpen = $('#vq43-modal')?.classList.contains('open');
        if (modalOpen && ['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(event.key)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          changeModalImage(event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
          return;
        }
        const datePoint = target?.closest?.('.vq43-history-point');
        if (datePoint && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault(); event.stopImmediatePropagation(); runAction(datePoint); return;
        }
        if (state.page === 'classification') return;
        const classificationKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' ', 'Backspace'];
        if (classificationKeys.includes(event.key) || event.key.length === 1) {
          event.preventDefault(); event.stopImmediatePropagation();
        }
      }, true);
      window.addEventListener('visionqc:navigate', (event) => setPage(event.detail?.page || 'classification'));
    }
    toggleMenu(state.menuOpen);
    applyTheme();
    renderNotificationCenter();
  }

  function applyTheme() {
    const light = state.theme === 'light';
    document.body.classList.toggle('vq43-theme-light', light);
    document.body.dataset.vqTheme = light ? 'light' : 'dark';
    const button = $('[data-vq-action="theme-toggle"]');
    if (button) {
      button.setAttribute('aria-pressed', String(light));
      button.title = light ? '다크 모드로 전환' : '화이트 모드로 전환';
      const label = $('[data-vq-theme-label]', button);
      if (label) label.textContent = light ? '다크 모드' : '화이트 모드';
    }
  }

  function toggleTheme() {
    state.theme = state.theme === 'light' ? 'dark' : 'light';
    safeStorageSet(THEME_KEY, state.theme);
    applyTheme();
    showToast(state.theme === 'light' ? '화이트 모드로 변경했습니다.' : '다크 모드로 변경했습니다.');
  }

  function installInteractionGuards() {
    if (window.__VISIONQC_V437_INTERACTION_GUARDS__) return;
    window.__VISIONQC_V437_INTERACTION_GUARDS__ = true;

    // 기본 동작이나 event propagation은 건드리지 않는다. 외부 클릭이 Options의
    // 독립 scrollTop을 바꾸는 경우에만 pointerdown 직전 값을 되돌린다.
    let optionsTopBeforeOutsidePointer = null;
    document.addEventListener('pointerdown', (event) => {
      if (state.page !== 'simulation') return;
      const scroller = $('.vq43-sim-options-scroll');
      if (!scroller || event.target.closest?.('.vq43-sim-options-scroll')) return;
      optionsTopBeforeOutsidePointer = scroller.scrollTop;
      state.simulationOptionsScrollTop = scroller.scrollTop;
    }, true);
    const restoreAfterOutsidePointer = (event) => {
      if (state.page !== 'simulation' || event.target.closest?.('.vq43-sim-options-scroll')) return;
      const expected = optionsTopBeforeOutsidePointer ?? state.simulationOptionsScrollTop;
      requestAnimationFrame(() => {
        if (state.page !== 'simulation') return;
        const scroller = $('.vq43-sim-options-scroll');
        if (!scroller) return;
        if (Math.abs(scroller.scrollTop - expected) > 1) scroller.scrollTop = expected;
        state.simulationOptionsScrollTop = scroller.scrollTop;
      });
    };
    document.addEventListener('pointerup', restoreAfterOutsidePointer, true);
    document.addEventListener('click', restoreAfterOutsidePointer, true);
  }

  function navItem(page, icon, title, subtitle) {
    return `<button class="vq43-nav-item" data-vq-page="${page}" title="${escapeHtml(title)}"><span class="vq43-nav-icon">${railIconSvg(icon)}</span><span class="vq43-nav-copy"><strong>${title}</strong><small>${subtitle}</small></span><span class="vq43-arrow">›</span></button>`;
  }

  function toggleMenu(open) {
    state.menuOpen = Boolean(open);
    const button = $('#vq43-menu-button');
    const drawer = $('#vq43-drawer');
    button?.setAttribute('aria-expanded', String(state.menuOpen));
    if (button) button.title = state.menuOpen ? '메뉴 접기' : '메뉴 펼치기';
    drawer?.classList.toggle('open', state.menuOpen);
    document.body.classList.toggle('vq43-menu-expanded', state.menuOpen);
  }

  function setPage(page) {
    if (!['main', 'analysis', 'history', 'classification', 'simulation', 'settings'].includes(page)) page = 'classification';
    state.page = page;
    document.body.dataset.vqPage = page;
    safeStorageSet(PAGE_KEY, page);
    toggleMenu(false);

    const shell = $('#vq43-shell');
    const hostMain = $('#root > div > main');
    const hostHeader = $('#root > div > header');
    const extensionVisible = page !== 'classification';

    if (page === 'classification') {
      // 분류 화면은 React 원본 main을 명시적으로 복원합니다.
      // 이전 분석 화면에서 남은 display/visibility/pointer-events 상태에 의존하지 않습니다.
      if (shell) {
        shell.classList.remove('visible');
        shell.style.setProperty('display', 'none', 'important');
        shell.style.setProperty('pointer-events', 'none', 'important');
      }
      if (hostHeader) {
        hostHeader.style.setProperty('display', 'flex', 'important');
        hostHeader.style.setProperty('visibility', 'visible', 'important');
      }
      if (hostMain) {
        hostMain.style.setProperty('display', 'flex', 'important');
        hostMain.style.setProperty('visibility', 'visible', 'important');
        hostMain.style.setProperty('pointer-events', 'auto', 'important');
        hostMain.setAttribute('aria-hidden', 'false');
      }
    } else {
      if (hostHeader) {
        hostHeader.style.setProperty('display', 'none', 'important');
        hostHeader.style.setProperty('visibility', 'hidden', 'important');
      }
      if (hostMain) {
        hostMain.style.setProperty('display', 'none', 'important');
        hostMain.style.setProperty('visibility', 'hidden', 'important');
        hostMain.style.setProperty('pointer-events', 'none', 'important');
        hostMain.setAttribute('aria-hidden', 'true');
      }
      if (shell) {
        shell.classList.add('visible');
        shell.style.setProperty('display', 'block', 'important');
        shell.style.setProperty('pointer-events', 'auto', 'important');
        shell.style.zIndex = '1000000';
      }
      renderCurrentPage();
    }

    $$('.vq43-nav-item').forEach((item) => item.classList.toggle('active', item.dataset.vqPage === page));
    updateGlobalSimulationProgress();
  }

  function patchReactHeader() {
    const header = $('#root > div > header');
    if (!header) return;
    header.classList.add('vq43-host-header');
    const children = Array.from(header.children);
    if (children[0]) children[0].classList.add('vq43-brand');
    if (children[1]) children[1].classList.add('vq43-stats');
    if (children[2]) children[2].classList.add('vq43-actions');
    if (children[0] && !children[0].querySelector('.vq43-brand-display')) {
      const brand = document.createElement('div');
      brand.className = 'vq43-brand-display';
      brand.innerHTML = `<strong>VisionQC</strong><img src="./assets/toptec-logo.png" alt="TOPTEC"><small>INSPECTION TERMINAL V${VERSION}</small>`;
      children[0].appendChild(brand);
    }
    // React 원본 브랜드는 유지하되 표시만 custom brand로 교체합니다.
    // Chrome 프로필별 저장 상태와 React 재렌더 타이밍 차이로 중복 문구가 생길 수 있어,
    // 브랜드 표시는 CSS 가상 요소로 고정 렌더링합니다.
    const actionArea = children[2];
    if (actionArea) {
      actionArea.classList.add('vq43-actions-grid');
      const hiddenLegacyButtons = [];
      Array.from(actionArea.querySelectorAll('button')).forEach((button) => {
        const label = (button.textContent || '').replace(/\s+/g, ' ').trim();
        if (/^(Load Labels|Save Labels)$/i.test(label)) {
          button.classList.add('vq43-hidden-legacy-label-button');
          hiddenLegacyButtons.push(button);
        }
      });
      const legacyDivider = hiddenLegacyButtons[0]?.previousElementSibling;
      if (legacyDivider && legacyDivider.tagName === 'DIV') legacyDivider.classList.add('vq43-hidden-legacy-label-button');

      let resetButton = $('#vq43-reset-labels');
      if (!resetButton) {
        resetButton = document.createElement('button');
        resetButton.id = 'vq43-reset-labels';
        resetButton.type = 'button';
        resetButton.className = 'vq43-reset-labels';
        resetButton.innerHTML = '<span aria-hidden="true">↺</span><span>Label Reset</span>';
        resetButton.title = '현재 불러온 모든 이미지의 분류 라벨을 초기화합니다.';
        const zipButton = Array.from(actionArea.querySelectorAll('button')).find((button) => /^(ZIP)$/i.test((button.textContent || '').trim()));
        actionArea.insertBefore(resetButton, zipButton || null);
        resetButton.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          const confirmed = window.confirm('정말 모든 이미지의 라벨을 리셋하시겠습니까?\n\n이 작업은 되돌릴 수 없습니다.');
          if (!confirmed) return;
          window.dispatchEvent(new CustomEvent('visionqc:reset-labels'));
          showToast('모든 이미지 라벨을 초기화했습니다.');
        });
      }

      if (!$('#vq43-export-label-cells')) {
        const button = document.createElement('button'); button.id = 'vq43-export-label-cells';
        button.type = 'button'; button.className = 'vq43-btn'; button.textContent = 'Cell ID Excel';
        button.title = '현재 라벨링한 Cell ID를 라벨별 시트로 저장합니다. 이미지는 복사하거나 이동하지 않습니다.';
        button.onclick = event => { event.stopPropagation(); window.dispatchEvent(new CustomEvent('visionqc:export-label-cells')); };
        actionArea.appendChild(button);
      }

      // 상단 버튼을 2줄 고정 구조로 배치하기 위한 역할 지정
      Array.from(actionArea.querySelectorAll('button, label')).forEach((control) => {
        const label = (control.textContent || '').replace(/\s+/g, ' ').trim();
        control.removeAttribute('data-vq-header-role');
        if (/^Input Cell ID/i.test(label)) control.dataset.vqHeaderRole = 'input';
        else if (/^Load Folder/i.test(label)) control.dataset.vqHeaderRole = 'folder';
        else if (/^Load Files/i.test(label)) control.dataset.vqHeaderRole = 'files';
        else if (/Label Reset/i.test(label)) control.dataset.vqHeaderRole = 'reset';
        else if (/^ZIP$/i.test(label)) control.dataset.vqHeaderRole = 'zip';
        else if (/^Organize Folder/i.test(label)) control.dataset.vqHeaderRole = 'organize';
        else if (/^Export Folder/i.test(label)) control.dataset.vqHeaderRole = 'export';
        else if (/^Cell ID Excel/i.test(label)) control.dataset.vqHeaderRole = 'cells';
      });
    }
    document.title = `VisionQC DirectExport v${VERSION}`;
    attachHorizontalWheel(children[1]);
    attachHorizontalWheel(children[2]);

    // 상단 Header에 이미 있는 Organize Folder와 중복되는 분류 하단 버튼만 숨깁니다.
    $$('#root > div > main button').forEach((button) => {
      const label = (button.textContent || '').replace(/\s+/g, ' ').trim();
      button.classList.toggle('vq43-hidden-duplicate-organize', /^Organize Folder$/i.test(label));
    });
  }

  function attachHorizontalWheel(element) {
    if (!element || element.dataset.vqWheel === '1') return;
    element.dataset.vqWheel = '1';
    element.addEventListener('wheel', (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const scrollTarget = element.classList.contains('vq43-stats') ? element.children[1] : element;
      if (!scrollTarget || scrollTarget.scrollWidth <= scrollTarget.clientWidth) return;
      event.preventDefault();
      scrollTarget.scrollLeft += event.deltaY;
    }, { passive: false });
  }

  function runAction(control) {
    if (!control) return;
    const action = control.dataset.vqAction;
    if (!action) return;
    const simulationConfigAction = action.startsWith('simulation-') && !['simulation-stop','simulation-agent-stop','simulation-agent-info','simulation-agent-download','simulation-offline-download','simulation-vpdl-select','simulation-log-clear','simulation-open-page'].includes(action);
    if ((state.simulationProgress?.running||neurocleStatus?.busy) && simulationConfigAction && action !== 'simulation-start') {
      showToast('Simulation 실행 중에는 옵션/Position/Workspace를 변경할 수 없습니다.', true);
      return;
    }
    if (action === 'close-menu') toggleMenu(false);
    else if (action === 'theme-toggle') toggleTheme();
    else if (action === 'open-settings') setPage('settings');
    else if (action === 'simulation-mode') {
      if (state.simulationProgress?.running || state.simulationWorkspaceLoading || state.simulationStartPending || neuroclePicking || neurocleStatus?.busy) return showToast('검사·Runtime 로드 또는 파일 선택이 끝난 후 모드를 변경하세요.', true);
      const nextMode=control.dataset.vqMode;
      if(!['integrated','green','blue','vpdl','neurocle'].includes(nextMode))return;
      state.simulationMode = nextMode;
      safeStorageSet('visionqc-simulation-engine',nextMode==='neurocle'?'neurocle':'vpdl');
      renderSimulationPreserveScroll();
    }
    else if (action === 'simulation-agent-launch') launchSimulationAgent();
    else if (action === 'simulation-vpdl-select') switchSimulationVpdlWorker(control);
    else if (action === 'simulation-agent-stop') stopSimulationAgent();
    else if (action === 'simulation-agent-download') downloadAgentInstaller();
    else if (action === 'simulation-open-page') setPage('simulation');
    else if (action === 'simulation-offline-download') downloadOfflinePackage();
    else if (action === 'simulation-agent-info') showToast('VisionQC Web은 GUI만 담당하고 VPDL Runtime · GPU · Workspace 처리는 사용자 PC의 Local Agent가 수행합니다.');
    else if (action === 'simulation-browse') browseSimulationPath(control);
    else if (action === 'simulation-runtime-load') loadSelectedRuntimeFiles();
    else if (action === 'simulation-start') startSimulation();
    else if (action === 'simulation-stop') stopSimulation();
    else if (action === 'simulation-add-position') addSimulationPosition();
    else if (action === 'simulation-remove-position') removeSimulationPosition(control.dataset.simKey || '');
    else if (action === 'position-add') addCustomPosition();
    else if (action === 'position-remove') removeCustomPosition(control.dataset.positionKey || '');
    else if (action === 'naming-profile-save') saveNamingProfileFromSettings();
    else if (action === 'naming-profile-load') loadNamingProfileFromSettings();
    else if (action === 'naming-profile-export') exportNamingProfileFromSettings();
    else if (action === 'naming-profile-import') $('#vq43-naming-import')?.click();
    else if (action === 'naming-profile-preview') previewNamingProfile();
    else if (action === 'choose-ng-position') chooseNgPositionFolder(control.closest('[data-vq-position]')?.dataset.vqPosition);
    else if (action === 'choose-ng-csv') chooseNgCellCsv(control.closest('[data-vq-position]')?.dataset.vqPosition);
    else if (action === 'remove-ng-position') removeNgPositionFolder(control.closest('[data-vq-position]')?.dataset.vqPosition);
    else if (action === 'simulation-save-defaults') saveSimulationDefaults();
    else if (action === 'simulation-restore-defaults') restoreSimulationDefaults();
    else if (action === 'simulation-tool-add') addSimulationTool();
    else if (action === 'simulation-tool-remove') removeSelectedSimulationTools();
    else if (action === 'simulation-tool-reset') resetSimulationTools();
    else if (action === 'simulation-judgement-add') addSimulationJudgement();
    else if (action === 'simulation-judgement-remove') removeSimulationJudgement(Number(control.dataset.index));
    else if (action === 'simulation-judgement-up') moveSimulationJudgement(Number(control.dataset.index), -1);
    else if (action === 'simulation-judgement-down') moveSimulationJudgement(Number(control.dataset.index), 1);
    else if (action === 'simulation-fallback-sync') syncSimulationFallbackRows(true);
    else if (action === 'simulation-fallback-sample') pickSimulationFallbackSample(Number(control.dataset.index));
    else if (action === 'simulation-fallback-preview') previewSimulationFallback(Number(control.dataset.index));
    else if (action === 'simulation-preview-close') closeSimulationPreview();
    else if (action === 'simulation-log-clear') clearSimulationLogs();
    else if (action === 'choose-result') chooseResultFile(control.closest('[data-vq-position]')?.dataset.vqPosition);
    else if (action === 'remove-result') removeResultInput(control.closest('[data-vq-position]')?.dataset.vqPosition);
    else if (action === 'save-csv-history') saveCsvAnalysisHistory();
    else if (action === 'history-refresh') refreshHistory(true);
    else if (action === 'history-open') setPage('history');
    else if (action === 'dashboard-day' || action === 'dashboard-all') {
      state.dashboardDate = action === 'dashboard-day' ? control.dataset.vqHistoryDay || '' : '';
      if(state.remoteAnalysis)refreshAgentDashboard({actual:false,thresholds:false});else rebuildModel();
    }
    else if (action === 'history-chart-prev' || action === 'history-chart-next' || action === 'history-chart-latest') changeHistoryChartWindow(control.dataset.chartScope, action, undefined, Number(control.dataset.chartStep) || 10);
    else if (action === 'history-day') { const day = control.dataset.vqHistoryDay || ''; state.historyFilters.fromDate = day; state.historyFilters.toDate = day; refreshHistory(true); }
    else if (action === 'history-page') changeHistoryPage(Number(control.dataset.vqHistoryPage));
    else if (action === 'history-open-image') openHistoryImage(Number(control.dataset.vqHistoryImageId));
    else if (action === 'history-import-file') chooseHistoryCsvImport();
    else if (action === 'history-delete-all') deleteHistoryDatabase();
    else if (action === 'history-cell-ids-open') openHistoryCellIdDialog();
    else if (action === 'history-cell-ids-clear') clearHistoryCellIds();
    else if (action === 'history-cell-ids-cancel') closeHistoryCellIdDialog();
    else if (action === 'history-cell-ids-apply') applyHistoryCellIds();
    else if (action === 'modal-original-image') selectModalOriginalImage();
    else if (action === 'modal-crop-image') selectModalCropImage();
    else if (action === 'modal-overlay-image') selectModalOverlayImage(control.dataset.vqModalOverlay || '');
    else if (action === 'modal-move-delet') moveCurrentActualNgImage();
    else if (action === 'choose-ng-folder') chooseNgFolder();
    else if (action === 'add-ng-folder') chooseNgFolder(true);
    else if (action === 'remove-ng-source') removeNgSource(control.dataset.ngSource);
    else if (action === 'clear-inputs') clearAnalysisInputs();
    else if (action === 'miss-tab') {
      state.selectedMissPosition = control.closest('[data-vq-position]')?.dataset.vqPosition || state.selectedMissPosition;
      if(state.remoteAnalysis){loadAgentMissPage().then(()=>{renderDashboard();bindPageControls();}).catch(error=>showToast(error.message,true));return;}
      renderDashboard();
      bindPageControls();
    } else if (action === 'open-miss') {
      openMissModal(control.closest('[data-vq-key]')?.dataset.vqKey);
    } else if (action === 'agent-miss-prev' || action === 'agent-miss-next') changeAgentMissPage(action==='agent-miss-prev'?-1:1);
    else if (action === 'download-misses') downloadMissCsv(state.selectedMissPosition);
    else if (action === 'save-dashboard-history') saveDashboardHistory();
    else if (action === 'download-all-results') downloadAllResultsCsv();
    else if (action === 'download-tool-ng') downloadSelectedResults(control.dataset.position,control.dataset.tool);
    else if (action === 'copy-tool-images') exportAgentAnalysis('tool-ng',control.dataset.position,{tool:control.dataset.tool,copyImages:true});
    else if (action === 'view-tool-images') openToolNgViewer(control.dataset.position,control.dataset.tool);
    else if (action === 'maintenance-preview') runLogMaintenance('preview');
    else if (action === 'maintenance-save') runLogMaintenance('settings');
    else if (action === 'maintenance-clean') runLogMaintenance('clean');
    else if (action === 'copy-chart-images') control.dataset.chartScope==='history'?exportHistoryCsv(true):exportAgentAnalysis('selection','',{positions:state.dashboardPositions,copyImages:true});
    else if (action === 'copy-score-images') exportAgentAnalysis('score','',{copyImages:true});
    else if (action === 'copy-all-images') exportAgentAnalysis('all','',{copyImages:true});
    else if (action === 'copy-miss-images') exportAgentAnalysis('misses',state.selectedMissPosition,{copyImages:true});
    else if (action === 'download-chart-csv') control.dataset.chartScope==='history'?exportHistoryCsv():downloadSelectedResults();
    else if (action === 'export-summary-report') exportSummaryReport();
    else if (action === 'download-score-filter') downloadScoreFilterCsv();
    else if (action === 'reset-thresholds') resetThresholds();
    else if (action === 'open-chart-modal') openChartModal();
    else if (action === 'close-chart-modal') closeChartModal();
    else if (action === 'chart-modal-reset') resetChartModalView();
    else if (action === 'close-modal') closeModal();
    else if (action === 'modal-prev') changeModalImage(-1);
    else if (action === 'modal-next') changeModalImage(1);
    else if (action === 'modal-reset') resetModalView();
  }

  function isAnalysisDropdownOpen() {
    return !!state.analysisDropdownOpenKind || !!$('.vq43-dropdown.open');
  }

  function renderAnalysisPreserveDropdown() {
    const current = $('.vq43-dropdown.open');
    const kind = state.analysisDropdownOpenKind || current?.dataset.vqDropdown || '';
    const menuScrollTop = current?.querySelector('.vq43-dropdown-menu')?.scrollTop || 0;
    renderAnalysis();
    bindPageControls();
    if (!kind) return;
    const restored = $(`.vq43-dropdown[data-vq-dropdown="${kind}"]`);
    if (!restored) { state.analysisDropdownOpenKind = ''; return; }
    restored.classList.add('open');
    restored.querySelector('.vq43-dropdown-button')?.setAttribute('aria-expanded', 'true');
    state.analysisDropdownOpenKind = kind;
    requestAnimationFrame(() => {
      const menu = restored.querySelector('.vq43-dropdown-menu');
      if (menu) menu.scrollTop = menuScrollTop;
    });
  }

  function flushPendingAnalysisRender() {
    if (state.page !== 'analysis' || !state.analysisLiveRenderPending || isAnalysisDropdownOpen()) return;
    state.analysisLiveRenderPending = false;
    renderAnalysisPreserveDropdown();
  }

  function liveUiRenderInterval() {
    const rows = Number(state.simulationLiveRows || 0);
    if (!state.simulationProgress?.running) return 0;
    if (rows >= 200000) return 12000;
    if (rows >= 50000) return 8000;
    if (rows >= 10000) return 5000;
    return 3000;
  }

  function schedulePendingLiveUiRender(delay) {
    if (state.liveUiRenderTimer) return;
    state.liveUiRenderTimer = setTimeout(() => {
      state.liveUiRenderTimer = null;
      flushPendingLiveUiRender();
    }, Math.max(0, Number(delay || 0)));
  }

  function flushPendingLiveUiRender(force = false) {
    if (!state.liveUiRenderPending || state.liveUiPointerActive) return;
    const mustRender = force || state.liveUiRenderForce;
    const remaining = liveUiRenderInterval() - (Date.now() - Number(state.liveUiLastRenderAt || 0));
    if (!mustRender && remaining > 0) {
      schedulePendingLiveUiRender(remaining);
      return;
    }
    state.liveUiRenderPending = false;
    state.liveUiRenderForce = false;
    if (state.liveUiRenderTimer) {
      clearTimeout(state.liveUiRenderTimer);
      state.liveUiRenderTimer = null;
    }
    if (state.page === 'main') {
      renderDashboard();
      bindPageControls();
    } else if (state.page === 'analysis') {
      if (isAnalysisDropdownOpen()) {
        state.analysisLiveRenderPending = true;
        return;
      }
      renderAnalysisPreserveDropdown();
    }
    state.liveUiLastRenderAt = Date.now();
  }

  function queueLiveUiRender() {
    const force = arguments[0] === true;
    state.liveUiRenderPending = true;
    state.liveUiRenderForce = state.liveUiRenderForce || force;
    if (force && state.liveUiRenderTimer) {
      clearTimeout(state.liveUiRenderTimer);
      state.liveUiRenderTimer = null;
    }
    schedulePendingLiveUiRender(force ? 0 : 100);
  }

  function closeAnalysisDropdowns(except = null) {
    $$('.vq43-dropdown.open').forEach((dropdown) => {
      if (dropdown === except) return;
      dropdown.classList.remove('open');
      dropdown.querySelector('.vq43-dropdown-button')?.setAttribute('aria-expanded', 'false');
    });
    state.analysisDropdownOpenKind = except?.classList.contains('open') ? (except.dataset.vqDropdown || '') : '';
  }

  function setAnalysisFilter(kind, value) {
    if (kind === 'position') state.analysisPosition = value;
    else if (kind === 'tool') state.analysisTool = value;
    else if (kind === 'scope') state.analysisScope = value;
    else if (kind === 'compare') state.analysisScoreCompare = value;
    else return;
    state.analysisLiveRenderPending = false;
    state.analysisDropdownOpenKind = '';
    closeAnalysisDropdowns();
    renderAnalysis();
    bindPageControls();
  }

  function bindAnalysisDropdowns() {
    $$('.vq43-dropdown').forEach((dropdown) => {
      const button = dropdown.querySelector('.vq43-dropdown-button');
      if (!button) return;
      button.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        const nextOpen = !dropdown.classList.contains('open');
        closeAnalysisDropdowns(dropdown);
        dropdown.classList.toggle('open', nextOpen);
        button.setAttribute('aria-expanded', String(nextOpen));
        state.analysisDropdownOpenKind = nextOpen ? (dropdown.dataset.vqDropdown || '') : '';
        if (!nextOpen) flushPendingAnalysisRender();
      };
      dropdown.querySelectorAll('.vq43-dropdown-option').forEach((option) => {
        option.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          setAnalysisFilter(dropdown.dataset.vqDropdown, option.dataset.value || '');
        };
      });
    });
  }

  // 축소된 Cell별 Score도 확대 화면과 동일하게 마우스/키보드로 이미지를 연다.
  function bindInlineScoreChartControls(shell) {
    $$('.vq43-analysis-scatter .vq43-scatter-point', shell).forEach((dot) => {
      const open = (event) => {
        event.preventDefault();
        event.stopPropagation();
        openScorePointImage(dot.dataset.vqPointKey || '');
      };
      dot.addEventListener('click', open);
      dot.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') open(event);
      });
    });
  }

  function bindPageControls() {
    const shell = $('#vq43-shell');
    if (!shell) return;
    const exclusionAdd=$('#vq4812-exclusion-add');if(exclusionAdd)exclusionAdd.onclick=()=>saveExclusionFolder($('#vq4810-exclusion-folder'));
    const exclusionInput=$('#vq4810-exclusion-folder');if(exclusionInput)exclusionInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();saveExclusionFolder(e.target);}};
    document.querySelectorAll('[data-exclusion-delete]').forEach(button=>button.onclick=()=>changeExclusionFolders('delete',button.dataset.exclusionDelete));
    document.querySelectorAll('[data-exclusion-destination]').forEach(input=>input.onchange=()=>changeExclusionFolders('select',input.dataset.exclusionDestination));

    $$('[data-vq-action]', shell).forEach((control) => {
      control.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        runAction(control);
      };
    });
    $$('[data-history-chart-start]', shell).forEach(input => {
      input.onclick = () => { try { input.showPicker?.(); } catch (_) {} };
      input.onkeydown = event => event.stopPropagation();
      input.onchange = () => changeHistoryChartWindow(input.dataset.historyChartStart, 'date', input.value);
    });
    $$('[data-chart-position]', shell).forEach(input => {
      input.onchange = async () => {
        if((state.remoteAnalysis||input.dataset.chartScope==='history') && state.simulationAgent.analysisApiVersion<2){input.checked=!input.checked;return showToast('Position 선택에는 새 Agent 업데이트가 필요합니다.',true);}
        const scope=input.dataset.chartScope;
        const selected=$$('[data-chart-position]',shell).filter(el=>el.dataset.chartScope===scope&&el.checked).map(el=>el.dataset.chartPosition);
        if(scope==='history'){
          Object.assign(state.historyFilters,{positions:selected,position:'',workspaceType:'',workspaceKey:'',tool:''});
          await refreshHistory(true);
        }else{
          state.dashboardPositions=selected;
          if(state.remoteAnalysis)await refreshAgentDashboard({actual:false,thresholds:false});else renderCurrentPage();
          scheduleAnalysisSnapshot();
        }
      };
    });
    $$('[data-naming-key="mode"]', shell).forEach(select => {
      select.onchange = () => {
        const input = select.closest('fieldset')?.querySelector('[data-naming-key="tokenIndex"]');
        if (input) input.disabled = select.value !== 'token';
      };
    });
    const namingImport = $('#vq43-naming-import', shell);
    if (namingImport) namingImport.onchange = () => importNamingProfileFile(namingImport);
    $$('.vq43-history-point', shell).forEach(point => {
      point.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); runAction(point); } };
    });
    bindAnalysisDropdowns();
    bindInlineScoreChartControls(shell);
    applyMainDashboardLayout();

    const cutoffInput = $('#vq43-score-cutoff', shell);
    if (cutoffInput) {
      cutoffInput.onchange = () => {
        state.analysisScoreCutoff = clampScore(cutoffInput.value, 0.80);
        cutoffInput.value = state.analysisScoreCutoff.toFixed(2);
      };
    }

    const actualNgExclusionInput = $('#vq43-actual-ng-exclusion-score', shell);
    if (actualNgExclusionInput) {
      const syncActualNgExclusion = () => {
        state.actualNgOtherToolExclusionScore = clampScore(actualNgExclusionInput.value, 0.80);
        actualNgExclusionInput.value = state.actualNgOtherToolExclusionScore.toFixed(2);
        rebuildModel(false); renderAnalysis();
        bindPageControls();
      };
      actualNgExclusionInput.onchange = syncActualNgExclusion;
      actualNgExclusionInput.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') { event.preventDefault(); syncActualNgExclusion(); }
      };
      actualNgExclusionInput.onclick = (event) => event.stopPropagation();
    }

    $$('.vq43-threshold-input', shell).forEach((input) => {
      let timer = null;
      const commit = (restoreFocus = false) => {
        const position = input.dataset.position;
        const tool = input.dataset.tool;
        if (!position || !tool) return;
        const raw = Number(input.value);
        if (!Number.isFinite(raw)) return;
        const value = clampScore(raw, 0.50);
        setThreshold(position, tool, value);
        rebuildModel();
        if (restoreFocus) {
          requestAnimationFrame(() => {
            const next = $(`.vq43-threshold-input[data-position="${CSS.escape(position)}"][data-tool="${CSS.escape(tool)}"]`);
            if (next) {
              next.focus({ preventScroll: true });
              try { next.select(); } catch (_) { /* number inputs may not expose selection APIs */ }
            }
          });
        }
      };
      input.oninput = () => {
        const raw = Number(input.value);
        input.classList.toggle('invalid', input.value !== '' && (!Number.isFinite(raw) || raw < 0.50 || raw > 1.00));
        clearTimeout(timer);
        if (Number.isFinite(raw) && raw >= 0.50 && raw <= 1.00) timer = setTimeout(() => commit(true), 900);
      };
      input.onchange = () => {
        clearTimeout(timer);
        commit(false);
      };
      input.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          clearTimeout(timer);
          commit(false);
        }
      };
      input.onclick = (event) => event.stopPropagation();
    });

    // data-sim-field는 입력 요소뿐 아니라 경로 '선택' 버튼에도 붙어 있습니다.
    // 버튼까지 여기서 onclick을 덮어쓰면 simulation-browse 액션이 사라지므로
    // 실제 편집 가능한 입력 요소에만 값 동기화 핸들러를 연결합니다.
    $$('input[data-sim-field], select[data-sim-field], textarea[data-sim-field]', shell).forEach((input) => {
      const sync = () => syncSimulationField(input);
      const syncWorkspaceEdit = (refresh = false) => {
        sync();
        const field = input.dataset.simField || '';
        const key = input.dataset.simKey || '';
        if (input.dataset.simScope === 'position' && key && (field === 'greenWorkspacePath' || field === 'blueWorkspacePath')) {
          const kind = field.startsWith('blue') ? 'blue' : 'green';
          const current = ensureSimulationForm().positions?.[key];
          if (current) {
            const info = kind === 'blue' ? current.blueWorkspaceInfo : current.greenWorkspaceInfo;
            if (info && workspacePathMatches(info.path, input.value)) return;
            if (kind === 'blue') current.blueWorkspaceInfo = null; else current.greenWorkspaceInfo = null;
            clearWorkspaceInspectStatus(key, kind, false);
            persistSimulationForm();
            if (refresh) refreshWorkspaceInspectionUi(key, kind);
          }
        }
      };
      if (input.type === 'checkbox' || input.tagName === 'SELECT') {
        input.oninput = null;
        input.onchange = sync;
      } else {
        const workspacePath = input.dataset.simField === 'greenWorkspacePath' || input.dataset.simField === 'blueWorkspacePath';
        input.oninput = workspacePath ? () => syncWorkspaceEdit(false) : sync;
        input.onchange = workspacePath ? () => syncWorkspaceEdit(true) : sync;
      }
      input.onclick = (event) => event.stopPropagation();
      input.onkeydown = (event) => event.stopPropagation();
    });
    $$('input[data-sim-active-position]', shell).forEach((input) => {
      input.onchange = () => syncSimulationActiveCheckbox(input);
      input.onclick = (event) => event.stopPropagation();
    });
    $$('input[data-position-alias-key]', shell).forEach(input=>{input.onchange=()=>updatePositionAliases(input.dataset.positionAliasKey,input.value);});
    $$('input[data-position-name-key]', shell).forEach((input) => {
      input.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
      };
      input.onchange = () => renameCustomPosition(input.dataset.positionNameKey || '', input.value);
      ['pointerdown','mousedown','mouseup','click'].forEach(type => input.addEventListener(type, (event) => event.stopPropagation()));
    });
    ['#vq43-new-position-name','#vq43-sim-new-position-name'].forEach((selector) => {
      const input = $(selector, shell);
      if (!input) return;
      ['pointerdown','mousedown','mouseup','click'].forEach(type => input.addEventListener(type, (event) => event.stopPropagation()));
      input.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          if (selector.includes('sim-')) addSimulationPosition(); else addCustomPosition();
        }
      };
    });
    bindSimulationComplexControls();
    bindHistoryControls(shell);
    applySimulationTooltips(shell);
    applySimulationLockDom();
  }

// Shared by recording setup and the original-image dashboard.
const sdkHelpText = {
  ROI:'원본 위에 검사 범위를 그릴 위치·크기와 마스크 사용 여부를 기록합니다. 마스크 모양이나 결함 윤곽은 포함하지 않습니다.',
  Pose:'View의 위치와 방향 등을 나타내는 좌표 변환 행렬입니다. 검사 크기는 Size에서 확인합니다.',
  Size:'검사 View의 가로와 세로 크기입니다(픽셀). 원본 전체 크기와 다를 수 있습니다.',
  RefPose:'이 View의 위치를 정의할 때 기준으로 삼은 좌표 변환입니다.',
  ProcessingError:'View 처리 중 SDK가 보고한 오류 상태입니다. 제품의 OK·NG 판정과 구분하세요.',
  HasMask:'검사 View에 마스크가 있는지 표시합니다. 마스크 데이터는 저장하지 않습니다.',
  Group:'검사 View가 속한 SDK 그룹 이름입니다.',
  InvalidMessage:'SDK가 이 View를 학습에 사용할 수 없다고 판단한 이유입니다.',
  IsLabeled:'이 View에 학습용 라벨이 있는지 표시합니다. 예측 성공 여부와는 별개입니다.',
  Bookmark:'SDK에서 이 View에 지정한 북마크입니다.',
  Memo:'SDK에서 이 View에 작성한 메모입니다.',
  'Marking.Duration':'이 툴의 후처리를 포함한 처리 시간(초)입니다. 전체 체인 실행 시간과 구분하세요.',
  'Marking.DurationProcessOnly':'이 툴의 후처리를 제외한 처리 시간(초)입니다.',
  'Marking.DurationPostProcess':'이 툴의 후처리에 걸린 시간(초)입니다. 전체 처리 시간에 이미 포함됩니다.',
  'Marking.Processed':'SDK가 이 툴의 결과를 처리한 날짜와 시각입니다.',
  'Marking.Added':'SDK에 이 결과가 추가된 날짜와 시각입니다. 미지정 시 기본 날짜가 표시될 수 있습니다.',
  'Marking.ToolName':'이 결과를 생성한 툴의 이름입니다. 동명 툴은 체인 경로로 구분하세요.',
  'Marking.ToolType':'이 결과를 생성한 툴의 SDK 유형입니다.',
  'Marking.HasSets':'이 결과에 SDK 데이터 세트 정보가 있는지 표시합니다.',
  'Marking.HasProduct':'이 결과에 SDK Product 정보가 있는지 표시합니다.',
  Score:'Red가 검사 View마다 반환하는 최대 점수입니다. 검출된 결함이 0개여도 점수가 나올 수 있습니다.',
  FilteredScore:'Red가 필터 처리 결과로 반환하는 View의 최대 점수입니다.',
  Scores:'Red가 View마다 반환한 클래스별 점수입니다. 클래스 간 차이를 확인할 때 선택하세요.',
  FilteredScores:'Red가 필터 처리 결과로 반환하는 클래스별 점수입니다.',
  RegionThresholds:'클래스별로 지정된 결함 검출 임계값입니다. 별도 지정이 없으면 공통 임계값을 사용합니다.',
  Deviation:'Red View의 편차 값입니다. SDK 4.2에서 사용 중단 예정인 항목으로 모델에 따라 제공되지 않을 수 있습니다.',
  Uncertainty:'이 View의 예측 불확실성입니다. −1은 계산하지 않았다는 뜻입니다.',
  HasHeatMap:'이 View에 히트맵이 있는지 표시합니다. 히트맵 이미지는 기록하지 않습니다.',
  ALEncoded:'자동 라벨링을 위해 View가 인코딩되었는지 표시합니다.',
  'Regions.Name':'각 결함 영역에 지정된 이름입니다.',
  'Regions.Color':'각 결함 영역의 표시 색상 코드입니다. 미지정일 수 있습니다.',
  'Regions.Area':'각 결함 영역의 면적입니다. 한 장에 여러 결함이 있으면 검출 순서대로 모두 기록합니다.',
  'Regions.Score':'각 검출 영역의 점수입니다. 결함이 없으면 영역별 점수도 없습니다. View 점수는 검사 점수를 선택하세요.',
  'Regions.Deviation':'각 결함 영역에 대해 SDK가 제공한 편차입니다. View 전체의 편차와 구분하세요.',
  'Regions.Perimeter':'각 결함 영역의 외곽 길이입니다.',
  'Regions.Compactness':'각 결함 영역이 원에 가까운 정도입니다. 원일 때 최댓값 1입니다.',
  'Regions.Coverage':'라벨 영역과 검출 영역을 대조할 때 상대 영역이 이 영역을 덮는 정도입니다.',
  'Regions.Width':'각 결함 영역의 너비입니다. 검사 View의 너비는 Size에서 확인합니다.',
  'Regions.Height':'각 결함 영역의 높이입니다. 검사 View의 높이는 Size에서 확인합니다.',
  'Regions.Center':'각 결함 영역의 무게중심 좌표입니다. 원본 좌표와 다를 수 있습니다.',
  'Regions.Outer':'각 결함 영역의 바깥 윤곽을 따라 나열한 좌표입니다. 로그가 커질 수 있습니다.',
  'Regions.Inners':'각 결함 영역 안쪽 구멍의 윤곽별 좌표 목록입니다. 로그가 커질 수 있습니다.',
  'Regions.IsSelected':'각 결함 영역이 SDK에서 선택된 상태인지 표시합니다.',
  'Regions.Covers':'라벨과 검출 결과를 대조할 때 각 영역이 덮는 상대 영역의 개수입니다.',
  'BestTag.Name':'각 View에서 분류 점수가 가장 높은 태그 이름입니다.',
  'BestTag.Score':'각 View에서 가장 높은 분류 점수입니다. 해당 이름은 View별 분류명에서 확인합니다.',
  'BestTag.Color':'각 View에서 점수가 가장 높은 태그의 표시 색상입니다.',
  'Tags.Name':'SDK가 반환한 분류 후보의 이름 목록입니다. 낮은 점수의 후보는 생략될 수 있습니다.',
  'Tags.Score':'반환된 각 분류 후보의 점수입니다. 분류명 목록과 같은 순서입니다.',
  'Tags.Color':'반환된 각 분류 후보의 표시 색상입니다.',
  Threshold:'모든 분류에 공통으로 적용하는 분류 임계값입니다.',
  TagThresholds:'태그별로 설정한 분류 임계값입니다.',
  Exclusive:'클래스 확률의 합이 1이 되는 상호 배타적 분류 모드인지 표시합니다.',
  OutlierScore:'이 View의 이상치 점수입니다. −1은 계산하지 않았다는 뜻입니다.',
  'Features.Score':'Blue가 검출한 각 특징의 점수입니다. 모델 매칭 점수는 Matches.Score에서 확인합니다.',
  'Features.Name':'검출된 각 특징의 이름입니다.',
  'Features.Id':'검출된 각 특징의 식별자입니다. 매칭에 참여한 특징을 대조할 때 사용합니다.',
  'Features.Position':'검출된 각 특징의 위치 좌표입니다.',
  'Features.Angle':'검출된 각 특징의 각도입니다(라디안). 도 단위로 보려면 180/π를 곱하세요.',
  'Features.Size':'검출된 각 특징의 크기입니다.',
  'Features.IsSelected':'각 특징이 SDK 축 필터에서 선택되었는지 표시합니다.',
  'Features.Covers':'각 특징에 대응하는 라벨 또는 검출 특징이 있는지 표시합니다.',
  'Matches.Score':'각 모델 매칭의 일치 점수입니다(0~1).',
  'Matches.ModelName':'각 매칭에서 찾은 모델 이름입니다.',
  'Matches.Pose':'각 매칭의 위치와 방향 등을 나타내는 좌표 변환입니다.',
  'Matches.Position':'각 모델 매칭의 위치 좌표입니다.',
  'Matches.Orientation':'각 모델 매칭의 방향입니다.',
  'Matches.Scale':'각 모델 매칭의 확대·축소 배율입니다.',
  'Matches.AspectRatio':'각 모델 매칭의 가로세로 비율입니다.',
  'Matches.Shear':'각 모델 매칭의 기울임 변환 값입니다.',
  'Matches.FeatureString':'읽기 모델이 매칭한 특징을 순서대로 연결한 문자열입니다.',
  'Matches.PrettifiedString':'읽기 결과에 공백을 넣어 사람이 읽기 쉽게 만든 문자열입니다.',
  'Matches.Points':'각 모델 매칭에서 반환한 점들의 좌표 목록입니다.',
  'Matches.Features':'각 매칭에 참여한 특징의 식별자 목록입니다.',
  'Matches.IsSelected':'각 매칭이 SDK 축 필터에서 선택되었는지 표시합니다.',
  'Matches.Covers':'각 매칭에 대응하는 라벨 또는 검출 매칭이 있는지 표시합니다. 주로 학습용 정보입니다.',
  OrientedFeatures:'이 View에서 특징의 방향을 사용하는지 표시합니다.',
  ScaledFeatures:'이 View에서 특징의 크기 변화를 사용하는지 표시합니다.',
  AspectRatioFeatures:'특징의 가로세로 비율이 1과 달라도 되는지 표시합니다.',
  ShowFeatureChiclets:'학습 화면에서 특징 ID와 매칭 상태를 정보 상자로 표시하는 설정입니다.',
  ShowRectangularFeatures:'학습 화면에서 특징을 사각형으로 그리는 설정입니다. 꺼져 있으면 타원으로 표시합니다.'
};
function metricHelp(metric,type='') {
  if(metric.startsWith('sdk.')) return sdkHelpText[metric.slice(4)] || '';
  const blue=/^blue/i.test(type), green=/^green/i.test(type);
  const scores=green?'각 View의 최고 분류 점수':blue?'검출된 특징의 점수':type?'검출된 결함 영역의 점수':'툴별 대상 점수(Red 결함, Blue 특징, Green View별 최고 분류)';
  switch(metric) {
    case 'count': {
      const unit=green?'Green 검사 View':blue?'Blue 특징':type?'Red 결함 영역':'툴 종류별 관측값(Red 결함 영역, Blue 특징, Green 검사 View)';
      return '원본 한 장의 모든 Crop에서 '+unit+' 개수를 합산합니다. 같은 위치의 중복 검출도 각각 셉니다.';
    }
    case 'bestTag': return '원본 한 장에서 분류 점수가 가장 높은 태그 이름 하나를 기록합니다.';
    case 'maxArea': return '원본 한 장에서 가장 큰 결함 영역 하나의 면적입니다.';
    case 'representativeScore': return '원본에서 면적이 가장 큰 결함의 점수입니다. 면적이 같으면 Crop·View·영역 순서가 앞선 값을 씁니다.';
    case 'maxScore': return '원본 한 장에서 '+scores+' 중 가장 큰 값 하나입니다.';
    case 'meanScore': return '원본 한 장에서 '+scores+'를 모두 더해 점수 개수로 나눈 값입니다.';
    case 'score': return '원본에 연결된 툴 판정 점수입니다. 별도로 기록한 SDK 검사 점수와 다를 수 있습니다.';
    case 'verdict': return '선택한 툴의 판정입니다. 원본의 최종 판정에는 다른 툴도 영향을 줍니다.';
    case 'reason': return '원본에 연결된 처리 결과의 사유를 표시합니다.';
    default: return '';
  }
}
  const SIMULATION_TOOLTIPS = {
    outputRoot:'Simulation 결과와 CSV를 저장할 로컬 폴더입니다.',
    greenWorkspacePath:'Green Tool이 포함된 VPDL Runtime Workspace 파일입니다.',
    blueWorkspacePath:'Locate Blue Tool이 포함된 VPDL Runtime Workspace 파일입니다.',
    greenImageRoot:'Green 검사에 사용할 원본 이미지 폴더입니다.',
    blueImageRoot:'Blue Crop에 사용할 원본 이미지 폴더입니다.',
    greenStreamName:'Green Tool을 실행할 Workspace Stream입니다.',
    blueStreamName:'Blue Tool을 실행할 Workspace Stream입니다.',
    blueToolName:'Crop 기준점을 찾는 Blue Tool 이름입니다.',
    cellIdCsvPath:'비워두면 전체 이미지를 검사하며, 지정하면 CSV의 Cell ID만 검사합니다.',
    keywordMode:'공통 입력 폴더에서 파일명 키워드로 Position 이미지를 구분합니다.',
    keywordInputRoot:'Keyword 모드가 공통으로 검색할 이미지 루트 폴더입니다.',
    useGpu:'켜면 지정한 NVIDIA GPU로 VPDL Tool을 실행합니다.',
    gpuDevices:'사용할 GPU 장치 번호입니다. 여러 장치는 쉼표로 구분합니다.',
    parallelPositions:'활성 Position마다 독립 Runtime Worker를 준비해 동시에 검사합니다.',
    autoDistributeGpu:'Agent가 감지한 NVIDIA GPU 번호를 Position Worker에 순서대로 균등 배분합니다.',
    maxParallelPositions:'동시에 실행할 Position Worker의 최대 개수입니다. 1~10 범위에서 제한합니다.',
    disableTensorRt:'Green 단독 검사에서 TensorRT를 끕니다. GPU별 최적화 문제를 구분하는 호환 옵션이며 속도·Score가 달라질 수 있습니다. 원본 Workspace는 저장하지 않으며 검사 후 다시 로드해야 합니다.',
    detailedDiagnostics:'단계별 실행 로그를 서버 내부에 저장합니다. 독립 Green 검사는 원본 SDK 생성자를 유지하며 SDK debug 옵션은 강제하지 않습니다. 기존 실행 방식에서는 SDK debug 로그도 켭니다. 로그 경로는 Agent logs의 cognex-sdk-log-locations.txt에서 확인하세요. 경로 정보가 포함되며 변경 후 Runtime File Load가 필요합니다.',
    disableOptimizedGpuMemory:'Green 단독 검사에서 GPU 메모리 선할당을 0으로 명시합니다. Green Standard 메모리 문제를 비교하는 선택 옵션이며 해결을 보장하지 않습니다. Workspace와 드라이버는 변경하지 않습니다. 변경 후 Runtime File Load가 필요합니다.',
    freshRuntime:'Green 단독 검사 시작 때 Runtime을 새로 열어 사전 로드 재사용 영향을 구분합니다. GPU 선택은 유지하며 검사 후 다시 로드해야 합니다.',
    originalProcess:'Green 검사를 독립 프로세스에서 원본 DL_Simulation 방식으로 실행합니다. Runtime File Load는 구성 확인용이며 검사 시 새로 로드합니다. 저장된 Workspace 설정을 그대로 사용하고 TensorRT·메모리 변경 옵션은 적용하지 않습니다. 검사 종료 후 Runtime File Load를 다시 누르세요.',
    jpegQuality:'저장 JPEG 품질입니다. 1~100 범위입니다.',
    printEvery:'이 수만큼 처리할 때마다 상세 결과와 진행률을 Web으로 전송합니다.',
    keepSubfolders:'입력 폴더의 하위 디렉터리 구조를 출력에도 유지합니다.',
    saveAsJpeg:'켜면 Blue Crop 결과를 JPEG(.jpg)로 저장하고 JPEG Quality 값을 적용합니다. 끄면 원본 확장자 기준으로 저장합니다.',
    skipExisting:'켜면 같은 출력 경로에 Crop 파일이 이미 있을 때 Blue Crop을 다시 계산·저장하지 않습니다. 원본 또는 Crop 조건을 바꿨다면 끄고 다시 실행하세요.',
    heatmapImageSave:'Green 단독 검사에서만 NG 원본 위에 HeatMap을 합성해 결과 폴더에 저장합니다. 원본 파일은 변경하지 않습니다.',
    forceJet:'회색 HeatMap을 Jet 컬러맵으로 변환해 표시합니다.',
    heatmapAlpha:'원본 이미지 위 HeatMap의 투명도 비율입니다.',
    heatmapAlphaCut:'이 밝기보다 낮은 HeatMap 픽셀을 투명하게 처리합니다.',
    cropWidth:'Blue 기준점을 중심으로 자를 이미지 너비입니다.',
    cropHeight:'Blue 기준점을 중심으로 자를 이미지 높이입니다.',
    expectedXMin:'정상으로 인정할 p1-p2 X 거리의 최솟값입니다.',
    expectedXMax:'정상으로 인정할 p1-p2 X 거리의 최댓값입니다.',
    maxYDiff:'정상으로 인정할 p1-p2 Y 거리 차이의 최댓값입니다.',
    fallbackShiftX:'Blue 기준점 검출 실패 시 사용할 X 이동값입니다.',
    fallbackShiftY:'Blue 기준점 검출 실패 시 사용할 Y 이동값입니다.',
    previewRoiX:'미리보기 ROI의 시작 X 좌표입니다.',
    previewRoiY:'미리보기 ROI의 시작 Y 좌표입니다.',
    previewRoiW:'미리보기 ROI 너비입니다.',
    previewRoiH:'미리보기 ROI 높이입니다.',
    sampleImagePath:'Fallback Crop과 ROI를 확인할 샘플 이미지입니다.',
    selected:'제거할 Tool 행을 선택합니다.',
    toolName:'Workspace Stream 안의 실제 Green Tool 이름입니다.',
    threshold:'이 점수 기준으로 Tool의 OK/NG를 판정합니다.',
    judgement:'이 Tool이 NG일 때 적용할 최종 판정 이름입니다.',
    priority:'여러 Tool이 NG일 때 우선 적용할 판정 순서입니다.',
    name:'결과 CSV와 화면에 표시할 판정 이름입니다.'
  };

  const CONTROL_TOOLTIP_SELECTOR = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], label.vq43-sim-check, summary, [data-vq-tooltip]';
  const ACTION_TOOLTIP_TEXT = {
    'add-ng-folder':'추가할 NG 이미지 폴더를 선택합니다.',
    'agent-miss-next':'Agent가 조회한 다음 누락 목록을 표시합니다.',
    'agent-miss-prev':'Agent가 조회한 이전 누락 목록을 표시합니다.',
    'choose-ng-csv':'NG 목록을 읽을 CSV 파일을 선택합니다.',
    'choose-ng-folder':'실제 NG 이미지와 검사 결과를 대조할 폴더를 선택합니다.',
    'choose-ng-position':'해당 Position에 사용할 실제 NG 이미지 폴더를 선택합니다.',
    'choose-result':'해당 Position의 분석에 사용할 검사 결과 파일을 선택합니다.',
    'clear-inputs':'현재 분석에 사용 중인 입력을 초기화합니다.',
    'copy-all-images':'전체 분석 결과에 연결된 이미지를 복사합니다.',
    'copy-chart-images':'현재 차트 조건에 해당하는 이미지를 복사합니다.',
    'copy-miss-images':'누락 목록에 해당하는 이미지를 복사합니다.',
    'copy-score-images':'점수 필터에 해당하는 이미지를 복사합니다.',
    'copy-single-image':'현재 선택한 이미지를 복사합니다.',
    'copy-tool-images':'선택한 툴의 NG 조건에 해당하는 이미지를 복사합니다.',
    'dashboard-day':'선택한 날짜의 분석 결과만 표시합니다.',
    'dashboard-all':'날짜 선택을 해제하고 전체 기간의 분석 결과를 표시합니다.',
    'download-all-results':'전체 분석 결과를 파일로 내보냅니다.',
    'download-chart-csv':'차트에 해당하는 결과를 CSV로 내려받습니다.',
    'download-misses':'누락으로 분류한 결과를 파일로 내보냅니다.',
    'download-score-filter':'현재 점수 범위로 걸러낸 결과를 내보냅니다.',
    'download-tool-ng':'선택한 툴의 NG 결과를 내보냅니다.',
    'export-summary-report':'현재 분석의 주요 지표를 보고서로 내보냅니다.',
    'history-cell-ids-apply':'입력한 Cell ID 목록을 이력 검색 조건에 적용합니다.',
    'history-cell-ids-clear':'Cell ID 조건을 해제하고 이력을 다시 조회합니다. 저장 이력은 유지됩니다.',
    'history-cell-ids-open':'여러 Cell ID를 한 번에 검색할 목록을 편집합니다.',
    'history-chart-latest':'이력 차트를 가장 최근 기간으로 이동합니다.',
    'history-chart-next':'이력 차트에서 다음 기간을 표시합니다.',
    'history-chart-prev':'이력 차트에서 이전 기간을 표시합니다.',
    'history-day':'선택한 날짜의 검사 이력을 조회합니다.',
    'history-delete-all':'확인 문구를 입력하면 검색 범위와 관계없이 전체 검사 이력을 삭제합니다.',
    'history-import-file':'검사 결과 파일을 이력 DB로 가져옵니다.',
    'history-open':'저장한 검사 이력을 조회할 화면으로 이동합니다.',
    'history-open-image':'이력에 기록된 경로에서 검사 이미지를 엽니다.',
    'history-page':'현재 조회 조건을 유지하고 지정한 이력 페이지로 이동합니다.',
    'history-refresh':'현재 검색 조건으로 이력을 다시 읽습니다.',
    'maintenance-clean':'미리 본 정리 계획에 따라 대상 파일을 삭제합니다. 완료 후 건너뛴 파일도 확인하세요.',
    'maintenance-preview':'파일을 삭제하기 전에 정리 대상 수와 확보 가능한 용량을 계산합니다.',
    'maintenance-save':'로그 보관 및 정리 설정을 저장합니다.',
    'miss-tab':'선택한 구분에 해당하는 누락 목록을 표시합니다.',
    'modal-crop-image':'원본에서 잘라낸 검사 이미지를 표시합니다.',
    'modal-original-image':'잘라내기 전 원본 이미지를 표시합니다.',
    'modal-overlay-image':'검사 결과가 표시된 이미지를 엽니다.',
    'naming-profile-export':'파일명 해석 규칙을 다른 환경에서 불러올 수 있도록 내보냅니다.',
    'naming-profile-import':'파일에서 파일명 해석 규칙을 가져옵니다.',
    'naming-profile-load':'저장해 둔 파일명 해석 규칙을 불러옵니다.',
    'naming-profile-preview':'예시 파일명이 현재 규칙으로 어떻게 분리되는지 확인합니다.',
    'naming-profile-save':'현재 파일명 해석 규칙을 저장합니다.',
    'notifications-open':'최근 알림과 처리 메시지를 확인합니다.',
    'open-chart-modal':'점수 분포 차트를 확대해 확인합니다.',
    'open-miss':'누락된 검사 결과를 확인할 화면을 엽니다.',
    'open-settings':'Position과 파일명 규칙 등 프로그램 설정을 엽니다.',
    'position-remove':'해당 Position을 설정 목록에서 제거합니다.',
    'remove-ng-position':'이 Position의 NG 입력을 분석 대상에서 제외합니다.',
    'remove-ng-source':'선택한 NG 입력을 현재 분석에서 제외합니다.',
    'remove-result':'해당 Position의 결과 입력을 현재 분석에서 제외합니다.',
    'reset-thresholds':'분석용 임계값 조정을 초기화합니다.',
    'save-dashboard-history':'현재 분석 결과를 검사 이력 DB에 저장합니다.',
    'simulation-add-position':'검사 대상 위치를 추가합니다.',
    'simulation-agent-download':'이 PC에서 검사 요청을 처리할 Local Agent 설치 파일을 내려받습니다.',
    'simulation-agent-launch':'이 PC에 등록된 Local Agent 실행을 요청합니다.',
    'simulation-agent-stop':'확인 후 이 PC의 Local Agent를 종료합니다. 설치 파일과 실행 등록은 유지됩니다.',
    'simulation-fallback-preview':'Blue 검출 실패 시 사용할 대체 Crop 위치를 샘플로 확인합니다.',
    'simulation-fallback-sample':'대체 Crop 위치를 확인할 샘플 이미지를 선택합니다.',
    'simulation-fallback-sync':'대체 Crop 설정 행을 현재 검사 위치 구성에 맞춥니다.',
    'simulation-judgement-add':'툴의 NG 결과에 연결할 판정 이름을 추가합니다.',
    'simulation-judgement-down':'이 판정의 우선순위를 한 단계 내립니다.',
    'simulation-judgement-remove':'선택한 판정 항목을 설정에서 제거합니다.',
    'simulation-judgement-up':'이 판정의 우선순위를 한 단계 올립니다.',
    'simulation-log-clear':'화면에 쌓인 실행 메시지를 비웁니다. 저장된 검사 이력은 유지됩니다.',
    'simulation-mode':'검사 방식에 맞는 입력과 실행 설정으로 전환합니다.',
    'simulation-offline-download':'오프라인에서 사용할 패키지를 내려받습니다.',
    'simulation-open-page':'시뮬레이션 설정과 실행 상태를 확인합니다.',
    'simulation-remove-position':'해당 위치를 이번 시뮬레이션 구성에서 제거합니다.',
    'simulation-restore-defaults':'저장한 기본 설정을 불러옵니다. 저장한 값이 없으면 초기 설정을 사용합니다.',
    'simulation-save-defaults':'현재 구성을 이 브라우저에서 다시 불러올 기본 설정으로 저장합니다.',
    'simulation-stop':'진행 중인 시뮬레이션에 중단을 요청합니다. 종료 상태를 확인하세요.',
    'simulation-tool-add':'Green 검사에 사용할 툴 이름과 판정 조건을 추가합니다.',
    'simulation-tool-reset':'Green 툴 목록을 기본 구성으로 교체합니다.',
    'simulation-vpdl-select':'설치된 Cognex 버전에 맞춰 선택한 VPDL Worker로 전환합니다.',
    'theme-toggle':'밝은 화면과 어두운 화면을 전환합니다.',
    'view-tool-images':'선택한 툴에 해당하는 검사 이미지를 봅니다.',
    'close-modal':'이미지 뷰어를 닫습니다.',
    'close-chart-modal':'확대 Score 그래프를 닫습니다.',
    'chart-modal-reset':'Score 그래프의 확대 및 이동을 초기화합니다.',
    'modal-reset':'이미지 확대 및 이동을 초기화합니다.',
    'modal-prev':'목록에 있는 이전 이미지를 표시합니다.',
    'modal-next':'목록에 있는 다음 이미지를 표시합니다.',
    'modal-move-delet':'현재 이미지를 제외 폴더로 이동합니다.',
    'simulation-preview-close':'Crop 미리보기를 닫습니다.',
    'position-add':'입력한 이름과 별칭을 Position 목록에 추가합니다.',
    'save-csv-history':'현재 분석 결과를 SQLite 검사 이력에 저장합니다.',
    'history-cell-ids-cancel':'편집한 Cell ID 검색 조건을 적용하지 않고 닫습니다.'
  };

  const CLASS_SETTINGS_TOOLTIP_TEXT = {
    'Name':'분류에 표시할 클래스 이름을 입력합니다.',
    'Hotkey':'이 클래스를 선택할 단축키를 입력합니다.',
    'Multi Label Key':'한 이미지에 여러 라벨을 지정할 때 사용할 단축키입니다.',
    'Delete':'이 클래스 설정 행을 삭제합니다.'
  };

  function controlTooltipLabel(element) {
    const label = Array.from(element.labels || [], item => {
      const copy = item.cloneNode(true);
      copy.querySelectorAll('input, select, textarea, button').forEach(control => control.remove());
      return copy.textContent;
    }).join(' ');
    const ownText = element.matches('input, select, textarea') ? '' : element.textContent;
    let name = element.getAttribute('aria-label') || label.trim() || element.placeholder || ownText;
    if (!String(name || '').trim() && element.closest('.vq-class-settings')) {
      const heading = element.previousElementSibling;
      if (heading?.tagName === 'P') name = CLASS_SETTINGS_TOOLTIP_TEXT[heading.textContent.trim()];
      if (!name && element.matches('button') && element.querySelector('svg.lucide-x')) name = '클래스 설정을 닫습니다.';
    }
    if (!String(name || '').trim() && element.matches('button')) {
      if (element.querySelector('svg.lucide-chevron-left')) name = '이전 이미지';
      if (element.querySelector('svg.lucide-chevron-right')) name = '다음 이미지';
      // Icon-only close buttons of classification dialogs (for example Input Cell ID) name their dialog.
      if (!name && element.querySelector('svg.lucide-x')) {
        const title = element.parentElement?.closest('div')?.parentElement?.querySelector('h2')?.textContent?.trim();
        name = title ? `${title} 창을 닫습니다.` : '창을 닫습니다.';
      }
    }
    return String(name || '').replace(/\s+/g, ' ').trim();
  }

  const controlHelp = {
    '[data-rl-roi]':'한 번에 모든 툴의 검사 영역 기록을 선택합니다. 다음 검사부터 원본 위에 영역을 표시할 수 있습니다.',
    '[data-rl-clear]':'이 Workspace와 Stream의 기록 항목 선택을 지웁니다. 이전 검사 결과는 유지됩니다.',
    '[data-rl-run]':'조회할 저장 이력의 실행 ID를 입력하세요.',
    '[data-rl-fetch]':'입력한 실행 ID로 저장된 원본별 로그를 조회합니다.',
    '[data-rl-next]':'같은 실행에서 다음 원본 로그를 최대 100건 읽습니다.',
    '[data-roi-load]':'최근 검사에서 기록한 View 위치와 크기를 불러옵니다.',
    '[data-roi-prev]':'이전 검사 행의 영역을 확인합니다.',
    '[data-roi-next]':'다음 검사 행의 영역을 확인합니다.',
    '.roi-controls input':'1부터 시작하는 검사 행 번호를 입력합니다.',
    '.roi-controls select':'원본 위에 검사 범위를 표시할 툴을 선택합니다.',
    '.ob-board [data-source]':'최근 시뮬레이션, 저장 이력 또는 현재 Web 입력 중 분석할 출처를 고릅니다.',
    '.ob-board select[data-run]':'선택한 출처에서 확인할 검사 실행을 고릅니다.',
    '.ob-board [data-pos]':'선택한 검사 위치의 원본만 조회합니다.',
    '.ob-board [data-verdict]':'원본의 최종 판정으로 거릅니다. 선택한 툴만의 판정과 구분하세요.',
    '.ob-controls input':'원본 경로의 일부를 입력하고 Enter를 눌러 검색합니다.',
    '.ob-board [data-reload]':'현재 조건으로 결과를 다시 읽습니다. 검사를 다시 실행하지 않습니다.',
    '.ob-board [data-step]':'조회 결과를 원본 100장씩 이동합니다. 툴 분포도 해당 페이지 기준으로 바뀝니다.',
    '.ob-fields summary':'이미 기록된 값 중 화면에 표시할 항목을 고릅니다. 첫 항목의 단일값으로 분포를 그립니다.',
    '.ob-board [data-first]':'이 항목을 선택해 분포 기준으로 사용합니다. 배열은 원본 상세에서 확인하세요.',
    '.ob-board [data-reset]':'현재 툴의 표시 항목을 추천 구성으로 되돌립니다. 기록 설정은 유지됩니다.',
    '.ob-board [data-ids]':'이 구간에 속하는 원본만 아래 목록에 표시합니다.',
    '.ob-board [data-all]':'막대 선택을 해제하고 현재 페이지의 원본 목록을 복원합니다.',
    '.ob-preview button':'현재 경로에서 원본을 엽니다. 기록된 검사 영역이 있으면 함께 그립니다.',
    '.ob-analysis summary':'판정 기준을 가상으로 바꾸거나 정답·다른 실행과 대조합니다. 저장된 판정은 유지됩니다.',
    '.ob-cut':'선택 툴의 기존 NG 중 이 점수 이상만 NG로 유지해 봅니다. 이미지 재검사는 하지 않습니다.',
    '.ob-truth':'헤더 없는 UTF-8 파일에 한 줄씩 원본 전체 경로와 OK 또는 NG를 쉼표로 구분하세요.',
    '.ob-baseline select':'동일한 원본 경로로 대조할 저장 이력을 선택합니다.',
    '.ob-baseline button':'저장 실행과 경로 기준으로 비교합니다. 파일 내용이 같은지는 확인하지 않습니다.'
  };
  const historyFilterHelp = {
    fromDate:'조회할 검사 기간의 시작 날짜입니다.',
    toDate:'조회할 검사 기간의 마지막 날짜입니다.',
    position:'선택한 검사 위치의 결과로 범위를 좁힙니다.',
    tool:'이력에서 대조할 검사 툴을 선택합니다.',
    workspaceType:'검사 방식에 따라 이력 범위를 좁힙니다.',
    workspaceKey:'검사에 사용한 Workspace로 결과를 구분합니다.',
    toolResult:'개별 툴 판정으로 이력을 거릅니다. 위치 전체 판정과 다를 수 있습니다.',
    totalResult:'Position 단위의 종합 판정으로 이력을 거릅니다.'
  };
  function contextualHelp(element, field) {
    if(element.dataset.historyField) return historyFilterHelp[element.dataset.historyField];
    if(state.simulationMode==='vpdl') {
      if(field==='greenWorkspacePath') return '실행할 전체 체인이 들어 있는 VPDL Runtime Workspace 파일입니다.';
      if(field==='greenImageRoot') return 'VPDL 체인에 입력할 원본 이미지 폴더입니다.';
      if(field==='greenStreamName') return '지정된 Stream의 연결된 모든 분기를 실행합니다. 체크박스는 기록 항목만 바꿉니다.';
      if(element.dataset.vqAction==='simulation-start') return '로드한 체인 전체를 실행하고 선택한 결과를 원본 한 장당 한 행으로 기록합니다.';
    }
    if(element.closest('.ob-board,.roi-controls,.vq-rl') || element.hasAttribute('data-rl-fetch') || element.hasAttribute('data-rl-run') || element.hasAttribute('data-rl-next')) {
      for(const [selector,help] of Object.entries(controlHelp)) if(element.matches(selector)) return help;
    }
    return '';
  }

  let activeTooltipControl;
  function dismissDetachedTooltip() {
    if(activeTooltipControl && !activeTooltipControl.isConnected) hideSimulationTooltip();
  }
  function applySimulationTooltips(root = document) {
    const controls = $$(CONTROL_TOOLTIP_SELECTOR, root);
    if (root.matches?.(CONTROL_TOOLTIP_SELECTOR)) controls.unshift(root);
    const originalGreen = state.page === 'simulation' && state.simulationMode === 'green' && ensureSimulationForm().green.originalProcess;
    controls.forEach((element) => {
      const input = element.matches('label.vq43-sim-check') ? element.querySelector('input') : element;
      const field = input?.dataset.simFallbackField || input?.dataset.simToolField || input?.dataset.simJudgementField || input?.dataset.simField;
      const action = element.dataset.vqAction;
      const noticeAction = element.dataset.vqNotificationAction;
      const actionText = action === 'simulation-runtime-load' ? (originalGreen ? '선택한 Workspace 구성을 확인합니다. 검사는 독립 프로세스에서 새 Runtime으로 실행합니다.' : '선택한 Workspace를 VPDL Runtime에 실제로 로드해 Simulation 시작 시 재사용합니다.')
        : action === 'simulation-start' ? (originalGreen ? '독립 Green 프로세스에서 Runtime 생성·Workspace 로드 후 검사를 시작합니다.' : '사전 로드된 Runtime으로 즉시 Simulation을 시작합니다.')
        : action === 'simulation-tool-remove' ? '선택 열에 체크된 Tool 행을 설정에서 삭제합니다.'
        : action === 'simulation-browse' ? 'Windows 파일 또는 폴더 선택 창을 엽니다.'
        : noticeAction === 'close' ? '알림 목록을 닫습니다.'
        : noticeAction === 'clear' ? '알림 목록의 모든 기록을 지웁니다.'
        : ACTION_TOOLTIP_TEXT[action] || '';
      const card = element.matches('input') ? element.closest('label[data-vq-tooltip]') : null;
      const text = element.dataset.vqTooltip || card?.dataset.vqTooltip || input?.dataset.vqTooltip || contextualHelp(element,field) || SIMULATION_TOOLTIPS[field] || actionText;
      if (!text) {
        if (element.title?.trim() || element.matches('summary')) return;
        const label = controlTooltipLabel(element);
        if (/[\p{L}\p{N}]/u.test(label)) element.title = label;
        return;
      }
      if (element.title && !element.dataset.vqTooltip) {
        // Preserve contextual paths, statistics and disabled reasons.
        if(!element.hasAttribute('aria-description')) element.setAttribute('aria-description',text);
        return;
      }
      element.dataset.vqTooltip = text;
      if (!element.hasAttribute('aria-description')) element.setAttribute('aria-description',text);
      if (element.dataset.vqTooltipBound === '1') return;
      element.dataset.vqTooltipBound = '1';
      if (element.title===text) element.removeAttribute('title');
      if (!card) {
        element.addEventListener('pointerenter', () => showSimulationTooltip(element));
        element.addEventListener('pointerleave', event => {
          if(activeTooltipControl!==element) return;
          const parent=element.parentElement?.closest('label[data-vq-tooltip]');
          if(parent && parent.contains(event.relatedTarget)) showSimulationTooltip(parent);
          else hideSimulationTooltip();
        });
      }
      element.addEventListener('focus', () => showSimulationTooltip(card || element));
      element.addEventListener('blur', () => {
        if(activeTooltipControl===(card || element)) hideSimulationTooltip();
      });
    });
  }

  function showSimulationTooltip(element) {
    const tooltip = $('#vq43-param-tooltip');
    const text = element?.dataset?.vqTooltip;
    if (!tooltip || !text) return;
    activeTooltipControl = element;
    if (tooltip.textContent !== text) tooltip.textContent = text;
    tooltip.classList.add('show');
    const rect = element.getBoundingClientRect();
    const maxLeft = Math.max(12, window.innerWidth - tooltip.offsetWidth - 12);
    tooltip.style.left = `${Math.max(12, Math.min(maxLeft, rect.left))}px`;
    const above = rect.top - tooltip.offsetHeight - 9;
    tooltip.style.top = `${above >= 8 ? above : Math.min(window.innerHeight - tooltip.offsetHeight - 8, rect.bottom + 9)}px`;
  }

  function repositionSimulationTooltip() {
    const element=activeTooltipControl;
    if (!element) return;
    const rect=element.getBoundingClientRect();
    if (!element.isConnected || rect.bottom<=0 || rect.top>=window.innerHeight ||
        rect.right<=0 || rect.left>=window.innerWidth ||
        !element.matches(':hover, :focus-within')) {
      hideSimulationTooltip();
      return;
    }
    showSimulationTooltip(element);
  }

  function hideSimulationTooltip() {
    activeTooltipControl = null;
    $('#vq43-param-tooltip')?.classList.remove('show');
  }

  function handleDelegatedClick(event) {
    const hostLoadControl = event.target.closest?.('.vq43-actions button, .vq43-actions label');
    if (hostLoadControl) {
      const label = (hostLoadControl.textContent || '').replace(/\s+/g, ' ').trim();
      if (/^(Input Cell ID|Load Folder|Load Files)/i.test(label)) setPage('classification');
    }

    // body[data-vq-page]는 현재 화면을 CSS에 알리는 상태값이다. 이를 navigation으로
    // 오인하면 Simulation 내부의 모든 click이 setPage()를 호출해 전체 DOM을 교체한다.
    const pageButton = event.target.closest?.('.vq43-nav-item[data-vq-page]');
    if (pageButton) {
      event.preventDefault();
      setPage(pageButton.dataset.vqPage);
      return;
    }
    const actionTarget = event.target.closest?.('[data-vq-action]');
    if (!actionTarget) return;
    event.preventDefault();
    runAction(actionTarget);
  }

  function handleDelegatedChange(event) {
    if (event.target.id === 'vq43-analysis-tool') state.analysisTool = event.target.value;
    else if (event.target.id === 'vq43-analysis-scope') state.analysisScope = event.target.value;
    else if (event.target.id === 'vq43-analysis-position') state.analysisPosition = event.target.value;
    else return;
    renderAnalysis();
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB open failed.'));
      request.onblocked = () => reject(new Error('IndexedDB가 다른 탭에서 사용 중입니다.'));
    });
  }

  function requestPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed.'));
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted.'));
    });
  }

  async function saveHandle(key, handle) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ key, handle, name: handle?.name || '', updatedAt: Date.now() });
      await transactionDone(tx);
    } finally { db.close(); }
  }

  async function loadHandleByKey(key) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const value = await requestPromise(tx.objectStore(STORE_NAME).get(key));
      await transactionDone(tx);
      return value?.handle || null;
    } finally { db.close(); }
  }

  async function deleteHandle(key) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      await transactionDone(tx);
    } finally { db.close(); }
  }

  async function clearHandles() {
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      await transactionDone(tx);
    } finally { db.close(); }
  }

  async function loadHandles() {
    const db = await openDatabase();
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const values = await requestPromise(tx.objectStore(STORE_NAME).getAll());
      await transactionDone(tx);
      return values || [];
    } finally { db.close(); }
  }

  async function hasPermission(handle) {
    if (!handle?.queryPermission) return true;
    return (await handle.queryPermission({ mode: 'read' })) === 'granted';
  }

  const ANALYSIS_SNAPSHOT_KEY = 'analysis-snapshot-v1';
  let snapshotReady = false, snapshotTimer = null, snapshotWrites = Promise.resolve();
  function scheduleAnalysisSnapshot() {
    if (!snapshotReady || state.simulationLiveActive) return;
    clearTimeout(snapshotTimer);
    snapshotTimer = setTimeout(async () => { if (state.simulationLiveActive) return; try { await saveAnalysisSnapshot(); } catch (error) { showToast('분석 정보 보관 실패: ' + error.message, true); } }, 500);
  }
  function saveAnalysisSnapshot() {
    clearTimeout(snapshotTimer);
    const remote=state.remoteAnalysis;
    const reference=remote ? {analysisId:remote.analysisId,runId:remote.runId,inputs:remote.inputs,filePaths:remote.filePaths,excludedPositions:remote.excludedPositions,saved:!!remote.saved,live:!!remote.live} : null;
    const data = structuredClone({ remoteAnalysis:reference,pendingResultImport:state.pendingResultImport||null,resultInputs:state.resultInputs, ngImages:state.ngImages,
      ngRootName:state.ngRootName, ngFolderNames:state.ngFolderNames, ngWarnings:state.ngWarnings, ngSources:state.ngSources,
      thresholds:state.thresholds, dashboardDate:state.dashboardDate, dashboardPositions:state.dashboardPositions, page:state.page });
    const write = snapshotWrites.catch(()=>{}).then(()=>saveHandle(ANALYSIS_SNAPSHOT_KEY, data));
    snapshotWrites = write;
    return write;
  }

  async function restoreInputs() {
    try {
      const handles = await loadHandles();
      const snapshot = handles.find(item=>item.key===ANALYSIS_SNAPSHOT_KEY)?.handle;
      if (snapshot?.resultInputs && Array.isArray(snapshot.ngImages)) {
        Object.assign(state, snapshot);
        await refreshNgSourceList(handles);
        state.simulationLiveActive = false;
        if(state.remoteAnalysis){state.remoteAnalysis.needsRestore=true;if(state.remoteAnalysis.live)state.simulationLiveRunId=state.remoteAnalysis.runId;}
        return;
      }
      for (const position of positionNames()) {
        const saved = handles.find((item) => item.key === `${RESULT_PREFIX}${position}`);
        if (saved?.handle) {
          if (!(await hasPermission(saved.handle))) state.restoreWarnings.push(`${position}: 저장된 결과 파일 권한이 해제되어 다시 선택해야 합니다.`);
          else {
            try {
              const handles=Array.isArray(saved.handle)?saved.handle:[saved.handle];
              const parsed={position,fileName:'',fileSize:0,rows:[],warnings:[],handles,updatedAt:Date.now()};
              const names=[];
              for(const handle of handles){
                if(!(await hasPermission(handle)))throw new Error('저장된 결과 파일을 다시 선택하세요.');
                const file=await handle.getFile(),part=await parsePositionFile(file,position,handle);
                names.push(file.name);parsed.fileSize+=file.size;for(const row of part.rows)parsed.rows.push(row);parsed.warnings.push(...part.warnings);
              }
              parsed.fileName=names.join(', ');state.resultInputs[position]=parsed;
            } catch (error) { state.restoreWarnings.push(`${position}: ${error.message || '복원 실패'}`); }
          }
        }
      }

      try { await refreshActualNgFolders(false, false); }
      catch (error) { state.restoreWarnings.push(error.message || '실제 NG 폴더를 다시 선택하세요.'); }

    } catch (error) {
      console.error(error);
    } finally {
      snapshotReady = true;
      state.initialized = true;
      rebuildModel();
      setPage(state.page);
    }
  }

  function parseCsv(text) {
    const rows = [];
    let row = [], cell = '', quoted = false, closed = false;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i], next = text[i + 1];
      if (char === '"') {
        if (quoted && next === '"') { cell += '"'; i += 1; }
        else if (quoted) { quoted = false; closed = true; }
        else {
          if (closed || cell.length) throw new Error('CSV 따옴표 형식이 잘못되었습니다.');
          quoted = true;
        }
      } else if (!quoted && char === ',') {
        row.push(cell); cell = ''; closed = false;
      } else if (!quoted && (char === '\n' || char === '\r')) {
        if (char === '\r' && next === '\n') i += 1;
        row.push(cell); cell = ''; closed = false;
        if (row.some((item) => String(item).trim())) rows.push(row);
        row = [];
      } else {
        if (closed) throw new Error('CSV 닫는 따옴표 뒤의 문자가 잘못되었습니다.');
        cell += char;
      }
    }
    if (quoted) throw new Error('CSV 따옴표가 닫히지 않았습니다.');
    row.push(cell);
    if (row.some((item) => String(item).trim())) rows.push(row);
    return rows;
  }

  function columnIndex(letters) {
    let value = 0;
    for (const char of letters.toUpperCase()) value = value * 26 + char.charCodeAt(0) - 64;
    return value - 1;
  }

  async function parseXlsx(file) {
    if (!window.JSZip) throw new Error('XLSX 모듈을 불러오지 못했습니다.');
    const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
    const workbookText = await zip.file('xl/workbook.xml')?.async('text');
    const relsText = await zip.file('xl/_rels/workbook.xml.rels')?.async('text');
    if (!workbookText || !relsText) throw new Error('XLSX workbook 정보를 읽을 수 없습니다.');
    const parser = new DOMParser();
    const workbookDoc = parser.parseFromString(workbookText, 'application/xml');
    const relsDoc = parser.parseFromString(relsText, 'application/xml');
    const firstSheet = workbookDoc.querySelector('sheet');
    const relId = firstSheet?.getAttribute('r:id') || firstSheet?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const relationship = Array.from(relsDoc.querySelectorAll('Relationship')).find((node) => node.getAttribute('Id') === relId);
    const target = relationship?.getAttribute('Target');
    if (!target) throw new Error('XLSX 첫 시트 경로를 찾지 못했습니다.');
    const shared = [];
    const sharedText = await zip.file('xl/sharedStrings.xml')?.async('text');
    if (sharedText) {
      const sharedDoc = parser.parseFromString(sharedText, 'application/xml');
      Array.from(sharedDoc.querySelectorAll('si')).forEach((node) => shared.push(Array.from(node.querySelectorAll('t')).map((part) => part.textContent || '').join('')));
    }
    let sheetPath = target.replace(/^\//, '');
    if (!sheetPath.startsWith('xl/')) sheetPath = `xl/${sheetPath.replace(/^\.\//, '')}`;
    const sheetText = await zip.file(sheetPath)?.async('text');
    if (!sheetText) throw new Error('XLSX 첫 시트를 읽지 못했습니다.');
    const sheetDoc = parser.parseFromString(sheetText, 'application/xml');
    const rows = [];
    Array.from(sheetDoc.querySelectorAll('sheetData > row')).forEach((rowNode) => {
      const output = [];
      Array.from(rowNode.children).filter((node) => node.localName === 'c').forEach((cellNode) => {
        const reference = cellNode.getAttribute('r') || 'A1';
        const letters = reference.match(/[A-Z]+/i)?.[0] || 'A';
        const index = columnIndex(letters);
        const type = cellNode.getAttribute('t') || '';
        const valueNode = Array.from(cellNode.children).find((node) => node.localName === 'v');
        const inlineNode = Array.from(cellNode.querySelectorAll('is t')).map((node) => node.textContent || '').join('');
        const raw = valueNode?.textContent ?? inlineNode;
        let value = raw;
        if (type === 's') value = shared[Number(raw)] ?? '';
        else if (type === 'b') value = raw === '1';
        else if (!['inlineStr', 'str'].includes(type) && raw !== '' && Number.isFinite(Number(raw))) value = Number(raw);
        while (output.length <= index) output.push('');
        output[index] = value;
      });
      if (output.some((item) => String(item ?? '').trim())) rows.push(output);
    });
    return rows;
  }

  async function parseTableFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (ext === 'xlsx') return parseXlsx(file);
    if (ext === 'csv') {
      const buffer = await file.arrayBuffer();
      let text = new TextDecoder('utf-8').decode(buffer);
      if (text.includes('\uFFFD')) {
        try { text = new TextDecoder('euc-kr').decode(buffer); } catch (_) { /* keep UTF-8 */ }
      }
      return parseCsv(text.replace(/^\uFEFF/, ''));
    }
    throw new Error('CSV 또는 XLSX 파일만 지원합니다.');
  }

  function csvFullPathValue(value) {
    const path = String(value ?? '').trim().replace(/^"|"$/g, '');
    // 드라이브 경로와 UNC만 FullPath로 인정한다. 일반적인 "Path" 열의 짧은 값은 오인하지 않는다.
    return /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path) ? path : '';
  }

  function findFullPathColumn(keys) {
    // The explicit inspection path wins even when a preview/image column appears first.
    for(const key of ['fullpath','sourceimagepath','sourcefilepath','filepath','imagepath']){
      const index=keys.indexOf(key);if(index>=0)return index;
    }
    return -1;
  }

  function findProcessedPathColumn(keys) {
    const aliases = new Set(['processedpath','greeninputpath','bluecroppath','croppath']);
    return keys.findIndex((key) => aliases.has(key));
  }

  async function parsePositionFile(file, selectedPosition, handle) {
    const table = await parseTableFile(file);
    const headerRow = table.findIndex((row) => row.some((value) => normalizeHeaderKey(value) === 'cellid') && row.some((value) => normalizeHeaderKey(value) === 'total_result'));
    if (headerRow < 0) throw new Error('Cell ID와 Total_result 열을 찾지 못했습니다.');
    const headers = table[headerRow].map(normalizeHeader);
    const keys = headers.map(normalizeHeaderKey);
    if (new Set(keys).size !== keys.length) throw new Error('CSV/XLSX 열 이름이 중복되었습니다.');
    const cellIndex = keys.indexOf('cellid');
    const positionIndex = keys.indexOf('position');
    const totalIndex = keys.indexOf('total_result');
    const fullPathIndex = findFullPathColumn(keys);
    const processedPathIndex = findProcessedPathColumn(keys);
    const timestampIndex = keys.findIndex(key => ['capturetimestamp','capture_timestamp','datetime','timestamp'].includes(key));
    const dateIndex = keys.findIndex(key => ['date','capturedate','capture_date'].includes(key));
    const timeIndex = keys.findIndex(key => ['time','capturetime','capture_time'].includes(key));
    const resultColumns = [];
    const scoreMap = new Map();
    const overlayMap = new Map();
    const neurocleCsv = keys.includes('neuroclerawjson');
    headers.forEach((header, index) => {
      const resultMatch = header.match(/^(.*?)_result$/i);
      if (resultMatch && normalizeHeaderKey(header) !== 'total_result') resultColumns.push({ tool: resultMatch[1].trim(), index });
      const scoreMatch = header.match(/^(.*?)_score$/i);
      if (scoreMatch) scoreMap.set(scoreMatch[1].trim().toLowerCase(), index);
      const overlayMatch = header.match(/^(.*?)_overlaypath$/i);
      if (overlayMatch) overlayMap.set(overlayMatch[1].trim().toLowerCase(), index);
    });
    const warnings = [];
    if (!resultColumns.length) warnings.push('Tool별 *_result 열이 없습니다.');
    let invalidCell = 0, mismatch = 0;
    const rows = [];
    table.slice(headerRow + 1).forEach((row, offset) => {
      if (!row.some((value) => String(value ?? '').trim())) return;
      if (/\.csv$/i.test(file.name) && row.length !== headers.length) throw new Error(`CSV ${headerRow + offset + 2}행의 열 수가 일치하지 않습니다.`);
      const cellId = extractCellId(row[cellIndex]);
      if (!cellId) { invalidCell += 1; return; }
      const inFilePosition = positionIndex >= 0 ? normalizePosition(row[positionIndex]) : null;
      if (inFilePosition && inFilePosition !== selectedPosition) mismatch += 1;
      const tools = {};
      resultColumns.forEach((column) => {
        const toolKey = column.tool.toLowerCase();
        const score = parseCsvScore(row[scoreMap.get(toolKey)]);
        const overlayPath = csvFullPathValue(row[overlayMap.get(toolKey)]);
        if (neurocleCsv && !String(row[column.index] ?? '').trim() && score === null && !overlayPath) return;
        tools[column.tool] = { tool: column.tool, result: normalizeResult(row[column.index]), score, ...(overlayPath ? { overlayPath } : {}) };
      });
      const dateValue = dateIndex >= 0 ? String(row[dateIndex] || '').trim() : '';
      const timeValue = timeIndex >= 0 ? String(row[timeIndex] || '').trim() : '';
      const captureTimestamp = strictCaptureTimestamp(timestampIndex >= 0 ? row[timestampIndex] : '') ||
        (fullPathIndex >= 0 && csvFullPathValue(row[fullPathIndex]) && !(keys.includes('inspectiondate') || /^\d{4}-\d{2}-\d{2}$/.test(dateValue)) ? '' :
          strictCaptureTimestamp(dateValue && timeValue ? dateValue + (dateValue.includes('-') ? 'T' : '_') + timeValue : dateValue));
      const metadata = {};
      for (const [field, column] of Object.entries({ workspaceType:'workspacetype', workspaceName:'workspacename', workspaceKey:'workspacekey' })) {
        const index = keys.indexOf(column);
        metadata[field] = index >= 0 ? String(row[index] ?? '') : '';
      }
      rows.push({ ...metadata, captureTimestamp, sourceFileName: file.name, sourceRowNumber: headerRow + offset + 2, fullPath: fullPathIndex >= 0 ? csvFullPathValue(row[fullPathIndex]) : '', processedPath: processedPathIndex >= 0 ? csvFullPathValue(row[processedPathIndex]) : '', cellId, position: selectedPosition, totalResult: normalizeResult(row[totalIndex]), tools });
    });
    if (invalidCell) warnings.push(`Cell ID 추출 실패 ${numberText(invalidCell)}행 제외`);
    if (mismatch) warnings.push(`Position 불일치 ${numberText(mismatch)}행을 ${selectedPosition}으로 처리`);
    if (!rows.length) warnings.push('분석 가능한 데이터가 없습니다.');
    return { position: selectedPosition, fileName: file.name, fileSize: file.size, rows, warnings, handle, updatedAt: Date.now() };
  }

  async function analysisApi(path, body, timeout = 30000) {
    const result = await agentFetch(`/api/analysis/${path}`, {method:'POST', body, timeout});
    if (!result?.ok) throw Object.assign(new Error(result?.error || '분석 요청 실패'), {busy:!!result?.busy,analysisRejected:true});
    return result;
  }

  async function waitAnalysisOperation(started, onProgress = null) {
    let status = started;
    const operationId = started.operationId;
    while (status.running) {
      if (onProgress) onProgress(status);
      await new Promise(resolve=>setTimeout(resolve, 250));
      status = await analysisApi(started.exportId?'export/status':'status', {analysisId:started.analysisId,...(started.exportId?{exportId:started.exportId}:{})}, 8000);
      if (operationId && status.operationId !== operationId) throw new Error('분석 요청이 교체되었습니다. 현재 결과를 다시 조회하세요.');
    }
    if (!status.completed) throw new Error(status.error || '분석을 완료하지 못했습니다.');
    return status;
  }

  async function agentAnalysisOperation(path, body, onProgress) {
    const started = await analysisApi(path, body);
    return waitAnalysisOperation(started, onProgress);
  }

  function publishCommittedImport(imported,pending) {
    const {position,chosen,inputs,filePaths,excludedPositions}=pending;
    state.remoteAnalysis={analysisId:imported.analysisId,runId:imported.runId,inputs,filePaths,excludedPositions,needsRestore:true};
    state.resultInputs={...(pending.incremental||pending.remove?state.resultInputs:{})};
    if(pending.remove)delete state.resultInputs[position];
    else state.resultInputs[position]={position,remote:true,rowCount:imported.imported,rows:[],warnings:[],fileName:chosen.map(path=>path.split(/[\\/]/).pop()).join(', '),updatedAt:Date.now()};
    state.dashboardDate='';state.pendingResultImport=null;scheduleAnalysisSnapshot();
  }

  async function startResultImport(body,pending,onProgress,endpoint='import/start') {
    let acknowledged=false;
    try {
      const started=await analysisApi(endpoint,{...body,importRequestId:pending.requestId});acknowledged=true;
      const result=await waitAnalysisOperation(started,onProgress);
      if(result.importRequestId!==undefined&&(result.importRequestId!==pending.requestId||!result.importCommitted))throw new Error('파일 입력 반영을 확인하지 못했습니다.');
      return result;
    }catch(error){
      if(!acknowledged&&error.analysisRejected){error.importRejected=true;throw error;}
      // Query the same request only. Never POST the upload again after a lost acknowledgement.
      try{
        let status=await agentFetch('/api/analysis/status',{method:'POST',body:{analysisId:pending.analysisId,action:'restore'},timeout:5000});
        if(status?.importRequestId===pending.requestId){
          if(!status.running&&!status.importCommitted){error.importRejected=true;throw error;}
          status=await waitAnalysisOperation(status,onProgress);
          if(status.importCommitted)return status;
          error.importRejected=true;
        }
      }catch{}
      throw error;
    }
  }

  let pendingImportRecovery=null;
  function recoverPendingResultImport() {
    if(pendingImportRecovery)return pendingImportRecovery;
    const pending=state.pendingResultImport;if(!pending||state.loading)return Promise.resolve();
    pendingImportRecovery=(async()=>{
      try{
        let status=await agentFetch('/api/analysis/status',{method:'POST',body:{analysisId:pending.analysisId,action:'restore'},timeout:5000});
        if(state.pendingResultImport!==pending)return;
        if(!status?.ok&&!status?.importRequestId&&String(status?.error||'').includes('저장된 분석을 찾을 수 없습니다.')){state.pendingResultImport=null;scheduleAnalysisSnapshot();return;}
        if(status?.importRequestId!==pending.requestId)return;
        if(status.running)status=await waitAnalysisOperation(status);
        if(state.pendingResultImport!==pending)return;
        if(!status.importCommitted){state.pendingResultImport=null;scheduleAnalysisSnapshot();return;}
        publishCommittedImport(status,pending);
        await refreshAgentDashboard();if(state.page==='settings')renderSettings();
      }catch{/* Retain the request reference for the next connection/reload. */}
    })().finally(()=>{pendingImportRecovery=null;});
    return pendingImportRecovery;
  }

  function emptyRemoteModel(data) {
    return {...data, records:[], misses:[], duplicates:[], recordMap:new Map(), actualMap:new Map(),
      detectedActual:new Set(), resultCellIdSamples:[], actualCellIdSamples:[]};
  }

  async function syncAgentActualNg(analysisId) {
    const batchId = crypto.randomUUID().replaceAll('-', '');
    await analysisApi('actual-ng', {analysisId,batchId,action:'begin'});
    for (let offset=0; offset<state.ngImages.length; offset+=1000) {
      const actualNg=state.ngImages.slice(offset,offset+1000).map(image=>({
        day:dashboardDateForImage(image),cell:image.cellId,position:image.position,
        path:image.fullPath || image.relativePath || image.name || '',wildcard:!!image.csvOnly
      }));
      await analysisApi('actual-ng', {analysisId,batchId,action:'append',actualNg});
    }
    await analysisApi('actual-ng', {analysisId,batchId,action:'commit'});
  }

  async function fetchAgentDashboard(analysisId, date='') {
    const status=await agentAnalysisOperation('dashboard',{analysisId,date,positionDefinitions:positionDefinitions(),exclusionThreshold:state.actualNgOtherToolExclusionScore});
    return emptyRemoteModel(status.result);
  }

  async function chooseAgentResultFiles(position) {
    if(neurocleStatus?.busy)return showToast('뉴로클 작업 완료 후 결과 파일을 선택하세요.',true);
    if (state.loading) return;
    if(state.pendingResultImport){await recoverPendingResultImport();if(state.pendingResultImport)return showToast('이전 파일 입력의 완료 여부를 확인 중입니다. Agent 연결을 확인하세요.',true);if(state.loading)return;}
    const previous=state.remoteAnalysis;
    const incremental=!!previous && !previous.live;
    let committed=false;
    try {
      state.loading=`result:${position}`;renderSettings();
      if(previous?.refreshing)await previous.refreshing;
      if(previous?.needsRestore){await refreshAgentDashboard();if(previous.error)throw new Error(previous.error);}
      const picked=await requestSimulationPicker('/api/pick/file',{fileType:'result',multiple:true});
      const chosen=picked?.paths?.length ? picked.paths : picked?.path ? [picked.path] : [];
      if (!picked?.ok || !chosen.length) return;
      if(!positionNames().includes(position))throw new Error('선택 중 Position 구성이 변경되었습니다. 해당 Position에서 다시 선택하세요.');
      if((previous?.live || (!previous && Object.values(state.resultInputs).some(input=>input?.rows?.length))) && !window.confirm('선택한 CSV로 현재 분석 결과를 교체합니다. 원본 로그와 저장한 DB 이력은 유지됩니다. 계속할까요?'))return;
      state.loading=`result:${position}`;renderSettings();
      const progressBar=document.createElement('div');progressBar.id='vq43-analysis-import-progress';progressBar.className='vq43-agent-import-progress';
      progressBar.innerHTML='<span>선택한 포지션의 결과 파일을 읽고 있습니다…</span><button class="vq43-btn">취소</button>';document.body.append(progressBar);
      const inputs={...(previous?.inputs || {}),[position]:chosen};
      const excludedPositions=(previous?.excludedPositions||[]).filter(value=>value!==position);
      const filePaths=[...new Set(Object.values(inputs).flat())];
      const changedInputs=incremental?{[position]:chosen}:inputs;
      const changedPaths=[...new Set(Object.values(changedInputs).flat())];
      const filePositions=Object.fromEntries(Object.entries(changedInputs).flatMap(([key,paths])=>paths.map(path=>[path,key])));
      const fileAssignments=Object.entries(changedInputs).flatMap(([position,paths])=>paths.map(path=>({path,position})));
      const requestId=crypto.randomUUID().replaceAll('-','');
      const pending={requestId,analysisId:incremental?previous.analysisId:requestId,incremental,position,chosen,inputs,filePaths,excludedPositions};
      state.pendingResultImport=pending;
      let cancelRequested=false,cancelAcknowledged=false;
      const cancelButton=progressBar.querySelector('button');
      cancelButton.onclick=()=>{cancelRequested=true;cancelButton.disabled=true;analysisApi('cancel',{analysisId:pending.analysisId}).catch(()=>{});};
      try{await saveAnalysisSnapshot();}catch(error){showToast(`입력 요청 보관 실패: ${error.message}`,true);}
      const imported=await startResultImport({
        ...(incremental?{analysisId:previous.analysisId,position}:{}),
        filePaths:changedPaths,filePositions,fileAssignments,excludedPositions,options:{defaultPosition:position,namingProfile:state.namingProfile,positionDefinitions:positionDefinitions(),webVersion:VERSION,mode:'csv-analysis'}
      },pending,status=>{
        const progress=$('#vq43-analysis-import-progress');
        if(progress){progress.querySelector('span').textContent=`읽기 ${numberText(status.imported)}행 · 집계 ${numberText(status.projectedCursor)}행`;
          if(cancelRequested&&!cancelAcknowledged){cancelAcknowledged=true;analysisApi('cancel',{analysisId:status.analysisId}).catch(()=>{});}}
      });
      // The Agent has committed this revision. Persist its file labels before optional
      // follow-up requests, so a dropped response cannot restore old labels over new data.
      committed=true;
      publishCommittedImport(imported,pending);
      if(!incremental || previous.actualInput!==state.ngImages || previous.actualInputCount!==state.ngImages.length)await syncAgentActualNg(imported.analysisId);
      const thresholds=Object.entries(state.thresholds).map(([key,value])=>{const split=key.indexOf('|');return {position:key.slice(0,split),tool:key.slice(split+1),value};});
      const thresholdSignature=JSON.stringify(thresholds);
      if(!incremental || previous.thresholdSignature!==thresholdSignature)await agentAnalysisOperation('thresholds',{analysisId:imported.analysisId,thresholds});
      const model=await fetchAgentDashboard(imported.analysisId);
      // Publish only after the entire import and projection succeed. The old view survives failure.
      state.remoteAnalysis={analysisId:imported.analysisId,runId:imported.runId,inputs,filePaths,excludedPositions,
        actualInput:state.ngImages,actualInputCount:state.ngImages.length,thresholdSignature,positionDefinitionsSignature:JSON.stringify(positionDefinitions())};
      state.resultInputs=Object.fromEntries(model.positionSummaries.filter(p=>p.input).map(p=>[p.position,{
        position:p.position,remote:true,rowCount:p.rawRows ?? p.total,rows:[],warnings:[],fileName:(inputs[p.position] || []).map(path=>path.split(/[\\/]/).pop()).join(', '),updatedAt:Date.now()
      }]));
      state.dashboardDate='';state.model=model;state.dashboardModel=model;
      state.remoteAnalysis.dateWindow=(await analysisApi('dates',{analysisId:imported.analysisId,positions:state.dashboardPositions,date:state.dashboardDate})).page;
      if(!model.tools.includes(state.analysisTool))state.analysisTool=model.tools[0]||'';
      await loadAgentMissPage();
      scheduleAnalysisSnapshot();
      showToast(`${position} ${numberText(imported.imported)}행을 분석했습니다. 전체 ${numberText(model.rawRowCount)}행`);
    } catch(error) {
      if(error.importRejected){state.pendingResultImport=null;scheduleAnalysisSnapshot();}
      // A failed/cancelled staged replacement leaves the committed analysis intact.
      if(incremental&&state.remoteAnalysis===previous){try{await fetchAgentDashboard(previous.analysisId);}catch{}}
      if(committed&&state.remoteAnalysis){
        state.remoteAnalysis.needsRestore=true;
        try{await fetchAgentDashboard(state.remoteAnalysis.analysisId);await refreshAgentDashboard();}catch{}
        scheduleAnalysisSnapshot();
        showToast(state.remoteAnalysis.needsRestore?`파일 입력은 완료되었습니다. 집계 화면을 다시 갱신하세요: ${error.message}`:'파일 입력을 완료하고 집계 화면을 다시 갱신했습니다.',!!state.remoteAnalysis.needsRestore);
      }else showToast(`결과 파일 분석 실패: ${error.message}`,true);
    }
    finally {$('#vq43-analysis-import-progress')?.remove();state.loading='';renderSettings();}
  }

  async function loadAgentMissPage(afterDay='',afterCell='') {
    const remote=state.remoteAnalysis;if(!remote)return;
    const positions=(state.dashboardModel || state.model)?.positionSummaries || [];
    if(!positions.some(p=>p.position===state.selectedMissPosition))state.selectedMissPosition=positions[0]?.position||'';
    const position=state.selectedMissPosition;
    const selection=`${state.dashboardDate}|${position}`;
    if(remote.missSelection!==selection){remote.missSelection=selection;remote.missCursors=[];}
    if(!afterDay&&!afterCell)remote.missCursors=[];
    const response=await analysisApi('misses',{analysisId:remote.analysisId,date:state.dashboardDate,position,afterDay,afterCell,pageSize:100});
    if(state.remoteAnalysis!==remote || selection!==`${state.dashboardDate}|${state.selectedMissPosition}`)return;
    remote.missPage=response.page;
    remote.missCursor={day:afterDay,cell:afterCell};
    const model=state.dashboardModel || state.model;
    model.misses=(response.page?.records || []).map(row=>{
      const key=datedResultKey(row.position,row.cellId,row.day);
      const record={key,cellId:row.cellId,position:row.position,totalResult:'OK',tools:Object.fromEntries((row.tools||[]).map(tool=>[tool.tool,tool])),sourceRows:[]};
      return {key,day:row.day,position:row.position,cellId:row.cellId,record,images:[]};
    });
  }

  async function changeAgentMissPage(direction) {
    const remote=state.remoteAnalysis;if(!remote||remote.missLoading)return false;
    const stack=remote.missCursors||[];
    if(direction>0&&!remote.missPage?.hasMore)return false;
    if(direction<0&&!stack.length)return false;
    remote.missLoading=true;
    try{
      const cursor=direction>0?{day:remote.missPage.nextDay,cell:remote.missPage.nextCell}:stack[stack.length-1];
      const nextStack=direction>0?[...stack,remote.missCursor]:stack.slice(0,-1);
      await loadAgentMissPage(cursor.day,cursor.cell);
      remote.missCursors=nextStack;renderCurrentPage();return true;
    }catch(error){showToast(error.message,true);return false;}
    finally{remote.missLoading=false;}
  }

  async function hydrateAgentMiss(miss, afterId=null) {
    if(miss.hydrated&&afterId===null)return miss;
    const remote=state.remoteAnalysis;
    const response=await analysisApi('detail',{analysisId:remote.analysisId,day:miss.day,cellId:miss.cellId,position:miss.position,afterId:afterId||0,pageSize:200});
    if(state.remoteAnalysis!==remote)return null;
    const page=response.page;
    miss.record.sourceRows=(page.records||[]).map(row=>({...row,tools:Object.fromEntries((row.tools||[]).map(tool=>[tool.tool,tool]))}));
    // Keep original FileSystem handles so excluding an image remains available.
    miss.images=state.ngImages.filter(image=>image.position===miss.position&&image.cellId===miss.cellId&&(image.csvOnly||dashboardDateForImage(image)===miss.day));
    miss.hydrated=true;miss.detailPage=page;miss.detailCursor=afterId||0;
    return miss;
  }

  async function refreshAgentDashboard({actual=true,thresholds=true}={}) {
    const remote=state.remoteAnalysis;if(!remote)return;
    // Queue one update at a time and coalesce rapid edits into the newest requested state.
    remote.revision=(remote.revision||0)+1;
    remote.syncActual=remote.syncActual||actual;remote.syncThresholds=remote.syncThresholds||thresholds;
    if(remote.refreshing)return remote.refreshing;
    remote.refreshing=(async()=>{
      remote.error='';
      let applied=-1;
      while(state.remoteAnalysis===remote && applied!==remote.revision) {
        const revision=remote.revision;
        await waitAnalysisOperation(await analysisApi('status',{analysisId:remote.analysisId,...(remote.needsRestore?{action:'restore'}:{})}));
        const definitionsSignature=JSON.stringify(positionDefinitions());
        if(remote.positionDefinitionsSignature!==definitionsSignature){await agentAnalysisOperation('dashboard',{analysisId:remote.analysisId,positionDefinitions:positionDefinitions()});remote.positionDefinitionsSignature=definitionsSignature;remote.actualInput=null;remote.syncActual=true;remote.syncThresholds=true;}
        if(remote.syncActual){remote.syncActual=false;
          if(remote.actualInput!==state.ngImages||remote.actualInputCount!==state.ngImages.length){await syncAgentActualNg(remote.analysisId);remote.actualInput=state.ngImages;remote.actualInputCount=state.ngImages.length;}}
        if(remote.syncThresholds){
          remote.syncThresholds=false;
          const values=Object.entries(state.thresholds).map(([key,value])=>{const split=key.indexOf('|');return {position:key.slice(0,split),tool:key.slice(split+1),value};});
          const signature=JSON.stringify(values);
          if(remote.thresholdSignature!==signature){await agentAnalysisOperation('thresholds',{analysisId:remote.analysisId,thresholds:values});remote.thresholdSignature=signature;}
        }
        const full=await fetchAgentDashboard(remote.analysisId);
        const selected=state.dashboardDate?await fetchAgentDashboard(remote.analysisId,state.dashboardDate):full;
        if(revision!==remote.revision)continue;
        state.model=full;state.dashboardModel=selected;if(!full.tools.includes(state.analysisTool))state.analysisTool=full.tools[0]||'';await loadAgentMissPage();applied=revision;remote.needsRestore=false;
        remote.dateWindow=(await analysisApi('dates',{analysisId:remote.analysisId,positions:state.dashboardPositions,date:state.dashboardDate,dateStart:remote.dateWindow?.start ?? -1})).page;
        scheduleAnalysisSnapshot();if(state.page==='main'||state.page==='analysis')renderCurrentPage();
      }
    })().catch(error=>{remote.error=error.message;showToast(`분석 갱신 실패: ${error.message}`,true);}).finally(()=>{remote.refreshing=null;if(state.remoteAnalysis===remote&&state.page==='analysis'&&!remote.error)renderCurrentPage();});
    return remote.refreshing;
  }

  async function chooseResultFile(position) {
    if(!positionNames().includes(position))return showToast('입력할 Position을 확인하세요.',true);
    if(state.simulationProgress?.running||neurocleStatus?.busy)return showToast('시뮬레이션 완료 후 결과 파일을 선택하세요.',true);
    if(state.simulationAgent.analysisApiVersion>=1){
      const installed=String(state.simulationAgent.version||'').split('.').map(Number),required=EXPECTED_AGENT_VERSION.split('.').map(Number);
      const different=required.findIndex((value,index)=>installed[index]!==value);
      if(installed.length<3||installed.some(value=>!Number.isFinite(value))||(different>=0&&installed[different]<required[different]))return showToast(`결과 파일의 Position 지정과 CSV/XLSX 다중 선택을 사용하려면 Agent ${EXPECTED_AGENT_VERSION}로 업데이트하세요.`,true);
      return chooseAgentResultFiles(position);
    }
    if (state.loading) return;
    try {
      state.loading = `result:${position}`;renderSettings();
      let files, handles=[];
      if (window.showOpenFilePicker) {
        try {
          handles = await window.showOpenFilePicker({ multiple: true, types: [{ description: 'Simulation Result', accept: { 'text/csv': ['.csv'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }] });
          files=[];for(const handle of handles)files.push(await handle.getFile());
        } catch (error) {
          if (error.name === 'AbortError') return;
          throw error;
        }
      } else files = await pickFile('.csv,.xlsx',false,true);
      if(!files?.length)return;
      if(!positionNames().includes(position))throw new Error('선택 중 Position 구성이 변경되었습니다. 다시 선택하세요.');
      if(files.reduce((size,file)=>size+file.size,0)>50*1024*1024)throw new Error('Agent 미연결 시 선택한 결과 파일의 합계는 50MB 이하만 지원합니다. Agent 연결 후 다시 선택하세요.');
      const parsed={position,fileName:files.map(file=>file.name).join(', '),fileSize:files.reduce((n,file)=>n+file.size,0),rows:[],warnings:[],handles,updatedAt:Date.now()};
      for(let index=0;index<files.length;index++){
        const part=await parsePositionFile(files[index],position,handles[index]);
        for(const row of part.rows)parsed.rows.push(row);parsed.warnings.push(...part.warnings.map(warning=>`${files[index].name}: ${warning}`));
      }
      if(state.remoteAnalysis){
        if(!window.confirm('Excel 브라우저 분석으로 전환하여 현재 대시보드 입력을 교체합니다. 원본 파일과 저장한 DB 이력은 유지됩니다. 계속할까요?'))return;
        state.remoteAnalysis=null;state.resultInputs={};
      }
      state.resultInputs[position] = parsed;
      if (handles.length) await saveHandle(`${RESULT_PREFIX}${position}`, handles.length===1?handles[0]:handles);
      state.dashboardDate = '';
      rebuildModel();
      showToast(`${position} 결과 파일 ${numberText(state.resultInputs[position].rows.length)}행을 불러왔습니다.`);
    } catch (error) {
      if(error.name==='AbortError')return;
      console.error(error);
      showToast(`결과 파일을 읽지 못했습니다: ${error.message || error}`, true);
    } finally {
      state.loading = '';
      renderSettings();
    }
  }

  function pickFile(accept, directory = false, multiple = false) {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = accept || ''; input.multiple = directory || multiple;
      if (directory) { input.webkitdirectory = true; input.setAttribute('directory', ''); }
      input.onchange = () => directory || multiple ? resolve(Array.from(input.files || [])) : resolve(input.files?.[0]);
      input.oncancel = () => reject(new DOMException('Cancelled', 'AbortError'));
      input.click();
    });
  }

  async function removeResultInput(position) {
    if(neurocleStatus?.busy)return showToast('뉴로클 작업 완료 후 입력을 제거하세요.',true);
    if(state.remoteAnalysis){
      if(state.pendingResultImport){await recoverPendingResultImport();if(state.pendingResultImport)return showToast('이전 입력 요청의 완료 여부를 확인 중입니다.',true);}
      const previous=state.remoteAnalysis;
      if(state.simulationProgress?.running)return showToast('시뮬레이션 완료 후 입력을 제거할 수 있습니다.',true);
      if(state.loading)return;
      state.loading=`result:${position}`;renderSettings();
      try{
        const inputs={...previous.inputs};delete inputs[position];
        const requestId=crypto.randomUUID().replaceAll('-','');
        const pending={requestId,analysisId:previous.live?requestId:previous.analysisId,remove:true,incremental:!previous.live,position,chosen:[],inputs,filePaths:[...new Set(Object.values(inputs).flat())],excludedPositions:[...new Set([...(previous.excludedPositions||[]),position])]};
        state.pendingResultImport=pending;try{await saveAnalysisSnapshot();}catch{}
        const done=await startResultImport({analysisId:previous.analysisId,position},pending,null,'remove-position');
        publishCommittedImport(done,pending);
        await refreshAgentDashboard();
      }catch(error){if(error.importRejected){state.pendingResultImport=null;scheduleAnalysisSnapshot();}state.remoteAnalysis=previous;showToast(`입력 제거 실패: ${error.message}`,true);}
      finally{state.loading='';renderSettings();}return;
    }
    delete state.resultInputs[position];
    try { await deleteHandle(`${RESULT_PREFIX}${position}`); } catch (error) { console.error(error); }
    state.dashboardDate = '';
    rebuildModel();
    renderSettings();
  }

  function dashboardHistoryContext() {
    if(state.remoteAnalysis)return {inputs:Object.values(state.resultInputs),runId:state.remoteAnalysis.runId,saved:!!state.remoteAnalysis.saved,
      disabled:!analysisRecordCount(state.model)||!!state.simulationProgress?.running||!!neurocleStatus?.busy||state.historyImporting||!!state.remoteAnalysis.saved};
    const inputs = Object.values(state.resultInputs || {}).filter(input=>input?.rows?.length);
    const runId = inputs[0]?.simulationRunId || '';
    const exactRun = !!runId && inputs.every(input=>input.simulationRunId === runId) && state.simulationProgress?.simulationRunId === runId;
    const savedInputs = state.historySavedInputs || [];
    const saved = (exactRun && state.simulationProgress.historyDecision === 'saved') || (inputs.length > 0 && savedInputs.length === inputs.length && inputs.every(input=>savedInputs.some(s=>s.input === input && s.rows === input.rows && s.count === input.rows.length)));
    const incomplete = inputs.some(input=>input.fileName === 'LIVE Simulation' && !input.simulationRunId);
    return {inputs,runId:exactRun ? runId : '',saved,disabled:!inputs.length || state.simulationProgress?.running || state.historyImporting || saved || incomplete};
  }

  function dashboardHistorySaveButton() {
    const context = dashboardHistoryContext();
    return `<button class="vq43-btn vq43-btn-green" data-vq-action="save-dashboard-history" ${context.disabled?'disabled':''}>${state.historyImporting?'DB 저장 중…':context.saved?'DB 저장 완료':'현재 결과 DB 저장'}</button>`;
  }

  async function saveDashboardHistory() {
    if(state.remoteAnalysis?.engine==='neurocle')return runNeurocleApiAction('history',state.remoteAnalysis.runId);
    if(state.remoteAnalysis)return saveAgentAnalysisHistory();
    const context = dashboardHistoryContext();
    if (context.disabled) return;
    if (!context.runId) return saveCsvAnalysisHistory();
    state.historyImporting = true; renderCurrentPage();
    try {
      const response = await agentFetch('/api/simulation/history-decision',{method:'POST',timeout:120000,body:{runId:context.runId,decision:'save'}});
      if (!response?.ok || response.historyDecision !== 'saved') throw new Error(response?.error || 'Agent 업데이트 후 다시 저장하세요.');
      if (state.simulationProgress?.simulationRunId === context.runId) state.simulationProgress.historyDecision = 'saved';
      state.historyLoaded = false;
      offerSimulationHistorySave(state.simulationProgress);
      showToast('현재 시뮬레이션 결과를 검사 이력 DB에 저장했습니다.');
    } catch (error) { showToast(`DB 저장 실패: ${error.message}`,true); }
    finally { state.historyImporting = false; renderCurrentPage(); }
  }

  async function saveCsvAnalysisHistory() {
    if(state.remoteAnalysis)return saveAgentAnalysisHistory();
    if (state.historyImporting) return;
    const inputs = Object.values(state.resultInputs || {}).filter((input) => Array.isArray(input?.rows) && input.rows.length);
    const total = inputs.reduce((sum, input) => sum + input.rows.length, 0);
    if (!total) return showToast('SQLite에 저장할 CSV 분석 행이 없습니다.', true);

    const importId = `csv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const sourceName = inputs.map((input) => input.fileName || input.position || 'CSV').join(' / ').slice(0, 500);
    const toRecord = (row) => ({
      sourceFileName:String(row.sourceFileName || ''), sourceRowNumber:Number(row.sourceRowNumber || 0),
      fullPath:String(row.fullPath || ''), processedPath:String(row.processedPath || ''), cellId:String(row.cellId || ''), position:String(row.position || ''),
      totalResult:String(row.totalResult || ''), judgement:String(row.judgement || ''),
      captureTimestamp:String(row.captureTimestamp || ''), workspaceType:String(row.workspaceType || ''), workspaceName:String(row.workspaceName || ''), workspaceKey:String(row.workspaceKey || ''),
      tools:Object.values(row.tools || {}).map((tool) => ({ tool:String(tool.tool || ''), result:String(tool.result || ''), score:Number.isFinite(tool.score) ? tool.score : null, overlayPath:String(tool.overlayPath || '') }))
    });
    let saved = 0;
    let started = false;
    state.historyImporting = true;
    renderCurrentPage();
    try {
      let batch = [];
      const send = async (records, complete = false) => {
        const response = await agentFetch('/api/history/import', {
          method:'POST', timeout:60000,
          body:{ importId, begin:!started, complete, sourceName, mode:'csv-analysis', webVersion:VERSION, namingProfile:state.namingProfile, records }
        });
        if (!response?.ok) throw new Error(response?.error || 'CSV 이력 저장 응답을 확인하지 못했습니다.');
        started = true;
        saved = Number(response.saved || saved + records.length);
      };
      for (const input of inputs) {
        for (const row of input.rows) {
          batch.push(toRecord(row));
          if (batch.length >= 200) { await send(batch); batch = []; }
        }
      }
      await send(batch, true);
      state.historyLoaded = false;
      state.historySavedInputs = inputs.map(input=>({input,rows:input.rows,count:input.rows.length}));
      showToast(`CSV 분석 이력 ${numberText(saved)}행을 SQLite에 저장했습니다. 원본 이미지는 복사하지 않고 경로만 기록합니다.`);
    } catch (error) {
      console.error(error);
      showToast(`SQLite 이력 저장 실패: ${error.message || error}`, true);
    } finally {
      state.historyImporting = false;
      renderCurrentPage();
    }
  }

  function ngSourcePosition(key) {
    return positionNames().find(position => key === `${NG_POSITION_PREFIX}${position}` || key.startsWith(`${NG_POSITION_PREFIX}${position}:`)) || '';
  }

  function isNgFolderEntry(entry) {
    return !entry.key.endsWith(':exclusion-parent') && (entry.key === NG_ROOT_KEY || entry.key.startsWith(`${NG_ROOT_KEY}:`) || entry.key.startsWith(NG_POSITION_PREFIX));
  }

  async function refreshNgSourceList(entries = null) {
    const saved = entries || await loadHandles();
    state.ngSources = saved.filter(isNgFolderEntry).map(entry => ({key:entry.key,name:entry.handle?.name || entry.name || 'NG',position:ngSourcePosition(entry.key)}));
    state.ngRootName = state.ngSources.filter(source => !source.position).map(source => source.name).join(' / ');
    positionNames().forEach(position => {
      const names = state.ngSources.filter(source => !source.position || source.position === position).map(source => source.name);
      const csvNames = state.ngImages.filter(image => image.position === position && image.csvOnly).map(image => image.sourceFileName).filter(Boolean);
      state.ngFolderNames[position] = [...new Set([...names,...csvNames])].join(' / ');
    });
  }

  function ngSourceListHtml(position = '') {
    return `<div class="vq4816-ng-sources">${(state.ngSources || []).filter(source => source.position === position).map(source => `<span class="vq4816-ng-source"><span title="${escapeHtml(source.name)}">${escapeHtml(source.name)}</span><button type="button" data-vq-action="remove-ng-source" data-ng-source="${escapeHtml(source.key)}" title="이 폴더 등록만 해제합니다. 원본 폴더와 이미지는 삭제하지 않습니다." aria-label="${escapeHtml(source.name)} 폴더 등록 해제" ${state.loading || state.simulationStartPending || state.simulationProgress?.running ? 'disabled' : ''}>×</button></span>`).join('')}</div>`;
  }

  async function removeNgSource(key) {
    if (!key || state.loading || state.simulationStartPending || state.simulationProgress?.running) return;
    await deleteHandle(key);
    state.ngImages = state.ngImages.filter(image => image.rootHandleKey !== key);
    await refreshNgSourceList();
    rebuildModel();
    await saveAnalysisSnapshot();
    renderSettings();
    showToast('선택한 NG 폴더 등록을 해제했습니다. 원본 파일은 유지됩니다.');
  }

  async function refreshActualNgFolders(requestPermission = true, updateModel = true) {
    const entries = (await loadHandles()).filter(isNgFolderEntry);
    if (!entries.length) return;
    const keys = new Set(entries.map(entry => entry.key));
    const images = [], warnings = [];
    // Stage every root before replacing the index. A denied/missing root must not silently remove NG labels.
    for (const entry of entries) {
      const position = ngSourcePosition(entry.key);
      const scanned = position
        ? await scanNgDirectoryForPosition(entry.handle, position, requestPermission, false)
        : await scanNgDirectory(entry.handle, requestPermission, entry.key, false);
      for (const image of scanned.images) {
        if (position) { image.rootHandleKey = entry.key; image.key = `${entry.key}|${image.key}`; }
        images.push(image);
      }
      warnings.push(...scanned.warnings);
    }
    state.ngImages = state.ngImages.filter(image => !keys.has(image.rootHandleKey)).concat(images);
    state.ngWarnings = warnings;
    await refreshNgSourceList();
    if (updateModel) {
      if (state.remoteAnalysis) await refreshAgentDashboard();
      else rebuildModel(false);
    }
    await saveAnalysisSnapshot();
    appendSimulationLog({level:'INFO',message:`실제 NG 폴더 재조회 완료 · ${entries.length}개 폴더 · ${numberText(images.length)}개 이미지`});
  }

  async function chooseNgFolder(append = false) {
    if (state.loading) return;
    try {
      state.loading = 'ng'; renderSettings();
      if (window.showDirectoryPicker) {
        let handle;
        try { handle = await window.showDirectoryPicker({ mode: 'read' }); }
        catch (error) { if (error.name === 'AbortError') return; throw error; }
        const saved = await loadHandles();
        const roots = saved.filter(entry => (entry.key === NG_ROOT_KEY || entry.key.startsWith(`${NG_ROOT_KEY}:`)) && !entry.key.endsWith(':exclusion-parent'));
        const existing = [];
        for (const entry of roots) {
          if (entry.handle?.isSameEntry && await entry.handle.isSameEntry(handle)) existing.push(entry.key);
        }
        const rootKey = existing[0] || `${NG_ROOT_KEY}:${crypto.randomUUID()}`;
        const scanned = await scanNgDirectory(handle, true, rootKey);
        await saveHandle(rootKey, handle);
        state.ngImages = (append ? state.ngImages.filter(image => !existing.includes(image.rootHandleKey)) : []).concat(scanned.images);
        state.ngRootName = append ? [state.ngRootName, scanned.rootName].filter(Boolean).join(' / ') : scanned.rootName;
        state.ngWarnings = (append ? state.ngWarnings : []).concat(scanned.warnings);
        if (!append) state.ngFolderNames = {};
        positionNames().forEach(position => {
          if (scanned.images.some(image => image.position === position)) state.ngFolderNames[position] = [append ? state.ngFolderNames[position] : '', `${scanned.rootName} / ${position}`].filter(Boolean).join(' / ');
        });
        if (!append) {
          for (const entry of saved) {
            if ((entry.key === NG_ROOT_KEY || entry.key.startsWith(`${NG_ROOT_KEY}:`) || entry.key.startsWith(NG_POSITION_PREFIX)) && entry.key !== rootKey && entry.key !== `${rootKey}:exclusion-parent`) await deleteHandle(entry.key);
          }
        }
      } else {
        const files = await pickFile('image/*', true);
        const scanned = scanNgFiles(files);
        const batchKey = crypto.randomUUID();
        scanned.images.forEach(image=>{image.key=`${batchKey}|${image.key}`;});
        state.ngRootName = scanned.rootName; state.ngImages = (append ? state.ngImages : []).concat(scanned.images); state.ngWarnings = [...(append ? state.ngWarnings : []), ...scanned.warnings, '새로고침 후 NG 폴더를 다시 선택해야 할 수 있습니다.'];
        state.ngFolderNames = {};
        positionNames().forEach(position => {
          if (scanned.images.some(image => image.position === position)) state.ngFolderNames[position] = `${scanned.rootName} / ${position}`;
        });
      }
      await refreshNgSourceList();
      rebuildModel();
      showToast(`실제 NG 이미지 ${numberText(state.ngImages.length)}개를 불러왔습니다.`);
    } catch (error) {
      if (error.name !== 'AbortError') { console.error(error); showToast(`NG 폴더를 읽지 못했습니다: ${error.message || error}`, true); }
    } finally { state.loading = ''; renderSettings(); }
  }

  async function scanNgDirectory(rootHandle, requestPermission = true, rootKey = NG_ROOT_KEY, filterLoadedResults = true) {
    if (rootHandle.queryPermission) {
      let permission = await rootHandle.queryPermission({ mode: 'read' });
      if (permission !== 'granted' && requestPermission && rootHandle.requestPermission) permission = await rootHandle.requestPermission({ mode: 'read' });
      if (permission !== 'granted') throw new Error('실제 NG 폴더 접근 권한이 없습니다.');
    }
    const images = [], warnings = [];
    // Index matching Cell IDs without reading image bytes; retain every date and image.
    // 실제 NG 원본을 미리 getFile()로 읽지 않아 대용량 루트의 메모리/지연을 크게 줄인다.
    const pendingTargets = filterLoadedResults ? actualNgTargetKeys() : new Set();
    const limitToLoadedResults = filterLoadedResults && pendingTargets.size > 0;
    let invalidCell = 0, unknownPosition = 0;
    async function walk(directory, parts) {
      if(isExcludedFolder(directory.name)) return;
      for await (const [name, handle] of directory.entries()) {
        const next = [...parts, name];
        if (handle.kind === 'directory') {
          if (isExcludedFolder(name)) continue;
          await walk(handle, next);
        }
        else if (handle.kind === 'file' && IMG_RE.test(name)) {
          const matches=[...new Set(next.map(normalizePosition).filter(Boolean))];
          if(matches.length>1)throw new Error(`포지션 매칭 충돌: ${next.join('/')} → ${matches.join(', ')}`);
          const position = matches[0];
          if (!position) { unknownPosition += 1; continue; }
          const cellId = extractCellId(name) || extractCellId(next.join('/'));
          if (!cellId) { invalidCell += 1; continue; }
          const targetKey = resultKey(position, cellId);
          if (limitToLoadedResults && !pendingTargets.has(targetKey)) continue;
          const relativePath = normalizePath(next.join('/'));
          images.push({ key: `${position}|${cellId}|${relativePath.toLowerCase()}`, position, cellId, fileHandle:handle, relativePath });
        }
      }
    }
    await walk(rootHandle, [rootHandle.name || '']);
    if (invalidCell) warnings.push(`Cell ID 추출 실패 이미지 ${numberText(invalidCell)}개 제외`);
    if (unknownPosition) warnings.push(`Position 폴더 밖 이미지 ${numberText(unknownPosition)}개 제외`);
    if (limitToLoadedResults) warnings.push(`불러온 결과 CSV에 있는 Cell ID만 빠르게 색인했습니다 (${numberText(images.length)}개).`);
    if (!images.length) warnings.push('분석 가능한 실제 NG 이미지가 없습니다.');
    images.forEach((image) => { image.actualNg = true; image.rootHandleKey = rootKey; image.key = `${rootKey}|${image.key}`; });
    return { rootName: rootHandle.name || 'NG Images', images, warnings };
  }


  async function scanNgDirectoryForPosition(rootHandle, position, requestPermission = true, filterLoadedResults = true) {
    if (!position) throw new Error('Position이 없습니다.');
    if (rootHandle.queryPermission) {
      let permission = await rootHandle.queryPermission({ mode:'read' });
      if (permission !== 'granted' && requestPermission && rootHandle.requestPermission) permission = await rootHandle.requestPermission({ mode:'read' });
      if (permission !== 'granted') throw new Error('실제 NG 폴더 접근 권한이 없습니다.');
    }
    const images = [], warnings = [];
    const pendingTargets = filterLoadedResults ? actualNgTargetKeys(position) : new Set();
    const limitToLoadedResults = filterLoadedResults && pendingTargets.size > 0;
    let invalidCell = 0;
    async function walk(directory, parts) {
      if(isExcludedFolder(directory.name)) return;
      for await (const [name, handle] of directory.entries()) {
        const next = [...parts, name];
        if (handle.kind === 'directory') {
          if (isExcludedFolder(name)) continue;
          await walk(handle, next);
        }
        else if (handle.kind === 'file' && IMG_RE.test(name)) {
          const cellId = extractCellId(name) || extractCellId(next.join('/'));
          if (!cellId) { invalidCell += 1; continue; }
          const targetKey = resultKey(position, cellId);
          if (limitToLoadedResults && !pendingTargets.has(targetKey)) continue;
          const relativePath = normalizePath(next.join('/'));
          images.push({ key:`${position}|${cellId}|${relativePath.toLowerCase()}`, position, cellId, fileHandle:handle, relativePath });
        }
      }
    }
    await walk(rootHandle, [rootHandle.name || '']);
    if (invalidCell) warnings.push(`Cell ID 추출 실패 이미지 ${numberText(invalidCell)}개 제외`);
    if (limitToLoadedResults) warnings.push(`불러온 결과 CSV에 있는 Cell ID만 빠르게 색인했습니다 (${numberText(images.length)}개).`);
    if (!images.length) warnings.push('분석 가능한 실제 NG 이미지가 없습니다.');
    images.forEach((image) => { image.actualNg = true; image.rootHandleKey = `${NG_POSITION_PREFIX}${position}`; });
    return { rootName:rootHandle.name || position, images, warnings };
  }

  function actualNgTargetKeys(position = '') {
    const targets = new Set();
    Object.entries(state.resultInputs || {}).forEach(([name, input]) => {
      if (position && name !== position) return;
      (input?.rows || []).forEach((row) => {
        const cellId = String(row?.cellId || '').trim().toUpperCase();
        const rowPosition = normalizePosition(row?.position) || name;
        if (cellId && rowPosition) targets.add(resultKey(rowPosition, cellId));
      });
    });
    return targets;
  }

  function csvNgImagesForRows(images, rows) {
    const targets = new Map(images.filter(image=>image.csvOnly).map(image=>[resultKey(image.position,image.cellId),image]));
    if (!targets.size) return images;
    const expanded = new Map();
    const matched = new Set();
    rows.forEach(row=>{
      const target = targets.get(resultKey(row.position,row.cellId));
      if (!target) return;
      matched.add(resultKey(row.position,row.cellId));
      const key=analysisRowKey(row);
      expanded.set(key,{...target,key:`csv:${key}`,captureTimestamp:dashboardDateForRow(row)});
    });
    return images.filter(image=>!image.csvOnly || !matched.has(resultKey(image.position,image.cellId))).concat([...expanded.values()]);
  }
  async function importNgCellCsv(file, position) {
    const table = await parseTableFile(file);
    const column = (table[0] || []).findIndex(value=>String(value).trim().replace(/^\uFEFF/,'').toLowerCase()==='cell id');
    if (column < 0) throw new Error('첫 행에 Cell ID 열이 필요합니다.');
    const ids = [...new Set(table.slice(1).map(row=>String(row[column] ?? '').trim()).filter(Boolean))];
    if (!ids.length) throw new Error('Cell ID 데이터가 없습니다.');
    const images = ids.map(cellId=>({key:`csv:${position}|${cellId}`,position,cellId,csvOnly:true,actualNg:true,sourceFileName:file.name}));
    state.ngImages = [...new Map([...state.ngImages,...images].map(image=>[image.key,image])).values()];
    state.ngFolderNames[position]=[state.ngFolderNames[position],file.name].filter(Boolean).join(' / ');
    rebuildModel();
    await saveAnalysisSnapshot();
    return ids.length;
  }
  async function chooseNgCellCsv(position) {
    if (!position || state.loading) return;
    try {
      const file=await pickFile('.csv'); if (!file) return;
      const count=await importNgCellCsv(file,position);
      showToast(`${position}: 실제 NG Cell ID ${numberText(count)}개를 추가했습니다.`);
    } catch(error) { if(error.name!=='AbortError') showToast(error.message || String(error),true); }
  }

  async function chooseNgPositionFolder(position) {
    if (!position || state.loading) return;
    try {
      state.loading = `ng:${position}`;
      renderSettings(); bindPageControls();
      let handle;
      if (window.showDirectoryPicker) {
        try { handle = await window.showDirectoryPicker({ mode:'read' }); }
        catch (error) { if (error.name === 'AbortError') return; throw error; }
        const saved = await loadHandles();
        const existing = [];
        for (const entry of saved.filter(entry=>!entry.key.endsWith(':exclusion-parent') && (entry.key===`${NG_POSITION_PREFIX}${position}` || entry.key.startsWith(`${NG_POSITION_PREFIX}${position}:`)))) {
          if (entry.handle?.isSameEntry && await entry.handle.isSameEntry(handle)) existing.push(entry.key);
        }
        const rootKey = existing[0] || `${NG_POSITION_PREFIX}${position}:${crypto.randomUUID()}`;
        const scanned = await scanNgDirectoryForPosition(handle, position, true);
        scanned.images.forEach(image=>{image.rootHandleKey=rootKey;image.key=`${rootKey}|${image.key}`;});
        state.ngImages = state.ngImages.filter(image=>!existing.includes(image.rootHandleKey)).concat(scanned.images);
        state.ngFolderNames[position] = [...new Set([state.ngFolderNames[position],scanned.rootName].filter(Boolean))].join(' / ');
        if (!state.ngRootName) state.ngRootName = 'Position별 개별 폴더';
        state.ngWarnings.push(...scanned.warnings.map(w=>`${position}: ${w}`));
        await saveHandle(rootKey, handle);
      } else {
        const files = await pickFile('image/*', true);
        const scanned = scanNgFilesForPosition(files, position);
        state.ngImages = [...new Map([...state.ngImages,...scanned.images].map(image=>[image.key,image])).values()];
        state.ngFolderNames[position] = [state.ngFolderNames[position],scanned.rootName].filter(Boolean).join(" / ");
        if (!state.ngRootName) state.ngRootName = 'Position별 개별 폴더';
        state.ngWarnings = state.ngWarnings.filter(w => !String(w).startsWith(`${position}:`)).concat(scanned.warnings.map(w => `${position}: ${w}`));
      }
      rebuildModel();
      await refreshNgSourceList();
      await saveAnalysisSnapshot();
      showToast(`${position} 실제 NG 이미지 ${numberText(state.ngImages.filter(x => x.position === position).length)}개를 불러왔습니다.`);
    } catch (error) {
      if (error.name !== 'AbortError') { console.error(error); showToast(`${position} NG 폴더를 읽지 못했습니다: ${error.message || error}`, true); }
    } finally {
      state.loading = '';
      renderSettings(); bindPageControls();
    }
  }

  async function removeNgPositionFolder(position) {
    if (!position) return;
    state.ngImages = state.ngImages.filter(image => image.position !== position);
    delete state.ngFolderNames[position];
    state.ngWarnings = state.ngWarnings.filter(w => !String(w).startsWith(`${position}:`));
    try { for (const entry of await loadHandles()) if (entry.key===`${NG_POSITION_PREFIX}${position}` || entry.key.startsWith(`${NG_POSITION_PREFIX}${position}:`)) await deleteHandle(entry.key); } catch (_) { }
    await refreshNgSourceList();
    rebuildModel();
    await saveAnalysisSnapshot();
    renderSettings(); bindPageControls();
  }

  function scanNgFilesForPosition(files, position) {
    const images = [], warnings = [];
    let invalidCell = 0;
    files.forEach(file => {
      const relativePath = normalizePath(file.webkitRelativePath || file.name);
      if (relativePath.split('/').slice(0,-1).some(isExcludedFolder)) return;
      const cellId = extractCellId(file.name) || extractCellId(relativePath);
      if (!cellId) { invalidCell += 1; return; }
      images.push({ key:`${position}|${cellId}|${relativePath.toLowerCase()}`, position, cellId, file, relativePath });
    });
    if (invalidCell) warnings.push(`Cell ID 추출 실패 이미지 ${numberText(invalidCell)}개 제외`);
    const firstPath = files[0]?.webkitRelativePath || '';
    return { rootName:firstPath.split('/')[0] || position, images, warnings };
  }

  function scanNgFiles(files) {
    const images = [], warnings = [];
    let invalidCell = 0, unknownPosition = 0;
    files.forEach((file) => {
      const relativePath = normalizePath(file.webkitRelativePath || file.name);
      if (relativePath.split('/').slice(0,-1).some(isExcludedFolder)) return;
      const matches = [...new Set(relativePath.split('/').map(normalizePosition).filter(Boolean))];
      if (matches.length > 1) throw new Error(`포지션 충돌: ${relativePath} (${matches.join(', ')})`);
      const position = matches[0];
      if (!position) { unknownPosition += 1; return; }
      const cellId = extractCellId(file.name) || extractCellId(relativePath);
      if (!cellId) { invalidCell += 1; return; }
      images.push({ key: `${position}|${cellId}|${relativePath.toLowerCase()}`, position, cellId, file, relativePath });
    });
    if (invalidCell) warnings.push(`Cell ID 추출 실패 이미지 ${numberText(invalidCell)}개 제외`);
    if (unknownPosition) warnings.push(`Position 폴더 밖 이미지 ${numberText(unknownPosition)}개 제외`);
    const firstPath = files[0]?.webkitRelativePath || '';
    return { rootName: firstPath.split('/')[0] || 'NG Images', images, warnings };
  }

  async function clearAnalysisInputs() {
    if(neurocleStatus?.busy)return showToast('뉴로클 작업 완료 후 분석을 초기화하세요.',true);
    if (!window.confirm('Position 결과 파일과 실제 NG 이미지 설정을 모두 초기화할까요?')) return;
    state.pendingResultImport=null;
    state.remoteAnalysis=null;
    state.resultInputs = {}; state.ngRootName = ''; state.ngImages = []; state.ngFolderNames = {}; state.ngWarnings = []; state.ngSources = []; state.restoreWarnings = [];
    try { await clearHandles(); } catch (error) { console.error(error); }
    state.dashboardDate = '';
    rebuildModel(); renderSettings();
  }

  function aggregateRows(rows) {
    const groups = new Map();
    rows.forEach((row) => {
      const key = analysisRowKey(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    return Array.from(groups.entries()).map(([key, sourceRows]) => {
      const toolNames = [...new Set(sourceRows.flatMap((row) => Object.keys(row.tools)))];
      const tools = {};
      toolNames.forEach((tool) => {
        const observations = sourceRows.map((row) => row.tools[tool]).filter(Boolean);
        const baseResult = observations.some((item) => item.result === 'NG') ? 'NG' : observations.some((item) => item.result === 'OK') ? 'OK' : 'UNKNOWN';
        const scores = observations.map((item) => item.score).filter(Number.isFinite);
        const ngScores = observations.filter((item) => item.result === 'NG' && Number.isFinite(item.score)).map((item) => item.score);
        const okScores = observations.filter((item) => item.result === 'OK' && Number.isFinite(item.score)).map((item) => item.score);
        const representative = baseResult === 'NG' ? ngScores : baseResult === 'OK' ? okScores : scores;
        const overlayPath = observations.map((item) => String(item.overlayPath || '').trim()).find(Boolean) || '';
        tools[tool] = {
          tool,
          baseResult,
          result: baseResult,
          scores,
          ngScores,
          okScores,
          representativeScore: representative.length ? Math.min(...representative) : null,
          overlayPath,
          threshold: 0.50
        };
      });
      const baseTotalResult = sourceRows.some((row) => row.totalResult === 'NG') ? 'NG' : sourceRows.some((row) => row.totalResult === 'OK') ? 'OK' : 'UNKNOWN';
      return { key, cellId: sourceRows[0].cellId, position: sourceRows[0].position, baseTotalResult, totalResult: baseTotalResult, tools, sourceRows, duplicateCount: Math.max(0, sourceRows.length - 1) };
    });
  }

  function applyThresholdSimulation(records) {
    records.forEach((record) => {
      Object.values(record.tools).forEach((tool) => {
        const threshold = getThreshold(record.position, tool.tool);
        tool.threshold = threshold;
        if (tool.baseResult === 'NG') {
          // CSV의 Score는 선택된 결과에 대한 confidence이므로, 원래 NG인 결과만 Threshold로 거릅니다.
          // 원래 OK였던 결과를 NG로 뒤집지는 않습니다.
          tool.result = tool.ngScores.length ? (tool.ngScores.some((score) => score >= threshold) ? 'NG' : 'OK') : 'NG';
        } else {
          tool.result = tool.baseResult;
        }
      });
      const toolValues = Object.values(record.tools);
      record.totalResult = toolValues.length
        ? (toolValues.some((tool) => tool.result === 'NG') ? 'NG' : 'OK')
        : record.baseTotalResult;
    });
  }

  function buildAnalysisModel(rows, ngImages = state.ngImages) {
    ngImages = csvNgImagesForRows(ngImages, rows);
    const positions = positionNames();
    const records = aggregateRows(rows);
    applyThresholdSimulation(records);
    const recordMap = new Map(records.map((record) => [record.key, record]));
    const actualMap = new Map();
    ngImages.forEach((image) => {
      const key = analysisImageKey(image);
      if (!actualMap.has(key)) actualMap.set(key, []);
      actualMap.get(key).push(image);
    });
    const cells = new Map();
    records.forEach((record) => {
      const key = analysisCellKey(record);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(record);
    });
    const ngCellCount = Array.from(cells.values()).filter((items) => items.some((item) => item.totalResult === 'NG')).length;
    const misses = [], detectedActual = new Set();
    actualMap.forEach((images, key) => {
      const record = recordMap.get(key);
      if (!record) return;
      if (record.totalResult === 'OK') misses.push({ key, cellId: record.cellId, position: record.position, record, images });
      if (record.totalResult === 'NG') detectedActual.add(key);
    });
    misses.sort((a, b) => positions.indexOf(a.position) - positions.indexOf(b.position) || a.cellId.localeCompare(b.cellId));
    const tools = [...new Set(records.flatMap((record) => Object.keys(record.tools)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    const positionSummaries = positions.map((position) => {
      const positionRecords = records.filter((record) => record.position === position);
      const actualKeys = Array.from(actualMap.keys()).filter((key) => key.startsWith(`${position}|`));
      const ng = positionRecords.filter((record) => record.totalResult === 'NG').length;
      const ok = positionRecords.filter((record) => record.totalResult === 'OK').length;
      return { position, input: !!state.resultInputs[position], total: positionRecords.length, ng, ok, ngRate: positionRecords.length ? ng / positionRecords.length : 0, actualNg: actualKeys.length, detected: actualKeys.filter((key) => detectedActual.has(key)).length, misses: misses.filter((item) => item.position === position).length, unmatched: actualKeys.filter((key) => !recordMap.has(key)).length };
    });
    const positionToolSummaries = positions.map((position) => {
      const positionRecords = records.filter((record) => record.position === position);
      const positionNgRecords = positionRecords.filter((record) => record.totalResult === 'NG');
      const positionTools = [...new Set(positionRecords.flatMap((record) => Object.keys(record.tools)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
      return {
        position,
        input: !!state.resultInputs[position],
        totalNg: positionNgRecords.length,
        tools: positionTools.map((tool) => {
          const ng = positionNgRecords.filter((record) => record.tools[tool]?.result === 'NG').length;
          const actualMatchedRecords = positionRecords.filter((record) => actualMap.has(record.key));
          const actualNgScores = actualNgScoreCandidates(actualMatchedRecords, tool, state.actualNgOtherToolExclusionScore);
          return {
            tool,
            ng,
            denominator: positionNgRecords.length,
            rate: positionNgRecords.length ? ng / positionNgRecords.length : 0,
            minNgScore: actualNgScores.eligible.length ? Math.min(...actualNgScores.eligible) : null,
            excludedActualNgScoreCount: actualNgScores.excluded.length,
            actualNgExclusionThreshold: actualNgScores.threshold,
            threshold: getThreshold(position, tool)
          };
        })
      };
    });
    const actualKeys = Array.from(actualMap.keys());
    const matchedActualKeys = actualKeys.filter((key) => recordMap.has(key));
    const unmatchedActualKeys = actualKeys.filter((key) => !recordMap.has(key));
    const resultCellIdSamples = [...new Set(records.map((record) => record.cellId))].slice(0, 3);
    const actualCellIdSamples = [...new Set(ngImages.map((image) => image.cellId))].slice(0, 3);
    return {
      records,
      recordMap,
      actualMap,
      uniqueCellCount: cells.size,
      ngCellCount,
      ngCellRate: cells.size ? ngCellCount / cells.size : 0,
      misses,
      detectedActual,
      tools,
      positionSummaries,
      positionToolSummaries,
      actualUniqueCount: actualKeys.length,
      matchedActualCount: matchedActualKeys.length,
      unmatchedActualCount: unmatchedActualKeys.length,
      resultCellIdSamples,
      actualCellIdSamples,
      duplicates: records.filter((record) => record.duplicateCount > 0)
    };
  }

  function adjustLiveCount(map, key, delta) {
    const next = Number(map.get(key) || 0) + delta;
    if (next > 0) map.set(key, next);
    else map.delete(key);
    return next;
  }

  function livePositionStats(accumulator, position) {
    if (!accumulator.positionStats.has(position)) {
      accumulator.positionStats.set(position, {
        total:0, ng:0, ok:0, toolRefs:new Map(), toolNg:new Map(),
        matchedActual:new Set(), detectedActual:new Set(), misses:new Set()
      });
    }
    return accumulator.positionStats.get(position);
  }

  function updateLiveCellStats(accumulator, cellId, isNg, delta) {
    const previous = accumulator.cellStats.get(cellId) || { records:0, ng:0 };
    const hadNg = previous.ng > 0;
    const next = { records:previous.records + delta, ng:previous.ng + (isNg ? delta : 0) };
    if (next.records > 0) accumulator.cellStats.set(cellId, next);
    else accumulator.cellStats.delete(cellId);
    const hasNg = next.records > 0 && next.ng > 0;
    if (hadNg !== hasNg) accumulator.ngCellCount += hasNg ? 1 : -1;
  }

  function liveScoreBucket(accumulator, position, tool) {
    const key = `${position}\u0000${tool}`;
    if (!accumulator.actualScores.has(key)) {
      accumulator.actualScores.set(key, {
        eligible:new Map(), excluded:new Map(), eligibleMin:null,
        eligibleCount:0, excludedCount:0
      });
    }
    return accumulator.actualScores.get(key);
  }

  function adjustLiveScore(bucket, group, score, delta) {
    if (!Number.isFinite(score)) return;
    const values = bucket[group];
    adjustLiveCount(values, score, delta);
    const countKey = `${group}Count`;
    bucket[countKey] = Math.max(0, Number(bucket[countKey] || 0) + delta);
    if (group !== 'eligible') return;
    if (delta > 0 && (!Number.isFinite(bucket.eligibleMin) || score < bucket.eligibleMin)) bucket.eligibleMin = score;
    else if (delta < 0 && score === bucket.eligibleMin && !values.has(score)) {
      bucket.eligibleMin = values.size ? Math.min(...values.keys()) : null;
    }
  }

  function createLiveAnalysisAccumulator(ngImages = state.ngImages) {
    const csvTargets = new Map((ngImages || []).filter(image=>image.csvOnly).map(image=>[resultKey(image.position,image.cellId),image]));
    ngImages=csvNgImagesForRows(ngImages,Object.values(state.resultInputs).flatMap(input=>input.rows || []));
    const actualMap = new Map(), actualCountByPosition = new Map();
    (ngImages || []).forEach((image) => {
      const key = analysisImageKey(image);
      if (!actualMap.has(key)) {
        actualMap.set(key, []);
        adjustLiveCount(actualCountByPosition, image.position, 1);
      }
      actualMap.get(key).push(image);
    });
    return {
      records:[], recordMap:new Map(), actualMap, csvTargets,
      actualCountByPosition, positionStats:new Map(), globalToolRefs:new Map(),
      cellStats:new Map(), ngCellCount:0, totalRecordNg:0, actualScores:new Map(),
      matchedActual:new Set(), detectedActual:new Set(), missMap:new Map(),
      duplicateMap:new Map(), resultCellIdSamples:[],
      actualCellIdSamples:[...new Set((ngImages || []).map((image) => image.cellId))].slice(0, 3),
      dashboardDates:new Map(), dashboardUnknownRows:0,
      appendedRows:0
    };
  }

  function updateLiveRecordContribution(accumulator, record, delta) {
    const stats = livePositionStats(accumulator, record.position);
    stats.total += delta;
    if (record.totalResult === 'NG') stats.ng += delta;
    if (record.totalResult === 'OK') stats.ok += delta;
    if (record.totalResult === 'NG') accumulator.totalRecordNg += delta;
    updateLiveCellStats(accumulator, analysisCellKey(record), record.totalResult === 'NG', delta);

    Object.values(record.tools).forEach((tool) => {
      adjustLiveCount(accumulator.globalToolRefs, tool.tool, delta);
      adjustLiveCount(stats.toolRefs, tool.tool, delta);
      if (record.totalResult === 'NG' && tool.result === 'NG') adjustLiveCount(stats.toolNg, tool.tool, delta);
    });

    if (record.duplicateCount > 0) {
      if (delta > 0) accumulator.duplicateMap.set(record.key, record);
      else accumulator.duplicateMap.delete(record.key);
    }

    if (!accumulator.actualMap.has(record.key)) return;
    if (delta > 0) {
      accumulator.matchedActual.add(record.key);
      stats.matchedActual.add(record.key);
      if (record.totalResult === 'NG') {
        accumulator.detectedActual.add(record.key);
        stats.detectedActual.add(record.key);
      } else if (record.totalResult === 'OK') {
        const miss = { key:record.key, cellId:record.cellId, position:record.position, record, images:accumulator.actualMap.get(record.key) };
        accumulator.missMap.set(record.key, miss);
        stats.misses.add(record.key);
      }
    } else {
      accumulator.matchedActual.delete(record.key);
      accumulator.detectedActual.delete(record.key);
      accumulator.missMap.delete(record.key);
      stats.matchedActual.delete(record.key);
      stats.detectedActual.delete(record.key);
      stats.misses.delete(record.key);
    }

    Object.keys(record.tools).forEach((tool) => {
      const scores = actualNgScoreCandidates([record], tool, state.actualNgOtherToolExclusionScore);
      const bucket = liveScoreBucket(accumulator, record.position, tool);
      scores.eligible.forEach((score) => adjustLiveScore(bucket, 'eligible', score, delta));
      scores.excluded.forEach((score) => adjustLiveScore(bucket, 'excluded', score, delta));
    });
  }

  function appendRowToLiveDashboardDates(accumulator, row) {
    const date = dashboardDateForRow(row);
    if (!date) {
      accumulator.dashboardUnknownRows += 1;
      return;
    }
    if (!accumulator.dashboardDates.has(date))
      accumulator.dashboardDates.set(date, { recordMap:new Map(), total:0, ng:0, cells:new Map(), cellNg:0 });
    const bucket = accumulator.dashboardDates.get(date);
    const key = analysisRowKey(row);
    const previous = bucket.recordMap.get(key);
    const record = aggregateRows(previous ? previous.sourceRows.concat(row) : [row])[0];
    applyThresholdSimulation([record]);
    if (!previous) bucket.total += 1;
    else if (previous.totalResult === 'NG') bucket.ng -= 1;
    if (record.totalResult === 'NG') bucket.ng += 1;
    const cellKey=analysisCellKey(record),before=bucket.cells.get(cellKey)||0;
    const after=before-(previous?.totalResult==='NG'?1:0)+(record.totalResult==='NG'?1:0);
    bucket.cells.set(cellKey,after);
    bucket.cellNg+=(after>0?1:0)-(before>0?1:0);
    bucket.recordMap.set(key, record);
  }

  function appendRowsToLiveAnalysisAccumulator(accumulator, rows) {
    (rows || []).forEach((row) => {
      appendRowToLiveDashboardDates(accumulator, row);
      const key = analysisRowKey(row);
      const target=accumulator.csvTargets?.get(resultKey(row.position,row.cellId));
      if (target && !accumulator.actualMap.has(key)) {
        const undated=resultKey(row.position,row.cellId);
        const existing=accumulator.actualMap.get(undated);
        if (key!==undated && existing?.every(image=>image.csvOnly) && !accumulator.recordMap.has(undated)) {
          accumulator.actualMap.delete(undated);adjustLiveCount(accumulator.actualCountByPosition,row.position,-1);
        }
        accumulator.actualMap.set(key,[{...target,key:`csv:${key}`,captureTimestamp:dashboardDateForRow(row)}]);
        adjustLiveCount(accumulator.actualCountByPosition,row.position,1);
      }
      const previous = accumulator.recordMap.get(key);
      if (previous) updateLiveRecordContribution(accumulator, previous, -1);
      const record = aggregateRows(previous ? previous.sourceRows.concat(row) : [row])[0];
      applyThresholdSimulation([record]);
      if (previous) {
        Object.defineProperty(record, '_liveIndex', { value:previous._liveIndex, enumerable:false });
        accumulator.records[previous._liveIndex] = record;
      }
      else {
        Object.defineProperty(record, '_liveIndex', { value:accumulator.records.length, enumerable:false });
        accumulator.records.push(record);
        if (accumulator.resultCellIdSamples.length < 3 && !accumulator.resultCellIdSamples.includes(record.cellId))
          accumulator.resultCellIdSamples.push(record.cellId);
      }
      accumulator.recordMap.set(key, record);
      updateLiveRecordContribution(accumulator, record, 1);
      accumulator.appendedRows += 1;
    });
  }

  function liveAnalysisModel(accumulator) {
    const positions = positionNames();
    const tools = [...accumulator.globalToolRefs.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric:true, sensitivity:'base' }));
    const misses = [...accumulator.missMap.values()].sort((a, b) => positions.indexOf(a.position) - positions.indexOf(b.position) || a.cellId.localeCompare(b.cellId));
    const positionSummaries = positions.map((position) => {
      const stats = livePositionStats(accumulator, position);
      const actualNg = Number(accumulator.actualCountByPosition.get(position) || 0);
      return {
        position, input:!!state.resultInputs[position], total:stats.total, ng:stats.ng, ok:stats.ok,
        ngRate:stats.total ? stats.ng / stats.total : 0, actualNg,
        detected:stats.detectedActual.size, misses:stats.misses.size,
        unmatched:Math.max(0, actualNg - stats.matchedActual.size)
      };
    });
    const positionToolSummaries = positions.map((position) => {
      const stats = livePositionStats(accumulator, position);
      const positionTools = [...stats.toolRefs.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric:true, sensitivity:'base' }));
      return {
        position, input:!!state.resultInputs[position], totalNg:stats.ng,
        tools:positionTools.map((tool) => {
          const bucket = liveScoreBucket(accumulator, position, tool);
          const ng = Number(stats.toolNg.get(tool) || 0);
          return {
            tool, ng, denominator:stats.ng, rate:stats.ng ? ng / stats.ng : 0,
            minNgScore:Number.isFinite(bucket.eligibleMin) ? bucket.eligibleMin : null,
            excludedActualNgScoreCount:bucket.excludedCount,
            actualNgExclusionThreshold:clampScore(state.actualNgOtherToolExclusionScore, 0.80),
            threshold:getThreshold(position, tool)
          };
        })
      };
    });
    const uniqueCellCount = accumulator.cellStats.size;
    const ngCellCount = accumulator.ngCellCount;
    return {
      records:accumulator.records, recordMap:accumulator.recordMap, actualMap:accumulator.actualMap,
      uniqueCellCount, ngCellCount, ngCellRate:uniqueCellCount ? ngCellCount / uniqueCellCount : 0,
      misses, detectedActual:accumulator.detectedActual, tools, positionSummaries, positionToolSummaries,
      actualUniqueCount:accumulator.actualMap.size, matchedActualCount:accumulator.matchedActual.size,
      unmatchedActualCount:Math.max(0, accumulator.actualMap.size - accumulator.matchedActual.size),
      resultCellIdSamples:accumulator.resultCellIdSamples, actualCellIdSamples:accumulator.actualCellIdSamples,
      duplicates:[...accumulator.duplicateMap.values()]
    };
  }

  function applyAnalysisModel(model, rows = null) {
    state.model = model;
    if (state.dashboardDate) {
      const sourceRows = rows || Object.values(state.resultInputs).flatMap((input) => input.rows || []);
      const selectedRows = sourceRows.filter(row => dashboardDateForRow(row) === state.dashboardDate);
      const selectedKeys = new Set(selectedRows.map(row => resultKey(row.position,row.cellId)));
      const selectedNg = state.ngImages.filter(image => {
        const date = dashboardDateForImage(image);
        return date ? date === state.dashboardDate : selectedKeys.has(resultKey(image.position,image.cellId));
      });
      state.dashboardModel = buildAnalysisModel(selectedRows, selectedNg);
    } else state.dashboardModel = state.model;
    const { misses, tools } = state.model;
    const positions = positionNames();
    if (!positions.includes(state.selectedMissPosition)) state.selectedMissPosition = positions[0] || '';
    if (misses.length && !misses.some((item) => item.position === state.selectedMissPosition)) state.selectedMissPosition = misses[0].position;
    if (state.analysisPosition !== 'ALL' && !positions.includes(state.analysisPosition)) state.analysisPosition = 'ALL';
    if (!tools.includes(state.analysisTool)) state.analysisTool = tools[0] || '';
  }

  function rebuildModel(renderPage = true) {
    if(state.remoteAnalysis){refreshAgentDashboard();return;}
    const positions = positionNames();
    const rows = positions.flatMap(position => state.resultInputs[position]?.rows || []);
    if (state.simulationLiveActive) {
      const accumulator = createLiveAnalysisAccumulator(state.ngImages);
      appendRowsToLiveAnalysisAccumulator(accumulator, rows);
      state.simulationLiveAccumulator = accumulator;
      applyAnalysisModel(liveAnalysisModel(accumulator), rows);
    } else {
      state.simulationLiveAccumulator = null;
      applyAnalysisModel(buildAnalysisModel(rows), rows);
    }
    scheduleAnalysisSnapshot();
    if (renderPage && state.page !== 'classification' && state.initialized) renderCurrentPage();
  }



  function renderCurrentPage() {
    if (!state.initialized) {
      $('#vq43-page').innerHTML = '<div class="vq43-empty"><div class="vq43-empty-card"><div class="vq43-empty-symbol">◌</div><h2>저장된 Input 확인 중</h2><p>분석 결과 파일과 실제 NG 폴더 연결 상태를 확인하고 있습니다.</p></div></div>';
      return;
    }
    if (state.page === 'main') renderDashboard();
    else if (state.page === 'analysis') renderAnalysis();
    else if (state.page === 'history') renderHistory();
    else if (state.page === 'simulation') renderSimulation();
    else if (state.page === 'settings') renderSettings();
    bindPageControls();
  }

  function emptyPage(title, description) {
    $('#vq43-page').innerHTML = `<div class="vq43-empty"><div class="vq43-empty-card"><div class="vq43-empty-symbol">▦</div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p><button class="vq43-btn vq43-btn-blue" style="margin-top:22px" data-vq-action="open-settings">Input 설정 열기</button></div></div>`;
    bindPageControls();
  }

  function rateBar(rate, red = false) {
    return `<div class="vq43-rate${red ? ' red' : ''}"><i style="width:${Math.max(0, Math.min(100, rate * 100))}%"></i></div>`;
  }


  function reportDateText(date = new Date()) {
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function reportFileName(date = new Date()) {
    const pad = (value) => String(value).padStart(2, '0');
    return `VisionQC_Summary_Report_${date.getFullYear()}${pad(date.getMonth()+1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  }

  function buildSummaryReportHtml(model, generatedAt = new Date()) {
    const baseName = value => String(value || '').split(/[\\/]/).pop();
    const unique = values => [...new Set(values.filter(Boolean))];
    const positions = model.positionSummaries.filter(item=>item.total || item.actualNg);
    const palette = ['#2878b8','#11a095','#8664c0','#d79932'];
    const colorFor = position=>palette[Math.max(0,positions.findIndex(p=>p.position===position))%palette.length];
    const reportFiles=[];
    const metadata = positions.map(item=>{
      const input = state.resultInputs[item.position] || {};
      const sources = model.records.filter(record=>record.position===item.position).flatMap(record=>record.sourceRows || []);
      const sameRun = input.simulationRunId && input.simulationRunId === state.simulationProgress?.simulationRunId;
      const csv = input.resultCsv || (sameRun ? state.simulationProgress?.resultCsv : '');
      const files = csv ? [baseName(csv)] : unique([input.fileName,...sources.map(row=>row.sourceFileName)].filter(name=>name && /\.csv$/i.test(name)).map(baseName));
      const workspaces = unique((model.remote?(model.workspaces||[]).filter(row=>row.position===item.position):sources).map(row=>baseName(row.workspaceName || row.workspaceKey)));
      reportFiles.push(...files);
      return `<tr><td style="color:${colorFor(item.position)}">${escapeHtml(item.position)}</td><td>${workspaces.length ? workspaces.map(escapeHtml).join('<br>') : '기록 없음'}</td></tr>`;
    }).join('');
    const tableRows = positions.map(item=>`<tr><td>${escapeHtml(item.position)}</td><td>${numberText(item.total)}</td><td>${numberText(item.ng)}</td><td class="ng">${rateText(item.ngRate)}</td><td>${numberText(item.actualNg)}</td><td>${numberText(item.detected)}</td><td class="miss">${numberText(item.misses)}</td>${positions.some(p=>p.unmatched)?`<td>${numberText(item.unmatched)}</td>`:''}</tr>`).join('');
    const tools = `<table class="tool-table"><thead><tr><th>Position</th><th>Tool</th><th>Threshold</th><th>NG</th><th>구성 비율</th></tr></thead><tbody>${model.positionToolSummaries.filter(item=>positions.some(p=>p.position===item.position)).map((item,pi)=>item.tools.map((tool,ti)=>`<tr style="--accent:${colorFor(item.position)};background:${pi%2?'#fff':'#f3f7fc'}"><td>${ti===0?escapeHtml(item.position):''}</td><td>${escapeHtml(tool.tool)}</td><td class="threshold">${Number(tool.threshold ?? getThreshold(item.position,tool.tool)).toFixed(4)}</td><td>${numberText(tool.ng)}</td><td><div class="tool-ratio"><i><em style="width:${Math.min(100,tool.rate*100)}%"></em></i><b>${rateText(tool.rate)}</b></div></td></tr>`).join('')).join('')}</tbody></table>`;
    const days = new Map();
    model.records.forEach(record=>{const date=dashboardDateForRecord(record);if(!date)return;const day=days.get(date)||{date,records:[]};day.records.push(record);days.set(date,day);});
    const daily=model.remote?(model.dailyUnit==='cell'?(model.daily||[]):[]):[...days.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(day=>{const counts=cellNgCounts(day.records);return {date:day.date,...counts,ngRate:counts.ng/counts.total};});
    const max=historyNgAxisMax(daily),w=700,h=230,top=44,bottom=55,left=55,plot=630;
    const charts=[];
    for(let offset=0;offset<daily.length;offset+=20){
      const shown=daily.slice(offset,offset+20);
      const x=i=>left+plot/20*((20-shown.length)/2+i+.5),y=r=>top+(h-top-bottom)*(1-r/max);
      const grid=[0,.25,.5,.75,1].map(r=>`<line x1="${left}" x2="${w-10}" y1="${y(max*r)}" y2="${y(max*r)}" stroke="#d9e2ee"/><text x="${left-8}" y="${y(max*r)+5}" text-anchor="end">${Number((max*r*100).toFixed(2))}%</text>`).join('');
      const lines=shown.slice(1).map((d,i)=>`<line x1="${x(i)}" x2="${x(i+1)}" y1="${y(shown[i].ngRate)}" y2="${y(d.ngRate)}" stroke="#d9465d" stroke-width="2"/>`).join('');
      const points=shown.map((d,i)=>`<circle data-date="${escapeHtml(d.date)}" cx="${x(i)}" cy="${y(d.ngRate)}" r="4" fill="#d9465d"/><text x="${x(i)}" y="${Math.max(15,y(d.ngRate)-9-(i%2?18:0))}" text-anchor="middle">${(d.ngRate*100).toFixed(1)}%</text><text x="${x(i)}" y="${h-38}" transform="rotate(-45 ${x(i)} ${h-38})" text-anchor="end">${escapeHtml(d.date.slice(5))}</text>`).join('');
      charts.push(`<section class="chart"><h2><i>2</i>날짜별 NG율 <small>${escapeHtml(shown[0].date)} ~ ${escapeHtml(shown.at(-1).date)}</small></h2><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="날짜별 NG율">${grid}${lines}${points}</svg></section>`);
    }
    const chart=charts.join('');
    const positionBars = `<section class="position-bars"><h3>Position별 NG율</h3>${positions.map(p=>`<div class="bar-row" style="--accent:${colorFor(p.position)}"><b>${escapeHtml(p.position)}</b><i><em style="width:${p.ngRate/Math.max(.01,...positions.map(p=>p.ngRate))*100}%"></em></i><strong>${rateText(p.ngRate)}</strong></div>`).join('')}</section>`;
    let cursor=0;
    const stops=positions.map(p=>{const start=cursor;cursor+=analysisMissCount(model)?p.misses/analysisMissCount(model)*100:0;return `${colorFor(p.position)} ${start}% ${cursor}%`;}).join(',');
    const missMix=analysisMissCount(model)?`<section class="miss-mix"><h3>미검 구성 비율</h3><div class="donut" style="background:conic-gradient(${stops})"><span><b>${numberText(analysisMissCount(model))}</b><small>미검</small></span></div><div class="legend">${positions.filter(p=>p.misses).map(p=>`<div style="--accent:${colorFor(p.position)}"><i></i><span>${escapeHtml(p.position)}</span><b>${numberText(p.misses)}건 · ${rateText(p.misses/analysisMissCount(model))}</b></div>`).join('')}</div></section>`:'';
    const missLists=positions.map(p=>{const ids=unique(model.misses.filter(m=>m.position===p.position).map(m=>m.cellId));return ids.length?`<section class="miss-list" style="--accent:${colorFor(p.position)}"><h2>${escapeHtml(p.position)} <small>${ids.length}개</small><button class="copy" onclick="navigator.clipboard.writeText(this.parentElement.nextElementSibling.textContent).then(()=>this.textContent='복사 완료').catch(()=>this.textContent='목록을 선택해 복사해 주세요')">Cell ID 복사</button></h2><pre>${escapeHtml(ids.join('\n'))}</pre></section>`:'';}).join('');
    const dateRange=model.remote&&model.dateRange?.firstDate?`${model.dateRange.firstDate} ~ ${model.dateRange.lastDate}`:daily.length?`${daily[0].date} ~ ${daily.at(-1).date}`:'날짜 기록 없음';
    const header = `<header><div class="report-brand"><b>VisionQC</b><h1>검사 요약 리포트</h1></div><div class="metadata"><dl><dt>생성 시각</dt><dd>${reportDateText(generatedAt)}</dd><dt>결과 파일</dt><dd>${unique(reportFiles).map(escapeHtml).join('<br>') || '저장된 로그 확인 불가'}</dd><dt>분석 기간</dt><dd>${escapeHtml(dateRange)}</dd></dl><table><thead><tr><th>Position</th><th>워크스페이스</th></tr></thead><tbody>${metadata}</tbody></table></div></header>`;
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${reportFileName(generatedAt)}</title><style>
    @page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;background:#e8edf5;color:#21354d;font:14px/1.4 Arial,"Malgun Gothic",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}.report{width:186mm;margin:16px auto;background:#fff;box-shadow:0 3px 20px #0002}.content{padding:6mm}header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;border-bottom:2px solid #143d70;padding-bottom:10px;margin-bottom:10px}.report-brand{flex:0 0 40%;padding-top:6px}.report-brand>b{font-size:14px;color:#143d70}h1{font-size:27px;margin:14px 0;color:#143d70;white-space:nowrap}.metadata{flex:1;min-width:0;background:#f3f7fc;border:1px solid #d8e2ee;border-radius:9px;padding:8px;font-size:13px}.metadata dl{display:grid;grid-template-columns:72px minmax(0,1fr);gap:3px;margin:0 0 5px}.metadata dt{font-weight:bold;color:#64748b}.metadata dd{margin:0;overflow-wrap:anywhere}.metadata table{font-size:13px}.metadata th,.metadata td{text-align:left;padding:2px 2px}.metadata th:first-child{width:30%}.metadata td:first-child{font-weight:bold}h2{font-size:18px;margin:14px 0 8px;color:#143d70;display:flex;align-items:center;gap:9px}h2>i{font-size:14px;font-style:normal;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;width:25px;height:25px;background:#143d70;color:#fff}h3{font-size:16px;color:#143d70;margin:0 0 14px}small{font-size:12px;font-weight:400;color:#64748b}.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:12px 0}.kpis div{border:1px solid #d8e2ee;border-left:4px solid #143d70;border-radius:7px;padding:8px}.kpis span{display:block;font-size:14px;color:#64748b}.kpis b{display:block;font-size:28px;color:#143d70;margin-top:4px}.kpis .ng{border-left-color:#d74a61}.kpis .ng b{color:#d74a61}.kpis .miss{border-left-color:#d98721}.kpis .miss b{color:#d98721}table{width:100%;border-collapse:collapse;font-size:14px;table-layout:fixed}th,td{border-bottom:1px solid #d8e2ee;padding:5px 5px;text-align:center;overflow-wrap:anywhere}th{background:#143d70;color:#fff;font-weight:bold}td:first-child,th:first-child{text-align:left}.metadata th{background:transparent;color:#64748b}.metadata tr:last-child td{border:0}.results tbody tr:nth-child(odd){background:#f3f7fc}.ng{color:#d74a61}.miss{color:#d98721}.threshold{font-weight:bold;color:#143d70}.comparisons{display:grid;grid-template-columns:1.35fr 1fr;gap:14px;margin:12px 0}.comparisons.single{grid-template-columns:1fr}.position-bars,.miss-mix{border:1px solid #d8e2ee;border-radius:9px;padding:12px}.bar-row{display:grid;grid-template-columns:90px minmax(0,1fr) 68px;gap:10px;align-items:center;margin:12px 0;font-size:13px}.bar-row>i,.tool-ratio>i{height:12px;background:#edf3fa;border-radius:4px;overflow:hidden}.bar-row em,.tool-ratio em{display:block;height:100%;background:var(--accent);border-radius:4px}.bar-row strong{color:var(--accent);text-align:right}.donut{width:80px;height:80px;border-radius:50%;display:grid;place-items:center;margin:0 auto 12px}.donut>span{width:56px;height:56px;border-radius:50%;background:#fff;text-align:center;display:flex;flex-direction:column;justify-content:center}.donut b{font-size:24px;color:#143d70}.legend>div{display:flex;gap:7px;align-items:center;margin:3px 0;font-size:12px}.legend i{width:8px;height:8px;background:var(--accent);border-radius:2px}.legend b{margin-left:auto;color:var(--accent)}.chart svg{width:100%;display:block;font-size:14px;fill:#64748b;border:1px solid #d8e2ee;border-radius:9px;padding:6px}.chart,.comparisons,.kpis{break-inside:avoid}.details{break-before:page;padding-top:4px}.tool-table th:nth-child(1){width:17%}.tool-table th:nth-child(2){width:23%}.tool-table th:nth-child(3){width:16%}.tool-table th:nth-child(4){width:10%}.tool-table th:nth-child(5){width:34%}.tool-table td{padding-top:3px;padding-bottom:3px}.tool-table td:first-child{color:var(--accent);font-weight:bold}.tool-ratio{display:flex;align-items:center;gap:8px}.tool-ratio i{flex:1;min-width:0;height:10px}.tool-ratio b{width:64px;color:var(--accent);font-size:13px}.ratio-note{font-size:12px;color:#64748b;margin:9px 0}.miss-lists{display:grid;grid-template-columns:1fr 1fr;gap:10px}.miss-lists.long{display:block}.miss-list{border:1px solid #d8e2ee;border-radius:8px;overflow:hidden;margin-bottom:12px}.miss-list h2{font-size:15px;color:var(--accent);background:#f3f7fc;padding:9px 12px;margin:0}.miss-list pre{font:16px/1.7 Consolas,"Malgun Gothic",monospace;margin:0;padding:8px 12px;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}.actions{position:sticky;top:0;display:flex;justify-content:flex-end;gap:10px;padding:10px;background:#10213a}button{font:inherit;border:1px solid #6683a8;border-radius:7px;padding:7px 12px;cursor:pointer}.actions button{background:#214d81;color:#fff}.copy{margin-left:auto;font-size:11px;padding:4px 6px;background:#fff;color:#214d81}thead{display:table-header-group}tr{break-inside:avoid}@media print{body{background:#fff}.actions,.copy{display:none}.report{width:auto;margin:0;box-shadow:none}.content{padding:0}h2,h3{break-after:avoid}.miss-list{overflow:visible}.miss-lists:not(.long) .miss-list{break-inside:avoid}}
    </style></head><body><div class="actions"><button onclick="window.close()">닫기</button><button onclick="window.print()">PDF로 저장</button></div><main class="report"><div class="content">${header}<div class="kpis"><div><span>검사 Cell</span><b>${numberText(model.uniqueCellCount)}</b></div><div class="ng"><span>NG Cell</span><b>${numberText(model.ngCellCount)}</b></div><div class="ng"><span>Cell NG율</span><b>${rateText(model.ngCellRate)}</b></div><div class="miss"><span>미검 Cell·Position</span><b>${numberText(analysisMissCount(model))}</b></div></div><section class="position-results"><h2><i>1</i>Position별 검사 결과</h2><table class="results"><thead><tr><th>Position</th><th>검사</th><th>NG</th><th>NG율</th><th>실제 NG</th><th>검출</th><th>미검</th>${positions.some(p=>p.unmatched)?'<th>미매칭</th>':''}</tr></thead><tbody>${tableRows}</tbody></table><div class="comparisons ${analysisMissCount(model)?'':'single'}">${positionBars}${missMix}</div></section>${chart}<section class="details"><h2><i>3</i>Tool별 NG 구성 · 적용 Threshold</h2>${tools}<p class="ratio-note">구성 비율 = Tool NG / Position NG</p>${missLists?`<h2><i>4</i>미검 Cell ID</h2><div class="miss-lists ${analysisMissCount(model)>20?'long':''}">${missLists}</div>`:''}</section></div></main></body></html>`;
  }

  async function exportSummaryReport() {
    const model = state.page === 'main' ? state.dashboardModel || state.model : state.model;
    if (!model || !analysisRecordCount(model)) {
      showToast('리포트로 내보낼 분석 결과가 없습니다.', true);
      return;
    }
    const reportWindow = window.open('', '_blank', 'width=1280,height=900');
    if (!reportWindow) {
      showToast('리포트 창이 차단되었습니다. 브라우저 팝업 허용을 확인하십시오.', true);
      return;
    }
    const now = new Date();
    reportWindow.opener = null;
    let reportModel=model;
    if(model.remote){
      const remote=state.remoteAnalysis;
      reportWindow.document.body.textContent='에이전트에서 리포트 정보를 준비하고 있습니다…';
      try{
        const datePage=(await analysisApi('dates',{analysisId:remote.analysisId,allDates:true})).page;
        if(!datePage||datePage.rows.length!==Number(datePage.count))throw new Error(`전체 날짜 리포트를 위해 Agent ${EXPECTED_AGENT_VERSION}로 업데이트한 뒤 다시 생성하세요.`);
        const misses=[];
        // A summary PDF must not allocate millions of DOM nodes. Large ID lists stay in
        // the lossless streaming CSV export, with an explicit count in the report.
        if(analysisMissCount(model)<=5000){
          for(const position of model.positionSummaries.filter(p=>p.misses)){
            let afterDay='',afterCell='';
            do{
              const page=(await analysisApi('misses',{analysisId:remote.analysisId,date:state.dashboardDate,position:position.position,afterDay,afterCell,pageSize:500})).page;
              if(!page)throw new Error('미검 목록 갱신 중입니다. 다시 시도하세요.');
              misses.push(...page.records);if(!page.hasMore)break;
              if(page.nextDay===afterDay&&page.nextCell===afterCell)throw new Error('미검 목록 페이지가 진행되지 않습니다.');
              afterDay=page.nextDay;afterCell=page.nextCell;
            }while(true);
          }
          if(misses.length!==analysisMissCount(model))throw new Error('리포트 미검 수량이 변경되었습니다. 다시 생성하세요.');
        }
        if(state.remoteAnalysis!==remote)throw new Error('분석 결과가 교체되었습니다.');
        reportModel={...model,misses,daily:datePage.rows};
      }catch(error){reportWindow.document.body.textContent=`리포트 생성 실패: ${error.message}`;showToast(error.message,true);return;}
    }
    reportWindow.document.open();
    let reportHtml=buildSummaryReportHtml(reportModel, now);
    if(model.remote&&analysisMissCount(model)>5000)reportHtml=reportHtml.replace('</main>',`<section style="padding:24px"><h2>미검 Cell ID ${numberText(analysisMissCount(model))}건</h2><p>대용량 미검 목록은 대시보드의 ‘선택 Position 미검 CSV’에서 전체 건수를 저장할 수 있습니다. 이 요약 리포트의 검사·미검 수량과 비율은 전체 데이터를 기준으로 집계했습니다.</p></section></main>`);
    reportWindow.document.write(reportHtml);
    reportWindow.document.close();
    showToast('요약 리포트를 열었습니다. PDF로 저장 버튼을 누르십시오.');
  }

// Image identity never uses Cell ID, processed Crop path, or a bare filename.
function originalKey(path) {
  return String(path || '').replaceAll('\\','/').replace(/[A-Z]/g,c=>c.toLowerCase());
}
function originalVerdict(values) {
  if (!values.length || values.some(x=>x!=='NG' && x!=='OK')) return 'UNKNOWN';
  return values.includes('NG')?'NG':'OK';
}
function originalDecode(row) {
  if (!row.payload) return row;
  try {
    const log=JSON.parse(row.payload);
    if (originalKey(log.sourcePath)!==originalKey(row.path) || !row.path || log.position!==row.position ||
        Number(log.ordinal)!==Number(row.seq) || !log.values || typeof log.values!=='object') throw Error();
    return {...row,payload:undefined,log};
  } catch { return {...row,payload:undefined,log:{status:'연결 불가',values:{}}}; }
}
function originalGroups(rows) {
  const groups=new Map();
  for (const raw of rows) {
    const row=originalDecode(raw);
    const path=originalKey(row.path);
    const key=path && row.processed && row.processed!==row.path ? JSON.stringify([row.position||'',path]) : {};
    if (!groups.has(key)) groups.set(key,{path:row.path,seq:row.seq,cell:row.cell,parts:[]});
    groups.get(key).parts.push(row);
  }
  const seen=new Set(),ambiguous=new Set();
  for(const g of groups.values()){
    const path=originalKey(g.path);
    if(seen.has(path))ambiguous.add(path);
    seen.add(path);
  }
  return Array.from(groups.values(),g=>({...g,ambiguous:ambiguous.has(originalKey(g.path)),result:originalVerdict(g.parts.map(p=>p.result))}));
}
function originalStats(groups) {
  const total=groups.length,ng=groups.filter(x=>x.result==='NG').length,ok=groups.filter(x=>x.result==='OK').length;
  return {total,ng,ok,unknown:total-ok-ng};
}
function originalCompare(a,b) {
  const index=items=>{
    const map=new Map();
    for(const g of items){
      const k=originalKey(g.path);
      if(/^(?:[a-z]:\/|\/)/.test(k))map.set(k,g.ambiguous||map.has(k)?null:g);
    }
    return map;
  };
  const left=index(a),right=index(b);
  let both=0,changed=0,unknown=0;
  for (const [key,g] of left) {
    if (!g||!right.get(key)) continue;
    const other=right.get(key);
    both++;
    if (g.result==='UNKNOWN'||other.result==='UNKNOWN') unknown++;
    else if (g.result!==other.result) changed++;
  }
  return {both,changed,onlyA:a.length-both,onlyB:b.length-both,unknown};
}
function originalTruth(groups,truth) {
  let falsePositive=0,miss=0,positive=0,negative=0;
  const seen=new Set(),duplicates=new Set();
  for(const g of groups){
    const key=originalKey(g.path);
    if(seen.has(key))duplicates.add(key);
    seen.add(key);
  }
  for (const g of groups) {
    if(g.ambiguous||duplicates.has(originalKey(g.path)))continue;
    const actual=g.path && truth.get(originalKey(g.path));
    if (g.result==='UNKNOWN') continue;
    if (actual==='OK') { negative++; if(g.result==='NG') falsePositive++; }
    if (actual==='NG') { positive++; if(g.result==='OK') miss++; }
  }
  return {falsePositive,miss,positive,negative};
}
function originalParseValue(v) {
  if (typeof v==='string' && (v.startsWith('[')||v.startsWith('{'))) {
    try {return JSON.parse(v);} catch {return v;}
  }
  return v;
}
// RuntimeLogField.Key = path | metric [ | kind ]. A malformed key cannot prove a binding.
function originalLogKey(key) {
  const parts=key.split('|');
  const [path,metric,kind='']=parts;
  if(parts.length<2||parts.length>3||path.split('/').some(x=>/^[\u0009-\u000D\u0020\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*$/.test(x))||
      (parts.length===3&&kind!=='green'&&kind!=='blue')||
      !/^(?:count|maxArea|representativeScore|maxScore|meanScore|bestTag|sdk\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)$/.test(metric))return null;
  return {path,metric,kind,id:kind?path+'|'+kind:path};
}
function originalSdk(group,path,metric,kind='') {
  const key=path+'|'+metric+(kind?'|'+kind:'');
  if(metric==='count'){
    const counts=group.parts.map(p=>p.log?.values?.[key]).map(v=>
      typeof v==='string'&&/^\d+$/.test(v)?Number(v):v);
    if(!counts.length||counts.some(n=>!Number.isSafeInteger(n)||n<0))return [];
    if(new Set(group.parts.map(p=>JSON.stringify([p.position,p.workspace]))).size!==1)return [];
    const sum=counts.reduce((a,b)=>a+b,0);
    return Number.isSafeInteger(sum)?[sum]:[];
  }
  return group.parts.flatMap(p=>{
    const v=p.log?.values?.[key];
    return v==null?[]:[originalParseValue(v)];
  });
}
function originalCatalog(groups) {
  const map=new Map(),rawNames=new Map(),scopes=new Map(),blocked=new Set();
  function observe(name,p){
    const scope=JSON.stringify([p.position,p.workspace]);
    if(scopes.has(name)&&scopes.get(name)!==scope)blocked.add(name);
    scopes.set(name,scope);
  }
  const byPart=new Map();
  let malformed=false;
  for(const g of groups)for(const p of g.parts){
    const ids=new Set();
    byPart.set(p,ids);
    if(p.log?.status==='연결 불가')malformed=true;
    for(const key of Object.keys(p.log?.values||{})){
      const parsed=originalLogKey(key);
      if(!parsed){malformed=true;continue;}
      const {path,metric,kind,id}=parsed,name=path.split('/').pop();
      ids.add(id);
      observe(name,p);
      if(!map.has(id))map.set(id,{id,path,kind,metrics:new Set(),base:false});
      map.get(id).metrics.add(metric);
      if(rawNames.has(name)&&rawNames.get(name)!==id)blocked.add(name);
      rawNames.set(name,id);
    }
  }
  // Keep SDK fields visible when a legacy name alone cannot identify their stage.
  if(!malformed)for(const g of groups)for(const p of g.parts){
    const seen=new Set();
    for(const t of p.tools||[]){
      observe(t.name,p);
      const id=rawNames.get(t.name);
      if(seen.has(t.name)||(id&&!byPart.get(p).has(id)))blocked.add(t.name);
      seen.add(t.name);
    }
  }
  if(!malformed)for(const g of groups)for(const p of g.parts)for(const t of p.tools||[]){
    if(blocked.has(t.name))continue;
    const id=rawNames.get(t.name)||t.name;
    if(!map.has(id))map.set(id,{id,path:t.name,kind:'',metrics:new Set(),base:false});
    const e=map.get(id);
    e.base=true;e.name=t.name;
  }
  return Array.from(map.values(),e=>({...e,metrics:[...e.metrics]}));
}
function originalTool(g,entry) {
  const tools=entry?.base?g.parts.flatMap(p=>(p.tools||[]).filter(t=>t.name===entry.name)):[];
  const complete=entry?.base && g.parts.every(p=>(p.tools||[]).some(t=>t.name===entry.name));
  return {result:complete?originalVerdict(tools.map(t=>t.result)):'UNKNOWN',scores:tools.map(t=>t.score).filter(Number.isFinite),tools};
}
// Same direction as legacy NG filtering. This is a tool-only preview, never a new chain verdict.
function originalPolicy(group,name,threshold) {
  const {tools,result}=originalTool(group,{base:true,name});
  if(result==='UNKNOWN')return result;
  return originalVerdict(tools.map(t=>t.result!=='NG'?t.result:!Number.isFinite(t.score)?'UNKNOWN':t.score>=threshold?'NG':'OK'));
}
function originalAccept(previous,next) {
  return !previous || next.attempt>previous.attempt ||
    (next.attempt===previous.attempt && next.revision>previous.revision && !previous.terminal);
}
function originalLabels(text) {
  const labels=new Map();
  for(const line of text.replace(/^\uFEFF/,'').split(/\r?\n/)) {
    if(!line.trim()) continue;
    const m=line.match(/^(.+)[,\t](OK|NG)$/i);
    if(!m) throw Error('정답은 한 줄에 전체 경로와 OK 또는 NG를 쉼표로 구분하세요.');
    const key=originalKey(m[1].replace(/^"|"$/g,''));
    if(!/^(?:[a-z]:\/|\/)/.test(key)||labels.has(key)) throw Error('전체 경로 누락 또는 정답 중복입니다.');
    labels.set(key,m[2].toUpperCase());
  }
  return labels;
}

const obEsc=value=>escapeHtml(String(value??''));
const obRate=(n,total)=>total?(100*n/total).toFixed(1)+'%':'산출 불가';
const obNum=value=>Number.isFinite(value)?String(Number(value.toFixed(6))):'—';
const obSource={current:'최근 Cognex',neurocle:'최근 Neurocle',history:'저장 이력',local:'현재 Web 입력'};
const obSettings={source:'',run:'',tool:'',selection:'',offset:0,position:'',verdict:'',search:''};
let obSerial=0;
let obRefresh=null;
const obPrefs=new Map();
function obOptions(items,selected) {
  return items.map(([id,label])=>`<option value="${obEsc(id)}" ${id===selected?'selected':''}>${obEsc(label)}</option>`).join('');
}
const obCountUnit='Red는 결함 영역, Blue는 특징, Green은 검사 View를 셉니다. 정상 분류도 포함되므로 NG 건수와 구분하세요. 같은 위치·Workspace의 Crop은 합산하며 값이 누락·유효하지 않거나 Workspace가 섞인 원본은 제외합니다.';
const obCardHelp={
  '조회 원본':'현재 검색 조건에 맞는 전체 원본 수입니다. 한 원본에서 나온 여러 Crop은 한 장으로 셉니다.',
  '최종 OK':'조회한 원본 중 최종 판정이 OK인 수입니다.',
  '최종 NG':'최종 NG 원본 수입니다. NG율은 NG 수를 OK와 NG의 합으로 나눕니다. 미판정은 제외합니다.',
  '미판정':'오류 또는 결과 누락 등으로 최종 OK·NG를 정하지 못한 원본 수입니다.',
  '실행 처리량':'실행 범위의 원본 수를 경과 시간(초)으로 나눈 값입니다.',
  '툴 NG':'현재 페이지에서 선택한 툴이 NG인 원본 수입니다.',
  '관측값이 있는 원본':'현재 페이지에서 count가 1 이상인 원본 수입니다. '+obCountUnit,
  '관측 합계':'현재 페이지에서 유효한 count를 모두 더한 값입니다. '+obCountUnit
};
function obCard(label,value,note='') {
  return `<div data-vq-tooltip="${obEsc(obCardHelp[label])}"><small>${obEsc(label)}</small><strong>${obEsc(value)}</strong><small>${obEsc(note)}</small></div>`;
}
function obLocal() {
  const rows=[];
  for(const input of Object.values(state.resultInputs||{})) for(const r of input.rows||[]) rows.push({
    seq:rows.length+1,path:r.fullPath,processed:r.processedPath,file:r.sourceFileName,position:r.position,cell:r.cellId,
    result:r.totalResult,workspace:r.workspaceName,tools:Object.entries(r.tools||{}).map(([name,t])=>({name,result:t.result,score:t.score}))
  });
  return rows;
}
function obName(g) {
  return String(g.path||g.parts[0].file||'경로 없음').split(/[\\/]/).pop();
}
function obField(g,entry,field) {
  if(field==='reason') return g.parts.map(p=>p.reason).filter(Boolean);
  if(field==='score') return originalTool(g,entry).scores;
  if(field==='verdict') return [originalTool(g,entry).result];
  if(!entry) return [];
  return originalSdk(g,entry.path,field,entry.kind);
}
function obFmt(values) {
  return values.map(v=>typeof v==='number'?obNum(v):typeof v==='string'?v:JSON.stringify(v)).join(' / ')||'—';
}
const obLabels={score:'판정 점수',verdict:'툴 판정',reason:'처리 결과',count:'관측 수',bestTag:'분류명','sdk.Score':'검사 점수','sdk.BestTag.Name':'분류명','sdk.BestTag.Score':'분류 점수','sdk.Tags.Score':'분류별 점수','sdk.Scores':'클래스별 점수','sdk.ROI':'검사 영역','sdk.Marking.Duration':'처리시간 (SDK)','sdk.Regions.Area':'결함 면적','sdk.Features.Position':'검출 위치'};
// Log keys identify a pipeline stage, not the SDK tool type.
function obMetricHelp(field,entry) {
  const help=metricHelp(field);
  return help && entry?.kind ? entry.kind+' 단계 · '+help : help;
}
function obFieldLabel(f) {return obLabels[f]||f.replace(/^sdk\./,'');}
function obFields(entry,mode) {
  const keys=entry?.metrics||[];
  const priority=['sdk.Score','sdk.BestTag.Name','sdk.BestTag.Score','bestTag','count','sdk.Features.Score'];
  return [...new Set([...priority.filter(k=>keys.includes(k)),...(entry?.base?['verdict','score']:[]),...(mode==='blue'||mode==='integrated'?['reason']:[]),...keys])];
}
function obChart(groups,entry,metric) {
  if(!metric) return '';
  const values=groups.map(g=>obField(g,entry,metric));
  const valid=values.filter(v=>v.length===1&&['string','number','boolean'].includes(typeof v[0])).map(v=>v[0]);
  if(!valid.length) return '<p>배열·좌표와 다중 결과는 원본별 상세에서 확인하세요. 임의로 평균을 내지 않습니다.</p>';
  const bins=new Map();
  const numeric=valid.every(Number.isFinite);
  const min=numeric?Math.min(...valid):0,max=numeric?Math.max(...valid):0;
  const bucket=numeric && new Set(valid).size>8 && max>min;
  const label=v=>{
    if(!bucket) return String(v);
    const step=(max-min)/6, n=Math.min(5,Math.floor((v-min)/step));
    return '['+obNum(min+n*step)+', '+obNum(min+(n+1)*step)+(n===5?']':')');
  };
  values.forEach((v,i)=>{
    if(v.length!==1||!['string','number','boolean'].includes(typeof v[0]))return;
    const k=label(v[0]);
    if(!bins.has(k))bins.set(k,[]);
    bins.get(k).push(i);
  });
  return `<small>원본당 단일값 ${valid.length} / ${groups.length}장 · 막대를 누르면 해당 원본만 표시</small><div class="ob-bars">`+
    [...bins.entries()].sort((a,b)=>numeric?values[a[1][0]][0]-values[b[1][0]][0]:b[1].length-a[1].length).map(([k,ids])=>
      `<button data-ids="${ids.join(',')}"><span>${obEsc(k)}</span><i style="width:${ids.length/valid.length*100}%"></i><b>${ids.length}장</b></button>`).join('')+'</div>';
}
function obLogStatus(g) {
  const statuses=[...new Set(g.parts.map(p=>p.log?.status||'기록 없음'))];
  return statuses.join(' / ');
}
function obDetail(g,entry,fields,host,canPreview) {
  const e=obEsc;
  const active=entry?.path;
  const toolRows=g.parts.flatMap(p=>(p.tools||[]).map(t=>[t.name,t.result,t.score,p.position]));
  const roi=entry?originalSdk(g,active,'sdk.ROI',entry.kind).flat():[];
  const metadata=g.parts.flatMap(p=>Object.entries(p.log?.values||{}).filter(([k])=>{const parsed=originalLogKey(k);return parsed&&(!active||parsed.id===entry.id);})
    .map(([k,v])=>[p.position,k,originalParseValue(v)]));
  const errors=g.parts.flatMap(p=>p.log?.errors||[]);
  host.innerHTML=`<header><b>원본 #${e(g.seq)} · ${e(g.result)}</b><small>기록 ${e(obLogStatus(g))}</small></header>
    <div class="ob-path">${e(g.path||obName(g))}</div>
    <small>Cell ID ${e(g.cell||'—')} · ${g.parts.length}개 처리 행 · ${e([...new Set(g.parts.map(p=>p.position))].join(', '))}</small>
    <div class="ob-preview"></div>
    <div class="ob-pairs">${fields.map(k=>`<div><span data-vq-tooltip="${e(obMetricHelp(k,entry))}">${e(obFieldLabel(k))}</span><b>${e(obFmt(obField(g,entry,k)).slice(0,220))}</b></div>`).join('')}</div>
    <h4>원본 판정 경로</h4>${toolRows.map(([name,result,score,pos])=>`<div class="ob-line"><span>${e(pos)} · ${e(name)}</span><b>${e(result)}　${obNum(score)}</b></div>`).join('')||'<small>판정 Tool 없음</small>'}
    ${errors.length?'<p role="alert">'+e(errors.map(x=>x.key+' '+x.code).join(' · '))+'</p>':''}
    <details><summary>원본 / Crop 경로와 SDK 값</summary><pre></pre></details>`;
  host.querySelector('pre').textContent=JSON.stringify({inputs:g.parts.map(p=>({position:p.position,crop:p.processed,reason:p.reason})),metadata,errors},null,2);
  const preview=host.querySelector('.ob-preview');
  if(!g.path||!canPreview){preview.textContent='원본 경로를 확인할 수 없거나 외부 입력입니다.';return;}
  preview.innerHTML='<button type="button">원본 보기'+(roi.length?' · 선택 Tool 검사 영역':'')+'</button><small>현재 경로 파일 · 검사 당시와 동일 여부 미확인</small>';
  preview.querySelector('button').onclick=async()=>{
    preview.textContent='원본 읽는 중…';
    try {
      const image=await agentFetch('/api/image/preview',{method:'POST',timeout:30000,body:{imagePath:g.path,maxDimension:1600}});
      if(!preview.isConnected)return;
      const {sourceWidth:w,sourceHeight:h}=image;
      if(!image.ok||!image.dataUrl?.startsWith('data:image/jpeg;base64,')||![w,h].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error(image.error||'원본 크기 확인 실패');
      const shapes=[];
      if(roi.length) for(const v of roi) {
        try { shapes.push('<polygon points="'+roiCorners(v).join(' ')+'" fill="#32d9ef1f" stroke="#32d9ef" vector-effect="non-scaling-stroke" stroke-width="2"/>'); } catch {}
      }
      preview.innerHTML=`<svg viewBox="0 0 ${w} ${h}" aria-label="원본"><image width="${w}" height="${h}"/>${shapes.join('')}</svg><small>현재 파일 · 원본 동일성 미확인 · View 경계 ${shapes.length}/${roi.length} · 마스크 제외</small>`;
      preview.querySelector('image').setAttribute('href',image.dataUrl);
    } catch(err){preview.textContent=err.message;}
  };
}
function obExplore(host,groups,run,describe,compare,analysis) {
  const s=obSettings,e=obEsc;
  const catalog=originalCatalog(analysis.local||groups);
  // An unqualified metric in a mixed log has no recoverable stage.
  const qualified=new Set(catalog.filter(x=>x.kind).map(x=>x.path));
  const stage=x=>x.kind||(qualified.has(x.path)?'단계 미지정':'');
  const live=run.status==='running';
  const chosen=catalog.find(x=>x.id===s.tool)||catalog[0];
  s.tool=chosen?.id||'';
  const fields=obFields(chosen,run.mode);
  const profile='visionqc.original.v1.'+JSON.stringify([run.mode,s.position,groups[0]?.parts[0]?.workspace,s.tool,fields]);
  let saved=obPrefs.get(profile);
  try { saved=saved||JSON.parse(localStorage.getItem(profile)||'null'); } catch {}
  let visible=Array.isArray(saved)?saved.filter(f=>fields.includes(f)):fields.slice(0,3);
  if(!visible.length)visible=fields.slice(0,3);
  const draw=()=>{
    const metric=visible[0];
    const stats=originalStats(groups);
    const toolStats=originalStats(groups.map(g=>originalTool(g,chosen)));
    const grouping=groups.map(g=>obField(g,chosen,'count'));
    const counts=grouping.filter(v=>v.length===1&&Number.isFinite(v[0])).map(v=>v[0]);
    const chart=metric?obChart(groups,chosen,metric):'';
    const ng=groups.filter(g=>g.parts.some(p=>p.log&& !['OK','NO_REGION','NOT_APPLICABLE','NOT_SELECTED'].includes(p.log.status))).length;
    host.innerHTML=`<div class="ob-scope">${e(describe)} · 기록 주의 ${ng}장</div>
      <div class="ob-grid"><aside><strong>Tool 선택</strong>
      ${catalog.map((x,i)=>`<button data-tool="${i}" aria-pressed="${x===chosen}" data-vq-tooltip="${e(x.path)}${stage(x)?' · '+e(stage(x)):''} 툴의 기록과 분포를 확인합니다. 원본의 최종 판정은 바뀌지 않습니다." style="padding-left:${10+Math.min(4,x.path.split('/').length-1)*12}px">${x.path.includes('/')?'↳ ':''}${e(x.path.split('/').pop())}${stage(x)?' · '+e(stage(x)):''}</button>`).join('')||'<small>검사 결과</small>'}
      </aside><section><header><b>${e(chosen?chosen.path+(stage(chosen)?' · '+stage(chosen):''):run.mode)}</b><small>${e(run.mode)} · ${stats.total}장</small></header>
      ${chosen&&!chosen.base?'<small>SDK 기록 전용 · 툴 판정 연결 근거가 없어 가상 판정은 제공하지 않습니다.</small>':''}
      <div class="ob-kpi">${chosen?.base?obCard('툴 NG',toolStats.ng+'장','유효 '+(toolStats.ng+toolStats.ok)+'장'):''}
      ${counts.length?obCard('관측값이 있는 원본',counts.filter(n=>n>0).length+'장','유효 '+counts.length+'장')+obCard('관측 합계',counts.reduce((a,b)=>a+b,0)+'개','원본 수와 별도'):''}</div>
      <details class="ob-fields"><summary>표시 항목 · ${visible.length}개 선택</summary><p>선택한 첫 항목으로 분포를 그립니다. ↑로 맨 앞으로 옮길 수 있습니다. 미기록 SDK 값은 다음 실행의 체인 설정에서 선택하세요.</p>
      <div>${fields.map((f,i)=>`<label data-vq-tooltip="${e(obMetricHelp(f,chosen))}"><input type="checkbox" data-field="${i}" ${visible.includes(f)?'checked':''}>${e(obFieldLabel(f))} <small>${e(f)}</small><button type="button" data-first="${i}" aria-label="${e(f)} 맨 앞으로">↑</button></label>`).join('')}</div>
      <button data-reset>추천 구성 복원</button><output></output></details>
      <h4>${e(obFieldLabel(metric||''))} 분포</h4>${chart}
      <div class="ob-line"><b>원본 목록</b><button data-all>분포 필터 해제</button></div><div class="ob-list"></div>
      </section><section class="ob-detail"></section></div>
      ${live?'<p>진행 중에는 잠정 집계만 표시합니다. 실행 종료 후 가상 판정·정답 대조·이력 비교를 사용할 수 있습니다.</p>':''}
      <details class="ob-analysis" ${live?'hidden':''}><summary>분석 · 가상 임계값 / 정답 대조 / 실행 비교</summary>
        <p>정답과 실행 비교는 필터 전체 기준 · 아래 분석은 원판정과 저장된 이력을 변경하지 않습니다.</p>
        ${chosen?.base?`<label>기존 NG 중 판정 점수가 다음 값 이상인 경우만 NG 유지 <input type="number" step="0.01" value="0.5" class="ob-cut"></label><output class="ob-what"></output><small>선택 툴 한정 · 점수 없는 NG는 미확정 · 체인 재추론 제외</small>`:''}
        <p>검수 정답 불러오기 · 헤더 없는 UTF-8, 한 줄에 원본 전체 경로,OK 또는 NG</p><input type="file" class="ob-truth" accept=".csv,.txt,.tsv"><output class="ob-matrix"></output>
        <p>저장 실행과 대조 · 동일 경로 기준, 파일 내용 변경 여부는 확인할 수 없습니다.</p><div class="ob-baseline"></div>
      </details>`;
    const find=q=>host.querySelector(q);
    function list(ids) {
      const box=find('.ob-list');
      box.innerHTML=ids.map(i=>`<button data-row="${i}" title="${e(groups[i].path)}"><b>#${e(groups[i].seq)}</b><span>${e(obName(groups[i]))}</span><span>${e(obFmt(obField(groups[i],chosen,metric)).slice(0,40))}</span><strong>${e(groups[i].result)}</strong></button>`).join('')||'일치 원본 없음';
      const select=i=>{
        const g=groups[i];
        if(!g)return;
        s.selection='#'+g.seq;
        for(const b of box.querySelectorAll('[data-row]'))b.setAttribute('aria-pressed',String(Number(b.dataset.row)===i));
        obDetail(g,chosen,visible,find('.ob-detail'),s.source!=='local'&&run.source==='simulation');
      };
      box.onclick=event=>{const b=event.target.closest('[data-row]');if(b)select(Number(b.dataset.row));};
      select(ids.find(i=>('#'+groups[i].seq)===s.selection)??ids[0]);
      const selected=box.querySelector('[aria-pressed=true]');
      if(selected)box.scrollTop=selected.offsetTop-box.offsetTop;
    }
    find('[data-all]').onclick=()=>list(groups.map((_,i)=>i));
    find('[data-all]').click();
    for(const b of host.querySelectorAll('[data-ids]'))b.onclick=()=>list(b.dataset.ids.split(',').map(Number));
    for(const b of host.querySelectorAll('[data-tool]'))b.onclick=()=>{
      s.tool=catalog[Number(b.dataset.tool)].id;
      obExplore(host,groups,run,describe,compare,analysis);
    };
    const save=()=>{
      obPrefs.set(profile,visible);
      let warning='';
      try {localStorage.setItem(profile,JSON.stringify(visible));}catch{warning='브라우저 저장 실패 · 이번 세션에만 적용';}
      draw();find('.ob-fields').open=true;find('.ob-fields output').textContent=warning;
    };
    for(const b of host.querySelectorAll('[data-field]'))b.onchange=()=>{
      const f=fields[Number(b.dataset.field)];
      if(!b.checked&&visible.length===1){b.checked=true;find('.ob-fields output').textContent='한 항목 이상 선택하세요.';return;}
      visible=b.checked?[...visible,f]:visible.filter(k=>k!==f);save();
    };
    for(const b of host.querySelectorAll('[data-first]'))b.onclick=()=>{
      const f=fields[Number(b.dataset.first)];visible=[f,...visible.filter(k=>k!==f)];save();
    };
    find('[data-reset]').onclick=()=>{visible=fields.slice(0,3);save();};
    if(live){ find('.ob-analysis').remove(); return; }
    const cut=find('.ob-cut');
    if(cut) {
      cut.oninput=()=>{
        const threshold=cut.valueAsNumber;
        const x=originalStats((analysis.local||groups).map(g=>({result:originalPolicy(g,chosen.name,threshold)})));
        find('.ob-what').textContent=Number.isFinite(threshold)?'가상 NG '+x.ng+'장 · OK '+x.ok+'장 · 미확정 '+x.unknown+'장':'숫자를 입력하세요.';
      };
      cut.oninput();
      if(analysis.full){
        const calculate=document.createElement('button');
        calculate.disabled=!analysis.stageKeys;
        calculate.textContent=analysis.stageKeys?'필터 전체에 가상 기준 적용':'전체 분석은 단계 구분을 지원하는 Agent가 필요합니다';
        cut.parentElement.after(calculate);
        const localInput=cut.oninput;
        cut.oninput=()=>{localInput();find('.ob-what').textContent='현재 페이지 · '+find('.ob-what').textContent;};
        cut.oninput();
        calculate.onclick=async()=>{
          const result=find('.ob-what'),value=cut.value;
          if(!Number.isFinite(cut.valueAsNumber))return;
          calculate.disabled=cut.disabled=true;
          try {
            const x=await analysis.fetch({tool:chosen.name,toolPath:chosen.path,toolKind:chosen.kind,cut:value});
            result.textContent='전체 '+x.total+'장 · 가상 NG '+x.ng+'장 · OK '+x.good+'장 · 미확정 '+x.unknown+'장';
          }catch(err){result.textContent=err.message;}
          finally{calculate.disabled=cut.disabled=false;}
        };
      }
    }
    let truthRequest=0;
    const matrix=find('.ob-matrix');
    find('.ob-truth').onchange=async event=>{
      const request=++truthRequest;
      const file=event.target.files[0];
      matrix.textContent=file?'정답 대조 중…':'';
      if(!file)return;
      try {
        if(file.size>16777216)throw Error('정답 파일은 16 MiB 이하로 선택하세요.');
        const labels=originalLabels(await file.text());
        if(request!==truthRequest)return;
        const x=!analysis.local?await analysis.fetch({labels:[...labels]}):originalTruth(analysis.local||groups,labels);
        if(request!==truthRequest)return;
        matrix.textContent='판정·정답 유효 '+(x.positive+x.negative)+'/'+(x.total??analysis.local?.length??groups.length)+'장 · 미검 '+x.miss+'/'+x.positive+' ('+obRate(x.miss,x.positive)+') · 과검 '+x.falsePositive+'/'+x.negative+' ('+obRate(x.falsePositive,x.negative)+') · 매칭 부분집합 기준';
      }catch(err){if(request===truthRequest)matrix.textContent=err.message;}
    };
    compare(find('.ob-baseline'),groups);
  };
  draw();
}
function mountOriginalBoard(page) {
  const s=obSettings,token=++obSerial;
  const mode=state.simulationMode;
  if(!s.source||s.lastMode!==mode) {
    s.lastMode=mode;
    s.source=mode==='neurocle'?'neurocle':'current';
    s.run='';
  }
  const host=document.createElement('section');
  host.className='ob-board';
  host.dataset.mode=mode;
  host.dataset.run=state.simulationProgress?.simulationRunId||'';
  page.prepend(host);
  host.innerHTML=`<header><div><small>VISIONQC　/　ORIGINALS</small><h2>원본 이미지 대시보드</h2></div><button data-reload>새로 고침</button></header>
    <div class="ob-controls"><select aria-label="결과 출처" data-source>${obOptions(Object.entries(obSource),s.source)}</select><select aria-label="실행" data-run></select>
    <select aria-label="Position" data-pos></select><select aria-label="최종 판정" data-verdict>${obOptions([['','모든 판정'],['NG','최종 NG'],['OK','최종 OK'],['UNKNOWN','미판정']],s.verdict)}</select>
    <input type="search" placeholder="원본 경로 검색 후 Enter" aria-label="원본 경로" value="${obEsc(s.search)}"></div>
    <output role="status"></output><div class="ob-stats ob-kpi"></div><div class="ob-page"></div><div class="ob-body"></div>`;
  const find=q=>host.querySelector(q),out=find('output'),body=find('.ob-body'),source=find('[data-source]'),runs=find('[data-run]'),pos=find('[data-pos]');
  const active=()=>host.isConnected&&token===obSerial;
  const query=async payload=>{
    const data=await agentFetch('/api/dashboard/originals',{method:'POST',timeout:25000,body:payload});
    if(!data?.ok)throw Error(data?.error||'원본 조회를 지원하는 Agent를 확인하세요.');
    return data;
  };
  const label=r=>[r.mode,r.started?.slice(0,19).replace('T',' ')+' UTC',r.status,r.id.slice(0,8)].join(' · ');
  let version=0,last=null;
  const reset=()=>{s.offset=0;s.position=s.search=s.verdict=s.selection=s.tool='';find('input').value='';find('[data-verdict]').value='';};
  const refresh=async (poll=false)=>{
    const revision=++version;
    const current=()=>active()&&revision===version;
    clearTimeout(obRefresh);
    if(!poll) {
      out.textContent='원본 조회 중…';body.replaceChildren();find('.ob-stats').replaceChildren();find('.ob-page').replaceChildren();
    }
    const local=s.source==='local';
    try {
      const localRows=local?obLocal():[];
      const list=local?[{id:'web',mode:localRows[0]?.workspace||'Web',status:'local'}]:(await query({source:s.source})).runs||[];
      if(!current())return;
      const run=list.find(x=>x.id===s.run)||list[0];
      runs.innerHTML=obOptions(list.map(r=>[r.id,local?'현재 Web 입력':label(r)]),run?.id);
      if(!run) {
        out.textContent='조회할 실행이 없습니다. 저장 이력 또는 현재 Web 입력을 선택하세요.';
        pos.replaceChildren();body.replaceChildren();find('.ob-stats').replaceChildren();find('.ob-page').replaceChildren();return;
      }
      if(s.run!==run.id){reset();last=null;s.run=run.id;}
      const filters={position:s.position,verdict:s.verdict,search:s.search};
      let data,groups,localMatches;
      if(local) {
        const all=originalGroups(localRows.filter(r=>!s.position||r.position===s.position));
        const matches=all.filter(g=>(!s.verdict||g.result===s.verdict)&&originalKey(g.path).includes(originalKey(s.search)));
        localMatches=matches;
        data={stats:originalStats(matches),scope:all.length,positions:[...new Set(localRows.map(r=>r.position))],run};
        groups=matches.slice(s.offset,s.offset+100);
      }else {
        data=await query({source:s.source,runId:run.id,offset:String(s.offset),...filters});
        if(!current())return;
        if(data.run?.id!==run.id)throw Error('실행이 교체되었습니다. 새로 고침하세요.');
        groups=originalGroups(data.rows);
      }
      const snapshot={attempt:token,revision,terminal:data.run.status!=='running'};
      if(poll&&!originalAccept(last,snapshot))return;
      last=snapshot;
      pos.innerHTML=obOptions([['','모든 위치'],...data.positions.filter(Boolean).map(p=>[p,p])],s.position);
      const stats=data.stats,judged=stats.ok+stats.ng,live=!snapshot.terminal;
      const seconds=((live?Date.now():Date.parse(data.run.ended))-Date.parse(data.run.started))/1000;
      out.textContent=[data.run.mode,live?'진행 중 · 잠정 집계':data.run.status==='completed'?'완료':data.run.status,'원본 입력별 집계 · 같은 위치·원본 경로의 Crop 통합','조회 '+new Date().toTimeString().slice(0,8)].join('　·　');
      find('.ob-stats').innerHTML=obCard('조회 원본',stats.total+'장','위치 범위 '+data.scope+'장')+
        obCard('최종 OK',stats.ok+'장')+obCard('최종 NG',stats.ng+'장','NG율 '+obRate(stats.ng,judged)+' · 유효 '+judged+'장')+
        obCard('미판정',stats.unknown+'장','오류·판정 없음 포함')+
        (seconds>0&&!s.position&&run.source==='simulation'?obCard('실행 처리량',(data.scope/seconds).toFixed(2)+'장/s','실행 경과 '+seconds.toFixed(1)+'초'):'');
      const describe=stats.total>100?'현재 페이지 '+(s.offset+1)+'–'+(s.offset+groups.length)+' / '+stats.total+'장':'조회 결과 전체 '+stats.total+'장';
      find('.ob-page').innerHTML=stats.total>100?`<button data-step="-100" ${!s.offset?'disabled':''}>이전 100장</button><button data-step="100" ${s.offset+100>=stats.total?'disabled':''}>다음 100장</button><small>상단은 전체 집계 · 툴 그래프는 현재 페이지 기준</small>`:'';
      for(const b of host.querySelectorAll('[data-step]'))b.onclick=()=>{s.offset+=Number(b.dataset.step);refresh();};
      const analysis={stageKeys:data.stageKeys===true,full:!local&&stats.total>100,local:localMatches,
        fetch:async extra=>{
          const response=await query({source:s.source,runId:run.id,...filters,...extra});
          if(!current()||response.runs)throw Error('실행이 변경됐습니다. 다시 열어 주세요.');
          return response;
        }};
      const compare=(target,currentGroups)=>{
        target.innerHTML='<button>비교할 저장 이력 선택</button>';
        target.querySelector('button').onclick=async()=>{
          try {
            const candidates=(await query({source:'history'})).runs.filter(x=>x.id!==run.id);
            if(!candidates.length)throw Error('비교할 다른 저장 이력이 없습니다.');
            target.innerHTML='<select aria-label="비교 이력">'+obOptions(candidates.map(r=>[r.id,label(r)]),'')+'</select><button>비교</button><output></output>';
            const response=target.querySelector('output');
            target.querySelector('button').onclick=async event=>{
              const btn=event.target;btn.disabled=true;
              const selected=target.querySelector('select');selected.disabled=true;
              try {
                let x;
                if(local){
                  const baseline=await query({source:'history',runId:selected.value,offset:'0',...filters,verdict:''});
                  if(baseline.stats.total>100)throw Error('Web 입력과 비교할 이력을 100장 이하로 좁혀 주세요.');
                  x=originalCompare(localMatches,originalGroups(baseline.rows));
                }else x=await analysis.fetch({compare:selected.value});
                response.textContent='전체 경로 기준 · 파일 동일성 미확인 · 중복 경로 매칭 제외 · 비교 이력 판정 필터 제외 · 공통 '+x.both+'장 · 판정 변화 '+x.changed+'장 · 미판정 포함 '+x.unknown+'장 · 현재만 '+x.onlyA+'장 · 비교만 '+x.onlyB+'장';
              } catch(err){response.textContent=err.message;}
              finally{btn.disabled=selected.disabled=false;}
            };
          }catch(err){target.textContent=err.message;}
        };
      };
      if(groups.length)obExplore(body,groups,data.run,describe,compare,analysis);
      else body.textContent=live?'아직 수집된 원본이 없습니다.':'해당 조건의 원본이 없습니다.';
      if(live&&s.source!=='history')obRefresh=setTimeout(()=>{if(current())refresh(true);},2500);
    }catch(err){
      if(current())out.textContent=(poll?'갱신 중단 · 이전 집계 유지 · ':'')+err.message+' · 저장 이력 또는 현재 Web 입력을 선택하세요.';
    }
  };
  source.onchange=()=>{s.source=source.value;s.run='';reset();refresh();};
  runs.onchange=()=>{s.run=runs.value;reset();refresh();};
  pos.onchange=()=>{s.position=pos.value;s.offset=0;refresh();};
  find('[data-verdict]').onchange=event=>{s.verdict=event.target.value;s.offset=0;refresh();};
  find('input').onkeydown=event=>{if(event.key==='Enter'){s.search=event.target.value.trim();s.offset=0;refresh();}};
  find('[data-reload]').onclick=()=>refresh();
  refresh();
}
  function renderDashboard() {
    const page=$('#vq43-page');
    const board=page.querySelector('.ob-board');
    renderLegacyOverview();
    if (board && board.dataset.mode===state.simulationMode && board.dataset.run===(state.simulationProgress?.simulationRunId||'') && !board.querySelector('[data-source]')?.value.includes('local')) page.prepend(board);
    else mountOriginalBoard(page);
  }
  function renderLegacyOverview() {
    const model = state.dashboardModel || state.model;
    const persistedHistory = mainHistoryDashboardPanel();
    if (!analysisRecordCount(model)) {
      $('#vq43-page').innerHTML = `<div class="vq43-content"><div class="vq43-topline"><div><div class="vq43-eyebrow">Main Dashboard</div><h1 class="vq43-title">검사 결과 전체 View</h1><p class="vq43-subtitle">CSV 분석 결과와 Local Agent SQLite 검사 이력을 한 화면에서 확인합니다.</p></div><div class="vq43-top-actions">${packageDownloadActionsHtml()}<button class="vq43-btn" data-vq-action="open-settings">Input 변경</button></div></div>${persistedHistory}<section class="vq43-section"><div class="vq43-empty"><div class="vq43-empty-card"><div class="vq43-empty-symbol">◌</div><h2>분석 Input이 없습니다</h2><p>설정 메뉴에서 Position별 시뮬레이션 결과 파일과 실제 NG 이미지 폴더를 입력하세요. 결과 파일은 1개 Position만 입력해도 분석할 수 있습니다.</p></div></div></section></div>`;
      return;
    }
    const positions = positionNames();
    const inputCount = positions.filter((position) => state.resultInputs[position]).length;
    const misses = model.misses.filter((item) => item.position === state.selectedMissPosition);
    $('#vq43-page').innerHTML = `
      <div class="vq43-content">
        ${persistedHistory}
        <div class="vq43-topline"><div><div class="vq43-eyebrow">Main Dashboard</div><h1 class="vq43-title">시뮬레이션 결과 전체 View</h1><p class="vq43-subtitle">Tool별 Threshold를 적용해 Position·Cell NG율과 실제 NG 기준 미검을 다시 계산합니다.</p></div><div class="vq43-top-actions">${packageDownloadActionsHtml()}${dashboardHistorySaveButton()}<button class="vq43-btn vq43-btn-blue" data-vq-action="export-summary-report">요약 PDF 리포트</button><button class="vq43-btn vq43-btn-green" data-vq-action="download-all-results" title="전체 원본 결과 CSV 저장">전체 결과 CSV 저장</button><button class="vq43-btn" data-vq-action="copy-all-images" title="전체 원본 결과 CSV와 원본 이미지 복사">전체 이미지 복사</button><button class="vq43-btn" data-vq-action="open-settings">Input 변경</button></div></div>
        <section class="vq43-section"><div class="vq43-section-title"><span class="vq43-step">1</span><div><h3>Cell별 NG</h3><p>입력 Position 중 한 곳이라도 Threshold 적용 후 NG인 Cell</p></div></div><div class="vq43-kpi-grid">
          ${kpi('검사 Cell', numberText(model.uniqueCellCount), `Position ${inputCount}개 입력`)}
          ${kpi('NG Cell', numberText(model.ngCellCount), '한 Position 이상 NG', 'red')}
          ${kpi('Cell NG율', rateText(model.ngCellRate), rateBar(model.ngCellRate, true), 'blue', true)}
          ${kpi('미검 Cell·Position', numberText(analysisMissCount(model)), '실제 NG + 시뮬레이션 OK', 'amber')}
        </div></section>
        <section class="vq43-section"><div class="vq43-section-title"><span class="vq43-step">2</span><div><h3>Position별 NG</h3><p>Threshold 적용 결과이며 입력하지 않은 Position은 미입력으로 구분</p></div></div><div class="vq43-position-grid">${configuredPositionOrder(model.positionSummaries).map(positionCard).join('')}</div></section>
        <section class="vq43-section"><div class="vq43-section-title vq43-threshold-section-title"><span class="vq43-step">3</span><div><h3>Position별 Tool NG 구성</h3><p>원래 NG 결과 중 Score가 Threshold 이상인 Tool만 NG로 유지하여 재계산</p></div><button class="vq43-btn vq43-btn-amber" data-vq-action="reset-thresholds">Threshold 0.50 초기화</button></div>${positionToolCharts(configuredPositionOrder(model.positionToolSummaries))}<div class="vq43-note" style="margin-top:12px">Threshold는 CSV에서 원래 NG로 판정된 결과만 필터링합니다. 원래 OK 결과를 NG로 전환하지 않습니다. 동일 Cell에서 여러 Tool이 동시에 NG일 수 있어 Tool 비율 합계는 100%를 초과할 수 있습니다.</div></section>
        ${matchDiagnostic(model)}
        <section class="vq43-section" style="padding-bottom:28px"><div class="vq43-section-title"><span class="vq43-step amber">!</span><div><h3>Position별 미검 Cell ID</h3><p>실제 NG 이미지가 존재하지만 Threshold 적용 시뮬레이션 결과가 OK인 Cell</p></div></div>
          <div class="vq43-miss-toolbar"><div class="vq43-tabs">${positions.map((position) => `<button class="vq43-tab ${state.selectedMissPosition === position ? 'active' : ''}" data-vq-action="miss-tab" data-vq-position="${position}">${position}<b>${(model.remote ? model.positionSummaries.find(p=>p.position===position)?.misses || 0 : model.misses.filter((item) => item.position === position).length)}</b></button>`).join('')}</div><div class="vq4812-export-actions"><button class="vq43-btn vq43-btn-green" data-vq-action="download-misses" ${misses.length ? '' : 'disabled'}>선택 Position 미검 CSV</button><button class="vq43-btn" data-vq-action="copy-miss-images" title="현재 날짜와 선택 Position의 미검 CSV 및 검사 원본 이미지 복사">미검 이미지 복사</button></div></div>
          <div class="vq43-miss-table"><div class="vq43-miss-row head"><span>Cell ID</span><span>시뮬레이션</span><span>Tool별 Score</span><span>실제 이미지</span></div>${misses.length ? misses.map(missRow).join('') : `<div class="vq43-no-data">${state.selectedMissPosition} 미검 없음</div>`}</div>
          ${model.remote?`<div class="vq43-miss-toolbar"><button class="vq43-btn" data-vq-action="agent-miss-prev" ${state.remoteAnalysis.missCursors?.length?'':'disabled'}>이전 100개</button><span>${numberText((state.remoteAnalysis.missCursors?.length||0)*100+ (misses.length?1:0))}–${numberText((state.remoteAnalysis.missCursors?.length||0)*100+misses.length)} / ${numberText(model.positionSummaries.find(p=>p.position===state.selectedMissPosition)?.misses||0)}</span><button class="vq43-btn" data-vq-action="agent-miss-next" ${state.remoteAnalysis.missPage?.hasMore?'':'disabled'}>다음 100개</button></div>`:''}
        </section>
        ${(model.duplicateCount ?? model.duplicates.length) ? `<div class="vq43-note">⚠ 중복 Cell ID + Position ${numberText((model.duplicateCount ?? model.duplicates.length))}건은 하나라도 NG이면 NG로 통합했습니다.</div>` : ''}
      </div>`;
  }

  function strictCaptureTimestamp(value) {
    const text = String(value || '').trim();
    const m = /^(?:([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[T ]([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})?)?|([0-9]{4})([0-9]{2})([0-9]{2})_?([0-9]{2})([0-9]{2})([0-9]{2}))$/.exec(text);
    if (!m) return '';
    const [y,mo,d,h,mi,se] = (m[1] ? m.slice(1,7) : m.slice(7,13)).map(n => Number(n || 0));
    const test = new Date(0);
    test.setUTCFullYear(y, mo - 1, d); test.setUTCHours(h, mi, se, 0);
    if (y < 1 || y > 9999 || test.getUTCFullYear() !== y || test.getUTCMonth() !== mo-1 || test.getUTCDate() !== d ||
        test.getUTCHours() !== h || test.getUTCMinutes() !== mi || test.getUTCSeconds() !== se) return '';
    return String(y).padStart(4,'0') + '-' + String(mo).padStart(2,'0') + '-' + String(d).padStart(2,'0') +
      'T' + String(h).padStart(2,'0') + ':' + String(mi).padStart(2,'0') + ':' + String(se).padStart(2,'0');
  }

  function filenameCaptureTimestamp(value, profile = state.namingProfile) {
    const name = String(value || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
    const tokens = name.split(profile.delimiter || '_').map(s => s.trim()).filter(Boolean);
    const rule = profile.dateTime || { mode:'compact' };
    const candidates = [];
    const add = raw => { const parsed = strictCaptureTimestamp(raw); if (parsed) candidates.push(parsed); };
    if (rule.mode === 'token') {
      const index = Number(rule.tokenIndex)-1, token = tokens[index] || '';
      if (/^[0-9]{14}$/.test(token)) add(token);
      else if (/^[0-9]{8}$/.test(token) && /^[0-9]{6}$/.test(tokens[index+1] || '')) add(token+'_'+tokens[index+1]);
    } else if (rule.mode === 'legacy') {
      const date = profile.date?.mode === 'token' ? [tokens[profile.date.tokenIndex-1]] : tokens.filter(t=>/^[0-9]{8}$/.test(t));
      const time = profile.time?.mode === 'token' ? [tokens[profile.time.tokenIndex-1]] : tokens.filter(t=>/^[0-9]{6}$/.test(t));
      if (date.length === 1 && time.length === 1) add(date[0]+'_'+time[0]);
    } else {
      const expression = rule.mode === 'split'
        ? /(?:^|[^A-Za-z0-9])([0-9]{8}_[0-9]{6})(?![A-Za-z0-9])/g
        : /(?:^|[^A-Za-z0-9])([0-9]{14})(?![A-Za-z0-9])/g;
      for (const match of name.matchAll(expression)) add(match[1]);
    }
    return candidates.length === 1 ? candidates[0] : '';
  }

  function dashboardDateFromText(value) {
    return strictCaptureTimestamp(value).slice(0,10);
  }

  function dashboardDateForRow(row) {
    return dashboardDateFromText(row?.captureTimestamp) ||
      filenameCaptureTimestamp(row?.fullPath || row?.sourceFileName).slice(0,10);
  }

  function dashboardDateForImage(image) {
    return dashboardDateFromText(image?.captureTimestamp) ||
      filenameCaptureTimestamp(image?.fullPath || image?.relativePath || image?.name).slice(0,10);
  }

  function dashboardDateForRecord(record) {
    const dates = [...new Set((record?.sourceRows || [record]).map(dashboardDateForRow).filter(Boolean))].sort();
    return dates[0] || '';
  }

  // 메인 대시보드는 SQLite 누적 이력이 아니라, 현재 화면에서 분석 중인 하나의 결과 집합만 표시한다.
  // aggregateRows()는 같은 날짜의 Cell ID + Position 중복만 하나의 record로 통합한다.
  // 날짜가 다른 동일 Cell ID는 서로 다른 검사 건이므로 전체보기에서 각각 계산한다.
  function cellNgCounts(records) {
    const cells=new Map();
    records.forEach(record=>{const key=analysisCellKey(record);cells.set(key,!!cells.get(key)||record.totalResult==='NG');});
    return {total:cells.size,ng:[...cells.values()].filter(Boolean).length};
  }

  function currentAnalysisDashboardData() {
    if(state.remoteAnalysis && state.model?.remote){
      const model=state.dashboardModel || state.model;
      const summary=state.remoteAnalysis.dateWindow?.summary;
      return {totalCount:summary?.totalCount??model.uniqueCellCount,ngCount:summary?.ngCount??model.ngCellCount,uniqueCellCount:summary?.totalCount??model.uniqueCellCount,daily:state.model.daily,unknown:summary?.unknown??model.unknownRows};
    }
    const records = (Array.isArray(state.dashboardModel?.records) ? state.dashboardModel.records : (state.model?.records || [])).filter(r=>state.dashboardPositions===null||state.dashboardPositions.includes(r.position));
    const live = state.simulationLiveAccumulator;
    if (live && !state.dashboardDate && state.dashboardPositions===null) {
      const daily = [...live.dashboardDates.entries()]
        .map(([date, bucket]) => ({ date, total:bucket.cells.size, ng:bucket.cellNg, ngRate:bucket.cells.size ? bucket.cellNg / bucket.cells.size : 0 }))
        .sort((a, b) => a.date.localeCompare(b.date));
      return {
        totalCount:live.cellStats.size,
        ngCount:Number(live.ngCellCount || 0),
        uniqueCellCount:live.cellStats.size,
        daily,
        unknown:Number(live.dashboardUnknownRows || 0)
      };
    }
    const allRows = positionNames().filter(p=>state.dashboardPositions===null||state.dashboardPositions.includes(p)).flatMap(position => state.resultInputs[position]?.rows || []);
    const dailyRows = new Map();
    allRows.forEach(row => { const date = dashboardDateForRow(row); if (date) {
      if (!dailyRows.has(date)) dailyRows.set(date, []); dailyRows.get(date).push(row);
    } });
    const dailyMap = new Map();
    dailyRows.forEach((rows,date) => {
      const items = aggregateRows(rows); applyThresholdSimulation(items);
      dailyMap.set(date, { date, ...cellNgCounts(items) });
    });
    const daily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)).map((item) => ({ ...item, ngRate:item.total ? item.ng / item.total : 0 }));
    const counts=cellNgCounts(records);
    return { totalCount:counts.total, ngCount:counts.ng, uniqueCellCount:counts.total, daily, unknown:allRows.filter(row=>!dashboardDateForRow(row)).length };
  }

  function chartPositionControls(scope) {
    const history=scope==='history';
    const positions=history?(state.historyData?.filterOptions?.positions||[]):(state.model?.positionSummaries||[]).filter(p=>p.input).map(p=>p.position);
    const selected=history?(state.historyFilters.positions??(state.historyFilters.position?[state.historyFilters.position]:null)):state.dashboardPositions;
    return `<div class="vq482-chart-selection"><div aria-label="그래프 Position 선택">${configuredPositionOrder(positions, p=>p).map(p=>`<label><input type="checkbox" data-chart-scope="${scope}" data-chart-position="${escapeHtml(p)}" ${(selected==null||selected.includes(p))?'checked':''}>${escapeHtml(p)}</label>`).join('')}</div><div class="vq4812-export-actions"><button class="vq43-btn vq43-btn-green" data-vq-action="download-chart-csv" data-chart-scope="${scope}" ${state.historyExporting&&history?'disabled':''}>${state.historyExporting&&history?'저장 중…':'CSV Download'}</button><button class="vq43-btn" data-vq-action="copy-chart-images" data-chart-scope="${scope}" title="선택 날짜·포지션 조건의 CSV와 원본 이미지를 함께 저장합니다.">이미지 복사</button></div></div>`;
  }

  function mainHistoryDashboardPanel() {
    if(state.model?.remote&&state.model.dailyUnit!=='cell')return `<section class="vq43-section vq43-main-history-dashboard"><h3>날짜별 검사 NG율 · Cell 기준</h3><p class="vq43-note">Cell ID 기준 날짜 집계를 사용하려면 Agent ${EXPECTED_AGENT_VERSION}로 업데이트하세요. 이전 Agent의 Position 기준 수치는 표시하지 않습니다.</p></section>`;
    const data = currentAnalysisDashboardData();
    return `<section class="vq43-section vq43-main-history-dashboard"><div class="vq43-section-title"><span class="vq43-step blue">H</span><div><h3>날짜별 검사 NG율 · 현재 분석 결과</h3><p>현재 실행한 시뮬레이션 또는 현재 불러온 CSV 분석 결과만 집계합니다. 같은 날짜의 Cell ID는 Position 수와 관계없이 한 번만 계산합니다. 선택한 Position 중 하나라도 Threshold 적용 후 NG이면 해당 Cell을 NG로 계산하며, 날짜가 다르면 별도 검사 건입니다. 날짜를 누르면 메인 대시보드 전체가 해당 날짜로 집계됩니다. 전체보기로 모든 날짜 결과를 합산합니다.</p></div><button class="vq43-btn" data-vq-action="dashboard-all">전체보기</button><button class="vq43-btn vq43-btn-blue" data-vq-action="history-open">검사 이력 열기</button></div><div class="vq43-main-history-kpis"><span>검사 Cell <b>${numberText(data.totalCount)}</b></span><span class="ng">NG Cell <b>${numberText(data.ngCount)}</b></span><span>고유 Cell <b>${numberText(data.uniqueCellCount)}</b></span><span class="ng">NG율 <b>${rateText(data.totalCount ? data.ngCount / data.totalCount : 0)}</b></span></div>${state.dashboardDate ? '<p class="vq43-note">선택 날짜: '+escapeHtml(state.dashboardDate)+'</p>' : ''}${data.unknown ? '<p class="vq43-note">날짜 미인식 '+numberText(data.unknown)+'행: 전체 집계에는 포함되며 날짜 그래프에서는 제외됩니다. 파일명 규칙을 확인하세요.</p>' : ''}${chartPositionControls('main')}${historyDateBars(data.daily)}</section>`;
  }



  function kpi(label, value, detail, tone = '', rawDetail = false) {
    return `<div class="vq43-kpi ${tone}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${rawDetail ? detail : `<small>${escapeHtml(detail)}</small>`}</div>`;
  }

  function positionCard(summary) {
    if (!summary.input) return `<div class="vq43-position-card disabled"><div class="vq43-card-head"><strong>${summary.position}</strong><span class="vq43-pill">미입력</span></div><div class="vq43-no-data">설정에서 결과 파일을 선택하세요.</div></div>`;
    const matched = Math.max(0, summary.actualNg - summary.unmatched);
    return `<div class="vq43-position-card"><div class="vq43-card-head"><strong>${summary.position}</strong><span class="vq43-pill ready">입력됨</span></div><div class="vq43-flex-between"><div><div class="vq43-rate-label">NG Rate</div><div class="vq43-rate-value">${rateText(summary.ngRate)}</div></div><div class="vq43-count"><b>${numberText(summary.ng)}</b> / ${numberText(summary.total)}</div></div>${rateBar(summary.ngRate, true)}<div class="vq43-mini-grid four"><div><span>실제 NG</span><b>${numberText(summary.actualNg)}</b></div><div><span>CSV 매칭</span><b class="blue">${numberText(matched)}</b></div><div><span>정상 검출</span><b class="green">${numberText(summary.detected)}</b></div><div><span>미검</span><b class="amber">${numberText(summary.misses)}</b></div></div>${summary.unmatched ? `<div class="vq43-unmatched warn">CSV Cell ID와 미매칭 실제 NG ${numberText(summary.unmatched)}건</div>` : ''}</div>`;
  }

  function positionToolCharts(summaries) {
    const available = summaries.filter((summary) => summary.input);
    if (!available.length) return '<div class="vq43-note" style="margin-top:15px">Tool별 *_result 열을 찾지 못했습니다.</div>';
    return `<div class="vq43-tool-position-grid">${available.map((summary) => {
      const maxRate = summary.tools.length ? Math.max(...summary.tools.map((tool) => tool.rate)) : -1;
      const body = summary.tools.length
        ? summary.tools.map((tool) => toolDonut(summary.position, tool, Math.abs(tool.rate - maxRate) < 1e-12)).join('')
        : '<div class="vq43-no-data">Tool별 *_result 열이 없습니다.</div>';
      const columns = Math.max(1, Math.min(5, summary.tools.length));
      return `<div class="vq43-tool-position-card"><div class="vq43-card-head"><strong>${summary.position}</strong><span class="vq43-pill ready">Position NG ${numberText(summary.totalNg)}</span></div><div class="vq43-tool-donut-grid tool-count-${columns}">${body}</div></div>`;
    }).join('')}</div>`;
  }

  function toolDonut(position, tool, isMax = false) {
    const percent = Math.max(0, Math.min(100, tool.rate * 100));
    return `<div class="vq43-tool-donut-item ${isMax ? 'is-max' : ''}">${isMax ? '<span class="vq43-max-badge">최고</span>' : ''}<div class="vq43-donut" style="--vq-rate:${percent.toFixed(2)}"><div><strong>${percent.toFixed(1)}%</strong><span>${numberText(tool.ng)} / ${numberText(tool.denominator)}</span></div></div><b>${escapeHtml(tool.tool)}</b><div class="vq43-tool-score-meta"><span>실제 NG 최소 <strong>${scoreText(tool.minNgScore)}</strong></span><label>Threshold<input class="vq43-threshold-input" type="number" inputmode="decimal" min="0.50" max="1.00" step="0.01" value="${tool.threshold.toFixed(2)}" data-position="${escapeHtml(position)}" data-tool="${escapeHtml(tool.tool)}" aria-label="${escapeHtml(position)} ${escapeHtml(tool.tool)} Threshold"></label><button class="vq482-tool-csv" data-vq-action="download-tool-ng" data-position="${escapeHtml(position)}" data-tool="${escapeHtml(tool.tool)}" aria-label="${escapeHtml(position)} ${escapeHtml(tool.tool)} NG CSV Download" title="현재 날짜·포지션·Tool·Threshold 조건의 NG CSV 저장">CSV<br>Download</button><button class="vq482-tool-csv" data-vq-action="view-tool-images" data-position="${escapeHtml(position)}" data-tool="${escapeHtml(tool.tool)}" title="현재 날짜·포지션·Tool·Threshold 조건의 NG 검사 원본을 봅니다. 방향키로 이동합니다.">이미지<br>보기</button><button class="vq482-tool-csv" data-vq-action="copy-tool-images" data-position="${escapeHtml(position)}" data-tool="${escapeHtml(tool.tool)}" title="같은 NG 조건의 CSV와 원본 이미지를 함께 저장합니다. 중복 원본은 한 번만 복사합니다.">이미지<br>복사</button></div></div>`;
  }

  function matchDiagnostic(model) {
    if (!model.actualUniqueCount) return '';
    const zeroMatch = model.matchedActualCount === 0;
    const resultSample = model.resultCellIdSamples.join(', ') || '-';
    const actualSample = model.actualCellIdSamples.join(', ') || '-';
    return `<div class="vq43-match-status ${zeroMatch ? 'error' : 'ok'}"><div><strong>${zeroMatch ? 'Cell ID 매칭 0건' : `실제 NG 매칭 ${numberText(model.matchedActualCount)}건`}</strong><span>실제 NG 고유 Cell·Position ${numberText(model.actualUniqueCount)}건 중 미매칭 ${numberText(model.unmatchedActualCount)}건</span></div>${zeroMatch ? `<p>결과 CSV와 이미지 폴더의 Cell ID가 서로 다릅니다. 랜덤으로 만든 테스트 CSV는 실제 이미지 파일과 자동으로 매칭되지 않습니다.</p><code>CSV 예: ${escapeHtml(resultSample)}</code><code>이미지 예: ${escapeHtml(actualSample)}</code>` : ''}</div>`;
  }

  function missRow(miss) {
    const scores = Object.values(miss.record.tools).map((tool) => `<span class="vq43-score-chip">${escapeHtml(tool.tool)} <b>${scoreText(tool.representativeScore)}</b></span>`).join('');
    return `<div class="vq43-miss-row"><button class="vq43-cell-link" data-vq-action="open-miss" data-vq-key="${escapeHtml(miss.key)}">${escapeHtml(miss.cellId)}</button><span class="vq43-result-ok">OK</span><span class="vq43-score-list">${scores || '-'}</span><button class="vq43-btn vq43-btn-blue vq43-image-view-btn" data-vq-action="open-miss" data-vq-key="${escapeHtml(miss.key)}">이미지 보기</button></div>`;
  }

  function csvCell(value) {
    const text = String(value ?? '');
    return /[\",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function classificationCellId(fileName, profile = state.namingProfile) {
    const naming = sanitizeNamingProfile(profile);
    const stem = String(fileName || '').split(/[\\/]/).pop().replace(/\.[^.]*$/, '');
    const tokens = stem.split(naming.delimiter).map(s=>s.trim()).filter(Boolean);
    const rule = naming.cellId;
    const valid = token => token && token.length === rule.candidateLength && /^[\p{L}\p{N}]+$/u.test(token) && (!rule.requireLetter || /\p{L}/u.test(token));
    const candidates = rule.mode === 'token' ? [tokens[rule.tokenIndex-1]].filter(valid) : tokens.filter(valid);
    return candidates.length === 1 ? candidates[0].slice(0,rule.extractLength).toUpperCase() : '';
  }

  function classificationCellSheets(items, classes) {
    const groups = new Map(); let missing = 0;
    for (const item of items || []) {
      const labels = [...new Set(item.labels || [])].filter(Boolean);
      if (!labels.length) continue;
      const cell = classificationCellId(item.fileName);
      if (!cell) { missing++; continue; }
      for (const label of labels) {
        if (!groups.has(label)) groups.set(label, new Set());
        groups.get(label).add(cell);
      }
    }
    if (missing) throw new Error(`라벨링된 이미지 ${numberText(missing)}개의 Cell ID를 추출하지 못했습니다. 설정의 파일명 규칙을 확인하세요. 누락 방지를 위해 내보내기를 중단했습니다.`);
    const used = new Set();
    return [...groups].map(([label,ids]) => {
      const title = String((classes || []).find(c=>c.id===label)?.label || label);
      const base = title.replace(/[\\/?*\[\]:\x00-\x1f]/g,'_').replace(/^'+|'+$/g,'').slice(0,31) || 'Label';
      let name = base, suffix = 1;
      while (used.has(name.toLowerCase()) || name.toLowerCase()==='history') { const tail=`_${suffix++}`; name=base.slice(0,31-tail.length)+tail; }
      used.add(name.toLowerCase());
      return {name,ids:[...ids].sort()};
    });
  }

  async function buildClassificationWorkbook(sheets) {
    if (!window.JSZip) throw new Error('엑셀 저장 모듈을 불러오지 못했습니다.');
    const zip = new window.JSZip();
    const xml = value => escapeHtml(String(value)).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
    const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+sheets.map((s,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>');
    zip.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
    zip.file('xl/workbook.xml', `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${sheets.map((s,i)=>`<sheet name="${xml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`);
    zip.file('xl/_rels/workbook.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}</Relationships>`);
    sheets.forEach((sheet,i)=>{
      if (sheet.ids.length > 1048575) throw new Error('한 시트의 Cell ID 수가 엑셀 한도를 초과했습니다.');
      const rows = ['Cell ID',...sheet.ids].map((id,j)=>`<row r="${j+1}"><c r="A${j+1}" t="inlineStr"><is><t xml:space="preserve">${xml(id)}</t></is></c></row>`).join('');
      zip.file(`xl/worksheets/sheet${i+1}.xml`, `<worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="28" customWidth="1"/></cols><sheetData>${rows}</sheetData><autoFilter ref="A1:A${sheet.ids.length+1}"/></worksheet>`);
    });
    return zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }

  window.addEventListener('visionqc:label-cells-data', async event => {
    try {
      const sheets = classificationCellSheets(event.detail?.items,event.detail?.classes);
      if (!sheets.length) return showToast('라벨링된 이미지가 없습니다.',true);
      const blob = await buildClassificationWorkbook(sheets);
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href=url; link.download=`VisionQC_Label_Cell_ID_${new Date().toISOString().slice(0,10)}.xlsx`;
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),3000);
      showToast(`${sheets.length}개 라벨 시트로 Cell ID를 저장했습니다. 같은 라벨의 중복 Cell ID는 한 번만 기록합니다.`);
    } catch (error) { showToast(error.message,true); }
  });

  async function saveCsvFile(fileName, lines, successMessage) {
    const content = `\uFEFF${lines.join('\r\n')}`;
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    if (window.showSaveFilePicker && window.isSecureContext) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: [{ description: 'CSV 파일', accept: { 'text/csv': ['.csv'] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        showToast(successMessage || `${fileName} 저장 완료`);
        return true;
      } catch (error) {
        if (error?.name === 'AbortError') return false;
        console.warn('showSaveFilePicker failed; falling back to browser download.', error);
      }
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.dispatchEvent(new MouseEvent('click', { view: window, bubbles: false, cancelable: true }));
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    showToast(successMessage || `${fileName} 다운로드를 시작했습니다.`);
    return true;
  }

  function csvCaptureParts(timestamp) {
    const normalized = strictCaptureTimestamp(timestamp);
    return normalized ? [normalized.slice(0,10), normalized.slice(11,19)] : ['', ''];
  }

  function downloadMissCsv(position) {
    if(state.remoteAnalysis)return exportAgentAnalysis('misses',position);
    const misses = ((state.page === 'main' ? state.dashboardModel : state.model)?.misses || []).filter((item) => item.position === position);
    if (!misses.length) return showToast(`${position} 미검 데이터가 없습니다.`, true);
    const tools = [...new Set(misses.flatMap((miss) => Object.keys(miss.record.tools)))].sort();
    const headers = ['Date', 'Time', 'Cell ID', 'Position', 'Simulated_Total_result'];
    tools.forEach((tool) => headers.push(`${tool}_result`, `${tool}_score`, `${tool}_threshold`));
    headers.push('Actual_Image_Count', 'Actual_Image_Path', 'Summary_Date', 'Source_Row_Count', 'Source_Paths');
    const lines = [headers.map(csvCell).join(',')];
    misses.forEach((miss) => {
      const source = miss.record.sourceRows?.[0] || {};
      const timestamp = source.captureTimestamp || (dashboardDateForRecord(miss.record) ? `${dashboardDateForRecord(miss.record)}T00:00:00` : '');
      const row = [...csvCaptureParts(timestamp), miss.cellId, miss.position, miss.record.totalResult];
      tools.forEach((tool) => {
        const observation = miss.record.tools[tool];
        row.push(observation?.result || '', Number.isFinite(observation?.representativeScore) ? observation.representativeScore.toFixed(4) : '', observation ? observation.threshold.toFixed(2) : '');
      });
      row.push(miss.images.length, miss.images.map((image) => image.relativePath).join(' | '), dashboardDateForRecord(miss.record), miss.record.sourceRows.length, miss.record.sourceRows.map(source => source.fullPath || '').join(' | '));
      lines.push(row.map(csvCell).join(','));
    });
    saveCsvFile(`VisionQC_${position.replace(/[^A-Z]/g, '_')}_미검_${misses.length}건.csv`, lines, `${position} 미검 ${numberText(misses.length)}건 CSV 저장 완료`);
  }

  async function saveAgentAnalysisHistory() {
    const remote=state.remoteAnalysis;
    if(!remote||state.historyImporting||state.simulationProgress?.running)return;
    state.historyImporting=true;renderCurrentPage();
    try {
      await agentAnalysisOperation('save-history',{analysisId:remote.analysisId});
      if(state.remoteAnalysis===remote)remote.saved=true;
      state.historyLoaded=false;showToast('현재 분석 결과를 검사 이력 DB에 저장했습니다.');
    }catch(error){showToast(`DB 저장 실패: ${error.message}`,true);}
    finally{state.historyImporting=false;renderCurrentPage();}
  }

  async function downloadSelectedResults(position='',tool='') {
    if(state.remoteAnalysis){
      if(state.simulationAgent.analysisApiVersion<2)return showToast('선택 CSV 저장에는 새 Agent 업데이트가 필요합니다.',true);
      return exportAgentAnalysis(tool?'tool-ng':'selection',position,{tool,positions:state.dashboardPositions});
    }
    const records=(state.dashboardModel?.records||[]).filter(record=>tool
      ?record.position===position&&record.tools[tool]?.result==='NG'
      :state.dashboardPositions==null||state.dashboardPositions.includes(record.position));
    const tools=state.model?.tools||[];
    const headers=['Date','Time','Cell ID','Position','Total_result','Source_Row_Count'];
    tools.forEach(name=>headers.push(`${name}_result`,`${name}_score`,`${name}_threshold`));
    const lines=[headers.map(csvCell).join(',')];
    for(const record of records){
      const row=[dashboardDateForRecord(record),'',record.cellId,record.position,record.totalResult,record.sourceRows?.length||1];
      for(const name of tools){const observation=record.tools[name];row.push(observation?.result||'',Number.isFinite(observation?.representativeScore)?String(observation.representativeScore):'',observation?.threshold??'');}
      lines.push(row.map(csvCell).join(','));
    }
    const name=`VisionQC_${exportConditionLabel(tool?'tool-ng':'selection',position,{tool,positions:state.dashboardPositions,date:state.dashboardDate})}_${records.length}.csv`.replace(/[<>:"/\\|?*]/g,'_');
    return saveCsvFile(name,lines,`${numberText(records.length)}개 Cell 결과 CSV 저장 완료`);
  }

  function exportConditionLabel(kind,position,extra={}) {
    const positions=extra.positions==null?'전체포지션':extra.positions.length?extra.positions.join('+'):'선택없음';
    const date=kind==='all'?'전체날짜':extra.date||'전체날짜';
    if(kind==='score')return `${extra.position||'전체포지션'}_${extra.tool}_${extra.scope}_Score${extra.compare==='LTE'?'이하':'이상'}${Number(extra.cutoff).toFixed(2)}${extra.excludeOtherToolNg?'_타툴NG제외'+extra.exclusionThreshold:''}`;
    if(kind==='tool-ng')return `${position}_${extra.tool}_NG_Threshold${getThreshold(position,extra.tool).toFixed(2)}_${date}`;
    if(kind==='history')return `검사이력_${position||positions}_${extra.tool||'전체툴'}_${extra.totalResult||'전체결과'}${extra.toolResult?'_Tool'+extra.toolResult:''}_${extra.fromDate||'시작전체'}~${extra.toDate||'종료전체'}`;
    return `${position||positions}_${kind==='misses'?'미검':kind==='all'?'원본전체결과':'Threshold적용_선택결과'}_${date}`;
  }
  function exportProgress(cancel) {
    const bar=document.createElement('div');bar.className='vq4811-export-progress';bar.innerHTML='<span>저장 목록 준비 중…</span><button class="vq43-btn">취소</button>';document.body.append(bar);
    bar.querySelector('button').onclick=()=>{Promise.resolve(cancel()).catch(error=>showToast(error.message,true));bar.querySelector('button').disabled=true;};
    return {update:job=>{bar.querySelector('span').textContent=job.phase==='preparing'?`CSV 및 복사 목록 준비 중…${job.copyPrepared?` · ${numberText(job.copyPrepared)}개 확인`:''}`:job.copyTotal?`이미지 복사 ${numberText(job.copyProcessed)} / ${numberText(job.copyTotal)}`:'CSV 및 복사 목록 준비 중…';},remove:()=>bar.remove()};
  }
  function exportCompletion(result,path){const im=result.images;return `${numberText(result.count)}행 CSV 저장 완료${im?` · 이미지 ${numberText(im.copied)}개 복사 / ${numberText(im.failed)}개 실패${im.cancelled?' (취소됨)':''}`:''}: ${im?.directory||path}`;}

  async function exportHistoryCsv(copyImages=false) {
    if(copyImages&&state.simulationAgent.version!==EXPECTED_AGENT_VERSION)return showToast(`이미지 복사에는 Agent ${EXPECTED_AGENT_VERSION} 업데이트가 필요합니다.`,true);
    if(state.historyExporting)return;
    if(state.simulationAgent.analysisApiVersion<2)return showToast('검사 이력 CSV 저장에는 새 Agent 업데이트가 필요합니다.',true);
    // Freeze the search before opening the folder picker; subsequent UI changes cannot alter this export.
    if(state.historyLoading)return showToast('검사 이력 조회가 끝난 뒤 저장하세요.',true);
    const filters=JSON.parse(JSON.stringify(state.historyAppliedFilters||{...state.historyFilters,sourceTypes:PERSISTED_HISTORY_SOURCE_TYPES}));
    state.historyExporting=true;
    let copyProgress;
    try{
      const form=ensureSimulationForm();
      const picked=await requestSimulationPicker('/api/pick/folder',{initialPath:form.outputRoot||''});
      if(!picked?.ok||!picked.path)return;
      if(state.page==='history'){renderHistory();bindPageControls();}
      let job=await agentFetch('/api/history/export/start',{method:'POST',body:{copyImages,imageGroup:imageCopyGroup('history',filters),exportLabel:exportConditionLabel('history',filters.position,filters),filters:{...filters,positionDefinitions:positionDefinitions()},outputDirectory:picked.path,maxRows:form.csvMaxRows,splitByDate:form.csvSplitByDate}});
      if(!job.ok)throw new Error(job.error||'CSV 저장 시작 실패');
      const jobId=job.jobId;
      if(copyImages)copyProgress=exportProgress(()=>agentFetch('/api/history/export/cancel',{method:'POST',body:{jobId}}));
      do{
        await new Promise(resolve=>setTimeout(resolve,500));
        job=await agentFetch('/api/history/export/status',{method:'POST',body:{jobId}});
        if(!job.ok)throw new Error(job.error||'CSV 저장 실패');
        copyProgress?.update(job);
      }while(job.running);
      if(!job.completed)throw new Error('CSV 저장이 완료되지 않았습니다.');
      showToast(exportCompletion(job.result,picked.path));
    }catch(error){showToast(`CSV 저장 실패: ${error.message}`,true);}
    finally{copyProgress?.remove();state.historyExporting=false;if(state.page==='history'){renderHistory();bindPageControls();}}
  }

  function originalImageFileName(image) {
    return image.file?.name||image.fileHandle?.name||String(image.fullPath||image.relativePath||image.name||'image.png').split(/[\\/]/).pop()||'image.png';
  }
  function imageCopyGroup(kind,extra={}) {
    if(kind==='misses')return '미검Cell';
    if(kind==='tool-ng'||kind==='score')return extra.tool||'Tool';
    if(kind==='all')return '전체결과';
    if(kind==='history')return `검사이력_${extra.tool||'전체툴'}_${extra.totalResult||'전체결과'}_${extra.fromDate||'전체'}~${extra.toDate||'전체'}`;
    return `Threshold적용_${extra.date||'전체날짜'}`;
  }
  async function copySingleModalImage(image,position,button) {
    if(button.disabled)return;button.disabled=true;
    try {
      const suggestedName=originalImageFileName(image);
      if(image.file||image.fileHandle){
        if(!window.showSaveFilePicker)throw new Error('현재 브라우저에서 파일 저장을 지원하지 않습니다. Chrome 또는 Edge를 사용하세요.');
        const target=await window.showSaveFilePicker({suggestedName});
        if(image.fileHandle&&await target.isSameEntry(image.fileHandle))throw new Error('원본과 다른 저장 위치를 선택하세요.');
        const original=image.file||await image.fileHandle.getFile();
        const output=await target.createWritable();try{await output.write(original);await output.close();}catch(error){await output.abort().catch(()=>{});throw error;}
        showToast('현재 이미지 한 장을 복사했습니다.');return;
      }
      if(!image.fullPath)throw new Error('원본 이미지 경로가 없습니다.');
      const picked=await requestSimulationPicker('/api/pick/save-image',{initialPath:ensureSimulationForm().outputRoot||'',suggestedName});if(!picked?.ok||!picked.path)return;
      const result=await agentFetch('/api/image/copy-single',{method:'POST',body:{sourcePath:image.fullPath,targetPath:picked.path,overwrite:!!picked.overwrite},timeout:120000});
      if(!result.ok)throw new Error(result.error||'이미지를 저장하지 못했습니다.');
      showToast('이미지 한 장 저장 완료: '+result.path);
    }catch(error){if(error.name!=='AbortError')showToast('이미지 복사 실패: '+error.message,true);}finally{button.disabled=false;}
  }

  async function copyBrowserSelection(kind,position,extra) {
    if(state.simulationAgent.version!==EXPECTED_AGENT_VERSION)return showToast(`이미지 복사에는 Agent ${EXPECTED_AGENT_VERSION} 실행이 필요합니다.`,true);
    let entries=[];const body={...extra,date:state.dashboardDate};
    if(kind==='score'){
      Object.assign(body,agentScoreRequest(),{cutoff:clampScore($('#vq43-score-cutoff')?.value??state.analysisScoreCutoff,.8),compare:state.analysisScoreCompare});
      entries=scorePoints(state.analysisTool,state.analysisScope,state.analysisPosition,analysisScorePointOptions()).filter(p=>body.compare==='LTE'?p.score<=body.cutoff:p.score>=body.cutoff).map(p=>({path:p.fullPath||'',position:p.position}));
    }else{
      const model=kind==='all'?state.model:state.dashboardModel||state.model;
      const records=kind==='misses'?(model.misses||[]).filter(r=>r.position===position).map(miss=>miss.record):(model.records||[]).filter(r=>kind==='all'||(kind==='tool-ng'?r.position===position&&r.tools[extra.tool]?.result==='NG':extra.positions==null||extra.positions.includes(r.position)));
      entries=records.flatMap(r=>(r.sourceRows||[]).filter(row=>{
        if(kind!=='tool-ng')return true;
        const observation=row.tools?.[extra.tool];
        return observation?.result==='NG'&&(!Number.isFinite(observation.score)||observation.score>=getThreshold(r.position,extra.tool));
      }).map(row=>({path:row.originalFullPath||row.fullPath||'',position:r.position})));
    }
    if(!entries.length)return showToast('복사할 이미지가 없습니다.',true);
    if(!entries.some(e=>/^(?:[A-Za-z]:[\\/]|\\\\)/.test(e.path)))return showToast('CSV에 원본 이미지의 절대 경로(FullPath)가 없어 복사할 수 없습니다.',true);
    let progress;
    try{
      const picked=await requestSimulationPicker('/api/pick/folder',{initialPath:ensureSimulationForm().outputRoot||''});if(!picked?.ok||!picked.path)return;
      let job=await agentFetch('/api/history/export/start',{method:'POST',body:{copyImages:true,imagePaths:entries,imageGroup:imageCopyGroup(kind,body),outputDirectory:picked.path,exportLabel:exportConditionLabel(kind,position,body)}});
      if(!job.ok)throw new Error(job.error);const jobId=job.jobId;progress=exportProgress(()=>agentFetch('/api/history/export/cancel',{method:'POST',body:{jobId}}));
      do{await new Promise(r=>setTimeout(r,500));job=await agentFetch('/api/history/export/status',{method:'POST',body:{jobId}});if(!job.ok)throw new Error(job.error);progress.update(job);}while(job.running);
      const im=job.result.images;showToast(`이미지 ${numberText(im.copied)}개 복사 / ${numberText(im.failed)}개 실패${im.cancelled?' (취소됨)':''}: ${im.directory}`);
    }catch(error){showToast('이미지 복사 실패: '+error.message,true);}finally{progress?.remove();}
  }

  async function exportAgentAnalysis(kind='all',position='',extra={}) {
    const remote=state.remoteAnalysis;if(!remote)return extra.copyImages?copyBrowserSelection(kind,position,extra):undefined;
    if(extra.copyImages&&state.simulationAgent.version!==EXPECTED_AGENT_VERSION)return showToast(`이미지 복사에는 Agent ${EXPECTED_AGENT_VERSION} 업데이트가 필요합니다.`,true);
    if(remote.exporting)return showToast('진행 중인 CSV·이미지 저장을 완료하거나 취소하세요.',true);
    remote.exporting=true;
    let copyProgress;
    try {
      const form=ensureSimulationForm();
      const body=JSON.parse(JSON.stringify({analysisId:remote.analysisId,independent:true,maxRows:form.csvMaxRows,splitByDate:form.csvSplitByDate,kind,position,date:state.dashboardDate,...extra}));
      if(kind==='score')Object.assign(body,agentScoreRequest(),{cutoff:clampScore($('#vq43-score-cutoff')?.value ?? state.analysisScoreCutoff,.8),compare:state.analysisScoreCompare});
      body.exportLabel=exportConditionLabel(kind,position,body);
      body.imageGroup=imageCopyGroup(kind,body);
      const picked=await requestSimulationPicker('/api/pick/folder',{initialPath:form.outputRoot||''});
      if(!picked?.ok||!picked.path)return;body.outputDirectory=picked.path;
      let activeExport=null,cancelRequested=false,cancelSent=false;
      const cancelExport=()=>{cancelRequested=true;if(!activeExport)return;cancelSent=true;return analysisApi(activeExport.exportId?'export/cancel':'cancel',{analysisId:remote.analysisId,...(activeExport.exportId?{exportId:activeExport.exportId}:{})});};
      if(body.copyImages)copyProgress=exportProgress(cancelExport);
      const done=await agentAnalysisOperation('export',body,job=>{activeExport=job;copyProgress?.update(job);if(cancelRequested&&!cancelSent)Promise.resolve(cancelExport()).catch(error=>showToast(error.message,true));});
      showToast(exportCompletion(done.result,picked.path));
    }catch(error){showToast(`저장 실패: ${error.message}`,true);}
    finally{copyProgress?.remove();remote.exporting=false;}
  }

  function downloadAllResultsCsv() {
    if(state.remoteAnalysis)return exportAgentAnalysis();
    const model = state.model;
    if (!analysisRecordCount(model)) return showToast('저장할 결과 데이터가 없습니다.', true);
    const tools = model.tools;
    const headers = ['Date', 'Time', 'Cell ID', 'Position', 'Total_result', 'FullPath', 'ProcessedPath', 'Source_File', 'Source_Row', 'WorkspaceType', 'WorkspaceName', 'WorkspaceKey'];
    tools.forEach((tool) => headers.push(`${tool}_result`, `${tool}_score`));
    const lines = [headers.map(csvCell).join(',')];
    const positions = positionNames();
    const sorted = [...model.records].sort((a, b) => dashboardDateForRecord(a).localeCompare(dashboardDateForRecord(b)) || positions.indexOf(a.position) - positions.indexOf(b.position) || a.cellId.localeCompare(b.cellId));
    sorted.forEach((record) => (record.sourceRows || []).forEach((source) => {
      const timestamp = source.captureTimestamp || '';
      const row = [...csvCaptureParts(timestamp), record.cellId, record.position, source.totalResult, source.originalFullPath || source.fullPath || '', source.processedPath || '', source.sourceFileName || '', source.sourceRowNumber || '', source.workspaceType || '', source.workspaceName || '', source.workspaceKey || ''];
      tools.forEach((toolName) => {
        const tool = source.tools[toolName];
        row.push(tool?.result || '', Number.isFinite(tool?.score) ? String(tool.score) : '');
      });
      lines.push(row.map(csvCell).join(','));
    }));
    saveCsvFile(`VisionQC_전체_Position_결과_${lines.length - 1}건.csv`, lines, `전체 Position 원본 결과 ${numberText(lines.length - 1)}행 CSV 저장 완료`);
  }

  function resetThresholds() {
    if (!window.confirm('모든 Position과 Tool의 Threshold를 0.50으로 초기화할까요?')) return;
    state.thresholds = {};
    persistThresholds();
    rebuildModel();
    showToast('모든 Tool Threshold를 0.50으로 초기화했습니다.');
  }

  function actualNgDetectedExclusion(point, threshold) {
    return Array.isArray(point?.otherToolNgScores) && point.otherToolNgScores.some((item) => item.score >= threshold);
  }

  // CSV 중복 행에 Tool 결과가 나뉘어 있어도 Cell ID + Position 전체 기준으로 비교한다.
  function recordOtherToolNgScores(record, selectedTool) {
    const selected = String(selectedTool || '').toLowerCase();
    const highestByTool = new Map();
    (record?.sourceRows || []).forEach((sourceRow) => {
      Object.entries(sourceRow?.tools || {}).forEach(([tool, observation]) => {
        const score = observation?.score;
        if (String(tool).toLowerCase() === selected || observation?.result !== 'NG' || !Number.isFinite(score)) return;
        const prior = highestByTool.get(tool);
        if (!Number.isFinite(prior) || score > prior) highestByTool.set(tool, score);
      });
    });
    return Array.from(highestByTool.entries()).map(([tool, score]) => ({ tool, score }));
  }

  // 메인 화면과 Score 분석이 같은 실제 NG 최소 Score 규칙을 사용한다.
  function actualNgScoreCandidates(records, selectedTool, otherToolExclusionScore) {
    const threshold = clampScore(otherToolExclusionScore, 0.80);
    const eligible = [], excluded = [];
    (records || []).forEach((record) => {
      const excludedByOtherTool = actualNgDetectedExclusion({ otherToolNgScores:recordOtherToolNgScores(record, selectedTool) }, threshold);
      (record.sourceRows || []).forEach((row) => {
        const observation = row?.tools?.[selectedTool];
        if (observation?.result !== 'NG' || !Number.isFinite(observation.score)) return;
        (excludedByOtherTool ? excluded : eligible).push(observation.score);
      });
    });
    return { eligible, excluded, threshold };
  }

  function scorePoints(tool, scope, position, { excludeOtherToolNg = false, otherToolNgScoreThreshold = state.actualNgOtherToolExclusionScore } = {}) {
    const model = state.model;
    const points = [];
    model.records.forEach((record) => {
      if (position !== 'ALL' && record.position !== position) return;
      const hasActualImage = model.actualMap.has(record.key);
      if ((scope === 'ACTUAL_NG_TOOL_NG' || scope === 'ACTUAL_NG_TOOL_OK') && !hasActualImage) return;
      // Match the dashboard's final Cell·Position miss, including threshold-filtered NG observations.
      if (scope === 'ACTUAL_NG_TOOL_OK' && record.totalResult !== 'OK') return;
      record.sourceRows.forEach((row, index) => {
        const observation = row.tools[tool];
        if (!observation || !Number.isFinite(observation.score)) return;
        if (scope === 'TOOL_OK' && observation.result !== 'OK') return;
        if (scope === 'TOOL_NG' && observation.result !== 'NG') return;
        if (scope === 'ACTUAL_NG_TOOL_NG' && observation.result !== 'NG') return;
        const key = `${record.key}|${tool}|${index}`;
        const otherToolNgScores = recordOtherToolNgScores(record, tool);
        const point = { key, recordKey: record.key, sourceRowIndex:index, cellId: record.cellId, position: record.position, result: observation.result, score: observation.score, hasActualImage, hasCsvImage:!!row.fullPath, fullPath:row.fullPath || '', sourceFileName: row.sourceFileName || '', sourceRowNumber: row.sourceRowNumber || '', otherToolNgScores };
        if (excludeOtherToolNg && scope === 'ACTUAL_NG_TOOL_NG' && actualNgDetectedExclusion(point, clampScore(otherToolNgScoreThreshold, 0.80))) return;
        points.push(point);
      });
    });
    return points;
  }

  function analysisScorePointOptions(scope = state.analysisScope) {
    return scope === 'ACTUAL_NG_TOOL_NG'
      ? { excludeOtherToolNg:true, otherToolNgScoreThreshold:state.actualNgOtherToolExclusionScore }
      : {};
  }

  function actualNgMinimumScore(tool, position, otherToolExclusionScore) {
    const candidates = scorePoints(tool, 'ACTUAL_NG_TOOL_NG', position);
    const threshold = clampScore(otherToolExclusionScore, 0.80);
    const excluded = candidates.filter((point) => actualNgDetectedExclusion(point, threshold));
    const eligible = candidates.filter((point) => !actualNgDetectedExclusion(point, threshold));
    return {
      candidates,
      eligible,
      excluded,
      threshold,
      min:eligible.length ? Math.min(...eligible.map((point) => point.score)) : null
    };
  }

  function downloadScoreFilterCsv() {
    if(state.remoteAnalysis)return exportAgentAnalysis('score');
    const cutoffInput = $('#vq43-score-cutoff');
    state.analysisScoreCutoff = clampScore(cutoffInput?.value ?? state.analysisScoreCutoff, 0.80);
    const points = sortAnalysisScorePoints(scorePoints(state.analysisTool, state.analysisScope, state.analysisPosition, analysisScorePointOptions()));
    const filtered = points.filter((point) => state.analysisScoreCompare === 'LTE' ? point.score <= state.analysisScoreCutoff : point.score >= state.analysisScoreCutoff);
    if (!filtered.length) return showToast('조건에 맞는 Score 데이터가 없습니다.', true);
    const lines = [['Cell ID', 'Position', 'Tool', 'Result', 'Score', 'Condition', 'FullPath', 'Source_File', 'Source_Row'].map(csvCell).join(',')];
    const condition = `Score ${state.analysisScoreCompare === 'LTE' ? '<=' : '>='} ${state.analysisScoreCutoff.toFixed(2)}`;
    filtered.forEach((point) => lines.push([point.cellId, point.position, state.analysisTool, point.result, point.score.toFixed(4), condition, point.fullPath || '', point.sourceFileName, point.sourceRowNumber].map(csvCell).join(',')));
    const scopeLabel = state.analysisScope === 'TOOL_OK' ? 'TOOL_OK' : state.analysisScope === 'TOOL_NG' ? 'TOOL_NG' : state.analysisScope === 'ACTUAL_NG_TOOL_NG' ? 'ACTUAL_NG_DETECTED' : 'ACTUAL_NG_MISSED';
    saveCsvFile(`VisionQC_${state.analysisPosition}_${state.analysisTool}_${scopeLabel}_${state.analysisScoreCompare}_${state.analysisScoreCutoff.toFixed(2)}_${filtered.length}건.csv`, lines, `Score 조건 ${numberText(filtered.length)}건 CSV 저장 완료`);
  }

  function customDropdown(kind, label, value, options) {
    const selected = options.find((option) => option.value === value) || options[0];
    return `<div class="vq43-dropdown-field"><label>${escapeHtml(label)}</label><div class="vq43-dropdown" data-vq-dropdown="${kind}"><button type="button" class="vq43-dropdown-button" data-vq-dropdown-toggle="${escapeHtml(kind)}" title="${escapeHtml(label)} 선택" aria-haspopup="listbox" aria-expanded="false"><span>${escapeHtml(selected?.label || '')}</span><b aria-hidden="true">⌄</b></button><div class="vq43-dropdown-menu" role="listbox">${options.map((option) => `<button type="button" class="vq43-dropdown-option ${option.value === value ? 'selected' : ''}" data-value="${escapeHtml(option.value)}" role="option" aria-selected="${option.value === value}">${escapeHtml(option.label)}</button>`).join('')}</div></div></div>`;
  }

  function sortAnalysisScorePoints(points) {
    return [...(points || [])].sort((left, right) =>
      Number(left.score || 0) - Number(right.score || 0) ||
      String(left.position || '').localeCompare(String(right.position || '')) ||
      String(left.cellId || '').localeCompare(String(right.cellId || '')) ||
      Number(left.sourceRowNumber || 0) - Number(right.sourceRowNumber || 0) ||
      String(left.key || '').localeCompare(String(right.key || ''))
    );
  }

  function agentScoreRequest() {
    return {analysisId:state.remoteAnalysis.analysisId,tool:state.analysisTool,position:state.analysisPosition,scope:state.analysisScope,
      excludeOtherToolNg:state.analysisScope==='ACTUAL_NG_TOOL_NG',exclusionThreshold:state.actualNgOtherToolExclusionScore,pageSize:300};
  }

  function adoptAgentScorePage(page) {
    state.analysisPoints=(page.records || []).map(row=>({ ...row,key:`agent-score:${row.observationId}`,recordKey:`agent-score:${row.observationId}`,
      sourceRowIndex:0,hasCsvImage:!!row.fullPath,hasActualImage:!!row.hasActualImage,otherToolNgScores:[] }));
    state.analysisPointMap=new Map(state.analysisPoints.map(point=>[point.key,point]));
    state.model.recordMap=new Map();state.model.actualMap=new Map();
    state.analysisPoints.forEach(point=>{
      const source={...point,tools:{[state.analysisTool]:{tool:state.analysisTool,result:point.result,score:point.score,overlayPath:point.overlayPath}},totalResult:point.result};
      state.model.recordMap.set(point.recordKey,{key:point.recordKey,cellId:point.cellId,position:point.position,tools:source.tools,sourceRows:[source],totalResult:point.result});
    });
  }

  async function loadAgentScores() {
    const remote=state.remoteAnalysis;if(!remote||remote.scoresLoading||remote.refreshing)return;
    const request=agentScoreRequest(),key=JSON.stringify({...request,revision:remote.revision||0});
    remote.scoresLoading=true;remote.scoreError='';remote.scoreErrorKey='';
    try {
      await waitAnalysisOperation(await analysisApi('status',{analysisId:remote.analysisId}));
      const stats=(await agentAnalysisOperation('statistics',request)).result;
      let minimum={min:null,eligible:0,total:0};
      if(state.model.actualUniqueCount){
        const all=(await agentAnalysisOperation('statistics',{...request,scope:'ACTUAL_NG_TOOL_NG',excludeOtherToolNg:false})).result;
        const eligible=(await agentAnalysisOperation('statistics',{...request,scope:'ACTUAL_NG_TOOL_NG',excludeOtherToolNg:true})).result;
        minimum={min:eligible.total.min,eligible:eligible.total.count,total:all.total.count};
      }
      const response=await analysisApi('score-window',{...request,afterScore:-1,afterId:0});
      if(state.remoteAnalysis!==remote||JSON.stringify({...agentScoreRequest(),revision:remote.revision||0})!==key)return;
      remote.scores={key,requestKey:JSON.stringify(request),stats,minimum,page:response.page,offset:0};adoptAgentScorePage(response.page);
    } catch(error){if(state.remoteAnalysis===remote&&JSON.stringify({...agentScoreRequest(),revision:remote.revision||0})===key){remote.scoreError=error.message;remote.scoreErrorKey=key;showToast(`Score 조회 실패: ${error.message}`,true);}}
    finally {
      remote.scoresLoading=false;
      if(state.remoteAnalysis===remote&&state.page==='analysis'){
        renderCurrentPage();
      }
    }
  }

  async function changeAgentScorePage(direction) {
    const remote=state.remoteAnalysis,view=remote?.scores;if(!view||remote.scoresLoading)return;
    const key=JSON.stringify({...agentScoreRequest(),revision:remote.revision||0});if(view.key!==key)return;
    if(direction<0&&view.offset===0)return showModalBoundary(-1);
    if(direction>0&&!view.page.hasMore)return showModalBoundary(1);
    remote.scoresLoading=true;
    try {
      const previous=direction<0;
      const response=await analysisApi('score-window',{...agentScoreRequest(),previous,
        afterScore:previous?view.page.previousScore:view.page.nextScore,afterId:previous?view.page.previousId:view.page.nextId});
      if(state.remoteAnalysis!==remote||remote.scores!==view||JSON.stringify({...agentScoreRequest(),revision:remote.revision||0})!==key)return;
      view.offset=Math.max(0,view.offset+(previous?-response.page.records.length:view.page.records.length));
      view.page={...response.page,hasMore:previous?true:response.page.hasMore};adoptAgentScorePage(view.page);
      return true;
    }catch(error){showToast(error.message,true);}finally{remote.scoresLoading=false;if(state.remoteAnalysis===remote&&state.page==='analysis')renderCurrentPage();}
  }

  function renderAgentAnalysis() {
    const remote=state.remoteAnalysis,model=state.model;
    if((!analysisRecordCount(model)||!model.tools.length)&&!remote.needsRestore&&!remote.refreshing)return emptyPage('Score 분석 데이터가 없습니다','Tool 결과를 포함한 CSV를 입력하세요.');
    if(!model.tools.includes(state.analysisTool))state.analysisTool=model.tools[0];
    const scopes=[{value:'TOOL_OK',label:'선택 Tool의 OK Score'},{value:'TOOL_NG',label:'선택 Tool의 NG Score'},{value:'ACTUAL_NG_TOOL_NG',label:'NG Image를 NG로 검출한 Score'},{value:'ACTUAL_NG_TOOL_OK',label:'실제 미검 Cell의 Tool Score'}];
    const key=JSON.stringify({...agentScoreRequest(),revision:remote.revision||0});
    if(remote.scoreError&&remote.scoreErrorKey!==key){remote.scoreError='';remote.scoreErrorKey='';}
    const ready=remote.scores?.key===key;
    const cached=remote.scores?.requestKey===JSON.stringify(agentScoreRequest())?remote.scores:null;
    const view=ready?remote.scores:cached;
    const statusText=ready?'':remote.scoreError||'에이전트에서 최신 Score를 집계하고 있습니다.';
    const displayed=$('#vq43-page .vq43-analysis-page');
    // Keep the last complete frame during live refresh; never replace it with a different loading layout.
    if(!ready&&view&&!remote.scoreError&&displayed?.dataset.scoreKey===view.key){
      const status=$('#vq43-agent-score-status');if(status)status.textContent=statusText;
      if(!remote.scoreError)loadAgentScores();return;
    }
    const filters=`<div class="vq43-filter">${customDropdown('position','Position',state.analysisPosition,[{value:'ALL',label:'전체 Position'},...model.positionSummaries.map(p=>({value:p.position,label:p.position}))])}${customDropdown('tool','Tool',state.analysisTool,model.tools.map(tool=>({value:tool,label:tool})))}${customDropdown('scope','분석 범위',state.analysisScope,scopes)}</div>`;
    const total=view?.stats.total||{count:0},minimum=view?.minimum||{min:null,eligible:0,total:0};
    const scorePoints=view?state.analysisPoints:[];
    const scopeInfo = {
      TOOL_OK: { text: '실제 NG 이미지 경로와 관계없이 선택 Tool의 원본 OK 판정 Score만 표시합니다.', label: '선택 Tool의 OK Score', color: '초록: Tool OK Score' },
      TOOL_NG: { text: '실제 NG 이미지 경로와 관계없이 선택 Tool의 원본 NG 판정 Score만 표시합니다.', label: '선택 Tool의 NG Score', color: '빨강: Tool NG Score' },
      ACTUAL_NG_TOOL_NG: { text: `NG 이미지 폴더에 동일 Cell ID + Position 이미지가 있고, 선택 Tool이 NG로 판정한 Score만 표시합니다. 다른 Tool이 NG이고 ${state.actualNgOtherToolExclusionScore.toFixed(2)} 이상인 행은 모든 차트·KPI·CSV에서 제외합니다.`, label: 'NG Image를 NG로 검출한 Score', color: '빨강: 실제 NG 이미지 중 Tool NG Score' },
      ACTUAL_NG_TOOL_OK: { text: '동일 날짜 · Cell ID · Position의 실제 NG 이미지가 있고, Threshold 적용 후 최종 시뮬레이션 판정이 OK인 미검 Cell의 선택 Tool Score를 표시합니다. 점의 OK/NG는 원본 Tool 판정입니다.', label: '실제 미검 Cell의 Tool Score', color: '실제 미검 Cell · 색상은 원본 Tool 판정' }
    }[state.analysisScope];

    const summaryRow=label=>{const r=(view?.stats.byResult||[]).find(r=>r.result===label)||{count:0};return `<div class="vq43-table-row"><span class="tool ${label === 'NG' ? 'vq43-red' : 'vq43-green'}">${label}</span><span>${numberText(r.count)}</span><span class="vq43-mono">${scoreText(r.mean)}</span><span class="vq43-mono vq43-amber">${scoreText(r.min)}</span><span class="vq43-mono">${scoreText(r.max)}</span><span class="vq43-mono">${scoreText(r.median)}</span></div>`;};
    const weighted=(view?.stats.bins||[]).map(bin=>({score:(Number(bin.bin)+.5)/20,result:bin.result,weight:Number(bin.count)}));
    $('#vq43-page').innerHTML = `
      <div class="vq43-content vq43-analysis-page" data-score-key="${escapeHtml(view?.key||'')}"><div class="vq43-eyebrow" style="color:#a78bfa">Detailed Analysis</div><h1 class="vq43-title">Tool별 Score 분석</h1><p class="vq43-subtitle">Tool 판정 결과와 Score를 조건별로 분리하여 분석합니다.</p>
        <div class="vq43-analysis-upper-grid"><div class="vq43-analysis-left"><div class="vq43-filter">${customDropdown('position', 'Position', state.analysisPosition, [{ value: 'ALL', label: '전체 Position' }, ...model.positionSummaries.map(p=>p.position).map((position) => ({ value: position, label: position }))])}${customDropdown('tool', 'Tool', state.analysisTool, model.tools.map((tool) => ({ value: tool, label: tool })))}${customDropdown('scope', '분석 범위', state.analysisScope, [{ value: 'TOOL_OK', label: '선택 Tool의 OK Score' }, { value: 'TOOL_NG', label: '선택 Tool의 NG Score' }, { value: 'ACTUAL_NG_TOOL_NG', label: 'NG Image를 NG로 검출한 Score' }, { value: 'ACTUAL_NG_TOOL_OK', label: '실제 미검 Cell의 Tool Score' }])}</div><div class="vq43-note vq43-analysis-scope-note">${escapeHtml(scopeInfo.text)}<div id="vq43-agent-score-status" role="status" style="min-height:16px">${escapeHtml(statusText)}</div></div><div class="vq43-kpi-grid">${kpi('Score 데이터', view?numberText(total.count):'—', `OK ${numberText((view?.stats.byResult||[]).find(r=>r.result==='OK')?.count||0)} · NG ${numberText((view?.stats.byResult||[]).find(r=>r.result==='NG')?.count||0)}`)}${kpi('평균 Score', scoreText(total.mean), '그래프 파란 점선', 'blue')}${kpi('최소 Score', scoreText(total.min), '그래프 노란 강조', 'amber')}${kpi('최대 / 중앙값', scoreText(total.max), `Median ${scoreText(total.median)}`)}</div></div><div class="vq43-analysis-right"><div class="vq43-analysis-export"><div><strong>Score 조건 CSV 저장</strong><span>현재 Position · Tool · 분석 범위 안에서 Score 조건으로 필터합니다.</span></div><label>Score<input id="vq43-score-cutoff" type="number" inputmode="decimal" min="0.50" max="1.00" step="0.01" value="${state.analysisScoreCutoff.toFixed(2)}"></label>${customDropdown('compare', '조건', state.analysisScoreCompare, [{ value: 'GTE', label: '이상 (≥)' }, { value: 'LTE', label: '이하 (≤)' }])}<div class="vq4812-export-actions"><button class="vq43-btn vq43-btn-green" data-vq-action="download-score-filter" title="선택 Position·Tool·분석 범위·Score 조건으로 CSV 저장">CSV 저장</button><button class="vq43-btn" data-vq-action="copy-score-images" title="같은 Score 조건의 CSV와 원본 이미지 복사">이미지 복사</button></div></div><section class="vq43-actual-ng-minimum"><div><strong>실제 NG 검출 최소 Score</strong><p>선택 Tool이 실제 NG 이미지를 NG로 검출한 점수만 대상으로 계산합니다. 다른 Tool이 함께 NG이고 아래 기준 이상이면 그 행은 최소값 후보에서 제외합니다.</p></div><label>다른 Tool NG 제외 기준<input id="vq43-actual-ng-exclusion-score" type="number" inputmode="decimal" min="0.50" max="1.00" step="0.01" value="${state.actualNgOtherToolExclusionScore.toFixed(2)}"></label><div class="vq43-actual-ng-minimum-value"><span>조건 적용 최소</span><b>${scoreText(minimum.min)}</b><small>후보 ${numberText(minimum.eligible)} · 제외 ${numberText(minimum.total-minimum.eligible)} / 전체 ${numberText(minimum.total)}</small></div></section><div class="vq43-table vq43-summary-table"><div class="vq43-table-row head"><span>구분</span><span>개수</span><span>평균</span><span>최소</span><span>최대</span><span>중앙값</span></div>${summaryRow('OK')}${summaryRow('NG')}</div></div></div>
        <div class="vq43-chart-grid"><div class="vq43-chart-card"><div class="vq43-chart-head"><div><h3>Score 분포</h3><p>${escapeHtml(scopeInfo.color)}</p></div><span>▥</span></div><div class="vq43-chart-area">${total.count ? histogramSvg(weighted) : '<div class="vq43-chart-empty">해당 조건의 Score가 없습니다.</div>'}</div></div><div class="vq43-chart-card"><div class="vq43-chart-head"><div><h3>Cell별 Score</h3><p>낮은 Score부터 정렬 · 점 클릭 시 CSV FullPath 또는 실제 NG 이미지를 표시합니다.</p></div><button class="vq43-chart-expand-btn" type="button" data-vq-action="open-chart-modal" ${scorePoints.length ? '' : 'disabled'}>⛶ 확대 보기</button></div><div class="vq43-history-navigation"><span>${numberText((view?.offset||0)+(scorePoints.length?1:0))}–${numberText((view?.offset||0)+scorePoints.length)} / ${numberText(total.count)}</span><button class="vq43-btn" data-agent-score-page="-1" ${(view?.offset||0)===0?'disabled':''}>이전</button><button class="vq43-btn" data-agent-score-page="1" ${!view?.page.hasMore?'disabled':''}>다음</button></div><div class="vq43-chart-area vq43-analysis-scatter">${scorePoints.length ? scatterSvg(scorePoints,{interactive:true}) : '<div class="vq43-chart-empty">해당 조건의 Score가 없습니다.</div>'}</div></div></div>
      </div>`;
    if(!ready&&!remote.scoreError&&model.tools.length&&!remote.needsRestore)loadAgentScores();
    $$('[data-agent-score-page]').forEach(button=>button.onclick=()=>changeAgentScorePage(Number(button.dataset.agentScorePage)));
    if(remote.scoreError){const status=$('#vq43-agent-score-status');if(status){const button=document.createElement('button');button.className='vq43-btn';button.dataset.agentScoreRetry='';button.textContent='다시 조회';button.title='현재 Position·Tool·분석 범위를 유지하고 Score를 다시 조회합니다.';button.onclick=()=>{remote.scoreError='';remote.scoreErrorKey='';renderCurrentPage();};status.append(' ',button);}}
  }

  function renderAnalysis() {
    if(state.remoteAnalysis)return renderAgentAnalysis();
    const model = state.model;
    if (!analysisRecordCount(model) || !model.tools.length) return emptyPage('Score 분석 데이터가 없습니다', '설정에서 *_result 및 *_score 열이 포함된 Position 결과 파일을 입력하세요.');
    if (!model.tools.includes(state.analysisTool)) state.analysisTool = model.tools[0];
    const allowedScopes = ['TOOL_OK', 'TOOL_NG', 'ACTUAL_NG_TOOL_NG', 'ACTUAL_NG_TOOL_OK'];
    if (!allowedScopes.includes(state.analysisScope)) state.analysisScope = 'TOOL_NG';
    // 그래프와 이미지 뷰어가 같은 낮은 Score -> 높은 Score 순서를 공유해야 한다.
    const points = sortAnalysisScorePoints(scorePoints(state.analysisTool, state.analysisScope, state.analysisPosition, analysisScorePointOptions()));
    state.analysisPoints = points;
    state.analysisPointMap = new Map(points.map((point) => [point.key, point]));
    const values = points.map((point) => point.score);
    const avg = mean(values), min = values.length ? Math.min(...values) : null, max = values.length ? Math.max(...values) : null, med = median(values);
    const okValues = points.filter((point) => point.result === 'OK').map((point) => point.score);
    const ngValues = points.filter((point) => point.result === 'NG').map((point) => point.score);
    const actualNgMinimum = actualNgMinimumScore(state.analysisTool, state.analysisPosition, state.actualNgOtherToolExclusionScore);
    const scopeInfo = {
      TOOL_OK: { text: '실제 NG 이미지 경로와 관계없이 선택 Tool의 원본 OK 판정 Score만 표시합니다.', label: '선택 Tool의 OK Score', color: '초록: Tool OK Score' },
      TOOL_NG: { text: '실제 NG 이미지 경로와 관계없이 선택 Tool의 원본 NG 판정 Score만 표시합니다.', label: '선택 Tool의 NG Score', color: '빨강: Tool NG Score' },
      ACTUAL_NG_TOOL_NG: { text: `NG 이미지 폴더에 동일 Cell ID + Position 이미지가 있고, 선택 Tool이 NG로 판정한 Score만 표시합니다. 다른 Tool이 NG이고 ${state.actualNgOtherToolExclusionScore.toFixed(2)} 이상인 행은 모든 차트·KPI·CSV에서 제외합니다.`, label: 'NG Image를 NG로 검출한 Score', color: '빨강: 실제 NG 이미지 중 Tool NG Score' },
      ACTUAL_NG_TOOL_OK: { text: '동일 날짜 · Cell ID · Position의 실제 NG 이미지가 있고, Threshold 적용 후 최종 시뮬레이션 판정이 OK인 미검 Cell의 선택 Tool Score를 표시합니다. 점의 OK/NG는 원본 Tool 판정입니다.', label: '실제 미검 Cell의 Tool Score', color: '실제 미검 Cell · 색상은 원본 Tool 판정' }
    }[state.analysisScope];
    $('#vq43-page').innerHTML = `
      <div class="vq43-content vq43-analysis-page"><div class="vq43-eyebrow" style="color:#a78bfa">Detailed Analysis</div><h1 class="vq43-title">Tool별 Score 분석</h1><p class="vq43-subtitle">Tool 판정 결과와 Score를 조건별로 분리하여 분석합니다.</p>
        <div class="vq43-analysis-upper-grid"><div class="vq43-analysis-left"><div class="vq43-filter">${customDropdown('position', 'Position', state.analysisPosition, [{ value: 'ALL', label: '전체 Position' }, ...positionNames().map((position) => ({ value: position, label: position }))])}${customDropdown('tool', 'Tool', state.analysisTool, model.tools.map((tool) => ({ value: tool, label: tool })))}${customDropdown('scope', '분석 범위', state.analysisScope, [{ value: 'TOOL_OK', label: '선택 Tool의 OK Score' }, { value: 'TOOL_NG', label: '선택 Tool의 NG Score' }, { value: 'ACTUAL_NG_TOOL_NG', label: 'NG Image를 NG로 검출한 Score' }, { value: 'ACTUAL_NG_TOOL_OK', label: '실제 미검 Cell의 Tool Score' }])}</div><div class="vq43-note vq43-analysis-scope-note">${escapeHtml(scopeInfo.text)}</div><div class="vq43-kpi-grid">${kpi('Score 데이터', numberText(points.length), `OK ${okValues.length} · NG ${ngValues.length}`)}${kpi('평균 Score', scoreText(avg), '그래프 파란 점선', 'blue')}${kpi('최소 Score', scoreText(min), '그래프 노란 강조', 'amber')}${kpi('최대 / 중앙값', scoreText(max), `Median ${scoreText(med)}`)}</div></div><div class="vq43-analysis-right"><div class="vq43-analysis-export"><div><strong>Score 조건 CSV 저장</strong><span>현재 Position · Tool · 분석 범위 안에서 Score 조건으로 필터합니다.</span></div><label>Score<input id="vq43-score-cutoff" type="number" inputmode="decimal" min="0.50" max="1.00" step="0.01" value="${state.analysisScoreCutoff.toFixed(2)}"></label>${customDropdown('compare', '조건', state.analysisScoreCompare, [{ value: 'GTE', label: '이상 (≥)' }, { value: 'LTE', label: '이하 (≤)' }])}<div class="vq4812-export-actions"><button class="vq43-btn vq43-btn-green" data-vq-action="download-score-filter" title="선택 Position·Tool·분석 범위·Score 조건으로 CSV 저장">CSV 저장</button><button class="vq43-btn" data-vq-action="copy-score-images" title="같은 Score 조건의 CSV와 원본 이미지 복사">이미지 복사</button></div></div><section class="vq43-actual-ng-minimum"><div><strong>실제 NG 검출 최소 Score</strong><p>선택 Tool이 실제 NG 이미지를 NG로 검출한 점수만 대상으로 계산합니다. 다른 Tool이 함께 NG이고 아래 기준 이상이면 그 행은 최소값 후보에서 제외합니다.</p></div><label>다른 Tool NG 제외 기준<input id="vq43-actual-ng-exclusion-score" type="number" inputmode="decimal" min="0.50" max="1.00" step="0.01" value="${actualNgMinimum.threshold.toFixed(2)}"></label><div class="vq43-actual-ng-minimum-value"><span>조건 적용 최소</span><b>${scoreText(actualNgMinimum.min)}</b><small>후보 ${numberText(actualNgMinimum.eligible.length)} · 제외 ${numberText(actualNgMinimum.excluded.length)} / 전체 ${numberText(actualNgMinimum.candidates.length)}</small></div></section><div class="vq43-table vq43-summary-table"><div class="vq43-table-row head"><span>구분</span><span>개수</span><span>평균</span><span>최소</span><span>최대</span><span>중앙값</span></div>${scoreSummaryRow('OK', okValues)}${scoreSummaryRow('NG', ngValues)}</div></div></div>
        <div class="vq43-chart-grid"><div class="vq43-chart-card"><div class="vq43-chart-head"><div><h3>Score 분포</h3><p>${escapeHtml(scopeInfo.color)}</p></div><span>▥</span></div><div class="vq43-chart-area">${points.length ? histogramSvg(points) : '<div class="vq43-chart-empty">해당 조건의 Score가 없습니다.</div>'}</div></div><div class="vq43-chart-card"><div class="vq43-chart-head"><div><h3>Cell별 Score</h3><p>낮은 Score부터 정렬 · 점 클릭 시 CSV FullPath 또는 실제 NG 이미지를 표시합니다.</p></div><button class="vq43-chart-expand-btn" type="button" data-vq-action="open-chart-modal" ${points.length ? '' : 'disabled'}>⛶ 확대 보기</button></div><div class="vq43-chart-area vq43-analysis-scatter">${points.length ? scatterSvg(points,{interactive:true}) : '<div class="vq43-chart-empty">해당 조건의 Score가 없습니다.</div>'}</div></div></div>
      </div>`;
  }

  function scoreSummaryRow(label, values) {
    return `<div class="vq43-table-row"><span class="tool ${label === 'NG' ? 'vq43-red' : 'vq43-green'}">${label}</span><span>${values.length}</span><span class="vq43-mono">${scoreText(mean(values))}</span><span class="vq43-mono vq43-amber">${scoreText(values.length ? Math.min(...values) : null)}</span><span class="vq43-mono">${scoreText(values.length ? Math.max(...values) : null)}</span><span class="vq43-mono">${scoreText(median(values))}</span></div>`;
  }

  function histogramSvg(points) {
    const width = 900, height = 280, left = 54, right = 18, top = 24, bottom = 44;
    const minScore = 0.50, maxScore = 1.00, step = 0.05;
    const bucketCount = Math.round((maxScore - minScore) / step);
    const plotW = width - left - right, plotH = height - top - bottom;
    const buckets = Array.from({ length: bucketCount }, (_, i) => ({ start: minScore + i * step, end: minScore + (i + 1) * step, ok: 0, ng: 0 }));
    points.forEach((point) => {
      const clamped = Math.max(minScore, Math.min(maxScore, point.score));
      const index = Math.min(bucketCount - 1, Math.max(0, Math.floor((clamped - minScore) / step)));
      if (point.result === 'NG') buckets[index].ng += Number(point.weight ?? 1); else buckets[index].ok += Number(point.weight ?? 1);
    });
    const maxCount = Math.max(1, ...buckets.flatMap((bucket) => [bucket.ok, bucket.ng]));
    const groupW = plotW / bucketCount, barW = groupW * .31;
    const countGrid = [0,.25,.5,.75,1].map((ratio) => {
      const y = top + plotH * (1-ratio);
      return `<line x1="${left}" x2="${width-right}" y1="${y}" y2="${y}" stroke="#1e293b"/><text x="${left-9}" y="${y+4}" text-anchor="end" font-size="13" fill="#64748b">${Math.round(maxCount*ratio)}</text>`;
    }).join('');
    const bars = buckets.map((bucket, i) => {
      const center = left + groupW*i + groupW/2;
      const okH = plotH*bucket.ok/maxCount, ngH = plotH*bucket.ng/maxCount;
      return `<rect x="${center-barW-1}" y="${top+plotH-okH}" width="${barW}" height="${okH}" rx="2" fill="#10b981"><title>${bucket.start.toFixed(2)}~${bucket.end.toFixed(2)} OK ${bucket.ok}</title></rect><rect x="${center+1}" y="${top+plotH-ngH}" width="${barW}" height="${ngH}" rx="2" fill="#ef4444"><title>${bucket.start.toFixed(2)}~${bucket.end.toFixed(2)} NG ${bucket.ng}</title></rect><text x="${center}" y="${height-15}" text-anchor="middle" font-size="12" fill="#64748b">${bucket.start.toFixed(2)}</text>`;
    }).join('');
    return `<svg viewBox="0 0 ${width} ${height}">${countGrid}${bars}<line x1="${left}" x2="${width-right}" y1="${top+plotH}" y2="${top+plotH}" stroke="#475569"/><text x="${width-right}" y="${height-3}" text-anchor="end" font-size="12" fill="#64748b">Score (0.05 간격)</text></svg>`;
  }

  function scatterSvg(points, options = {}) {
    const sorted = sortAnalysisScorePoints(points), values = sorted.map((point) => point.score), avg = mean(values), min = values.length ? Math.min(...values) : null;
    const width=options.width || 900,height=options.height || 300,left=options.large?72:54,right=options.large?34:20,top=options.large?38:24,bottom=options.large?58:42,plotW=width-left-right,plotH=height-top-bottom;
    const minScore = 0.50, maxScore = 1.00, step = 0.05;
    const y = (score) => {
      const clamped = Math.max(minScore, Math.min(maxScore, score));
      return top + plotH * (1 - (clamped - minScore) / (maxScore - minScore));
    };
    const x = (index) => left+(sorted.length<=1?plotW/2:plotW*index/(sorted.length-1));
    const ticks = Array.from({ length: 11 }, (_, i) => minScore + i * step);
    const tickFont = options.large ? 17 : 12;
    const grid=ticks.map((value)=>`<line x1="${left}" x2="${width-right}" y1="${y(value)}" y2="${y(value)}" stroke="#1e293b"/><text x="${left-11}" y="${y(value)+5}" text-anchor="end" font-size="${tickFont}" fill="#7c8da8">${value.toFixed(2)}</text>`).join('');
    const lines=`${avg!==null?`<line x1="${left}" x2="${width-right}" y1="${y(avg)}" y2="${y(avg)}" stroke="#38bdf8" stroke-width="2" stroke-dasharray="6 5"/><text x="${width-right}" y="${y(avg)-8}" text-anchor="end" font-size="${options.large?18:13}" fill="#7dd3fc">AVG ${avg.toFixed(4)}</text>`:''}${min!==null?`<line x1="${left}" x2="${width-right}" y1="${y(min)}" y2="${y(min)}" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="3 4"/><text x="${left+5}" y="${y(min)-8}" font-size="${options.large?18:13}" fill="#fbbf24">MIN ${min.toFixed(4)}</text>`:''}`;
    const poly=sorted.length>1?`<polyline points="${sorted.map((point,i)=>`${x(i)},${y(point.score)}`).join(' ')}" fill="none" stroke="#334155" stroke-width="${options.large?1.5:1}"/>`:'';
    const dots=sorted.map((point,i)=>{
      const attrs = options.interactive ? ` class="vq43-scatter-point" data-vq-point-key="${escapeHtml(point.key)}" tabindex="0" role="button" aria-label="${escapeHtml(point.cellId)} ${escapeHtml(point.position)} Score ${point.score.toFixed(4)}"` : '';
      const radius = point.score===min ? (options.large?8:5) : (options.large?6:3.5);
      const imageStroke = point.hasActualImage ? '#a78bfa' : '#0f172a';
      return `<circle${attrs} cx="${x(i)}" cy="${y(point.score)}" r="${radius}" fill="${point.result==='NG'?'#ef4444':'#10b981'}" stroke="${point.score===min?'#fbbf24':imageStroke}" stroke-width="${point.score===min?3:(point.hasActualImage?2:1)}"><title>${escapeHtml(point.cellId)} · ${escapeHtml(point.position)} · ${point.result} · Score ${point.score.toFixed(4)}${point.hasActualImage?' · 이미지 있음':''}</title></circle>`;
    }).join('');
    return `<svg viewBox="0 0 ${width} ${height}" data-vq-scatter-svg="1">${grid}${lines}${poly}${dots}<text x="${left}" y="${height-(options.large?18:12)}" font-size="${options.large?17:13}" fill="#7c8da8">낮은 Score</text><text x="${width-right}" y="${height-(options.large?18:12)}" text-anchor="end" font-size="${options.large?17:13}" fill="#7c8da8">높은 Score</text></svg>`;
  }

  function parseHistoryCellIds(value) {
    const source = Array.isArray(value) ? value : String(value || '').split(/[\r\n,;\t ]+/);
    const seen = new Set();
    const ids = [];
    source.forEach((item) => {
      const id = String(item || '').trim().toUpperCase();
      if (!id || seen.has(id) || ids.length >= 10000) return;
      seen.add(id);
      ids.push(id);
    });
    return ids;
  }

  function applyMainDashboardLayout() {
    if (state.page !== 'main') return;
    const content = $('#vq43-page > .vq43-content');
    if (!content) return;
    if (content.querySelector(':scope > .vq43-main-column')) return;
    content.classList.add('vq43-main-dashboard');
    $$('.vq43-section', content).forEach((section) => {
      const title = section.querySelector('.vq43-section-title h3')?.textContent?.trim() || '';
      if (title === 'Cell별 NG') section.classList.add('vq43-main-cell');
      else if (title === 'Position별 NG') section.classList.add('vq43-main-position');
      else if (title === 'Position별 Tool NG 구성') section.classList.add('vq43-main-tools');
      else if (title === 'Position별 미검 Cell ID') section.classList.add('vq43-main-misses');
    });
    const cell = $('.vq43-main-cell', content), position = $('.vq43-main-position', content);
    const history = $('.vq43-main-history-dashboard', content), tools = $('.vq43-main-tools', content);
    if (cell && position && history && tools) {
      const left = document.createElement('div'), right = document.createElement('div');
      left.className = 'vq43-main-column vq43-main-column-left';
      right.className = 'vq43-main-column vq43-main-column-right';
      content.insertBefore(left, cell);
      content.insertBefore(right, cell);
      left.append(cell, position);
      const misses = $('.vq43-main-misses', content);
      if (misses) left.append(misses);
      right.append(history, tools);
    }
  }

  function openHistoryCellIdDialog() {
    state.historyCellIdDraft = (state.historyFilters.cellIds || []).join('\n');
    state.historyCellDialogOpen = true;
    renderHistory();
    bindPageControls();
    setTimeout(() => $('#vq43-history-cell-id-draft')?.focus(), 0);
  }

  function closeHistoryCellIdDialog() {
    state.historyCellDialogOpen = false;
    renderHistory();
    bindPageControls();
  }

  function applyHistoryCellIds() {
    const input = $('#vq43-history-cell-id-draft');
    const ids = parseHistoryCellIds(input?.value ?? state.historyCellIdDraft);
    state.historyFilters.cellIds = ids;
    state.historyFilters.cellId = '';
    state.historyCellIdDraft = ids.join('\n');
    state.historyCellDialogOpen = false;
    refreshHistory(true);
  }

  function clearHistoryCellIds() {
    state.historyFilters.cellIds = [];
    state.historyFilters.cellId = '';
    state.historyCellIdDraft = '';
    state.historyCellDialogOpen = false;
    refreshHistory(true);
  }

  function historySelectOptions(items, selected, allLabel = '전체') {
    const normalized = (Array.isArray(items) ? items : []).map((item) => typeof item === 'string'
      ? { value:item, label:item }
      : { value:String(item?.value ?? item?.key ?? ''), label:String(item?.label ?? item?.name ?? item?.value ?? '') })
      .filter((item) => item.value);
    if (selected && !normalized.some((item) => item.value === selected)) normalized.unshift({ value:selected, label:selected });
    return '<option value="">' + escapeHtml(allLabel) + '</option>' + normalized.map((item) =>
      '<option value="' + escapeHtml(item.value) + '" ' + (item.value === selected ? 'selected' : '') + '>' + escapeHtml(item.label) + '</option>').join('');
  }

  function historyWorkspaceType(item) {
    const explicit = String(item?.workspaceType ?? item?.type ?? '').trim().toLowerCase();
    if (explicit) return explicit;
    return String(item?.label ?? '').split('·')[0].trim().toLowerCase();
  }

  function historyWorkspacesForType(items, workspaceType) {
    const type = String(workspaceType || '').trim().toLowerCase();
    return (Array.isArray(items) ? items : []).filter((item) => !type || historyWorkspaceType(item) === type);
  }

  function bindHistoryControls(shell) {
    if (state.page !== 'history') return;
    $$('[data-history-field]', shell).forEach((input) => {
      const field = input.dataset.historyField;
      const sync = () => { state.historyFilters[field] = input.value; };
      input.oninput = sync;
      input.onchange = () => {
        sync();
        if (['position','workspaceType','workspaceKey'].includes(field)) {
          if (field === 'position') { state.historyFilters.workspaceType = ''; state.historyFilters.positions=null; }
          if (field !== 'workspaceKey') state.historyFilters.workspaceKey = '';
          if (state.historyData?.filterOptions) {
            state.historyData.filterOptions.tools = [];
            state.historyData.filterOptions.workspaces = field === 'workspaceType' ? historyWorkspacesForType(state.historyData.filterOptions.workspaces, input.value) : field === 'position' ? [] : state.historyData.filterOptions.workspaces;
            if (field === 'position') state.historyData.filterOptions.workspaceTypes = [];
          }
          state.historyFilters.tool = '';
          refreshHistory(true);
        }
      };
      input.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') { event.preventDefault(); refreshHistory(true); }
      };
      input.onclick = (event) => { event.stopPropagation(); if (input.type === 'date') { try { input.showPicker?.(); } catch (_) {} } };
    });
    const draft = $('#vq43-history-cell-id-draft', shell);
    if (draft) {
      draft.oninput = () => { state.historyCellIdDraft = draft.value; };
      draft.onclick = (event) => event.stopPropagation();
      draft.onkeydown = (event) => event.stopPropagation();
    }
  }

  function historyCountBarsLegacy(daily) {
    const rows = Array.isArray(daily) ? daily : [];
    if (!rows.length) return '<div class="vq43-history-empty">표시할 날짜별 이력이 없습니다.</div>';
    const max = Math.max(1, ...rows.map((row) => Number(row.total || 0)));
    return `<div class="vq43-history-bars">${rows.map((row) => {
      const total = Number(row.total || 0), ng = Number(row.ng || 0);
      const ngHeight = Math.max(2, Math.round(ng / max * 100));
      const totalHeight = Math.max(4, Math.round(total / max * 100));
      return `<button type="button" class="vq43-history-bar" title="${escapeHtml(row.date)} · 전체 ${numberText(total)} · NG ${numberText(ng)} (${rateText(row.ngRate)})" data-vq-action="history-day" data-vq-history-day="${escapeHtml(row.date)}"><i style="height:${totalHeight}%"></i><b style="height:${ngHeight}%"></b><span>${escapeHtml(String(row.date || '').slice(5))}</span></button>`;
    }).join('')}</div>`;
  }

  function historyNgAxisMax(rows) {
    const peakPercent = Math.max(0, ...rows.map((row) => {
      const rate = Number(row.ngRate || 0);
      return (Number.isFinite(rate) ? Math.max(0, Math.min(1, rate)) : 0) * 100;
    }));
    return Math.min(100, Math.max(3, Math.ceil(peakPercent + 3))) / 100;
  }

  // 날짜별 최고 NG율보다 3%p 높은 범위만 표시해 낮은 NG율의 변화도 선명하게 비교합니다.
  const historyChartWindows = {};
  function changeHistoryChartWindow(scope, action, date, step = 10) {
    if(scope==='main' && state.remoteAnalysis){
      const remote=state.remoteAnalysis;
      const start=action==='history-chart-latest'||(action==='date'&&!date)?-1:action==='date'?0:(remote.dateWindow?.start||0)+(action==='history-chart-prev'?-step:step);
      analysisApi('dates',{analysisId:remote.analysisId,positions:state.dashboardPositions,date:state.dashboardDate,dateStart:action==='history-chart-latest'||(action==='date'&&!date)?-1:Math.max(0,start),dateAnchor:action==='date'?date:''}).then(response=>{
        if(state.remoteAnalysis===remote&&response.page){remote.dateWindow=response.page;renderCurrentPage();}
      }).catch(error=>showToast(error.message,true));return;
    }
    const view = historyChartWindows[scope];
    if (!view?.rows.length) return;
    if (action === 'history-chart-latest' || (action === 'date' && !date)) view.anchor = null;
    else if (action === 'date') view.anchor = date;
    else {
      const next = Math.max(0, Math.min(Math.max(0,view.rows.length-10), view.start + (action === 'history-chart-prev' ? -step : step)));
      view.anchor = view.rows[next].date;
    }
    renderCurrentPage();
  }

  function historyDateBars(daily) {
    const remoteWindow=state.page==='main'?state.remoteAnalysis?.dateWindow:null;
    if(remoteWindow)daily=remoteWindow.rows;
    const allRows = (Array.isArray(daily) ? daily : []).slice().sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    if (!allRows.length) return '<div class="vq43-history-empty">표시할 날짜별 이력이 없습니다.</div>';
    const height = 220, mainCompact = state.page === 'main', scope = mainCompact ? 'main' : 'history';
    const view = historyChartWindows[scope] || (historyChartWindows[scope] = {anchor:null});
    const found = !remoteWindow && view.anchor ? allRows.findIndex(row=>row.date >= view.anchor) : -1;
    const lastStart = Math.max(0,allRows.length-10);
    const start = view.anchor ? Math.min(lastStart, found < 0 ? lastStart : found) : lastStart;
    view.rows = allRows; view.start = start;
    const rows = allRows.slice(start,start+10), slots = 10;
    const navStart=remoteWindow?remoteWindow.start:start,navCount=remoteWindow?remoteWindow.count:allRows.length;
    const controls = `<div class="vq43-history-navigation"><span>그래프 표시 범위 · ${navStart+1}–${navStart+rows.length} / ${navCount}일</span><div><label>시작 날짜 <input type="date" aria-label="그래프 시작 날짜" data-history-chart-start="${scope}" min="${escapeHtml(remoteWindow?.firstDate || allRows[0].date)}" max="${escapeHtml(remoteWindow?.lastDate || allRows.at(-1).date)}" value="${escapeHtml(rows[0].date)}"></label><button class="vq43-btn" data-vq-action="history-chart-prev" data-chart-scope="${scope}" ${navStart===0?'disabled':''}>이전 10개</button><button class="vq43-btn" data-vq-action="history-chart-next" data-chart-scope="${scope}" ${navStart+10>=navCount?'disabled':''}>다음 10개</button><button class="vq43-btn" data-vq-action="history-chart-latest" data-chart-scope="${scope}">최신</button></div></div>`;
    // Percentage x coordinates resize without scaling the text; ten fixed slots per viewport.
    const left = 0, right = 0, top = 30, bottom = 42;
    const plotW = 100 - left - right, plotH = height - top - bottom;
    const axisMax = historyNgAxisMax(rows);
    const slotWidth = plotW / slots;
    const x = (index) => left + slotWidth * ((slots - rows.length) / 2 + index + 0.5);
    const hitLeft = (index) => x(index) - slotWidth / 2;
    const hitRight = (index) => x(index) + slotWidth / 2;
    const y = (rate) => top + plotH * (1 - Math.max(0, Math.min(axisMax, Number(rate || 0))) / axisMax);
    const grid = [0, .25, .5, .75, 1].map((ratio) => {
      const rate = axisMax * ratio;
      return '<line x1="0%" x2="100%" y1="' + y(rate) + '" y2="' + y(rate) + '"/>';
    }).join('');
    const segments = rows.slice(1).map((row, index) => '<line class="vq43-history-segment" x1="' + x(index) + '%" x2="' + x(index+1) + '%" y1="' + y(rows[index].ngRate) + '" y2="' + y(row.ngRate) + '"/>').join('');
    const dots = rows.map((row, index) => {
      const total = Number(row.total || 0), ng = Number(row.ng || 0), rate = Number(row.ngRate || 0);
      const date = escapeHtml(row.date || '');
      const dateLabel = '<text class="date" x="' + x(index) + '%" y="' + (height-15) + '" text-anchor="middle">' + escapeHtml(String(row.date || '').slice(5)) + '</text>';
      return '<g class="vq43-history-point" data-vq-action="' + (mainCompact ? 'dashboard-day' : 'history-day') + '" data-vq-history-day="' + date + '" role="button" aria-label="' + date + ' 선택" aria-pressed="' + (mainCompact && state.dashboardDate === row.date) + '" tabindex="0"><title>' + date + ' · 전체 ' + numberText(total) + ' · NG ' + numberText(ng) + ' (' + rateText(rate) + ')</title><rect x="' + hitLeft(index) + '%" y="0" width="' + (hitRight(index) - hitLeft(index)) + '%" height="' + height + '" fill="' + (mainCompact && state.dashboardDate === row.date ? 'rgba(59,130,246,.12)' : 'transparent') + '" pointer-events="all"/><circle cx="' + x(index) + '%" cy="' + y(rate) + '" r="5"/><text class="rate" x="' + x(index) + '%" y="' + Math.max(14,y(rate)-10) + '" text-anchor="middle">' + rateText(rate) + '</text>' + dateLabel + '</g>';
    }).join('');
    const axis = [0,.25,.5,.75,1].map(ratio=>'<text x="54" y="'+(y(axisMax*ratio)+4)+'" text-anchor="end">'+Number((axisMax*ratio*100).toFixed(2))+'%</text>').join('');
    const arrows = `<button class="vq43-history-arrow prev" data-vq-action="history-chart-prev" data-chart-scope="${scope}" data-chart-step="5" aria-label="이전 5개 날짜" title="이전 5개 날짜" ${navStart===0?'disabled':''}>‹</button><button class="vq43-history-arrow next" data-vq-action="history-chart-next" data-chart-scope="${scope}" data-chart-step="5" aria-label="다음 5개 날짜" title="다음 5개 날짜" ${navStart+10>=navCount?'disabled':''}>›</button>`;
    return controls + '<div class="vq43-history-line-scroll vq43-history-ten-slots vq43-history-paged"><svg class="vq43-history-axis" width="60" height="220" aria-label="NG율 퍼센트 축">'+axis+'</svg><svg class="vq43-history-line" height="220" style="--history-width:100%;--history-min-width:0px">' + grid + segments + dots + '</svg>' + arrows + '</div>';

  }

  function historyRecordRowsLegacy(items) {
    if (!items?.length) return '<div class="vq43-history-empty">조건에 맞는 검사 이력이 없습니다.</div>';
    return `<div class="vq43-history-table"><div class="vq43-history-row head"><span>촬영/검사 시각</span><span>Cell ID</span><span>Position</span><span>결과</span><span>Tool Score</span><span>이미지</span></div>${items.map((item) => {
      const toolText = (item.tools || []).map((tool) => `<small class="${String(tool.result).toUpperCase()==='NG'?'ng':''}">${escapeHtml(tool.tool)} ${escapeHtml(tool.result || '-')} ${Number.isFinite(tool.score)?Number(tool.score).toFixed(4):'-'}</small>`).join('');
      const result = String(item.totalResult || '-').toUpperCase();
      return `<div class="vq43-history-row" data-vq-history-row="${item.imageId}"><span title="${escapeHtml(item.inspectedAtUtc || '')}">${escapeHtml(formatHistoryTimestamp(item.captureTimestamp || item.inspectedAtUtc))}</span><strong>${escapeHtml(item.cellId || '-')}</strong><span>${escapeHtml(item.position || '-')}</span><b class="${result==='NG'?'ng':'ok'}">${escapeHtml(result)}</b><span class="vq43-history-tools">${toolText || '-'}</span><button class="vq43-btn" data-vq-action="history-open-image" data-vq-history-image-id="${item.imageId}" ${item.fullPath || (item.tools || []).some((tool)=>tool.overlayPath)?'':'disabled'}>이미지</button></div>`;
    }).join('')}</div>`;
  }

  function formatHistoryTimestamp(value) {
    const text = String(value || '').trim();
    const match = text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
    return match ? `${match[1]} / ${match[2]}` : (text || '-');
  }

  function historyRecordRows(items) {
    if (!items?.length) return '<div class="vq43-history-empty">조건에 맞는 검사 이력이 없습니다.</div>';
    const head = '<div class="vq43-history-row head"><span>촬영/검사 시각</span><span>Cell ID</span><span>Position</span><span>Workspace</span><span>결과</span><span>Tool Score</span><span>이미지</span></div>';
    const rows = items.map((item) => {
      const toolText = (item.tools || []).map((tool) => '<small class="' + (String(tool.result).toUpperCase() === 'NG' ? 'ng' : '') + '">' + escapeHtml(tool.tool) + ' ' + escapeHtml(tool.result || '-') + ' ' + (Number.isFinite(tool.score) ? Number(tool.score).toFixed(4) : '-') + '</small>').join('');
      const result = String(item.totalResult || '-').toUpperCase();
      const workspace = [item.workspaceType, item.workspaceName].filter(Boolean).join(' · ') || '-';
      const imageEnabled = item.fullPath || (item.tools || []).some((tool) => tool.overlayPath);
      return '<div class="vq43-history-row" data-vq-history-row="' + item.imageId + '"><span title="' + escapeHtml(item.inspectedAtUtc || '') + '">' + escapeHtml(formatHistoryTimestamp(item.captureTimestamp || item.inspectedAtUtc)) + '</span><strong>' + escapeHtml(item.cellId || '-') + '</strong><span>' + escapeHtml(item.position || '-') + '</span><span class="vq43-history-workspace" title="' + escapeHtml(item.workspaceKey || workspace) + '">' + escapeHtml(workspace) + '</span><b class="' + (result === 'NG' ? 'ng' : 'ok') + '">' + escapeHtml(result) + '</b><span class="vq43-history-tools">' + (toolText || '-') + '</span><button class="vq43-btn" data-vq-action="history-open-image" data-vq-history-image-id="' + item.imageId + '" ' + (imageEnabled ? '' : 'disabled') + '>이미지</button></div>';
    }).join('');
    return '<div class="vq43-history-table">' + head + rows + '</div>';
  }

  function historyResultOptions(selected) {
    return '<option value="" ' + (!selected ? 'selected' : '') + '>전체</option><option value="NG" ' + (selected === 'NG' ? 'selected' : '') + '>NG</option><option value="OK" ' + (selected === 'OK' ? 'selected' : '') + '>OK</option>';
  }

  function renderHistory() {
    const data = state.historyData || { totalCount:0, ngCount:0, uniqueCellCount:0, daily:[], items:[], filterOptions:{} };
    const f = state.historyFilters;
    const options = data.filterOptions || {};
    const workspaceOptions = historyWorkspacesForType(options.workspaces, f.workspaceType);
    if (!state.historyLoading && f.workspaceKey && !workspaceOptions.some((item) => String(item?.value ?? item?.key ?? '') === f.workspaceKey)) f.workspaceKey = '';
    const totalPages = Math.max(1, Math.ceil(Number(data.totalCount || 0) / Number(f.pageSize || 50)));
    const page = Math.max(1, Math.min(Number(f.page || 1), totalPages));
    const status = state.historyLoading ? 'SQLite 이력 조회 중...' : (state.historyFileImport?.running
      ? '대용량 CSV 저장 중 · ' + numberText(state.historyFileImport.processed) + '행'
      : 'SQLite DB · ' + escapeHtml(data.databasePath || 'Local Agent 연결 후 확인'));
    const cellIds = parseHistoryCellIds(f.cellIds || []);
    const cellLabel = cellIds.length ? numberText(cellIds.length) + '개 Cell ID' : '여러 Cell ID 입력';
    const filter = '<section class="vq43-history-filter">'
      + '<label>시작일<input type="date" data-history-field="fromDate" value="' + escapeHtml(f.fromDate) + '"></label>'
      + '<label>종료일<input type="date" data-history-field="toDate" value="' + escapeHtml(f.toDate) + '"></label>'
      + '<label>Cell ID<button type="button" class="vq43-history-cell-button ' + (cellIds.length ? 'active' : '') + '" data-vq-action="history-cell-ids-open">' + cellLabel + '</button></label>'
      + '<label>Position<select data-history-field="position">' + historySelectOptions(options.positions, f.position) + '</select></label>'
      + '<label>Tool<select data-history-field="tool">' + historySelectOptions(options.tools, f.tool) + '</select></label>'
      + '<label>검사 모드<select data-history-field="workspaceType">' + historySelectOptions(options.workspaceTypes, f.workspaceType) + '</select></label>'
      + '<label>Workspace<select data-history-field="workspaceKey">' + historySelectOptions(workspaceOptions, f.workspaceKey) + '</select></label>'
      + '<label>Tool 결과<select data-history-field="toolResult">' + historyResultOptions(f.toolResult) + '</select></label>'
      + '<label>Position 결과<select data-history-field="totalResult">' + historyResultOptions(f.totalResult) + '</select></label>'
      + '</section>';
    const historyBusy = state.historyLoading || state.historyFileImport?.running;
    const top = '<div class="vq43-topline"><div><div class="vq43-eyebrow">Persistent Inspection History</div><h1 class="vq43-title">검사 이력 · 날짜별 NG율</h1><p class="vq43-subtitle">Cell ID를 최대 10,000개까지 한 번에 조회하고, DB에 저장된 Position·Tool·Workspace 조건으로 결과를 구분합니다. Simulation 통합 results CSV는 Position·Workspace·Tool 정보를 포함해 대용량 CSV 직접 저장에 그대로 사용할 수 있습니다.</p></div><div class="vq43-top-actions"><button class="vq43-btn vq43-btn-blue" data-vq-action="history-refresh" ' + (state.historyLoading ? 'disabled' : '') + '>' + (state.historyLoading ? '조회 중...' : '조회') + '</button><button class="vq43-btn vq43-btn-green" data-vq-action="history-import-file" ' + (state.historyFileImport?.running ? 'disabled' : '') + '>대용량 CSV 직접 저장</button><button class="vq43-btn vq43-btn-red" data-vq-action="history-delete-all" ' + (historyBusy ? 'disabled' : '') + '>DB 전체 삭제</button></div></div>';
    const kpis = '<section class="vq43-history-kpis"><div><span>검사 Cell·Position</span><strong>' + numberText(data.totalCount) + '</strong></div><div class="ng"><span>NG Cell·Position</span><strong>' + numberText(data.ngCount) + '</strong></div><div><span>고유 Cell·Position</span><strong>' + numberText(data.uniqueCellCount) + '</strong></div><div class="ng"><span>NG율</span><strong>' + rateText(data.totalCount ? data.ngCount / data.totalCount : 0) + '</strong></div></section>';
    const chart = '<section class="vq43-section vq43-history-chart"><div class="vq43-section-title"><div><h3>날짜별 NG율</h3><p>촬영 시각이 없으면 검사 시각을 사용합니다. 세로축은 최고 NG율에 3%p 여유를 더해 자동 확대되며, 각 점에 NG율을 직접 표시합니다.</p></div></div>' + chartPositionControls('history') + historyDateBars(data.daily) + '</section>';
    const records = '<section class="vq43-section vq43-history-records"><div class="vq43-section-title"><div><h3>Cell 이미지 탐색</h3><p>원본 FullPath와 검사 때 저장된 Green Tool Heatmap Overlay를 같은 Viewer에서 전환합니다.</p></div><span>' + numberText(data.totalCount) + '건 · ' + page + ' / ' + totalPages + ' 페이지</span></div>' + historyRecordRows(data.items) + '<div class="vq43-history-pagination"><button class="vq43-btn" data-vq-action="history-page" data-vq-history-page="' + (page-1) + '" ' + (page <= 1 ? 'disabled' : '') + '>이전</button><span>' + page + ' / ' + totalPages + '</span><button class="vq43-btn" data-vq-action="history-page" data-vq-history-page="' + (page+1) + '" ' + (page >= totalPages ? 'disabled' : '') + '>다음</button></div></section>';
    const cellDialog = state.historyCellDialogOpen
      ? '<div class="vq43-history-cell-modal"><div class="vq43-history-cell-card"><header><div><strong>Cell ID 다중 검색</strong><small>줄바꿈·쉼표·공백으로 구분 · 최대 10,000개</small></div><button data-vq-action="history-cell-ids-cancel">×</button></header><textarea id="vq43-history-cell-id-draft" placeholder="P163GG23M2100004&#10;P163GG23M2100005">' + escapeHtml(state.historyCellIdDraft) + '</textarea><footer><button class="vq43-btn" data-vq-action="history-cell-ids-clear">초기화</button><button class="vq43-btn vq43-btn-blue" data-vq-action="history-cell-ids-apply">적용</button></footer></div></div>'
      : '';
    $('#vq43-page').innerHTML = '<div class="vq43-content vq43-history-page">' + top + filter + '<p class="vq43-history-status">' + status + '</p>' + kpis + chart + records + '</div>' + cellDialog;
    if (!state.historyLoaded && !state.historyLoading && !state.historyAttempted) setTimeout(() => refreshHistory(false, false), 0);
  }

  async function refreshHistory(resetPage = false, notifyOnError = true) {
    if (state.historyLoading) { state.historyRefreshPending = true; return; }
    if (resetPage) state.historyFilters.page = 1;
    state.historyAttempted = true;
    state.historyLoading = true;
    if (state.page === 'history') renderHistory();
    try {
      const requestedFilters=JSON.parse(JSON.stringify({ ...state.historyFilters, sourceTypes:PERSISTED_HISTORY_SOURCE_TYPES }));
      const data = await agentFetch('/api/history/search', { method:'POST', timeout:30000, body:{...requestedFilters,positionDefinitions:positionDefinitions()} });
      if (!data.ok) throw new Error(data.error || 'SQLite 이력 조회 실패');
      state.historyData = data;
      state.historyAppliedFilters = requestedFilters;
      state.historyLoaded = true;
      state.historyLastError = '';
      const maxPage = Math.max(1, Math.ceil(Number(data.totalCount || 0) / Number(state.historyFilters.pageSize || 50)));
      state.historyFilters.page = Math.min(Math.max(1, Number(data.page || 1)), maxPage);
    } catch (error) {
      state.historyLastError = String(error.message || error);
      if (notifyOnError) showToast(`SQLite 이력 조회 실패: ${state.historyLastError}`, true);
    } finally {
      state.historyLoading = false;
      if (state.historyRefreshPending) { state.historyRefreshPending = false; refreshHistory(true); }
      if (state.page === 'history') { renderHistory(); bindPageControls(); }
      else if (state.page === 'main') { renderDashboard(); bindPageControls(); }
    }
  }

  function changeHistoryPage(page) {
    const total = Number(state.historyData?.totalCount || 0);
    const last = Math.max(1, Math.ceil(total / Number(state.historyFilters.pageSize || 50)));
    state.historyFilters.page = Math.max(1, Math.min(Number(page || 1), last));
    refreshHistory(false);
  }

  async function chooseHistoryCsvImport() {
    if (state.simulationAgent.status !== 'connected') return showToast('대용량 CSV 저장에는 실행 중인 Local Agent가 필요합니다.', true);
    try {
      const picked = await requestSimulationPicker('/api/pick/file', { fileType:'csv', initialPath:state.historyFileImport?.filePath || '' });
      if (!picked?.ok || !picked.path) return;
      const started = await agentFetch('/api/history/import-file/start', { method:'POST', timeout:10000, body:{ filePath:picked.path, mode:'csv-analysis', webVersion:VERSION, namingProfile:state.namingProfile, positionDefinitions:positionDefinitions() } });
      if (!started.ok) throw new Error(started.error || '대용량 CSV 저장 시작 실패');
      state.historyFileImport = started;
      if (state.page === 'history') renderHistory();
      pollHistoryFileImport(started.jobId);
    } catch (error) { showToast(`대용량 CSV 저장 실패: ${error.message || error}`, true); }
  }

  async function pollHistoryFileImport(jobId) {
    while (jobId) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      try {
        const status = await agentFetch('/api/history/import-file/status', { method:'POST', timeout:8000, body:{ jobId } });
        state.historyFileImport = status;
        if (state.page === 'history') renderHistory();
        if (!status.running) {
          if (status.ok && status.completed) {
            showToast(`대용량 CSV 저장 완료: ${numberText(status.processed)}행`);
            state.historyLoaded = false;
            if (state.page === 'history') refreshHistory(true);
          }
          else showToast(status.error || '대용량 CSV 저장이 중단되었습니다.', true);
          return;
        }
      } catch (error) { showToast(`대용량 CSV 상태 확인 실패: ${error.message || error}`, true); return; }
    }
  }

  async function deleteHistoryDatabase() {
    if (state.simulationAgent.status !== 'connected') return showToast('DB 삭제에는 실행 중인 Local Agent가 필요합니다.', true);
    if (state.historyFileImport?.running) return showToast('대용량 CSV 저장이 끝난 뒤 삭제하세요.', true);
    if (!window.confirm('SQLite 검사 이력을 모두 삭제할까요?\n\nSimulation 및 CSV에서 저장한 모든 검사·Tool 결과가 삭제되며 되돌릴 수 없습니다. 원본 이미지와 CSV 파일은 삭제하지 않습니다.')) return;
    try {
      const result = await agentFetch('/api/history/delete', { method:'POST', timeout:30000, body:{ confirm:'DELETE_ALL_HISTORY' } });
      if (!result.ok) throw new Error(result.error || 'SQLite 검사 이력 삭제 실패');
      state.historyData = null;
      state.historyLoaded = false;
      state.historyAttempted = false;
      showToast(`SQLite 검사 이력 ${numberText(result.deletedImages)}건을 삭제했습니다.`);
      await refreshHistory(true);
    } catch (error) { showToast(`SQLite 검사 이력 삭제 실패: ${error.message || error}`, true); }
  }

  function historyModalItem(item) {
    const images = [];
    const overlayImages = [];
    const storedSourcePath = String(item.fullPath || '').trim();
    const sourcePath = originalPathForViewer(storedSourcePath);
    if (sourcePath) images.push({ fullPath:sourcePath, relativePath:sourcePath, historyLookupPath:storedSourcePath, name:sourcePath.split(/[\\/]/).pop() || sourcePath, kind:'원본', viewKind:'source' });
    if (item.processedPath && String(item.processedPath).toLowerCase() !== String(item.fullPath || '').toLowerCase())
      images.push({ fullPath:item.processedPath, relativePath:item.processedPath, name:item.processedPath.split(/[\\/]/).pop() || item.processedPath, kind:'Crop', viewKind:'crop' });
    (item.tools || []).forEach((tool) => {
      if (!tool.overlayPath) return;
      overlayImages.push({ fullPath:tool.overlayPath, relativePath:tool.overlayPath, name:`${tool.tool} Heatmap Overlay`, kind:'Heatmap Overlay', toolName:tool.tool });
    });
    if (!images.length && !overlayImages.length) return null;
    const tools = Object.fromEntries((item.tools || []).map((tool) => [tool.tool, { tool:tool.tool, result:tool.result, representativeScore:tool.score }]));
    return { key:`history-${item.imageId}`, cellId:item.cellId || '-', position:item.position || '-', record:{ tools }, images, overlayImages, label:'SQLite History Image' };
  }

  function openHistoryImage(imageId) {
    state.toolNgViewer=null;
    const sequence = (state.historyData?.items || []).map(historyModalItem).filter(Boolean);
    const index = sequence.findIndex((item) => item.key === `history-${Number(imageId)}`);
    if (index < 0) return showToast('저장된 원본 또는 Overlay 이미지 경로가 없습니다.', true);
    startModalSession();
    state.modalMissKey = null;
    state.modalSequence = sequence;
    state.modalSequenceIndex = index;
    state.modalSequenceKind = '검사 이력';
    state.modalItem = sequence[index];
    state.modalIndex = 0;
    renderModal();
  }

  const simulationPositionDefs = () => positionDefs().map(x => ({ key:x.key, label:x.name }));

  function simulationDefaultTools() {
    return [
      ['Crack',0.5,'Crack'],['Crack2',0.5,'Crack'],
      ['FoilDamage',0.5,'Damage'],['FoilDamage2',0.5,'Damage'],['FoilDamage3',0.5,'Damage'],
      ['ETC',0.5,'Scrap'],['Separator',0.5,'Scrap'],['Welding',0.5,'Scrap'],['Welding2',0.5,'Scrap'],
      ['Trimming',0.6,'Scrap'],['Trimming2',0.5,'Scrap'],['Trimming3',0.5,'Scrap'],['Trimming4',0.5,'Scrap'],
      ['SideEdge',0.5,'Scrap'],['SideEdge2',0.5,'Scrap']
    ].map(([toolName,threshold,judgement]) => ({
      toolName,threshold,judgement,selected:false
    }));
  }

  function simulationDefaultJudgements() {
    return [
      { priority:1, name:'Crack' },
      { priority:2, name:'Damage' },
      { priority:3, name:'Scrap' },
      { priority:99, name:'ERROR' }
    ];
  }

  function simulationDefaultFallback(key, label, toolName='Locate') {
    return {
      slotKey:key, displayName:label, toolName:toolName || 'Locate', fallbackShiftX:0, fallbackShiftY:200,
      previewRoiX:400, previewRoiY:570, previewRoiW:1658, previewRoiH:589, sampleImagePath:''
    };
  }

  function imageRootListField(field) {
    if (field === 'greenImageRoot') return 'greenImageRoots';
    if (field === 'blueImageRoot') return 'blueImageRoots';
    return '';
  }

  function normalizeImageRoots(value, legacyValue='') {
    const source = Array.isArray(value) && value.length ? value : [Array.isArray(value) ? legacyValue : value || legacyValue];
    const seen = new Set();
    return source.flatMap(item => String(item || '').split(';')).map(item => item.trim()).filter(item => {
      const key = item.toLowerCase();
      if (!item || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function imageRootsForPosition(position, field) {
    const listField = imageRootListField(field);
    if (!position || !listField) return [];
    return normalizeImageRoots(position[listField], position[field] || position.imageRoot || '');
  }

  function setImageRootsForPosition(position, field, paths) {
    const listField = imageRootListField(field);
    const normalized = normalizeImageRoots(paths, '');
    if (position && listField) position[listField] = normalized;
    if (position) position[field] = normalized[0] || '';
    return normalized;
  }

  function isMultiFolderSelectionField(scope, field) {
    return (scope === 'position' && !!imageRootListField(field)) ||
      ((scope === 'green' || scope === 'integrated') && field === 'keywordInputRoot');
  }

  function simulationFolderRoots(target, scope, field) {
    if (!target) return [];
    if (scope === 'position') return imageRootsForPosition(target, field);
    if ((scope === 'green' || scope === 'integrated') && field === 'keywordInputRoot') {
      return normalizeImageRoots(target.keywordInputRoots, target.keywordInputRoot || '');
    }
    return [];
  }

  function setSimulationFolderRoots(target, scope, field, paths) {
    const normalized = normalizeImageRoots(paths, '');
    if (!target) return normalized;
    if (scope === 'position') return setImageRootsForPosition(target, field, normalized);
    if ((scope === 'green' || scope === 'integrated') && field === 'keywordInputRoot') {
      target.keywordInputRoots = normalized;
      target.keywordInputRoot = normalized[0] || '';
    }
    return normalized;
  }

  function simulationDefaults() {
    const positions = {};
    simulationPositionDefs().forEach(({key,label}) => {
      positions[key] = {
        key, displayName:label,
        greenWorkspacePath:'', blueWorkspacePath:'',
        greenImageRoot:'', blueImageRoot:'', greenImageRoots:[], blueImageRoots:[],
        greenStreamName:'기본값', blueStreamName:'기본값', blueToolName:'Locate',
        greenWorkspaceInfo:null, blueWorkspaceInfo:null,
        greenKeyword:'', integratedKeyword:''
      };
    });
    return {
      outputRoot:'', csvMaxRows:1000000, csvSplitByDate:false,
      execution:{ parallelPositions:true, autoDistributeGpu:true, maxParallelPositions:10 },
      activePositionsByMode:{
        green:simulationPositionDefs().map(x => x.key),
        blue:simulationPositionDefs().map(x => x.key),
        integrated:simulationPositionDefs().map(x => x.key)
      },
      positions,
      green:{
        cellIdCsvPath:'', keywordMode:false, keywordInputRoot:'', keywordInputRoots:[], keepSubfolders:false,
        useGpu:true, gpuDevices:'0', jpegQuality:80, heatmapAlpha:55, heatmapAlphaCut:25,
        heatmapImageSave:true, forceJet:true, printEvery:100, originalProcess:false, disableTensorRt:false, freshRuntime:false, detailedDiagnostics:false, disableOptimizedGpuMemory:false,
        tools:simulationDefaultTools(), judgements:simulationDefaultJudgements()
      },
      blue:{
        useGpu:true, gpuDevices:'0', keepSubfolders:true, saveAsJpeg:true, skipExisting:false,
        jpegQuality:80, printEvery:100, cropWidth:2448, cropHeight:2048,
        expectedXMin:1100, expectedXMax:1500, maxYDiff:300,
        fallbacks:simulationPositionDefs().map(({key,label}) => simulationDefaultFallback(key,label,'Locate'))
      },
      integrated:{
        cellIdCsvPath:'', keywordMode:false, keywordInputRoot:'', keywordInputRoots:[], keepCropImages:true, heatmapImageSave:false
      }
    };
  }

  function cloneSimulation(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function mergeSimulationSection(defaults, legacy, current) {
    const legacyValues = Object.fromEntries(Object.entries(legacy || {}).filter(([, value]) => value !== undefined));
    const currentValues = current && typeof current === 'object' ? { ...current } : {};
    return Object.assign({}, defaults || {}, legacyValues, currentValues);
  }

  function ensureSimulationForm() {
    const defaults = simulationDefaults();
    const formKey = state.simulationMode === 'vpdl' ? 'vpdlForm' : 'simulationForm';
    const old = state[formKey] && typeof state[formKey] === 'object' ? state[formKey] : {};
    const form = old;
    form.outputRoot = typeof form.outputRoot === 'string' ? form.outputRoot : '';
    form.csvMaxRows = safePositiveInt(form.csvMaxRows,1000000,2147483647);
    form.csvSplitByDate = form.csvSplitByDate === true;
    form.positions = form.positions && typeof form.positions === 'object' ? form.positions : {};

    const currentDefs = simulationPositionDefs();
    currentDefs.forEach(({key,label}) => {
      const p = form.positions[key] || {};
      const greenImageRoots = normalizeImageRoots(p.greenImageRoots, p.greenImageRoot || p.imageRoot || '');
      const blueImageRoots = normalizeImageRoots(p.blueImageRoots, p.blueImageRoot || p.imageRoot || '');
      Object.assign(p, {
        key,
        displayName:label,
        greenWorkspacePath:String(p.greenWorkspacePath || p.workspacePath || ''),
        blueWorkspacePath:String(p.blueWorkspacePath || p.workspacePath || ''),
        greenImageRoot:greenImageRoots[0] || '', blueImageRoot:blueImageRoots[0] || '',
        greenImageRoots, blueImageRoots,
        greenStreamName:String(p.greenStreamName || p.streamName || '기본값'),
        blueStreamName:String(p.blueStreamName || p.streamName || '기본값'),
        blueToolName:String(p.blueToolName || 'Locate'),
        greenWorkspaceInfo:normalizeStoredWorkspaceInfo(p.greenWorkspaceInfo),
        blueWorkspaceInfo:normalizeStoredWorkspaceInfo(p.blueWorkspaceInfo),
        greenKeyword:String(p.greenKeyword || p.keyword || ''),
        integratedKeyword:String(p.integratedKeyword || p.keyword || '')
      });
      form.positions[key] = p;
    });
    Object.keys(form.positions).forEach(key => { if (!currentDefs.some(x => x.key === key)) delete form.positions[key]; });

    const legacyActive = Array.isArray(form.activePositions) ? form.activePositions.slice() : currentDefs.filter(({key}) => form.positions[key]?.enabled !== false).map(x => x.key);
    form.activePositionsByMode = form.activePositionsByMode && typeof form.activePositionsByMode === 'object' ? form.activePositionsByMode : {};
    ['green','blue','integrated'].forEach(mode => {
      const source = Array.isArray(form.activePositionsByMode[mode]) ? form.activePositionsByMode[mode] : (legacyActive.length ? legacyActive : defaults.activePositionsByMode[mode]);
      form.activePositionsByMode[mode] = source.filter(key => currentDefs.some(x => x.key === key));
    });
    delete form.activePositions;

    const legacyGreen = {
      useGpu:typeof old.useGpu === 'boolean' ? old.useGpu : undefined,
      gpuDevices:old.gpuDevices,
      jpegQuality:old.jpegQuality,
      printEvery:old.printEvery,
      keepSubfolders:typeof old.keepSubfolders === 'boolean' ? old.keepSubfolders : undefined,
      heatmapImageSave:typeof old.heatmapImageSave === 'boolean' ? old.heatmapImageSave : undefined
    };
    const legacyBlue = {
      useGpu:typeof old.useGpu === 'boolean' ? old.useGpu : undefined,
      gpuDevices:old.gpuDevices,
      jpegQuality:old.jpegQuality,
      printEvery:old.printEvery,
      keepSubfolders:typeof old.keepSubfolders === 'boolean' ? old.keepSubfolders : undefined
    };
    const legacyIntegrated = {
      keepCropImages:typeof old.keepCropImages === 'boolean' ? old.keepCropImages : undefined,
      heatmapImageSave:typeof old.heatmapImageSave === 'boolean' ? old.heatmapImageSave : undefined
    };
    // 기존에는 target과 마지막 source가 같은 객체였습니다.
    // Object.assign(target, defaults, ..., target)은 defaults가 target을 먼저 덮기 때문에
    // ensureSimulationForm()을 호출할 때마다 사용자가 편집한 Tool/파라미터가 초기화됩니다.
    // 현재 값을 먼저 복사한 뒤 새 객체로 병합해야 기존 설정이 항상 마지막에 남습니다.
    form.green = mergeSimulationSection(defaults.green, legacyGreen, form.green);
    // Retire experimental settings from saved forms; retain user's inspection/ROI/GPU options.
    Object.assign(form.green, { originalProcess:false, disableTensorRt:false, freshRuntime:false,
      disableOptimizedGpuMemory:false, detailedDiagnostics:false });
    form.blue = mergeSimulationSection(defaults.blue, legacyBlue, form.blue);
    form.integrated = mergeSimulationSection(defaults.integrated, legacyIntegrated, form.integrated);
    form.execution = mergeSimulationSection(defaults.execution, {}, form.execution);
    form.execution.parallelPositions = form.execution.parallelPositions !== false;
    form.execution.autoDistributeGpu = form.execution.autoDistributeGpu !== false;
    form.execution.maxParallelPositions = Math.max(1, Math.min(10, Number(form.execution.maxParallelPositions || 10)));
    // v4.7.9 이전 설정은 Crop 결과를 임시 파일로 삭제했습니다. 기존 기본값(false)을
    // 한 번만 Viewer 보존 기본값(true)으로 이관하고, 이후 사용자가 끈 값은 그대로 유지합니다.
    if (Number(form.integrated.viewerImageRetentionSchema || 0) < 1) {
      form.integrated.keepCropImages = true;
      form.integrated.viewerImageRetentionSchema = 1;
    }
    form.green.keywordInputRoots = normalizeImageRoots(form.green.keywordInputRoots, form.green.keywordInputRoot || '');
    form.green.keywordInputRoot = form.green.keywordInputRoots[0] || '';
    form.integrated.keywordInputRoots = normalizeImageRoots(form.integrated.keywordInputRoots, form.integrated.keywordInputRoot || '');
    form.integrated.keywordInputRoot = form.integrated.keywordInputRoots[0] || '';

    if (!Array.isArray(form.green.tools)) form.green.tools = simulationDefaultTools();
    else form.green.tools = form.green.tools.map(t => {
      const tool = Object.assign({toolName:'',threshold:0.5,judgement:'Scrap',selected:false}, t || {});
      delete tool.positionEnabled; delete tool.positionKeys;
      delete tool.useCaTop; delete tool.useCaBot; delete tool.useAnTop; delete tool.useAnBot;
      return tool;
    });
    if (!Array.isArray(form.green.judgements) || !form.green.judgements.length) form.green.judgements = simulationDefaultJudgements();
    form.green.judgements = form.green.judgements.map((j,i) => ({ priority:Number(j.priority || i + 1), name:String(j.name || '') }));
    if (!form.green.judgements.some(j => String(j.name || '').trim().toUpperCase() === 'ERROR')) {
      form.green.judgements.push({ priority:99, name:'ERROR' });
    }
    renumberSimulationJudgements(form);
    if (!Array.isArray(form.blue.fallbacks)) form.blue.fallbacks = [];
    syncSimulationFallbackRows(false, form);
    state[formKey] = form;
    return form;
  }

  function simulationActivePositions(mode = state.simulationMode || 'integrated', form = ensureSimulationForm()) {
    if (mode === 'vpdl') {
      const keys = Object.keys(form.positions);
      return keys.includes(form.vpdlPosition) ? [form.vpdlPosition] : keys.slice(0,1);
    }
    const key = ['green','blue','integrated'].includes(mode) ? mode : 'integrated';
    const list = form.activePositionsByMode?.[key];
    return Array.isArray(list) ? list.filter(key => positionDefByKey(key)) : [];
  }

  function persistSimulationForm() {
    const form = ensureSimulationForm();
    safeStorageSet(state.simulationMode === 'vpdl' ? 'visionqc-vpdl-form-v1' : SIM_CONFIG_KEY, JSON.stringify(form));
  }

  function simulationScopeObject(scope, key) {
    const form = ensureSimulationForm();
    if (scope === 'green') return form.green;
    if (scope === 'blue') return form.blue;
    if (scope === 'integrated') return form.integrated;
    if (scope === 'execution') return form.execution;
    if (scope === 'position') return form.positions[key] || null;
    return form;
  }

  function simulationFocusDescriptor() {
    const el = document.activeElement;
    if (!el || !el.closest?.('#vq43-page')) return null;
    const attrs = ['id','data-sim-field','data-sim-scope','data-sim-key','data-sim-tool-index','data-sim-tool-field','data-sim-judgement-index','data-sim-judgement-field','data-sim-fallback-index','data-sim-fallback-field'];
    const parts = [];
    attrs.forEach((name) => {
      const value = name === 'id' ? el.id : el.getAttribute?.(name);
      if (value !== null && value !== undefined && value !== '') parts.push({ name, value:String(value) });
    });
    if (!parts.length) return null;
    return {
      parts,
      start:typeof el.selectionStart === 'number' ? el.selectionStart : null,
      end:typeof el.selectionEnd === 'number' ? el.selectionEnd : null
    };
  }

  function findSimulationFocusTarget(desc) {
    if (!desc?.parts?.length) return null;
    const selectors = desc.parts.map(({name,value}) => name === 'id'
      ? `#${CSS.escape(value)}`
      : `[${name}="${CSS.escape(value)}"]`);
    return $(selectors.join(''));
  }

  function captureSimulationViewport() {
    const options = $('.vq43-sim-options-scroll') || $('.vq43-sim-options');
    const shell = $('#vq43-shell');
    const page = $('#vq43-page');
    if (options) state.simulationOptionsScrollTop = options.scrollTop;
    return {
      windowX:window.scrollX, windowY:window.scrollY,
      shellTop:shell?.scrollTop || 0, shellLeft:shell?.scrollLeft || 0,
      pageTop:page?.scrollTop || 0, pageLeft:page?.scrollLeft || 0,
      optionsTop:options?.scrollTop ?? state.simulationOptionsScrollTop ?? 0, optionsLeft:options?.scrollLeft || 0,
      focus:simulationFocusDescriptor()
    };
  }

  function restoreSimulationViewport(view) {
    if (!view) return;
    const restore = () => {
      try { window.scrollTo(view.windowX, view.windowY); } catch (_) { }
      const shell = $('#vq43-shell'), page = $('#vq43-page'), options = $('.vq43-sim-options-scroll') || $('.vq43-sim-options');
      if (shell) { shell.scrollTop=view.shellTop; shell.scrollLeft=view.shellLeft; }
      if (page) { page.scrollTop=view.pageTop; page.scrollLeft=view.pageLeft; }
      if (options) {
        options.scrollTop=view.optionsTop;
        options.scrollLeft=view.optionsLeft;
        state.simulationOptionsScrollTop = options.scrollTop;
      }
      const target = findSimulationFocusTarget(view.focus);
      if (target && !target.disabled) {
        try { target.focus({preventScroll:true}); } catch (_) { try { target.focus(); } catch(__){} }
        if (view.focus?.start !== null && typeof target.setSelectionRange === 'function') {
          try { target.setSelectionRange(view.focus.start, view.focus.end ?? view.focus.start); } catch (_) { }
        }
      }
      applySimulationLockDom();
    };
    restore();
    requestAnimationFrame(restore);
  }

  function bindSimulationOptionsScrollState() {
    const options = $('.vq43-sim-options-scroll');
    if (!options) return;
    if (options.dataset.vqScrollState !== '1') {
      options.dataset.vqScrollState = '1';
      options.addEventListener('scroll', () => {
        state.simulationOptionsScrollTop = options.scrollTop;
      }, { passive:true });
      options.addEventListener('wheel', (event) => {
        const atTop = options.scrollTop <= 0 && event.deltaY < 0;
        const atBottom = options.scrollTop + options.clientHeight >= options.scrollHeight - 1 && event.deltaY > 0;
        if (!atTop && !atBottom) return;
        const outer = $('#vq43-page');
        if (!outer || outer.scrollHeight <= outer.clientHeight) return;
        event.preventDefault();
        outer.scrollTop += event.deltaY;
      }, { passive:false });
    }
    if (options.scrollTop === 0 && state.simulationOptionsScrollTop > 0)
      options.scrollTop = state.simulationOptionsScrollTop;
  }

  function renderSimulationPreserveScroll() {
    if (state.page !== 'simulation') return;
    const view = captureSimulationViewport();
    renderSimulation(); bindPageControls();
    restoreSimulationViewport(view);
  }

  function refreshSimulationOptionsOnly() {
    if (state.page !== 'simulation') return;
    const old = $('.vq43-sim-options');
    if (!old) return renderSimulationPreserveScroll();
    // 버튼 클릭 후 해당 DOM을 교체하면 브라우저가 focus target을 잃으며 window/page까지
    // 맨 위로 스크롤할 수 있다. 따라서 옵션 내부뿐 아니라 전체 Simulation viewport를 함께 보존한다.
    const view = captureSimulationViewport();
    const holder=document.createElement('div'); holder.innerHTML=simulationOptionsPanel();
    const next=holder.firstElementChild; old.replaceWith(next);
    bindPageControls();
    restoreSimulationViewport(view);
  }

  function refreshSimulationPositionListOnly() {
    if (state.page !== 'simulation') return;
    const list = $('.vq43-sim-position-list');
    if (!list) return renderSimulationPreserveScroll();
    const view = captureSimulationViewport();
    list.innerHTML = simulationPositionRows();
    bindPageControls();
    restoreSimulationViewport(view);
    refreshAllToolNameValidation();
  }

  function syncSimulationField(input, allowStructuralRender = true) {
    if (state.simulationProgress?.running) return;
    const field = input.dataset.simField;
    if (!field) return;
    const scope = input.dataset.simScope || (input.dataset.simKey ? 'position' : 'root');
    const key = input.dataset.simKey || '';
    const target = simulationScopeObject(scope, key);
    if (!target) return;
    const value = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
    if (isMultiFolderSelectionField(scope, field)) setSimulationFolderRoots(target, scope, field, value);
    else target[field] = value;
    if (field === 'printEvery') {
      if (!state.simulationProgress?.running) state.simulationProgress.batchSize = Math.max(1, Number(value) || 1);
      const batch = $('#vq43-sim-batch');
      if (batch) batch.textContent = numberText(Math.max(1, Number(value) || 1));
    }
    // A Blue Tool belongs to one Stream. Keep the selected Tool valid for the newly chosen Stream,
    // using the same choice as Runtime File Load, so the Agent never receives a Tool from another Stream.
    let blueToolChanged = false;
    if (scope === 'position' && field === 'blueStreamName') {
      const blueTools = workspaceTools(target.blueWorkspaceInfo, value, 'Blue');
      if (blueTools.length && !blueTools.some(tool => tool.name === target.blueToolName)) {
        target.blueToolName = blueTools.find(tool => tool.name === 'Locate')?.name || blueTools[0].name;
        blueToolChanged = true;
      }
    }
    if (scope === 'position' && (field === 'blueToolName' || blueToolChanged)) syncSimulationFallbackRows(false);
    persistSimulationForm();
    const keywordStructure = (scope === 'green' || scope === 'integrated') && field === 'keywordMode';
    const streamStructure = scope === 'position' && (field === 'greenStreamName' || field === 'blueStreamName');
    if (allowStructuralRender && keywordStructure) {
      refreshSimulationOptionsOnly();
      refreshSimulationPositionListOnly();
    } else if (allowStructuralRender && scope === 'green' && field === 'originalProcess') refreshSimulationOptionsOnly();
    else if (allowStructuralRender && field === 'greenStreamName' && state.simulationMode === 'vpdl') renderSimulationPreserveScroll();
    else if (allowStructuralRender && field === 'blueStreamName') refreshWorkspaceInspectionUi(key, 'blue');
    else if (allowStructuralRender && streamStructure) refreshAllToolNameValidation();
  }

  function syncSimulationActiveCheckbox(input) {
    if (state.simulationProgress?.running) return;
    const key = input.dataset.simActivePosition;
    const mode = input.dataset.simMode || state.simulationMode || 'integrated';
    if (!key || !['green','blue','integrated'].includes(mode)) return;
    const form = ensureSimulationForm();
    const list = Array.isArray(form.activePositionsByMode[mode]) ? form.activePositionsByMode[mode] : [];
    if (input.checked && !list.includes(key)) list.push(key);
    if (!input.checked) form.activePositionsByMode[mode] = list.filter(x => x !== key);
    else form.activePositionsByMode[mode] = list;
    persistSimulationForm();
  }

  function flushSimulationControls() {
    const shell = $('#vq43-shell');
    if (!shell) return;
    $$('input[data-sim-field], select[data-sim-field], textarea[data-sim-field]', shell).forEach(input => syncSimulationField(input, false));
    $$('input[data-sim-active-position]', shell).forEach(syncSimulationActiveCheckbox);
    const form = ensureSimulationForm();
    $$('[data-sim-tool-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simToolIndex), field = input.dataset.simToolField;
      if (!Number.isInteger(index) || !form.green.tools[index] || !field) return;
      form.green.tools[index][field] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
    });
    $$('[data-sim-judgement-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simJudgementIndex), field = input.dataset.simJudgementField;
      if (!Number.isInteger(index) || !form.green.judgements[index] || !field) return;
      form.green.judgements[index][field] = input.type === 'number' ? Number(input.value) : input.value;
    });
    $$('[data-sim-fallback-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simFallbackIndex), field = input.dataset.simFallbackField;
      if (!Number.isInteger(index) || !form.blue.fallbacks[index] || !field) return;
      form.blue.fallbacks[index][field] = input.type === 'number' ? Number(input.value) : input.value;
    });
    persistSimulationForm();
  }

  function bindSimulationComplexControls() {
    const shell = $('#vq43-shell');
    if (!shell) return;
    const form = ensureSimulationForm();
    $$('[data-sim-tool-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simToolIndex);
      const field = input.dataset.simToolField;
      if (!Number.isInteger(index) || !form.green.tools[index] || !field) return;
      const sync = () => {
        if (state.simulationProgress?.running) return;
        form.green.tools[index][field] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
        persistSimulationForm();
        if (field === 'toolName') updateToolNameValidation(input);
      };
      if (input.type === 'checkbox' || input.tagName === 'SELECT') input.onchange = sync;
      else { input.oninput = sync; input.onchange = sync; }
      input.onclick = (e) => e.stopPropagation(); input.onkeydown = (e) => e.stopPropagation();
    });
    $$('[data-sim-judgement-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simJudgementIndex);
      const field = input.dataset.simJudgementField;
      if (!Number.isInteger(index) || !form.green.judgements[index] || !field) return;
      const sync = () => {
        if (state.simulationProgress?.running) return;
        form.green.judgements[index][field] = input.type === 'number' ? Number(input.value) : input.value;
        persistSimulationForm();
      };
      if (field === 'priority') {
        // Keep draft values out of the saved order until the user commits the edit.
        input.oninput = null;
        input.onchange = () => {
          if (!state.simulationProgress?.running) setSimulationJudgementPriority(index, input.value);
        };
      } else {
        input.oninput = sync;
        input.onchange = sync;
      }
      input.onclick = (e) => e.stopPropagation(); input.onkeydown = (e) => e.stopPropagation();
    });
    $$('[data-sim-fallback-index]', shell).forEach((input) => {
      const index = Number(input.dataset.simFallbackIndex);
      const field = input.dataset.simFallbackField;
      if (!Number.isInteger(index) || !form.blue.fallbacks[index] || !field) return;
      const sync = () => {
        if (state.simulationProgress?.running) return;
        form.blue.fallbacks[index][field] = input.type === 'number' ? Number(input.value) : input.value;
        persistSimulationForm();
      };
      input.oninput = sync; input.onchange = sync; input.onclick = (e) => e.stopPropagation(); input.onkeydown = (e) => e.stopPropagation();
    });
    bindSimulationLogControls(shell);
    bindSimulationOptionsScrollState();
  }

  function bindSimulationLogControls(shell) {
    const autoScroll = $('#vq43-sim-log-autoscroll', shell);
    if (autoScroll) {
      autoScroll.checked = state.simulationAutoScroll !== false;
      autoScroll.onchange = () => { state.simulationAutoScroll = !!autoScroll.checked; if (state.simulationAutoScroll) scrollSimulationLogToBottom(); };
      autoScroll.onclick = (e) => e.stopPropagation();
    }
  }

  function applySimulationLockDom() {
    if (state.page !== 'simulation') return;
    const running = !!state.simulationProgress?.running;
    const loading = !!state.simulationWorkspaceLoading || !!state.simulationPickerPending || !!state.simulationStartPending;
    const page = $('#vq43-page');
    if (!page) return;
    page.classList.toggle('vq43-sim-running-lock', running);
    const selectors = [
      '[data-vpdl-position]','[data-rl-field]','[data-rl-clear]','[data-sim-field]','[data-sim-active-position]','[data-sim-tool-index]',
      '[data-sim-judgement-index]','[data-sim-fallback-index]',
      '[data-vq-action="simulation-browse"]','[data-vq-action="simulation-add-position"]','[data-vq-action="simulation-remove-position"]',
      '[data-vq-action="simulation-save-defaults"]','[data-vq-action="simulation-restore-defaults"]',
      '[data-vq-action="simulation-tool-add"]','[data-vq-action="simulation-tool-remove"]','[data-vq-action="simulation-tool-reset"]',
      '[data-vq-action="simulation-judgement-add"]','[data-vq-action="simulation-judgement-remove"]','[data-vq-action="simulation-judgement-up"]','[data-vq-action="simulation-judgement-down"]',
      '[data-vq-action="simulation-fallback-sync"]','[data-vq-action="simulation-fallback-sample"]','[data-vq-action="simulation-fallback-preview"]',
      '[data-vq-action="simulation-mode"]','#vq43-sim-new-position-name'
    ];
    $$(selectors.join(','), page).forEach((el) => {
      const contextDisabled = el.dataset.vqBaseDisabled === '1';
      el.disabled = contextDisabled || running || loading || el.dataset.vqWorkspaceBusy === '1';
    });
    const vpdlMissing = state.simulationAgent?.vpdlAvailable === false;
    const load = $('#vq43-runtime-file-load'); if (load) load.disabled = running || loading || state.simulationAgent.status !== 'connected' || vpdlMissing;
    const start = $('#vq43-sim-start'); if (start) start.disabled = running || loading || state.simulationAgent.status !== 'connected' || vpdlMissing;
    const stop = $('#vq43-sim-stop'); if (stop) stop.disabled = !running;
  }

  async function agentFetch(path, options = {}) {
    const controller = new AbortController();
    const timeout = options.timeout || 6000;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    try {
      const requestOptions = {
        method: options.method || 'GET', cache:'no-store',
        mode:'cors', credentials:'omit',
        // Agent가 127.0.0.1에만 바인딩되므로 Chrome에 실제 대상 주소 공간을 정확히 알립니다.
        // local을 쓰면 Chrome이 loopback 대상과 불일치로 CORS 요청을 차단합니다.
        targetAddressSpace:'loopback',
        headers: options.body ? { 'Content-Type':'text/plain;charset=UTF-8' } : undefined,
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: controller.signal
      };
      const response = await fetch(`${LOCAL_AGENT_URL}${path}`, requestOptions);
      const raw = await response.text();
      let data = {};
      if (raw) {
        try { data = JSON.parse(raw); }
        catch (_) { throw new Error(`Agent 응답 형식 오류 (HTTP ${response.status})`); }
      }
      if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      return data;
    } catch (error) {
      if (timedOut) {
        const timeoutError = new Error(options.timeoutMessage || `요청 제한 시간 초과 (${Math.ceil(timeout / 1000)}초)`);
        timeoutError.code = 'REQUEST_TIMEOUT';
        throw timeoutError;
      }
      if (error?.name === 'TypeError' || /Failed to fetch|NetworkError|Load failed/i.test(String(error?.message || error))) {
        const networkError = new Error(`Local Agent 통신이 끊겼습니다. Agent v${EXPECTED_AGENT_VERSION} 실행 상태와 Chrome 사이트 설정의 로컬 네트워크 접근 권한을 확인하세요.`);
        networkError.code = 'AGENT_NETWORK';
        networkError.originalMessage = String(error?.message || error);
        throw networkError;
      }
      throw error;
    } finally { clearTimeout(timer); }
  }

  // 기존 이미지 분류 화면의 AI SUGGEST 버튼은 번들 안에서 Gemini SDK를 호출한다.
  // 이 브리지는 그 요청만 가로채 현재 Runtime File Load로 준비된 Green Tool 검사로 전환한다.
  // 따라서 API Key/외부 인터넷을 사용하지 않으며, 기존 분류 UI의 결과 반영 방식은 유지한다.
  function installLegacyAiSuggestRuntimeBridge() {
    window.__VISIONQC_V471_AI_SUGGEST_BRIDGE__ = true;
    globalThis.__VISIONQC_LOCAL_AI_SUGGEST__ = async (imageBase64, fileName) => {
      try {
        const request = buildLoadedRuntimeAiSuggestRequest({ data:imageBase64, mimeType:'image/jpeg' },
          'Analyze this manufacturing image (file: ' + fileName + ') for quality');
        const data = await agentFetch('/api/classification/inspect-upload', {
          method:'POST', timeout:300000, body:request,
          timeoutMessage:'AI SUGGEST Runtime 검사가 5분을 초과했습니다.'
        });
        if (!data?.ok) throw new Error(data?.error || 'AI SUGGEST Runtime 검사 실패');
        const suggestion = legacySuggestionFromRuntimeRecord(data.record || {}, data.position || '');
        showToast('AI SUGGEST Runtime 검사 완료: ' + (data.position || '-') + ' · ' + suggestion.status);
        return suggestion;
      } catch (error) {
        showToast('AI SUGGEST Runtime 검사 실패: ' + (error.message || error), true);
        return null; // Keep classification unchanged on failed inference.
      }
    };
  }

  function buildLoadedRuntimeAiSuggestRequest(inlineData, prompt) {
    const request = buildSimulationRequest();
    if (request.mode === 'blue') throw new Error('AI SUGGEST는 Green Tool 검사입니다. Green 또는 Integrated 모드로 Runtime File Load를 먼저 실행하세요.');
    if (!request.positions?.length) throw new Error('AI SUGGEST에 사용할 활성 Position이 없습니다.');
    request.mode = 'green'; // AI Suggest analyzes the selected image directly, without Blue cropping.
    request.green = cloneSimulation(request.green || {});
    request.green.heatmapImageSave = true;
    request.imageBase64 = String(inlineData.data || '');
    request.mimeType = String(inlineData.mimeType || 'image/png');
    const fileName = /file:\s*(.*?)\s*\)\s*for quality/i.exec(prompt || '')?.[1];
    request.fileName = String(fileName || `classification-${Date.now()}.png`).trim();
    return request;
  }

  function legacySuggestionFromRuntimeRecord(record, position) {
    const tools = Object.values(record?.tools || record?.Tools || {});
    const ngTools = tools.filter((tool) => String(tool?.result ?? tool?.Result ?? '').toUpperCase() === 'NG');
    const total = String(record?.totalResult ?? record?.TotalResult ?? '').toUpperCase();
    if (!['OK','NG'].includes(total) || !tools.length || tools.some(tool => !['OK','NG'].includes(String(tool?.result ?? tool?.Result ?? '').toUpperCase())))
      throw new Error('검사 결과가 불완전합니다. ERROR를 OK로 분류하지 않습니다.');
    const status = runtimeLegacyStatus(record?.judgement ?? record?.Judgement, ngTools);
    const scores = ngTools.map((tool) => Number(tool?.score ?? tool?.Score)).filter(Number.isFinite);
    const confidence = scores.length ? Math.max(...scores) : (String(record?.totalResult ?? record?.TotalResult ?? '').toUpperCase() === 'OK' ? 1 : 0);
    const summary = ngTools.map((tool) => `${tool?.tool ?? tool?.Tool}: ${Number(tool?.score ?? tool?.Score).toFixed?.(4) || '-'}`).join(', ');
    return { status, reason:`${position || record?.position || record?.Position || 'Green Tool'} Runtime 검사${summary ? ` · ${summary}` : ''}`, confidence, regions:[] };
  }

  function runtimeLegacyStatus(judgement, ngTools) {
    if (!ngTools.length) return 'OK';
    const text = [judgement, ...ngTools.map((tool) => tool?.tool ?? tool?.Tool ?? '')].join(' ').toUpperCase();
    if (text.includes('CRACK')) return 'CRACK';
    if (text.includes('FOIL') || text.includes('DAMAGE')) return 'FOIL_DAMAGE';
    if (text.includes('WELD')) return 'MAIN_WELDING';
    if (text.includes('TAB')) return 'NO_TAB';
    if (text.includes('SPATTER')) return 'SPATTER';
    if (text.includes('TRIM')) return 'TRIMMING';
    return 'ETC';
  }

  function resetSimulationPickerState() {
    state.simulationPickerPending = false;
    state.simulationPickerRequestId = '';
  }

  function markSimulationAgentOffline(message = 'Local Agent가 중지되었거나 통신할 수 없습니다.') {
    state.simulationAgentPollFailures = 2;
    state.simulationAgent = { status:'offline', version:'-', vpdlAvailable:null, vpdl:'-', license:'-', gpu:'-', instanceId:'', message };
    resetSimulationPickerState();
    clearSimulationLoadedWorkspaces({ render:true });
    closeSimulationEvents();
    if (state.page === 'simulation') updateSimulationAgentDom();
  }

  async function localAgentOfflineMessage() {
    // Chrome 145+는 public HTTPS -> 127.0.0.1 접근에 loopback-network 권한을 요구합니다.
    // 지원하지 않는 브라우저는 기존 Agent 중지 메시지를 그대로 사용합니다.
    if (location.protocol !== 'https:' || !navigator.permissions?.query) return 'Local Agent가 중지되었습니다.';
    try {
      const permission = await navigator.permissions.query({ name:'loopback-network' });
      if (permission.state === 'denied') {
        return 'Chrome의 로컬 네트워크(이 기기의 앱) 권한이 차단되었습니다. 주소창 왼쪽 사이트 설정에서 허용한 뒤 이 페이지를 새로고침하세요.';
      }
      if (permission.state === 'prompt') {
        return 'Chrome이 Local Agent(127.0.0.1) 연결 권한을 요청합니다. 브라우저 권한 안내가 보이면 허용하세요.';
      }
    } catch (_) { }
    return 'Local Agent가 중지되었습니다.';
  }

  async function pollSimulationAgentStatus() {
    if (state.simulationAgentPollInFlight) return;
    state.simulationAgentPollInFlight = true;
    const wasConnected = state.simulationAgent?.status === 'connected';
    const wasRunning = !!state.simulationProgress?.running;
    const previousInstance = state.simulationAgent?.instanceId || '';
    const previousSignature = JSON.stringify(state.simulationAgent || {});
    try {
      const data = await agentFetch('/api/status', { timeout:1800 });
      state.simulationAgentPollFailures = 0;
      const detectedVersion = data.agentVersion || '-';
      const versionMismatch = detectedVersion !== EXPECTED_AGENT_VERSION;
      const runtimePreloaded = !!data.runtimePreloaded;
      const runtimeActive = runtimePreloaded || !!data.running || !!data.state?.running;
      const vpdlAvailable = data.vpdlAvailable !== false;
      const installedVpdl = vpdlAvailable ? (data.installedVpdlVersion || data.vpdlVersion || '-') : '-';
      state.simulationAgent = {
        status:'connected', version:detectedVersion,
        analysisApiVersion:Number(data.analysisApiVersion || 0),
        runtimeToolTypes:data.runtimeToolTypes || [], runtimeResults:data.runtimeResults || [], runtimeLogVersion:data.runtimeLogVersion || 0,
        vpdlAvailable,
        installedVpdl,
        vpdl:vpdlAvailable ? (runtimeActive ? (data.vpdlVersion || installedVpdl) : '미로드') : '미설치',
        license:data.license || '확인 중', gpu:data.gpu || '-', gpuDeviceIndices:Array.isArray(data.gpuDeviceIndices) ? data.gpuDeviceIndices : [],
        positionGpuAssignments:data.positionGpuAssignments || {}, instanceId:data.instanceId || '',
        activeVpdlApiVersion:String(data.activeVpdlApiVersion || '-'),
        availableVpdl:Array.isArray(data.availableVpdlVersions) ? data.availableVpdlVersions : [],
        runtimePreloaded,
        runtimePreloadMode:String(data.runtimePreloadMode || ''),
        runtimePreloadToken:String(data.runtimePreloadToken || ''),
        runtimePreloadSignature:String(data.runtimePreloadSignature || ''),
        runtimePreloadControlSignature:String(data.runtimePreloadControlSignature || ''),
        runtimePreloadGreenWorkspaceSignature:String(data.runtimePreloadGreenWorkspaceSignature || ''),
        message:versionMismatch
          ? `Agent ${detectedVersion} 실행 중 · 현재 Web 권장 ${EXPECTED_AGENT_VERSION}. Agent 업데이트를 누르고 설치 파일을 실행하세요.`
          : `${data.runtimeMessage || '실시간 연결됨'} · Engine ${data.engineVersion || '-'}`
      };
      if(data.neurocle)acceptNeurocleStatus(data.neurocle);else {neurocleStatus=null;neurocleStatusRenderKey="";}
      if (data.state) { state.simulationProgress = { ...state.simulationProgress, ...data.state }; offerSimulationHistorySave(data.neurocle?.stage==='completed'?{...data.neurocle,mode:'neurocle',simulationRunId:data.neurocle.runId,running:false}:data.state); }
      const newInstance = state.simulationAgent.instanceId || '';
      const restarted = !!previousInstance && !!newInstance && previousInstance !== newInstance;
      if (restarted) {
        resetSimulationPickerState();
        clearSimulationLoadedWorkspaces({ render:true });
      }
      const nowRunning = !!data.state?.running;
      const runId = String(data.state?.simulationRunId || '');
      if(state.pendingResultImport&&!state.loading)recoverPendingResultImport();
      else if(state.remoteAnalysis?.needsRestore&&!state.remoteAnalysis.refreshing&&state.simulationAgent.analysisApiVersion>=1)refreshAgentDashboard({actual:false,thresholds:false});
      if(nowRunning&&runId&&state.simulationAgent.analysisApiVersion>=1)state.simulationDbLiveEnabled=true;
      if (nowRunning && runId) state.simulationLiveRunId = runId;
      if (nowRunning && runId && state.simulationDbLiveEnabled) syncSimulationLiveResults(data.state);
      if (!nowRunning && runId && state.simulationLiveRunId === runId && state.simulationSyncedRunId !== runId)
        reconcileSimulationResults(data.state);
      if (state.simulationMode!=='neurocle' && !nowRunning && data.runtimePreloaded && data.runtimePreloadToken) {
        const request = buildSimulationRequest();
        if (isCompatiblePreloadedRuntime(request, state.simulationAgent)) {
          state.simulationRuntimeToken = String(data.runtimePreloadToken);
          state.simulationRuntimeSignature = String(data.runtimePreloadSignature || simulationRuntimeSignature(request));
          state.simulationRuntimeAgentInstance = newInstance;
        } else {
          clearSimulationRuntimeReadiness();
        }
      } else if (state.simulationMode!=='neurocle' && !nowRunning && !data.runtimePreloaded && !wasRunning) {
        if (!wasConnected) clearSimulationLoadedWorkspaces({ render:true });
        else clearSimulationRuntimeReadiness();
      }
      if (!wasConnected || restarted) {
        connectSimulationEvents();
        if (vpdlAvailable && state.simulationMode!=='neurocle') checkSimulationRuntime({ silent:true, reason:'agent-start' });
      } else if (!state.simulationEvents) connectSimulationEvents();
    } catch (_) {
      state.simulationAgentPollFailures += 1;
      if (!wasConnected || state.simulationAgentPollFailures >= 2) {
        markSimulationAgentOffline(await localAgentOfflineMessage());
      }
    } finally {
      state.simulationAgentPollInFlight = false;
      if (state.page === 'simulation') {
        const changed = previousSignature !== JSON.stringify(state.simulationAgent || {});
        if (changed) updateSimulationAgentDom();
        else updateSimulationStatusDom();
      }
    }
  }

  function startSimulationAgentMonitor() {
    if (state.simulationAgentPollTimer) return;
    pollSimulationAgentStatus();
    state.simulationAgentPollTimer = window.setInterval(pollSimulationAgentStatus, 2000);
  }

  async function switchSimulationVpdlWorker(control) {
    if (state.simulationAgent?.status !== 'connected') return showToast('먼저 Local Agent를 실행하세요.', true);
    if (state.simulationProgress?.running || neurocleStatus?.busy || state.simulationWorkspaceLoading) return showToast('Simulation 또는 Runtime File Load가 끝난 뒤 VPDL 버전을 전환하세요.', true);
    const select = $('#vq43-vpdl-worker-select');
    const apiVersion = String(select?.value || '');
    if (!apiVersion) return showToast('선택할 VPDL Worker가 없습니다.', true);
    try {
      const result = await agentFetch('/api/vpdl/select', { method:'POST', body:{ apiVersion }, timeout:5000 });
      if (!result?.ok) throw new Error(result?.error || 'VPDL Worker 전환 실패');
      if (result.restarting) {
        clearSimulationRuntimeReadiness();
        appendSimulationLog({ level:'INFO', message:`VPDL ${result.selectedVpdlVersion || apiVersion} Worker로 전환 중입니다.` });
        showToast('VPDL Worker를 전환하고 있습니다. 잠시 후 자동으로 다시 연결됩니다.');
        setTimeout(pollSimulationAgentStatus, 1200);
        setTimeout(pollSimulationAgentStatus, 2800);
      } else {
        showToast(result.message || '이미 선택된 VPDL Worker가 실행 중입니다.');
      }
    } catch (error) {
      showToast(`VPDL Worker 전환 실패: ${error.message || error}`, true);
    }
  }
  function launchSimulationAgent() {
    const detectedVersion = String(state.simulationAgent?.version || '');
    if (state.simulationAgent?.status === 'connected' && detectedVersion && detectedVersion !== '-' && detectedVersion !== EXPECTED_AGENT_VERSION) {
      downloadFile(
        AGENT_INSTALLER_URL,
        `Agent ${detectedVersion}를 종료·제거하고 ${EXPECTED_AGENT_VERSION}로 교체하는 설치 파일을 받습니다. 다운로드한 EXE를 실행하세요.`,
        'Agent 업데이트 설치 파일'
      );
      return;
    }
    // Chrome loopback-network 권한은 사용자 동작에서 요청해야 안내창이 안정적으로 표시됩니다.
    // Agent가 이미 실행 중인 경우에도 이 클릭으로 연결 권한을 다시 요청할 수 있습니다.
    pollSimulationAgentStatus();
    showToast('Local Agent 실행 및 Chrome 로컬 연결 권한을 요청합니다. Chrome 확인창이 나오면 허용하세요.');
    window.location.href = 'visionqc-agent://start';
    setTimeout(pollSimulationAgentStatus, 800);
    setTimeout(pollSimulationAgentStatus, 2200);
  }

  async function stopSimulationAgent() {
    if (state.simulationAgent.status !== 'connected') {
      showToast('실행 중인 Agent가 없습니다.');
      return;
    }
    if (!window.confirm('현재 Local Agent를 종료할까요?\n\n프로토콜 등록과 Agent 파일은 유지됩니다.')) return;
    try {
      await agentFetch('/api/agent/exit', { method:'POST', body:{}, timeout:4000 });
      closeSimulationEvents();
      markSimulationAgentOffline('사용자가 Agent를 종료했습니다.');
      state.simulationProgress = { running:false, processed:0, total:0, ok:0, ng:0, current:'-', message:'Ready', error:'' };
      showToast('Local Agent를 종료했습니다.');
    } catch (error) {
      showToast(`Agent 종료 실패: ${error.message}`, true);
    }
  }

  async function checkSimulationRuntime({ silent=false, reason='automatic' } = {}) {
    if(state.simulationMode==='neurocle')return {ok:false,error:'뉴로클 SDK 연동 정보를 먼저 확인하세요.'};
    if (state.simulationAgent?.vpdlAvailable === false)
      return { ok:false, vpdlAvailable:false, error:'VPDL이 설치되어 있지 않아 Runtime 기능을 사용할 수 없습니다.' };
    if (state.simulationRuntimeCheckPromise) return state.simulationRuntimeCheckPromise;
    state.simulationRuntimeChecking = true;
    const task = (async () => {
      const form = ensureSimulationForm();
      const mode = state.simulationMode || 'integrated';
      const opt = mode === 'blue' ? form.blue : form.green;
      try {
        const data = await agentFetch('/api/runtime/check', { method:'POST', body:{ useGpu:!!opt.useGpu, gpuDevices:String(opt.gpuDevices || '0') }, timeout:12000 });
        state.simulationAgent.license = data.license || (data.ok ? 'Runtime OK' : 'Runtime Error');
        state.simulationAgent.installedVpdl = data.installedVpdlVersion || data.vpdlVersion || state.simulationAgent.installedVpdl || '-';
        if (state.simulationAgent.runtimePreloaded)
          state.simulationAgent.vpdl = data.vpdlVersion || state.simulationAgent.installedVpdl;
        state.simulationAgent.gpu = data.gpu || state.simulationAgent.gpu;
        state.simulationAgent.message = data.ok ? (data.message || (data.preloaded ? 'Runtime 로드 완료 · 검사 시작 가능' : data.busy ? '검사 엔진 사용 중' : 'Agent 연결 확인 완료')) : (data.error || 'Runtime 확인 실패');
        updateSimulationAgentDom();
        return data;
      } catch (error) {
        state.simulationAgent.license = 'Runtime Error';
        state.simulationAgent.message = `Runtime 확인 실패: ${error.message}`;
        if (state.page === 'simulation') updateSimulationAgentDom();
        if (!silent) showToast(`Runtime 확인 실패: ${error.message}`, true);
        return { ok:false, error:error.message || String(error) };
      } finally {
        state.simulationRuntimeChecking = false;
        state.simulationRuntimeCheckPromise = null;
      }
    })();
    state.simulationRuntimeCheckPromise = task;
    return task;
  }

  function offerSimulationHistorySave(update) {
    const existing = $('#vq43-history-save-prompt');
    if (existing && (existing.dataset.runId !== String(update?.simulationRunId || '') || update?.historyDecision !== 'pending')) existing.remove();
    if (update?.running || update?.historyDecision !== 'pending' || !update?.simulationRunId || $('#vq43-history-save-prompt')) return;
    const runId = String(update.simulationRunId);
    const panel = document.createElement('section');
    panel.id = 'vq43-history-save-prompt'; panel.dataset.runId = runId;
    panel.setAttribute('role','dialog'); panel.setAttribute('aria-label','시뮬레이션 결과 DB 저장');
    panel.innerHTML = '<div><strong>시뮬레이션 완료 · DB에 올리겠습니까?</strong><p>검사 이력에 결과를 영구 저장합니다. No를 선택해도 CSV와 현재 대시보드는 유지됩니다.</p></div><button class="vq43-btn vq43-btn-green" data-history-decision="save">Yes · 저장</button><button class="vq43-btn" data-history-decision="discard">No · 저장 안 함</button><small role="status"></small>';
    panel.addEventListener('click', async event => {
      const button = event.target.closest('[data-history-decision]'); if (!button) return;
      panel.querySelectorAll('button').forEach(b=>b.disabled=true);
      try {
        const response = await agentFetch(update.mode==='neurocle'?'/api/neurocle/save-history':'/api/simulation/history-decision', {method:'POST',timeout:120000,body:{runId,decision:button.dataset.historyDecision}});
        if (!response?.ok) throw new Error(response?.error || '저장 선택을 처리하지 못했습니다.');
        if (state.simulationProgress?.simulationRunId === runId) state.simulationProgress.historyDecision = response.historyDecision;
        state.historyLoaded = false;
        panel.remove();
        if (state.page === 'main') { renderDashboard(); bindPageControls(); }
        showToast(response.historyDecision === 'saved' ? '검사 이력 DB에 저장했습니다.' : '검사 이력 DB에 저장하지 않았습니다. CSV는 유지됩니다.');
      } catch (error) { panel.querySelector('small').textContent = error.message; panel.querySelectorAll('button').forEach(b=>b.disabled=false); }
    });
    document.body.appendChild(panel);
  }

  function connectSimulationEvents() {
    closeSimulationEvents();
    try {
      const events = new EventSource(`${LOCAL_AGENT_URL}/api/events`);
      ['status','progress','completed','stopped','error'].forEach((name) => events.addEventListener(name, (event) => {
        try {
          const update = JSON.parse(event.data);
          state.simulationProgress = { ...state.simulationProgress, ...update };
          offerSimulationHistorySave(update);
          const runId = String(update?.simulationRunId || '');
          if (update?.running && runId) state.simulationLiveRunId = runId;
          if (name === 'completed' || name === 'stopped' || name === 'error') {
            state.simulationLiveActive = false;
            state.simulationDbLiveEnabled = false;
          }
          if (name === 'error') clearSimulationRuntimeReadiness();
          if (name === 'completed' || name === 'stopped') {
            reconcileSimulationResults(update);
            setTimeout(pollSimulationAgentStatus, 100);
          }
          updateSimulationStatusDom();
        } catch (_) { }
      }));
      events.addEventListener('analysis', (event) => {
        try { applySimulationAnalysisBatch(JSON.parse(event.data)); } catch (error) { console.error('VisionQC live analysis error', error); }
      });
      events.addEventListener('log', (event) => {
        try {
          const item = JSON.parse(event.data);
          appendSimulationLog(item);
          const level = String(item?.level || '').toUpperCase();
          if (level === 'ERROR' || level === 'WARN') addNotification(item.message, level);
          const preloadProgress = String(item?.message || '').match(/Runtime File Load 진행\s+(\d+)\/(\d+)/i);
          if (preloadProgress && state.simulationWorkspaceLoading) {
            state.simulationWorkspaceLoadProgress = { completed:Number(preloadProgress[1]), total:Number(preloadProgress[2]) };
            updateRuntimeLoadButtonDom();
          }
        } catch (_) { }
      });
      events.onerror = () => { /* explicit connect button handles reconnect */ };
      state.simulationEvents = events;
    } catch (_) { }
  }

  function closeSimulationEvents() {
    try { state.simulationEvents?.close(); } catch (_) { }
    state.simulationEvents = null;
  }

  async function requestSimulationPicker(path, body) {
    if (state.simulationPickerPending) {
      const error = new Error('이미 파일 또는 폴더 선택 창이 열려 있습니다. 먼저 열린 선택 창을 완료하거나 취소하세요.');
      error.code = 'PICKER_BUSY';
      throw error;
    }
    if (state.simulationAgent.version !== EXPECTED_AGENT_VERSION) {
      throw new Error(`파일 선택 안정화 API는 Agent v${EXPECTED_AGENT_VERSION}가 필요합니다. 현재 Agent ${state.simulationAgent.version || '-'}를 종료하고 새 Agent를 실행하세요.`);
    }
    const requestId = globalThis.crypto?.randomUUID?.() || `pick-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const pickerKind = path.endsWith('/save-image')?'save-image':path.endsWith('/file') ? 'file' : 'folder';
    const requestBody = { ...(body || {}), kind:pickerKind, clientId:PICKER_CLIENT_ID, requestId };
    const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
    state.simulationPickerPending = true;
    state.simulationPickerRequestId = requestId;
    applySimulationLockDom();
    try {
      let data = null;
      // 시작 요청은 requestId로 멱등 처리됩니다. 응답만 유실된 경우 한 번 재전송해도
      // Windows 선택 창이 중복으로 열리지 않습니다.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          data = await agentFetch('/api/pick/start', {
            method:'POST', body:requestBody, timeout:6000,
            timeoutMessage:'파일 선택 시작 요청에 Agent가 응답하지 않았습니다.'
          });
          break;
        } catch (error) {
          if (error.code !== 'AGENT_NETWORK' || attempt > 0) throw error;
          await wait(300);
        }
      }
      if (data?.busy && data?.recoverable && data?.requestId) {
        showToast('이 탭에 남은 이전 선택 창을 취소하고 새 선택 창으로 복구합니다.');
        await agentFetch('/api/pick/cancel', {
          method:'POST', body:{ clientId:PICKER_CLIENT_ID, requestId:data.requestId }, timeout:4000
        });
        for (let attempt = 0; attempt < 15; attempt += 1) {
          await wait(200);
          data = await agentFetch('/api/pick/start', {
            method:'POST', body:requestBody, timeout:6000,
            timeoutMessage:'이전 선택 창을 닫은 뒤 새 선택 창을 시작하지 못했습니다.'
          });
          if (!data?.busy) break;
        }
      }
      if (data?.busy || (!data?.ok && !data?.pending)) throw new Error(data?.error || '파일 선택 창을 시작하지 못했습니다.');
      if (!data?.pending) return data || { ok:false, path:'' };

      let consecutiveNetworkFailures = 0;
      // Windows 선택창은 사용자가 선택하거나 취소할 때까지 유지합니다. Web이 임의로
      // 5분 뒤 정상 Dialog를 닫지 않으며, Agent 통신 단절만 별도로 감지합니다.
      while (true) {
        await wait(PICKER_POLL_INTERVAL_MS);
        try {
          data = await agentFetch('/api/pick/status', {
            method:'POST', body:{ clientId:PICKER_CLIENT_ID, requestId }, timeout:4000,
            timeoutMessage:'파일 선택 상태 확인에 Agent가 응답하지 않았습니다.'
          });
          consecutiveNetworkFailures = 0;
        } catch (error) {
          if (error.code === 'AGENT_NETWORK' && consecutiveNetworkFailures < 3) {
            consecutiveNetworkFailures += 1;
            continue;
          }
          throw error;
        }
        if (data?.pending) continue;
        return data || { ok:false, path:'' };
      }

    } catch (error) {
      if (error.code === 'AGENT_NETWORK') markSimulationAgentOffline(error.message);
      throw error;
    } finally {
      if (state.simulationPickerRequestId === requestId || !state.simulationPickerRequestId) resetSimulationPickerState();
      applySimulationLockDom();
    }
  }

  async function browseSimulationPath(control) {
    if (state.simulationAgent.status !== 'connected') { showToast('먼저 Local Agent를 실행/연결하세요.', true); return; }
    if (state.simulationPickerPending) { showToast('이미 열린 파일/폴더 선택 창을 먼저 완료하거나 취소하세요.', true); return; }
    const scope = control.dataset.simScope || (control.dataset.simKey ? 'position' : 'root');
    const key = control.dataset.simKey || '';
    const field = control.dataset.simField;
    const kind = control.dataset.simKind || 'folder';
    const fileType = control.dataset.simFileType || (kind === 'file' ? 'workspace' : 'folder');
    const target = simulationScopeObject(scope, key);
    if (!target || !field) return;
    const imageFolderList = kind === 'folder' && isMultiFolderSelectionField(scope, field);
    const current = imageFolderList ? simulationFolderRoots(target, scope, field)[0] || '' : target[field] || '';
    const workspaceKind = fileType === 'workspace' && scope === 'position' && key
      ? (field.toLowerCase().startsWith('blue') ? 'blue' : 'green')
      : '';
    const originalText = control.textContent;
    if (workspaceKind) {
      setWorkspaceInspectStatus(key, workspaceKind, current, 'picking', 'Workspace 선택 창을 여는 중...');
    } else {
      control.disabled = true;
      control.textContent = '여는 중...';
    }
    try {
      const data = await requestSimulationPicker(kind === 'file' ? '/api/pick/file' : '/api/pick/folder', { initialPath:current, fileType, multiple:imageFolderList });
      let selectedPaths = Array.isArray(data?.paths) ? data.paths.filter(Boolean) : (data?.path ? [data.path] : []);
      if (!data.ok || selectedPaths.length === 0) {
        if (workspaceKind) clearWorkspaceInspectStatus(key, workspaceKind, true);
        if (data.error) showToast(`선택 실패: ${data.error}`, true);
        return;
      }
      const currentTarget = simulationScopeObject(scope, key);
      if (!currentTarget) return;
      if (imageFolderList) {
        if (control.dataset.simAppend === '1') selectedPaths = [...simulationFolderRoots(currentTarget, scope, field), ...selectedPaths];
        selectedPaths = setSimulationFolderRoots(currentTarget, scope, field, selectedPaths);
      }
      else currentTarget[field] = selectedPaths[0];
      if (workspaceKind === 'green') currentTarget.greenWorkspaceInfo = null;
      else if (workspaceKind === 'blue') currentTarget.blueWorkspaceInfo = null;
      persistSimulationForm();
      if (workspaceKind) {
        // Runtime File Load 전에도 선택한 경로를 즉시 input에 보입니다.
        const selector = `input[data-sim-scope="${CSS.escape(scope)}"][data-sim-field="${CSS.escape(field)}"]${key?`[data-sim-key="${CSS.escape(key)}"]`:''}`;
        const input = $(selector, $('#vq43-page'));
        if (input) input.value = selectedPaths[0];
        clearWorkspaceInspectStatus(key, workspaceKind, false);
        refreshWorkspaceInspectionUi(key, workspaceKind);
      } else {
        const selector = `input[data-sim-scope="${CSS.escape(scope)}"][data-sim-field="${CSS.escape(field)}"]${key?`[data-sim-key="${CSS.escape(key)}"]`:''}`;
        const input = $(selector, $('#vq43-page'));
        if (input) input.value = imageFolderList ? selectedPaths.join('; ') : selectedPaths[0];
        if (imageFolderList && selectedPaths.length > 1) showToast(`Image Folder ${selectedPaths.length}개를 선택했습니다. 순서대로 모두 Simulation에 사용합니다.`);
      }
    } catch (error) {
      if (workspaceKind) clearWorkspaceInspectStatus(key, workspaceKind, true);
      showToast(`선택 실패: ${error.message}`, true);
    }
    finally {
      if (control && control.isConnected) { control.disabled = false; control.textContent = originalText || '선택'; }
    }
  }

  function createPositionKey(name) {
    const base = String(name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 28) || 'POSITION';
    let key = base, seq = 2;
    while (positionDefs().some(p => p.key.toUpperCase() === key.toUpperCase())) key = `${base}_${seq++}`;
    return key;
  }

  function migrateThresholdPosition(oldName, newName) {
    const next = {};
    Object.entries(state.thresholds || {}).forEach(([key,value]) => {
      if (key.startsWith(`${oldName}|`)) next[`${newName}|${key.slice(oldName.length + 1)}`] = value;
      else next[key] = value;
    });
    state.thresholds = next;
    persistThresholds();
  }

  function addPositionDefinition(name, aliases = []) {
    const clean = String(name || '').trim();
    if (!clean) { showToast('Position 이름을 입력하세요.', true); return null; }
    if (positionNames().some(x => x.toUpperCase() === clean.toUpperCase())) { window.alert('같은 Position 이름이 이미 있습니다.'); return null; }
    try {validatePositionDefinition(clean,aliases);} catch(error){window.alert(error.message);return null;}
    const def = { key:createPositionKey(clean), name:clean, aliases };
    state.positions.push(def);
    persistPositions();
    const form = ensureSimulationForm();
    form.positions[def.key] = simulationDefaults().positions[def.key] || {
      key:def.key, displayName:def.name, greenWorkspacePath:'', blueWorkspacePath:'', greenImageRoot:'', blueImageRoot:'',
      greenStreamName:'기본값', blueStreamName:'기본값', blueToolName:'Locate', greenWorkspaceInfo:null, blueWorkspaceInfo:null, greenKeyword:'', integratedKeyword:''
    };
    ['green','blue','integrated'].forEach(mode => {
      form.activePositionsByMode[mode] = Array.isArray(form.activePositionsByMode[mode]) ? form.activePositionsByMode[mode] : [];
      form.activePositionsByMode[mode].push(def.key);
    });
    syncSimulationFallbackRows(false, form);
    persistSimulationForm();
    if (!state.selectedMissPosition) state.selectedMissPosition = clean;
    rebuildModel(false);
    return def;
  }

  function addCustomPosition() {
    const input = $('#vq43-new-position-name') || $('#vq43-sim-new-position-name');
    const aliasInput=$('#vq43-new-position-aliases') || $('#vq43-sim-new-position-aliases');
    const def = addPositionDefinition(input?.value || '',parsePositionAliases(aliasInput?.value));
    if (!def) return;
    if (input) input.value = '';
    if(aliasInput)aliasInput.value='';
    if (state.page === 'simulation') renderSimulationPreserveScroll();
    else { renderCurrentPage(); bindPageControls(); }
    showToast(`${def.name} Position을 추가했습니다.`);
  }

  function addSimulationPosition() { addCustomPosition(); }

  async function renameCustomPosition(key, requestedName) {
    const def = positionDefByKey(key);
    if (!def) return;
    const oldName = def.name;
    const newName = String(requestedName || '').trim();
    if (!newName) { renderCurrentPage(); return showToast('Position 이름은 비워둘 수 없습니다.', true); }
    if (oldName === newName) return;
    if (positionNames().some(name => name !== oldName && name.toUpperCase() === newName.toUpperCase())) {
      renderCurrentPage(); window.alert('같은 Position 이름이 이미 있습니다.'); return;
    }

    if(state.simulationProgress?.running||neurocleStatus?.busy) {window.alert('시뮬레이션 종료 후 이름을 변경하세요.');renderCurrentPage();return;}
    const aliases=[...new Set([...(def.aliases||[]),oldName])].filter(x=>x!==newName);
    try {validatePositionDefinition(newName,aliases,key);}catch(error){window.alert(error.message);renderCurrentPage();return;}
    def.name = newName;def.aliases=aliases;
    persistPositions();
    const input = state.resultInputs[oldName];
    if (input) {
      delete state.resultInputs[oldName];
      input.position = newName;
      (input.rows || []).forEach(row => { row.position = newName; });
      state.resultInputs[newName] = input;
      try {
        if (input.handle) await saveHandle(`${RESULT_PREFIX}${newName}`, input.handle);
        await deleteHandle(`${RESULT_PREFIX}${oldName}`);
      } catch (_) { }
    }
    state.ngImages=state.ngImages.map(image=>image.position===oldName?{...image,position:newName}:image);
    if(state.dashboardPositions)state.dashboardPositions=state.dashboardPositions.map(p=>p===oldName?newName:p);
    if(state.historyFilters.position===oldName)state.historyFilters.position=newName;
    if(state.historyFilters.positions)state.historyFilters.positions=state.historyFilters.positions.map(p=>p===oldName?newName:p);
    if(state.remoteAnalysis){const remote=state.remoteAnalysis;if(remote.inputs?.[oldName]){remote.inputs[newName]=remote.inputs[oldName];delete remote.inputs[oldName];}remote.excludedPositions=(remote.excludedPositions||[]).map(p=>p===oldName?newName:p);}
    state.historyLoaded=false;
    if (state.ngFolderNames[oldName]) {
      state.ngFolderNames[newName] = state.ngFolderNames[oldName];
      delete state.ngFolderNames[oldName];
    }
    try {
      const handles = await loadHandles();
      const savedNg = handles.find(item => item.key === `${NG_POSITION_PREFIX}${oldName}`);
      if (savedNg?.handle) await saveHandle(`${NG_POSITION_PREFIX}${newName}`, savedNg.handle);
      await deleteHandle(`${NG_POSITION_PREFIX}${oldName}`);
    } catch (_) { }
    migrateThresholdPosition(oldName, newName);
    if (state.selectedMissPosition === oldName) state.selectedMissPosition = newName;
    if (state.analysisPosition === oldName) state.analysisPosition = newName;
    const form = ensureSimulationForm();
    if (form.positions[key]) form.positions[key].displayName = newName;
    const fallback = (form.blue.fallbacks || []).find(x => x.slotKey === key);
    if (fallback) fallback.displayName = newName;
    persistSimulationForm();
    rebuildModel(false);
    renderCurrentPage(); bindPageControls();
    showToast(`Position 이름을 ${oldName} → ${newName}(으)로 변경했습니다.`);
  }

  async function removeCustomPosition(key) {
    const def = positionDefByKey(key);
    if (!def) return;
    if (positionDefs().length <= 1) return showToast('Position은 최소 1개 유지해야 합니다.', true);
    const name = def.name;
    const hasData = !!state.resultInputs[name] || state.ngImages.some(x => x.position === name);
    if (hasData && !window.confirm(`${name} Position과 연결된 분석 Input/NG 이미지 설정도 함께 제거할까요?`)) return;
    state.positions = positionDefs().filter(p => p.key !== key);
    persistPositions();
    delete state.resultInputs[name];
    state.ngImages = state.ngImages.filter(x => x.position !== name);
    delete state.ngFolderNames[name];
    try { await deleteHandle(`${RESULT_PREFIX}${name}`); await deleteHandle(`${NG_POSITION_PREFIX}${name}`); } catch (_) { }
    const form = ensureSimulationForm();
    delete form.positions[key];
    ['green','blue','integrated'].forEach(mode => { form.activePositionsByMode[mode] = (form.activePositionsByMode[mode] || []).filter(x => x !== key); });
    form.blue.fallbacks = (form.blue.fallbacks || []).filter(x => x.slotKey !== key);
    persistSimulationForm();
    if (state.selectedMissPosition === name) state.selectedMissPosition = positionNames()[0] || '';
    if (state.analysisPosition === name) state.analysisPosition = 'ALL';
    rebuildModel(false);
    renderCurrentPage(); bindPageControls();
    showToast(`${name} Position을 제거했습니다.`);
  }

  function removeSimulationPosition(key) { removeCustomPosition(key); }

  function saveSimulationDefaults() {
    const form = ensureSimulationForm();
    safeStorageSet(SIM_DEFAULT_KEY, JSON.stringify(form));
    showToast('현재 시뮬레이션 설정을 기본값으로 저장했습니다.');
  }

  function restoreSimulationDefaults() {
    const saved = safeJsonParse(safeStorageGet(SIM_DEFAULT_KEY) || safeStorageGet(SIM_LEGACY_DEFAULT_KEY), null);
    state.simulationForm = saved && typeof saved === 'object' ? cloneSimulation(saved) : simulationDefaults();
    ensureSimulationForm(); persistSimulationForm();
    renderSimulationPreserveScroll();
    showToast(saved ? '저장한 기본값을 복원했습니다.' : '원본 DL_Simulation v1.13 기본값으로 복원했습니다.');
  }

  function addSimulationTool() {
    flushSimulationControls();
    const form = ensureSimulationForm();
    form.green.tools.push({ toolName:'',threshold:0.5,judgement:form.green.judgements[0]?.name || 'Scrap',selected:false });
    persistSimulationForm(); refreshSimulationOptionsOnly();
    showToast('Tool 행을 추가했습니다.');
  }

  function removeSelectedSimulationTools() {
    flushSimulationControls();
    const form = ensureSimulationForm();
    const selectedIndexes = new Set($$('input[data-sim-tool-field="selected"]:checked', $('#vq43-shell')).map(input => Number(input.dataset.simToolIndex)));
    const next = form.green.tools.filter((tool, index) => !tool.selected && !selectedIndexes.has(index));
    if (next.length === form.green.tools.length) { showToast('제거할 Tool의 선택 체크박스를 먼저 체크하세요.', true); return; }
    const removed = form.green.tools.length - next.length;
    form.green.tools = next;
    persistSimulationForm(); refreshSimulationOptionsOnly();
    showToast(`${removed}개 Tool을 제거했습니다.`);
  }

  function resetSimulationTools() {
    ensureSimulationForm().green.tools = simulationDefaultTools();
    persistSimulationForm(); refreshSimulationOptionsOnly();
  }

  function addSimulationJudgement() {
    const form = ensureSimulationForm();
    const nonError = form.green.judgements.filter(x => String(x.name).toUpperCase() !== 'ERROR');
    const nextPriority = nonError.reduce((m,x) => Math.max(m, Number(x.priority)||0), 0) + 1;
    form.green.judgements.splice(Math.max(0, form.green.judgements.findIndex(x => String(x.name).toUpperCase() === 'ERROR')), 0, {priority:nextPriority,name:''});
    renumberSimulationJudgements(form);
    persistSimulationForm(); refreshSimulationOptionsOnly();
  }

  function removeSimulationJudgement(index) {
    const form = ensureSimulationForm();
    if (!form.green.judgements[index]) return;
    if (String(form.green.judgements[index].name).toUpperCase() === 'ERROR') { showToast('ERROR Judgement는 유지합니다.', true); return; }
    form.green.judgements.splice(index,1); renumberSimulationJudgements(form); persistSimulationForm(); refreshSimulationOptionsOnly();
  }

  function moveSimulationJudgement(index, delta) {
    const form = ensureSimulationForm();
    const next = index + delta;
    if (index < 0 || next < 0 || index >= form.green.judgements.length || next >= form.green.judgements.length) return;
    const a = form.green.judgements[index], b = form.green.judgements[next];
    if (String(a.name).toUpperCase() === 'ERROR' || String(b.name).toUpperCase() === 'ERROR') return;
    form.green.judgements[index] = b; form.green.judgements[next] = a;
    renumberSimulationJudgements(form); persistSimulationForm(); refreshSimulationOptionsOnly();
  }

  function setSimulationJudgementPriority(index, requested) {
    const form = ensureSimulationForm();
    const item = form.green.judgements[index];
    const isError = (judgement) => String(judgement?.name).toUpperCase() === 'ERROR';
    const ordered = form.green.judgements.filter((judgement) => !isError(judgement));
    const target = Number(requested);
    if (item && !isError(item) && Number.isInteger(target) && target >= 1 && target <= ordered.length) {
      ordered.splice(ordered.indexOf(item), 1);
      ordered.splice(target - 1, 0, item);
      form.green.judgements = [...ordered, ...form.green.judgements.filter(isError)];
      renumberSimulationJudgements(form); persistSimulationForm();
    }
    refreshSimulationOptionsOnly();
  }

  function renumberSimulationJudgements(form = ensureSimulationForm()) {
    let p = 1;
    form.green.judgements.forEach(j => {
      if (String(j.name).toUpperCase() === 'ERROR') j.priority = 99;
      else j.priority = p++;
    });
  }

  function syncSimulationFallbackRows(rerender = true, suppliedForm = null) {
    const form = suppliedForm || (state.simulationMode === 'vpdl' ? state.vpdlForm : state.simulationForm) || simulationDefaults();
    form.blue = form.blue || simulationDefaults().blue;
    const existing = Array.isArray(form.blue.fallbacks) ? form.blue.fallbacks : [];
    const next = [];
    simulationPositionDefs().map(x => x.key).forEach(key => {
      const def = simulationPositionDefs().find(x => x.key === key); if (!def) return;
      const toolName = form.positions?.[key]?.blueToolName || 'Locate';
      const found = existing.find(x => x && x.slotKey === key && String(x.toolName || '').toLowerCase() === String(toolName).toLowerCase()) || existing.find(x => x && x.slotKey === key);
      next.push(Object.assign(simulationDefaultFallback(key,def.label,toolName), found || {}, {slotKey:key,displayName:def.label,toolName}));
    });
    form.blue.fallbacks = next;
    if (!suppliedForm) { persistSimulationForm(); if (rerender) renderSimulationPreserveScroll(); }
  }

  async function pickSimulationFallbackSample(index) {
    const form = ensureSimulationForm(); const row = form.blue.fallbacks[index]; if (!row) return;
    if (state.simulationPickerPending) { showToast('이미 열린 파일/폴더 선택 창을 먼저 완료하거나 취소하세요.', true); return; }
    const slotKey = row.slotKey;
    if (state.simulationAgent.status !== 'connected') { showToast('먼저 Local Agent를 연결하세요.', true); return; }
    const button = $(`[data-vq-action="simulation-fallback-sample"][data-index="${index}"]`);
    const originalText = button?.textContent || '선택';
    if (button) { button.disabled = true; button.textContent = '선택 중...'; }
    try {
      const data = await requestSimulationPicker('/api/pick/file', { initialPath:row.sampleImagePath || '',fileType:'image' });
      if (data.ok && data.path) {
        const current = ensureSimulationForm().blue.fallbacks.find((item) => item.slotKey === slotKey);
        if (!current) return;
        current.sampleImagePath = data.path;
        persistSimulationForm();
        const currentIndex = ensureSimulationForm().blue.fallbacks.findIndex((item) => item.slotKey === slotKey);
        const input = $(`[data-sim-fallback-index="${currentIndex}"][data-sim-fallback-field="sampleImagePath"]`);
        if (input) input.value = data.path;
        showToast(`${current.displayName} 미리보기 이미지를 선택했습니다.`);
      } else if (data.error) showToast(`샘플 선택 실패: ${data.error}`, true);
    } catch (error) { showToast(`샘플 선택 실패: ${error.message}`, true); }
    finally { if (button?.isConnected) { button.disabled = false; button.textContent = originalText; } }
  }

  async function previewSimulationFallback(index) {
    flushSimulationControls();
    const form = ensureSimulationForm(); const row = form.blue.fallbacks[index]; if (!row) return;
    const slotKey = row.slotKey;
    if (state.simulationAgent.status !== 'connected') { showToast('먼저 Local Agent를 연결하세요.', true); return; }
    if (!row.sampleImagePath) { showToast('샘플 이미지를 먼저 선택하세요.', true); return; }
    const button = $(`[data-vq-action="simulation-fallback-preview"][data-index="${index}"]`);
    const originalText = button?.textContent || '미리보기';
    if (button) { button.disabled = true; button.textContent = '생성 중...'; }
    try {
      const data = await agentFetch('/api/blue/fallback/preview', { method:'POST', timeout:120000, body:{
        sampleImagePath:row.sampleImagePath, cropWidth:Number(form.blue.cropWidth), cropHeight:Number(form.blue.cropHeight),
        fallbackShiftX:Number(row.fallbackShiftX), fallbackShiftY:Number(row.fallbackShiftY),
        previewRoiX:Number(row.previewRoiX), previewRoiY:Number(row.previewRoiY), previewRoiW:Number(row.previewRoiW), previewRoiH:Number(row.previewRoiH)
      }});
      if (!data.ok) throw new Error(data.error || 'Preview 실패');
      const current = ensureSimulationForm().blue.fallbacks.find((item) => item.slotKey === slotKey) || row;
      const modal = $('#vq43-sim-preview-modal');
      if (modal) {
        modal.innerHTML = `<div class="vq43-sim-preview-dialog"><div class="vq43-sim-preview-head"><strong>${escapeHtml(current.displayName)} · ${escapeHtml(current.toolName)} Fallback Preview</strong><button data-vq-action="simulation-preview-close">×</button></div><div class="vq43-sim-preview-grid"><figure><img src="${data.original}" alt="Original + Fallback Crop"><figcaption>Original + Fallback Crop</figcaption></figure><figure><img src="${data.crop}" alt="Fallback Crop + ROI"><figcaption>Fallback Crop + ROI</figcaption></figure><figure><img src="${data.roi}" alt="ROI"><figcaption>ROI</figcaption></figure></div></div>`;
        modal.classList.add('open'); bindPageControls();
      }
    } catch (error) { showToast(`Fallback Preview 실패: ${error.message}`, true); }
    finally { if (button?.isConnected) { button.disabled = false; button.textContent = originalText; } }
  }

  function closeSimulationPreview() {
    const modal = $('#vq43-sim-preview-modal'); if (modal) { modal.classList.remove('open'); modal.innerHTML = ''; }
  }

  function buildSimulationRequest() {
    const form = ensureSimulationForm();
    syncSimulationFallbackRows(false);
    const green = cloneSimulation(form.green);
    green.tools = (green.tools || []).map(tool => ({
      toolName:String(tool.toolName || ''), threshold:Number(tool.threshold), judgement:String(tool.judgement || '')
    }));
    const vpdlChain = state.simulationMode === 'vpdl';
    if (vpdlChain) {
      const p = form.positions[simulationActivePositions('vpdl',form)[0]];
      const stream = p?.greenWorkspaceInfo?.streams?.find(x => x.name === p.greenStreamName);
      green.tools = (stream?.tools || []).filter(t => /^(green|red|anomalydetection$)/i.test(t.type))
        .map(t => ({toolName:t.name, threshold:0, judgement:'NG'}));
      green.judgements = [{priority:1,name:'ERROR'},{priority:2,name:'NG'}];
    }
    return {
      vpdlChain,
      mode:vpdlChain ? 'green' : state.simulationMode || 'integrated', webVersion:VERSION, agentAnalysis:state.simulationAgent.analysisApiVersion>=1, exclusionFolderNames:exclusionSettings().names, outputRoot:form.outputRoot, csvMaxRows:form.csvMaxRows, csvSplitByDate:form.csvSplitByDate, namingProfile:state.namingProfile,
      parallelPositions:!vpdlChain && form.execution.parallelPositions !== false,
      autoDistributeGpu:form.execution.autoDistributeGpu !== false,
      maxParallelPositions:Math.max(1, Math.min(10, Number(form.execution.maxParallelPositions || 10))),
      green, blue:cloneSimulation(form.blue), integrated:cloneSimulation(form.integrated),
      positions:simulationActivePositions(state.simulationMode || 'integrated', form).map(key => {
        const p = form.positions[key];
        return {
          key:p.key, displayName:p.displayName, aliases:positionDefByKey(p.key)?.aliases||[], enabled:true,
          greenWorkspacePath:p.greenWorkspacePath, blueWorkspacePath:p.blueWorkspacePath,
          greenImageRoot:p.greenImageRoot, blueImageRoot:p.blueImageRoot,
          greenImageRoots:imageRootsForPosition(p, 'greenImageRoot'), blueImageRoots:imageRootsForPosition(p, 'blueImageRoot'),
          greenStreamName:p.greenStreamName, blueStreamName:p.blueStreamName, blueToolName:p.blueToolName,
          greenKeyword:p.greenKeyword, integratedKeyword:p.integratedKeyword
        };
      })
    };
  }

  function runtimeSignaturePath(path) {
    return String(path || '').trim().replace(/\//g, '\\').replace(/[\\/]+$/g, '').toUpperCase();
  }

  function simulationRuntimeSignature(request) {
    const mode = String(request?.mode || 'green').trim().toLowerCase();
    const options = mode === 'green' ? request?.green || {} : request?.blue || {};
    let signature = `${mode}|${options.useGpu ? 'True' : 'False'}|${String(options.gpuDevices || '')}`;
    signature += `|P:${request?.parallelPositions ? 'True' : 'False'}|A:${request?.autoDistributeGpu ? 'True' : 'False'}`;
    signature += `|D:${mode === 'green' && options.detailedDiagnostics !== false ? 'True' : 'False'}|M:${mode === 'green' && options.disableOptimizedGpuMemory ? 'True' : 'False'}`;
    const positions = Array.isArray(request?.positions) ? [...request.positions] : [];
    positions.sort((left, right) => {
      const a = String(left?.key || '').toUpperCase(), b = String(right?.key || '').toUpperCase();
      return a < b ? -1 : a > b ? 1 : 0;
    });
    positions.forEach((position) => {
      signature += `|${String(position?.key || '')}`;
      if (mode !== 'blue') signature += `|G:${runtimeSignaturePath(position?.greenWorkspacePath)}`;
      if (mode !== 'green') signature += `|B:${runtimeSignaturePath(position?.blueWorkspacePath)}`;
    });
    return signature;
  }

  function simulationRuntimeControlSignature(request) {
    const mode = String(request?.mode || 'green').trim().toLowerCase();
    const options = mode === 'green' ? request?.green || {} : request?.blue || {};
    return `${options.useGpu ? 'True' : 'False'}|${String(options.gpuDevices || '')}|D:${mode === 'green' && options.detailedDiagnostics !== false ? 'True' : 'False'}|M:${mode === 'green' && options.disableOptimizedGpuMemory ? 'True' : 'False'}|P:${request?.parallelPositions ? 'True' : 'False'}|A:${request?.autoDistributeGpu ? 'True' : 'False'}`;
  }

  function simulationGreenWorkspaceSignature(request) {
    const positions = Array.isArray(request?.positions) ? [...request.positions] : [];
    positions.sort((left, right) => {
      const a = String(left?.key || '').toUpperCase(), b = String(right?.key || '').toUpperCase();
      return a < b ? -1 : a > b ? 1 : 0;
    });
    return positions.map((position) => `|${String(position?.key || '')}|G:${runtimeSignaturePath(position?.greenWorkspacePath)}`).join('');
  }

  function isCompatiblePreloadedRuntime(request, runtime = state.simulationAgent) {
    if (!runtime?.runtimePreloaded) return false;
    // Browser checks configuration only; Agent validates the actual file hashes before reuse.
    const configurationSignature = value => String(value || '').replace(/#[A-Fa-f0-9]{64}(?=\||$)/g, '');
    const expectedSignature = simulationRuntimeSignature(request);
    if (configurationSignature(runtime.runtimePreloadSignature) === expectedSignature) return true;
    return String(request?.mode || '').toLowerCase() === 'green'
      && runtime.runtimePreloadMode === 'integrated'
      && runtime.runtimePreloadControlSignature === simulationRuntimeControlSignature(request)
      && configurationSignature(runtime.runtimePreloadGreenWorkspaceSignature) === simulationGreenWorkspaceSignature(request);
  }

  function clearSimulationRuntimeReadiness() {
    state.simulationRuntimeToken = '';
    state.simulationRuntimeSignature = '';
    state.simulationRuntimeAgentInstance = '';
  }

  function clearSimulationLoadedWorkspaces({ render=false } = {}) {
    let changed = !!state.simulationRuntimeToken || !!state.simulationRuntimeSignature || !!state.simulationWorkspaceLoading ||
      workspaceInspectStatus.size > 0 || workspaceInspectCache.size > 0;
    clearSimulationRuntimeReadiness();
    state.simulationWorkspaceLoading = false;
    state.simulationWorkspaceLoadProgress = { completed:0, total:0 };
    if (state.simulationAgent) {
      state.simulationAgent.runtimePreloaded = false;
      state.simulationAgent.runtimePreloadMode = '';
      state.simulationAgent.runtimePreloadToken = '';
      state.simulationAgent.runtimePreloadSignature = '';
      state.simulationAgent.runtimePreloadControlSignature = '';
      state.simulationAgent.runtimePreloadGreenWorkspaceSignature = '';
      if (state.simulationAgent.status === 'connected') state.simulationAgent.vpdl = '미로드';
    }
    workspaceInspectCache.clear();
    workspaceInspectInflight.clear();
    workspaceInspectStatus.clear();
    workspaceInspectGeneration.clear();
    const form = ensureSimulationForm();
    Object.values(form.positions || {}).forEach((position) => {
      if (position.greenWorkspaceInfo || position.blueWorkspaceInfo) changed = true;
      position.greenWorkspaceInfo = null;
      position.blueWorkspaceInfo = null;
    });
    if (changed) persistSimulationForm();
    if (render && changed && state.page === 'simulation') renderSimulationPreserveScroll();
    return changed;
  }

  function prepareLiveSimulationData(request) {
    if (!request || request.mode === 'blue') return;
    state.remoteAnalysis=null;
    state.dashboardDate = '';
    state.resultInputs = {};
    request.positions.forEach(p => {
      const position = normalizePosition(p.displayName);
      if (!position) return;
      state.resultInputs[position] = { position, fileName:'LIVE Simulation', fileSize:0, rows:[], warnings:[], updatedAt:Date.now() };
    });
    state.simulationLiveActive = true;
    state.simulationLiveRows = 0;
    state.simulationLiveRunId = '';
    state.simulationSyncedRunId = '';
    state.simulationResultSyncPromise = null;
    state.simulationResultSyncRetryAt = 0;
    state.simulationResultSyncFailureNotifiedRunId = '';
    state.simulationDbLiveEnabled = false;
    state.simulationDbLiveAfterImageId = 0;
    state.simulationDbLiveSyncPromise = null;
    state.simulationLiveAccumulator = null;
    rebuildModel(false);
  }

  function simulationAnalysisRow(record, sourceRowNumber) {
    const position = normalizePosition(record?.Position ?? record?.position);
    if (!position) return null;
    const cellId = String(record?.CellId ?? record?.cellId ?? '').trim().toUpperCase();
    if (!cellId) return null;
    const tools = {};
    const sourceTools = record?.Tools ?? record?.tools ?? {};
    Object.entries(sourceTools).forEach(([name, value]) => {
      const toolName = String(value?.Tool ?? value?.tool ?? name).trim();
      if (!toolName) return;
      tools[toolName] = { tool:toolName, result:normalizeResult(value?.Result ?? value?.result), score:parseNumber(value?.Score ?? value?.score), overlayPath:String(value?.OverlayPath ?? value?.overlayPath ?? '') };
    });
    return {
        sourceFileName:String(record.FileName ?? record.fileName ?? 'LIVE'),
        sourceRowNumber,
        captureTimestamp:String(record.CaptureTimestamp ?? record.captureTimestamp ?? ''),
        workspaceType:String(record.WorkspaceType ?? record.workspaceType ?? ''),
        workspaceName:String(record.WorkspaceName ?? record.workspaceName ?? ''),
        workspaceKey:String(record.WorkspaceKey ?? record.workspaceKey ?? ''),
        fullPath:String(record.FullPath ?? record.fullPath ?? ''),
        processedPath:String(record.ProcessingPath ?? record.processingPath ?? record.ProcessedPath ?? record.processedPath ?? ''),
        cellId, position,
        totalResult:normalizeResult(record.TotalResult ?? record.totalResult),
        tools
    };
  }

  function replaceSimulationAnalysisRecords(records, runId, expectedTotal = null, resultCsv = '') {
    const nextInputs = {};
    let accepted = 0;
    (Array.isArray(records) ? records : []).forEach((record) => {
      const row = simulationAnalysisRow(record, accepted + 1);
      if (!row) return;
      if (!nextInputs[row.position]) nextInputs[row.position] = { position:row.position, simulationRunId:String(runId || ''), resultCsv:String(resultCsv || ''), fileName:'LIVE Simulation', fileSize:0, rows:[], warnings:[], updatedAt:Date.now() };
      nextInputs[row.position].rows.push(row);
      accepted += 1;
    });
    if (expectedTotal !== null && expectedTotal !== undefined && Number.isFinite(Number(expectedTotal)) && accepted !== Number(expectedTotal))
      throw new Error(`완료 결과 변환 수가 맞지 않습니다. 저장 ${numberText(expectedTotal)}건 / 반영 ${numberText(accepted)}건`);
    state.dashboardDate = '';
    state.resultInputs = nextInputs;
    state.simulationLiveRows = accepted;
    state.simulationSyncedRunId = String(runId || '');
    state.simulationLiveAccumulator = null;
    rebuildModel(false);
    if (state.page === 'main' || state.page === 'analysis') queueLiveUiRender(true);
    updateSimulationStatusDom();
    return accepted;
  }

  function appendSimulationAnalysisRecords(records) {
    if(state.simulationAgent.analysisApiVersion>=1)return 0;
    let accepted = 0;
    const appendedRows = [];
    (Array.isArray(records) ? records : []).forEach((record) => {
      const row = simulationAnalysisRow(record, state.simulationLiveRows + 1);
      if (!row) return;
      if (!state.resultInputs[row.position]) state.resultInputs[row.position] = { position:row.position, fileName:'LIVE Simulation', fileSize:0, rows:[], warnings:[], updatedAt:Date.now() };
      state.resultInputs[row.position].rows.push(row);
      appendedRows.push(row);
      state.simulationLiveRows += 1;
      accepted += 1;
    });
    if (accepted) {
      if (state.simulationLiveActive && state.simulationLiveAccumulator) {
        appendRowsToLiveAnalysisAccumulator(state.simulationLiveAccumulator, appendedRows);
        applyAnalysisModel(liveAnalysisModel(state.simulationLiveAccumulator));
      } else rebuildModel(false);
      if (state.page === 'main' || state.page === 'analysis') queueLiveUiRender();
    }
    return accepted;
  }

  async function syncAgentSimulation(simulationState, final) {
    const runId=String(simulationState?.simulationRunId || state.simulationLiveRunId || '');
    if(simulationState?.mode==='blue'){if(final)state.simulationSyncedRunId=runId;return;}
    if(!runId || runId!==state.simulationLiveRunId || state.simulationSyncedRunId===runId)return;
    if(state.simulationDbLiveSyncPromise){
      await state.simulationDbLiveSyncPromise;
      if(final)return syncAgentSimulation(simulationState,true);
      return;
    }
    if(!final && Date.now()<(state.agentLiveNextAt||0))return;
    const observed=Number(simulationState?.processed);
    if(!final&&Number.isFinite(observed)&&state.agentLiveCompletedRunId===runId&&state.agentLiveCompletedProcessed>=observed&&state.remoteAnalysis?.runId===runId&&!state.remoteAnalysis.needsRestore&&!state.remoteAnalysis.error)return;
    const task=(async()=>{
      const current=state.remoteAnalysis;
      if(current?.refreshing)await current.refreshing;
      if(current?.scoresLoading)return;
      const started=await agentFetch(simulationState?.mode==='neurocle'?'/api/neurocle/analysis':'/api/simulation/analysis',{method:'POST',body:{runId},timeout:15000});
      if(!started?.ok)throw new Error(started?.error || '실시간 분석 연결 실패');
      const completed=await waitAnalysisOperation(started);
      if(runId!==state.simulationLiveRunId)return;
      if(!state.remoteAnalysis || state.remoteAnalysis.analysisId!==completed.analysisId){
        state.remoteAnalysis={analysisId:completed.analysisId,runId,inputs:{},filePaths:[],live:true,engine:simulationState?.mode};
        await syncAgentActualNg(completed.analysisId);
        const thresholds=Object.entries(state.thresholds).map(([key,value])=>{const split=key.indexOf('|');return {position:key.slice(0,split),tool:key.slice(split+1),value};});
        await agentAnalysisOperation('thresholds',{analysisId:completed.analysisId,thresholds});
      }
      await refreshAgentDashboard({actual:false,thresholds:false});
      if(state.remoteAnalysis?.error)throw new Error(state.remoteAnalysis.error);
      if(runId!==state.simulationLiveRunId)return;
      state.simulationLiveRows=Number(state.model.rawRowCount||0);
      if(Number.isFinite(observed)&&state.simulationLiveRows>=observed){state.agentLiveCompletedRunId=runId;state.agentLiveCompletedProcessed=observed;}
      for(const p of state.model.positionSummaries){
        state.resultInputs[p.position]={position:p.position,remote:true,rows:[],rowCount:p.rawRows ?? p.total,
          warnings:[],simulationRunId:runId,resultCsv:simulationState?.resultCsv||'',fileName:simulationState?.resultCsv?.split(/[\\/]/).pop()||'LIVE Simulation',updatedAt:Date.now()};
      }
      if(final){
        const expected=Number(simulationState?.processed);
        if(Number.isFinite(expected)&&expected!==state.simulationLiveRows)throw new Error(`처리 ${numberText(expected)}건 / 분석 ${numberText(state.simulationLiveRows)}건: 재동기화가 필요합니다.`);
        state.simulationSyncedRunId=runId;
        state.simulationLiveActive=false;
        appendSimulationLog({level:'INFO',message:`에이전트 완료 결과 검증 · ${numberText(state.simulationLiveRows)}건`});
      }
      if(final||!state.remoteAnalysis.snapshotSaved){await saveAnalysisSnapshot();state.remoteAnalysis.snapshotSaved=true;}else scheduleAnalysisSnapshot();updateSimulationStatusDom();
    })().catch(error=>{
      if(final)showToast(`완료 결과 확인 실패: ${error.message}`,true);
      else console.warn('VisionQC agent live analysis',error);
    }).finally(()=>{state.agentLiveNextAt=Date.now()+3000;if(state.simulationDbLiveSyncPromise===task)state.simulationDbLiveSyncPromise=null;});
    state.simulationDbLiveSyncPromise=task;return task;
  }

  async function syncSimulationLiveResults(simulationState) {
    if(state.simulationAgent.analysisApiVersion>=1)return syncAgentSimulation(simulationState,false);
    const runId = String(simulationState?.simulationRunId || state.simulationLiveRunId || '');
    if (!state.simulationDbLiveEnabled || !runId || state.simulationLiveRunId !== runId) return;
    if (state.simulationDbLiveSyncPromise) return state.simulationDbLiveSyncPromise;
    const task = (async () => {
      const records = [];
      let afterImageId = Number(state.simulationDbLiveAfterImageId || 0);
      while (true) {
        const page = await agentFetch('/api/simulation/results', { method:'POST', body:{ runId, afterImageId, pageSize:1000 }, timeout:15000 });
        if (!page?.ok) throw new Error(page?.error || '실시간 결과를 읽지 못했습니다.');
        const batch = Array.isArray(page.records) ? page.records : [];
        records.push(...batch);
        const nextImageId = Number(page.nextImageId || afterImageId);
        if (page.hasMore && (!batch.length || nextImageId <= afterImageId)) throw new Error('실시간 결과 페이지 순서가 올바르지 않습니다.');
        afterImageId = nextImageId;
        if (!page.hasMore) break;
      }
      if (!state.simulationDbLiveEnabled || state.simulationLiveRunId !== runId) return;
      appendSimulationAnalysisRecords(records);
      state.simulationDbLiveAfterImageId = afterImageId;
      updateSimulationStatusDom();
    })().catch((error) => {
      if (state.simulationDbLiveEnabled && state.simulationLiveRunId === runId)
        console.warn('VisionQC live DB sync error', error);
    }).finally(() => {
      if (state.simulationDbLiveSyncPromise === task) state.simulationDbLiveSyncPromise = null;
    });
    state.simulationDbLiveSyncPromise = task;
    return task;
  }

  async function reconcileSimulationResults(simulationState) {
    if(state.simulationAgent.analysisApiVersion>=1)return syncAgentSimulation(simulationState,true);
    const runId = String(simulationState?.simulationRunId || state.simulationLiveRunId || '');
    if (!runId || state.simulationLiveRunId !== runId || state.simulationSyncedRunId === runId) return;
    state.simulationDbLiveEnabled = false;
    if (Date.now() < Number(state.simulationResultSyncRetryAt || 0)) return;
    if (state.simulationResultSyncPromise) return state.simulationResultSyncPromise;
    const task = (async () => {
      const records = [];
      let afterImageId = 0;
      let expectedTotal = 0;
      let pageCount = 0;
      while (true) {
        pageCount += 1;
        if (pageCount > 100000) throw new Error('완료 결과 페이지 수가 비정상적으로 많습니다.');
        const page = await agentFetch('/api/simulation/results', { method:'POST', body:{ runId, afterImageId, pageSize:1000 }, timeout:15000 });
        if (!page?.ok) throw new Error(page?.error || '완료 결과를 읽지 못했습니다.');
        const batch = Array.isArray(page.records) ? page.records : [];
        records.push(...batch);
        expectedTotal = Number(page.totalCount || expectedTotal || 0);
        const nextImageId = Number(page.nextImageId || 0);
        if (page.hasMore && (!batch.length || nextImageId <= afterImageId)) throw new Error('완료 결과 페이지 순서가 올바르지 않습니다.');
        afterImageId = nextImageId;
        if (!page.hasMore) break;
      }
      if (expectedTotal !== records.length) throw new Error(`완료 결과 수가 맞지 않습니다. 저장 ${numberText(expectedTotal)}건 / 조회 ${numberText(records.length)}건`);
      const processedTotal = Number(simulationState?.processed);
      if (Number.isFinite(processedTotal) && processedTotal >= 0 && processedTotal !== expectedTotal)
        throw new Error(`완료 처리 수와 DB 저장 수가 맞지 않습니다. 처리 ${numberText(processedTotal)}건 / 저장 ${numberText(expectedTotal)}건`);
      if (state.simulationLiveRunId !== runId) return;
      const accepted = replaceSimulationAnalysisRecords(records, runId, expectedTotal, simulationState?.resultCsv || '');
      state.simulationResultSyncRetryAt = 0;
      state.simulationResultSyncFailureNotifiedRunId = '';
      appendSimulationLog({ level:'INFO', message:`대시보드 완료 결과 재동기화 · ${numberText(accepted)}건` });
    })().catch((error) => {
      if (state.simulationLiveRunId !== runId) return;
      state.simulationResultSyncRetryAt = Date.now() + 5000;
      if (state.simulationResultSyncFailureNotifiedRunId !== runId) {
        state.simulationResultSyncFailureNotifiedRunId = runId;
        appendSimulationLog({ level:'WARN', message:`대시보드 완료 결과 재동기화 실패: ${error.message}` });
        addNotification(`대시보드 결과 재동기화 실패: ${error.message}`, 'WARN');
      }
    }).finally(() => {
      if (state.simulationResultSyncPromise === task) state.simulationResultSyncPromise = null;
    });
    state.simulationResultSyncPromise = task;
    return task;
  }

  function applySimulationAnalysisBatch(data) {
    const records = Array.isArray(data?.records) ? data.records : [];
    if (data?.state && typeof data.state === 'object') state.simulationProgress = { ...state.simulationProgress, ...data.state };
    else if (Number.isFinite(Number(data?.processed))) state.simulationProgress.processed = Number(data.processed);
    if (!state.simulationDbLiveEnabled) appendSimulationAnalysisRecords(records);
    updateSimulationStatusDom();
  }

  async function requestSimulationStart(request, previousRunId) {
    try {
      return await agentFetch('/api/simulation/start', { method:'POST', body:request, timeout:60000 });
    } catch (error) {
      if (!['REQUEST_TIMEOUT','AGENT_NETWORK'].includes(error.code)) throw error;
      // A lost acknowledgement does not cancel the Agent run. Never resend a start.
      try {
        const actual = await agentFetch('/api/simulation/state', { timeout:15000 });
        if (actual.simulationRunId && actual.simulationRunId !== previousRunId)
          return { ok:!actual.error, error:actual.error, state:actual };
      } catch (_) { }
      const uncertain = new Error('Simulation 시작 응답이 지연되고 있습니다. Agent 실행 상태를 확인 중입니다.');
      uncertain.code = 'SIMULATION_START_UNCONFIRMED';
      throw uncertain;
    }
  }

  async function startSimulation() {
    if(state.simulationMode==='neurocle')return showToast('뉴로클 API 문서와 SDK 연동을 확인한 후 검사를 실행할 수 있습니다.',true);
    if (state.simulationStartPending || state.simulationProgress?.running) {
      showToast('Simulation 시작 요청이 이미 처리 중이거나 실행 중입니다.');
      return;
    }
    if (state.simulationAgent.status !== 'connected') { launchSimulationAgent(); return; }
    if (state.simulationProgress?.historyDecision === 'pending') {
      offerSimulationHistorySave(state.simulationProgress);
      showToast('이전 Simulation 결과의 DB 저장 여부를 먼저 선택하세요.', true); return;
    }
    if (state.simulationAgent.version !== EXPECTED_AGENT_VERSION) {
      showToast(`완료 후 DB 저장 선택에는 Agent ${EXPECTED_AGENT_VERSION}가 필요합니다. Agent를 업데이트하세요.`, true); return;
    }
    if (state.simulationAgent.vpdlAvailable === false) { showToast('VPDL이 설치되어 있지 않아 Simulation을 실행할 수 없습니다.', true); return; }
    if (state.simulationWorkspaceLoading) { showToast('Runtime File Load가 끝날 때까지 기다려 주세요.', true); return; }
    state.simulationStartPending = true;
    applySimulationLockDom();
    try {
      flushSimulationControls();
      persistSimulationForm();
      const targets = requiredSimulationWorkspaceTargets();
      const notReady = targets.filter((target) => !target.path || !target.info?.ok || !workspacePathMatches(target.info.path, target.path));
      if (notReady.length) throw new Error(`Runtime File Load를 먼저 완료하세요: ${notReady.map((target) => `${target.displayName} ${target.kind.toUpperCase()}`).join(', ')}`);
      const request = buildSimulationRequest();
      if (!request.positions.length) throw new Error('현재 시뮬레이션 모드에서 사용할 Position을 1개 이상 체크하세요.');
      if (request.mode === 'green' && (request.green.originalProcess || request.green.disableTensorRt || request.green.freshRuntime || request.green.detailedDiagnostics || request.green.disableOptimizedGpuMemory) && state.simulationAgent.version !== EXPECTED_AGENT_VERSION) {
        throw new Error(`Green 호환 옵션은 Agent ${EXPECTED_AGENT_VERSION}에서 확인되었습니다. 먼저 해당 Agent로 업데이트하세요.`);
      }
      const runtimeReady = !!state.simulationRuntimeToken &&
        isCompatiblePreloadedRuntime(request) &&
        state.simulationRuntimeAgentInstance === String(state.simulationAgent.instanceId || '') &&
        state.simulationAgent.runtimePreloaded !== false &&
        (!state.simulationAgent.runtimePreloadToken || state.simulationAgent.runtimePreloadToken === state.simulationRuntimeToken);
      if (!runtimeReady) {
        clearSimulationRuntimeReadiness();
        throw new Error('현재 설정과 일치하는 사전 로드 Runtime이 없습니다. Workspace Runtime Structure의 Runtime File Load를 다시 실행하세요.');
      }
      const runtime = await checkSimulationRuntime({ silent:true, reason:'simulation-start' });
      if (!runtime?.ok) throw new Error(runtime?.error || 'Simulation 시작 전 Runtime/License 확인 실패');
      if (runtime.preloaded === false || (runtime.token && runtime.token !== state.simulationRuntimeToken)) {
        clearSimulationRuntimeReadiness();
        throw new Error('Agent의 Runtime 세션이 변경되었습니다. Runtime File Load를 다시 실행하세요.');
      }
      let logging;
      try {
        if (request.vpdlChain) {
          const caps = await agentFetch('/api/status',{timeout:5000});
          if (caps.vpdlChainVersion !== 1) throw Error('VPDL 체인을 지원하는 Local Agent로 업데이트한 후 다시 로드하세요.');
          const info = targets[0].info;
          if (!info.fingerprint || info.warnings?.length) throw Error(info.warnings?.join(' · ') || 'Workspace 식별 실패 · 다시 로드하세요.');
          if (!request.green.tools.length) throw Error('선택한 Stream에 판정할 Green 또는 Red Tool이 없습니다.');
        }
        logging = state.simulationMode === 'green' ? [] : runtimeLogPlan(request, ensureSimulationForm());
      }
      catch (error) {
        if (!error.storageUnavailable || !window.confirm(error.message+' 이번 실행은 추가 기록 없이 진행할까요?')) throw error;
        logging = [];
      }
      if (logging.length) {
        const caps = await agentFetch('/api/status', {timeout:5000});
        if (logging.some(s=>s.fields.some(f=>f.metric.startsWith('sdk.'))) && caps.sdkResultsVersion !== 1)
          throw Error('SDK 원본 결과와 검사 영역을 지원하는 Agent로 업데이트하세요.');
        if (!caps?.ok || caps.runtimeLogVersion !== 1 || caps.instanceId !== state.simulationAgent.instanceId)
          throw Error('이 Agent는 선택 기록을 지원하지 않습니다. 설정을 초기화하거나 Agent를 확인하세요.');
        if (request.parallelPositions && request.positions.length > 1) throw Error('선택 기록은 Position 병렬 실행을 끄고 사용하세요.');
        request.runtimeLogJson = JSON.stringify(logging);
      }
      await refreshActualNgFolders(true, false);
      document.querySelector('.vq-roi')?.resetResult?.();
      prepareLiveSimulationData(request);
      appendSimulationLog({level:'START',message:`Simulation 시작 요청 · Mode=${request.vpdlChain?'VPDL':request.mode} · Position=${request.positions.map(p=>p.displayName).join(', ')} · Batch=${request.mode==='blue'?request.blue.printEvery:request.green.printEvery}`});
      state.simulationProgress = { ...state.simulationProgress, running:true, message:'Simulation 시작 요청 중...', error:'' };
      updateSimulationStatusDom();
      const data = await requestSimulationStart(request, String(state.simulationProgress?.simulationRunId || ''));
      if (!data.ok) throw new Error(data.error || 'Simulation 시작 실패');
      state.simulationProgress = { ...state.simulationProgress, ...(data.state || {}), running:data.state?.running !== false };
      state.simulationLiveRunId = String(data.state?.simulationRunId || '');
      if (state.simulationLiveRunId) {
        Object.values(state.resultInputs).forEach(input => { input.rows = []; });
        state.simulationLiveRows = 0;
        state.simulationDbLiveAfterImageId = 0;
        state.simulationDbLiveEnabled = true;
        rebuildModel(false);
        syncSimulationLiveResults(data.state);
      }
      updateSimulationStatusDom();
    } catch (error) {
      if (error.code === 'SIMULATION_START_UNCONFIRMED') {
        state.simulationProgress = { ...state.simulationProgress, running:true, message:error.message, error:'' };
        updateSimulationStatusDom();
        showToast(error.message);
        return;
      }
      state.simulationLiveActive = false;
      state.simulationProgress = { ...state.simulationProgress, running:false, message:'Simulation 시작 실패', error:error.message || String(error) };
      updateSimulationStatusDom();
      showToast(error.message, true);
    } finally {
      state.simulationStartPending = false;
      updateSimulationStatusDom();
    }
  }

  async function stopSimulation() {
    try { await agentFetch('/api/simulation/stop', { method:'POST', body:{}, timeout:5000 }); }
    catch (error) { showToast(`중지 실패: ${error.message}`, true); }
  }

  function updateGlobalSimulationProgress() {
    const element = $('#vq43-global-sim-progress');
    if (!element) return;
    const s = state.simulationProgress || {};
    const live = $('#vq-rl-live');
    const sdk = $('#vq-rl-sdk');
    if (sdk && sdk.dataset.instance !== String(state.simulationAgent.instanceId)) {
      sdk.dataset.instance = String(state.simulationAgent.instanceId);
      sdk.innerHTML = runtimeSdkHtml(state.simulationAgent);
    }
    if (live) live.textContent = runtimeMonitorText(s, state.simulationAgent);
    const total = Number(s.total || 0), processed = Number(s.processed || 0);
    const rate = total > 0 ? Math.min(100, Math.max(0, processed * 100 / total)) : 0;
    const active = Boolean(s.running);
    element.hidden = !active;
    element.classList.toggle('show', active);
    if (!active) return;
    const current = $('#vq43-global-sim-current'); if (current) current.textContent = s.current || s.message || '검사 중';
    const count = $('#vq43-global-sim-count'); if (count) count.textContent = `${numberText(processed)} / ${numberText(total)}`;
    const percent = $('#vq43-global-sim-percent'); if (percent) percent.textContent = `${rate.toFixed(2)}%`;
    const bar = $('#vq43-global-sim-bar'); if (bar) bar.style.width = `${rate}%`;
  }

  function updateSimulationStatusDom() {
    updateGlobalSimulationProgress();
    if (state.page !== 'simulation') return;
    const s = state.simulationProgress || {};
    const total = Number(s.total || 0), processed = Number(s.processed || 0);
    const rate = total > 0 ? Math.min(100, Math.max(0, processed * 100 / total)) : 0;
    const count = $('#vq43-sim-progress-count'); if (count) count.textContent = `${numberText(processed)} / ${numberText(total)}`;
    const pct = $('#vq43-sim-progress-pct'); if (pct) pct.textContent = `${rate.toFixed(2)}%`;
    const bar = $('#vq43-sim-progress-bar'); if (bar) bar.style.width = `${rate}%`;
    const ok = $('#vq43-sim-ok'); if (ok) ok.textContent = numberText(s.ok || 0);
    const ng = $('#vq43-sim-ng'); if (ng) ng.textContent = numberText(s.ng || 0);
    const cur = $('#vq43-sim-current'); if (cur) cur.textContent = s.current || '-';
    const live = $('#vq43-sim-live-count'); if (live) live.textContent = numberText(state.simulationLiveRows || 0);
    const log = $('#vq43-sim-log'); if (log) log.innerHTML = `<span>${s.error ? '[ERROR]' : s.running ? '[RUN]' : '[READY]'}</span> ${escapeHtml(s.message || 'Ready')}`;
    const elapsed=$('#vq43-sim-elapsed'); if(elapsed) elapsed.textContent=formatDuration(s.elapsedSeconds);
    const eta=$('#vq43-sim-eta'); if(eta) eta.textContent=formatDuration(s.etaSeconds);
    const speed=$('#vq43-sim-speed'); if(speed) speed.textContent=`${Number(s.imagesPerSecond||0).toFixed(2)} img/s`;
    const batch=$('#vq43-sim-batch'); if(batch) batch.textContent=numberText(s.batchSize || (state.simulationMode==='blue'?ensureSimulationForm().blue.printEvery:ensureSimulationForm().green.printEvery));
    const start = $('#vq43-sim-start'); if (start) start.disabled = !!s.running || state.simulationAgent.status !== 'connected';
    const stop = $('#vq43-sim-stop'); if (stop) stop.disabled = !s.running;
    applySimulationLockDom();
  }

  function simulationModeLabel(mode) {
    if (mode === 'vpdl') return 'VPDL';
    if (mode === 'neurocle') return '뉴로클 시뮬레이션';
    if (mode === 'green') return 'Green Simulation';
    if (mode === 'blue') return 'Blue Crop';
    return 'Integrated Simulation';
  }

  function workspaceInfoFor(positionKey, kind) {
    const p = ensureSimulationForm().positions?.[positionKey];
    return p ? (kind === 'green' ? p.greenWorkspaceInfo : p.blueWorkspaceInfo) : null;
  }

  function normalizeStoredWorkspaceInfo(info) {
    if (!info || typeof info !== 'object') return null;
    const error = String(info.error || '');
    if (!info.ok && /(signal is aborted without reason|aborterror|request_timeout|요청 제한 시간 초과)/i.test(error)) return null;
    return info;
  }

  function workspaceStatusKey(positionKey, kind) {
    return `${positionKey}:${kind}`;
  }

  function workspacePathFor(positionKey, kind) {
    const p = ensureSimulationForm().positions?.[positionKey];
    return p ? String(kind === 'green' ? p.greenWorkspacePath || '' : p.blueWorkspacePath || '') : '';
  }

  function workspacePathMatches(left, right) {
    return String(left || '').replace(/\//g, '\\').toLowerCase() === String(right || '').replace(/\//g, '\\').toLowerCase();
  }

  function workspaceInspectStatusFor(positionKey, kind, path = workspacePathFor(positionKey, kind)) {
    const status = workspaceInspectStatus.get(workspaceStatusKey(positionKey, kind)) || null;
    return status && workspacePathMatches(status.path, path) ? status : null;
  }

  function setWorkspaceInspectStatus(positionKey, kind, path, phase, message = '', refresh = true) {
    workspaceInspectStatus.set(workspaceStatusKey(positionKey, kind), {
      phase, path:String(path || ''), message:String(message || ''), updatedAt:Date.now()
    });
    if (refresh && state.page === 'simulation') refreshWorkspaceInspectionUi(positionKey, kind);
  }

  function clearWorkspaceInspectStatus(positionKey, kind, refresh = false) {
    workspaceInspectStatus.delete(workspaceStatusKey(positionKey, kind));
    if (refresh && state.page === 'simulation') refreshWorkspaceInspectionUi(positionKey, kind);
  }

  function workspaceLoadingPresentation(status) {
    if (!status) return null;
    if (status.phase === 'picking') return { cls:'loading', title:'파일 선택 중', badge:'FILE PICKER', detail:status.message || 'Workspace 선택 창을 확인하세요.' };
    if (status.phase === 'queued') return { cls:'loading', title:'읽기 대기 중', badge:'QUEUED', detail:status.message || '앞선 Workspace 작업이 끝나면 자동으로 읽습니다.' };
    if (status.phase === 'reading') return { cls:'loading', title:'구조 읽는 중', badge:'READING', detail:status.message || 'Agent가 VPDL Runtime으로 Workspace 구조를 읽고 있습니다.' };
    return null;
  }

  function requiredSimulationWorkspaceTargets(mode = state.simulationMode || 'integrated', form = ensureSimulationForm()) {
    const kinds = mode === 'green' || mode === 'vpdl' ? ['green'] : mode === 'blue' ? ['blue'] : ['green','blue'];
    return simulationActivePositions(mode, form).flatMap((positionKey) => kinds.map((kind) => {
      const position = form.positions?.[positionKey] || {};
      return {
        positionKey,
        displayName:position.displayName || positionDefByKey(positionKey)?.name || positionKey,
        kind,
        path:String(kind === 'green' ? position.greenWorkspacePath || '' : position.blueWorkspacePath || ''),
        info:kind === 'green' ? position.greenWorkspaceInfo : position.blueWorkspaceInfo
      };
    }));
  }

  function updateRuntimeLoadButtonDom() {
    const button = $('#vq43-runtime-file-load');
    if (!button) return;
    const progress = state.simulationWorkspaceLoadProgress || {completed:0,total:0};
    button.textContent = state.simulationWorkspaceLoading
      ? `Runtime 로드 중 ${progress.completed}/${progress.total}`
      : 'Runtime File Load';
    button.disabled = state.simulationWorkspaceLoading || !!state.simulationProgress?.running || state.simulationAgent.status !== 'connected' || state.simulationAgent.vpdlAvailable === false;
  }

  async function loadSelectedRuntimeFiles() {
    if(state.simulationMode==='neurocle')return showToast('뉴로클 API 문서와 SDK 연동을 먼저 확인하세요.',true);
    if (state.simulationAgent.status !== 'connected') { showToast('먼저 Local Agent를 실행하세요.', true); return; }
    if (state.simulationAgent.vpdlAvailable === false) { showToast('VPDL이 설치되어 있지 않아 Runtime File Load를 사용할 수 없습니다.', true); return; }
    if (state.simulationWorkspaceLoading || state.simulationProgress?.running) return;
    flushSimulationControls();
    const form = ensureSimulationForm();
    const targets = requiredSimulationWorkspaceTargets(state.simulationMode, form);
    if (!targets.length) { showToast('사용할 Position을 1개 이상 체크하세요.', true); return; }
    const missing = targets.filter((target) => !target.path);
    if (missing.length) {
      showToast(`Workspace 경로를 먼저 선택하세요: ${missing.map((target) => `${target.displayName} ${target.kind.toUpperCase()}`).join(', ')}`, true);
      return;
    }

    state.simulationWorkspaceLoading = true;
    state.simulationWorkspaceLoadProgress = { completed:0, total:targets.length };
    targets.forEach((target) => {
      const current = ensureSimulationForm().positions?.[target.positionKey];
      if (!current) return;
      if (target.kind === 'green') current.greenWorkspaceInfo = null;
      else current.blueWorkspaceInfo = null;
      clearWorkspaceInspectStatus(target.positionKey, target.kind, false);
      setWorkspaceInspectStatus(target.positionKey, target.kind, target.path, 'reading', 'VPDL Runtime 객체를 메모리에 선로딩 중', false);
    });
    persistSimulationForm();
    renderSimulationPreserveScroll();
    appendSimulationLog({level:'INFO', message:`Runtime File Load 시작 · ${targets.length}개 Workspace 실제 Runtime 선로딩`});

    try {
      const request = buildSimulationRequest();
      if (request.vpdlChain) {
        const caps = await agentFetch('/api/status', {timeout:5000});
        if (caps.vpdlChainVersion !== 1) throw Error('VPDL 체인을 지원하는 Local Agent로 업데이트하세요.');
      }
      const runtimeSignature = simulationRuntimeSignature(request);
      const data = await agentFetch('/api/runtime/preload', {
        method:'POST', body:request, timeout:RUNTIME_PRELOAD_TIMEOUT_MS,
        timeoutMessage:'Runtime File Load 응답 제한 시간 초과 (15분)'
      });
      if (!data?.ok) throw new Error(data?.error || 'Runtime File Load 실패');
      const items = Array.isArray(data.items) ? data.items : [];
      items.forEach((item) => {
        const current = ensureSimulationForm().positions?.[item.positionKey];
        const info = item.info;
        if (!current || !info?.ok) return;
        if (item.kind === 'green') {
          current.greenWorkspaceInfo = info;
          current.greenStreamName = preferredWorkspaceStream(info, 'Green', current.greenStreamName);
        } else {
          current.blueWorkspaceInfo = info;
          current.blueStreamName = preferredWorkspaceStream(info, 'Blue', current.blueStreamName);
          const blueTools = workspaceTools(info, current.blueStreamName, 'Blue');
          if (!blueTools.some(tool => tool.name === current.blueToolName)) current.blueToolName = blueTools.find(tool => tool.name === 'Locate')?.name || blueTools[0]?.name || current.blueToolName || 'Locate';
        }
        setWorkspaceInspectStatus(item.positionKey, item.kind, info.path, 'success', '', false);
      });
      const addedTools = state.simulationMode === 'vpdl' ? [] : syncDetectedGreenTools(ensureSimulationForm());
      syncSimulationFallbackRows(false, ensureSimulationForm());
      state.simulationWorkspaceLoadProgress = { completed:items.length, total:targets.length };
      state.simulationRuntimeToken = String(data.token || '');
      state.simulationRuntimeSignature = String(data.signature || runtimeSignature);
      state.simulationRuntimeAgentInstance = String(state.simulationAgent.instanceId || '');
      state.simulationAgent.runtimePreloaded = true;
      state.simulationAgent.runtimePreloadMode = String(data.mode || state.simulationMode || '');
      state.simulationAgent.runtimePreloadToken = state.simulationRuntimeToken;
      state.simulationAgent.runtimePreloadSignature = state.simulationRuntimeSignature;
      state.simulationAgent.runtimePreloadControlSignature = String(data.controlSignature || simulationRuntimeControlSignature(request));
      state.simulationAgent.runtimePreloadGreenWorkspaceSignature = String(data.greenWorkspaceSignature || simulationGreenWorkspaceSignature(request));
      state.simulationAgent.positionGpuAssignments = data.positionGpuAssignments || {};
      state.simulationAgent.installedVpdl = data.installedVpdlVersion || data.vpdlVersion || state.simulationAgent.installedVpdl || '-';
      state.simulationAgent.vpdl = data.vpdlVersion || state.simulationAgent.installedVpdl;
      persistSimulationForm();
      if (state.page === 'simulation') renderSimulationPreserveScroll();
      const elapsed = Number(data.elapsedMs || 0) / 1000;
      appendSimulationLog({level:'INFO', message:`Runtime File Load 완료 · ${items.length}개 Workspace가 실제 Simulation Runtime으로 준비됨 · ${elapsed.toFixed(1)}초`});
      const assignments = Object.entries(data.positionGpuAssignments || {}).map(([position,gpu]) => `${position}=GPU ${gpu}`).join(' · ');
      if (assignments) appendSimulationLog({level:'INFO', message:`Position Worker GPU 배분 · ${assignments.replaceAll('GPU CPU','CPU')}`});
      if (addedTools.length) appendSimulationLog({level:'INFO', message:`Runtime Tool 자동 반영 · ${addedTools.join(', ')}`});
      showToast(request.mode === 'green' && request.green.originalProcess
        ? '구성 확인 완료. 검사 시작 시 독립 Green 프로세스에서 원본 방식으로 다시 로드합니다.'
        : request.mode === 'green' && request.green.freshRuntime
        ? 'Runtime 확인 완료. 새 Runtime 진단 옵션에 따라 검사 시작 시 다시 로드합니다.'
        : 'Runtime 사전 로드가 완료되었습니다. Simulation Start는 Workspace를 다시 열지 않습니다.');
    } catch (error) {
      clearSimulationRuntimeReadiness();
      state.simulationAgent.runtimePreloaded = false;
      state.simulationAgent.vpdl = '미로드';
      targets.forEach((target) => {
        const current = ensureSimulationForm().positions?.[target.positionKey];
        if (!current) return;
        const info = { ok:false, path:target.path, workspaceName:target.path.split(/[\\/]/).pop() || target.path, error:error.message || String(error), streams:[] };
        if (target.kind === 'green') current.greenWorkspaceInfo = info; else current.blueWorkspaceInfo = info;
        setWorkspaceInspectStatus(target.positionKey, target.kind, target.path, 'error', info.error, false);
      });
      persistSimulationForm();
      appendSimulationLog({level:'ERROR', message:`Runtime File Load 실패 · ${error.message || error}`});
      if (state.page === 'simulation') renderSimulationPreserveScroll();
      showToast(`Runtime File Load 실패: ${error.message || error}`, true);
    } finally {
      state.simulationWorkspaceLoading = false;
      if (state.page === 'simulation') renderSimulationPreserveScroll();
      updateRuntimeLoadButtonDom();
      applySimulationLockDom();
    }
  }

  function workspaceStreams(info) {
    return Array.isArray(info?.streams) ? info.streams : [];
  }

  function workspaceTools(info, streamName = '', typePrefix = '') {
    const streams = workspaceStreams(info);
    const selected = streamName ? streams.filter(s => String(s.name) === String(streamName)) : streams;
    const tools = selected.flatMap(s => Array.isArray(s.tools) ? s.tools : []);
    return tools.filter(t => !typePrefix || String(t.type || '').toLowerCase().startsWith(typePrefix.toLowerCase()) || (typePrefix === 'Green' && String(t.type || '').toLowerCase().startsWith('red')));
  }

  function workspaceSelectHtml(positionKey, kind, field, value, typePrefix = '') {
    const info = workspaceInfoFor(positionKey, kind);
    const p = ensureSimulationForm().positions[positionKey];
    const isStream = field.toLowerCase().includes('stream');
    let options = [];
    if (isStream) options = workspaceStreams(info).map(x => String(x.name || '')).filter(Boolean);
    else {
      const streamField = kind === 'green' ? 'greenStreamName' : 'blueStreamName';
      options = workspaceTools(info, p?.[streamField] || '', typePrefix).map(x => String(x.name || '')).filter(Boolean);
    }
    if (value && !options.includes(value)) options.unshift(value);
    if (!options.length) options = [value || (isStream ? '기본값' : typePrefix === 'Blue' ? 'Locate' : '')].filter(Boolean);
    const label = isStream ? 'Stream' : (typePrefix === 'Blue' ? 'Blue Tool' : 'Tool');
    return `<label class="vq43-sim-compact-field" data-vq-workspace-select="${escapeHtml(`${positionKey}:${kind}:${field}`)}"><span>${label}</span><select data-sim-scope="position" data-sim-field="${field}" data-sim-key="${positionKey}">${options.map(x=>`<option value="${escapeHtml(x)}" ${x===value?'selected':''}>${escapeHtml(x)}</option>`).join('')}</select></label>`;
  }

  function workspaceInfoSummary(positionKey, kind) {
    const info = workspaceInfoFor(positionKey, kind);
    const marker = ` data-vq-workspace-summary="${escapeHtml(`${positionKey}:${kind}`)}"`;
    const loading = workspaceLoadingPresentation(workspaceInspectStatusFor(positionKey, kind));
    if (loading) return `<div class="vq43-workspace-inspect ${loading.cls}"${marker}><em>${kind.toUpperCase()}</em><span><b>${escapeHtml(loading.title)}</b><small>${escapeHtml(loading.detail)}</small></span></div>`;
    if (!info) return `<div class="vq43-workspace-inspect pending"${marker}><em>${kind.toUpperCase()}</em><span><b>로드 대기</b><small>경로 선택 후 Runtime File Load를 누르세요.</small></span></div>`;
    if (!info.ok) return `<div class="vq43-workspace-inspect error"${marker}><em>${kind.toUpperCase()}</em><span><b>구조 읽기 실패</b><small>${escapeHtml(info.error || '알 수 없는 오류')}</small></span></div>`;
    const p = ensureSimulationForm().positions[positionKey];
    const streamName = kind === 'green' ? p.greenStreamName : p.blueStreamName;
    const streams=workspaceStreams(info);
    const stream = streams.find(x => x.name === streamName) || streams[0];
    if (!stream) return `<div class="vq43-workspace-inspect error"${marker}><em>${kind.toUpperCase()}</em><span><b>Stream 없음</b><small>${escapeHtml(info.workspaceName || '')}</small></span></div>`;
    const chips = (stream.tools || []).map(t => {
      const details = [];
      if (Array.isArray(t.tags) && t.tags.length) details.push(`Tags: ${t.tags.join(', ')}`);
      if (Array.isArray(t.classes) && t.classes.length) details.push(`Classes: ${t.classes.join(', ')}`);
      if (Array.isArray(t.features) && t.features.length) details.push(`Features: ${t.features.join(', ')}`);
      return `<span><b>${escapeHtml(t.type || 'Tool')}</b> ${escapeHtml(t.name || '')}${details.length ? `<small>${escapeHtml(details.join(' · '))}</small>` : ''}</span>`;
    }).join('');
    return `<div class="vq43-workspace-inspect ok"${marker}><em>${escapeHtml(stream.name || '')}</em>${chips || '<span><b>Tool 없음</b></span>'}</div>`;
  }

  function preferredWorkspaceStream(info, typePrefix, current) {
    const streams = workspaceStreams(info);
    if (!streams.length) return current || '기본값';
    if (current && streams.some(x => x.name === current)) return current;
    const typed = streams.find(s => workspaceTools({streams:[s]}, '', typePrefix).length);
    return typed?.name || streams.find(s => s.name === '기본값')?.name || streams[0].name;
  }

  function elementByDataValue(attribute, value, root = document) {
    return $$(`[${attribute}]`, root).find((element) => element.getAttribute(attribute) === value) || null;
  }

  function refreshWorkspaceInspectionUi(positionKey, kind) {
    if (state.page !== 'simulation') return;
    const view = captureSimulationViewport();
    const oldPanel = $('.vq43-workspace-panel');
    if (oldPanel) {
      const holder = document.createElement('div'); holder.innerHTML = simulationWorkspaceInspectorPanel();
      oldPanel.replaceWith(holder.firstElementChild);
    }
    const summaryKey = `${positionKey}:${kind}`;
    const oldSummary = elementByDataValue('data-vq-workspace-summary', summaryKey, $('#vq43-page'));
    if (oldSummary) {
      const holder = document.createElement('div');
      holder.innerHTML = workspaceInfoSummary(positionKey, kind);
      oldSummary.replaceWith(holder.firstElementChild);
    }
    const form = ensureSimulationForm();
    const p = form.positions?.[positionKey];
    const selectFields = kind === 'green'
      ? [['greenStreamName', p?.greenStreamName || '기본값', 'Green']]
      : [['blueStreamName', p?.blueStreamName || '기본값', 'Blue'], ['blueToolName', p?.blueToolName || 'Locate', 'Blue']];
    selectFields.forEach(([field,value,typePrefix]) => {
      const selectKey = `${positionKey}:${kind}:${field}`;
      const oldField = elementByDataValue('data-vq-workspace-select', selectKey, $('#vq43-page'));
      if (!oldField) return;
      const holder = document.createElement('div');
      holder.innerHTML = workspaceSelectHtml(positionKey, kind, field, value, typePrefix);
      oldField.replaceWith(holder.firstElementChild);
    });
    const workspaceField = kind === 'green' ? 'greenWorkspacePath' : 'blueWorkspacePath';
    const pathInput = $(`input[data-sim-scope="position"][data-sim-key="${CSS.escape(positionKey)}"][data-sim-field="${workspaceField}"]`, $('#vq43-page'));
    const pathButton = pathInput?.parentElement?.querySelector('button[data-vq-action="simulation-browse"]');
    if (pathInput && pathButton) {
      const status = workspaceInspectStatusFor(positionKey, kind, pathInput.value);
      const busy = !!status && ['picking','queued','reading'].includes(status.phase);
      pathButton.dataset.vqWorkspaceBusy = busy ? '1' : '0';
      pathButton.setAttribute('aria-busy', busy ? 'true' : 'false');
      pathButton.textContent = status?.phase === 'picking' ? '선택 중' : status?.phase === 'queued' ? '대기 중' : status?.phase === 'reading' ? '읽는 중' : pathInput.value ? '변경' : '선택';
    }
    bindPageControls();
    restoreSimulationViewport(view);
    refreshAllToolNameValidation();
  }

  function workspaceInspectRequestKey(path, opt) {
    return `${String(path || '').replace(/\//g,'\\').toLowerCase()}|${opt.useGpu?'gpu':'cpu'}|${String(opt.gpuDevices || '0')}`;
  }

  function requestWorkspaceInspection(path, opt, onPhase = () => {}) {
    const requestKey = workspaceInspectRequestKey(path, opt);
    const cached = workspaceInspectCache.get(requestKey);
    if (cached && Date.now() - cached.time < WORKSPACE_INSPECT_CACHE_MS) {
      onPhase('cached');
      return Promise.resolve(cached.data);
    }
    if (cached) workspaceInspectCache.delete(requestKey);
    const existing = workspaceInspectInflight.get(requestKey);
    if (existing) {
      existing.listeners.add(onPhase);
      onPhase(existing.phase);
      return existing.promise;
    }

    const record = { phase:'queued', listeners:new Set([onPhase]), promise:null };
    const notify = (phase) => {
      record.phase = phase;
      record.listeners.forEach((listener) => { try { listener(phase); } catch (_) { } });
    };
    onPhase('queued');
    const started = workspaceInspectQueueTail.catch(() => undefined).then(() => {
      notify('reading');
      return agentFetch('/api/workspace/inspect', {
        method:'POST',
        body:{ path, useGpu:!!opt.useGpu, gpuDevices:String(opt.gpuDevices || '0') },
        timeout:WORKSPACE_INSPECT_TIMEOUT_MS,
        timeoutMessage:'Workspace 구조 읽기 제한 시간 초과 (180초)'
      });
    });
    const request = started.then((data) => {
      if (data?.ok) workspaceInspectCache.set(requestKey, { data, time:Date.now() });
      return data;
    }).finally(() => {
      if (workspaceInspectInflight.get(requestKey) === record) workspaceInspectInflight.delete(requestKey);
    });
    record.promise = request;
    workspaceInspectInflight.set(requestKey, record);
    workspaceInspectQueueTail = request.catch(() => undefined);
    return request;
  }

  async function inspectSimulationWorkspace(positionKey, kind, path, preserveScroll = true) {
    const form = ensureSimulationForm();
    if (!form.positions?.[positionKey] || !path || state.simulationAgent.status !== 'connected') return;
    const opt = kind === 'blue' ? form.blue : form.green;
    const targetKey = workspaceStatusKey(positionKey, kind);
    const generation = (workspaceInspectGeneration.get(targetKey) || 0) + 1;
    workspaceInspectGeneration.set(targetKey, generation);
    const isCurrent = () => workspaceInspectGeneration.get(targetKey) === generation
      && workspacePathMatches(workspacePathFor(positionKey, kind), path);
    const onPhase = (phase) => {
      if (!isCurrent()) return;
      if (phase === 'queued') setWorkspaceInspectStatus(positionKey, kind, path, 'queued', 'Agent 순차 처리 대기 중');
      else if (phase === 'reading' || phase === 'cached') setWorkspaceInspectStatus(positionKey, kind, path, 'reading', phase === 'cached' ? '최근 읽은 구조를 불러오는 중' : 'VPDL Runtime 구조 분석 중');
    };

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const data = await requestWorkspaceInspection(path, opt, onPhase);
        if (!isCurrent()) return;
        if (!data?.ok) throw Object.assign(new Error(data?.error || 'Workspace 구조 확인 실패'), { workspaceData:data });
        const currentForm = ensureSimulationForm();
        const currentPosition = currentForm.positions?.[positionKey];
        if (!currentPosition) return;
        if (kind === 'green') {
          currentPosition.greenWorkspaceInfo = data;
          currentPosition.greenStreamName = preferredWorkspaceStream(data, 'Green', currentPosition.greenStreamName);
        } else {
          currentPosition.blueWorkspaceInfo = data;
          currentPosition.blueStreamName = preferredWorkspaceStream(data, 'Blue', currentPosition.blueStreamName);
          const blueTools = workspaceTools(data, currentPosition.blueStreamName, 'Blue');
          if (!blueTools.some(x => x.name === currentPosition.blueToolName)) currentPosition.blueToolName = blueTools.find(x => x.name === 'Locate')?.name || blueTools[0]?.name || currentPosition.blueToolName || 'Locate';
          syncSimulationFallbackRows(false, currentForm);
        }
        const addedTools = kind === 'green' ? syncDetectedGreenTools(currentForm) : [];
        setWorkspaceInspectStatus(positionKey, kind, path, 'success', '', false);
        persistSimulationForm();
        appendSimulationLog({ level:'INFO', message:`Workspace 화면 반영 완료: ${data.workspaceName || path} · Method=${data.loadMethod || data.method || 'Agent'} · Stream ${data.streamCount ?? workspaceStreams(data).length} · Tool ${data.toolCount ?? 0}` });
        if (state.page === 'simulation') {
          if (addedTools.length) renderSimulationPreserveScroll();
          else refreshWorkspaceInspectionUi(positionKey, kind);
        }
        return data;
      } catch (error) {
        if (!isCurrent()) return;
        if (error?.code === 'REQUEST_TIMEOUT' && attempt === 0) {
          setWorkspaceInspectStatus(positionKey, kind, path, 'queued', 'Agent 완료 확인을 한 번 더 시도합니다.');
          appendSimulationLog({ level:'WARN', message:`Workspace 응답 확인 재시도: ${path.split(/[\\/]/).pop() || path} · Agent 작업은 계속 진행 중` });
          continue;
        }
        const failInfo = { ok:false, path, error:error.message || String(error), streams:[], workspaceName:path.split(/[\\/]/).pop() || path };
        const currentPosition = ensureSimulationForm().positions?.[positionKey];
        if (currentPosition) {
          if (kind === 'green') currentPosition.greenWorkspaceInfo = failInfo;
          else currentPosition.blueWorkspaceInfo = failInfo;
        }
        setWorkspaceInspectStatus(positionKey, kind, path, 'error', failInfo.error, false);
        persistSimulationForm();
        appendSimulationLog({ level:'ERROR', message:`Workspace 구조 읽기 실패: ${failInfo.workspaceName} · ${failInfo.error}` });
        const noticeKey = `${workspaceInspectRequestKey(path, opt)}|${failInfo.error}`;
        const now = Date.now();
        if (!inspectSimulationWorkspace.lastNotice || inspectSimulationWorkspace.lastNotice.key !== noticeKey || now - inspectSimulationWorkspace.lastNotice.time > 2000) {
          inspectSimulationWorkspace.lastNotice = { key:noticeKey, time:now };
          showToast(`Workspace 구조 읽기 실패: ${failInfo.error}`, true);
        }
        if (state.page === 'simulation') refreshWorkspaceInspectionUi(positionKey, kind);
        return null;
      }
    }
    return null;
  }

  function simulationWorkspaceInspectorPanel() {
    const form = ensureSimulationForm();
    const revealStructure = !!state.simulationWorkspaceLoading ||
      (!!state.simulationRuntimeToken && (!!state.simulationAgent.runtimePreloaded || !!state.simulationProgress?.running));
    const progress = state.simulationWorkspaceLoadProgress || {completed:0,total:0};
    const buttonText = state.simulationWorkspaceLoading ? `Runtime 로드 중 ${progress.completed}/${progress.total}` : 'Runtime File Load';
    const loadButton = `<button id="vq43-runtime-file-load" class="vq43-btn vq43-btn-blue" data-vq-action="simulation-runtime-load" ${state.simulationWorkspaceLoading || state.simulationAgent.status !== 'connected' || state.simulationAgent.vpdlAvailable === false ? 'disabled' : ''}>${buttonText}</button>`;
    if (state.simulationMode === 'vpdl') {
      const p = form.positions[simulationActivePositions('vpdl',form)[0]];
      const info = p?.greenWorkspaceInfo;
      const stream = workspaceStreams(info).find(t => t.name === p?.greenStreamName);
      const ready = revealStructure && info?.ok && stream && !state.simulationWorkspaceLoading;
      const hint = state.simulationWorkspaceLoading ? '체인을 읽는 중…' : info?.error || 'Runtime File Load 후 연결 구조와 선택 가능한 API가 표시됩니다.';
      return `<section class="vq43-sim-panel vq43-workspace-panel vq-vpdl"><div class="vq43-sim-panel-head"><div><strong>VPDL 체인 · 결과 API</strong><span>${escapeHtml(p?.displayName || '')} / ${escapeHtml(p?.greenStreamName || '')}</span></div>${loadButton}</div>
        ${ready ? runtimeDesigner({path:p.greenWorkspacePath,info,vpdlChain:true},stream) : '<p>'+escapeHtml(hint)+'</p>'}</section>`;
    }
    if (!revealStructure) {
      return `<section class="vq43-sim-panel vq43-workspace-panel collapsed"><div class="vq43-sim-panel-head"><div><strong>Workspace Runtime Structure</strong><span>Runtime File Load 완료 후 Position별 구조를 표시합니다.</span></div>${loadButton}</div></section>`;
    }
    const cards = simulationPositionDefs().map(({key,label}) => {
      const position = form.positions[key];
      if (!position) return '';
      const kinds = [
        {kind:'green', title:'Green', info:position.greenWorkspaceInfo, path:position.greenWorkspacePath},
        {kind:'blue', title:'Blue', info:position.blueWorkspaceInfo, path:position.blueWorkspacePath}
      ].filter((item) => item.path || item.info || workspaceInspectStatusFor(key,item.kind,item.path));
      if (!kinds.length) return '';

      const sections = kinds.map((item) => {
        const loadState = workspaceInspectStatusFor(key,item.kind,item.path);
        const loading = workspaceLoadingPresentation(loadState);
        const status = loading ? 'loading' : !item.info ? 'pending' : item.info.ok ? 'ok' : 'error';
        const streamHtml = workspaceStreams(item.info).map((stream) => `<div class="vq43-workspace-stream"><strong>${escapeHtml(stream.name || '기본값')}</strong>${(stream.tools || []).map((tool) => {
          const meta=[];
          if (tool.tags?.length) meta.push(`Tags ${tool.tags.join(', ')}`);
          if (tool.classes?.length) meta.push(`Classes ${tool.classes.join(', ')}`);
          if (tool.features?.length) meta.push(`Features ${tool.features.join(', ')}`);
          const typeText = String(tool.type || '').toLowerCase();
          const color = typeText.includes('red') ? 'red' : typeText.includes('blue') ? 'blue' : typeText.includes('green') ? 'green' : item.kind;
          return `<span class="vq43-workspace-tool ${color}"><b>${escapeHtml(tool.type || 'Tool')}</b> ${escapeHtml(tool.name || '')}<small>${escapeHtml(meta.join(' · ') || '-')}</small></span>`;
        }).join('') || '<em>Tool 없음</em>'}${state.simulationMode==='green'?'':runtimeDesigner(item,stream)}</div>`).join('');
        const badge = loading?.badge || (status === 'ok' ? 'READ OK' : status === 'error' ? 'READ ERROR' : 'LOAD WAIT');
        const content = loading
          ? `<p>${escapeHtml(loading.detail)}</p>`
          : status === 'error'
            ? `<p>${escapeHtml(item.info?.error || '구조 읽기 실패')}</p>`
            : streamHtml || '<p>Runtime File Load를 누르면 Stream / Tool / Tag / Class / Feature를 표시합니다.</p>';
        return { status, html:`<section class="vq43-workspace-kind-card ${status}"><header><div><b>${item.title}</b><small title="${escapeHtml(item.path || '')}">${escapeHtml(item.path || 'Workspace 경로 미선택')}</small></div><span>${escapeHtml(badge)}</span></header>${content}</section>` };
      });

      const statuses = sections.map((section) => section.status);
      const status = statuses.includes('error') ? 'error' : statuses.includes('loading') ? 'loading' : statuses.every((value) => value === 'ok') ? 'ok' : 'pending';
      const badge = status === 'error' ? 'READ ERROR' : status === 'loading' ? 'LOADING' : status === 'ok' ? 'READY' : 'LOAD WAIT';
      return `<article class="vq43-workspace-position-card ${status}"><header><strong>${escapeHtml(label)}</strong><span>${badge}</span></header><div class="vq43-workspace-kind-grid">${sections.map((section) => section.html).join('')}</div></article>`;
    }).filter(Boolean);
    return `<section class="vq43-sim-panel vq43-workspace-panel"><div class="vq43-sim-panel-head"><div><strong>Workspace Runtime Structure</strong><span>Position별 Green · Blue 구조 · 실제 Simulation Runtime 선로딩</span></div>${loadButton}</div><div class="vq43-workspace-card-grid">${cards.join('') || '<div class="vq43-workspace-empty">Runtime File Load 결과가 없습니다.</div>'}</div></section>`;
  }

  function simPathField(scope, key, field, title, placeholder, kind='file', fileType='workspace', disabled=false) {
    const target = simulationScopeObject(scope, key);
    const multipleImageFolders = kind === 'folder' && isMultiFolderSelectionField(scope, field);
    const imageRoots = multipleImageFolders ? simulationFolderRoots(target, scope, field) : [];
    const value = multipleImageFolders ? imageRoots.join('; ') : target?.[field] || '';
    const workspaceKind = fileType === 'workspace' && scope === 'position' && key ? (field.toLowerCase().startsWith('blue') ? 'blue' : 'green') : '';
    const status = workspaceKind ? workspaceInspectStatusFor(key, workspaceKind, value) : null;
    const busy = !!status && ['picking','queued','reading'].includes(status.phase);
    const buttonText = status?.phase === 'picking' ? '선택 중' : status?.phase === 'queued' ? '대기 중' : status?.phase === 'reading' ? '읽는 중' : value ? '변경' : '선택';
    const displayTitle = multipleImageFolders ? `${title} (다중 선택)` : title;
    const displayPlaceholder = multipleImageFolders ? `${placeholder} — Ctrl/Shift로 여러 폴더 선택` : placeholder;
    return `<div class="vq43-sim-path ${disabled?'disabled':''}"><span>${escapeHtml(displayTitle)}</span><div><input data-sim-scope="${scope}" data-sim-field="${field}" data-vq-base-disabled="${disabled?'1':'0'}" ${key?`data-sim-key="${key}"`:''} value="${escapeHtml(value)}" placeholder="${escapeHtml(displayPlaceholder)}" ${disabled?'disabled':''}><button type="button" data-vq-action="simulation-browse" data-sim-scope="${scope}" data-sim-kind="${kind}" data-sim-file-type="${fileType}" data-sim-multiple="${multipleImageFolders?'1':'0'}" data-sim-field="${field}" data-vq-base-disabled="${disabled?'1':'0'}" ${key?`data-sim-key="${key}"`:''} data-vq-workspace-busy="${busy?'1':'0'}" ${disabled||busy?'disabled':''} aria-busy="${busy?'true':'false'}">${escapeHtml(buttonText)}</button>${multipleImageFolders?`<button type="button" data-vq-action="simulation-browse" data-sim-append="1" data-sim-scope="${scope}" data-sim-kind="folder" data-sim-file-type="folder" data-sim-multiple="1" data-sim-field="${field}" ${key?`data-sim-key="${key}"`:""} data-vq-base-disabled="${disabled?"1":"0"}" title="기존 폴더를 유지하고 다른 경로의 이미지 폴더를 추가합니다. 중복 경로는 한 번만 검사합니다." ${disabled?"disabled":""}>＋ 추가</button>`:""}</div></div>`;
  }

  function simulationPositionRows() {
    const mode = state.simulationMode || 'integrated';
    const form = ensureSimulationForm();
    const active = simulationActivePositions(mode, form);
    if (mode === 'vpdl') {
      const key = active[0], p = form.positions[key];
      if (!p) return '<p>설정에서 Position을 추가하세요.</p>';
      return `<div class="vq-vpdl-paths"><label class="vq43-sim-compact-field"><span>Position</span><select data-vpdl-position>${simulationPositionDefs().map(d=>`<option value="${escapeHtml(d.key)}" ${key===d.key?'selected':''}>${escapeHtml(d.label)}</option>`).join('')}</select></label>
        ${simPathField('position',key,'greenWorkspacePath','Workspace','Runtime Workspace (.vrws)','file','workspace')}
        ${simPathField('position',key,'greenImageRoot','Image Folder','원본 이미지 폴더','folder','folder')}
        ${workspaceSelectHtml(key,'green','greenStreamName',p.greenStreamName)}</div>`;
    }
    const keywordMode = mode === 'green' ? !!form.green.keywordMode : mode === 'integrated' ? !!form.integrated.keywordMode : false;
    return simulationPositionDefs().map(({key,label}) => {
      const p = form.positions[key], enabled = active.includes(key);
      const head = `<div class="vq43-sim-position-ident"><label class="vq43-sim-position-enable"><input type="checkbox" data-sim-active-position="${key}" data-sim-mode="${mode}" ${enabled?'checked':''}><strong>${escapeHtml(label)}</strong></label><button class="vq43-sim-remove-position" data-vq-action="simulation-remove-position" data-sim-key="${key}" title="Position 전체 제거">×</button></div>`;
      if (mode === 'green') {
        return `<div class="vq43-sim-position-row-new">${head}${simPathField('position',key,'greenWorkspacePath','Workspace','Green Runtime Workspace','file','workspace')}${simPathField('position',key,'greenImageRoot','Image Folder','Green 이미지 폴더','folder','folder',keywordMode)}${workspaceSelectHtml(key,'green','greenStreamName',p.greenStreamName,'Green')}${keywordMode?`<label class="vq43-sim-compact-field"><span>Keyword</span><input data-sim-scope="position" data-sim-field="greenKeyword" data-sim-key="${key}" value="${escapeHtml(p.greenKeyword)}"></label>`:''}${workspaceInfoSummary(key,'green')}</div>`;
      }
      if (mode === 'blue') {
        return `<div class="vq43-sim-position-row-new">${head}${simPathField('position',key,'blueWorkspacePath','Workspace','Blue Runtime Workspace','file','workspace')}${simPathField('position',key,'blueImageRoot','Image Folder','Blue 원본 이미지 폴더','folder','folder')}${workspaceSelectHtml(key,'blue','blueStreamName',p.blueStreamName,'Blue')}${workspaceSelectHtml(key,'blue','blueToolName',p.blueToolName,'Blue')}${workspaceInfoSummary(key,'blue')}</div>`;
      }
      return `<div class="vq43-sim-position-row-new integrated">${head}${simPathField('position',key,'greenWorkspacePath','Green Workspace','Green Runtime Workspace','file','workspace')}${simPathField('position',key,'blueWorkspacePath','Blue Workspace','Blue Runtime Workspace','file','workspace')}${simPathField('position',key,'blueImageRoot','Image Folder','Blue Crop와 공유되는 원본 이미지 폴더','folder','folder',keywordMode)}${workspaceSelectHtml(key,'green','greenStreamName',p.greenStreamName,'Green')}${workspaceSelectHtml(key,'blue','blueStreamName',p.blueStreamName,'Blue')}${workspaceSelectHtml(key,'blue','blueToolName',p.blueToolName,'Blue')}${keywordMode?`<label class="vq43-sim-compact-field"><span>Keyword</span><input data-sim-scope="position" data-sim-field="integratedKeyword" data-sim-key="${key}" value="${escapeHtml(p.integratedKeyword)}"></label>`:''}<div class="vq43-workspace-summary-pair">${workspaceInfoSummary(key,'green')}${workspaceInfoSummary(key,'blue')}</div></div>`;
    }).join('');
  }

  function simulationPositionToolbar() {
    return `<div class="vq43-sim-position-toolbar"><div><strong>Position 구성</strong><span>체크박스는 현재 모드의 사용 여부입니다. Position 추가/삭제는 메인·분석·설정에도 공통 반영됩니다.</span></div><div><input id="vq43-sim-new-position-name" placeholder="대표 이름"><input id="vq43-sim-new-position-aliases" placeholder="별칭 (쉼표 구분)" title="대표 이름과 같은 포지션으로 매칭할 별칭입니다."><button class="vq43-btn vq43-btn-blue" data-vq-action="simulation-add-position">+ Position 추가</button></div></div>`;
  }

  function simulationCheck(scope, field, label, tooltip = '') {
    const target = simulationScopeObject(scope, '');
    const help = tooltip || SIMULATION_TOOLTIPS[field] || '';
    const title = help ? ` title="${escapeHtml(help)}"` : '';
    const dataTooltip = help ? ` data-vq-tooltip="${escapeHtml(help)}"` : '';
    return `<label class="vq43-sim-check"${title}${dataTooltip}><input type="checkbox" data-sim-scope="${scope}" data-sim-field="${field}"${title}${dataTooltip} ${target?.[field]?'checked':''}><span>${escapeHtml(label)}</span></label>`;
  }

  function simulationNumber(scope, field, label, min='', max='', step='1') {
    const target = simulationScopeObject(scope,'');
    return `<label class="vq43-sim-option-field"><span>${escapeHtml(label)}</span><input type="number" data-sim-scope="${scope}" data-sim-field="${field}" value="${escapeHtml(target?.[field] ?? '')}" ${min!==''?`min="${min}"`:''} ${max!==''?`max="${max}"`:''} step="${step}"></label>`;
  }

  function simulationText(scope, field, label, placeholder='') {
    const target = simulationScopeObject(scope,'');
    return `<label class="vq43-sim-option-field"><span>${escapeHtml(label)}</span><input data-sim-scope="${scope}" data-sim-field="${field}" value="${escapeHtml(target?.[field] ?? '')}" placeholder="${escapeHtml(placeholder)}"></label>`;
  }

  function positionParallelOptions() {
    const execution = ensureSimulationForm().execution;
    const activeCount = simulationActivePositions().length;
    const detected = Array.isArray(state.simulationAgent?.gpuDeviceIndices) ? state.simulationAgent.gpuDeviceIndices : [];
    const gpuText = detected.length ? detected.join(', ') : 'Agent 연결 후 확인';
    return `<section class="vq43-sim-option-section"><h3>Position 병렬 실행</h3><div class="vq43-sim-option-grid">
      ${simulationCheck('execution','parallelPositions','Position 독립 병렬 실행')}${simulationCheck('execution','autoDistributeGpu','GPU 자동 균등 배분')}
      ${simulationNumber('execution','maxParallelPositions','최대 동시 Position',1,10)}<label class="vq43-sim-option-field"><span>감지 GPU</span><input value="${escapeHtml(gpuText)}" readonly></label>
    </div><p class="vq43-sim-option-note">활성 Position ${numberText(activeCount)}개를 각각 독립 Runtime으로 실행합니다. GPU 1개면 모든 Worker가 GPU 0을 공유하고, 여러 GPU면 0·1·0·1 순서로 균등 배분합니다. Runtime File Load에서 Worker별 Workspace를 한 번만 준비해 Simulation과 AI SUGGEST에서 재사용합니다.</p></section>`;
  }

  function greenFilterOptions(integrated=false) {
    const scope = integrated ? 'integrated' : 'green';
    const obj = simulationScopeObject(scope,'');
    return `<section class="vq43-sim-option-section"><h3>${integrated?'Integrated Filter / Save':'Green Filter'}</h3>
      ${simPathField(scope,'','cellIdCsvPath','Cell ID CSV','비워두면 전체 검사','file','csv')}
      ${simulationCheck(scope,'keywordMode','Keyword 모드')}
      ${simPathField(scope,'','keywordInputRoot','Keyword Input Root','Keyword 모드 공통 이미지 입력 폴더','folder','folder',!obj.keywordMode)}
      ${integrated?`${simulationCheck('integrated','keepCropImages','결과 Crop 이미지 유지 (Viewer용)')}<p class="vq43-sim-option-note">통합 결과의 원본·Heatmap Viewer를 위해 Crop 이미지를 Output 아래에 보존합니다. 해제하면 원본 Viewer는 계속 사용할 수 있지만, Crop 및 Green Heatmap 재생성은 사용할 수 없습니다.</p>`:''}
    </section>`;
  }

  function greenRuntimeOptions(integrated=false) {
    return `<section class="vq43-sim-option-section"><h3>Green Runtime / HeatMap</h3><div class="vq43-sim-option-grid">
      ${simulationCheck('green','useGpu','GPU 사용')}${simulationText('green','gpuDevices','GPU Devices','0')}
      ${simulationNumber('green','jpegQuality','JPEG Quality',1,100)}${simulationNumber('green','printEvery','Progress Update',1,1000000)}
      ${simulationCheck('green','keepSubfolders','하위 폴더 구조 유지')}${!integrated?simulationCheck('green','heatmapImageSave','NG 원본 위 Heatmap Overlay 저장'):''}
      ${!integrated?`${simulationCheck('green','forceJet','Gray HeatMap → Jet 변환')}${simulationNumber('green','heatmapAlpha','HeatMap Alpha %',0,100)}`:''}
      ${!integrated?simulationNumber('green','heatmapAlphaCut','Alpha Cut',0,255):''}
    </div>${!integrated?'<p class="vq43-sim-option-note">Runtime File Load에서 준비한 Workspace와 Runtime을 Simulation 및 AI SUGGEST가 재사용합니다. 원본 Workspace 파일은 변경하지 않습니다.</p>':''}<p class="vq43-sim-option-note">Progress Update 수만큼 상세 결과를 Agent가 메모리에 모아서 Web 분석 모델로 한 번에 전송합니다.</p></section>`;
  }



  function detectedGreenToolNames() {
    const form = ensureSimulationForm();
    return [...new Set(Object.values(form.positions || {}).flatMap(p =>
      workspaceTools(p.greenWorkspaceInfo, p.greenStreamName || '', 'Green').map(x => String(x.name || '').trim())
    ).filter(Boolean))];
  }

  function syncDetectedGreenTools(form = ensureSimulationForm()) {
    const tools = Array.isArray(form?.green?.tools) ? form.green.tools : [];
    const existing = new Set(tools.map(tool => String(tool?.toolName || '').trim().toLowerCase()).filter(Boolean));
    const discovered = [...new Set(Object.values(form?.positions || {}).flatMap(position =>
      workspaceTools(position.greenWorkspaceInfo, position.greenStreamName || '', 'Green')
        .filter(tool => !String(tool.path || '').includes('/'))
        .map(tool => String(tool.name || '').trim())
    ).filter(Boolean))];
    const judgementNames = (form?.green?.judgements || []).map(item => String(item?.name || '').trim()).filter(Boolean);
    const defaultJudgement = judgementNames.find(name => name.toLowerCase() === 'scrap') || judgementNames.find(name => name.toUpperCase() !== 'ERROR') || 'Scrap';
    const added = [];
    discovered.forEach((toolName) => {
      const key = toolName.toLowerCase();
      if (existing.has(key)) return;
      tools.push({ toolName, threshold:0.5, judgement:defaultJudgement, selected:false });
      existing.add(key);
      added.push(toolName);
    });
    return added;
  }

  function hasSuccessfulGreenInspection() {
    const form = ensureSimulationForm();
    return Object.values(form.positions || {}).some(p => p.greenWorkspaceInfo?.ok && workspaceStreams(p.greenWorkspaceInfo).length);
  }

  function toolRuntimeState(toolName) {
    const name=String(toolName||'').trim();
    if (!name) return {cls:'unknown', label:'미입력'};
    if (!hasSuccessfulGreenInspection()) return {cls:'unknown', label:'미확인'};
    const found=detectedGreenToolNames().some(x=>x.toLowerCase()===name.toLowerCase());
    return found ? {cls:'found',label:'확인'} : {cls:'missing',label:'없음'};
  }

  function updateToolNameValidation(input) {
    if (!input) return;
    const stateInfo=toolRuntimeState(input.value);
    input.classList.remove('tool-found','tool-missing','tool-unknown');
    input.classList.add(`tool-${stateInfo.cls}`);
    const badge=input.parentElement?.querySelector('.vq43-tool-runtime-badge');
    if (badge) { badge.className=`vq43-tool-runtime-badge ${stateInfo.cls}`; badge.textContent=stateInfo.label; }
  }

  function refreshAllToolNameValidation() {
    $$('.vq43-tool-name-editor input[data-sim-tool-field="toolName"]', $('#vq43-shell')).forEach(updateToolNameValidation);
  }

  function toolSettingsOptions() {
    const form = ensureSimulationForm();
    const judgements = form.green.judgements.map(x => x.name).filter(Boolean);
    const rows = form.green.tools.map((t,i) => {
      const runtime=toolRuntimeState(t.toolName);
      return `<tr><td><input type="checkbox" data-sim-tool-index="${i}" data-sim-tool-field="selected" ${t.selected?'checked':''}></td><td><div class="vq43-tool-name-editor"><input class="tool-${runtime.cls}" data-sim-tool-index="${i}" data-sim-tool-field="toolName" value="${escapeHtml(t.toolName)}" placeholder="Green ToolName"><span class="vq43-tool-runtime-badge ${runtime.cls}">${runtime.label}</span></div></td><td><input type="number" step="0.01" min="0" max="1" data-sim-tool-index="${i}" data-sim-tool-field="threshold" value="${escapeHtml(t.threshold)}"></td><td><select data-sim-tool-index="${i}" data-sim-tool-field="judgement">${judgements.map(j=>`<option ${j===t.judgement?'selected':''}>${escapeHtml(j)}</option>`).join('')}</select></td></tr>`;
    }).join('');
    return `<section class="vq43-sim-option-section"><div class="vq43-sim-option-titlebar"><h3>Tool Settings</h3><div><button type="button" data-vq-action="simulation-tool-add">추가</button><button type="button" data-vq-action="simulation-tool-remove">선택 제거</button><button type="button" data-vq-action="simulation-tool-reset">원본 기본값</button></div></div><p class="vq43-sim-option-note">Tool은 현재 Simulation에서 활성화된 모든 Position에 동일하게 적용됩니다. Workspace 구조에서 확인된 Green Tool은 초록색, 없는 이름은 빨간색으로 표시합니다.</p><div class="vq43-sim-table-wrap vq43-sim-tools-wrap"><table class="vq43-sim-table tools"><colgroup><col class="vq43-tool-col-select"><col class="vq43-tool-col-name"><col class="vq43-tool-col-threshold"><col class="vq43-tool-col-judgement"></colgroup><thead><tr><th>선택</th><th>ToolName</th><th>Threshold</th><th>Judgement</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }

  function judgementOptions() {
    const form = ensureSimulationForm();
    return `<section class="vq43-sim-option-section"><div class="vq43-sim-option-titlebar"><h3>Judgement Setting</h3><button data-vq-action="simulation-judgement-add">추가</button></div><div class="vq43-sim-judgements">${form.green.judgements.map((j,i)=>`<div class="vq43-sim-judgement-row"><input type="number" data-sim-judgement-index="${i}" data-sim-judgement-field="priority" value="${j.priority}" min="1"><input data-sim-judgement-index="${i}" data-sim-judgement-field="name" value="${escapeHtml(j.name)}" ${String(j.name).toUpperCase()==='ERROR'?'readonly':''}><button data-vq-action="simulation-judgement-up" data-index="${i}" title="위로">↑</button><button data-vq-action="simulation-judgement-down" data-index="${i}" title="아래로">↓</button><button data-vq-action="simulation-judgement-remove" data-index="${i}" title="제거" ${String(j.name).toUpperCase()==='ERROR'?'disabled':''}>×</button></div>`).join('')}</div></section>`;
  }

  function blueRuntimeOptions() {
    return `<section class="vq43-sim-option-section"><h3>Blue Runtime / Save</h3><div class="vq43-sim-option-grid">
      ${simulationCheck('blue','useGpu','GPU 사용')}${simulationText('blue','gpuDevices','GPU Devices','0')}
      ${simulationCheck('blue','keepSubfolders','하위 폴더 구조 유지')}${simulationCheck('blue','saveAsJpeg','Save as JPEG','켜면 Blue Crop 결과를 JPEG(.jpg)로 저장하고 JPEG Quality 값을 적용합니다. 끄면 원본 확장자 기준으로 저장합니다.')}
      ${simulationCheck('blue','skipExisting','Skip Existing','켜면 같은 출력 경로에 Crop 파일이 이미 있을 때 Blue Crop을 다시 계산·저장하지 않습니다. 통합 모드에서는 기존 Crop 파일로 Green 검사를 진행하므로 원본 또는 Crop 조건을 바꿨다면 끄고 다시 실행하세요.')}${simulationNumber('blue','jpegQuality','JPEG Quality',1,100)}
      ${simulationNumber('blue','printEvery','Progress Update',1,1000000)}
    </div></section>`;
  }

  function blueCropOptions() {
    return `<section class="vq43-sim-option-section"><h3>Blue Crop / Detection Condition</h3><div class="vq43-sim-option-grid">
      ${simulationNumber('blue','cropWidth','Crop Width',1,10000)}${simulationNumber('blue','cropHeight','Crop Height',1,10000)}
      ${simulationNumber('blue','expectedXMin','Expected X Min',0,10000,'0.1')}${simulationNumber('blue','expectedXMax','Expected X Max',0,10000,'0.1')}
      ${simulationNumber('blue','maxYDiff','Max Y Diff',0,10000,'0.1')}
    </div></section>`;
  }

  function fallbackOptions() {
    const form = ensureSimulationForm();
    const active = new Set(simulationActivePositions(state.simulationMode === 'blue' ? 'blue' : 'integrated', form));
    const rows = form.blue.fallbacks.map((r,i) => ({r,i})).filter(x => active.has(x.r.slotKey));
    const fields = [
      ['fallbackShiftX','Shift X'],['fallbackShiftY','Shift Y'],
      ['previewRoiX','ROI X'],['previewRoiY','ROI Y'],['previewRoiW','ROI W'],['previewRoiH','ROI H']
    ];
    const cards = rows.map(({r,i}) => `<article class="vq43-fallback-card"><header><div><strong>${escapeHtml(r.displayName)}</strong><span>${escapeHtml(r.toolName)}</span></div><button class="vq43-btn" data-vq-action="simulation-fallback-preview" data-index="${i}">미리보기</button></header><div class="vq43-fallback-metrics">${fields.map(([field,label])=>`<label class="vq43-sim-option-field"><span>${label}</span><input type="number" data-sim-fallback-index="${i}" data-sim-fallback-field="${field}" value="${escapeHtml(r[field])}"></label>`).join('')}</div><div class="vq43-fallback-sample vq43-sim-option-field"><span>Sample Image</span><div><input data-sim-fallback-index="${i}" data-sim-fallback-field="sampleImagePath" value="${escapeHtml(r.sampleImagePath || '')}" placeholder="샘플 이미지"><button class="vq43-btn" data-vq-action="simulation-fallback-sample" data-index="${i}">선택</button></div></div></article>`).join('');
    return `<section class="vq43-sim-option-section"><div class="vq43-sim-option-titlebar"><h3>Fallback / Preview</h3><button data-vq-action="simulation-fallback-sync">목록 새로고침</button></div><div class="vq43-fallback-list">${cards || '<p class="vq43-sim-option-note">활성 Position이 없습니다.</p>'}</div></section>`;
  }

  function simulationOptionsPanel() {
    const mode = state.simulationMode || 'integrated';
    let body = '';
    if (mode === 'vpdl') return '<aside class="vq43-sim-options"><div class="vq43-sim-options-head"><strong>VPDL Runtime</strong></div>'+greenRuntimeOptions().replace('Green Runtime','VPDL Runtime')+'</aside>';
    if (mode === 'green') body = positionParallelOptions() + greenFilterOptions(false) + greenRuntimeOptions() + toolSettingsOptions() + judgementOptions();
    else if (mode === 'blue') body = positionParallelOptions() + blueRuntimeOptions() + blueCropOptions() + fallbackOptions();
    else body = positionParallelOptions() + greenFilterOptions(true) + greenRuntimeOptions(true) + toolSettingsOptions() + judgementOptions() + blueRuntimeOptions() + blueCropOptions() + fallbackOptions();
    return `<aside class="vq43-sim-options"><div class="vq43-sim-options-head"><div><strong>Simulation Options</strong><span>DL_Simulation v1.13 상세 설정</span></div><div><button data-vq-action="simulation-save-defaults">기본값 저장</button><button data-vq-action="simulation-restore-defaults">기본값 복원</button></div></div><div class="vq43-sim-options-scroll">${body}</div></aside>`;
  }

  function simulationOutputPanel() {
    const form = ensureSimulationForm();
    return `<section class="vq43-sim-panel vq43-sim-output-main"><div class="vq43-sim-panel-head"><div><strong>Output</strong><span>모든 Simulation 결과의 로컬 저장 위치</span></div></div><div class="vq43-sim-output-row"><input data-sim-scope="root" data-sim-field="outputRoot" value="${escapeHtml(form.outputRoot)}" placeholder="결과 저장 폴더"><button data-vq-action="simulation-browse" data-sim-scope="root" data-sim-kind="folder" data-sim-field="outputRoot">선택</button></div><div class="vq48-output-partition"><label>CSV당 최대 행 수 <input type="number" min="1" max="2147483647" step="1" data-sim-scope="root" data-sim-field="csvMaxRows" value="${form.csvMaxRows}"></label>${simulationCheck('root','csvSplitByDate','날짜별로 파일 나누기')}<small>제목 행 제외 · 날짜 미확인은 별도 저장</small></div></section>`;
  }

  function formatDuration(seconds) {
    const n=Math.max(0,Number(seconds)||0); if(!n) return '-';
    const h=Math.floor(n/3600), m=Math.floor((n%3600)/60), s=Math.floor(n%60);
    return h>0?`${h}h ${String(m).padStart(2,'0')}m ${String(s).padStart(2,'0')}s`:`${m}m ${String(s).padStart(2,'0')}s`;
  }

  function formatSimulationLogTime(value) {
    const text = String(value ?? '').trim();
    const clock = text.match(/^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
    if (clock) return `${String(clock[1]).padStart(2,'0')}:${clock[2]}:${clock[3]}.${String(clock[4] || '0').padEnd(3,'0')}`;
    const korean = text.match(/^(\d{1,2})시\s*(\d{1,2})분\s*(\d{1,2})초$/);
    if (korean) return `${String(korean[1]).padStart(2,'0')}:${String(korean[2]).padStart(2,'0')}:${String(korean[3]).padStart(2,'0')}.000`;
    const parsed = value instanceof Date ? value : (text && !Number.isNaN(Date.parse(text)) ? new Date(text) : new Date());
    const pad2 = (number) => String(number).padStart(2, '0');
    return `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}:${pad2(parsed.getSeconds())}.${String(parsed.getMilliseconds()).padStart(3,'0')}`;
  }

  function appendSimulationLog(entry, mode) {
    const item=typeof entry==='string'?{message:entry}:entry||{};
    const line={ time:formatSimulationLogTime(item.time), level:String(item.level||'INFO').toUpperCase(), message:String(item.message||'') };
    if(!line.message) return;
    if (line.level === 'ERROR' || line.level === 'WARN') addNotification(line.message, line.level);
    const logs=mode==='neurocle'?state.neurocleLogs:state.simulationLogs;
    logs.push(line);
    if(logs.length>1500)logs.splice(0,logs.length-1500);
    const box=(mode==='neurocle')===(state.simulationMode==='neurocle')?$('#vq43-sim-detail-log'):null;
    if(box){ box.insertAdjacentHTML('beforeend',simulationLogLineHtml(line)); if(box.children.length>1500) box.firstElementChild?.remove(); if(state.simulationAutoScroll!==false) scrollSimulationLogToBottom(); }
  }

  function simulationLogLineHtml(line) {
    return `<div class="vq43-sim-log-line ${escapeHtml(String(line.level||'info').toLowerCase())}"><time>${escapeHtml(line.time||'')}</time><b>[${escapeHtml(line.level||'INFO')}]</b><span>${escapeHtml(line.message||'')}</span></div>`;
  }

  let simulationLogScrollFrame=0;
  function scrollSimulationLogToBottom(){if(simulationLogScrollFrame)return;simulationLogScrollFrame=requestAnimationFrame(()=>{simulationLogScrollFrame=0;const box=$('#vq43-sim-detail-log');if(box&&state.simulationAutoScroll!==false)box.scrollTop=box.scrollHeight;});}
  function clearSimulationLogs(){const logs=state.simulationMode==='neurocle'?state.neurocleLogs:state.simulationLogs;logs.length=0;const box=$('#vq43-sim-detail-log');if(box)box.innerHTML='';}

  function simulationExecutionLogPanel() {
    const s=state.simulationProgress||{};
    return `<section class="vq43-sim-panel vq43-sim-execution"><div class="vq43-sim-panel-head"><div><strong>Progress Log</strong><span>Local VPDL 상세 진행상황 · 최대 1,500줄</span></div><div class="vq43-log-controls"><label><input id="vq43-sim-log-autoscroll" type="checkbox" ${state.simulationAutoScroll!==false?'checked':''}> Auto Scroll</label><button type="button" data-vq-action="simulation-log-clear">Clear</button></div></div><div class="vq43-sim-runtime-metrics"><div><span>Elapsed</span><b id="vq43-sim-elapsed">${formatDuration(s.elapsedSeconds)}</b></div><div><span>ETA</span><b id="vq43-sim-eta">${formatDuration(s.etaSeconds)}</b></div><div><span>Speed</span><b id="vq43-sim-speed">${Number(s.imagesPerSecond||0).toFixed(2)} img/s</b></div><div><span>Batch</span><b id="vq43-sim-batch">${numberText(s.batchSize || (state.simulationMode==='blue'?ensureSimulationForm().blue.printEvery:ensureSimulationForm().green.printEvery))}</b></div></div><div id="vq43-sim-detail-log" class="vq43-sim-detail-log">${state.simulationLogs.map(simulationLogLineHtml).join('')}</div></section>`;
  }

  function simulationStatusPanel() {
    const s = state.simulationProgress || {};
    const total = Number(s.total || 0), processed = Number(s.processed || 0), rate = total > 0 ? Math.min(100, processed * 100 / total) : 0;
    const batchSize = state.simulationMode === 'blue' ? Number(ensureSimulationForm().blue.printEvery || 100) : Number(ensureSimulationForm().green.printEvery || 100);
    const connected = state.simulationAgent?.status === 'connected';
    const vpdlAvailable = state.simulationAgent?.vpdlAvailable !== false;
    const actions = `<div class="vq43-sim-status-actions">${state.simulationLiveActive?'<span class="vq43-live-badge">LIVE ANALYSIS</span>':''}<button id="vq43-sim-stop" class="vq43-btn vq43-btn-red" data-vq-action="simulation-stop" ${s.running?'':'disabled'}>Stop</button><button id="vq43-sim-start" class="vq43-btn vq43-btn-blue" data-vq-action="simulation-start" ${connected&&vpdlAvailable&&!s.running?'':'disabled'}>Simulation Start</button></div>`;
    return `<section class="vq43-sim-panel"><div class="vq43-sim-panel-head"><div><strong>Simulation Status</strong><span>Agent 상세 결과 · 분석 반영 Batch ${numberText(batchSize)}장</span></div>${actions}</div><div class="vq43-sim-progress-head"><strong id="vq43-sim-progress-count">${numberText(processed)} / ${numberText(total)}</strong><b id="vq43-sim-progress-pct">${rate.toFixed(2)}%</b></div><div class="vq43-sim-progress"><i id="vq43-sim-progress-bar" style="width:${rate}%"></i></div><div class="vq43-sim-kpis"><div><span>OK</span><b id="vq43-sim-ok">${numberText(s.ok||0)}</b></div><div><span>NG</span><b id="vq43-sim-ng">${numberText(s.ng||0)}</b></div><div><span>LIVE ROWS</span><b id="vq43-sim-live-count">${numberText(state.simulationLiveRows||0)}</b></div><div class="current"><span>Current</span><b id="vq43-sim-current">${escapeHtml(s.current||'-')}</b></div></div><div class="vq43-sim-log" id="vq43-sim-log"><span>${s.error?'[ERROR]':s.running?'[RUN]':'[READY]'}</span> ${escapeHtml(s.message || 'Ready')}</div></section>`;
  }

  function packageDownloadActionsHtml() {
    return `<button class="vq43-btn" data-vq-action="simulation-agent-download" title="Agent 설치·프로토콜 등록·실행을 한 번에 진행하는 단일 EXE를 받습니다.">Agent 다운로드</button><button class="vq43-btn" data-vq-action="simulation-offline-download" title="인터넷 없이 VisionQC UI와 Agent를 사용하는 오프라인 패키지입니다.">오프라인 패키지</button>`;
  }

  function simulationTopActionsHtml() {
    const connected = state.simulationAgent?.status === 'connected';
    const updateRequired = connected && state.simulationAgent?.version && state.simulationAgent.version !== '-' && state.simulationAgent.version !== EXPECTED_AGENT_VERSION;
    return `<button class="vq43-btn" data-vq-action="simulation-agent-launch">${updateRequired?'Agent 업데이트':'Agent 실행'}</button><button class="vq43-btn vq43-btn-red" data-vq-action="simulation-agent-stop" ${connected?'':'disabled'}>Agent 종료</button>${packageDownloadActionsHtml()}`;
  }

  function downloadFile(url, message, label = '파일') {
    if (!window.confirm(`${label}을 다운로드하시겠습니까?`)) return false;
    const link = document.createElement('a');
    link.href = url;
    link.download = '';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast(message);
    return true;
  }

  function downloadAgentInstaller() {
    downloadFile(AGENT_INSTALLER_URL, 'VisionQC Agent 설치 파일을 다운로드합니다. 실행하면 설치·등록·오프라인 UI 실행이 자동으로 진행됩니다.', 'Agent 설치 파일');
  }

  function downloadOfflinePackage() {
    downloadFile(OFFLINE_PACKAGE_URL, '오프라인 패키지를 다운로드합니다. 압축을 푼 뒤 VisionQC_Agent_Installer EXE를 실행하세요.', '오프라인 패키지');
  }

  function simulationAgentCardHtml() {
    const agent = state.simulationAgent || {};
    const connected = agent.status === 'connected';
    const vpdlMissing = connected && agent.vpdlAvailable === false;
    const checking = agent.status === 'checking';
    const statusClass = vpdlMissing ? 'checking' : connected ? 'ready' : checking ? 'checking' : 'offline';
    const statusText = vpdlMissing ? 'Connected · VPDL 없음' : connected ? 'Connected' : checking ? 'Checking...' : 'Stopped';
    const runtimeTitle = vpdlMissing ? 'VPDL이 없어도 분석·검사 이력·이미지 조회 및 분류 기능은 사용할 수 있습니다.' : agent.runtimePreloaded || state.simulationProgress?.running
      ? `Workspace가 Simulation Runtime에 선로딩되었습니다. VPDL ${agent.vpdl || '-'}`
      : `설치 감지 ${agent.installedVpdl || '-'} · Runtime File Load 전에는 실제 Simulation Runtime으로 표시하지 않습니다.`;
    const workers = (Array.isArray(agent.availableVpdl) ? agent.availableVpdl : []).filter(item => item?.workerInstalled);
    const workerSelector = connected && !vpdlMissing && workers.length
      ? `<div class="vq43-vpdl-worker-switch"><div class="vq43-vpdl-worker-copy"><strong>VPDL Worker</strong><small>설치된 VPDL 버전에 맞는 격리 Worker를 사용해 DLL 충돌을 방지합니다.</small></div><div class="vq43-vpdl-worker-controls"><select id="vq43-vpdl-worker-select" aria-label="VPDL Worker 버전">${workers.map(item => `<option value="${escapeHtml(item.apiVersion)}" ${String(item.apiVersion)===String(agent.activeVpdlApiVersion)?'selected':''}>${escapeHtml(item.displayName || item.productVersion || item.apiVersion)}</option>`).join('')}</select><button class="vq43-btn" data-vq-action="simulation-vpdl-select" ${workers.length < 2 ? 'disabled' : ''}>적용</button></div><small class="vq43-vpdl-worker-note">버전 전환 시 전체 Agent가 아니라 Worker만 재시작됩니다.</small></div>`
      : '';
    return `<section class="vq43-sim-agent-card ${statusClass}"><div class="vq43-sim-agent-title"><div><span class="vq43-sim-dot"></span><strong>Local Engine</strong></div><b>${statusText}</b></div><div class="vq43-sim-agent-grid"><div><span>Agent</span><strong>${escapeHtml(agent.version||'-')}</strong></div><div title="${escapeHtml(runtimeTitle)}"><span>VPDL Runtime</span><strong>${escapeHtml(agent.vpdl||'-')}</strong></div><div><span>License</span><strong>${escapeHtml(agent.license||'-')}</strong></div><div><span>GPU</span><strong>${escapeHtml(agent.gpu||'-')}</strong></div></div>${workerSelector}<p>${escapeHtml(agent.message||'Local Agent 상태를 2초마다 자동 확인합니다.')}</p></section>`;
  }
  function updateSimulationAgentDom() {
    if (state.page !== 'simulation') return;
    if(state.simulationMode==='neurocle'){updateNeurocleConnectionDom();return;}
    const page = $('#vq43-page');
    if (!page) return;
    const actions = $('.vq43-top-actions', page);
    if (actions) actions.innerHTML = simulationTopActionsHtml();
    const oldCard = $('.vq43-sim-agent-card', page);
    if (oldCard) {
      const previousWorker = $('#vq43-vpdl-worker-select', oldCard);
      const holder = document.createElement('div');
      holder.innerHTML = simulationAgentCardHtml();
      const updatedWorker = $('#vq43-vpdl-worker-select', holder);
      if (previousWorker && updatedWorker &&
          updatedWorker.value === Array.from(previousWorker.options).find(option => option.defaultSelected)?.value &&
          Array.from(updatedWorker.options).some(option => option.value === previousWorker.value)) {
        updatedWorker.value = previousWorker.value;
      }
      oldCard.replaceWith(holder.firstElementChild);
    }
    bindPageControls();
    bindSimulationOptionsScrollState();
    updateSimulationStatusDom();
  }

  function simulationModeTabsHtml(mode) {
    return `<div class="vq43-sim-tabs" aria-label="시뮬레이션 모드">${[['integrated','Integrated Simulation'],['green','Green Simulation'],['vpdl','VPDL'],['blue','Blue Crop'],['neurocle','뉴로클']].map(([key,label])=>`<button class="${mode===key?'active':''}" data-vq-action="simulation-mode" data-vq-mode="${key}" aria-pressed="${mode===key}" title="${key==='neurocle'?'뉴로클 전용 모델·이미지·Runtime 설정 화면':label+' 설정 화면'}">${label}</button>`).join('')}</div>`;
  }

  const NEUROCLE_CONFIG_KEY='visionqc-neurocle-config-v1';
  let neurocleForm=null,neuroclePicking=false,neurocleStatus=null,neurocleActiveRunId="",neurocleStatusRenderKey="";
  let neurocleStartJobId='';
  const neurocleHeatmapLimits = {
    heatmapAlpha: {defaultValue:55, max:100},
    heatmapAlphaCut: {defaultValue:25, max:255}
  };
  function neurocleHeatmapValue(field, value) {
    const {defaultValue, max} = neurocleHeatmapLimits[field];
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return defaultValue;
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(0, Math.round(number))) : defaultValue;
  }
  // 동시 실행 모델 수: .net만 1~5 범위로 병렬 실행한다. .nrfc Flowchart는 단계 순서대로 실행하므로
  // .nrfc·.nrpd·혼합·모델 미선택이면 요청은 항상 1이다. 저장된 .net 선호값은 덮어쓰지 않는다.
  const NEUROCLE_MAX_PARALLELISM = 5;
  function neurocleStoredParallelism(value) {
    const number = Number(value);
    return Number.isInteger(number) && number >= 1 && number <= NEUROCLE_MAX_PARALLELISM ? number : 1;
  }
  function neurocleParallelismScope() {
    const form = ensureNeurocleForm();
    const paths = Object.values(form.positions).filter(position => position.enabled)
      .flatMap(position => position.models.map(model => String(model.path || '').trim()));
    if (!paths.some(Boolean)) return 'none';
    return paths.every(path => /\.net$/i.test(path)) ? 'net' : 'sequential';
  }
  // 연결된 Agent의 Native Status가 netParallelism 기능과 maxParallelism을 알릴 때만 2 이상을 허용한다.
  // 이전 Agent는 값을 받아도 무시하고 순차 실행할 수 있으므로 미연결·미지원·미확인이면 1(순차)로 요청한다.
  function neurocleAgentParallelismLimit() {
    if (state.simulationAgent?.status !== 'connected') return 0;
    const capabilities = Array.isArray(neurocleStatus?.capabilities) ? neurocleStatus.capabilities : [];
    const max = Number(neurocleStatus?.maxParallelism);
    return capabilities.includes('netParallelism') && Number.isInteger(max) && max >= 1 ? Math.min(NEUROCLE_MAX_PARALLELISM, max) : 0;
  }
  function neurocleParallelismEditable() {
    return neurocleParallelismScope() === 'net' && neurocleAgentParallelismLimit() > 1;
  }
  function neurocleEffectiveParallelism() {
    const limit = neurocleParallelismScope() === 'net' ? neurocleAgentParallelismLimit() : 0;
    return limit ? Math.min(limit, neurocleStoredParallelism(ensureNeurocleForm().parallelism)) : 1;
  }
  function neurocleParallelismNote() {
    const scope = neurocleParallelismScope(), saved = neurocleStoredParallelism(ensureNeurocleForm().parallelism);
    const kept = saved > 1 ? ` 저장한 .net 설정 ${saved}은 유지됩니다.` : '';
    if (scope === 'none') return '모델 선택 전 · 1(순차)로 요청합니다.';
    if (scope !== 'net') return `.nrfc Flowchart·.nrpd·혼합 선택 또는 빈 모델 경로 · 1(순차)로 실행합니다.${kept}`;
    const limit = neurocleAgentParallelismLimit();
    if (limit) return `.net 모델 · 최대 ${limit}개까지 제한해 동시 실행합니다. 변경해도 모델을 다시 로드하지 않습니다.`;
    if (state.simulationAgent?.status !== 'connected') return `Agent 연결 확인 전 · 1(순차)로 표시합니다.${kept}`;
    return `현재 Agent는 .net 동시 실행을 지원하지 않아 1(순차)로 실행합니다. Agent 업데이트 후 사용할 수 있습니다.${kept}`;
  }
  function neurocleDurationText(ms) {
    return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
  }
  // Agent가 완료 상태에 함께 보낸 benchmark만 표시한다. 진행 중·중지·실패 상태나 형식이 맞지 않으면
  // 숨기고, 보고서는 전체 로컬 경로 대신 파일 이름만 보여 준다(파일을 직접 읽지 않는다).
  function neurocleBenchmarkSummary(status = neurocleStatus) {
    const bench = status?.benchmark;
    if (!bench || typeof bench !== 'object' || Array.isArray(bench) || status.busy || status.stage !== 'completed') return null;
    const metric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
    const count = value => Number.isInteger(value) && value >= 0 ? value : null;
    const boundedCount = value => Number.isInteger(value) && value >= 1 && value <= NEUROCLE_MAX_PARALLELISM ? value : null;
    const parallelism = boundedCount(bench.parallelism), effective = boundedCount(bench.effectiveParallelism);
    const elapsedMs = metric(bench.elapsedMs), processed = count(bench.processed);
    if (parallelism == null || elapsedMs == null || processed == null) return null;
    const loadMs = metric(bench.loadMs), predictMs = metric(bench.predictMs), speed = metric(bench.imagesPerSecond);
    const failed = count(bench.failed), total = count(bench.total), tools = count(bench.toolExecutions);
    const deviceIndex = count(bench.deviceIndex);
    const device = bench.device === 'cpu' ? 'CPU' : bench.device === 'gpu' ? (deviceIndex == null ? 'GPU' : `GPU ${deviceIndex}`) : '';
    const mode = typeof bench.mode === 'string' ? bench.mode.trim().slice(0, 40) : '';
    // 요청한 동시 실행 수는 실제 모델 수보다 클 수 있으므로, Agent가 보낸 실제 값이 있을 때만 그것을 동시 수로 표시한다.
    const concurrency = effective == null ? `요청 동시 ${parallelism}`
      : effective === parallelism ? `동시 ${effective}` : `동시 ${effective} (요청 ${parallelism})`;
    const parts = [mode, device, concurrency,
      loadMs == null ? '' : `로드 ${neurocleDurationText(loadMs)}`,
      `검사 ${neurocleDurationText(elapsedMs)}`,
      predictMs == null ? '' : `추론 요청 ${neurocleDurationText(predictMs)}`,
      speed == null ? '' : `${speed.toFixed(2)} img/s`,
      `성공 ${numberText(processed)}${failed == null ? '' : ` · 오류 ${numberText(failed)}`}${total == null ? '' : ` / 전체 ${numberText(total)}`}`,
      tools == null ? '' : `Tool 실행 ${numberText(tools)}`].filter(Boolean);
    const reportFile = typeof bench.reportFile === 'string' ? bench.reportFile.trim().split(/[\\/]/).pop() : '';
    // 리포트 오류는 로컬 경로를 파일 이름으로 줄이고 한 줄 120자로 제한한다.
    const reportError = !reportFile && typeof bench.reportError === 'string'
      ? bench.reportError.replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\s"'<>|]*/g, path => path.split(/[\\/]/).filter(Boolean).pop() || '')
        .replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    return {text:parts.join(' · '), reportFile, reportError};
  }
  function ensureNeurocleForm() {
    if(!neurocleForm){
      const value=safeJsonParse(safeStorageGet(NEUROCLE_CONFIG_KEY),{}),stored=value&&typeof value==='object'&&!Array.isArray(value)?value:{};
      neurocleForm={schemaVersion:1,engine:'neurocle',runtimeDirectory:String(stored.runtimeDirectory||''),saveFlowchartCam:stored.saveFlowchartCam!==false,
        heatmapAlpha:neurocleHeatmapValue('heatmapAlpha', stored.heatmapAlpha),
        heatmapAlphaCut:neurocleHeatmapValue('heatmapAlphaCut', stored.heatmapAlphaCut),
        fp16:stored.fp16===true,thresholdFlag:stored.thresholdFlag!==false,channels:stored.channels===1?1:3,device:stored.device==='cpu'?'cpu':'gpu',deviceIndex:safePositiveInt(stored.deviceIndex,0,255),
        parallelism:neurocleStoredParallelism(stored.parallelism),
        outputRoot:String(stored.outputRoot||''),csvMaxRows:safePositiveInt(stored.csvMaxRows,1000000,2147483647),csvSplitByDate:stored.csvSplitByDate===true,
        positions:stored.positions&&typeof stored.positions==='object'&&!Array.isArray(stored.positions)?stored.positions:{}};
    }
    const defs=simulationPositionDefs();
    for(const {key} of defs){
      const old=neurocleForm.positions[key]||{};
      neurocleForm.positions[key]={enabled:old.enabled!==false,imageRoots:normalizeImageRoots(old.imageRoots),models:(Array.isArray(old.models)&&old.models.length?old.models:[{}]).map((model)=>({id:String(model?.id||crypto.randomUUID()),path:String(model?.path||''),okClasses:Array.isArray(model?.okClasses)?model.okClasses.filter(Number.isInteger):[],scoreScale:model?.scoreScale==null?1:Number(model.scoreScale),anomalyThreshold:Number(model?.anomalyThreshold)||0,policyConfirmed:model?.policyConfirmed===true}))};
    }
    for(const key of Object.keys(neurocleForm.positions))if(!defs.some(def=>def.key===key))delete neurocleForm.positions[key];
    return neurocleForm;
  }
  function saveNeurocleForm() {safeStorageSet(NEUROCLE_CONFIG_KEY,JSON.stringify(ensureNeurocleForm()));}
  function neurocleModelDisplayLabel(model) {
    const meta=neurocleStatus?.models?.find(value=>value.id===model.id);
    if(meta?.name)return String(meta.name);
    const fileName=String(model?.path||'').trim().split(/[\\/]/).pop()||'';
    return fileName;
  }
  function neurocleSdkInfo() {
    const agent=state.simulationAgent||{};
    const connected=agent.status==='connected';
    const checking=agent.status==='checking';
    const supported=!!neurocleStatus?.apiVersion;
    const detectedDir=String(neurocleStatus?.runtimeDirectory||'').trim();
    const detectedVer=String(neurocleStatus?.sdkVersion||'').trim();
    const supportsSdkDiscovery=supported&&Object.hasOwn(neurocleStatus,'runtimeDirectory');
    const updateRequired=connected&&!supportsSdkDiscovery;
    const discoveryFailed=connected&&supportsSdkDiscovery&&!detectedDir;
    const statusClass=!connected?(checking?'checking':'offline'):(updateRequired||discoveryFailed)?'checking':'ready';
    const statusText=!connected?(checking?'Checking...':'Stopped'):updateRequired?'Connected · Agent 업데이트 필요':discoveryFailed?'Connected · SDK 미감지':'Connected';
    return {agent,connected,supported,detectedDir,detectedVer,supportsSdkDiscovery,updateRequired,discoveryFailed,statusClass,statusText};
  }
  function neurocleStageLabel(stage) {
    return ({idle:'대기',compiling:'SDK 연결 모듈 준비',loading:'모델 최적화·로드',loaded:'모델 로드 완료',scanning:'이미지 목록 확인',running:'검사 중',completed:'검사 완료',cancelled:'중지됨',failed:'실패'})[stage]||'연결 확인 중';
  }
  function neurocleDeviceMatches() {
    if (!neurocleStatus?.ready) return false;
    if (!Object.hasOwn(neurocleStatus, 'runtime')) return true;
    const form = ensureNeurocleForm();
    return neurocleStatus.runtime?.device === form.device &&
      (form.device === 'cpu' || Number(neurocleStatus.runtime.deviceIndex) === Number(form.deviceIndex));
  }

  function neurocleModelState(info) {
    if (!info.supported) return '-';
    if (!neurocleStatus?.ready) return '미로드';
    return neurocleDeviceMatches() ? '로드 완료' : '선택 장치로 다시 로드 필요';
  }

  function neurocleProgressCounts() {
    const processed = Number(neurocleStatus?.processed || 0);
    const failed = Number(neurocleStatus?.failed || 0);
    const total = Number(neurocleStatus?.total || 0);
    const attempted = processed + failed;
    return {processed, failed, total, attempted, rate:total ? Math.min(100, attempted * 100 / total) : 0};
  }

  function neurocleAgentCardHtml() {
    const info=neurocleSdkInfo();
    const sdkLabel=info.detectedVer?`v${info.detectedVer}`:info.detectedDir?'감지됨':info.discoveryFailed?'미감지':'-';
    const modelState=neurocleModelState(info);
    return `<section id="vq43-neurocle-agent-card" class="vq43-sim-agent-card ${info.statusClass}"><div class="vq43-sim-agent-title"><div><span class="vq43-sim-dot"></span><strong>Local Engine</strong></div><b id="vq43-neuro-agent-badge">${escapeHtml(info.statusText)}</b></div><div class="vq43-sim-agent-grid"><div><span>Agent</span><strong id="vq43-neuro-agent-ver">${escapeHtml(info.agent.version||'-')}</strong></div><div title="${escapeHtml(info.detectedDir||'Neuro-R SDK 자동 감지')}"><span>Neurocle SDK</span><strong id="vq43-neuro-sdk-ver">${escapeHtml(sdkLabel)}</strong></div><div><span>Model State</span><strong id="vq43-neuro-model-state">${escapeHtml(modelState)}</strong></div><div><span>GPU</span><strong id="vq43-neuro-gpu">${escapeHtml(info.agent.gpu||'-')}</strong></div></div><p id="vq43-neurocle-connection" role="status"></p></section>`;
  }
  function neuroclePolicyConfirmed() {
    const positions=Object.values(ensureNeurocleForm().positions).filter(position=>position.enabled);
    return positions.length>0&&positions.every(position=>position.models.length>0
      && position.models.every(model=>model.policyConfirmed));
  }
  function updateNeurocleConnectionDom() {
    const info=neurocleSdkInfo();
    const card=$('#vq43-neurocle-agent-card');
    if(card){
      card.className=`vq43-sim-agent-card ${info.statusClass}`;
      const badge=$('#vq43-neuro-agent-badge',card);if(badge)badge.textContent=info.statusText;
      const ver=$('#vq43-neuro-agent-ver',card);if(ver)ver.textContent=info.agent.version||'-';
      const sdk=$('#vq43-neuro-sdk-ver',card);if(sdk){sdk.textContent=info.detectedVer?`v${info.detectedVer}`:info.detectedDir?'감지됨':info.discoveryFailed?'미감지':'-';if(sdk.parentElement)sdk.parentElement.title=info.detectedDir||'Neuro-R SDK 자동 감지';}
      const modelState=$('#vq43-neuro-model-state',card);if(modelState)modelState.textContent=neurocleModelState(info);
      const gpu=$('#vq43-neuro-gpu',card);if(gpu)gpu.textContent=info.agent.gpu||'-';
    }
    const node=$('#vq43-neurocle-connection');
    if(node)node.textContent=info.connected?`Local Agent ${info.agent.version} · ${info.updateRequired?'SDK 자동 감지를 지원하는 Agent로 업데이트하세요.':neurocleStatus?.ready?('뉴로클 모델 '+neurocleModelState(info)):info.discoveryFailed?'SDK 자동 감지 실패 · 우측 Runtime에서 SDK 폴더를 선택하세요.':'뉴로클 지원 · 모델 미로드'}`:'Local Agent 미연결 · 경로를 직접 입력하거나 Agent 연결 후 선택하세요.';
    const busy=!!neurocleStatus?.busy;
    const {processed,failed,total,attempted,rate}=neurocleProgressCounts();
    const countNode=$('#vq43-neurocle-progress-count');if(countNode)countNode.textContent=`${numberText(attempted)} / ${numberText(total)}`;
    const pctNode=$('#vq43-neurocle-progress-pct');if(pctNode)pctNode.textContent=`${rate.toFixed(2)}%`;
    const barNode=$('#vq43-neurocle-progress-bar');if(barNode)barNode.style.width=`${rate}%`;
    const elapsedNode=$('#vq43-neuro-elapsed');if(elapsedNode)elapsedNode.textContent=formatDuration(neurocleStatus?.elapsedSeconds);
    const procNode=$('#vq43-neuro-processed');if(procNode)procNode.textContent=numberText(processed);
    const failedNode=$('#vq43-neuro-failed');if(failedNode)failedNode.textContent=numberText(failed);
    const totalNode=$('#vq43-neuro-total');if(totalNode)totalNode.textContent=numberText(total);
    const stageNode=$('#vq43-neuro-stage');if(stageNode)stageNode.textContent=neurocleStageLabel(neurocleStatus?.stage);
    const progress=$('#vq43-neurocle-progress');
    if(progress){
      const tag=neurocleStatus?.error?'[ERROR]':failed?'[WARN]':busy?'[RUN]':'[READY]';
      // A stop that had to end the SDK process (the in-flight image did not answer in time) leaves no loaded models.
      const unloadedNote=neurocleStatus?.stage==='cancelled'&&!busy&&!neurocleStatus?.ready?' · 모델 해제됨 (Runtime File Load 필요)':'';
      const msg=neurocleStatus?.error||`${neurocleStageLabel(neurocleStatus?.stage)}${unloadedNote} · ${numberText(attempted)} / ${numberText(total)} · ${Math.floor(neurocleStatus?.elapsedSeconds||0)}초`;
      const lastFailure=neurocleStatus?.failures?.at(-1);
      const lastError=lastFailure && [lastFailure.position,lastFailure.fileName,lastFailure.message || lastFailure.kind].filter(Boolean).join(' · ');
      progress.innerHTML=`<span>${tag}</span> ${escapeHtml(msg)}${failed && lastError ? ' · 최근 이미지 오류: '+escapeHtml(lastError) : ''}`;
    }
    const benchmarkNode=$('#vq43-neuro-benchmark');
    if(benchmarkNode){
      const summary=neurocleBenchmarkSummary(),key=summary?JSON.stringify(summary):'';
      if(benchmarkNode.dataset.benchmarkKey!==key){
        benchmarkNode.dataset.benchmarkKey=key;
        benchmarkNode.hidden=!summary;benchmarkNode.style.display=summary?'':'none';
        benchmarkNode.title=summary?'추론 요청: 모델 추론 호출 시간(통신·대기 포함)의 합계입니다.':'';
        const report=!summary?'':summary.reportFile?`리포트 파일 <code>${escapeHtml(summary.reportFile)}</code> · 선택한 Output 폴더에서 확인하세요.`
          :summary.reportError?`리포트 생성 실패 · ${escapeHtml(summary.reportError)}`:'리포트 파일 없음';
        benchmarkNode.innerHTML=summary?`<strong>Benchmark</strong> ${escapeHtml(summary.text)}<br>${report}`:'';
      }
    }
    const parallelismNote=$('#vq43-neuro-parallelism-note');if(parallelismNote)parallelismNote.textContent=neurocleParallelismNote();
    const page=$('.vq43-neurocle-page');if(!page)return;
    const actions=$('.vq43-top-actions',page);
    const actionKey=JSON.stringify([info.connected,info.agent.version]);
    if(actions&&actions.dataset.agentActionKey!==actionKey){
      actions.innerHTML=simulationTopActionsHtml();
      actions.dataset.agentActionKey=actionKey;
      bindPageControls();
    }
    page.querySelectorAll('[data-vq-action="simulation-add-position"],[data-vq-action="simulation-remove-position"],#vq43-sim-new-position-name,#vq43-sim-new-position-aliases')
      .forEach(input=>input.disabled=busy||!!state.simulationProgress?.running);
    page.querySelectorAll('[data-neuro-field],[data-neuro-enabled],[data-neuro-model-field],[data-neuro-folder-input],[data-neuro-action]').forEach(input=>{
      const action=input.dataset.neuroAction;
      input.disabled=busy||!!state.simulationProgress?.running;
      if(input.dataset.neuroField==='deviceIndex'){
        const form=ensureNeurocleForm();
        input.disabled ||= form.device==='cpu';
        const index=form.device==='cpu'?'0':String(form.deviceIndex);
        if(document.activeElement!==input && input.value!==index)input.value=index;
      }
      if(input.dataset.neuroField==='parallelism'){
        input.disabled ||= !neurocleParallelismEditable();
        const count=String(neurocleEffectiveParallelism());
        if(document.activeElement!==input && input.value!==count)input.value=count;
      }
      if(action==='stop')input.disabled=!busy;
      if(action==='start')input.disabled=input.disabled||!neurocleDeviceMatches()||!neuroclePolicyConfirmed()
        ||state.simulationAgent?.status!=='connected';
      if(action==='load')input.disabled=busy||!neurocleStatus?.apiVersion||!!state.simulationProgress?.running;
      if(action==='results')input.disabled=busy||!neurocleStatus?.runId;
      if(action==='history')input.disabled=busy||neurocleStatus?.stage!=='completed'||!neurocleStatus.runId;
      if(action==='model-remove' && ensureNeurocleForm().positions[input.dataset.neuroKey]?.models.length<2)input.disabled=true;
    });
  }
  function renderNeurocleSimulation(page=$('#vq43-page')) {
    if(!page)return;const form=ensureNeurocleForm();const info=neurocleSdkInfo();
    const positionRows=simulationPositionDefs().map(({key,label})=>{
      const p=form.positions[key];
      const modelsHtml=p.models.map(model=>{
        const modelLabel=neurocleModelDisplayLabel(model);
        const titleLabel=modelLabel?`모델 파일 · ${modelLabel}`:'모델 파일';
        return `<div class="vq43-neuro-model" data-neuro-model-id="${escapeHtml(model.id)}"><div class="vq43-sim-path"><span title="${escapeHtml(modelLabel||'모델 파일 미선택')}">${escapeHtml(titleLabel)}</span><div><input data-neuro-model-field="path" data-neuro-key="${escapeHtml(key)}" data-neuro-id="${escapeHtml(model.id)}" value="${escapeHtml(model.path)}" placeholder="뉴로클 실행용 모델 파일 (.net / .nrpd / .nrfc)" title="학습 프로젝트가 아닌 실행용 모델 파일의 원본 경로를 입력합니다. Neuro-R의 .net, GPU용 .nrpd Predictor 또는 순차 이진 분류용 .nrfc Flowchart를 선택합니다."><button type="button" data-neuro-action="model-pick" data-neuro-key="${escapeHtml(key)}" data-neuro-id="${escapeHtml(model.id)}" title="이 검사에 사용할 모델 파일 한 개를 선택합니다.">${model.path?'변경':'선택'}</button><button type="button" class="vq43-btn-red" data-neuro-action="model-remove" data-neuro-key="${escapeHtml(key)}" data-neuro-id="${escapeHtml(model.id)}" ${p.models.length<2?'disabled':''} title="이 모델 설정만 제거합니다. 원본 파일은 삭제하지 않습니다.">제거</button></div></div>${neurocleModelPolicyHtml(key,model)}</div>`;
      }).join('');
      const rootsHtml=p.imageRoots.map((path,index)=>`<div><span title="${escapeHtml(path)}">${escapeHtml(path)}</span><button type="button" class="vq43-btn" data-neuro-action="images-remove" data-neuro-key="${escapeHtml(key)}" data-neuro-index="${index}" title="이 폴더의 설정만 제거합니다. 원본 이미지는 유지합니다.">제거</button></div>`).join('')||'<p class="vq43-sim-option-note">추가한 폴더가 없습니다.</p>';
      return `<div class="vq43-sim-position-row-new vq43-neuro-position" data-neuro-position="${escapeHtml(key)}"><div class="vq43-sim-position-ident"><label class="vq43-sim-position-enable"><input type="checkbox" data-neuro-enabled="${escapeHtml(key)}" ${p.enabled?'checked':''} title="이 Position을 뉴로클 설정에 포함합니다."><strong>${escapeHtml(label)}</strong></label><button type="button" class="vq43-sim-remove-position" data-vq-action="simulation-remove-position" data-sim-key="${escapeHtml(key)}" title="Position 전체 제거">×</button></div><div class="vq43-neuro-models">${modelsHtml}<button type="button" class="vq43-btn" data-neuro-action="model-add" data-neuro-key="${escapeHtml(key)}" title="이 Position에 사용할 검사 모델을 하나 더 추가합니다.">+ 모델 추가</button></div><div class="vq43-neuro-images"><div class="vq43-sim-path"><span>Image Folder (다중 선택)</span><div><input data-neuro-folder-input="${escapeHtml(key)}" placeholder="이미지 폴더 경로 직접 입력 또는 폴더 추가" title="폴더의 전체 경로를 입력하고 추가를 누릅니다."><button type="button" data-neuro-action="images-manual" data-neuro-key="${escapeHtml(key)}" title="입력한 경로를 폴더 목록에 추가합니다.">+ 추가</button><button type="button" data-neuro-action="images-add" data-neuro-key="${escapeHtml(key)}" title="다른 경로의 폴더도 추가할 수 있습니다. 같은 이름의 폴더는 전체 경로로 구분합니다.">선택</button></div></div><div class="vq43-neuro-roots">${rootsHtml}</div></div></div>`;
    }).join('');
    const loadedModels=Array.isArray(neurocleStatus?.models)?neurocleStatus.models:[];
    const runtimeSummaryHtml=loadedModels.length
      ? `<div class="vq43-workspace-card-grid">${loadedModels.map(meta=>{const typeLabel=meta.flowchartStages?.length?'Flowchart':({1:'분류',2:'분할',7:'이상 분류',8:'이상 분할'})[meta.modelType]||meta.modelType;const detail=meta.flowchartStages?.length?meta.flowchartStages.map(stage=>stage.defectLabel).join(' → '):(meta.classes||[]).map(c=>`${c.index}: ${c.name}`).join(' / ');return `<article class="vq43-workspace-position-card ok"><header><strong>${escapeHtml(meta.name||'-')}</strong><span>${escapeHtml(String(typeLabel||'-'))}</span></header><p class="vq43-sim-option-note">${escapeHtml(detail||'클래스 정보 없음')}</p></article>`;}).join('')}</div>`
      : '<p class="vq43-note">감지된 Neuro-R SDK C# API를 사용합니다. Runtime File Load → 정상 클래스·Score 기준 확인 → Simulation Start 순서로 진행하세요. 모델에 저장된 ROI·전처리를 그대로 사용합니다.</p>';
    const {processed,failed,total,attempted,rate}=neurocleProgressCounts();
    const detectedDirDisplay=info.detectedDir||(info.updateRequired?'Agent 업데이트 필요':info.discoveryFailed?'자동 감지 실패':'Agent 연결 후 자동 감지');
    const detectedVerDisplay=info.detectedVer||(info.detectedDir?'모델 로드 후 확인':'-');
    const sdkFallbackHtml=info.connected&&info.supported
      ? `<details ${info.updateRequired||info.discoveryFailed||form.runtimeDirectory?'open':''}><summary title="표준 위치와 다른 곳에 설치된 Neuro-R SDK를 지정합니다.">SDK 폴더 수동 지정</summary><p class="vq43-sim-option-note">${info.supportsSdkDiscovery?'비워 두면 Local Agent가 SDK를 자동으로 찾습니다.':'현재 Agent에서는 SDK 경로를 직접 지정하세요.'}</p><div class="vq43-sim-path"><span>SDK / Runtime 폴더</span><div><input data-neuro-field="runtimeDirectory" value="${escapeHtml(form.runtimeDirectory)}" placeholder="Neuro-R SDK 설치 폴더" title="이 경로를 입력하면 자동 감지보다 우선합니다. 비워 두면 자동 감지를 사용합니다."><button type="button" data-neuro-action="runtime-pick" title="뉴로클 SDK·Runtime이 있는 폴더를 선택합니다.">선택</button></div></div></details>`
      : '';
    page.innerHTML=`<div class="vq43-content vq43-sim-page vq43-neurocle-page">
      <div class="vq43-topline"><div><div class="vq43-eyebrow">Neurocle Local Simulation · Web v${VERSION} · Agent v${EXPECTED_AGENT_VERSION}</div><h1 class="vq43-title">뉴로클 시뮬레이션</h1><p class="vq43-subtitle">Position별 모델·이미지와 뉴로클 Runtime 설정을 별도로 관리합니다.</p></div><div class="vq43-top-actions">${simulationTopActionsHtml()}</div></div>
      ${neurocleAgentCardHtml()}
      ${simulationModeTabsHtml('neurocle')}
      <div class="vq43-sim-layout">
        <main class="vq43-sim-maincol">
          <section class="vq43-sim-panel"><div class="vq43-sim-panel-head"><div><strong>뉴로클 시뮬레이션</strong><span>Position별 실행용 모델 파일과 검사 이미지 폴더를 설정합니다.</span></div><span class="vq43-sim-local-badge">LOCAL PC</span></div>${simulationPositionToolbar()}<div class="vq43-sim-position-list">${positionRows}</div></section>
          <section class="vq43-sim-panel vq43-sim-output-main"><div class="vq43-sim-panel-head"><div><strong>Output</strong><span>뉴로클 결과의 로컬 저장 위치</span></div></div><div class="vq43-sim-output-row"><input data-neuro-field="outputRoot" value="${escapeHtml(form.outputRoot)}" placeholder="결과 저장 폴더" title="결과 CSV와 Heatmap을 저장할 폴더의 전체 경로입니다."><button type="button" data-neuro-action="output-pick" title="뉴로클 결과 CSV를 저장할 폴더를 지정합니다.">선택</button></div><div class="vq48-output-partition"><label>CSV당 최대 행 수 <input type="number" min="1" max="2147483647" step="1" data-neuro-field="csvMaxRows" value="${form.csvMaxRows}" title="제목 행을 제외한 파일당 최대 데이터 행 수입니다. 기본값은 1,000,000입니다."></label><label class="vq43-sim-check" title="날짜별로 결과 CSV를 나누도록 설정합니다."><input type="checkbox" data-neuro-field="csvSplitByDate" ${form.csvSplitByDate?'checked':''}><span>날짜별로 파일 나누기</span></label><small>제목 행 제외 · 날짜 미확인은 별도 저장</small></div></section>
          <section class="vq43-sim-panel vq43-workspace-panel"><div class="vq43-sim-panel-head"><div><strong>Model Runtime Structure</strong><span>Runtime File Load 완료 후 모델 클래스·Flowchart 구조를 표시합니다.</span></div><button type="button" class="vq43-btn vq43-btn-blue" data-neuro-action="load" title="SDK 연결 모듈을 준비하고 선택 모델의 실제 클래스 정보를 읽습니다.">Runtime File Load</button></div>${runtimeSummaryHtml}</section>
          <section class="vq43-sim-panel"><div class="vq43-sim-panel-head"><div><strong>Simulation Status</strong><span>뉴로클 검사 진행 상태 및 결과 작업</span></div><div class="vq43-sim-status-actions"><button type="button" class="vq43-btn" data-neuro-action="results" title="현재 뉴로클 결과를 에이전트에서 집계하여 대시보드에 표시합니다.">결과 보기</button><button type="button" class="vq43-btn" data-neuro-action="history" title="완료된 현재 결과를 검사 이력 DB에 저장합니다.">DB 저장</button><button type="button" class="vq43-btn vq43-btn-red" data-neuro-action="stop" title="진행 중인 뉴로클 작업만 중지합니다.">Stop</button><button type="button" class="vq43-btn vq43-btn-blue" data-neuro-action="start" title="로드된 모델과 확인한 정상 클래스 기준으로 이미지 검사를 시작합니다.">Simulation Start</button></div></div><div class="vq43-sim-progress-head"><strong id="vq43-neurocle-progress-count">${numberText(attempted)} / ${numberText(total)}</strong><b id="vq43-neurocle-progress-pct">${rate.toFixed(2)}%</b></div><div class="vq43-sim-progress"><i id="vq43-neurocle-progress-bar" style="width:${rate}%"></i></div><div class="vq43-sim-log" id="vq43-neurocle-progress" role="status"></div><div id="vq43-neuro-benchmark" class="vq43-sim-option-note" role="status" hidden style="display:none"></div></section>
          <section class="vq43-sim-panel vq43-sim-execution"><div class="vq43-sim-panel-head"><div><strong>Progress Log</strong><span>Local Neurocle 상세 진행상황 · 최대 1,500줄</span></div><div class="vq43-log-controls"><label><input id="vq43-sim-log-autoscroll" type="checkbox" ${state.simulationAutoScroll!==false?'checked':''}> Auto Scroll</label><button type="button" data-vq-action="simulation-log-clear">Clear</button></div></div><div class="vq43-sim-runtime-metrics"><div><span>Elapsed</span><b id="vq43-neuro-elapsed">${formatDuration(neurocleStatus?.elapsedSeconds)}</b></div><div><span>검사 성공</span><b id="vq43-neuro-processed">${numberText(processed)}</b></div><div><span>이미지 오류</span><b id="vq43-neuro-failed">${numberText(failed)}</b></div><div><span>Total</span><b id="vq43-neuro-total">${numberText(total)}</b></div><div><span>Stage</span><b id="vq43-neuro-stage">${escapeHtml(neurocleStageLabel(neurocleStatus?.stage))}</b></div></div><div id="vq43-sim-detail-log" class="vq43-sim-detail-log">${state.neurocleLogs.map(simulationLogLineHtml).join('')}</div></section>
        </main>
        <aside class="vq43-sim-options">
          <div class="vq43-sim-options-head"><div><strong>Simulation Options</strong><span>뉴로클 Runtime 상세 설정</span></div><div><button type="button" data-neuro-action="save" title="뉴로클 설정을 이 브라우저에 저장합니다. VPDL 설정은 변경하지 않습니다.">설정 저장</button></div></div>
          <div class="vq43-sim-options-scroll">
            <section class="vq43-sim-option-section"><h3>Neurocle SDK / Runtime</h3><div class="vq43-sim-option-grid"><label class="vq43-sim-option-field"><span>감지된 SDK</span><input value="${escapeHtml(detectedDirDisplay)}" title="${escapeHtml(info.detectedDir||'Neuro-R SDK 자동 감지 경로')}" readonly></label><label class="vq43-sim-option-field"><span>SDK 버전</span><input value="${escapeHtml(detectedVerDisplay)}" title="모델 로드 시 실제로 연결한 Neuro-R Runtime 버전입니다." readonly></label></div>${sdkFallbackHtml}</section>
            <section class="vq43-sim-option-section"><h3>Execution / Device</h3><div class="vq43-sim-option-grid"><label class="vq43-sim-option-field"><span>실행 장치</span><select data-neuro-field="device" title="뉴로클 모델 실행에 사용할 CPU 또는 GPU를 지정합니다."><option value="gpu" ${form.device==='gpu'?'selected':''}>GPU</option><option value="cpu" ${form.device==='cpu'?'selected':''}>CPU</option></select></label><label class="vq43-sim-option-field"><span>GPU 번호</span><input data-neuro-field="deviceIndex" type="number" min="0" step="1" value="${escapeHtml(String(form.deviceIndex))}" title="GPU 모드에서 사용할 장치 번호입니다. Neuro-R CUDA GPU의 장치 번호입니다. CPU 모드에서는 0을 사용합니다."></label><label class="vq43-sim-option-field"><span>동시 실행 모델 수</span><input data-neuro-field="parallelism" type="number" min="1" max="${NEUROCLE_MAX_PARALLELISM}" step="1" value="${neurocleEffectiveParallelism()}" ${neurocleParallelismEditable()?'':'disabled'} aria-describedby="vq43-neuro-parallelism-note" title="동시 실행을 지원하는 Agent에서 활성 Position의 모델이 모두 .net일 때만 1~${NEUROCLE_MAX_PARALLELISM}개를 제한해 동시에 실행합니다. .nrfc Flowchart는 단계 순서대로 실행하므로 .nrfc·.nrpd·혼합 선택이나 모델 미선택 시 1(순차)로 실행하며, 저장한 .net 값은 유지됩니다. 변경해도 모델을 다시 로드하지 않습니다."></label><label class="vq43-sim-option-field"><span>이미지 채널</span><select data-neuro-field="channels" title="SDK Input.extend에 전달할 채널 수입니다. 학습 조건에 맞춰 선택하세요."><option value="3" ${form.channels===3?'selected':''}>3 채널</option><option value="1" ${form.channels===1?'selected':''}>1 채널 (회색조)</option></select></label><label class="vq43-sim-check" title="Neuro-R 모델에 저장된 Threshold를 SDK에서 적용합니다."><input type="checkbox" data-neuro-field="thresholdFlag" ${form.thresholdFlag?'checked':''}><span>모델 Threshold 적용</span></label><label class="vq43-sim-check" title="모델 최적화 시 FP16 사용 여부입니다. 기본은 FP32입니다."><input type="checkbox" data-neuro-field="fp16" ${form.fp16?'checked':''}><span>FP16</span></label></div><p id="vq43-neuro-parallelism-note" class="vq43-sim-option-note">${escapeHtml(neurocleParallelismNote())}</p><p class="vq43-sim-option-note">분류·분할·이상 분류·이상 분할 모델을 지원합니다. 첫 모델 최적화에는 몇 분이 걸릴 수 있습니다.</p></section>
            <section class="vq43-sim-option-section"><h3>Heatmap</h3><label class="vq43-sim-check" title="뉴로클 Flowchart에서 불량이 확정된 단계의 CAM을 저장합니다. 적용하려면 Runtime File Load를 다시 실행합니다."><input type="checkbox" data-neuro-field="saveFlowchartCam" ${form.saveFlowchartCam?'checked':''}><span>NG Heatmap 저장 (CAM)</span></label>
              <div class="vq43-sim-option-grid">
                <label class="vq43-sim-option-field"><span>HeatMap Alpha % (불투명도)</span><input data-neuro-field="heatmapAlpha" type="number" min="0" max="100" step="1" value="${form.heatmapAlpha}" title="다음 검사에서 저장할 히트맵의 불투명도입니다. 0%이면 원본만 보이고 100%이면 히트맵 색상이 가장 진합니다."></label>
                <label class="vq43-sim-option-field"><span>Alpha Cut (표시 하한)</span><input data-neuro-field="heatmapAlphaCut" type="number" min="0" max="255" step="1" value="${form.heatmapAlphaCut}" title="다음 검사에서 이 값보다 강도가 낮은 히트맵 픽셀을 숨깁니다. 0부터 255까지 지정할 수 있습니다."></label>
              </div>
            </section>
          </div>
        </aside>
      </div>
    </div>`;
    updateNeurocleConnectionDom();bindNeurocleControls(page);bindPageControls();bindSimulationLogControls(page);bindSimulationOptionsScrollState();
  }
  function neurocleModelPolicyHtml(key,model) {
    const meta=neurocleStatus?.models?.find(value=>value.id===model.id);if(!meta)return '';
    if (meta.flowchartStages?.length) return neurocleFlowchartPolicyHtml(key, model, meta);
    const attr=`data-neuro-key="${escapeHtml(key)}" data-neuro-id="${escapeHtml(model.id)}"`;
    return `<div class="vq43-neuro-policy"><strong>${escapeHtml(meta.name)} · ${({1:'분류',2:'분할',7:'이상 분류',8:'이상 분할'})[meta.modelType]||meta.modelType}</strong><p>${(meta.classes||[]).map(value=>`${value.index}: ${escapeHtml(value.name)}`).join(' / ')}</p>${meta.modelType===7?`<label>NG 원시 점수 기준 <input type="number" step="any" data-neuro-model-field="anomalyThreshold" ${attr} value="${model.anomalyThreshold}" title="이상 분류는 원시 점수가 이 값 이상이면 NG로 판정합니다."></label>`:`<label>정상 클래스 번호 <input data-neuro-model-field="okClasses" ${attr} value="${escapeHtml(model.okClasses.join(', '))}" placeholder="예: 0 또는 0, 2" title="위 실제 클래스 중 정상으로 판정할 번호를 쉼표로 구분합니다. 임의로 정상 클래스를 지정하지 않습니다."></label>`}<label>Score 배율 <input type="number" min="0.000001" step="any" data-neuro-model-field="scoreScale" ${attr} value="${model.scoreScale}" title="대시보드 Score = SDK 원시 Score ÷ 배율. 확률 0~1이면 1입니다. 분류는 정상 외 클래스의 최대 확률, 분할은 정상 외 Blob의 최대 확률입니다. 원시 점수는 CSV에도 보존합니다."></label><label class="vq43-sim-check" title="정상 클래스·원시 점수 기준·Score 배율을 확인했습니다."><input type="checkbox" data-neuro-model-field="policyConfirmed" ${attr} ${model.policyConfirmed?'checked':''}><span>판정 기준 확인</span></label></div>`;
  }
  function neurocleFlowchartPolicyHtml(key, model, meta) {
    const stages = meta.flowchartStages.map(stage => escapeHtml(stage.defectLabel)).join(' → ');
    return `<div class="vq43-neuro-policy">
      <strong>${escapeHtml(meta.name)} · Flowchart</strong>
      <p>${stages}</p>
      <p>각 단계가 OK일 때 다음 단계로 진행합니다. NG는 첫 불량 단계의 확률, 전체 OK는 검사한 단계의 최대 불량 확률을 Score로 사용합니다.</p>
      <label class="vq43-sim-check" title="Flowchart의 검사 순서와 불량 판정·Score 기준을 확인했습니다."><input type="checkbox" data-neuro-model-field="policyConfirmed"
        data-neuro-key="${escapeHtml(key)}" data-neuro-id="${escapeHtml(model.id)}"
        ${model.policyConfirmed?'checked':''}><span>판정 기준 확인</span></label>
    </div>`;
  }
  function neurocleRequest() {
    const form=ensureNeurocleForm();return {...form,positions:simulationPositionDefs().filter(p=>form.positions[p.key].enabled).map(p=>{const position=form.positions[p.key];return {...position,key:p.key,name:p.label,models:position.models.map(model=>({...model,name:neurocleModelDisplayLabel(model)}))};}),deviceIndex:form.device==='cpu'?0:form.deviceIndex,parallelism:neurocleEffectiveParallelism(),namingProfile:state.namingProfile,exclusionFolderNames:exclusionSettings().names,webVersion:VERSION};
  }
  function acceptNeurocleStatus(value) {
    const previous=neurocleStatus;
    neurocleStatus=value;const key=JSON.stringify({job:value?.jobId||'',models:value?.models||[],runtime:value?.runtime,apiVersion:value?.apiVersion||'',supportsSdkDiscovery:neurocleSdkInfo().supportsSdkDiscovery,runtimeDirectory:value?.runtimeDirectory||'',sdkVersion:value?.sdkVersion||''}),changed=key!==neurocleStatusRenderKey;neurocleStatusRenderKey=key;
    if(state.page==='simulation'&&state.simulationMode==='neurocle'&&changed)renderNeurocleSimulation();
    updateNeurocleConnectionDom();
    if(value.stage&&value.stage!=='idle'&&(value.stage!==previous?.stage||value.jobId!==previous?.jobId)){
      const count=value.total?(' · '+numberText(neurocleProgressCounts().attempted)+' / '+numberText(value.total)):'';
      appendSimulationLog({level:value.error?'ERROR':'INFO',message:value.error||neurocleStageLabel(value.stage)+count},'neurocle');
    }
    if(!value.runId||!['running','completed','cancelled','failed'].includes(value.stage))return;
    // A short run can finish before the first status response that includes its run ID.
    const completedRequestedJob=value.stage==='completed'&&neurocleStartJobId&&value.jobId===neurocleStartJobId;
    if(value.stage==='running'||completedRequestedJob)neurocleActiveRunId=value.runId;
    if(value.runId!==neurocleActiveRunId)return;
    state.simulationLiveRunId=value.runId;
    syncAgentSimulation({mode:'neurocle',simulationRunId:value.runId,processed:value.processed,resultCsv:value.outputFiles?.[0]||''},!value.busy);
  }
  async function runNeurocleApiAction(action, historyRunId=neurocleStatus?.runId) {
    if(state.simulationAgent?.status!=='connected')return showToast('Local Agent 연결이 필요합니다.',true);
    try {
      if(action==='results'){
        const run=neurocleStatus;
        if(!run?.runId)throw new Error('표시할 검사 결과가 없습니다.');
        state.simulationLiveRunId=run.runId;state.simulationSyncedRunId='';
        await syncAgentSimulation({mode:'neurocle',simulationRunId:run.runId,processed:run.processed,resultCsv:run.outputFiles?.[0]||''},true);
        if(state.simulationSyncedRunId===run.runId&&state.remoteAnalysis?.runId===run.runId)setPage('main');
        return;
      }
      if(action==='history'){
        const runId=historyRunId;
        if(!runId)throw new Error('저장할 뉴로클 검사 결과가 없습니다.');
        const result=await agentFetch('/api/neurocle/save-history',{method:'POST',timeout:120000,body:{runId,decision:'save'}});if(!result?.ok)throw new Error(result?.error||'DB 저장 실패');
        if(state.remoteAnalysis?.runId===runId)state.remoteAnalysis.saved=true;state.historyLoaded=false;showToast('뉴로클 결과를 검사 이력 DB에 저장했습니다.');return;
      }
      if(action==='start'){
        if(!neurocleDeviceMatches())throw new Error('선택 장치로 모델을 다시 로드하세요.');
        if(!neuroclePolicyConfirmed())throw new Error('활성 Position의 모든 모델 판정 기준을 확인하세요.');
        await refreshActualNgFolders(true,false);
      }
      const request=neurocleRequest(),result=await agentFetch(`/api/neurocle/${action}`,{method:'POST',timeout:15000,body:request});
      if(!result?.ok)throw new Error(result?.error||'뉴로클 요청 실패');
      if(action==='load'){for(const position of Object.values(ensureNeurocleForm().positions))for(const model of position.models)model.policyConfirmed=false;saveNeurocleForm();}
      if(action==='start'){
        prepareLiveSimulationData({mode:'neurocle',positions:request.positions.map(p=>({displayName:p.name}))});
        neurocleActiveRunId='';
        neurocleStartJobId=result.jobId||'';
      }
      acceptNeurocleStatus({...neurocleStatus,...result,...(action==='load'?{ready:false,busy:true,models:[]} : {}),stage:action==='load'?'compiling':'scanning',error:''});
      await pollSimulationAgentStatus();
    }catch(error){showToast(`뉴로클: ${error.message}`,true);}
  }
  function bindNeurocleControls(root) {
    root.querySelectorAll('[data-neuro-field],[data-neuro-enabled],[data-neuro-model-field]').forEach(input=>{
      const sync=event=>{if(state.simulationProgress?.running||neurocleStatus?.busy)return;const form=ensureNeurocleForm();
        if(input.dataset.neuroEnabled)form.positions[input.dataset.neuroEnabled].enabled=input.checked;
        else if(input.dataset.neuroModelField){const model=form.positions[input.dataset.neuroKey]?.models.find(model=>model.id===input.dataset.neuroId);if(model){const field=input.dataset.neuroModelField;model[field]=field==='okClasses'?input.value.split(/[ ,]+/).filter(Boolean).map(Number):field==='policyConfirmed'?input.checked:['scoreScale','anomalyThreshold'].includes(field)?Number(input.value):input.value;if(field!=='policyConfirmed'){model.policyConfirmed=false;input.closest('.vq43-neuro-model')?.querySelector('[data-neuro-model-field="policyConfirmed"]')?.removeAttribute('checked');const confirmation=input.closest('.vq43-neuro-model')?.querySelector('[data-neuro-model-field="policyConfirmed"]');if(confirmation)confirmation.checked=false;}}}
        else if(Object.hasOwn(neurocleHeatmapLimits,input.dataset.neuroField)){
          const field=input.dataset.neuroField;
          form[field]=neurocleHeatmapValue(field,input.value);
          if(event.type==='change')input.value=String(form[field]);
        }
        else if(input.dataset.neuroField==='parallelism'){
          if(!neurocleParallelismEditable())return;
          const number=Number(input.value);
          if(input.value.trim()&&Number.isFinite(number))form.parallelism=Math.min(NEUROCLE_MAX_PARALLELISM,Math.max(1,Math.round(number)));
          if(event.type==='change')input.value=String(neurocleEffectiveParallelism());
        }
        else {const field=input.dataset.neuroField;form[field]=input.type==='checkbox'?input.checked:input.type==='number'?safePositiveInt(input.value,field==='csvMaxRows'?1000000:0,field==='csvMaxRows'?2147483647:255):field==='channels'?Number(input.value):input.value;}
        saveNeurocleForm();updateNeurocleConnectionDom();};input.oninput=sync;input.onchange=sync;
    });
    root.querySelectorAll('[data-neuro-action]').forEach(button=>button.onclick=()=>runNeurocleAction(button));
  }
  async function runNeurocleAction(button) {
    if(neuroclePicking)return;
    if(button.dataset.neuroAction==='stop'){try{const result=await agentFetch('/api/neurocle/stop',{method:'POST',body:{}});if(!result?.ok)throw new Error(result?.error||'중지 요청 실패');await pollSimulationAgentStatus();}catch(error){showToast(error.message,true);}return;}
    if(state.simulationProgress?.running||neurocleStatus?.busy)return;
    const form=ensureNeurocleForm(),action=button.dataset.neuroAction,key=button.dataset.neuroKey,p=form.positions[key];
    const addRoots=paths=>{p.imageRoots=normalizeImageRoots([...p.imageRoots,...paths]);saveNeurocleForm();renderNeurocleSimulation();};
    if(['load','start','results','history'].includes(action))return runNeurocleApiAction(action);
    if(action==='save'){saveNeurocleForm();return showToast('뉴로클 설정을 저장했습니다. 모델을 로드하고 정상 클래스·Score 기준을 확인하세요.');}
    if(action==='model-add'){p.models.push({id:crypto.randomUUID(),path:'',okClasses:[],scoreScale:1,anomalyThreshold:0,policyConfirmed:false});saveNeurocleForm();return renderNeurocleSimulation();}
    if(action==='model-remove'){if(p.models.length>1)p.models=p.models.filter(model=>model.id!==button.dataset.neuroId);saveNeurocleForm();return renderNeurocleSimulation();}
    if(action==='images-remove'){p.imageRoots.splice(Number(button.dataset.neuroIndex),1);saveNeurocleForm();return renderNeurocleSimulation();}
    if(action==='images-manual'){const input=[...$('#vq43-page').querySelectorAll('[data-neuro-folder-input]')].find(input=>input.dataset.neuroFolderInput===key);const path=input?.value.trim();if(path)addRoots([path]);return;}
    if(state.simulationAgent?.status!=='connected')return showToast('파일·폴더 선택에는 Local Agent 연결이 필요합니다. 경로는 직접 입력할 수 있습니다.',true);
    try{
      neuroclePicking=true;button.disabled=true;
      const isModel=action==='model-pick',field=action==='runtime-pick'?'runtimeDirectory':'outputRoot';
      const picked=await requestSimulationPicker(isModel?'/api/pick/file':'/api/pick/folder',{...(isModel?{fileType:'neurocle-model'}:{}),multiple:action==='images-add',initialPath:isModel?p.models.find(model=>model.id===button.dataset.neuroId)?.path:action==='images-add'?p.imageRoots[0]:form[field]});
      if(!picked?.ok)return;const paths=picked.paths?.length?picked.paths:picked.path?[picked.path]:[];if(!paths.length)return;
      const current=ensureNeurocleForm(),position=current.positions[key];
      if(action==='images-add'){if(!position)return;position.imageRoots=normalizeImageRoots([...position.imageRoots,...paths]);}
      else if(isModel){const model=position?.models.find(model=>model.id===button.dataset.neuroId);if(!model)return;model.path=paths[0];}
      else current[field]=paths[0];saveNeurocleForm();
      if(state.page==='simulation'&&state.simulationMode==='neurocle')renderNeurocleSimulation();
    }catch(error){showToast(`뉴로클 경로 선택 실패: ${error.message}`,true);}finally{neuroclePicking=false;if(button.isConnected)button.disabled=false;}
  }

  const runtimeMetrics = { count:'검출 수', maxArea:'최대 면적', representativeScore:'대표 점수', maxScore:'최고 점수', meanScore:'평균 점수', bestTag:'분류명' };
  function runtimeToolMetrics(tool) {
    if (/^(red|anomalydetection$)/i.test(tool.type)) return ['count','maxArea','representativeScore','maxScore','meanScore'];
    if (/^blue(read)?$/i.test(tool.type)) return ['count','maxScore','meanScore'];
    if (/^green/i.test(tool.type)) return ['bestTag','maxScore','meanScore'];
    return [];
  }
  const sdkFields = {
    "common": "ROI Pose Size RefPose ProcessingError HasMask Group InvalidMessage IsLabeled Bookmark Memo Marking.Duration Marking.DurationProcessOnly Marking.DurationPostProcess Marking.Processed Marking.Added Marking.ToolName Marking.ToolType Marking.HasSets Marking.HasProduct",
    "green": "BestTag.Score BestTag.Name BestTag.Color Tags.Name Tags.Score Tags.Color Threshold TagThresholds Exclusive Uncertainty OutlierScore",
    "blue": "Features.Score Features.Name Features.Id Features.Position Features.Angle Features.Size Features.IsSelected Features.Covers Matches.Score Matches.ModelName Matches.Pose Matches.Position Matches.Orientation Matches.Scale Matches.AspectRatio Matches.Shear Matches.FeatureString Matches.PrettifiedString Matches.Points Matches.Features Matches.IsSelected Matches.Covers OrientedFeatures ScaledFeatures AspectRatioFeatures ShowFeatureChiclets ShowRectangularFeatures",
    "red": "Score FilteredScore Scores FilteredScores RegionThresholds Deviation Uncertainty HasHeatMap ALEncoded Regions.Name Regions.Color Regions.Area Regions.Score Regions.Deviation Regions.Perimeter Regions.Compactness Regions.Coverage Regions.Width Regions.Height Regions.Center Regions.Outer Regions.Inners Regions.IsSelected Regions.Covers"
};
  function sdkMetrics(tool) {
    const family = /^green/i.test(tool.type)?'green':/^blue/i.test(tool.type)?'blue':'red';
    return runtimeToolMetrics(tool).length ? (sdkFields[family]+' '+sdkFields.common).split(' ').map(name=>'sdk.'+name) : [];
  }
  const sdkLabels = {
    ROI:'검사 영역 표시', Score:'검사 점수', 'Features.Score':'검출별 점수', 'BestTag.Score':'분류 점수', 'BestTag.Name':'View별 분류명',
    'Tags.Name':'전체 분류명', 'Tags.Score':'분류별 점수', Scores:'클래스별 점수', FilteredScores:'필터 후 클래스별 점수',
    FilteredScore:'필터 후 점수', RegionThresholds:'클래스별 임계값', Threshold:'임계값', TagThresholds:'분류별 임계값',
    'Regions.Score':'결함별 점수','Regions.Name':'결함별 이름','Regions.Area':'결함별 면적','Regions.Center':'결함별 중심',
    'Features.Position':'검출별 위치','Features.Name':'검출별 이름', Pose:'좌표 변환', Size:'검사 크기', ProcessingError:'처리 상태',
    'Marking.Duration':'처리 시간','Regions.Covers':'겹침 참조 수','Features.Covers':'겹침 참조 유무','Matches.Covers':'겹침 참조 유무','Matches.Features':'Feature ID 목록'
  };
  function sdkProfilePath(path, vpdl) {
    // Keep existing selections until the first VPDL edit. Never send raw fields to a Crop pipeline.
    return vpdl ? 'vpdl:'+path : path;
  }
  function sdkProfile(path, name, vpdl, read) {
    const target = sdkProfilePath(path,vpdl);
    const keys = read === runtimeReadProfile ? runtimeWorkspaceKeys(target) : [];
    const key = runtimeStoredKey(keys,runtimeProfileKey(target,name));
    const profile = read(key);
    return {key, profile:profile || (vpdl ? sdkProfile(path,name,false,read).profile : null)};
  }
  const runtimeProfilePrefix = 'visionqc.runtime.v1.';
  function runtimeProfileKey(path, stream) {
    return runtimeProfilePrefix + JSON.stringify([String(path).replaceAll('/','\\').toLowerCase(),stream]);
  }
  function itemKeyIsVpdl(key) {
    return JSON.parse(key.slice(runtimeProfilePrefix.length))[0].startsWith('vpdl:');
  }
  function runtimeReadProfile(key) {
    let text;
    try { text=localStorage.getItem(key); } catch { throw Object.assign(Error('기록 설정 저장소에 접근할 수 없습니다.'), {storageUnavailable:true}); }
    if (!text) return null;
    const profile = JSON.parse(text);
    if (!Array.isArray(profile?.fields) || profile.fields.some(f => !f?.path || !f.type || ![...runtimeToolMetrics(f),...sdkMetrics(f)].includes(f.metric))) throw Error('기록 설정을 다시 선택하세요.');
    return profile;
  }
  function runtimeWorkspaceKeys(path) {
    const prefix = runtimeProfileKey(path,'').slice(0,-3);
    try { return Object.keys(localStorage).filter(key => key.startsWith(prefix)); }
    catch { throw Object.assign(Error('기록 설정 저장소에 접근할 수 없습니다.'), {storageUnavailable:true}); }
  }
  function runtimeMatchingKeys(keys, key) {
    const [path, stream] = JSON.parse(key.slice(runtimeProfilePrefix.length));
    const target = stream.toUpperCase();
    return keys.filter(candidate => {
      if (!candidate.startsWith(runtimeProfilePrefix)) return false;
      let parts;
      try { parts = JSON.parse(candidate.slice(runtimeProfilePrefix.length)); } catch { return false; }
      return Array.isArray(parts) && parts.length === 2 && parts[0] === path &&
        typeof parts[1] === 'string' && parts[1].toUpperCase() === target;
    });
  }
  function runtimeStoredKey(keys, key) {
    const matches = runtimeMatchingKeys(keys, key);
    if (matches.length > 1) throw Error('대소문자만 다른 Stream 설정이 여러 개입니다. 초기화한 뒤 다시 선택하세요.');
    return matches[0] || key;
  }
  function runtimeLogPlan(request, form, read = runtimeReadProfile) {
    const plan = [];
    const kinds = request.mode === 'integrated' ? ['blue','green'] : [request.mode];
    for (const p of request.positions) for (const kind of kinds) {
      const info = form.positions[p.key]?.[kind+'WorkspaceInfo'];
      const workspacePath = p[kind+'WorkspacePath'];
      const explicit = p[kind+'StreamName']?.trim() || p.streamName?.trim();
      const requested = explicit || '기본값';
      const candidates = (info?.streams || []).filter(x => x.name.toUpperCase() === requested.toUpperCase());
      const stream = candidates.length === 1 ? candidates[0] : null;
      const name = stream?.name || requested;
      const vpdl = request.vpdlChain === true;
      const keys = read === runtimeReadProfile ? runtimeWorkspaceKeys(workspacePath).concat(vpdl?runtimeWorkspaceKeys(sdkProfilePath(workspacePath,true)):[]) : [];
      if (!stream && (keys.length || info?.streams?.some(x => read(runtimeProfileKey(workspacePath,x.name))?.fields.length)))
        throw Error(p.key+' · 기록 설정이 있는 Stream을 직접 선택하세요.');
      const {profile} = sdkProfile(workspacePath,name,vpdl,read);
      if (!profile?.fields.length) continue;
      if (!info?.ok || !info.fingerprint || info.fingerprint !== profile.fingerprint || !stream || info.warnings?.length)
        throw Error(p.key+' · Workspace 변경 또는 읽기 경고가 있습니다. 기록 항목을 다시 확인하세요.');
      for (const field of profile.fields) {
        const matches = stream.tools.filter(t => t.path === field.path);
        if (matches.length !== 1 || matches[0].type !== field.type || ![...runtimeToolMetrics(matches[0]),...(vpdl?sdkMetrics(matches[0]):[])].includes(field.metric)
          || stream.tools.filter(t => String(t.name).toLowerCase() === String(matches[0].name).toLowerCase()).length !== 1)
          throw Error('기록할 툴을 고유하게 확인할 수 없습니다. '+field.path);
      }
      plan.push({position:p.key, kind,workspacePath,stream:name,fields:profile.fields,fingerprint:info.fingerprint});
    }
    return plan;
  }
  function runtimeDesigner(item, stream) {
    let key = runtimeProfileKey(sdkProfilePath(item.path,item.vpdlChain),stream.name);
    let profile;
    try {
      ({key, profile} = sdkProfile(item.path,stream.name,item.vpdlChain,runtimeReadProfile));
    } catch { return '<div data-rl-key="'+escapeHtml(key)+'"><p>기록 설정을 읽지 못했습니다. 초기화한 뒤 화면을 다시 여세요.</p><button type="button" data-rl-clear>선택 초기화</button><output></output></div>'; }
    const stamp = item.info.fingerprint;
    const stale = profile?.fields.length > 0 && stamp !== profile.fingerprint;
    const esc = escapeHtml;
    const tools = stream.tools || [];
    const paths = new Set(tools.map(t=>t.path));
    if (paths.size !== tools.length || tools.some(t=>!t.path || (t.parentPath && (!paths.has(t.parentPath) || !t.path.startsWith(t.parentPath+'/')))))
      return '<p role="alert">체인 경로가 중복되거나 상위 Tool을 찾을 수 없습니다.</p>';
    const renderNode = t => {
      const fields = stamp && !item.info.warnings?.length ? runtimeToolMetrics(t) : [];
      const green = /^green/i.test(t.type), blue = /^blue/i.test(t.type);
      const score = green ? 'BestTag.Score' : blue ? 'Features[].Score' : 'Regions[].Score';
      const api = {count:blue?'Features.Count':'Regions.Count',maxArea:'max(Regions[].Area)',representativeScore:'Region.Score @ max Area',
        maxScore:'max('+score+')',meanScore:'avg('+score+')',bestTag:'BestTag.Name'};
      const option = metric => {
        const checked = !stale && profile?.fields.some(f => f.path === t.path && f.type === t.type && f.metric === metric);
        const name = metric.slice(4);
        const label = item.vpdlChain && metric==='bestTag' ? '최고 점수 분류명' : runtimeMetrics[metric] || sdkLabels[name] || name.split('.').pop();
        const prop = api[metric] || (name==='ROI'?'Pose + Size':name.replace(/^(Tags|Regions|Matches|Features)\./,'$1[].'));
        return '<label data-vq-tooltip="'+esc(metricHelp(metric,t.type))+'"><input type="checkbox" data-rl-field="'+esc(JSON.stringify({path:t.path,type:t.type,metric}))+'" '+(checked?'checked':'')+'> '+esc(label)+'<code>'+esc(prop)+'</code></label>';
      };
      const raw = item.vpdlChain && fields.length ? sdkMetrics(t) : [];
      const primary = green ? ['sdk.BestTag.Name','sdk.BestTag.Score','sdk.ROI'] : ['count',blue?'sdk.Features.Score':'sdk.Score','sdk.ROI'];
      const options = (raw.length ? primary : fields).map(option).join('');
      const group = (title, list) => '<details><summary>'+title+' · '+list.length+'</summary><div>'+list.map(option).join('')+'</div></details>';
      const extra = raw.length ? group('SDK 상세 결과',raw.filter(x=>!primary.includes(x)))+group('요약 통계',fields.filter(x=>!primary.includes(x))) : '';
      const children = tools.filter(child => child.parentPath === t.path && t.path);
      return `<li><section class="vq-node ${green?'green':blue?'blue':'red'}"><header><b>${esc(t.name || t.path)}</b><small>${esc(t.type)} · ${green?'IGreenView':blue?'IBlueView':'IRedView'}</small></header>
        <div>${options || '기록할 수 있는 필드가 없습니다.'}</div>${extra}</section>${children.length?'<ul>'+children.map(renderNode).join('')+'</ul>':''}</li>`;
    };
    const problem = item.info.warnings?.join(' · ') || (!stamp && 'Workspace 식별 정보가 없습니다.');
    if (problem) return '<p role="alert">'+esc(problem)+' · Agent 업데이트 및 Runtime File Load가 필요합니다.</p>';
    return `<details open class="vq-rl vq-vpdl" data-rl-key="${esc(key)}" data-rl-stamp="${esc(stamp)}"><summary>체인 · 결과 기록 설정 · ${tools.length} Tools</summary>
      <p>${item.vpdlChain?'Input부터 연결된 모든 분기를 실행합니다. Green·Red는 판정에 사용합니다.':'현재 모드의 검사 설정에 따라 실행합니다.'} 체크한 결과만 기본 열에 추가하며 같은 Workspace와 Stream에 자동 저장됩니다.</p>
      ${stale?'<p role="alert">모델이 변경되었습니다. 기록 항목을 다시 선택하세요.</p>':''}
      ${item.vpdlChain?'<p>원본 한 장당 한 행 · 여러 View나 검출은 SDK 순서대로 배열에 기록합니다. Red 검사 점수는 결함 수가 0이어도 있습니다. 요약 통계는 선택 사항입니다. 이미지·히트맵과 객체 자체는 제외합니다.</p><button type="button" class="vq43-btn" data-rl-roi>모든 Tool 검사 영역 선택</button>':''}
      <strong>Input</strong><ul>${tools.filter(t=>!t.parentPath).map(renderNode).join('')}</ul>
      <button type="button" class="vq43-btn" data-rl-clear>선택 초기화</button> <output aria-live="polite">선택 ${stale?0:profile?.fields.length || 0}개</output></details>`;
  }
  function bindRuntimeDesigner(page) {
    if (page.dataset.rlBound) return;
    page.dataset.rlBound = '1';
    function save(event) {
      const panel = event.target.closest('[data-rl-key]');
      if (event.type==='click' && panel && event.target.matches('[data-rl-roi]')) {
        for (const el of panel.querySelectorAll('[data-rl-field]')) if (!el.checked && JSON.parse(el.dataset.rlField).metric==='sdk.ROI') el.click();
        return;
      }
      if (!panel || !event.target.matches('[data-rl-field],[data-rl-clear]')) return;
      const clear = event.target.hasAttribute('data-rl-clear');
      if (clear !== (event.type === 'click')) return;
      const fields = clear ? [] : Array.from(panel.querySelectorAll('[data-rl-field]:checked'), el => JSON.parse(el.dataset.rlField));
      const key = panel.dataset.rlKey;
      try {
        if (clear && itemKeyIsVpdl(key)) {
          for (const candidate of runtimeMatchingKeys(Object.keys(localStorage),key)) if (candidate!==key) localStorage.removeItem(candidate);
        }
        if (fields.length || itemKeyIsVpdl(key)) localStorage.setItem(key,JSON.stringify({fields,fingerprint:panel.dataset.rlStamp}));
        else if (clear) {
          const matching = runtimeMatchingKeys(Object.keys(localStorage),key);
          for (const candidate of matching) localStorage.removeItem(candidate);
        } else localStorage.removeItem(key);
      } catch { if (!clear) event.target.checked = !event.target.checked; panel.querySelector('output').textContent=clear?'초기화 실패 · 설정을 다시 확인하세요':'설정 저장 실패 · 기존 설정 유지'; return; }
      for (const other of page.querySelectorAll('[data-rl-key]')) if (other.dataset.rlKey === key) {
        for (const el of other.querySelectorAll('[data-rl-field]')) el.checked=fields.some(f => JSON.stringify(f) === el.dataset.rlField);
        other.querySelector('output').textContent=fields.length?'선택 '+fields.length+'개 · 자동 저장됨':'추가 기록 꺼짐';
      }
    }
    page.addEventListener('change',save);
    page.addEventListener('click',save);
  }
  function runtimeMonitorText(s, agent) {
    if (agent.status !== 'connected' || agent.vpdlAvailable === false) return '상태 확인 불가';
    const rate = Number(s.imagesPerSecond || 0);
    const memory = s.managedBytes ? 'Agent 관리 메모리 '+(s.managedBytes/1048576).toFixed(1)+' MiB' : '';
    const batch = s.batchSize ? '배치 '+s.batchSize : '';
    return [agent.activeVpdlApiVersion || '-', s.running?'실행 중':s.error?'오류':s.simulationRunId?'최근 실행':'대기',
      rate.toFixed(2)+' 장/s', 'Worker '+Number(s.activePositionWorkers || 0), '잔여 '+Math.max(0,(s.total||0)-(s.processed||0))+' 장',
      batch, memory, s.runtimeLogStatus || '', s.simulationRunId || ''].filter(Boolean).join('  ·  ');
  }

  function runtimeMonitorPanel(s,agent) {
    const esc = escapeHtml;
    return '<section class="vq43-sim-panel vq-rl"><strong>Runtime Monitor</strong><output id="vq-rl-live">'+esc(runtimeMonitorText(s,agent))+'</output>'+
      '<details><summary>SDK 지원 정보 · API '+esc(agent.activeVpdlApiVersion || '-')+'</summary><p>로드된 SDK의 선언 목록입니다. 실모델 검증 결과와 구분하세요.</p><div id="vq-rl-sdk">'+runtimeSdkHtml(agent)+'</div></details>'+
      '<details><summary>저장된 실행 기록 조회</summary><input data-rl-run placeholder="실행 ID" value="'+esc(s.simulationRunId || '')+'"><button type="button" data-rl-fetch>조회</button><button type="button" data-rl-next disabled>다음 100건</button><pre data-rl-rows></pre></details></section>';
  }
  function runtimeSdkHtml(agent) {
    return escapeHtml((agent.runtimeToolTypes || []).join(' · ') || 'Agent 연결 또는 SDK 확인 필요')+
      (agent.runtimeResults || []).map(r=>'<p><b>'+escapeHtml(r.name)+'</b> '+escapeHtml(r.fields.join(', '))+'</p>').join('');
  }
  function bindRuntimeHistory(page) {
    const field=page.querySelector('[data-rl-run]'), next=page.querySelector('[data-rl-next]'), first=page.querySelector('[data-rl-fetch]'), output=page.querySelector('[data-rl-rows]');
    let offset=0;
    async function load(start) {
      const runId=field.value.trim();
      if (!runId) { output.textContent='저장한 실행 ID를 입력하세요.'; return; }
      field.disabled=first.disabled=next.disabled=true;
      try {
        const data=await agentFetch('/api/history/runtime-log',{method:'POST',body:{runId,offset:start}});
        if (!data?.ok || !Array.isArray(data.rows)) throw Error(data?.error || '이력 조회 미지원');
        output.textContent=data.rows.map(line=>JSON.stringify(JSON.parse(line),null,2)).join('\n') || '저장된 추가 기록이 없습니다.';
        offset=start+data.rows.length;
        next.disabled=data.rows.length!==100;
      } catch(error) { output.textContent=error.message; next.disabled=start===0; }
      finally { field.disabled=first.disabled=false; }
    }
    field.oninput=()=>{next.disabled=true;};
    next.onclick=()=>load(offset);
    first.onclick=()=>load(0);
  }

  function roiPanel() {
    return `<section class="vq43-sim-panel vq-roi">
      <div class="vq43-sim-panel-head"><div><strong>Tool별 검사 영역</strong><span>검사 영역 표시를 선택하고 실행한 뒤 원본 경로의 현재 이미지에 View 경계를 그립니다. 마스크 내부와 결함 윤곽은 제외됩니다.</span></div></div>
      <div class="roi-controls"><button type="button" class="vq43-btn" data-roi-load>최근 검사 열기</button>
      <button type="button" class="vq43-btn" data-roi-prev disabled>이전</button><input aria-label="검사 행" type="number" min="1" value="1"><button type="button" class="vq43-btn" data-roi-next disabled>다음</button>
      <select aria-label="검사 Tool" hidden></select></div>
      <output aria-live="polite"></output><div class="roi-display"></div></section>`;
  }

  function roiCorners({pose, size}) {
    if (!Array.isArray(pose) || !Array.isArray(size) || pose.length!==6 || size.length!==2 ||
        ![...pose,...size].every(Number.isFinite) || size.some(n=>n<=0)) throw Error('유효하지 않은 검사 영역입니다.');
    const [a,b,c,d,x,y]=pose, [w,h]=size;
    if (!Number.isFinite(a*d-b*c) || a*d===b*c) throw Error('좌표 변환을 확인하세요.');
    return [[0,0],[w,0],[w,h],[0,h]].map(([u,v])=>[a*u+c*v+x,b*u+d*v+y]);
  }

  function bindRoi(page, progress) {
    const panel=page.querySelector('.vq-roi');
    if (!panel) return;
    const find=s=>panel.querySelector(s);
    const input=find('input'), select=find('select'), out=find('output'), display=find('.roi-display');
    const prev=find('[data-roi-prev]'), next=find('[data-roi-next]');
    let serial=0, index=0;
    const load = async number=>{
      const token=++serial, runId=progress()?.simulationRunId;
      const current=()=>token===serial && panel.isConnected && runId===progress()?.simulationRunId && !progress()?.running;
      const previous=select.value;
      select.onchange=null;
      display.replaceChildren();
      select.hidden=prev.disabled=next.disabled=true;
      out.textContent='검사 결과 조회 중…';
      try {
        if (!runId || progress().running) throw Error('VPDL 검사 완료 후 열어 주세요.');
        if (!Number.isSafeInteger(number)||number<1) throw Error('1 이상의 행 번호를 입력하세요.');
        const data=await agentFetch('/api/simulation/runtime-log',{method:'POST',body:{runId,offset:number-1}});
        if (!current()) { if (token===serial) out.textContent='최근 검사를 다시 열어 주세요.'; return; }
        if (!data.ok || data.runId!==runId) throw Error(data.error || '현재 실행의 기록을 확인하세요.');
        const row=JSON.parse(data.row);
        index=number;
        input.value=number;
        input.max=data.total;
        prev.disabled=index<=1;
        next.disabled=index>=data.total;
        const groups=Object.entries(row.values).filter(([key])=>key.endsWith('|sdk.ROI'));
        if (!groups.length) throw Error('검사 영역이 기록되지 않았습니다. 체인에서 모든 Tool 검사 영역 선택 후 실행하세요.');
        const file=row.sourcePath.split(/[\\/]/).pop();
        const description=number+' / '+data.total+' · '+file+' · '+row.status;
        const image=await agentFetch('/api/image/preview',{method:'POST',timeout:60000,body:{imagePath:row.sourcePath,maxDimension:2560}});
        if (!current()) { if (token===serial) out.textContent='최근 검사를 다시 열어 주세요.'; return; }
        const {sourceWidth:w,sourceHeight:h}=image;
        if (!image.ok || ![w,h].every(n=>Number.isSafeInteger(n)&&n>0) || !image.dataUrl?.startsWith('data:image/jpeg;base64,')) throw Error(image.error || '원본 크기를 확인할 수 없습니다.');
        const colors=['#ff6969','#60ffc8','#49baff','#ffca54','#da93ff'];
        select.replaceChildren(new window.Option('전체 Tool',''),...groups.map(([key])=>new window.Option(key.slice(0,-8),key)));
        if (groups.some(([key])=>key===previous)) select.value=previous;
        select.hidden=false;
        const paint=()=>{
          display.replaceChildren();
          if (!current()) {out.textContent='최근 검사를 다시 열어 주세요.';return;}
          out.textContent=description+' · '+w+' × '+h;
          const polygons=[], legend=[];
          groups.forEach(([key,value],i)=>{
            if (select.value && select.value!==key) return;
            const name=escapeHtml(key.slice(0,-8)), color=colors[i%colors.length];
            try {
              const raw=JSON.parse(value);
              const views=Array.isArray(raw)?raw:[raw];
              const shapes=views.map(v=>{
                try { return {...v,points:roiCorners(v)}; }
                catch { return null; }
              });
              for (const [j,shape] of shapes.entries()) {
                if (!shape) { legend.push('<li>'+name+' · View '+(j+1)+' · 추출 오류</li>'); continue; }
                const [x,y]=shape.points[0];
                polygons.push(`<polygon points="${shape.points.join(' ')}" fill="${color}" fill-opacity=".075" stroke="${color}" stroke-width="3" vector-effect="non-scaling-stroke"/>`);
                legend.push(`<li style="border-color:${color}">${name} · View ${j+1} · 시작 (${x.toFixed(1)}, ${y.toFixed(1)}) · ${shape.size.map(n=>n.toFixed(1)).join(' × ')}${shape.masked?' · 마스크 있음':''}</li>`);
              }
            } catch { legend.push('<li>'+name+' · '+escapeHtml(row.errors?.find(e=>e.key===key)?.code || 'View 없음')+'</li>'); }
          });
          display.innerHTML=`<svg role="img" aria-label="원본 위 검사 영역" viewBox="0 0 ${w} ${h}"><image width="${w}" height="${h}"/>${polygons.join('')}</svg><aside>겹친 영역은 Tool을 선택해 분리하세요.<ul>${legend.join('')}</ul><details><summary>이 행의 SDK 결과</summary><pre></pre></details></aside>`;
          find('image').setAttribute('href',image.dataUrl);
          find('pre').textContent=JSON.stringify({values:row.values,errors:row.errors},null,2);
        };
        select.onchange=paint;
        paint();
      } catch(e) { if (token===serial) out.textContent=e.message; }
    };
    find('[data-roi-load]').onclick=()=>load(Number(input.value));
    prev.onclick=()=>load(index-1);
    next.onclick=()=>load(index+1);
    input.onkeydown=e=>{if(e.key==='Enter')load(Number(input.value));};
    panel.resetResult=()=>{serial++;index=0;input.value=1;select.hidden=prev.disabled=next.disabled=true;display.replaceChildren();out.textContent='';select.onchange=null;};
  }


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

  function renderSimulation() {
    const page = $('#vq43-page'); if (!page) return;
    if(state.simulationMode==='neurocle'){renderNeurocleSimulation(page);return;}
    const form = ensureSimulationForm();
    const connected = state.simulationAgent?.status === 'connected';
    const mode = state.simulationMode || 'integrated';
    const modeText = simulationModeLabel(mode);
    const s = state.simulationProgress || {};
    const modeDescription = mode === 'vpdl' ? 'Workspace와 이미지 폴더를 선택하고 Runtime File Load를 누르세요. 선택한 Stream 전체를 실행합니다.' : mode === 'integrated' ? 'Blue Crop → Green 검사를 사용자 PC VPDL Runtime에서 연속 실행합니다.' : mode === 'green' ? 'Green Tool 단독 시뮬레이션입니다.' : 'Blue Tool Locate 결과 기준 Crop 시뮬레이션입니다.';

    page.innerHTML = `<div class="vq43-content vq43-sim-page">
      <div class="vq43-topline"><div><div class="vq43-eyebrow">VPDL Local Simulation · Web v${VERSION} · Agent v${EXPECTED_AGENT_VERSION}</div><h1 class="vq43-title">VPDL 시뮬레이션</h1><p class="vq43-subtitle">DL_Simulation v1.13의 Runtime/Tool/Filter/Crop/Fallback 설정을 Web GUI에서 제어합니다.</p></div><div class="vq43-top-actions">${simulationTopActionsHtml()}</div></div>
      ${simulationAgentCardHtml()}
      ${simulationModeTabsHtml(mode)}
      <div class="vq43-sim-layout"><main class="vq43-sim-maincol"><section class="vq43-sim-panel"><div class="vq43-sim-panel-head"><div><strong>${modeText}</strong><span>${modeDescription}</span></div><span class="vq43-sim-local-badge">LOCAL PC</span></div>${mode==='vpdl'?'':simulationPositionToolbar()}<div class="vq43-sim-position-list">${simulationPositionRows()}</div></section>${simulationOutputPanel()}${mode!=='green'?runtimeMonitorPanel(state.simulationProgress || {},state.simulationAgent):''}${simulationWorkspaceInspectorPanel()}${mode==='vpdl'?roiPanel():''}${simulationStatusPanel()}${simulationExecutionLogPanel()}${mode!=='green'?renderRuntimeComparison():''}</main>${simulationOptionsPanel()}</div>
      <div id="vq43-sim-preview-modal" class="vq43-sim-preview-modal"></div>
    </div>`;
    const position = page.querySelector('[data-vpdl-position]');
    if (position) position.onchange = () => {
      if (state.simulationWorkspaceLoading || state.simulationStartPending || state.simulationProgress?.running) return;
      form.vpdlPosition = position.value;
      persistSimulationForm();
      renderSimulationPreserveScroll();
    };
    bindRuntimeDesigner(page);
    bindRoi(page,()=>state.simulationProgress);
    if (mode !== 'green') {
      bindRuntimeHistory(page);
      bindRuntimeComparison(page);
    }
  }


  function namingRuleField(label, key, rule, options = {}) {
    const isCell = key === 'cellId';
    const isDateTime = key === 'dateTime';
    const modeOptions = isDateTime ? '<option value="compact" '+(rule.mode==='compact'?'selected':'')+'>YYYYMMDDHHMMSS</option><option value="split" '+(rule.mode==='split'?'selected':'')+'>YYYYMMDD_HHMMSS</option><option value="token" '+(rule.mode==='token'?'selected':'')+'>구분자 기준 위치 지정</option>'+(rule.mode==='legacy'?'<option value="legacy" selected>이전 분리 위치 규칙 (유지 중)</option>':'') : `<option value="auto" ${rule.mode === 'auto' ? 'selected' : ''}>조건 자동 찾기</option><option value="token" ${rule.mode === 'token' ? 'selected' : ''}>구분자 기준 위치 지정</option>${isDateTime ? `<option value="legacy" ${rule.mode === 'legacy' ? 'selected' : ''}>이전 날짜/시간 규칙 유지</option>` : ''}`;
    return `<fieldset class="vq43-naming-rule"><legend>${escapeHtml(label)}</legend><label><span>추출 방식</span><select data-naming-field="${key}" data-naming-key="mode">${modeOptions}</select></label><label><span>구분자 기준 토큰 번호${isDateTime ? ' (분리형은 날짜 위치)' : ''}</span><input type="number" min="1" max="999" ${rule.mode === 'token' ? '' : 'disabled'} value="${escapeHtml(rule.tokenIndex)}" data-naming-field="${key}" data-naming-key="tokenIndex"></label>${isCell ? `<label><span>후보 전체 길이</span><input type="number" min="1" max="256" value="${escapeHtml(rule.candidateLength)}" data-naming-field="cellId" data-naming-key="candidateLength"></label><label><span>앞에서 추출할 길이</span><input type="number" min="1" max="256" value="${escapeHtml(rule.extractLength)}" data-naming-field="cellId" data-naming-key="extractLength"></label><label class="vq43-naming-check"><input type="checkbox" ${rule.requireLetter ? 'checked' : ''} data-naming-field="cellId" data-naming-key="requireLetter"><span>영문 포함 필수</span></label>` : `<div class="vq43-naming-hint">${options.hint || ''}</div>`}</fieldset>`;
  }



  function namingPreviewHtml() {
    if (state.namingPreviewError) return `<div class="vq43-warning"><strong>규칙 미리보기 실패</strong><div>${escapeHtml(state.namingPreviewError)}</div></div>`;
    const preview = state.namingPreview;
    if (!preview) return '<p class="vq43-naming-empty">아래 입력란에 파일명을 줄마다 붙여 넣고 ‘미리보기’를 누르면 최대 200개를 검증합니다.</p>';
    const rows = (preview.records || []).slice(0, 20).map((row) => `<tr><td title="${escapeHtml(row.fileName)}">${escapeHtml(row.fileName)}</td><td>${escapeHtml(row.cellId || '-')}</td><td>${escapeHtml((row.captureTimestamp || [row.captureDate, row.captureTime].filter(Boolean).join(' ')).replace('T', ' ') || '-')}</td><td><b class="vq43-naming-status ${escapeHtml(row.status)}">${escapeHtml(row.status)}</b>${(row.warnings || []).length ? `<small>${escapeHtml(row.warnings.join(' / '))}</small>` : ''}</td></tr>`).join('');
    return `<div class="vq43-naming-summary"><span>성공 <b>${numberText(preview.successCount)}</b></span><span>부분 <b>${numberText(preview.partialCount)}</b></span><span>모호 <b>${numberText(preview.ambiguousCount)}</b></span><span>실패 <b>${numberText(preview.failedCount)}</b></span></div><div class="vq43-naming-table-wrap"><table class="vq43-naming-table"><thead><tr><th>파일명</th><th>Cell ID</th><th>날짜·시간</th><th>판정</th></tr></thead><tbody>${rows || '<tr><td colspan="4">검증할 파일명이 없습니다.</td></tr>'}</tbody></table></div>`;
  }

  function namingProfileCardHtml() {
    const profile = state.namingProfile;
    return `<section class="vq43-settings-card vq43-naming-card"><div class="vq43-settings-title"><span class="vq43-settings-icon cyan">${railIconSvg('settings')}</span><div><h3>0. 파일명 규칙</h3><p>공정별 이미지 이름에서 Cell ID와 촬영 날짜·시간을 추출합니다. YYYYMMDDHHMMSS 한 토큰 또는 기존 YYYYMMDD_HHMMSS 형식을 선택합니다. 날짜를 찾을 수 없으면 미인식으로 표시합니다. 토큰 번호는 사람이 읽는 1부터 시작합니다.</p></div></div><div class="vq43-naming-profile-head"><label><span>규칙 이름</span><input id="vq43-naming-name" value="${escapeHtml(profile.name)}" maxlength="80"></label><label><span>구분자</span><input id="vq43-naming-delimiter" value="${escapeHtml(profile.delimiter)}" maxlength="8"></label><label><span>규칙 버전</span><input id="vq43-naming-version" type="number" min="1" max="9999" value="${escapeHtml(profile.version)}"></label></div><div class="vq43-naming-rule-grid">${namingRuleField('Cell ID', 'cellId', profile.cellId)}${namingRuleField('날짜·시간', 'dateTime', profile.dateTime, { hint:'선택한 형식만 읽습니다. 위치 지정은 날짜·시간 한 토큰 또는 연속된 날짜와 시간 토큰을 사용합니다. 예: 20260807074705 → 2026-08-07 07:47:05' })}</div><details class="vq43-naming-legacy"><summary>이전 분리형 위치 규칙 (기존 설정 유지용)</summary><p>날짜·시간 추출 방식을 ‘이전 날짜/시간 규칙 유지’로 선택할 때 적용합니다.</p><div class="vq43-naming-rule-grid">${namingRuleField('날짜 (이전 규칙)', 'date', profile.date)}${namingRuleField('시간 (이전 규칙)', 'time', profile.time)}</div></details><div class="vq43-naming-example">예: <code>TAB_J1037G87P611903999_20260807074705_CRACK AN(TOP)_BLUTOL.jpg</code> → 날짜·시간 2026-08-07 07:47:05 · Cell ID는 설정한 추출 길이를 따릅니다.</div><label class="vq43-naming-samples"><span>검증할 파일명 (줄마다 하나)</span><textarea id="vq43-naming-samples" rows="4" placeholder="TAB_J1037G87P611903999_20260807074705_CRACK AN(TOP)_BLUTOL.jpg"></textarea></label><div class="vq43-naming-actions"><select id="vq43-naming-saved" aria-label="저장된 규칙">${savedNamingProfiles().map((item,index)=>'<option value="'+index+'">'+escapeHtml(item.name)+' · v'+item.version+'</option>').join('')}</select><button class="vq43-btn" data-vq-action="naming-profile-load">규칙 불러오기</button><button class="vq43-btn" data-vq-action="naming-profile-save">규칙 저장</button><button class="vq43-btn" data-vq-action="naming-profile-export">JSON 내보내기</button><button class="vq43-btn" data-vq-action="naming-profile-import">JSON 가져오기</button><input id="vq43-naming-import" type="file" accept="application/json,.json" hidden><button class="vq43-btn vq43-btn-blue" data-vq-action="naming-profile-preview">Agent로 미리보기</button></div><p class="vq43-naming-transfer-note">가져온 규칙은 현재 규칙으로 적용됩니다. 이름별 목록에 보관하려면 규칙 저장을 누르세요.</p>${namingPreviewHtml()}</section>`;
  }



  function readNamingProfileFromSettings() {
    const current = state.namingProfile;
    const read = (selector, fallback = '') => $(selector)?.value ?? fallback;
    const field = (name) => {
      const prior = current[name];
      return {
        mode:name === 'dateTime' ? $(`[data-naming-field="${name}"][data-naming-key="mode"]`)?.value : asRuleMode($(`[data-naming-field="${name}"][data-naming-key="mode"]`)?.value),
        tokenIndex:read(`[data-naming-field="${name}"][data-naming-key="tokenIndex"]`, prior.tokenIndex),
        candidateLength:name === 'cellId' ? read('[data-naming-field="cellId"][data-naming-key="candidateLength"]', prior.candidateLength) : undefined,
        extractLength:name === 'cellId' ? read('[data-naming-field="cellId"][data-naming-key="extractLength"]', prior.extractLength) : undefined,
        requireLetter:name === 'cellId' ? !!$('[data-naming-field="cellId"][data-naming-key="requireLetter"]')?.checked : undefined,
        format:prior.format
      };
    };
    return sanitizeNamingProfile({ id:current.id, name:read('#vq43-naming-name', current.name), delimiter:read('#vq43-naming-delimiter', current.delimiter), version:read('#vq43-naming-version', current.version), cellId:field('cellId'), dateTime:field('dateTime'), date:field('date'), time:field('time') });
  }

  function savedNamingProfiles() {
    const items = safeJsonParse(safeStorageGet('visionqc-v4725-naming-profiles'), []);
    return Array.isArray(items) && items.length ? items.map(sanitizeNamingProfile) : [state.namingProfile];
  }

  function loadNamingProfileFromSettings() {
    const profile = savedNamingProfiles()[Number($('#vq43-naming-saved')?.value || 0)];
    if (!profile) return showToast('저장된 규칙을 선택하세요.', true);
    state.namingProfile = sanitizeNamingProfile(profile);
    safeStorageSet(NAMING_PROFILE_KEY, JSON.stringify(state.namingProfile));
    state.namingPreview = null; state.namingPreviewError = ''; state.dashboardDate = '';
    rebuildModel(false); renderSettings(); bindPageControls();
    showToast('파일명 규칙을 불러왔습니다: ' + state.namingProfile.name);
  }

  function saveNamingProfileFromSettings({ silent = false } = {}) {
    const profiles = savedNamingProfiles();
    state.namingProfile = readNamingProfileFromSettings();
    safeStorageSet('visionqc-v4725-naming-profiles', JSON.stringify([
      ...profiles.filter(profile => profile.name !== state.namingProfile.name), state.namingProfile
    ]));
    state.dashboardDate = '';
    rebuildModel(false);
    state.namingPreview = null;
    state.namingPreviewError = '';
    safeStorageSet(NAMING_PROFILE_KEY, JSON.stringify(state.namingProfile));
    if (!silent) showToast('파일명 규칙을 이 브라우저에 저장했습니다.');
    renderSettings(); bindPageControls();
  }

  function namingProfileExportPayload(profile) {
    return {
      format:NAMING_PROFILE_FILE_FORMAT,
      schemaVersion:NAMING_PROFILE_FILE_SCHEMA_VERSION,
      exportedAt:new Date().toISOString(),
      profile:sanitizeNamingProfile(profile)
    };
  }

  function assertNamingProfileImport(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('JSON 최상위 형식이 올바르지 않습니다.');
    if (value.format !== NAMING_PROFILE_FILE_FORMAT) throw new Error('VisionQC 파일명 규칙 JSON이 아닙니다.');
    if (value.schemaVersion !== NAMING_PROFILE_FILE_SCHEMA_VERSION) throw new Error(`지원하지 않는 규칙 파일 버전입니다: ${value.schemaVersion ?? '-'}`);
    const profile = value.profile;
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error('규칙 데이터가 없습니다.');
    if (typeof profile.name !== 'string' || !profile.name.trim() || profile.name.length > 80) throw new Error('규칙 이름은 1~80자로 입력하세요.');
    if (typeof profile.delimiter !== 'string' || !profile.delimiter || profile.delimiter.length > 8) throw new Error('구분자는 1~8자로 입력하세요.');
    const integerInRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    if (!integerInRange(profile.version, 1, 9999)) throw new Error('규칙 버전은 1~9999의 정수여야 합니다.');
    for (const key of ['cellId','dateTime','date','time']) {
      if (!profile[key] || typeof profile[key] !== 'object' || Array.isArray(profile[key])) throw new Error(`${key} 규칙이 없습니다.`);
    }
    if (!['auto','token'].includes(profile.cellId.mode)) throw new Error('Cell ID 추출 방식이 올바르지 않습니다.');
    if (!['compact','split','token','legacy'].includes(profile.dateTime.mode)) throw new Error('날짜·시간 추출 방식이 올바르지 않습니다.');
    if (!['auto','token'].includes(profile.date.mode) || !['auto','token'].includes(profile.time.mode)) throw new Error('이전 날짜·시간 추출 방식이 올바르지 않습니다.');
    for (const key of ['cellId','dateTime','date','time']) {
      if (!integerInRange(profile[key].tokenIndex, 1, 999)) throw new Error(`${key} 토큰 번호는 1~999의 정수여야 합니다.`);
    }
    if (!integerInRange(profile.cellId.candidateLength, 1, 256) || !integerInRange(profile.cellId.extractLength, 1, 256)) throw new Error('Cell ID 길이는 1~256의 정수여야 합니다.');
    if (profile.cellId.extractLength > profile.cellId.candidateLength) throw new Error('Cell ID 추출 길이는 후보 전체 길이보다 클 수 없습니다.');
    if (typeof profile.cellId.requireLetter !== 'boolean') throw new Error('Cell ID 영문 포함 설정이 올바르지 않습니다.');
    return sanitizeNamingProfile(profile);
  }

  function safeNamingProfileFileName(profile) {
    const base = String(profile?.name || 'naming-profile').trim().replace(/[<>:"/\\|?*\u0000-\u001F]+/g, '_').replace(/[. ]+$/g, '').slice(0, 80) || 'naming-profile';
    return `VisionQC_${base}_v${profile.version}.json`;
  }

  function exportNamingProfileFromSettings() {
    const profile = readNamingProfileFromSettings();
    const blob = new Blob([JSON.stringify(namingProfileExportPayload(profile), null, 2)], { type:'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeNamingProfileFileName(profile);
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    showToast('현재 파일명 규칙 JSON 다운로드를 시작했습니다.');
  }

  async function importNamingProfileFile(input) {
    const file = input?.files?.[0];
    if (!file) return;
    try {
      if (file.size > 256 * 1024) throw new Error('규칙 JSON 파일은 256 KB 이하여야 합니다.');
      const profile = assertNamingProfileImport(JSON.parse((await file.text()).replace(/^\uFEFF/, '')));
      state.namingProfile = profile;
      safeStorageSet(NAMING_PROFILE_KEY, JSON.stringify(profile));
      state.namingPreview = null; state.namingPreviewError = ''; state.dashboardDate = '';
      rebuildModel(false); renderSettings(); bindPageControls();
      showToast(`파일명 규칙을 가져왔습니다: ${profile.name}`);
    } catch (error) {
      showToast('파일명 규칙을 가져오지 못했습니다: ' + (error?.message || error), true);
    } finally {
      if (input?.isConnected) input.value = '';
    }
  }

  async function previewNamingProfile() {
    const profile = readNamingProfileFromSettings();
    const raw = $('#vq43-naming-samples')?.value || '';
    const fileNames = raw.split(/\r?\n/).map((value) => value.trim()).filter(Boolean).slice(0, 200);
    state.namingProfile = profile;
    state.dashboardDate = ''; rebuildModel(false);
    safeStorageSet(NAMING_PROFILE_KEY, JSON.stringify(profile));
    state.namingPreview = null;
    state.namingPreviewError = '';
    if (!fileNames.length) {
      state.namingPreviewError = '미리보기할 파일명을 한 줄 이상 입력하세요.';
      renderSettings(); bindPageControls();
      return;
    }
    try {
      const response = await agentFetch('/api/naming/preview', { method:'POST', timeout:30000, body:{ profile, fileNames } });
      if (!response?.ok) throw new Error(response?.error || '규칙 검증에 실패했습니다.');
      state.namingPreview = response;
    } catch (error) {
      state.namingPreviewError = `Local Agent 미리보기: ${error.message || error}`;
    }
    renderSettings(); bindPageControls();
  }

  function logMaintenanceCard() {
    const value=state.logMaintenance, settings=value.settings, preview=value.preview;
    const busy=value.loading || !!state.simulationProgress?.running || !!state.simulationWorkspaceLoading;
    return `<section class="vq43-settings-card vq4817-maintenance"><div class="vq43-settings-title"><span class="vq43-settings-icon">▤</span><div><h3>진단 로그·임시 기록 정리</h3><p>Agent 진단 로그와 작업별 임시 진단 기록만 정리합니다. 검사 결과 CSV·Excel, DB, 이미지, Workspace는 유지합니다.</p></div></div><div class="vq4817-maintenance-controls"><label><input id="vq4817-auto-clean" type="checkbox" ${settings.automatic?'checked':''} ${busy?'disabled':''}> 자동 정리</label><label>보관 기간 <input id="vq4817-log-days" type="number" min="1" max="3650" value="${settings.retentionDays}" ${busy?'disabled':''}> 일</label><label>용량 한도 <input id="vq4817-log-mb" type="number" min="64" max="102400" value="${settings.maxMegabytes}" ${busy?'disabled':''}> MB</label><button class="vq43-btn" data-vq-action="maintenance-save" title="이 PC의 Agent에 보관 정책을 저장합니다. 검사·Runtime 로드 중에는 정리하지 않습니다." ${busy||!value.loaded?'disabled':''}>설정 저장</button><button class="vq43-btn" data-vq-action="maintenance-preview" title="삭제하지 않고 로그 사용량과 현재 정책에 따른 정리 가능 용량을 조회합니다." ${busy?'disabled':''}>사용량 조회</button><button class="vq43-btn vq43-btn-amber" data-vq-action="maintenance-clean" title="조회한 진단 기록만 정리합니다. 조회 후 변경됐거나 사용 중인 파일은 건너뜁니다." ${busy||!preview?.reclaimableFiles?'disabled':''}>${value.loading?'처리 중…':'정리 실행'}</button></div><div class="vq4817-maintenance-summary" role="status">${preview?`진단 기록 ${formatBytes(preview.totalBytes)} · ${numberText(preview.fileCount)}개 / 정리 가능 ${formatBytes(preview.reclaimableBytes)} · ${numberText(preview.reclaimableFiles)}개`:'사용량 조회를 누르면 정리 대상을 먼저 확인할 수 있습니다.'}${value.message?`<br>${escapeHtml(value.message)}`:''}${value.error?`<br><span class="vq43-red">${escapeHtml(value.error)}</span>`:''}</div><p class="vq43-input-meta">검사·Runtime 로드·분석 중에는 정리를 미룹니다. 용량 한도를 넘으면 오래된 일반 로그부터 정리하며, 사용 중인 파일은 유지합니다.</p></section>`;
  }

  async function runLogMaintenance(action) {
    const value=state.logMaintenance;if(value.loading)return;
    if(state.simulationProgress?.running||state.simulationWorkspaceLoading)return showToast('검사·Runtime 로드 완료 후 정리하세요.',true);
    const settings={automatic:$('#vq4817-auto-clean')?.checked??value.settings.automatic,retentionDays:Number($('#vq4817-log-days')?.value??value.settings.retentionDays),maxMegabytes:Number($('#vq4817-log-mb')?.value??value.settings.maxMegabytes)};
    if(action==='settings'&&(!Number.isInteger(settings.retentionDays)||settings.retentionDays<1||settings.retentionDays>3650||!Number.isInteger(settings.maxMegabytes)||settings.maxMegabytes<64||settings.maxMegabytes>102400))return showToast('보관 기간은 1~3650일, 용량 한도는 64~102400MB로 입력하세요.',true);
    if((action==='preview'||action==='clean')&&JSON.stringify(settings)!==JSON.stringify(value.settings))return showToast('변경한 보관 정책을 먼저 저장한 뒤 조회하세요.',true);
    const planId=value.preview?.planId;
    value.loading=true;value.error='';if(state.page==='settings')renderSettings();
    try{
      if(state.simulationAgent.status!=='connected')await pollSimulationAgentStatus();
      if(state.simulationAgent.status!=='connected'||state.simulationAgent.version!==EXPECTED_AGENT_VERSION)throw new Error(`Agent ${EXPECTED_AGENT_VERSION} 연결이 필요합니다.`);
      const body=action==='settings'?settings:action==='clean'?{planId}:{};
      const result=await agentFetch(`/api/maintenance/${action}`,{method:'POST',body,timeout:60000});
      if(!result?.ok)throw new Error(result?.error||'정리 응답을 확인하지 못했습니다.');
      if(result.settings)value.settings=result.settings;
      if(action==='preview'){value.preview=result;value.message='표시된 보관 정책으로 정리 대상을 조회했습니다.';}
      if(action==='settings'){value.preview=null;value.message='보관 정책을 저장했습니다.';}
      if(action==='clean'){value.preview=null;value.message=`${numberText(result.deletedFiles)}개 정리 · ${formatBytes(result.freedBytes)} 확보 · 사용 중/변경된 파일 ${numberText(result.skippedFiles)}개 유지`;}
    }catch(error){value.error=error.message||String(error);if(action!=='status')showToast(value.error,true);}
    finally{value.loading=false;value.loaded=true;if(state.page==='settings'){renderSettings();bindPageControls();}}
  }

  function renderSettings() {
    const model = state.model || { uniqueCellCount:0, misses:[], duplicates:[] };
    const positions = positionNames();
    const warningList = [...state.restoreWarnings, ...positions.flatMap((position) => (state.resultInputs[position]?.warnings || []).map((warning) => `${position}: ${warning}`)), ...state.ngWarnings];
    const ngCounts = Object.fromEntries(positions.map((position) => [position, state.ngImages.filter((image) => image.position === position).length]));
    const positionRows = positionDefs().map(def => `<div class="vq43-position-config-row"><input data-position-name-key="${escapeHtml(def.key)}" value="${escapeHtml(def.name)}" aria-label="Position 이름">${positionAliasesInput(def)}<button class="vq43-icon-btn" data-vq-action="position-remove" data-position-key="${escapeHtml(def.key)}" title="Position 제거" ${positionDefs().length<=1?'disabled':''}>×</button></div>`).join('');
    const ngRows = positions.map(position => {
      const count = ngCounts[position] || 0;
      const loading = state.loading === `ng:${position}`;
      const folder = state.ngFolderNames[position] || (count ? `${state.ngRootName || '선택된 루트'} / ${position}` : '폴더 미입력');
      return `<div class="vq43-ng-position-row" data-vq-position="${escapeHtml(position)}"><div class="vq43-position-label">${escapeHtml(position)}</div><div><div class="vq43-input-name">${escapeHtml(folder)}</div>${ngSourceListHtml(position)}<div class="vq43-input-meta">실제 NG 이미지 ${numberText(count)}개</div></div><button class="vq43-btn vq43-btn-amber" data-vq-action="choose-ng-position" ${state.loading?'disabled':''}>${loading?'읽는 중...':count?'폴더 추가':'폴더 선택'}</button><button class="vq43-btn" data-vq-action="choose-ng-csv" ${state.loading?'disabled':''}>Cell ID CSV</button>${count||state.ngFolderNames[position]?'<button class="vq43-icon-btn" data-vq-action="remove-ng-position" title="해당 Position NG 경로 제거">×</button>':'<span></span>'}</div>`;
    }).join('');
    $('#vq43-page').innerHTML = `
      <div class="vq43-content"><div class="vq43-topline"><div><div class="vq43-eyebrow" style="color:#22d3ee">Input & Configuration</div><h1 class="vq43-title">분석 Input 설정</h1><p class="vq43-subtitle">Position 목록은 Simulation · Main · Analysis · 실제 NG 경로에 공통 적용됩니다.</p></div><button class="vq43-btn vq43-btn-red" data-vq-action="clear-inputs">Input 전체 초기화</button></div>
        <div class="vq4812-settings-grid"><div class="vq4812-settings-left">
        <section class="vq43-settings-card"><div class="vq43-settings-title"><span class="vq43-settings-icon green">✓</span><div><h3>분석 준비 상태</h3><p>현재 입력 데이터의 집계 결과</p></div></div><div class="vq43-ready-grid"><div><span>결과 Position</span><b>${positions.filter((position)=>state.resultInputs[position]).length} / ${positions.length}</b></div><div><span>고유 Cell</span><b>${numberText(model.uniqueCellCount)}</b></div><div><span>실제 NG 고유값</span><b>${numberText(model.actualUniqueCount || 0)}</b></div><div><span>CSV 매칭</span><b class="vq43-blue">${numberText(model.matchedActualCount || 0)}</b></div><div><span>미매칭</span><b class="vq43-red">${numberText(model.unmatchedActualCount || 0)}</b></div><div><span>미검</span><b class="vq43-amber">${numberText(analysisMissCount(model))}</b></div></div>${model.actualUniqueCount ? matchDiagnostic(model) : ''}</section>
        <section class="vq43-settings-card"><div class="vq43-settings-title"><span class="vq43-settings-icon cyan">${railIconSvg('settings')}</span><div><h3>1. Position 구성</h3><p>대표 이름은 표시·저장에, 별칭은 데이터 매칭에 사용합니다. 별칭은 쉼표로 구분하며 입력 후 다른 곳을 누르면 저장됩니다.</p></div></div><div class="vq43-position-config-list">${positionRows}</div><div class="vq43-position-add-row"><input id="vq43-new-position-name" placeholder="대표 이름: TCA"><input id="vq43-new-position-aliases" placeholder="별칭: CA(TOP), CA_TOP" title="선택 사항. 쉼표로 여러 별칭을 구분합니다."><button class="vq43-btn vq43-btn-blue" data-vq-action="position-add">+ Position 추가</button></div></section>
        <section class="vq43-settings-card"><div class="vq43-settings-title"><span class="vq43-settings-icon amber">▣</span><div><h3>2. 실제 최종 NG 이미지 경로</h3><p>다른 경로의 폴더를 추가할 수 있습니다. ×는 해당 폴더 등록만 해제합니다. 시뮬레이션 시작 전 모든 등록 폴더를 다시 읽습니다.</p></div><button class="vq43-btn vq43-btn-amber" data-vq-action="choose-ng-folder" title="기존 실제 NG 입력을 선택한 전체 루트로 교체합니다." ${state.loading?'disabled':''}>${state.loading==='ng'?'◌ 전체 루트 읽는 중...':'▣ 전체 NG 루트 선택'}</button><button class="vq43-btn vq43-btn-amber" data-vq-action="add-ng-folder" title="기존 입력을 유지하고 전체 NG 루트를 추가합니다. 이름이 같아도 다른 경로의 폴더는 각각 추가됩니다. 같은 폴더를 다시 선택하면 다시 읽습니다." ${state.loading?'disabled':''}>＋ 전체 NG 루트 추가</button></div>${ngSourceListHtml()}<div class="vq43-ng-position-list">${ngRows}</div></section>
        <section class="vq43-settings-card"><div class="vq43-settings-title"><span class="vq43-settings-icon">▦</span><div><h3>3. Position별 시뮬레이션 결과 파일</h3><p>CSV 또는 XLSX · Cell ID, Total_result, Tool_result, Tool_score 열 자동 인식</p></div></div><div class="vq43-input-list">${positions.map(resultInputRow).join('')}</div></section>
        </div><div class="vq4812-settings-right">
        ${namingProfileCardHtml()}
        ${exclusionSettingsCard()}
        </div></div>
        ${logMaintenanceCard()}
        <section class="vq43-settings-card"><div class="vq43-settings-title"><span class="vq43-settings-icon green">▤</span><div><h3>SQLite 분석 이력</h3><p>CSV 분석 결과를 명시적으로 영구 저장합니다. 원본 이미지 파일은 복사하지 않고 FullPath·Cell ID·결과·Tool Score·파일명 규칙만 보관합니다.</p></div><button class="vq43-btn vq43-btn-green" data-vq-action="save-csv-history" ${state.historyImporting || !(state.remoteAnalysis?analysisRecordCount(state.model):Object.values(state.resultInputs || {}).some(input=>input?.rows?.length))?'disabled':''}>${state.historyImporting?'SQLite 저장 중...':'현재 CSV 이력 저장'}</button></div></section>
        ${(warningList.length || (model.duplicateCount ?? model.duplicates.length)) ? `<section class="vq43-warning"><strong>⚠ 확인 필요</strong>${warningList.map((warning)=>`<div>• ${escapeHtml(warning)}</div>`).join('')}${(model.duplicateCount ?? model.duplicates.length)?`<div>• 중복 Cell ID + Position ${numberText((model.duplicateCount ?? model.duplicates.length))}건: 하나라도 NG이면 NG로 통합하고 Score 원본 행은 유지합니다.</div>`:''}</section>`:''}
      </div>`;
    if (!state.logMaintenance.loaded && !state.logMaintenance.loading && state.simulationAgent.status === 'connected') queueMicrotask(() => runLogMaintenance('status'));
  }

  function resultInputRow(position) {
    const input = state.resultInputs[position], loading = state.loading === `result:${position}`;
    const meta=input?.remote?`${numberText(input.rowCount)}행 · Agent 분석 · Tool ${state.model?.positionToolSummaries?.find(p=>p.position===position)?.tools.length||0}개`:`${numberText(input?.rows.length||0)}행 · ${formatBytes(input?.fileSize||0)} · Tool ${Object.keys(input?.rows[0]?.tools || {}).length}개`;
    return `<div class="vq43-input-row" data-vq-position="${escapeHtml(position)}"><div class="vq43-position-label">${escapeHtml(position)}</div><div>${input?`<div class="vq43-input-name">${escapeHtml(input.fileName)}</div><div class="vq43-input-meta">${meta}</div>`:'<div class="vq43-input-name" style="color:#475569">결과 파일 미입력</div>'}</div><div><button class="vq43-btn vq43-btn-blue" data-vq-action="choose-result" data-vq-tooltip="CSV와 XLSX를 여러 개 선택할 수 있습니다. 선택한 Position에만 적용하며 해당 칸의 기존 파일을 교체합니다. Agent 연결 시 변경한 Position만 새로 읽고 집계하며 다른 Position의 결과는 유지합니다. XLSX는 파일당 50MB 이하·첫 시트만 읽습니다. Agent 미연결 시 선택 파일 합계 50MB 이하를 브라우저에서 읽습니다." title="CSV / XLSX 다중 선택 · 선택한 Position에 적용" ${state.loading?'disabled':''}>${loading?'읽는 중...':'파일 선택'}</button></div>${input?'<button class="vq43-icon-btn" data-vq-action="remove-result" title="제거">×</button>':'<span></span>'}</div>`;
  }

  function resetChartModalView() {
    state.chartModalZoom = 1;
    state.chartModalPanX = 0;
    state.chartModalPanY = 0;
    state.chartModalDragging = false;
    applyChartModalTransform();
  }

  function applyChartModalTransform() {
    const canvas = $('#vq43-chart-modal-canvas');
    const indicator = $('#vq43-chart-modal-zoom-value');
    if (canvas) canvas.style.transform = `translate(${state.chartModalPanX}px, ${state.chartModalPanY}px) scale(${state.chartModalZoom})`;
    if (indicator) indicator.textContent = `${Math.round(state.chartModalZoom * 100)}%`;
  }

  function openChartModal() {
    if (!state.analysisPoints.length) return showToast('확대할 Score 데이터가 없습니다.', true);
    resetChartModalView();
    renderChartModal();
  }

  function renderChartModal() {
    const modal = $('#vq43-chart-modal');
    const points = state.analysisPoints;
    if (!modal || !points.length) return;
    modal.innerHTML = `<div class="vq43-chart-modal-card"><div class="vq43-chart-modal-head"><div><small>Expanded Score Chart</small><strong>${escapeHtml(state.analysisPosition === 'ALL' ? '전체 Position' : state.analysisPosition)} · ${escapeHtml(state.analysisTool)}</strong></div><div><span id="vq43-chart-modal-zoom-value">100%</span><button type="button" data-vq-action="chart-modal-reset">원위치</button><button type="button" class="vq43-close" data-vq-action="close-chart-modal">×</button></div></div><div id="vq43-chart-modal-viewport" class="vq43-chart-modal-viewport"><div id="vq43-chart-modal-canvas" class="vq43-chart-modal-canvas">${scatterSvg(points,{width:1800,height:720,large:true,interactive:true})}</div><div class="vq43-chart-modal-help">휠: 확대/축소 · 빈 공간 드래그: 이동 · 점 클릭: 실제 NG 이미지 보기</div><div id="vq43-chart-tooltip" class="vq43-chart-tooltip"></div></div></div>`;
    modal.classList.add('open');
    applyChartModalTransform();
    bindChartModalControls();
  }

  function bindChartModalControls() {
    const modal = $('#vq43-chart-modal');
    const viewport = $('#vq43-chart-modal-viewport');
    const canvas = $('#vq43-chart-modal-canvas');
    const tooltip = $('#vq43-chart-tooltip');
    if (!modal || !viewport || !canvas) return;
    modal.querySelector('[data-vq-action="close-chart-modal"]')?.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); closeChartModal(); });
    modal.querySelector('[data-vq-action="chart-modal-reset"]')?.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); resetChartModalView(); });
    modal.querySelector('.vq43-chart-modal-card')?.addEventListener('click', (event) => event.stopPropagation());
    modal.onclick = (event) => { if (event.target === modal) closeChartModal(); };
    viewport.addEventListener('wheel', (event) => {
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const previous = state.chartModalZoom;
      const next = Math.max(0.75, Math.min(5, previous * (event.deltaY < 0 ? 1.14 : 1 / 1.14)));
      state.chartModalPanX = px - (px - state.chartModalPanX) * (next / previous);
      state.chartModalPanY = py - (py - state.chartModalPanY) * (next / previous);
      state.chartModalZoom = next;
      applyChartModalTransform();
    }, { passive:false });
    viewport.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest?.('.vq43-scatter-point') || event.target.closest?.('button')) return;
      state.chartModalDragging = true;
      state.chartModalDragStartX = event.clientX - state.chartModalPanX;
      state.chartModalDragStartY = event.clientY - state.chartModalPanY;
      viewport.setPointerCapture?.(event.pointerId);
      viewport.classList.add('dragging');
    });
    viewport.addEventListener('pointermove', (event) => {
      if (!state.chartModalDragging) return;
      state.chartModalPanX = event.clientX - state.chartModalDragStartX;
      state.chartModalPanY = event.clientY - state.chartModalDragStartY;
      applyChartModalTransform();
    });
    const endDrag = (event) => {
      state.chartModalDragging = false;
      viewport.classList.remove('dragging');
      try { viewport.releasePointerCapture?.(event.pointerId); } catch (_) { /* already released */ }
    };
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);
    modal.querySelectorAll('.vq43-scatter-point').forEach((dot) => {
      const show = (event) => {
        const point = state.analysisPointMap.get(dot.dataset.vqPointKey || '');
        if (!point || !tooltip) return;
        tooltip.innerHTML = `<strong>${escapeHtml(point.cellId)}</strong><span>${escapeHtml(point.position)} · ${point.result} · Score ${point.score.toFixed(4)}</span>${point.hasCsvImage?'<em>클릭하면 CSV FullPath 원본 이미지 표시</em>':point.hasActualImage?'<em>클릭하면 실제 NG 이미지 표시</em>':'<em>CSV 경로·매칭 실제 NG 이미지 없음</em>'}`;
        tooltip.style.left = `${event.clientX - viewport.getBoundingClientRect().left + 14}px`;
        tooltip.style.top = `${event.clientY - viewport.getBoundingClientRect().top + 14}px`;
        tooltip.classList.add('show');
      };
      dot.addEventListener('pointerenter', show);
      dot.addEventListener('pointermove', show);
      dot.addEventListener('pointerleave', () => tooltip?.classList.remove('show'));
      dot.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); openScorePointImage(dot.dataset.vqPointKey || ''); });
      dot.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openScorePointImage(dot.dataset.vqPointKey || ''); } });
    });
  }

  function closeChartModal() {
    const modal = $('#vq43-chart-modal');
    modal?.classList.remove('open');
    if (modal) modal.innerHTML = '';
    resetChartModalView();
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 ** 2) return `${(bytes/1024).toFixed(1)} KB`;
    return `${(bytes/1024**2).toFixed(1)} MB`;
  }


  function startModalSession() {
    state.agentViewerRequest++;
    state.toolNgViewer = null;
    state.modalImageView = 'source';
    state.modalOverlayTool = null;
    state.modalOverlayPath = '';
    resetModalView();
  }

  function resetModalView() {
    state.modalZoom = 1;
    state.modalPanX = 0;
    state.modalPanY = 0;
    state.modalPanAnchor = null;
    state.modalDragging = false;
    applyModalTransform();
  }

  function applyModalTransform() {
    const image = $('#vq43-modal-zoom-image');
    const indicator = $('#vq43-modal-zoom-value');
    if (image) image.style.transform = `translate(${state.modalPanX}px, ${state.modalPanY}px) scale(${state.modalZoom})`;
    if (indicator) indicator.textContent = `${Math.round(state.modalZoom * 100)}%`;
  }

  function modalImageFitSize(image) {
    if (!image.naturalWidth || !image.naturalHeight) return null;
    const fit = Math.min(image.clientWidth / image.naturalWidth, image.clientHeight / image.naturalHeight);
    if (!fit) return null;
    return {width:fit * image.naturalWidth, height:fit * image.naturalHeight};
  }

  function bindModalImageControls() {
    const viewport = $('#vq43-modal-viewport');
    const image = $('#vq43-modal-zoom-image');
    if (!viewport || !image) return;
    // Track the viewport center in fitted-image coordinates across different aspect ratios.
    function rememberAnchor() {
      const size = modalImageFitSize(image);
      if (size) state.modalPanAnchor = {x:state.modalPanX / size.width, y:state.modalPanY / size.height};
    }
    const restoreAnchor = () => {
      if (!image.isConnected || !state.modalPanAnchor) return;
      const size = modalImageFitSize(image);
      if (!size) return;
      state.modalPanX = Math.round(state.modalPanAnchor.x * size.width);
      state.modalPanY = Math.round(state.modalPanAnchor.y * size.height);
      applyModalTransform();
    };
    image.addEventListener('load', restoreAnchor);
    if (image.complete) restoreAnchor();
    viewport.addEventListener('wheel', (event) => {
      event.preventDefault();
      const previous = state.modalZoom;
      const factor = event.deltaY < 0 ? 1.16 : 1 / 1.16;
      state.modalZoom = Math.max(1, Math.min(8, previous * factor));
      if (state.modalZoom === 1) { state.modalPanX = 0; state.modalPanY = 0; state.modalPanAnchor = null; }
      applyModalTransform();
    }, { passive: false });
    viewport.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest?.('button')) return;
      state.modalDragging = true;
      state.modalDragStartX = event.clientX - state.modalPanX;
      state.modalDragStartY = event.clientY - state.modalPanY;
      viewport.setPointerCapture?.(event.pointerId);
      viewport.classList.add('dragging');
    });
    viewport.addEventListener('pointermove', (event) => {
      if (!state.modalDragging) return;
      state.modalPanX = event.clientX - state.modalDragStartX;
      state.modalPanY = event.clientY - state.modalDragStartY;
      rememberAnchor();
      applyModalTransform();
    });
    const endDrag = (event) => {
      state.modalDragging = false;
      viewport.classList.remove('dragging');
      try { viewport.releasePointerCapture?.(event.pointerId); } catch (_) { /* already released */ }
    };
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);
    viewport.addEventListener('dblclick', resetModalView);
  }

  function toolNgViewerItem(row, viewer, index) {
    const path=String(row.originalFullPath||row.fullPath||'');
    const tools=Array.isArray(row.tools)?Object.fromEntries(row.tools.map(tool=>[tool.tool,tool])):row.tools||{};
    const source={...row,fullPath:path,tools};
    return {key:`tool-ng:${row.imageId??index}`,cellId:row.cellId,position:viewer.position,
      label:`${viewer.tool} NG · ${viewer.date||'전체 날짜'} · Threshold ${viewer.threshold.toFixed(2)}`,
      record:{cellId:row.cellId,position:viewer.position,tools,sourceRows:[source],totalResult:row.totalResult},
      images:csvImagesForRecord({sourceRows:[source]}),overlayImages:overlayImagesForRecord({tools})};
  }

  async function loadToolNgViewerPage(viewer, direction=0) {
    if(viewer.loading)return;
    viewer.loading=true;
    try{
      let page;
      if(viewer.remote){
        if(state.remoteAnalysis!==viewer.remote)throw new Error('분석 결과가 변경되었습니다. 다시 이미지 보기를 누르세요.');
        const afterId=direction<0?viewer.page.firstId:direction>0?viewer.page.lastId:0;
        const result=await analysisApi('tool-images',{analysisId:viewer.remote.analysisId,date:viewer.date,position:viewer.position,tool:viewer.tool,afterId,pageSize:50,previous:direction<0});
        if(!result?.page)throw new Error(result?.error||'NG 이미지 조회가 끝난 뒤 다시 시도하세요.');page=result.page;
      }else{
        const offset=direction<0?Math.max(0,viewer.offset-50):direction>0?viewer.offset+viewer.page.records.length:0;
        page={records:viewer.local.slice(offset,offset+50),hasPrevious:offset>0,hasMore:offset+50<viewer.local.length,offset};
      }
      if(state.toolNgViewer!==viewer)return;
      if(!page.records?.length){if(direction)showModalBoundary(direction);else showToast('현재 조건의 검사 이미지 경로가 없습니다. CSV FullPath를 확인하세요.',true);return;}
      viewer.offset=page.offset??(direction<0?Math.max(0,viewer.offset-page.records.length):direction>0?viewer.offset+(viewer.page?.records.length||0):0);
      viewer.page=page;
      state.modalSequence=page.records.map((row,index)=>toolNgViewerItem(row,viewer,viewer.offset+index));
      state.modalSequenceKind='Tool NG';state.modalSequenceIndex=direction<0?state.modalSequence.length-1:0;
      state.modalItem=state.modalSequence[state.modalSequenceIndex];state.modalMissKey=null;state.modalIndex=0;
      renderModal();
    }catch(error){if(state.toolNgViewer===viewer)showToast(error.message,true);}
    finally{viewer.loading=false;}
  }

  async function openToolNgViewer(position,tool) {
    startModalSession();
    const viewer={position,tool,date:state.dashboardDate||'',threshold:getThreshold(position,tool),remote:state.remoteAnalysis,offset:0,page:null,loading:false,local:[]};
    state.toolNgViewer=viewer;
    if(!viewer.remote){
      for(const record of (state.dashboardModel||state.model)?.records||[]){
        if(record.position!==position||record.tools[tool]?.result!=='NG')continue;
        for(const row of record.sourceRows||[]){
          const observation=row.tools?.[tool],path=row.originalFullPath||row.fullPath;
          if(path&&observation?.result==='NG'&&(!Number.isFinite(observation.score)||observation.score>=viewer.threshold))viewer.local.push(row);
        }
      }
    }
    await loadToolNgViewerPage(viewer);
  }

  async function openMissModal(key, preserveView = false) {
    if (!preserveView) startModalSession();
    state.toolNgViewer=null;
    const model = state.page === 'main' ? state.dashboardModel : state.model;
    const misses = (model?.misses || []).filter((item) => item.position === state.selectedMissPosition);
    const miss = misses.find((item) => item.key === key);
    if (!miss) return;
    const request=++state.agentViewerRequest;
    if(state.remoteAnalysis&&!miss.hydrated){
      try{await hydrateAgentMiss(miss);}catch(error){showToast(error.message,true);return;}
      if(request!==state.agentViewerRequest)return;
    }
    state.modalMissKey = key;
    state.modalSequence = misses.map((item) => ({ ...item, images:missViewerImages(item), overlayImages:overlayImagesForRecord(item.record), label:'Missed Actual NG' }));
    state.modalSequenceIndex = state.modalSequence.findIndex((item) => item.key === key);
    state.modalSequenceKind = '미검';
    state.modalItem = state.modalSequence[state.modalSequenceIndex];
    state.modalIndex = 0;
    renderModal();
  }

  function missViewerImages(item) {
    const rows = item.record?.sourceRows || [];
    const actual = item.images.filter(image => !image.csvOnly);
    const csv = csvImagesForRecord(item.record);
    const images = actual.length ? [...actual, ...csv.filter(image => image.viewKind === 'crop')] : csv;
    if (!rows.length) return images;
    const byPath = new Map(), byName = new Map();
    const remember = (map, key, row) => {
      if (key && map.get(key) !== row) map.set(key, map.has(key) ? null : row);
    };
    for (const row of rows) {
      for (const file of csvImagesForRecord({sourceRows:[row]})) {
        remember(byPath, viewerImagePathKey(file), row);
        remember(byName, viewerImageBaseName(file), row);
      }
    }
    return images.map(image => {
      const path = viewerImagePathKey(image);
      const row = byPath.has(path) ? byPath.get(path) : byName.get(viewerImageBaseName(image));
      return {...image, observation:row, observationOverlays:row ? overlayImagesForRecord(row) : []};
    });
  }

  function viewerImagePathKey(image) {
    return String(image?.fullPath || image?.relativePath || image?.name || '')
      .trim().replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase();
  }

  function viewerImageBaseName(image) {
    return viewerImagePathKey(image).split('\\').pop() || '';
  }

  function mergeScoreViewerImages(csvImages, actualImages) {
    const merged = [];
    [...(csvImages || []), ...(actualImages || []).filter(image=>!image.csvOnly)].forEach((candidate) => {
      const candidateView = candidate?.viewKind === 'crop' ? 'crop' : 'source';
      const candidatePath = viewerImagePathKey(candidate);
      const candidateName = viewerImageBaseName(candidate);
      const index = merged.findIndex((existing) => {
        const existingView = existing?.viewKind === 'crop' ? 'crop' : 'source';
        if (existingView !== candidateView) return false;
        const existingPath = viewerImagePathKey(existing);
        const bothAbsolute = csvFullPathValue(existingPath) && csvFullPathValue(candidatePath);
        return !!candidatePath && (existingPath === candidatePath || (!bothAbsolute && !!candidateName && viewerImageBaseName(existing) === candidateName));
      });
      if (index < 0) {
        merged.push({ ...candidate, viewKind:candidateView });
        return;
      }
      const existing = merged[index];
      merged[index] = {
        ...existing,
        ...candidate,
        viewKind:candidateView,
        fullPath:existing.fullPath || candidate.fullPath || '',
        relativePath:existing.relativePath || candidate.relativePath || candidate.fullPath || '',
        historyLookupPath:existing.historyLookupPath || candidate.historyLookupPath || '',
        name:existing.name || candidate.name || '',
        key:candidate.key || existing.key,
        file:candidate.file || existing.file,
        fileHandle:candidate.fileHandle || existing.fileHandle,
        rootHandleKey:candidate.rootHandleKey || existing.rootHandleKey,
        actualNg:Boolean(existing.actualNg || candidate.actualNg)
      };
    });
    return merged;
  }

  function scorePointMedia(point) {
    const grouped = state.model?.recordMap.get(point?.recordKey);
    if (!grouped) return null;
    const source = grouped.sourceRows?.[point.sourceRowIndex];
    if (!source) return null;
    // A plotted observation must never borrow another image's score or overlay.
    const record = { ...grouped, sourceRows:[source], tools:source.tools, totalResult:source.totalResult };
    const csvImages = csvImagesForRecord(record);
    const candidates = state.model?.actualMap.get(point.recordKey) || [];
    const actualImages = candidates.filter(image => csvImages.some(csv => viewerImagePathKey(csv) === viewerImagePathKey(image)) ||
      (grouped.sourceRows.length === 1 && candidates.length === 1 && (!csvImages.length || viewerImageBaseName(csvImages[0]) === viewerImageBaseName(image))));
    return {
      record,
      csvImages,
      actualImages,
      images:mergeScoreViewerImages(csvImages, actualImages),
      overlayImages:overlayImagesForRecord(record)
    };
  }

  async function hydrateAgentScorePoint(point) {
    const remote=state.remoteAnalysis;if(!remote||point.hydrated)return;
    const page=(await analysisApi('detail',{analysisId:remote.analysisId,day:String(point.captureTimestamp||'').slice(0,10),cellId:point.cellId,position:point.position,afterId:Number(point.imageId)-1,pageSize:1})).page;
    if(state.remoteAnalysis!==remote||!state.analysisPointMap.has(point.key))return;
    const source=page?.records?.find(row=>Number(row.imageId)===Number(point.imageId));
    if(!source)throw new Error('선택한 검사 원본을 찾지 못했습니다. 분석을 다시 조회하세요.');
    source.tools=Object.fromEntries((source.tools||[]).map(tool=>[tool.tool,tool]));
    state.model.recordMap.set(point.recordKey,{key:point.recordKey,cellId:point.cellId,position:point.position,tools:source.tools,sourceRows:[source],totalResult:source.totalResult});
    state.model.actualMap.set(point.recordKey,state.ngImages.filter(image=>image.position===point.position&&image.cellId===point.cellId&&(image.csvOnly||dashboardDateForImage(image)===String(point.captureTimestamp||'').slice(0,10))));
    point.hydrated=true;
  }

  async function openScorePointImage(pointKey, options = {}) {
    if (!options.preserveView) startModalSession();
    state.toolNgViewer=null;
    const point = state.analysisPointMap.get(pointKey);
    if (!point) return;
    const request=++state.agentViewerRequest;
    if(state.remoteAnalysis&&!point.hydrated){
      try{await hydrateAgentScorePoint(point);}catch(error){showToast(error.message,true);return;}
      if(request!==state.agentViewerRequest)return;
    }
    const media = scorePointMedia(point);
    if (!media) return;
    const { record, csvImages, images, overlayImages } = media;
    if (!images.length && !overlayImages.length) return showToast('CSV FullPath, 실제 NG 이미지 또는 Heatmap Overlay가 없습니다.', true);
    const pointIndex = state.analysisPoints.findIndex((candidate) => candidate.key === point.key);
    const modalKey = `score:${point.key}`;
    state.modalMissKey = null;
    state.modalSequenceKind = '';
    state.modalSequenceIndex = -1;
    state.modalSequence = [];
    state.modalItem = { key:modalKey, scorePointKey:point.key, scorePointIndex:pointIndex, cellId: point.cellId, position: point.position, record, images, overlayImages, label: csvImages.length ? '검사 원본 이미지' : 'Actual NG Image' };
    state.modalIndex = 0;
    renderModal();
    if (!overlayImages.length) hydrateModalOverlaysFromHistory(record, state.modalItem);
  }

  function csvImagesForRecord(record) {
    const sourcePaths = new Set();
    const cropPaths = new Set();
    const images = [];
    (record?.sourceRows || []).forEach((row) => {
      const storedSourcePath = String(row.originalFullPath || row.fullPath || '').trim();
      const sourcePath = originalPathForViewer(storedSourcePath);
      const cropPath = String(row.processedPath || '').trim();
      if (sourcePath && !sourcePaths.has(sourcePath.toLowerCase())) {
        sourcePaths.add(sourcePath.toLowerCase());
        images.push({ fullPath:sourcePath, relativePath:sourcePath, historyLookupPath:storedSourcePath, name:sourcePath.split(/[\\/]/).pop() || sourcePath, kind:'원본', viewKind:'source' });
      }
      if (cropPath && cropPath.toLowerCase() !== sourcePath.toLowerCase() && !cropPaths.has(cropPath.toLowerCase())) {
        cropPaths.add(cropPath.toLowerCase());
        images.push({ fullPath:cropPath, relativePath:cropPath, name:cropPath.split(/[\\/]/).pop() || cropPath, kind:'Crop', viewKind:'crop' });
      }
    });
    return images;
  }

  function configuredOriginalImageRootsForViewer() {
    const form = ensureSimulationForm();
    const roots = [];
    const seen = new Set();
    const addAll = (items) => normalizeImageRoots(items, '').forEach((path) => {
      const normalized = String(path || '').trim().replace(/[\\/]+$/, '');
      const key = normalized.toLowerCase();
      if (!normalized || seen.has(key)) return;
      seen.add(key);
      roots.push(normalized);
    });
    addAll(form.integrated?.keywordInputRoots || form.integrated?.keywordInputRoot || '');
    addAll(form.green?.keywordInputRoots || form.green?.keywordInputRoot || '');
    Object.values(form.positions || {}).forEach((position) => {
      addAll(imageRootsForPosition(position, 'blueImageRoot'));
      addAll(imageRootsForPosition(position, 'greenImageRoot'));
    });
    return roots;
  }

  function inputRootTagForViewer(inputRoot, index) {
    const normalized = String(inputRoot || '').trim().replace(/[\\/]+$/, '');
    const name = (normalized.split(/[\\/]/).pop() || 'Root').replace(/[<>:"/\\|?*]/g, '_');
    return `Source_${String(index + 1).padStart(2, '0')}_${name || 'Root'}`;
  }

  function originalPathForViewer(path) {
    const storedPath = String(path || '').trim();
    if (!storedPath || !/[\\/]_?VisionQC_(?:Integrated_Images|BlueCrop_Temp)[\\/]/i.test(storedPath)) return storedPath;
    const parts = storedPath.replace(/\//g, '\\').split('\\').filter(Boolean);
    const sourceIndex = parts.findIndex((part) => /^Source_\d{2}_/i.test(part));
    if (sourceIndex < 0 || sourceIndex >= parts.length - 1) return storedPath;
    const tag = parts[sourceIndex].toLowerCase();
    const roots = configuredOriginalImageRootsForViewer();
    const rootIndex = roots.findIndex((root, index) => inputRootTagForViewer(root, index).toLowerCase() === tag);
    if (rootIndex < 0) return storedPath;
    const root = roots[rootIndex];
    return `${root}\\${parts.slice(sourceIndex + 1).join('\\')}`;
  }

  function modalImagesForView(miss, view) {
    const preferred = view ?? state.modalImageView;
    const images = Array.isArray(miss?.images) ? miss.images : [];
    const filtered = images.filter((image) => preferred === 'crop' ? image?.viewKind === 'crop' : image?.viewKind !== 'crop');
    if (view !== undefined) return filtered;
    if (preferred === 'crop' && filtered.some(image => image.observation)) {
      const sources = images.filter(image => image.viewKind !== 'crop');
      const crops = new Map(filtered.filter(image => image.observation).map(image => [image.observation,image]));
      const paired = sources.map(image => crops.get(image.observation) || image);
      const used = new Set(paired);
      return paired.concat(filtered.filter(image => !used.has(image)));
    }
    return filtered.length ? filtered : images;
  }

  function overlayImagesForRecord(record) {
    const seen = new Set();
    const tools = record?.tools || record?.Tools || {};
    return Object.entries(tools).map(([name, tool]) => {
      const fullPath = String(tool?.overlayPath ?? tool?.OverlayPath ?? '').trim();
      const toolName = String(tool?.tool ?? tool?.Tool ?? name).trim() || 'Green Tool';
      if (!fullPath || seen.has(fullPath.toLowerCase())) return null;
      seen.add(fullPath.toLowerCase());
      return { fullPath, relativePath:fullPath, name:`${toolName} Heatmap Overlay`, kind:'Heatmap Overlay', toolName };
    }).filter(Boolean);
  }
  async function hydrateModalOverlaysFromHistory(record, modalItem) {
    const image = csvImagesForRecord(record)[0];
    const fullPath = image?.historyLookupPath || image?.fullPath || '';
    if (!fullPath) return;
    const source = record.sourceRows?.length === 1 ? record.sourceRows[0] : null;
    const captureDate = source ? dashboardDateForRow(source) : '';
    try {
      const data = await agentFetch('/api/history/search', {
        method:'POST', timeout:30000,
        body:{ positionDefinitions:positionDefinitions(), fullPath, position:record.position || '', workspaceKey:source?.workspaceKey || '', fromDate:captureDate, toDate:captureDate, sourceTypes:PERSISTED_HISTORY_SOURCE_TYPES, page:1, pageSize:10 }
      });
      if (!data?.ok || state.modalItem !== modalItem) return;
      const item = (data.items || []).find((candidate) => {
        if (String(candidate.fullPath || '').toLowerCase() !== fullPath.toLowerCase()) return false;
        // Same path can have results from several Workspaces/runs. Never attach a different observation's overlay.
        return !source || Object.values(source.tools || {}).every(tool => {
          if (!Number.isFinite(tool.score)) return true;
          const saved = (candidate.tools || []).find(other => other.tool === tool.tool);
          return saved && Number.isFinite(saved.score) && Math.abs(saved.score - tool.score) <= 0.000001 && normalizeResult(saved.result) === tool.result;
        });
      });
      const overlays = (item?.tools || []).filter((tool) => tool.overlayPath).map((tool) => ({
        fullPath:String(tool.overlayPath), relativePath:String(tool.overlayPath), name:`${tool.tool} Heatmap Overlay`, kind:'Heatmap Overlay', toolName:String(tool.tool || 'Green Tool')
      }));
      if (!overlays.length) return;
      state.modalItem.overlayImages = overlays;
      renderModal();
    } catch (_) {
      // CSV 단독 분석처럼 SQLite 연결이 없는 경우에도 기존 이미지 확인 기능은 그대로 유지한다.
    }
  }


  function modalImageSwitcherHtml(sourceImages, cropImages, overlayImages, selectedOverlay, baseImage) {
    if (!sourceImages.length && !cropImages.length && !overlayImages.length) return '';
    const original = '<button type="button" data-vq-action="modal-original-image" class="' + (!selectedOverlay && baseImage && baseImage.viewKind !== 'crop' ? 'active' : '') + '" ' + (sourceImages.length ? '' : 'disabled') + '>원본</button>';
    const crop = cropImages.length ? '<button type="button" data-vq-action="modal-crop-image" class="' + (!selectedOverlay && baseImage?.viewKind === 'crop' ? 'active' : '') + '">Crop</button>' : '';
    const overlays = overlayImages.map((overlay) => '<button type="button" data-vq-action="modal-overlay-image" data-vq-modal-overlay="' + escapeHtml(overlay.fullPath) + '" class="' + (selectedOverlay?.fullPath === overlay.fullPath ? 'active' : '') + '">' + escapeHtml(overlay.toolName || 'Tool') + ' Heatmap</button>').join('');
    return '<div class="vq43-modal-image-switcher">' + original + crop + overlays + '</div>';
  }

  function renderModal() {
    const modal = $('#vq43-modal');
    const miss = state.modalItem;
    if (!miss) return closeModal();
    if (state.modalUrl?.startsWith('blob:')) URL.revokeObjectURL(state.modalUrl);
    state.modalDragging = false;
    const baseImages = modalImagesForView(miss);
    state.modalIndex = Math.max(0, Math.min(Math.max(0, baseImages.length - 1), state.modalIndex));
    const baseImage = baseImages[state.modalIndex];
    const overlayImages = (baseImage?.observationOverlays ?? miss.overlayImages ?? []).filter(item => !miss.failedOverlayPaths?.has(item.fullPath));
    // Only the initial open can choose the first overlay of an overlay-only observation.
    if (state.modalOverlayTool === null) state.modalOverlayTool = !baseImage && overlayImages[0]?.toolName || '';
    const selectedOverlay = overlayImages.find(item => item.toolName.toLowerCase() === state.modalOverlayTool.toLowerCase());
    state.modalOverlayPath = selectedOverlay?.fullPath || '';
    const sourceImages = modalImagesForView(miss, 'source');
    const cropImages = modalImagesForView(miss, 'crop');
    const displayImages = baseImages;
    const image = selectedOverlay || baseImage;
    const agentImage = !!image?.fullPath && !image?.file;
    const handleImage = !!image?.fileHandle && !image?.file;
    state.modalUrl = image?.file ? URL.createObjectURL(image.file) : '';
    state.modalImageRequestKey = `${Date.now()}-${state.modalIndex}-${Math.random().toString(36).slice(2, 8)}`;
    const modalImageRequestKey = state.modalImageRequestKey;
    const scores = Object.values(miss.record?.tools || {}).map((tool) => `<span class="vq43-score-chip">${escapeHtml(tool.tool)}: <b style="color:${tool.result==='NG'?'#f87171':'#34d399'}">${tool.result}</b> <b>${scoreText(tool.representativeScore ?? tool.score)}</b></span>`).join('');
    const availableCrops = baseImage?.observation ? cropImages.filter(crop => crop.observation === baseImage.observation) : cropImages;
    const switcher = modalImageSwitcherHtml(sourceImages, availableCrops, overlayImages, selectedOverlay, baseImage);
    const heatmapCreate = '';
    const cycleTools = !!selectedOverlay && !state.modalSequenceKind && !Number.isInteger(miss.scorePointIndex);
    const navigationImages = cycleTools ? overlayImages : displayImages;
    const navigationIndex = cycleTools ? Math.max(0, overlayImages.findIndex((candidate) => candidate.fullPath === selectedOverlay.fullPath)) : state.modalIndex;
    const scorePointIndex = Number.isInteger(miss.scorePointIndex) ? miss.scorePointIndex : -1;
    const scorePointCount = scorePointIndex >= 0 ? state.analysisPoints.length : 0;
    const scoreNavigation = scorePointCount > 1 || (scorePointIndex>=0 && state.remoteAnalysis?.scores?.stats.total.count>1);
    const sequenceCount = Array.isArray(state.modalSequence) ? state.modalSequence.length : 0;
    const sequenceIndex = Number(state.modalSequenceIndex);
    const toolViewer=state.modalSequenceKind==='Tool NG'?state.toolNgViewer:null;
    const sequenceNavigation = scorePointIndex < 0 && sequenceIndex>=0 && (sequenceCount>1 || !!toolViewer?.page?.hasMore || !!toolViewer?.page?.hasPrevious || (!toolViewer && (!!state.remoteAnalysis?.missPage?.hasMore || !!state.remoteAnalysis?.missCursors?.length)));
    const mediaPrevious = navigationIndex > 0;
    const mediaNext = navigationIndex < navigationImages.length - 1;
    const countText = toolViewer ? `${toolViewer.tool} NG 검사 이미지 ${toolViewer.offset+sequenceIndex+1} / ${toolViewer.remote ? toolViewer.offset+sequenceCount+(toolViewer.page.hasMore?"+":String()) : toolViewer.local.length}` : scorePointIndex >= 0
      ? ('Score ' + ((state.remoteAnalysis?.scores?.offset||0) + scorePointIndex + 1) + ' / ' + (state.remoteAnalysis?.scores?.stats.total.count||scorePointCount))
      : (sequenceNavigation ? `${state.modalSequenceKind} ${sequenceIndex + 1} / ${sequenceCount} · ` : '') + (cycleTools ? ('Heatmap ' + (navigationIndex + 1) + ' / ' + overlayImages.length) : (displayImages.length ? ((state.modalIndex+1) + ' / ' + displayImages.length) : (selectedOverlay ? 'Heatmap' : '0 / 0')));
    const showNavigation = scoreNavigation || sequenceNavigation || navigationImages.length > 1;
    const previousDisabled = toolViewer ? (!mediaPrevious && sequenceIndex<=0 && !toolViewer.page.hasPrevious) : scoreNavigation ? scorePointIndex <= 0&&!state.remoteAnalysis?.scores?.offset : (!mediaPrevious && (!sequenceNavigation || sequenceIndex <= 0)&&!state.remoteAnalysis?.missCursors?.length&&!miss.detailCursors?.length);
    const nextDisabled = toolViewer ? (!mediaNext && sequenceIndex>=sequenceCount-1 && !toolViewer.page.hasMore) : scoreNavigation ? scorePointIndex >= scorePointCount - 1&&!state.remoteAnalysis?.scores?.page.hasMore : (!mediaNext && (!sequenceNavigation || sequenceIndex >= sequenceCount - 1)&&!state.remoteAnalysis?.missPage?.hasMore&&!miss.detailPage?.hasMore);
    const canMoveActualNg = !selectedOverlay && !!image?.actualNg && !!image.fileHandle && !!image.rootHandleKey;
    const moveButton = canMoveActualNg ? '<button type="button" class="vq43-modal-delete" data-vq-action="modal-move-delet">이미지 제외</button>' : '';
    const mediaHtml = image ? `<img id="vq43-modal-zoom-image" draggable="false" ${state.modalUrl ? `src="${state.modalUrl}"` : ''} alt="${escapeHtml(image.file?.name || image.name || image.relativePath)}">` : '<div class="vq43-modal-loading" role="status">선택한 보기로 표시할 이미지가 없습니다.</div>';
    modal.innerHTML = `<div class="vq43-modal-card"><div class="vq43-modal-head"><div><small>${escapeHtml(miss.label || 'Actual NG Image')}</small><strong>${escapeHtml(miss.cellId)} · ${escapeHtml(miss.position)}</strong></div><div class="vq43-modal-head-actions"><button class="vq43-btn" data-vq-action="copy-single-image" ${image ? '' : 'disabled'} title="현재 선택한 이미지 원본 한 장을 저장합니다.">이미지 복사</button>${moveButton}<button class="vq43-close" data-vq-action="close-modal">×</button></div></div>${switcher}${heatmapCreate}<div class="vq43-modal-image" id="vq43-modal-viewport"><div class="vq43-modal-media-layer">${mediaHtml}</div><div class="vq43-modal-zoom-tools"><span id="vq43-modal-zoom-value">100%</span><button data-vq-action="modal-reset">원위치</button></div><div class="vq43-modal-help">마우스 휠: 확대/축소 · 드래그: 이동 · 더블클릭: 원위치</div></div><div class="vq43-modal-foot"><div class="vq4816-viewer-navigation">${showNavigation?`<button class="vq43-modal-nav prev" data-vq-action="modal-prev" ${previousDisabled?'disabled':''}>‹</button><button class="vq43-modal-nav next" data-vq-action="modal-next" ${nextDisabled?'disabled':''}>›</button>`:''}</div><div class="vq43-modal-path"><span>${escapeHtml(image?.relativePath || '')}</span><b>${countText}</b></div><div class="vq43-modal-scores">${scores}</div></div></div>`;
    modal.querySelector('[data-vq-action="copy-single-image"]')?.addEventListener('click',event=>{event.stopPropagation();copySingleModalImage(image,miss.position,event.currentTarget);});
    modal.classList.add('open');
    applyModalTransform();
    bindModalImageControls();
    const fallback = selectedOverlay && (() => {
      if (state.modalImageRequestKey !== modalImageRequestKey) return;
      (miss.failedOverlayPaths ||= new Set()).add(selectedOverlay.fullPath);
      renderModal();
    });
    if (fallback) $('#vq43-modal-zoom-image')?.addEventListener('error', fallback, {once:true});
    if (agentImage) loadModalImageFromAgent(image, modalImageRequestKey, fallback);
    else if (handleImage) loadModalImageFromHandle(image, modalImageRequestKey);

    // 모달 버튼은 body 이벤트 위임을 사용하지 않고 직접 연결합니다.
    // 이미지 드래그의 pointer capture와 무관하게 X/이전/다음/원위치가 동작합니다.
    modal.querySelector('[data-vq-action="close-modal"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeModal();
    });
    modal.querySelector('[data-vq-action="modal-reset"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      resetModalView();
    });
    modal.querySelector('[data-vq-action="modal-move-delet"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      moveCurrentActualNgImage();
    });
    modal.querySelector('[data-vq-action="modal-prev"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      changeModalImage(-1);
    });
    modal.querySelector('[data-vq-action="modal-next"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      changeModalImage(1);
    });
    modal.querySelector('[data-vq-action="modal-original-image"]')?.addEventListener('click', (event) => {
      event.preventDefault(); event.stopPropagation(); selectModalOriginalImage();
    });
    modal.querySelector('[data-vq-action="modal-crop-image"]')?.addEventListener('click', (event) => {
      event.preventDefault(); event.stopPropagation(); selectModalCropImage();
    });
    modal.querySelectorAll('[data-vq-action="modal-overlay-image"]').forEach((button) => button.addEventListener('click', (event) => {
      event.preventDefault(); event.stopPropagation(); selectModalOverlayImage(button.dataset.vqModalOverlay || '');
    }));
    modal.querySelector('.vq43-modal-card')?.addEventListener('click', (event) => event.stopPropagation());
    modal.onclick = (event) => { if (event.target === modal) closeModal(); };
  }

  async function loadModalImageFromAgent(image, requestKey, fallback) {
    const viewport = $('#vq43-modal-viewport');
    if (!viewport) return;
    const loading = document.createElement('div');
    loading.id = 'vq43-modal-loading';
    loading.className = 'vq43-modal-loading';
    loading.textContent = 'Local Agent에서 이미지를 불러오는 중...';
    viewport.appendChild(loading);
    try {
      const response = await agentFetch('/api/image/preview', { method:'POST', timeout:60000, body:{ imagePath:image.fullPath, maxDimension:2560 } });
      if (state.modalImageRequestKey !== requestKey) return;
      const target = $('#vq43-modal-zoom-image');
      if (!target) return;
      if (!response?.ok || !response?.dataUrl) throw new Error(response?.error || '이미지 미리보기 데이터가 없습니다.');
      target.src = response.dataUrl || '';
      target.alt = image.name || image.fullPath;
      loading.remove();
    } catch (error) {
      if (state.modalImageRequestKey !== requestKey) return;
      if (fallback) return fallback();
      loading.classList.add('error');
      loading.textContent = `이미지를 열지 못했습니다: ${error.message || error}`;
    }
  }

  async function loadModalImageFromHandle(image, requestKey) {
    const viewport = $('#vq43-modal-viewport');
    if (!viewport) return;
    const loading = document.createElement('div');
    loading.id = 'vq43-modal-loading';
    loading.className = 'vq43-modal-loading';
    loading.textContent = '선택한 실제 NG 이미지를 불러오는 중...';
    viewport.appendChild(loading);
    try {
      const file = await image.fileHandle.getFile();
      if (state.modalImageRequestKey !== requestKey) return;
      if (state.modalUrl?.startsWith('blob:')) URL.revokeObjectURL(state.modalUrl);
      state.modalUrl = URL.createObjectURL(file);
      const target = $('#vq43-modal-zoom-image');
      if (!target) return;
      target.src = state.modalUrl;
      target.alt = file.name || image.relativePath;
      loading.remove();
    } catch (error) {
      if (state.modalImageRequestKey !== requestKey) return;
      loading.classList.add('error');
      loading.textContent = `실제 NG 이미지를 열지 못했습니다: ${error.message || error}`;
    }
  }

  let modalBoundaryTimer;
  function showModalBoundary(delta) {
    const viewport = $('#vq43-modal-viewport');
    if (!viewport) return;
    viewport.querySelector('.vq43-boundary')?.remove();
    const message = document.createElement('div'); message.className = 'vq43-boundary';
    message.textContent = delta < 0 ? '첫 이미지입니다.' : '마지막 이미지입니다.';
    message.setAttribute('role','status');
    message.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:30;padding:14px 24px;border-radius:12px;background:#0b172eee;color:#fff;font-size:20px;pointer-events:none;white-space:nowrap';
    viewport.appendChild(message); clearTimeout(modalBoundaryTimer);
    modalBoundaryTimer=setTimeout(()=>message.remove(),1400);
  }

  function changeModalImage(delta) {
    if (state.modalMovePending) return;
    const miss = state.modalItem;
    if (!miss) return;
    if (Number.isInteger(miss.scorePointIndex)) {
      changeScorePointImage(delta);
      return;
    }
    let movedWithinItem = false;
    if (state.modalOverlayPath && !state.modalSequenceKind) {
      const overlays = Array.isArray(miss.overlayImages) ? miss.overlayImages : [];
      const current = overlays.findIndex((image) => image.fullPath === state.modalOverlayPath);
      const next = Math.max(0, Math.min(overlays.length - 1, current + delta));
      if (next !== current && overlays[next]?.fullPath) { state.modalOverlayTool = overlays[next].toolName; movedWithinItem = true; }
    } else {
      const images = modalImagesForView(miss);
      const next = Math.max(0, Math.min(images.length - 1, state.modalIndex + delta));
      if (next !== state.modalIndex) { state.modalIndex = next; movedWithinItem = true; }
    }
    if (!movedWithinItem) { if (changeModalSequenceItem(delta)) return; showModalBoundary(delta); return; }
    renderModal();
  }

  function changeModalSequenceItem(delta) {
    const sequence = Array.isArray(state.modalSequence) ? state.modalSequence : [];
    const current = Number(state.modalSequenceIndex);
    const next = current + (delta < 0 ? -1 : 1);
    if(state.modalSequenceKind==='Tool NG' && state.toolNgViewer){
      const viewer=state.toolNgViewer;
      if(viewer.loading)return true;
      if(next<0||next>=sequence.length){
        if(delta<0?viewer.page.hasPrevious:viewer.page.hasMore)loadToolNgViewerPage(viewer,delta);
        else showModalBoundary(delta);
        return true;
      }
    }
    if(state.remoteAnalysis&&state.modalSequenceKind==='미검'){
      if(state.remoteAnalysis.missLoading)return true;
      const activeItem=state.modalItem;
      const item=(state.dashboardModel||state.model).misses.find(m=>m.key===state.modalMissKey);
      const cursors=item?.detailCursors||[];
      if(item&&!item.images.some(image=>!image.csvOnly)&&((delta>0&&item.detailPage?.hasMore)||(delta<0&&cursors.length))){
        state.remoteAnalysis.missLoading=true;
        const cursor=delta>0?item.detailPage.nextImageId:cursors.at(-1);
        const nextCursors=delta>0?[...cursors,item.detailCursor]:cursors.slice(0,-1);
        hydrateAgentMiss(item,cursor).then(async()=>{if(state.modalItem!==activeItem)return;item.detailCursors=nextCursors;await openMissModal(item.key,true);if(delta<0 && state.modalItem?.key===item.key){state.modalIndex=Math.max(0,modalImagesForView(state.modalItem).length-1);renderModal();}})
          .catch(error=>showToast(error.message,true)).finally(()=>{if(state.remoteAnalysis)state.remoteAnalysis.missLoading=false;});return true;
      }
      if(next>=0&&next<sequence.length){openMissModal(sequence[next].key,true);return true;}
      changeAgentMissPage(delta).then(changed=>{
        if(state.modalItem!==activeItem)return;
        if(!changed){showModalBoundary(delta);return;}
        const rows=(state.dashboardModel||state.model).misses;
        const item=delta<0?rows.at(-1):rows[0];if(item)openMissModal(item.key,true);
      });return true;
    }
    if (!delta || current < 0 || next < 0 || next >= sequence.length) return false;
    state.modalSequenceIndex = next;
    state.modalItem = sequence[next];
    state.modalMissKey = state.modalSequenceKind === '미검' ? state.modalItem.key : null;
    state.modalIndex = 0;
    renderModal();
    return true;
  }

  function changeScorePointImage(delta) {
    const currentIndex = Number(state.modalItem?.scorePointIndex);
    if (!Number.isInteger(currentIndex) || !delta) return;
    const direction = delta < 0 ? -1 : 1;
    for (let index = currentIndex + direction; index >= 0 && index < state.analysisPoints.length; index += direction) {
      const point = state.analysisPoints[index];
      const media = scorePointMedia(point);
      if (!state.remoteAnalysis && (!media || (!media.images.length && !media.overlayImages.length))) continue;
      openScorePointImage(point.key, { preserveView:true });
      return;
    }
    if(state.remoteAnalysis){
      const remote=state.remoteAnalysis,view=remote.scores;
      if((delta>0&&view?.page.hasMore)||(delta<0&&view?.offset>0)){
        const activeItem=state.modalItem;
        changeAgentScorePage(delta).then(changed=>{if(!changed||state.modalItem!==activeItem)return;const point=delta<0?state.analysisPoints.at(-1):state.analysisPoints[0];if(point)openScorePointImage(point.key,{preserveView:true});});return;
      }
    }
    showModalBoundary(delta);
  }

  function selectModalOriginalImage() {
    selectModalBaseImage('source');
  }

  function selectModalCropImage() {
    selectModalBaseImage('crop');
  }

  function selectModalBaseImage(view) {
    if (!modalImagesForView(state.modalItem, view).length) return;
    const previous = modalImagesForView(state.modalItem)[state.modalIndex];
    state.modalImageView = view;
    const images = modalImagesForView(state.modalItem);
    const paired = previous?.observation && images.findIndex(image => image.observation === previous.observation);
    state.modalIndex = Number.isInteger(paired) && paired >= 0 ? paired : Math.min(state.modalIndex, images.length - 1);
    state.modalOverlayTool = '';
    renderModal();
  }

  function selectModalOverlayImage(path) {
    const image = modalImagesForView(state.modalItem)[state.modalIndex];
    const overlay = (image?.observationOverlays ?? state.modalItem?.overlayImages ?? []).find(item => item.fullPath === path);
    if (!overlay) return;
    state.modalOverlayTool = overlay.toolName;
    renderModal();
  }

  function currentModalImage() {
    const miss = state.modalItem;
    if (!miss || state.modalOverlayPath) return null;
    const images = modalImagesForView(miss);
    return images[state.modalIndex] || null;
  }

  async function ensureWritableHandle(handle) {
    if (!handle?.queryPermission) return true;
    let permission = await handle.queryPermission({ mode:'readwrite' });
    if (permission !== 'granted' && handle.requestPermission) permission = await handle.requestPermission({ mode:'readwrite' });
    return permission === 'granted';
  }

  async function uniqueFileName(directory, fileName) {
    const dot = fileName.lastIndexOf('.');
    const base = dot > 0 ? fileName.slice(0, dot) : fileName;
    const extension = dot > 0 ? fileName.slice(dot) : '';
    let candidate = fileName;
    for (let index = 1; index < 10000; index += 1) {
      try {
        await directory.getFileHandle(candidate, { create:false });
        candidate = base + '_' + index + extension;
      } catch (error) {
        if (error?.name === 'NotFoundError') return candidate;
        throw error;
      }
    }
    throw new Error('제외 폴더에서 사용할 파일 이름을 만들지 못했습니다.');
  }

  function exclusionSettings() {
    try {
      const saved=JSON.parse(localStorage.getItem('visionqc-exclusion-folders')||'{}');
      // v1 accumulated historical names implicitly. Migrate only the active destination.
      if(saved.version!==2)return {name:saved.name||'Delet',names:[saved.name||'Delet']};
      const names=Array.isArray(saved.names)?saved.names.filter(x=>typeof x==='string'&&x):[];
      return {name:names.includes(saved.name)?saved.name:(names[0]||''),names};
    }catch(_){return {name:'Delet',names:['Delet']};}
  }
  function exclusionSettingsCard() {
    const setting=exclusionSettings();
    return `<section class="vq43-settings-card"><h3>이미지 제외 폴더</h3><p>등록된 폴더 이름만 시뮬레이션과 실제 NG 폴더 읽기에서 제외합니다. 삭제한 이름은 다음 검사부터 다시 포함됩니다.</p><div class="vq4812-exclusion-list">${setting.names.map(name=>`<div><label><input type="radio" name="exclusion-destination" data-exclusion-destination="${escapeHtml(name)}" ${setting.name===name?'checked':''} title="이미지 제외 시 이동할 폴더">${escapeHtml(name)}</label><button class="vq43-btn" data-exclusion-delete="${escapeHtml(name)}" title="제외 목록에서 삭제합니다. 실제 폴더와 파일은 삭제하지 않습니다.">삭제</button></div>`).join('')||'<p>등록된 제외 폴더가 없습니다.</p>'}</div><div class="vq4812-exclusion-add"><input id="vq4810-exclusion-folder" placeholder="추가할 폴더 이름" title="폴더 이름을 입력하고 추가를 누르세요."><button class="vq43-btn" id="vq4812-exclusion-add">추가</button></div><p>선택한 항목은 이미지 제외 시 이동할 폴더입니다. 원본 이미지 폴더 아래에 생성합니다. 기본값: Delet</p></section>`;
  }
  function isExcludedFolder(name) {return exclusionSettings().names.some(x=>x.toLowerCase()===String(name).toLowerCase());}
  function changeExclusionFolders(action,name) {
    if(state.simulationProgress?.running){window.alert('시뮬레이션 종료 후 변경하세요.');renderSettings();bindPageControls();return;}
    const setting=exclusionSettings();
    if(action==='add'){
      if(setting.names.some(x=>x.toLowerCase()===name.toLowerCase()))return window.alert('이미 등록된 폴더 이름입니다.');
      setting.names.push(name);if(!setting.name)setting.name=name;
    }else if(action==='delete'){
      setting.names=setting.names.filter(x=>x!==name);if(setting.name===name)setting.name=setting.names[0]||'';
    }else if(setting.names.includes(name))setting.name=name;
    localStorage.setItem('visionqc-exclusion-folders',JSON.stringify({version:2,...setting}));
    renderSettings();bindPageControls();showToast('이미지 제외 폴더 설정을 저장했습니다.');
  }
  function saveExclusionFolder(control) {
    const name=control.value.trim();
    if(!name || /[\\/:*?"<>|\x00-\x1f]/.test(name) || /[. ]$/.test(name) || name.length>100 || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name))return window.alert('사용할 수 없는 폴더 이름입니다. 경로 대신 폴더 이름만 입력하세요.');
    changeExclusionFolders('add',name);
  }

  async function moveCurrentActualNgImage() {
    if (state.modalMovePending) return;
    const selectedImage = currentModalImage();
    const image = state.ngImages.find(item=>item.key===selectedImage?.key) || selectedImage;
    if (!image?.actualNg || !image.fileHandle || !image.rootHandleKey) return;
    const excludedName=exclusionSettings().name;
    if(!excludedName)return showToast('설정에서 이미지 제외 폴더를 추가하고 이동할 폴더를 선택하세요.',true);
    if (!window.confirm(`이 이미지를 실제 NG 목록에서 제외하시겠습니까?\n원본 이미지가 있는 폴더 아래 ${excludedName} 폴더로 이동합니다.`)) return;
    const priorItem = state.modalItem;
    const priorIndex = state.modalSequenceIndex;
    const priorImageIndex = state.modalIndex;
    const nextKeys = state.modalSequence.slice(priorIndex + 1).map(item=>item.key);
    const scoreIndex = priorItem?.scorePointIndex;
    state.modalMovePending = true;
    try {
      const root = await loadHandleByKey(image.rootHandleKey);
      if (!root) throw new Error('저장된 실제 NG 폴더를 찾지 못했습니다. 폴더를 다시 선택해 주세요.');
      // CSV paths may be absolute: resolve the actual handle under its selected root.
      const resolved = await root.resolve(image.fileHandle);
      if (!resolved || !resolved.length) throw new Error('원본 이미지가 선택한 실제 NG 폴더 안에 없습니다. 폴더를 다시 선택해 주세요.');
      const relativeParts = resolved.slice();
      const sourceName = relativeParts.pop();
      if (resolved.slice(0,-1).some(isExcludedFolder) || isExcludedFolder(root.name)) throw new Error('이미 제외 폴더 안에 있는 이미지입니다.');
      if (!(await ensureWritableHandle(root))) throw new Error('실제 NG 폴더 쓰기 권한이 필요합니다.');
      let sourceParent = root;
      for (const part of relativeParts) sourceParent = await sourceParent.getDirectoryHandle(part, { create:false });
      const targetParent = await sourceParent.getDirectoryHandle(excludedName, { create:true });
      const targetName = await uniqueFileName(targetParent, sourceName);
      const sourceFile = await image.fileHandle.getFile();
      const targetHandle = await targetParent.getFileHandle(targetName, { create:true });
      const writable = await targetHandle.createWritable();
      try { await writable.write(sourceFile); await writable.close(); }
      catch (error) { try { await writable.abort(); } catch (_) { } throw error; }
      try { await sourceParent.removeEntry(sourceName); }
      catch (error) {
        try { await targetParent.removeEntry(targetName); } catch (_) { }
        throw new Error('제외 폴더 복사 후 원본 이동을 완료하지 못했습니다: ' + (error.message || error));
      }
      const removedKey = image.key;
      state.ngImages = state.ngImages.filter(item => item.key !== removedKey);
      if(state.remoteAnalysis)await refreshAgentDashboard({actual:true,thresholds:false});
      else rebuildModel();
      if (state.modalItem !== priorItem) { /* 사용자가 닫거나 다른 이미지를 연 경우 그대로 유지 */ }
      else if (state.modalSequenceKind === '미검') {
        const model = state.page === 'main' ? state.dashboardModel : state.model;
        const misses = (model?.misses || []).filter(item=>item.position===priorItem.position);
        const current = misses.find(item=>item.key===priorItem.key);
        const next = current || nextKeys.map(key=>misses.find(item=>item.key===key)).find(Boolean) || misses[Math.min(priorIndex,misses.length-1)];
        if (next) { state.selectedMissPosition=next.position; await openMissModal(next.key,true); if (current) { state.modalIndex=Math.max(0,Math.min(priorImageIndex,modalImagesForView(state.modalItem).length-1));renderModal(); } }
        else closeModal();
      } else if (Number.isInteger(scoreIndex)) {
        const point = state.analysisPoints[Math.min(scoreIndex + 1,state.analysisPoints.length-1)];
        if (point) openScorePointImage(point.key, { preserveView:true }); else closeModal();
      } else {
        state.modalItem.images = (state.modalItem.images || []).filter(item=>item.key!==removedKey);
        const remaining = modalImagesForView(state.modalItem);
        if (remaining.length) { state.modalIndex=Math.min(state.modalIndex,remaining.length-1);renderModal(); }
        else if (!changeModalSequenceItem(1)) closeModal();
      }
      try { await saveAnalysisSnapshot(); } catch(error) { showToast('제외는 완료했지만 복원 정보 저장에 실패했습니다: '+error.message,true); }
      showToast('이미지를 원본 경로의 ' + excludedName + ' 폴더로 이동했습니다.');
    } catch (error) {
      console.error(error);
      showToast('이미지를 이동하지 못했습니다: ' + (error.message || error), true);
    } finally { state.modalMovePending = false; }
  }

  function closeModal() {
    state.agentViewerRequest++;
    state.modalOverlayTool = '';
    state.toolNgViewer=null;
    const modal = $('#vq43-modal');
    modal?.classList.remove('open');
    if (modal) modal.innerHTML = '';
    if (state.modalUrl?.startsWith('blob:')) URL.revokeObjectURL(state.modalUrl);
    state.modalUrl = '';
    state.modalImageRequestKey = '';
    state.modalMissKey = null;
    state.modalItem = null;
    state.modalSequence = [];
    state.modalSequenceIndex = -1;
    state.modalSequenceKind = '';
    state.modalIndex = 0;
    state.modalImageView = 'source';
    state.modalOverlayPath = '';
    state.modalZoom = 1;
    state.modalPanX = 0;
    state.modalPanY = 0;
    state.modalPanAnchor = null;
    state.modalDragging = false;
  }


  function installDebugApi() {
    if (!new URLSearchParams(location.search).has('vqDebug') && !window.__VQ_DEBUG_REQUESTED__) return;
    window.__VISIONQC_DEBUG__ = {
      appendSimulationLog,
      requestSimulationStart,
      classificationCellSheets, buildClassificationWorkbook, formatHistoryTimestamp, offerSimulationHistorySave,
      setPage,
      async syncAgentLiveTest(processed,final=false,mode='green'){
        state.simulationAgent={...state.simulationAgent,status:'connected',version:EXPECTED_AGENT_VERSION,analysisApiVersion:2};
        state.simulationLiveRunId='test-run';state.simulationLiveActive=!final;state.agentLiveNextAt=0;
        await syncAgentSimulation({mode,simulationRunId:'test-run',processed,resultCsv:'C:\\output\\results_001.csv'},final);
        return {synced:state.simulationSyncedRunId,rawRows:state.simulationLiveRows,rows:Object.values(state.resultInputs).reduce((count,input)=>count+input.rows.length,0)};
      },
      async seedAgentAnalysis(id='test-analysis') {
        state.simulationAgent={...state.simulationAgent,status:'connected',version:EXPECTED_AGENT_VERSION,analysisApiVersion:2};
        state.remoteAnalysis={analysisId:id,runId:'test-run',inputs:{},filePaths:[]};
        state.resultInputs={'AN(TOP)':{position:'AN(TOP)',remote:true,rows:[],warnings:[],rowCount:4000000,fileName:'results.csv'}};
        state.dashboardDate='';state.selectedMissPosition='AN(TOP)';state.analysisTool='Crack';state.analysisPosition='ALL';state.analysisScope='TOOL_NG';
        await refreshAgentDashboard({actual:false,thresholds:false});setPage('main');
      },
      agentAnalysisSnapshot(){return {remote:!!state.remoteAnalysis,rows:Object.values(state.resultInputs).reduce((n,input)=>n+input.rows.length,0),records:state.model?.records.length,total:state.model?.recordCount,misses:state.dashboardModel?.misses.length,points:state.analysisPoints.length,dateWindow:state.remoteAnalysis?.dateWindow,scoreOffset:state.remoteAnalysis?.scores?.offset};},
      seedDeclinedDashboard() { this.seedDashboard(); Object.values(state.resultInputs).forEach(input=>input.simulationRunId="debug-declined"); state.simulationProgress={running:false,simulationRunId:"debug-declined",historyDecision:"declined"}; renderDashboard(); bindPageControls(); },

      reconcileLiveRowsRegression() {
        state.simulationLiveRunId = 'debug-run';
        state.simulationSyncedRunId = '';
        state.resultInputs = {};
        state.simulationLiveRows = 0;
        const record = (position, index) => ({ FileName:`${position}-${index}.jpg`, CellId:`CELL-${position}-${index}`, Position:position, TotalResult:'NG', Tools:{ Crack:{ Tool:'Crack', Result:'NG', Score:.8 } } });
        const positions = positionNames().slice(0, 4);
        applySimulationAnalysisBatch({ records:[record(positions[0],1),record(positions[1],1)] });
        const partial = state.simulationLiveRows;
        const complete = positions.flatMap(position => [1,2,3].map(index => record(position,index)));
        const accepted = replaceSimulationAnalysisRecords(complete, 'debug-run');
        return { partial, accepted, dashboardTotal:state.dashboardModel.records.length, positionCounts:Object.values(state.resultInputs).map(input => input.rows.length), syncedRunId:state.simulationSyncedRunId };
      },
      liveDbIncrementalRegression() {
        const positions = positionNames().slice(0, 2);
        const record = (position, index) => ({ FileName:`${position}-${index}.jpg`, CellId:`LIVE-${position}-${index}`, Position:position, TotalResult:'NG', Tools:{ Crack:{ Tool:'Crack', Result:'NG', Score:.8 } } });
        state.resultInputs = {};
        state.simulationLiveRows = 0;
        state.simulationLiveRunId = 'debug-live-run';
        state.simulationDbLiveEnabled = true;
        applySimulationAnalysisBatch({ records:[record(positions[0],1),record(positions[1],1)], processed:2 });
        const afterIgnoredSse = state.simulationLiveRows;
        appendSimulationAnalysisRecords([record(positions[0],1),record(positions[1],1)]);
        appendSimulationAnalysisRecords([record(positions[0],2),record(positions[1],2)]);
        state.simulationDbLiveEnabled = false;
        return { afterIgnoredSse, liveRows:state.simulationLiveRows, dashboardTotal:state.dashboardModel.records.length, positionCounts:Object.values(state.resultInputs).map(input => input.rows.length) };
      },
      incrementalAggregationRegression() {
        const positions = positionNames().slice(0, 2);
        const raw = (position, id, total, crackResult, crackScore, weldResult = 'OK', weldScore = .2) => ({
          FileName:`${position}-${id}.jpg`, CaptureTimestamp:id === 'CELL-2' ? '2026-09-14T08:00:00' : '2026-09-13T08:00:00', CellId:id, Position:position, TotalResult:total,
          Tools:{
            Crack:{Tool:'Crack',Result:crackResult,Score:crackScore},
            Welding:{Tool:'Welding',Result:weldResult,Score:weldScore}
          }
        });
        const records = [
          raw(positions[0], 'CELL-1', 'NG', 'NG', .72),
          raw(positions[1], 'CELL-1', 'OK', 'OK', .91),
          raw(positions[0], 'CELL-2', 'NG', 'NG', .62, 'NG', .86),
          raw(positions[0], 'CELL-1', 'NG', 'NG', .81)
        ];
        state.ngImages = [
          {position:positions[0],cellId:'CELL-1',relativePath:'NG/a.jpg'},
          {position:positions[0],cellId:'CELL-2',relativePath:'NG/b.jpg'},
          {position:positions[1],cellId:'MISSING',relativePath:'NG/c.jpg'}
        ];
        state.resultInputs = Object.fromEntries(positions.map((position) => [position,{position,fileName:'LIVE Simulation',rows:[],warnings:[]} ]));
        state.dashboardDate = '';
        state.simulationLiveActive = true;
        state.simulationLiveRows = 0;
        state.simulationLiveAccumulator = createLiveAnalysisAccumulator(state.ngImages);
        applyAnalysisModel(liveAnalysisModel(state.simulationLiveAccumulator));
        appendSimulationAnalysisRecords(records.slice(0, 2));
        appendSimulationAnalysisRecords(records.slice(2));
        const rows = Object.values(state.resultInputs).flatMap((input) => input.rows || []);
        const expected = buildAnalysisModel(rows, state.ngImages);
        const snapshot = (model) => ({
          records:model.records.map((record) => ({key:record.key,totalResult:record.totalResult,duplicateCount:record.duplicateCount,tools:Object.fromEntries(Object.entries(record.tools).map(([tool,value]) => [tool,{result:value.result,representativeScore:value.representativeScore}]))})).sort((a, b) => a.key.localeCompare(b.key)),
          uniqueCellCount:model.uniqueCellCount, ngCellCount:model.ngCellCount, ngCellRate:model.ngCellRate,
          misses:model.misses.map((item) => item.key), detectedActual:[...model.detectedActual].sort(), tools:model.tools,
          positionSummaries:model.positionSummaries,
          positionToolSummaries:model.positionToolSummaries,
          actualUniqueCount:model.actualUniqueCount, matchedActualCount:model.matchedActualCount,
          unmatchedActualCount:model.unmatchedActualCount, duplicates:model.duplicates.map((record) => record.key).sort()
        });
        const incremental = snapshot(state.model), complete = snapshot(expected);
        return {
          equal:JSON.stringify(incremental) === JSON.stringify(complete),
          appendedRows:state.simulationLiveAccumulator.appendedRows,
          dashboard:currentAnalysisDashboardData(),
          incremental,
          complete
        };
      },
      incrementalPerformanceRegression(count = 200000, batchSize = 25) {
        const positions = positionNames().slice(0, 4);
        state.ngImages = [];
        state.resultInputs = Object.fromEntries(positions.map((position) => [position,{position,fileName:'LIVE Simulation',rows:[],warnings:[]} ]));
        state.dashboardDate = '';
        state.simulationLiveActive = true;
        state.simulationLiveRows = 0;
        state.simulationLiveAccumulator = createLiveAnalysisAccumulator(state.ngImages);
        applyAnalysisModel(liveAnalysisModel(state.simulationLiveAccumulator));
        const started = performance.now();
        for (let offset = 0; offset < count; offset += batchSize) {
          const records = [];
          for (let index = offset; index < Math.min(count, offset + batchSize); index += 1) {
            const position = positions[index % positions.length];
            records.push({
              FileName:`${index}.jpg`, CaptureTimestamp:'2026-09-14T08:00:00', CellId:`CELL-${index}`, Position:position, TotalResult:index % 5 ? 'OK' : 'NG',
              Tools:{
                Crack:{Tool:'Crack',Result:index % 11 ? 'OK' : 'NG',Score:.71},
                FoilDamage:{Tool:'FoilDamage',Result:'OK',Score:.82},
                Trimming:{Tool:'Trimming',Result:index % 17 ? 'OK' : 'NG',Score:.63},
                Welding:{Tool:'Welding',Result:'OK',Score:.91}
              }
            });
          }
          appendSimulationAnalysisRecords(records);
        }
        return { count, batchSize, elapsedMs:performance.now() - started, liveRows:state.simulationLiveRows, dashboardTotal:state.dashboardModel.records.length };
      },
      openIntegrityPoint(index) {
        state.analysisTool='Crack'; state.analysisScope='TOOL_NG'; state.analysisPosition='ALL'; setPage('analysis');
        openScorePointImage(state.analysisPoints[index].key);
        return {path:state.modalItem.images[0]?.fullPath, score:state.modalItem.record.tools.Crack.score, images:state.modalItem.images.length};
      },
      exportAllResults:downloadAllResultsCsv,
      scanIntegrityFolder:scanNgDirectoryForPosition,
      integrityRows() { return state.model.records.flatMap(record=>record.sourceRows); },
      analysisRestoreReady() { return snapshotReady; },
      saveAnalysisSnapshot,
      importNgCellCsv,
      chooseNgPositionFolder,
      chooseNgFolder,
      refreshActualNgFolders,
      removeNgSource,
      ngSources() { return structuredClone(state.ngSources); },
      configuredPositionOrder,
      positionDefinitions, normalizePosition, addPositionDefinition, updatePositionAliases, renameCustomPosition,
      analysisInputSnapshot() { return { images:state.ngImages.map(image=>({key:image.key,cellId:image.cellId,rootHandleKey:image.rootHandleKey})), summaries:state.model.positionSummaries, misses:state.model.misses.map(item=>item.key) }; },
      openFirstMiss() { state.selectedMissPosition=state.model.misses[0]?.position;setPage('main');openMissModal(state.model.misses[0]?.key); },
      seedRows(rows) {
        state.resultInputs = Object.fromEntries(positionNames().map(position => [position,{rows:rows.filter(r=>r.position===position),fileName:'debug.csv',warnings:[]} ]));
        state.ngImages=[]; state.dashboardDate=''; state.initialized=true; rebuildModel(false); setPage('main');
      },
      async seedCsv(text) { const parsed=await parsePositionFile(new File([text],'test.csv',{type:'text/csv'}),'AN(TOP)'); this.seedRows(parsed.rows); return parsed.warnings; },
      dateSnapshot() { return { selected:state.dashboardDate, total:state.dashboardModel.records.length, ng:state.dashboardModel.ngCellCount, days:currentAnalysisDashboardData().daily, keys:state.dashboardModel.records.map(r=>r.key) }; },
      missedScoreSnapshot(tool) {
        return { misses:state.model.misses.map(miss=>miss.key), points:scorePoints(tool, 'ACTUAL_NG_TOOL_OK', 'ALL') };
      },
      seedAnalysis() {
        const tools = (crackResult, crackScore) => ({ Crack:{tool:'Crack',result:crackResult,score:crackScore}, Edge:{tool:'Edge',result:'NG',score:0.72}, FoilDamage:{tool:'FoilDamage',result:'OK',score:0.84}, Trimming:{tool:'Trimming',result:'NG',score:0.68}, Welding:{tool:'Welding',result:'OK',score:0.91} });
        const rows = [
          { sourceFileName:'debug.csv', sourceRowNumber:2, cellId:'P163GG22M2100001', position:'CA(TOP)', totalResult:'NG', tools:{ Crack:{tool:'Crack',result:'NG',score:0.79}, FoilDamage:{tool:'FoilDamage',result:'OK',score:0.88}, Welding:{tool:'Welding',result:'OK',score:0.91}, Trimming:{tool:'Trimming',result:'NG',score:0.67} } },
          { sourceFileName:'debug.csv', sourceRowNumber:3, cellId:'P163GG22M2100002', position:'CA(TOP)', totalResult:'OK', tools:{ Crack:{tool:'Crack',result:'OK',score:0.88}, FoilDamage:{tool:'FoilDamage',result:'OK',score:0.94}, Welding:{tool:'Welding',result:'OK',score:0.93}, Trimming:{tool:'Trimming',result:'OK',score:0.90} } },
          { sourceFileName:'debug.csv', sourceRowNumber:4, cellId:'P163GG22M2100003', position:'AN(TOP)', totalResult:'NG', tools:tools('NG',0.63) },
          { sourceFileName:'debug.csv', sourceRowNumber:5, cellId:'P163GG22M2100004', position:'AN(TOP)', totalResult:'OK', tools:tools('OK',0.86) }
        ];
        state.resultInputs = { 'CA(TOP)':{rows:rows.filter(r=>r.position==='CA(TOP)'),fileName:'debug.csv',fileSize:100,warnings:[]}, 'AN(TOP)':{rows:rows.filter(r=>r.position==='AN(TOP)'),fileName:'debug.csv',fileSize:100,warnings:[]} };
        const svg = (text) => new File([`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="100%" height="100%" fill="#111827"/><text x="50%" y="50%" fill="white" font-size="42" text-anchor="middle">${text}</text></svg>`], `${text}.svg`, {type:'image/svg+xml'});
        state.ngImages = [
          {position:'CA(TOP)',cellId:'P163GG22M2100001',file:svg('actual-ng-detected'),relativePath:'NG/CA(TOP)/actual-ng-detected.svg'},
          {position:'CA(TOP)',cellId:'P163GG22M2100002',file:svg('actual-ng-tool-ok'),relativePath:'NG/CA(TOP)/actual-ng-tool-ok.svg'},
          {position:'AN(TOP)',cellId:'P163GG22M2100003',file:svg('actual-ng-five-tools'),relativePath:'NG/AN(TOP)/actual-ng-five-tools.svg'}
        ];
        state.initialized = true;
        rebuildModel();
        state.analysisPosition = 'ALL'; state.analysisTool = 'Crack'; state.analysisScope = 'TOOL_NG'; setPage('analysis');
      },
      seedDashboard() {
        this.seedAnalysis();
        setPage('main');
      },
      seedReport() {
        const resultInputs = {};
        const ngImages = [];
        positionNames().forEach((position, positionIndex) => {
          const rows = [];
          for (let index = 1; index <= 100; index += 1) {
            const cellId = `${['P','J','B','P'][positionIndex]}${String(positionIndex + 1).padStart(2,'0')}${String(index).padStart(13,'0')}`.slice(0,16);
            const tools = position === 'AN(TOP)' ? ['Crack','Edge','FoilDamage','Trimming','Welding'] : position.includes('BOT') ? ['Crack','FoilDamage','Welding'] : ['Crack','FoilDamage','Trimming','Welding'];
            const toolData = {};
            tools.forEach((tool, toolIndex) => { toolData[tool] = { tool, result:'OK', score:0.72 + ((index + toolIndex) % 25) / 100 }; });
            rows.push({ sourceFileName:`20260203_debug_${position}.csv`, captureTimestamp:'2026-02-'+String(3+(index%3)).padStart(2,'0')+'T08:00:00', sourceRowNumber:index+1, cellId, position, totalResult:'OK', tools:toolData });
            const svg = new File([`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240"><rect width="100%" height="100%" fill="#111827"/><text x="50%" y="50%" fill="white" text-anchor="middle">${position} ${cellId}</text></svg>`], `${cellId}.svg`, {type:'image/svg+xml'});
            ngImages.push({position,cellId,file:svg,relativePath:`NG/${position}/${cellId}.svg`});
          }
          resultInputs[position] = { rows, fileName:`debug_${position}.csv`, fileSize:100, warnings:[] };
        });
        state.resultInputs = resultInputs;
        state.ngImages = ngImages;
        state.initialized = true;
        rebuildModel();
        setPage('main');
      },
      openModal() {
        const key = 'CA(TOP)|P163GG22M2100001';
        const blob = new Blob(['debug image'], { type: 'image/png' });
        const miss = { key, cellId: 'P163GG22M2100001', position: 'CA(TOP)', images: [{ file: blob, relativePath: 'debug/CA(TOP)/sample.png' }], record: { tools: { Crack: { tool: 'Crack', result: 'OK', representativeScore: 0.75 } } } };
        if (!state.model) state.model = { tools: ['Crack'], records: [], misses: [], detectedActual: new Set() };
        state.model.misses = [miss]; openMissModal(key);
      },
      openMissSequenceRegression(items) {
        const svg = (label) => new File([`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240"><text x="20" y="120">${label}</text></svg>`], `${label}.svg`, {type:'image/svg+xml'});
        const misses = items || ['MISS-CELL-001','MISS-CELL-002','MISS-CELL-003'].map((cellId, index) => ({
          key:`CA(TOP)|${cellId}`, cellId, position:'CA(TOP)',
          images:[{ file:svg(cellId), relativePath:`debug/${cellId}.svg`, viewKind:'source' }],
          record:{ tools:{ Crack:{ tool:'Crack', result:index === 1 ? 'NG' : 'OK', representativeScore:.70 + index / 10 } } }
        }));
        state.page = 'main';
        state.selectedMissPosition = 'CA(TOP)';
        state.dashboardModel = { misses };
        openMissModal(misses[0].key);
      },
      openHistorySequenceRegression(items) {
        state.historyData = { items:items || [
          { imageId:101, cellId:'HISTORY-CELL-001', position:'AN(TOP)', fullPath:'C:\\debug\\history-1.png', processedPath:'', tools:[] },
          { imageId:102, cellId:'HISTORY-CELL-002', position:'AN(TOP)', fullPath:'C:\\debug\\history-2.png', processedPath:'', tools:[] },
          { imageId:103, cellId:'HISTORY-CELL-003', position:'AN(TOP)', fullPath:'C:\\debug\\history-3.png', processedPath:'', tools:[] }
        ] };
        openHistoryImage(101);
      },
      modalSequenceSnapshot() {
        return {
          cellId:state.modalItem?.cellId || '', kind:state.modalSequenceKind,
          index:state.modalSequenceIndex, count:state.modalSequence.length,
          previousDisabled:!!$('#vq43-modal [data-vq-action="modal-prev"]')?.disabled,
          nextDisabled:!!$('#vq43-modal [data-vq-action="modal-next"]')?.disabled
        };
      },
      simulationRequestSnapshot() { return buildSimulationRequest(); },
      openViewerRegression() {
        const svg = (label, color) => new File([`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="600"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="50%" fill="white" font-size="52" text-anchor="middle">${label}</text></svg>`], `${label}.svg`, {type:'image/svg+xml'});
        const record = { tools:{ Crack:{tool:'Crack',result:'NG',representativeScore:.74} } };
        state.modalMissKey = null;
        state.modalItem = {
          key:'debug-viewer', cellId:'P163GG23M2100004', position:'AN(TOP)', label:'Viewer Regression', record,
          images:[
            { file:svg('Original 1','#14213d'), relativePath:'debug/original-1.svg', name:'original-1.svg', viewKind:'source' },
            { file:svg('Original 2','#1d3557'), relativePath:'debug/original-2.svg', name:'original-2.svg', viewKind:'source' },
            { file:svg('Crop','#264653'), relativePath:'debug/crop.svg', name:'crop.svg', viewKind:'crop' }
          ],
          overlayImages:[{ file:svg('Crack Heatmap','#7f1d1d'), fullPath:'debug/crack-heatmap.svg', relativePath:'debug/crack-heatmap.svg', name:'Crack Heatmap', toolName:'Crack' },{ file:svg('Welding Heatmap','#78350f'), fullPath:'debug/welding-heatmap.svg', relativePath:'debug/welding-heatmap.svg', name:'Welding Heatmap', toolName:'Welding' }]
        };
        state.modalSequenceKind = ''; state.modalIndex = 0; startModalSession(); renderModal();
      },
      openScoreViewerRegression() {
        const svg = (label, color) => new File([`<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="2600"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="50%" fill="white" font-size="72" text-anchor="middle">${label}</text></svg>`], `${label}.svg`, {type:'image/svg+xml'});
        const specs = [
          { cellId:'P163GG23M2100003', score:.83, color:'#264653' },
          { cellId:'P163GG23M2100001', score:.61, color:'#14213d' },
          { cellId:'P163GG23M2100002', score:.72, color:'#1d3557' }
        ];
        const rows = specs.map((spec, index) => {
          const name = `score-${index + 1}.svg`;
          return {
            sourceFileName:'score-viewer.csv',
            sourceRowNumber:index + 2,
            fullPath:`H:\\Grab\\${name}`,
            cellId:spec.cellId,
            position:'AN(TOP)',
            totalResult:'NG',
            tools:{ Crack:{tool:'Crack',result:'NG',score:spec.score,overlayPath:`H:\\Heatmap\\${name}`} }
          };
        });
        state.resultInputs = { 'AN(TOP)':{ rows, fileName:'score-viewer.csv', fileSize:100, warnings:[] } };
        state.ngImages = specs.map((spec, index) => {
          const name = `score-${index + 1}.svg`;
          return {
            key:`debug-ng-${index + 1}`,
            position:'AN(TOP)',
            cellId:spec.cellId,
            file:svg(`Score ${index + 1}`, spec.color),
            fileHandle:{ name },
            rootHandleKey:'debug-score-root',
            actualNg:true,
            relativePath:`NG/AN(TOP)/${name}`,
            name
          };
        });
        state.initialized = true;
        rebuildModel();
        state.analysisPosition = 'AN(TOP)';
        state.analysisTool = 'Crack';
        state.analysisScope = 'TOOL_NG';
        setPage('analysis');
        const first = state.analysisPoints[0];
        if (first) openScorePointImage(first.key);
        return { points:state.analysisPoints.length, images:state.modalItem?.images?.length || 0 };
      },
      seedRuntimeToolSync() {
        state.simulationForm = simulationDefaults();
        const form = ensureSimulationForm();
        form.green.tools = [{ toolName:'Separator', threshold:.5, judgement:'Scrap', selected:false }];
        const first = form.positions[simulationPositionDefs()[0].key];
        first.greenStreamName = 'Default';
        first.greenWorkspaceInfo = { ok:true, streams:[{ name:'Default', tools:[
          { name:'Separator', path:'Separator', type:'Green' },
          { name:'Edge', path:'Edge', type:'Green' },
          { name:'Nested', path:'Group/Nested', type:'Green' },
          { name:'Locate', path:'Locate', type:'Blue' }
        ] }] };
        const added = syncDetectedGreenTools(form);
        return { added, configured:form.green.tools.map(tool => tool.toolName), requested:buildSimulationRequest().green.tools.map(tool => tool.toolName) };
      },
      queueLiveUiRefresh() {
        queueLiveUiRender();
        return true;
      },
      openSimulation() {
        state.simulationMode = 'integrated';
        ensureSimulationForm();
        setPage('simulation');
      },
      seedHistoryFilters() {
        state.historyLoaded = true;
        state.historyAttempted = true;
        state.historyFilters.workspaceType = '';
        state.historyFilters.workspaceKey = '';
        state.historyData = { totalCount:0, ngCount:0, uniqueCellCount:0, daily:[], items:[], databasePath:'debug.db', filterOptions:{ positions:['AN(TOP)'], tools:['Crack'], workspaceTypes:['green','integrated'], workspaces:[
          { value:'green-a', label:'green · Green A', workspaceType:'green' },
          { value:'integrated-a', label:'integrated · Integrated A', workspaceType:'integrated' },
          { value:'integrated-b', label:'integrated · Integrated B', workspaceType:'integrated' }
        ] } };
        setPage('history');
      },
      seedRuntimeToolColors() {
        state.simulationMode = 'integrated';
        state.simulationRuntimeToken = 'debug-runtime-token';
        state.simulationAgent = { ...state.simulationAgent, status:'connected', runtimePreloaded:true };
        const form = ensureSimulationForm();
        const firstKey = simulationPositionDefs()[0]?.key;
        const first = form.positions?.[firstKey];
        if (first) {
          first.greenWorkspacePath = first.greenWorkspacePath || 'H:\\Runtime\\Green.vrws';
          first.greenWorkspaceInfo = { ok:true, workspaceName:'Green.vrws', streams:[{ name:'Default', tools:[{type:'GreenStandard',name:'Crack'},{type:'RedTool',name:'Blob'}] }] };
          first.blueWorkspacePath = first.blueWorkspacePath || 'H:\\Runtime\\Blue.vrws';
          first.blueWorkspaceInfo = { ok:true, workspaceName:'Blue.vrws', streams:[{ name:'Default', tools:[{type:'Blue',name:'Locate'}] }] };
        }
        setPage('simulation');
        return $$('.vq43-workspace-tool').map((node) => node.className);
      },
      openSimulationPreview() {
        state.simulationMode = 'integrated';
        ensureSimulationForm();
        if (state.page !== 'simulation') setPage('simulation');
        const modal = $('#vq43-sim-preview-modal');
        if (!modal) return false;
        const sample = (label) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="100%" height="100%" fill="#111827"/><text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-size="72" fill="#dbeafe">${label}</text></svg>`)}`;
        modal.innerHTML = `<div class="vq43-sim-preview-dialog"><div class="vq43-sim-preview-head"><strong>FHD Browser Regression Preview</strong><button data-vq-action="simulation-preview-close">×</button></div><div class="vq43-sim-preview-grid"><figure><img src="${sample('Original')}"><figcaption>Original + Fallback Crop</figcaption></figure><figure><img src="${sample('Crop')}"><figcaption>Fallback Crop + ROI</figcaption></figure><figure><img src="${sample('ROI')}"><figcaption>ROI</figcaption></figure></div></div>`;
        modal.classList.add('open');
        bindPageControls();
        return true;
      },
      async runSimulationUiRegression() {
        state.simulationMode = 'integrated';
        ensureSimulationForm();
        setPage('simulation');
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const scroller = $('.vq43-sim-options-scroll');
        const main = $('.vq43-sim-maincol');
        const note = $('.vq43-sim-option-note') || $('.vq43-sim-options h3');
        if (!scroller || !main || !note) return { ok:false, error:'Simulation regression target missing' };
        const desired = Math.min(480, Math.max(0, scroller.scrollHeight - scroller.clientHeight));
        scroller.scrollTop = desired;
        state.simulationOptionsScrollTop = scroller.scrollTop;
        const beforeClick = scroller.scrollTop;
        main.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true, pointerId:1 }));
        main.dispatchEvent(new PointerEvent('pointerup', { bubbles:true, pointerId:1 }));
        main.dispatchEvent(new MouseEvent('click', { bubbles:true }));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const afterClick = scroller.scrollTop;
        const simulationDomPreserved = scroller.isConnected && $('.vq43-sim-options-scroll') === scroller;

        const selection = window.getSelection();
        selection.removeAllRanges();
        const range = document.createRange();
        const textNode = Array.from(note.childNodes).find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()) || note.firstChild;
        if (textNode) {
          range.setStart(textNode, 0);
          range.setEnd(textNode, Math.min(8, textNode.textContent.length));
          selection.addRange(range);
        }
        const selectedBeforeMouseup = selection.toString();
        note.dispatchEvent(new PointerEvent('pointerup', { bubbles:true, pointerId:2 }));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const selectedAfterMouseup = selection.toString();
        const fallback = $('.vq43-fallback-list');
        this.openSimulationPreview();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const preview = $('.vq43-sim-preview-dialog');
        const result = {
          scrollBefore:beforeClick,
          scrollAfter:afterClick,
          scrollPreserved:Math.abs(afterClick - beforeClick) <= 1,
          simulationDomPreserved,
          selectionBefore:selectedBeforeMouseup,
          selectionAfter:selectedAfterMouseup,
          selectionPreserved:!!selectedBeforeMouseup && selectedAfterMouseup === selectedBeforeMouseup,
          optionsNoHorizontal:scroller.scrollWidth <= scroller.clientWidth + 1,
          fallbackNoHorizontal:!fallback || fallback.scrollWidth <= fallback.clientWidth + 1,
          previewNoHorizontal:!preview || preview.scrollWidth <= preview.clientWidth + 1
        };
        result.ok = result.scrollPreserved && result.simulationDomPreserved && result.selectionPreserved && result.optionsNoHorizontal && result.fallbackNoHorizontal && result.previewNoHorizontal;
        return result;
      },
      formatLogTime(value) { return formatSimulationLogTime(value); },
      seedRunningProgress() {
        state.simulationProgress = { ...state.simulationProgress, running:true, processed:37, total:100, ok:29, ng:8, current:'P163GG23M2100037', message:'Simulation 실행 중' };
        updateSimulationStatusDom();
        return { ...state.simulationProgress };
      },
      stopRunningProgress() {
        state.simulationProgress = { ...state.simulationProgress, running:false, message:'Ready' };
        updateSimulationStatusDom();
      },
      testDisconnectWorkspaceClear() {
        state.simulationMode = 'integrated';
        const form = ensureSimulationForm();
        const key = Object.keys(form.positions || {})[0];
        const position = form.positions?.[key];
        if (!position) return { changed:false, error:'Position missing' };
        const greenPath = position.greenWorkspacePath || 'H:\\Runtime\\Green.vrws';
        const bluePath = position.blueWorkspacePath || 'H:\\Runtime\\Blue.vrws';
        position.greenWorkspacePath = greenPath;
        position.blueWorkspacePath = bluePath;
        position.greenWorkspaceInfo = { ok:true, path:greenPath, workspaceName:'Green.vrws', streams:[{name:'Default',tools:[]}] };
        position.blueWorkspaceInfo = { ok:true, path:bluePath, workspaceName:'Blue.vrws', streams:[{name:'Default',tools:[]}] };
        state.simulationRuntimeToken = 'debug-token';
        state.simulationRuntimeSignature = 'debug-signature';
        const changed = clearSimulationLoadedWorkspaces({ render:true });
        const current = ensureSimulationForm().positions?.[key];
        return {
          changed,
          greenInfoCleared:current?.greenWorkspaceInfo == null,
          blueInfoCleared:current?.blueWorkspaceInfo == null,
          pathsPreserved:current?.greenWorkspacePath === greenPath && current?.blueWorkspacePath === bluePath,
          loadedCards:$$('.vq43-workspace-kind-card.ok').length
        };
      },
      snapshot() { return { page: state.page, menuOpen: state.menuOpen, modalOpen: $('#vq43-modal')?.classList.contains('open'), chartModalOpen: $('#vq43-chart-modal')?.classList.contains('open'), openDropdowns: $$('.vq43-dropdown.open').length, analysisScope: state.analysisScope, analysisPointCount: state.analysisPoints.length }; },
      getThreshold(position, tool) { return getThreshold(position, tool); },
      seedReportMetadata() {
        this.seedReport();
        Object.values(state.resultInputs).forEach(input=>{
          input.fileName='LIVE Simulation'; input.simulationRunId='report-run'; input.resultCsv='C:\\Output\\Inspection_20260918.csv';
          input.rows.forEach(row=>row.workspaceName='Quality_Workspace.vrws');
        });
        state.ngImages.forEach(image=>image.captureTimestamp=state.resultInputs[image.position].rows.find(row=>row.cellId===image.cellId).captureTimestamp);
        state.simulationProgress={simulationRunId:'different-run',resultCsv:'C:\\Output\\Wrong.csv'};
        state.thresholds[thresholdKey(positionNames()[0],'Crack')]=0.65;
        rebuildModel();
      },
      seedApprovedReport() {
        this.seedReportMetadata();
        state.ngImages=state.ngImages.filter((image,index)=>[1,2,101,301].includes(index));
        Object.values(state.resultInputs).forEach((input,pi)=>input.rows.forEach((row,i)=>{row.workspaceName=row.position.replace(/[()]/g,'_')+'_Model.vrws';if(i%(pi+3)===0){row.totalResult='NG';row.tools.Crack.result='NG';}}));
        rebuildModel();
      },
      buildReportHtml() { return buildSummaryReportHtml(state.model, new Date('2026-07-31T08:37:00')); }
    };
  }

  async function init() {
    applyTheme();
    createExtensionDom();
    installInteractionGuards();

    installLegacyAiSuggestRuntimeBridge();
    patchReactHeader();
    const observer = new MutationObserver(() => patchReactHeader());
    const root = $('#root');
    if (root) observer.observe(root, { childList: true, subtree: true });
    applySimulationTooltips();
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') hideSimulationTooltip();
    });
    document.addEventListener('scroll', repositionSimulationTooltip, true);
    window.addEventListener('resize', hideSimulationTooltip);
    const controlObserver = new MutationObserver((changes) => {
      dismissDetachedTooltip();
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) applySimulationTooltips(node);
        }
      }
    });
    controlObserver.observe(document.body, { childList: true, subtree: true });

    // 저장 데이터 복원이 끝날 때까지 화면을 막지 않습니다.
    // Chrome 프로필마다 IndexedDB/폴더 핸들 상태가 달라도 즉시 기본 화면으로 진입합니다.
    state.initialized = true;
    rebuildModel();
    setPage(state.page);
    installDebugApi();
    startSimulationAgentMonitor();

    restoreInputs().catch((error) => {
      console.error('Background restore failed:', error);
      state.restoreWarnings.push(error?.message || '저장된 Input 복원 실패');
      rebuildModel();
      if (state.page !== 'classification') renderCurrentPage();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
