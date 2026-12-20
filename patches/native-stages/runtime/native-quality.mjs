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
async function precompileOffscreenHdr(G,world){
 const r=G?.renderer;
 if(!r||typeof r.compileAsync!=='function')return;
 const gl=r.getContext?.();
 if(gl?.isContextLost?.())return;
 const cam=G?.camera,scene=G?.scene,group=world?.display?.group;
 if(!group||!cam)return;
 const target=G?.post?.composer?.renderTarget1||G?.post?.composer?.writeBuffer||G?.post?.composer?.readBuffer||G?.paint?.rt||null;
 const prevTarget=typeof r.getRenderTarget==='function'?r.getRenderTarget():undefined;
 let compilePromise;
 try{
  if(target&&typeof r.setRenderTarget==='function')r.setRenderTarget(target);
  compilePromise=scene?r.compileAsync(group,cam,scene):r.compileAsync(group,cam);
 }catch{
  return;
 }finally{
  try{if(prevTarget!==undefined&&typeof r.setRenderTarget==='function')r.setRenderTarget(prevTarget);}catch{}
 }
 try{await compilePromise;}catch{}
}

/** Keep physics, nav, actors and authoritative CPU paint when quality changes. */
export async function applyNativeQuality(game,settings,mobile,deps){
 const {G,updatePaintQuality,updateEnvironmentShadowQuality,updateFXQuality}=deps,world=game.nativeWorld;
 if(!world)return;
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
 const operation={controller,profile:{data,quality,caps,optimization},promise:null};
 world.qualityOperation=operation;
 operation.promise=Promise.resolve().then(async()=>{
  let textures,candidate,releaseWorkers=null;
  try{
   // Decoding itself is not cancellable. Wait for the aborted generation to
   // release its bitmap before starting another full texture pipeline.
   if(previous)await previous.promise;
   if(controller.signal.aborted||game.nativeWorld!==world||world.disposed)return;
   textures=await loadNativeTextures(world.level.layout.id,data,G.renderer,quality,controller.signal,caps,world.display.currentTextures?.());
   releaseWorkers=textures?._releaseWorkers||null;
   if(controller.signal.aborted||game.nativeWorld!==world||world.qualityToken!==token||world.disposed)return;
   const nextLow=quality==='low';
   if(world.prepareDisplay&&(world.displayOptimization!==optimization||(world.prebuiltGeometry&&world.displayLow!==nextLow))){
    const current=()=>!controller.signal.aborted&&game.nativeWorld===world&&world.qualityToken===token&&!world.disposed;
    candidate=await world.prepareDisplay(textures,quality,optimization,{signal:controller.signal,current});
    if(!current())return;
    world.replaceDisplay(candidate,optimization,nextLow);
    candidate=null;
   }else world.display.updateTextures(textures,quality);
   world.textureProfile=operation.profile;
   world.metrics.quality=quality;world.metrics.textureCount=textures.size;world.metrics.textureLimit=caps.maxDimension;
   delete world.metrics.qualityError;
   textures=null; // ownership transferred to nativeDisplay
   await precompileOffscreenHdr(G,world);
  }catch(error){
   if(error.name!=='AbortError'&&game.nativeWorld===world&&world.qualityToken===token&&!controller.signal.aborted){
    world.metrics.qualityError=error.message;
    console.warn('[native] retained previous texture maps after quality update failure: '+error.message);
   }
  }finally{
   if(candidate){try{candidate.dispose(new Set(textures?.values()||[]),true);}catch(error){console.warn('[native] cancelled quality display cleanup',error);}}
   disposeTextures(textures);
   try{releaseWorkers?.();}catch(e){console.warn('[native] quality texture workers cleanup',e);}
   parent?.removeEventListener('abort',abort);
   if(world.qualityOperation===operation)world.qualityOperation=null;
  }
 });
 return operation.promise;
}
