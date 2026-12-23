import {
  DEFAULT_POSITION_DEFS,
  NAMING_PROFILE_KEY,
  NOTIFICATION_KEY,
  PAGE_KEY,
  POSITION_CONFIG_KEY,
  SIM_CONFIG_KEY,
  SIM_LEGACY_CONFIG_KEY,
  THEME_KEY,
  THRESHOLD_KEY
} from "./config.js";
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

export {
  PICKER_CLIENT_ID,
  asRuleMode,
  safeJsonParse,
  safePositiveInt,
  safeStorageGet,
  safeStorageSet,
  sanitizeNamingProfile,
  state
};
