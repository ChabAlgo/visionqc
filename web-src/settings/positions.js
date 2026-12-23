import { escapeHtml, normalizePositionToken, positionDefs, positionNames } from "../shared/format.js";
import { safeStorageSet, state } from "../app/state.js";
import { neurocleStatus } from "../neurocle/runtime.js";
import { renderCurrentPage } from "../app/router.js";
import { bindPageControls } from "../app/bindings.js";
import { rebuildModel } from "../analysis/model.js";
import { showToast } from "../app/shell.js";
import { POSITION_CONFIG_KEY } from "../app/config.js";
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
export {
  configuredPositionOrder,
  normalizePosition,
  parsePositionAliases,
  persistPositions,
  positionAliasesInput,
  positionDefByKey,
  positionDefinitions,
  updatePositionAliases,
  validatePositionDefinition
};
