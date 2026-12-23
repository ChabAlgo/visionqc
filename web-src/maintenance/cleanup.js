import { state } from "../app/state.js";
import { formatBytes } from "../viewer/modal.js";
import { $, escapeHtml, numberText } from "../shared/format.js";
import { showToast } from "../app/shell.js";
import { renderSettings } from "../settings/page.js";
import { pollSimulationAgentStatus } from "../neurocle/runtime.js";
import { EXPECTED_AGENT_VERSION } from "../app/config.js";
import { agentFetch } from "../platform/agent.js";
import { bindPageControls } from "../app/bindings.js";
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

export { logMaintenanceCard, runLogMaintenance };
