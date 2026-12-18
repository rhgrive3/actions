import { captureNav, followNav, navDirection, strafe, noteSighting, recentSighting, registerBotSpecialReset, turfSpecialPaintPoint, clearTurfSpecialPoint, rememberTurfSpecialPoint, committedTurfSpecialPoint } from './bot-special-movement.mjs';
import { trizookaState } from './kit-trizooka.mjs';
import { inkVacState } from './kit-ink-vac.mjs';
import { tentaMissilesLockPreview, BOOYAH_HOVER_HEIGHT } from './all-specials.mjs';
import { crabTankMuzzle } from './crab-tank-aim.mjs';
import { INKJET_RANGE, INKJET_SPEED } from './special-projectile-flight.mjs';

// INKWAVE bot heuristics, not retail CPU behaviour or new weapon parameters.
// Only admitted Actor inputs and the existing aim spring are driven here.
const RANGED = new Set(['trizooka','tentaMissiles','inkjet','booyahBomb','killerWail','inkVac','crabTank','zipcaster']);
// H-C1 (m7 R3/R4): inkVac users can stand perfectly still for the whole
// special at floor seams — roam() below zeroes their move whenever followNav's
// forward probe is rejected (no enemy, inhale/exhale), and the shared tail then
// suppresses stuck recovery. The mechanism is in this shared inkVac branch, so
// it is not charger-specific: roller-wide shows the same >=3s stop in trace
// (m5 r2traceA/CUR, sh:s3-roller-wide:1:a nid 0:2 t=79.0-82.5). For every
// inkVac weapon (special-gated, not weapon-id-gated), keep the brain's own
// navigation move instead of stopping. Other specials keep the stop.
const LIMITS = {trizooka:[8,38,12],tentaMissiles:[8,90,35],inkjet:[9,28,12],booyahBomb:[8,20,9],killerWail:[5,80,30],inkVac:[6,26,10],crabTank:[10,32,10],zipcaster:[7,34,14]};
const INPUT_KEYS = ['fire','sub','special','squid','jump','booyah'];
const AIM_OPTS = {height:0,lead:0};
const NO_STEER_LOOK = {steerLook:false};
const rangedSeen = new WeakMap();
const WATER_PROBE = {pos:null};
const LOCK_API = {Projectiles:null};
const MISSILE_SIGHTING_MAX_AGE = 1.5;
// A committed special needs time to settle its aim and accumulate 0.12s
// of real reticle lock, including when activated just before expiry.
const MISSILE_LOCK_GRACE = 0.25;
const CACHE_TTL = 0.08;
const CACHE_POS_SQ = 0.35 * 0.35;
const LOS_FROM = { x: 0, y: 0, z: 0 };
const LOS_TO = { x: 0, y: 0, z: 0 };
const CANNON_FRAMES = 56;
const CANNON_DIST = new Float64Array(CANNON_FRAMES);
const CANNON_DROP = new Float64Array(CANNON_FRAMES);
{
  let sd = 0, sp = 18, gd = 0, gv = 0;
  for (let f = 0; f < CANNON_FRAMES; f++) {
    if (f >= 8) { const r = f === 8 ? .9 : .88; sp *= r; gv = (gv - (f === 8 ? 144 : 180) / 60) * r; }
    sd += sp / 60; gd += gv / 60;
    CANNON_DIST[f] = sd; CANNON_DROP[f] = gd;
  }
}
const finitePoint = p => !!(p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
const stop = c => c.move?.set(0,0,0);
const aimed = (c,t=.13) => c.isAimed ? c.isAimed(t) : c.aligned === true;
const mainRange = c => Math.max(1, Number(c.brain?._range?.()) || Number(c.actor.weapon?.range) || 16);
const cacheClockSource = c => Number.isFinite(c.time) ? 'ctx' : Number.isFinite(c.world?.time) ? 'world' : 'match';
const cacheClock = (c, clock) => clock === 'ctx' ? c.time : clock === 'world' ? c.world.time : c.world?.match?.time;
// Explicit context time is scoped to the per-special memory, which survives context wrapper recreation.
const cacheClockOwner = (c, clock) => clock === 'ctx' ? c.memory : clock === 'match' ? c.world?.match : c.world;
function cacheMatches(cache, now, clock, clockOwner, level, physics, enemy, ap, ep) {
  if (!cache || !Number.isFinite(now) || cache.clock !== clock || cache.clockOwner !== clockOwner) return false;
  const age = clock === 'match' ? cache.t - now : now - cache.t;
  const step = clock === 'match' ? cache.lastTime - now : now - cache.lastTime;
  if (!(age >= 0 && age < CACHE_TTL && step >= 0)) return false;
  if (cache.enemy !== enemy || cache.level !== level || cache.physics !== physics) return false;
  const adx = ap.x - cache.ax, ady = ap.y - cache.ay, adz = ap.z - cache.az;
  if (adx * adx + ady * ady + adz * adz > CACHE_POS_SQ) return false;
  const edx = ep.x - cache.ex, edy = ep.y - cache.ey, edz = ep.z - cache.ez;
  if (!(edx * edx + edy * edy + edz * edz <= CACHE_POS_SQ)) return false;
  cache.lastTime = now;
  return true;
}
function safeFloor(c,p,knownFloor) {
  if(!finitePoint(p))return false;
  const y=knownFloor !== undefined ? knownFloor : c.world?.level?.groundHeight?.(p.x,p.z,p.y+1);
  if(!(Number.isFinite(y) && y> -100 && Math.abs(y-p.y)<2))return false;
  WATER_PROBE.pos=p;
  const wet=!!c.brain?._nearWater?.(WATER_PROBE,1.5);
  WATER_PROBE.pos=null;
  return !wet;
}
function nearWater(c,p) {
  if(!c.brain?._nearWater||!finitePoint(p))return false;
  WATER_PROBE.pos=p;
  const wet=!!c.brain._nearWater(WATER_PROBE,1.5);
  WATER_PROBE.pos=null;
  return wet;
}
function aim(c,p,height=.7,lead=0) {
  AIM_OPTS.height=height;AIM_OPTS.lead=lead;
  c.aimAt?.(p,AIM_OPTS);
}
function keepDistance(c,near,far) {
  // A blocked retreat/approach sidesteps instead of freezing in place.
  // Inside [near, far], weave laterally instead of dead-stopping.
  if(c.distance<near){if(!c.moveToward?.(c.enemy.pos,-1)&&!strafe(c,c.enemy.pos,.8))stop(c);}
  else if(c.distance>far){if(!c.moveToward?.(c.enemy.pos,.65)&&!strafe(c,c.enemy.pos,.65))stop(c);}
  else {
    const m=c.memory;
    if(m){
      m.rangedStrafeT=(Number.isFinite(m.rangedStrafeT)?m.rangedStrafeT:0)-c.dt;
      if(m.rangedStrafeT<=0){
        m.rangedStrafeT=1.2;
        if(m.strafeSide)m.strafeSide=-m.strafeSide;
      }
    }
    if(!strafe(c,c.enemy.pos,.55))stop(c);
  }
}
// No visible target while a moving special is active: chase the recent
// sighting, then follow the brain's own navigation instead of idling.
const _navPt = {x:0,y:0,z:0,set(x,y,z){this.x=x;this.y=y;this.z=z;return this;}};
const _fallbackPt = {x:0,y:0,z:0,set(x,y,z){this.x=x;this.y=y;this.z=z;return this;}};
// --- Ink Vac fallback movement: PRESS watch + ordinary navigation ---
// All Ink Vac roam entries (sighting chase, followNav, fallback) funnel
// through here so boundary cases cannot diverge per entry point. There is
// deliberately no reverse/retreat phase (m8-simplify, Devin 4867430654/
// 4867430767): a sustained reverse derived from the current tick's
// captured nav kept flipping with enemy re-acquisition and stale routes.
//   PRESS    fallback forward (dry 1.5m point that safePath rejected, e.g.
//            a floor seam) while watching displacement from _nvAx/_nvAz;
//            >=0.5s without >=0.25m progress escalates.
//   FOLLOW   ordinary navigation (followNav / sighting chase in roam()).
// Escalation: stand still and drop the brain path once (the same
// invalidation as the common noProg replan) so stuck recovery replans a
// different route instead of pressing forever. A wet forward point never
// presses and never walks: stand still and drop the path the same way.
// Resets: activation/death, sidestep success, recovery from a self-dropped
// path. Routine replans (new path identity while _nvPathDropped is false)
// preserve _nvPressT (CR 4862417152: tower ride replans every 0.45s must
// not erase the 0.5s no-progress window); only a recovery replan (right
// after our own drop) also resets the press watch (ext3), as does a new
// route heading >45deg from the pressed direction (ext6).
function nvInvalidatePath(m,c){
  if(!m||!c.brain||m._nvPathDropped)return;
  m._nvPathDropped=true;
  // ext7b (Devin 4867674806): ranked replans to a fixed goal are
  // deterministic, so the path just dropped would be returned again
  // verbatim and the stop/drop/replan loop never departs. Record the
  // rejected segment (node ids of the hop being followed) on the brain;
  // ranked steering excludes entering the rejected node from the next
  // replan while the actor stays at the drop point. Turf never reads
  // this field.
  const bp=c.brain.path,pi=c.brain.pi|0,from=Array.isArray(bp)?bp[pi-1]:undefined,to=Array.isArray(bp)?bp[pi]:undefined;
  if(Number.isInteger(from)&&Number.isInteger(to)&&from>=0&&to>=0&&from!==to&&c.actor?.pos)
    c.brain._nvBlocked={from,to,x:c.actor.pos.x,z:c.actor.pos.z,ttl:2.5};
  c.brain.path=null;c.brain.goalTimer=0;c.brain.repath=0;
}
function nvClearWatch(m,c){
  if(!m)return;
  m._nvPressT=0;m._nvPathDropped=false;
  if(c?.actor?.pos){m._nvAx=c.actor.pos.x;m._nvAz=c.actor.pos.z;}
}
function nvNewPath(m,c,ux,uz){
  if(!m||!c.brain)return;
  // ext6 (Devin 4866919051) + ext8 (CR 4868235938): a >45deg heading
  // change is a different attempt, not a routine refresh -- inherited
  // no-progress time must not drop it untried. The turn can happen on
  // a REPLACED path (ext6) or on the SAME path array when steering
  // advances a waypoint (ext8: bots.js _steer pi++ flips the captured
  // heading without replacing brain.path), so test it against the
  // stored press heading independently of path identity. Path
  // identity below still governs re-arming the once-per-path drop,
  // and same-heading routine replans keep _nvPressT (CR 4862417152).
  const turned=m._nvDirX!==undefined&&(m._nvDirX*ux+m._nvDirZ*uz)<Math.SQRT1_2;
  if(c.brain.path===m._nvPathRef){
    if(turned){m._nvPressT=0;m._nvAx=undefined;m._nvAz=undefined;}
    return;
  }
  const newPath=m._nvPathRef!==undefined&&c.brain.path!=null;
  const recovery=newPath&&m._nvPathDropped===true;
  m._nvPathRef=c.brain.path;
  if(!newPath)return;
  m._nvPathDropped=false; // re-arm the once-per-path drop
  // Recovery from our own drop or a >45deg turn: fresh press watch. A
  // same-direction routine replan mid-press preserves _nvPressT
  // (CR 4862417152).
  if(recovery||turned){m._nvPressT=0;m._nvAx=undefined;m._nvAz=undefined;}
}
function forwardSegmentWet(c,ux,uz){
  // ext8 (CR 4868235945): _nearWater samples only a ring around the
  // forward probe -- a small gap between actor and probe (no center /
  // mid-segment sample) is missed, and the fallback then presses
  // forward into it. Check support along the segment itself: prefer
  // brain._dryLine (_wet sampled every 0.45m incl. the endpoint);
  // fall back to small-ring _nearWater probes at mid-segment and the
  // endpoint. Supported ground that only fails the stricter safePath
  // seam checks is unaffected (segment stays dry -> PRESS as before).
  const brain=c.brain,pos=c.actor?.pos;
  if(!brain||!pos||!Number.isFinite(ux+uz))return false;
  if(typeof brain._dryLine==='function'){
    try{return brain._dryLine(pos.x,pos.y,pos.z,pos.x+ux*1.5,pos.z+uz*1.5)!==true;}
    catch{/* fall through to the ring probes */}
  }
  if(typeof brain._nearWater!=='function')return false;
  for(const t of [0.75,1.5]){
    WATER_PROBE.pos=_fallbackPt.set(pos.x+ux*t,pos.y,pos.z+uz*t);
    const wet=!!brain._nearWater(WATER_PROBE,0.45);
    WATER_PROBE.pos=null;
    if(wet)return true;
  }
  return false;
}
function navFallbackMove(c,scale) {
  if(c.special!=='inkVac')return false;
  if(!navDirection(c,_navPt))return false;
  const dx=_navPt.x-c.actor.pos.x,dz=_navPt.z-c.actor.pos.z,d=Math.hypot(dx,dz);
  if(!(d>1e-6))return false;
  const s=Math.max(0,Math.min(1,scale)),m=c.memory,origSafePath=c.safePath;
  const ux=dx/d,uz=dz/d,py=c.actor.pos.y,dt=Number.isFinite(c.dt)?c.dt:1/60;
  nvNewPath(m,c,ux,uz);
  if(m){m._nvDirX=ux;m._nvDirZ=uz;}
  _fallbackPt.set(c.actor.pos.x+ux*1.5,py,c.actor.pos.z+uz*1.5);
  const forwardWet=nearWater(c,_fallbackPt)||forwardSegmentWet(c,ux,uz);
  // Probe-safe sidestep (p4fix F-2/R-L1, ext G4 cache separation):
  // prefer a dry flank over walking the direction followNav rejected.
  const dryProbe=(typeof origSafePath==='function'&&c.brain?._nearWater)
    ?{safePath:(pt,maxDistance)=>origSafePath(pt,maxDistance)&&!nearWater(c,pt),key:'dry'}
    :null;
  if(dryProbe?strafe(c,_navPt,s,dryProbe):strafe(c,_navPt,s)){nvClearWatch(m,c);}
  else
    if(forwardWet){
      if(m)m._nvPressT=0;
      stop(c);nvInvalidatePath(m,c);
    }else{
      // PRESS: dry forward point keeps the navigation move (the shared
      // tail only runs stuck recovery while wantMove is true); watch
      // actual displacement and escalate on confirmed no-progress.
      let escalate=false;
      if(m&&c.actor?.pos){
        if(m._nvAx===undefined){m._nvAx=c.actor.pos.x;m._nvAz=c.actor.pos.z;m._nvPressT=0;}
        const adx=c.actor.pos.x-m._nvAx,adz=c.actor.pos.z-m._nvAz;
        if(adx*adx+adz*adz>0.0625){m._nvAx=c.actor.pos.x;m._nvAz=c.actor.pos.z;m._nvPressT=0;}
        else{m._nvPressT=(m._nvPressT||0)+dt;escalate=m._nvPressT>=0.5;}
      }
      if(!escalate){
        if(m)m._nvPathDropped=false;
        c.move?.set(ux*s,0,uz*s);
      }else{
        stop(c);nvInvalidatePath(m,c);
      }
    }
  if(!c.enemy&&!c.aimChanged&&typeof c.aimAt==='function')c.aimAt(_navPt,{height:.7});
  return true;
}
function roam(c,scale=1) {
  const p=recentSighting(c,2.5);
  if(p&&Math.hypot(p.x-c.actor.pos.x,p.z-c.actor.pos.z)>2&&Math.abs(p.y-c.actor.pos.y)<=3&&c.moveToward?.(p,scale)){aim(c,p,.7);return true;}
  if(followNav(c,scale))return true;
  if(navFallbackMove(c,scale))return true;
  stop(c);return false;
}
// Crab Tank paints while travelling; aim the stream at the ground ahead.
function paintAhead(c) {
  const mv=c.move,l=mv?Math.hypot(mv.x,mv.z):0;if(!(l>=.1))return false;
  const p=(c.memory.rangedPaintPoint ||= c.actor.pos.clone());
  p.set(c.actor.pos.x+mv.x/l*9,c.actor.pos.y,c.actor.pos.z+mv.z/l*9);
  aim(c,p,0);return aimed(c,.2);
}
function flyToward(c,point,scale=1) {
  const {actor,world,move,memory:m}=c;
  if(!finitePoint(point)||!move?.set||!Number.isFinite(scale)||scale===0){stop(c);return false;}
  const dx=point.x-actor.pos.x,dz=point.z-actor.pos.z,d=Math.hypot(dx,dz);
  if(!(d>=.5)){stop(c);return false;}
  const step=Math.sign(scale)*Math.min(2,d),probe=(m.rangedFlightProbe ||= actor.pos.clone());
  probe.set(actor.pos.x+dx/d*step,actor.pos.y,actor.pos.z+dz/d*step);
  const floor=world?.level?.groundHeight?.(probe.x,probe.z,probe.y+.25);
  // The common walking path correctly rejects a five-unit drop. Inkjet is
  // already hovering, so check flight clearance and landing support instead.
  let wet=false;
  if(c.brain?._wet)wet=!!c.brain._wet(probe.x,probe.z,probe.y);
  else if(c.brain?._nearWater){WATER_PROBE.pos=probe;wet=!!c.brain._nearWater(WATER_PROBE,.5);WATER_PROBE.pos=null;}
  if(!Number.isFinite(floor)||floor<= -100||floor>probe.y+.5||probe.y-floor>14||wet||world?.physics?.los?.(actor.pos,probe)!==true){stop(c);return false;}
  const clamped=Math.max(-1,Math.min(1,scale));
  move.set(dx/d*clamped,0,dz/d*clamped);return true;
}
function flyStrafe(c,point,scale=.55) {
  const {actor,memory:m}=c;
  if(!finitePoint(actor?.pos)||!finitePoint(point))return false;
  const dx=point.x-actor.pos.x,dz=point.z-actor.pos.z,d=Math.hypot(dx,dz);
  if(!(d>=.5))return false;
  if(m){
    m.rangedStrafeT=(Number.isFinite(m.rangedStrafeT)?m.rangedStrafeT:0)-c.dt;
    if(m.rangedStrafeT<=0){
      m.rangedStrafeT=1.2;
      if(m.strafeSide)m.strafeSide=-m.strafeSide;
    }
  }
  const preferred=m?.strafeSide||(((actor.slot??actor.nid??0)&1)?-1:1);
  const target=m?(m.rangedFlightStrafe ||= actor.pos.clone()):actor.pos.clone();
  for(let step=0;step<2;step++){
    const dist=step===0?2:1;
    for(let i=0;i<2;i++){
      const side=i===0?preferred:-preferred;
      target.set(actor.pos.x+(-dz/d*side)*dist,actor.pos.y,actor.pos.z+(dx/d*side)*dist);
      if(flyToward(c,target,scale)){if(m)m.strafeSide=side;return true;}
    }
  }
  stop(c);return false;
}
function inputsOff(c) {
  const it=c.intent;if(!it)return;
  for(let i=0;i<INPUT_KEYS.length;i++)it[INPUT_KEYS[i]]=false;
}
function resetActivationMemory(m, brain) {
  m.rangedLockTime=0;m.rangedLockTarget=null;
  m.rangedCrabRolling=false;m.rangedCrabRollHold=0;m.rangedCrabChasing=false;
  m.inkVacExhaleLost=0;
  // r6fix (review p4-R6-m6 M-1): the Ink Vac navFallbackMove watch fields
  // in this same memory must not leak across an activation boundary or
  // death -- a leftover press watch must not drop the next activation's
  // first untried route.
  m._nvPressT=0;m._nvAx=undefined;m._nvAz=undefined;
  m._nvPathRef=undefined;m._nvPathDropped=false;m._nvDirX=undefined;m._nvDirZ=undefined;
  if(brain)brain._nvBlocked=null;
}
function ownState(c) {
  if(c.special==='trizooka')return trizookaState(c.actor)||c.state;
  if(c.special==='inkVac')return inkVacState(c.actor)||c.state;
  return c.actor._s3AllSpecialState?.id===c.special?c.actor._s3AllSpecialState:c.state;
}
function clearRangedSeen(actor,m) {
  if(actor)rangedSeen.delete(actor);
  if(m){m.rangedSeenAge=Infinity;m.rangedSeenTarget=null;}
}
registerBotSpecialReset(actor=>{rangedSeen.delete(actor);});
function getRangedSeen(actor) {
  let s=rangedSeen.get(actor);
  if(!s){s={life:actor.netLife,age:Infinity,target:null,point:null,mem:null,lastTime:NaN};rangedSeen.set(actor,s);}
  if(s.life!==actor.netLife){s.life=actor.netLife;s.age=Infinity;s.target=null;s.point=null;s.mem=null;s.lastTime=NaN;}
  return s;
}
function rememberVisible(c) {
  const s=getRangedSeen(c.actor);
  const m=c.memory;
  if(m&&s.mem===m){
    if(m.rangedSeenAge!==s.age)s.age=m.rangedSeenAge??Infinity;
    if(m.rangedSeenTarget!==s.target)s.target=m.rangedSeenTarget??null;
  }
  const worldTime=c.world?.time;
  if(Number.isFinite(worldTime)){
    if(Number.isFinite(s.lastTime)&&worldTime<s.lastTime)s.age=Infinity;
    else if(Number.isFinite(s.lastTime)&&worldTime-s.lastTime>c.dt)s.age+=worldTime-s.lastTime;
    else s.age+=c.dt;
    s.lastTime=worldTime;
  }else{
    s.age+=c.dt;
  }
  if(c.enemy&&c.visible&&finitePoint(c.enemy.pos)){
    (s.point ||= c.actor.pos.clone()).copy(c.enemy.pos);
    s.target=c.enemy;s.age=0;
  }
  if(m){s.mem=m;m.rangedSeenAge=s.age;m.rangedSeenTarget=s.target;m.rangedSeenPoint=s.point;}
}
function recentLockPoint(c, maxAge = .8) {
  const s=rangedSeen.get(c.actor);
  return s&&s.life===c.actor.netLife&&s.age<=maxAge&&s.target&&s.target.team!==c.actor.team?s.point:null;
}
// Keep target identity paired with the sighting. A different native
// target may use its own last-seen point, never another actor's memory.
function missileMemoryPoint(c, target, maxAge) {
  if(!target)return null;
  const s=rangedSeen.get(c.actor), b=c.brain;
  const rangedAge=s&&s.life===c.actor.netLife&&s.target===target&&finitePoint(s.point)?s.age:Infinity;
  const now=c.world?.time;
  const nativeAge=b?.target===target&&b._lastSeenTarget===target&&b._lastSeenLife===c.actor.netLife&&
    b.seeTimer>0&&b.hasLastSeen&&finitePoint(b.lastSeenPos)&&Number.isFinite(now)&&Number.isFinite(b._lastSeenAt)
    ? now-b._lastSeenAt:Infinity;
  // A gauge-not-ready interval may skip ranged observation. Prefer the newer
  // confirmed native sighting, but never let an undated or future point bypass expiry.
  if(nativeAge>=0&&nativeAge<=maxAge&&nativeAge<=rangedAge)return b.lastSeenPos;
  if(rangedAge>=0&&rangedAge<=maxAge)return s.point;
  return null;
}
function missileMemoryTarget(c, allowUntracked, maxAge) {
  const tracked=c.brain?.seeTimer>0?c.brain.target:null;
  if(tracked&&tracked.team!==c.actor.team&&!tracked.botBossTarget&&missileMemoryPoint(c,tracked,maxAge))return tracked;
  const remembered=allowUntracked?c.memory.rangedSeenTarget:null;
  return remembered&&remembered.team!==c.actor.team&&!remembered.botBossTarget&&missileMemoryPoint(c,remembered,maxAge)?remembered:null;
}
function bombThreat(c) {
  for(const bomb of c.world?.projectiles?.bombs||[]){
    if(bomb.dead||bomb.team===c.actor.team||!finitePoint(bomb.pos))continue;
    if(c.actor.pos.distanceTo(bomb.pos)<4.5&&c.world.physics?.los?.(c.actor.pos,bomb.pos)!==false)return true;
  }
  return false;
}
// Pick the low flight arc of the existing NiceBall source trajectory. This
// compensates its horizontal drag; it does not modify the projectile itself.
function aimBooyah(c, targetPos = c.enemy?.pos, launchLift = 0) {
  if(!finitePoint(targetPos))return false;
  const m=c.memory,ap=c.actor.pos,ep=targetPos;
  const paintGoal=launchLift===0&&committedTurfSpecialPoint(c);
  const fixedPaint=!!paintGoal&&targetPos===paintGoal;
  const useCache=launchLift===0&&(fixedPaint||!!c.enemy&&targetPos===c.enemy.pos);
  const cacheTarget=fixedPaint?paintGoal:c.enemy;
  const p=(m.rangedAimPoint ||= ap.clone());
  const clock=cacheClockSource(c),now=cacheClock(c,clock),clockOwner=cacheClockOwner(c,clock),level=c.world?.level||null,physics=c.world?.physics||null;
  let cache=m._booyahCache;
  if(useCache&&(!fixedPaint||(cache?.ax===ap.x&&cache?.ay===ap.y&&cache?.az===ap.z))&&cacheMatches(cache,now,clock,clockOwner,level,physics,cacheTarget,ap,ep)){
    if(cache.ok){p.set(cache.x,cache.y,cache.z);aim(c,p,0);return true;}
    return false;
  }
  const dx=ep.x-ap.x,dz=ep.z-ap.z,d=Math.hypot(dx,dz);
  // all-specials already raises actor.pos during the hover. Both the
  // solver and obstruction probes start at the actual emitter above it.
  const launchY=ap.y+launchLift+1.2,h=launchY-ep.y;
  let bestError=Infinity,bestPitch=0,bestFrames=0;
  for(let pitch=-.6;pitch<=1.00001;pitch+=.04){
    const vy=Math.max(-24,60*Math.sin(pitch)),a=75.6/7200,b=a-vy/60;
    const disc=b*b+4*a*h;if(disc<0)continue;
    const frames=(-b+Math.sqrt(disc))/(2*a);if(!(frames>0&&frames<=126))continue;
    const travel=Math.cos(pitch)*.955*(1-Math.pow(.955,frames))/.045;
    const error=Math.abs(travel-d);
    if(error<bestError){bestError=error;bestPitch=pitch;bestFrames=frames;}
  }
  let ok=bestError<=5.5;
  if(ok&&physics?.los&&bestFrames>0){
    const midF=bestFrames*.5,midDist=d>1e-4?Math.cos(bestPitch)*.955*(1-Math.pow(.955,midF))/.045:0;
    const midT=d>1e-4?midDist/d:.5,vy0=Math.max(-24,60*Math.sin(bestPitch));
    const midY=launchY+(vy0/60)*midF-(75.6/7200)*midF*midF;
    LOS_FROM.x=ap.x;LOS_FROM.y=launchY;LOS_FROM.z=ap.z;
    LOS_TO.x=ap.x+dx*midT;LOS_TO.y=midY;LOS_TO.z=ap.z+dz*midT;
    let clear=physics.los(LOS_FROM,LOS_TO)===true;
    if(clear){
      LOS_FROM.x=LOS_TO.x;LOS_FROM.y=LOS_TO.y;LOS_FROM.z=LOS_TO.z;
      LOS_TO.x=ep.x;LOS_TO.y=ep.y+.5;LOS_TO.z=ep.z;
      clear=physics.los(LOS_FROM,LOS_TO)===true;
    }
    if(!clear){
      ok=false;
      for(let hp=Math.max(.35,bestPitch+.12);hp<=1.00001;hp+=.1){
        const vy=Math.max(-24,60*Math.sin(hp)),a=75.6/7200,b=a-vy/60,disc=b*b+4*a*h;
        if(disc<0)continue;
        const fr=(-b+Math.sqrt(disc))/(2*a);if(!(fr>0&&fr<=126))continue;
        const tr=Math.cos(hp)*.955*(1-Math.pow(.955,fr))/.045;
        if(Math.abs(tr-d)>6.5)continue;
        const mf=fr*.5,md=d>1e-4?Math.cos(hp)*.955*(1-Math.pow(.955,mf))/.045:0,mt=d>1e-4?md/d:.5;
        const my=launchY+(vy/60)*mf-(75.6/7200)*mf*mf;
        LOS_FROM.x=ap.x;LOS_FROM.y=launchY;LOS_FROM.z=ap.z;
        LOS_TO.x=ap.x+dx*mt;LOS_TO.y=my;LOS_TO.z=ap.z+dz*mt;
        if(physics.los(LOS_FROM,LOS_TO)===true){
          LOS_FROM.x=LOS_TO.x;LOS_FROM.y=LOS_TO.y;LOS_FROM.z=LOS_TO.z;
          LOS_TO.x=ep.x;LOS_TO.y=ep.y+.5;LOS_TO.z=ep.z;
          if(physics.los(LOS_FROM,LOS_TO)===true){bestPitch=hp;ok=true;break;}
        }
      }
    }
  }
  // all-specials emits along aimPoint minus feet, while the shared spring
  // constructs that point from the eye. Keep this target in the emitter basis.
  p.set(ep.x,ap.y+Math.tan(bestPitch)*d,ep.z);
  if(useCache&&Number.isFinite(now)){
    if(!cache)cache=m._booyahCache={};
    cache.t=now;cache.lastTime=now;cache.clock=clock;cache.clockOwner=clockOwner;cache.level=level;cache.physics=physics;cache.enemy=cacheTarget;
    cache.ax=ap.x;cache.ay=ap.y;cache.az=ap.z;cache.ex=ep.x;cache.ey=ep.y;cache.ez=ep.z;
    cache.ok=ok;cache.x=p.x;cache.y=p.y;cache.z=p.z;cache.pitch=bestPitch;
  }
  aim(c,p,0);return ok;
}
// Cannon shells brake and drop much sooner than the rapid-fire rounds. Aim
// their existing short arc toward the target's ground instead of reusing ZR.
function aimCrabCannon(c) {
  const m=c.memory,ap=c.actor.pos,ep=c.enemy.pos;
  const point=(m.rangedAimPoint ||= ap.clone());
  const clock=cacheClockSource(c),now=cacheClock(c,clock),clockOwner=cacheClockOwner(c,clock),level=c.world?.level||null,physics=c.world?.physics||null;
  let cache=m._crabCannonCache;
  if(cacheMatches(cache,now,clock,clockOwner,level,physics,c.enemy,ap,ep)){
    if(cache.ok===true){point.set(cache.x,cache.y,cache.z);aim(c,point,0);return true;}
    return false;
  }
  const direction=(m.rangedCannonDirection ||= ap.clone());
  const origin=(m.rangedCannonOrigin ||= ap.clone());
  const yaw=Math.atan2(ep.x-ap.x,ep.z-ap.z);
  const dist=Number.isFinite(c.distance)?c.distance:Math.hypot(ep.x-ap.x,ep.z-ap.z);
  const reach=Math.max(10,dist);
  let error=Infinity,bestPitch=0;
  const evalPitch=pitch=>{
    const cp=Math.cos(pitch);direction.set(Math.sin(yaw)*cp,Math.sin(pitch),Math.cos(yaw)*cp);
    crabTankMuzzle(c.actor,'cannon',origin,direction);
    const sp=direction.y,sx=Math.sin(yaw),sz=Math.cos(yaw);
    for(let frame=0;frame<CANNON_FRAMES;frame++){
      const sLen=CANNON_DIST[frame],y=origin.y+sp*sLen+CANNON_DROP[frame],h=cp*sLen;
      if(y<=ep.y+.28&&frame>=8&&CANNON_DROP[frame]<CANNON_DROP[frame-1]){
        const miss=Math.hypot(origin.x+sx*h-ep.x,origin.z+sz*h-ep.z);
        if(miss<error){error=miss;bestPitch=pitch;point.set(ap.x+direction.x*reach,ap.y+1.1+direction.y*reach,ap.z+direction.z*reach);}
        break;
      }
      if(h>dist+4&&frame>=8)break;
    }
  };
  for(let pitch=-.1;pitch<=.80001;pitch+=.15)evalPitch(pitch);
  const center=bestPitch;
  for(const delta of [-.05,.05])if(center+delta>=-.1&&center+delta<=.95)evalPitch(center+delta);
  const ok=error<=4;
  if(Number.isFinite(now)){
    if(!cache)cache=m._crabCannonCache={};
    cache.t=now;cache.lastTime=now;cache.clock=clock;cache.clockOwner=clockOwner;cache.level=level;cache.physics=physics;cache.enemy=c.enemy;
    cache.ax=ap.x;cache.ay=ap.y;cache.az=ap.z;cache.ex=ep.x;cache.ey=ep.y;cache.ez=ep.z;
    cache.ok=ok;cache.x=point.x;cache.y=point.y;cache.z=point.z;cache.pitch=bestPitch;
  }
  if(!ok)return false;
  aim(c,point,0);return true;
}
function saveHookCache(m,now,clock,clockOwner,level,physics,enemy,range,ap,ep,hit,pt) {
  if(!Number.isFinite(now))return;
  const hc=m._hookCache||(m._hookCache={});
  hc.t=now;hc.lastTime=now;hc.clock=clock;hc.clockOwner=clockOwner;hc.level=level;hc.physics=physics;hc.enemy=enemy;hc.range=range;
  hc.ax=ap.x;hc.ay=ap.y;hc.az=ap.z;hc.ex=ep.x;hc.ey=ep.y;hc.ez=ep.z;
  hc.hit=hit;
  if(hit&&pt){hc.x=pt.x;hc.y=pt.y;hc.z=pt.z;}
}
function hookPoint(c) {
  const {actor,enemy,memory:m,world}=c,d=c.distance;
  if(!(d>1)||!world?.physics?.raycast)return null;
  const range=mainRange(c);
  const clock=cacheClockSource(c),now=cacheClock(c,clock),clockOwner=cacheClockOwner(c,clock),level=world.level||null,physics=world.physics;
  const ap=actor.pos,ep=enemy.pos;
  const hc=m._hookCache;
  if(cacheMatches(hc,now,clock,clockOwner,level,physics,enemy,ap,ep)&&hc.range===range){
    if(!hc.hit)return null;
    const out=(m.rangedHookPoint ||= ap.clone());
    out.set(hc.x,hc.y,hc.z);
    return out;
  }
  const gap=Math.max(3.5,Math.min(8,range*.65));
  const scratch=(m._hookScratch ||= ap.clone());
  scratch.copy(ep);scratch.x-=(ep.x-ap.x)*gap/d;scratch.z-=(ep.z-ap.z)*gap/d;
  const floor=level?.groundHeight?.(scratch.x,scratch.z,scratch.y+1);
  scratch.y=Number.isFinite(floor)&&floor>-100?floor:ep.y;
  const origin=(m.rangedHookOrigin ||= ap.clone()).copy(ap);origin.y+=1.05;
  const direction=(m.rangedHookDirection ||= ap.clone()).copy(scratch).sub(origin);
  const length=direction.length();
  if(length<3||length>35){saveHookCache(m,now,clock,clockOwner,level,physics,enemy,range,ap,ep,false,null);return null;}
  direction.normalize();
  const hit=(m.rangedHookHit ||= {hit:false,point:ap.clone(),normal:ap.clone()});
  hit.hit=false;const contact=physics.raycast(origin,direction,Math.min(35,length+.3),hit,true);
  if(!contact?.hit||!finitePoint(contact.point)||!finitePoint(contact.normal)){
    saveHookCache(m,now,clock,clockOwner,level,physics,enemy,range,ap,ep,false,null);return null;
  }
  const isFloor=contact.normal.y>=.5,isWall=Math.abs(contact.normal.y)<=.5&&contact.point.y>=.3;
  if(!isFloor&&!isWall){
    saveHookCache(m,now,clock,clockOwner,level,physics,enemy,range,ap,ep,false,null);return null;
  }
  const dropProbe=isWall?(m._hookDropProbe ||= ap.clone()).copy(contact.point).addScaledVector(contact.normal,.6):contact.point;
  if((isFloor&&(!Number.isFinite(floor)||contact.point.distanceTo(scratch)>2.2))||!safeFloor(c,dropProbe)){
    saveHookCache(m,now,clock,clockOwner,level,physics,enemy,range,ap,ep,false,null);return null;
  }
  saveHookCache(m,now,clock,clockOwner,level,physics,enemy,range,ap,ep,true,contact.point);
  // The aim point must be the actual surface, never an arbitrary enemy reticle.
  const out=(m.rangedHookPoint ||= ap.clone());
  return out.copy(contact.point);
}


function hookAimedAtSurface(c,point) {
  if(!finitePoint(c.actor.aimPoint)||!c.world?.physics?.raycast)return false;
  const m=c.memory,origin=(m.rangedHookOrigin ||= c.actor.pos.clone()).copy(c.actor.pos);
  origin.y+=1.05;
  const direction=(m.rangedHookDirection ||= c.actor.pos.clone()).copy(c.actor.aimPoint).sub(origin);
  if(!(direction.lengthSq()>=4))return false;direction.normalize();
  const hit=(m.rangedHookEmissionHit ||= {hit:false,point:c.actor.pos.clone(),normal:c.actor.pos.clone()});
  hit.hit=false;
  const contact=c.world.physics.raycast(origin,direction,35,hit,true);
  if(!contact?.hit||!finitePoint(contact.point)||!finitePoint(contact.normal)||contact.point.distanceTo(point)>.8)return false;
  const isFloor=contact.normal.y>=.5,isWall=Math.abs(contact.normal.y)<=.5&&contact.point.y>=.3;
  if(!isFloor&&!isWall)return false;
  const dropProbe=isWall?(m._hookDropProbe ||= c.actor.pos.clone()).copy(contact.point).addScaledVector(contact.normal,.6):contact.point;
  return safeFloor(c,dropProbe);
}

export function driveRangedSpecial(c, turfHint = false) {
  if(!RANGED.has(c.special))return false;
  captureNav(c);
  const {actor,intent:it}=c;
  if(!actor?.alive||actor.remote||!finitePoint(actor.pos)||!(c.dt>0)||!Number.isFinite(c.dt)){
    if(!actor?.alive){
      clearRangedSeen(actor,c.memory);
      if(c.memory)resetActivationMemory(c.memory,c.brain);
    }
    inputsOff(c);return true;
  }
  const m=(c.memory ||= {});
  if(m.rangedLife!==actor.netLife){
    m.rangedLife=actor.netLife;
    resetActivationMemory(m,c.brain);
  }
  if(m.rangedState!==c.state){
    m.rangedState=c.state;
    resetActivationMemory(m,c.brain);
  }
  const valid=c.enemy?.alive&&c.enemy.team!==actor.team&&finitePoint(c.enemy.pos)&&c.visible===true;
  if(!valid)c.enemy=null;
  rememberVisible(c);
  noteSighting(c);
  const active=c.state?.id===c.special;
  if(!active){
    clearTurfSpecialPoint(actor);
    if(it)it.special=false;
    const bTgt=c.special==='tentaMissiles'&&!c.enemy?missileMemoryTarget(c,turfHint,MISSILE_SIGHTING_MAX_AGE):null;
    const missilePos=missileMemoryPoint(c,bTgt,MISSILE_SIGHTING_MAX_AGE);
    const paintPos=turfHint&&c.special==='booyahBomb'?turfSpecialPaintPoint(c,6,8,20,5):null;
    const point=c.enemy?.pos||missilePos||paintPos;
    if(!point||((c.special==='tentaMissiles'||c.special==='killerWail')&&c.enemy?.botBossTarget))return true;
    const [near,far,height]=LIMITS[c.special];
    const dist=c.enemy?c.distance:Math.hypot(point.x-actor.pos.x,point.z-actor.pos.z);
    const dy=c.enemy?c.height:point.y-actor.pos.y;
    if(!(dist>=near&&dist<=far&&Math.abs(dy)<=height)||!actor.specialReady?.())return true;
    if((c.special==='inkjet'||c.special==='booyahBomb'||c.special==='zipcaster')&&(!actor.grounded||!safeFloor(c,actor.pos)))return true;
    if(c.special==='booyahBomb'&&c.world?.physics?.los){
      LOS_FROM.x=actor.pos.x;LOS_FROM.y=actor.pos.y+1;LOS_FROM.z=actor.pos.z;
      LOS_TO.x=actor.pos.x;LOS_TO.y=actor.pos.y+5.3;LOS_TO.z=actor.pos.z;
      if(c.world.physics.los(LOS_FROM,LOS_TO)!==true)return true;
    }
    if(c.special==='trizooka'&&c.world?.physics?.los&&c.distance>1.5){
      LOS_FROM.x=actor.pos.x;LOS_FROM.y=actor.pos.y+1.05;LOS_FROM.z=actor.pos.z;
      const t=Math.min(3.5,c.distance-.5)/c.distance;
      LOS_TO.x=actor.pos.x+(c.enemy.pos.x-actor.pos.x)*t;
      LOS_TO.y=actor.pos.y+1.05+(c.enemy.pos.y+.75-(actor.pos.y+1.05))*t;
      LOS_TO.z=actor.pos.z+(c.enemy.pos.z-actor.pos.z)*t;
      if(c.world.physics.los(LOS_FROM,LOS_TO)!==true)return true;
    }
    if(c.special==='zipcaster'&&!hookPoint(c))return true;
    if(paintPos){
      if(actor._prevIntent?.sub||actor.weaponRunner?.aimingSub||!safeFloor(c,paintPos)||!aimBooyah(c,paintPos,BOOYAH_HOVER_HEIGHT))return true;
    }else aim(c,point,.7);
    // ext8 (CodeRabbit 4868235953): the remembered target may have died out
    // of sight (the brain keeps it while seeTimer<=1). Its last seen point is
    // still used above to prepare aim, but never spend the special on it:
    // life/death of a remembered target is HUD-public information, so the
    // alive flag alone may gate activation (no pos/vel/form reads).
    if(aimed(c,.2)&&it&&(!bTgt||bTgt.alive)){
      it.special=true;
      if(paintPos){rememberTurfSpecialPoint(c,paintPos);it.fire=it.sub=it.jump=it.squid=false;}
    }
    return true;
  }
  inputsOff(c);
  if(!it)return true;
  const s=ownState(c)||c.state;
  if(s.phase==='finish'||s.phase==='recovery'||s.phase==='done'){stop(c);return true;}
  const enemy=c.enemy;
  if(c.special==='killerWail'){
    // Three lock windows share the real aim; after them the native main policy
    // resumes, including its ordinary weapon range and release semantics.
    const beamsDone=(s.beams||0)>=3;
    if(!beamsDone){
      const p=enemy?.pos||recentLockPoint(c,2.0);if(p)aim(c,p,.7);
    }
    if((s.t??c.state.t??0)+1e-8>=40/60){
      const normal=c.normalIntent;
      const nonCombat=c.brain?.mode==='paint'||c.brain?.mode==='refill'||c.brain?.mode==='ranked';
      if(enemy){
        it.fire=!!normal?.fire&&c.distance<=mainRange(c)*1.1&&aimed(c,.16);
        it.sub=!!normal?.sub;
      }else if(nonCombat){
        it.fire=beamsDone&&!!normal?.fire;
        it.sub=beamsDone&&!!normal?.sub;
        if(beamsDone)followNav(c,1,normal?.fire?NO_STEER_LOOK:undefined);
      }else if(c.brain?.mode==='retreat'){
        it.fire=false;it.sub=!!normal?.sub;
        if(beamsDone&&!normal?.sub)followNav(c,1);
      }else{
        it.fire=false;it.sub=!!normal?.sub;
        if(beamsDone&&!normal?.sub)roam(c,.85);
      }
      it.squid=!!normal?.squid;it.jump=!!normal?.jump;
    }
    return true;
  }
  if(c.special==='tentaMissiles'){
    if(s.phase==='launching'){stop(c);m.rangedLockTime=0;m.rangedLockTarget=null;return true;}
    const maxAge=MISSILE_SIGHTING_MAX_AGE+MISSILE_LOCK_GRACE;
    const target=enemy||missileMemoryTarget(c,true,maxAge);
    const p=enemy?.pos||missileMemoryPoint(c,target,maxAge);
    if(!p||target?.botBossTarget){m.rangedLockTime=0;m.rangedLockTarget=null;roam(c,.85);return true;}
    if(enemy)keepDistance(c,14,30);
    else roam(c,.7);
    // Navigation may choose its own look direction; the remembered lock
    // point owns aim on this tick, not the movement waypoint.
    aim(c,p,.7);
    let lockTarget=null;
    const lockPreview=()=>{
      LOCK_API.Projectiles=c.world?.projectiles?.constructor;
      const preview=tentaMissilesLockPreview(LOCK_API,actor);
      LOCK_API.Projectiles=null;
      return preview?.targets||null;
    };
    // Last-seen position controls aim, but only the public lock preview
    // can confirm that a missile target is still in the actual reticle.
    const targets=lockPreview();
    lockTarget=targets?.includes(target)?target:(targets?.[0]||null);
    const locked=aimed(c,.13)&&!!lockTarget;
    if(m.rangedLockTarget!==lockTarget){m.rangedLockTarget=lockTarget;m.rangedLockTime=0;}
    m.rangedLockTime=locked?(m.rangedLockTime||0)+c.dt:0;
    it.fire=m.rangedLockTime>=.12&&!s.held?.fire;return true;
  }
  if(c.special==='booyahBomb'){
    stop(c);
    const paintGoal=committedTurfSpecialPoint(c);
    if(s.throwAt!==undefined){const p=paintGoal||enemy?.pos;if(p)aimBooyah(c,p);return true;}
    if((s.charge??0)<1&&s.phase!=='ready'){
      it.booyah=!s.held?.booyah&&(s.t||0)+c.dt>=Math.max(.5,s.nextCheer||0);
      const p=paintGoal||enemy?.pos||recentSighting(c,2.5);
      if(p)aimBooyah(c,p);return true;
    }
    let targetPos=paintGoal||enemy?.pos;
    if(!targetPos){
      const seen=recentSighting(c,2.5);
      const navGoal=c.world?.nav?.nodes?.[c.brain?.goal];
      if(seen)targetPos=seen;
      else if(finitePoint(navGoal)){
        const ndx=navGoal.x-actor.pos.x,ndz=navGoal.z-actor.pos.z,nd=Math.hypot(ndx,ndz);
        if(nd>16)targetPos=(m.rangedBooyahFallback ||= actor.pos.clone()).set(actor.pos.x+ndx/nd*15,navGoal.y,actor.pos.z+ndz/nd*15);
        else targetPos=navGoal;
      }else{
        const yaw=Number.isFinite(actor.aimYaw)?actor.aimYaw:(Number.isFinite(actor.yaw)?actor.yaw:0);
        targetPos=(m.rangedBooyahFallback ||= actor.pos.clone()).set(actor.pos.x+Math.sin(yaw)*14,actor.pos.y,actor.pos.z+Math.cos(yaw)*14);
      }
    }
    const reachable=aimBooyah(c,targetPos);
    const timedOut=(s.t||0)>=Math.min(6.0,(s.duration||8)-1.5);
    const ready=(reachable||(!paintGoal&&timedOut))&&aimed(c,.15);
    // A held R followed by release is the native throw, not a ZR pulse.
    it.sub=s.held?.sub?!ready:ready;return true;
  }
  if(c.special==='inkVac'){
    const flicker=!enemy&&m.rangedSeenAge<=.45&&m.rangedSeenTarget?.alive&&m.rangedSeenTarget.team!==actor.team&&finitePoint(m.rangedSeenPoint)?m.rangedSeenPoint:null;
    const flickerDist=flicker?Math.hypot(flicker.x-actor.pos.x,flicker.z-actor.pos.z):Infinity;
    const flickerHeight=flicker?Math.abs(flicker.y-actor.pos.y):Infinity;
    if(enemy)aim(c,enemy.pos,.7);
    else if(flicker&&s.phase!=='exhale')aim(c,flicker,.7);
    if(s.phase==='exhale'){
      it.fire=!!s.fireHeld;
      if(enemy){
        m.inkVacExhaleLost=0;
        if(c.distance<=32&&Math.abs(c.height)<=12&&aimed(c,.13)&&(s.t||0)>=20/60)it.fire=!s.fireHeld;
        keepDistance(c,8,22);
      }else{
        m.inkVacExhaleLost=(Number.isFinite(m.inkVacExhaleLost)?m.inkVacExhaleLost:0)+(Number.isFinite(c.dt)&&c.dt>0?c.dt:0);
        roam(c,.75);
        if(m.inkVacExhaleLost>=1&&(s.t||0)>=20/60){
          const seen=recentSighting(c,5);
          const navGoal=!(c.brain?.target&&!c.visible)?c.world?.nav?.nodes?.[c.brain?.goal]:null;
          let fallbackPt=null;
          if(seen&&Math.hypot(seen.x-actor.pos.x,seen.z-actor.pos.z)>.5)fallbackPt=seen;
          else if(finitePoint(navGoal)&&Math.hypot(navGoal.x-actor.pos.x,navGoal.z-actor.pos.z)>.5)fallbackPt=navGoal;
          else{
            const yaw=Number.isFinite(actor.aimYaw)?actor.aimYaw:(Number.isFinite(actor.yaw)?actor.yaw:0);
            const fb=(m.rangedInkVacFallback ||= {x:0,y:0,z:0});
            fb.x=actor.pos.x+Math.sin(yaw)*12;fb.y=actor.pos.y;fb.z=actor.pos.z+Math.cos(yaw)*12;
            fallbackPt=fb;
          }
          aim(c,fallbackPt,.4);
          if(aimed(c,.22))it.fire=!s.fireHeld;
        }
      }
    }else{
      m.inkVacExhaleLost=0;
      const keepInhale=(!!enemy&&c.distance<=30&&Math.abs(c.height)<=10)||(!!flicker&&flickerDist<=30&&flickerHeight<=10);
      it.fire=keepInhale;
      if(enemy)keepDistance(c,7,18);
      else if(flicker){if(!c.moveToward?.(flicker,.65)&&!strafe(c,flicker,.55))roam(c,.7);}
      else roam(c,.8);
    }
    return true;
  }
  if(!enemy){
    if(c.special==='crabTank'){
      m.rangedCrabRolling=false;m.rangedCrabRollHold=0;m.rangedCrabChasing=false;
      const keepSpin=Number.isFinite(s.fireStart)&&aimed(c,.35);
      if(roam(c,.8))it.fire=paintAhead(c)||keepSpin;
      return true;
    }
    if(c.special==='trizooka'){
      const p=recentLockPoint(c);
      if(p)aim(c,p,.75);
      if(actor.grounded&&actor.groundTeam===1&&!actor.climbing){
        it.squid=true;
        if(roam(c,.8))return true;
        it.squid=false;
      }
      roam(c,.8);return true;
    }
    if(c.special==='inkjet'){
      if(!finitePoint(s.origin)){stop(c);}
      else if(!flyToward(c,s.origin,.65)){
        const p=recentSighting(c,2.5);
        const probe=(m.rangedFlightNav ||= actor.pos.clone());
        if(p&&Math.hypot(p.x-actor.pos.x,p.z-actor.pos.z)>2){aim(c,p,.7);if(!flyToward(c,p,.75))flyStrafe(c,p,.55);}
        else if(navDirection(c,probe)){aim(c,probe,.7);if(!flyToward(c,probe,.75))flyStrafe(c,probe,.55);}
        else flyStrafe(c,s.origin,.55);
      }
    }
    else if(c.special==='zipcaster'&&s.phase==='ready'){
      if(s.wallCling){
        it.jump=!s._jumpHeld;
        if(finitePoint(s.origin))aim(c,s.origin,.7);
      }else{
        it.squid=!actor.ground?.grate;
        if(finitePoint(s.origin)){
          if(!roam(c,1)&&!c.moveToward?.(s.origin,.65))stop(c);
        }else stop(c);
      }
    }
    else stop(c);
    return true;
  }
  if(c.special==='trizooka'){
    const spent=(s.shots||0)>=3;
    const lead=Number.isFinite(c.distance)?Math.min(.45,c.distance/(c.distance>18?55:67.5)):0;
    aim(c,enemy.pos,.75,lead);keepDistance(c,12,28);
    let clear=true;
    const canStart=!spent&&s.pendingShotAt==null&&(s.t||0)+1e-8>=(s.gateAt||0)&&c.distance<=38&&Math.abs(c.height)<=12&&aimed(c,.15);
    if(canStart&&c.world?.physics?.los&&c.distance>1.5){
      LOS_FROM.x=actor.pos.x;LOS_FROM.y=actor.pos.y+1.05;LOS_FROM.z=actor.pos.z;
      const t=Math.min(3.5,c.distance-.5)/c.distance;
      LOS_TO.x=actor.pos.x+(enemy.pos.x-actor.pos.x)*t;
      LOS_TO.y=actor.pos.y+1.05+(enemy.pos.y+.75-(actor.pos.y+1.05))*t;
      LOS_TO.z=actor.pos.z+(enemy.pos.z-actor.pos.z)*t;
      clear=c.world.physics.los(LOS_FROM,LOS_TO)===true;
    }
    it.fire=canStart&&clear;return true;
  }
  if(c.special==='inkjet'){
    const dist3=Math.hypot(c.distance,c.height);
    aim(c,enemy.pos,.65,Number.isFinite(dist3)?Math.min(INKJET_RANGE/INKJET_SPEED,dist3/INKJET_SPEED):0);
    if(c.distance<16){if(!flyToward(c,enemy.pos,-1)&&!flyStrafe(c,enemy.pos,.55))flyToward(c,enemy.pos,.55);}
    else if(c.distance>24){if(!flyToward(c,enemy.pos,.65))flyStrafe(c,enemy.pos,.55);}
    else flyStrafe(c,enemy.pos,.55);
    it.jump=!s.held?.jump&&(s.t||0)>=(s.boostUntil||0)&&(c.distance<14||(actor.hp<65&&actor.lastDamage<.6)||c.height>-1.5||bombThreat(c));
    it.fire=dist3<=29.5&&(c.aimDistance??0)<=30&&aimed(c,.14);
    return true;
  }
  if(c.special==='crabTank'){
    aim(c,enemy.pos,.65,Number.isFinite(c.distance)?Math.min(.2,c.distance/150):0);
    const yaw=Math.atan2(enemy.pos.x-actor.pos.x,enemy.pos.z-actor.pos.z);
    const rearCos=Math.cos(yaw-(actor.yaw||0));
    const rear=rearCos<0&&c.distance<12;
    const threat=c.distance<6||rear||(actor.hp<35&&actor.lastDamage<.8)||bombThreat(c);
    const holdRoll=m.rangedCrabRolling&&((m.rangedCrabRollHold||0)>0||c.distance<7.5||(rearCos<.25&&c.distance<13));
    if(threat||holdRoll){
      if(!m.rangedCrabRolling)m.rangedCrabRollHold=.35;
      else m.rangedCrabRollHold=Math.max(0,(m.rangedCrabRollHold||0)-c.dt);
      m.rangedCrabRolling=true;m.rangedCrabChasing=false;
      it.squid=true;
      if(!c.moveToward?.(enemy.pos,-1)&&!strafe(c,enemy.pos,1))stop(c);
      return true;
    }
    m.rangedCrabRolling=false;m.rangedCrabRollHold=0;
    const firing=Number.isFinite(s.fireStart);
    const chaseRoll=!firing&&(c.distance>33||(m.rangedCrabChasing&&c.distance>29));
    if(chaseRoll&&(c.moveToward?.(enemy.pos,1)||strafe(c,enemy.pos,1))){
      m.rangedCrabChasing=true;
      it.squid=true;
      return true;
    }
    m.rangedCrabChasing=false;
    const cannon=c.distance<=9&&Math.abs(c.height)<=3&&(s.t||0)>=(s.nextCannon||0);
    if(cannon&&aimCrabCannon(c))it.sub=aimed(c,.12)&&!s.held?.sub;
    keepDistance(c,16,26);
    it.fire=!it.sub&&c.distance<=(firing?34:32)&&Math.abs(c.height)<=(firing?12:10)&&aimed(c,firing?.35:.15);
    return true;
  }
  if(c.special==='zipcaster'){
    if(s.phase!=='ready'){stop(c);return true;}
    if(c.distance<=mainRange(c)*1.05&&Math.abs(c.height)<=10){
      const speed=Number(actor.weapon?.projSpeed);
      aim(c,enemy.pos,.65,Number.isFinite(c.distance)?Math.min(.25,c.distance/(Number.isFinite(speed)&&speed>0?speed:30)):0);
      if(s.wallCling)stop(c);
      else keepDistance(c,Math.min(6,mainRange(c)*.45),mainRange(c)*.9);
      // The native main policy owns charge/release cycles (Stringer/Splatana,
      // Charger and Splatling); a permanent hold never fires release weapons.
      it.fire=!!c.normalIntent?.fire&&aimed(c,.2);return true;
    }
    const canSwimClose=!!(actor.grounded&&actor.groundTeam===1&&!actor.climbing&&!actor.weaponRunner?.charging&&!actor.weaponRunner?.streaming);
    if((s.inkFuel??150)<15||(s.t||0)<(s.nextHookAt||0)){
      if(canSwimClose){
        it.squid=true;
        if(c.moveToward?.(enemy.pos,.75)||strafe(c,enemy.pos,.65))return true;
        it.squid=false;
      }
      if(!c.moveToward?.(enemy.pos,.75)&&!strafe(c,enemy.pos,.65))stop(c);
      return true;
    }
    const point=hookPoint(c);
    if(!point){
      if(canSwimClose){
        it.squid=true;
        if(c.moveToward?.(enemy.pos,.75)||strafe(c,enemy.pos,.65))return true;
        it.squid=false;
      }
      if(!c.moveToward?.(enemy.pos,.75)&&!strafe(c,enemy.pos,.65))stop(c);
      return true;
    }
    stop(c);
    // Hook uses aimPoint-minus-feet from a chest-height origin. Offset the
    // reticle so the actual emitted ray reaches the sampled floor surface.
    aim(c,point,0);
    // A loose angular gate can overshoot a shallow floor ray by many metres.
    // Confirm the current emitted ray, not just its requested eye-angle.
    it.sub=aimed(c,.1)&&hookAimedAtSurface(c,point)&&!s.held?.sub;
    return true;
  }
  return true;
}
