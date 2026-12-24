import {SOURCE_RECIPE,SOURCE_STAGES,sourceURL,sourceObjectBytes} from './source-catalog.mjs';
import {convertSource} from './source-convert.mjs';
import {sourceBytes,sourceTree,readDerived,beginDerivedWrite} from './source-cache.mjs';
const buffers=['vertices','indices','triangles','normals','flags','objectIds','nodes','order','triangleFace','mask'];
// Keep the complete object ordinal table used by collision objectIds. Only
// inactive, never-rendered position/index payloads are omitted from transport.
function compactInactiveDisplay(data){
 const objects=data.manifest?.objects;
 if(!Array.isArray(objects)||!objects.some(o=>!o.active&&o.vc>0)||data.manifest.placementReceipt)return data;
 let vertices=0,indices=0;for(const o of objects)if(o.active){vertices+=o.vc;indices+=o.ic;}
 const packedVertices=new Float32Array(vertices*8),packedIndices=new Uint32Array(indices);let vo=0,io=0;
 const packedObjects=objects.map(o=>{
  const result={...o,vo,io,vc:o.active?o.vc:0,ic:o.active?o.ic:0};
  if(o.active){packedVertices.set(data.vertices.subarray(o.vo*8,(o.vo+o.vc)*8),vo*8);packedIndices.set(data.indices.subarray(o.io,o.io+o.ic),io);vo+=o.vc;io+=o.ic;}
  return result;
 });
 data.vertices=packedVertices;data.indices=packedIndices;
 data.manifest={...data.manifest,sourceGeometry:data.manifest.sourceGeometry||data.manifest.geometry,objects:packedObjects,geometry:{...data.manifest.geometry,vertices,triangles:indices/3}};
 return data;
}

// Use the final Float32 display positions, after compaction, with exactly the
// same arithmetic as Box3.getCenter/Vector3.distanceToSquared in the renderer.
function prepareDisplayTransport(data,verifiedCached=false){
 for(const o of data.manifest?.objects||[]){
  const b=o.bounds;
  if(!o.active||!Array.isArray(b)||b.length!==2||!b.every(row=>Array.isArray(row)&&row.length===3&&row.every(Number.isFinite))||b[0].some((x,i)=>x>b[1][i]))continue;
  const previous=o.boundingSphere;
  // Only seal-verified records written by this exact bounds recipe can skip
  // the scan. Older records and malformed metadata retain the original path.
  if(verifiedCached&&data.manifest.displayBoundsVersion===1&&previous&&
     Array.isArray(previous.center)&&previous.center.length===3&&previous.center.every(Number.isFinite)&&
     Number.isFinite(previous.radius)&&previous.radius>=0&&previous.center.every((x,i)=>x===(b[0][i]+b[1][i])*.5))continue;
  const center=b[0].map((x,i)=>(x+b[1][i])*.5);let radiusSq=0;
  for(let i=o.vo*8,end=(o.vo+o.vc)*8;i<end;i+=8){const x=center[0]-data.vertices[i],y=center[1]-data.vertices[i+1],z=center[2]-data.vertices[i+2];radiusSq=Math.max(radiusSq,x*x+y*y+z*z);}
  const radius=Math.sqrt(radiusSq);if(Number.isFinite(radius))o.boundingSphere={center,radius};
 }
 if(data.manifest)data.manifest.displayBoundsVersion=1;
 const faces=data.manifest?.faces;
 if(Array.isArray(faces)&&!data.faceTriangles){
  let count=0;for(const face of faces)count+=face.triangles?.length||0;
  const packed=new Uint32Array(count);let offset=0;
  for(const face of faces){const ids=face.triangles;if(!ids)continue;packed.set(ids,offset);face.triangles=packed.subarray(offset,offset+ids.length);offset+=ids.length;}
  data.faceTriangles=packed;
 }
 return data;
}

