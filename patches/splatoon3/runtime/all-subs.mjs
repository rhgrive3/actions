import {paintFizzyFlight} from './fizzy-flight-paint.mjs';
import {rainmakerDeviceIdentity} from './ranked/rainmaker-device-contact.mjs';
import { admitDeviceHit } from '../../network-replication/combat-provenance.mjs';
import {observeSubDeviceContact} from '../../network-replication/sub-device-contact-proof.mjs';
import {isNativeDeviceProbe,withNativeDeviceProbe} from '../../network-replication/native-device-probe.mjs';
import {observeLimitedContact} from '../../network-replication/torpedo-contact-commit.mjs';
import { receiverTorpedoObservationState, retireReceiverTorpedoObservation, hasReceiverTorpedoObservation } from './torpedo-receiver-trajectory.mjs';
import { configureToxicMist, toxicMistContains, toxicMistScale } from './toxic-mist.mjs';
import { replayNativeSprinklerDamage } from './native-sprinkler-damage.mjs';
import { objectShredderEquipped, withObjectHitGear } from './object-gear.mjs';
// Runtime overlay for the ten Splatoon 3 sub weapons that are not represented
// by the published INKWAVE bomb/support lanes.  The upstream release path still
// owns input admission, ink payment, throw pose and the hold clock: this module
// consumes the real Projectiles.throwBomb call after WeaponRunner has admitted
// and paid for the equipped sub.  Bomb/suction/curling continue through the
// native bomb pipeline, and Point Sensor continues through kit-support.mjs.
//
// Raw 11.3.0 facts below are copied from the pinned parameter tables. Where the
// public table omits a lifetime, HP scale, world mapping or effect cadence, the
// runtime uses a value explicitly labelled calibrated. These are functional
// approximations, not a claim of retail frame-for-frame equivalence.

import { fidelityThrowVelocity, SUB_SPECIAL_FIDELITY } from './sub-special-fidelity.mjs';
import { bombReleasePosition, bombPreviewPosition, bombPredictionPosition } from './bomb-motion.mjs';
import { forecastSubRelease } from './sub-release-forecast.mjs';
import { gearCurve } from './gear.mjs';
import { registerReplicaRetirement } from './replica-retirement.mjs';
import { objectDamageScale, objectDamageRow, subEffectScale } from './sub-resistance.mjs';
import {deferNativeDeviceHit} from '../../network-replication/device-hit-pending.mjs';
import { subMarkSeconds } from './sub-mark-resistance.mjs';
import { buildSubModel, poseSubModel, isSharedGeometry, SPLASH_WALL_FOLDED_SCALE, SPLASH_WALL_UNFOLD_SECONDS } from './sub-models.mjs';
import { spawnTorpedoSplashes, spawnFizzySplashes, stepTorpedoSplashes, clearTorpedoSplashes, beginTorpedoVisualBatch, endTorpedoVisualBatch } from './torpedo-splashes.mjs';
import { coolerSegmentContact } from './support-cooler-collision.mjs';
import {captureSubAttachment,syncSubAttachment,towerAttachmentFields,replayTowerAttachment} from './sub-surface-attachment.mjs';
import {mineTowerPaintReference} from '../../network-replication/tower-paint-support.mjs';
import { createThrowPrediction, appendThrowPredictionPoint, noteThrowPredictionImpact,
  finishThrowPrediction, throwPredictionLimit, snapshotThrowCollisionSystem } from './throw-prediction-record.mjs';
import { segmentCapsuleEntry } from './projectile-collision.mjs';
import { resolveSubForThrow } from './kit-subs.mjs';
import { drawSubTrajectory, clearSubTrajectory } from './sub-trajectory-preview.mjs';
import { beakonUseProof, commitBeakonUseProof } from './beakon-use-admission.mjs';

const INSTALL = Symbol.for('inkwave.s3.all-subs.v1');
const STEP = 1 / 60;
const MAX_OBJECTS = 96;
const MAX_REPLAY_EVENTS = 256;
const TORPEDO_TRANSFORM_PHASES=Object.freeze(['torpedoRotate','torpedoWait']);
const NO_FLIGHT_ACTOR_CONTACT=Object.freeze(['toxicMist','fizzy','splashWall','beakon']);
const DEPLOY_ON_ACTOR_CONTACT=Object.freeze(['inkMine','toxicMist','splashWall','sprinkler','beakon']);
const localBeakonActorKeys=new WeakMap();
let nextLocalBeakonActorKey=0;
// Network identities stay wire-compatible. Offline Actors have no native nid;
// their object identity must not collapse every owner's first device to local:0.
export function beakonActorKey(actor){
  if(Number.isSafeInteger(actor?.nid)&&actor.nid>=0)return String(actor.nid);
  if(!actor||typeof actor!=='object')return 'missing';
  if(!localBeakonActorKeys.has(actor))localBeakonActorKeys.set(actor,`local${++nextLocalBeakonActorKey}`);
  return localBeakonActorKeys.get(actor);
}
// A rendered ghost may retire before its owner's delayed marking event.
// Retain only bounded, accepted birth facts, independently of visual lifetime.
const markBirths = new WeakMap();
const nativeMarkObjects = new WeakMap();
const acceptedSubDeploys = new WeakSet();
// Independent, receiver-private copies use the very same flight functions.
// They remain ghosts throughout: paint, actor HP, marks, effects and wire
// proposals cannot escape. Only this WeakMap owns the read-only result sink.
const subDeviceProbes=new WeakMap();
function deviceAreaAmount(system,attack,target,center,radius,damageAt){
 return system.nativeSubDeviceAreaContact?.(attack,target,center,radius,damageAt)
  ??system.nativeSpecialDeviceAreaContact?.(attack,target,center,radius,damageAt);
}
function probeArea(object,center,radius,damageAt,cause,key){
 const probe=subDeviceProbes.get(object);if(!probe)return;
 for(const target of [...probe.system._s3SubObjects||[],...probe.system._s3AllSpecialObjects||[],...(probe.system.nativeSprinklerDeviceTargets?.()||[])]){
  const damage=deviceAreaAmount(probe.system,object,target,center,radius,damageAt);
  if(damage>0)probe.contacts.push({target,damage,cause:cause||objectDamageRow(object),projectile:object,
   contactKey:key,age:probe.age});
 }
}
function observeNativeDeviceArea(system,object,center,radius,damageAt,cause,key,age=object.age){
 for(const target of [...system._s3SubObjects||[],...system._s3AllSpecialObjects||[],...(system.nativeSprinklerDeviceTargets?.()||[])]){
  const amount=deviceAreaAmount(system,object,target,center,radius,damageAt);
  if(amount>0)observeSubDeviceContact(object,target,amount,cause,key,age);
 }
}
function cloneSubDeviceObject(source){
 const out={};
 for(const [key,value]of Object.entries(source)){
  if(value===null||typeof value!=='object'&&typeof value!=='function')out[key]=value;
  else if(value.isVector3)out[key]=value.clone();
 }
 out.owner=source.owner;out.spec=source.spec;out.torpedoTarget=source.torpedoTarget;out.ghost=true;out.mesh=null;out.s3Model=null;out.lineMesh=null;
 out.seenMarks=new WeakMap();out.lineSegments=[];return out;
}
const markBirthKey = o => JSON.stringify([o.sourceLife,o.seq,o.subId]);
function markBirthState(api,projectiles,owner,create=false) {
  let state=markBirths.get(projectiles);
  if(!state||state.match!==api.G.match||state.net!==api.G.netm){
    markBirths.delete(projectiles);
    if(!create)return null;
    state={match:api.G.match,net:api.G.netm,owners:new WeakMap()};markBirths.set(projectiles,state);
  }
  let record=state.owners.get(owner);
  if(!record||record.ownerId!==owner.owner||record.net!==owner.net){
    state.owners.delete(owner);
    if(!create)return null;
    record={ownerId:owner.owner,net:owner.net,life:-1,seq:0,entries:new Map()};state.owners.set(owner,record);
  }
  return record;
}
// S3 community testing describes these as queued bonuses, capped at 2.5 bonus
// frames per 60 Hz frame. The source parameter table gives charge stages, not
// acceleration values, so these are conservative calibration values.
const FIZZY_ACCEL = Object.freeze({ jump: 8, stick: 11, aim: 10, queue: 30, drainPerSecond: 150,
  moveDeadzone: .15, turnDot: -.5, aimRate: 3, aimCooldown: .12 });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const finite3 = p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
const frameSeconds = f => f / 60;
const rawDamage = n => n / 10;
const speedPerSecond = n => n * 60;
const accelPerSecondSquared = n => n * 3600;
const subLaunchPosition=(actor,out)=>bombPreviewPosition(actor,bombReleasePosition(actor,out));

// The core values are extracted from the table named in `source`; other fields
// are called out at the point of use and on `calibration`.
export const ALL_SUB_SPECS = Object.freeze({
  burst: Object.freeze({
    id: 'burst', name: 'Burst Bomb', source: 'WeaponBombQuick.game__GameParameterTable.json',
    inkCost: 45, inkCostStatus: 'extracted', inkRecoverStop: frameSeconds(60),
    throwSpeed: speedPerSecond(1.12), throwSpeedTiers: Object.freeze({ low: speedPerSecond(1.12), mid: speedPerSecond(1.4), high: speedPerSecond(1.68) }),
    spawnSpeedY: speedPerSecond(.24), spawnSpeedYWorldMin: speedPerSecond(-.4),
    inheritX: 1.6, inheritZ: 1.6, inheritYPlus: 4, inheritYMax: speedPerSecond(.32),
    radius: 4, damageInner: 2.8, damageOuter: 4, damageMax: rawDamage(350), damageMin: rawDamage(250), damageFalloff: 'discrete',
    paintRadius: 4, crossPaintRadius: 1.4, gravity: .016*3600, flyPositionAirResist: .05866, fuse: .72,
    directDamage: 25, directDamageStatus: 'wiki-measured-first-hit', contactBurstDelayFrames: 1,
    inkCostFallback: 45, calibration: 'fuse, omitted gravity/drag defaults and world scale calibrated from the existing bomb-family flight; raw splash damage, paint and throw tuple extracted; Wiki measures a 25 direct hit followed 1F later by 35 near blast (two separate damage events)',
  }),
  autobomb: Object.freeze({
    id: 'autobomb', name: 'Autobomb', source: 'WeaponBombRobot.game__GameParameterTable.json',
    inkCost: 55, inkCostStatus: 'extracted', inkRecoverStop: frameSeconds(85),
    throwSpeed: speedPerSecond(1.12), throwSpeedTiers: Object.freeze({ low: speedPerSecond(1.12), mid: speedPerSecond(1.4), high: speedPerSecond(1.68) }),
    spawnSpeedY: speedPerSecond(.24), spawnSpeedYWorldMin: speedPerSecond(-.4),
    inheritX: 1.6, inheritZ: 2, inheritYPlus: 4, inheritYMax: speedPerSecond(.32),
    radius: 6.5, damageInner: 2.85, damageOuter: 6.5, damageMax: rawDamage(1800), damageMin: rawDamage(300), damageFalloff: 'discrete',
    paintRadius: 4, gravity: accelPerSecondSquared(.016), flyPositionAirResist: .05866, flyRotateAirResist: .01985,
    chaseRadius: 2.5 * 5, chaseSpeed: 5.4,
    findRotateFrames: 10, noTargetBurstWaitFrames: 60, unreceivedTargetWaitFrames: 180, chaseBurstWaitFrames: 60,
    approachBurstWaitFrames: 60, unfindBurstWaitFrames: 60,
    chaseMovement: Object.freeze({
      beforeRotateFrames:30, yawDegreesPerFrame:2,
      groundAcceleration:.003*3600, groundMaxSpeed:.09*60,
      airAcceleration:.012*3600, airMaxSpeedXZ:.09*60, airMaxSpeedY:.18*60,
      approachDistance:.65,
    }),
    chaseSeconds: frameSeconds(150), noTargetSeconds: frameSeconds(180),
    inkCostFallback: 55, calibration: 'damage/chase movement and wait fields extracted; Wiki measures search radius 2.5 trial lines and ordinary no-target warning 60F (UnfindBurstWaitFrame); NoReceiveTargetBurstWaitFrame=180 remains distinct; target shape, panel impacts, steering and world mapping calibrated',
  }),
  fizzy: Object.freeze({
    id: 'fizzy', name: 'Fizzy Bomb', source: 'WeaponBombFizzy.game__GameParameterTable.json',
    inkCost: 60, inkCostStatus: 'extracted', inkRecoverStop: frameSeconds(85),
    throwSpeed: speedPerSecond(1.36), throwSpeedTiers: Object.freeze({ low: speedPerSecond(1.36), mid: speedPerSecond(1.6), high: speedPerSecond(1.84) }),
    spawnSpeedY: speedPerSecond(.24), spawnSpeedYWorldMin: speedPerSecond(-.4),
    inheritX: 1.6, inheritZ: 2, inheritYPlus: 4, inheritYMax: speedPerSecond(.32),
    chargeFrames: Object.freeze([40, 80]), burstWaitFrames: Object.freeze([15, 1, 1]),
    burstWarnFrames: Object.freeze([15, 7, 7]), firstGroundFuseFrames: 30, objectDamage: rawDamage(100),
    hop: Object.freeze({ lowPitchDeg: 48, highPitchDeg: 58, lowVelocity: speedPerSecond(.24), highVelocity: speedPerSecond(.32) }),
    flySplashDistance: Object.freeze([2.2,2.2,2.2]),
    flySplashPaintRadius: Object.freeze([.9,1.0,1.1]),
    flySplashPaintParam: Object.freeze([
      Object.freeze({depthMaxDropHeight:3,depthMinDropHeight:10,depthScaleMax:1.6,depthScaleMin:1.6,widthHalf:1.2,widthHalfNearest:1.2}),
      Object.freeze({depthScaleMax:1.6,depthScaleMin:1.6,widthHalf:1.26,widthHalfNearest:1.26}),
      Object.freeze({depthScaleMax:1.6,depthScaleMin:1.6,widthHalf:1.32,widthHalfNearest:1.32}),
    ]),
    // `chargeable` is reserved by kit-subs for Curling Bomb's path and expects
    // its minCharge/maxCharge blast tuple. Fizzy's hold timing is instead read
    // directly from the real runner by this module at throw time.
    maxChargeTime: frameSeconds(120),
    blurb: 'サブを保持。左右の切り返し・ジャンプ連打・照準を振ると速く充電、離すと投げる。',
    bursts: Object.freeze([
      Object.freeze({ radius: 3.8, damageInner: 1.6, damageOuter: 3.8, damageMax: rawDamage(500), damageMin: rawDamage(350), damageFalloff: 'discrete', paintRadius: 3.0, crossPaintRadius: 2.0,
        splashAround:Object.freeze({count:6,offsetY:.3,paintRadius:.7,pitchMinDegrees:10,pitchMaxDegrees:25,velocityMin:speedPerSecond(.35),velocityMax:speedPerSecond(.4)}) }),
      Object.freeze({ radius: 4.5, damageInner: 1.95, damageOuter: 4.5, damageMax: rawDamage(500), damageMin: rawDamage(350), damageFalloff: 'discrete', paintRadius: 3.4, crossPaintRadius: 2.0,
        splashAround:Object.freeze({count:6,offsetY:.3,paintRadius:.7,pitchMinDegrees:10,pitchMaxDegrees:20,velocityMin:speedPerSecond(.36),velocityMax:speedPerSecond(.42)}) }),
      Object.freeze({ radius: 5.45, damageInner: 2.6, damageOuter: 5.45, damageMax: rawDamage(500), damageMin: rawDamage(350), damageFalloff: 'discrete', paintRadius: 3.8, crossPaintRadius: 2.0,
        splashAround:Object.freeze({count:6,offsetY:.3,paintRadius:.7,pitchMinDegrees:10,pitchMaxDegrees:20,velocityMin:speedPerSecond(.39),velocityMax:speedPerSecond(.43)}) }),
    ]),
    // Fizzy's table also omits the flight pair; bomb-family flight replaces the
    // drag-free gravity24 that sent a standing throw ~104 WU. Calibrated.
    gravity: accelPerSecondSquared(.016), flyPositionAirResist: .05866, flightStatus: 'bomb-family-flight-calibrated',
    maxFlightSeconds: 2.2, groundGravity: accelPerSecondSquared(.016), flyRotateAirResist: .018, inkCostFallback: 60,
    calibration: 'per-stage charge/wait/warn frames, blast, hop and flight-splash arrays extracted; Wiki measures initial grounded fuse about 30F and later bursts on re-landing; acceleration mapped from community testing; ground rolling/side-wall rebound, bounce flight, stamp shape and exact warning-state mapping calibrated',
  }),
  torpedo: Object.freeze({
    id: 'torpedo', name: 'Torpedo', source: 'WeaponBombTorpedo.game__GameParameterTable.json',
    inkCost: 65, inkCostStatus: 'extracted', inkRecoverStop: frameSeconds(88),
    throwSpeed: speedPerSecond(1.4), throwSpeedTiers: Object.freeze({ low: speedPerSecond(1.4), mid: speedPerSecond(1.65), high: speedPerSecond(1.9) }),
    spawnSpeedY: speedPerSecond(.24), spawnSpeedYWorldMin: speedPerSecond(-.4),
    inheritX: 1.6, inheritZ: 1.6, inheritYPlus: 4, inheritYMax: speedPerSecond(.32),
    // The parameter rows omit target HP; public gameplay documents a 20 HP
    // shot-down threshold. This is not extracted from the pinned JSON.
    hp: 20, hpStatus: 'public-gameplay',
    radius: 6, damageInner: 2.6, damageOuter: 6, damageMax: rawDamage(600), damageMin: rawDamage(350), damageFalloff: 'discrete',
    paintRadius: 3.5, burstSeconds: frameSeconds(30),
    // Table omits FlyGravity/FlyPositionAirResist: use the bomb-family flight
    // (Robot's explicit .016/.05866). Gravity24 without drag sent a standing
    // throw ~107 WU (21 trial lines). Calibrated, not an extracted Torpedo row.
    gravity: accelPerSecondSquared(.016), flyPositionAirResist: .05866, flightStatus: 'bomb-family-flight-calibrated', flyRotateAirResist: .018,
    chaseRadius: 1.8*5, findHeightAbove: 1*5, findHeightBelow: .5*5,
    findStartFrames: 6, findStartStatus: 'calibrated-from-legacy-community-5-to-6F-estimate', findCollisionStartRadiusRate: .55555,
    rotationFrames: 25, rotationStatus: 'calibrated-from-provisional-community-45F-total-minus-extracted-20F-wait',
    chaseStartFrames: 20, chaseSpeed: 6.2, chaseSeconds: 2.5,
    groundPositionAirResist: .3, verticalWallReboundMaxRate: .7,
    throwBlast: Object.freeze({ nearDamage: rawDamage(600), farDamage: rawDamage(350), nearRadius: 2.6, farRadius: 6, paintRadius: 3.5 }),
    chaseBlast: Object.freeze({ nearDamage: rawDamage(600), farDamage: rawDamage(350), nearRadius: 2.6, farRadius: 6, paintRadius: 3.5 }),
    splashRadius: 2.6, splashPaintRadius: 2, splashDamage: rawDamage(120),
    // Detached chase droplets use their own calibrated gravity. The parent
    // projectile's gravity is not the source of the secondary burst timing.
    splashGravity: 60,
    // Detached chase droplets were landing 8-11 world units away (no drag),
    // so they could never reach the target the parent had just hit, contrary
    // to the Wiki's "droplets can hit up to three times, capped at 96". The
    // per-frame air resistance and the three-hit cap restore that documented
    // outcome; the drag coefficient is a calibration, not an extracted value.
    splashAirResist: .1, splashAirResistStatus: 'calibrated-to-wiki-up-to-three-droplet-hits',
    splashMaxHitsPerTarget: 3, splashMaxHitsStatus: 'wiki-documented-cap-96',
    splashAround: Object.freeze({count:8,pitchDegrees:65,velocityMin:speedPerSecond(.42),velocityMax:speedPerSecond(.48)}),
    findSplashAround: Object.freeze({count:6,pitchMinDegrees:30,pitchMaxDegrees:45,velocityMin:speedPerSecond(.15),velocityMax:speedPerSecond(.23),paintRadius:.7}),
    inkCostFallback: 65, calibration: 'throw/chase damage bands, recovery, ground fuse, 20F post-rotation wait, ground drag and throw tuple extracted; Wiki reports stop/transform then straight flight, approximate asymmetric search and provisional 45F total transform. Rotation25F is a calibration from that tentative total minus20F, not extracted; startup6F uses a legacy community estimate; chase speed/timeout, lost-target last-position aim and world mapping remain calibrated',
  }),
  inkMine: Object.freeze({
    id: 'inkMine', name: 'Ink Mine', source: 'WeaponTrap.game__GameParameterTable.json',
    inkCost: 60, inkCostStatus: 'extracted', inkRecoverStop: 0,
    throwSpeed: speedPerSecond(1.12), throwSpeedTiers: Object.freeze({ low: speedPerSecond(1.12), mid: speedPerSecond(1.12), high: speedPerSecond(1.12) }),
    spawnSpeedY: speedPerSecond(.24), spawnSpeedYWorldMin: speedPerSecond(-.4),
    inheritX: 0, inheritZ: 0, inheritYPlus: 0, inheritYMax: 0,
    radius: 8, damageInner: 3.6, damageOuter: 8, damageMax: rawDamage(450), damageMin: rawDamage(350), damageFalloff: 'discrete',
    damageDistanceRate: Object.freeze([1, 1.1875, 1.375]),
    markRadiusTiers: Object.freeze([8, 9.5, 11]), sensorRadius: 3, sensorRadiusTiers: Object.freeze([3, 3.5, 4]), inkTriggerRadius: .45, markFrames: Object.freeze([300, 450, 600]), paintRadius: 5,
    placePaintRadius: 1, markOffsetY: .45, damageOffsetY: .45, paintOffsetY: .45,
    maxOwnerObjects: 2, lifetime: Infinity, armSeconds: .6, gravity: 24,
    inkCostFallback: 60, calibration: 'cost, sensor/damage/paint radii and marks extracted; public gameplay reports indefinite lifetime and oldest-mine detonation on third placement; arm/ink-contact/world scale calibrated',
  }),
  toxicMist: Object.freeze({
    id: 'toxicMist', name: 'Toxic Mist', source: 'WeaponPoisonMist.game__GameParameterTable.json',
    inkCost: 55, inkCostStatus: 'extracted', inkRecoverStop: frameSeconds(80),
    throwSpeed: speedPerSecond(1.12), throwSpeedTiers: Object.freeze({ low: speedPerSecond(1.12), mid: speedPerSecond(1.4), high: speedPerSecond(1.68) }),
    spawnSpeedY: speedPerSecond(.24), spawnSpeedYWorldMin: speedPerSecond(-.4),
    inheritX: 1.6, inheritZ: 1.6, inheritYPlus: 4, inheritYMax: speedPerSecond(.32),
    // DistanceForOff=5.4 is the raw engine cutoff. The Wiki measures 1.05
    // trial lines; its system page defines one line as 5 world units/metres.
    radius: 1.05 * 5, sourceCutoff: 5.4, radiusStatus: 'wiki-measured-trial-lines-to-world-units', lifetime: 5,
    effectLevels: Object.freeze([{ frame: 60, nextLevelCount: 3 }, { frame: 30, nextLevelCount: 4 }, { frame: 15, nextLevelCount: 0 }]),
    // Bomb-family flight (calibrated); gravity24 without drag reached ~85 WU.
    gravity: accelPerSecondSquared(.016), flyPositionAirResist: .05866, flightStatus: 'bomb-family-flight-calibrated',
    slowScale: .5, inkDrainMaxPercent: 40, jumpScale: .5,
    inkCostFallback: 55, calibration: 'cost, 80F lockout, effect levels and cutoff extracted; 5s/1.05 trial-line (5.25 world-unit)/50% slow/40% max drain are Wiki measurements; jump magnitude is unquantified and retained as explicit calibration',
  }),
  angleShooter: Object.freeze({
    id: 'angleShooter', name: 'Angle Shooter', source: 'WeaponLineMarker.game__GameParameterTable.json',
    inkCost: 40, inkCostStatus: 'extracted', inkRecoverStop: frameSeconds(50),
    throwSpeed: speedPerSecond(6.3), throwSpeedTiers: Object.freeze({ low: speedPerSecond(6.3), mid: speedPerSecond(6.55), high: speedPerSecond(6.8) }),
    spawnSpeedY: 0, spawnSpeedYWorldMin: speedPerSecond(-100), inheritX: 0, inheritYPlus: 0, inheritYMax: 0,
    directDamage: rawDamage(400), directPaintRadius: 2, markFrames: Object.freeze([300, 450, 600]),
    flightFrames: 7, tailFrames: 90, paintRadius: 2.6, collisionRadius: .25, gravity: 0, flyPositionAirResist: 0,
    reboundGroundAngleRate: .1, reboundWallAngleRate: 1, reboundGroundSpeedRate: 1, reboundWallSpeedRate: 1,
    inkCostFallback: 40, calibration: 'direct damage, marking/tail frames, paint radius, throw speed and ground/wall rebound ratios extracted; Wiki confirms near-tangent ground rebound and starts mark clock at release; line width and raw90F versus Wiki105F tail interpretation calibrated/unverified',
  }),
  splashWall: Object.freeze({
    id: 'splashWall', name: 'Splash Wall', source: 'WeaponShield.game__GameParameterTable.json',
    inkCost: 60, inkCostStatus: 'extracted', inkRecoverStop: frameSeconds(85),
    throwSpeed: speedPerSecond(.3), throwSpeedTiers: Object.freeze({ low: speedPerSecond(.3), mid: speedPerSecond(.3), high: speedPerSecond(.3) }),
    spawnSpeedY: speedPerSecond(.07), spawnSpeedYWorldMin: speedPerSecond(-.5), inheritX: 0, inheritYPlus: 0, inheritYMax: 0,
    gravity: accelPerSecondSquared(.009), flyPositionAirResist: .001,
    wallHpTiers: Object.freeze([800, 1150, 1500]), wallWidth: 4.2, wallHeight: 2.8,
    minimumDeploySeconds: 1, deployTimingStatus: 'wiki-approximate-release-to-active', fixedThrowPitch: 0,
    lifetime: frameSeconds(400), hpDecayFrames: 400, damageSpanFrames: 30, contactDamage: 30,
    inkCostFallback: 60, calibration: 'cost/recovery/gravity/throw/HP tiers/DamageSpanFrame extracted; Wiki reports fixed local throw trajectory, floor placement, approximately1s release-to-active and replacement/400F decay from activation; dimensions, hand-origin pitch shift, rebound coefficient and exact activation frame remain calibrated/unverified',
  }),
  sprinkler: Object.freeze({
    id: 'sprinkler', name: 'Sprinkler', source: 'WeaponSprinkler.game__GameParameterTable.json',
    inkCost: 60, inkCostStatus: 'extracted', inkRecoverStop: frameSeconds(60),
    throwSpeed: speedPerSecond(1.12), throwSpeedTiers: Object.freeze({ low: speedPerSecond(1.12), mid: speedPerSecond(1.12), high: speedPerSecond(1.12) }),
    spawnSpeedY: speedPerSecond(.24), spawnSpeedYWorldMin: speedPerSecond(-.4),
    inheritX: 1.6, inheritZ: 2, inheritYPlus: 4, inheritYMax: speedPerSecond(.32),
    hitPaintRadius: 2.9, placePaintRadius: 1.5, spoutDrawRadius: .25, paintRadius: 1.4, dropletDamage: 20, dropletHitRadius: .15,
    firstPeriodFrames: Object.freeze([480, 630, 780]), laterPeriodFrames: Object.freeze([900, 960, 1020]),
    maxOwnerObjects: 1, lifetime: Infinity, hp: 120, gravity: accelPerSecondSquared(.016), flyPositionAirResist: .05866, flightStatus: 'bomb-family-flight-calibrated',
    inkCostFallback: 60, calibration: 'cost/recovery/cadence/paint radii extracted; droplet pattern and world mapping calibrated; public references report 120 HP and unlimited low-power duration',
  }),
  beakon: Object.freeze({
    id: 'beakon', name: 'Squid Beakon', source: 'WeaponBeacon.game__GameParameterTable.json',
    inkCost: 75, inkCostStatus: 'extracted', inkRecoverStop: 0,
    throwSpeed: speedPerSecond(1.12), throwSpeedTiers: Object.freeze({ low: speedPerSecond(1.12), mid: speedPerSecond(1.12), high: speedPerSecond(1.12) }),
    spawnSpeedY: 0, spawnSpeedYWorldMin: speedPerSecond(-.5), inheritX: 0, inheritYPlus: 0, inheritYMax: 0,
    maxOwnerObjects: 3, lifetime: Infinity, hp: 120, uses: 2, equippedUses: 1, gravity: 24,
    inkCostFallback: 75, calibration: 'cost, recovery and throw speed extracted; public references report three placements, 120 HP, one/two-use jumps, and unlimited duration; world mapping calibrated',
  }),
});

