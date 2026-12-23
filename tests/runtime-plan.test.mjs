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
