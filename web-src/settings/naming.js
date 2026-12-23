import { $, escapeHtml, numberText } from "../shared/format.js";
import { asRuleMode, safeJsonParse, safeStorageGet, safeStorageSet, sanitizeNamingProfile, state } from "../app/state.js";
import { railIconSvg, showToast } from "../app/shell.js";
import { NAMING_PROFILE_FILE_FORMAT, NAMING_PROFILE_FILE_SCHEMA_VERSION, NAMING_PROFILE_KEY } from "../app/config.js";
import { rebuildModel } from "../analysis/model.js";
import { renderSettings } from "./page.js";
import { bindPageControls } from "../app/bindings.js";
import { agentFetch } from "../platform/agent.js";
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

export {
  exportNamingProfileFromSettings,
  importNamingProfileFile,
  loadNamingProfileFromSettings,
  namingProfileCardHtml,
  previewNamingProfile,
  saveNamingProfileFromSettings
};
