import * as THREE from 'three';
import {nativeTowerBoarding} from './native-tower-boarding.mjs';
import {nativeSourceFootSupported} from './native-bot-support.mjs';
import {nativeApproachEdgeAllowed} from './native-bots.mjs';
import {botSafeRankedFire, botHasLoadedPencilRounds} from '../../splatoon3/runtime/bot-turf-paint.mjs';
const _boardDir=new THREE.Vector3(),_boardPoint=new THREE.Vector3(),_boardOrigin=new THREE.Vector3(),_boardDown=new THREE.Vector3(0,-1,0),_boardAim=new THREE.Vector3();

/** Use the source-screened static supports already selected with the vehicle
 * route. A generic radial node is not a proof of a legal human boarding arc. */
export function nativeRankedTowerApproach(brain,target,engine,G){
 const N=G.nav,proofs=engine.stage?.tower?.boarding?.approaches;
 if(!G.level?.native||!Array.isArray(proofs))return null;
 const start=N.nearest(brain.a.pos,1.2);if(start<0)return false;
 // At rest the dynamic deck itself can reject the final part of its own
 // approach. Reuse the source-only jump checked before the collider was added.
 const tower=engine.stage.tower,center=tower.path?.[tower.centerIndex];
 const atCenter=center&&Math.hypot(center[0]-target.x,center[1]-target.y,center[2]-target.z)<1e-6;
 const initial=atCenter&&tower.boarding.centerApproach;
 const screen=initial?null:nativeTowerBoarding(G,N.validIds,G.physics.actorBody,tower.halfSize);
 const wallApproach=!!G.level.manifest?.sourceNavigation?.wallApproach;
 const acceptEdge=wallApproach?(e)=>nativeApproachEdgeAllowed(brain.a,e):null;
 let best=null;
 for(const id of initial?[initial.sourceNode]:new Set(proofs.map(p=>p.sourceNode))){
  if(!N.valid[id])continue;
  const proof=initial||screen.find(id,[target.x,target.y,target.z]);if(!proof)continue;
  if(!N.valid[proof.sourceNode])continue;
  const path=N.path(start,proof.sourceNode,brain.a.team,Math.max(6000,N.nodes.length*4),acceptEdge);if(!path)continue;
  let cost=0;for(let i=1;i<path.length;i++)cost+=N.nodes[path[i-1]].nb.find(e=>e.to===path[i]&&(!acceptEdge||acceptEdge(e)))?.cost??1;
  if(!best||cost<best.cost)best={path,proof,cost};
 }
 if(!best){brain._nativeTowerBoarding=null;return false;}
 brain.path=best.path;brain.pi=Math.min(1,best.path.length-1);brain.goal=best.proof.sourceNode;brain.bestD=Infinity;brain.noProg=0;
 brain._rankedApproachGoal={...target};brain._rankedApproachNode=best.proof.sourceNode;
 brain._nativeTowerBoarding={proof:best.proof,target:{...target},phase:'approach',seconds:0,totalSeconds:0,level:G.level,nav:G.nav,world:G.match?.rankedWorld,engine};
 return true;
}

/** The existing Actor performs the jump and the existing RankedWorld counts
 * and carries the rider. This supplies ordinary human move/jump input only. */
