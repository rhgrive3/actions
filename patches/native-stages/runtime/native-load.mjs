import * as THREE from 'three';
import { nativeStageURL } from './registry.mjs';
import { nativeStageBuild } from './build-config.mjs';
import {loadBrowserSource} from './source-data.mjs';
import {sourceBytes} from './source-cache.mjs';
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
// Metadata belongs to the texture, not a persistent stage cache. Only unchanged
// colour/cutout jobs may borrow from the currently displayed profile.
const TEXTURE_INPUTS = new WeakMap();
// Session-local scalar summaries only. Source bytes are authenticated on each
// load; decoded pixels, canvases and stage objects never enter this cache.
const CHANNEL_INFERENCE=new Map(),CHANNEL_INFERENCE_LIMIT=256;
const TEXTURE_STATE = ['colorSpace','wrapS','wrapT','anisotropy','minFilter','magFilter','generateMipmaps','flipY','premultiplyAlpha'];
function initTextureSafely(renderer,texture){
 if(!texture||typeof renderer?.initTexture!=='function')return;
 try{
  if(renderer.getContext?.()?.isContextLost?.())return;
  renderer.initTexture(texture);
 }catch{}
}
function inferredInputs(job) {
 return (job.materials||[]).map(material=>({material,alpha:job.role==='albedo'?material.hasAlpha:undefined,channel:job.role==='opacity'?material.channels?.opacity:undefined}));
}
function canBorrowTexture(texture,data,file,job,renderer) {
 const input=texture&&TEXTURE_INPUTS.get(texture);
 if(!input||!['albedo','opacity'].includes(job.role)||input.data!==data||input.file!==file||input.role!==job.role||input.limit!==job.roleLimit||input.integrity!==JSON.stringify(data.integrity?.[file]))return false;
 if(texture.image!==input.image||input.disposed)return false;
 if(input.closedAfterUpload||texture.image?.width!==input.width||texture.image?.height!==input.height){
  // ImageBitmap.close() zeros its dimensions after the first upload. Borrow
  // only our own closed input while the same renderer still owns the exact
  // uploaded version. A disposed/reset/lost context or a requested reupload
  // takes the authenticated decode path again.
  if(!input.closedAfterUpload||input.renderer!==renderer||texture.version!==input.version||renderer.getContext?.()?.isContextLost?.())return false;
  const gpu=renderer.properties?.get?.(texture);
  if(!gpu?.__webglTexture||gpu.__version!==texture.version)return false;
 }
 if(TEXTURE_STATE.some(key=>texture[key]!==input.state[key])||texture.anisotropy!==Math.min(4,renderer.capabilities.getMaxAnisotropy()))return false;
 const inferred=inferredInputs(job);
 return inferred.length===input.inferred.length&&inferred.every((value,i)=>value.material===input.inferred[i].material&&value.alpha===input.inferred[i].alpha&&value.channel===input.inferred[i].channel);
}
function rememberTextureInput(texture,data,file,job,renderer) {
 const input={data,file,renderer,version:texture.version,disposed:false,closedAfterUpload:false,role:job.role,limit:job.roleLimit,integrity:JSON.stringify(data.integrity?.[file]),image:texture.image,width:texture.image?.width,height:texture.image?.height,state:Object.fromEntries(TEXTURE_STATE.map(key=>[key,texture[key]])),inferred:inferredInputs(job)};
 // ImageBitmap.close() clears its dimensions, even while the GPU copy is live.
 texture._iwNativeSize={width:input.width,height:input.height};
 TEXTURE_INPUTS.set(texture,input);
 const onDispose=()=>{input.disposed=true;texture.removeEventListener('dispose',onDispose);};
 texture.addEventListener('dispose',onDispose);
}

