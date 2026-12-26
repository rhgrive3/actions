import * as THREE from 'three';
import { G } from '../../../src/core/ctx.js';
import { paintShapeSeed } from '../../splatoon3/runtime/paint-ownership.mjs';

// A fixed 4 MiB texture, independent of the number of source charts.
// The coarse atlas retains the whole world. Visible floor tiles
// replay the very same splat shader onto the original source triangles.
export const NATIVE_DETAIL_SIZE = 1024;
export const NATIVE_DETAIL_TILE = 256;
export const NATIVE_DETAIL_PPM = 30;
const SIDE = 8, PAD = 8, SLOTS = 16, RECORD_BUDGET = 128, VERTEX_LIMIT = 32766, MAX_PAGE_RECORDS = 512;
const DRY_SUB_GRID = 4, DRY_SUB_COUNT = DRY_SUB_GRID * DRY_SUB_GRID, DRY_SUB_TILE = NATIVE_DETAIL_TILE / DRY_SUB_GRID;
function isDetailDryGridDisabled() {
  try {
    const search = globalThis.location?.search || '';
    if (!search) return false;
    const raw = new URLSearchParams(search).get('nativePerfDisable') || '';
    return raw.split(',').some(s => s.trim() === 'detail-dry-grid');
  } catch {
    return false;
  }
}
// Network rectangles can outnumber stamps. Bound their retained references
// across the level and replay work per record independently.
const AUTHORED_QUADS_PER_RECORD = 8, MAX_AUTHORED_PAGE_QUADS = 1024, MAX_AUTHORED_QUADS = 16384;
// Wetness falls by 40/255 per second (matches PaintSystem DRY_SECONDS).
const DRY_SECONDS = 255 / 40 + 0.1;
// Metres of selection hysteresis for resident pages: half a page, so motion
// inside one page's width cannot change which pages hold the 16 slots.
const RESIDENT_HOLD = SIDE / 2;
const VIEW_FORWARD_BIAS = 5.0;
const GUARD = PAD / NATIVE_DETAIL_PPM;
const floorSurface = f => f?.triangles && f.turf;

// Detail pages belong to a static plane group, and every ink-overlay vertex
// carries its group id (nativeDetailPlane). The shader uses a page only when
// the ids match. Source charts split one physical floor by object and tile,
// with chart u axes and plane offsets that differ by a few millimetres.
// Pass 1 joins coplanar floor charts whose normals agree (dot > PLANE_COS) and
// whose plane offsets lie within PLANE_GAP, while bounding each cluster's total
// offset span to PLANE_SPAN (preventing transitive chain drift across steps).
// Pass 2 joins vertex-sharing smooth curved-slope turf charts (0.7 < n.y <= 0.995,
// dot > SLOPE_COS) onto a horizontal (X, Z) projection basis so curved ramps do
// not fragment into hundreds of single-triangle groups.
const PLANE_GAP = 0.003, PLANE_SPAN = 0.005, PLANE_COS = 0.9999;
const SLOPE_MIN_NY = 0.7, SLOPE_MAX_NY = 0.995, SLOPE_COS = 0.94;
const HORIZ_U = Object.freeze(new THREE.Vector3(1, 0, 0));
const HORIZ_V = Object.freeze(new THREE.Vector3(0, 0, -1));
const HORIZ_N = Object.freeze(new THREE.Vector3(0, 1, 0));
const detailPlaneCache = new WeakMap();
function detailOffset(f) {
  if (!floorSurface(f) || !f.n || !f.u || !f.v || !f.origin) return NaN;
  const d = f.origin.x * f.n.x + f.origin.y * f.n.y + f.origin.z * f.n.z;
  return Number.isFinite(f.n.x + f.n.y + f.n.z) ? d : NaN;
}

function detailPlane(id, f, d, horizontal) {
  return horizontal
    ? { id, key: 'p' + id, u: HORIZ_U, v: HORIZ_V, n: HORIZ_N, d: f.origin.y }
    : { id, key: 'p' + id, u: f.u, v: f.v, n: f.n, d };
}

// Used only by the canonical level initializer after admission authenticated
// the precise source record/geometry and rule version. An invalid table never
// publishes a partial map. The ordinary grouper remains the fallback.
export function restoreNativeDetailPlanes(level, {membership, horizontal}, count) {
  const faces = level.faces;
  if (membership.byteLength !== faces.length * 2 || horizontal.length !== Math.ceil(count / 8)) return false;
  const byFace = new Map(), planes = [null];
  for (let i = 0; i < faces.length; i++) {
    const face = faces[i], id = membership.getUint16(i * 2, true), d = detailOffset(face);
    if (face.id !== i || Number.isFinite(d) !== (id !== 0)) return false;
    if (id === 0) continue;
    if (id > count || id > planes.length) return false;
    if (id === planes.length) {
      const j = id - 1;
      planes.push(detailPlane(id, face, d, (horizontal[j >>> 3] & (1 << (j & 7))) !== 0));
    }
    byFace.set(face, planes[id]);
  }
  if (planes.length !== count + 1) return false;
  detailPlaneCache.set(level, { faces, count: faces.length, byFace });
  return true;
}

/** Map face -> {id,key,n,u,v,d}; ids start at 1 (0 = no detail page). */
export function nativeDetailPlanes(level) {
  const faces = level?.faces;
  if (!Array.isArray(faces)) return null;
  const cached = detailPlaneCache.get(level);
  if (cached && cached.faces === faces && cached.count === faces.length) return cached.byFace;
  const items = [];
  for (const f of faces) {
    const d = detailOffset(f);
    if (!Number.isFinite(d)) continue;
    items.push({ f, d });
  }
  const nItems = items.length;
  const parent = Int32Array.from({ length: nItems }, (_, i) => i);
  const minD = new Float64Array(nItems), maxD = new Float64Array(nItems);
  for (let i = 0; i < nItems; i++) minD[i] = maxD[i] = items[i].d;
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const mergeBounded = (i, j, maxSpan) => {
    const a = find(i), c = find(j);
    if (a === c) return;
    const na = items[a].f.n, nc = items[c].f.n;
    if (na.x * nc.x + na.y * nc.y + na.z * nc.z <= PLANE_COS) return;
    const lo = Math.min(minD[a], minD[c]), hi = Math.max(maxD[a], maxD[c]);
    if (maxSpan !== Infinity && hi - lo > maxSpan) return;
    const root = Math.min(a, c), child = Math.max(a, c);
    parent[child] = root;
    minD[root] = lo; maxD[root] = hi;
  };
  // Pass 1A: same 8m-cell coincident charts (< 2 mm) stay unified without remote bridging.
  const localCells = new Map();
  for (let i = 0; i < nItems; i++) {
    const b = items[i].f.bounds;
    if (!b) continue;
    const x0 = Math.floor(b[0][0] / SIDE), x1 = Math.floor(b[1][0] / SIDE);
    const z0 = Math.floor(b[0][2] / SIDE), z1 = Math.floor(b[1][2] / SIDE);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const ck = x + ',' + z;
      let list = localCells.get(ck);
      if (!list) localCells.set(ck, list = []);
      list.push(i);
    }
  }
  for (const list of localCells.values()) {
    for (let m = 0; m < list.length; m++) {
      const i = list[m], { f, d } = items[i];
      for (let q = m + 1; q < list.length; q++) {
        const j = list[q], g = items[j].f;
        if (Math.abs(items[j].d - d) < 0.002 && f.n.x * g.n.x + f.n.y * g.n.y + f.n.z * g.n.z > PLANE_COS) {
          mergeBounded(i, j, Infinity);
        }
      }
    }
  }
  // Pass 1B: coplanar floor grouping with bounded cluster span (anti-drift across distant areas).
  const order = Uint32Array.from({ length: nItems }, (_, i) => i).sort((a, b) => items[a].d - items[b].d || a - b);
  for (let at = 0; at < order.length; at++) {
    const i = order[at], { f, d } = items[i];
    for (let next = at + 1; next < order.length; next++) {
      const j = order[next];
      if (items[j].d - d >= PLANE_GAP) break;
      const g = items[j].f;
      if (f.n.x * g.n.x + f.n.y * g.n.y + f.n.z * g.n.z > PLANE_COS) {
        mergeBounded(i, j, PLANE_SPAN);
      }
    }
  }
  // Pass 2: merge vertex-sharing smooth curved-slope turf charts onto horizontal basis.
  const slopeMerged = new Uint8Array(nItems);
  const T = level?.data?.triangles;
  if (T && T.length >= 9) {
    const vertMap = new Map();
    for (let i = 0; i < nItems; i++) {
      const f = items[i].f;
      if (!(f.n.y > SLOPE_MIN_NY && f.n.y <= SLOPE_MAX_NY)) continue;
      const tris = f.triangles;
      for (let t = 0; t < tris.length; t++) {
        const o = tris[t] * 9;
        for (let k = 0; k < 3; k++) {
          const p = o + k * 3;
          const vk = Math.round(T[p] * 1000) + ',' + Math.round(T[p + 1] * 1000) + ',' + Math.round(T[p + 2] * 1000);
          let list = vertMap.get(vk);
          if (!list) { vertMap.set(vk, [i]); continue; }
          if (list[list.length - 1] !== i) list.push(i);
        }
      }
    }
    for (const list of vertMap.values()) {
      if (list.length < 2) continue;
      for (let m = 0; m < list.length; m++) {
        const i = list[m], ni = items[i].f.n;
        for (let q = m + 1; q < list.length; q++) {
          const j = list[q], nj = items[j].f.n;
          if (ni.x * nj.x + ni.y * nj.y + ni.z * nj.z > SLOPE_COS) {
            const a = find(i), c = find(j);
            if (a !== c) {
              const root = Math.min(a, c), child = Math.max(a, c);
              parent[child] = root;
              slopeMerged[root] = 1;
            }
          }
        }
      }
    }
    // Also merge spatially adjacent curved-slope facets across object/UV seams.
    const slopeCells = new Map(), pad = 0.75, cellSz = 2.0;
    for (let i = 0; i < nItems; i++) {
      const f = items[i].f;
      if (!(f.n.y > SLOPE_MIN_NY && f.n.y <= SLOPE_MAX_NY) || !f.bounds) continue;
      const b = f.bounds;
      const x0 = Math.floor((b[0][0] - pad) / cellSz), x1 = Math.floor((b[1][0] + pad) / cellSz);
      const y0 = Math.floor((b[0][1] - pad) / cellSz), y1 = Math.floor((b[1][1] + pad) / cellSz);
      const z0 = Math.floor((b[0][2] - pad) / cellSz), z1 = Math.floor((b[1][2] + pad) / cellSz);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        const sk = x + ',' + y + ',' + z;
        let list = slopeCells.get(sk);
        if (!list) slopeCells.set(sk, list = []);
        list.push(i);
      }
    }
    for (const list of slopeCells.values()) {
      if (list.length < 2) continue;
      for (let m = 0; m < list.length; m++) {
        const i = list[m], fi = items[i].f, bi = fi.bounds, ni = fi.n;
        for (let q = m + 1; q < list.length; q++) {
          const j = list[q], fj = items[j].f, bj = fj.bounds, nj = fj.n;
          if (ni.x * nj.x + ni.y * nj.y + ni.z * nj.z <= SLOPE_COS) continue;
          if (bi[1][0] + pad < bj[0][0] || bj[1][0] + pad < bi[0][0] ||
              bi[1][1] + pad < bj[0][1] || bj[1][1] + pad < bi[0][1] ||
              bi[1][2] + pad < bj[0][2] || bj[1][2] + pad < bi[0][2]) continue;
          const a = find(i), c = find(j);
          if (a !== c) {
            const root = Math.min(a, c), child = Math.max(a, c);
            parent[child] = root;
            slopeMerged[root] = 1;
          }
        }
      }
    }
  }
  // The earliest source face of each group fixes its id and page basis.
  const byFace = new Map(), planes = new Map();
  for (let i = 0; i < nItems; i++) {
    const root = find(i);
    let plane = planes.get(root);
    if (!plane) {
      const { f, d } = items[root];
      plane = detailPlane(planes.size + 1, f, d, slopeMerged[root]);
      planes.set(root, plane);
    }
    byFace.set(items[i].f, plane);
  }
  detailPlaneCache.set(level, { faces, count: faces.length, byFace });
  return byFace;
}