export const ALL_SUB_IDS = Object.freeze([
  'bomb', 'suction', 'curling', 'burst', 'autobomb', 'fizzy', 'torpedo',
  'inkMine', 'toxicMist', 'angleShooter', 'splashWall', 'sprinkler', 'beakon', 'pointSensor',
]);

// ConsumeRt_Sub_Lv0..4 from pinned 11.3.0 misc/params.json, selected by each
// weapon's own SubWeaponSetting.SubInkSaveLv. Splash Wall has no setting row;
// the 35% maximum saving at GP57 is measured on the community Wiki.
const SUB_INK_SAVE_CURVES=Object.freeze({
  burst:Object.freeze([1,.855555,.711111]),
  autobomb:Object.freeze([1,.85,.7]), fizzy:Object.freeze([1,.85,.7]), torpedo:Object.freeze([1,.85,.7]),
  inkMine:Object.freeze([1,.8,.6]), toxicMist:Object.freeze([1,.85,.7]),
  angleShooter:Object.freeze([1,.9,.8]), splashWall:Object.freeze([1,.825,.65]),
  sprinkler:Object.freeze([1,.8,.6]), beakon:Object.freeze([1,.8,.6]),
});

function makeSeed(actor, seq, time) {
  let x = (Math.imul((actor?.nid || 0) + 1, 0x9e3779b1) ^ Math.imul(seq, 0x85ebca6b) ^ Math.imul(Math.floor((time || 0) * 60) + 1, 0xc2b2ae35)) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d); x ^= x >>> 15; x = Math.imul(x, 0x846ca68b); x ^= x >>> 16;
  return x >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function entityList(projectiles) {
  if(!projectiles._s3SubObjects){
    projectiles._s3SubObjects=[];mineOwners.set(projectiles,{list:projectiles._s3SubObjects,counts:new WeakMap()});
  }
  return projectiles._s3SubObjects;
}
// Presence is indexed at birth, so even a caller restoring a mine's phase
// directly cannot create a false zero. Nonzero owners keep the original scan.
const mineOwners=new WeakMap();
function noteMineBirth(projectiles,object){
  if(object.subId!=='inkMine')return;
  const state=mineOwners.get(projectiles);if(state?.list!==projectiles._s3SubObjects)return;
  state.counts.set(object.owner,(state.counts.get(object.owner)||0)+1);
}
function ownerMayHaveMine(projectiles,owner){
  // An externally supplied list has no indexed provenance: scan it normally.
  const state=mineOwners.get(projectiles);
  return !state || state.list!==projectiles._s3SubObjects || (state.counts.get(owner)||0)>0;
}
function syncObjectAttachment(api,object){
  if(syncSubAttachment(api.G,object,object.s3SurfaceAttachment))object.mesh?.position.copy(object.pos);
}
function ownerLife(owner) { return Number.isSafeInteger(owner?.netLife) && owner.netLife >= 0 ? owner.netLife : 0; }
// Ingress runs after native sampling and before Actor.applyRemote publishes
// that life to gameplay. Keep collision/target life queries on ownerLife; only
// sender admission and newly created replicas use the accepted packet epoch.
function replayOwnerLife(owner) { return Math.max(ownerLife(owner),
  Number.isSafeInteger(owner?.net?.lastLife) && owner.net.lastLife >= 0 ? owner.net.lastLife : 0); }
function localOwner(owner) { return !!owner && owner.remote !== true; }
function hasActiveTorpedo(projectiles, owner) {
  return !!projectiles&&!!owner&&entityList(projectiles).some(o=>!o.dead&&o.owner===owner&&o.subId==='torpedo'&&o.phase!=='ghostWait');
}
function canPlaceInkMine(projectiles,owner,level=null){
  // S3 mix Wiki: mines are placed at the feet on ground, and another mine
  // cannot be placed inside an existing one's sensor circle. Gate before the
  // native runner pays ink, as well as at the direct projectile entry point.
  if(!owner?.grounded||!finite3(owner.pos))return false;
  if(level?.blocks?.[owner.ground?.block]?.grate)return false;
  if(!ownerMayHaveMine(projectiles,owner))return true;
  return !entityList(projectiles).some(o=>!o.dead&&o.owner===owner&&o.subId==='inkMine'&&o.phase==='deployed'&&
    o.pos.distanceToSquared(owner.pos)<=o.spec.sensorRadius**2);
}

// Read-only prediction for Bot decisions, before a sub input could cancel
// the main. The runner still checks again at use time (e.g. walking off a ledge).
export function canRequestWorldSub(actor, projectiles, level) {
  const id = actor.weapon?.sub;
  if (id === 'beakon') return !!actor.grounded && finite3(actor.pos);
  if (id === 'inkMine') {
    // entityList lazily registers a mine index. Don't create it on a preview.
    return !!projectiles && canPlaceInkMine(projectiles._s3SubObjects ? projectiles : { _s3SubObjects: [] }, actor, level);
  }
  if (id === 'torpedo') return !projectiles?._s3SubObjects || !hasActiveTorpedo(projectiles, actor);
  return true;
}

function emitEvent(api, object, phase, extra = {}) {
  if (!object || object.s3Prediction || object.ghost || !localOwner(object.owner)) return null;
  const p = object.pos;
  const payload = {
    v: 1, phase, subId: object.subId, seq: object.seq, eventSeq: nextSeq(object.owner),
    life: ownerLife(object.owner), sourceLife: object.sourceLife, subPowerAP: object.subPowerAP, x: p?.x || 0, y: p?.y || 0, z: p?.z || 0,
    vx: object.vel?.x || 0, vy: object.vel?.y || 0, vz: object.vel?.z || 0,
    seed: object.seed >>> 0, charge: clamp(object.charge || 0, 0, 1),
    ...towerAttachmentFields(api.G,object.s3SurfaceAttachment),
    ...(phase==='spawn'?object.s3TowerPaintBirthRef:null),...extra,
    actor: object.owner, paintSource: object,
  };
  api.emit?.('all:sub', payload);
  return payload;
}

function addMesh(api, parent, geometry, material, position = null) {
  const mesh = new api.THREE.Mesh(geometry, material);
  mesh.castShadow = true; mesh.receiveShadow = true;
  if (position) mesh.position.copy(position);
  parent.add(mesh); return mesh;
}
function sceneFor(api, projectiles) { return api.G.scene || projectiles?.scene || api.G.projectiles?.scene || null; }
// Per-sub models (sub-models.mjs). Presentation only: the record's position,
// velocity, phase and timers are read, never written.
// Model origin offset from the record position while the object flies (the
// ground models stand on their base; the record is the object's centre).
const FLIGHT_LIFT = { autobomb: -0.21, inkMine: -0.02, sprinkler: -0.2, beakon: -0.45, pointSensor: 0 };
// Thrown bombs tumble in flight; deployables keep upright until they land.
const TUMBLE = new Set(['burst', 'fizzy', 'toxicMist']);
function buildVisual(api, object, projectiles) {
  const scene=sceneFor(api,projectiles);
  if (!scene?.add) return null;
  const { THREE } = api, group = new THREE.Group(), id = object.subId;
  const color = object.owner?.color || api.G.teamColors?.[object.team] || 0xffcc33;
  const deployed = object.phase === 'deployed'||object.phase==='wallPending';
  const ink = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: .08, roughness: .42, metalness: .1 });
  const modelId = id === 'toxicMist' && deployed ? 'toxicMistCloud' : id;
  const spec = ALL_SUB_SPECS[id];
  const model = buildSubModel(THREE, modelId, ink, {
    dims: id === 'splashWall' ? { width: spec.wallWidth, height: spec.wallHeight } : undefined,
    unfold: 0, armed: false,
  });
  if (model) {
    if (modelId === 'toxicMistCloud') model.root.scale.set(spec.radius, 2, spec.radius);
    else if (!deployed) {
      if (id === 'splashWall') model.root.position.y = -spec.wallHeight * SPLASH_WALL_FOLDED_SCALE / 2;
      else if (FLIGHT_LIFT[id]) model.root.position.y = FLIGHT_LIFT[id];
    }
    for (const m of model.root.children) m.traverse(o => { if (o.isMesh && !o.material.transparent) o.receiveShadow = true; });
    group.add(model.root);
    object.s3Model = model;
  } else {
    addMesh(api, group, new THREE.SphereGeometry(.2, 12, 9), ink);
    object.s3Model = null;
  }
  group.position.copy(object.pos);
  group.rotation.y = object.yaw || 0;
  group.userData.s3SubId = id;
  scene.add(group);
  return group;
}
function poseVisual(api, object, dt) {
  const mesh = object.mesh, model = object.s3Model;
  if (!mesh) return;
  mesh.position.copy(object.pos);
  if (!model) return;
  const id = object.subId, deployed = object.phase === 'deployed'||object.phase==='wallPending', now = api.G.time || 0, v = object.vel;
  const autobombSpeed=id==='autobomb'?Math.hypot(v.x,v.z):0;
  if (!deployed && (id === 'torpedo' || id === 'angleShooter')) {
    // Nose along the travel (Angle Shooter flies wide end first).
    const h = Math.hypot(v.x, v.z);
    if (h * h + v.y * v.y > 1e-4) mesh.rotation.set(-Math.atan2(v.y, h), Math.atan2(v.x, v.z), 0, 'YXZ');
  } else if (!deployed && !object.grounded && TUMBLE.has(id)) {
    mesh.rotation.x += dt * 9; mesh.rotation.z += dt * 2.5;
  } else if (id === 'autobomb' && autobombSpeed > .05) {
    mesh.rotation.set(0, Math.atan2(v.x, v.z), 0);
  } else mesh.rotation.set(0, object.yaw || 0, 0);
  const unfold = id === 'splashWall' && deployed ? (object.age-(object.wallReadyAge??object.age)+SPLASH_WALL_UNFOLD_SECONDS) / SPLASH_WALL_UNFOLD_SECONDS : 0;
  let bulge = 0;
  if (id === 'fizzy') bulge = Math.min(1, .25 * (object.popLimit - 1) + (object.fuse > 0 ? .5 * Math.min(1, object.age / object.fuse) : 0));
  if (id === 'splashWall' && !Number.isFinite(object.s3HpMax)) object.s3HpMax = object.hp;
  const fill = id === 'splashWall' && object.s3HpMax > 0 ? object.hp / object.s3HpMax : 1;
  // poseSubModel consumes this synchronously; each model owns its input.
  const pose = model.s3PoseInput ||= { dt: 0, speed: 0, unfold: 0, fill: 1, armed: false, flying: false, active: false, bulge: 0 };
  pose.dt=dt;pose.speed=id === 'autobomb' && object.grounded ? autobombSpeed : 0;
  pose.unfold=unfold;pose.fill=fill;pose.armed=deployed && now >= object.activeAt;
  pose.flying=!deployed;pose.active=deployed;pose.bulge=bulge;
  poseSubModel(model, pose);
}
function disposeVisual(api, object, projectiles) {
  const mesh = object?.mesh;
  if (!mesh) return;
  sceneFor(api,projectiles)?.remove?.(mesh);
  const geos = new Set(), mats = new Set();
  mesh.traverse?.(o => {
    if (o.geometry) geos.add(o.geometry);
    const m = o.material;
    if(Array.isArray(m)){for(const item of m)if(item)mats.add(item);}
    else if(m)mats.add(m);
  });
  for (const g of geos) if (!isSharedGeometry(g)) g.dispose?.();
  for (const m of mats) m.dispose?.();
  object.mesh = null; object.s3Model = null;
}
export const createWorkerSubVisual = (api,object,projectiles) => Object.hasOwn(ALL_SUB_SPECS,object.subId) ? buildVisual(api,object,projectiles) : null;
export { poseVisual as poseWorkerSubVisual, disposeVisual as retireWorkerSubVisual };
function createObject(api, projectiles, owner, id, record = {}) {
  const baseSpec = ALL_SUB_SPECS[id];
  if (!baseSpec || !owner?.pos || !projectiles) return null;
  const ap = Number.isFinite(record.subPowerAP)?clamp(record.subPowerAP,0,57):(owner.s3?.abilityPoints?.subPower||0);
  const spec = id === 'inkMine' ? { ...baseSpec,
    sensorRadius: gearCurve(ap, ...baseSpec.sensorRadiusTiers),
    markRadius: gearCurve(ap, ...baseSpec.markRadiusTiers),
    damageDistanceScale: gearCurve(ap, ...baseSpec.damageDistanceRate),
    damageInner: baseSpec.damageInner * gearCurve(ap, ...baseSpec.damageDistanceRate),
    damageOuter: baseSpec.damageOuter * gearCurve(ap, ...baseSpec.damageDistanceRate),
    radius: baseSpec.radius * gearCurve(ap, ...baseSpec.damageDistanceRate),
  } : baseSpec;
  const THREE = api.THREE, seq = Number.isSafeInteger(record.seq) ? record.seq : nextSeq(owner);
  const pos = record.pos?.isVector3 ? record.pos.clone() : new THREE.Vector3(record.x ?? owner.pos.x, record.y ?? owner.pos.y + 1.35, record.z ?? owner.pos.z);
  if(!record.ghost&&!record.pos&&record.x==null&&record.y==null&&record.z==null)
    subLaunchPosition(owner,pos);
  let vel;
  if (record.vel?.isVector3) vel = record.vel.clone();
  else if ([record.vx, record.vy, record.vz].every(Number.isFinite)) vel = new THREE.Vector3(record.vx,record.vy,record.vz);
  else vel = launchVelocity(api, projectiles, owner, spec, record.charge || 0);
  if (!finite3(pos) || !finite3(vel)) return null;
  const object = {
    subId: id, spec, owner, team: owner.team, seq, sourceLife: record.ghost ? replayOwnerLife(owner) : ownerLife(owner),
    subPowerAP: ap,
    pos, prev: pos.clone(), vel, phase: 'flight', age: 0,
    seed: Number.isSafeInteger(record.seed) ? record.seed >>> 0 : makeSeed(owner,seq,api.G.time || 0),
    charge: clamp(Number.isFinite(record.charge) ? record.charge : 0,0,1),
    ghost: record.ghost === true, yaw: Number.isFinite(record.yaw) ? record.yaw : owner.aimYaw || owner.yaw || 0,
    fuse: 0, pops: 0, popLimit: 0, bounceCount: 0, pulse: .15,
    seenMarks: id==='angleShooter'?new WeakMap():null, seenToxic: id==='toxicMist'?new WeakMap():null,
    dead: false, hp: id === 'splashWall'
      ? gearCurve(ap, ...spec.wallHpTiers)
      : spec.hp || 0,
    usesLeft: id === 'beakon' ? spec.uses : 0,
    reservations: id === 'beakon' ? new Map() : null,
    expireAt: Infinity, activeAt: Infinity,
  };
  if(id==='splashWall')object.wallHpInitial=object.hp;
  if(['inkMine','beakon'].includes(id))object.s3SurfaceAttachment=object.ghost?replayTowerAttachment(api.G,object,record,api.PLAYER.footRadius):
    captureSubAttachment(api.G,object,owner.ground?.block,{towerOnly:true,beakonFootRadius:api.PLAYER.footRadius});
  if(id==='inkMine'&&!object.ghost&&object.s3SurfaceAttachment)
    object.s3TowerPaintBirthRef=mineTowerPaintReference(api.G.netm,object.pos);
  if(id==='angleShooter')object.lineSegments=[];
  const heldSeconds = Number.isFinite(record.hold) ? record.hold : owner.weaponRunner?.s3SubHold || 0;
  if (id === 'fizzy') {
    const hold = heldSeconds;
    object.popLimit = hold >= frameSeconds(spec.chargeFrames[0] + spec.chargeFrames[1]) ? 3 : hold >= frameSeconds(spec.chargeFrames[0]) ? 2 : 1;
    object.pops = object.popLimit;
    // BurstWaitFrame is a subphase, not a release-time fuse. The Wiki observes
    // about .5 s of ground contact before the first pop; later hops pop only
    // after returning to the ground, never one frame into their airborne arc.
    object.fuse = frameSeconds(spec.firstGroundFuseFrames);
  }
  const list = entityList(projectiles);
  while (list.length >= MAX_OBJECTS) {
    // An incoming replica never spends a local device (or another owner's
    // replica) to obtain a cosmetic slot. Its own oldest ghost may be retired.
    const victim=object.ghost?list.find(x=>x.ghost&&x.owner===owner):list[0];
    if(!victim)return null;
    removeObject(api,projectiles,victim,true);
  }
  list.push(object);
  noteMineBirth(projectiles,object);
  if(object.ghost&&['inkMine','angleShooter'].includes(id)){
    const births=markBirthState(api,projectiles,owner,true);
    if(object.sourceLife>births.life||object.sourceLife===births.life&&seq>births.seq){
      births.life=object.sourceLife;births.seq=seq;
      births.entries.set(markBirthKey(object),Object.freeze({
        frames:Math.round(markSeconds(spec,owner,ap)*60),
        // The receiver's accepted birth is the earliest local reference for
        // an Angle Shooter's release-time mark clock. Delayed mark packets
        // must not restart the full duration from their receipt time.
        receivedAt:Number.isFinite(api.G.time)?api.G.time:0,
        targets:new WeakMap(),contacts:new WeakMap(),pending:new Map(),object,nativeState:{detonated:false},
      }));
      // The source itself can retain at most MAX_OBJECTS live catalogue objects.
      // A later same-owner ordered birth beyond this bound proves the oldest
      // can no longer emit a new mark. Other owners cannot evict this history.
      while(births.entries.size>MAX_OBJECTS){
        // Persistent mines survive unrelated expired line births from this
        // same owner. At most MAX_OBJECTS live records can exist.
        let key;for(const [k,b]of births.entries)if(b.object.dead){key=k;break;}
        if(key===undefined)key=births.entries.keys().next().value;
        births.entries.delete(key);
      }
    }
  }
  object.mesh = buildVisual(api, object, projectiles);
  if (!object.ghost) emitEvent(api,object,'spawn',{ hold: heldSeconds });
  return object;
}
function nextSeq(owner) {
  owner.s3AllSubSeq = ((owner.s3AllSubSeq || 0) + 1) % 1_000_000_000;
  if (!owner.s3AllSubSeq) owner.s3AllSubSeq = 1;
  return owner.s3AllSubSeq;
}
function launchVelocity(api, projectiles, actor, spec, charge = 0, scratch = null) {
  const tiers = spec.throwSpeedTiers;
  const power = actor.s3?.modifiers?.subPower ?? 1;
  let speed = spec.throwSpeed;
  if (tiers && gearCurve && Number.isFinite(actor.s3?.abilityPoints?.subPower)) {
    const ap = actor.s3.abilityPoints.subPower || 0;
    const ratio = gearCurve(ap, tiers.low, tiers.mid, tiers.high) / tiers.low;
    speed = spec.throwSpeed * ratio;
  } else speed *= power;
  const template = scratch?.template || { ...SUB_SPECIAL_FIDELITY.bomb };
  template.spawnSpeedY=spec.spawnSpeedY ?? SUB_SPECIAL_FIDELITY.bomb.spawnSpeedY;
  template.spawnSpeedYWorldMin=spec.spawnSpeedYWorldMin ?? SUB_SPECIAL_FIDELITY.bomb.spawnSpeedYWorldMin;
  template.inheritX=spec.inheritX ?? SUB_SPECIAL_FIDELITY.bomb.inheritX;
  template.inheritZ=spec.inheritZ ?? spec.inheritX ?? SUB_SPECIAL_FIDELITY.bomb.inheritX;
  template.inheritYPlus=spec.inheritYPlus ?? SUB_SPECIAL_FIDELITY.bomb.inheritYPlus;
  template.inheritYMax=spec.inheritYMax ?? SUB_SPECIAL_FIDELITY.bomb.inheritYMax;
  const input=Number.isFinite(spec.fixedThrowPitch)?{aimYaw:actor.aimYaw,aimPitch:spec.fixedThrowPitch,vel:actor.vel}:actor;
  return fidelityThrowVelocity(input,'bomb',scratch?.vel || new api.THREE.Vector3(),speed,template);
}

