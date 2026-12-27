// Load a prebuilt native stage (native-prebuilt/<id>/stage.json) produced by
// tools/prebuild-native.mjs: the same browser-direct conversion, verified
// chunk by chunk. Returns the object source-worker.mjs would post.
import {nativeStageBuild} from './build-config.mjs';
import {PREBUILT_SCHEMA, unpackFacesAsync} from './prebuilt-format.mjs';
import {rememberTurfPack, validTurfPack} from './turf-precompute.mjs';

const TYPES = {Float32Array, Float64Array, Uint32Array, Int32Array, Uint8Array};
const hex = b => Array.from(new Uint8Array(b), v => v.toString(16).padStart(2, '0')).join('');
const FACE_ARRAYS = ['faceF64', 'faceI32', 'faceTriangleOffsets', 'faceTriangles'];
const throwIfAborted = signal => { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); };

export function prebuiltEntry(id) {
  return nativeStageBuild?.prebuilt?.stages?.[id] || null;
}
export function prebuiltURL(file) {
  return new URL(nativeStageBuild.prebuilt.baseURL + file, globalThis.document?.baseURI || globalThis.location?.href).href;
}
/** Free a fetchVerified() result its only reader is done with, without waiting for the collector. */
export function releaseVerified(bytes) { if (bytes.byteLength) bytes.transfer?.(0); }
export async function fetchVerified(file, expected, signal) {
  throwIfAborted(signal);
  const response = await fetch(prebuiltURL(file), {signal});
  if (!response.ok) throw Error('Prebuilt asset ' + response.status + ': ' + file);
  const bytes = await response.arrayBuffer();
  throwIfAborted(signal);
  if (bytes.byteLength !== expected.bytes) throw Error('Prebuilt integrity mismatch: ' + file);
  const digest = hex(await crypto.subtle.digest('SHA-256', bytes));
  throwIfAborted(signal);
  if (digest !== expected.sha256)
    throw Error('Prebuilt integrity mismatch: ' + file);
  return bytes;
}

// Stream into an unpublished final-array range, then authenticate that range.
// A failed length/hash never exposes partially trusted data to a stage owner.
async function verifiedStreamInto(stream, file, expected, signal, target) {
 const reader=stream?.getReader?.();
 if(!reader)throw Error('Missing prebuilt asset body: '+file);
 let offset=0;
 try{
  while(true){
   throwIfAborted(signal);
   const {done,value}=await reader.read();if(done)break;
   if(offset+value.byteLength>target.byteLength)throw Error('Prebuilt integrity mismatch: '+file);
   target.set(value,offset);offset+=value.byteLength;
  }
  if(offset!==target.byteLength)throw Error('Prebuilt integrity mismatch: '+file);
 }catch(error){await reader.cancel().catch(()=>{});throw error;}finally{reader.releaseLock();}
 throwIfAborted(signal);
 const digest=hex(await crypto.subtle.digest('SHA-256',target));
 throwIfAborted(signal);
 if(digest!==expected.sha256)throw Error('Prebuilt integrity mismatch: '+file);
}

export async function fetchVerifiedInto(file,expected,signal,target){
 throwIfAborted(signal);
 if(target.byteLength!==expected.bytes)throw Error('Prebuilt target size mismatch');
 const compressed=nativeStageBuild?.prebuilt?.deflateArrays===true;
 const response=await fetch(prebuiltURL(compressed ? file+'.deflate' : file),{signal});
 if(!response.ok)throw Error('Prebuilt asset '+response.status+': '+file);
 const stream=compressed ? response.body.pipeThrough(new DecompressionStream('deflate')) : response.body;
 if(stream?.getReader)return verifiedStreamInto(stream,file,expected,signal,target);
 // Some local fixtures emulate Response with an arrayBuffer only.
 const bytes=await response.arrayBuffer();
 if(bytes.byteLength!==target.byteLength)throw Error('Prebuilt integrity mismatch: '+file);
 target.set(new Uint8Array(bytes));
 throwIfAborted(signal);
 const digest=hex(await crypto.subtle.digest('SHA-256',target));
 throwIfAborted(signal);
 if(digest!==expected.sha256)throw Error('Prebuilt integrity mismatch: '+file);
}

