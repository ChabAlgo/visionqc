  const VERSION = '4.8.32';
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
  const EXPECTED_AGENT_VERSION = '1.4.32';
  const AGENT_INSTALLER_URL = './downloads/VisionQC_Agent_Installer_v1.4.32.exe';
  const OFFLINE_PACKAGE_URL = './downloads/VisionQC_Offline_v4.8.32.zip';
  // SQLite에는 사용자가 명시적으로 남기려는 두 종류의 결과만 표시한다.
  // 이전 버전의 단발 검사(single-inspection) 이력은 보존하되 화면 집계에서는 제외한다.
  const PERSISTED_HISTORY_SOURCE_TYPES = ['simulation', 'csv-import', 'csv-file-stream'];
  const PICKER_POLL_INTERVAL_MS = 600;
  const RUNTIME_PRELOAD_TIMEOUT_MS = 15 * 60 * 1000;
  const NOTIFICATION_KEY = 'visionqc-v4428-notifications';
  const WORKSPACE_INSPECT_TIMEOUT_MS = 180000;
export {
  AGENT_INSTALLER_URL,
  DB_NAME,
  DB_VERSION,
  DEFAULT_POSITION_DEFS,
  EXPECTED_AGENT_VERSION,
  IMG_RE,
  LOCAL_AGENT_URL,
  NAMING_PROFILE_FILE_FORMAT,
  NAMING_PROFILE_FILE_SCHEMA_VERSION,
  NAMING_PROFILE_KEY,
  NG_POSITION_PREFIX,
  NG_ROOT_KEY,
  NOTIFICATION_KEY,
  OFFLINE_PACKAGE_URL,
  PAGE_KEY,
  PERSISTED_HISTORY_SOURCE_TYPES,
  PICKER_POLL_INTERVAL_MS,
  POSITION_CONFIG_KEY,
  RESULT_PREFIX,
  RUNTIME_PRELOAD_TIMEOUT_MS,
  SIM_CONFIG_KEY,
  SIM_DEFAULT_KEY,
  SIM_LEGACY_CONFIG_KEY,
  SIM_LEGACY_DEFAULT_KEY,
  STORE_NAME,
  THEME_KEY,
  THRESHOLD_KEY,
  VERSION,
  WORKSPACE_INSPECT_TIMEOUT_MS
};