// The GPU has its copy. Until the collector runs, 80 MB of uploaded mip chains
// would stay beside the characters built next; detaching frees them at once.
// Engines without transfer() just wait.
const freeMips=mips=>{if(Array.isArray(mips))for(const m of mips)if(m?.data?.byteLength)m.data.buffer.transfer?.(0);};
async function verified(id,file,integrity,signal){
 if(nativeStageBuild.mode==='browser-direct')return sourceBytes(id,nativeStageURL(id,file),integrity[file],signal);
 const response=await fetch(nativeStageURL(id,file),{signal});if(!response.ok)throw Error(`Native asset ${response.status}: ${id}/${file}`);
 const bytes=await response.arrayBuffer(),expected=integrity[file];
 if(!expected||bytes.byteLength!==expected.bytes||hex(await crypto.subtle.digest('SHA-256',bytes))!==expected.sha256)throw Error('Native integrity mismatch: '+id+'/'+file);
 return bytes;
}
export async function loadNativeData(id,signal,options={}){
 if(nativeStageBuild.mode==='browser-direct')return loadBrowserSource(id,signal,options);
 const r=await fetch(nativeStageURL(id,'integrity.json'),{signal});if(!r.ok)throw Error('Missing native integrity: '+id);
 const raw=await r.arrayBuffer(),digest=hex(await crypto.subtle.digest('SHA-256',raw));
 if(digest!==nativeStageBuild.stages.find(s=>s.id===id)?.integritySha256)throw Error('Native integrity manifest changed: '+id);
 const integrity=JSON.parse(new TextDecoder().decode(raw));
 const manifest=JSON.parse(new TextDecoder().decode(await verified(id,'manifest.json',integrity,signal)));
 if(manifest.diagnosticOnly||manifest.placementReceipt)throw Error('Diagnostic placement data cannot be loaded as a playable stage: '+id);
 const names={vertices:Float32Array,indices:Uint32Array,triangles:Float32Array,normals:Float32Array,flags:Uint32Array,objectIds:Uint32Array,nodes:Float32Array,order:Uint32Array,triangleFace:Int32Array,mask:Uint8Array};
 const file={triangles:'collision',objectIds:'objects',nodes:'bvh'};
 const displayOnly=options.displayOnly===true,data={manifest,integrity,sourceMetrics:{prepared:true,...(displayOnly?{displayOnly:true}:{})}};
 const controller=new AbortController(),abort=()=>controller.abort(signal?.reason);let next=0,failure=null;
 if(signal?.aborted)abort();else signal?.addEventListener?.('abort',abort,{once:true});
 const rows=Object.entries(names).filter(([key])=>!displayOnly||key==='vertices'||key==='indices');
 const worker=async()=>{while(next<rows.length&&!failure){
  if(controller.signal.aborted)throw controller.signal.reason||new DOMException('Aborted','AbortError');
  const [key,Type]=rows[next++];
  try{data[key]=new Type(await verified(id,(file[key]||key)+'.bin',integrity,controller.signal));}
  catch(error){if(!failure){failure=error;controller.abort(error);}throw error;}
 }};
 try{
  const results=await Promise.allSettled(Array.from({length:options.constrained?2:3},worker));
  const rejected=results.find(result=>result.status==='rejected');
  if(rejected||controller.signal.aborted)throw failure||rejected?.reason||controller.signal.reason||new DOMException('Aborted','AbortError');
 }finally{signal?.removeEventListener('abort',abort);}
 if(manifest.schema!==1||manifest.id!==id||!manifest.geometry||
    (displayOnly?(data.vertices.length/8!==manifest.geometry.vertices||data.indices.length/3!==manifest.geometry.triangles):
      (data.triangles.length/9!==manifest.geometry.collisionTriangles||data.triangleFace.length!==manifest.geometry.collisionTriangles||data.mask.length!==manifest.gridCells)))
  throw Error('Unsupported native asset schema: '+id);
 return data;
}
// Three's WorkerPool only resolves responses from 'message'. A worker-side
// error or unreadable response never reaches KTX2Loader.parse's error callback.
// Observe this app-owned pool, reject its outstanding transcodes together,
// then let the existing load owners retire it and take the verified PNG path.
function watchKtxWorkerFailures(loader,onFatal=()=>{}){
 const pool=loader.workerPool;
 if(typeof pool?.setWorkerCreator!=='function'||typeof pool.postMessage!=='function')return loader;
 const create=pool.setWorkerCreator,post=pool.postMessage,dispose=pool.dispose;
 const handlers=new Map(),pending=new Set();
 let failure=null;
 const fatal=event=>{
  if(failure)return;
  failure=Error('KTX2 transcode worker '+(event.type==='messageerror'?'unreadable response':'error'));
  onFatal(failure);
  for(const reject of pending)reject(failure);
 };
 pool.setWorkerCreator=function(factory){
  return create.call(this,function(...args){
   const worker=factory.apply(this,args);
   worker.addEventListener('error',fatal);
   worker.addEventListener('messageerror',fatal);
   handlers.set(worker,fatal);
   return worker;
  });
 };
 pool.postMessage=function(...args){
  if(failure)return Promise.reject(failure);
  return new Promise((resolve,reject)=>{
   const complete=(settle,value)=>{if(pending.delete(onError))settle(value);};
   const onError=error=>complete(reject,error);
   pending.add(onError);
   try{Promise.resolve(post.apply(this,args)).then(value=>complete(resolve,value),onError);}
   catch(error){onError(error);}
  });
 };
 if(typeof dispose==='function')pool.dispose=function(...args){
  for(const [worker,handler] of handlers){
   worker.removeEventListener('error',handler);
   worker.removeEventListener('messageerror',handler);
  }
  handlers.clear();
  return dispose.apply(this,args);
 };
 return loader;
}