// Static projection data is useful while replaying growing splats, but the
// unbounded 160-byte-per-triangle proposal can retain hundreds of megabytes.
// Keep a per-detail FIFO with both byte and face limits; oversized charts use
// the same reusable scratch path. Native source geometry is immutable for the
// level lifetime; replacing arrays, face bases or planes invalidates a record.
const PROJECTION_CACHE_BYTES = 2 * 1024 * 1024, PROJECTION_CACHE_FACES = 64;
function projectDetailTriangle(out, base, id, f, plane, T) {
  let minU=Infinity,maxU=-Infinity,minV=Infinity,maxV=-Infinity,minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(let k=0;k<3;k++){
    const n=id*9+k*3,x=T[n],y=T[n+1],z=T[n+2],dx=x-f.origin.x,dy=y-f.origin.y,dz=z-f.origin.z;
    const u=dx*f.u.x+dy*f.u.y+dz*f.u.z,v=dx*f.v.x+dy*f.v.y+dz*f.v.z;
    const a=x*plane.u.x+y*plane.u.y+z*plane.u.z,b=x*plane.v.x+y*plane.v.y+z*plane.v.z;
    const q=base+k*4;out[q]=a;out[q+1]=b;out[q+2]=u;out[q+3]=v;
    minU=Math.min(minU,u);maxU=Math.max(maxU,u);minV=Math.min(minV,v);maxV=Math.max(maxV,v);
    minX=Math.min(minX,a);maxX=Math.max(maxX,a);minZ=Math.min(minZ,b);maxZ=Math.max(maxZ,b);
  }
  out[base+12]=minU;out[base+13]=maxU;out[base+14]=minV;out[base+15]=maxV;
  out[base+16]=minX;out[base+17]=maxX;out[base+18]=minZ;out[base+19]=maxZ;
}
function sameProjectionFrame(frame,f,plane) {
  return frame[0]===f.origin.x&&frame[1]===f.origin.y&&frame[2]===f.origin.z&&
    frame[3]===f.u.x&&frame[4]===f.u.y&&frame[5]===f.u.z&&frame[6]===f.v.x&&frame[7]===f.v.y&&frame[8]===f.v.z&&
    frame[9]===plane.u.x&&frame[10]===plane.u.y&&frame[11]===plane.u.z&&frame[12]===plane.v.x&&frame[13]===plane.v.y&&frame[14]===plane.v.z;
}

// Clip one projected detail triangle (3 x [x,z,u,v] at base) to an axis box in
// face (u,v) space. Writes the convex polygon to out as [x,z,u,v] vertices and
// returns its vertex count (0 when empty, at most 7).
const CLIP_SCRATCH=new Float64Array(28);
function clipDetailTriangle(points,base,u0,u1,v0,v1,out){
  let src=out,dst=CLIP_SCRATCH,n=3;
  for(let k=0;k<12;k++)src[k]=points[base+k];
  for(let edge=0;edge<4;edge++){
    const axis=edge<2?2:3,limit=edge===0?u0:edge===1?u1:edge===2?v0:v1,keepAbove=edge===0||edge===2;
    let m=0;
    for(let i=0;i<n;i++){
      const a=i*4,b=((i+1)%n)*4;
      const da=keepAbove?src[a+axis]-limit:limit-src[a+axis],db=keepAbove?src[b+axis]-limit:limit-src[b+axis];
      if(da>=0){for(let c=0;c<4;c++)dst[m*4+c]=src[a+c];m++;}
      if((da>=0)!==(db>=0)){const t=da/(da-db);for(let c=0;c<4;c++)dst[m*4+c]=src[a+c]+(src[b+c]-src[a+c])*t;m++;}
    }
    n=m;const swap=src;src=dst;dst=swap;
    if(n<3)return 0;
  }
  if(src!==out)for(let k=0;k<n*4;k++)out[k]=src[k];
  return n;
}


// The visual IDs never enter turf classification or packed scoring planes.
const visualDetailCache = new WeakMap();
export const isHorizontalDetailPlane = plane => plane?.u === HORIZ_U && plane?.v === HORIZ_V;
function nativeVisualDetailPlanes(level){
  const base=nativeDetailPlanes(level), m=level?.data?.sourceMetrics, p=m?.visualDetailIslands;
  if(!base||!m?.prebuilt||p?.schema!==1||!(/^[a-f0-9]{64}$/).test(p.sourceStageSha256)||p.sourceStageSha256!==m.sourceStageSha256||
     !Array.isArray(p.overrides)||p.overrides.length>8192)return base;
  const found=visualDetailCache.get(level);
  if(found?.base===base&&found.plan===p)return found.result;
  let max=0;for(const v of base.values())max=Math.max(max,v.id);
  if(max!==p.baseMax)return base;
  const replace=[],aliases=new Map();
  let previous=-1;
  for(const row of p.overrides){
    if(!Array.isArray(row)||row.length!==4)return base;
    const [fid,owner,id,d]=row;
    if(!Number.isSafeInteger(fid)||fid<=previous||!Number.isSafeInteger(id)||id<=max||id>65535||!Number.isFinite(d))return base;
    const f=level.faces[fid],plane=base.get(f);
    if(plane?.id!==owner||!isHorizontalDetailPlane(plane))return base;
    let alias=aliases.get(id);
    if(alias){if(alias.owner!==owner||alias.d!==d)return base;}
    else {alias={...plane,owner,id,key:'p'+id,d,basePlane:plane};aliases.set(id,alias);}
    replace.push([f,alias]);previous=fid;
  }
  if(!replace.length)return base;
  const result=new Map(base);
  for(const [f,p] of replace)result.set(f,p);
  visualDetailCache.set(level,{base,plan:p,result});
  return result;
}

