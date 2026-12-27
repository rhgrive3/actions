// Prebuilt native stage records (native-prebuilt/<id>/stage.json). Shared by
// the build tool, the site builder and the runtime loader.
export const PREBUILT_SCHEMA = 2;
// Cloudflare static assets accept at most 25 MiB per file.
export const PREBUILT_CHUNK_BYTES = 16 * 1024 * 1024;
// Paint-chart face columns (source-convert.mjs paintCharts push order).
export const FACE_KEYS = 'origin,u,v,n,su,sv,nu,nv,cu,cv,grid,object,triangles,bounds,area';
export const FACE_F64 = 23; // origin3 u3 v3 n3 su sv cu cv min3 max3 area
export const FACE_I32 = 4;  // nu nv grid object
function* unpackFaceSteps(f64, i32, offsets, ids) {
  const n = offsets.length - 1, faces = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = i * FACE_F64, b = i * FACE_I32, d = f64;
    faces[i] = {origin: [d[a], d[a + 1], d[a + 2]], u: [d[a + 3], d[a + 4], d[a + 5]], v: [d[a + 6], d[a + 7], d[a + 8]], n: [d[a + 9], d[a + 10], d[a + 11]],
      su: d[a + 12], sv: d[a + 13], nu: i32[b], nv: i32[b + 1], cu: d[a + 14], cv: d[a + 15], grid: i32[b + 2], object: i32[b + 3],
      triangles: ids.subarray(offsets[i], offsets[i + 1]),
      bounds: [[d[a + 16], d[a + 17], d[a + 18]], [d[a + 19], d[a + 20], d[a + 21]]], area: d[a + 22]};
    if((i&127)===127)yield;
  }
  return faces;
}

// The reverse for the match Worker's start packet: a clone of 30,000 rows of small
// arrays costs 24 MB on the page alone, the columns 6 MB that can be transferred.
// null when a row does not survive the columns exactly; the caller sends the rows.
export function packFaces(faces) {
  const n = faces.length, f64 = new Float64Array(n * FACE_F64), i32 = new Int32Array(n * FACE_I32), offsets = new Uint32Array(n + 1);
  let size = 0;
  for (let i = 0; i < n; i++) {
    if (!(faces[i].triangles instanceof Uint32Array)) return null;
    offsets[i + 1] = size += faces[i].triangles.length;
  }
  const ids = new Uint32Array(size);
  for (let i = 0; i < n; i++) {
    const f = faces[i], a = i * FACE_F64, b = i * FACE_I32, [lo, hi] = f.bounds;
    f.origin.toArray(f64, a); f.u.toArray(f64, a + 3); f.v.toArray(f64, a + 6); f.n.toArray(f64, a + 9);
    f64[a + 12] = f.su; f64[a + 13] = f.sv; f64[a + 14] = f.cu; f64[a + 15] = f.cv; f64[a + 22] = f.area;
    for (let k = 0; k < 3; k++) { f64[a + 16 + k] = lo[k]; f64[a + 19 + k] = hi[k]; }
    i32[b] = f.nu; i32[b + 1] = f.nv; i32[b + 2] = f.grid; i32[b + 3] = f.object;
    if (lo.length !== 3 || hi.length !== 3 || typeof f.su !== 'number' || typeof f.sv !== 'number' || typeof f.cu !== 'number' ||
        typeof f.cv !== 'number' || typeof f.area !== 'number' || !Object.is(i32[b], f.nu) || !Object.is(i32[b + 1], f.nv) ||
        !Object.is(i32[b + 2], f.grid) || !Object.is(i32[b + 3], f.object)) return null;
    ids.set(f.triangles, offsets[i]);
  }
  return [f64, i32, offsets, ids];
}
export function unpackFaces(f64,i32,offsets,ids){const steps=unpackFaceSteps(f64,i32,offsets,ids);let next;do{next=steps.next();}while(!next.done);return next.value;}
export async function unpackFacesAsync(f64,i32,offsets,ids,{signal,budgetMilliseconds=4,yieldTask=()=>new Promise(resolve=>setTimeout(resolve,0))}={}){
 const check=()=>{if(signal?.aborted)throw new DOMException('Aborted','AbortError');};
 const now=()=>globalThis.performance?.now?.()??Date.now();let started=now();
 const steps=unpackFaceSteps(f64,i32,offsets,ids);
 while(true){check();const next=steps.next();if(next.done)return next.value;
  if(now()-started>=budgetMilliseconds){await yieldTask();check();started=now();}
 }
}
