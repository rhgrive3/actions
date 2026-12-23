import * as THREE from 'three';
import { Physics, Hit, GroundHit, WALKABLE } from '../../../src/game/physics.js';
import { PLAYER } from '../../../src/config.js';
import { queryDynamicGroundFootprint } from './native-level.mjs';
import { TriangleWorld } from './triangle-world.mjs';
const min = new THREE.Vector3(), max = new THREE.Vector3(), _sortAsc = (a, b) => a - b;
const SOURCE_CONTACT_EPSILON=1e-4;
// Source floor seams and bevels below this rise are not curbs (m).
const SOURCE_SEAM_STEP=.05;
// Thin non-paintable floor trims / tactile paving (<= 6.5 cm) inherit paintable floor below.
export const THIN_TRIM_PAINT_DEPTH=.065;
const FOOT_RING=Array.from({length:8},(_,i)=>[Math.cos(i/8*Math.PI*2),Math.sin(i/8*Math.PI*2)]);
const DOWN=new THREE.Vector3(0,-1,0);
const FOOT_SUPPORT_KEYS=Object.freeze(['block','face','u','v','center','grate']);
const PROFILER_ORIG=Symbol.for('inkwave.profilerWrappedOriginal');
const unwrapProfiler=fn=>fn?.[PROFILER_ORIG]||fn;
const CANONICAL_DYNAMIC_RAYCAST=Physics.prototype.raycast;
const CANONICAL_FILL_GROUND=Physics.prototype._fillGround;
const CANONICAL_SOURCE_RAY=TriangleWorld.prototype.ray;
const CANONICAL_SOURCE_BATCH=TriangleWorld.prototype.rayDownBatch;
const CANONICAL_SOURCE_WALKABLE=TriangleWorld.prototype.hasWalkableInBox;
const CANONICAL_SOURCE_STACK=TriangleWorld.prototype._acquireStack;
const CANONICAL_SOURCE_RELEASE=TriangleWorld.prototype._releaseStack;
const CANONICAL_SOURCE_OVERLAP=TriangleWorld.prototype.triangleOverlapsBounds;

