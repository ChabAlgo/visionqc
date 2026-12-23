import { state } from "../app/state.js";
import {
  changeModalSequenceItem,
  currentModalImage,
  modalImagesForView,
  openMissModal,
  openScorePointImage,
  renderModal
} from "./modal.js";
import { exclusionSettings, isExcludedFolder } from "../settings/exclusions.js";
import { showToast } from "../app/shell.js";
import { loadHandleByKey, saveAnalysisSnapshot } from "../platform/storage.js";
import { ensureWritableHandle, uniqueFileName } from "../platform/files.js";
import { refreshAgentDashboard } from "../analysis/jobs.js";
import { rebuildModel } from "../analysis/model.js";
import { $ } from "../shared/format.js";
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


export { closeModal, moveCurrentActualNgImage };
