import test from 'node:test';
import assert from 'node:assert/strict';
import { originalTool, originalCatalog, originalGroups, originalStats, originalCompare, originalPolicy, originalSdk, originalTruth, originalAccept } from '../web-src/dashboard/original-data.js';

const row=(path,result,score,cell='same')=>({path,processed:'derived.jpg',cell,position:'A',result,tools:[{name:'Inspect',result,score}]});
test('image denominator survives repeated Cell ID, path aliases, multiple crops and unknowns',()=>{
 const a=originalGroups([row('C:/a.jpg','OK',0),row('c:\\a.jpg','NG',.7),row('C:/b.jpg','OK',.1),row('C:/c.jpg','ERROR',null)]);
 assert.equal(a.length,3);
 assert.deepEqual(originalStats(a),{total:3,ng:1,ok:1,unknown:1});
 assert.equal(a[0].parts.length,2);
 assert.equal(originalGroups([row('','OK',1),row('','NG',1)]).length,2);
});
test('one original, two NG tools and seven regions still count once',()=>{
 const a=row('x','NG',.4);a.tools.push({name:'Other',result:'NG',score:.8});
 a.log={values:{'Inspect|count':7,'Locate/Child|count':0,'Locate/Child|sdk.Score':.28}};
 const g=originalGroups([a])[0];
 assert.equal(originalStats([g]).ng,1);
 assert.deepEqual(originalSdk(g,'Locate/Child','count'),[0]);
 assert.deepEqual(originalSdk(g,'Locate/Child','sdk.Score'),[.28]);
 assert.deepEqual(originalSdk(g,'Inspect','sdk.Score'),[]);
});
test('comparison pairs unique full paths, separates unmatched and truth unknown',()=>{
 const a=originalGroups([row('C:/1/a.jpg','NG',.4),row('C:/2/a.jpg','OK',.1)]);
 const b=originalGroups([row('C:/1/a.jpg','OK',.2),row('C:/3/a.jpg','NG',.7)]);
 assert.deepEqual(originalCompare(a,b),{both:1,changed:1,onlyA:1,onlyB:1,unknown:0});
 assert.equal(originalTruth(a,new Map([['c:/1/a.jpg','OK']])).falsePositive,1);
});
test('what-if never mutates base and retains missing scores',()=>{
 const a=originalGroups([row('x','NG',.4),row('y','NG',null)]);
 assert.equal(originalPolicy(a[0],'Inspect',.5),'OK');
 assert.equal(originalPolicy(a[1],'Inspect',.5),'UNKNOWN');
 assert.equal(a[0].result,'NG');
});
test('late and conflicting snapshots cannot replace terminal results',()=>{
 const a={attempt:2,revision:5,terminal:true};
 assert.equal(originalAccept(a,{attempt:2,revision:4}),false);
 assert.equal(originalAccept(a,{attempt:2,revision:6}),false);
 assert.equal(originalAccept(a,{attempt:1,revision:99}),false);
 assert.equal(originalAccept(a,{attempt:3,revision:1}),true);
});
test('crop count requires complete observations and a single workspace',()=>{
 const parts=[1,3].map(n=>({...row('C:/same.jpg','OK',.1),log:{values:{'T|count':n}}}));
 const g=originalGroups(parts)[0];
 assert.deepEqual(originalSdk(g,'T','count'),[4]);
 parts[1].workspace='other';
 assert.deepEqual(originalSdk(g,'T','count'),[]);
 delete parts[1].workspace; delete parts[1].log;parts[1].tools=[];
 assert.deepEqual(originalSdk(g,'T','count'),[]);
 assert.equal(originalPolicy(g,'Inspect',.6),'UNKNOWN');
});
test('relative names never pair between runs and mismatched payload is hidden',()=>{
 const g=originalGroups([{...row('a.jpg','OK',.1),seq:1,payload:JSON.stringify({sourcePath:'b.jpg',ordinal:1,position:'A',values:{'T|count':3}})}]);
 assert.equal(originalCompare(g,g).both,0);
 assert.deepEqual(originalSdk(g[0],'T','count'),[]);
});

test('direct re-inputs and distinct positions survive, ambiguous comparisons are excluded',()=>{
 const a=row('C:/a.jpg','OK',0);
 const direct={...a,processed:a.path};
 const repeated=originalGroups([direct,{...direct,seq:2}]);
 assert.equal(repeated.length,2);
 assert.equal(originalGroups([a,{...a,position:'B'}]).length,2);
 assert.equal(originalCompare(repeated,[repeated[0]]).both,0);
 assert.equal(originalTruth(repeated,new Map([['c:/a.jpg','NG']])).positive,0);
});

test('verdict filtering cannot turn a repeated path into a unique match',()=>{
 const inputs=['OK','NG'].map(v=>({...row('C:/same.jpg',v,.4),processed:''}));
 const ng=originalGroups(inputs).filter(g=>g.result==='NG');
 assert.equal(originalCompare(ng,originalGroups(inputs.slice(0,1))).both,0);
 assert.equal(originalTruth(ng,new Map([['c:/same.jpg','OK']])).negative,0);
});
test('name-only verdicts cannot bind to either of two SDK paths or duplicate tools',()=>{
 const a=row('C:/x.jpg','NG',.6);
 a.log={values:{'A/Inspect|count':1,'B/Inspect|count':2}};
 const catalog=originalCatalog(originalGroups([a]));
 assert.equal(catalog.length,2);assert.ok(catalog.every(t=>!t.base));
 delete a.log;
 assert.equal(originalCatalog(originalGroups([a,{...a,position:'B'}])).length,0);
 a.tools.push(a.tools[0]);
 assert.equal(originalCatalog(originalGroups([a])).length,0);
});

