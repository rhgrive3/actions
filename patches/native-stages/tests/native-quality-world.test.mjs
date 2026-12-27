import test from 'node:test';
import * as nativeGpuBudget from '../runtime/native-gpu-budget.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
if(!vm.SourceTextModule){
 test('native quality/world lifecycle subprocess',()=>{const env={...process.env};delete env.NODE_TEST_CONTEXT;execFileSync(process.execPath,['--experimental-vm-modules','--test',fileURLToPath(import.meta.url)],{env,stdio:'pipe'});});
}else{
const queryDynamicGroundFootprint=()=>false;
async function fixture({touch=true,initialQuality='high',maxTextureSize=4096,admission=false,search='',prebuilt=true,prepared=false}={}){
 const metrics={loads:0,displayDisposes:0,inkDisposes:0,materialDisposes:0,oldPaintDisposes:0};
 const data={manifest:{id:'test',sourceSha256:'fixture',geometry:{vertices:3,triangles:1},materials:{},objects:[]},id:'test',sourceMetrics:{prebuilt,prepared}};
 const caps={maxDimension:1024,perRole:{normal:512}};
 const G={teamColors:[],scene:{add(){},remove(){}},renderer:{capabilities:{maxTextureSize},getRenderTarget(){return null},setRenderTarget(){},compileAsync(){return Promise.resolve()}}};
 const game={settings:{quality:initialQuality},mobile:{touch},_shadowRoots(){},_setPalette(){},_pickPalette(){},_footprint(){return {}},nativeWorld:null};
 class Paint {constructor(_renderer,_level,options){metrics.paintOptions=options;this.texture={};this.dryMesh={visible:false};this.grid=new Uint8Array(4);this.size=options.atlasSize;this.ppm=options.maxDensity;}dispose(){metrics.oldPaintDisposes++;}}
 class Level {static queryDynamicGroundFootprint=queryDynamicGroundFootprint;constructor(d){this.data=d;this.layout={id:'test'};this.bounds={minX:0,maxX:20,minZ:0,maxZ:20};this.faces=[];}releaseFaceUVIndex(){return {faces:0,bytes:0};}}
 class Mesh {bindPaint(){return this}dispose(){metrics.inkDisposes++;}}
 const loader={async loadNativeData(_id,_signal,options){metrics.sourceLoads=(metrics.sourceLoads||0)+1;(metrics.sourceOptions??=[]).push(options);return metrics.sourceLoads===1?data:{...data,manifest:{...data.manifest,objects:[]},vertices:new Float32Array(24),indices:new Uint32Array([0,1,2])}},async loadNativeTextures(){metrics.loads++;return new Map()}};
 const display=(d,textures,q,options={})=>({group:{},optimizationMetrics:options.optimization?{compactedMeshes:1}:null,currentTextures(){return textures},dispose(retained,keep){metrics.displayDisposes++;for(const v of textures.values())if(!retained?.has(v)){v.image?.close?.();v.dispose?.();}if(!keep)textures.clear()},updateTextures(){}});
 if(admission)display.optimizationAdmitted=(_id,_sha,q,_mobile,disabled)=>q==='high'&&!disabled;
 const context=vm.createContext({console,AbortController,DOMException,URLSearchParams,location:{search},performance,requestAnimationFrame:fn=>fn()});
 const make=values=>new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v]of Object.entries(values))this.setExport(k,v)},{context});
 const links={
  three:make({LinearFilter:1}),
  '../../../src/core/ctx.js':make({G}),
  '../../../src/world/paint.js':make({PaintSystem:Paint}),
  '../../../src/game/nav.js':make({NavGraph:class{static async createNative(){return new this()}}}),
  '../../../src/game/minimap.js':make({Minimap:class{activate(){}}}),
  '../../../src/fx/swimWake.js':make({SwimWake:class{reset(){}}}),
  './native-load.mjs':make({loadNativeData:(...a)=>loader.loadNativeData(...a),loadNativeTextures:(...a)=>loader.loadNativeTextures(...a)}),
  './native-level.mjs':make({NativeLevel:Level}), './native-physics.mjs':make({NativePhysics:class{constructor(_level,options){metrics.physicsOptions=options;}}}),
  './native-ink-chunks.mjs':make({NativeInkMesh:Mesh}),
  './native-texture-budget.mjs':make({nativeStageTextureCaps:()=>caps}),
  './native-gpu-budget.mjs':make({...nativeGpuBudget}),
  './native-env-cull.mjs':make({collectEeltailOccluderTriangles:()=>null,installEeltailEnvCull:()=>null,clearEeltailEnvCull(){}}),
  './source-menu.mjs':make({sourceLoadingStatus:()=>({update(){},close(){}}),showNativeWorldRecovery(){}}),
  './native-render.mjs':make({nativeDisplay:display,nativeInkGeometry(){return{}},nativeInkMaterial(){return{dispose(){metrics.materialDisposes++}}}})
 };
 const load=async file=>{const m=new vm.SourceTextModule(fs.readFileSync(new URL('../runtime/'+file,import.meta.url),'utf8'),{context});await m.link(s=>{assert(links[s],s);return links[s]});await m.evaluate();return m.namespace;};
 const world=await load('native-world.mjs'),quality=await load('native-quality.mjs');
 await world.buildNativeWorld(game,{id:'test',name:'Test'},()=>true);
 const deps={G,q:{paintAtlas:2048,shadowSize:2048,particles:0.7},updatePaintQuality(){},updateEnvironmentShadowQuality(){},updateFXQuality(){}};
 return{game,G,world,quality,metrics,loader,data,caps,deps};
}
test('touch recovery uses the safety tier on the first rebuilt frame and keeps it after resuming',async t=>{
 const desc=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),store=new Map();
 t.after(()=>{if(desc)Object.defineProperty(globalThis,'localStorage',desc);else delete globalThis.localStorage;});
 for(const blocked of [false,true]){
  const storage={getItem:key=>store.get(key)??null,setItem(key,value){
   if(blocked)throw Error('private mode');
   store.set(key,value);
  },removeItem:key=>store.delete(key)};
  store.clear();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage});
  const f=await fixture(),{game,G}=f,w=game.nativeWorld,canvas=new EventTarget();
  G.game=game;
  G.renderer.domElement=canvas;
  const doc={hidden:false},owners=[G.paint,G.physics,G.nav,G.level];
  let builds=0;
  game.R={q:{pixelRatio:1.2,shadowSize:1024},scene:G.scene,_buildComposer(){builds++;}};
  nativeGpuBudget.applyNativeGpuBudget(game,G,w.metrics.gpuBudget);
  builds=0;
  const stop=nativeGpuBudget.watchNativeContextLoss(canvas,()=>true,{world:()=>G,env:{document:doc},shownAt:()=>null});
  for(const [hidden,tier,limit,scale] of [[false,1,256,1],[true,1,256,1],[false,2,128,0.75]]){
   doc.hidden=hidden;
   canvas.dispatchEvent(new Event('webglcontextlost'));
   G.renderer.properties={};
   w.prepareResumeBudget?.();
   assert.equal(w.gpuTier,tier);
   assert.equal(w.metrics.gpuTier,tier);
   assert.equal(game.R.q.pixelRatio,scale);
   assert.equal(builds,0,'the recovery owner builds the composer once, with the new caps');
   w.textureProfile=null;
   w.display.currentTextures=undefined;
   w.contextResumed();
   await f.quality.applyNativeQuality(game,game.settings,game.mobile,f.deps);
   assert.equal(w.textureProfile.caps.maxDimension,limit);
   canvas.__nativeGpuResumed?.();
   assert.equal(nativeGpuBudget.nativeGpuTier(storage),blocked?0:tier);
   assert.equal(game.settings.quality,'high');
   [G.paint,G.physics,G.nav,G.level].forEach((owner,i)=>assert.equal(owner,owners[i]));
  }
  stop();
  f.world.releaseNativeWorld(game);
 }
});
test('real world creation seeds the exact initial profile; High/Ultra do not decode again',async()=>{
 const f=await fixture();assert.equal(f.game.nativeWorld.textureProfile.data,f.data);assert.equal(f.game.nativeWorld.textureProfile.caps,f.caps);assert.equal(f.metrics.loads,1);
 await f.quality.applyNativeQuality(f.game,{quality:'ultra'},f.game.mobile,f.deps);assert.equal(f.metrics.loads,1);
});
test('native ink requests ordinary-stage contour density without exceeding existing atlas caps',async()=>{
 for(const [options,size,density] of [
  [{touch:false},4096,30], [{touch:true},2048,18],
  [{touch:false,initialQuality:'low'},2048,18], [{touch:false,maxTextureSize:1024},1024,18],
 ]){
  const f=await fixture(options);
  assert.equal(f.metrics.paintOptions.atlasSize,size);
  assert.equal(f.metrics.paintOptions.maxDensity,density);
  f.world.releaseNativeWorld(f.game);
 }
});
test('real world release cancels delayed quality loads and releases late images exactly once',async()=>{
 const f=await fixture();let release,signal;const counters={close:0,dispose:0};
 const textures=new Map([['x',{image:{close(){counters.close++}},dispose(){counters.dispose++}}]]);
 f.loader.loadNativeTextures=async(_id,_data,_r,_q,s)=>{signal=s;return new Promise(r=>release=r)};
 const pending=f.quality.applyNativeQuality(f.game,{quality:'low'},f.game.mobile,f.deps);
 await new Promise(r=>setImmediate(r));assert.equal(signal.aborted,false);
 const old=f.game.nativeWorld;f.world.releaseNativeWorld(f.game);assert.equal(signal.aborted,true);assert.equal(old.disposed,true);assert.equal(old.textureProfile,null);
 release(textures);await pending;assert.deepEqual(counters,{close:1,dispose:1});assert.equal(textures.size,0);
 old.dispose();assert.equal(f.metrics.displayDisposes,1);assert.equal(f.metrics.inkDisposes,1);assert.equal(f.metrics.materialDisposes,1);
});
test('world disposal attempts every sibling even when display cleanup fails',async()=>{
 const f=await fixture(),w=f.game.nativeWorld;
 w.display.dispose=()=>{f.metrics.displayDisposes++;throw Error('injected display dispose');};
 w.dispose();assert.equal(w.disposed,true);assert.equal(w.textureProfile,null);
 assert.equal(f.metrics.displayDisposes,1);assert.equal(f.metrics.inkDisposes,1);assert.equal(f.metrics.materialDisposes,1);
 w.dispose();assert.equal(f.metrics.displayDisposes,1);
});