// Loaded only for stages that ship KTX2 textures. A loader is bound to one
// renderer; a replaced loader is disposed only after its pending parses
// settle, because disposing the worker pool drops their callbacks.
let ktx2=null;
const ACTIVE_TEXTURE_LOADS=new WeakMap();
function ktx2Loader(renderer){
 if(ktx2?.renderer!==renderer||(ktx2.failed&&Date.now()>=ktx2.retryAt)){
  if(ktx2){ktx2.retired=true;releaseKtx2(ktx2);}
  const entry=ktx2={renderer,pending:0,retired:false,loader:null};
  entry.loader=import('../../../vendor/three/jsm/loaders/KTX2Loader.js').then(({KTX2Loader})=>
   watchKtxWorkerFailures(new KTX2Loader().setTranscoderPath(new URL('vendor/three/jsm/libs/basis/',globalThis.document?.baseURI||globalThis.location?.href).href).detectSupport(renderer),
    error=>{entry.failed=error;entry.retryAt=Date.now()+30000;entry.retired=true;releaseKtx2(entry);}));

 }
 return ktx2;
}
function releaseKtx2(entry){if(entry.retired&&!entry.pending&&!entry.disposed){entry.disposed=true;entry.loader.then(l=>l.dispose(),()=>{});}}
export function releaseNativeTextureWorkers(renderer,idleOnly=false){
 const entry=ktx2;if(!entry||entry.renderer!==renderer)return false;
 if(idleOnly&&entry.pending)return false;
 ktx2=null;entry.retired=true;releaseKtx2(entry);return true;
}
// Textures ship as whole KTX2 slices of per-stage packs. One load fetches a
// pack once (verified) and drops it after its last listed texture is taken.
function prebuiltPacks(stage,rows){
 const uses=new Map(),pending=new Map();let releaseVerified;
 for(const [file,job] of rows){const pack=stage.manifest.prebuiltTextures?.[file]?.[job.role]?.pack;if(pack)uses.set(pack,(uses.get(pack)||0)+1);}
 const specs=new Map((stage.manifest.prebuiltTexturePacks||[]).map(p=>[p.file,p]));
 return {async slice(variant,signal){
  let bytes=pending.get(variant.pack);
  if(!bytes){const spec=specs.get(variant.pack);if(!spec)throw Error('Unlisted prebuilt pack: '+variant.pack);bytes=import('./prebuilt-load.mjs').then(prebuilt=>{releaseVerified=prebuilt.releaseVerified;return prebuilt.fetchVerified(spec.file,spec,signal);});pending.set(variant.pack,bytes);
   // Keep a rejection for this bounded load session; next stage gets a fresh map.
  }
  const pack=await bytes;
  const left=(uses.get(variant.pack)||1)-1;uses.set(variant.pack,left);if(left<=0)pending.delete(variant.pack);
  if(variant.offset+variant.bytes>pack.byteLength)throw Error('Prebuilt texture outside its pack');
  const own=pack.slice(variant.offset,variant.offset+variant.bytes);
  if(left===0)releaseVerified?.(pack);
  return own;
 },release(){pending.clear();}};
}
// BC-family base levels require block-aligned dimensions. Terminal 1/2-texel
// mips are legal below such a base, but not after promotion to a new base.
// A legal source can acquire an illegal base after a
// mobile mip cap, e.g. 800x60 -> 400x30. Keep that exact mip via RGBA32 rather
// than changing the cap, resampling the PNG, or dropping to a coarser level.
const BLOCK4_FORMATS=new Set([THREE.RGBA_BPTC_Format,THREE.RGB_BPTC_SIGNED_Format,THREE.RGB_BPTC_UNSIGNED_Format,
 THREE.RGB_S3TC_DXT1_Format,THREE.RGBA_S3TC_DXT1_Format,THREE.RGBA_S3TC_DXT3_Format,THREE.RGBA_S3TC_DXT5_Format,
 THREE.RED_RGTC1_Format,THREE.SIGNED_RED_RGTC1_Format,THREE.RED_GREEN_RGTC2_Format,THREE.SIGNED_RED_GREEN_RGTC2_Format].filter(Number.isFinite));
