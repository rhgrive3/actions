import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {deflateSync} from 'node:zlib';
import {createHash,webcrypto} from 'node:crypto';
import {readTurfPack,turfRulesSha} from '../../../scripts/lib/inkwave-turf-precompute.mjs';
import {packTurfLevel,turfPlaneColumns} from '../runtime/turf-precompute.mjs';
import {Vector3} from '../../../inkwave-public/vendor/three/build/three.module.js';
const sha=b=>createHash('sha256').update(b).digest('hex');
const source=file=>fs.readFileSync(new URL('../runtime/'+file,import.meta.url),'utf8');

const mask=Buffer.from([1,1,1,1]);
const record=Buffer.from(JSON.stringify({
 schema:2,id:'reviewed',extra:{},manifest:{faces:[{}],prebuiltFaces:1},
 arrays:{mask:{type:'Uint8Array',length:4,chunks:[{file:'mask.0.bin',bytes:4,sha256:sha(mask)}]}},
}));
const packed=Buffer.from([3,1,1,0,0]),compressed=deflateSync(packed);
const digest=sha(record),rule='1'.repeat(64);
const spec={
 schema:2,id:'reviewed',stageSha256:digest,sourceStageSha256:digest,rulesSha256:rule,waterY:-1.6,
 cells:4,faces:1,planes:1,bytes:packed.length,sha256:sha(packed),assetBytes:compressed.length,assetSha256:sha(compressed),
};