export function enableNativePaintDetail(paint) {
  if (paint.nativeDetail) return paint.nativeDetail;
  if (!paint.level?.native || !paint.mat || !paint.renderer?.getContext || !paint._emitGrowth) return null;
  return paint.nativeDetail = new NativePaintDetail(paint);
}
// The overlay geometry builder reaches the same static groups through its existing import.
enableNativePaintDetail.planes = nativeVisualDetailPlanes;


// The page mask below is `flat`. WebGL takes a flat value from the last vertex of
// a triangle, Metal from the first, so on iPhone/iPad every such draw had its
// indices rewritten on the GPU, and before iOS 18.5 that could lose the context
// (https://bugs.webkit.org/show_bug.cgi?id=286297). Each triangle carries one
// plane, so its three vertices agree and the first serves as well as the last.
// ?nativePerfDisable=provoking-vertex keeps the default.
function useFirstProvokingVertex(renderer){
  const search=globalThis.location?.search;
  if(typeof search==='string'&&new URLSearchParams(search).get('nativePerfDisable')?.split(',').includes('provoking-vertex'))return false;
  const ext=renderer?.getContext?.()?.getExtension?.('WEBGL_provoking_vertex');
  if(!ext)return false;
  ext.provokingVertexWEBGL(ext.FIRST_VERTEX_CONVENTION_WEBGL);
  return true;
}

