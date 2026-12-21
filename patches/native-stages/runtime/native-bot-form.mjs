import * as THREE from 'three';
import {PLAYER} from '../../../src/config.js';
import {Hit,GroundHit} from '../../../src/game/physics.js';
import {nativeDropClearance} from './native-drop.mjs';
import {nativeTowerRider} from './native-ranked-boarding.mjs';

const screens=new WeakMap();
const radius=squid=>{
 const raw=squid?PLAYER.s3SwimTerrainRadiusRaw:PLAYER.s3HumanoidTerrainRadiusRaw;
 return Number.isFinite(raw)&&Number.isFinite(PLAYER.s3TerrainDistanceScale)?raw*PLAYER.s3TerrainDistanceScale:PLAYER.radius;
};

const Q_POS_XZ=0.08,Q_POS_Y=0.05,Q_NODE=0.04;
const COARSE_STEP=0.25,FINE_STEP=0.1,FLAT_DY=0.04,FLAT_NY=0.96;

/** A source walk can fit the human capsule while its wider swim shape meets
 * a real floor contour. Select ordinary human input only after screening that
 * actual grounded position to the current source waypoint. Flat coplanar spans
 * use a single exact swept capsule test; sloped/curved spans refine adaptively
 * down to 0.1 m. Actor acceleration, support snapping and collision remain
 * authoritative. */