test('SDK-only path cannot borrow a verdict from another scope or unbound row',()=>{
 const sdk={...row('C:/one','OK',1),workspace:'X',tools:[],log:{values:{'A/Inspect|count':1}}};
 const legacy={...row('C:/two','NG',.6),workspace:'X'};
 for(const other of [{...legacy,position:'B'},{...legacy,workspace:'Y'},legacy]){
   const catalog=originalCatalog(originalGroups([sdk,other]));
   assert.deepEqual(catalog.map(t=>[t.path,t.base]),[['A/Inspect',false]]);
 }
 assert.equal(originalCatalog(originalGroups([{...sdk,tools:legacy.tools}]))[0].base,true);
});

test('malformed log keys cannot provide an SDK path for another row',()=>{
 const sdk={...row('C:/x','NG',.8),tools:[],log:{values:{'A/Inspect|count':2}}};
 for(const key of ['A/InspectX','A/Inspect|','|count','A/Inspect']){
   const other={...row('C:/y','OK',.1),log:{values:{[key]:1}}};
   const catalog=originalCatalog(originalGroups([sdk,other]));
   assert.deepEqual(catalog.map(t=>[t.path,t.base]),[['A/Inspect',false]]);
 }
});

test('invalid metrics and broken qualifiers never authorize even a name-only binding',()=>{
 for(const key of ['A/Inspect| ','A/Inspect|\t','A/Inspect||blue','A/Inspect|count|','A/Inspect|count|red','A//Inspect|count','A/Inspect|count|blue|green']){
  const p={...row('C:/one','NG',.4),log:{values:{[key]:1}}};
  assert.deepEqual(originalCatalog(originalGroups([p])),[],key);
 }
});
test('kind-qualified fields remain independently readable without borrowing legacy judgments',()=>{
 const values={'A/Inspect|count|green':1,'A/Inspect|count|blue':'0','A/Inspect|sdk.ROI|blue':'[1,2]'};
 const a={...row('C:/one','NG',.4),log:{values}};
 const groups=originalGroups([a]),cat=originalCatalog(groups);
 assert.deepEqual(cat.map(t=>[t.path,t.kind,t.metrics,t.base]),[
  ['A/Inspect','green',['count'],false],['A/Inspect','blue',['count','sdk.ROI'],false]]);
 assert.deepEqual(originalSdk(groups[0],'A/Inspect','count','green'),[1]);
 assert.deepEqual(originalSdk(groups[0],'A/Inspect','count','blue'),[0]);
 assert.deepEqual(originalSdk(groups[0],'A/Inspect','sdk.ROI','blue'),[[1,2]]);
 assert.deepEqual(originalSdk(groups[0],'A/Inspect','sdk.ROI','green'),[]);
});
test('one qualified path binds but a second qualified path blocks every matching name',()=>{
 const make=(path,key)=>({...row(path,'OK',.4),log:{values:{[key]:1}}});
 const a=make('C:/one','A/Inspect|count|green');
 assert.equal(originalCatalog(originalGroups([a]))[0].base,true);
 const b=make('C:/two','B/Inspect|count|green');
 const cat=originalCatalog(originalGroups([a,b]));
 assert.equal(cat.length,2);
 assert.ok(cat.every(t=>!t.base));
});

test('valid measurements survive malformed neighbors without authorizing judgments',()=>{
 for(const bad of ['A/Inspect| ','A/\u0085/Inspect|count','A/\uFEFF/Inspect|count','A/Inspect||green']){
   const values={'A/Inspect|count|green':3,[bad]:2};
   const groups=originalGroups([{...row('C:/one','NG',.9),log:{values}}]);
   const catalog=originalCatalog(groups);
   assert.equal(catalog.length,1);
   assert.equal(catalog[0].base,false);
   assert.deepEqual(originalSdk(groups[0],'A/Inspect','count','green'),[3]);
 }
});

test('blocked path and stage collisions expose no legacy scores or tool judgments',()=>{
 for(const keys of [['A/Inspect|count|green','B/Inspect|count|green'],['A/Inspect|count|green','A/Inspect|count|blue']]){
   const groups=originalGroups(keys.map((k,i)=>({...row('C:/'+i+'.jpg',i?'OK':'NG',i ? .12 : .95),log:{values:{[k]:i+1}}})));
   const entries=originalCatalog(groups);
   assert.equal(entries.length,2);
   for(const e of entries)for(const g of groups){
     assert.deepEqual(originalTool(g,e),{result:'UNKNOWN',scores:[],tools:[]});
   }
   assert.deepEqual(groups.map(g=>g.result),['NG','OK']);
   assert.deepEqual(groups.map((g,i)=>originalSdk(g,entries[i].path,'count',entries[i].kind)),[[1],[2]]);
 }
});