export function selectNativeLayeredDetailPages(pages,point,limit=SLOTS,existingScores=null){
  // Reserve one fine page per old address before aliases may use spare
  // slots. Splitting a height must not evict unrelated fine tiles.
  const rowByKey=new Map();
  for(const page of pages){
    const base=page.plane.basePlane||page.plane;
    const key=base.key+','+page.x+','+page.z;
    const dx=page.center.x-point.x,dz=page.center.z-point.z;
    const dy=(page.plane.basePlane?base.d:page.center.y)-point.y;
    const live=page.slot>=0;
    const actual=existingScores?.get(page)??Math.sqrt(page.center.distanceToSquared(point))-(live?RESIDENT_HOLD:0);
    let group=rowByKey.get(key);
    if(!group){
      group={ordinary:page.plane.basePlane?Math.sqrt(dx*dx+dy*dy+dz*dz):actual+(live?RESIDENT_HOLD:0),resident:false,best:page,bestScore:actual,others:[]};
      rowByKey.set(key,group);
    }else if(actual<group.bestScore){
      group.others.push({page:group.best,score:group.bestScore});group.best=page;group.bestScore=actual;
    }else group.others.push({page,score:actual});
    group.resident ||= live;
  }
  const groups=[...rowByKey.values()];
  groups.sort((a,b)=>(a.ordinary-(a.resident?RESIDENT_HOLD:0))-(b.ordinary-(b.resident?RESIDENT_HOLD:0)));
  const primary=new Set();
  for(let k=0;k<groups.length&&k<limit;k++)primary.add(groups[k].best);
  if(primary.size<limit){
    const rest=groups.flatMap(r=>r.others);
    rest.sort((a,b)=>a.score-b.score);
    for(const {page} of rest){if(primary.size>=limit)break;primary.add(page);}
  }
  return primary;
}
export class NativePaintDetail {
  constructor(paint) {
    this.paint = paint;
    this.pages = new Map(); this.records = new WeakMap(); this.serial = 0;
    this.planes = new Map(); this.planeByFace = new WeakMap();
    this.slots = Array(SLOTS).fill(null); this.dirtySelection = true;
    this.focus = new THREE.Vector3(); this.selectionKey = '';
    this._viewTarget = new THREE.Vector3(); this._viewDir = new THREE.Vector3();
    this._dryAcc = 0; this._lastClock = paint.clock || 0;
    this.uniforms = {
      uNativeDetailPaint: { value: null },
      uNativeDetailPages: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4()) },
      uNativeDetailU: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4()) },
      uNativeDetailV: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4()) },
      uNativeDetailCount: { value: 0 },
      uNativeBaseSize: { value: paint.size }, uNativeBasePpm: { value: paint.ppm },
    };
    this.enabled = true;
    const search=globalThis.location?.search;
    this.vertexPageMask=paint.renderer?.capabilities?.isWebGL2!==false&&!(typeof search==='string'&&new URLSearchParams(search).get('nativeInkPageMask')==='0');
    if(this.vertexPageMask)this.firstProvokingVertex=useFirstProvokingVertex(paint.renderer);
    this.emit = paint._emitGrowth;
    const detail = this, release = paint._releaseSplatGrowth, clear = paint.clear, dispose = paint.dispose, flush = paint.flush;
    paint._emitGrowth = function(g, tn, dT, dripOnly, bodyOnly = false) {
      // Network growth is already clipped to authoritative owner cells.
      // Capture its actual rectangles at submission, including on tab resume.
      if (g?.netOrderId || G.netm || detail.authoredMode) {
        detail.authoredMode = true;
        return detail.emit.apply(this, arguments);
      }
      const result = detail.emit.apply(this, arguments);
      if (dripOnly) detail.finalizeFloor(g, dT);
      else detail.record(g, tn, dT, !!bodyOnly);
      return result;
    };
    paint._releaseSplatGrowth = function(g) { detail.records.delete(g); return release?.apply(this, arguments); };
    paint.clear = function() { const result = clear.apply(this, arguments); detail.clear(); return result; };
    paint.flush = function() { const result = flush.apply(this, arguments); detail.flush(); return result; };
    paint.dispose = function() { detail.dispose(); return dispose.apply(this, arguments); };
    this.restore = () => {
      paint._emitGrowth = this.emit; paint._releaseSplatGrowth = release;
      paint.clear = clear; paint.flush = flush; paint.dispose = dispose;
    };
    this.sink = Object.create(paint);
    this._drawTriangles=this.triangles.bind(this);
    this._savedColor=new THREE.Color();
    this._projectionCache=new Map();this._projectionBytes=0;
    this.target = new THREE.WebGLRenderTarget(NATIVE_DETAIL_SIZE, NATIVE_DETAIL_SIZE, {
      format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false,
    });
    this.target.viewport.set(0, 0, NATIVE_DETAIL_SIZE, NATIVE_DETAIL_SIZE);
    this.uniforms.uNativeDetailPaint.value = this.target.texture;
    paint.renderer.initRenderTarget?.(this.target);
    this.material = paint.mat.clone();
    this.material.uniforms = { ...(paint.mat.uniforms || {}) };
    if (typeof this.material.vertexShader === 'string' && /void\s+main\s*\(\s*\)\s*\{/.test(this.material.vertexShader)) {
      this.material.vertexShader = this.material.vertexShader.replace(
        /void\s+main\s*\(\s*\)\s*\{/,
        'attribute float aDetailWet;\nvarying float vDetailWet;\nvoid main() {\n  vDetailWet = aDetailWet;'
      );
    }
    if (typeof this.material.fragmentShader === 'string' && this.material.fragmentShader.includes('vec4(team, 1.0,')) {
      const fs = this.material.fragmentShader;
      this.material.fragmentShader = (fs.includes('precision highp float;')
        ? fs.replace('precision highp float;', 'precision highp float;\nvarying float vDetailWet;')
        : 'varying float vDetailWet;\n' + fs).replace('vec4(team, 1.0,', 'vec4(team, vDetailWet,');
    }
    this.material.side = THREE.DoubleSide;
    this.material.toneMapped = false;
    this.geometry = new THREE.BufferGeometry();
    this.arrays = {};
    for (const [name, size] of [['aPos',2],['aLocal',3],['aSplat',4],['aStretch',3],['aGrow',4],['aDetailWet',1]]) {
      const array = this.arrays[name] = new Float32Array(VERTEX_LIMIT * size);
      this.geometry.setAttribute(name, new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage));
    }
    this._attrList = Object.values(this.geometry.attributes);
    this._uploadRanges = this._attrList.map(() => ({ start: 0, count: 0 }));
    this._slotStarts = new Int32Array(SLOTS);
    this._slotCounts = new Int32Array(SLOTS);
    this._slotClear = new Uint8Array(SLOTS);
    this._batchSlot = -1;
    this._currentWet = 1.0;
    this._currentWetUnits = -Infinity;
    this._dryGridEnabled = !isDetailDryGridDisabled();
    this._targetBound = false;
    this.mesh = new THREE.Mesh(this.geometry, this.material); this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.mesh); this.camera = new THREE.Camera();
    // Drying pass for wet detail slots (same ReverseSubtractEquation as PaintSystem.dryMesh).
    // Up to SLOTS disjoint NDC quads are batched into a single draw call.
    this._dryU = { uDry: { value: 0 } };
    this._dryPos = new Float32Array(SLOTS * 4 * 3);
    this._dryPosAttr = new THREE.BufferAttribute(this._dryPos, 3).setUsage(THREE.DynamicDrawUsage);
    this._dryUploadRange = { start: 0, count: 0 };
    const dryIdx = new Uint16Array(SLOTS * 6);
    for (let s = 0; s < SLOTS; s++) {
      const v = s * 4, k = s * 6;
      dryIdx[k] = v; dryIdx[k + 1] = v + 1; dryIdx[k + 2] = v + 2;
      dryIdx[k + 3] = v; dryIdx[k + 4] = v + 2; dryIdx[k + 5] = v + 3;
    }
    this._dryGeo = new THREE.BufferGeometry();
    this._dryGeo.setAttribute('position', this._dryPosAttr);
    this._dryGeo.setIndex(new THREE.BufferAttribute(dryIdx, 1));
    this._dryGeo.setDrawRange(0, 0);
    this._dryMat = new THREE.ShaderMaterial({
      uniforms: this._dryU,
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'precision highp float; uniform float uDry; void main() { gl_FragColor = vec4(0.0, uDry, 0.0, 0.0); }',
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.ReverseSubtractEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    this._dryMesh = new THREE.Mesh(this._dryGeo, this._dryMat); this._dryMesh.frustumCulled = false;
    this._dryScene = new THREE.Scene(); this._dryScene.add(this._dryMesh);
    this.vertexCount = 0;
    this.triangle = new Float64Array(20);
    this.clip = new Float64Array(28);
    this.clear();
  }

  record(g, tn, dT, bodyOnly = false) {
    if (this.disposed || !g.entries?.length || !Number.isFinite(g.R) || g.R<=0) return;
    const clock = this.paint.clock || 0;
    let record = this.records.get(g), created = false;
    if (!record || record.g.R !== g.R || record.g.seed !== g.seed || record.g.kind !== g.kind || record.g.team !== g.team || record.entryLength !== g.entries.length) {
      // No actor, pooled growth object or mutable entry array survives here.
      const step = g.entryStride === 8 ? 8 : 7, entries = [];
      for (let i = 0; i < g.entries.length; i += step)
        if (floorSurface(g.entries[i])) entries.push(...g.entries.slice(i, i + step));
      if (!entries.length) return;
      record = { id: ++this.serial, entryLength: g.entries.length, birthClock: clock,
        hasBody: false, bodyTn: 0, hasFull: false, tn: 0, dT: 0, pages: [],
        g: { R:g.R, seed:g.seed, kind:g.kind, team:g.team, dripDur:0,
          entries, entryStride:step, entryRadius:g.entryRadius, paintOrder:0, netOrderId:0 } };
      this.records.set(g, record);
      this.sink._pushQuad = (f,u0,u1,v0,v1) => this.index(record, f, u0,u1,v0,v1);
      this.emit.call(this.sink, record.g, 3, 1, false);
      created = true;
    }
    let changed = created;
    if (bodyOnly) {
      if (!record.hasBody || tn > record.bodyTn) {
        record.hasBody = true; record.bodyTn = Math.max(record.bodyTn, tn); changed = true;
      }
    } else {
      if (!record.hasFull || tn > record.tn || dT > record.dT) {
        record.hasFull = true; record.tn = Math.max(record.tn, tn); record.dT = Math.max(record.dT, dT); changed = true;
      }
    }
    if (!changed) return;
    record.birthClock = Math.max(record.birthClock, clock);
    this._queueRecord(record, clock);
  }

  finalizeFloor(g, dT) {
    if (this.disposed) return;
    const record = this.records.get(g);
    if (!record) return;
    if (record.hasFull && record.tn >= 3 && record.dT >= dT) return;
    const clock = this.paint.clock || 0;
    record.hasFull = true; record.tn = 3; record.dT = Math.max(record.dT, dT);
    record.birthClock = Math.max(record.birthClock, clock);
    this._queueRecord(record, clock);
  }

  // The grid compares with the steps really applied, not with the clock: a stall
  // drops drying time, and a tile left out too early would keep its wet sheen.
  _isWet(page, clock) {
    return this._dryGridEnabled ? page.wetUnits > page.dried : page.wetUntil > clock;
  }

  _queueRecord(record, clock) {
    for (const page of record.pages) {
      if (page.incomplete) continue;
      page.wetUntil = Math.max(page.wetUntil, clock + DRY_SECONDS);
      if (page.slot >= 0) {
        if (page.records.has(record.id)) page.pending.set(record.id, record);
        else this._invalidatePage(page); // a pruned, already drawn stroke grew again
      }
    }
  }

  _invalidatePage(page) {
    // Only clear() creates a new ink epoch. We cannot determine either team
    // or coverage from the incomplete fine tile, even at a nonzero alpha.
    page.incomplete = true;
    page.ready = false;
    this._authoredQuads -= page.authoredCount || 0;
    page.authoredCount = 0;
    page.authoredTail = null;
    page.records.clear();
    page.pending.clear();
    if (page.slot >= 0) this.dirtySelection = true;
  }

  recordAuthoredQuad(f,u0,u1,v0,v1,lu,lv,dn,R,team,seed,kind,sdu,sdv,sa,tn,dT,mode) {
    if (this.disposed || !floorSurface(f)) return;
    this.authoredMode = true;
    // Share immutable arguments, not a pooled growth or current owner mask.
    const quad = [f,u0,u1,v0,v1,lu,lv,dn,R,team,seed,kind,sdu,sdv,sa,tn,dT,mode];
    this.index(null, f, u0,u1,v0,v1, quad);
  }

  _trimSubmittedRecord(page) {
    const oldestId = page.records.keys().next().value;
    if (oldestId === undefined || page.slot < 0 || page.pending.has(oldestId)) return false;
    // The ink is already physically present. Keep drawing while resident,
    // but never rebuild this tile once any submitted history was lost.
    const oldest = page.records.get(oldestId);
    if (oldest.authored) {
      page.authoredCount -= oldest.authored.length;
      this._authoredQuads -= oldest.authored.length;
    }
    page.records.delete(oldestId);
    if (oldest === page.authoredTail) page.authoredTail = null;
    page.hasDroppedRecords = true;
    return true;
  }

  _insertPageRecord(page, record) {
    if (page.incomplete || page.records.has(record.id)) return false;
    if (page.records.size >= MAX_PAGE_RECORDS && !this._trimSubmittedRecord(page)) {
      this._invalidatePage(page);
      return false;
    }
    page.records.set(record.id, record);
    return true;
  }

  _appendAuthoredPage(page, quad) {
    if (page.incomplete) return;
    while ((page.authoredCount || 0) >= MAX_AUTHORED_PAGE_QUADS || this._authoredQuads >= MAX_AUTHORED_QUADS) {
      if (!this._trimSubmittedRecord(page)) {
        this._invalidatePage(page);
        return;
      }
    }
    const clock = this.paint.clock || 0;
    let record = page.authoredTail;
    // Never append to an already submitted batch. Across flushes (or clock
    // ticks), a new record preserves combination and ageing order.
    if (!record || record.epoch !== this._authoredEpoch ||
        record.birthClock !== clock || record.authored.length >= AUTHORED_QUADS_PER_RECORD) {
      record = { id: ++this.serial, epoch: this._authoredEpoch, birthClock: clock, authored: [] };
      if (!this._insertPageRecord(page, record)) return;
      page.authoredTail = record;
      if (page.slot >= 0) page.pending.set(record.id, record);
    }
    record.authored.push(quad);
    page.authoredCount = (page.authoredCount || 0) + 1;
    this._authoredQuads++;
    page.wetUntil = Math.max(page.wetUntil, clock + DRY_SECONDS);
  }

  index(record, f, u0,u1,v0,v1, authored = null) {
    if(!Number.isFinite(u0+u1+v0+v1))return;
    u0=Math.max(0,u0);u1=Math.min(f.su,u1);v0=Math.max(0,v0);v1=Math.min(f.sv,v1);
    if (u1<=u0 || v1<=v0) return;
    let plane=this.planeByFace.get(f);
    if(!plane){
      // A face outside the static groups has no overlay id; it keeps the coarse atlas.
      plane=nativeVisualDetailPlanes(this.paint.level)?.get(f);
      if(!plane)return;
      this.planeByFace.set(f,plane);
    }
    if(plane.basePlane)this.hasVisualAliasPage=true;
    let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    for(const u of [u0,u1])for(const v of [v0,v1]){
      const x=f.origin.x+f.u.x*u+f.v.x*v,y=f.origin.y+f.u.y*u+f.v.y*v,z=f.origin.z+f.u.z*u+f.v.z*v;
      const a=x*plane.u.x+y*plane.u.y+z*plane.u.z,b=x*plane.v.x+y*plane.v.y+z*plane.v.z;
      minX=Math.min(minX,a);maxX=Math.max(maxX,a);minZ=Math.min(minZ,b);maxZ=Math.max(maxZ,b);
    }
    // Populate neighbour guards too: cubic reconstruction must see the same
    // original coverage on both sides of a virtual-tile boundary.
    const loX=Math.floor((minX-GUARD)/SIDE),hiX=Math.floor((maxX+GUARD-1e-9)/SIDE),loZ=Math.floor((minZ-GUARD)/SIDE),hiZ=Math.floor((maxZ+GUARD-1e-9)/SIDE);
    this.focus.copy(f.origin).addScaledVector(f.u,(u0+u1)/2).addScaledVector(f.v,(v0+v1)/2);
    for(let x=loX;x<=hiX;x++)for(let z=loZ;z<=hiZ;z++){
      const key=plane.key+','+x+','+z;
      let page=this.pages.get(key);
      if(!page){
        const center=new THREE.Vector3().copy(plane.n).multiplyScalar(plane.d).addScaledVector(plane.u,x*SIDE+SIDE/2).addScaledVector(plane.v,z*SIDE+SIDE/2);
        page={key,x:x*SIDE,z:z*SIDE,plane,center,records:new Map(),pending:new Map(),slot:-1,ready:false,hasDroppedRecords:false,incomplete:false,replaying:false,wetUntil:-Infinity,wetUnits:-Infinity,dried:0,wetSubUntil:new Float64Array(DRY_SUB_COUNT).fill(-Infinity)};
        this.pages.set(key,page);this.dirtySelection=true;
      }
      if(authored)this._appendAuthoredPage(page, authored);
      else if(this._insertPageRecord(page, record))record.pages.push(page);
    }
  }

  select() {
    const base=this.paint.viewPos || G.camera?.position || this.focus;
    let p=base;
    if (G.camera && typeof G.camera.getWorldDirection === 'function') {
      G.camera.getWorldDirection(this._viewDir);
      if (Number.isFinite(this._viewDir.x + this._viewDir.y + this._viewDir.z)) {
        p = this._viewTarget.copy(base).addScaledVector(this._viewDir, VIEW_FORWARD_BIAS);
      }
    }
    const key=Math.floor(p.x/2)+','+Math.floor(p.y/2)+','+Math.floor(p.z/2);
    if(!this.dirtySelection && key===this.selectionKey)return;
    this.dirtySelection=false;this.selectionKey=key;
    const pages=[],score=new Map();
    // A resident page keeps a fixed head start. Without it, a camera moving
    // across the nearest-SLOTS boundary swaps the same two pages every step;
    // each swap clears and replays a whole page, and the entering page shows
    // the coarse atlas until its replay completes.
    for(const page of this.pages.values()){
      if(page.incomplete)continue;
      const d=Math.sqrt(page.center.distanceToSquared(p));
      pages.push(page);score.set(page,page.slot>=0?d-RESIDENT_HOLD:d);
    }
    let selected;
    if(this.hasVisualAliasPage)selected=selectNativeLayeredDetailPages(pages,p,SLOTS,score);
    else {
      pages.sort((a,b)=>score.get(a)-score.get(b));
      selected=new Set(pages.slice(0,SLOTS));
    }
    for(let i=0;i<SLOTS;i++)if(this.slots[i]&&!selected.has(this.slots[i])){
      const old=this.slots[i];old.slot=-1;old.ready=false;old.replaying=false;old.pending.clear();this.slots[i]=null;
      if(old.hasDroppedRecords && !old.incomplete)this._invalidatePage(old);
    }
    for(const page of selected)if(page.slot<0){
      const slot=this.slots.indexOf(null);page.slot=slot;page.ready=false;page.needsClear=true;
      page.replaying=true;
      page.pending=new Map(page.records);this.slots[slot]=page;
    }
  }

  _publishPage(i) {
    const page=this.slots[i],uniform=this.uniforms.uNativeDetailPages.value[i];
    // A previously ready slot keeps drying while queued updates wait. Only
    // publish after flush has drawn all of the latest updates.
    if(page&&!page.incomplete&&!page.pending.size&&!page.needsClear){
      page.ready=true;page.replaying=false;
      const {n,u,v,id}=page.plane;uniform.set(n.x,n.y,n.z,id);
      this.uniforms.uNativeDetailU.value[i].set(u.x,u.y,u.z,page.x);
      this.uniforms.uNativeDetailV.value[i].set(v.x,v.y,v.z,page.z);
      return true;
    }
    uniform.set(0,0,0,0);
    return false;
  }

  _publishPages() {
    let activeCount=0;
    for(let i=0;i<SLOTS;i++)if(this._publishPage(i))activeCount=i+1;
    this.uniforms.uNativeDetailCount.value=activeCount;
  }

  _uploadAttributes(vertexCount) {
    if (!vertexCount) return;
    const attrs = this._attrList, ranges = this._uploadRanges;
    for (let i = 0; i < attrs.length; i++) {
      const attr = attrs[i], range = ranges[i];
      range.start = 0;
      range.count = vertexCount * attr.itemSize;
      attr.clearUpdateRanges();
      attr.updateRanges.push(range);
      attr.needsUpdate = true;
    }
  }

  _flushBatch(renderer = this.paint.renderer, maxSlot = SLOTS - 1) {
    if (this.vertexCount > 0) this._uploadAttributes(this.vertexCount);
    for (let i = 0; i <= maxSlot; i++) {
      const count = this._slotCounts[i], needsClear = this._slotClear[i];
      if (!needsClear && !count) continue;
      const x = (i % 4) * NATIVE_DETAIL_TILE, y = Math.floor(i / 4) * NATIVE_DETAIL_TILE;
      this.target.scissor.set(x, y, NATIVE_DETAIL_TILE, NATIVE_DETAIL_TILE);
      this.target.scissorTest = true;
      if (!this._targetBound) {
        renderer.setRenderTarget(this.target);
        this._targetBound = true;
      } else if (renderer.state?.scissor && renderer.state?.setScissorTest) {
        renderer.state.setScissorTest(true);
        renderer.state.scissor(this.target.scissor);
        this._stateScissorTouched = true;
      } else {
        renderer.setRenderTarget(this.target);
      }
      if (needsClear) { renderer.clear(true, false, false); this._slotClear[i] = 0; }
      if (count > 0) {
        this.geometry.setDrawRange(this._slotStarts[i], count);
        renderer.render(this.scene, this.camera);
        this._slotCounts[i] = 0;
      }
    }
    this.vertexCount = 0;
  }

  _flushActiveSlot(renderer, slot) {
    this._slotCounts[slot] = this.vertexCount - this._slotStarts[slot];
    this._flushBatch(renderer, slot);
    this._slotStarts[slot] = 0;
  }

  _emitRecord(record) {
    if (record.authored) {
      for (const quad of record.authored) this.sink._pushQuad(...quad);
      return;
    }
    const hasFull = record.hasFull ?? true;
    if (hasFull && record.tn >= 1.75) {
      this.emit.call(this.sink, record.g, record.tn, record.dT, false, false);
      return;
    }
    if (record.hasBody && (!hasFull || record.bodyTn > record.tn)) {
      this.emit.call(this.sink, record.g, record.bodyTn, 0, false, true);
    }
    if (hasFull) {
      this.emit.call(this.sink, record.g, record.tn, record.dT, false, false);
    }
  }

  flush() {
    if(this.authoredMode)this._authoredEpoch++;
    if(this.disposed || globalThis.document?.hidden)return;
    this.uniforms.uNativeBaseSize.value=this.paint.size;this.uniforms.uNativeBasePpm.value=this.paint.ppm;
    if(!this.enabled){
      for(const value of this.uniforms.uNativeDetailPages.value)value.set(0,0,0,0);
      this.uniforms.uNativeDetailCount.value=0;
      return;
    }
    this.select();
    const clock = this.paint.clock || 0;
    const dt = Math.max(0, clock - this._lastClock);
    this._lastClock = clock;
    let hasWork=false, hasWetReady=false;
    for(const page of this.slots){
      if(!page)continue;
      if(page.needsClear||page.pending.size)hasWork=true;
      if(page.ready&&!page.needsClear&&this._isWet(page,clock))hasWetReady=true;
    }
    let dryStep = 0, dryUnits = 0;
    if (hasWetReady) {
      this._dryAcc += Math.min(dt, 1);
      const n = Math.floor(this._dryAcc * 40);
      if (n >= 2) {
        const k = Math.min(n, 12);
        this._dryAcc -= k / 40;
        dryUnits = k;
        dryStep = k / 255;
        hasWork = true;
      }
    } else {
      this._dryAcc = 0;
    }
    // Uniforms must still follow selection/enable changes while idle, but no
    // target, viewport, clear colour or scissor state needs a round trip.
    if(!hasWork)return this._publishPages();
    const renderer=this.paint.renderer, previous=renderer.getRenderTarget(),
      face=renderer.getActiveCubeFace?.()||0,mip=renderer.getActiveMipmapLevel?.()||0,
      auto=renderer.autoClear, color=renderer.getClearColor(this._savedColor),alpha=renderer.getClearAlpha(),
      scissorTest=renderer.getScissorTest?.();
    let budget=RECORD_BUDGET, attempted=0;
    this._targetBound=false;
    this._stateScissorTouched=false;
    try{
      renderer.autoClear=false;renderer.setClearColor(0,0);
      this.target.viewport.set(0,0,NATIVE_DETAIL_SIZE,NATIVE_DETAIL_SIZE);
      this.sink._pushQuad=this._drawTriangles;
      // Step A: batch all wet ready slots into one dry draw before clearing or drawing new ink.
      if(dryStep>0){
        const step=(NATIVE_DETAIL_TILE/NATIVE_DETAIL_SIZE)*2,subStep=step/DRY_SUB_GRID,dp=this._dryPos;
        const useGrid=this._dryGridEnabled;
        let wetSlots=0;
        for(let i=0;i<SLOTS;i++){
          const page=this.slots[i];
          if(!page||!page.ready||page.needsClear||!this._isWet(page,clock))continue;
          const baseX=(i&3)*step-1,baseY=(i>>2)*step-1;
          let x0=baseX,x1=baseX+step,y0=baseY,y1=baseY+step;
          if(useGrid){
            const sub=page.wetSubUntil,dried=page.dried;
            let minSx=DRY_SUB_GRID,maxSx=-1,minSy=DRY_SUB_GRID,maxSy=-1;
            for(let sy=0;sy<DRY_SUB_GRID;sy++){
              const row=sy*DRY_SUB_GRID;
              for(let sx=0;sx<DRY_SUB_GRID;sx++){
                if(sub[row+sx]>dried){
                  if(sx<minSx)minSx=sx;
                  if(sx>maxSx)maxSx=sx;
                  if(sy<minSy)minSy=sy;
                  if(sy>maxSy)maxSy=sy;
                }
              }
            }
            page.dried+=dryUnits;
            x0=baseX+minSx*subStep;x1=baseX+(maxSx+1)*subStep;
            y0=baseY+minSy*subStep;y1=baseY+(maxSy+1)*subStep;
          }
          const b=wetSlots*12;
          dp[b]=x0;dp[b+1]=y0;dp[b+2]=0;
          dp[b+3]=x1;dp[b+4]=y0;dp[b+5]=0;
          dp[b+6]=x1;dp[b+7]=y1;dp[b+8]=0;
          dp[b+9]=x0;dp[b+10]=y1;dp[b+11]=0;
          wetSlots++;
        }
        if(wetSlots>0){
          this._dryU.uDry.value=dryStep;
          this._dryUploadRange.start=0;
          this._dryUploadRange.count=wetSlots*12;
          this._dryPosAttr.clearUpdateRanges();
          this._dryPosAttr.updateRanges.push(this._dryUploadRange);
          this._dryPosAttr.needsUpdate=true;
          this._dryGeo.setDrawRange(0,wetSlots*6);
          this.target.scissorTest=false;
          renderer.setRenderTarget(this.target);
          this._targetBound=true;
          renderer.render(this._dryScene,this.camera);
        }
      }
      // Step B: batch dirty slots with per-vertex aDetailWet (no wetness split draws).
      this.vertexCount=0;this._slotClear.fill(0);this._slotCounts.fill(0);
      this._currentWet=1.0;
      for(let i=0;i<SLOTS;i++){
        const page=this.slots[i];
        if(page&&(page.needsClear||(page.pending.size&&budget>0))){
          attempted|=1<<i;
          if(page.needsClear){this._slotClear[i]=1;page.needsClear=false;page.wetUntil=page.wetUnits=-Infinity;page.wetSubUntil?.fill(-Infinity);}
          this.drawing=page;
          this._batchSlot=i;
          this._slotStarts[i]=this.vertexCount;
          for(const [id,record] of page.pending){
            if(budget<=0)break;
            // Use the existing age approximation; replay does not reproduce
            // the exact green-channel drying passes of a last resident tile.
            const wet = (page.replaying || record.authored) && Number.isFinite(record.birthClock)
              ? Math.max(0, Math.min(1, 1 - (clock - record.birthClock) * 40 / 255))
              : 1.0;
            this._currentWet = wet;
            const wetUntil = wet > 0 ? (Number.isFinite(record.birthClock) ? record.birthClock : clock) + DRY_SECONDS : -Infinity;
            // Steps of 1/255 this ink still needs, counted from what the page has really dried.
            this._currentWetUnits = wet > 0 ? page.dried + Math.ceil(wet * 255) : -Infinity;
            if(wet > 0)page.wetUntil = Math.max(page.wetUntil, wetUntil);
            this._emitRecord(record);
            page.pending.delete(id);budget--;
          }
          this._slotCounts[i]=this.vertexCount-this._slotStarts[i];
          this._batchSlot=-1;
        }
      }
      this._flushBatch(renderer);
      this._publishPages();
    }catch(error){
      // Batch submission can throw after earlier records were dequeued or
      // the slot was partially overwritten. Never publish that unknown state.
      for(let i=0;i<SLOTS;i++){
        if(!(attempted&(1<<i)))continue;
        const page=this.slots[i];
        if(page.hasDroppedRecords)this._invalidatePage(page);
        else{
          page.ready=false;page.needsClear=true;page.replaying=true;
          page.pending=new Map(page.records);
        }
      }
      this._publishPages();
      throw error;
    }finally{
      const touchedStateScissor=this._stateScissorTouched;
      this._stateScissorTouched=false;
      this._batchSlot=-1;
      this._targetBound=false;
      this.drawing=null;
      this._currentWet=1.0;
      this._currentWetUnits=-Infinity;
      this.target.scissorTest=false;
      renderer.setRenderTarget(previous,face,mip);
      if(scissorTest!==undefined&&renderer.getScissorTest?.()!==scissorTest)renderer.setScissorTest(scissorTest);
      const restoreScissorTest=previous?.scissorTest??scissorTest;
      if(restoreScissorTest!==undefined)renderer.state?.setScissorTest?.(Boolean(restoreScissorTest));
      if(touchedStateScissor&&previous?.scissor)renderer.state?.scissor?.(previous.scissor);
      renderer.setClearColor(color,alpha);
      renderer.autoClear=auto;
    }
  }

  _projectedTriangles(f,plane,T) {
    const cache=this._projectionCache;
    let entry=cache.get(f);
    if(entry&&entry.source===T&&entry.ids===f.triangles&&entry.points.length===f.triangles.length*20&&
      entry.plane===plane&&sameProjectionFrame(entry.frame,f,plane)){cache.delete(f);cache.set(f,entry);return entry.points;}
    if(entry){this._projectionBytes-=entry.points.byteLength;cache.delete(f);}
    const bytes=f.triangles.length*20*Float64Array.BYTES_PER_ELEMENT;
    if(!bytes||bytes>PROJECTION_CACHE_BYTES)return null;
    while(cache.size&&(this._projectionBytes+bytes>PROJECTION_CACHE_BYTES||cache.size>=PROJECTION_CACHE_FACES)){
      const oldest=cache.keys().next().value;this._projectionBytes-=cache.get(oldest).points.byteLength;cache.delete(oldest);
    }
    const points=new Float64Array(f.triangles.length*20);
    for(let t=0;t<f.triangles.length;t++)projectDetailTriangle(points,t*20,f.triangles[t],f,plane,T);
    const frame=Float64Array.of(f.origin.x,f.origin.y,f.origin.z,f.u.x,f.u.y,f.u.z,f.v.x,f.v.y,f.v.z,
      plane.u.x,plane.u.y,plane.u.z,plane.v.x,plane.v.y,plane.v.z);
    cache.set(f,{points,source:T,ids:f.triangles,plane,frame});this._projectionBytes+=bytes;
    return points;
  }

  triangles(f,u0,u1,v0,v1,lu,lv,dn,R,team,seed,kind,sdu,sdv,sa,tn,dT,mode) {
    const page=this.drawing;if(!floorSurface(f)||this.planeByFace.get(f)!==page.plane)return;
    const T=this.paint.level.data.triangles,ox=(page.slot%4)*NATIVE_DETAIL_TILE+PAD,oy=Math.floor(page.slot/4)*NATIVE_DETAIL_TILE+PAD;
    const cached=this._projectedTriangles(f,page.plane,T),points=cached||this.triangle,word=paintShapeSeed(seed),kind2=kind*2;
    const loX=page.x-GUARD,hiX=page.x+SIDE+GUARD,loZ=page.z-GUARD,hiZ=page.z+SIDE+GUARD;
    for(let tri=0;tri<f.triangles.length;tri++){
      const base=cached?tri*20:0;
      if(!cached)projectDetailTriangle(points,0,f.triangles[tri],f,page.plane,T);
      if(points[base+13]<u0||points[base+12]>u1||points[base+15]<v0||points[base+14]>v1||
        points[base+17]<loX||points[base+16]>hiX||points[base+19]<loZ||points[base+18]>hiZ)continue;
      // The base atlas draws only the splat's [u0,u1]x[v0,v1] quad, so nothing
      // outside it can carry ink. A source floor triangle is often metres wide:
      // drawing it whole shaded up to a full 256 px page per splat. Clip it to
      // the splat box first (all attributes are affine on the plane, so the
      // clipped fragments interpolate exactly as before).
      const inside=points[base+12]>=u0&&points[base+13]<=u1&&points[base+14]>=v0&&points[base+15]<=v1;
      const poly=inside?null:clipDetailTriangle(points,base,u0,u1,v0,v1,this.clip);
      const n=inside?3:poly;
      if(n<3)continue;
      if(this.vertexCount+(n-2)*3>VERTEX_LIMIT){
        if(this._batchSlot>=0)this._flushActiveSlot(this.paint.renderer,this._batchSlot);
        else this.draw();
      }
      const src=inside?points:this.clip,start=inside?base:0;
      if(this._currentWetUnits>-Infinity){
        let minLx=Infinity,maxLx=-Infinity,minLy=Infinity,maxLy=-Infinity;
        for(let k=0;k<n;k++){
          const q=start+k*4;
          const lx=PAD+(src[q]-page.x)*NATIVE_DETAIL_PPM,ly=PAD+(src[q+1]-page.z)*NATIVE_DETAIL_PPM;
          if(lx<minLx)minLx=lx;
          if(lx>maxLx)maxLx=lx;
          if(ly<minLy)minLy=ly;
          if(ly>maxLy)maxLy=ly;
        }
        if(maxLx+1>=0&&minLx-1<NATIVE_DETAIL_TILE&&maxLy+1>=0&&minLy-1<NATIVE_DETAIL_TILE){
          const sx0=Math.max(0,Math.min(DRY_SUB_GRID-1,Math.floor((minLx-1)/DRY_SUB_TILE)));
          const sx1=Math.max(0,Math.min(DRY_SUB_GRID-1,Math.floor((maxLx+1)/DRY_SUB_TILE)));
          const sy0=Math.max(0,Math.min(DRY_SUB_GRID-1,Math.floor((minLy-1)/DRY_SUB_TILE)));
          const sy1=Math.max(0,Math.min(DRY_SUB_GRID-1,Math.floor((maxLy+1)/DRY_SUB_TILE)));
          const sub=page.wetSubUntil,until=this._currentWetUnits;
          if(until>page.wetUnits)page.wetUnits=until;
          for(let sy=sy0;sy<=sy1;sy++){
            const row=sy*DRY_SUB_GRID;
            for(let sx=sx0;sx<=sx1;sx++)if(until>sub[row+sx])sub[row+sx]=until;
          }
        }
      }
      // Fan triangulation of the (convex) clipped polygon; a whole triangle is n=3.
      for(let j=0,count=(n-2)*3;j<count;j++){
        const r=j%3,k=r===0?0:Math.floor(j/3)+r;
        const q=start+k*4,x=src[q],z=src[q+1],u=src[q+2],v=src[q+3];
        const i=this.vertexCount++,a=this.arrays;
        a.aPos[i*2]=((ox+(x-page.x)*NATIVE_DETAIL_PPM)/NATIVE_DETAIL_SIZE)*2-1;
        a.aPos[i*2+1]=((oy+(z-page.z)*NATIVE_DETAIL_PPM)/NATIVE_DETAIL_SIZE)*2-1;
        const i3=i*3,i4=i*4;
        a.aLocal[i3]=u-lu;a.aLocal[i3+1]=v-lv;a.aLocal[i3+2]=dn;
        a.aSplat[i4]=R;a.aSplat[i4+1]=team;a.aSplat[i4+2]=seed;a.aSplat[i4+3]=kind2;
        a.aStretch[i3]=sdu;a.aStretch[i3+1]=sdv;a.aStretch[i3+2]=sa;
        a.aGrow[i4]=tn;a.aGrow[i4+1]=dT;a.aGrow[i4+2]=mode;a.aGrow[i4+3]=word;
        a.aDetailWet[i]=this._currentWet;
      }
    }
  }

  draw() {
    if(!this.vertexCount)return;
    this._uploadAttributes(this.vertexCount);
    this.geometry.setDrawRange(0,this.vertexCount);this.paint.renderer.render(this.scene,this.camera);this.vertexCount=0;
  }

  // The target came back empty: draw every page again from its records.
  contextRestored() {
    if (this.vertexPageMask) this.firstProvokingVertex = useFirstProvokingVertex(this.paint.renderer);
    for (let i = 0; i < SLOTS; i++) {
      const page = this.slots[i];
      if (!page) continue;
      page.slot = -1; page.ready = page.replaying = false; page.pending.clear();
      this.slots[i] = null;
      if (page.hasDroppedRecords && !page.incomplete) this._invalidatePage(page);
    }
    this.dirtySelection = true;
    this._publishPages();
    this.flush();
  }

  clear() {
    this.pages.clear();this.records=new WeakMap();this.slots.fill(null);this.dirtySelection=true;this.serial=0;
    this.authoredMode=false;this._authoredEpoch=0;this._authoredQuads=0;
    this.planes.clear();this.planeByFace=new WeakMap();this.hasVisualAliasPage=false;
    this._projectionCache.clear();this._projectionBytes=0;
    this._dryAcc=0;this._lastClock=this.paint.clock||0;
    this.uniforms.uNativeDetailCount.value=0;
    for(const value of this.uniforms.uNativeDetailPages.value)value.set(0,0,0,0);
  }

  dispose() {
    if(this.disposed)return;this.disposed=true;this.clear();this.restore();
    this.target.dispose();this.geometry.dispose();this.material.dispose();
    this._dryGeo.dispose();this._dryMat.dispose();
    this.paint.nativeDetail=null;
  }

  // The plane ID is constant on every emitted chart triangle. Compute the
  // ready-page candidates per vertex, and retain the original fragment
  // predicate when the interpolation is unexpectedly not in that ID's range.
  // Do not move position-based page selection or any derivative instruction.
  decoratePageMaskVertex(vertex,stencil=false){
    if(!this.vertexPageMask)return vertex;
    if(stencil)return PAGE_MASK_VERTEX+'\n'+vertex.replace('void main(){','void main(){iwSetPageMask(nativeDetailPlane);');
    return vertex.replace('#include <common>','#include <common>\n'+PAGE_MASK_VERTEX)
      .replace('vNativeDetailPlane = nativeDetailPlane;','vNativeDetailPlane = nativeDetailPlane;\niwSetPageMask(nativeDetailPlane);');
  }
  decorate(fragment, stencil=false) {
    const detailGLSL=this.vertexPageMask?NATIVE_DETAIL_GLSL.replace('varying float vNativeDetailPlane;','varying float vNativeDetailPlane;\nflat varying highp uint vNativePageMask;\nflat varying highp float vNativeMaskPlane;')
      .replace('if(vNativeDetailPlane>=0.25&&uNativeDetailCount>0){','bool maskSafe=abs(vNativeDetailPlane-vNativeMaskPlane)<0.25&&vNativeMaskPlane>=0.5;\n if(vNativeDetailPlane>=0.25&&uNativeDetailCount>0&&(!maskSafe||vNativePageMask!=0u)){')
      .replace('   vec4 page=uNativeDetailPages[i],u=uNativeDetailU[i],v=uNativeDetailV[i];\n   if(page.w<0.5||abs(page.w-vNativeDetailPlane)>0.25)continue;','   if(maskSafe){if((vNativePageMask & (1u<<uint(i)))==0u)continue;}\n   else {vec4 page=uNativeDetailPages[i];if(page.w<0.5||abs(page.w-vNativeDetailPlane)>0.25)continue;}\n   vec4 u=uNativeDetailU[i],v=uNativeDetailV[i];'):NATIVE_DETAIL_GLSL;
    if(stencil)return '#define IW_NATIVE_DETAIL_STENCIL\n'+fragment+detailGLSL+'\nvoid main(){iwPrepareNativePaint();if(iwPaintSample(iwPaintUv).a<0.015)discard;gl_FragColor=vec4(0.0);}';
    fragment=fragment.replace(/\bvPaintUv\b/g,'iwPaintUv').replace('varying vec2 iwPaintUv;','varying vec2 vPaintUv;')
      .replace(/\buAtlasSize\b/g,'iwPaintSize').replace('uniform float iwPaintSize;','uniform float uAtlasSize;')
      .replace(/\buTexel\b/g,'iwPaintTexel').replace('uniform float iwPaintTexel;','uniform float uTexel;')
      .replace(/\buPpm\b/g,'iwPaintPpm').replace('uniform float iwPaintPpm;','uniform float uPpm;')
      .replaceAll('textureGrad(uPaint,','iwPaintGrad(').replaceAll('textureLod(uPaint,','iwPaintLod(').replaceAll('texture2D(uPaint,','iwPaintSample(')
      .replace('vec2 pdx = dFdx(iwPaintUv), pdy = dFdy(iwPaintUv);','vec2 pdx = iwPaintDx, pdy = iwPaintDy;')
      .replace('float near = 1.0 - smoothstep(0.9, 2.4, texFoot);','float near = 1.0 - smoothstep(0.9, 2.4, texFoot);\n    iwNearActive = near > 0.0;')
      .replace(
        '      vec2 du = vec2(1.5 / iwPaintSize, 0.0), dv = vec2(0.0, 1.5 / iwPaintSize);\n' +
        '      vec4 t0 = iwPaintLod(iwPaintUv + du, 1.0), t1 = iwPaintLod(iwPaintUv - du, 1.0);\n' +
        '      vec4 t2 = iwPaintLod(iwPaintUv + dv, 1.0), t3 = iwPaintLod(iwPaintUv - dv, 1.0);\n' +
        '      gTn = vec2(t0.b / max(t0.a, 1e-3) - t1.b / max(t1.a, 1e-3),\n' +
        '                 t2.b / max(t2.a, 1e-3) - t3.b / max(t3.a, 1e-3)) * (near / 3.0);',
        '      if (iwHasCorners) {\n' +
        '        vec4 t0 = 0.5 * (iwC10 + iwC11), t1 = 0.5 * (iwC00 + iwC01);\n' +
        '        vec4 t2 = 0.5 * (iwC01 + iwC11), t3 = 0.5 * (iwC00 + iwC10);\n' +
        '        gTn = vec2(t0.b / max(t0.a, 1e-3) - t1.b / max(t1.a, 1e-3),\n' +
        '                   t2.b / max(t2.a, 1e-3) - t3.b / max(t3.a, 1e-3)) * (near * 0.86 / 3.0);\n' +
        '      } else {\n' +
        '        vec2 du = vec2(1.5 / iwPaintSize, 0.0), dv = vec2(0.0, 1.5 / iwPaintSize);\n' +
        '        vec4 t0 = iwPaintLod(iwPaintUv + du, 1.0), t1 = iwPaintLod(iwPaintUv - du, 1.0);\n' +
        '        vec4 t2 = iwPaintLod(iwPaintUv + dv, 1.0), t3 = iwPaintLod(iwPaintUv - dv, 1.0);\n' +
        '        gTn = vec2(t0.b / max(t0.a, 1e-3) - t1.b / max(t1.a, 1e-3),\n' +
        '                   t2.b / max(t2.a, 1e-3) - t3.b / max(t3.a, 1e-3)) * (near / 3.0);\n' +
        '      }'
      )
      .replace('vec3 team = mix(uTeamA, uTeamB, tm);','if (iwDetailActive) gInkD = iwGetPlaneToFace() * gInkD;\n    vec3 team = mix(uTeamA, uTeamB, tm);')
      .replace('vec2 outN = -gradA / max(length(gradA), 1e-4);','vec2 outN = -(iwDetailActive ? (iwGetPlaneToFace() * gradA) : gradA) / max(length(gradA), 1e-4);');
    fragment=fragment.replace('uniform float uInkClock;',detailGLSL+'\nuniform float uInkClock;');
    return fragment.replace('void main() {','void main() {\n iwPrepareNativePaint();');
  }
}