function replaceVisual(api, object) {
  if(subDeviceProbes.has(object))return;
  const projectiles=api.G.projectiles;
  disposeVisual(api,object,projectiles);
  object.mesh = buildVisual(api,object,projectiles);
}
function removeObject(api, projectiles, object, silent = false) {
  if (!object || object.dead) return false;
  if (object.s3Prediction) {
    object.dead = true;
    const result = object.s3Prediction;
    if (!result.complete) finishThrowPrediction(result, object.pos, result.time, 'no-contact', false);
    return true;
  }
  retireReceiverTorpedoObservation(object);
  object.dead = true;
  if(object.subId==='inkMine'){
    const state=mineOwners.get(projectiles),owners=state?.list===projectiles._s3SubObjects?state.counts:null,count=owners?.get(object.owner);
    if(count>1)owners.set(object.owner,count-1);else owners?.delete(object.owner);
  }
  const list = entityList(projectiles), at = list.indexOf(object);
  if (at >= 0) list.splice(at,1);
  if (!silent && !object.ghost) emitEvent(api,object,'expire');
  if (object.subId === 'beakon') {
    // A shared destination can disappear after an earlier jumper lands. Its
    // other in-flight jumps retain their native fixed destination; only their
    // now-useless consumption bookkeeping ends with this device.
    for(const actor of api.G.actors||[]){
      const use=actor?.s3SubBeaconUse;
      if(use&&use.beaconOwner===object.owner&&use.beaconLife===object.sourceLife&&use.beaconSeq===object.seq)
        delete actor.s3SubBeaconUse;
    }
    object.reservations?.clear();
    const beakons = api.G.s3Beakons;
    if (Array.isArray(beakons)) for(let i=beakons.length-1;i>=0;i--)if(beakons[i]===object)beakons.splice(i,1);
    api.emit?.('sub:beakon-expire',{ actor:object.owner, beacon:object, team:object.team, seq:object.seq });
  }
  disposeVisual(api,object,projectiles);
  if(object.lineMesh){
    sceneFor(api,projectiles)?.remove?.(object.lineMesh);
    object.lineMesh.geometry?.dispose?.();object.lineMesh.material?.dispose?.();object.lineMesh=null;
  }
  return true;
}

function ownerObjects(projectiles, object) {
  return entityList(projectiles).filter(x => !x.dead && x !== object && x.owner === object.owner && x.subId === object.subId && x.phase === 'deployed');
}
function deploy(api, projectiles, object, pos, normal = null, blockId = null, visualMode = 'replace') {
  if (object.dead || object.phase === 'deployed'||object.phase==='wallPending') return;
  if (finite3(pos)) object.pos.copy(pos);
  object.vel.set(0,0,0); object.phase = 'deployed';
  const spec = object.spec;
  if (object.s3Prediction) {
    // Keep the live placement's final centre offset without allocating a
    // device, replacing another owner's placement, painting or broadcasting.
    if (!['splashWall','inkMine','beakon'].includes(object.subId)) object.pos.y += .02;
    if (normal?.clone) object.s3Prediction.normal = normal.clone();
    finishThrowPrediction(object.s3Prediction, object.pos, object.s3Prediction.time, 'deploy');
    return;
  }
  const cap = spec.maxOwnerObjects || (object.subId === 'splashWall' ? 1 : 1);
  let siblings=null;
  if(object.subId!=='splashWall'){
    let count=0;for(const x of entityList(projectiles))if(!x.dead&&x!==object&&x.owner===object.owner&&x.subId===object.subId&&x.phase==='deployed')count++;
    if(count>=cap)siblings=ownerObjects(projectiles,object).sort((a,b)=>b.age-a.age);
  }
  while (siblings&&siblings.length >= cap) {
    const oldest=siblings.shift();
    if(object.subId==='inkMine'){
      // The owner detonates the oldest armed mine when placing a third. Replay
      // ghosts wait for the owner's burst/expire events so they do not simulate
      // a second, locally-authoritative blast.
      if(!object.ghost&&!oldest.ghost)detonateInkMine(api,projectiles,oldest);
      else if(object.ghost&&nativeMarkBirth(api,object)&&nativeMarkBirth(api,oldest))observeNativeMine(api,projectiles,oldest,true);
      continue;
    }
    removeObject(api,projectiles,oldest);
  }
  if (normal?.isVector3 && (Math.abs(normal.x)+Math.abs(normal.z)>.2)) object.yaw=Math.atan2(normal.x,normal.z);
  object.activeAt = (api.G.time||0) + (object.subId === 'inkMine' ? spec.armSeconds : 0.18);
  object.deployedAt = api.G.time || 0;
  if(object.subId==='sprinkler'){object.pulse=0;object.sprinklerDrops=0;const ap=object.subPowerAP||0;object.sprinklerFirstPeriod=gearCurve(ap,...spec.firstPeriodFrames)/60;object.sprinklerLaterPeriod=gearCurve(ap,...spec.laterPeriodFrames)/60;}
  object.expireAt = Number.isFinite(spec.lifetime) ? (api.G.time||0) + spec.lifetime : Infinity;
  if(object.subId==='splashWall'){
    object.wallHpInitial=object.hp;
    object.wallContactUntil=new WeakMap();
    // A folded device has landed, but its ink curtain is not a barrier yet.
    // Approximate Wiki release clock stays separate from the extracted400F
    // active lifetime and the raw HP pool.
    object.phase='wallPending';
    object.wallReadyAge=Math.max(object.age,spec.minimumDeploySeconds);
    object.activeAt=(api.G.time||0)+Math.max(0,object.wallReadyAge-object.age);
    object.expireAt=Infinity;
  }
  if(['sprinkler','inkMine'].includes(object.subId)&&!object.ghost)surfacePaint(api,object.owner,object.team,object.pos,spec.placePaintRadius,object.seed^0x27d4eb2d);
  if(!['splashWall','inkMine','beakon'].includes(object.subId))object.pos.y+=.02;
  if(!object.ghost&&['splashWall','inkMine','beakon'].includes(object.subId))
    object.s3SurfaceAttachment=captureSubAttachment(api.G,object,blockId??object.owner?.ground?.block,{towerOnly:true,normal,beakonFootRadius:api.PLAYER.footRadius});
  if (object.subId === 'beakon') {
    object.grounded = true; object.alive = true; object.superJumpState = null;
    api.G.s3Beakons ||= [];
    if(!api.G.s3Beakons.includes(object))api.G.s3Beakons.push(object);
    api.emit?.('sub:beakon',{ actor:object.owner, beacon:object, team:object.team, pos:object.pos.clone(), seq:object.seq });
  }
  if(visualMode==='reuse'&&object.mesh&&object.s3Model?.id===object.subId&&['inkMine','beakon'].includes(object.subId)){
    object.s3Model.root.position.y=0;object.mesh.position.copy(object.pos);object.mesh.rotation.y=object.yaw||0;
  }else if(visualMode!=='defer')replaceVisual(api,object);
  if (!object.ghost) {
    const extra={yaw:object.yaw,activeIn:Math.max(0,object.activeAt-(api.G.time||0))};
    if(Number.isFinite(spec.lifetime))extra.lifeSeconds=spec.lifetime;
    if(object.subId==='beakon')extra.usesLeft=object.usesLeft;
    emitEvent(api,object,'deploy',extra);
  }
}
function activateSplashWall(api,projectiles,object){
  for(const old of ownerObjects(projectiles,object))removeObject(api,projectiles,old);
  object.phase='deployed';object.deployedAt=api.G.time||0;
  object.activeAt=api.G.time||0;object.expireAt=(api.G.time||0)+object.spec.lifetime;
  replaceVisual(api,object);
}

function surfacePaint(api, owner, team, point, radius, seed, proof = null) {
  return surfacePaintWithCredit(api,owner,team,point,radius,seed,true,proof);
}
function surfacePaintWithCredit(api, owner, team, point, radius, seed, credit, proof = null) {
  if (!api.G.paint?.splat || !point?.isVector3 || !(radius > 0)) return 0;
  const area = api.G.paint.splat(point,radius,team,{seed:((seed>>>0)/0x100000000),claimOwner:owner,kitPaint:proof});
  if (credit && area > 0) owner?.addTurf?.(area);
  return area;
}
function damageAt(distance, spec) {
  if (Number.isFinite(spec.directDamage)) return spec.directDamage;
  if (!Number.isFinite(spec.damageOuter) || distance > spec.damageOuter) return 0;
  if (spec.damageFalloff === 'discrete') return distance <= (spec.damageInner || 0) ? spec.damageMax : spec.damageMin;
  const t = clamp((distance - (spec.damageInner || 0)) / Math.max(1e-6,spec.damageOuter - (spec.damageInner || 0)),0,1);
  const falloff = spec.damageFalloff === 'calibrated-quadratic' ? (1 - t) ** 2 : 1 - t;
  return lerp(spec.damageMin,spec.damageMax,falloff);
}
// A per-call-depth pool is necessary: damage/paint hooks can synchronously
// trigger a second sub lookup before the outer lookup has finished iterating.
function hostileActors(api, owner) {
  const pool = api._allSubHostilePool || (api._allSubHostilePool = []);
  const depth = api._allSubHostileDepth || 0;
  const out = pool[depth] || (pool[depth] = []);
  api._allSubHostileDepth = depth + 1;
  out.length = 0;
  const actors = api.G.actors || [], team = owner.team;
  for (let i = 0; i < actors.length; i++) {
    const a = actors[i];
    if (a && a.alive && a.team !== team && a.pos && a !== owner) out.push(a);
  }
  return out;
}
function releaseHostileActors(api) {
  const depth = --api._allSubHostileDepth;
  api._allSubHostilePool[depth].length = 0;
}
function applyMark(api, target, team, seconds, subId) {
  if (!target?.alive || target.team === team || !(seconds > 0)) return false;
  target.s3 ||= {};
  target.s3.revealedUntil ||= {};
  const until = (api.G.time || 0) + subMarkSeconds(target, seconds, subId);
  target.s3.revealedUntil[team] = Math.max(target.s3.revealedUntil[team] || 0,until);
  return true;
}
function markSeconds(spec, owner, apOverride = null) {
  const raw = spec.markFrames || [300,450,600];
  const ap = Number.isFinite(apOverride)?apOverride:(owner.s3?.abilityPoints?.subPower||0);
  return gearCurve(ap,raw[0],raw[1],raw[2]) / 60;
}

function nativeMarkBirth(api,object){
  const record=nativeMarkObjects.get(object),nm=api.G.netm;
  if(!record)return null;
  if(nm!==record.nm||nm._disposed||nm.s!==record.session||nm.match!==record.match||api.G.projectiles!==record.system||
    nm.byNid?.get(object.owner.nid)!==object.owner||object.owner.owner!==record.owner||object.owner.net!==record.net||
    object.sourceLife!==record.life||nm.peers?.get(record.owner)!==record.peer||!nm.s?._members?.has(record.owner)){
    nativeMarkObjects.delete(object);return null;
  }
  return markBirthState(api,record.system,object.owner)?.entries.get(markBirthKey(object));
}
function consumeNativeMark(api,birth,target,event){
  const contact=birth.contacts.get(target),life=ownerLife(target);
  if(!contact||contact.life!==life||birth.targets.get(target)===life||!target.alive)return false;
  const age=Math.max(0,(api.G.time||0)-contact.at),elapsed=event?.markAgeFrames??contact.ageFrames;
  const frames=birth.frames-(birth.object.subId==='angleShooter'?Math.max(contact.ageFrames,elapsed):0);
  const remaining=Math.max(0,subMarkSeconds(target,frames/60,birth.object.subId)-age);
  if(!(remaining>0))return false;
  target.s3||={};target.s3.revealedUntil||={};
  target.s3.revealedUntil[birth.object.team]=Math.max(target.s3.revealedUntil[birth.object.team]||0,(api.G.time||0)+remaining);
  birth.targets.set(target,life);birth.pending.delete(target);return true;
}
function recordNativeMarkContact(api,object,target){
  const birth=nativeMarkBirth(api,object);if(!birth)return false;
  const life=ownerLife(target),old=birth.contacts.get(target);
  if(!old||old.life!==life)birth.contacts.set(target,{life,at:api.G.time||0,ageFrames:Math.max(0,Math.floor(object.age*60+1e-8))});
  const pending=birth.pending.get(target);
  if(pending?.targetLife===life||!target.remote)consumeNativeMark(api,birth,target,pending);
  return true;
}
function observeNativeMine(api,projectiles,mine,forced=false){
  const birth=nativeMarkBirth(api,mine);if(!birth||birth.nativeState.detonated)return false;
  if(!forced&&((api.G.time||0)<mine.activeAt||mine.phase!=='deployed'))return false;
  const targets=hostileActors(api,mine.owner);let triggered=forced;
  try{
    if(!triggered)for(const target of targets){
      const dx=target.pos.x-mine.pos.x,dy=target.pos.y+.7-mine.pos.y,dz=target.pos.z-mine.pos.z;
      if(dx*dx+dy*dy+dz*dz<=mine.spec.sensorRadius**2&&(!api.G.physics?.los||api.G.physics.los(mine.pos,target.pos))){triggered=true;break;}
    }
    if(!triggered)triggered=enemyInkNearMine(api,mine);if(!triggered)return false;
    // The bounded private birth owns this one native trigger even if visual
    // retirement and delayed mark rows arrive in a different order.
    birth.nativeState.detonated=true;
    const center=mine.pos.clone();center.y+=mine.spec.damageOffsetY||0;
    observeNativeDeviceArea(projectiles,mine,center,mine.spec.radius||mine.spec.damageOuter,
      d=>damageAt(d,mine.spec),'Bomb_Trap','mine-trigger',Math.max(0,(api.G.time||0)-birth.receivedAt));
    for(const target of targets){const dx=target.pos.x-mine.pos.x,dy=target.pos.y+.7-mine.pos.y-(mine.spec.markOffsetY||0),dz=target.pos.z-mine.pos.z;
      if(dx*dx+dy*dy+dz*dz<=mine.spec.markRadius**2)recordNativeMarkContact(api,mine,target);}
  }finally{releaseHostileActors(api);}
  return triggered;
}
function markAngleTarget(api,object,target){
  if(object.s3Prediction)return;
  const life=ownerLife(target);
  if(object.ghost){recordNativeMarkContact(api,object,target);return;}
  if(object.seenMarks.get(target)===life)return;
  const frames=Math.round(markSeconds(object.spec,object.owner,object.subPowerAP)*60);
  const markAgeFrames=Math.max(0,Math.floor(object.age*60+1e-8));
  const remaining=Math.max(0,frames-markAgeFrames)/60;
  if(!(remaining>0))return;
  object.seenMarks.set(target,life);
  applyMark(api,target,object.team,remaining,object.subId);
  if(Number.isInteger(target.nid))api.emit?.('all:sub',{v:1,phase:'mark',subId:object.subId,seq:object.seq,
    life:ownerLife(object.owner),sourceLife:object.sourceLife,eventSeq:nextSeq(object.owner),
    targetId:target.nid,targetLife:life,frames,markAgeFrames,sourceTeam:object.team,actor:object.owner});
}
function appendAngleLine(api,projectiles,object,start,end){
  if(object.s3Prediction)return;
  if(!object.lineSegments||object.lineSegments.length>=object.spec.flightFrames||start.distanceToSquared(end)<1e-10)return;
  object.lineSegments.push([start.clone(),end.clone()]);
  object._angleBounds=null;
  const scene=sceneFor(api,projectiles),THREE=api.THREE;
  if(!scene?.add||!THREE.LineSegments)return;
  if(!object.lineMesh){
    object.lineMesh=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({
      color:object.owner?.color||api.G.teamColors?.[object.team]||0xffcc33,transparent:true,opacity:.85}));
    object.lineMesh.geometry.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(object.spec.flightFrames*6),3));
    object.lineMesh.frustumCulled=false;
    object._lineVisualBounds = new THREE.Box3();
    object.lineMesh.geometry.boundingSphere = new THREE.Sphere();
    scene.add(object.lineMesh);
  }
  const positions=object.lineMesh.geometry.getAttribute('position'),i=(object.lineSegments.length-1)*2;
  positions.setXYZ(i,start.x,start.y,start.z);positions.setXYZ(i+1,end.x,end.y,end.z);
  // Several fixed ticks may precede one draw; retain every unconsumed range.
  positions.addUpdateRange(i*3,6);positions.needsUpdate=true;
  object.lineMesh.geometry.setDrawRange(0,object.lineSegments.length*2);
  // Bounds follow the stored Float32 endpoints, not the unused capacity/origin.
  // Invalid coordinates keep drawing; this never gates marking or lifetime.
  const bounds = object._lineVisualBounds, mesh = object.lineMesh;
  if (!object._lineVisualInvalid) {
    for (let j = i; j <= i + 1; j++) {
      const x=positions.getX(j), y=positions.getY(j), z=positions.getZ(j);
      if (!Number.isFinite(x+y+z)) { object._lineVisualInvalid=true; break; }
      bounds.min.x=Math.min(bounds.min.x,x);bounds.max.x=Math.max(bounds.max.x,x);
      bounds.min.y=Math.min(bounds.min.y,y);bounds.max.y=Math.max(bounds.max.y,y);
      bounds.min.z=Math.min(bounds.min.z,z);bounds.max.z=Math.max(bounds.max.z,z);
    }
  }
  mesh.frustumCulled=!object._lineVisualInvalid;
  if (mesh.frustumCulled) {
    bounds.getBoundingSphere(mesh.geometry.boundingSphere);
    mesh.geometry.boundingSphere.radius += 1e-6*(1+mesh.geometry.boundingSphere.radius+mesh.geometry.boundingSphere.center.length());
  }
}
function finishAngleFlight(api,object){
  object.phase='line';object.vel.set(0,0,0);
  object.lineEndsAtAge=object.age+frameSeconds(object.spec.tailFrames);
  if(object.s3Prediction)finishThrowPrediction(object.s3Prediction,object.pos,object.s3Prediction.time,
    object.s3Prediction.firstImpact?.kind==='actor'?'contact':'range-end');
  if(object.mesh)object.mesh.visible=false;
}
function updateAngleLine(api,projectiles,object,dt){
  object.age+=dt;
  if(!object.ghost||nativeMarkBirth(api,object)){
    const hostiles=hostileActors(api,object.owner);
    let bounds=null,scratch=null,lease=null;
    const reach=api.PLAYER.radius+object.spec.collisionRadius+1e-9;
    try{
      for(const target of hostiles){
        if(object.seenMarks.get(target)===ownerLife(target))continue;
        if(!bounds){
          bounds=object._angleBounds;
          if(!bounds){
            let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity,minY=Infinity,maxY=-Infinity;
            for(const [start,end] of object.lineSegments||[]){minX=Math.min(minX,start.x,end.x);maxX=Math.max(maxX,start.x,end.x);minZ=Math.min(minZ,start.z,end.z);maxZ=Math.max(maxZ,start.z,end.z);minY=Math.min(minY,start.y,end.y);maxY=Math.max(maxY,start.y,end.y);}
            bounds=object._angleBounds={minX,maxX,minZ,maxZ,minY,maxY};
          }
        }
        if(target.pos.x<bounds.minX-reach||target.pos.x>bounds.maxX+reach||target.pos.z<bounds.minZ-reach||target.pos.z>bounds.maxZ+reach)continue;
        const baseY=target.pos.y+(target.smoothY||0),heightY=target.form==='squid'?api.PLAYER.squidHeight:api.PLAYER.height;
        const axisLo=baseY+api.PLAYER.radius,axisHi=baseY+Math.max(api.PLAYER.radius,heightY-api.PLAYER.radius);
        const yPad=32*Number.EPSILON*Math.max(1,Math.abs(axisLo),Math.abs(axisHi),Math.abs(bounds.minY),Math.abs(bounds.maxY),Math.abs(reach));
        if(Number.isFinite(yPad)&&reach>=0&&(axisLo>bounds.maxY+reach+yPad||axisHi<bounds.minY-reach-yPad))continue;
        if(!scratch){
          lease=object._angleQueries ||= {depth:0,frames:[]};const depth=lease.depth++;
          scratch=lease.frames[depth] ||= {base:new api.THREE.Vector3(),result:{t:0,dist:Infinity}};
          scratch.result.t=0;scratch.result.dist=Infinity;
        }
        const {base,result}=scratch;
        base.copy(target.pos);base.y+=target.smoothY||0;
        const height=target.form==='squid'?api.PLAYER.squidHeight:api.PLAYER.height;
        for(const [start,end] of object.lineSegments||[]){
          api.Physics.segmentCapsuleDist(start,end,base,api.PLAYER.radius,height,result);
          if(result.dist<=api.PLAYER.radius+object.spec.collisionRadius){markAngleTarget(api,object,target);break;}
        }
      }
    }finally{if(lease)lease.depth--;releaseHostileActors(api);}
  }
  if(object.age+1e-10>=object.lineEndsAtAge)removeObject(api,projectiles,object);
}

