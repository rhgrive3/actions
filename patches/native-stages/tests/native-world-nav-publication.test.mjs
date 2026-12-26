import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
if(!vm.SourceTextModule){
 test('navigation publication VM subprocess',()=>{const env={...process.env};delete env.NODE_TEST_CONTEXT;execFileSync(process.execPath,['--max-old-space-size=128','--experimental-vm-modules','--test',fileURLToPath(import.meta.url)],{env,stdio:'pipe'});});
}else{
 const {createRecoveryFixture}=await import('./native-world-recovery-fixture.mjs');
 for(const stop of ['none','signal','generation'])test('detached navigation '+stop+' publishes only completed current candidate',async()=>{
  let ready,release,current=true,received;
  const entered=new Promise(resolve=>ready=resolve),gate=new Promise(resolve=>release=resolve);
  const f=await createRecoveryFixture({}, {modify({mock}){mock.NavGraph=class{static async createNative(level,physics,options){received=options;ready();await gate;return {level,complete:true,nativeBuildMetrics:{yieldCount:5}};}};}});
  const oldNav=f.G.nav,pending=f.build(f.game,{id:'tiny',name:'tiny'},()=>current);await entered;
  assert.equal(f.G.nav,oldNav);assert.equal(f.G.level,f.oldLevel);assert.equal(f.counters.newMinimapActive,0);assert.equal(f.counters.old,0);assert.equal(received.current(),true);
  if(stop==='signal')f.game._nativeAbort.abort();if(stop==='generation')current=false;release();await pending;
  if(stop==='none'){assert.equal(f.G.nav.complete,true);assert.equal(f.game.nativeWorld.metrics.navBuild.yieldCount,5);assert.equal(f.counters.newMinimapActive,1);}
  else{assert.equal(f.G.nav,oldNav);assert.equal(f.G.level,f.oldLevel);assert.equal(f.counters.newPaint,1);assert.equal(f.counters.newDisplay,1);assert.equal(f.counters.old,0);assert.equal(f.counters.newMinimapActive,0);}
 });
 test('desktop starts navigation before texture completion and waits before publication',async()=>{
  let releaseNav,releaseTextures;const navGate=new Promise(resolve=>releaseNav=resolve),textureGate=new Promise(resolve=>releaseTextures=resolve),events=[];
  const f=await createRecoveryFixture({}, {modify({mock,game}){game.mobile.touch=false;mock.navigator.deviceMemory=16;mock.NavGraph=class{static async createNative(level){events.push('nav');await navGate;return {level};}};mock.loadNativeTextures=async()=>{events.push('textures');await textureGate;return new Map();};}});
  const pending=f.build(f.game,{id:'tiny',name:'tiny'},()=>true);await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(events,['nav','textures']);assert.equal(f.G.level,f.oldLevel);
  releaseTextures();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.G.level,f.oldLevel);releaseNav();await pending;assert.notEqual(f.G.level,f.oldLevel);assert.equal(f.counters.newMinimapActive,1);
 });
 test('desktop texture failure aborts and settles detached navigation without touching the old world',async()=>{
  const error=Error('texture failure');let stopped=false;
  const f=await createRecoveryFixture({}, {modify({mock,game}){game.mobile.touch=false;mock.navigator.deviceMemory=16;mock.NavGraph=class{static createNative(_level,_physics,{signal}){return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>{stopped=true;reject(signal.reason);},{once:true}));}};mock.loadNativeTextures=async()=>{throw error;};}});
  await assert.rejects(f.build(f.game,{id:'tiny',name:'tiny'},()=>true),value=>value===error);assert.equal(stopped,true);assert.equal(f.G.level,f.oldLevel);assert.equal(f.counters.old,0);
 });

 const stageInput=()=>({
  vertices:new Float32Array([1,2,3]),indices:new Uint32Array([0,1,2]),faceTriangles:new Uint32Array([0,1]),
  manifest:{geometry:{vertices:3,triangles:1},faces:[{triangles:[0,1]}]},
 });
 const stageLevel=(data)=>({
  native:true, data, faces:data.manifest.faces.map(face=>({...face})),bounds:{minX:0,maxX:10,minZ:0,maxZ:10},
 });
 test('retire raw chart descriptors after a detached Level, before texture and navigation preparation',async()=>{
  const data=stageInput(), vertices=data.vertices, indices=data.indices, ids=data.faceTriangles;
  const ctor=Promise.withResolvers(), textures=Promise.withResolvers(), construction=Promise.withResolvers(),
    loading=Promise.withResolvers(), nav=Promise.withResolvers(), navigating=Promise.withResolvers();
  let level;
  const f=await createRecoveryFixture({}, {modify({mock,game}){
   game.mobile.touch=false;
   mock.navigator.deviceMemory=16;
   mock.loadNativeData=async()=>data;
   mock.NativeLevel=class { static async create(input){ctor.resolve();await construction.promise;return level=stageLevel(input);} };
   mock.loadNativeTextures=async()=>{loading.resolve();await textures.promise;return new Map();};
   mock.NavGraph=class { static async createNative(candidate){navigating.resolve(candidate);await nav.promise;return {level:candidate};} };
  }});
  const pending=f.build(f.game,{id:'tiny',name:'tiny'},()=>true);
  await ctor.promise;
  assert.equal(data.manifest.faces.length,1,'the async Level still needs the original rows');
  construction.resolve();
  const candidate=await navigating.promise;
  await loading.promise;
  assert.equal(f.G.level,f.oldLevel,'the previous world remains visible');
  const duringTextures=data.manifest.faces;
  assert.equal(data.vertices,vertices,'leave display positions live');
  assert.equal(data.indices,indices,'leave display indices live');
  assert.equal(data.faceTriangles,ids,'do not drop the packed triangle buffer at this boundary');
  assert.equal(candidate,level);
  assert.deepEqual(candidate.faces[0].triangles,[0,1]);
  textures.resolve();nav.resolve();
  await pending;
  assert.equal(f.G.level,candidate);
  assert.equal(data.manifest.faces,null,'final publication also owns no build rows');
  assert.equal(data.vertices,null);
  assert.equal(data.indices,null);
  assert.equal(data.faceTriangles,null);
  assert.equal(duringTextures,null,'startup rows must not survive into other expensive preparation');
 });
 test('a stale Level completion leaves its own input untouched and never starts texture work',async()=>{
  const data=stageInput(), entered=Promise.withResolvers(), resume=Promise.withResolvers();
  let current=true, textures=0;
  const f=await createRecoveryFixture({}, {modify({mock}){
   mock.loadNativeData=async()=>data;
   mock.NativeLevel=class { static async create(){entered.resolve();await resume.promise;return stageLevel(data);} };
   mock.loadNativeTextures=async()=>{textures++;return new Map();};
  }});
  const pending=f.build(f.game,{id:'tiny',name:'tiny'},()=>current);
  await entered.promise;current=false;resume.resolve();await pending;
  assert.equal(data.manifest.faces.length,1);
  assert.equal(textures,0);
  assert.equal(f.G.level,f.oldLevel);
  assert.equal(f.counters.old,0);
 });
 test('failed candidate is not reused; same-stage retry builds from fresh chart rows',async()=>{
  const data=[stageInput(),stageInput()], seen=[], entry=[], broken=Error('texture retry');
  let cursor=0;
  const f=await createRecoveryFixture({}, {modify({mock}){
   mock.loadNativeData=async()=>data[cursor++];
   mock.NativeLevel=class { static async create(input){seen.push([input,input.manifest.faces.length]);return stageLevel(input);} };
   mock.loadNativeTextures=async(id,input)=>{entry.push(input.manifest.faces);if(entry.length===1)throw broken;return new Map();};
  }});
  const map={id:'tiny',name:'tiny'};
  await assert.rejects(f.build(f.game,map,()=>true),error=>error===broken);
  assert.equal(f.G.level,f.oldLevel);
  assert.equal(f.counters.old,0,'failure cannot retire the previous world');
  await f.build(f.game,map,()=>true);
  assert.deepEqual(seen,[[data[0],1],[data[1],1]]);
  assert.equal(f.G.level.data,data[1]);
  assert.deepEqual(entry,[null,null]);
 });

}
