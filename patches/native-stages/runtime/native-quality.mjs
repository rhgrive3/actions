import * as THREE from 'three';
import {loadNativeTextures} from './native-load.mjs';
import {nativeStageTextureCaps} from './native-texture-budget.mjs';
import {capQuality,nativeRenderCaps,nativeTextureProfile,nativeCompressedTextureSupport} from './native-gpu-budget.mjs';

// A texture profile is owned by one loaded data object, not just a stage name.
// All caps matter: equal top-level size does not imply equal normal-map size.
function sameTextureProfile(a,data,quality,caps){
 if(!a||a.data!==data||a.quality!==quality||a.caps.maxDimension!==caps.maxDimension)return false;
 const left=a.caps.perRole||{},right=caps.perRole||{},keys=Object.keys(left);
 return keys.length===Object.keys(right).length&&keys.every(key=>left[key]===right[key]);
}
function disposeTextures(textures){
 if(!textures)return;
 for(const t of new Set(textures.values())){
  if(textures._nativeBorrowed?.has(t))continue;
  try{t.image?.close?.();}catch{}
  try{t.dispose();}catch{}
 }
 textures.clear();textures._nativeBorrowed?.clear();
}
function precompileOffscreenHdr(G,world,signal,current){
 const r=G?.renderer,properties=r?.properties;
 const cam=G?.camera,scene=G?.scene,group=world?.display?.group;
 if(!group||!cam||typeof r?.compile!=='function'||!properties?.get||!current())return;
 const target=G?.post?.composer?.renderTarget1||G?.post?.composer?.writeBuffer||G?.post?.composer?.readBuffer||G?.paint?.rt||null;
 const prevTarget=typeof r.getRenderTarget==='function'?r.getRenderTarget():undefined;
 const prevFace=r.getActiveCubeFace?.()??0,prevMip=r.getActiveMipmapLevel?.()??0;
 let materials;
 try{
  if(target&&typeof r.setRenderTarget==='function')r.setRenderTarget(target);
  materials=r.compile(group,cam,scene??null);
 }catch{return;}
 finally{
  try{if(prevTarget!==undefined)r.setRenderTarget?.(prevTarget,prevFace,prevMip);}catch{}
 }
 // Three.compileAsync starts the same compile, but its timer has no
 // cancellation API. A lost context can leave a pending program false/null.
 // Use the same nonblocking readiness check and own the timer ourselves.
 if(!materials?.size)return;
 return new Promise(resolve=>{
  let timer=null,settled=false;
  const done=()=>{
   if(settled)return;settled=true;
   if(timer!==null)clearTimeout(timer);
   signal.removeEventListener('abort',done);
   materials.clear();
   resolve();
  };
  const check=()=>{
   timer=null;
   if(!current())return done();
   try{
    for(const mat of materials){
     const program=properties.get(mat).currentProgram;
     if(program===undefined||program.isReady())materials.delete(mat);
    }
   }catch{return done();}
   if(settled||!current()||!materials.size)return done();
   timer=setTimeout(check,10);
  };
  signal.addEventListener('abort',done,{once:true});
  if(!current())return done();
  if(r.extensions?.has?.('KHR_parallel_shader_compile'))check();
  else timer=setTimeout(check,10);
 });
}

