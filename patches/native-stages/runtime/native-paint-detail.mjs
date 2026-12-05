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
// Metres of selection hysteresis for resident pages: half a page, so motion
// inside one page's width cannot change which pages hold the 16 slots.
const RESIDENT_HOLD = SIDE / 2;
const GUARD = PAD / NATIVE_DETAIL_PPM;
const floorSurface = f => f?.triangles && f.turf;

// Detail pages belong to a static plane group, and every ink-overlay vertex
// carries its group id (nativeDetailPlane). The shader uses a page only when
// the ids match. Source charts split one physical floor by object and tile,
// with chart u axes and plane offsets that differ by a few millimetres. The
// former per-chart key plus a 6 mm shader distance test let a fragment sample
// another chart's page, which never received this chart's ink, so painted
// floor looked unpainted wherever the camera made that page resident.
// Groups join floor charts whose normals agree (dot > PLANE_COS, the former
// shader test) and whose plane offsets lie within PLANE_GAP (above the 2.4 mm
// source chart plane error), transitively, in source face order.
const PLANE_GAP = 0.003, PLANE_COS = 0.9999;
const detailPlaneCache = new WeakMap();
/** Map face -> {id,key,n,u,v,d}; ids start at 1 (0 = no detail page). */
export function nativeDetailPlanes(level) {
  const faces = level?.faces;
  if (!Array.isArray(faces)) return null;
  const cached = detailPlaneCache.get(level);
  if (cached && cached.faces === faces && cached.count === faces.length) return cached.byFace;
  const items = [];
  for (const f of faces) {
    if (!floorSurface(f) || !f.n || !f.u || !f.v || !f.origin) continue;
    const d = f.origin.x * f.n.x + f.origin.y * f.n.y + f.origin.z * f.n.z;
    if (!Number.isFinite(d) || !Number.isFinite(f.n.x + f.n.y + f.n.z)) continue;
    items.push({ f, d });
  }
  const parent = Int32Array.from(items, (_, i) => i);
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  // Every pair within PLANE_GAP in offset is visited once through the d-sorted window.
  const order = Uint32Array.from(items, (_, i) => i).sort((a, b) => items[a].d - items[b].d || a - b);
  for (let at = 0; at < order.length; at++) {
    const i = order[at], { f, d } = items[i];
    for (let next = at + 1; next < order.length; next++) {
      const j = order[next];
      if (items[j].d - d >= PLANE_GAP) break;
      const g = items[j].f;
      if (f.n.x * g.n.x + f.n.y * g.n.y + f.n.z * g.n.z > PLANE_COS) {
        const a = find(i), c = find(j);
        if (a !== c) parent[Math.max(a, c)] = Math.min(a, c);
      }
    }
  }
  // The earliest source face of each group fixes its id and page basis.
  const byFace = new Map(), planes = new Map();
  for (let i = 0; i < items.length; i++) {
    const root = find(i);
    let plane = planes.get(root);
    if (!plane) { const { f, d } = items[root]; plane = { id: planes.size + 1, key: 'p' + (planes.size + 1), u: f.u, v: f.v, n: f.n, d }; planes.set(root, plane); }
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

export function enableNativePaintDetail(paint) {
  if (paint.nativeDetail) return paint.nativeDetail;
  if (!paint.level?.native || !paint.mat || !paint.renderer?.getContext || !paint._emitGrowth) return null;
  return paint.nativeDetail = new NativePaintDetail(paint);
}
// The overlay geometry builder reaches the same static groups through its existing import.
enableNativePaintDetail.planes = nativeDetailPlanes;

export class NativePaintDetail {
  constructor(paint) {
    this.paint = paint;
    this.pages = new Map(); this.records = new WeakMap(); this.serial = 0;
    this.planes = new Map(); this.planeByFace = new WeakMap();
    this.slots = Array(SLOTS).fill(null); this.dirtySelection = true;
    this.focus = new THREE.Vector3(); this.selectionKey = '';
    this.uniforms = {
      uNativeDetailPaint: { value: null },
      uNativeDetailPages: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4()) },
      uNativeDetailU: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4()) },
      uNativeDetailV: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4()) },
      uNativeDetailCount: { value: 0 },
      uNativeBaseSize: { value: paint.size }, uNativeBasePpm: { value: paint.ppm },
    };
    this.enabled = true;
    this.emit = paint._emitGrowth;
    const detail = this, release = paint._releaseSplatGrowth, clear = paint.clear, dispose = paint.dispose, flush = paint.flush;
    paint._emitGrowth = function(g, tn, dT, dripOnly, bodyOnly) {
      const result = detail.emit.apply(this, arguments);
      if (!dripOnly) detail.record(g, tn, dT);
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
    this._savedColor=new THREE.Color();this._savedViewport=new THREE.Vector4();this._savedScissor=new THREE.Vector4();
    this._projectionCache=new Map();this._projectionBytes=0;
    this.target = new THREE.WebGLRenderTarget(NATIVE_DETAIL_SIZE, NATIVE_DETAIL_SIZE, {
      format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false,
    });
    this.uniforms.uNativeDetailPaint.value = this.target.texture;
    paint.renderer.initRenderTarget?.(this.target);
    this.material = paint.mat.clone(); this.material.uniforms = paint.mat.uniforms;
    this.material.toneMapped = false;
    this.geometry = new THREE.BufferGeometry();
    this.arrays = {};
    for (const [name, size] of [['aPos',2],['aLocal',3],['aSplat',4],['aStretch',3],['aGrow',4]]) {
      const array = this.arrays[name] = new Float32Array(VERTEX_LIMIT * size);
      this.geometry.setAttribute(name, new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage));
    }
    this._attrList = Object.values(this.geometry.attributes);
    this._uploadRanges = this._attrList.map(() => ({ start: 0, count: 0 }));
    this._slotStarts = new Int32Array(SLOTS);
    this._slotCounts = new Int32Array(SLOTS);
    this._slotClear = new Uint8Array(SLOTS);
    this._batchSlot = -1;
    this.mesh = new THREE.Mesh(this.geometry, this.material); this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.mesh); this.camera = new THREE.Camera();
    this.vertexCount = 0;
    this.triangle = new Float64Array(20);
    this.clip = new Float64Array(28);
    this.clear();
  }

  record(g, tn, dT) {
    if (this.disposed || !g.entries?.length || !Number.isFinite(g.R) || g.R<=0) return;
    let record = this.records.get(g);
    if (!record || record.g.R !== g.R || record.g.seed !== g.seed || record.g.kind !== g.kind || record.g.team !== g.team || record.entryLength !== g.entries.length) {
      // No actor, pooled growth object or mutable entry array survives here.
      const step = g.entryStride === 8 ? 8 : 7, entries = [];
      for (let i = 0; i < g.entries.length; i += step)
        if (floorSurface(g.entries[i])) entries.push(...g.entries.slice(i, i + step));
      if (!entries.length) return;
      record = { id: ++this.serial, entryLength: g.entries.length, tn, dT, pages: [],
        g: { R:g.R, seed:g.seed, kind:g.kind, team:g.team, dripDur:0,
          entries, entryStride:step, entryRadius:g.entryRadius, paintOrder:0, netOrderId:0 } };
      this.records.set(g, record);
      this.sink._pushQuad = (f,u0,u1,v0,v1) => this.index(record, f, u0,u1,v0,v1);
      this.emit.call(this.sink, record.g, 3, 1, false);
    }
    record.tn = Math.max(record.tn, tn); record.dT = Math.max(record.dT, dT);
    for (const page of record.pages) if (page.slot >= 0 && page.records.has(record.id)) page.pending.set(record.id, record);
  }

  index(record, f, u0,u1,v0,v1) {
    if(!Number.isFinite(u0+u1+v0+v1))return;
    u0=Math.max(0,u0);u1=Math.min(f.su,u1);v0=Math.max(0,v0);v1=Math.min(f.sv,v1);
    if (u1<=u0 || v1<=v0) return;
    let plane=this.planeByFace.get(f);
    if(!plane){
      // A face outside the static groups has no overlay id; it keeps the coarse atlas.
      plane=nativeDetailPlanes(this.paint.level)?.get(f);
      if(!plane)return;
      this.planeByFace.set(f,plane);
    }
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
        page={key,x:x*SIDE,z:z*SIDE,plane,center,records:new Map(),pending:new Map(),slot:-1,ready:false};this.pages.set(key,page);this.dirtySelection=true;
      }
      if(!page.records.has(record.id)){while(page.records.size>=MAX_PAGE_RECORDS){const oldestId=page.records.keys().next().value;page.records.delete(oldestId);page.pending.delete(oldestId);}page.records.set(record.id,record);record.pages.push(page);}
    }
  }

  select() {
    const p=this.paint.viewPos || G.camera?.position || this.focus, key=Math.floor(p.x/2)+','+Math.floor(p.y/2)+','+Math.floor(p.z/2);
    if(!this.dirtySelection && key===this.selectionKey)return;
    this.dirtySelection=false;this.selectionKey=key;
    const pages=[...this.pages.values()],score=new Map();
    // A resident page keeps a fixed head start. Without it, a camera moving
    // across the nearest-SLOTS boundary swaps the same two pages every step;
    // each swap clears and replays a whole page, and the entering page shows
    // the coarse atlas until its replay completes.
    for(const page of pages){const d=Math.sqrt(page.center.distanceToSquared(p));score.set(page,page.slot>=0?d-RESIDENT_HOLD:d);}
    pages.sort((a,b)=>score.get(a)-score.get(b));
    const selected=new Set(pages.slice(0,SLOTS));
    for(let i=0;i<SLOTS;i++)if(this.slots[i]&&!selected.has(this.slots[i])){
      const old=this.slots[i];old.slot=-1;old.ready=false;old.pending.clear();this.slots[i]=null;
    }
    for(const page of selected)if(page.slot<0){
      const slot=this.slots.indexOf(null);page.slot=slot;page.ready=false;page.needsClear=true;
      page.pending=new Map(page.records);this.slots[slot]=page;
    }
  }

  _publishPage(i) {
    const page=this.slots[i],uniform=this.uniforms.uNativeDetailPages.value[i];
    if(page&&!page.pending.size&&!page.needsClear)page.ready=true;
    if(page?.ready){
      const {n,u,v,id}=page.plane;uniform.set(n.x,n.y,n.z,id);
      this.uniforms.uNativeDetailU.value[i].set(u.x,u.y,u.z,page.x);
      this.uniforms.uNativeDetailV.value[i].set(v.x,v.y,v.z,page.z);
      return true;
    }
    uniform.set(0,0,0,0);
    return false;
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
      renderer.setScissor(x, y, NATIVE_DETAIL_TILE, NATIVE_DETAIL_TILE);
      renderer.setScissorTest(true);
      if (needsClear) { renderer.clear(true, false, false); this._slotClear[i] = 0; }
      if (count > 0) {
        this.geometry.setDrawRange(this._slotStarts[i], count);
        renderer.render(this.scene, this.camera);
        this._slotCounts[i] = 0;
      }
    }
    this.vertexCount = 0;
  }

  flush() {
    if(this.disposed || globalThis.document?.hidden)return;
    this.uniforms.uNativeBaseSize.value=this.paint.size;this.uniforms.uNativeBasePpm.value=this.paint.ppm;
    if(!this.enabled){
      for(const value of this.uniforms.uNativeDetailPages.value)value.set(0,0,0,0);
      this.uniforms.uNativeDetailCount.value=0;
      return;
    }
    this.select();
    let hasWork=false;
    for(const page of this.slots)if(page&&(page.needsClear||page.pending.size)){hasWork=true;break;}
    // Uniforms must still follow selection/enable changes while idle, but no
    // target, viewport, clear colour or scissor state needs a round trip.
    if(!hasWork){
      let activeCount=0;
      for(let i=0;i<SLOTS;i++)if(this._publishPage(i))activeCount=i+1;
      this.uniforms.uNativeDetailCount.value=activeCount;
      return;
    }
    const renderer=this.paint.renderer, previous=renderer.getRenderTarget(),
      face=renderer.getActiveCubeFace?.()||0,mip=renderer.getActiveMipmapLevel?.()||0,
      auto=renderer.autoClear, color=renderer.getClearColor(this._savedColor),alpha=renderer.getClearAlpha();
    const viewport=renderer.getViewport(this._savedViewport),scissor=renderer.getScissor(this._savedScissor),scissorTest=renderer.getScissorTest();
    let budget=RECORD_BUDGET;
    try{
      renderer.autoClear=false;renderer.setClearColor(0,0);renderer.setRenderTarget(this.target);
      this.sink._pushQuad=this._drawTriangles;
      this.vertexCount=0;this._slotClear.fill(0);this._slotCounts.fill(0);
      let activeCount=0;
      for(let i=0;i<SLOTS;i++){
        const page=this.slots[i];
        if(page&&(page.needsClear||(page.pending.size&&budget>0))){
          if(page.needsClear){this._slotClear[i]=1;page.needsClear=false;}
          this.drawing=page;
          this._batchSlot=i;
          this._slotStarts[i]=this.vertexCount;
          for(const [id,record]of page.pending){
            if(budget<=0)break;
            this.emit.call(this.sink,record.g,record.tn,record.dT,false);
            page.pending.delete(id);budget--;
          }
          this._slotCounts[i]=this.vertexCount-this._slotStarts[i];
          this._batchSlot=-1;
        }
        if(this._publishPage(i))activeCount=i+1;
      }
      this.uniforms.uNativeDetailCount.value=activeCount;
      this._flushBatch(renderer);
    }finally{
      this._batchSlot=-1;this.drawing=null;renderer.setRenderTarget(previous,face,mip);renderer.setViewport(viewport);
      renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);renderer.setClearColor(color,alpha);renderer.autoClear=auto;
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
        if(this._batchSlot>=0){
          this._slotCounts[this._batchSlot]=this.vertexCount-this._slotStarts[this._batchSlot];
          this._flushBatch(this.paint.renderer,this._batchSlot);
          this._slotStarts[this._batchSlot]=0;
        }else{
          this.draw();
        }
      }
      const src=inside?points:this.clip,start=inside?base:0;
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
      }
    }
  }

  draw() {
    if(!this.vertexCount)return;
    this._uploadAttributes(this.vertexCount);
    this.geometry.setDrawRange(0,this.vertexCount);this.paint.renderer.render(this.scene,this.camera);this.vertexCount=0;
  }

  clear() {
    this.pages.clear();this.records=new WeakMap();this.slots.fill(null);this.dirtySelection=true;this.serial=0;
    this.planes.clear();this.planeByFace=new WeakMap();
    this._projectionCache.clear();this._projectionBytes=0;
    this.uniforms.uNativeDetailCount.value=0;
    for(const value of this.uniforms.uNativeDetailPages.value)value.set(0,0,0,0);
  }

  dispose() {
    if(this.disposed)return;this.disposed=true;this.clear();this.restore();
    this.target.dispose();this.geometry.dispose();this.material.dispose();this.paint.nativeDetail=null;
  }

  decorate(fragment, stencil=false) {
    if(stencil)return fragment+NATIVE_DETAIL_GLSL+'\nvoid main(){iwPrepareNativePaint();if(iwPaintSample(iwPaintUv).a<0.015)discard;gl_FragColor=vec4(0.0);}';
    fragment=fragment.replace(/\bvPaintUv\b/g,'iwPaintUv').replace('varying vec2 iwPaintUv;','varying vec2 vPaintUv;')
      .replace(/\buAtlasSize\b/g,'iwPaintSize').replace('uniform float iwPaintSize;','uniform float uAtlasSize;')
      .replace(/\buTexel\b/g,'iwPaintTexel').replace('uniform float iwPaintTexel;','uniform float uTexel;')
      .replace(/\buPpm\b/g,'iwPaintPpm').replace('uniform float iwPaintPpm;','uniform float uPpm;')
      .replaceAll('textureGrad(uPaint,','iwPaintGrad(').replaceAll('textureLod(uPaint,','iwPaintLod(').replaceAll('texture2D(uPaint,','iwPaintSample(')
      .replace('vec2 pdx = dFdx(iwPaintUv), pdy = dFdy(iwPaintUv);','vec2 pdx = iwPaintDx, pdy = iwPaintDy;');
    fragment=fragment.replace('uniform float uInkClock;',NATIVE_DETAIL_GLSL+'\nuniform float uInkClock;');
    return fragment.replace('void main() {','void main() {\n iwPrepareNativePaint();');
  }
}

