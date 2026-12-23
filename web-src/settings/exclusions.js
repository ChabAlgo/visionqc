import { escapeHtml } from "../shared/format.js";
import { state } from "../app/state.js";
import { renderSettings } from "./page.js";
import { bindPageControls } from "../app/bindings.js";
import { showToast } from "../app/shell.js";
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

export {
  changeExclusionFolders,
  exclusionSettings,
  exclusionSettingsCard,
  isExcludedFolder,
  saveExclusionFolder
};