function detonateInkMine(api,projectiles,mine){
  if(!mine||mine.dead||mine.subId!=='inkMine'||mine.ghost)return false;
  syncObjectAttachment(api,mine);
  const baseDuration=markSeconds({markFrames:mine.spec.markFrames},mine.owner,mine.subPowerAP);
  { const __iwHostiles = hostileActors(api,mine.owner);
    try {
      for (const target of __iwHostiles) {
    const dx=target.pos.x-mine.pos.x,dy=target.pos.y+.7-mine.pos.y-(mine.spec.markOffsetY||0),dz=target.pos.z-mine.pos.z;
    // The marking volume passes through walls; the separate damage blast below
    // still performs its normal obstruction test (S3 mix Wiki, Ink Mine).
    if(dx*dx+dy*dy+dz*dz>mine.spec.markRadius**2)continue;
    applyMark(api,target,mine.team,baseDuration,mine.subId);
    if(Number.isInteger(target.nid))api.emit?.('all:sub',{v:1,phase:'mark',subId:mine.subId,seq:mine.seq,life:ownerLife(mine.owner),sourceLife:mine.sourceLife,eventSeq:nextSeq(mine.owner),
      targetId:target.nid,targetLife:ownerLife(target),frames:Math.round(baseDuration*60),sourceTeam:mine.team,actor:mine.owner});
  }
    } finally { releaseHostileActors(api); }
  }
  blast(api,mine,mine.pos);
  removeObject(api,projectiles,mine);
  return true;
}

function damageCustomObject(api,source,target,point,damage,cause=null,attackSource=null){
  const sourceOwner=source?.owner&&typeof source.owner==='object'?source.owner:source;
  const sourceTeam=source?.team??sourceOwner?.team;
  if(!(damage>0)||target===source||target.dead||target.team===sourceTeam||source?.remote||sourceOwner?.remote)return 0;
  const amount=damage*objectDamageScale(source,target.subId,cause);
  if(!(amount>0))return 0;
  if(target.ghost){if(!source.ghost)emitObjectHit(api,target,source,point,damage,cause,attackSource);return 0;}
  if(target.owner?.remote){emitObjectHit(api,target,source,point,damage,cause,attackSource);return 0;}
  target.hp-=amount;
  if(target.hp<=0)removeObject(api,api.G.projectiles,target);
  return amount;
}

// Ranked Rainmaker uses the same raw damage / authored cause / owning-client
// boundary as native sub and special attacks. The owner applies source rates
// and Object Shredder once; remote presentation never spends local HP.
export function applySubObjectHit(api, projectiles, object, projectile, point, damage, cause=null) {
  return damageCustomObject(api, projectile, object, point, damage, cause);
}

function isSubObjectBlastTarget(target){
  const deployed=target.phase==='deployed',id=deployed?target.subId:null;
  return deployed&&(id==='splashWall'||id==='sprinkler'||id==='beakon') ||
    targetableTorpedo(target);
}
function subObjectBlastPoint(api,target,origin){
  if(target.subId!=='splashWall')return target.pos.clone().add(new api.THREE.Vector3(0,.7,0));
  const yaw=target.yaw||0,rx=Math.cos(yaw),rz=-Math.sin(yaw);
  const side=clamp((origin.x-target.pos.x)*rx+(origin.z-target.pos.z)*rz,-target.spec.wallWidth/2,target.spec.wallWidth/2);
  const y=clamp(origin.y,target.pos.y,target.pos.y+target.spec.wallHeight);
  return new api.THREE.Vector3(target.pos.x+rx*side,y,target.pos.z+rz*side);
}

function damageSubObjectsInRadius(api,projectiles,source,center,radius,damageAt,cause=null,includeSpecials=true,options={}){
  const active=entityList(projectiles);
  if(active.length){
    const leases=projectiles._s3SubSnapshots ||= {depth:0,frames:[]},depth=leases.depth++;
    const snap=leases.frames[depth] ||= [];snap.length=active.length;
    try{
      for(let i=0;i<active.length;i++)snap[i]=active[i];
      for(let i=0;i<snap.length;i++){
        const target=snap[i];
        if(!target||target.dead)continue;
        syncObjectAttachment(api,target);
        const sourceTeam=source?.team??source?.owner?.team;
        if(target===source||target.dead||!isSubObjectBlastTarget(target)||target.team===sourceTeam)continue;
        // A conservative axis bound avoids allocating points for distant devices.
        // Keep shape callbacks and malformed radii on their original path.
        if(!options.shapeContact && target.subId!=='splashWall' && Number.isFinite(radius) && radius>=0){
          const reach=radius+Math.max(1e-9,Math.abs(radius)*1e-12);
          if(Math.abs(target.pos.x-center.x)>reach || Math.abs(target.pos.y+.7-center.y)>reach || Math.abs(target.pos.z-center.z)>reach)continue;
        }
        const point=subObjectBlastPoint(api,target,center),distance=point.distanceTo(center);
        if(options.shapeContact?!options.shapeContact(target,point):distance>radius)continue;
        const distanceMethod=api.THREE.Vector3.prototype.distanceTo;
        const reusable=!options.shapeContact&&point.distanceTo===distanceMethod;
        let px,py,pz,cx,cy,cz;
        if(reusable){px=point.x;py=point.y;pz=point.z;cx=center.x;cy=center.y;cz=center.z;}
        if(!options.pierceLOS&&api.G.physics?.los&&!api.G.physics.los(center,point))continue;
        const same=reusable&&point.distanceTo===distanceMethod&&Object.is(px,point.x)&&Object.is(py,point.y)&&Object.is(pz,point.z)&&
          Object.is(cx,center.x)&&Object.is(cy,center.y)&&Object.is(cz,center.z);
        damageCustomObject(api,source,target,point,damageAt(same?distance:point.distanceTo(center),target,point),cause,options.attackSource);
      }
    }finally{snap.length=0;leases.depth--;}
  }
  projectiles.nativeSprinklerAoE?.(source,center,radius,damageAt,cause,options);
  if(includeSpecials)projectiles.s3DamageSpecialObjects?.(source,center,radius,damageAt,cause);
}

function nativeBombDamageAt(bomb,api,distance){
  const r=bomb?.s3Resolved;
  let inner=r?.damageInnerDistance,outer=r?.damageOuterDistance,max=r?.damageMax,min=r?.damageMin;
  if(!Number.isFinite(inner)||!Number.isFinite(outer)||!Number.isFinite(max)||!Number.isFinite(min)){
    const bands=api.SUB?.bomb?.damageBands||[];
    [[inner,max],[outer,min]]=bands;
  }
  if(!Number.isFinite(outer)||distance>outer)return 0;
  return distance<=(inner||0)?(max||0):(min||0);
}
function damageNativeBombObjects(api,projectiles,bomb){
  if(!bomb||bomb.ghost||bomb.owner?.remote||!bomb.pos)return;
  const id=bomb.s3Sub?.id||bomb.s3Resolved?.spec?.id||'bomb';
  // Curling's rolling contact is Bomb_CurlingBullet; its final explosion uses
  // the Bomb source row, just like other bomb blast phases.
  const cause=id==='suction'?'Bomb_Suction':'Bomb';
  const damageAt=d=>nativeBombDamageAt(bomb,api,d);
  const r=bomb.s3Resolved?.radius||api.SUB?.bomb?.radius||8;
  damageSubObjectsInRadius(api,projectiles,bomb,bomb.pos,r,damageAt,cause);
}

function enemyInkNearMine(api,mine){
  const sample=api.G.paint?.regionStats;
  if(typeof sample!=='function')return false;
  const stats=api._allSubInkMineStats||={own:0,enemy:0,empty:0,n:0};
  const found=sample.call(api.G.paint,mine.pos.x,mine.pos.y-.1,mine.pos.z,mine.spec.inkTriggerRadius,mine.team,stats)||stats;
  return Number.isFinite(found.enemy)&&found.enemy>0;
}

function blast(api, object, pos, burstIndex = 0) {
  const sourceSpec = object.subId === 'fizzy' ? object.spec.bursts[Math.min(2,burstIndex)] :
    object.subId === 'torpedo' ? {
      ...object.spec,
      damageMax: object.chasedTarget ? object.spec.chaseBlast.nearDamage : object.spec.throwBlast.nearDamage,
      damageMin: object.chasedTarget ? object.spec.chaseBlast.farDamage : object.spec.throwBlast.farDamage,
      damageInner: object.chasedTarget ? object.spec.chaseBlast.nearRadius : object.spec.throwBlast.nearRadius,
      damageOuter: object.chasedTarget ? object.spec.chaseBlast.farRadius : object.spec.throwBlast.farRadius,
      paintRadius: object.chasedTarget ? object.spec.chaseBlast.paintRadius : object.spec.throwBlast.paintRadius,
      splashRadius: object.chasedTarget ? object.spec.splashRadius : 0,
      splashPaintRadius: object.chasedTarget ? object.spec.splashPaintRadius : 0,
      splashDamage: object.chasedTarget ? object.spec.splashDamage : 0,
    } : object.spec;
  if (object.s3Prediction) {
    const result = object.s3Prediction;
    result.explosions.push({ point: pos.clone(), time: result.time, index: burstIndex,
      radius: sourceSpec.radius || sourceSpec.damageOuter || 0 });
    result.radius = sourceSpec.radius || sourceSpec.damageOuter || 0;
    appendThrowPredictionPoint(result, pos);
    if (object.subId !== 'fizzy' || object.pops <= 0)
      finishThrowPrediction(result, pos, result.time, 'explosion');
    return;
  }
  // Burst Bomb's Wiki-measured 25 direct hit is followed one frame later by
  // the ordinary 35/25 blast bands. Preserve both separately-timed events.
  const spec = object.subId === 'burst' ? { ...sourceSpec, directDamage: undefined } : sourceSpec;
  const damagePos=spec.damageOffsetY?pos.clone().add(new api.THREE.Vector3(0,spec.damageOffsetY,0)):pos;
  probeArea(object,damagePos,spec.radius||spec.damageOuter||0,d=>damageAt(d,spec),
    object.subId==='torpedo'?'Bomb_TorpedoBullet':object.subId==='inkMine'?'Bomb_Trap':null,`burst:${burstIndex}`);
  if (!object.ghost) {
    if (Number.isFinite(spec.paintRadius)) {
      const center = pos.clone();
      center.y+=spec.paintOffsetY||0;
      if (object.subId === 'splashWall') center.y += .3;
      let proof=object.s3PaintBirth?[...object.s3PaintBirth,burstIndex]:null;
      if(object.subId==='inkMine'&&object.s3SurfaceAttachment){
        const support=mineTowerPaintReference(api.G.netm,object.pos);
        // Moving paint needs a bounded host-accepted pose. Never downgrade a
        // Tower core to the static birth envelope when that proof is absent.
        proof=proof&&support&&object.s3TowerPaintBirthRef?[...proof,support.supportRevision]:null;
      }
      const area = surfacePaint(api,object.owner,object.team,center,spec.paintRadius,object.seed ^ ((burstIndex+1)*0x9e3779b9),proof);
      if (spec.crossPaintRadius > 0) {
        for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
          const p=center.clone();p.x+=dx*spec.crossPaintRadius;p.z+=dz*spec.crossPaintRadius;
          surfacePaint(api,object.owner,object.team,p,.55,object.seed ^ Math.floor((dx+2)*1000+(dz+2)*10));
        }
      }
      void area;
    }
    const outer = spec.radius || spec.damageOuter || 0;
    if (outer > 0) {
      const targetPoint = api._allSubTargetPoint ||= new api.THREE.Vector3();
      { const __iwHostiles = hostileActors(api,object.owner);
        try {
          for (const target of __iwHostiles) {
        targetPoint.copy(target.pos); targetPoint.y += target.form === 'squid' ? .45 : .7;
        const d = targetPoint.distanceTo(damagePos);
        if (d > outer || api.G.physics?.los && !api.G.physics.los(damagePos,targetPoint)) continue;
        const shelter=api.G.projectiles?.kitBarrierCandidate?.(object,damagePos,targetPoint);
        if(shelter?.object?.subId==='splashWall'&&shelter.distance<damagePos.distanceTo(targetPoint)-1e-6)continue;
        const amount = damageAt(d,spec);
        if (amount > 0) api.G.projectiles?.applyHit?.(object.owner,target,amount,object.subId);
      }
        } finally { releaseHostileActors(api); }
      }
      const mainCause=object.subId==='torpedo'?'Bomb_TorpedoBullet':object.subId==='inkMine'?'Bomb_Trap':null;
      damageSubObjectsInRadius(api,api.G.projectiles,object,damagePos,outer,d=>damageAt(d,spec),mainCause);
    }
  }
  if (!object.ghost) api.G.fx?.explosion?.(damagePos,api.G.teamColors?.[object.team],spec.radius || spec.damageOuter || 2);
  if (!object.ghost) {
    emitEvent(api,object,'burst',{ burstIndex, x:damagePos.x,y:damagePos.y,z:damagePos.z });
    api.emit?.('weapon:impact',{ pos:damagePos.clone(),normal:new api.THREE.Vector3(0,1,0),team:object.team,kind:'sub',radius:spec.radius||spec.damageOuter||1,subId:object.subId });
  }
  if(object.subId==='torpedo'&&object.chasedTarget)spawnTorpedoSplashes(api,api.G.projectiles,object,pos);
  if(object.subId==='fizzy')spawnFizzySplashes(api,api.G.projectiles,object,pos,burstIndex);
}

// One parent's eight droplets share a per-target budget (Wiki: up to three
// droplet hits, 60+3x12=96). Owned by the parent object so replay/ghost lanes
// and the local lane cannot exceed the same documented cap.
function takeTorpedoSplashHit(drop,target){
  const source=drop.source,cap=source?.spec?.splashMaxHitsPerTarget;
  if(!source||!Number.isFinite(cap))return true;
  const hits=source._s3SplashHits ||= new WeakMap(),n=hits.get(target)||0;
  if(n>=cap)return false;
  hits.set(target,n+1);return true;
}
function burstTorpedoSplash(api,drop,pos){
  const spec=drop.source.spec;
  const probe=subDeviceProbes.get(drop.source);
  if(probe){
    if(drop.kind==='chase'){
      for(const target of [...probe.system._s3SubObjects||[],...probe.system._s3AllSpecialObjects||[],...(probe.system.nativeSprinklerDeviceTargets?.()||[])]){
        const amount=deviceAreaAmount(probe.system,drop,target,pos,spec.splashRadius,()=>spec.splashDamage);
        if(amount>0)probe.contacts.push({target,damage:amount,cause:'Bomb_TorpedoSplashBurst',projectile:drop,
          contactKey:`drop:${drop.kind}:${drop.stage}:${drop.index}`,age:probe.age});
      }
    }
    return;
  }
  if(drop.kind==='fizzy'){
    if(!drop.ghost&&localOwner(drop.owner))surfacePaint(api,drop.owner,drop.team,pos,drop.paintRadius,drop.seed);
    return;
  }
  if(drop.kind==='find'){
    if(!drop.ghost&&localOwner(drop.owner))surfacePaint(api,drop.owner,drop.team,pos,spec.findSplashAround.paintRadius,drop.seed);
    return;
  }
  if(drop.ghost){
    const point=new api.THREE.Vector3();
    for(const target of api.G.actors||[]){
      if(target.team===drop.team||target.remote||!target.alive)continue;
      point.copy(target.pos);point.y+=target.form==='squid'?.45:.7;
      if(point.distanceTo(pos)>spec.splashRadius||api.G.physics?.los&&!api.G.physics.los(pos,point))continue;
      const shelter=api.G.projectiles?.kitBarrierCandidate?.(drop,pos,point);
      if(shelter?.object?.subId==='splashWall'&&shelter.distance<pos.distanceTo(point)-1e-6)continue;
      if(!takeTorpedoSplashHit(drop,target))continue;
      observeLimitedContact(api.G.projectiles,drop,target,spec.splashDamage);
    }
  }
  if(!drop.ghost&&localOwner(drop.owner)){
    surfacePaint(api,drop.owner,drop.team,pos,spec.splashPaintRadius,drop.seed);
    const hostiles=hostileActors(api,drop.owner),point=new api.THREE.Vector3();
    try{
      for(const target of hostiles){
        point.copy(target.pos);point.y+=target.form==='squid'?.45:.7;
        if(point.distanceTo(pos)>spec.splashRadius||api.G.physics?.los&&!api.G.physics.los(pos,point))continue;
        const shelter=api.G.projectiles?.kitBarrierCandidate?.(drop,pos,point);
        if(shelter?.object?.subId==='splashWall'&&shelter.distance<pos.distanceTo(point)-1e-6)continue;
        if(!takeTorpedoSplashHit(drop,target))continue;
        api.G.projectiles?.applyHit?.(drop.owner,target,spec.splashDamage,'torpedo-splash');
      }
    }finally{releaseHostileActors(api);}
    damageSubObjectsInRadius(api,api.G.projectiles,drop,pos,spec.splashRadius,()=>spec.splashDamage,'Bomb_TorpedoSplashBurst');
  }
  api.G.fx?.explosion?.(pos,api.G.teamColors?.[drop.team],spec.splashRadius);
}

function closestActor(api, object, maxDistance, lineOfSight = true) {
  let best = null, bestD = maxDistance;
  { const __iwHostiles = hostileActors(api,object.owner);
    try {
      for (const target of __iwHostiles) {
    const dx=target.pos.x-object.pos.x,dy=target.pos.y+.7-object.pos.y,dz=target.pos.z-object.pos.z,d=Math.hypot(dx,dy,dz);
    if (d < bestD && (!lineOfSight || !api.G.physics?.los || api.G.physics.los(object.pos,target.pos))) { best=target;bestD=d; }
  }
    } finally { releaseHostileActors(api); }
  }
  return best ? { actor:best, distance:bestD } : null;
}
function findTorpedoTarget(api,object){
  let best=null,distance=Infinity;
  const spec=object.spec,hostiles=hostileActors(api,object.owner);
  try{
    for(const target of hostiles){
      const dx=target.pos.x-object.pos.x,dz=target.pos.z-object.pos.z;
      const dy=target.pos.y+.7-object.pos.y,horizontal=dx*dx+dz*dz;
      if(horizontal>spec.chaseRadius**2||dy>spec.findHeightAbove||dy< -spec.findHeightBelow)continue;
      const d=horizontal+dy*dy;
      if(d>=distance||api.G.physics?.los&&!api.G.physics.los(object.pos,target.pos))continue;
      best=target;distance=d;
    }
  }finally{releaseHostileActors(api);}
  return best;
}
function captureTorpedo(api,object,target){
  object.torpedoTarget=target;object.torpedoTargetLife=ownerLife(target);
  object.torpedoAim=target.pos.clone();object.torpedoAim.y+=.7;
  object.phase='torpedoRotate';object.chasedTarget=true;object.torpedoStageAge=0;
  object.vel.set(0,0,0);
  if(object.s3Prediction){
    object.s3Prediction.targetDependent=true;
    finishThrowPrediction(object.s3Prediction,object.pos,object.s3Prediction.time,'target-dependent',false);
    return;
  }
  emitEvent(api,object,'torpedoLock');
  spawnTorpedoSplashes(api,api.G.projectiles,object,object.pos,'find');
}
function updateTorpedoTransform(api,object,dt){
  object.age+=dt;object.prev.copy(object.pos);
  if(object.ghost&&!subDeviceProbes.has(object)&&receiverTorpedoObservationState(api,api.G.projectiles,object)!=='active')return;
  const target=object.torpedoTarget;
  if(target?.alive&&ownerLife(target)===object.torpedoTargetLife){
    object.torpedoAim.copy(target.pos);object.torpedoAim.y+=.7;
  }
  object.torpedoStageAge+=dt;
  if(object.phase==='torpedoRotate'){
    if(object.torpedoStageAge+1e-10>=frameSeconds(object.spec.rotationFrames)){
      object.phase='torpedoWait';object.torpedoStageAge=0;
    }
    return;
  }
  if(object.torpedoStageAge+1e-10<frameSeconds(object.spec.chaseStartFrames))return;
  // The lock is sampled until launch. Afterwards retail flies straight; it
  // does not continuously turn after a moving or respawned target.
  object.vel.copy(object.torpedoAim).sub(object.pos);
  if(object.vel.lengthSq()<1e-10)object.vel.set(Math.sin(object.yaw),0,Math.cos(object.yaw));
  object.vel.normalize().multiplyScalar(object.spec.chaseSpeed);
  object.phase='chase';object.chaseAge=0;
  emitEvent(api,object,'torpedoLaunch');
}
function targetableTorpedo(object){
  return object.subId==='torpedo'&&object.chasedTarget&&['flight','chase','torpedoRotate','torpedoWait'].includes(object.phase);
}
function reboundTorpedo(object,normal){
  const vn=object.vel.dot(normal);
  if(vn>=0)return;
  const outward=Math.min(-vn,object.vel.length()*object.spec.verticalWallReboundMaxRate);
  object.vel.addScaledVector(normal,outward-vn);
}
function steerAutobomb(object,target,dt,air=false){
  const m=object.spec.chaseMovement,dx=target.pos.x-object.pos.x,dz=target.pos.z-object.pos.z;
  const desired=Math.atan2(dx,dz),current=Math.atan2(object.vel.x,object.vel.z);
  let d=desired-current;while(d>Math.PI)d-=Math.PI*2;while(d< -Math.PI)d+=Math.PI*2;
  const maxTurn=m.yawDegreesPerFrame*Math.PI/180*60*dt,angle=current+clamp(d,-maxTurn,maxTurn);
  const speedNow=Math.hypot(object.vel.x,object.vel.z),max=air?m.airMaxSpeedXZ:m.groundMaxSpeed,accel=air?m.airAcceleration:m.groundAcceleration;
  const speed=clamp(speedNow+accel*dt,0,max);
  object.vel.x=Math.sin(angle)*speed;object.vel.z=Math.cos(angle)*speed;object.yaw=angle;
  if(air)object.vel.y=clamp(object.vel.y,-m.airMaxSpeedY,m.airMaxSpeedY);else object.vel.y=0;
}
function armAutobombBurst(object,frames){
  object.phase='burstWait';
  object.fuse=frameSeconds(frames);
  object.vel.set(0,0,0);
}
function applyFlightPositionAirResist(object,dt){
  const resist=object.spec.flyPositionAirResist;
  if(!(resist>0))return;
  // The extracted AirResist values are per-frame velocity retention losses.
  // The sub-object integrator runs at 60 Hz, and exponentiating preserves the
  // same retention if its outer caller advances at another frame rate.
  object.vel.multiplyScalar(dt===STEP?1-resist:Math.pow(1-resist,dt*60));
}
function advanceInitialSubFlight(object,dt){
  object.vel.y-=object.spec.gravity*dt;
  applyFlightPositionAirResist(object,dt);
}