test('distant moving-floor fast path defaults on with an explicit opt-out independent of display optimization',async()=>{
 for(const [search,expected] of [['',true],['?nativeGroundFootprint=0',false],['?nativeGroundFootprint=yes',false],['?nativeGroundFootprint=1',true]]){
  const f=await fixture({admission:true,search});
  assert.equal(f.metrics.physicsOptions.dynamicGroundFootprint,expected?queryDynamicGroundFootprint:null,search);
  assert.equal(f.game.nativeWorld.displayOptimization,true,search);
  f.world.releaseNativeWorld(f.game);
 }
});
test('ordinary URL admits eligible geometry; explicit opt-out stays off through quality changes',async()=>{
 for(const [search,expected] of [['',true],['?nativeRenderOpt=1',true],['?nativeRenderOpt=0',false],['?nativeRenderOpt=invalid',false],['?nativeInkPageMask=0',true],['?nativeInkPageMask=1',false],['?nativePerfExperiment=cache',false],['?nativePerfExperiment=cache&nativeRenderOpt=1',true]]){
  const f=await fixture({admission:true,search});
  assert.equal(f.game.nativeWorld.displayOptimization,expected,search);
  await f.quality.applyNativeQuality(f.game,{quality:'ultra'},f.game.mobile,f.deps);
  assert.equal(f.game.nativeWorld.displayOptimization,false);
  await f.quality.applyNativeQuality(f.game,{quality:'high'},f.game.mobile,f.deps);
  assert.equal(f.game.nativeWorld.displayOptimization,expected);
  f.world.releaseNativeWorld(f.game);
 }
});
test('browser-converted world keeps initial geometry across quality changes without conversion',async()=>{
 for(const initialQuality of ['high','low']){
  const f=await fixture({admission:true,prebuilt:false,initialQuality}),w=f.game.nativeWorld,initial=w.display,expected=initialQuality==='high';
  assert.equal(w.displayOptimization,expected);
  for(const quality of ['ultra','low','high']){
   await f.quality.applyNativeQuality(f.game,{quality},f.game.mobile,f.deps);
   assert.equal(w.display,initial);assert.equal(w.displayOptimization,expected);
   assert.equal(f.metrics.sourceLoads,1);assert.equal(f.metrics.displayDisposes,0);
  }
  f.world.releaseNativeWorld(f.game);assert.equal(f.metrics.displayDisposes,1);
 }
});
test('local-prepared world admits High from Low with display-only reload',async()=>{
 const f=await fixture({admission:true,prebuilt:false,prepared:true,initialQuality:'low'}),w=f.game.nativeWorld;
 assert.equal(w.displayOptimization,false);
 await f.quality.applyNativeQuality(f.game,{quality:'high'},f.game.mobile,f.deps);
 assert.equal(w.displayOptimization,true);
 assert.deepEqual(f.metrics.sourceOptions.map(o=>o?.displayOnly===true),[false,true]);
 f.world.releaseNativeWorld(f.game);
});
test('quality admission transitions replace display only; paint, collision and nav survive',async()=>{
 const f=await fixture({admission:true});
 const w=f.game.nativeWorld,owners=[f.G.level,f.G.physics,f.G.paint,f.G.nav,f.game.levelMesh,f.game.minimap];
 const old=w.display,oldGroup=f.game.decor.group;
 assert.equal(w.displayOptimization,true);
 await f.quality.applyNativeQuality(f.game,{quality:'ultra'},f.game.mobile,f.deps);
 assert.equal(w.displayOptimization,false);assert.notEqual(w.display,old);assert.notEqual(f.game.decor.group,oldGroup);
 assert.equal(w.metrics.nativeRenderOptimization,undefined);assert.equal(f.metrics.sourceLoads,2);assert.equal(f.metrics.displayDisposes,1);
 const baseline=w.display;
 await f.quality.applyNativeQuality(f.game,{quality:'high'},f.game.mobile,f.deps);
 assert.equal(w.displayOptimization,true);assert.notEqual(w.display,baseline);assert.equal(f.metrics.sourceLoads,3);assert.equal(f.metrics.displayDisposes,2);
 assert.deepEqual(f.metrics.sourceOptions.map(o=>o?.displayOnly===true),[false,true,true]);
 assert.deepEqual([f.G.level,f.G.physics,f.G.paint,f.G.nav,f.game.levelMesh,f.game.minimap],owners);
 f.world.releaseNativeWorld(f.game);assert.equal(f.metrics.displayDisposes,3);
});
test('cancelled rebuild cannot replace live geometry; new textures release once',async()=>{
 const f=await fixture({admission:true}),w=f.game.nativeWorld,old=w.display;
 let finish,entered;
 const gate=new Promise(resolve=>entered=resolve),original=w.prepareDisplay,counters={close:0,dispose:0};
 const borrowed={image:{close(){throw Error('borrowed image released');}},dispose(){throw Error('borrowed texture released');}};
 old.currentTextures().set('old',borrowed);
 f.loader.loadNativeTextures=async()=>{const map=new Map([['old',borrowed],['new',{image:{close(){counters.close++}},dispose(){counters.dispose++}}]]);map._nativeBorrowed=new Set([borrowed]);return map;};
 w.prepareDisplay=async(...args)=>{const candidate=await original.apply(w,args);entered();await new Promise(resolve=>finish=resolve);return candidate;};
 const first=f.quality.applyNativeQuality(f.game,{quality:'low'},f.game.mobile,f.deps);
 await gate;
 const second=f.quality.applyNativeQuality(f.game,{quality:'high'},f.game.mobile,f.deps);
 finish();await Promise.all([first,second]);
 assert.equal(w.display,old);assert.equal(w.displayOptimization,true);assert.equal(f.metrics.displayDisposes,1);
 assert.deepEqual(counters,{close:1,dispose:1});assert.equal(old.currentTextures().get('old'),borrowed);
 old.currentTextures().clear();f.world.releaseNativeWorld(f.game);assert.equal(f.metrics.displayDisposes,2);
});
test('prebuilt world rebuilds display when crossing low quality boundary in either direction',async()=>{
 const f=await fixture({admission:false,prebuilt:true,initialQuality:'medium'});
 const w=f.game.nativeWorld,owners=[f.G.level,f.G.physics,f.G.paint,f.G.nav,f.game.levelMesh,f.game.minimap];
 const initial=w.display;
 assert.equal(w.displayLow,false);
 await f.quality.applyNativeQuality(f.game,{quality:'low'},f.game.mobile,f.deps);
 assert.equal(w.displayLow,true);assert.notEqual(w.display,initial);
 assert.equal(f.metrics.sourceLoads,2);assert.equal(f.metrics.displayDisposes,1);
 const lowDisplay=w.display;
 await f.quality.applyNativeQuality(f.game,{quality:'medium'},f.game.mobile,f.deps);
 assert.equal(w.displayLow,false);assert.notEqual(w.display,lowDisplay);
 assert.equal(f.metrics.sourceLoads,3);assert.equal(f.metrics.displayDisposes,2);
 assert.deepEqual(f.metrics.sourceOptions.map(o=>o?.displayOnly===true),[false,true,true]);
 assert.deepEqual([f.G.level,f.G.physics,f.G.paint,f.G.nav,f.game.levelMesh,f.game.minimap],owners);
 f.world.releaseNativeWorld(f.game);assert.equal(f.metrics.displayDisposes,3);
});
test('replaceDisplay failure during low transition rolls back displayLow and disposes candidate',async()=>{
 const f=await fixture({admission:false,prebuilt:true,initialQuality:'medium'});
 const w=f.game.nativeWorld,initial=w.display,inScene=new Set([initial.group]);
 const origAdd=f.G.scene.add.bind(f.G.scene),origRemove=f.G.scene.remove.bind(f.G.scene),origShadowRoots=f.game._shadowRoots;
 f.G.scene.add=(...objs)=>{for(const o of objs)inScene.add(o);return origAdd(...objs);};
 f.G.scene.remove=(...objs)=>{for(const o of objs)inScene.delete(o);return origRemove(...objs);};
 let shadowCalls=0;
 f.game._shadowRoots=()=>{shadowCalls++;if(shadowCalls===1)throw Error('injected shadowRoots failure');return origShadowRoots();};
 assert.equal(w.displayLow,false);
 await f.quality.applyNativeQuality(f.game,{quality:'low'},f.game.mobile,f.deps);
 assert.equal(shadowCalls,2);
 assert.equal(w.display,initial);
 assert.equal(f.game.decor.group,initial.group);
 assert.equal(inScene.size,1);
 assert.equal(inScene.has(initial.group),true);
 assert.equal(w.displayLow,false);
 assert.equal(f.metrics.displayDisposes,1); // failed candidate disposed
 assert.equal(w.metrics.qualityError,'injected shadowRoots failure');
 f.game._shadowRoots=origShadowRoots;
 f.world.releaseNativeWorld(f.game);
 assert.equal(f.metrics.displayDisposes,2);
});

}
