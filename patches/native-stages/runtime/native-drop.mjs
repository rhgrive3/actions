import * as THREE from 'three';
import {PLAYER} from '../../../src/config.js';
import {Hit} from '../../../src/game/physics.js';
import {stepGroundVelocity} from '../../splatoon3/runtime/movement-physics.mjs';
import {weightSpeedCurve} from '../../splatoon3/runtime/weapon-weight.mjs';
import {nativeSourceFootSupported} from './native-bot-support.mjs';

const _dropDown=new THREE.Vector3(0,-1,0),_dropTo=new THREE.Vector3(),_dropPrev=new THREE.Vector3(),_dropPoint=new THREE.Vector3(),_dropRayOrigin=new THREE.Vector3(),_dropLocal=new THREE.Vector3(),_dropStart=new THREE.Vector3(),_dropGoal=new THREE.Vector3();
const _dropFoot=new Hit(),_dropProbe={pos:_dropPoint,grounded:true,form:'kid'},_dropNode={x:0,y:0,z:0};
const _transEdgeGround=new Hit(),_transDir=new THREE.Vector3(),_transPos=new THREE.Vector3(),_transPrev=new THREE.Vector3(),_transVel=new THREE.Vector3(),_transNormal=new THREE.Vector3(),_transHit=new Hit(),_transRayOrigin=new THREE.Vector3(),_transRayOut={point:new THREE.Vector3(),normal:new THREE.Vector3()},_transWalkOpts={minNormalY:.68},_transEnd=new THREE.Vector3(),_transPoint=new THREE.Vector3(),_transRel=new THREE.Vector3();
function findDropEdge(from,toId){
 const nb=from?.nb;if(!nb)return undefined;
 for(let i=0;i<nb.length;i++){const e=nb[i];if(e.to===toId&&e.drop)return e;}
 return undefined;
}

const terrainRadius=squid=>{
 const raw=squid?PLAYER.s3SwimTerrainRadiusRaw:PLAYER.s3HumanoidTerrainRadiusRaw;
 return Number.isFinite(raw)&&Number.isFinite(PLAYER.s3TerrainDistanceScale)?raw*PLAYER.s3TerrainDistanceScale:PLAYER.radius;
};

/** A translated vertical capsule sweeps a parallelogram dilated by its radius.
 * Compare that exact axis surface against source triangles, including edge/face
 * crossings; endpoint fits or an elevated centre ray are insufficient. */
