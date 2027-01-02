import * as THREE from 'three';
import { Level } from '../../../src/world/level.js';
import { nativeInkGeometry, isNativeGhostVisual } from './native-render.mjs';
import { TriangleWorld } from './triangle-world.mjs';
import { assertSourceTerrainObjects } from './source-terrain-contract.mjs';
import { classifyNativeDecorPolicy } from './native-decor.mjs';
import {applyNativeSurfacePolicy} from './native-surface-policy.mjs';
import { restoreSolidPlates } from './native-solid-plates.mjs';
import { NativePhysics, THIN_TRIM_PAINT_DEPTH } from './native-physics.mjs';
import { nativeDetailPlanes, restoreNativeDetailPlanes } from './native-paint-detail.mjs';
import { bitAt, bitBytes, takeTurfPack, turfPlaneColumns, noteRestoredTurfPack, admitWorkerTurfPack, workerTurfPack, usedTurfPack } from './turf-precompute.mjs';
import { PLAYER } from '../../../src/config.js';
const DOWN = new THREE.Vector3(0,-1,0), UP = new THREE.Vector3(0,1,0);
const UNDERTOW_SHOT_TRIM='FldObj_Temple01_PntSet_pCube22110_1__PillarBase00';
const UNDERTOW_SHOT_FLOOR='FldObj_Temple01_PntSet_mesh01_low143_1__Object00';
const SHOT_COINCIDENCE=0.001;
// Source face tints are immutable; dynamic object colors retain separate owners.
const SOURCE_NEUTRAL_COLOR = Object.freeze(new THREE.Color('#bfc3c6'));

// Display-only source decals that hug a paintable surface (tape, graffiti and
// painted marks laid a few millimetres over a floor or wall) were drawn as
// ordinary opaque meshes. The ink overlay lies on the collision surface just
// behind them, so painted, swimmable floor looked bare wherever such a cover
// lay over it. In Splatoon 3 ink covers floor markings.
//
// A display-only object (not collidable, not background, not glass) is split
// per triangle: a triangle lying within UNDERLAY_GAP in front of a paintable
// source triangle facing the same way is drawn after the opaque stage without
// writing depth. Nothing can lie between it and the surface it hugs, so the
// ink overlay draws over it; the object's other triangles are unchanged.
// Decal offsets measured on Scorch Gorge: tape and graffiti sit within ~15 mm
// of their surface; cloth and light covers stand 15-60 mm off and stay opaque.
const UNDERLAY_GAP = 0.015;
const UNDERLAY_PARALLEL = 0.9;
// Physics lets a player swim over a thin non-paintable floor plate when an
// inkable floor lies within THIN_TRIM_PAINT_DEPTH below it. The ink sits on that lower floor,
// so such a plate must draw under the ink too: swimmable floor never looks bare.
const TRIM_MIN_AREA = 1;
// Interior points of a plate triangle (barycentric): centroid and toward each corner.
const TRIM_OPTIONS = Object.freeze({ minNormalY: .68 });
const TRIM_SAMPLES = [[1/3,1/3,1/3],[2/3,1/6,1/6],[1/6,2/3,1/6],[1/6,1/6,2/3]];

/** Generator: sets `o.inkUnderlayMask` (Uint8Array per display triangle, or null). */
function* classifyInkUnderlays(level, data, reuseHit=false) {
  const world = level?.triangleWorld, m = data?.manifest, V = data?.vertices, I = data?.indices, face = data?.triangleFace;
  if (!world || !m?.objects || !V || !I || !face || typeof world.ray !== 'function') return 0;
  // No source triangle means nothing to hug, and an empty BVH has no traversable root.
  if (!(world.triangleCount > 0) || !face.some(f => f >= 0)) return 0;
  const normals = world.normals, O = new THREE.Vector3(), D = new THREE.Vector3();
  const rayOut=reuseHit?{point:new THREE.Vector3(),normal:new THREE.Vector3()}:null;
  let marked = 0, work = 0;
  for (let oi = 0; oi < m.objects.length; oi++) {
    const o = m.objects[oi];
    if (o.inkUnderlayMask !== undefined) { if (o.inkUnderlayMask) marked++; continue; }
    o.inkUnderlayMask = null;
    const trim = o.collidable && !level._nonCollidableDecor?.[oi];
    if (!o.active || (trim && (o.paintable || o.grate)) || o.background || o.glass || /_Water$/.test(o.material || '') || isNativeGhostVisual(o, m.materials?.[o.material])) continue;
    const mask = new Uint8Array(Math.floor(o.ic / 3));
    let count = 0, area = 0;
    for (let t = 0; t < mask.length; t++) {
      if (++work % 512 === 0) yield;
      const k = o.io + t * 3, a = (o.vo + I[k]) * 8, b = (o.vo + I[k + 1]) * 8, c = (o.vo + I[k + 2]) * 8;
      const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2];
      const vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz);
      if (!(length > 1e-12)) continue;
      nx /= length; ny /= length; nz /= length;
      if (trim) {
        // Vertex normals face outward: skip undersides resting on the floor.
        if (Math.abs(ny) < TRIM_OPTIONS.minNormalY || V[a + 4] + V[b + 4] + V[c + 4] <= 0) continue;
        for (const [p, q, r] of TRIM_SAMPLES) {
          O.set(V[a] * p + V[b] * q + V[c] * r, V[a + 1] * p + V[b + 1] * q + V[c + 1] * r - .001, V[a + 2] * p + V[b + 2] * q + V[c + 2] * r);
          const hit = world.ray(O, DOWN, THIN_TRIM_PAINT_DEPTH, TRIM_OPTIONS, rayOut);
          if (hit && face[hit.triangle] >= 0 && (world.flags[hit.triangle] & 2)) { mask[t] = 1; count++; area += length / 2; break; }
        }
        continue;
      }
      const cx = (V[a] + V[b] + V[c]) / 3, cy = (V[a + 1] + V[b + 1] + V[c + 1]) / 3, cz = (V[a + 2] + V[b + 2] + V[c + 2]) / 3;
      // Display triangles are double sided: look behind either face.
      for (const s of [1, -1]) {
        D.set(-nx * s, -ny * s, -nz * s);
        O.set(cx - D.x * 0.002, cy - D.y * 0.002, cz - D.z * 0.002);
        const hit = rayOut?world.ray(O,D,UNDERLAY_GAP+0.002,undefined,rayOut):world.ray(O, D, UNDERLAY_GAP + 0.002);
        if (!hit || face[hit.triangle] < 0) continue;
        const i = hit.triangle * 3;
        if (-(normals[i] * D.x + normals[i + 1] * D.y + normals[i + 2] * D.z) > UNDERLAY_PARALLEL) { mask[t] = 1; count++; break; }
      }
    }
    // Every split object costs a draw call; bolt heads and corners do not earn one.
    if (count && (!trim || area >= TRIM_MIN_AREA)) {
      o.inkUnderlayMask = mask;
      if (trim) {
        // Retain only the triangles the display really draws under ink. The
        // static Worker projection shares the manifest but no display mesh.
        const footprint = new Float32Array(count * 9);
        let index = 0;
        for (let t = 0; t < mask.length; t++) if (mask[t]) {
          const k = o.io + t * 3;
          for (let j = 0; j < 3; j++) {
            const v = (o.vo + I[k + j]) * 8;
            footprint[index++] = V[v]; footprint[index++] = V[v + 1]; footprint[index++] = V[v + 2];
          }
        }
        o.inkTrimFootprint = footprint;
      }
      marked++;
    }
  }
  return marked;
}

