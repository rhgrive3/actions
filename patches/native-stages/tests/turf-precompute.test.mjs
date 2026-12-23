import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {deflateSync} from 'node:zlib';
import {createHash,webcrypto} from 'node:crypto';
import {readTurfPack,turfRulesSha} from '../../../scripts/lib/inkwave-turf-precompute.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const source=file=>fs.readFileSync(new URL('../runtime/'+file,import.meta.url),'utf8');

const mask=Buffer.from([1,1,1,1]);
const record=Buffer.from(JSON.stringify({
 schema:2,id:'reviewed',extra:{},manifest:{faces:[{}],prebuiltFaces:1},
 arrays:{mask:{type:'Uint8Array',length:4,chunks:[{file:'mask.0.bin',bytes:4,sha256:sha(mask)}]}},
}));
const packed=Buffer.from([3,1]),compressed=deflateSync(packed);
const digest=sha(record),rule='1'.repeat(64);
const spec={
 schema:1,id:'reviewed',stageSha256:digest,sourceStageSha256:digest,rulesSha256:rule,waterY:-1.6,
 cells:4,faces:1,bytes:packed.length,sha256:sha(packed),assetBytes:compressed.length,assetSha256:sha(compressed),
};

test('build admits only the exact stage/rule version and both exact sidecar payloads',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'iw-turf-admission-'));
 const put=s=>{fs.writeFileSync(path.join(root,'reviewed.json'),JSON.stringify(s));fs.writeFileSync(path.join(root,'reviewed.bin'),compressed);};
 try{
  put(spec);
  assert.deepEqual(readTurfPack('reviewed',digest,'2'.repeat(64),rule,root),{data:compressed,spec:{...spec,stageSha256:'2'.repeat(64)}});
  assert.equal(readTurfPack('reviewed','3'.repeat(64),digest,rule,root),null);
  assert.equal(readTurfPack('reviewed',digest,digest,'3'.repeat(64),root),null);
  for(const change of [{schema:0},{id:'edited'},{assetBytes:999},{sha256:'4'.repeat(64)},{assetSha256:'4'.repeat(64)}]){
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
  for(const file of ['src/config.js','src/world/level.js','src/world/maps.js',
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