/** Preserve the live controller's ground, lifted-body, step and camera APIs. */
export class NativePhysics extends Physics {
 constructor(level,{dynamicGroundFootprint=false}={}){
  super(level);this.world=level.triangleWorld;this.actorBody=PLAYER;
  this._dynamicQuery=(...a)=>level.queryDynamicBlocks(...a);
  this.dynamic=new Physics({blocks:level.blocks,faces:level.faces,queryBlocks:this._dynamicQuery});
  this._dynamicOwner=level;this._dynamicGroundFootprint=dynamicGroundFootprint===true;
  this.dynamicHit=new Hit();
  // This result is copied into the caller-owned Hit before the next raycast.
  this._nativeRayHit={point:new THREE.Vector3(),normal:new THREE.Vector3()};
  this._nativeRayOptions={ignoreGrates:false};
 }
 raycast(origin,dir,maxDist,out=new Hit(),skipGrates=false){
  out.hit=false;out.dist=maxDist;out.block=out.face=-1;
  if(!(maxDist>0)||!Number.isFinite(maxDist))return out;
  this._nativeRayOptions.ignoreGrates=skipGrates;
  const h=this.world.ray(origin,dir,maxDist,this._nativeRayOptions,this._nativeRayHit);
  if(h){
   out.hit=true;out.dist=h.distance;out.point.copy(h.point);out.normal.copy(h.normal);
   out.block=this.level.blockForTriangle(h.triangle);out.face=this.level.data.triangleFace[h.triangle];out.triangle=h.triangle;
   if(out.face>=0){const f=this.level.faces[out.face],p=this.world._p.copy(h.point).sub(f.origin);out.u=p.dot(f.u);out.v=p.dot(f.v);}else out.u=out.v=0;
  }
  const movingLimit=out.hit&&out.dist>0&&Number.isFinite(out.dist)?(maxDist<out.dist?maxDist:out.dist):maxDist;
  const d=this.level.blocks.length>this.level.staticBlockCount||this.dynamic.raycast!==Physics.prototype.raycast?this.dynamic.raycast(origin,dir,movingLimit,this.dynamicHit,skipGrates):null;
  if(d?.hit&&(!out.hit||d.dist<out.dist)){
   out.hit=true;out.dist=d.dist;out.point.copy(d.point);out.normal.copy(d.normal);out.block=d.block;out.face=d.face;out.u=d.u;out.v=d.v;out.triangle=-1;
  }
  return out;
 }
 // LOS asks only whether an occluder exists. The inherited helper passes
 // anyHit to raycast(), but the native nearest-hit adapter cannot honor that
 // output contract. Query the source BVH and moving OBBs in Boolean mode.
 los(a,b){
  if(unwrapProfiler(this.raycast)!==CANONICAL_NATIVE_RAYCAST||unwrapProfiler(this.dynamic.raycast)!==Physics.prototype.raycast||!this.world.hasCanonicalRay?.())return super.los(a,b);
  const dir=this._nativeLosDir||(this._nativeLosDir=new THREE.Vector3());dir.copy(b).sub(a);
  const length=dir.length();if(length<1e-4)return true;
  const far=length-.05;if(!(far>0)||!Number.isFinite(far))return true;
  dir.multiplyScalar(1/length);
  const options=this._nativeLosOptions||(this._nativeLosOptions={ignoreGrates:true,anyHit:true});
  if(this.world.ray(a,dir,far,options))return false;
  if(this.level.blocks.length===this.level.staticBlockCount)return true;
  return !this.dynamic.raycast(a,dir,far,this._nativeLosHit||(this._nativeLosHit=new Hit()),true,null,true).hit;
 }
 // Ground support uses parallel rays with independent exact hit records.
 // The source BVH can visit their common nodes once. Custom raycast owners
 // retain the inherited sequential contract, including callbacks/side effects.
 createGroundHit(){return new GroundHit();}
 groundProbe(x,y,z,up,down,foot,out,skipGrates=false,stepMin=.12){
  const far=up+down;
  if(unwrapProfiler(this.raycast)!==CANONICAL_NATIVE_RAYCAST||unwrapProfiler(this.dynamic.raycast)!==Physics.prototype.raycast||!this.world.rayDownBatch||!this.world.hasCanonicalRay?.()||!(far>0)||!Number.isFinite(far)){
   super.groundProbe(x,y,z,up,down,foot,out,skipGrates,stepMin);
   return this._inheritThinTrimPaint(x,z,out,skipGrates,false);
  }
  const state=this._groundBatch||(this._groundBatch={origins:Array.from({length:9},()=>new THREE.Vector3()),ringOrigins:null,ringHits:null,hits:Array.from({length:9},()=>new Hit()),options:{ignoreGrates:false}});
  const {origins,hits,options}=state;options.ignoreGrates=skipGrates;
  const {level,world}=this,oy=y+up;
  let moving=level.blocks.length>level.staticBlockCount,centerColumn=null;
  // The live bounds are valid only for this synchronous call. Keep custom
  // dispatch (including profilers/hooks) on the original per-ray path.
  if(moving&&this._dynamicGroundFootprint&&level===this._dynamicOwner&&this.dynamic.level.queryBlocks===this._dynamicQuery
   &&this.dynamic.level.blocks===level.blocks&&this.dynamic.level.faces===level.faces
   &&this.raycast===CANONICAL_NATIVE_RAYCAST&&this.dynamic.raycast===CANONICAL_DYNAMIC_RAYCAST
   &&this._fillGround===CANONICAL_FILL_GROUND&&world.ray===CANONICAL_SOURCE_RAY
   &&world.rayDownBatch===CANONICAL_SOURCE_BATCH&&world.hasWalkableInBox===CANONICAL_SOURCE_WALKABLE
   &&world._acquireStack===CANONICAL_SOURCE_STACK&&world._releaseStack===CANONICAL_SOURCE_RELEASE
   &&world.triangleOverlapsBounds===CANONICAL_SOURCE_OVERLAP
   &&foot>=0&&stepMin>=0&&Number.isFinite(foot)&&Number.isFinite(stepMin)&&Number.isFinite(x)&&Number.isFinite(z)
   &&Number.isFinite(x+oy+z+foot+stepMin)){
   const candidates=state.centerColumn||(state.centerColumn=[]);
   const overlap=queryDynamicGroundFootprint(level,x,z,foot,candidates);
   if(overlap===false)moving=false;
   else if(overlap===true)centerColumn=candidates;
  }
  if(!moving&&this.world.hasWalkableInBox&&Number.isFinite(x+oy+z+foot+stepMin)){
   out.hit=false;out.center=false;let have=false,by=-Infinity,hitGlass=false,hitTri=-1;
   origins[0].set(x,oy,z);
   const h0=hits[0];h0.hit=!!this.world.ray(origins[0],DOWN,far,options,h0);
   h0.dist=h0.hit?h0.distance:far;h0.block=h0.face=-1;
   const fPad=Math.abs(foot)+1e-3;
   if(h0.hit&&h0.normal.y>=WALKABLE){
    h0.block=this.level.blockForTriangle(h0.triangle);h0.face=this.level.data.triangleFace[h0.triangle];
    if(h0.face>=0){const f=this.level.faces[h0.face],p=this.world._p.copy(h0.point).sub(f.origin);h0.u=p.dot(f.u);h0.v=p.dot(f.v);}else h0.u=h0.v=0;
    have=true;by=h0.point.y+stepMin;hitGlass=!!(h0.flags&8);hitTri=h0.triangle;this._fillGround(out,h0,true);
    if(oy<=by||!this.world.hasWalkableInBox(x-fPad,by-1e-3,z-fPad,x+fPad,oy+1e-3,z+fPad,skipGrates,WALKABLE)){
     out.hit=true;return this._inheritThinTrimPaint(x,z,out,skipGrates,hitGlass,hitTri);
    }
   }else if(!this.world.hasWalkableInBox(x-fPad,oy-far-1e-3,z-fPad,x+fPad,oy+1e-3,z+fPad,skipGrates,WALKABLE)){
    return out;
   }
   const rFar=have?Math.min(far,(oy-by)+1e-5):far;
   if(rFar>0){
    const ringOrigins=state.ringOrigins||(state.ringOrigins=origins.slice(1));
    const ringHits=state.ringHits||(state.ringHits=hits.slice(1));
    for(let i=0;i<8;i++)ringOrigins[i].set(x+FOOT_RING[i][0]*foot,oy,z+FOOT_RING[i][1]*foot);
    this.world.rayDownBatch(ringOrigins,rFar,options,ringHits);
    for(let i=0;i<8;i++){
     const h=ringHits[i];
     if(!h.hit||h.normal.y<WALKABLE||!(h.point.y>by))continue;
     h.dist=h.distance;h.block=this.level.blockForTriangle(h.triangle);h.face=this.level.data.triangleFace[h.triangle];
     if(h.face>=0){const f=this.level.faces[h.face],p=this.world._p.copy(h.point).sub(f.origin);h.u=p.dot(f.u);h.v=p.dot(f.v);}else h.u=h.v=0;
     have=true;by=h.point.y;hitGlass=!!(h.flags&8);hitTri=h.triangle;this._fillGround(out,h,false);
    }
   }
   out.hit=have;return this._inheritThinTrimPaint(x,z,out,skipGrates,hitGlass,hitTri);
  }
  origins[0].set(x,oy,z);
  for(let i=0;i<8;i++)origins[i+1].set(x+FOOT_RING[i][0]*foot,oy,z+FOOT_RING[i][1]*foot);
  this.world.rayDownBatch(origins,far,options,hits);
  out.hit=false;out.center=false;let have=false,by=-Infinity,hitGlass=false,hitTri=-1;
  for(let i=0;i<9;i++){
   const h=hits[i];h.dist=h.hit?h.distance:far;h.block=h.face=-1;
   if(h.hit){
    h.block=this.level.blockForTriangle(h.triangle);h.face=this.level.data.triangleFace[h.triangle];
    if(h.face>=0){const f=this.level.faces[h.face],p=this.world._p.copy(h.point).sub(f.origin);h.u=p.dot(f.u);h.v=p.dot(f.v);}else h.u=h.v=0;
   }
   if(moving){
    const limit=h.hit&&h.dist>0&&Number.isFinite(h.dist)?Math.min(far,h.dist):far;
    const d=i===0&&centerColumn
     ?this.dynamic.raycast(origins[i],DOWN,limit,this.dynamicHit,skipGrates,centerColumn)
     :this.dynamic.raycast(origins[i],DOWN,limit,this.dynamicHit,skipGrates);
    if(d.hit&&(!h.hit||d.dist<h.dist)){
     h.hit=true;h.dist=d.dist;h.point.copy(d.point);h.normal.copy(d.normal);h.block=d.block;h.face=d.face;h.u=d.u;h.v=d.v;h.triangle=-1;h.flags=0;
    }
   }
   if(!h.hit||(i===0?!(h.normal.y>=WALKABLE):h.normal.y<WALKABLE))continue;
   if(i===0){have=true;by=h.point.y+stepMin;hitGlass=!!(h.flags&8);hitTri=h.triangle;this._fillGround(out,h,true);}
   else if(h.point.y>by){have=true;by=h.point.y;hitGlass=!!(h.flags&8);hitTri=h.triangle;this._fillGround(out,h,false);}
  }
  out.hit=have;return this._inheritThinTrimPaint(x,z,out,skipGrates,hitGlass,hitTri);
 }
 _hasPaintableBelowTriangle(triId){
  const w=this.world,verts=w.triangles,triFace=this.level.data.triangleFace;
  const n=triId*9;
  const ax=verts[n],ay=verts[n+1],az=verts[n+2],bx=verts[n+3],by=verts[n+4],bz=verts[n+5],cx=verts[n+6],cy=verts[n+7],cz=verts[n+8];
  const x0=(ax<bx?(ax<cx?ax:cx):(bx<cx?bx:cx))-1e-4;
  const y0=(ay<by?(ay<cy?ay:cy):(by<cy?by:cy))-THIN_TRIM_PAINT_DEPTH-.002;
  const z0=(az<bz?(az<cz?az:cz):(bz<cz?bz:cz))-1e-4;
  const x1=(ax>bx?(ax>cx?ax:cx):(bx>cx?bx:cx))+1e-4;
  const y1=(ay>by?(ay>cy?ay:cy):(by>cy?by:cy))+1e-4;
  const z1=(az>bz?(az>cz?az:cz):(bz>cz?bz:cz))+1e-4;
  min.set(x0,y0,z0);max.set(x1,y1,z1);
  let st=this._trimBoxState;
  if(!st){
   st=this._trimBoxState={w:null,triFace:null,triId:-1,x0:0,y0:0,z0:0,x1:0,y1:0,z1:0,found:false,cb:null};
   st.cb=id=>{
    if(id===st.triId)return;
    const world=st.w;
    if((world.flags[id]&3)!==3||st.triFace[id]<0||world.normals[id*3+1]<WALKABLE)return;
    if(world.triangleOverlapsBounds?.(id,st.x0,st.y0,st.z0,st.x1,st.y1,st.z1)===false)return;
    st.found=true;return false;
   };
  }
  st.w=w;st.triFace=triFace;st.triId=triId;st.x0=x0;st.y0=y0;st.z0=z0;st.x1=x1;st.y1=y1;st.z1=z1;st.found=false;
  w.queryBox(min,max,st.cb,true);
  return st.found;
 }
 _inheritThinTrimPaint(x,z,out,skipGrates,hitGlass=false,hitTri=-1){
  if(!out.hit||out.face>=0||out.grate||hitGlass||out.block>=this.level.staticBlockCount||!Number.isFinite(out.y))return out;
  const hitBlock=out.block>=0?this.level.blocks[out.block]:null;
  if(hitBlock&&hitBlock.nativeObject>=0&&this.level.manifest?.objects?.[hitBlock.nativeObject]?.glass)return out;
  // Static triangle cache (0=uninspected, 1=paintable walkable floor exists in AABB below, 2=none).
  // Only used when out.center is true so (x, out.y, z) is guaranteed within hitTri's AABB.
  if(hitTri>=0&&out.center&&this.world?.triangles&&this.world.flags&&this.world.normals&&this.world.queryBox&&this.world.hasCanonicalRay?.()&&this.level?.data?.triangleFace){
   const count=this.world.triangleCount|0;
   if(hitTri<count){
    let cache=this._trimPaintCache;
    if(!cache||cache.length!==count)cache=this._trimPaintCache=new Uint8Array(count);
    let status=cache[hitTri];
    if(status===0){
     status=this._hasPaintableBelowTriangle(hitTri)?1:2;
     cache[hitTri]=status;
    }
    if(status===2)return out;
   }
  }
  const opts=this._trimPaintOptions||(this._trimPaintOptions={ignoreGrates:false,minNormalY:WALKABLE});
  opts.ignoreGrates=skipGrates;
  const origin=this._trimPaintOrigin||(this._trimPaintOrigin=new THREE.Vector3());
  const hit=this._trimPaintHit||(this._trimPaintHit={point:new THREE.Vector3(),normal:new THREE.Vector3()});
  const h=this.world.ray(origin.set(x,out.y-.001,z),DOWN,THIN_TRIM_PAINT_DEPTH,opts,hit);
  if(!h)return out;
  const faceId=this.level.data.triangleFace[h.triangle];
  if(faceId<0||!(h.flags&2))return out;
  const f=this.level.faces[faceId];
  if(!f)return out;
  const p=this.world._p.copy(h.point).sub(f.origin);
  out.face=faceId;out.u=p.dot(f.u);out.v=p.dot(f.v);
  return out;
 }
 _emptyDynamicContacts(c){
  c.ground=false;c.wall=false;c.ceiling=false;
  c.groundNormal.set(0,1,0);c.wallNormal.set(0,0,0);c.groundBlock=c.wallBlock=c.ceilingBlock=-1;
 }
 _nativeContacts(pos,radius,lift,height,c,horizontal,skipGrates,iterations){
  const w=this.world,s0=w._s0,s1=w._s1,dir=w._d,pad=radius+.002,startY=pos.y,thresh=radius-SOURCE_CONTACT_EPSILON;
  for(let pass=0;pass<iterations;pass++){
   const sy0=pos.y+lift+radius,sy1=pos.y+Math.max(lift+radius,height-radius);
   s0.set(pos.x,sy0,pos.z);s1.set(pos.x,sy1,pos.z);
   let x0=pos.x-pad,y0=sy0-pad,z0=pos.z-pad,x1=pos.x+pad,y1=sy1+pad,z1=pos.z+pad,moved=false;
   min.set(x0,y0,z0);max.set(x1,y1,z1);
   // BVH builders partition equal-centre triangles differently. Collision
   // corrections are sequential, so broad-phase traversal must not choose the
   // controller result. Preserve canonical source triangle order in both the
   // worker conversion and the prepared conversion.
   const candidates=this._contactCandidates||(this._contactCandidates=[]);candidates.length=0;
   const pushCandidate=this._pushCandidate||(this._pushCandidate=id=>this._contactCandidates.push(id));
   w.queryBox(min,max,pushCandidate);if(candidates.length>1)candidates.sort(_sortAsc);
   for(const id of candidates){
    if(!(w.flags[id]&1)||(skipGrates&&(w.flags[id]&4)))continue;
    // Earlier contacts move s0/s1: use the latest pushed capsule bounds.
    if(w.triangleOverlapsBounds?.(id,x0,y0,z0,x1,y1,z1)===false)continue;
    const t=w.triangle(id),dist=w._capsuleDistance(s0,s1,t);if(dist>=thresh)continue;
    dir.subVectors(w._bests,w._bestp);
    if(dist<1e-8){dir.fromArray(w.normals,id*3);w._center.copy(s0).add(s1).multiplyScalar(.5).sub(t.a);if(dir.dot(w._center)<0)dir.negate();}else dir.multiplyScalar(1/dist);
    const depth=radius-dist+SOURCE_CONTACT_EPSILON,hl=horizontal?Math.hypot(dir.x,dir.z):0,block=this.level.blockForTriangle(id);
    let isFloorEdge=false;
    if(horizontal&&hl>.3&&dir.y>-.6&&dir.y<WALKABLE){
     const triN=w._normal.fromArray(w.normals,id*3);
     w._center.copy(s0).add(s1).multiplyScalar(.5).sub(t.a);
     if(triN.dot(w._center)<0)triN.negate();
     const highLift=Number.isFinite(lift)&&lift>SOURCE_SEAM_STEP;
     const lowEdge=w._bestp.y<=pos.y+SOURCE_SEAM_STEP;
     isFloorEdge=triN.y>=WALKABLE&&highLift&&lowEdge;
    }
    if(horizontal&&hl>.3&&dir.y>-.6&&dir.y<WALKABLE&&!isFloorEdge){
     const push=depth/hl<.45?depth/hl:.45;dir.set(dir.x/hl,0,dir.z/hl);
     s0.addScaledVector(dir,push);s1.addScaledVector(dir,push);pos.addScaledVector(dir,push);
     c.wall=true;c.wallNormal.copy(dir);c.wallBlock=block;
     moved=true;
    }else{
     if(horizontal&&skipGrates&&dir.y<=-.6&&Number.isFinite(startY)){
      const minY=startY-SOURCE_CONTACT_EPSILON;
      let dy=dir.y*depth;
      if(pos.y+dy<minY)dy=Math.min(0,minY-pos.y);
      const dx=dir.x*depth,dz=dir.z*depth;
      s0.x+=dx;s0.y+=dy;s0.z+=dz;s1.x+=dx;s1.y+=dy;s1.z+=dz;pos.x+=dx;pos.y+=dy;pos.z+=dz;
      if(dx||dy||dz)moved=true;
     }else{
      s0.addScaledVector(dir,depth);s1.addScaledVector(dir,depth);pos.addScaledVector(dir,depth);
      moved=true;
     }
     if(dir.y>.6){c.ground=true;c.groundNormal.copy(dir);c.groundBlock=block;}
     else if(dir.y<-.6){c.ceiling=true;c.ceilingBlock=block;}
     else if(!isFloorEdge&&dir.y>-.6&&dir.y<.6){c.wall=true;c.wallNormal.copy(dir);c.wallBlock=block;}
    }
    x0=(s0.x<s1.x?s0.x:s1.x)-pad;y0=(s0.y<s1.y?s0.y:s1.y)-pad;z0=(s0.z<s1.z?s0.z:s1.z)-pad;
    x1=(s0.x>s1.x?s0.x:s1.x)+pad;y1=(s0.y>s1.y?s0.y:s1.y)+pad;z1=(s0.z>s1.z?s0.z:s1.z)+pad;
   }
   if(!moved)break;
  }
  return c;
 }
 collideBody(pos,radius,lift,height,c,horizontal=false,skipGrates=false,iterations=3){
  if(this.level.blocks.length>this.level.staticBlockCount||this.dynamic.collideBody!==Physics.prototype.collideBody)this.dynamic.collideBody(pos,radius,lift,height,c,horizontal,skipGrates,iterations);
  else this._emptyDynamicContacts(c);
  return this._nativeContacts(pos,radius,lift,height,c,horizontal,skipGrates,iterations);
 }
 collideCapsule(pos,radius,height,c,iterations=3,squid=false){
  if(this.level.blocks.length>this.level.staticBlockCount||this.dynamic.collideCapsule!==Physics.prototype.collideCapsule)this.dynamic.collideCapsule(pos,radius,height,c,iterations,squid);
  else this._emptyDynamicContacts(c);
  return this._nativeContacts(pos,radius,0,height,c,false,squid,iterations);
 }
 bodyFits(pos,radius,lift,height,skipGrates=false,margin=.01){
  if((this.level.blocks.length>this.level.staticBlockCount||this.dynamic.bodyFits!==Physics.prototype.bodyFits)&&!this.dynamic.bodyFits(pos,radius,lift,height,skipGrates,margin))return false;
  return this._sourceBodyFits(pos,radius,lift,height,skipGrates,margin);
 }
 _sourceBodyFits(pos,radius,lift,height,skipGrates,margin){
  const sy0=pos.y+lift+radius,sy1=pos.y+Math.max(lift+radius,height-radius);
  const pad=margin<0?radius-margin:radius;
  const w=this.world,s0=w._s0.set(pos.x,sy0,pos.z),s1=w._s1.set(pos.x,sy1,pos.z);
  min.set(pos.x-pad,sy0-pad,pos.z-pad);max.set(pos.x+pad,sy1+pad,pos.z+pad);
  // A fit query never moves its capsule. Reuse a cached callback and state
  // object to avoid per-call closure allocation while keeping lazy bounds.
  let state=this._fitState;
  if(!state){
   state=this._fitState={w:null,s0:null,s1:null,pad:0,limit:0,skipGrates:false,fits:true,boundsReady:false,x0:0,y0:0,z0:0,x1:0,y1:0,z1:0,cb:null};
   state.cb=id=>{
    const st=state,world=st.w;
    if(!st.fits||!(world.flags[id]&1)||(st.skipGrates&&(world.flags[id]&4)))return;
    if(!st.boundsReady){
     const a=st.s0,b=st.s1,p=st.pad;
     st.x0=(a.x<b.x?a.x:b.x)-p;st.y0=(a.y<b.y?a.y:b.y)-p;st.z0=(a.z<b.z?a.z:b.z)-p;
     st.x1=(a.x>b.x?a.x:b.x)+p;st.y1=(a.y>b.y?a.y:b.y)+p;st.z1=(a.z>b.z?a.z:b.z)+p;st.boundsReady=true;
    }
    if(world.triangleOverlapsBounds?.(id,st.x0,st.y0,st.z0,st.x1,st.y1,st.z1)===false)return;
    if(world._capsuleDistance(st.s0,st.s1,world.triangle(id))<st.limit){st.fits=false;return false;}
   };
  }
  state.w=w;state.s0=s0;state.s1=s1;state.pad=pad;state.limit=radius-margin;state.skipGrates=skipGrates;state.fits=true;state.boundsReady=false;
  w.queryBox(min,max,state.cb,true);
  return state.fits;
 }
 /** A raised source foot snap follows the body solve. Reconcile only a new
  * source contact using that same installed solver and footprint probe. The
  * public fit tolerance, geometry, body dimensions and dynamic owners stay
  * unchanged. Collision corrections are not assumed to follow a straight
  * chord between the submitted and committed poses. */
 reconcileSourceFootBody(pos,radius,lift,height,c,ground,foot,up,down,skipGrates=false){
  if(ground.block<0||ground.block>=this.level.staticBlockCount||this._sourceBodyFits(pos,radius,lift,height,skipGrates,SOURCE_CONTACT_EPSILON))return true;
  const fresh=this._sourceFootContacts||(this._sourceFootContacts={wall:false,ground:false,ceiling:false,wallNormal:new THREE.Vector3(),groundNormal:new THREE.Vector3(),wallBlock:-1,groundBlock:-1,ceilingBlock:-1});
  fresh.wall=fresh.ground=fresh.ceiling=false;fresh.wallBlock=fresh.groundBlock=fresh.ceilingBlock=-1;
  fresh.wallNormal.set(0,0,0);fresh.groundNormal.set(0,1,0);
  this.collideBody(pos,radius,lift,height,fresh,true,skipGrates);
  if(fresh.wall){c.wall=true;c.wallNormal.copy(fresh.wallNormal);c.wallBlock=fresh.wallBlock;}
  if(fresh.ground){c.ground=true;c.groundNormal.copy(fresh.groundNormal);c.groundBlock=fresh.groundBlock;}
  if(fresh.ceiling){c.ceiling=true;c.ceilingBlock=fresh.ceilingBlock;}
  const support=this._sourceFootGround||(this._sourceFootGround=new GroundHit()),raised=this._sourceFootPosition||(this._sourceFootPosition=new THREE.Vector3());
  this.groundProbe(pos.x,pos.y,pos.z,up,down,foot,support,skipGrates);
  ground.hit=support.hit;ground.y=support.y;ground.normal.copy(support.normal);
  for(const key of FOOT_SUPPORT_KEYS)ground[key]=support[key];
  if(!support.hit)return false;
  raised.copy(pos).setY(support.y);
  if(!this.dynamic.bodyFits(raised,radius,lift,height,skipGrates))return false;
  if(!this._sourceBodyFits(raised,radius,lift,height,skipGrates,SOURCE_CONTACT_EPSILON)){
   const retry=this._sourceFootRetry||(this._sourceFootRetry=new THREE.Vector3());
   const retrySupport=this._sourceFootGround2||(this._sourceFootGround2=new GroundHit());
   retry.copy(raised);
   fresh.wall=fresh.ground=fresh.ceiling=false;fresh.wallBlock=fresh.groundBlock=fresh.ceilingBlock=-1;
   fresh.wallNormal.set(0,0,0);fresh.groundNormal.set(0,1,0);
   this.collideBody(retry,radius,lift,height,fresh,true,skipGrates);
   if(fresh.wall){c.wall=true;c.wallNormal.copy(fresh.wallNormal);c.wallBlock=fresh.wallBlock;}
   if(fresh.ground){c.ground=true;c.groundNormal.copy(fresh.groundNormal);c.groundBlock=fresh.groundBlock;}
   if(fresh.ceiling){c.ceiling=true;c.ceilingBlock=fresh.ceilingBlock;}
   this.groundProbe(retry.x,retry.y,retry.z,up,down,foot,retrySupport,skipGrates);
   if(retrySupport.hit){
    retry.y=retrySupport.y;
    if(this.dynamic.bodyFits(retry,radius,lift,height,skipGrates)&&this._sourceBodyFits(retry,radius,lift,height,skipGrates,SOURCE_CONTACT_EPSILON)){
     ground.hit=retrySupport.hit;ground.y=retrySupport.y;ground.normal.copy(retrySupport.normal);
     for(const key of FOOT_SUPPORT_KEYS)ground[key]=retrySupport[key];
     pos.copy(retry);
     return true;
    }
   }
   // A seam/bevel lift of a few millimetres that still fits within the public
   // .01 contract keeps the foot grounded. Rejecting it at the 0.1 mm contact
   // epsilon dropped the player into air control on flat source floor.
   if(!(support.y-pos.y<=SOURCE_SEAM_STEP&&this._sourceBodyFits(raised,radius,lift,height,skipGrates,.01)))return false;
  }
  pos.y=support.y;
  return true;
 }
}

const CANONICAL_NATIVE_RAYCAST=NativePhysics.prototype.raycast;