// Turf War judge eligibility for source floor cells. Splatoon 3 counts the
// floor a player can actually ink; the source chart mask marks every 0.25 m
// cell that any chart triangle merely grazes, on every upward source face.
// Measured on Hagglefish (8 players, ~20 s): 249,161 eligible cells (~15,600
// m2) put ~780 m2 of real ink at 2.8 % per team. A cell is kept out of the
// judge (it still takes, shows and swims ink) when:
//  - its centre lies outside the chart's own triangles: the paint grid owns
//    cells by centre, so a grazed boundary cell counted a full cell of area
//    that the paint could rarely reach, and neighbouring charts both kept it;
//  - an earlier coplanar floor chart already contains its centre (kitbashed
//    objects stack the same floor several times);
//  - the surface is covered within TURF_COVER by a surface facing the same way
//    (a slab laid over the floor), except a thin non-paintable trim whose
//    foot support inherits that same floor, or the cell lies inside a closed source
//    solid (its up and horizontal rays all leave through back faces);
//  - its centre lies outside the arena bounds or at/below the water surface.
const TURF_COVER = 0.08, TURF_INSIDE_REACH = 24, TURF_PROBE = 0.06;
// Move past the underside by more than TriangleWorld's 10 μm self-intersection cutoff.
const TURF_LAYER_STEP = .00002;
const TURF_RAY = Object.freeze({});
const TURF_SIDES = [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]];
function showsTrimUnderlay(footprint,x,y,z){
 if(!footprint)return false;
 for(let j=0;j<footprint.length;j+=9){
  const px=footprint[j],py=footprint[j+1],pz=footprint[j+2];
  const ux=footprint[j+3]-px,uz=footprint[j+5]-pz,vx=footprint[j+6]-px,vz=footprint[j+8]-pz;
  const det=ux*vz-uz*vx;if(Math.abs(det)<1e-9)continue;
  const dx=x-px,dz=z-pz,u=(dx*vz-dz*vx)/det,v=(ux*dz-uz*dx)/det;
  // Allow only floating-point edge error on this exact projected triangle.
  if(u>=-1e-5&&v>=-1e-5&&u+v<=1+1e-5&&
     Math.abs(py+u*(footprint[j+4]-py)+v*(footprint[j+7]-py)-y)<.002)return true;
 }
 return false;
}
function* classifyTurfCells(level){
 const world=level.triangleWorld,mask=level.mask,faces=level.faces;
 const ignore=new Uint8Array(mask?.length||0);level.turfIgnore=ignore;
 if(!world||!mask||!faces?.length||!(world.triangleCount>0)||typeof world.ray!=='function')return 0;
 const B=level.bounds,waterY=level.nativeWaterY,normals=world.normals;
 const P=new THREE.Vector3(),O=new THREE.Vector3(),D=new THREE.Vector3(),hit={point:new THREE.Vector3(),normal:new THREE.Vector3()};
 const alignment=(tri,dir)=>{const t=tri*3;return normals[t]*dir.x+normals[t+1]*dir.y+normals[t+2]*dir.z;};
 const backFace=(origin,dir,far)=>{
  const h=world.ray(origin,dir,far,TURF_RAY,hit);if(!h)return -1;
  return alignment(hit.triangle,dir)>0?hit.distance:-1;
 };
 let trimPhysics,trimGround;
 const isTrim=top=>(top.flags&15)===1&&normals[top.triangle*3+1]>=TRIM_OPTIONS.minNormalY&&
   !level._nativeDryTriangles?.has(top.triangle)&&top.point.y-P.y<=THIN_TRIM_PAINT_DEPTH+.001;
 const trimInheritsFace=(upper,f)=>{
  // Match the playable cap in this cell's vertical column, not just the
  // nearest triangle along an angled lower face normal. Both runtimes have
  // static collision data, even when the Worker has no display buffers.
  if(!isTrim(upper))return false;
  const objectId=upper.object,object=level.manifest.objects[objectId];
  if(!object?.inkTrimFootprint||!object.active||!object.collidable||object.paintable||object.grate||object.glass||object.background||
     /_Water$/.test(object.material||''))return false;
  const cap=world.ray(O.set(P.x,P.y+.002,P.z),UP,THIN_TRIM_PAINT_DEPTH,TURF_RAY,hit);
  if(!cap||cap.object!==objectId||alignment(cap.triangle,UP)<=0||!isTrim(cap))return false;
  const y=cap.point.y;
  if(!showsTrimUnderlay(object.inkTrimFootprint,P.x,y,P.z))return false;
  // Do not expose turf inside fixtures or immediately beneath another roof.
  if(world.ray(O.set(P.x,y+.001,P.z),UP,PLAYER.height,TURF_RAY,hit))return false;
  if(!trimPhysics){trimPhysics=new NativePhysics(level);trimGround=trimPhysics.createGroundHit();}
  trimPhysics.groundProbe(P.x,y,P.z,.4,.35,PLAYER.footRadius,trimGround);
  if(!trimGround.hit||Math.abs(trimGround.y-y)>=.002||trimGround.face!==f.id)return false;
  const bodyFits=(x,y,z)=>trimPhysics.bodyFits(O.set(x,y,z),PLAYER.radius,PLAYER.stepUp,PLAYER.height)||
   trimPhysics.bodyFits(O.set(x,y,z),PLAYER.radius,PLAYER.squidBodyLift,PLAYER.squidHeight,true);
  if(bodyFits(P.x,y,P.z))return true;
  // A valid trim cell next to a wall can still be painted from its open
  // edge. Require a real stance within one body radius on the same chart
  // and an unobstructed segment across that surface, not just empty sky.
  for(const direction of TURF_SIDES){
   const [dx,,dz]=direction,x=P.x+dx*PLAYER.radius,z=P.z+dz*PLAYER.radius;
   trimPhysics.groundProbe(x,y,z,.4,.35,PLAYER.footRadius,trimGround);
   if(trimGround.hit&&trimGround.face===f.id&&Math.abs(trimGround.y-y)<=THIN_TRIM_PAINT_DEPTH+.001&&
      bodyFits(x,trimGround.y,z)&&!world.ray(O.set(P.x,Math.max(y,trimGround.y)+.025,P.z),
        D.fromArray(direction),PLAYER.radius,TURF_RAY,hit))return true;
  }
  return false;
 };
 // Coplanar floor charts, bucketed by 4 m column, for the duplicate test.
 const planes=nativeDetailPlanes(level),columns=new Map(),column=(x,z)=>Math.floor(x/4)+','+Math.floor(z/4);
 if(planes)for(const f of faces){
  if(!f.turf)continue;const plane=planes.get(f);if(!plane)continue;
  const [lo,hi]=f.bounds;
  for(let x=Math.floor(lo[0]/4);x<=Math.floor(hi[0]/4);x++)for(let z=Math.floor(lo[2]/4);z<=Math.floor(hi[2]/4);z++){
   const key=x+','+z;let list=columns.get(key);if(!list)columns.set(key,list=[]);list.push(f);
  }
 }
 let excluded=0,work=0;
 for(const f of faces){
  if(!f.turf)continue;
  const plane=planes?.get(f),end=f.grid+f.nu*f.nv;
  for(let k=f.grid;k<end;k++){
   if(!mask[k])continue;
   if(++work%256===0)yield;
   const local=k-f.grid,i=local%f.nu,j=(local-i)/f.nu,u=(i+.5)*f.cu,v=(j+.5)*f.cv;
   P.copy(f.origin).addScaledVector(f.u,u).addScaledVector(f.v,v);
   let out=!(P.x>=B.minX&&P.x<=B.maxX&&P.z>=B.minZ&&P.z<=B.maxZ)||P.y<=waterY||!level.containsFaceUV(f,u,v);
   if(!out&&plane){
    const list=columns.get(column(P.x,P.z));
    if(list)for(const g of list){
     if(g.id>=f.id)break;
     if(planes.get(g)!==plane)continue;
     const [lo,hi]=g.bounds;
     if(P.x<lo[0]-.01||P.x>hi[0]+.01||P.z<lo[2]-.01||P.z>hi[2]+.01||P.y<lo[1]-.01||P.y>hi[1]+.01)continue;
     if(level.containsOnFace(g,P,.002)){out=true;break;}
    }
   }
   if(!out){
    O.copy(P).addScaledVector(f.n,.002);
    const upper=world.ray(O,f.n,TURF_INSIDE_REACH,TURF_RAY,hit);
    const facing=upper?alignment(upper.triangle,f.n):0;
    const up=upper&&facing>0?upper.distance:-1;
    if(up>=0&&up<=TURF_COVER)out=!trimInheritsFace(upper,f);
    // A closed mesh has an underside: it can hide the *same* upper scoring
    // surface from the existing 8 cm upward probe. Confirm the parallel,
    // paintable cap of that exact collision object, not an unrelated roof.
    else if(upper&&facing<-.999&&upper.distance<TURF_COVER){
     const underside=upper.distance,owner=upper.object,remaining=TURF_COVER-underside-TURF_LAYER_STEP;
     if(remaining>0){
      O.copy(upper.point).addScaledVector(f.n,TURF_LAYER_STEP);
      const cap=world.ray(O,f.n,remaining,TURF_RAY,hit);
      if(cap&&cap.object===owner&&alignment(cap.triangle,f.n)>.999&&
         (cap.flags&15)===3&&faces[level.data.triangleFace[cap.triangle]]?.turf)out=true;
     }
    }
    else if(up>=0){
     O.copy(P).addScaledVector(f.n,TURF_PROBE);let inside=true;
     for(const s of TURF_SIDES){if(backFace(O,D.fromArray(s),TURF_INSIDE_REACH)<0){inside=false;break;}}
     out=inside;
    }
   }
   if(out){ignore[k]=1;excluded++;}
  }
 }
 return excluded;
}

