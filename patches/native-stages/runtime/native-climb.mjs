function findStraightClimbEdge(list, toId) {
 if(!list)return null;
 for(let i=0;i<list.length;i++){
  const e=list[i];
  if(e&&e.to===toId&&e.type==='climb'&&(!e.climb?.kind||e.climb.kind==='straight'))return e;
 }
 return null;
}
function findMissingClimbSample(samples, paint, team, actorY) {
 if(!samples)return null;
 for(let i=0;i<samples.length;i++){
  const s=samples[i];
  if(s&&s.point[1]>=actorY+.15&&paint.sample(s.face,s.u,s.v)!==team+1)return s;
 }
 return null;
}
import * as THREE from 'three';
import { PLAYER } from '../../../src/config.js';
import { Physics } from '../../../src/game/physics.js';
// A clean swim up a painted wall takes about a second. A bot that keeps swimming
// this long (s) without gaining height is slipping off a lip it cannot pass.
const SWIM_STALL=3,FAILED_CLIMB_COST=30;
const terrainRadius=squid=>{const raw=squid?PLAYER.s3SwimTerrainRadiusRaw:PLAYER.s3HumanoidTerrainRadiusRaw;return Number.isFinite(raw)&&Number.isFinite(PLAYER.s3TerrainDistanceScale)?raw*PLAYER.s3TerrainDistanceScale:PLAYER.radius;};
const _v0=new THREE.Vector3(),_v1=new THREE.Vector3(),_v2=new THREE.Vector3();

/** Opt-in display-derived wall transitions. No collision or paint is changed.
 * Every rise needs an uninterrupted paintable wall, capsule corridor, supported
 * approach and supported landing. Ownership is checked by the live controller. */
