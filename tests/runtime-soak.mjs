// Synthetic Web comparison workload only. No Agent connections or production data.
import assert from 'node:assert/strict';
import { runtimeCompareParseJsonl, runtimeCompareDatasetsAsync } from '../web-src/simulation/compare.js';
const size = Number(process.argv[2] || 10000);
const seconds = Number(process.argv[3] || 0);
assert(Number.isInteger(size) && size > 0 && size <= 100000);
assert(Number.isFinite(seconds) && seconds >= 0 && seconds <= 86400);
const input = delta => Array.from({length:size}, (_,ordinal)=>JSON.stringify({
  position:'TOP',sourcePath:'D:/synthetic/'+ordinal+'.jpg',ordinal,cellId:String(ordinal),time:'2026-01-01',status:'OK',
  values:{'Locate/Red|maxScore':ordinal%10===0?delta:0.5,'Locate/Red|count':2,'Green|bestTag':'A'},errors:[]
})).join('\n');
const a=input(.6), b=input(.8);
const start=performance.now();
let rounds=0, peak=0, report=0;
do {
  const begin=performance.now();
  const result=await runtimeCompareDatasetsAsync(runtimeCompareParseJsonl(a),runtimeCompareParseJsonl(b));
  assert.equal(result.summary.matchedCount,size);
  assert.equal(result.summary.changedCount,Math.ceil(size/10));
  rounds++;
  peak=Math.max(peak,process.memoryUsage().rss);
  const elapsed=performance.now()-start;
  if (elapsed>=report || elapsed>=seconds*1000) {
    console.log(JSON.stringify({size,rounds,elapsedMs:Math.round(elapsed),lastMs:Math.round(performance.now()-begin),peakSampledRssMiB:Math.round(peak/1048576)}));
    report=elapsed+60000;
  }
} while(performance.now()-start<seconds*1000);