function* restoreTurfCells(level, pack) {
 const {spec, packed} = pack;
 // Preserve both warmed caches before the first shot. An ill-shaped derived
 // table is not valid input for this level and cannot become a Worker donor.
 if(!restoreNativeDetailPlanes(level,turfPlaneColumns(spec,packed),spec.planes)){
  yield* classifyTurfCells(level);
  return;
 }
 yield;
 const ignore = new Uint8Array(spec.cells), offset = bitBytes(spec.cells);
 for (let i = 0; i < ignore.length; i++) {
  ignore[i] = bitAt(packed, i);
  if ((i & 16383) === 16383) yield;
 }
 const triangles = level.triangleWorld.triangles;
 for (let i = 0; i < spec.faces; i++) {
  if (bitAt(packed, i, offset)) level._ensureFaceUVIndex(level.faces[i], triangles);
  if ((i & 63) === 63) yield;
 }
 level.turfIgnore = ignore;
 noteRestoredTurfPack(level, pack);
}

function yieldLevelBuild(){
 return new Promise(resolve=>{
  if(typeof setTimeout==='function')setTimeout(resolve,0);
  else requestAnimationFrame(resolve);
 });
}

// Static terrain collides against exact triangles. The spatial hash and
// paint filters need the AABB and face ids, but only legacy box queries
// need the oriented frame. Share the descriptors across charts and keep
// their caches under symbols so structuredClone still sees exactly the
// original box fields. Dynamic and whole-object blocks remain independent.
const CHART=Symbol('chart'),CENTER=Symbol('center'),HALF=Symbol('half'),AXES=Symbol('axes');
const CENTER_PROPERTY={enumerable:true,configurable:true,get(){
 const f=this[CHART];
 return this[CENTER]??=f.origin.clone().addScaledVector(f.u,f.su*.5).addScaledVector(f.v,f.sv*.5);
}};
const HALF_PROPERTY={enumerable:true,configurable:true,get(){
 const f=this[CHART];
 return this[HALF]??=new THREE.Vector3(f.su*.5,0,f.sv*.5);
}};
const AXES_PROPERTY={enumerable:true,configurable:true,get(){
 const f=this[CHART];
 return this[AXES]??=[f.u,f.n,f.v];
}};
class NativeChartBlock {
 constructor(face) {
  this.id=this.nativeFace=face.id;
  const excluded=!face.paintable&&!face.nativeDrySurface;
  if(excluded)this.nativeDecorExcluded=true;
  this.aabbMin=new THREE.Vector3().fromArray(face.bounds[0]);
  this.aabbMax=new THREE.Vector3().fromArray(face.bounds[1]);
  this.solid=!excluded;
  this.paint=face.paintable;
  this.grate=this.roof=this.rail=this.perch=this.aligned=false;
  this.noNav=this.hidden=excluded;
  this.color=face.color;
  this.faces=[face.paintable?face.id:-1,-1,-1,-1,-1,-1];
  this[CHART]=face;
  this[CENTER]=this[HALF]=this[AXES]=null;
  Object.defineProperty(this,'center',CENTER_PROPERTY);
  Object.defineProperty(this,'half',HALF_PROPERTY);
  Object.defineProperty(this,'axes',AXES_PROPERTY);
 }
}

/** Compatibility with the original Level's face/grid and dynamic box contracts.
 * Static collision remains exact triangles; chart rectangles are NEVER colliders. */