function contactActor(api, object, start, end, size = .25) {
  const length = start.distanceTo(end);
  if (!Number.isFinite(length)) return null;
  const base = api._allSubBase ||= new api.THREE.Vector3();
  let best=null;
  { const __iwHostiles = hostileActors(api,object.owner);
    try {
      for (const target of __iwHostiles) {
    const height=target.form==='squid'?api.PLAYER.squidHeight:api.PLAYER.height;
    base.copy(target.pos);base.y+=target.smoothY||0;
    const t=segmentCapsuleEntry(start,end,base,api.PLAYER.radius,height,api.PLAYER.radius+size);
    if(Number.isFinite(t) && (!best||t*length<best.distance)) best={actor:target,distance:t*length,t};
  }
    } finally { releaseHostileActors(api); }
  }
  return best;
}
function subDeviceImpactBurst(p,target,point){
 const id=p.s3Sub?.id||p.subId;
 if(target?.subId!=='splashWall'||!['burst','autobomb','fizzy','torpedo'].includes(id))return null;
 const center=point.clone();if(p.vel?.lengthSq()>0)center.addScaledVector(p.vel.clone().normalize(),-.001);
 return center;
}
function customObjectCandidate(api, projectiles, p, start, end) {
  const active=projectiles._s3SubObjects;
  if(!active?.length)return null;
  const length=start.distanceTo(end);
  if (!(length > 1e-8) || !finite3(start)||!finite3(end)) return null;
  let bestObject=null,bestT=0,bestDistance=0,bx=0,by=0,bz=0,bnx=0,bny=0,bnz=0,bestSphere=false;
  for (const object of active) {
    syncObjectAttachment(api,object);
    if (object===p || object.dead || object.team===p.team) continue;
    const torpedoTarget=targetableTorpedo(object);
    const targetableDeployable=object.phase==='deployed'&&(object.subId==='splashWall'||object.subId==='sprinkler'||object.subId==='beakon');
    if(!torpedoTarget&&!targetableDeployable)continue;
    let t,x,y,z,nx,ny,nz,sphere=false;
    if (object.subId==='splashWall') {
      const nX=Math.sin(object.yaw||0), nZ=Math.cos(object.yaw||0), den=(end.x-start.x)*nX+(end.z-start.z)*nZ;
      if(Math.abs(den)<1e-9)continue;
      t=((object.pos.x-start.x)*nX+(object.pos.z-start.z)*nZ)/den;
      if(t<0||t>1)continue;
      x=start.x+(end.x-start.x)*t;y=start.y+(end.y-start.y)*t;z=start.z+(end.z-start.z)*t;
      const rX=nZ,rZ=-nX,side=Math.abs((x-object.pos.x)*rX+(z-object.pos.z)*rZ);
      if(side>ALL_SUB_SPECS.splashWall.wallWidth/2+(p.size||0)||y<object.pos.y-(p.size||0)||y>object.pos.y+ALL_SUB_SPECS.splashWall.wallHeight+(p.size||0))continue;
      nx=nX;ny=0;nz=nZ;
    } else {
      // A Beakon's position is its foot, while its dish and body extend above it.
      // Centering the collision sphere on the foot makes ordinary shots pass
      // through the visible upper half of the device.
      const vx=end.x-start.x, vy=end.y-start.y, vz=end.z-start.z, denom=vx*vx+vy*vy+vz*vz;
      const center=object.subId==='beakon'?(api._allSubBeakonCenter ||= new api.THREE.Vector3()).copy(object.pos).add(api._allSubBeakonOffset ||= new api.THREE.Vector3(0,.48,0)):object.pos;
      t=denom>1e-9?clamp(((center.x-start.x)*vx+(center.y-start.y)*vy+(center.z-start.z)*vz)/denom,0,1):0;
      x=start.x+vx*t;y=start.y+vy*t;z=start.z+vz*t;
      const radius=object.subId==='torpedo'?.3:object.subId==='inkMine'?.38:object.subId==='beakon'?.5:.42;
      nx=x-center.x;ny=y-center.y;nz=z-center.z;const lim=radius+(p.size||0);
      if(nx*nx+ny*ny+nz*nz>lim*lim)continue;
      sphere=true;
    }
    const distance=t*length;if(bestObject&&distance>=bestDistance)continue;
    bestObject=object;bestT=t;bestDistance=distance;bx=x;by=y;bz=z;bnx=nx;bny=ny;bnz=nz;bestSphere=sphere;
  }
  if(!bestObject)return null;
  const object=bestObject,normal=new api.THREE.Vector3(bnx,bny,bnz);
  if(bestSphere)normal.normalize();
  const hit={t:bestT,distance:bestDistance,point:new api.THREE.Vector3(bx,by,bz),normal};
  const candidate={...hit,object,visualOnly:!!p.ghost,settled:false};
  candidate.onHit=()=>{
      if(candidate.settled)return 0;candidate.settled=true;
      // The deployed object's owner is the authority for its HP. A ghost round
      // may spend HP on that owner's client; the local shooter's client sends a
      // bounded proposal when it sees a remote-owned deployable.
      const amount=Number.isFinite(p.damage)?clamp(p.damage,0,2200)*objectDamageScale(p,object.subId):0;
      if(amount<=0)return 0;
      const subId=p.s3Sub?.id||p.subId;
      if((p.kind==='bomb'||p.type==='bomb')&&p.s3InkVacBomb&&['bomb','suction','curling'].includes(subId)){
        if(!p.ghost)projectiles._explodeBomb?.(p.s3InkVacBomb);
        return 0;
      }
      const center=subDeviceImpactBurst(p,object,hit.point);
      if(center){
        blast(api,p,center);
        removeObject(api,projectiles,p);
        return 0;
      }
      if(p.ghost)return 0;
      if(object.ghost){if(!p.ghost)emitObjectHit(api,object,p,hit.point,p.damage);return 0;}
      if(localOwner(object.owner)){
        object.hp-=amount;
        if(object.hp<=0)removeObject(api,projectiles,object);
        return amount;
      }
      emitObjectHit(api,object,p,hit.point,p.damage);
      return 0;
    };
  return candidate;
}
function emitObjectHit(api, object, projectile, point, damage, cause=null,attackSource=null) {
  const shooter=projectile?.owner&&typeof projectile.owner==='object'?projectile.owner:projectile;
  if(!localOwner(shooter)||!Number.isInteger(object.owner?.nid)||!Number.isInteger(shooter?.nid))return;
  const event={v:1,phase:'objectHit',subId:projectile?.wid||projectile?.type||projectile?.s3Sub?.id||projectile?.s3AllSpecial||'projectile',
    seq:projectile?.s3SubSeq||0,eventSeq:nextSeq(shooter),targetOwnerId:object.owner.nid,
    life:ownerLife(shooter),targetLife:object.sourceLife,targetOwnerLife:ownerLife(object.owner),targetSeq:object.seq,targetSubId:object.subId,
    damage:clamp(damage,0,2200),cause:objectDamageRow(projectile,cause),objectShredder:objectShredderEquipped(shooter),x:point.x,y:point.y,z:point.z,actor:shooter};
  if(attackSource?.id==='superChump')Object.assign(event,{sourceSpecial:attackSource.id,sourceActivation:attackSource.activation,sourceObject:attackSource.serial,sourceIndex:attackSource.index,sourceSeed:attackSource.seed});
  Object.assign(event,rainmakerDeviceIdentity(projectile));
  api.emit?.('all:sub',event);
}
function objectHitKey(event) { return `${event.actor?.nid??event.actorId}:${event.life??ownerLife(event.actor)}:${event.eventSeq}`; }
const objectHitSeen = new Set();
const beaconResultSeen = new Set();
const statusEventSeen = new Set();
function beaconReservationKey(actor, life, reservationId) { return `${beakonActorKey(actor)}:${life}:${reservationId}`; }
function emitActorEvent(api, actor, phase, beacon, extra = {}) {
  if(!localOwner(actor)||!Number.isInteger(actor?.nid)||!beacon)return null;
  const event={v:1,phase,subId:'beakon',seq:beacon.seq,eventSeq:nextSeq(actor),life:ownerLife(actor),sourceLife:beacon.sourceLife,
    targetOwnerId:beacon.owner?.nid,targetLife:beacon.sourceLife,targetOwnerLife:replayOwnerLife(beacon.owner),targetSeq:beacon.seq,actor,
    jumpEpoch:actor.s3SubBeaconUse?.jumpEpoch,...extra};
  api.emit?.('all:sub',event);return event;
}
function syncBeaconUses(api, object) {
  emitEvent(api,object,'beakonUses',{usesLeft:object.usesLeft,removed:object.usesLeft<=0});
  if(object.usesLeft<=0)removeObject(api,api.G.projectiles,object,true);
}
function reserveBeacon(object, actor, reservationId) {
  if(!object||object.dead||object.subId!=='beakon'||object.phase!=='deployed'||object.usesLeft<=0)return false;
  object.reservations ||= new Map();
  const actorLife=replayOwnerLife(actor),key=beaconReservationKey(actor,actorLife,reservationId);
  if(object.reservations.has(key))return true;
  // S3 mix Wiki: uses are consumed on LANDING, so all teammates can select
  // the same live Beakon before the earlier arrivals exhaust it. A reservation
  // is an identity/cancellation record, not a prepaid capacity slot.
  for(const [oldKey,reservation] of object.reservations){
    if(reservation.actorKey!==beakonActorKey(actor))continue;
    if(reservation.actorLife===actorLife)return false;
    object.reservations.delete(oldKey);
  }
  const cost=actor.weapon?.sub==='beakon'?object.usesLeft:1;
  object.reservations.set(key,{actorKey:beakonActorKey(actor),actorId:actor.nid,actorLife,cost});
  return true;
}
function releaseBeaconReservation(object, actor, reservationId) {
  if(!object?.reservations)return false;
  return object.reservations.delete(beaconReservationKey(actor,replayOwnerLife(actor),reservationId));
}
function applyBeaconProposal(api,event) {
  const actor=event.actor||api.G.netm?.byNid?.get(event.actorId);
  const owner=api.G.netm?.byNid?.get(event.targetOwnerId);
  if(!actor?.remote||!owner||owner.remote||owner.nid!==event.targetOwnerId||replayOwnerLife(actor)!==event.life||
     actor.team!==owner.team||!Number.isSafeInteger(event.targetSeq)||
     !Number.isSafeInteger(event.reservationId)||event.reservationId<1||!['reserve','land','cancel'].includes(event.stage))return false;
  const object=entityList(api.G.projectiles).find(o=>!o.dead&&o.owner===owner&&o.seq===event.targetSeq&&o.sourceLife===event.targetLife&&o.subId==='beakon');
  if(!object||object.ghost||object.phase!=='deployed')return false;
  const proof=beakonUseProof(api.G.netm,actor,object,event);if(!proof)return false;
  const seenKey=`${owner.nid}:${event.targetLife}:${event.targetSeq}:${actor.nid}:${event.life}:${event.reservationId}:${event.stage}`;
  if(beaconResultSeen.has(seenKey))return true;
  if(event.stage==='reserve'){
    if(!reserveBeacon(object,actor,event.reservationId))return false;
  }else if(event.stage==='cancel')releaseBeaconReservation(object,actor,event.reservationId);
  else {
    if(!releaseBeaconReservation(object,actor,event.reservationId))return false;
    object.usesLeft=actor.weapon?.sub==='beakon'?0:Math.max(0,object.usesLeft-1);
    syncBeaconUses(api,object);
  }
  beaconResultSeen.add(seenKey);while(beaconResultSeen.size>MAX_REPLAY_EVENTS)beaconResultSeen.delete(beaconResultSeen.values().next().value);
  commitBeakonUseProof(proof);
  return true;
}
function replayBeaconUses(api,event,owner) {
  if(!owner?.remote||replayOwnerLife(owner)!==event.life||!Number.isInteger(event.usesLeft)||event.usesLeft<0||event.usesLeft>2)return false;
  const object=entityList(api.G.projectiles).find(o=>!o.dead&&o.ghost&&o.subId===event.subId&&o.owner===owner&&o.seq===event.seq&&o.sourceLife===(event.sourceLife??event.life)&&o.subId==='beakon');
  if(!object||!object.ghost)return false;
  object.usesLeft=event.usesLeft;
  if(event.removed===true||object.usesLeft===0)removeObject(api,api.G.projectiles,object,true);
  return true;
}
function useSubBeakon(api,actor,beacon,stage='land') {
  if(!actor||actor.remote||!localOwner(actor)||!['reserve','land','cancel'].includes(stage))return false;
  const pending=actor.s3SubBeaconUse;
  // A deployed Beakon can be destroyed while a super jump is in flight. Keep
  // enough identity in the reservation to release the remote owner's slot
  // even when the catalogue can no longer resolve the ghost object.
  if(!beacon&&stage==='cancel'&&pending){
    if(pending.reserved){
      const owner=pending.beaconOwner||api.G.netm?.byNid?.get(pending.beaconOwnerId);
      const descriptor={owner,seq:pending.beaconSeq,sourceLife:pending.beaconLife,subId:'beakon'};
      if(owner?.remote)emitActorEvent(api,actor,'beakonUseProposal',descriptor,{reservationId:pending.reservationId,stage});
      else {
        const object=entityList(api.G.projectiles).find(o=>!o.dead&&o.owner===owner&&o.seq===pending.beaconSeq&&o.sourceLife===pending.beaconLife&&o.subId==='beakon');
        if(object)releaseBeaconReservation(object,actor,pending.reservationId);
      }
    }
    delete actor.s3SubBeaconUse;return true;
  }
  if(!beacon||beacon.dead||beacon.subId!=='beakon'||beacon.phase!=='deployed'||beacon.team!==actor.team)return false;
  let use=pending;
  if(!use||use.beaconSeq!==beacon.seq||use.beaconLife!==beacon.sourceLife||use.beaconOwner!==beacon.owner){
    actor.s3BeakonUseSeq=((actor.s3BeakonUseSeq||0)+1)%1_000_000_000;if(!actor.s3BeakonUseSeq)actor.s3BeakonUseSeq=1;
    use={beaconOwner:beacon.owner,beaconOwnerId:beacon.owner?.nid,beaconLife:beacon.sourceLife,beaconSeq:beacon.seq,reservationId:actor.s3BeakonUseSeq,jumpEpoch:actor.superJumpState?.sjEpoch};
    actor.s3SubBeaconUse=use;
  }
  const remoteOwner=beacon.owner?.remote===true;
  if(stage==='reserve'){
    if(use.reserved)return true;
    const ok=remoteOwner?true:reserveBeacon(beacon,actor,use.reservationId);
    if(!ok)return false;
    use.reserved=true;
    if(remoteOwner)emitActorEvent(api,actor,'beakonUseProposal',beacon,{reservationId:use.reservationId,stage});
    return true;
  }
  if(stage==='cancel'){
    if(use.reserved){
      if(remoteOwner)emitActorEvent(api,actor,'beakonUseProposal',beacon,{reservationId:use.reservationId,stage});
      else releaseBeaconReservation(beacon,actor,use.reservationId);
    }
    delete actor.s3SubBeaconUse;return true;
  }
  if(!use.reserved){const ok=useSubBeakon(api,actor,beacon,'reserve');if(!ok)return false;}
  if(remoteOwner){emitActorEvent(api,actor,'beakonUseProposal',beacon,{reservationId:use.reservationId,stage});delete actor.s3SubBeaconUse;return true;}
  if(!releaseBeaconReservation(beacon,actor,use.reservationId))return false;
  beacon.usesLeft=actor.weapon?.sub==='beakon'?0:Math.max(0,beacon.usesLeft-1);
  delete actor.s3SubBeaconUse;syncBeaconUses(api,beacon);return true;
}
function applyRemoteObjectHit(api,event) {
  const shooter=event.actor||api.G.netm?.byNid?.get(event.actorId);
  const owner=api.G.netm?.byNid?.get(event.targetOwnerId);
  if(!shooter?.remote||!owner||owner.remote||owner.nid!==event.targetOwnerId||
     replayOwnerLife(shooter)!==event.life||shooter.team===owner.team||!finite3({x:event.x,y:event.y,z:event.z})||
     !Number.isFinite(event.damage)||event.damage<=0||event.damage>2200||!Number.isSafeInteger(event.targetSeq)||!Number.isSafeInteger(event.targetLife))return false;
  const key=objectHitKey(event);if(objectHitSeen.has(key))return false;
  const object=entityList(api.G.projectiles).find(o=>!o.dead&&o.owner===owner&&o.seq===event.targetSeq&&o.sourceLife===event.targetLife&&o.subId===event.targetSubId&&o.phase==='deployed');
  const target=object||entityList(api.G.projectiles).find(o=>!o.dead&&o.owner===owner&&o.seq===event.targetSeq&&o.sourceLife===event.targetLife&&targetableTorpedo(o));
  if(!target||target.ghost)return false;
  const reach=target.subId==='splashWall'?ALL_SUB_SPECS.splashWall.wallWidth/2+1:target.subId==='torpedo'?1:1.5;
  const hitPos=target.pos, hitX=event.x, hitY=event.y, hitZ=event.z;
  // Match Vector3 constructor defaults, subtraction order and distanceTo square root.
  const dx=hitPos.x-(hitX===undefined?0:hitX), dy=hitPos.y-(hitY===undefined?0:hitY), dz=hitPos.z-(hitZ===undefined?0:hitZ);
  if(Math.sqrt(dx*dx+dy*dy+dz*dz)>reach)return false;
  const admitted=admitDeviceHit(api.G.netm,shooter,target,event.damage,event.cause,event);
  if(!admitted){deferNativeDeviceHit(api.G.netm,shooter,event,()=>applyRemoteObjectHit(api,event));return false;}
  // An invalid target, a premature birth or a geometric miss must not poison
  // this attacker's replay window. Reserve only accepted hits, immediately
  // before HP callbacks so synchronous replay cannot apply them twice.
  objectHitSeen.add(key);
  while(objectHitSeen.size>MAX_REPLAY_EVENTS)objectHitSeen.delete(objectHitSeen.values().next().value);
  target.hp-=admitted.damage*objectDamageScale(shooter,target.subId,admitted.cause);
  if(target.hp<=0)removeObject(api,api.G.projectiles,target);
  return true;
}

function refreshToxicLease(api, cloud, target, until = (api.G.time||0)+2*STEP, speedScale, jumpScale) {
  if(!target?.alive||target.remote||target.team===cloud.team)return;
  if(speedScale===undefined){const scale=subEffectScale(target,'mist');speedScale=1-(1-cloud.spec.slowScale)*scale;jumpScale=1-(1-cloud.spec.jumpScale)*scale;}
  target.s3 ||= {};
  target.s3.toxicMistSlowUntil=Math.max(target.s3.toxicMistSlowUntil||0,until);
  target.s3.toxicMistScale=Math.min(target.s3.toxicMistScale??1,speedScale);
  target.s3.toxicMistJumpScale=Math.min(target.s3.toxicMistJumpScale??1,jumpScale);
}
function armToxicStatus(api, cloud, target, emit = true) {
  if(!target?.alive||target.team===cloud.team)return;
  const now=api.G.time||0, spec=cloud.spec, effectScale=subEffectScale(target,'mist');
  const speedScale=1-(1-spec.slowScale)*effectScale;
  const jumpScale=1-(1-spec.jumpScale)*effectScale;
  cloud.toxicProgress ||= new WeakMap();
  let progress=cloud.toxicProgress.get(target);
  if(!progress){progress={level:0,count:0,elapsed:0,nextAt:frameSeconds(spec.effectLevels[0].frame),drained:0};cloud.toxicProgress.set(target,progress);}
  progress.elapsed+=STEP;
  let inkLoss=0;
  if(progress.elapsed+1e-10>=progress.nextAt){
    const total=spec.inkDrainMaxPercent*effectScale;
    inkLoss=Math.min(total-progress.drained,spec.inkDrainMaxPercent/7*effectScale);
    progress.drained+=inkLoss;
    const level=spec.effectLevels[progress.level];
    progress.count++;
    if(level.nextLevelCount>0&&progress.count>=level.nextLevelCount){progress.level=Math.min(progress.level+1,spec.effectLevels.length-1);progress.count=0;}
    progress.nextAt=progress.elapsed+frameSeconds(spec.effectLevels[progress.level].frame);
  }
  // Only the target's owning client mutates movement/ink. A local source emits
  // a short lease for remote enemies; a replayed cloud directly affects local
  // enemies so its area status remains active on the authority.
  if(!target.remote){
    refreshToxicLease(api,cloud,target,undefined,speedScale,jumpScale);
    if(inkLoss>0)target.ink=Math.max(0,(target.ink??100)-inkLoss);
  }
  const prev=cloud.seenToxic.get(target)||-Infinity;
  if(emit&&!cloud.ghost&&(inkLoss>0||now-prev>=.25)){
    cloud.seenToxic.set(target,now);
    if(Number.isInteger(target.nid))api.emit?.('all:sub',{v:1,phase:'status',subId:cloud.subId,seq:cloud.seq,sourceLife:cloud.sourceLife,
      eventSeq:nextSeq(cloud.owner),life:ownerLife(cloud.owner),targetId:target.nid,targetLife:ownerLife(target),status:'toxicMist',until:now+.35,
      speedScale,jumpScale,inkLoss,
      sourceTeam:cloud.team,actor:cloud.owner});
  }
}
function replayStatus(api,event) {
  const owner=event.actor||api.G.netm?.byNid?.get(event.actorId);
  const target=api.G.netm?.byNid?.get(event.targetId);
  if(!owner?.remote||replayOwnerLife(owner)!==event.life||owner.team!==event.sourceTeam||!target||target.remote||target.team===event.sourceTeam||ownerLife(target)!==event.targetLife||
     event.subId!=='toxicMist'||event.status!=='toxicMist'||!Number.isFinite(event.until)||event.until<(api.G.time||0)||event.until>(api.G.time||0)+1)return false;
  const cloud=entityList(api.G.projectiles).find(o=>o.owner===owner&&o.seq===event.seq&&o.sourceLife===event.sourceLife&&o.subId==='toxicMist');
  if(!toxicMistContains(target,cloud))return false;
  if(!Number.isSafeInteger(event.eventSeq)||event.eventSeq<1)return false;
  const key=objectHitKey(event);if(statusEventSeen.has(key))return false;
  statusEventSeen.add(key);while(statusEventSeen.size>MAX_REPLAY_EVENTS)statusEventSeen.delete(statusEventSeen.values().next().value);
  // Remote contact confirms only a short lease at the current local geometry.
  // The owning client's fixed cloud tick alone advances exposure and drains ink;
  // a late packet never manufactures catch-up contact in an unobserved interval.
  refreshToxicLease(api,cloud,target,Math.min(event.until,(api.G.time||0)+2*STEP));
  return true;
}
function updateStatuses(api, dt) {
  for(const actor of api.G.actors||[]){
    const s=actor?.s3;if(!s)continue;
    // Preserve deletion of present undefined/stale properties as well as the
    // original expiry comparison; skip only genuinely absent status fields.
    if((typeof s==='object'||typeof s==='function')&& !('toxicMistSlowUntil' in s)&&
      !('toxicMistScale' in s)&&!('toxicMistJumpScale' in s))continue;
    if((s.toxicMistSlowUntil||0)<=(api.G.time||0)){delete s.toxicMistSlowUntil;delete s.toxicMistScale;delete s.toxicMistJumpScale;}
  }
}

