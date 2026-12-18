// Added Dualies motion only. Distances/frame counts are sourced where present.
// The default braking curve is the existing INKWAVE Splat Dualies calibration,
// not recovered Nintendo executable code. An explicit Kd is interpreted as
// geometric per-frame retention, normalized to the source MoveDist.
import { specialAllowsMainWeapon } from './special-presentation-owner.mjs';
const EPS=1e-9,HZ=60;
const clamp=x=>Math.max(0,Math.min(1,x));

export const CATALOG_DUALIES_DEFAULT_MOVE_DIST=5;

export function catalogDualiesSlideDistance(record,grounded=true) {
  const t=record?.parameters?.SideStepParam;
  if(!t)return CATALOG_DUALIES_DEFAULT_MOVE_DIST;
  const moveDist=Number.isFinite(t.MoveDist)?t.MoveDist:CATALOG_DUALIES_DEFAULT_MOVE_DIST;
  const rawSlip=grounded?t.SlipMoveDistGnd:t.SlipMoveDistAir;
  const slip=Number.isFinite(rawSlip)&&rawSlip>0&&Number.isFinite(t.SlipMoveFrame)&&t.SlipMoveFrame>0?rawSlip:0;
  return moveDist+slip;
}

export function catalogDualiesTurret(state) {
  return !!state&&!state.roll&&(state.turret>EPS||state.turretHeld===true);
}

export function isDualiesWeapon(actor) {
  return actor?.weapon?.kind==='dualies'||actor?.weapon?.catalogRecord?.family==='dualies';
}

export function dualiesNetworkAction(actor) {
  const runner=actor?.weaponRunner;
  return actor?.weapon?.catalogRecord?.family==='dualies'?runner?.catalogState?.roll:runner?.dodge;
}

// Bot admission for a fresh side-step. Catalogue Dualies count
// SideStepParam.RepeatCnt in catalogState.rolls (cleared when the turret
// ends); the native runner's rollsLeft/dodge stay at their initial values
// there, so they only describe the legacy Dualies.
export function dualiesRollAvailable(actor) {
  const runner=actor?.weaponRunner,r=actor?.weapon?.catalogRecord;
  if(!runner)return false;
  if(r?.family==='dualies'){
    const s=runner.catalogState?.id===r.id?runner.catalogState:null,cap=r.parameters?.SideStepParam?.RepeatCnt;
    return !s?.roll&&(s?.rolls||0)<(Number.isFinite(cap)?cap:2);
  }
  return !runner.dodge&&(runner.rollsLeft||0)>0;
}

export function dualiesNetworkDirection(actor) {
  return actor?.weapon?.catalogRecord?.family==='dualies'?dualiesNetworkAction(actor)?.direction:actor?.weaponRunner?._dodgeDir;
}

export function dualiesNetworkLockDuration(actor,action=dualiesNetworkAction(actor)) {
  return actor?.weapon?.catalogRecord?.family==='dualies'?action?.recovery:actor?.weapon?.lockTime;
}

export function dualiesNetworkLock(actor) {
  return actor?.weapon?.catalogRecord?.family==='dualies'?(actor.weaponRunner?.catalogState?.turret||0):(actor?.weaponRunner?.lockT||0);
}

export function catalogDualiesIntervalDistance(motion,dt,offset=0) {
  return intervalDistance(motion,dt,offset);
}
function intervalDistance(motion,dt,offset,preparedK,preparedDuration,preparedLog,preparedDenom) {
  if(!motion||motion.startup>EPS||!(dt>0)||!(motion.dur>0)||!(motion.distance>=0))return 0;
  const start=clamp((motion.t+offset)/motion.dur),end=clamp((motion.t+offset+dt)/motion.dur);
  const kd=motion.kd;
  if(kd>0&&kd<1){
    const ready=Object.is(kd,preparedK)&&Object.is(motion.dur,preparedDuration);
    const log=ready?preparedLog:Math.log(kd)*motion.dur*HZ;
    // expm1 preserves precision for near-one retention and short substeps.
    return motion.distance*Math.exp(log*start)*Math.expm1(log*(end-start))/(ready?preparedDenom:Math.expm1(log));
  }
  return motion.distance*1.5*(end-start)*(1-(end*end+end*start+start*start)/3);
}

export function catalogDualiesPeakSpeed(motion) {
  return peakSpeed(motion);
}
function peakSpeed(motion,preparedK,preparedDuration,preparedLog,preparedDenom) {
  if(!(motion?.dur>0)||motion.startup>EPS)return 0;
  const kd=motion.kd,age=clamp(motion.t/motion.dur);
  if(kd>0&&kd<1){const ready=Object.is(kd,preparedK)&&Object.is(motion.dur,preparedDuration),log=ready?preparedLog:Math.log(kd)*motion.dur*HZ;return motion.distance/motion.dur*log/(ready?preparedDenom:Math.expm1(log))*Math.exp(log*age);}
  return 1.5*motion.distance/motion.dur*(1-age*age);
}

export function catalogDualiesMotion(actor) {
  const s=actor?.weaponRunner?.catalogState;
  const motion=s?.roll||s?.slip;
  if(!motion||actor?.weapon?.catalogRecord?.family!=='dualies'||actor.remote||actor.alive===false||actor.form!=='kid'||actor.climbing||!specialAllowsMainWeapon(actor)||actor.superJumpState)return null;
  return motion;
}

export function writeCatalogDualiesVelocity(actor,dt,offset=0) {
  const motion=catalogDualiesMotion(actor);
  if(!motion||!(dt>0))return false;
  const speed=catalogDualiesIntervalDistance(motion,dt,offset)/dt;
  actor.vel.x=motion.direction.x*speed;actor.vel.z=motion.direction.z*speed;
  return true;
}

// Uses the real native slope/step/body collision solver in bounded slices.
// Collision-clipped distance is discarded; it is never replayed past a wall.
// The weapon's fixed simulation tick remains the sole motion-clock owner.
export function integrateCatalogDualies(actor,dt,isSquid,jumped,radius) {
  const motion=catalogDualiesMotion(actor);
  if(!motion||!(dt>0))return false;
  const active=Math.min(dt,Math.max(0,motion.dur-motion.t));
  const kd=motion.kd,duration=motion.dur,geometric=duration>0 && !(motion.startup>EPS) && kd>0 && kd<1;
  const log=geometric?Math.log(kd)*duration*HZ:undefined,denom=geometric?Math.expm1(log):undefined;
  const count=Math.max(1,Math.ceil(peakSpeed(motion,kd,duration,log,denom)*active/Math.max(.02,radius*.5)));
  const slice=dt/count;
  for(let i=0;i<count;i++){
    const speed=intervalDistance(motion,slice,i*slice,kd,duration,log,denom)/slice;
    actor.vel.x=motion.direction.x*speed;actor.vel.z=motion.direction.z*speed;
    actor._integrateMovementStep(slice,isSquid,jumped&&i===0);
  }
  return true;
}