export function nativeClimbTransition(graph,lower,upper){
 const {level,physics}=graph;if(!level.manifest.sourceNavigation?.wallClimb)return null;
 const rise=upper.y-lower.y,dx=upper.x-lower.x,dz=upper.z-lower.z,length=Math.hypot(dx,dz);
 if(lower.y<=PLAYER.fallDeathY||upper.y<=PLAYER.fallDeathY||rise<=1.25||length<.1||length>graph.step*1.01)return null;
 const direction=new THREE.Vector3(dx/length,0,dz/length),origin=new THREE.Vector3(lower.x,lower.y+.3,lower.z);
 const first=physics.raycast(origin,direction,length+.25);
 if(!first.hit||first.face<0||Math.abs(first.normal.y)>.15||first.normal.dot(direction)>-.9)return null;
 return sourceClimbAtLine(graph,lower,upper,first,direction,length,rise,0,false);
}
function sourceClimbAtLine(graph,lower,upper,first,direction,length,rise,offset,checkMargin){
 const {level,physics}=graph,origin=new THREE.Vector3();
 const humanRadius=terrainRadius(false),swimRadius=terrainRadius(true),normal=first.normal.clone(),tangent=new THREE.Vector3(normal.z,0,-normal.x),wall=first.point.clone().addScaledVector(tangent,offset),spine=wall.clone().addScaledVector(normal,swimRadius+.002),samples=[];
 const heights=[];for(let y=lower.y+.3;y<upper.y-.05;y+=.15)heights.push(y);heights.push(upper.y-.015);
 for(const y of heights){
  origin.set(spine.x,y,spine.z);const hit=physics.raycast(origin,direction,PLAYER.radius+.45);
  if(!hit.hit||hit.face<0||Math.abs(hit.normal.y)>.15||hit.normal.dot(normal)<.97)return null;
  const face=level.faces[hit.face];if(!face?.wall||!level.containsOnFace(face,hit.point))return null;
  const i=Math.max(0,Math.min(face.nu-1,Math.floor(hit.u/face.cu))),j=Math.max(0,Math.min(face.nv-1,Math.floor(hit.v/face.cv)));
  if(!level.mask[face.grid+j*face.nu+i])return null;
  if(checkMargin)for(const side of [-.05,.05]){
   const margin=physics.raycast(origin.clone().addScaledVector(tangent,side),direction,PLAYER.radius+.45);
   if(!margin.hit||margin.face<0||Math.abs(margin.normal.y)>.15||margin.normal.dot(normal)<.97)return null;
   const chart=level.faces[margin.face];if(!chart?.wall||!level.containsOnFace(chart,margin.point))return null;
   const mi=Math.max(0,Math.min(chart.nu-1,Math.floor(margin.u/chart.cu))),mj=Math.max(0,Math.min(chart.nv-1,Math.floor(margin.v/chart.cv)));
   if(!level.mask[chart.grid+mj*chart.nu+mi])return null;
  }
  samples.push({point:hit.point.toArray(),face:hit.face,u:hit.u,v:hit.v,capOnly:y>upper.y-.05});
 }
 if(samples.length<3)return null;
 for(const sample of samples){const extent=new THREE.Vector3(...sample.point).sub(wall).dot(normal);if(extent>0)spine.addScaledVector(normal,Math.max(0,extent+swimRadius+.002-spine.clone().sub(wall).dot(normal)));}
 // Attachment must reach every original wall plane with the live Actor ray.
 // A recessed display wall behind a protruding lower seam is not climbable
 // merely because a capsule fits alongside its bounding extent.
 if(samples.some(sample=>spine.clone().sub(new THREE.Vector3(...sample.point)).dot(normal)>PLAYER.radius+(sample.capOnly ? .45 : .35)-.001))return null;
 // Paint the whole rise from a supported human firing stance inside the normal
 // bot pitch range. This also prevents paths that require shooting through a
 // ceiling or hovering beside a wall to acquire its upper ink.
 const distance=Math.max(1.1,(rise-.65)/Math.tan(.9)),stance=wall.clone().addScaledVector(normal,distance).setY(lower.y),down=new THREE.Vector3(0,-1,0);
 for(let t=0;t<=1;t+=.2){origin.set(lower.x+(stance.x-lower.x)*t,lower.y+.35,lower.z+(stance.z-lower.z)*t);const ground=physics.raycast(origin,down,.7);if(!ground.hit||ground.normal.y<.68||Math.abs(ground.point.y-lower.y)>.16)return null;origin.y=lower.y+.01;if(!physics.bodyFits(origin,humanRadius,PLAYER.stepUp,PLAYER.height,false,.015))return null;}
 for(const sample of samples){origin.copy(stance).setY(stance.y+1.05);const target=new THREE.Vector3(...sample.point),delta=target.sub(origin),length=delta.length();if(physics.raycast(origin,delta.multiplyScalar(1/length),length-.025).hit)return null;}
 // Human painting stance and entire vertical corridor also reject low ceilings.
 for(let y=lower.y;y<=upper.y+.4;y+=.25){origin.set(spine.x,y,spine.z);if(!physics.bodyFits(origin,swimRadius,PLAYER.squidBodyLift,PLAYER.squidHeight,true,.015))return null;}
 for(let t=0;t<=1;t+=.2){origin.set(spine.x+(upper.x-spine.x)*t,upper.y+.45,spine.z+(upper.z-spine.z)*t);if(!physics.bodyFits(origin,swimRadius,PLAYER.squidBodyLift,PLAYER.squidHeight,true,.015))return null;}
 return {to:upper.id,type:'climb',cost:length+rise*1.8+distance*2+4,climb:{lower:[lower.x,lower.y,lower.z],upper:[upper.x,upper.y,upper.z],normal:normal.toArray(),spine:[spine.x,lower.y,spine.z],paintStance:stance.toArray(),samples,...(checkMargin?{contactMargin:.05}:{}),assurance:'Inferred source paintable wall, supported firing stance and live capsule corridor; retail navigation unverified'}};
}