function updateFlight(api, projectiles, object, dt) {
  const deviceProbe=subDeviceProbes.has(object);
  const observed=receiverTorpedoObservationState(api,projectiles,object);
  if(observed==='retired'){removeObject(api,projectiles,object,true);return;}
  const spec=object.spec;
  if(object.ghost&&object.phase==='ghostWait')return;
  if(object.subId==='torpedo'&&TORPEDO_TRANSFORM_PHASES.includes(object.phase)){
    updateTorpedoTransform(api,object,dt);return;
  }
  if(object.subId==='fizzy'&&object.grounded){
    object.age+=dt;object.prev.copy(object.pos);
    // Recheck support so rolling off an edge pauses the ground-only fuse.
    const from=(object._groundFrom ||= object.pos.clone()).copy(object.pos);from.y+=.08;
    const to=(object._groundTo ||= object.pos.clone()).copy(object.pos);to.y-=.12;
    const floor=api.G.physics?.segment?.(from,to,projectiles._s3FizzyGroundHit ||= new api.Hit());
    if(floor?.hit&&floor.normal.y>.5){
      object.pos.y=floor.point.y+.03;
      object.fuse-=dt;
      if(object.fuse<=1e-10){if(object.ghost&&!deviceProbe)object.phase='ghostWait';else burstFizzy(api,projectiles,object);return;}
      object.vel.y=0;
      const drag=dt===STEP?.81:Math.pow(.81,dt*60);
      object.vel.x*=drag;object.vel.z*=drag;
      const next=(object._groundNext ||= object.pos.clone()).copy(object.pos).addScaledVector(object.vel,dt);
      const contact=api.G.physics?.segment?.(object.pos,next,projectiles._s3SubHit ||= new api.Hit());
      if(contact?.hit){
        object.pos.copy(contact.point).addScaledVector(contact.normal,.03);
        const vn=object.vel.dot(contact.normal);if(vn<0)object.vel.addScaledVector(contact.normal,-1.7*vn);
      }else object.pos.copy(next);
      return;
    }
    object.grounded=false;
    // The unsupported interval is airborne; do not count it a second time.
    object.age-=dt;
  }
  if(object.phase==='burstWait'){
    object.age+=dt;object.prev.copy(object.pos);object.fuse-=dt;
    if(object.fuse<=0){if(object.ghost&&!deviceProbe)object.phase='ghostWait';else{blast(api,object,object.pos);removeObject(api,projectiles,object);}return;}
    return;
  }
  if(object.grounded&&object.subId==='autobomb'){
    object.age+=dt;object.prev.copy(object.pos);
    let target=object.autobombTarget;
    if(target&&!target.alive){object.autobombTarget=null;armAutobombBurst(object,spec.unfindBurstWaitFrames);return;}
    if(!target&&object.age>=frameSeconds(spec.findRotateFrames)){
      target=closestActor(api,object,spec.chaseRadius,true)?.actor||null;
      if(target)object.autobombTarget=target;
      else {armAutobombBurst(object,spec.noTargetBurstWaitFrames);return;}
    }
    if(target&&object.age>=frameSeconds(spec.chaseMovement.beforeRotateFrames)){
      const distance=target.pos.distanceTo(object.pos);
      if(distance<=spec.chaseMovement.approachDistance){armAutobombBurst(object,spec.approachBurstWaitFrames);return;}
      object.chasedTarget=true;object.chaseAge=(object.chaseAge||0)+dt;
      steerAutobomb(object,target,dt,false);object.pos.x+=object.vel.x*dt;object.pos.z+=object.vel.z*dt;
      if(object.chaseAge>=spec.chaseSeconds)armAutobombBurst(object,spec.chaseBurstWaitFrames);
    }
    if(object.mesh){object.mesh.position.copy(object.pos);object.mesh.rotation.y=object.yaw||0;}
    return;
  }
  if(object.grounded&&object.subId==='torpedo'){
    const from=(object._groundFrom ||= object.pos.clone()).copy(object.pos);from.y+=.08;
    const to=(object._groundTo ||= object.pos.clone()).copy(object.pos);to.y-=.12;
    const floor=api.G.physics?.segment?.(from,to,projectiles._s3TorpedoGroundHit ||= new api.Hit());
    if(floor?.hit&&floor.normal.y>.5){
      object.age+=dt;object.prev.copy(object.pos);object.pos.y=floor.point.y+.03;object.fuse-=dt;
      if(object.fuse<=1e-10){if(object.ghost&&!deviceProbe)object.phase='ghostWait';else{blast(api,object,object.pos);removeObject(api,projectiles,object);}return;}
      const drag=dt===STEP?1-spec.groundPositionAirResist:Math.pow(1-spec.groundPositionAirResist,dt*60);
      object.vel.y=0;object.vel.x*=drag;object.vel.z*=drag;
      const next=(object._groundNext ||= object.pos.clone()).copy(object.pos).addScaledVector(object.vel,dt);
      const wall=api.G.physics?.segment?.(object.pos,next,projectiles._s3SubHit ||= new api.Hit());
      if(wall?.hit){object.pos.copy(wall.point).addScaledVector(wall.normal,.03);reboundTorpedo(object,wall.normal);}
      else object.pos.copy(next);
      return;
    }
    object.grounded=false;
  }
  object.age+=dt;object.prev.copy(object.pos);
  if(object.subId==='torpedo'){
    if(object.phase==='chase'){
      object.chaseAge=(object.chaseAge||0)+dt;
      if(object.chaseAge+1e-10>=spec.chaseSeconds){
        if(observed==='active'){spawnTorpedoSplashes(api,projectiles,object,object.pos);removeObject(api,projectiles,object,true);return;}
        if(object.ghost&&!deviceProbe)object.phase='ghostWait';else{blast(api,object,object.pos);removeObject(api,projectiles,object);}
        return;
      }
    }else if((!object.ghost||observed==='active'||deviceProbe)&&!object.torpedoSearchDisabled&&object.age+1e-10>=frameSeconds(spec.findStartFrames)){
      const target=findTorpedoTarget(api,object);
      if(target){captureTorpedo(api,object,target);return;}
    }
  }
  // Zero gravity preserves the pitched launch velocity. Clearing y here made
  // Angle Shooter incapable of hitting above or below its release height.
  if(!(object.subId==='torpedo'&&object.phase==='chase')){
    advanceInitialSubFlight(object,dt);
  }
  object.pos.addScaledVector(object.vel,dt);
  let world=api.G.physics?.segment?.(object.prev,object.pos,projectiles._s3SubHit ||= new api.Hit());
  const standRadius=object.subId==='angleShooter'?spec.collisionRadius:.2;
  const stand=coolerSegmentContact(projectiles,object.prev,object.pos,standRadius);
  if(stand&&(!world?.hit||stand.distance<world.dist))world={hit:true,point:stand.point,normal:stand.normal,dist:stand.distance,s3Tacticooler:true};
  const actor=NO_FLIGHT_ACTOR_CONTACT.includes(object.subId)?null:contactActor(api,object,object.prev,object.pos,object.subId==='angleShooter'?spec.collisionRadius:.22);
  // The native defense lane uses the projectile record it receives for both
  // hit arbitration and Ink Vac's one-shot consume marker. Keep this record
  // persistent across the candidate call so an accepted inhale disables the
  // actual custom projectile, and so an authenticated replica proposal retains
  // the sub id. This object is in _s3SubObjects (not Projectiles.list), so the
  // native integrator will not query it recursively.
  const defenseDamage=object.subId==='angleShooter'?spec.directDamage:object.subId==='fizzy'?spec.objectDamage:spec.damageMax||0;
  object.damage=defenseDamage;object.size=.2;object.type='sub';
  object.s3Sub ||= {id:object.subId};
  object.s3InkVacBomb=object;
  const defense=projectiles.kitDefenseCandidate?.(object);
  const defenseDistance=defense?.distance??Infinity, actorDistance=actor?.distance??Infinity;
  const worldDistance=world?.hit?world.dist:Infinity;
  if(object.subId==='fizzy'&&!object.ghost&&!object.s3Prediction){
    // Schedule only the physically traversed prefix, before interception or
    // terrain response can mutate the endpoint. Falling drops own later paint;
    // no unsupported fizzyFlightPaint action is emitted or accepted.
    const length=object.prev.distanceTo(object.pos),distance=Math.min(length,worldDistance,defenseDistance,actorDistance);
    const end=(object._fizzyFlightEnd ||= object.pos.clone()).copy(object.prev);
    if(length>0)end.lerp(object.pos,clamp(distance/length,0,1));
    paintFizzyFlight(api.G,object,object.prev,end);
  }
  if(object.subId==='angleShooter'){
    const length=object.prev.distanceTo(object.pos),distance=Math.min(length,defenseDistance,actorDistance,worldDistance);
    const end=length>0?(object._angleClippedEndScratch||=new api.THREE.Vector3()).copy(object.prev).lerp(object.pos,clamp(distance/length,0,1)):object.pos;
    appendAngleLine(api,projectiles,object,object.prev,end);
  }
  if(defense&&defenseDistance<=Math.min(worldDistance,actorDistance)){
    object.pos.copy(defense.point||object.pos);
    if(object.s3Prediction){
      noteThrowPredictionImpact(object.s3Prediction,object.pos,defense.normal,object.s3Prediction.time,defense.kind||'defense');
      if(defense.object?.subId==='splashWall'&&defenseDamage>0&&['burst','autobomb','fizzy','torpedo'].includes(object.subId)){
        if(object.vel.lengthSq()>0)object.pos.addScaledVector(object.vel.clone().normalize(),-.001);
        blast(api,object,object.pos);
        // Shield contact consumes a Fizzy immediately, including its unused
        // charged hops, just as the live candidate's onHit handler does.
        finishThrowPrediction(object.s3Prediction,object.pos,object.s3Prediction.time,'explosion');
      }else finishThrowPrediction(object.s3Prediction,object.pos,object.s3Prediction.time,'intercepted');
    }else defense.onHit?.();
    // A defense contact consumes the thrown object. Angle Shooter still bounces
    // from ordinary surfaces and actors below; a Vac, dome, or deployable shield
    // is an interception and must not let the same projectile continue next tick.
    removeObject(api,projectiles,object);
    return;
  }
  if(actor&&actorDistance<worldDistance){
    object.pos.lerpVectors(object.prev,object.pos,actor.t);
    if(object.s3Prediction)noteThrowPredictionImpact(object.s3Prediction,object.pos,null,object.s3Prediction.time,'actor');
    if(object.ghost&&!deviceProbe){if(object.subId==='angleShooter'&&nativeMarkBirth(api,object)){markAngleTarget(api,object,actor.actor);finishAngleFlight(api,object);}else if(observed==='active'){if(object.chasedTarget)spawnTorpedoSplashes(api,projectiles,object,object.pos);removeObject(api,projectiles,object,true);}else object.phase='ghostWait';return;}
    if(deviceProbe&&object.subId==='burst'){object.phase='burstWait';object.fuse=frameSeconds(spec.contactBurstDelayFrames);object.vel.set(0,0,0);return;}
    if(!object.ghost){
      const amount=object.subId==='angleShooter'||object.subId==='burst'?spec.directDamage:0;
      if(object.subId==='burst'&&amount>0)object.directTarget=actor.actor;
      if(amount>0&&!object.s3Prediction)api.G.projectiles?.applyHit?.(object.owner,actor.actor,amount,object.subId);
      if(object.subId==='burst'){
        object.phase='burstWait';object.fuse=frameSeconds(spec.contactBurstDelayFrames);object.vel.set(0,0,0);
        return;
      }
      if(object.subId==='angleShooter'){
        markAngleTarget(api,object,actor.actor);
        if(!object.s3Prediction)surfacePaint(api,object.owner,object.team,object.pos,spec.directPaintRadius,object.seed);
      }
    }
    if(DEPLOY_ON_ACTOR_CONTACT.includes(object.subId)){
      object.pos.y=actor.actor.pos.y;
      deploy(api,projectiles,object,object.pos);
      return;
    }
    // Wiki Line Marker: a direct player hit terminates the projectile/line.
    // Only terrain can reflect it; reflecting off a player allowed a second
    // unsupported 40-damage hit on the return path.
    if(object.subId==='angleShooter'){finishAngleFlight(api,object);return;}
    blast(api,object,object.pos);
    removeObject(api,projectiles,object);return;
  }
  if(world?.hit){
    if(object.s3Prediction)noteThrowPredictionImpact(object.s3Prediction,world.point,world.normal,object.s3Prediction.time,world.s3Tacticooler?'tacticooler':'world');
    object.pos.copy(world.point).addScaledVector(world.normal,world.s3Tacticooler?standRadius+.03:.03);
    // Replicas may mirror pure terrain flight (including Cooler reflection),
    // but deployments and detonations still wait for the owner's event.
    const visualBounce=object.subId==='angleShooter'||object.subId==='fizzy'||
      object.subId==='torpedo'&&!object.chasedTarget||object.subId==='splashWall'&&world.normal.y<=.5;
    if(object.ghost&&!visualBounce&&!deviceProbe){if(observed==='active'){if(object.chasedTarget)spawnTorpedoSplashes(api,projectiles,object,object.pos);removeObject(api,projectiles,object,true);}else object.phase='ghostWait';return;}
    if(object.subId==='angleShooter'){
      const normal=world.normal,vn=object.vel.dot(normal),speed=object.vel.length(),ground=normal.y>.5;
      const angleRate=ground?spec.reboundGroundAngleRate:spec.reboundWallAngleRate;
      const speedRate=ground?spec.reboundGroundSpeedRate:spec.reboundWallSpeedRate;
      const tangent=object.vel.clone().addScaledVector(normal,-vn),tangentSpeed=tangent.length();
      // Ground reflection flattens the elevation relative to the struck plane;
      // applying ordinary specular reflection to a slope launched the dart up.
      if(tangentSpeed>1e-10){
        const angle=Math.atan2(Math.abs(vn),tangentSpeed)*angleRate;
        object.vel.copy(tangent).multiplyScalar(Math.cos(angle)*speed*speedRate/tangentSpeed)
          .addScaledVector(normal,Math.sin(angle)*speed*speedRate);
      }else object.vel.addScaledVector(normal,-2*vn).multiplyScalar(speedRate);
      object.bounceCount++;
      if(!object.ghost&&!object.s3Prediction){
        surfacePaint(api,object.owner,object.team,object.pos,spec.paintRadius,object.seed^object.bounceCount);
        emitEvent(api,object,'bounce',{bounceCount:object.bounceCount});
      }
      if(object.age+1e-10>=frameSeconds(spec.flightFrames))finishAngleFlight(api,object);
      return;
    }
    if(object.subId==='fizzy'){
      if(world.normal.y>.5){object.grounded=true;object.vel.y=0;}
      else {const vn=object.vel.dot(world.normal);if(vn<0)object.vel.addScaledVector(world.normal,-1.7*vn);}
      return;
    }
    if(object.subId==='splashWall'&&world.normal.y<=.5){
      const vn=object.vel.dot(world.normal);if(vn<0)object.vel.addScaledVector(world.normal,-2*vn);
      return;
    }
    if(object.subId==='inkMine'||object.subId==='toxicMist'||object.subId==='splashWall'||object.subId==='sprinkler'||object.subId==='beakon'){
      deploy(api,projectiles,object,object.pos,world.normal,world.block);
      if(object.subId==='inkMine')object.activeAt=api.G.time+spec.armSeconds;
      return;
    }
    if(object.subId==='autobomb'||object.subId==='torpedo'){
      if(object.subId==='torpedo'){
        if(object.chasedTarget){blast(api,object,object.pos);removeObject(api,projectiles,object);return;}
        object.torpedoSearchDisabled=true;
        if(world.normal.y<=.5){reboundTorpedo(object,world.normal);return;}
        if(!object.torpedoGroundFuseStarted){object.fuse=spec.burstSeconds;object.torpedoGroundFuseStarted=true;}
      }
      object.vel.y=0;object.phase='flight';object.grounded=true;object.pos.y=world.point.y+.03;
      return;
    }
    blast(api,object,object.pos);removeObject(api,projectiles,object);return;
  }
  const flightLimit=object.subId==='angleShooter'?frameSeconds(spec.flightFrames):
    object.subId==='autobomb'?spec.noTargetSeconds:object.subId==='torpedo'?Math.max(2.2,spec.chaseSeconds||0):spec.maxFlightSeconds||2.2;
  if(!(object.subId==='torpedo'&&object.chasedTarget)&&object.age+1e-10>=flightLimit){
    if(object.subId==='angleShooter'){finishAngleFlight(api,object);return;}
    if(object.ghost){if(observed==='active'){if(object.chasedTarget)spawnTorpedoSplashes(api,projectiles,object,object.pos);removeObject(api,projectiles,object,true);}else object.phase='ghostWait';return;}
    // Safety retirement is not a collision. Burst Bomb is contact-triggered;
    // an unlanded Autobomb cannot manufacture an airborne explosion either.
    removeObject(api,projectiles,object);return;
  }
  if(object.mesh)object.mesh.position.copy(object.pos);
}

function burstFizzy(api,projectiles,object){
  if(object.pops<=0){removeObject(api,projectiles,object);return;}
  const index=object.popLimit-object.pops;object.pops--;
  blast(api,object,object.pos,index);
  if(object.pops<=0){removeObject(api,projectiles,object);return;}
  object.phase='flight';object.age=0;
  object.grounded=false;
  object.fuse=frameSeconds(object.spec.burstWaitFrames[Math.min(2,index+1)]||1);
  const direction=new api.THREE.Vector3(object.vel.x,0,object.vel.z);
  if(direction.lengthSq()<1e-6)direction.set(Math.sin(object.yaw),0,Math.cos(object.yaw));
  direction.normalize();
  // The hop leaves .62 ahead of the pop. A bomb resting against a wall used to
  // be placed straight through it: sweep that offset, stop at the wall and hop
  // back off it instead.
  const hopFrom=(object._hopFrom ||= object.pos.clone()).copy(object.pos);hopFrom.y+=.08;
  const hopTo=(object._hopTo ||= object.pos.clone()).copy(hopFrom).addScaledVector(direction,.62);
  const blocked=api.G.physics?.segment?.(hopFrom,hopTo,projectiles._s3FizzyHopHit ||= new api.Hit());
  if(blocked?.hit&&blocked.normal.y<=.5){
    const nx=blocked.normal.x,nz=blocked.normal.z,nl=Math.hypot(nx,nz);
    const back=Math.max(0,(blocked.dist??hopFrom.distanceTo(blocked.point))-.05);
    object.pos.addScaledVector(direction,back);
    if(nl>1e-6){const vn=(direction.x*nx+direction.z*nz)/nl;if(vn<0){direction.x-=2*vn*nx/nl;direction.z-=2*vn*nz/nl;direction.normalize();}}
  }else object.pos.addScaledVector(direction,.62);
  const hop=object.spec.hop,high=object.popLimit>=3;
  const velocity=high?hop.highVelocity:hop.lowVelocity,pitch=(high?hop.highPitchDeg:hop.lowPitchDeg)*Math.PI/180;
  object.vel.x=direction.x*velocity*Math.cos(pitch);object.vel.z=direction.z*velocity*Math.cos(pitch);object.vel.y=velocity*Math.sin(pitch);
  emitEvent(api,object,'fizzyHop',{pops:object.pops,fuse:object.fuse});
}
function updateDeployed(api,projectiles,object,dt){
  const {G}=api,spec=object.spec;
  object.age+=dt;
  if(object.subId==='sprinkler'&&!object.owner?.alive){removeObject(api,projectiles,object);return;}
  const expired=(G.time||0)>=object.expireAt;
  if(expired&&object.subId!=='toxicMist'){removeObject(api,projectiles,object);return;}
  if(object.subId==='splashWall'){
    // Adapters/tests may restore a deployed wall directly from a replay or a
    // save without passing the local deploy constructor. Initialize the decay
    // baseline once from the authoritative initial HP in either path.
    object.wallHpInitial??=object.hp;
    object.wallContactUntil ||= new WeakMap();
    object.hp=Math.max(0,object.hp-object.wallHpInitial/spec.hpDecayFrames*60*dt);
    if(object.hp<=0){removeObject(api,projectiles,object);return;}
    if((G.time||0)>=object.activeAt){
      const nX=Math.sin(object.yaw||0),nZ=Math.cos(object.yaw||0),rX=nZ,rZ=-nX,now=G.time||0;
      { const __iwHostiles = hostileActors(api,object.owner);
        try {
          for (const target of __iwHostiles) {
        const dx=target.pos.x-object.pos.x,dz=target.pos.z-object.pos.z;
        const side=Math.abs(dx*rX+dz*rZ),depth=Math.abs(dx*nX+dz*nZ),feet=target.pos.y;
        if(side>spec.wallWidth/2+api.PLAYER.radius||depth>.32||feet>object.pos.y+spec.wallHeight||feet+api.PLAYER.height<object.pos.y)continue;
        const ready=object.wallContactUntil.get(target)||-Infinity;
        if(now+1e-10<ready)continue;
        api.G.projectiles?.applyHit?.(object.owner,target,spec.contactDamage,'splashWall');
        object.wallContactUntil.set(target,now+frameSeconds(spec.damageSpanFrames));
      }
        } finally { releaseHostileActors(api); }
      }
    }
  }
  if(object.subId==='inkMine'){
    if((G.time||0)<object.activeAt)return;
    if(object.ghost){observeNativeMine(api,projectiles,object);return;}
    const hostiles=hostileActors(api,object.owner);
    let found;
    try {
      // Retain find's captured length, first match and dynamic radius across LOS callbacks.
      for(let i=0,count=hostiles.length;i<count;i++){
        const a=hostiles[i];
        const dx=a.pos.x-object.pos.x,dy=a.pos.y+.7-object.pos.y,dz=a.pos.z-object.pos.z;
        if(dx*dx+dy*dy+dz*dz<=spec.sensorRadius**2 && (!G.physics?.los||G.physics.los(object.pos,a.pos))){found=a;break;}
      }
    } finally { releaseHostileActors(api); }
    if(found||enemyInkNearMine(api,object))detonateInkMine(api,projectiles,object);
  } else if(object.subId==='toxicMist'){
    { const __iwHostiles = hostileActors(api,object.owner);
      try {
        for (const target of __iwHostiles) {
      const dx=target.pos.x-object.pos.x,dy=target.pos.y+.7-object.pos.y,dz=target.pos.z-object.pos.z;
      if(dx*dx+dy*dy+dz*dz<=spec.radius**2&&(!G.physics?.los||G.physics.los(object.pos,target.pos)))armToxicStatus(api,object,target,true);
    }
      } finally { releaseHostileActors(api); }
    }
  } else if(object.subId==='sprinkler'){
    const ap=object.subPowerAP||0;
    const first=object.sprinklerFirstPeriod??(object.sprinklerFirstPeriod=gearCurve(ap,...spec.firstPeriodFrames)/60),second=object.sprinklerLaterPeriod??(object.sprinklerLaterPeriod=gearCurve(ap,...spec.laterPeriodFrames)/60);
    const elapsed=Math.max(0,(G.time||0)-object.deployedAt),stage=elapsed<first?0:elapsed<first+second?1:2;
    const cadence=(stage===0?4:stage===1?6:9)/60;
    object.pulse-=dt;
    if(!object.ghost){
      let catchup=0;
      while(object.pulse<=0&&catchup++<2){
        object.pulse+=cadence;
        const drop=object.sprinklerDrops++,random=rng(object.seed^Math.imul(drop+1,0x9e3779b1));
        const angle=drop*2.399963229728653+random()*.18,spread=stage===0?1:stage===1?.72:.45;
        const radius=(.35+Math.sqrt(random())*.65)*spec.hitPaintRadius*spread;
        const point=new api.THREE.Vector3(object.pos.x+Math.cos(angle)*radius,object.pos.y+.04,object.pos.z+Math.sin(angle)*radius);
        const seed=(object.seed^Math.imul(drop+1,0x85ebca6b))>>>0;
        surfacePaint(api,object.owner,object.team,point,spec.paintRadius,seed);
        const victim=contactActor(api,object,object.pos,point,spec.dropletHitRadius);
        if(victim)api.G.projectiles?.applyHit?.(object.owner,victim.actor,spec.dropletDamage,'sprinkler');
        emitEvent(api,object,'sprinklerDrop',{x:point.x,y:point.y,z:point.z,radius:spec.paintRadius,seed,drop});
      }
    }
  }
  if(expired){removeObject(api,projectiles,object);return;}
  // tickObjects calls poseVisual immediately after this update and owns the
  // final mesh position copy, including deployed walls and attached platforms.
}