/** Keep physics, nav, actors and authoritative CPU paint when quality changes. */
export async function applyNativeQuality(game,settings,mobile,deps){
 const {G,updatePaintQuality,updateEnvironmentShadowQuality,updateFXQuality}=deps,world=game.nativeWorld;
 if(!world||world.disposed)return;
 const renderer=G.renderer,canvas=renderer?.domElement,properties=renderer?.properties;
 const gpuCurrent=()=>G.renderer===renderer&&renderer?.domElement===canvas&&renderer?.properties===properties&&
   renderer?.getContext?.()?.isContextLost?.()!==true;
 if(!gpuCurrent())return;
 // Keep the stage's GPU budget (and any step-down after context loss) across setting changes.
 const tier=world.gpuTier||0,q=capQuality(deps.q,nativeRenderCaps({mobile:!!mobile?.touch,tier}));
 const ink=game.levelMesh,paint=G.paint;
 const coverage=paint.size===q.paintAtlas?null:ink?.capturePaintCoverage?.(paint);
 if(updatePaintQuality(game,q.paintAtlas,G,THREE))ink?.bindPaint?.(paint,{coverage});
 G.paint.texture.generateMipmaps=false;G.paint.texture.minFilter=THREE.LinearFilter;
 const ranked=G.match?.rankedWorld,face=ranked?.towerPaintFace,u=ranked?.towerInkMaterial?.uniforms;
 if(face?.atlas&&u){const a=face.atlas,S=G.paint.size;u.uPaint.value=G.paint.texture;u.uAtlasOrigin.value.set((a.x+a.pad)/S,(a.y+a.pad)/S);u.uAtlasScale.value.set(face.su*a.ppm/S,face.sv*a.ppm/S);}
 updateEnvironmentShadowQuality(G.env,q.shadowSize,game.shadowCache);updateFXQuality(G.fx,q.particles,THREE);
 const data=world.level.data;
 game._builtQuality=settings.quality;
 const {quality,caps}=nativeTextureProfile({settingsQuality:settings.quality,tier,touch:!!mobile?.touch,ios:!!mobile?.ios,
  compressed:!!data.manifest?.prebuiltTextures&&nativeCompressedTextureSupport(G.renderer),
  stageCaps:(q,extra)=>nativeStageTextureCaps(data.manifest,q,{
   mobile:!!mobile?.touch,
   ios:!!(extra?.ios??mobile?.ios),
   deviceMemoryGB:typeof navigator==='undefined'?null:navigator.deviceMemory,
   maxTextureSize:G.renderer.capabilities.maxTextureSize
  })});
 world.metrics.atlas=G.paint.size;world.metrics.ppm=G.paint.ppm;
 const optimization=world.admitDisplay?.(settings.quality,mobile)??false;
 const matches=profile=>sameTextureProfile(profile,data,quality,caps)&&!!profile.optimization===optimization;
 const previous=world.qualityOperation;
 // Coalesce the same request without invalidating the current publisher.
 if(previous&&!previous.controller.signal.aborted&&matches(previous.profile))return previous.promise;
 const token=world.qualityToken={};
 previous?.controller.abort();
 // A return to the currently displayed profile also cancels pending work.
 // Paint/shadow/effect changes above must still be applied on High <-> Ultra.
 if(!world.disposed&&matches(world.textureProfile)){
  if(previous)await previous.promise;
  return;
 }
 const controller=new AbortController(),parent=game._nativeAbort?.signal;
 const abort=()=>controller.abort();
 if(parent?.aborted)abort();else parent?.addEventListener('abort',abort,{once:true});
 canvas?.addEventListener?.('webglcontextlost',abort,{once:true});
 const current=()=>!controller.signal.aborted&&game.nativeWorld===world&&world.qualityToken===token&&!world.disposed&&gpuCurrent();
 const operation={controller,profile:{data,quality,caps,optimization},promise:null};
 world.qualityOperation=operation;
 operation.promise=Promise.resolve().then(async()=>{
  let textures,candidate,releaseWorkers=null;
  const releaseDecoders=()=>{
   const release=releaseWorkers;releaseWorkers=null;
   try{release?.();}catch(e){console.warn('[native] quality texture workers cleanup',e);}
  };
  try{
   // Decoding itself is not cancellable. Wait for the aborted generation to
   // release its bitmap before starting another full texture pipeline.
   if(previous)await previous.promise;
   if(!current())return;
   textures=await loadNativeTextures(world.level.layout.id,data,G.renderer,quality,controller.signal,caps,world.display.currentTextures?.());
   releaseWorkers=textures?._releaseWorkers||null;
   if(!current())return;
   const nextLow=quality==='low';
   if(world.prepareDisplay&&(world.displayOptimization!==optimization||(world.prebuiltGeometry&&world.displayLow!==nextLow))){
    candidate=await world.prepareDisplay(textures,quality,optimization,{signal:controller.signal,current});
    if(!current())return;
    world.replaceDisplay(candidate,optimization,nextLow);
    candidate=null;
   }else world.display.updateTextures(textures,quality);
   world.textureProfile=operation.profile;
   world.metrics.quality=quality;world.metrics.textureCount=textures.size;world.metrics.textureLimit=caps.maxDimension;
   delete world.metrics.qualityError;
   textures=null; // ownership transferred to nativeDisplay
   releaseDecoders(); // The live texture now owns its bytes; no driver wait owns the decoders.
   await precompileOffscreenHdr(G,world,controller.signal,current);
  }catch(error){
   if(error.name!=='AbortError'&&current()){
    world.metrics.qualityError=error.message;
    console.warn('[native] retained previous texture maps after quality update failure: '+error.message);
   }
  }finally{
   if(candidate){try{candidate.dispose(new Set(textures?.values()||[]),true);}catch(error){console.warn('[native] cancelled quality display cleanup',error);}}
   disposeTextures(textures);
   releaseDecoders();
   canvas?.removeEventListener?.('webglcontextlost',abort);
   parent?.removeEventListener('abort',abort);
   if(world.qualityOperation===operation)world.qualityOperation=null;
  }
 });
 return operation.promise;
}
