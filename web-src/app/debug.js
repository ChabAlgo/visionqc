import { appendSimulationLog, formatSimulationLogTime } from "../simulation/status.js";
import { requestSimulationStart, updateSimulationStatusDom } from "../simulation/execution.js";
import { buildClassificationWorkbook, classificationCellSheets } from "../classification/workbook.js";
import { formatHistoryTimestamp, openHistoryImage } from "../history/browser.js";
import { offerSimulationHistorySave } from "../platform/monitor.js";
import { setPage } from "./shell.js";
import { state } from "./state.js";
import { EXPECTED_AGENT_VERSION } from "./config.js";
import {
  appendSimulationAnalysisRecords,
  applySimulationAnalysisBatch,
  replaceSimulationAnalysisRecords,
  syncAgentSimulation
} from "../simulation/results.js";
import { refreshAgentDashboard } from "../analysis/jobs.js";
import { currentAnalysisDashboardData, renderDashboard } from "../dashboard/overview.js";
import { bindPageControls } from "./bindings.js";
import { $, $$, positionNames } from "../shared/format.js";
import {
  applyAnalysisModel,
  buildAnalysisModel,
  createLiveAnalysisAccumulator,
  liveAnalysisModel,
  rebuildModel
} from "../analysis/model.js";
import { openMissModal, openScorePointImage, renderModal, startModalSession } from "../viewer/modal.js";
import { downloadAllResultsCsv } from "../export/files.js";
import {
  chooseNgFolder,
  chooseNgPositionFolder,
  importNgCellCsv,
  refreshActualNgFolders,
  removeNgSource,
  scanNgDirectoryForPosition
} from "../analysis/actual-ng.js";
import { saveAnalysisSnapshot, snapshotReady } from "../platform/storage.js";
import { configuredPositionOrder, normalizePosition, positionDefinitions, updatePositionAliases } from "../settings/positions.js";
import { addPositionDefinition, renameCustomPosition } from "../simulation/controls.js";
import { parsePositionFile } from "../analysis/input.js";
import { scorePoints } from "../analysis/scores.js";
import { buildSimulationRequest } from "../simulation/request.js";
import { ensureSimulationForm, simulationDefaults, simulationPositionDefs } from "../simulation/form.js";
import { syncDetectedGreenTools } from "../workspace/registration.js";
import { queueLiveUiRender } from "../analysis/controls.js";
import { clearSimulationLoadedWorkspaces } from "../simulation/run.js";
import { getThreshold, thresholdKey } from "../analysis/values.js";
import { buildSummaryReportHtml } from "../dashboard/reports.js";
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

export { installDebugApi };