test('build admits only the exact stage/rule version and both exact sidecar payloads',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'iw-turf-admission-'));
 const put=s=>{fs.writeFileSync(path.join(root,'reviewed.json'),JSON.stringify(s));fs.writeFileSync(path.join(root,'reviewed.bin'),compressed);};
 try{
  put(spec);
  assert.deepEqual(readTurfPack('reviewed',digest,'2'.repeat(64),rule,root),{data:compressed,spec:{...spec,stageSha256:'2'.repeat(64)}});
  assert.equal(readTurfPack('reviewed','3'.repeat(64),digest,rule,root),null);
  assert.equal(readTurfPack('reviewed',digest,digest,'3'.repeat(64),root),null);
  for(const change of [{schema:1},{planes:2},{planes:-1},{planes:0},{id:'edited'},{assetBytes:999},{sha256:'4'.repeat(64)},{assetSha256:'4'.repeat(64)}]){
   put({...spec,...change});assert.equal(readTurfPack('reviewed',digest,digest,rule,root),null);
  }
  fs.unlinkSync(path.join(root,'reviewed.bin'));assert.equal(readTurfPack('reviewed',digest,digest,rule,root),null);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('editing a composed source rule input changes the receipt and drops installed packs',()=>{
 const stageRoot=fs.mkdtempSync(path.join(os.tmpdir(),'iw-turf-edited-source-'));
 const candidate=fs.mkdtempSync(path.join(os.tmpdir(),'iw-turf-old-pack-'));
 try{
  const sourceRoot=new URL('../../../inkwave-public/',import.meta.url);
  for(const file of ['src/config.js','src/game/physics.js','src/world/level.js','src/world/maps.js',
   'vendor/three/build/three.module.js','vendor/three/build/three.core.js']){
   const dest=path.join(stageRoot,file);
   fs.mkdirSync(path.dirname(dest),{recursive:true});
   fs.copyFileSync(new URL(file,sourceRoot),dest);
  }
  const before=turfRulesSha(stageRoot);
  fs.writeFileSync(path.join(candidate,'reviewed.json'),JSON.stringify({...spec,rulesSha256:before}));
  fs.writeFileSync(path.join(candidate,'reviewed.bin'),compressed);
  assert.ok(readTurfPack('reviewed',digest,digest,before,candidate));
  fs.appendFileSync(path.join(stageRoot,'src/world/level.js'),'\n// edited upstream level\n');
  const after=turfRulesSha(stageRoot);
  assert.notEqual(after,before);
  assert.equal(readTurfPack('reviewed',digest,digest,after,candidate),null);
  fs.copyFileSync(new URL('src/world/level.js',sourceRoot),path.join(stageRoot,'src/world/level.js'));
  assert.equal(turfRulesSha(stageRoot),before);
  fs.appendFileSync(path.join(stageRoot,'src/game/physics.js'),'\n// edited upstream footing rule\n');
  const changedFooting=turfRulesSha(stageRoot);
  assert.notEqual(changedFooting,before);
  assert.equal(readTurfPack('reviewed',digest,digest,changedFooting,candidate),null);
 }finally{fs.rmSync(stageRoot,{recursive:true,force:true});fs.rmSync(candidate,{recursive:true,force:true});}
});

async function fixture({metadata=spec,sidecar=compressed,delaySidecar=false}={}){
 const calls=[],requests=[];let released;
 const ready=new Promise(resolve=>{released=resolve;});
 const context=vm.createContext({DecompressionStream,Blob,URL,DOMException,AbortController,TextDecoder,setTimeout,clearTimeout,
  location:{href:'https://test.invalid/index.html'},crypto:{subtle:{digest:async(...args)=>{
   const output=await webcrypto.subtle.digest(...args);
   if(Buffer.from(args[1]).equals(packed))setImmediate(released);
   return output;
  }}},fetch:async (url,{signal}={})=>{
   calls.push(url);
   if(url.endsWith('stage.json'))return new Response(record);
   if(url.includes('/turf-')){
    requests.push(signal);
    if(delaySidecar)return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    return sidecar?new Response(sidecar):new Response(null,{status:404});
   }
   if(sidecar===compressed&&metadata===spec&&!delaySidecar)await ready;
   return new Response(mask);
  }});
 const config={prebuilt:{baseURL:'/native/',stages:{reviewed:{bytes:record.length,stageSha256:digest,turf:metadata}}}};
 const synthetic=values=>new vm.SyntheticModule(Object.keys(values),function(){
  for(const [k,v]of Object.entries(values))this.setExport(k,v);
 },{context});
 const turf=new vm.SourceTextModule(source('turf-precompute.mjs'),{context});
 const loader=new vm.SourceTextModule(source('prebuilt-load.mjs'),{context});
 await loader.link(s=>s==='./build-config.mjs'?synthetic({nativeStageBuild:config}):
  s==='./turf-precompute.mjs'?turf:synthetic({PREBUILT_SCHEMA:2,unpackFacesAsync(){throw Error('unused');}}));await loader.evaluate();
 return {load:loader.namespace.loadPrebuiltSource,take:turf.namespace.takeTurfPack,calls,requests};
}
const shape={mask,faces:[{}],nativeWaterY:-1.6};

test('verified stage gets the exact optional pack, owned by one level preparation',async()=>{
 const f=await fixture(),data=await f.load('reviewed');
 assert.deepEqual(Buffer.from(f.take(data,shape).packed),packed);
 assert.equal(f.take(data,shape),null);
 const edited=await f.load('reviewed');
 assert.equal(f.take(edited,{...shape,nativeWaterY:-1.7}),null);
 const mismatched=await f.load('reviewed');
 assert.equal(f.take(mismatched,{...shape,faces:[]}),null);
});
test('corrupt, short, missing, oversized or stale optimization does not reject the verified stage',async()=>{
 const bad=Buffer.from(compressed);bad[1]^=1;
 for(const options of [{sidecar:bad},{sidecar:compressed.subarray(1)},{sidecar:null},
  {sidecar:Buffer.concat([compressed,Buffer.alloc(1)])},{metadata:{...spec,stageSha256:'0'.repeat(64)}}]){
  const f=await fixture(options),data=await f.load('reviewed');
  assert.deepEqual(Buffer.from(data.mask),mask);
  assert.equal(f.take(data,shape),null);
 }
});
test('optional fetch does not hold geometry readiness and is aborted when not ready',async()=>{
 const f=await fixture({delaySidecar:true}),data=await f.load('reviewed');
 assert.equal(f.take(data,shape),null);
 assert.equal(f.requests.length,1);
 assert.ok(f.requests[0].aborted);
});
test('a pre-aborted or display-only load issues no Turf request',async()=>{
 const f=await fixture(),ctrl=new AbortController();
 ctrl.abort();
 await assert.rejects(f.load('reviewed',ctrl.signal),{name:'AbortError'});
 await assert.rejects(f.load('reviewed',undefined,{displayOnly:true}),/display arrays incomplete/);
 assert.equal(f.requests.length,0);
});


async function detailFixture(){
 const context=vm.createContext({});
 const detail=new vm.SourceTextModule(source('native-paint-detail.mjs'),{context});
 const synthetic=values=>new vm.SyntheticModule(Object.keys(values),function(){
  for(const [k,v] of Object.entries(values))this.setExport(k,v);
 },{context});
 await detail.link(name=>{
  if(name==='three')return synthetic({Vector3});
  if(name==='../../../src/core/ctx.js')return synthetic({G:{}});
  if(name==='../../splatoon3/runtime/paint-ownership.mjs')return synthetic({paintShapeSeed(){}});
  throw Error('Unexpected detail-plane dependency: '+name);
 });
 await detail.evaluate();
 return detail.namespace;
}
function planeLevel(){
 const v=(...xyz)=>new Vector3(...xyz);
 const face=(id,origin,n,bounds,triangles=[0],turf=true)=>({
  id,origin:v(...origin),n:v(...n),u:v(1,0,0),v:v(0,0,-1),bounds,triangles,turf,
 });
 const bounds=[[1,0,1],[2,1,2]],far=[[20,0,20],[21,1,21]];
 return {turfIgnore:new Uint8Array([0,1,0,0,1]),data:{
  triangles:new Float32Array([1,0,1,1,0,2,2,0,1, 20,0,20,20,0,21,21,0,20]),
 },faces:[
  face(0,[-0,-0,-0],[0,1,0],bounds),face(1,[1,0,1],[0,1,0],bounds),
  face(2,[1,1,1],[0,.86,.51],bounds),face(3,[1,1,1],[0,.87,.49],bounds),
  face(4,[20,4,20],[0,.86,.51],far,[1]),face(5,[20,4,20],[0,.87,.49],far,[1]),
  face(6,[1,0,1],[0,1,0],bounds,[],false),
 ]};
}
test('Turf detail table preserves map order, group identity, exact bases and signed zero',async()=>{
 const {nativeDetailPlanes,restoreNativeDetailPlanes}=await detailFixture();
 const graph=planeLevel(),old=nativeDetailPlanes(graph);
 assert.deepEqual([...old.values()].map(p=>p.id),[1,1,2,2,3,3]);
 assert.ok(Object.is(old.get(graph.faces[0]).d,-0));
 const {packed,planes}=packTurfLevel(graph,old),columns=turfPlaneColumns({cells:graph.turfIgnore.length,faces:graph.faces.length},packed);
 // Test a nonzero and unaligned parent byte offset as well.
 const wrapped=new Uint8Array(packed.length+1);wrapped.set(packed,1);
 const clone=planeLevel(),offsetColumns=turfPlaneColumns({cells:clone.turfIgnore.length,faces:clone.faces.length},wrapped.subarray(1));
 assert.deepEqual([...columns.horizontal],[6]);
 assert.equal(restoreNativeDetailPlanes(clone,offsetColumns,planes),true);
 const replay=nativeDetailPlanes(clone);
 assert.deepEqual([...replay.keys()].map(f=>f.id),[...old.keys()].map(f=>f.id));
 for(const [f,p] of old){
  const q=replay.get(clone.faces[f.id]);
  assert.deepEqual(q,p);
  assert.equal(q.u===clone.faces[f.id].u,p.u===f.u);
  assert.equal(q.n===clone.faces[f.id].n,p.n===f.n);
  assert.equal(q.v===clone.faces[f.id].v,p.v===f.v);
 }
 const [a,b,c,d,e,f]=replay.values();
 assert.equal(a,b);assert.equal(c,d);assert.equal(e,f);assert.notEqual(c,e);
 assert.equal(c.n,e.n);assert.equal(c.u,e.u);assert.equal(c.v,e.v);
 assert.ok(Object.is(a.d,-0));
 assert.equal(nativeDetailPlanes(clone),replay);
});

test('bad Turf detail membership cannot partially replace the original grouper',async()=>{
 const {nativeDetailPlanes,restoreNativeDetailPlanes}=await detailFixture();
 const graph=planeLevel(),old=nativeDetailPlanes(graph);
 const {packed,planes}=packTurfLevel(graph,old);
 const spec={cells:graph.turfIgnore.length,faces:graph.faces.length};
 for(const [index,id] of [[0,2],[1,0],[3,65535],[6,3]]){
  const mutated=packed.slice(),columns=turfPlaneColumns(spec,mutated),clone=planeLevel();
  columns.membership.setUint16(index*2,id,true);
  assert.equal(restoreNativeDetailPlanes(clone,columns,planes),false);
  assert.deepEqual([...nativeDetailPlanes(clone).values()],[...old.values()]);
 }
 const wrongOrder=planeLevel(),columns=turfPlaneColumns(spec,packed);
 wrongOrder.faces[2].id=3;
 assert.equal(restoreNativeDetailPlanes(wrongOrder,columns,planes),false);
 assert.equal(restoreNativeDetailPlanes(planeLevel(),columns,planes+1),false);
});
