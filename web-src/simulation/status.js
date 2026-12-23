import { bindSimulationOptionsScrollState, ensureSimulationForm, simulationActivePositions } from "./form.js";
import { workspaceStreams } from "../workspace/catalog.js";
import {
  detectedGreenToolNames,
  greenFilterOptions,
  greenRuntimeOptions,
  positionParallelOptions,
  simulationCheck,
  simulationNumber,
  simulationText
} from "./options.js";
import { $, $$, escapeHtml, numberText } from "../shared/format.js";
import { state } from "../app/state.js";
import { addNotification, showToast } from "../app/shell.js";
import { AGENT_INSTALLER_URL, EXPECTED_AGENT_VERSION, OFFLINE_PACKAGE_URL } from "../app/config.js";
import { updateNeurocleConnectionDom } from "../neurocle/runtime.js";
import { bindPageControls } from "../app/bindings.js";
import { updateSimulationStatusDom } from "./execution.js";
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

export {
  appendSimulationLog,
  clearSimulationLogs,
  downloadAgentInstaller,
  downloadFile,
  downloadOfflinePackage,
  formatDuration,
  formatSimulationLogTime,
  packageDownloadActionsHtml,
  refreshAllToolNameValidation,
  scrollSimulationLogToBottom,
  simulationAgentCardHtml,
  simulationExecutionLogPanel,
  simulationLogLineHtml,
  simulationModeTabsHtml,
  simulationOptionsPanel,
  simulationOutputPanel,
  simulationStatusPanel,
  simulationTopActionsHtml,
  updateSimulationAgentDom,
  updateToolNameValidation
};