self.onmessage=async({data:{id,runtimeSha256,constrainedClient=false,verifiedInventory,_iwProbe}})=>{
 const debug=_iwProbe===1;
 const entry=debug?performance.now():null;let conversion,packing;
 try{
  const stage=SOURCE_STAGES.find(s=>s.id===id);if(!stage)throw Error('Unknown source stage');
  const key=SOURCE_RECIPE+'/'+runtimeSha256+'/'+stage.sourceSha256,start=performance.now();
  const ua=self.navigator?.userAgent||'';
  const gb=Number(self.navigator?.deviceMemory)||0,handheld=/Android|iPhone|iPad|iPod/i.test(ua);
  // iPadOS may present itself as Macintosh. WorkerNavigator may not even expose maxTouchPoints,
  // so trust the explicit device profile sent by the game before reading/writing derived blobs.
  const ipadDesktopUA=/Macintosh/i.test(ua)&&Number(self.navigator?.maxTouchPoints)>1;
  const constrained=constrainedClient===true||(gb>0&&gb<=4)||handheld||ipadDesktopUA;
  // Reading an older derived entry also structured-clones the entire stage.
  let data=constrained?null:await readDerived(key),cached=!!data,cacheWrite=null;
  if(!data){
   self.postMessage({progress:'download',id});
   const objectPin={sha256:stage.sourceSha256};
   // Authenticated LFS payload length; inventory blob sizes describe pointers.
   if(!constrained)objectPin.bytes=sourceObjectBytes(stage);
   // The authenticated tree can admit MTL while the larger OBJ is still in flight.
   // Observe both branches immediately and cancel sibling fetches on failure.
   const abort = typeof AbortController === 'function' ? new AbortController() : null;
   let obj, mtl, files;
   try {
    [obj,{mtl,files}]=await Promise.all([
     sourceBytes(id,sourceURL(stage,stage.internal+'.obj'),objectPin,abort?.signal,constrained?undefined:p=>self.postMessage({progress:'download',id,...p})),
     (verifiedInventory?.id===id&&verifiedInventory.runtimeSha256===runtimeSha256&&verifiedInventory.recipe===SOURCE_RECIPE&&verifiedInventory.tree===stage.tree&&verifiedInventory.inventory?.sha===stage.tree&&verifiedInventory.inventory.truncated===false&&Array.isArray(verifiedInventory.inventory.tree)
      ?Promise.resolve(verifiedInventory.inventory):sourceTree(id,stage.tree,abort?.signal).then(tree=>{self.postMessage({sourceInventory:{id,runtimeSha256,recipe:SOURCE_RECIPE,tree:stage.tree,inventory:tree}});return tree;})).then(async tree=>{
      const files={};for(const f of tree.tree)if(f.type==='blob'){
       if(typeof f.path!=='string'||f.path.startsWith('/')||f.path.includes('\\')||f.path.includes('\0')||f.path.split('/').some(p=>p==='..'||p==='.'||p===''))throw Error('Unsafe source path');
       if(!Number.isSafeInteger(f.size)||f.size<0||typeof f.sha!=='string'||!/^[a-f0-9]{40}$/.test(f.sha))throw Error('Invalid source file metadata');
       files[f.path]={bytes:f.size,gitSha1:f.sha};
      }
      const name=stage.internal+'.mtl';if(!files[name])throw Error('Missing pinned MTL');
      if(abort?.signal.aborted)throw abort.signal.reason;
      const mtl=await sourceBytes(id,sourceURL(stage,name),files[name],abort?.signal);
      return {mtl,files};
     }),
    ]);
   } catch(error) { abort?.abort(error); throw error; }
   self.postMessage({progress:'download',id,bytes:obj.byteLength,total:obj.byteLength});
   const convertStart=debug?performance.now():null;
   data=convertSource(stage,new Uint8Array(obj),new TextDecoder().decode(mtl),files,p=>self.postMessage({progress:p,id}),null,{compactBVHCenters:constrained,compactInactiveDisplay:true,packedPaintCharts:true});
   const packStart=debug?performance.now():null;
   if(debug)conversion=packStart-convertStart;
   data=prepareDisplayTransport(compactInactiveDisplay(data));
   if(debug)packing=performance.now()-packStart;
   // Derived IndexedDB writes clone every large typed array before the
   // renderer takes ownership. Avoid that competing peak on small devices.
   // CacheStorage still retains the authenticated downloaded source.
   if(!constrained)cacheWrite=await beginDerivedWrite(key,data);
  }
  data.sourceMetrics={cached,conversionMilliseconds:performance.now()-start,recipe:SOURCE_RECIPE};
  if(cached){
   const packStart=debug?performance.now():null;
   prepareDisplayTransport(data,true);
   if(debug)packing=performance.now()-packStart;
  }
  const transfers=buffers.map(k=>data[k].buffer);if(data.faceTriangles)transfers.push(data.faceTriangles.buffer);
  const reply={result:data,cachePending:!!cacheWrite};
  if(debug){reply._iwWorkerMs=performance.now()-entry;if(conversion!==undefined)reply._iwConvertMs=conversion;
   if(packing!==undefined)reply._iwPackMs=packing;reply._iwTransferBytes=transfers.reduce((bytes,b)=>bytes+b.byteLength,0);}
  self.postMessage(reply,transfers);
  if(cacheWrite){
   const cacheStart=debug?performance.now():null;
   await cacheWrite.completion;
   const receipt={cacheComplete:true};
   if(cacheStart!==null)receipt._iwWorkerMs=performance.now()-cacheStart;
   self.postMessage(receipt);
  }
 }catch(error){self.postMessage({error:error.message});}
};
