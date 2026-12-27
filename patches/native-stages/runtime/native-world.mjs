import * as THREE from 'three';
import { G } from '../../../src/core/ctx.js';
import { PaintSystem } from '../../../src/world/paint.js';
import { NavGraph } from '../../../src/game/nav.js';
import { Minimap } from '../../../src/game/minimap.js';
import { SwimWake } from '../../../src/fx/swimWake.js';
import * as nativeLoad from './native-load.mjs';
import * as nativeLevel from './native-level.mjs';
import { NativePhysics } from './native-physics.mjs';
import * as nativeRender from './native-render.mjs';
import { collectEeltailOccluderTriangles,installEeltailEnvCull,clearEeltailEnvCull } from './native-env-cull.mjs';
import { NativeInkMesh } from './native-ink-chunks.mjs';
import { nativeStageTextureCaps } from './native-texture-budget.mjs';
import { nativeGpuTier,nativeRenderCaps,nativeTextureProfile,nativeCompressedTextureSupport,applyNativeGpuBudget,watchNativeContextLoss } from './native-gpu-budget.mjs';
import {sourceLoadingStatus,showNativeWorldRecovery} from './source-menu.mjs';
// The WebGL context-loss listener persists across stage changes. It must never
// close over a single build's World/Level/Physics or its Promise scope.

// Candidate static backdrop exclusion lists. Keep their visibility changes out
// of the default build until all gameplay and cinematic viewpoints are verified.
const { nativeDisplay,nativeInkGeometry,nativeInkMaterial }=nativeRender;

// After building a display, a never-visible part can pin the complete
// stage buffer. Keep only that part's exact interleaved range. Shared
// underlays still reference the same InterleavedBuffer. Do this at the
// ownership handoff, after the renderer has classified all source faces.
function releaseStageVertexViews(group, vertices) {
 if(!vertices?.buffer)return;
 for(const mesh of group.children ?? []){
  const inter=mesh.geometry?.attributes?.position?.data,view=inter?.array;
  if(view?.buffer===vertices.buffer&&view.byteLength<vertices.buffer.byteLength)inter.array=view.slice();
 }
}

// Explicit A/B: ?nativePerfExperiment=env-profile (no-env-profile wins).
export const NATIVE_STAGE_ENV_PROFILE = Object.freeze({
 umami: Object.freeze([
  'CitySkyline',
  'Terrain', 'Terrain:q1', 'Terrain:q2', 'Terrain:q3',
  'Trees', 'Trees:0', 'Trees:1', 'Trees:2', 'Trees:3', 'Trees:4',
  'Sea',
  'FarScenery', 'FarScenery:containers',
  'Sailboats', 'Buoys', 'Gulls', 'FerrisWheel', 'LighthouseBeam',
 ]),
 brinewater: Object.freeze([
  'CitySkyline',
  'Terrain:q1', 'Terrain:q2', 'Terrain:q3',
  'Trees:0', 'Trees:2', 'Trees:3', 'Trees:4',
  'FarScenery', 'FarScenery:containers',
 ]),
 eeltail: Object.freeze([
  'CitySkyline',
  'Terrain:q3',
  'Trees:1', 'Trees:3', 'Trees:4',
 ]),
 undertow: Object.freeze([
  'CitySkyline',
  'Trees', 'Trees:0', 'Trees:1', 'Trees:2', 'Trees:3', 'Trees:4',
  'FarScenery', 'FarScenery:containers',
  'Sailboats', 'Buoys', 'Gulls', 'FerrisWheel', 'LighthouseBeam',
 ]),
});

function configuredEnvProfile(stageId){
 if(!Object.hasOwn(NATIVE_STAGE_ENV_PROFILE,stageId))return null;
 try{
  const raw=new URLSearchParams(globalThis.location?.search||'').get('nativePerfExperiment')||'';
  const tokens=raw.split(',').map(value=>value.trim());
  return tokens.includes('env-profile')&&!tokens.includes('no-env-profile')?NATIVE_STAGE_ENV_PROFILE[stageId]:null;
 }catch{return null;}
}

export function clearNativeEnvProfile(env){
 if(!env)return;
 const st=env._nativeEnvProfileState;
 if(st?.saved){
  for(const [obj,prev] of st.saved){
   if(obj)obj.visible=prev;
  }
  st.saved.clear();
 }
 env._nativeEnvProfileState=null;
 env._clearNativeEnvProfile=null;
}