async function loadTurfPack(id, entry, signal) {
 const spec=entry.turf;
 // The parent record is already authenticated. Stage and rule identities
 // are admitted by the build, not asserted by a response from the network.
 if(!validTurfPack(spec)||spec.stageSha256!==entry.stageSha256||typeof DecompressionStream!=='function')return null;
 const controller=new AbortController(),abort=()=>controller.abort(signal?.reason),wait=2000;
 if(signal?.aborted)abort();else signal?.addEventListener?.('abort',abort,{once:true});
 const timer=setTimeout(()=>controller.abort(),wait);
 try{
  throwIfAborted(controller.signal);
  const file=id+'/turf-'+spec.assetSha256+'.bin';
  const response=await fetch(prebuiltURL(file),{signal:controller.signal});
  if(!response.ok)return null;
  const compressed=new Uint8Array(spec.assetBytes);
  await verifiedStreamInto(response.body,file,{sha256:spec.assetSha256},controller.signal,compressed);
  const packed=new Uint8Array(spec.bytes);
  await verifiedStreamInto(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate')),
    file,spec,controller.signal,packed);
  return {spec,packed};
 }catch{return null;}finally{clearTimeout(timer);signal?.removeEventListener?.('abort',abort);}
}

async function loadArray(id, spec, signal) {
  const Type = Object.hasOwn(TYPES,spec.type)?TYPES[spec.type]:null;
  if (!Type) throw Error('Unknown prebuilt array type: ' + spec.type);
  const total = spec.chunks.reduce((n, c) => n + c.bytes, 0);
  if (total !== spec.length * Type.BYTES_PER_ELEMENT) throw Error('Prebuilt array size mismatch');
  const buffer = new ArrayBuffer(total);
  let offset = 0;
  // Sequential chunks bound the peak to one chunk plus the final array.
  for (const chunk of spec.chunks) {
    await fetchVerifiedInto(id + '/' + chunk.file,chunk,signal,new Uint8Array(buffer,offset,chunk.bytes));
    offset += chunk.bytes;
  }
  return new Type(buffer);
}