export class NativeLevel extends Level {
 // Worker transfer and construction must share this bundle's verified Turf
 // receipts. Keep the existing engine facade stable rather than re-exporting
 // or loading a second copy of the receipt-bearing module.
 static workerTurfPack(level,projection,build){return workerTurfPack(level,projection,build);}
 static admitWorkerTurfPack(data,packet,build,optimization){return admitWorkerTurfPack(data,packet,build,optimization);}
 static usedTurfPack(level){return usedTurfPack(level);}
 // One live broad-phase scan proves whether any moving box can meet any of
 // the nine vertical rays. On the first possible contact keep the original
 // nine-ray path without preparing a separate candidate list.
 static queryDynamicGroundFootprint(level,world,x,z,foot){
  if(level.queryDynamicBlocks!==NATIVE_DYNAMIC_QUERY||level.blockForTriangle!==NATIVE_TRIANGLE_BLOCK
    ||world.ray!==CANONICAL_SOURCE_RAY||world.rayDownBatch!==CANONICAL_SOURCE_BATCH
    ||world.hasWalkableInBox!==CANONICAL_SOURCE_WALKABLE||world._acquireStack!==CANONICAL_SOURCE_STACK
    ||world._releaseStack!==CANONICAL_SOURCE_RELEASE||world.triangleOverlapsBounds!==CANONICAL_SOURCE_OVERLAP)return null;
  const x0=x-foot,z0=z-foot,x1=x+foot,z1=z+foot,blocks=level.blocks;
  if(!Number.isFinite(x0+x1+z0+z1))return null;
  for(let i=level.staticBlockCount;i<blocks.length;i++){
   const b=blocks[i],lo=b.aabbMin,hi=b.aabbMax;
   if(lo.x<=x1&&hi.x>=x0&&lo.z<=z1&&hi.z>=z0)return true;
  }
  return false;
 }
 constructor(data,{deferBuild=false,optimization=false}={}) {
  const m=data.manifest;
  assertSourceTerrainObjects(m);
  super({id:m.id,bounds:m.bounds,spawnPads:m.spawnPads,spawnBarrier:m.spawnBarrier,single:[],half:[],skipInitialSpatialHash:true});
  this._nativeOptimization=optimization;
  if(!deferBuild)for(const _ of this._initialize(data)){}
 }
 static async create(data,{signal,current=()=>true,optimization=false,budgetMilliseconds=4,yieldTask=yieldLevelBuild}={}) {
  const check=()=>{if(signal?.aborted||!current())throw Object.assign(new Error('Aborted'),{name:'AbortError'});};
  check();const level=new this(data,{deferBuild:true,optimization}),steps=level._initialize(data);
  let deadline=performance.now()+budgetMilliseconds;
  try{for(let step=steps.next();!step.done;step=steps.next()){
   check();if(performance.now()>=deadline){await yieldTask();check();deadline=performance.now()+budgetMilliseconds;}
  }check();return level;}finally{steps.return();}
 }
 *_initialize(data) {
  restoreSolidPlates(data);
  const surfacePolicy=applyNativeSurfacePolicy(data);
  this._nativeDryTriangles=surfacePolicy?.blocks;
  const m=data.manifest;
  this.native=true;this.manifest=m;this.data=data;this.layout.nativeSource=true;
  // Actor death checks also require missing support. Dry tiles on Barnacle
  // and Robo sit at -1.5, between the sea (-1.6) and that check (-1.45).
  this.nativeWaterY=Number.isFinite(PLAYER.waterY)?PLAYER.waterY:-Infinity;
  this.homeSuperJumpPoints=this.spawnPads.map(p=>p.clone());
  let nonCollidableDecor=null,worldData=data;
  const mats=m?.materials;
  if(m?.objects?.length&&data.flags&&data.objectIds){
   for(let i=0;i<m.objects.length;i++){
    const o=m.objects[i];
    if(!o.collidable)continue;
    const matInfo=mats&&Object.prototype.hasOwnProperty.call(mats,o.material)?mats[o.material]:undefined;
    if(classifyNativeDecorPolicy(o,matInfo)?.nonCollidable){
     if(!nonCollidableDecor)nonCollidableDecor=new Uint8Array(m.objects.length);
     nonCollidableDecor[i]=1;
    }
   }
   if(nonCollidableDecor){
    const flags=data.flags.slice(),objectIds=data.objectIds;
    for(let t=0;t<flags.length;t++)if(nonCollidableDecor[objectIds[t]])flags[t]&=~1;
    worldData={...data,flags};
   }
  }
  // Distinguish collision, rendering, ink splat, and Turf War scoring:
  // faces exclusively owned by non-collidable decor are excluded from paint
  // atlas/splat/turf while keeping visual display meshes & ink underlays intact.
  // Mixed faces retain solid terrain triangles only.
  let faceDecorMask=null;
  if(nonCollidableDecor&&data.triangleFace&&m?.faces?.length){
   faceDecorMask=new Uint8Array(m.faces.length);
   const tf=data.triangleFace,oids=data.objectIds;
   for(let t=0;t<tf.length;t++){
    const fid=tf[t];if(fid<0||fid>=m.faces.length)continue;
    faceDecorMask[fid]|=nonCollidableDecor[oids[t]]?1:2;
   }
  }
  this._nonCollidableDecor=nonCollidableDecor;
  this.triangleWorld=new TriangleWorld(worldData);this.hasRails=false;
  this.mask=data.mask;
  this.faces=[];
  for(let id=0;id<m.faces.length;id++){
   const s=m.faces[id];
   const fMask=faceDecorMask?faceDecorMask[id]:0;
   const exclusiveDecor=fMask===1;
   const mixedDecor=fMask===3;
   const dry=surfacePolicy?.faces.has(id)===true;
   const face={...s,id,block:id,...(dry?{nativeDrySurface:true}:null),
    n:new THREE.Vector3().fromArray(s.n),u:new THREE.Vector3().fromArray(s.u),v:new THREE.Vector3().fromArray(s.v),origin:new THREE.Vector3().fromArray(s.origin),
    wall:Math.abs(s.n[1])<.3,turf:!exclusiveDecor&&!dry&&s.n[1]>.7,ceiling:s.n[1]<-.5,paintable:!exclusiveDecor&&!dry,
    color:SOURCE_NEUTRAL_COLOR,pattern:0,groundedBottom:false,mural:-1,atlas:null,
   };
   if(mixedDecor&&s.triangles?.length&&data.objectIds){
    const kept=[],oids=data.objectIds;
    for(let k=0;k<s.triangles.length;k++){const ti=s.triangles[k];if(!nonCollidableDecor[oids[ti]])kept.push(ti);}
    face.triangles=ArrayBuffer.isView(s.triangles)?Uint32Array.from(kept):kept;
   }
   this.faces.push(face);
   if((id&127)===127)yield;
  }
  this.blocks=[];
  for(const f of this.faces){
   this.blocks.push(new NativeChartBlock(f));
   if((f.id&127)===127)yield;
  }
  this.objectBlock=new Int32Array(m.objects.length).fill(-1);
  for(let i=0;i<m.objects.length;i++){
   if((i&127)===127)yield;
   const o=m.objects[i];if(!o.collidable||nonCollidableDecor?.[i])continue;
   const id=this.blocks.length;this.objectBlock[i]=id;
   const lo=o.bounds[0],hi=o.bounds[1];
   this.blocks.push({id,nativeObject:i,center:new THREE.Vector3((lo[0]+hi[0])*.5,(lo[1]+hi[1])*.5,(lo[2]+hi[2])*.5),
    half:new THREE.Vector3((hi[0]-lo[0])*.5,(hi[1]-lo[1])*.5,(hi[2]-lo[2])*.5),
    axes:[new THREE.Vector3(1,0,0),new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,1)],
    aabbMin:new THREE.Vector3(...o.bounds[0]),aabbMax:new THREE.Vector3(...o.bounds[1]),
    solid:true,paint:false,grate:o.grate,roof:false,rail:false,perch:false,noNav:true,hidden:true,aligned:true,
    color:new THREE.Color('#8d9699'),faces:[-1,-1,-1,-1,-1,-1],
   });
  }
  this.staticBlockCount=this.blocks.length;
  yield;
  // Display-only covers lying on paintable surfaces are drawn under the ink overlay.
  yield* classifyInkUnderlays(this,data,this._nativeOptimization);
  this._buildHash();
  yield;
  // Turf War judge eligibility depends only on static source geometry.
  const packedTurf=Object.getPrototypeOf(this)===NativeLevel.prototype &&
    this.triangleWorld.hasCanonicalRay() ? takeTurfPack(data,this) : null;
  if(packedTurf)yield* restoreTurfCells(this,packedTurf);
  else yield* classifyTurfCells(this);
  yield;
  this._probe=new THREE.Vector3();
  this._groundHit={point:new THREE.Vector3(),normal:new THREE.Vector3()};
  this._groundOptions={minNormalY:.68};this._supportOptions={minNormalY:.68,anyHit:true,minHitY:-Infinity};
 }
 // Whole-object source boxes exist only so blockForTriangle() can name a
 // block for an uncharted collision triangle. One Fld_* terrain object spans
 // tens of metres, so its box encloses open floor and air; any legacy block
 // query (muzzle guards, OBB sweeps, rail/nav probes) read it as a solid wall
 // standing in the middle of a plaza. Keep them out of the spatial hash: exact
 // source triangles own static collision, and a query never meets the box.
 _buildHash(){
  const blocks=this.blocks;
  if(!blocks.some(b=>b?.nativeObject!==undefined||b?.nativeDecorExcluded))return super._buildHash();
  this.blocks=blocks.filter(b=>b?.nativeObject===undefined&&!b?.nativeDecorExcluded);
  try{super._buildHash();}finally{this.blocks=blocks;}
  this.blockStamp=new Uint32Array(blocks.length);
 }
 invalidateMinimapSupport(){this.minimapSupportRevision=(this.minimapSupportRevision||0)+1;}
 // Only the match Worker owns a static collision tree and a single match
 // clock. A bot can ask about the same landing several times in one step.
 // Quantization chooses a slot only. Hits require the exact three inputs.
 cacheWorkerGround(clock){
  this._workerGround={clock,world:this.triangleWorld,slots:new Float64Array(256*5).fill(NaN)};
 }
 groundHeight(x,z,yMax=50){
  if(!this.triangleWorld?.nodes||this.triangleWorld.nodes.length<8)return -Infinity;
  const yMin=this.triangleWorld.nodes[1]-1;
  if(yMax<yMin)return -Infinity;
  const cache=this._workerGround;
  if(cache&&cache.clock.advancing&&cache.world===this.triangleWorld&&cache.world.hasCanonicalRay()){
   const i=((Math.imul(x*128,31)^Math.imul(z*128,73)^Math.imul(yMax*128,113))&255)*5;
   const a=cache.slots,tick=cache.clock.ticks;
   if(a[i]===tick&&a[i+1]===x&&a[i+2]===z&&a[i+3]===yMax)return a[i+4];
   const height=this._groundHeightRay(x,z,yMax,yMin);
   a[i]=tick;a[i+1]=x;a[i+2]=z;a[i+3]=yMax;a[i+4]=height;
   return height;
  }
  return this._groundHeightRay(x,z,yMax,yMin);
 }
 _groundHeightRay(x,z,yMax,yMin){
  const hit=this.triangleWorld.ray(this._probe.set(x,yMax+.001,z),DOWN,yMax-yMin+1,this._groundOptions,this._groundHit);
  return hit?hit.point.y:-Infinity;
 }
 // Bot water guards need only one walkable support above the fall limit.
 // Keep groundHeight's exact origin/reach and triangle acceptance; ordinary
 // ground/spawn/controller callers continue to receive the nearest height.
 hasGroundAbove(x,z,yMax,minimumY){
  if(this.groundHeight!==NATIVE_GROUND_HEIGHT){
   const y=this.groundHeight(x,z,yMax);return y!==-Infinity&&!(y<minimumY);
  }
  if(!this.triangleWorld?.nodes||this.triangleWorld.nodes.length<8)return false;
  const yMin=this.triangleWorld.nodes[1]-1;
  const floorY=Number.isFinite(minimumY)?Math.max(yMin,minimumY-1e-3):yMin;
  if(yMax<floorY)return false;
  const far=Number.isFinite(minimumY)?yMax-floorY+0.002:yMax-yMin+1;
  this._supportOptions.minHitY=minimumY;
  return !!this.triangleWorld.ray(this._probe.set(x,yMax+.001,z),DOWN,far,this._supportOptions);
 }
 // These indices are pure derived data. Any later gameplay query rebuilds
 // the identical cache lazily; release only after all stage setup consumers.
 releaseFaceUVIndex(){
  let faces=0,bytes=0;
  for(const f of this.faces){const idx=f._uvIndex;if(!idx)continue;faces++;bytes+=idx.uv.byteLength+(idx.grid?.offsets.byteLength||0)+(idx.grid?.items.byteLength||0);delete f._uvIndex;}
  return {faces,bytes};
 }
 _ensureFaceUVIndex(face,verts){
  const tris=face.triangles,n=tris.length;
  let idx=face._uvIndex;
  if(idx&&idx.verts===verts&&idx.len===n)return idx;
  const uv=new Float64Array(n*6);
  const ox=face.origin.x,oy=face.origin.y,oz=face.origin.z;
  const ux=face.u.x,uy=face.u.y,uz=face.u.z,vx=face.v.x,vy=face.v.y,vz=face.v.z;
  for(let i=0;i<n;i++){
   const o=tris[i]*9,k=i*6;
   const dx0=verts[o]-ox,dy0=verts[o+1]-oy,dz0=verts[o+2]-oz;
   const dx1=verts[o+3]-ox,dy1=verts[o+4]-oy,dz1=verts[o+5]-oz;
   const dx2=verts[o+6]-ox,dy2=verts[o+7]-oy,dz2=verts[o+8]-oz;
   uv[k]=dx0*ux+dy0*uy+dz0*uz;uv[k+1]=dx0*vx+dy0*vy+dz0*vz;
   uv[k+2]=dx1*ux+dy1*uy+dz1*uz;uv[k+3]=dx1*vx+dy1*vy+dz1*vz;
   uv[k+4]=dx2*ux+dy2*uy+dz2*uz;uv[k+5]=dx2*vx+dy2*vy+dz2*vz;
  }
  let grid=null;
  if(n>16&&face.su>0&&face.sv>0){
   const cellSize=Math.max(.5,Math.sqrt((face.su*face.sv)/Math.max(1,n*.5)));
   const gw=Math.max(1,Math.min(128,Math.ceil(face.su/cellSize)));
   const gh=Math.max(1,Math.min(128,Math.ceil(face.sv/cellSize)));
   const invCu=gw/face.su,invCv=gh/face.sv,pad=1e-3;
   const counts=new Uint32Array(gw*gh);
   for(let i=0;i<n;i++){
    const k=i*6,u0=uv[k],v0=uv[k+1],u1=uv[k+2],v1=uv[k+3],u2=uv[k+4],v2=uv[k+5];
    const minU=u0<u1?(u0<u2?u0:u2):(u1<u2?u1:u2),maxU=u0>u1?(u0>u2?u0:u2):(u1>u2?u1:u2);
    const minV=v0<v1?(v0<v2?v0:v2):(v1<v2?v1:v2),maxV=v0>v1?(v0>v2?v0:v2):(v1>v2?v1:v2);
    const gx0=Math.max(0,Math.min(gw-1,Math.floor((minU-pad)*invCu)));
    const gx1=Math.max(0,Math.min(gw-1,Math.floor((maxU+pad)*invCu)));
    const gy0=Math.max(0,Math.min(gh-1,Math.floor((minV-pad)*invCv)));
    const gy1=Math.max(0,Math.min(gh-1,Math.floor((maxV+pad)*invCv)));
    for(let gy=gy0;gy<=gy1;gy++){const row=gy*gw;for(let gx=gx0;gx<=gx1;gx++)counts[row+gx]++;}
   }
   const offsets=new Uint32Array(gw*gh+1);
   for(let c=0;c<counts.length;c++)offsets[c+1]=offsets[c]+counts[c];
   const items=new Uint32Array(offsets[counts.length]);
   counts.fill(0);
   for(let i=0;i<n;i++){
    const k=i*6,u0=uv[k],v0=uv[k+1],u1=uv[k+2],v1=uv[k+3],u2=uv[k+4],v2=uv[k+5];
    const minU=u0<u1?(u0<u2?u0:u2):(u1<u2?u1:u2),maxU=u0>u1?(u0>u2?u0:u2):(u1>u2?u1:u2);
    const minV=v0<v1?(v0<v2?v0:v2):(v1<v2?v1:v2),maxV=v0>v1?(v0>v2?v0:v2):(v1>v2?v1:v2);
    const gx0=Math.max(0,Math.min(gw-1,Math.floor((minU-pad)*invCu)));
    const gx1=Math.max(0,Math.min(gw-1,Math.floor((maxU+pad)*invCu)));
    const gy0=Math.max(0,Math.min(gh-1,Math.floor((minV-pad)*invCv)));
    const gy1=Math.max(0,Math.min(gh-1,Math.floor((maxV+pad)*invCv)));
    for(let gy=gy0;gy<=gy1;gy++){const row=gy*gw;for(let gx=gx0;gx<=gx1;gx++){const c=row+gx;items[offsets[c]+counts[c]++]=i;}}
   }
   grid={gw,gh,invCu,invCv,offsets,items};
  }
  return face._uvIndex={verts,len:n,uv,grid};
 }
 /** Source audit: this Undertow pillar trim can win a coincident sphere
  * contact where the visible walkable floor is a different source triangle.
  * Return only an ink chart; never reclassify the collision or reduce its
  * blocking volume. Other objects, walls, and detached droplets stay unchanged. */
 paintFaceForCoincidentShot(hit){
  if(this.layout.id!=='undertow'||!hit?.hit||hit.face!==-1||!Number.isInteger(hit.triangle)||
     hit.triangle<0||!(hit.normal?.y>.9999))return -1;
  const world=this.triangleWorld,objects=this.manifest.objects,point=hit.point;
  const object=objects[world.objectIds[hit.triangle]];
  if(object?.name!==UNDERTOW_SHOT_TRIM||object.glass||
     (world.flags[hit.triangle]&15)!==3||!(Math.abs(world.normals[hit.triangle*3+1])>.9999))return -1;
  const x=point.x,y=point.y,z=point.z,eps=SHOT_COINCIDENCE;
  if(!Number.isFinite(x+y+z))return -1;
  const s=this._shotPaintScratch||=( {min:new THREE.Vector3(),max:new THREE.Vector3(),closest:new THREE.Vector3()} );
  let best=-1,bestDistance=Infinity,bestTriangle=Infinity;
  world.queryBox(s.min.set(x-eps,y-eps,z-eps),s.max.set(x+eps,y+eps,z+eps),id=>{
   const faceId=this.data.triangleFace[id],f=this.faces[faceId];
   if(faceId<0||!f?.paintable||!f.atlas||!f.turf||(world.flags[id]&15)!==3||
      world.normals[id*3+1]<=.9999||objects[world.objectIds[id]]?.name!==UNDERTOW_SHOT_FLOOR)return;
   // Check the triangle itself, not only the paint chart bounding rectangle.
   // Do not permit sideways transfer at an exposed edge.
   const c=world.triangle(id).closestPointToPoint(point,s.closest);
   const distance=Math.abs(c.y-y);
   if(Math.abs(c.x-x)>1e-6||Math.abs(c.z-z)>1e-6||distance>eps||
      distance>bestDistance||distance===bestDistance&&id>=bestTriangle)return;
   const dx=c.x-f.origin.x,dy=c.y-f.origin.y,dz=c.z-f.origin.z;
   const i=Math.floor((dx*f.u.x+dy*f.u.y+dz*f.u.z)/f.cu);
   const j=Math.floor((dx*f.v.x+dy*f.v.y+dz*f.v.z)/f.cv);
   if(i<0||i>=f.nu||j<0||j>=f.nv)return;
   const cell=f.grid+j*f.nu+i;
   if(!this.mask[cell]||this.turfIgnore?.[cell])return;
   best=faceId;bestDistance=distance;bestTriangle=id;
  });
  return best;
 }

 containsOnFace(face,p,tolerance=.002){
  const rx=p.x-face.origin.x,ry=p.y-face.origin.y,rz=p.z-face.origin.z;
  const a=rx*face.u.x+ry*face.u.y+rz*face.u.z,b=rx*face.v.x+ry*face.v.y+rz*face.v.z;
  if(a< -tolerance||b< -tolerance||a>face.su+tolerance||b>face.sv+tolerance)return false;
  // Project to the chart 2D UV plane, invariant to paintCharts plane-distance quantization.
  const verts=this.triangleWorld.triangles,tris=face.triangles;
  if(!tris||!tris.length)return false;
  const idx=this._ensureFaceUVIndex?this._ensureFaceUVIndex(face,verts):null;
  const uv=idx?.uv,grid=idx?.grid;
  let list=null,start=0,end=tris.length;
  if(grid){
   const gx=Math.max(0,Math.min(grid.gw-1,Math.floor(a*grid.invCu)));
   const gy=Math.max(0,Math.min(grid.gh-1,Math.floor(b*grid.invCv)));
   const cell=gy*grid.gw+gx;
   start=grid.offsets[cell];end=grid.offsets[cell+1];list=grid.items;
  }
  const ox=face.origin.x,oy=face.origin.y,oz=face.origin.z;
  const ux=face.u.x,uy=face.u.y,uz=face.u.z,vx=face.v.x,vy=face.v.y,vz=face.v.z;
  for(let i=start;i<end;i++){
   let u0,v0,u1,v1,u2,v2;
   if(uv){
    const k=(list?list[i]:i)*6;
    u0=uv[k];v0=uv[k+1];u1=uv[k+2];v1=uv[k+3];u2=uv[k+4];v2=uv[k+5];
   }else{
    const o=tris[i]*9;
    const dx0=verts[o]-ox,dy0=verts[o+1]-oy,dz0=verts[o+2]-oz;
    const dx1=verts[o+3]-ox,dy1=verts[o+4]-oy,dz1=verts[o+5]-oz;
    const dx2=verts[o+6]-ox,dy2=verts[o+7]-oy,dz2=verts[o+8]-oz;
    u0=dx0*ux+dy0*uy+dz0*uz;v0=dx0*vx+dy0*vy+dz0*vz;
    u1=dx1*ux+dy1*uy+dz1*uz;v1=dx1*vx+dy1*vy+dz1*vz;
    u2=dx2*ux+dy2*uy+dz2*uz;v2=dx2*vx+dy2*vy+dz2*vz;
   }
   if((u0>a&&u1>a&&u2>a)||(u0<a&&u1<a&&u2<a)||(v0>b&&v1>b&&v2>b)||(v0<b&&v1<b&&v2<b))continue;
   const ax=u2-u0,ay=v2-v0,bx=u1-u0,by=v1-v0,cx=a-u0,cy=b-v0;
   const dot00=ax*ax+ay*ay,dot01=ax*bx+ay*by,dot02=ax*cx+ay*cy,
    dot11=bx*bx+by*by,dot12=bx*cx+by*cy,denom=dot00*dot11-dot01*dot01;
   if(denom===0)continue;
   const inv=1/denom,u=(dot11*dot02-dot01*dot12)*inv,v=(dot00*dot12-dot01*dot02)*inv;
   // Match Three's actual containsPoint expression, including rounding at
   // shared edges: testing u+v<=1 is mathematically equivalent but not exact.
   const first=1-u-v;
   if(first>=0&&v>=0&&first+v<=1)return true;
  }
  return false;
 }
 containsFaceUV(face,u,v){
  // Ranked vehicles keep the existing rectangular dynamic-box contract.
  // Only original static source faces carry a source-triangle polygon.
  if(face.block>=this.staticBlockCount)return !(u<0||v<0||u>face.su||v>face.sv);
  if(u< -1e-6||v< -1e-6||u>face.su+1e-6||v>face.sv+1e-6)return false;
  const verts=this.triangleWorld?.triangles,tris=face.triangles;
  if(!verts||!tris||!tris.length)return false;
  const idx=this._ensureFaceUVIndex(face,verts),uv=idx.uv,grid=idx.grid;
  let list=null,start=0,end=tris.length;
  if(grid){
   const gx=Math.max(0,Math.min(grid.gw-1,Math.floor(u*grid.invCu)));
   const gy=Math.max(0,Math.min(grid.gh-1,Math.floor(v*grid.invCv)));
   const cell=gy*grid.gw+gx;
   start=grid.offsets[cell];end=grid.offsets[cell+1];list=grid.items;
  }
  const eps=1e-6;
  for(let i=start;i<end;i++){
   const k=(list?list[i]:i)*6;
   const u0=uv[k],v0=uv[k+1],u1=uv[k+2],v1=uv[k+3],u2=uv[k+4],v2=uv[k+5];
   const e0u=u1-u0,e0v=v1-v0,e1u=u2-u0,e1v=v2-v0;
   const det=e0u*e1v-e0v*e1u;
   if(Math.abs(det)<1e-14)continue;
   const du=u-u0,dv=v-v0,inv=1/det;
   const bu=(du*e1v-dv*e1u)*inv,bv=(e0u*dv-e0v*du)*inv;
   if(bu>=-eps&&bv>=-eps&&bu+bv<=1+eps)return true;
  }
  return false;
 }
 pointInBlock(b,p,pad=0){return b.nativeFace!==undefined?this.containsOnFace(this.faces[b.nativeFace],p,pad):super.pointInBlock(b,p,pad);}
 pointInside(p,pad=0,exclude=-1){
  for(let i=this.staticBlockCount;i<this.blocks.length;i++){
   const b=this.blocks[i];if(b.id!==exclude&&b.solid&&super.pointInBlock(b,p,pad))return true;
  }
  return false;
 }
 /** queryBlocks() followed by the caller's own first y rejection, in the same
  * order. The xz hash stacks every level of a source stage in one 4 m column
  * (#1671: ~1100 splat and ~500 region candidates per query on Scorch). The
  * level keeps one typed copy of immutable y values per static block, so rejected
  * ids are skipped before any block object is read. The test is the caller's
  * exact expression on the same doubles: mode 0 is splat's AABB y test, mode 1
  * regionStats' face-origin test. Kept ids keep their first-cell order and
  * stamp. Rejected ids are not stamped; every query takes a new stamp, so no
  * later query can observe that. Dynamic blocks always pass to the caller. */
 queryBlocksBand(minX,minZ,maxX,maxZ,out,y,reach,mode){
  out.length=0;
  if(this._bandHash!==this.hash){this._bandHash=this.hash;this._bandLo=this._bandHi=this._bandOrigin=null;}
  if(mode===0&&!this._bandLo||mode!==0&&!this._bandOrigin)this._buildBandValues(mode);
  const st=this._nextQueryStamp(),stamps=this.blockStamp,limit=this.staticBlockCount;
  const lo=this._bandLo,hi=this._bandHi,origin=this._bandOrigin;
  const x0=this._hxi(minX),x1=this._hxi(maxX),z0=this._hzi(minZ),z1=this._hzi(maxZ);
  for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
   const cell=this.hash[z*this.hw+x];
   for(let i=0;i<cell.length;i++){
    const id=cell[i];
    if(id<limit&&(mode===0?(y<lo[id]-reach||y>hi[id]+reach):Math.abs(origin[id]-y)>reach))continue;
    if(stamps[id]!==st){stamps[id]=st;out.push(id);}
   }
  }
  return out;
 }
 _buildBandValues(mode){
  // Immutable heights are owned once per static block, even when an object
  // overlaps many hash cells. Dynamic blocks retain the caller's live test.
  const n=this.staticBlockCount;
  if(mode===0){
   const lo=this._bandLo=new Float64Array(n),hi=this._bandHi=new Float64Array(n);
   for(let id=0;id<n;id++){const b=this.blocks[id];if(!b){lo[id]=-Infinity;hi[id]=Infinity;}else{lo[id]=b.aabbMin.y;hi[id]=b.aabbMax.y;}}
  }else{
   const origin=this._bandOrigin=new Float64Array(n);
   for(let id=0;id<n;id++){
    const b=this.blocks[id];if(!b){origin[id]=NaN;continue;}
    const f=b.faces,single=b.nativeFace!==undefined&&f[0]===b.nativeFace&&f[1]<0&&f[2]<0&&f[3]<0&&f[4]<0&&f[5]<0;
    origin[id]=single?this.faces[b.nativeFace].origin.y:f.every(face=>face<0)?Infinity:NaN;
   }
  }
 }
 queryDynamicBlocks(minX,minZ,maxX,maxZ,out){
  out.length=0;
  for(let i=this.staticBlockCount;i<this.blocks.length;i++){
   const b=this.blocks[i];if(b.aabbMin.x<=maxX&&b.aabbMax.x>=minX&&b.aabbMin.z<=maxZ&&b.aabbMax.z>=minZ)out.push(i);
  }
  return out;
 }
 buildGeometry(){
  if(!this.nativePaint)throw Error("Native paint is not initialized");
  return nativeInkGeometry(this,this.nativePaint,{inkRasterPositions:this._nativeInkRasterPositions});
 }
 releaseInkRasterPositions(){
  this._nativeInkRasterPositions?.clear();
  this._nativeInkRasterPositions=null;
  this._nativeInkLogicalPose?.texture?.dispose();this._nativeInkLogicalPose=null;
 }
 blockForTriangle(id){
  const f=this.data.triangleFace[id];if(f>=0)return f;
  // Paint chart -1 means this source contact stays dry. Preserve the original
  // precise structural block for minimap/cover/navigation/ground consumers.
  return this._nativeDryTriangles?.get(id)??this.objectBlock[this.triangleWorld.objectIds[id]];
 }
}