export function nativeDropClearance(level){
 const w=level.triangleWorld,q=Array.from({length:4},()=>new THREE.Vector3()),t0=new THREE.Triangle(),t1=new THREE.Triangle(),box=new THREE.Box3();
 const metrics={queries:0,triangleTests:0,distanceTests:0};
 let fits=true,skip=false,segment=false,thresh=0,bMinX=0,bMaxX=0,bMinY=0,bMaxY=0,bMinZ=0,bMaxZ=0;
 const visit=id=>{
  if(!fits||skip&&(w.flags[id]&4))return;
  const offset=id*9,vertices=w.triangles;
  const x0=vertices[offset],x1=vertices[offset+3],x2=vertices[offset+6];
  if((x0<bMinX&&x1<bMinX&&x2<bMinX)||(x0>bMaxX&&x1>bMaxX&&x2>bMaxX))return;
  const y0=vertices[offset+1],y1=vertices[offset+4],y2=vertices[offset+7];
  if((y0<bMinY&&y1<bMinY&&y2<bMinY)||(y0>bMaxY&&y1>bMaxY&&y2>bMaxY))return;
  const z0=vertices[offset+2],z1=vertices[offset+5],z2=vertices[offset+8];
  if((z0<bMinZ&&z1<bMinZ&&z2<bMinZ)||(z0>bMaxZ&&z1>bMaxZ&&z2>bMaxZ))return;
  const tri=w.triangle(id);metrics.triangleTests++;if(!box.intersectsTriangle(tri))return;
  let distance;
  if(segment)distance=w._capsuleDistance(q[0],q[3],tri);
  else{
   const ta=tri.a,tb=tri.b,tc=tri.c,q0=q[0],q1=q[1],q2=q[2],q3=q[3];
   // Exact plane-distance pre-reject for the entire swept quad q[0..3] against tri.
   const v0x=tc.x-tb.x,v0y=tc.y-tb.y,v0z=tc.z-tb.z,v1x=ta.x-tb.x,v1y=ta.y-tb.y,v1z=ta.z-tb.z;
   const nx=v0y*v1z-v0z*v1y,ny=v0z*v1x-v0x*v1z,nz=v0x*v1y-v0y*v1x,nLenSq=nx*nx+ny*ny+nz*nz;
   if(nLenSq>1e-20){
    const r0=nx*(q0.x-ta.x)+ny*(q0.y-ta.y)+nz*(q0.z-ta.z);
    const r1=nx*(q1.x-ta.x)+ny*(q1.y-ta.y)+nz*(q1.z-ta.z);
    const r2=nx*(q2.x-ta.x)+ny*(q2.y-ta.y)+nz*(q2.z-ta.z);
    const r3=nx*(q3.x-ta.x)+ny*(q3.y-ta.y)+nz*(q3.z-ta.z);
    if((r0>0&&r1>0&&r2>0&&r3>0)||(r0<0&&r1<0&&r2<0&&r3<0)){
     const a0=r0<0?-r0:r0,a1=r1<0?-r1:r1,a2=r2<0?-r2:r2,a3=r3<0?-r3:r3;
     let m=a0<a1?a0:a1;if(a2<m)m=a2;if(a3<m)m=a3;
     if(m*m>=thresh*thresh*nLenSq){metrics.distanceTests++;return;}
    }
   }
   distance=w._capsuleDistance(ta,tb,t0);
   if(distance>=thresh){const d=w._capsuleDistance(ta,tb,t1);if(d<distance)distance=d;}
   if(distance>=thresh){const d=w._capsuleDistance(tb,tc,t0);if(d<distance)distance=d;}
   if(distance>=thresh){const d=w._capsuleDistance(tb,tc,t1);if(d<distance)distance=d;}
   if(distance>=thresh){const d=w._capsuleDistance(tc,ta,t0);if(d<distance)distance=d;}
   if(distance>=thresh){const d=w._capsuleDistance(tc,ta,t1);if(d<distance)distance=d;}
   if(distance>=thresh){const d=w._capsuleDistance(q0,q1,tri);if(d<distance)distance=d;}
   if(distance>=thresh){const d=w._capsuleDistance(q1,q3,tri);if(d<distance)distance=d;}
   if(distance>=thresh){const d=w._capsuleDistance(q3,q2,tri);if(d<distance)distance=d;}
   if(distance>=thresh){const d=w._capsuleDistance(q2,q0,tri);if(d<distance)distance=d;}
  }
  metrics.distanceTests++;if(distance<thresh){fits=false;return false;}
 };
 const clear=(from,to,radius,lift,height,skipGrates=false)=>{
  const low=lift+radius,high=low>height-radius?low:height-radius;
  const fx=from.x,fy=from.y,fz=from.z,tx=to.x,ty=to.y,tz=to.z;
  q[0].set(fx,fy+low,fz);q[1].set(fx,fy+high,fz);
  q[2].set(tx,ty+low,tz);q[3].set(tx,ty+high,tz);
  bMinX=(fx<tx?fx:tx)-radius;bMaxX=(fx>tx?fx:tx)+radius;
  bMinY=(fy<ty?fy:ty)+low-radius;bMaxY=(fy>ty?fy:ty)+high+radius;
  bMinZ=(fz<tz?fz:tz)-radius;bMaxZ=(fz>tz?fz:tz)+radius;
  box.min.set(bMinX,bMinY,bMinZ);box.max.set(bMaxX,bMaxY,bMaxZ);
  const dx=tx-fx,dz=tz-fz,vertical=dx*dx+dz*dz<1e-20;
  segment=vertical||high-low<1e-10;
  if(vertical){q[0].y=(fy<ty?fy:ty)+low;q[3].y=(fy>ty?fy:ty)+high;}
  else if(segment)q[3].copy(q[2]);
  else {t0.set(q[0],q[1],q[2]);t1.set(q[1],q[3],q[2]);}
  fits=true;skip=skipGrates;thresh=radius-.003;metrics.queries++;
  w.queryBox(box.min,box.max,visit,true);
  return fits;
 };
 return {clear,metrics};
}