export function applyNativeEnvProfile(env,stageId){
 return applyConfiguredEnvProfile(env,stageId,configuredEnvProfile(stageId));
}
function applyConfiguredEnvProfile(env,stageId,names){
 if(!env||!env.root)return null;
 clearNativeEnvProfile(env);
 if(!names||!names.length)return null;
 env._chunkTreesByIsland?.();
 const hideSet=new Set(names);
 const saved=new Map();
 const hidden=[];
 env.root.traverse(obj=>{
  if(!obj||!obj.name||!hideSet.has(obj.name))return;
  if(!saved.has(obj))saved.set(obj,obj.visible);
  obj.visible=false;
  hidden.push(obj.name);
 });
 env._nativeEnvProfileState={stageId,saved,hidden};
 env._clearNativeEnvProfile=()=>clearNativeEnvProfile(env);
 return {stageId,hiddenCount:hidden.length,hidden};
}

// A lost WebGL context can return with the same WebGLRenderingContext object.
// Three replaces renderer.properties when it creates new GPU resource tables.
// Tokens do not keep a previous renderer or its resource tables reachable.
const nativeGpuOwners = new WeakMap(), nativePaintWarmOwners = new WeakMap();
function nativeGpuOwner(renderer){
 const table=renderer?.properties??renderer;
 if(!table)return null;
 let owner=nativeGpuOwners.get(table);
 if(!owner){owner={};nativeGpuOwners.set(table,owner);}
 return owner;
}
export function nativeWorldNeedsGpuRebuild(game){
 const owner=game?.nativeWorld?.gpuOwner;
 return !!owner&&(owner!==nativeGpuOwner(G.renderer)||G.renderer?.getContext?.()?.isContextLost?.()===true);
}

// The renderer's earlier listener already classifies live losses as terminal.
// For an accepted menu/result recovery, remove only the invalid native draw
// roots before the renderer resumes; logical stage and results stay owned.
// A later explicit stage start re-publishes a complete restored world.
const nativeSceneWatches=new WeakSet();
function watchExpiredNativeDrawRoots(canvas){
 if(!canvas?.addEventListener||nativeSceneWatches.has(canvas))return;
 nativeSceneWatches.add(canvas);
 canvas.addEventListener('webglcontextlost',()=>{
  const game=G.game,world=game?.nativeWorld,r=G.renderer;
  if(r?.domElement!==canvas||game?.R?.renderer!==r||game?.R?._contextLostInMatch!==false||
     !world||world.disposed||world.level!==G.level||!nativeWorldNeedsGpuRebuild(game))return;
  G.scene?.remove?.(world.display.group,game.levelMesh);
  game.shadowCache?.invalidate?.();
 });
}

let ACTIVE_NATIVE_PENDING = null;
// Module scope on purpose: the canvas keeps this listener for the page's life
// and must not hold a retired load. Counts only, for the context-loss note.
let nativeBuilds=0;
function currentNativePending(){
 const pending=ACTIVE_NATIVE_PENDING;
 return pending&&!pending.controller.signal.aborted&&pending.current()?pending:null;
}
function describeNativeResources(){
 const info=G.renderer?.info,pending=currentNativePending();
 const publishedStage=G.level?.manifest?.id||G.level?.layout?.id||null;
 return {stage:publishedStage,publishedStage,pendingStage:pending?.stageId??null,
  stagePhase:pending?'loading':'published',stageLoads:nativeBuilds,
  textures:info?.memory?.textures??null,geometries:info?.memory?.geometries??null,programs:info?.programs?.length??null};
}
function currentWorld(){return G;}
function nativeStageActive(){
 return !!G.level?.native||!!currentNativePending();
}

// Snapshot keeps the previous playable world alive until every fallible
// publication step has completed. Never dispose active resources first.
const SNAPSHOT_KEYS=['layoutId','mapDef','_builtQuality','levelMat','levelMesh','grateMat','grateMesh','decor','stageLightmap','props','minimap','swimWake','nativeWorld'];
const GLOBAL_KEYS=['level','physics','paint','nav'];
function captureWorld(game){
 const snap={};
 for(const k of SNAPSHOT_KEYS)snap[k]=game[k];
 for(const k of GLOBAL_KEYS)snap[k]=G[k];
 return snap;
}
function restoreWorld(game,snap){
 for(const k of SNAPSHOT_KEYS)game[k]=snap[k];
 for(const k of GLOBAL_KEYS)G[k]=snap[k];
 snap.minimap?.activate?.();
}
function disposeOldWorld(game,snap){
 const old=(fn,label)=>{try{fn?.();}catch(e){console.warn('[native] old world cleanup',label,e);}};
 // Removing both opaque and native ink meshes must precede GPU disposal.
 if(snap.levelMesh)G.scene?.remove?.(snap.levelMesh);
 if(snap.grateMesh)G.scene?.remove?.(snap.grateMesh);
 if(snap.nativeWorld)old(()=>snap.nativeWorld.dispose(),'native');
 else if(snap.levelMesh){
  old(()=>snap.levelMesh.geometry?.dispose?.(),'level mesh');
  old(()=>snap.grateMesh?.geometry?.dispose?.(),'grate mesh');
  old(()=>snap.levelMat?.dispose?.(),'level mat');
  old(()=>snap.grateMat?.dispose?.(),'grate mat');
  // Only the legacy level shader samples the mural atlas, so a native match
  // would hold its GPU copy (14 MB with mips) unused. The Texture, its canvas
  // and any late font repaint stay; the next legacy stage uploads it again.
  old(()=>game.murals?.dispatchEvent?.({type:'dispose'}),'mural atlas');
 }
 old(()=>snap.decor?.dispose?.(),'decor');
 old(()=>snap.stageLightmap?.dispose?.(),'lightmap');
 old(()=>snap.props?.dispose?.(),'props');
 old(()=>snap.paint?.dispose?.(),'paint');
 old(()=>snap.minimap?.dispose?.(),'minimap');
}