const PAGE_MASK_VERTEX=`
uniform vec4 uNativeDetailPages[16];
uniform int uNativeDetailCount;
flat varying highp uint vNativePageMask;
flat varying highp float vNativeMaskPlane;
void iwSetPageMask(float plane){
 vNativeMaskPlane=plane;vNativePageMask=0u;
 if(plane<0.25||uNativeDetailCount<=0)return;
 for(int i=0;i<16;i++){
  if(i>=uNativeDetailCount)break;
  float id=uNativeDetailPages[i].w;
  if(id>=0.5&&abs(id-plane)<=0.25)vNativePageMask|=(1u<<uint(i));
 }
}
`;

const NATIVE_DETAIL_GLSL=`
uniform sampler2D uNativeDetailPaint;
uniform vec4 uNativeDetailPages[16];
uniform vec4 uNativeDetailU[16],uNativeDetailV[16];
uniform int uNativeDetailCount;
uniform float uNativeBaseSize,uNativeBasePpm;
varying float vNativeDetailPlane;
vec2 iwPaintUv,iwPaintDx,iwPaintDy;
float iwPaintSize,iwPaintTexel,iwPaintPpm;
bool iwDetailActive=false,iwNearActive=false,iwHasCorners=false,iwPlaneToFaceReady=false;
mat2 iwPlaneToFace=mat2(1.0);
vec3 iwBestU=vec3(0.0),iwBestV=vec3(0.0);
vec4 iwC00,iwC10,iwC01,iwC11;
void iwPrepareNativePaint(){
 iwDetailActive=false;iwNearActive=false;iwHasCorners=false;iwPlaneToFaceReady=false;
 iwPaintUv=vPaintUv;iwPaintSize=uNativeBaseSize;iwPaintTexel=1.0/uNativeBaseSize;iwPaintPpm=uNativeBasePpm;
#ifndef IW_NATIVE_DETAIL_STENCIL
 vec2 baseDx=dFdx(vPaintUv),baseDy=dFdy(vPaintUv);
 vec3 worldDx=dFdx(vWPos),worldDy=dFdy(vWPos);
 iwPaintDx=baseDx;iwPaintDy=baseDy;
#else
 iwPaintDx=vec2(0.0);iwPaintDy=vec2(0.0);
#endif
 bool found=false;vec2 bestPoint=vec2(0.0),bestSlot=vec2(0.0);vec3 bestU=vec3(0.0),bestV=vec3(0.0);
 // A page holds only its own plane group's ink: use it only for that group.
 if(vNativeDetailPlane>=0.25&&uNativeDetailCount>0){
  for(int i=0;i<16;i++){
   if(i>=uNativeDetailCount)break;
   vec4 page=uNativeDetailPages[i],u=uNativeDetailU[i],v=uNativeDetailV[i];
   if(page.w<0.5||abs(page.w-vNativeDetailPlane)>0.25)continue;
   vec2 p=vec2(dot(vWPos,u.xyz)-u.w,dot(vWPos,v.xyz)-v.w);
   if(p.x>=0.0&&p.x<8.0&&p.y>=0.0&&p.y<8.0){
    found=true;bestPoint=p;bestSlot=vec2(mod(float(i),4.0),floor(float(i)/4.0))*256.0;bestU=u.xyz;bestV=v.xyz;break;
   }
  }
  if(found){
   iwPaintUv=(bestSlot+8.0+bestPoint*30.0)/1024.0;iwPaintSize=1024.0;iwPaintTexel=1.0/1024.0;iwPaintPpm=30.0;
#ifndef IW_NATIVE_DETAIL_STENCIL
   iwPaintDx=vec2(dot(worldDx,bestU),dot(worldDx,bestV))*30.0/1024.0;
   iwPaintDy=vec2(dot(worldDy,bestU),dot(worldDy,bestV))*30.0/1024.0;
#endif
   iwBestU=bestU;iwBestV=bestV;
   iwDetailActive=true;
  }
 }
}
mat2 iwGetPlaneToFace(){
 if(!iwDetailActive)return mat2(1.0);
 if(!iwPlaneToFaceReady){
  iwPlaneToFaceReady=true;
#ifndef IW_NATIVE_DETAIL_STENCIL
  vec3 iwTf0=vFaceTan-vWNorm*dot(vFaceTan,vWNorm);
  float iwTfL=dot(iwTf0,iwTf0);
  vec3 iwTf=iwTfL>1e-6?iwTf0*inversesqrt(iwTfL):iwBestU;
  vec3 iwBf=cross(vWNorm,iwTf);
  iwPlaneToFace=mat2(dot(iwBestU,iwTf),dot(iwBestU,iwBf),dot(iwBestV,iwTf),dot(iwBestV,iwBf));
#else
  iwPlaneToFace=mat2(1.0);
#endif
 }
 return iwPlaneToFace;
}
// Only complete fine pages are published. All other tiles use the base atlas,
// with the ordinary base coordinates and one texture source per sample.
vec4 iwPaintSample0(vec2 uv){
 if(!iwDetailActive)return textureLod(uPaint,uv,0.0);
 return textureLod(uNativeDetailPaint,uv,0.0);
}
vec4 iwPaintSample(vec2 uv){
 if(!iwDetailActive)return texture2D(uPaint,uv);
 return texture2D(uNativeDetailPaint,uv);
}
vec4 iwPaintLod(vec2 uv,float lod){
 if(lod<0.5)return iwPaintSample0(uv);
 if(lod>=1.5){
  if(!iwNearActive)return vec4(0.0);
  vec2 o=vec2(1.5*iwPaintTexel);
  iwC00=iwPaintSample0(uv-o);
  iwC10=iwPaintSample0(uv+vec2(o.x,-o.y));
  iwC01=iwPaintSample0(uv+vec2(-o.x,o.y));
  iwC11=iwPaintSample0(uv+o);
  iwHasCorners=true;
  return 0.25*(iwC00+iwC10+iwC01+iwC11);
 }
 if(!iwNearActive)return vec4(0.0);
 vec2 o=vec2(0.5*iwPaintTexel);
 return 0.25*(iwPaintSample0(uv-o)+iwPaintSample0(uv+vec2(o.x,-o.y))+iwPaintSample0(uv+vec2(-o.x,o.y))+iwPaintSample0(uv+o));
}
vec4 iwPaintGrad(vec2 uv,vec2 dx,vec2 dy){
 if(!iwDetailActive)return textureGrad(uPaint,uv,dx,dy);
 return textureGrad(uNativeDetailPaint,uv,dx,dy);
}
`;