/** Conservatively screen an ordinary no-shot, zero-AP Shooter walk-off.
 * Ground probes and acceleration use existing controller owners. Gravity is
 * integrated after real support ends; no suspended horizontal dogleg is used.
 * The edge requires human form. The wider swim shape is screened separately;
 * a source railing may admit a genuine human departure while blocking swim. */
export function nativeDropTransition(graph,upper,lower){
 const L=graph.level,P=graph.physics;if(!L.manifest.sourceNavigation?.highDrops)return null;
 const dx=lower.x-upper.x,dz=lower.z-upper.z,length=Math.hypot(dx,dz),fall=upper.y-lower.y;
 if(fall<=1.25||lower.y<=PLAYER.fallDeathY+.5||length<.1||length>graph.step*2.01||!lower.nativePaintable)return null;
 // A lower layer beneath the interior of an upper floor is not a departure.
 // Ordinary walking edges already carry the actor toward that floor's real
 // boundary. Screen only its supported edge instead of simulating every roof
 // point over a distant lower layer for several seconds.
 const edgeGround=_transEdgeGround;
 P.groundProbe(lower.x,upper.y,lower.z,PLAYER.stepUp,PLAYER.stepDown,PLAYER.footRadius,edgeGround,false);
 if(edgeGround.hit&&Math.abs(edgeGround.y-upper.y)<=.5)return null;
 const key=upper.id+':'+dx/length+':'+dz/length,cache=graph._nativeDropCache||(graph._nativeDropCache=new Map());
 if(cache.has(key))return cache.get(key);
 cache.set(key,null);
 const sweep=graph._nativeDropClearance||(graph._nativeDropClearance=nativeDropClearance(L)),direction=_transDir.set(dx/length,0,dz/length),pos=_transPos.set(upper.x,upper.y,upper.z),previous=_transPrev.copy(pos),velocity=_transVel.set(0,0,0),normal=_transNormal.set(0,1,0),hit=_transHit;
 const human=terrainRadius(false),squid=terrainRadius(true),step=1/60,groundSpeed=weightSpeedCurve('shooter','run')[0]*60;
 if(!P.bodyFits(pos,human,PLAYER.stepUp,PLAYER.height,false,.003))return null;
 let squidClearance=P.bodyFits(pos,squid,PLAYER.squidBodyLift,PLAYER.squidHeight,true,.003);
 let grounded=true,dropped=false,landed=null,time=0;
 for(let frame=0;frame<180;frame++){
  previous.copy(pos);const wasGrounded=grounded;
  if(grounded)stepGroundVelocity(velocity,direction.x,direction.z,groundSpeed,PLAYER.s3GroundAccel??36,step);
  else stepGroundVelocity(velocity,direction.x,direction.z,Math.max(PLAYER.runSpeed,PLAYER.airMinSpeed),PLAYER.airAccel,step);
  if(wasGrounded)velocity.y=-(velocity.x*normal.x+velocity.z*normal.z)/Math.max(.35,normal.y);
  else{let gravity=PLAYER.gravity;if(velocity.y<0)gravity*=PLAYER.fallGravityMul;if(Math.abs(velocity.y)<PLAYER.apexBand)gravity*=PLAYER.apexGravityMul;velocity.y=Math.max(-PLAYER.maxFall,velocity.y-gravity*step);}
  pos.addScaledVector(velocity,step);time+=step;
  const up=wasGrounded?PLAYER.stepUp:Math.max(previous.y,pos.y)-pos.y+PLAYER.ledgeAssist,down=wasGrounded?PLAYER.stepDown:.02;
  P.groundProbe(pos.x,pos.y,pos.z,up,down,PLAYER.footRadius,hit,false);
  grounded=!!hit.hit&&(wasGrounded||velocity.y<=.5&&hit.y>=pos.y-.02);
  if(grounded){pos.y=hit.y;normal.copy(hit.normal);velocity.y=0;}
  if(pos.y<upper.y-.6)dropped=true;
  if(pos.y<=PLAYER.fallDeathY+.5||!sweep.clear(previous,pos,human,PLAYER.stepUp,PLAYER.height))return null;
  if(squidClearance&&!sweep.clear(previous,pos,squid,PLAYER.squidBodyLift,PLAYER.squidHeight,true))squidClearance=false;
  if(dropped&&grounded){
   const source=L.triangleWorld.ray(_transRayOrigin.set(pos.x,pos.y+.1,pos.z),_dropDown,.3,_transWalkOpts,_transRayOut);
   if(source&&Math.abs(source.point.y-pos.y)<.12)landed={point:pos.clone(),face:L.data.triangleFace[source.triangle],triangle:source.triangle};
   break;
  }
 }
 if(!landed||landed.face<0)return null;
 const face=L.faces[landed.face],rel=_transRel.copy(landed.point).sub(face.origin),u=rel.dot(face.u),v=rel.dot(face.v),iu=Math.min(face.nu-1,Math.max(0,Math.floor(u/face.cu))),iv=Math.min(face.nv-1,Math.max(0,Math.floor(v/face.cv)));
 if(!face.turf||!L.mask[face.grid+iv*face.nu+iu])return null;
 let target=null,score=Infinity;
 for(const n of graph.nodes){if(!n.nativePaintable||Math.abs(n.y-landed.point.y)>.3)continue;const d=Math.hypot(n.x-landed.point.x,n.z-landed.point.z);if(d<=graph.step*.85&&d<score){target=n;score=d;}}
 if(!target||target.id===upper.id)return null;
 const end=_transEnd.set(target.x,target.y,target.z);
 for(let i=0,count=Math.max(1,Math.ceil(score/.1));i<=count;i++){
  const point=_transPoint.copy(landed.point).lerp(end,i/count),h=L.triangleWorld.ray(_transRayOrigin.set(point.x,point.y+.2,point.z),_dropDown,.4,_transWalkOpts,_transRayOut);
  if(!h||!(h.flags&2)||Math.abs(h.point.y-point.y)>.15)return null;
 }
 if(!P.bodyFits(end,human,PLAYER.stepUp,PLAYER.height,false,.003)||!sweep.clear(landed.point,end,human,PLAYER.stepUp,PLAYER.height))return null;
 squidClearance&&=P.bodyFits(end,squid,PLAYER.squidBodyLift,PLAYER.squidHeight,true,.003)&&sweep.clear(landed.point,end,squid,PLAYER.squidBodyLift,PLAYER.squidHeight,true);
 const edge={to:target.id,type:'drop',cost:Math.hypot(end.x-upper.x,end.z-upper.z)+time+1,drop:{upper:[upper.x,upper.y,upper.z],landing:end.toArray(),direction:direction.toArray(),seconds:time,sourceTriangle:landed.triangle,form:'kid',squidClearance,assurance:'Local 0AP Shooter human walk/gravity screening with continuous exact source capsule sweeps; swim-shape result recorded separately and retail navigation unverified'}};
 cache.set(key,edge);return edge;
}