function prewarmShadowDepth(renderer,env,camera){
 const sm=renderer?.shadowMap;
 if(!renderer||!sm?.enabled||typeof sm.render!=='function')return false;
 const gl=renderer.getContext?.();
 if(gl?.isContextLost?.())return false;
 if(typeof THREE?.BufferGeometry!=='function'||typeof THREE?.BufferAttribute!=='function'||
    typeof THREE?.Mesh!=='function'||typeof THREE?.Scene!=='function')return false;
 const Mat=THREE.MeshBasicMaterial||THREE.MeshDepthMaterial;
 if(typeof Mat!=='function')return false;
 let geo,mat,scene,cam,tempLight;
 const prevTarget=renderer.getRenderTarget?.();
 const prevAutoUpdate=sm.autoUpdate,prevNeedsUpdate=sm.needsUpdate;
 try{
  geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(new Float32Array([0,0,0,0.01,0,0,0,0.01,0]),3));
  mat=new Mat();
  const mesh=new THREE.Mesh(geo,mat);
  mesh.castShadow=true;mesh.frustumCulled=false;
  scene=new THREE.Scene();scene.add(mesh);
  let lights;
  if(env?.sun?.castShadow){
   lights=[env.sun];
  }else if(typeof THREE.DirectionalLight==='function'){
   tempLight=new THREE.DirectionalLight(0xffffff,1);
   tempLight.castShadow=true;
   scene.add(tempLight);scene.add(tempLight.target);
   lights=[tempLight];
  }else{
   return false;
  }
  cam=camera||(typeof THREE.PerspectiveCamera==='function'?new THREE.PerspectiveCamera(45,1,0.1,10):null);
  if(!cam)return false;
  sm.needsUpdate=true;
  sm.render(lights,scene,cam);
  return true;
 }catch{
  return false;
 }finally{
  try{if(prevTarget!==undefined)renderer.setRenderTarget?.(prevTarget);}catch{}
  try{sm.autoUpdate=prevAutoUpdate;sm.needsUpdate=prevNeedsUpdate;}catch{}
  try{scene?.clear?.();}catch{}
  try{tempLight?.shadow?.map?.dispose?.();}catch{}
  try{tempLight?.dispose?.();}catch{}
  try{geo?.dispose?.();}catch{}
  try{mat?.dispose?.();}catch{}
 }
}

function yieldNativeWorld(signal){
 return new Promise((resolve,reject)=>{
  let handle,settled=false;
  const frame=typeof globalThis.requestAnimationFrame==='function';
  const cancel=()=>{if(handle===undefined)return;if(frame)globalThis.cancelAnimationFrame?.(handle);else clearTimeout(handle);};
  const finish=error=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);if(error){cancel();reject(error);}else resolve();};
  const abort=()=>finish(new DOMException('Aborted','AbortError'));
  if(signal?.aborted){abort();return;}
  signal?.addEventListener('abort',abort,{once:true});
  handle=frame?globalThis.requestAnimationFrame(()=>finish()):setTimeout(()=>finish(),0);
 });
}

// If this load is cancelled or loses its context, Three's shader polling must
// no longer hold its detached resources or block a later stage publication.
function waitForNativeGpuOwner(work,signal){
 return new Promise((resolve,reject)=>{
  let settled=false;
  const finish=(fn,value)=>{
   if(settled)return;
   settled=true;signal.removeEventListener('abort',cancel);fn(value);
  };
  const cancel=()=>finish(reject,signal.reason??new DOMException('Aborted','AbortError'));
  signal.addEventListener('abort',cancel,{once:true});
  Promise.resolve(work).then(value=>finish(resolve,value),error=>finish(reject,error));
  if(signal.aborted)cancel();
 });
}