function tickObjects(api,projectiles,dt){
  beginTorpedoVisualBatch(projectiles);
  try{
    // Children still step before parents; new children wait for the next tick.
    stepTorpedoSplashes(api,projectiles,dt,(drop,pos)=>burstTorpedoSplash(api,drop,pos));
    const active=entityList(projectiles);
    if(!active.length){updateStatuses(api,dt);return;}
    const leases=projectiles._s3SubSnapshots ||= {depth:0,frames:[]},depth=leases.depth++;
    const list=leases.frames[depth] ||= [];list.length=active.length;
    for(let i=0;i<active.length;i++)list[i]=active[i];
    try{
      for(let i=list.length-1;i>=0;i--){
        const o=list[i];if(o.dead||o.phase==='ghostWait')continue;
        syncObjectAttachment(api,o);
        if(o.subId==='sprinkler'&&!o.owner?.alive){removeObject(api,projectiles,o);continue;}
        if(o.phase==='wallPending'){
          o.age+=dt;
          if(o.age+1e-10>=o.wallReadyAge)activateSplashWall(api,projectiles,o);
        }
        else if(o.phase==='deployed')updateDeployed(api,projectiles,o,dt);
        else if(o.phase==='line')updateAngleLine(api,projectiles,o,dt);
        else updateFlight(api,projectiles,o,dt);
        if(!o.dead&&o.phase!=='ghostWait')poseVisual(api,o,dt);
      }
      updateStatuses(api,dt);
    }finally{list.length=0;leases.depth--;}
  }finally{endTorpedoVisualBatch(projectiles);}
}

function replaySpawn(api,event,owner,report){
  // Sprinkler uses native bomb birth/ghost packets. Do not revive the retired
  // catalogue authority alongside that device, including for old peers.
  if(event.subId==='sprinkler')return false;
  if(!owner?.remote||!api.G.projectiles||event.life!==replayOwnerLife(owner)||event.sourceLife!==event.life||!ALL_SUB_SPECS[event.subId])return false;
  const list=entityList(api.G.projectiles);
  const old=list.find(o=>o.owner===owner&&o.seq===event.seq&&o.sourceLife===event.sourceLife);
  if(old){if(old.dead||!old.ghost||old.subId!==event.subId)return false;report?.('reused',old);return true;}
  if(![event.x,event.y,event.z,event.vx,event.vy,event.vz,event.charge].every(Number.isFinite)||
     !Number.isSafeInteger(event.seed)||!Number.isSafeInteger(event.seq)||event.seq<=0)return false;
  const created=createObject(api,api.G.projectiles,owner,event.subId,{...event,ghost:true});
  if(created)report?.('created',created);
  return !!created;
}
function replayDeploy(api,event,owner){
  const object=entityList(api.G.projectiles).find(o=>!o.dead&&o.ghost&&o.subId===event.subId&&o.owner===owner&&o.seq===event.seq&&o.sourceLife===(event.sourceLife??event.life));
  if(!object||object.burstReplayed||acceptedSubDeploys.has(object)||!finite3({x:event.x,y:event.y,z:event.z}))return false;
  // A native marking birth already owns its placement/trajectory. Its replay
  // companion cannot move the receiver contact volume to an arbitrary point.
  if(nativeMarkBirth(api,object)){
    if(object.subId!=='inkMine'||object.pos.distanceToSquared(new api.THREE.Vector3(event.x,event.y,event.z))>.04)return false;
    acceptedSubDeploys.add(object);return true;
  }
  // The first owner correction remains valid after a locally predicted landing.
  // Later envelopes for this same birth cannot renew clocks, uses or visuals.
  acceptedSubDeploys.add(object);
  deploy(api,api.G.projectiles,object,new api.THREE.Vector3(event.x,event.y,event.z),null,null,'defer');
  if(Number.isFinite(event.yaw))object.yaw=event.yaw;
  if(['splashWall','inkMine','beakon'].includes(object.subId))object.s3SurfaceAttachment=replayTowerAttachment(api.G,object,event,api.PLAYER.footRadius);
  syncObjectAttachment(api,object);
  if(Number.isFinite(event.activeIn)){
    const delay=clamp(event.activeIn,0,5);object.activeAt=(api.G.time||0)+delay;
    if(object.phase==='wallPending')object.wallReadyAge=object.age+delay;
  }
  if(Number.isFinite(event.lifeSeconds))object.expireAt=(api.G.time||0)+clamp(event.lifeSeconds,0,60);
  if(object.subId==='beakon'&&Number.isInteger(event.usesLeft))object.usesLeft=Math.min(object.usesLeft,clamp(event.usesLeft,0,2));
  replaceVisual(api,object);return true;
}
function replayMark(api,event,owner){
  const target=api.G.netm?.byNid?.get(event.targetId);
  const birth=owner&&api.G.projectiles&&markBirthState(api,api.G.projectiles,owner)?.entries.get(markBirthKey(event));
  // A remote event cannot choose a second team for a real accepted birth.
  // This is an identity check, not a substitute for local contact proof.
  if(!owner?.remote||!target||target.team===owner.team||event.sourceTeam!==owner.team||ownerLife(target)!==event.targetLife||
    !['inkMine','angleShooter'].includes(event.subId)||!birth||
    !Number.isSafeInteger(event.frames)||event.frames!==birth.frames)return false;
  const elapsed=event.markAgeFrames??0;
  if(!Number.isSafeInteger(elapsed)||elapsed<0||
    event.subId!=='angleShooter'&&elapsed!==0||
    event.subId==='angleShooter'&&elapsed>ALL_SUB_SPECS.angleShooter.flightFrames+ALL_SUB_SPECS.angleShooter.tailFrames)return false;
  // The owner starts Angle Shooter marking at release. Transit latency must
  // not create extra marking time: the accepted receiver birth provides a
  // conservative lower bound on the elapsed fixed-frame clock. A mine is
  // different: it marks at detonation and may remain planted indefinitely.
  const birthAge=event.subId==='angleShooter'&&Number.isFinite(birth.receivedAt)
    ?Math.max(0,Math.floor(((api.G.time||0)-birth.receivedAt)*60+1e-8)):0;
  if(!nativeMarkBirth(api,birth.object)||birth.targets.get(target)===event.targetLife)return false;
  if(event.subId==='inkMine')observeNativeMine(api,api.G.projectiles,birth.object);
  if(birth.contacts.get(target)?.life===event.targetLife)return consumeNativeMark(api,birth,target,event);
  // A valid mark may lead the receiver's fixed-step contact; the event cannot
  // create that contact. At most the current eight Actor identities are held.
  if(birth.pending.size<8)birth.pending.set(target,{targetLife:event.targetLife,markAgeFrames:Math.max(elapsed,birthAge)});
  return false;
}
function replayExpire(api,event,owner){
  // Owner retirement is ordered after its marks. Local visual retirement is not.
  const markEntry=markBirthState(api,api.G.projectiles,owner)?.entries.get(markBirthKey(event));
  if(!markEntry||!nativeMarkBirth(api,markEntry.object))markBirthState(api,api.G.projectiles,owner)?.entries.delete(markBirthKey(event));
  const object=entityList(api.G.projectiles).find(o=>!o.dead&&o.ghost&&o.subId===event.subId&&o.owner===owner&&o.seq===event.seq&&o.sourceLife===(event.sourceLife??event.life));
  if(!object)return false;removeObject(api,api.G.projectiles,object,true);return true;
}

/**
 * Replays one parent-validated `all:sub` event. Ghost sub objects are
 * presentation-only for attack consequences: they never paint, damage, spend
 * object HP or emit another packet. A replayed Mist volume is also sampled by
 * the local victim's movement/ink authority; remote victims are never mutated.
 */
export function replaySub(api,event,report){
  if(!api?.G||!event||event.v!==1||typeof event.phase!=='string')return false;
  if(event.phase==='nativeObjectHit'||event.phase==='nativeObjectState')return replayNativeSprinklerDamage(api,event);
  if(event.phase==='objectHit')return applyRemoteObjectHit(api,event);
  if(event.phase==='status')return replayStatus(api,event);
  if(event.phase==='beakonUseProposal')return applyBeaconProposal(api,event);
  const owner=event.actor||api.G.netm?.byNid?.get(event.actorId);
  if(!owner?.remote||!Number.isSafeInteger(event.seq)||event.seq<=0||!Number.isSafeInteger(event.life)||replayOwnerLife(owner)!==event.life)return false;
  if(event.phase==='spawn')return replaySpawn(api,event,owner,report);
  // Observation-driven ghosts follow only the existing native integrator.
  if(entityList(api.G.projectiles).some(o=>!o.dead&&o.ghost&&o.subId===event.subId&&o.owner===owner&&o.seq===event.seq&&o.sourceLife===(event.sourceLife??event.life)&&hasReceiverTorpedoObservation(o)))return false;
  if(event.phase==='deploy')return replayDeploy(api,event,owner);
  if(event.phase==='mark')return replayMark(api,event,owner);
  // Only ordered native paint rows may change ownership. A stale legacy drop
  // must never repaint over a newer enemy stroke or invent an expanded radius.
  if(event.phase==='sprinklerDrop')return false;
  if(event.phase==='beakonUses')return replayBeaconUses(api,event,owner);
  if(event.phase==='expire'||event.phase==='destroy')return replayExpire(api,event,owner);
  if(event.phase==='fizzyHop'){
    const object=entityList(api.G.projectiles).find(o=>!o.dead&&o.ghost&&o.owner===owner&&o.subId==='fizzy'&&o.seq===event.seq&&o.sourceLife===(event.sourceLife??event.life));
    if(!object||![event.x,event.y,event.z,event.vx,event.vy,event.vz,event.fuse].every(Number.isFinite)||
      !Number.isInteger(event.pops)||event.pops<1||event.pops!==object.pops-1||
      event.fuse!==frameSeconds(object.spec.burstWaitFrames[object.popLimit-event.pops]||1))return false;
    object.pos.set(event.x,event.y,event.z);object.prev.copy(object.pos);object.vel.set(event.vx,event.vy,event.vz);
    object.phase='flight';object.grounded=false;object.age=0;object.pops=event.pops;object.fuse=event.fuse;
    return true;
  }
  if(event.phase==='torpedoLock'||event.phase==='torpedoLaunch'){
    const object=entityList(api.G.projectiles).find(o=>!o.dead&&o.ghost&&o.owner===owner&&o.subId==='torpedo'&&o.seq===event.seq&&o.sourceLife===(event.sourceLife??event.life));
    if(!object||object.burstReplayed||![event.x,event.y,event.z,event.vx,event.vy,event.vz].every(Number.isFinite))return false;
    if(event.phase==='torpedoLock'){
      if(object.chasedTarget)return false;
      object.pos.set(event.x,event.y,event.z);object.prev.copy(object.pos);object.vel.set(0,0,0);
      object.phase='torpedoRotate';object.grounded=false;object.chasedTarget=true;object.torpedoStageAge=0;
      spawnTorpedoSplashes(api,api.G.projectiles,object,object.pos,'find');
    }else{
      if(!object.chasedTarget||!TORPEDO_TRANSFORM_PHASES.includes(object.phase))return false;
      object.pos.set(event.x,event.y,event.z);object.prev.copy(object.pos);object.vel.set(event.vx,event.vy,event.vz);
      object.phase='chase';object.grounded=false;object.chaseAge=0;object.torpedoLaunchReplayed=true;
    }
    return true;
  }
  if(event.phase==='burst'){
    const object=entityList(api.G.projectiles).find(o=>!o.dead&&o.ghost&&o.subId===event.subId&&o.owner===owner&&o.seq===event.seq&&o.sourceLife===(event.sourceLife??event.life));
    if(!object||object.burstReplayed||![event.x,event.y,event.z].every(Number.isFinite))return false;
    if(object.subId==='inkMine'&&nativeMarkBirth(api,object)){if(!observeNativeMine(api,api.G.projectiles,object)&&!nativeMarkBirth(api,object).nativeState.detonated)return false;if(object.pos.distanceToSquared(new api.THREE.Vector3(event.x,event.y,event.z))>.04)return false;}
    if(object.subId!=='fizzy'&&event.burstIndex!==0)return false;
    if(object.subId==='fizzy'){
      const index=object.fizzyBurstReplayed||0;
      if(!Number.isSafeInteger(event.burstIndex)||event.burstIndex!==index||index>=object.popLimit)return false;
      object.fizzyBurstReplayed=index+1;
    }
    if(object.subId==='torpedo'){
      // A chased replica must receive its native launch before its terminal burst.
      // ghostWait is legal after replica contact; rolled, unchased bombs need no launch.
      if(object.torpedoBurstReplayed||object.chasedTarget&&!object.torpedoLaunchReplayed||
        ![event.x,event.y,event.z].every(Number.isFinite))return false;
      object.torpedoBurstReplayed=true;
    }
    // Replica collision may enter ghostWait before the owner's first burst.
    // Retire the admitted transition before callbacks so replay cannot reenter it.
    if(object.subId!=='fizzy')object.burstReplayed=true;
    object.pos.set(event.x,event.y,event.z);
    const spec=object.subId==='fizzy'?object.spec.bursts[Math.min(2,event.burstIndex||0)]:object.spec;
    if(object.subId==='torpedo'&&object.chasedTarget)spawnTorpedoSplashes(api,api.G.projectiles,object,object.pos);
    if(object.subId==='fizzy')spawnFizzySplashes(api,api.G.projectiles,object,object.pos,event.burstIndex);
    api.G.fx?.explosion?.(object.pos,api.G.teamColors?.[object.team],spec.radius||spec.damageOuter||2);
    object.phase='ghostWait';
    return true;
  }
  if(event.phase==='bounce'){
    if(event.subId!=='angleShooter'||!Number.isSafeInteger(event.bounceCount)||event.bounceCount<1)return false;
    const object=entityList(api.G.projectiles).find(o=>!o.dead&&o.ghost&&o.subId==='angleShooter'&&o.owner===owner&&o.seq===event.seq&&o.sourceLife===(event.sourceLife??event.life));
    if(!object||object.phase!=='flight'||object.burstReplayed||event.bounceCount< object.bounceCount||
      event.bounceCount<=(object.replayedBounceCount||0)||![event.x,event.y,event.z,event.vx,event.vy,event.vz].every(Number.isFinite))return false;
    if(nativeMarkBirth(api,object))return true;
    // Local prediction may have reached this same bounce already. One owner
    // correction is legal, but older/duplicate corrections cannot rewind it.
    object.replayedBounceCount=event.bounceCount;
    object.pos.set(event.x,event.y,event.z);object.vel.set(event.vx,event.vy,event.vz);object.bounceCount=event.bounceCount;
    if(object.mesh)object.mesh.position.copy(object.pos);
    return true;
  }
  return false;
}

// Fizzy's guide topology changes at effective charge boundaries, including
// readiness/startup and the already queued shake credit. This key can be read
// every rendered frame without stepping a trajectory or draining live charge.
export function catalogueSubPredictionChargeKey(actor,options={}){
  const id=options.id||options.kind||actor?.weapon?.sub;
  if(id!=='fizzy')return null;
  const spec=ALL_SUB_SPECS.fizzy;
  const hold=forecastSubRelease(actor?.weaponRunner,{anticipateRelease:options.anticipateRelease,
    queuedFrames:actor?.weaponRunner?.s3FizzyCharge?.queue,
    queueFramesPerSecond:FIZZY_ACCEL.drainPerSecond}).hold;
  const pops=hold>=frameSeconds(spec.chargeFrames[0]+spec.chargeFrames[1])?3
    :hold>=frameSeconds(spec.chargeFrames[0])?2:1;
  return `fizzy:${pops}`;
}

// Forecast on an unregistered record through the very same contact, rolling,
// hop and fuse transitions used by live catalogue subs. The guarded terminal
// handlers above record outcomes; they never paint, hit, mark, emit or allocate
// a scene object. In particular a Fizzy preview includes every charged hop.
export function predictCatalogueSub(api, projectiles, actor, options = {}) {
  const id = options.id || options.kind || actor?.weapon?.sub;
  const base = ALL_SUB_SPECS[id];
  if (!base || id === 'sprinkler' || id === 'autobomb' || !finite3(actor?.pos)) return null;
  const ap = actor.s3?.abilityPoints?.subPower || 0;
  const spec = id === 'inkMine' ? { ...base,
    radius: base.radius * gearCurve(ap, ...base.damageDistanceRate),
    sensorRadius: gearCurve(ap, ...base.sensorRadiusTiers),
  } : base;
  const placed = id === 'inkMine' || id === 'beakon';
  if (!placed) actor.character?._itbFlush?.();
  const pos = placed ? actor.pos.clone() : bombPredictionPosition(actor, actor.pos.clone().add(new api.THREE.Vector3(0,1.35,0)));
  const velocity = placed ? new api.THREE.Vector3() : launchVelocity(api,projectiles,actor,spec);
  const result = createThrowPrediction(id,pos,velocity,options);
  result.radius = spec.radius || spec.damageOuter || spec.paintRadius || 0;
  // Isolate both sweep scratch and attachment/collider refreshes from live
  // objects, including reentrant prediction during an effect/physics callback.
  const previewSystem = snapshotThrowCollisionSystem(projectiles);
  previewSystem._s3SubHit = new api.Hit();
  previewSystem._s3FizzyGroundHit = new api.Hit();
  previewSystem._s3TorpedoGroundHit = new api.Hit();
  if (placed) {
    if(id==='inkMine')for(const object of previewSystem._s3SubObjects)
      if(!object.dead&&object.owner===actor&&object.subId==='inkMine'&&object.phase==='deployed')syncObjectAttachment(api,object);
    const admitted = id === 'inkMine' ? canPlaceInkMine(previewSystem,actor,api.G.level) : !!actor.grounded;
    if (actor.ground?.normal?.clone) result.normal = actor.ground.normal.clone();
    return finishThrowPrediction(result,pos,0,admitted?'deploy':'invalid-placement',admitted);
  }
  const hold = forecastSubRelease(actor.weaponRunner,{anticipateRelease:options.anticipateRelease,
    queuedFrames:id==='fizzy'?actor.weaponRunner?.s3FizzyCharge?.queue:0,
    queueFramesPerSecond:id==='fizzy'?FIZZY_ACCEL.drainPerSecond:0}).hold;
  const popLimit = id === 'fizzy'
    ? hold >= frameSeconds(spec.chargeFrames[0]+spec.chargeFrames[1]) ? 3
      : hold >= frameSeconds(spec.chargeFrames[0]) ? 2 : 1 : 0;
  const object = { subId:id,spec,owner:actor,team:actor.team,pos,prev:pos.clone(),vel:velocity.clone(),
    phase:'flight',age:0,ghost:false,dead:false,seed:0,seq:0,sourceLife:ownerLife(actor),
    subPowerAP:ap,yaw:actor.aimYaw||actor.yaw||0,charge:Math.min(1,hold/(spec.maxChargeTime||1)),
    grounded:false,fuse:id==='fizzy'?frameSeconds(spec.firstGroundFuseFrames):0,
    pops:popLimit,popLimit,bounceCount:0,pulse:.15,s3Prediction:result,
    lineSegments:id==='angleShooter'?[]:null,seenMarks:null,seenToxic:null };
  const limit = throwPredictionLimit(options), steps = Math.ceil(limit / STEP);
  for (let frame=0;frame<steps;frame++) {
    result.time=(frame+1)*STEP;
    updateFlight(api,previewSystem,object,STEP);
    appendThrowPredictionPoint(result,object.pos);
    if(object.dead||result.complete||result.targetDependent)break;
  }
  if(!result.complete&&!result.targetDependent)
    finishThrowPrediction(result,object.pos,result.time,'no-contact',false);
  return result;
}

