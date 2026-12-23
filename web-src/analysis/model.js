import { analysisCellKey, analysisImageKey, analysisRowKey, clampScore, getThreshold, resultKey } from "./values.js";
import { state } from "../app/state.js";
import { csvNgImagesForRows } from "./actual-ng.js";
import { positionNames } from "../shared/format.js";
import { actualNgScoreCandidates } from "./scores.js";
import { dashboardDateForImage, dashboardDateForRow } from "../dashboard/overview.js";
import { refreshAgentDashboard } from "./jobs.js";
import { scheduleAnalysisSnapshot } from "../platform/storage.js";
import { renderCurrentPage } from "../app/router.js";
  function aggregateRows(rows) {
    const groups = new Map();
    rows.forEach((row) => {
      const key = analysisRowKey(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    return Array.from(groups.entries()).map(([key, sourceRows]) => {
      const toolNames = [...new Set(sourceRows.flatMap((row) => Object.keys(row.tools)))];
      const tools = {};
      toolNames.forEach((tool) => {
        const observations = sourceRows.map((row) => row.tools[tool]).filter(Boolean);
        const baseResult = observations.some((item) => item.result === 'NG') ? 'NG' : observations.some((item) => item.result === 'OK') ? 'OK' : 'UNKNOWN';
        const scores = observations.map((item) => item.score).filter(Number.isFinite);
        const ngScores = observations.filter((item) => item.result === 'NG' && Number.isFinite(item.score)).map((item) => item.score);
        const okScores = observations.filter((item) => item.result === 'OK' && Number.isFinite(item.score)).map((item) => item.score);
        const representative = baseResult === 'NG' ? ngScores : baseResult === 'OK' ? okScores : scores;
        const overlayPath = observations.map((item) => String(item.overlayPath || '').trim()).find(Boolean) || '';
        tools[tool] = {
          tool,
          baseResult,
          result: baseResult,
          scores,
          ngScores,
          okScores,
          representativeScore: representative.length ? Math.min(...representative) : null,
          overlayPath,
          threshold: 0.50
        };
      });
      const baseTotalResult = sourceRows.some((row) => row.totalResult === 'NG') ? 'NG' : sourceRows.some((row) => row.totalResult === 'OK') ? 'OK' : 'UNKNOWN';
      return { key, cellId: sourceRows[0].cellId, position: sourceRows[0].position, baseTotalResult, totalResult: baseTotalResult, tools, sourceRows, duplicateCount: Math.max(0, sourceRows.length - 1) };
    });
  }

  function applyThresholdSimulation(records) {
    records.forEach((record) => {
      Object.values(record.tools).forEach((tool) => {
        const threshold = getThreshold(record.position, tool.tool);
        tool.threshold = threshold;
        if (tool.baseResult === 'NG') {
          // CSV의 Score는 선택된 결과에 대한 confidence이므로, 원래 NG인 결과만 Threshold로 거릅니다.
          // 원래 OK였던 결과를 NG로 뒤집지는 않습니다.
          tool.result = tool.ngScores.length ? (tool.ngScores.some((score) => score >= threshold) ? 'NG' : 'OK') : 'NG';
        } else {
          tool.result = tool.baseResult;
        }
      });
      const toolValues = Object.values(record.tools);
      record.totalResult = toolValues.length
        ? (toolValues.some((tool) => tool.result === 'NG') ? 'NG' : 'OK')
        : record.baseTotalResult;
    });
  }

  function buildAnalysisModel(rows, ngImages = state.ngImages) {
    ngImages = csvNgImagesForRows(ngImages, rows);
    const positions = positionNames();
    const records = aggregateRows(rows);
    applyThresholdSimulation(records);
    const recordMap = new Map(records.map((record) => [record.key, record]));
    const actualMap = new Map();
    ngImages.forEach((image) => {
      const key = analysisImageKey(image);
      if (!actualMap.has(key)) actualMap.set(key, []);
      actualMap.get(key).push(image);
    });
    const cells = new Map();
    records.forEach((record) => {
      const key = analysisCellKey(record);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(record);
    });
    const ngCellCount = Array.from(cells.values()).filter((items) => items.some((item) => item.totalResult === 'NG')).length;
    const misses = [], detectedActual = new Set();
    actualMap.forEach((images, key) => {
      const record = recordMap.get(key);
      if (!record) return;
      if (record.totalResult === 'OK') misses.push({ key, cellId: record.cellId, position: record.position, record, images });
      if (record.totalResult === 'NG') detectedActual.add(key);
    });
    misses.sort((a, b) => positions.indexOf(a.position) - positions.indexOf(b.position) || a.cellId.localeCompare(b.cellId));
    const tools = [...new Set(records.flatMap((record) => Object.keys(record.tools)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    const positionSummaries = positions.map((position) => {
      const positionRecords = records.filter((record) => record.position === position);
      const actualKeys = Array.from(actualMap.keys()).filter((key) => key.startsWith(`${position}|`));
      const ng = positionRecords.filter((record) => record.totalResult === 'NG').length;
      const ok = positionRecords.filter((record) => record.totalResult === 'OK').length;
      return { position, input: !!state.resultInputs[position], total: positionRecords.length, ng, ok, ngRate: positionRecords.length ? ng / positionRecords.length : 0, actualNg: actualKeys.length, detected: actualKeys.filter((key) => detectedActual.has(key)).length, misses: misses.filter((item) => item.position === position).length, unmatched: actualKeys.filter((key) => !recordMap.has(key)).length };
    });
    const positionToolSummaries = positions.map((position) => {
      const positionRecords = records.filter((record) => record.position === position);
      const positionNgRecords = positionRecords.filter((record) => record.totalResult === 'NG');
      const positionTools = [...new Set(positionRecords.flatMap((record) => Object.keys(record.tools)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
      return {
        position,
        input: !!state.resultInputs[position],
        totalNg: positionNgRecords.length,
        tools: positionTools.map((tool) => {
          const ng = positionNgRecords.filter((record) => record.tools[tool]?.result === 'NG').length;
          const actualMatchedRecords = positionRecords.filter((record) => actualMap.has(record.key));
          const actualNgScores = actualNgScoreCandidates(actualMatchedRecords, tool, state.actualNgOtherToolExclusionScore);
          return {
            tool,
            ng,
            denominator: positionNgRecords.length,
            rate: positionNgRecords.length ? ng / positionNgRecords.length : 0,
            minNgScore: actualNgScores.eligible.length ? Math.min(...actualNgScores.eligible) : null,
            excludedActualNgScoreCount: actualNgScores.excluded.length,
            actualNgExclusionThreshold: actualNgScores.threshold,
            threshold: getThreshold(position, tool)
          };
        })
      };
    });
    const actualKeys = Array.from(actualMap.keys());
    const matchedActualKeys = actualKeys.filter((key) => recordMap.has(key));
    const unmatchedActualKeys = actualKeys.filter((key) => !recordMap.has(key));
    const resultCellIdSamples = [...new Set(records.map((record) => record.cellId))].slice(0, 3);
    const actualCellIdSamples = [...new Set(ngImages.map((image) => image.cellId))].slice(0, 3);
    return {
      records,
      recordMap,
      actualMap,
      uniqueCellCount: cells.size,
      ngCellCount,
      ngCellRate: cells.size ? ngCellCount / cells.size : 0,
      misses,
      detectedActual,
      tools,
      positionSummaries,
      positionToolSummaries,
      actualUniqueCount: actualKeys.length,
      matchedActualCount: matchedActualKeys.length,
      unmatchedActualCount: unmatchedActualKeys.length,
      resultCellIdSamples,
      actualCellIdSamples,
      duplicates: records.filter((record) => record.duplicateCount > 0)
    };
  }

  function adjustLiveCount(map, key, delta) {
    const next = Number(map.get(key) || 0) + delta;
    if (next > 0) map.set(key, next);
    else map.delete(key);
    return next;
  }

  function livePositionStats(accumulator, position) {
    if (!accumulator.positionStats.has(position)) {
      accumulator.positionStats.set(position, {
        total:0, ng:0, ok:0, toolRefs:new Map(), toolNg:new Map(),
        matchedActual:new Set(), detectedActual:new Set(), misses:new Set()
      });
    }
    return accumulator.positionStats.get(position);
  }

  function updateLiveCellStats(accumulator, cellId, isNg, delta) {
    const previous = accumulator.cellStats.get(cellId) || { records:0, ng:0 };
    const hadNg = previous.ng > 0;
    const next = { records:previous.records + delta, ng:previous.ng + (isNg ? delta : 0) };
    if (next.records > 0) accumulator.cellStats.set(cellId, next);
    else accumulator.cellStats.delete(cellId);
    const hasNg = next.records > 0 && next.ng > 0;
    if (hadNg !== hasNg) accumulator.ngCellCount += hasNg ? 1 : -1;
  }

  function liveScoreBucket(accumulator, position, tool) {
    const key = `${position}\u0000${tool}`;
    if (!accumulator.actualScores.has(key)) {
      accumulator.actualScores.set(key, {
        eligible:new Map(), excluded:new Map(), eligibleMin:null,
        eligibleCount:0, excludedCount:0
      });
    }
    return accumulator.actualScores.get(key);
  }

  function adjustLiveScore(bucket, group, score, delta) {
    if (!Number.isFinite(score)) return;
    const values = bucket[group];
    adjustLiveCount(values, score, delta);
    const countKey = `${group}Count`;
    bucket[countKey] = Math.max(0, Number(bucket[countKey] || 0) + delta);
    if (group !== 'eligible') return;
    if (delta > 0 && (!Number.isFinite(bucket.eligibleMin) || score < bucket.eligibleMin)) bucket.eligibleMin = score;
    else if (delta < 0 && score === bucket.eligibleMin && !values.has(score)) {
      bucket.eligibleMin = values.size ? Math.min(...values.keys()) : null;
    }
  }

  function createLiveAnalysisAccumulator(ngImages = state.ngImages) {
    const csvTargets = new Map((ngImages || []).filter(image=>image.csvOnly).map(image=>[resultKey(image.position,image.cellId),image]));
    ngImages=csvNgImagesForRows(ngImages,Object.values(state.resultInputs).flatMap(input=>input.rows || []));
    const actualMap = new Map(), actualCountByPosition = new Map();
    (ngImages || []).forEach((image) => {
      const key = analysisImageKey(image);
      if (!actualMap.has(key)) {
        actualMap.set(key, []);
        adjustLiveCount(actualCountByPosition, image.position, 1);
      }
      actualMap.get(key).push(image);
    });
    return {
      records:[], recordMap:new Map(), actualMap, csvTargets,
      actualCountByPosition, positionStats:new Map(), globalToolRefs:new Map(),
      cellStats:new Map(), ngCellCount:0, totalRecordNg:0, actualScores:new Map(),
      matchedActual:new Set(), detectedActual:new Set(), missMap:new Map(),
      duplicateMap:new Map(), resultCellIdSamples:[],
      actualCellIdSamples:[...new Set((ngImages || []).map((image) => image.cellId))].slice(0, 3),
      dashboardDates:new Map(), dashboardUnknownRows:0,
      appendedRows:0
    };
  }

  function updateLiveRecordContribution(accumulator, record, delta) {
    const stats = livePositionStats(accumulator, record.position);
    stats.total += delta;
    if (record.totalResult === 'NG') stats.ng += delta;
    if (record.totalResult === 'OK') stats.ok += delta;
    if (record.totalResult === 'NG') accumulator.totalRecordNg += delta;
    updateLiveCellStats(accumulator, analysisCellKey(record), record.totalResult === 'NG', delta);

    Object.values(record.tools).forEach((tool) => {
      adjustLiveCount(accumulator.globalToolRefs, tool.tool, delta);
      adjustLiveCount(stats.toolRefs, tool.tool, delta);
      if (record.totalResult === 'NG' && tool.result === 'NG') adjustLiveCount(stats.toolNg, tool.tool, delta);
    });

    if (record.duplicateCount > 0) {
      if (delta > 0) accumulator.duplicateMap.set(record.key, record);
      else accumulator.duplicateMap.delete(record.key);
    }

    if (!accumulator.actualMap.has(record.key)) return;
    if (delta > 0) {
      accumulator.matchedActual.add(record.key);
      stats.matchedActual.add(record.key);
      if (record.totalResult === 'NG') {
        accumulator.detectedActual.add(record.key);
        stats.detectedActual.add(record.key);
      } else if (record.totalResult === 'OK') {
        const miss = { key:record.key, cellId:record.cellId, position:record.position, record, images:accumulator.actualMap.get(record.key) };
        accumulator.missMap.set(record.key, miss);
        stats.misses.add(record.key);
      }
    } else {
      accumulator.matchedActual.delete(record.key);
      accumulator.detectedActual.delete(record.key);
      accumulator.missMap.delete(record.key);
      stats.matchedActual.delete(record.key);
      stats.detectedActual.delete(record.key);
      stats.misses.delete(record.key);
    }

    Object.keys(record.tools).forEach((tool) => {
      const scores = actualNgScoreCandidates([record], tool, state.actualNgOtherToolExclusionScore);
      const bucket = liveScoreBucket(accumulator, record.position, tool);
      scores.eligible.forEach((score) => adjustLiveScore(bucket, 'eligible', score, delta));
      scores.excluded.forEach((score) => adjustLiveScore(bucket, 'excluded', score, delta));
    });
  }

  function appendRowToLiveDashboardDates(accumulator, row) {
    const date = dashboardDateForRow(row);
    if (!date) {
      accumulator.dashboardUnknownRows += 1;
      return;
    }
    if (!accumulator.dashboardDates.has(date))
      accumulator.dashboardDates.set(date, { recordMap:new Map(), total:0, ng:0, cells:new Map(), cellNg:0 });
    const bucket = accumulator.dashboardDates.get(date);
    const key = analysisRowKey(row);
    const previous = bucket.recordMap.get(key);
    const record = aggregateRows(previous ? previous.sourceRows.concat(row) : [row])[0];
    applyThresholdSimulation([record]);
    if (!previous) bucket.total += 1;
    else if (previous.totalResult === 'NG') bucket.ng -= 1;
    if (record.totalResult === 'NG') bucket.ng += 1;
    const cellKey=analysisCellKey(record),before=bucket.cells.get(cellKey)||0;
    const after=before-(previous?.totalResult==='NG'?1:0)+(record.totalResult==='NG'?1:0);
    bucket.cells.set(cellKey,after);
    bucket.cellNg+=(after>0?1:0)-(before>0?1:0);
    bucket.recordMap.set(key, record);
  }

  function appendRowsToLiveAnalysisAccumulator(accumulator, rows) {
    (rows || []).forEach((row) => {
      appendRowToLiveDashboardDates(accumulator, row);
      const key = analysisRowKey(row);
      const target=accumulator.csvTargets?.get(resultKey(row.position,row.cellId));
      if (target && !accumulator.actualMap.has(key)) {
        const undated=resultKey(row.position,row.cellId);
        const existing=accumulator.actualMap.get(undated);
        if (key!==undated && existing?.every(image=>image.csvOnly) && !accumulator.recordMap.has(undated)) {
          accumulator.actualMap.delete(undated);adjustLiveCount(accumulator.actualCountByPosition,row.position,-1);
        }
        accumulator.actualMap.set(key,[{...target,key:`csv:${key}`,captureTimestamp:dashboardDateForRow(row)}]);
        adjustLiveCount(accumulator.actualCountByPosition,row.position,1);
      }
      const previous = accumulator.recordMap.get(key);
      if (previous) updateLiveRecordContribution(accumulator, previous, -1);
      const record = aggregateRows(previous ? previous.sourceRows.concat(row) : [row])[0];
      applyThresholdSimulation([record]);
      if (previous) {
        Object.defineProperty(record, '_liveIndex', { value:previous._liveIndex, enumerable:false });
        accumulator.records[previous._liveIndex] = record;
      }
      else {
        Object.defineProperty(record, '_liveIndex', { value:accumulator.records.length, enumerable:false });
        accumulator.records.push(record);
        if (accumulator.resultCellIdSamples.length < 3 && !accumulator.resultCellIdSamples.includes(record.cellId))
          accumulator.resultCellIdSamples.push(record.cellId);
      }
      accumulator.recordMap.set(key, record);
      updateLiveRecordContribution(accumulator, record, 1);
      accumulator.appendedRows += 1;
    });
  }

  function liveAnalysisModel(accumulator) {
    const positions = positionNames();
    const tools = [...accumulator.globalToolRefs.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric:true, sensitivity:'base' }));
    const misses = [...accumulator.missMap.values()].sort((a, b) => positions.indexOf(a.position) - positions.indexOf(b.position) || a.cellId.localeCompare(b.cellId));
    const positionSummaries = positions.map((position) => {
      const stats = livePositionStats(accumulator, position);
      const actualNg = Number(accumulator.actualCountByPosition.get(position) || 0);
      return {
        position, input:!!state.resultInputs[position], total:stats.total, ng:stats.ng, ok:stats.ok,
        ngRate:stats.total ? stats.ng / stats.total : 0, actualNg,
        detected:stats.detectedActual.size, misses:stats.misses.size,
        unmatched:Math.max(0, actualNg - stats.matchedActual.size)
      };
    });
    const positionToolSummaries = positions.map((position) => {
      const stats = livePositionStats(accumulator, position);
      const positionTools = [...stats.toolRefs.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric:true, sensitivity:'base' }));
      return {
        position, input:!!state.resultInputs[position], totalNg:stats.ng,
        tools:positionTools.map((tool) => {
          const bucket = liveScoreBucket(accumulator, position, tool);
          const ng = Number(stats.toolNg.get(tool) || 0);
          return {
            tool, ng, denominator:stats.ng, rate:stats.ng ? ng / stats.ng : 0,
            minNgScore:Number.isFinite(bucket.eligibleMin) ? bucket.eligibleMin : null,
            excludedActualNgScoreCount:bucket.excludedCount,
            actualNgExclusionThreshold:clampScore(state.actualNgOtherToolExclusionScore, 0.80),
            threshold:getThreshold(position, tool)
          };
        })
      };
    });
    const uniqueCellCount = accumulator.cellStats.size;
    const ngCellCount = accumulator.ngCellCount;
    return {
      records:accumulator.records, recordMap:accumulator.recordMap, actualMap:accumulator.actualMap,
      uniqueCellCount, ngCellCount, ngCellRate:uniqueCellCount ? ngCellCount / uniqueCellCount : 0,
      misses, detectedActual:accumulator.detectedActual, tools, positionSummaries, positionToolSummaries,
      actualUniqueCount:accumulator.actualMap.size, matchedActualCount:accumulator.matchedActual.size,
      unmatchedActualCount:Math.max(0, accumulator.actualMap.size - accumulator.matchedActual.size),
      resultCellIdSamples:accumulator.resultCellIdSamples, actualCellIdSamples:accumulator.actualCellIdSamples,
      duplicates:[...accumulator.duplicateMap.values()]
    };
  }

  function applyAnalysisModel(model, rows = null) {
    state.model = model;
    if (state.dashboardDate) {
      const sourceRows = rows || Object.values(state.resultInputs).flatMap((input) => input.rows || []);
      const selectedRows = sourceRows.filter(row => dashboardDateForRow(row) === state.dashboardDate);
      const selectedKeys = new Set(selectedRows.map(row => resultKey(row.position,row.cellId)));
      const selectedNg = state.ngImages.filter(image => {
        const date = dashboardDateForImage(image);
        return date ? date === state.dashboardDate : selectedKeys.has(resultKey(image.position,image.cellId));
      });
      state.dashboardModel = buildAnalysisModel(selectedRows, selectedNg);
    } else state.dashboardModel = state.model;
    const { misses, tools } = state.model;
    const positions = positionNames();
    if (!positions.includes(state.selectedMissPosition)) state.selectedMissPosition = positions[0] || '';
    if (misses.length && !misses.some((item) => item.position === state.selectedMissPosition)) state.selectedMissPosition = misses[0].position;
    if (state.analysisPosition !== 'ALL' && !positions.includes(state.analysisPosition)) state.analysisPosition = 'ALL';
    if (!tools.includes(state.analysisTool)) state.analysisTool = tools[0] || '';
  }

  function rebuildModel(renderPage = true) {
    if(state.remoteAnalysis){refreshAgentDashboard();return;}
    const positions = positionNames();
    const rows = positions.flatMap(position => state.resultInputs[position]?.rows || []);
    if (state.simulationLiveActive) {
      const accumulator = createLiveAnalysisAccumulator(state.ngImages);
      appendRowsToLiveAnalysisAccumulator(accumulator, rows);
      state.simulationLiveAccumulator = accumulator;
      applyAnalysisModel(liveAnalysisModel(accumulator), rows);
    } else {
      state.simulationLiveAccumulator = null;
      applyAnalysisModel(buildAnalysisModel(rows), rows);
    }
    scheduleAnalysisSnapshot();
    if (renderPage && state.page !== 'classification' && state.initialized) renderCurrentPage();
  }



export {
  aggregateRows,
  appendRowsToLiveAnalysisAccumulator,
  applyAnalysisModel,
  applyThresholdSimulation,
  buildAnalysisModel,
  createLiveAnalysisAccumulator,
  liveAnalysisModel,
  rebuildModel
};