/** Prepare detached, publish atomically through the existing worldCurrent guard. */
export function buildNativeWorld(game,map,current){
 game._nativeAbort?.abort();const controller=game._nativeAbort=new AbortController(),signal=controller.signal;
 const prev=game._nativeBuildPromise;
 let run;
 run=(async()=>{
  if(prev)await prev.catch(()=>{});
  if(signal.aborted||!current())return;
  const start=performance.now(), renderer=G.renderer, owner=nativeGpuOwner(renderer);
  const repairExpiredWorld=nativeWorldNeedsGpuRebuild(game);
  const canvas=renderer?.domElement;
  let rendererFailure=null;
  const lost=()=>{
   // Cleanup runs asynchronously. A loss in that gap belongs to the
   // current owner and must not turn an earlier cancellation into a failure.
   if(signal.aborted)return;
   if(!current()){controller.abort();return;}
   rendererFailure=Error('Native stage graphics were interrupted during loading');
   controller.abort(rendererFailure);
  };
  const assertOwner=()=>{
   if(rendererFailure)throw rendererFailure;
   if(signal.aborted||!current())throw new DOMException('Aborted','AbortError');
   if(!owner||G.renderer!==renderer||nativeGpuOwner(renderer)!==owner||renderer.getContext?.()?.isContextLost?.())
    throw Error('Native stage renderer changed during loading');
  };
  let display,paint,inkGeometry,inkMat,inkMesh,pendingTextures,pendingNavigation,minimap;
  let snapshot=null,published=false,committed=false;
  const safely=(fn,label)=>{try{fn();}catch(e){console.warn('[native] cleanup',label,e);}};
  const status=sourceLoadingStatus(map.name);
  // Watch the detached candidate before its first GPU allocation. The token
  // belongs to this operation; an old cancellation cannot clear a newer load.
  const pendingBuild={controller,current,stageId:map.id};
  game._nativePendingBuild=pendingBuild;
  ACTIVE_NATIVE_PENDING=pendingBuild;
  nativeBuilds++;
  watchNativeContextLoss(canvas,nativeStageActive,{describe:describeNativeResources,world:currentWorld});
  watchExpiredNativeDrawRoots(canvas);
  canvas?.addEventListener?.('webglcontextlost',lost,{once:true});
  try{
  assertOwner();
  // Pass the authoritative main-thread touch profile: iPadOS can advertise a Macintosh UA in WorkerNavigator.
  // Constrained stages must not clone large derived arrays through IndexedDB during activation.
  const data=await nativeLoad.loadNativeData(map.id,signal,{constrained:!!game.mobile?.touch});assertOwner();
  status.update('textures');
  // The measured Mako iPad High package is admitted by default: its sole
  // reproducible visual difference was five RGB pixels (no alpha change).
  // Other source revisions/profiles retain the reference path. The explicit
  // opt-out is also used by A/B controls to avoid benchmarking a no-op.
  const search=globalThis.location?.search;
  const params=typeof search==='string'?new URLSearchParams(search):null;
  const renderOpt=params?.get('nativeRenderOpt')??null;
  const disabled=renderOpt!==null?renderOpt!=='1':!!(params?.get('nativeInkPageMask')==='1'||params?.has('nativePerfExperiment'));
  const eligible=(settingsQuality,mobile)=>!!nativeDisplay.optimizationAdmitted?.(map.id,data.manifest.sourceSha256,settingsQuality,mobile,disabled);
  const optimization=eligible(game.settings.quality,game.mobile);
  const compactVertices=!!(game.mobile?.ios&&game.mobile.touch&&!disabled);
  // Geometry is independent of texture quality. With browser-converted
  // inputs, latch the initial geometry for this world: switching textures
  // must never trigger another OBJ/physics/paint conversion. Re-evaluate the
  // high-only admission at the next stage activation. Only an authenticated
  // prebuilt world supports a cheap display-only geometry transition.
  const prebuiltGeometry=data.sourceMetrics?.prebuilt===true||data.sourceMetrics?.prepared===true;
  const admitDisplay=(settingsQuality,mobile)=>prebuiltGeometry?eligible(settingsQuality,mobile):optimization;
  const level=nativeLevel.NativeLevel.create?await nativeLevel.NativeLevel.create(data,{signal,current,optimization}):new nativeLevel.NativeLevel(data,{optimization});
  assertOwner();
  // The live level owns the charts. Do not overlap the constructor rows with
  // texture, shader and navigation preparation on this detached candidate.
  data.manifest.faces=null;
  // Reuse the static fast path only when no live moving AABB can meet a
  // ground ray. Nearby probes keep their original path, at any quality.
  const groundFootprint=params?.get('nativeGroundFootprint')??'1';
  const physics=new NativePhysics(level,{dynamicGroundFootprint:groundFootprint==='1'?nativeLevel.NativeLevel.queryDynamicGroundFootprint:null});
  // A previous context loss on a native stage lowers this load's budget.
  // Touch devices start one texture step lower unless the stage ships KTX2
  // and this GPU receives it compressed (about a quarter of the memory).
  const gpuTier=nativeGpuTier();
  // A texture-only table helps only when this GPU takes a compressed format;
  // otherwise KTX2 would be transcoded to RGBA32 in software. Keep the PNG path.
  if(data.manifest.prebuiltTexturesOnly&&!nativeCompressedTextureSupport(G.renderer)){
   delete data.manifest.prebuiltTextures;delete data.manifest.prebuiltTexturePacks;delete data.manifest.prebuiltTexturesOnly;
   delete data.manifest.prebuiltMaterialAlpha;delete data.manifest.prebuiltOpacityChannels;
  }
  const {quality,caps:textureCaps}=nativeTextureProfile({settingsQuality:game.settings.quality,tier:gpuTier,touch:!!game.mobile?.touch,
    ios:!!game.mobile?.ios,
    compressed:!!data.manifest.prebuiltTextures&&nativeCompressedTextureSupport(G.renderer),
    stageCaps:(q,extra)=>nativeStageTextureCaps(data.manifest,q,{
      mobile:!!game.mobile?.touch,
      ios:!!(extra?.ios??game.mobile?.ios),
      deviceMemoryGB:globalThis.navigator?.deviceMemory,
      maxTextureSize:G.renderer.capabilities.maxTextureSize
    })});
  const textureLimit=textureCaps.maxDimension;
  let navStart=performance.now();
  // Desktop navigation yields in short slices while texture fetch/decode waits.
  // Constrained devices retain serial construction to avoid competing peaks.
  if(globalThis.navigator&&!game.mobile?.touch&&!(globalThis.navigator.deviceMemory>0&&globalThis.navigator.deviceMemory<=4))
   pendingNavigation=NavGraph.createNative(level,physics,{signal,current}).then(nav=>({nav}),error=>{const failed=!signal.aborted&&current()&&error.name!=='AbortError';controller.abort(error);return {error,failed};});
  G.post?.composer?.releaseInactiveTargets?.();
  game.R?.releasePausedFrame?.();
  game.showcase?.retireHiddenStudio?.(0);
  const textures=await nativeLoad.loadNativeTextures(map.id,data,G.renderer,quality,signal,textureCaps);
  pendingTextures=textures;
  try{
   assertOwner();
   display=nativeDisplay.create?await nativeDisplay.create(data,textures,quality,{signal,current,optimization,compactVertices,prebuilt:prebuiltGeometry,captureInkDisplayPositions:true}):nativeDisplay(data,textures,quality,{optimization,compactVertices,prebuilt:prebuiltGeometry,captureInkDisplayPositions:true});
   pendingTextures=null;
   var eeltailEnvOccluders=collectEeltailOccluderTriangles(display.group,map.id,768);
  }finally{
   safely(()=>textures._releaseWorkers?.(),'texture workers');
  }
  assertOwner();
  const paintAtlasSize=Math.min(G.renderer.capabilities.maxTextureSize,(game.mobile?.touch||gpuTier>0||['low','medium'].includes(game.settings.quality))?2048:4096);
  // Use the same contour sampling budget as ordinary stages. The packer may
  // reduce density to fit all charts; atlas dimensions/GPU safety caps stay fixed.
  paint=new PaintSystem(G.renderer,level,{atlasSize:paintAtlasSize,maxDensity:paintAtlasSize>=4096?30:18,cell:.25});
  // Compact charts use a 2-texel guard. Avoid sampling other charts through
  // distant mip levels; source material maps retain their normal mip chains.
  paint.texture.generateMipmaps=false;paint.texture.minFilter=THREE.LinearFilter;
  // Compile the offscreen paint/drying shaders during loading, in their actual
  // render-target colour space. Do not hold renderer state across the await.
  const warmStart=performance.now(),r=G.renderer,previousTarget=r.getRenderTarget(),dryVisible=paint.dryMesh.visible;
  const gl=r.getContext?.(),canSkipWarm=!!(gl&&nativePaintWarmOwners.get(r)===owner&&r._iwPaintWarmGl===gl);
  let warmed;
  if(canSkipWarm){warmed=Promise.resolve();}
  else{
   try { r.setRenderTarget(paint.rt);paint.dryMesh.visible=true;warmed=r.compileAsync(paint.scene,paint.cam); }
   finally { r.setRenderTarget(previousTarget);paint.dryMesh.visible=dryVisible; }
  }
  await waitForNativeGpuOwner(warmed,signal);
  assertOwner();
  if(gl){r._iwPaintWarmGl=gl;nativePaintWarmOwners.set(r,owner);}
  let shaderWarmMilliseconds=performance.now()-warmStart;
  level.nativePaint=paint;
  const logicalLift=!!display.inkTopology&&nativeRender.bindNativeInkTopology(level,display.inkTopology);
  const inkGeometryOptions={signal,current,inkDisplayPositions:display.takeInkDisplayPositions?.(),retainInkRasterPositions:true};
  inkGeometry=nativeInkGeometry.create?await nativeInkGeometry.create(level,paint,inkGeometryOptions):nativeInkGeometry(level,paint,inkGeometryOptions);
  const logicalPose=inkGeometry.userData?.nativeInkLogicalPose||null;
  inkMat=nativeInkMaterial(paint,null,game.texlib,{logicalLift,logicalPose});
  inkMesh=NativeInkMesh.create?await NativeInkMesh.create(inkGeometry,inkMat,16,{willBindPaint:true,shareCorners:true},{signal,current}):new NativeInkMesh(inkGeometry,inkMat,16,{willBindPaint:true,shareCorners:true});
  inkMesh.opaqueCore=!(game.mobile?.ios&&game.mobile.touch);inkMesh.bindPaint(paint,{knownEmpty:true});
  assertOwner();
  // Link the stage's display/ink programs now (parallel compile where
  // available) instead of synchronously on the first battle frames. Any
  // render target selects the composer's key: linear output, no tone map.
  const stageWarmStart=performance.now();let stageWarmed;
  try { r.setRenderTarget(paint.rt);stageWarmed=Promise.all([r.compileAsync(display.group,G.camera,G.scene),r.compileAsync(inkMesh,G.camera,G.scene)]); }
  finally { r.setRenderTarget(previousTarget); }
  await waitForNativeGpuOwner(stageWarmed,signal);
  assertOwner();
  if(logicalLift||logicalPose){
   // Three's compileAsync checks the current program of each material.
   // Finish HDR first, then switch keys and warm the default framebuffer.
   // Never keep a nondefault target selected across an await.
   try { r.setRenderTarget(null);stageWarmed=r.compileAsync(inkMesh,G.camera,G.scene); }
   finally { r.setRenderTarget(previousTarget); }
   await waitForNativeGpuOwner(stageWarmed,signal);
   assertOwner();
   for(const material of [inkMesh.material,inkMesh._stencilMask?.material,inkMesh._opaqueCore?.material]){
    if(!material)continue;
    const variants=r.properties?.get(material)?.programs;
    if(variants instanceof Map)for(const program of new Set(variants.values()))program.getUniforms?.();
   }
  }
  prewarmShadowDepth(r,G.env,G.camera);
  const stageShaderWarmMilliseconds=performance.now()-stageWarmStart;
  status.update('navigation');await yieldNativeWorld(signal);
  assertOwner();
  if(!pendingNavigation)navStart=performance.now();
  const navigation=pendingNavigation?await pendingNavigation:{nav:await NavGraph.createNative(level,physics,{signal,current})};
  if(navigation.error)throw navigation.error;const nav=navigation.nav;
  // Minimap preparation must use this detached world's navigation, not G.nav
  // which still belongs to the current world until publication below.
  level.nativeNav=nav;
  assertOwner();
  // The minimap's global CURRENT is not touched until final commit.
  minimap=new Minimap(level,paint,Math.min(3,512/Math.max(level.bounds.maxX-level.bounds.minX,level.bounds.maxZ-level.bounds.minZ)),{deferActivation:true});
  if(G.settings?.minimap!==false)await minimap.prepareNative?.({signal,current});
  assertOwner();
  const releasedUV=optimization?level.releaseFaceUVIndex():null;
  const wake=new SwimWake();
  const gpuBudget=nativeRenderCaps({mobile:!!game.mobile?.touch,tier:gpuTier});
  const nextWorld={display,level,gpuTier,textureProfile:{data,quality,caps:textureCaps,optimization},displayOptimization:optimization,displayLow:quality==='low',prebuiltGeometry,admitDisplay,disposed:false,metrics:{...(optimization?{nativeRenderOptimization:{...display.optimizationMetrics,releasedUV}}:{}),gpuTier,gpuBudget,loadMilliseconds:performance.now()-start,navMilliseconds:performance.now()-navStart,navBuild:nav.nativeBuildMetrics,shaderWarmMilliseconds,stageShaderWarmMilliseconds,vertices:data.manifest.geometry.vertices,triangles:data.manifest.geometry.triangles,faces:level.faces.length,gridBytes:paint.grid.byteLength,atlas:paint.size,ppm:paint.ppm,textureCount:textures.size,textureLimit,quality,version1130Verified:false},
   async prepareDisplay(nextTextures,nextQuality,nextOptimization,work){
    // Re-read authenticated display inputs; never keep the large source
    // vertex buffers permanently alive merely for a possible quality switch.
    const fresh=await nativeLoad.loadNativeData(map.id,work.signal,{constrained:!!game.mobile?.touch,displayOnly:true});
    if(work.signal.aborted||!work.current())throw new DOMException('Aborted','AbortError');
    const a=data.manifest,b=fresh.manifest;
    if(a.id!==b.id||a.sourceSha256!==b.sourceSha256||((logicalLift||logicalPose)&&(fresh.sourceMetrics?.stageSha256!==data.sourceMetrics?.stageSha256||
       fresh.sourceMetrics?.sourceStageSha256!==data.sourceMetrics?.sourceStageSha256))||
       a.geometry.vertices!==b.geometry.vertices||a.geometry.triangles!==b.geometry.triangles||
       a.objects.length!==b.objects.length||!a.objects.every((o,i)=>['name','material','vo','vc','io','ic','active'].every(k=>Object.is(o[k],b.objects[i][k]))))
      throw Error('Native display source identity changed during quality update');
    // The live manifest owns the classified underlays and inferred channels.
    const input={manifest:a,vertices:fresh.vertices,indices:fresh.indices};
    if(fresh!==data)for(const k of Object.keys(fresh))fresh[k]=null;
    const candidate=nativeDisplay.create?await nativeDisplay.create(input,nextTextures,nextQuality,{...work,optimization:nextOptimization,compactVertices,prebuilt:prebuiltGeometry}):nativeDisplay(input,nextTextures,nextQuality,{optimization:nextOptimization,compactVertices,prebuilt:prebuiltGeometry});
    if(compactVertices)releaseStageVertexViews(candidate.group,input.vertices);
    return candidate;
   },
   // A running match rebuilt the renderer's own targets after a loss and now
   // loads this display again (native-context-resume.mjs).
   contextResumed(){this.gpuOwner=nativeGpuOwner(G.renderer);},
   replaceDisplay(candidate,nextOptimization,nextLow=this.displayLow){
    if(nativeWorldNeedsGpuRebuild(game))throw Error('Rebuild expired native stage before displaying a quality change');
    const old=this.display,oldGroup=old.group,scene=G.scene,retained=new Set(candidate.currentTextures().values());
    try{
     scene.add(candidate.group);scene.remove(oldGroup);
     game.decor.group=candidate.group;this.display=candidate;
     game._shadowRoots();
    }catch(error){
     scene.remove(candidate.group);scene.add(oldGroup);
     game.decor.group=oldGroup;this.display=old;
     safely(()=>game._shadowRoots(),'quality rollback shadow roots');
     throw error;
    }
    this.displayOptimization=nextOptimization;
    this.displayLow=!!nextLow;
    if(nextOptimization)this.metrics.nativeRenderOptimization={...candidate.optimizationMetrics,releasedUV:null};
    else delete this.metrics.nativeRenderOptimization;
    candidate.currentTextures()._nativeBorrowed?.clear();
    safely(()=>old.dispose(retained),'retired quality display');
   },
   dispose(){
    if(this.disposed)return;
    this.disposed=true;this.textureProfile=null;
    level.releaseInkRasterPositions?.();
    safely(()=>this.qualityOperation?.controller.abort(),'quality cancellation');
    safely(()=>G.scene?.remove?.(inkMesh),'ink detach');
    safely(()=>this.display.dispose(),'display');safely(()=>inkMesh.dispose(),'ink');
    safely(()=>inkMat.dispose(),'material');
    safely(()=>textures._releaseWorkers?.(),'idle texture workers');
   }};
  assertOwner();
  snapshot=captureWorld(game);
  published=true;
  G.level=level;G.physics=physics;G.paint=paint;G.nav=nav;
  game.layoutId=map.id;game.mapDef=map;game._builtQuality=game.settings.quality;
  game.levelMat=inkMat;game.levelMesh=inkMesh;game.grateMat=null;game.grateMesh=null;
  game.stageLightmap=null;game.props=null;
  G.scene.add(display.group,inkMesh);
  applyNativeGpuBudget(game,G,gpuBudget);
  game.decor={group:display.group,setTeamColors(){},update(){},setNight(){},dispose(){}};
  game.swimWake=wake;game.minimap=minimap;game.nativeWorld=nextWorld;
  if(G.env?.rebuildForArena)G.env.rebuildForArena(level.bounds,game._footprint(level));
  const envProfile=configuredEnvProfile(map.id);
  // Resolve experiment eligibility once; a disabled or unrelated profile
  // must not parse the URL or traverse the Environment in update().
  if(envProfile)nextWorld.applyEnvProfile=env=>{
   if(nextWorld.disposed)return null;
   const m=applyConfiguredEnvProfile(env,map.id,envProfile);
   if(m)nextWorld.metrics.nativeEnvProfile=m;
   return m;
  };
  nextWorld.installEnvCull=env=>{
   if(nextWorld.disposed||!eeltailEnvOccluders)return null;
   const m=installEeltailEnvCull(env,eeltailEnvOccluders,map.id);
   if(m)nextWorld.metrics.eeltailEnvCull=m;
   return m;
  };
  if(G.env){
   nextWorld.applyEnvProfile?.(G.env);
   nextWorld.installEnvCull(G.env);
  }
  game._shadowRoots();if(G.teamColors[0])game._setPalette(game.palette||game._pickPalette());
  assertOwner();
  minimap.activate();wake.reset();
  assertOwner();
  if(compactVertices)releaseStageVertexViews(display.group,data.vertices);
  nextWorld.gpuOwner=owner;
  committed=true;
  // Once published, the display alone holds views of the source vertex/index
  // arrays and releases them as they upload. A failed attempt keeps its input.
  data.vertices=null;data.indices=null;
  // Only activated NativeLevel data remains authoritative after publication.
  data.faceTriangles=null;
  disposeOldWorld(game,snapshot);
  // Closures made in this function live as long as the stage and share its
  // variables: the menu world they would keep is 12 MB (V8) to 25 MB (JSC).
  snapshot=null;
 }catch(error){
  let activeFailure=current()&&(!signal.aborted||rendererFailure!==null);
  controller.abort(error);
  if(pendingNavigation){
   const navigation=await pendingNavigation;
   if(navigation.failed){error=navigation.error;activeFailure=current()&&game._nativeAbort===controller;}
  }
  if(rendererFailure)error=rendererFailure;
  const recoveryErrors=[];
  const recover=(fn)=>{try{fn();}catch(e){recoveryErrors.push(e);}};
  try{
   if(published && !committed && snapshot){
    recover(()=>{if(display?.group)G.scene?.remove?.(display.group);});
    recover(()=>{if(inkMesh)G.scene?.remove?.(inkMesh);});
    // Restore pointer ownership even when a later activation/rebuild fails.
    recover(()=>restoreWorld(game,snapshot));
    recover(()=>applyNativeGpuBudget(game,G,snapshot.nativeWorld?.metrics?.gpuBudget||null));
    recover(()=>clearEeltailEnvCull(G.env));
    recover(()=>clearNativeEnvProfile(G.env));
    recover(()=>{if(snapshot.level?.bounds && G.env?.rebuildForArena)
      G.env.rebuildForArena(snapshot.level.bounds,game._footprint(snapshot.level));});
    recover(()=>game._shadowRoots());
    recover(()=>{if(G.teamColors[0])game._setPalette(game.palette||game._pickPalette());});
   }
  }finally{
   // A recovery exception must not bypass disposal of the detached candidate.
   // Attempt each independently, while preserving the original publication error.
   for(const t of new Set(pendingTextures?.values()||[])){
    safely(()=>t.image?.close?.(),'pending image');safely(()=>t.dispose(),'pending texture');
   }
   pendingTextures?.clear();
   if(!committed){
    paint?.level?.releaseInkRasterPositions?.();
    safely(()=>{if(display?.group)G.scene?.remove?.(display.group);},'display detach');
    safely(()=>{if(inkMesh)G.scene?.remove?.(inkMesh);},'ink detach');
    safely(()=>display?.dispose(),'display');safely(()=>paint?.dispose(),'paint');
    safely(()=>{if(inkMesh)inkMesh.dispose();else inkGeometry?.dispose();},'ink');
    safely(()=>inkMat?.dispose(),'material');
    safely(()=>minimap?.dispose?.(),'minimap');
   }
  }
  // A failed re-build must not fall back to attract/render on the expired
  // native world: its uploaded-only geometry and maps no longer exist.
  if(recoveryErrors.length||(!committed&&repairExpiredWorld&&activeFailure&&current()&&game._nativeAbort===controller&&nativeWorldNeedsGpuRebuild(game))){
   // The old world could not be made playable. Do not update/draw dead handles.
   game._nativeWorldRecoveryFatal={error,recoveryErrors};game.frozen=true;
   safely(()=>showNativeWorldRecovery(game),'recovery dialog');
  }
  if(error.name!=='AbortError'&&current())throw error;
 }finally{
  canvas?.removeEventListener?.('webglcontextlost',lost);
  if(!committed)safely(()=>nativeLoad.releaseNativeTextureWorkers?.(G.renderer,false),'texture workers');
  if(game._nativePendingBuild===pendingBuild)game._nativePendingBuild=null;
  if(ACTIVE_NATIVE_PENDING===pendingBuild)ACTIVE_NATIVE_PENDING=null;
  safely(()=>status.close(),'loading status');
 }
 })().finally(()=>{
  // The published world's display callbacks share this lexical scope.
  // Stop them from retaining the startup flow (and its eight actors) when
  // the stage outlives its match. Late build callbacks must be stale.
  current=()=>false;
  if(game._nativeBuildPromise===run)game._nativeBuildPromise=null;
 });
 game._nativeBuildPromise=run;
 return run;
}

export function releaseNativeWorld(game){
 game._nativeAbort?.abort();
 clearEeltailEnvCull(G.env);
 clearNativeEnvProfile(G.env);
 if(!game.nativeWorld)return;
 applyNativeGpuBudget(game,G,null);
 G.scene?.remove?.(game.levelMesh);
 game.nativeWorld.dispose();game.nativeWorld=null;game.levelMesh=null;game.levelMat=null;game.grateMesh=null;game.grateMat=null;
 game.decor=null;
}