/** First edge to toId, as Array.prototype.find returned it, without a closure. */
function firstEdgeTo(list,toId){
 if(!list)return undefined;
 for(let i=0;i<list.length;i++){const e=list[i];if(e.to===toId)return e;}
 return undefined;
}
/** A waypoint's swim-capsule clearance only changes with the static collision
 * world, so it is cached per nav node while no moving block or dynamic/custom
 * body test is installed. Any of those falls back to the live query. */
function waypointSwimBodyFitsLive(P,to,radius,lift,height){return P.bodyFits(_v0.set(to.x,to.y+.01,to.z),radius,lift,height,true,.015);}
function waypointSwimBodyFits(G,N,to,radius){
 const L=G.level,P=G.physics,lift=PLAYER.squidBodyLift,height=PLAYER.squidHeight;
 if(!L?.native||P?.level!==L||Object.hasOwn(P,'bodyFits')||!Number.isInteger(L.staticBlockCount)||L.blocks?.length!==L.staticBlockCount||
    (P.dynamic&&P.dynamic.bodyFits!==Physics.prototype.bodyFits)||!Number.isInteger(to.id)||N?.nodes?.[to.id]!==to)return waypointSwimBodyFitsLive(P,to,radius,lift,height);
 let cache=L._nativeClimbWaypointFit;
 if(!cache||cache.physics!==P||cache.bodyFitsFn!==P.bodyFits||cache.world!==L.triangleWorld||cache.revision!==L.collisionRevision||
    cache.nav!==N||cache.navNodes!==N.nodes||cache.radius!==radius||cache.lift!==lift||cache.height!==height)
  cache=L._nativeClimbWaypointFit={physics:P,bodyFitsFn:P.bodyFits,world:L.triangleWorld,revision:L.collisionRevision,nav:N,navNodes:N.nodes,radius,lift,height,slots:[]};
 const slot=cache.slots[to.id];
 if(slot&&slot.x===to.x&&slot.y===to.y&&slot.z===to.z)return slot.fits;
 const fits=waypointSwimBodyFitsLive(P,to,radius,lift,height);
 cache.slots[to.id]={x:to.x,y:to.y,z:to.z,fits};
 return fits;
}
/** Travel routes are sampled for the human body. Keep ordinary squid input only
 * where the live, wider swim capsule also clears the next source support. */
export function nativeClimbTravelForm(brain,G){
 if(!G.level?.manifest?.sourceNavigation?.wallClimb||!brain.a.intent.squid||brain.a.climbing)return;
 const a=brain.a,N=G.nav,from=N.nodes[brain.path?.[Math.max(0,brain.pi-1)]],to=N.nodes[brain.path?.[brain.pi]];
 if(!to)return;
 const edge=firstEdgeTo(from?.nb,to.id);
 if(edge?.type!=='walk'){a.intent.squid=false;return;}
 const radius=terrainRadius(true);
 if(!G.physics.bodyFits(a.pos,radius,PLAYER.squidBodyLift,PLAYER.squidHeight,true,.015)||!waypointSwimBodyFits(G,N,to,radius))a.intent.squid=false;
}

/** Existing BotBrain selects paths; this owns ordinary input for their current
 * climb edge only. Painting goes through the actor weapon/projectile pipeline,
 * and the Actor alone decides attachment, enemy-ink release and ledge pop. */