function _walkGroundedForm(G,L,a,screen,goal,distance,r,lift,height,squid){
 const stepUp=squid?PLAYER.squidStepUp:PLAYER.stepUp,stepDown=PLAYER.stepDown,foot=PLAYER.footRadius;
 const ax=a.pos.x,az=a.pos.z,dx=goal.x-ax,dz=goal.z-az,staticCount=L.staticBlockCount;
 const previous=screen.previous.copy(a.pos),point=screen.point,ground=screen.ground,clear=screen.clearance.clear;
 // Flat fast-path: nativeDropClearance.clear sweeps the continuous quad from
 // previous to goal, so when endpoints and midpoint lie on a flat solid deck,
 // one sweep is equivalent to many 0.1 m sub-steps. Each form probes with its
 // own stepUp and skipGrates flag so grates and 0.25-0.35 m curbs stay exact.
 if(Math.abs(goal.y-a.pos.y)<=FLAT_DY&&(a.ground?.normal?.y??0)>FLAT_NY&&distance>COARSE_STEP){
  G.physics.groundProbe(ax+dx*.5,a.pos.y,az+dz*.5,stepUp,stepDown,foot,ground,squid);
  if(ground.hit&&ground.block>=0&&ground.block<staticCount&&ground.normal.y>FLAT_NY&&Math.abs(ground.y-a.pos.y)<=FLAT_DY){
   return clear(previous,goal,r,lift,height,squid);
  }
 }
 const coarseCount=Math.max(1,Math.ceil(distance/COARSE_STEP));
 let prevT=0;
 for(let i=1;i<=coarseCount;i++){
  const t=i/coarseCount,segLen=distance*(t-prevT);
  point.set(ax+dx*t,previous.y,az+dz*t);
  G.physics.groundProbe(point.x,point.y,point.z,stepUp,stepDown,foot,ground,squid);
  if(!ground.hit||ground.block<0||ground.block>=staticCount||ground.normal.y<=.68)return null;
  const yVal=ground.y,nyVal=ground.normal.y;point.y=yVal;
  if(segLen>.12&&(Math.abs(yVal-previous.y)>FLAT_DY||nyVal<=FLAT_NY)){
   const subCount=Math.max(2,Math.ceil(segLen/FINE_STEP));
   for(let j=1;j<=subCount;j++){
    const st=prevT+(t-prevT)*(j/subCount);
    point.set(ax+dx*st,previous.y,az+dz*st);
    G.physics.groundProbe(point.x,point.y,point.z,stepUp,stepDown,foot,ground,squid);
    if(!ground.hit||ground.block<0||ground.block>=staticCount||ground.normal.y<=.68)return null;
    point.y=ground.y;
    if(!clear(previous,point,r,lift,height,squid))return false;
    previous.copy(point);
   }
  }else{
   if(!clear(previous,point,r,lift,height,squid))return false;
   previous.copy(point);
  }
  prevT=t;
 }
 return true;
}
export function nativeSourceGroundedForm(brain,G){
 const L=G.level,a=brain.a,it=a?.intent,N=G.nav;
 if(!L?.native||!a?.alive||!a.grounded||a.climbing||a.specialActive||a.superJumpState||a.s3?.squidSpawn||brain.target||!it?.squid||it.jump||it.sub||it.special||it.throw||!it.move?.lengthSq()||nativeTowerRider(G,a)||brain._nativeTowerBoarding)return false;
 if(!a.ground?.hit||a.ground.block<0||a.ground.block>=L.staticBlockCount||a.ground.normal.y<=.68)return false;
 const from=N?.nodes[brain.path?.[Math.max(0,brain.pi-1)]],node=N?.nodes[brain.path?.[brain.pi]],nb=from?.nb;
 let edge;if(nb&&node)for(let i=0;i<nb.length;i++)if(nb[i].to===node.id){edge=nb[i];break;}
 if(!node||edge?.type!=='walk'||edge.climb||edge.drop||Math.abs(node.y-a.pos.y)>.5||Math.hypot(node.x-a.pos.x,node.z-a.pos.z)>Math.max(.25,N.step??1)*2.01)return false;
 let screen=screens.get(L);
 if(!screen){
  screen={clearance:nativeDropClearance(L),origin:new THREE.Vector3(),down:new THREE.Vector3(0,-1,0),hit:new Hit(),ground:new GroundHit(),previous:new THREE.Vector3(),point:new THREE.Vector3(),goal:new THREE.Vector3(),nodeGoal:new THREE.Vector3()};
  screens.set(L,screen);
 }
 const canonicalStatic=L.blocks.length===L.staticBlockCount&&G.physics?.level===L&&
  G.physics.raycast===G.physics.constructor.prototype.raycast&&
  G.physics.groundProbe===G.physics.constructor.prototype.groundProbe&&
  L.triangleWorld?.hasCanonicalRay?.();
 const sqR=radius(true),kidR=radius(false);
 const qpx=Math.round(a.pos.x/Q_POS_XZ),qpy=Math.round(a.pos.y/Q_POS_Y),qpz=Math.round(a.pos.z/Q_POS_XZ);
 const qnx=Math.round(node.x/Q_NODE),qny=Math.round(node.y/Q_NODE),qnz=Math.round(node.z/Q_NODE);
 const memo=brain._groundedFormMemo;
 if(canonicalStatic&&memo&&memo.level===L&&memo.rev===L.collisionRevision&&memo.physics===G.physics&&
  memo.qnx===qnx&&memo.qny===qny&&memo.qnz===qnz&&
  memo.qpx===qpx&&memo.qpy===qpy&&memo.qpz===qpz&&
  memo.sqR===sqR&&memo.kidR===kidR&&
  memo.stepUp===PLAYER.stepUp&&memo.sqStepUp===PLAYER.squidStepUp&&
  memo.stepDown===PLAYER.stepDown&&memo.foot===PLAYER.footRadius&&
  memo.sqLift===PLAYER.squidBodyLift&&memo.sqH===PLAYER.squidHeight&&memo.h===PLAYER.height){
  if(!memo.result)return false;
  it.squid=false;
  return true;
 }
 let goalOk=false;
 if(canonicalStatic&&screen.nodeRev===L.collisionRevision&&screen.nodePhysics===G.physics&&
  screen.nx===node.x&&screen.ny===node.y&&screen.nz===node.z){
  goalOk=screen.nodeOk;
  if(goalOk)screen.goal.copy(screen.nodeGoal);
 }else{
  const hit=G.physics.raycast(screen.origin.set(node.x,node.y+.1,node.z),screen.down,.3,screen.hit);
  goalOk=!!(hit.hit&&hit.triangle>=0&&hit.normal.y>.68&&Math.abs(hit.point.y-node.y)<.16&&hit.block>=0&&hit.block<L.staticBlockCount);
  if(goalOk)screen.goal.copy(hit.point);
  if(canonicalStatic){
   screen.nodeRev=L.collisionRevision;screen.nodePhysics=G.physics;
   screen.nx=node.x;screen.ny=node.y;screen.nz=node.z;screen.nodeOk=goalOk;
   if(goalOk)screen.nodeGoal.copy(hit.point);
  }
 }
 if(!goalOk)return false;
 const goal=screen.goal,distance=Math.hypot(goal.x-a.pos.x,goal.z-a.pos.z);
 const admitted=_walkGroundedForm(G,L,a,screen,goal,distance,sqR,PLAYER.squidBodyLift,PLAYER.squidHeight,true)===false
  &&_walkGroundedForm(G,L,a,screen,goal,distance,kidR,PLAYER.stepUp,PLAYER.height,false)===true;
 if(canonicalStatic){
  const m=memo||(brain._groundedFormMemo={});
  m.level=L;m.rev=L.collisionRevision;m.physics=G.physics;
  m.qnx=qnx;m.qny=qny;m.qnz=qnz;
  m.qpx=qpx;m.qpy=qpy;m.qpz=qpz;
  m.sqR=sqR;m.kidR=kidR;m.stepUp=PLAYER.stepUp;m.sqStepUp=PLAYER.squidStepUp;
  m.stepDown=PLAYER.stepDown;m.foot=PLAYER.footRadius;
  m.sqLift=PLAYER.squidBodyLift;m.sqH=PLAYER.squidHeight;m.h=PLAYER.height;
  m.result=admitted;
 }
 if(!admitted)return false;
 it.squid=false;
 return true;
}