// Preserve fallback for later instance, subclass or prototype ground overrides.
const NATIVE_GROUND_HEIGHT=NativeLevel.prototype.groundHeight;
const NATIVE_DYNAMIC_QUERY=NativeLevel.prototype.queryDynamicBlocks;
const NATIVE_TRIANGLE_BLOCK=NativeLevel.prototype.blockForTriangle;
const CANONICAL_SOURCE_RAY=TriangleWorld.prototype.ray;
const CANONICAL_SOURCE_BATCH=TriangleWorld.prototype.rayDownBatch;
const CANONICAL_SOURCE_WALKABLE=TriangleWorld.prototype.hasWalkableInBox;
const CANONICAL_SOURCE_STACK=TriangleWorld.prototype._acquireStack;
const CANONICAL_SOURCE_RELEASE=TriangleWorld.prototype._releaseStack;
const CANONICAL_SOURCE_OVERLAP=TriangleWorld.prototype.triangleOverlapsBounds;

export function initNativeGrid(paint){
 const lvl=paint.level;paint.grid=new Uint8Array(lvl.mask.length);
 paint.dead=new Uint8Array(lvl.mask.length);
 for(let k=0;k<lvl.mask.length;k++)paint.dead[k]=lvl.mask[k]?0:1;
 // Cells that take ink but stay out of the Turf War judge (classifyTurfCells).
 if(lvl.turfIgnore?.length===lvl.mask.length)paint.turfIgnore=lvl.turfIgnore;else if('turfIgnore' in paint)paint.turfIgnore=null;
 paint.counts=[0,0];paint.turfTotal=0;paint.turfArea=0;
 for(const f of paint.paintFaces){
  f.nativeEmpty=true;const end=f.grid+f.nu*f.nv;
  if(!f.atlas){for(let k=f.grid;k<end;k++)paint.dead[k]=1;continue;}
  for(let k=f.grid;k<end;k++)if(!paint.dead[k]){
   f.nativeEmpty=false;
   if(f.turf){if(!paint.turfIgnore?.[k]){paint.turfTotal++;paint.turfArea+=f.cu*f.cv;}}
   else break;
  }
 }
}