function registerSpecs(api,profile){
  const {SUB}=api;
  for(const [id,base] of Object.entries(ALL_SUB_SPECS)){
    const costCurve=SUB_INK_SAVE_CURVES[id];
    const previous=SUB[id]||{};
    SUB[id]={...base,...previous,id,inkCostFallback:base.inkCost,
      inkSaverCurve:costCurve};
  }
  return SUB;
}

export function installAllSubs(api,profile={}){
  const {SUB,Projectiles,WeaponRunner,Actor,G}=api;
  if(!SUB||!Projectiles||!WeaponRunner||!G||!api.THREE)throw new Error('all subs require the composed Projectiles, WeaponRunner and game context');
  if(Projectiles.prototype[INSTALL])return api;
  configureToxicMist(api);
  registerSpecs(api,profile);
  // Native departure/adoption retires ordinary network ghosts. Catalogue
  // replicas use a separate list and need the same boundary, particularly
  // permanent Beakons/Walls and Torpedoes which gate the next local throw.
  const retireReplicas=actor=>{
    const system=G.projectiles;if(!system)return;
    for(const object of [...entityList(system)])if(object.owner===actor&&object.ghost)removeObject(api,system,object,true);
    markBirths.get(system)?.owners.delete(actor);
  };
  registerReplicaRetirement(G,retireReplicas);
  const net=api.NetMatch?.prototype;
  if(net){
    const leave=net.onLeave;
    net.onLeave=function(id,...args){
      for(const actor of this.byNid?.values?.()||[])if(actor.owner===id)retireReplicas(actor);
      return leave?.call(this,id,...args);
    };
    for(const name of ['_adopt','_remove']){
      const original=net[name];if(typeof original!=='function')continue;
      net[name]=function(actor,...args){retireReplicas(actor);return original.call(this,actor,...args);};
    }
  }
  // Specials and native attack AoEs use this boundary to hit deployed custom
  // sub devices. Keep this entry point sub-only: the all-subs blast path below
  // explicitly adds special devices once, while all-specials owns its own list.
  Projectiles.prototype.s3DamageSubObjects=function(attack,center,radius,damageAtDistance,cause=null,options={}){
    if(!center?.isVector3||!(radius>0)||typeof damageAtDistance!=='function')return false;
    damageSubObjectsInRadius(api,this,attack,center,radius,damageAtDistance,cause,false,options);
    return true;
  };
  Projectiles.prototype.nativeSubDeviceAreaContact=function(attack,target,center,radius,damageAtDistance,options={}){
    if(!entityList(this).includes(target)||target.dead||target.ghost||target.owner?.remote||
      !isSubObjectBlastTarget(target)||target.team===attack.team)return undefined;
    const point=subObjectBlastPoint(api,target,center),distance=point.distanceTo(center);
    if(options.shapeContact?!options.shapeContact(target,point):distance>radius)return 0;
    if(!options.pierceLOS&&api.G.physics?.los&&!api.G.physics.los(center,point))return 0;
    return damageAtDistance(options.shapeContact?point.distanceTo(center):distance,target,point);
  };
  Projectiles.prototype.captureSubDeviceProbe=function(object){
    if(!object?.ghost||!entityList(this).includes(object)||!['burst','fizzy','torpedo','angleShooter','inkMine'].includes(object.subId))return null;
    return {object:cloneSubDeviceObject(object),children:[],elapsed:0};
  };
  Projectiles.prototype.nativeSubDeviceProbeContacts=function(snapshot,target,age){
    if(!snapshot?.object?.ghost||!Number.isFinite(age)||!(age>snapshot.elapsed)||age>10||snapshot.object.subId==='inkMine')return [];
    const system=this,object=cloneSubDeviceObject(snapshot.object),contacts=[],state={system,target,contacts,age:snapshot.elapsed};
    const facade={_s3SubObjects:[object],_s3TorpedoSplashes:snapshot.children.map(d=>({...cloneSubDeviceObject(d),source:object})),_s3SupportCoolers:system._s3SupportCoolers,
      kitDefenseCandidate(p){
        const query=()=>system.kitDefenseCandidate?.(p);
        const c=isNativeDeviceProbe(p)?query():withNativeDeviceProbe(p,query);
        if(!c)return null;
        return {...c,onHit(){
          const center=subDeviceImpactBurst(p,c.object,c.point);
          if(center){blast(probeApi,p,center);return;}
          const hitTarget=c.object||c.damageTarget;
          if(!hitTarget||hitTarget.dead||hitTarget.owner?.remote||!(p.damage>0))return;
          const key=p===object?'direct':`drop:${p.kind}:${p.stage}:${p.index}`;
          contacts.push({target:hitTarget,damage:p.damage,cause:objectDamageRow(p),projectile:p,contactKey:key,age:state.age});
        }};
      }};
    const probeApi={THREE:api.THREE,Physics:api.Physics,PLAYER:api.PLAYER,Hit:api.Hit,SUB:api.SUB,
      G:{...api.G,projectiles:facade,scene:null,renderer:null,fx:null,audio:null,netm:null},emit:null};
    subDeviceProbes.set(object,state);
    try{return withNativeDeviceProbe(object,()=>{
      const limit=Math.min(600,Math.floor((age-snapshot.elapsed)/STEP+1e-8));
      for(let tick=0;tick<limit;tick++){
        state.age=snapshot.elapsed+(tick+1)*STEP;probeApi.G.time=state.age;
        // The native owner advances detached drops before parent flight.
        stepTorpedoSplashes(probeApi,facade,STEP,(drop,pos)=>burstTorpedoSplash(probeApi,drop,pos));
        if(!object.dead&&object.phase!=='line'&&object.phase!=='ghostWait')updateFlight(probeApi,facade,object,STEP);
        if((object.dead||object.phase==='line'||object.phase==='ghostWait')&&!facade._s3TorpedoSplashes.length)break;
      }
      Object.defineProperty(contacts,'checkpoint',{value:{object:cloneSubDeviceObject(object),
        children:facade._s3TorpedoSplashes.map(d=>({...cloneSubDeviceObject(d),source:null})),elapsed:state.age}});
      return contacts;
    })||[];}finally{subDeviceProbes.delete(object);}
  };
  const nativeBombExplode=Projectiles.prototype._explodeBomb;
  if(nativeBombExplode)Projectiles.prototype._explodeBomb=function(bomb,...args){
    if(bomb?.ghost){
      const r=bomb.s3GhostResolved,id=r?.spec?.id||'bomb',view={s3Resolved:r};
      observeNativeDeviceArea(this,bomb,bomb.pos,r?.radius||api.SUB?.bomb?.radius||8,
        d=>nativeBombDamageAt(view,api,d),id==='suction'?'Bomb_Suction':'Bomb','burst');
    }
    const result=nativeBombExplode.call(this,bomb,...args);
    damageNativeBombObjects(api,this,bomb);
    return result;
  };
  const priorPrediction=Projectiles.prototype.s3PredictSubTrajectory;
  Projectiles.prototype.s3PredictSubTrajectory=function(actor,options={}){
    return predictCatalogueSub(api,this,actor,options) || priorPrediction?.call(this,actor,options) || null;
  };
  const priorChargeKey=Projectiles.prototype.s3SubPredictionChargeKey;
  Projectiles.prototype.s3SubPredictionChargeKey=function(actor,options={}){
    return catalogueSubPredictionChargeKey(actor,options)??priorChargeKey?.call(this,actor,options)??null;
  };
  Projectiles.prototype.commitReceiverMarkBirth=function(nm,object,receipt,event){
    if(api.G.netm!==nm||!object?.ghost||!['angleShooter','inkMine'].includes(object.subId)||object.owner!==nm.byNid?.get(receipt.nid)||
      object.owner.weapon?.sub!==object.subId||object.sourceLife!==receipt.life||object.seq!==receipt.serial||
      !entityList(this).includes(object)||nativeMarkObjects.has(object))return false;
    const motion=receipt.birthMotion,owner=object.owner,ap=owner.s3?.abilityPoints?.subPower||0;
    if(!motion||![motion.vx,motion.vy,motion.vz,motion.aimYaw,motion.aimPitch].every(Number.isFinite)||object.subPowerAP!==ap)return false;
    const lag=Math.max(0,Math.min(1.4,receipt.packetTime-receipt.eventTime)),moving=Math.hypot(motion.vx,motion.vy,motion.vz);
    const anchor=new api.THREE.Vector3(...receipt.pose);if(object.subId==='angleShooter')anchor.y+=1.35;
    if(object.pos.distanceTo(anchor)>1.5+moving*lag+.06||api.G.physics?.los&&!api.G.physics.los(anchor,object.pos))return false;
    if(object.subId==='inkMine'){if(object.vel.length()>.02)return false;}
    else{
      const spec=object.spec,speed=spec.throwSpeedTiers?gearCurve(ap,spec.throwSpeedTiers.low,spec.throwSpeedTiers.mid,spec.throwSpeedTiers.high):spec.throwSpeed;
      const inherited=moving*Math.max(spec.inheritX??SUB_SPECIAL_FIDELITY.bomb.inheritX,spec.inheritZ??SUB_SPECIAL_FIDELITY.bomb.inheritZ,spec.inheritYPlus??SUB_SPECIAL_FIDELITY.bomb.inheritYPlus)+Math.abs(spec.inheritYMax??SUB_SPECIAL_FIDELITY.bomb.inheritYMax);
      const kick=Math.abs(spec.spawnSpeedY??SUB_SPECIAL_FIDELITY.bomb.spawnSpeedY),magnitude=object.vel.length();
      if(magnitude<Math.max(0,speed*Math.cos(1.15)-kick-inherited-.03)||magnitude>Math.hypot(speed,kick)+inherited+.03)return false;
    }
    nativeMarkObjects.set(object,{nm,system:this,session:nm.s,match:nm.match,owner:owner.owner,net:owner.net,life:receipt.life,peer:nm.peers.get(owner.owner)});
    if(object.subId==='inkMine'){
      deploy(api,this,object,object.pos,null,null,'defer');object.activeAt=(api.G.time||0)+Math.max(0,object.spec.armSeconds-lag);
    }
    return true;
  };
  const nativeThrow=Projectiles.prototype.throwBomb;
  Projectiles.prototype.throwBomb=function(actor,...args){
    const id=actor?.weapon?.sub;
    // #1188: Sprinkler/Autobomb already have complete source-aware native
    // Projectiles.bombs lifecycles, collision, paint, and ghost-wire handling.
    // Do not create a second independent _s3SubObjects authority for them.
    // Other catalogue-only sub weapons continue through this overlay.
    if(!ALL_SUB_SPECS[id]||id==='sprinkler'||id==='autobomb')
      return nativeThrow.call(this,actor,...args);
    if(actor?.remote||!actor?.alive)return undefined;
    if(id==='inkMine')for(const placed of entityList(this))if(!placed.dead&&placed.owner===actor&&placed.subId==='inkMine'&&placed.phase==='deployed')syncObjectAttachment(api,placed);
    if(id==='torpedo'&&hasActiveTorpedo(this,actor))return undefined;
    if(id==='inkMine'&&!canPlaceInkMine(this,actor,G.level))return undefined;
    if(id==='beakon'&&(!actor.grounded||!finite3(actor.pos)))return undefined;
    const runner=actor.weaponRunner;
    const hold=runner?.s3SubHold||0;
    const release=runner?.s3Release;
    const placedAtFeet=id==='inkMine'||id==='beakon';
    const placement=placedAtFeet?{x:actor.pos.x,y:actor.pos.y,z:actor.pos.z,vx:0,vy:0,vz:0}:{};
    const object=createObject(api,this,actor,id,{hold,charge:Math.min(1,hold/(ALL_SUB_SPECS[id].maxChargeTime||1)),...placement});
    if(object&&placedAtFeet)deploy(api,this,object,object.pos,actor.ground?.normal,null,'reuse');
    if(runner){runner.s3SubHold=0;if(id==='fizzy')runner.s3FizzyCharge=null;}
    return object;
  };

  // Every guide uses its actual throw owner. These guides show first contact,
  // not the later bounce/chase/explosion position. Placed subs have no throw arc.
  const nativeArc=Projectiles.prototype.updateArc;
  Projectiles.prototype.updateArc=function(actor,show){
    const id=actor?.weapon?.sub,spec=ALL_SUB_SPECS[id];
    if(!show||!actor?.alive||!spec||id==='autobomb'||id==='sprinkler')return nativeArc.call(this,actor,show);
    if(id==='inkMine'||id==='beakon')return nativeArc.call(this,actor,false);
    return drawSubTrajectory(api,this,actor,(s,traceOnly=false)=>{
      if(!traceOnly){
      launchVelocity(api,this,actor,spec,0,s);
      s.p.copy(actor.pos);s.p.y+=1.35;subLaunchPosition(actor,s.p);
      s.flight.owner=actor;s.flight.team=actor.team;s.flight.subId=id;s.flight.spec=spec;s.flight.vel=s.vel;s.flight.pos=s.p;
      s.contact.owner=actor;s.contact.team=actor.team;
      s.frames=id==='angleShooter'?spec.flightFrames:(spec.maxFlightSeconds||2.2)*60;
      s.inkCost=resolveSubForThrow(actor,actor.weaponRunner?.s3SubHold,SUB)?.inkCost;
      return;
      }
      s.advance=(state,dt)=>{advanceInitialSubFlight(state.flight,dt);state.p.addScaledVector(state.vel,dt);};
      if(id==='torpedo')s.stopBefore=state=>state.age+1e-10>=frameSeconds(spec.findStartFrames)&&!!findTorpedoTarget(api,state.flight);
      s.contactAt=state=>{
        let world=G.physics.segment(state.prev,state.p,state.hit);
        const radius=id==='angleShooter'?spec.collisionRadius:.2;
        const stand=coolerSegmentContact(this,state.prev,state.p,radius);
        if(stand&&(!world?.hit||stand.distance<world.dist))world={hit:true,point:stand.point,normal:stand.normal,dist:stand.distance,s3Tacticooler:true};
        const target=NO_FLIGHT_ACTOR_CONTACT.includes(id)?null:contactActor(api,state.contact,state.prev,state.p,id==='angleShooter'?spec.collisionRadius:.22);
        if(target&&(!world?.hit||target.distance<world.dist)){
          state.p.lerpVectors(state.prev,state.p,target.t);state.normal.copy(state.up);return true;
        }
        if(!world?.hit)return false;
        state.p.copy(world.point).addScaledVector(world.normal,world.s3Tacticooler?radius+.03:.03);
        state.normal.copy(world.normal);return true;
      };
    },true);
  };

  // Native WeaponRunner owns ink payment and release timing. Suppress a second
  // Torpedo before the runner reaches that payment site while the first remains
  // in flight; the throw hook above also guards direct calls that bypass inputs.
  const nativeRunnerUpdate=WeaponRunner.prototype.update;
  const nativeRunnerReset=WeaponRunner.prototype.reset;
  if(nativeRunnerReset)WeaponRunner.prototype.reset=function(...args){this.s3FizzyCharge=null;return nativeRunnerReset.apply(this,args);};
  WeaponRunner.prototype.update=function(dt,input,...args){
    const actor=this.a;
    if(actor?.weapon?.sub==='inkMine'&&G.projectiles&&ownerMayHaveMine(G.projectiles,actor))for(const placed of entityList(G.projectiles))if(!placed.dead&&placed.owner===actor&&placed.subId==='inkMine'&&placed.phase==='deployed')syncObjectAttachment(api,placed);
    if(!actor?.remote&&(
      actor?.weapon?.sub==='torpedo'&&hasActiveTorpedo(G.projectiles,actor)||
      actor?.weapon?.sub==='inkMine'&&!canPlaceInkMine(G.projectiles,actor,G.level)||
      actor?.weapon?.sub==='beakon'&&(!actor.grounded||!finite3(actor.pos)))){
      this.s3FizzyCharge=null;
      this.s3SubHold=0;this.s3SubReady=null;this.aimingSub=false;
      const suppressed=input?{...input,sub:false,subReleased:false}:input;
      return nativeRunnerUpdate.call(this,dt,suppressed,...args);
    }
    if(actor?.weapon?.sub!=='fizzy'||actor.remote){
      if(this.s3FizzyCharge){this.s3FizzyCharge=null;this.s3SubHold=0;}
      return nativeRunnerUpdate.call(this,dt,input,...args);
    }
    const intent=actor.intent||{},move=intent.move||{},yaw=actor.aimYaw||0,pitch=actor.aimPitch||0;
    const mx=move.x||0,mz=move.z||0,mag=Math.hypot(mx,mz),jump=!!intent.jump;
    let state=this.s3FizzyCharge;
    if(!state)this.s3FizzyCharge=state={jump:false,moveX:0,moveZ:0,moveMag:0,yaw,pitch,queue:0,aimCooldown:0};
    const held=!!input?.sub;
    const previousHold=this.s3SubHold||0;
    let drained=0;
    if((previousHold>0||this.aimingSub||this.s3SubReady?.pending)&&
        (held||input?.subReleased||this.s3SubReady?.pending)&&dt>0&&Number.isFinite(dt)){
      drained=Math.min(state.queue,FIZZY_ACCEL.drainPerSecond*dt);
      state.queue-=drained;this.s3SubHold=previousHold+drained/60;
    }
    const result=nativeRunnerUpdate.call(this,dt,input,...args);
    const admitted=held&&dt>0&&(this.s3SubHold||0)>previousHold+drained/60+1e-10;
    state.aimCooldown=Math.max(0,state.aimCooldown-Math.max(0,dt||0));
    if(admitted){
      if(jump&&!state.jump)state.queue=Math.min(FIZZY_ACCEL.queue,state.queue+FIZZY_ACCEL.jump);
      if(mag>FIZZY_ACCEL.moveDeadzone&&
          (state.moveMag<=FIZZY_ACCEL.moveDeadzone||
           (mx*state.moveX+mz*state.moveZ)/(mag*state.moveMag)<FIZZY_ACCEL.turnDot))
        state.queue=Math.min(FIZZY_ACCEL.queue,state.queue+FIZZY_ACCEL.stick);
      if(dt>0&&Number.isFinite(dt)){
        const dyaw=Math.atan2(Math.sin(yaw-state.yaw),Math.cos(yaw-state.yaw));
        if(Math.hypot(dyaw,pitch-state.pitch)/dt>=FIZZY_ACCEL.aimRate&&state.aimCooldown<=0){
          state.queue=Math.min(FIZZY_ACCEL.queue,state.queue+FIZZY_ACCEL.aim);state.aimCooldown=FIZZY_ACCEL.aimCooldown;
        }
      }
      // Wiki's queued bonuses begin on the input frame itself. Existing queue
      // credit consumed above still shares this frame's 2.5F/source-frame cap.
      const immediate=Math.min(state.queue,Math.max(0,FIZZY_ACCEL.drainPerSecond*dt-drained));
      state.queue-=immediate;this.s3SubHold+=immediate/60;
    }
    state.jump=jump;state.moveX=mx;state.moveZ=mz;state.moveMag=mag;state.yaw=yaw;state.pitch=pitch;
    if(!held&&!input?.subReleased&&!this.s3SubReady?.pending&&!this.aimingSub){
      if(!this.s3SubHold)this.s3FizzyCharge=null;
      else state.queue=0;
    }
    return result;
  };

  const nativeUpdate=Projectiles.prototype.update;
  Projectiles.prototype.update=function(dt,...args){
    const result=nativeUpdate.call(this,dt,...args);
    if(!(dt>0)||!Number.isFinite(dt))return result;
    this._s3SubAccumulator=Math.min(.25,(this._s3SubAccumulator||0)+dt);
    let steps=0;
    while(this._s3SubAccumulator+1e-10>=STEP&&steps<8){
      tickObjects(api,this,STEP);this._s3SubAccumulator-=STEP;steps++;
    }
    return result;
  };

  const nativeClear=Projectiles.prototype.clear;
  Projectiles.prototype.clear=function(...args){
    clearTorpedoSplashes(this);
    for(const object of [...this._s3SubObjects||[]])removeObject(api,this,object,true);
    this._s3SubObjects=[];this._s3SubAccumulator=0;
    mineOwners.set(this,{list:this._s3SubObjects,counts:new WeakMap()});delete this._s3SubSnapshots;
    clearSubTrajectory(this);
    markBirths.delete(this);
    api.G.s3Beakons=[];
    for(const actor of api.G.actors||[])if(actor?.s3){delete actor.s3.toxicMistSlowUntil;delete actor.s3.toxicMistScale;delete actor.s3.toxicMistJumpScale;}
    objectHitSeen.clear();beaconResultSeen.clear();statusEventSeen.clear();
    return nativeClear.apply(this,args);
  };

  // Reuse the existing Bubbler/Ink Vac first-contact lane. Splash Wall blocks
  // hostile sweeps; source-mapped destructible sub targets are Sprinkler,
  // Beakon and a locked Torpedo. Ink Mine targetability is unverified.
  const barrier=Projectiles.prototype.kitBarrierCandidate;
  Projectiles.prototype.kitBarrierCandidate=function(p,start,end){
    const original=barrier?.call(this,p,start||p?.prev,end||p?.pos);
    const custom=customObjectCandidate(api,this,p,start||p?.prev,end||p?.pos);
    if(!custom)return original;
    if(!original||custom.distance<original.distance)return custom;
    return original;
  };

  const nativeMove=WeaponRunner.prototype.moveSpeed;
  WeaponRunner.prototype.moveSpeed=function(...args){
    return nativeMove.apply(this,args)*toxicMistScale(this.a);
  };

  const nativeMovementStep=Actor?.prototype?._integrateMovementStep;
  if(nativeMovementStep)Actor.prototype._integrateMovementStep=function(dt,isSquid,jumped,...args){
    const s=this.s3;
    if(jumped&&s?.toxicMistSlowUntil>(G.time||0)&&this.vel){
      this.vel.y*=s.toxicMistJumpScale||ALL_SUB_SPECS.toxicMist.jumpScale;
    }
    return nativeMovementStep.call(this,dt,isSquid,jumped,...args);
  };

  api.replaySub=event=>replaySub(api,event);
  api.getSubBeakons=(team=null)=>entityList(G.projectiles).filter(o=>{
    if(!o||o.dead||o.subId!=='beakon'||o.phase!=='deployed'||!(o.usesLeft>0)||(team!==null&&o.team!==team))return false;
    syncObjectAttachment(api,o);return true;
  });
  api.useSubBeakon=(actor,beacon,stage='land')=>useSubBeakon(api,actor,beacon,stage);
  Object.defineProperty(Projectiles.prototype,INSTALL,{value:true,configurable:false});
  return api;
}

export default installAllSubs;

