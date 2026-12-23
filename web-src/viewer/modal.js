import { state } from "../app/state.js";
import { $, escapeHtml, scoreText } from "../shared/format.js";
import { showToast } from "../app/shell.js";
import { changeAgentScorePage, scatterSvg } from "../analysis/scores.js";
import { analysisApi, changeAgentMissPage, hydrateAgentMiss } from "../analysis/jobs.js";
import { getThreshold, normalizeResult } from "../analysis/values.js";
import { csvFullPathValue } from "../analysis/input.js";
import { dashboardDateForImage, dashboardDateForRow } from "../dashboard/overview.js";
import { ensureSimulationForm, imageRootsForPosition, normalizeImageRoots } from "../simulation/form.js";
import { agentFetch } from "../platform/agent.js";
import { positionDefinitions } from "../settings/positions.js";
import { PERSISTED_HISTORY_SOURCE_TYPES } from "../app/config.js";
import { closeModal, moveCurrentActualNgImage } from "./move.js";
import { copySingleModalImage } from "../export/files.js";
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

export {
  changeModalImage,
  changeModalSequenceItem,
  closeChartModal,
  currentModalImage,
  formatBytes,
  modalImagesForView,
  openChartModal,
  openMissModal,
  openScorePointImage,
  openToolNgViewer,
  originalPathForViewer,
  renderModal,
  resetChartModalView,
  resetModalView,
  selectModalCropImage,
  selectModalOriginalImage,
  selectModalOverlayImage,
  showModalBoundary,
  startModalSession
};