export function updateNativeClimb(brain,G,dt){
 const a=brain.a,N=G.nav;if(!G.level?.manifest?.sourceNavigation?.wallClimb||!brain.path||!a.alive||a.s3?.squidSpawn||a.superJumpState||a.specialActive)return false;
 let index=brain.pi;
 if(index===0&&brain.path.length>1){const n0=N.nodes[brain.path[0]];if(a.pos.distanceTo(_v0.set(n0.x,n0.y,n0.z))<.8)index=1;}
 const from=N.nodes[brain.path[Math.max(0,index-1)]],to=N.nodes[brain.path[index]],edge=findStraightClimbEdge(from?.nb,to?.id);
 if(!edge){brain._nativeClimb=null;return false;}
 let c=edge.climb;
 const scratch=brain._nativeClimbVectors||(brain._nativeClimbVectors={upper:new THREE.Vector3(),lower:new THREE.Vector3(),normal:new THREE.Vector3(),spine:new THREE.Vector3()});
 const upper=scratch.upper.fromArray(c.upper),lower=scratch.lower.fromArray(c.lower),normal=scratch.normal.fromArray(c.normal),spine=scratch.spine.fromArray(c.spine);
 if(Math.hypot(a.pos.x-upper.x,a.pos.z-upper.z)<.65&&Math.abs(a.pos.y-upper.y)<.16&&a.grounded){brain.pi=index+1;brain._nativeClimb=null;brain.noProg=0;return false;}
 if(Math.hypot(a.pos.x-lower.x,a.pos.z-lower.z)>Math.hypot(c.paintStance[0]-lower.x,c.paintStance[2]-lower.z)+2.5&&!a.climbing)return false;
 brain.pi=index;
 const state=brain._nativeClimb?.edge===edge&&brain._nativeClimb.path===brain.path?brain._nativeClimb:(brain._nativeClimb={edge,path:brain.path,seconds:0,lastY:a.pos.y,stalled:0,swimStalled:0});state.seconds+=dt;
 if(!state.contactScreened){
  state.contactScreened=true;
  // Keep the human nav graph unchanged. An exact grid line may meet the edge
  // of a real facade; a tiny lateral drift then loses the Actor's wall ray.
  // The bot may use a nearby source line only after the same support, weapon
  // LOS, full capsule corridor and paintable contact-margin checks succeed.
  const direction=upper.clone().sub(lower).setY(0),length=direction.length();direction.normalize();
  const first=G.physics.raycast(lower.clone().add(new THREE.Vector3(0,.3,0)),direction,length+.25);
  if(first.hit&&first.face>=0&&Math.abs(first.normal.y)<=.15&&first.normal.dot(direction)<=-.9){
   for(const offset of [0,-.1,.1,-.2,.2]){const candidate=sourceClimbAtLine(N,from,to,first,direction,length,upper.y-lower.y,offset,true);if(candidate){state.line=candidate.climb;break;}}
  }
 }
 if(state.line){c=state.line;normal.fromArray(c.normal);spine.fromArray(c.spine);}
 if(a.pos.y>state.lastY+.12){state.lastY=a.pos.y;state.stalled=0;state.swimStalled=0;}else{state.stalled+=dt;if(state.phase==='swim')state.swimStalled+=dt;}
 const it=a.intent;it.fire=it.squid=it.jump=it.sub=it.special=false;it.move.set(0,0,0);brain.noProg=0;
 if(state.stalled>12||state.seconds>30||state.swimStalled>SWIM_STALL){
  // The same route would lead straight back here: make this wall a last resort.
  if((edge.climbFailures=(edge.climbFailures||0)+1)<=3)edge.cost+=FAILED_CLIMB_COST;
  brain.path=null;brain.repath=0;brain.goalTimer=0;brain._nativeClimb=null;it.move.copy(normal);return true;}
 let missing=findMissingClimbSample(c.samples,G.paint,a.team,a.pos.y);
 // Sample the exact live attachment and cap probes too. Weapon blot edges can
 // own every coarse route sample while leaving a gap at the Actor's ink line.
 // Pop out through ordinary input to repaint that contact, then reattach.
 if(!missing)for(const lift of [.3,.85]){
  const hit=G.physics.raycast(_v0.copy(a.pos).add(_v1.set(0,lift,0)),_v2.copy(normal).negate(),PLAYER.radius+.45);
  if(hit.hit&&hit.face>=0&&Math.abs(hit.normal.y)<.15&&hit.point.y<=upper.y+.05&&G.paint.sample(hit.face,hit.u,hit.v)!==a.team+1){missing={point:hit.point.toArray(),face:hit.face,u:hit.u,v:hit.v};break;}
 }
 if(missing){
  // Use a normal firing stance on the source lower support; replenish through
  // ordinary squid input when necessary, without mutating ink or ownership.
  const delta=_v0.fromArray(c.paintStance).sub(a.pos);delta.y=0;if(delta.length()>.2)it.move.copy(delta).normalize();
  const point=_v1.fromArray(missing.point),aim=_v2.copy(point).sub(a.pos).add(_v1.set(0,-1.1,0));
  const yaw=Math.atan2(aim.x,aim.z),pitch=Math.max(-1.1,Math.min(1,Math.atan2(aim.y,Math.hypot(aim.x,aim.z))));
  const turn=(target,current)=>{let d=target-current;while(d>Math.PI)d-=Math.PI*2;while(d< -Math.PI)d+=Math.PI*2;return current+Math.max(-6*dt,Math.min(6*dt,d));};
  brain.aimYaw=turn(yaw,brain.aimYaw);brain.aimPitch=turn(pitch,brain.aimPitch);a.aimYaw=brain.aimYaw;a.aimPitch=brain.aimPitch;
  // Retain the ordinary aim turn rate, but converge on the actual wall point.
  // A fixed six-unit eye ray can end below/behind a nearby low wall target;
  // the lower production muzzle then aims into the foreground source floor.
  const cp=Math.cos(a.aimPitch),distance=aim.length();a.aimPoint.copy(a.pos).add(_v1.set(Math.sin(a.aimYaw)*cp*distance,1.1+Math.sin(a.aimPitch)*distance,Math.cos(a.aimYaw)*cp*distance));
  // An interrupted shooter stream can require a released trigger frame before
  // it admits another shot. Supply that normal input without changing the
  // weapon runner's cancellation state or the actor's ink.
  if(a.weaponRunner?.s3ShooterCancelMain){state.phase='release';}
  else {
   it.fire=a.ink>PLAYER.inkMax*.15;it.squid=!it.fire;state.phase=it.fire?'paint':'refill';
   // The installed resource controller gives dry squid form no recovery.
   // At the already qualified source firing stance, release squid through
   // ordinary input only when the actual human body and paintable support fit.
   const ground=a.ground,face=ground?.face>=0?G.level.faces[ground.face]:null;
   if(!it.fire&&G.level.native&&a.grounded&&!a.climbing&&!a.submerged&&delta.length()<=.2&&Math.abs(a.pos.y-lower.y)<.16&&ground?.hit&&ground.block>=0&&ground.block<G.level.staticBlockCount&&!ground.grate&&ground.normal.y>.68&&Math.abs(ground.y-a.pos.y)<.16&&face?.turf&&G.level.containsFaceUV(face,ground.u,ground.v)){
    const i=Math.max(0,Math.min(face.nu-1,Math.floor(ground.u/face.cu))),j=Math.max(0,Math.min(face.nv-1,Math.floor(ground.v/face.cv))),owner=G.paint.sample(ground.face,ground.u,ground.v);
    if(G.level.mask[face.grid+j*face.nu+i]&&owner===0&&G.physics.bodyFits(a.pos,terrainRadius(false),PLAYER.stepUp,PLAYER.height,false,.003))it.squid=false;
   }
  }
 }else{
  // The painted route is a source wall line, not the whole facade. Keep
  // ordinary sideways swim input aimed at that line after attachment too.
  const side=_v0.copy(spine).sub(a.pos).setY(0);side.addScaledVector(normal,-side.dot(normal));
  it.squid=true;it.move.copy(normal).negate().addScaledVector(side,3).normalize();
  if(!a.climbing&&(a.pos.y>=upper.y-.3||(a.climbExit>0&&a.pos.y>lower.y+.5)))it.move.copy(upper).sub(a.pos).setY(0).normalize();
  else if(!a.climbing&&a.pos.y<upper.y-.3){const delta=_v1.copy(spine).sub(a.pos).setY(0);if(delta.length()>.15)it.move.copy(delta).normalize();}
  state.phase='swim';
 }
 return true;
}