const exactMipRgba=new WeakSet();
const blockDimension=n=>n%4===0;
function mipIndex(mips,limit){let drop=0;if(Number.isFinite(limit))while(drop<mips.length-1&&Math.max(mips[drop].width,mips[drop].height)>limit)drop++;return drop;}
export function needsExactMipRgba(texture,limit){
 const mips=texture.mipmaps;if(!texture.isCompressedTexture||!BLOCK4_FORMATS.has(texture.format)||!mips?.length)return false;
 const mip=mips[mipIndex(mips,limit)];return !blockDimension(mip.width)||!blockDimension(mip.height);
}
function createRgbaLoaderPool(renderer){
 let rgbaLoader=null,pending=0,released=false,disposed=false;
 const maybeDispose=()=>{if(released&&!pending&&rgbaLoader&&!disposed){disposed=true;try{rgbaLoader.dispose?.();}catch{}}};
 return {
  acquire(baseLoader){
   if(!rgbaLoader){
    rgbaLoader=watchKtxWorkerFailures(new baseLoader.constructor().setTranscoderPath(new URL('vendor/three/jsm/libs/basis/',globalThis.document?.baseURI||globalThis.location?.href).href).detectSupport(renderer));
    rgbaLoader.setWorkerLimit?.(1);
    if(rgbaLoader.workerConfig)for(const key of Object.keys(rgbaLoader.workerConfig))rgbaLoader.workerConfig[key]=false;
   }
   pending++;
   return rgbaLoader;
  },
  complete(){pending=Math.max(0,pending-1);maybeDispose();},
  release(){released=true;maybeDispose();}
 };
}
let probedTexturePools;
function observeNativeTexturePool(loader) {
 const sink=globalThis.__inkwaveDebugTimeline,pool=loader?.workerPool;
 if(!sink?.ownedWorker||typeof pool?.postMessage!=='function')return;
 probedTexturePools??=new WeakSet();
 if(probedTexturePools.has(pool))return;
 const official=pool.postMessage;
 const probe=function(request,transfer){
  // On the validated raw Vulkan-format path Three.js need not decode on a
  // Worker; the pool boundary only exists for actual transcode dispatches.
  const trace=request?.type==='transcode'
   ?globalThis.__inkwaveDebugTimeline?.ownedWorker?.('native-texture-ktx2'):null;
  if(!trace)return official.apply(this,arguments);
  trace.sent(null,request.buffer?.byteLength);
  try{
   const result=official.apply(this,arguments);
   result.then(reply=>trace.reply(null,null,reply?.data?.type==='error'?'invalid-reply':'ok'),()=>trace.finish('worker-error'));
   return result;
  }catch(error){trace.finish('send-failed');throw error;}
 };
 try{pool.postMessage=probe;if(pool.postMessage===probe)probedTexturePools.add(pool);}catch{/* diagnostic optional */}
}
function parseKtxTexture(loader,bytes,signal,finished=()=>{}){
 return new Promise((resolve,reject)=>{
  let settled=false,completed=false;
  const complete=()=>{if(!completed){completed=true;finished();}};
  const settle=(fn,value)=>{if(settled)return false;settled=true;signal?.removeEventListener?.('abort',onAbort);fn(value);return true;};
  const onAbort=()=>settle(reject,new DOMException('Aborted','AbortError'));
  if(signal?.aborted){onAbort();complete();return;}
  try{signal?.addEventListener?.('abort',onAbort,{once:true});
   if(globalThis.__inkwaveDebugTimeline)observeNativeTexturePool(loader);
   loader.parse(bytes,texture=>{try{if(signal?.aborted)onAbort();if(!settle(resolve,texture))texture?.dispose?.();}finally{complete();}},error=>{try{settle(reject,error);}finally{complete();}});}
  catch(error){try{settle(reject,error);}finally{complete();}}
 });
}
async function prebuiltCompressedTexture(variant,packs,renderer,signal,limit,rgbaPool){
 const entry=ktx2Loader(renderer);entry.pending++;
 const finished=()=>{entry.pending--;releaseKtx2(entry);};
 let loader;
 try{
  if(signal?.aborted)throw new DOMException('Aborted','AbortError');
  if(entry.failed)throw entry.failed;
  loader=await entry.loader;await loader.init?.();
 }catch(error){
  if(error?.name!=='AbortError'){entry.failed=error;entry.retryAt=Date.now()+30000;entry.retired=true;}
  finished();throw error;
 }
 // A known loader failure must not fetch/copy another verified texture pack.
 let bytes;
 try{bytes=await packs.slice(variant,signal);}catch(error){finished();throw error;}
 // KTX2Loader transfers its input buffer. Keep a retry copy only for a
 // universal Basis texture whose advertised capped base could need RGBA32.
 let width=variant.width,height=variant.height;
 while(Number.isFinite(limit)&&Math.max(width,height)>limit&&(width>1||height>1)){width=Math.max(1,Math.floor(width/2));height=Math.max(1,Math.floor(height/2));}
 const retry=(!blockDimension(width)||!blockDimension(height))&&bytes.byteLength>=48&&new DataView(bytes).getUint32(12,true)===0?bytes.slice(0):null;
 // Aborting settles the caller before KTX2's worker finishes. Its callback
 // still owns the loader until parseKtxTexture reports actual completion.
 let texture=await parseKtxTexture(loader,bytes,signal,finished);
 if(!needsExactMipRgba(texture,limit))return texture;
 const selected=texture.mipmaps[mipIndex(texture.mipmaps,limit)],expected=[selected.width,selected.height];texture.dispose();texture=null;
 if(!retry)throw Error('Invalid compressed base mip requires universal KTX2 source');
 // Share one workerLimit:1 RGBA32 loader per load invocation, disposed once
 // the load and all in-flight RGBA32 parses settle.
 const pool=rgbaPool||createRgbaLoaderPool(renderer);
 const rgbaLoader=pool.acquire(loader);
 texture=await parseKtxTexture(rgbaLoader,retry,signal,()=>{pool.complete();if(!rgbaPool)pool.release();});
 const actual=texture.mipmaps?.[mipIndex(texture.mipmaps,limit)];
 if(texture.format!==THREE.RGBAFormat||!actual||actual.width!==expected[0]||actual.height!==expected[1]){texture.dispose();throw Error('RGBA32 transcode changed selected mip');}
 exactMipRgba.add(texture);return texture;
}
/** Same bound as the PNG path's resize: start the chain at the first level within the cap. */
export function capMipLevels(texture,limit){
 const mips=texture.mipmaps;if(!Number.isFinite(limit)||!mips?.length)return;
 const drop=mipIndex(mips,limit);
 if(!drop)return;
 texture.mipmaps=mips.slice(drop);texture.image={width:texture.mipmaps[0].width,height:texture.mipmaps[0].height};
 // The transcoder still returned every level. Release discarded buffers now,
 // before the next decode, unless an upload still needs a view of that buffer.
 for(let i=0;i<drop;i++){
  const buffer=mips[i].data?.buffer;
  if(buffer?.byteLength&&!texture.mipmaps.some(m=>m.data?.buffer===buffer))buffer.transfer?.(0);
 }
}
export async function loadNativeTextures(id,data,renderer,quality,signal,textureLimit,previousTextures=null){
 const trackRenderer=renderer&&typeof renderer==='object';
 if(trackRenderer)ACTIVE_TEXTURE_LOADS.set(renderer,(ACTIVE_TEXTURE_LOADS.get(renderer)||0)+1);
 let loadSucceeded=false;
 try{
 const cap=textureLimit && typeof textureLimit==='object' ? textureLimit.maxDimension : textureLimit;
 const roleCaps=textureLimit && typeof textureLimit==='object' ? textureLimit.perRole : null;
 const fallback=textureLimit && typeof textureLimit==='object' ? textureLimit.fallback||null : null;
 const jobs=new Map(),textures=new Map(),limit=Math.min(cap||Infinity,quality==='low'?512:quality==='high'?4096:1024);
 textures._nativeBorrowed=new Set();
 textures._releaseWorkers=releaseNativeTextureWorkers.bind(null,renderer);
 // A source export can contain hundreds of textures for inactive/unrendered objects.
 // nativeDisplay skips those objects; decoding their maps on a touch GPU cannot improve the image.
 // Keep old callers without an object registry compatible.
 const active=Array.isArray(data.manifest.objects)?new Set():null;
 if(active)for(const object of data.manifest.objects)if(object?.active)active.add(object.material);
 const materials=[],materialNames=new WeakMap();
 for(const name of Object.keys(data.manifest.materials))if(!active||active.has(name)){const m=data.manifest.materials[name];materialNames.set(m,name);materials.push(m);}
 for(const src of materials){
  const roles={albedo:src.albedo,opacity:src.maps?.opacity};
  if(quality==='high')Object.assign(roles,{normal:src.maps?.normal,roughness:src.maps?.roughness,emissive:src.maps?.emissive});
  for(const [role,file] of Object.entries(roles))if(file){
   // A file may serve more than one material role. Retain its existing
   // last-role decode precedence, but never downsize a shared colour map
   // merely because another material uses it as roughness/normal data.
   const requestedCap=Math.min(limit,roleCaps?.[role]||Infinity);
   jobs.set(file,{role,encoding:src.normalEncoding,roleLimit:Math.max(jobs.get(file)?.roleLimit||0,requestedCap)});
  }
 }
 // Index each material once, including unrequested roles that share a selected
 // file. Keep the job's original last-role precedence and material order.
 const hasPrebuiltInference=!!(data.manifest.prebuiltMaterialAlpha||data.manifest.prebuiltOpacityChannels);
 if(data.manifest.sourceMode==='browser-direct'||hasPrebuiltInference)for(let ordinal=0;ordinal<materials.length;ordinal++){
  const m=materials[ordinal],albedo=jobs.get(m.albedo);
  if(albedo){(albedo.materials||(albedo.materials=[])).push(m);albedo._materialOrdinal=ordinal;}
  for(const key of Object.keys(m.maps||{})){
   const job=jobs.get(m.maps[key]);if(!job)continue;
   if(job._materialOrdinal!==ordinal){(job.materials||(job.materials=[])).push(m);job._materialOrdinal=ordinal;}
  }
 }
 // Only the authenticated browser source inventory can identify byte aliases.
 // Role, cap and declared normal encoding retain independent decode semantics.
 const rows=[],identical=new Map();
 for(const [file,job] of jobs){
  delete job._materialOrdinal;
  job.aliases=[file];
  const pin=data.integrity?.[file];
  const key=data.manifest.sourceMode==='browser-direct'&&!pin?.sha256&&/^[a-f0-9]{40}$/.test(pin?.gitSha1)&&Number.isSafeInteger(pin.bytes)&&pin.bytes>=0
   ?JSON.stringify([pin.gitSha1,pin.bytes,job.role,job.roleLimit,job.encoding??null]):null;
  const shared=key&&identical.get(key);
  if(shared){shared.aliases.push(file);for(const m of job.materials||[])if(!shared.materials.includes(m))shared.materials.push(m);}
  else{rows.push([file,job]);if(key)identical.set(key,job);}
 }
 let failure=null;
 // A fatal PNG/verification error cancels sibling downloads without aborting
 // the caller's controller. Recoverable KTX2 errors still fall back to PNG.
 const parentSignal=signal,controller=new AbortController();
 const abort=()=>controller.abort(parentSignal?.reason);
 if(parentSignal?.aborted)abort();else parentSignal?.addEventListener?.('abort',abort,{once:true});
 signal=controller.signal;
 // Only this still-unpublished batch owns these textures. Another job's
 // native decoder may not settle promptly after abort; do not pin already
 // uploaded siblings until that callback. Borrowed live maps stay owned
 // by the current display. Completed loads remove this listener.
 const retireUnpublishedTextures=()=>{
  for(const t of new Set(textures.values()))if(!textures._nativeBorrowed.has(t)){
   if(!TEXTURE_INPUTS.get(t)?.closedAfterUpload)try{t.image?.close?.();}catch{}
   try{t.dispose();}catch{}
  }
  textures.clear();
  textures._nativeBorrowed.clear();
 };
 signal.addEventListener('abort',retireUnpublishedTextures,{once:true});
 const checkAbort=()=>{if(failure)throw failure;if(signal.aborted)throw new DOMException('Aborted','AbortError');};
 let next=0;const packs=prebuiltPacks(data,rows),rgbaPool=createRgbaLoaderPool(renderer);
 const worker=async()=>{try{while(next<rows.length){
  checkAbort();
  const [file,rowJob]=rows[next++],{role}=rowJob;let job=rowJob;
  const borrowed=previousTextures?.get(file);
  if(canBorrowTexture(borrowed,data,file,job,renderer)){textures._nativeBorrowed.add(borrowed);for(const alias of job.aliases)textures.set(alias,borrowed);continue;}
  let {encoding}=job;
  const variant=data.manifest.prebuiltTextures?.[file]?.[role];
  if(variant){
   // Prebuilt KTX2 (UASTC): pixel inference already applied to the manifest
   // at build time; the GPU receives a compressed format.
   let texture;
   try{
    texture=await prebuiltCompressedTexture(variant,packs,renderer,signal,job.roleLimit,rgbaPool);checkAbort();
    // Without a compressed target KTX2Loader still returns a CompressedTexture,
    // holding RGBA32 data in RGBAFormat; the relaxed touch budget only holds
    // for a GPU-compressed format.
    if(fallback&&(!texture.isCompressedTexture||texture.format===THREE.RGBAFormat)&&!exactMipRgba.has(texture))throw Error('KTX2 transcoded uncompressed');
    capMipLevels(texture,job.roleLimit);
    if(data.manifest.prebuiltMaterialAlpha&&job.materials){
     for(const m of job.materials)if(job.aliases.includes(m.albedo)){
      const name=materialNames.get(m);
      if(name&&Object.hasOwn(data.manifest.prebuiltMaterialAlpha,name)){
       const alpha=data.manifest.prebuiltMaterialAlpha[name];
       if(typeof alpha==='boolean')m.hasAlpha=alpha;
      }
     }
    }
    if(data.manifest.prebuiltOpacityChannels&&job.materials){
     for(const m of job.materials)if(job.aliases.includes(m.maps?.opacity)){
      const name=materialNames.get(m);
      if(name&&Object.hasOwn(data.manifest.prebuiltOpacityChannels,name)){
       const ch=data.manifest.prebuiltOpacityChannels[name];
       if(ch==='r'||ch==='g')(m.channels||(m.channels={})).opacity=ch;
      }
     }
    }
    texture.colorSpace=['albedo','emissive'].includes(role)?THREE.SRGBColorSpace:THREE.NoColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());texture.needsUpdate=true;rememberTextureInput(texture,data,file,job,renderer);texture.onUpdate=t=>{t.onUpdate=null;t._iwUploadPending=false;const input=TEXTURE_INPUTS.get(t);if(input)input.closedAfterUpload=true;freeMips(t.mipmaps);if(Array.isArray(t.mipmaps))for(const m of t.mipmaps)if(m)m.data=null;};
    // Keep the exact mip chain until Three's first upload. Don't defer RGBA
    // fallbacks: they can retain a much larger decoded CPU image.
    checkAbort();
    if(textureLimit?.deferCompressedUpload&&texture.isCompressedTexture&&texture.format!==THREE.RGBAFormat)texture._iwUploadPending=true;
    else initTextureSafely(renderer,texture);
    checkAbort();
    for(const alias of job.aliases)textures.set(alias,texture);
    texture=null;
    continue;
   }catch(error){
    // Abort and earlier failures still stop the pipeline; otherwise use the pinned PNG.
    if(error?.name==='AbortError'||signal?.aborted||failure)throw error;
    console.warn('[native] prebuilt texture unavailable, decoding source PNG: '+variant.pack+'@'+variant.offset+' '+error.message);
   }finally{texture?.dispose();}
  }
  // Every PNG decode, including images a partial prebuilt table does not
  // cover, keeps the uncompressed budget this load was relieved from.
  if(fallback){
   const allowed=fallback.quality==='high'||['albedo','opacity'].includes(role);
   if(!allowed)continue;
   const roleLimit=Math.min(job.roleLimit,fallback.maxDimension||Infinity,fallback.perRole?.[role]||Infinity,fallback.quality==='low'?512:fallback.quality==='high'?4096:1024);
   if(roleLimit!==job.roleLimit)job={...job,roleLimit};
  }
  const buffer=await verified(id,file,data.integrity,signal);checkAbort();const blob=new Blob([buffer],{type:'image/png'});
  let bitmap,texture,canvas,ctx,transferred=false;
  try{
  bitmap=await createImageBitmap(blob,{imageOrientation:'flipY'});checkAbort();const ratio=Math.min(1,job.roleLimit/Math.max(bitmap.width,bitmap.height));
  if(ratio<1){const original=bitmap;bitmap=null;try{bitmap=await createImageBitmap(original,{resizeWidth:Math.max(1,Math.round(original.width*ratio)),resizeHeight:Math.max(1,Math.round(original.height*ratio)),resizeQuality:'high'});}finally{original.close();}checkAbort();}
   const pin=data.integrity?.[file],identity=pin?.sha256||pin?.gitSha1;
   const inferenceKey=data.manifest.sourceMode==='browser-direct'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(identity||'')&&Number.isSafeInteger(pin?.bytes)&&pin.bytes>=0
    ?JSON.stringify(['canvas-rgba-v1',identity,pin.bytes,role,job.roleLimit,bitmap.width,bitmap.height]):null;
   const remembered=inferenceKey&&CHANNEL_INFERENCE.get(inferenceKey);let inference,pixels;
   const pixelContext=()=>{if(!ctx){canvas=new OffscreenCanvas(bitmap.width,bitmap.height);ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);}return ctx;};
   // Keep the identical full canvas/drawImage and its colour conversion. Only
   // the JS readback is bounded: rows retain the original accumulation order.
   const scanPixels=visit=>{const context=pixelContext();for(let y=0;y<bitmap.height;y+=64){const p=context.getImageData(0,y,bitmap.width,Math.min(64,bitmap.height-y)).data;if(visit(p)===false)break;}};
   // Mutating normal reconstruction still needs one full owned destination.
   const readPixels=()=>{if(!pixels)pixels=pixelContext().getImageData(0,0,bitmap.width,bitmap.height).data;return pixels;};
  if(data.manifest.sourceMode==='browser-direct'){
   const matched=job.materials;
   if(role==='albedo'){
    let alpha=remembered?remembered.alpha:false;const pngType=new Uint8Array(buffer)[25];if(!remembered&&(pngType===6||pngType===4))scanPixels(p=>{for(let i=3;i<p.length;i+=4)if(p[i]<250){alpha=true;return false;}});
    inference={alpha};
    for(const m of matched)if(job.aliases.includes(m.albedo))m.hasAlpha=alpha;
   }
   // Each role only consults a subset of channels. Preserve the original
   // accumulation order and exact channel threshold tests.
   if(role==='normal'){
    const count=bitmap.width*bitmap.height;let mean2=0,unorm=0,signed=0;
    if(!remembered)scanPixels(p=>{for(let i=0;i<p.length;i+=4){
     mean2+=p[i+2];
     // All remaining blue samples are non-negative. Once this sum reaches
     // the full image's pixel count, RGB is certain; no further readback or
     // RG-encoding scores can change the original mean-blue threshold.
     if(mean2>=count)return false;
     const x=p[i]/127.5-1,y=p[i+1]/127.5-1;
     const sx=(p[i]>127?p[i]-256:p[i])/127,sy=(p[i+1]>127?p[i+1]-256:p[i+1])/127;
     unorm+=x*x+y*y>1.02;signed+=sx*sx+sy*sy>1.02;
    }});
    encoding=remembered?remembered.encoding:mean2/count<1?(signed/count+.1<unorm/count?'signed-byte-rg':'unorm-rg'):'rgb';inference={encoding};
    for(const m of matched)m.normalEncoding=encoding;
   }else if(role==='roughness'||role==='opacity'){
    const count=bitmap.width*bitmap.height;let mean0=0,mean1=0,lo0=255,hi0=0;
    if(!remembered)scanPixels(p=>{for(let i=0;i<p.length;i+=4){const r=p[i];mean0+=r;mean1+=p[i+1];if(r<lo0)lo0=r;if(r>hi0)hi0=r;}});
    const ch=remembered?remembered.channel:mean1/count<1&&(mean0/count>2||hi0-lo0>4)?'r':'g';inference={channel:ch};
    for(const m of matched)m.channels[role]=ch;
   }
  }
  if(role==='normal'&&['rg-reconstruct-z','unorm-rg','signed-byte-rg'].includes(encoding)){
   const pixels=readPixels();
   // Interior normals never need radial clamping. Use a conservative squared
   // bound below .95*.95, keeping Math.hypot and its rounding at the boundary.
   for(let i=0;i<pixels.length;i+=4){let x=encoding==='signed-byte-rg'?Math.max(-1,(pixels[i]>127?pixels[i]-256:pixels[i])/127):pixels[i]/127.5-1,y=encoding==='signed-byte-rg'?Math.max(-1,(pixels[i+1]>127?pixels[i+1]-256:pixels[i+1])/127):pixels[i+1]/127.5-1;if(x*x+y*y>.9){const len=Math.hypot(x,y);if(len>.95){x*=.95/len;y*=.95/len;}}pixels[i]=Math.round((x*.5+.5)*255);pixels[i+1]=Math.round((y*.5+.5)*255);pixels[i+2]=Math.round((Math.sqrt(Math.max(0,1-x*x-y*y))*.5+.5)*255);pixels[i+3]=255;}
   texture=new THREE.DataTexture(pixels,bitmap.width,bitmap.height);texture.generateMipmaps=true;texture.minFilter=THREE.LinearMipmapLinearFilter;texture.onUpdate=t=>{t.onUpdate=null;t.image.data=null;};bitmap.close();bitmap=null;
  }else{
   texture=new THREE.Texture(bitmap);
   // The GPU copy is all rendering needs. Retaining the decoded bitmap doubles
   // texture memory on unified-memory devices (iPad Safari context loss).
   // Profile changes may retain the same GPU handle, but never re-upload this
   // closed source. canBorrowTexture checks the owning renderer/version.
   texture.onUpdate=t=>{t.onUpdate=null;const input=TEXTURE_INPUTS.get(t);if(input)input.closedAfterUpload=true;t.image?.close?.();};
  }
  texture.colorSpace=['albedo','emissive'].includes(role)?THREE.SRGBColorSpace:THREE.NoColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());texture.needsUpdate=true;rememberTextureInput(texture,data,file,job,renderer);checkAbort();initTextureSafely(renderer,texture);checkAbort();for(const alias of job.aliases)textures.set(alias,texture);transferred=true;
  if(inferenceKey&&inference){CHANNEL_INFERENCE.delete(inferenceKey);CHANNEL_INFERENCE.set(inferenceKey,Object.freeze(inference));while(CHANNEL_INFERENCE.size>CHANNEL_INFERENCE_LIMIT)CHANNEL_INFERENCE.delete(CHANNEL_INFERENCE.keys().next().value);}
  }finally{if(canvas){canvas.width=canvas.height=0;canvas=null;ctx=null;}if(!transferred){if(!TEXTURE_INPUTS.get(texture)?.closedAfterUpload)bitmap?.close();texture?.dispose();}}
 }}catch(error){if(!failure){failure=error;controller.abort(error);}throw error;}};
 // Bound concurrent full-resolution decode/upload peaks; the same images and filters are used.
  let results;try{results=await Promise.allSettled(Array.from({length:Math.min(rows.length,textureLimit?2:quality==='high'?2:3)},worker));}finally{packs.release();rgbaPool.release();parentSignal?.removeEventListener?.('abort',abort);signal.removeEventListener('abort',retireUnpublishedTextures);}const failed=results.find(r=>r.status==='rejected');
 if(failed||signal?.aborted){retireUnpublishedTextures();throw failure||failed?.reason||new DOMException('Aborted','AbortError');}
 // The compressed touch profile carries a PNG fallback budget. Its Basis
 // workers otherwise keep their WebAssembly heaps alive throughout battle on
 // iPad. Transferred mip buffers belong to the textures, so an idle decoder
 // can be retired without changing pixels or disturbing another live parse.
 textures._idleWorkersReleased=!!(fallback&&releaseNativeTextureWorkers(renderer,true));
 loadSucceeded=true;
 return textures;
 }finally{
  let remaining=0;
  if(trackRenderer){
   remaining=Math.max(0,(ACTIVE_TEXTURE_LOADS.get(renderer)||1)-1);
   if(remaining===0)ACTIVE_TEXTURE_LOADS.delete(renderer);else ACTIVE_TEXTURE_LOADS.set(renderer,remaining);
  }
  if(!loadSucceeded&&remaining===0)releaseNativeTextureWorkers(renderer,false);
 }
}