/** Execute the screened departure with the existing ordinary human input. */
export function nativeDropTravelForm(brain,G){
 if(!G.level?.manifest?.sourceNavigation?.highDrops)return;
 const N=G.nav,from=N.nodes[brain.path?.[Math.max(0,brain.pi-1)]],to=N.nodes[brain.path?.[brain.pi]];
 if(findDropEdge(from,to?.id)){
  const input=brain.a.intent;input.squid=input.fire=input.jump=input.sub=input.special=false;
 }
}

/** A changed first contact needs its own physical walk to the source goal. */
function supportedDropTouchdown(G,actor,node){
 if(!nativeSourceFootSupported(G,actor,node))return false;
 const from=actor.pos,to=_dropTo.set(node.x,node.y,node.z),L=G.level,P=G.physics,down=_dropDown,foot=_dropFoot;
 const sweep=P._nativeLiveDropClearance||(P._nativeLiveDropClearance=nativeDropClearance(L));
 const previous=_dropPrev.copy(from),humanRadius=terrainRadius(false);
 const count=Math.max(1,Math.ceil(from.distanceTo(to)/.1));
 for(let i=0;i<=count;i++){
  const p=_dropPoint.copy(from).lerp(to,i/count),h=L.triangleWorld.ray(_dropRayOrigin.set(p.x,p.y+.25,p.z),down,.5,_transWalkOpts,_transRayOut);
  if(!h||!(h.flags&2)||L.data.triangleFace[h.triangle]<0)return false;
  const face=L.faces[L.data.triangleFace[h.triangle]],local=_dropLocal.copy(h.point).sub(face.origin),u=local.dot(face.u),v=local.dot(face.v),x=Math.max(0,Math.min(face.nu-1,Math.floor(u/face.cu))),z=Math.max(0,Math.min(face.nv-1,Math.floor(v/face.cv)));
  if(!face.turf||!L.containsOnFace(face,h.point)||!L.mask[face.grid+z*face.nu+x])return false;
  // The same installed ring that supports the real Actor predicts a short
  // ordinary walk. Its feet can sit above the source centre on a real slope.
  P.groundProbe(p.x,h.point.y,p.z,PLAYER.stepUp,PLAYER.stepDown,PLAYER.footRadius,foot,false);
  if(!foot.hit||foot.block<0||foot.block>=L.staticBlockCount||foot.normal.y<=.68)return false;
  p.y=foot.y;
  _dropNode.x=p.x;_dropNode.y=h.point.y;_dropNode.z=p.z;
  if(!nativeSourceFootSupported(G,_dropProbe,_dropNode)||!P.bodyFits(p,humanRadius,PLAYER.stepUp,PLAYER.height,false,.003)||!sweep.clear(previous,p,humanRadius,PLAYER.stepUp,PLAYER.height))return false;
  previous.copy(p);
 }
 return true;
}