export function updateNativeTowerBoarding(brain,G,engine,dt){
 const state=brain._nativeTowerBoarding,a=brain.a,w=G.match?.rankedWorld;
 if(!state)return false;
 if(!G.level?.native||engine?.mode!=='tower'||G.match?.mode!=='tower'||!w||w.level!==G.level||w.match!==G.match||G.level.blocks[w.towerBlockId]!==w.towerBlock||!a.alive||a.specialActive||a.superJumpState||a.s3?.squidSpawn||state.level!==G.level||state.nav!==G.nav||state.world!==w||state.engine!==engine){brain._nativeTowerBoarding=null;return false;}
 if(nativeTowerRider(G,a)){brain._nativeTowerBoarding=null;return false;}
 const deck=w.towerBlock?.center;
 if(!deck||Math.hypot(deck.x-state.target.x,deck.z-state.target.z)>.15||Math.abs(w._towerDeckTop-state.target.y)>.1){brain._nativeTowerBoarding=null;brain.repath=0;return false;}
 const p=state.proof,start=(state.startScratch||(state.startScratch=new THREE.Vector3())).fromArray(p.start),end=(state.endScratch||(state.endScratch=new THREE.Vector3())).fromArray(p.end),it=a.intent;
 if(state.phase==='approach'){
  const node=G.nav.nodes[p.sourceNode];
  const distance=Math.hypot(a.pos.x-start.x,a.pos.z-start.z);
  if(distance>.85||!nativeSourceFootSupported(G,a,node))return false;
  // A freshly replanned one-node path can run past the jump point forever.
  // Brake on the verified support, then use the same ordinary jump as before.
  if(distance>.18||Math.hypot(a.vel.x,a.vel.z)>.65){
   it.fire=it.squid=it.jump=it.sub=it.special=false;
   it.move.copy(start).sub(a.pos).setY(0).multiplyScalar(.65);
   if(distance<=.12)it.move.set(0,0,0);
   return true;
  }
  state.phase='hop';state.seconds=0;state.totalSeconds=0;
 }
 state.seconds+=dt;state.totalSeconds=(state.totalSeconds||0)+dt;
 if(state.totalSeconds>2){brain._nativeTowerBoarding=null;brain.repath=0;return false;}
 it.fire=it.squid=it.jump=it.sub=it.special=false;it.move.set(0,0,0);brain.noProg=0;
 // Enemy ink changes the real jump height. Repaint the actual supported
 // launch floor through the installed weapon before requesting the arc.
 if(a.grounded&&a.groundTeam===2){
  state.seconds=0;
  const direction=_boardDir.copy(start).sub(end).setY(0).normalize(),point=_boardPoint.copy(a.pos).addScaledVector(direction,.5);
  const hit=G.physics.raycast(_boardOrigin.set(point.x,a.pos.y+.2,point.z),_boardDown,.5);
  if(!hit.hit||hit.face<0){brain._nativeTowerBoarding=null;brain.repath=0;return false;}
  const aim=_boardAim.copy(hit.point).sub(a.pos);aim.y-=1.05;a.aimYaw=brain.aimYaw=Math.atan2(aim.x,aim.z);a.aimPitch=brain.aimPitch=Math.atan2(aim.y,Math.hypot(aim.x,aim.z));a.aimPoint.copy(hit.point);
  if(!a.weaponRunner?.s3ShooterCancelMain&&(a.ink>15||botHasLoadedPencilRounds(a))) {
   botSafeRankedFire(brain,a,dt,a.ink/100,it.move);
  } else brain._rankedSafePrevFire=false;
  return true;
 }
 it.move.copy(end).sub(a.pos).setY(0);if(it.move.length()<.1)it.move.set(0,0,0);else it.move.normalize();
 it.jump=p.jumping&&state.seconds<1.1;brain.mode='ranked';
 return true;
}

/** Static waypoint steering cannot own an actually supported moving rider. */
export function nativeTowerRider(G,actor){
 const match=G.match,w=match?.rankedWorld;
 if(!(G.level?.native&&match?.mode==='tower'&&match.ranked?.mode==='tower'&&match.ranked?.stage?.tower?.boarding?.approaches?.length&&w?.level===G.level&&w.match===match&&w.towerBlockId>=0&&G.level.blocks[w.towerBlockId]===w.towerBlock&&actor?.alive&&actor.grounded&&actor.ground?.hit))return false;
 const bid=actor.ground.block;
 if(bid===w.towerBlockId)return true;
 const gIdx=w.towerGrateBlockIds?.indexOf(bid)??-1;
 return gIdx>=0&&G.level.blocks[bid]===w.towerGrateBlocks?.[gIdx];
}
