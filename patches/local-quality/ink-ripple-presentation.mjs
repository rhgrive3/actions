import { rippleReach2 } from './ink-shading-lite.mjs';
// Presentation-only stable prefix. PaintSystem's circular table/replacement
// policy stays authoritative and untouched. Evaluate visibility afresh for
// every draw, including ripples created between reflection/main passes.
//
// GPU waste removal (2026-12-18): when the draw's camera is known (argument,
// or uRipActiveCount.camera set by the level material's render hook), a ripple
// whose whole influence sphere lies outside that camera's clip volume is left
// out of the packed table. The shader only lets a ripple touch a fragment with
// |off| <= 0.4 and a tangential distance <= maxD, so its world-space reach is
// sqrt(maxD^2 + 2 * 0.4^2) even for an interpolated (shorter than unit)
// normal; every rasterised fragment lies inside the clip volume, so such a
// ripple adds nothing to any fragment of this draw. The surviving ripples keep
// their original relative order, so the shader's sums are bit-identical.
// ?iwGpuWasteDisable=rippleCull switches it off for paired A/B replays.
let rippleCullOff = false;
const readRippleCullSwitch = () => {
 const search = globalThis.location?.search;
 rippleCullOff = typeof search === 'string' && new URLSearchParams(search).get('iwGpuWasteDisable')?.split(',').includes('rippleCull') === true;
};
readRippleCullSwitch();
globalThis.addEventListener?.('iw-gpu-waste-switch', readRippleCullSwitch);

const PLANES = new Float64Array(24);
function setPlane(i, x, y, z, w) {
 const l = Math.sqrt(x * x + y * y + z * z);
 if (!(l > 0) || !Number.isFinite(l + w)) return false;
 PLANES[i] = x / l; PLANES[i + 1] = y / l; PLANES[i + 2] = z / l; PLANES[i + 3] = w / l;
 return true;
}
// Clip-volume planes of projectionMatrix * matrixWorldInverse (WebGL depth
// range), normalised; false when the camera cannot be used (no culling then).
function cameraPlanes(camera) {
 const p = camera?.projectionMatrix?.elements, v = camera?.matrixWorldInverse?.elements;
 if (!p || !v) return false;
 const e0 = p[0] * v[0] + p[4] * v[1] + p[8] * v[2] + p[12] * v[3], e1 = p[1] * v[0] + p[5] * v[1] + p[9] * v[2] + p[13] * v[3], e2 = p[2] * v[0] + p[6] * v[1] + p[10] * v[2] + p[14] * v[3], e3 = p[3] * v[0] + p[7] * v[1] + p[11] * v[2] + p[15] * v[3];
 const e4 = p[0] * v[4] + p[4] * v[5] + p[8] * v[6] + p[12] * v[7], e5 = p[1] * v[4] + p[5] * v[5] + p[9] * v[6] + p[13] * v[7], e6 = p[2] * v[4] + p[6] * v[5] + p[10] * v[6] + p[14] * v[7], e7 = p[3] * v[4] + p[7] * v[5] + p[11] * v[6] + p[15] * v[7];
 const e8 = p[0] * v[8] + p[4] * v[9] + p[8] * v[10] + p[12] * v[11], e9 = p[1] * v[8] + p[5] * v[9] + p[9] * v[10] + p[13] * v[11], e10 = p[2] * v[8] + p[6] * v[9] + p[10] * v[10] + p[14] * v[11], e11 = p[3] * v[8] + p[7] * v[9] + p[11] * v[10] + p[15] * v[11];
 const e12 = p[0] * v[12] + p[4] * v[13] + p[8] * v[14] + p[12] * v[15], e13 = p[1] * v[12] + p[5] * v[13] + p[9] * v[14] + p[13] * v[15], e14 = p[2] * v[12] + p[6] * v[13] + p[10] * v[14] + p[14] * v[15], e15 = p[3] * v[12] + p[7] * v[13] + p[11] * v[14] + p[15] * v[15];
 return setPlane(0, e3 - e0, e7 - e4, e11 - e8, e15 - e12) && setPlane(4, e3 + e0, e7 + e4, e11 + e8, e15 + e12) &&
  setPlane(8, e3 + e1, e7 + e5, e11 + e9, e15 + e13) && setPlane(12, e3 - e1, e7 - e5, e11 - e9, e15 - e13) &&
  setPlane(16, e3 - e2, e7 - e6, e11 - e10, e15 - e14) && setPlane(20, e3 + e2, e7 + e6, e11 + e10, e15 + e14);
}

function outsideClipVolume(x, y, z, r) {
 const m = PLANES;
 for (let i = 0; i < 24; i += 4) if (m[i] * x + m[i + 1] * y + m[i + 2] * z + m[i + 3] < -r) return true;
 return false;
}

export function updateRippleUniforms(U,P,capacity,camera=U.uRipActiveCount?.camera){
 if(!U.uInkClock)return;
 const clock=P.clock||0;U.uInkClock.value=clock;
 const A=P.rip,B=P.ripP,count=U.uRipActiveCount;
 const packed=!!count&&count.packed!==false;
 if(!A||!B){if(packed)count.value=0;return;}
 const ra=U.uRip.value,rb=U.uRipP.value,shaderClock=Math.fround(clock);
 // Squared reach per packed row for the shader's early exit (ink-shading-lite.mjs).
 const reach=U.uRipR?.value instanceof Float32Array&&U.uRipR.value.length>=capacity?U.uRipR.value:null;
 const cull=packed&&!rippleCullOff&&!!camera&&cameraPlanes(camera);
 let n=0;
 for(let i=0;i<capacity;i++){
  const o=i*4;
  // GPU uniforms are float32. Testing the unrounded JS clock can incorrectly
  // drop a ripple at its birth/expiry boundary; retain the shader's comparison
  // form as well, including NaN's existing behavior for custom tables.
  const age=Math.fround(shaderClock-Math.fround(A[o+3]));
  if(packed&&(age<=0||age>=Math.fround(B[o+3])))continue;
  if(cull){
   const maxD=Math.abs(B[o+2]*age+B[o+1]*0.8*3);
   if(outsideClipVolume(A[o],A[o+1],A[o+2],Math.sqrt(maxD*maxD+0.32)*1.02+0.1))continue;
  }
  ra[n].set(A[o],A[o+1],A[o+2],A[o+3]);
  rb[n].set(B[o],B[o+1],B[o+2],B[o+3]);
  if(reach)reach[n]=rippleReach2(clock,A[o+3],B[o+1],B[o+2],B[o+3]);n++;
 }
 if(count)count.value=n;
}