/** Keep an ordinary departure committed until a real grounded touchdown.
 * The stock follower may advance its waypoint while still 1.8 units above it,
 * turning toward the next source support before gravity completes the drop. */
export function updateNativeDrop(brain,G,dt){
 const a=brain.a,N=G.nav;if(!G.level?.manifest?.sourceNavigation?.highDrops||!N||!brain.path||!a.alive||a.s3?.squidSpawn||a.superJumpState||a.specialActive){brain._nativeDrop=null;return false;}
 const old=brain._nativeDrop;
 if(old&&(old.level!==G.level||old.nav!==N||old.match!==G.match||old.mode!==G.match?.mode)){brain._nativeDrop=null;brain.path=null;brain.repath=brain.goalTimer=0;return false;}
 let index=brain.pi;
 if(index===0&&brain.path.length>1){const first=N.nodes[brain.path[0]];if(Math.hypot(a.pos.x-first.x,a.pos.z-first.z)<.8&&Math.abs(a.pos.y-first.y)<.3)index=1;}
 const from=N.nodes[brain.path[Math.max(0,index-1)]],to=N.nodes[brain.path[index]],edge=findDropEdge(from,to?.id);
 if(!edge){brain._nativeDrop=null;return false;}
 const d=edge.drop,start=_dropStart.fromArray(d.upper),goal=_dropGoal.fromArray(d.landing);
 const state=brain._nativeDrop?.edge===edge&&brain._nativeDrop.path===brain.path?brain._nativeDrop:(brain._nativeDrop={edge,path:brain.path,phase:'approach',seconds:0,level:G.level,nav:N,match:G.match,mode:G.match?.mode});state.seconds+=dt;
 if(state.seconds>8){brain._nativeDrop=null;brain.path=null;brain.repath=brain.goalTimer=0;return false;}
 brain.pi=index;brain.noProg=0;
 const input=a.intent;input.fire=input.squid=input.jump=input.sub=input.special=false;
 if(state.phase==='approach'){
  const delta=start.sub(a.pos).setY(0);
  if(nativeSourceFootSupported(G,a,from)&&delta.length()<.12&&Math.hypot(a.vel.x,a.vel.z)<.65)state.phase='depart';
  else {if(delta.length()>.12){input.move.copy(delta);if(input.move.length()>1)input.move.normalize();}else input.move.set(0,0,0);return true;}
 }
 if(!a.grounded)state.airborne=true;
 if(state.airborne&&a.grounded&&!state.touchdownScreened){
  state.touchdownScreened=supportedDropTouchdown(G,a,to);
  if(!state.touchdownScreened){
  // Actual first contact can differ from the forecast when the incoming
  // velocity or source foot ring selects another intact surface. Stop through
  // ordinary input and let real navigation plan from that genuine touchdown.
  input.move.set(0,0,0);brain.path=null;brain.repath=brain.goalTimer=0;brain._nativeDrop=null;return true;
  }
 }
 if(a.grounded&&nativeSourceFootSupported(G,a,to)){
  const delta=goal.sub(a.pos).setY(0);
  if(delta.length()<.35){brain.pi=index+1;brain._nativeDrop=null;return false;}
  input.move.copy(delta);if(input.move.length()>1)input.move.normalize();return true;
 }
 input.move.fromArray(d.direction);return true;
}