const NATIVE_DETAIL_GLSL=`
uniform sampler2D uNativeDetailPaint;
uniform vec4 uNativeDetailPages[16];
uniform vec4 uNativeDetailU[16],uNativeDetailV[16];
uniform int uNativeDetailCount;
uniform float uNativeBaseSize,uNativeBasePpm;
varying float vNativeDetailPlane;
vec2 iwPaintUv,iwPaintDx,iwPaintDy;
float iwPaintSize,iwPaintTexel,iwPaintPpm;
bool iwDetailActive=false;
void iwPrepareNativePaint(){
 iwPaintUv=vPaintUv;iwPaintSize=uNativeBaseSize;iwPaintTexel=1.0/uNativeBaseSize;iwPaintPpm=uNativeBasePpm;
 vec2 baseDx=dFdx(vPaintUv),baseDy=dFdy(vPaintUv);
 vec3 worldDx=dFdx(vWPos),worldDy=dFdy(vWPos);
 iwPaintDx=baseDx;iwPaintDy=baseDy;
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
   iwPaintDx=vec2(dot(worldDx,bestU),dot(worldDx,bestV))*30.0/1024.0;
   iwPaintDy=vec2(dot(worldDy,bestU),dot(worldDy,bestV))*30.0/1024.0;iwDetailActive=true;
  }
 }
}
// The fine page owns the edge, but it holds only ink replayed through its own
// records. Ink that reached the atlas by another path (or a page whose replay
// lost a record) left a resident page at alpha 0 over clearly inked floor, so
// moving made painted floor look bare. Solid coarse coverage (well inside the
// atlas edge, whose half-alpha marks the true boundary) is kept as a floor.
vec4 iwCombinePaint(vec4 fine,vec4 coarse){
 if(!(coarse.a>0.00001))return fine;
 float a=max(fine.a,coarse.a*smoothstep(0.55,0.9,coarse.a));
 return vec4(coarse.rgb*(a/coarse.a),a);
}
vec2 iwCoarseUV(vec2 uv){return vPaintUv+(uv-iwPaintUv)*(uNativeBasePpm/30.0)*(1024.0/uNativeBaseSize);}
vec4 iwPaintSample(vec2 uv){
 if(!iwDetailActive)return texture2D(uPaint,uv);
 vec4 coarse=texture2D(uPaint,iwCoarseUV(uv));
 if(coarse.a>=0.9999)return coarse;
 return iwCombinePaint(texture2D(uNativeDetailPaint,uv),coarse);
}
vec4 iwPaintLod(vec2 uv,float lod){
 if(!iwDetailActive)return textureLod(uPaint,uv,lod);
 vec4 coarse=textureLod(uPaint,iwCoarseUV(uv),0.0);
 if(coarse.a>=0.9999)return coarse;
 return iwCombinePaint(textureLod(uNativeDetailPaint,uv,0.0),coarse);
}
vec4 iwPaintGrad(vec2 uv,vec2 dx,vec2 dy){
 if(!iwDetailActive)return textureGrad(uPaint,uv,dx,dy);
 float k=(uNativeBasePpm/30.0)*(1024.0/uNativeBaseSize);
 vec4 coarse=textureGrad(uPaint,iwCoarseUV(uv),dx*k,dy*k);
 if(coarse.a>=0.9999)return coarse;
 return iwCombinePaint(textureGrad(uNativeDetailPaint,uv,dx,dy),coarse);
}
`;