export function layoutNativePaint(paint,maxDensity){
 paint.pad=2;paint.paintFaces=paint.level.faces.filter(f=>f.paintable);
 const S=paint.size,pad=paint.pad;
 const B=paint.level?.bounds;
 const hasStageBounds=!!(B&&Number.isFinite(B.minX)&&Number.isFinite(B.maxX)&&Number.isFinite(B.minZ)&&Number.isFinite(B.maxZ));
 let yCap=Infinity;
 if(hasStageBounds){
  const pads=paint.level.spawnPads||paint.level.manifest?.spawnPads;
  let maxSpawnY=-Infinity;
  if(Array.isArray(pads))for(const p of pads){const y=Array.isArray(p)?p[1]:p?.y;if(Number.isFinite(y)&&y>maxSpawnY)maxSpawnY=y;}
  if(Number.isFinite(maxSpawnY))yCap=maxSpawnY+14;
 }
 const yFloor=paint.level.nativeWaterY??-Infinity,xzMargin=6;
 const rects=[];
 for(let index=0;index<paint.paintFaces.length;index++){
  const f=paint.paintFaces[index];
  if(hasStageBounds){
   f.atlas=null;
   if(Array.isArray(f.bounds)&&f.bounds.length===2){
    const mn=f.bounds[0],mx=f.bounds[1];
    if(mx[0]<B.minX-xzMargin||mn[0]>B.maxX+xzMargin||mx[2]<B.minZ-xzMargin||mn[2]>B.maxZ+xzMargin||mn[1]>yCap||mx[1]<=yFloor)continue;
   }
  }
  const bbox=f.su*f.sv;
  const lowTier=hasStageBounds&&!f.turf&&(Math.max(f.su,f.sv)<=.5||(bbox>16&&Number.isFinite(f.area)&&f.area<.15*bbox));
  rects.push({f,index,lowTier,w:0,h:0,x:0,y:0,ppm:0,pad});
 }
 // A higher requested density must not select a worse fallback on crowded
 // stages merely because its .8-step ladder has a different phase. Retain
 // every formerly available 8/4 ppm candidate inside the same atlas budget.
 const densities=[];
 for(const start of maxDensity>8?[maxDensity,8,4]:[maxDensity])
  for(let ppm=start;ppm>.05;ppm*=.8)densities.push(ppm);
 if(maxDensity>8)densities.sort((a,b)=>b-a);
 for(const ppm of densities){
  let area=0,valid=Number.isSafeInteger(S)&&S>0;
  for(const r of rects){
   const rPad=r.lowTier?1:pad,rPpm=r.lowTier?Math.min(ppm,2):ppm;
   r.pad=rPad;r.ppm=rPpm;
   r.w=Math.ceil(r.f.su*rPpm)+rPad*2;r.h=Math.ceil(r.f.sv*rPpm)+rPad*2;area+=r.w*r.h;
   if(!Number.isSafeInteger(r.w)||!Number.isSafeInteger(r.h)||r.w<0||r.h<0||!Number.isSafeInteger(area))valid=false;
  }
  if(!valid){if(paint._tryPack(rects.map(r=>r.f),ppm,S)){paint.ppm=ppm;return;}continue;}
  if(area>S*S)continue;
  rects.sort((a,b)=>b.h-a.h||a.index-b.index);
  let x=0,y=0,rowH=0,fits=true;
  for(const r of rects){if(r.w>S){fits=false;break;}if(x+r.w>S){x=0;y+=rowH;rowH=0;}if(y+r.h>S){fits=false;break;}r.x=x;r.y=y;x+=r.w;rowH=Math.max(rowH,r.h);}
  if(!fits)continue;
  for(const r of rects)r.f.atlas=chartAtlas(r.ppm,r.x,r.y,r.w,r.h,r.pad);
  paint.usedHeight=y+rowH;paint.ppm=ppm;return;
 }
 throw Error('Native ink atlas capacity exceeded');
}

// V8 deprecates the hidden class of a plain {x, y, ...} record when any other
// {x, y, ...} literal stores a fraction there. Reading a chart's ppm then threw
// optimized paint code away hundreds of times a match. ppm first keeps these
// records on a branch of their own, which starts out holding a fraction.
const chartAtlas=(ppm,x,y,w,h,pad)=>({ppm,x,y,w,h,pad});
chartAtlas(.5,0,0,0,0,0);