export async function loadPrebuiltSource(id, signal, {displayOnly = false} = {}) {
  const entry = prebuiltEntry(id);
  if (!entry) throw Error('No prebuilt stage: ' + id);
  const progress = phase => globalThis.dispatchEvent?.(new CustomEvent('inkwave:native-source-progress', {detail: {id, phase}}));
  progress('download');
  const record = JSON.parse(new TextDecoder().decode(await fetchVerified(id + '/stage.json', {bytes: entry.bytes, sha256: entry.stageSha256}, signal)));
  if (record.schema !== PREBUILT_SCHEMA || record.id !== id) throw Error('Unsupported prebuilt stage: ' + id);
  const data = {...record.extra, manifest: record.manifest};
  const stageSha256=entry.stageSha256;
  const sourceStageSha256=entry.placedGeometry&&/^[0-9a-f]{64}$/.test(entry.sourceStageSha256||'')
    ?entry.sourceStageSha256:stageSha256;
  // A quality change rebuilds only the display. Keep the record and each
  // requested chunk authenticated, without fetching live collision/paint again.
  if (displayOnly && (record.arrays?.vertices?.type !== 'Float32Array' || record.arrays?.indices?.type !== 'Uint32Array'))
    throw Error('Prebuilt display arrays incomplete: ' + id);
  const turfControl=new AbortController(),abortTurf=()=>turfControl.abort(signal?.reason);
  if(signal?.aborted)abortTurf();else signal?.addEventListener?.('abort',abortTurf,{once:true});
  let turf=null;
  // The optional optimization never extends the authoritative geometry wait.
  // A slow/invalid optional response simply uses the original classifier.
  if(!displayOnly&&entry.turf)void loadTurfPack(id,entry,turfControl.signal).then(pack=>{turf=pack;});
  try{
   const entries=displayOnly ? ['vertices','indices'].map(name=>[name,record.arrays[name]]) : Object.entries(record.arrays),smallBudget=8*1024*1024;
   const peakChunk=spec=>spec.chunks.reduce((max,chunk)=>Math.max(max,chunk.bytes),0);
   for(let at=0;at<entries.length;){
     const wave=[entries[at++]];let bytes=peakChunk(wave[0][1]);
     if(at<entries.length&&bytes+peakChunk(entries[at][1])<=smallBudget)wave.push(entries[at++]);
     const controller=new AbortController(),abort=()=>controller.abort(signal?.reason);
     if(signal?.aborted)abort();else signal?.addEventListener?.('abort',abort,{once:true});
     let firstError;
     try{
       const results=await Promise.allSettled(wave.map(async([,spec])=>{
         try{return await loadArray(id,spec,controller.signal);}catch(error){firstError??=error;controller.abort(error);throw error;}
       }));
       const failed=results.find(row=>row.status==='rejected');if(failed)throw firstError||failed.reason;
       for(let i=0;i<wave.length;i++)data[wave[i][0]]=results[i].value;
     }finally{signal?.removeEventListener?.('abort',abort);}
   }
   throwIfAborted(signal);
   if (displayOnly) {
     data.sourceMetrics = {cached: false, prebuilt: true, recipe: record.sourceRecipe, stageSha256, sourceStageSha256, displayOnly: true};
     progress('ready');
     return data;
   }
   if (data.faceF64) {
     data.manifest.faces = await unpackFacesAsync(data.faceF64, data.faceI32, data.faceTriangleOffsets, data.faceTriangles,{signal});
     // The faces keep views of faceTriangles; the other columns are copied out.
     for (const name of FACE_ARRAYS.slice(0, 3)) data[name].buffer.transfer?.(0);
     for (const name of FACE_ARRAYS) delete data[name];
   }
   if (data.manifest.faces?.length !== data.manifest.prebuiltFaces) throw Error('Prebuilt paint faces incomplete: ' + id);
   throwIfAborted(signal);
   if(turf)rememberTurfPack(data,turf.spec,turf.packed);
   data.sourceMetrics = {cached: false, prebuilt: true, recipe: record.sourceRecipe, stageSha256, sourceStageSha256};
   if(entry.visualDetailIslands?.sourceStageSha256===sourceStageSha256)
     data.sourceMetrics.visualDetailIslands=entry.visualDetailIslands;
   progress('ready');
   return data;
  }finally{abortTurf();signal?.removeEventListener?.('abort',abortTurf);}
}

/** Texture-only table for a browser-converted stage (colour packs only). */
export async function attachPrebuiltTextures(id, data, signal) {
  const entry = nativeStageBuild?.prebuilt?.textures?.[id];
  if (!entry) return false;
  const bytes = await fetchVerified(entry.file, entry, signal);
  const record = JSON.parse(new TextDecoder().decode(bytes));
  if (record.schema !== 1 || record.id !== id || !record.prebuiltTextures || !Array.isArray(record.prebuiltTexturePacks))
    throw Error('Unsupported prebuilt texture table: ' + id);
  if (data.manifest.sourceSha256 && record.sourceSha256 && data.manifest.sourceSha256 !== record.sourceSha256)
    throw Error('Prebuilt texture source mismatch: ' + id);
  throwIfAborted(signal);
  data.manifest.prebuiltTextures = record.prebuiltTextures;
  data.manifest.prebuiltTexturePacks = record.prebuiltTexturePacks;
  data.manifest.prebuiltTexturesOnly = true;
  if (record.materialAlpha && typeof record.materialAlpha === 'object') {
    data.manifest.prebuiltMaterialAlpha = record.materialAlpha;
  }
  if (record.opacityChannels && typeof record.opacityChannels === 'object') {
    data.manifest.prebuiltOpacityChannels = record.opacityChannels;
  }
  return true;
}
