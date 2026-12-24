// Cooperatively consume the same ordered generators used by synchronous
// callers. No renderer/global-world state is held across a yield.
export function consumeNativeWork(steps){
 try{for(let next=steps.next();;next=steps.next())if(next.done)return next.value;}
 finally{steps.return();}
}
function nextTask(signal){
 return new Promise((resolve,reject)=>{
  let handle,ended=false;const frame=typeof requestAnimationFrame==='function';
  const finish=error=>{if(ended)return;ended=true;signal?.removeEventListener('abort',abort);if(error){if(frame)cancelAnimationFrame(handle);else clearTimeout(handle);reject(error);}else resolve();};
  const abort=()=>finish(new DOMException('Aborted','AbortError'));
  if(signal?.aborted){abort();return;}
  signal?.addEventListener('abort',abort,{once:true});
  handle=frame?requestAnimationFrame(()=>finish()):setTimeout(()=>finish(),0);
 });
}
export async function consumeNativeWorkAsync(steps,{signal,current=()=>true,budgetMilliseconds=4,now=()=>performance.now(),yieldTask=()=>nextTask(signal)}={}){
 const budget=Number.isFinite(budgetMilliseconds)&&budgetMilliseconds>0?budgetMilliseconds:4;
 const check=()=>{if(signal?.aborted||!current())throw new DOMException('Aborted','AbortError');};
 let started=now();
 try{
  while(true){
   check();const next=steps.next();if(next.done)return next.value;
   if(now()-started>=budget){await yieldTask();check();started=now();}
  }
 }finally{steps.return();}
}

// Native floor poses move raster depth only. Keep source-world paint samples
// exact, without allocating three floats for every vertex on ordinary stages.
export const NATIVE_INK_POSE_MAX=32767;
export function nativeInkPoseKey(x,y,z,px,py,pz){
 const dx=Math.fround(px-x),dy=Math.fround(py-y),dz=Math.fround(pz-z);
 if(dx===0&&dy===0&&dz===0)return null;
 const absolute=Math.fround(px-dx)!==Math.fround(x)||Math.fround(py-dy)!==Math.fround(y)||Math.fround(pz-dz)!==Math.fround(z);
 return absolute?[Math.fround(x),Math.fround(y),Math.fround(z),1]:[dx,dy,dz,0];
}
export function makeNativeInkPose(THREE,entries){
 if(entries.size>NATIVE_INK_POSE_MAX)return {dense:true};
 const width=Math.min(256,entries.size+1),height=Math.ceil((entries.size+1)/width);
 const pixels=new Float32Array(width*height*4);
 for(const [key,id] of entries)pixels.set(key.split(',').map(Number),id*4);
 const texture=new THREE.DataTexture(pixels,width,height,THREE.RGBAFormat,THREE.FloatType);
 texture.magFilter=texture.minFilter=THREE.NearestFilter;texture.generateMipmaps=false;texture.needsUpdate=true;
 return {entries,texture,wide:entries.size>127,uniforms:{uNativeInkPose:{value:texture},
  uNativeInkPoseSize:{value:new THREE.Vector2(width,height)}}};
}
export const NATIVE_INK_POSE_GLSL=`
uniform highp sampler2D uNativeInkPose;
uniform vec2 uNativeInkPoseSize;
vec3 iwNativeInkLogical(vec3 raster,float code){
 float idx=floor(code*0.5);
 if(idx<0.5)return raster;
 vec2 cell=vec2(mod(idx,uNativeInkPoseSize.x),floor(idx/uNativeInkPoseSize.x));
 vec4 src=texture2D(uNativeInkPose,(cell+0.5)/uNativeInkPoseSize);
 return src.w>0.5?src.xyz:raster-src.xyz;
}
`;
