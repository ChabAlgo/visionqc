import test from 'node:test';
import assert from 'node:assert/strict';
import { runtimeLogPlan, runtimeToolMetrics } from '../web-src/simulation/runtime-log.js';
const tool={name:'Inspect',path:'Inspect',type:'RedAnalyze'};
const info={ok:true,path:'a',fingerprint:'stamp',streams:[{name:'s',tools:[tool]}]};
const req={mode:'green',positions:[{key:'p',greenWorkspacePath:'a',greenStreamName:'s'}]};
const form={positions:{p:{greenWorkspaceInfo:info}}};
test('selection binds original fields and fails closed on stale or unsupported settings',()=>{
 const read=()=>({fingerprint:'stamp',fields:[{path:'Inspect',type:'RedAnalyze',metric:'maxArea'}]});
 assert.deepEqual(runtimeLogPlan(req,form,()=>null),[]);
 const def={mode:'green',positions:[{...req.positions[0],greenStreamName:''}]};
 const defaults={positions:{p:{greenWorkspaceInfo:{...info,streams:[info.streams[0],{name:'기본값',tools:[tool]}]}}}};
 assert.equal(runtimeLogPlan(def,defaults,read)[0].stream,'기본값');
 assert.throws(()=>runtimeLogPlan(def,form,read),/Stream/);
 def.positions[0].streamName=' s ';
 assert.equal(runtimeLogPlan(def,defaults,read)[0].stream,'s');
 assert.equal(runtimeLogPlan(req,form,read)[0].fields[0].metric,'maxArea');
 assert.throws(()=>runtimeLogPlan(req,form,()=>({...read(),fingerprint:'old'})));
 assert.throws(()=>runtimeLogPlan(req,form,()=>({...read(),fields:[{...read().fields[0],metric:'bestTag'}]})));
 assert.deepEqual(runtimeToolMetrics({type:'BlueRead'}),['count','maxScore','meanScore']);
 assert.deepEqual(runtimeToolMetrics({type:'Unknown'}),[]);
 const upper={mode:'green',positions:[{...req.positions[0],greenStreamName:'S'}]};
 assert.equal(runtimeLogPlan(upper,form,k=>k.endsWith(',"s"]')?read():null)[0].stream,'s');
 assert.throws(()=>runtimeLogPlan(req,{positions:{p:{greenWorkspaceInfo:{...info,streams:[{name:'s',tools:[tool,{...tool,path:'another'}]}]}}}},read));
});
test('missing metadata cannot silently bypass persisted profiles',()=>{
 const key='visionqc.runtime.v1.["a","s"]';
 const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{[key]:'{}',getItem:()=>null}});
 try {
   assert.throws(()=>runtimeLogPlan({mode:'green',positions:[{key:'p',greenWorkspacePath:'a'}]},{positions:{p:{}}}),/Stream/);
 } finally { if(old) Object.defineProperty(globalThis,'localStorage',old); else delete globalThis.localStorage; }
});

test('VPDL SDK fields remain tool-specific and separate from integrated profiles', async () => {
  const fields=[{path:'Inspect',type:'RedAnalyze',metric:'sdk.Score'}];
  const read=key=>key.includes('vpdl:') ? {fields,fingerprint:'stamp'} : null;
  assert.deepEqual(runtimeLogPlan(req,form,read),[]);
  const chain={...req,vpdlChain:true};
  assert.deepEqual(runtimeLogPlan(chain,form,read)[0].fields,fields);
  fields[0].metric='sdk.Tags.Score';
  assert.throws(()=>runtimeLogPlan(chain,form,read));
});

test('VPDL ROI maps four corners with scale, rotation and translation', async () => {
  const {roiCorners}=await import('../web-src/simulation/runtime-log.js');
  assert.deepEqual(roiCorners({pose:[0,2,-3,0,20,5],size:[4,3]}),[[20,5],[20,13],[11,13],[11,5]]);
  for(const pose of [[1,0,0,0,0,0],[1,0,0,1,Infinity,0],[1,0,1]]) assert.throws(()=>roiCorners({pose,size:[1,1]}));
});

test('runtime help explains every selectable SDK result and summary',async()=>{
  const {metricHelp}=await import('../web-src/host/metric-help.js');
  assert.match(metricHelp('count','GreenStandard'),/Green 검사 View/);
  assert.match(metricHelp('count','RedStandard'),/Red 결함 영역/);
  assert.match(metricHelp('count','Blue'),/Blue 특징/);
  const {runtimeDesigner}=await import('../web-src/simulation/runtime-log.js');
  globalThis.localStorage={getItem:()=>null};
  try {
    for(const [type,total] of [['RedStandard',49],['Blue',50],['GreenStandard',34]]) {
      const html=runtimeDesigner({path:'W',vpdlChain:true,info:{fingerprint:'test'}},{name:'S',tools:[{path:'T',name:'T',type}]});
      const labels=[...html.matchAll(/<label data-vq-tooltip="([^"]+)"><input [^>]*data-rl-field=/g)];
      assert.equal(labels.length,total,type);
      assert.equal(new Set(labels.map(m=>m[1])).size,total);
      for(const [,tip] of labels) assert.match(tip,/[가-힣]{2}/);
      if(type==='RedStandard') {
        assert.match(html,/후처리.{0,25}초/);
        assert.match(html,/결함.{0,12}0.{0,15}점수/);
      }
    }
  } finally {delete globalThis.localStorage;}
});

test('fixed Web actions and history filters have contextual help',async()=>{
  const {readFileSync,readdirSync}=await import('node:fs');
  const root=new URL('../web-src/',import.meta.url);
  const help=readFileSync(new URL('host/tooltips.js',root),'utf8');
  const files=readdirSync(root,{recursive:true}).filter(name=>name.endsWith('.js'));
  for(const name of files) {
    const source=readFileSync(new URL(name.replaceAll('\\','/'),root),'utf8');
    for(const [,action] of source.matchAll(/data-vq-action="([a-z-]+)"/g))
      assert.ok(help.includes(`'${action}':`)||help.includes(`action === '${action}'`),action);
    for(const [,field] of source.matchAll(/data-history-field="(\w+)"/g))
      assert.ok(help.includes(`${field}:'`),field);
  }
});
