import {zipcasterArrivalPosition,zipcasterWallContact} from './zipcaster-arrival.mjs';
import {nativeSpecialActionDeviceContact as readSpecialActionContact,nativeSpecialPassiveDeviceContact as readSpecialPassiveContact} from './special-action-device-contact.mjs';
import {rainmakerDeviceIdentity} from './ranked/rainmaker-device-contact.mjs';
import {sealNativeSpecialWorldDeviceBirth,nativeSpecialWorldDeviceContact as readSpecialWorldContact} from './special-world-device-contact.mjs';
import {catalogueActionReceipt} from '../../network-replication/catalogue-action-receipt.mjs';
import {nativeCatalogueSpecialActivation} from './special-replay-admission.mjs';
import { admitDeviceHit } from '../../network-replication/combat-provenance.mjs';
import { isNativeDeviceProbe } from '../../network-replication/native-device-probe.mjs';
import {deferNativeDeviceHit} from '../../network-replication/device-hit-pending.mjs';
import {validSpecialWorldPayload,admitsRemoteWorldBirth,CHUMP_DECOY_COUNT,CHUMP_FLIGHT_FRAMES,chumpLaunchDelay,chumpDuration} from './special-world-payload.mjs';
// Additional Splatoon 3 special actions for the public INKWAVE runtime.
//
// Reference: Leanny/splat3 11.3.0 tables at 7280ff9cde8bb1c5dcef46c700c326471584d2e6,
// under data/parameter/1130/weapon/WeaponSp{MultiMissile,Jetpack,NiceBall,
// UltraStamp,SuperHook,MicroLaser,Chariot,TripleTornado,Firework,EnergyStand,
// ShockSonar,Pogo,Skewer}.game__GameParameterTable.json. The extracted tables
// establish each action family and several lifetimes, ranges and damage entries;
// the world-unit conversion and incomplete attack curves are explicitly marked
// calibration below. This is playable implementation coverage, not a claim of
// full Nintendo-frame parity. The caller provides the real Actor and Projectiles.
//
// Authority boundaries: ordinary damaging rounds are pushed to the native
// Projectiles list; direct/radius hits use Projectiles.applyHit; all ground ink
// goes through G.paint.splat with owner claims. Special-owned devices tick at the
// Projectiles fixed 60 Hz update and survive owner death where they were deployed.
// Replayed `all:special` events present remote actions; object-hit proposals
// may change local-owned device HP after the catalogue owner/life gate.

import { gearCurve } from './gear.mjs';
import { specialProjectileFlight as sourceFlight, configureSpecialProjectile, stepSpecialProjectileForces, specialProjectileOptions, INKJET_RANGE, INKJET_SPEED } from './special-projectile-flight.mjs';
import { registerReplicaRetirement } from './replica-retirement.mjs';
import { validDamageGroup } from './final-damage.mjs';
import { disposeInkVac, inkVacAbsorbCandidate, inkVacState, inkVacChargeFromDamage, restoreNativeInkVacProbe } from './kit-ink-vac.mjs';
import { endTrizooka, TRIZOOKA } from './kit-trizooka.mjs';
import { beginZipcasterArmor, arriveZipcasterArmor, updateZipcasterArmor, clearZipcasterArmor } from './zipcaster-armor.mjs';
import { objectDamageScale, objectDamageRow, withObjectDamageCause } from './sub-resistance.mjs';
import { objectShredderEquipped, withObjectHitGear } from './object-gear.mjs';
import { specialGaugeLocked, startSpecialGauge, endSpecialGauge, startHeldSpecialGauge, SPECIAL_GAUGE_FRAMES } from './tacticooler-gauge.mjs';
import { specialDeviceFlight, specialDeviceLaunchOrigin, settleSpecialDeviceContact,screenRunningDelta, stepSpecialDeviceFlight, deviceBelowWorld } from './special-device-flight.mjs';
import { wailSpeakerOrigin, WAIL_PAIR_WARNING_FRAMES } from './wail-speakers.mjs';
import { activeSpecialGaugeState, syncActiveSpecialGauge, startActiveSpecialGauge, endActiveSpecialGauge, clearActiveSpecialGauges } from './active-special-gauge.mjs';
import { kitTrizookaSteppedBands, kitTrizookaGhost } from './trizooka-collision.mjs';
import { configureCrabProjectile, paintCrabFlight, crabShooterDamage, withCrabImpactPaint, startCrabWallDrop } from './crab-tank-projectile.mjs';
import { CRAB_TANK_RIG, crabTankShotGeometry } from './crab-tank-aim.mjs';
import { SPECIAL_DEVICES } from './special-presentation.mjs';
import { updateCrabSplashVisuals, clearCrabSplashVisuals } from './crab-tank-splash-visual.mjs';
import { installSpecialTrajectory, specialTrajectoryAimReady } from './special-trajectory.mjs';
import { applySplatBombKnockback } from './sub-special-fidelity.mjs';

const INSTALL = Symbol.for('inkwave.s3.all-specials.install.v1');
const FPS = 60, MAX_STAMP_RADIUS = 3.74;
export const BOOYAH_HOVER_HEIGHT = 3.75;
// 11.3.0 WeaponSpMultiMissile: PlayerParam MoveVelLimitSearching=0.048, JumpVelLimitSearching=0.06;
// BlastParam.KnockBackParam={Accel:700,Bias:0.8,Distance:8}; RiseBaseSpeedComeUnderRate=0.9.
export const TENTA_SEARCH_MOVE_SPEED = 0.048 * FPS;
export const TENTA_SEARCH_JUMP_VEL = 0.06 * FPS;
export const TENTA_KNOCKBACK = Object.freeze({ accel: 700, bias: 0.8, distance: 8.0 });
const TENTA_RISE_TIME = 0.70, TENTA_CRUISE_SPEED = 24, TENTA_DROP_DURATION = 1.0, TENTA_MISSILE_LIFE = 6.0;
// Ultra Stamp held-ZR advance (calibrated; see moveActor 'stamp').
const STAMP_HOLD_FORWARD_RATE = 1, STAMP_HOLD_TURN_RATE = Math.PI;
// Community verification: Wail aims at the target's position 0.5 seconds ago.
// https://wikiwiki.jp/splatoon3mix/ブキ/スペシャルウェポン/メガホンレーザー5.1ch
const WAIL_TRACK_DELAY = .5;
// Nintendo 2.0.0: Zipcaster main-weapon ink consumption is 67% of normal.
// Keep affordability and debit in the native runner on the same reduced costs,
// after its equipped Ink Saver (Main) modifiers have already been applied.
// https://support.nintendo.com/jp/switch/software_support/av5ja/200.html
const ZIPCASTER_MAIN_INK_RATE = .67;
// j1%'s independently observed successful-hook minimum is 20F, distinct from
// its 45F miss interval (Ver.5.0.0 table). The 11.3.0 extract still contains
// ShotFailedIntervalFrm=20, but that field's native phase meaning is unresolved.
// Do not shorten failed-hook recovery or skip flight/pull/arrival wait.
// https://note.com/j1per/n/ne7085d9350ef
const ZIPCASTER_MIN_HOOK_INTERVAL = 20 / FPS;
// S3 verification Wiki, Splattercolor Screen (11.2.0 table): 40 contact HP,
// one hit per 60F. WallDepth=.25 is from the pinned 11.3.0 Chimney table.
// https://wikiwiki.jp/splatoon3mix/ブキ/スペシャルウェポン/スミナガシート#spec
const SCREEN_CONTACT_INTERVAL = 60 / FPS, SCREEN_HALF_DEPTH = .25 / 2;
// 11.3.0 Chimney WallParam.SplashSpawnPosition, in sheet-local coordinates.
const SCREEN_SPLASH_POSITIONS=Object.freeze([[-5,4.5,.85],[7,5,.25],[-3,4,1.25],[1,4,1.5],
  [11,6.5,-2],[3,4,1.25],[9,6.5,-.6],[-9,6.5,-.6],[-1,4,1.5],[-7,5,.25],[5,4.5,.85],[-11,6.5,-2]]);
const q2 = n => Math.round(n * 100) / 100;
const q3 = n => Math.round(n * 1000) / 1000;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const finite3 = p => p && finite(p.x) && finite(p.y) && finite(p.z);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const SPECIALS = Object.freeze({
  tentaMissiles: { name: 'Tenta Missiles', source: 'WeaponSpMultiMissile', duration: 10, radius: 4.25, paintRadius: 3.15, near: 150, far: 30, status: '11.3.0 table: 150/50/30 at 1.1/2.1/4.25; paint radius 3.15/3.465/3.78; source launch counts 10/5/4 by target bucket and 4F missile interval; up to5-target selection and 600F aim window from gameplay reference, reticle geometry calibrated' },
  inkjet: { name: 'Inkjet', source: 'WeaponSpJetpack', duration: [7.5, 8, 8.5], radius: 5, paintRadius: 3.2, near: 50, far: 30, direct: 120, status: '11.3.0 table: 50/30 at 2.55/5, paint radius 3.2/3.6/4 and damage radii ×1/1.15/1.3 by Special Power Up; 450/480/510F; 120 direct is community-reported, flight tuning calibrated' },
  booyahBomb: { name: 'Booyah Bomb', source: 'WeaponSpNiceBall', duration: 10, radius: 12.6, paintRadius: 13.5, near: 0, far: 0, status: '11.3.0 table: 4700 armor; auto charge .002/.006/.01 per frame, self cheer .077, ally charge .088/.044/.022/.011 per cheerer, gauge credit 6/3/2/1/.5 and max15, blast radius 12.6, paint radius 13.5, paint span 6F. 3.3 damage/frame is community-reported; blast growth and charge inputs calibrated' },
  ultraStamp: { name: 'Ultra Stamp', source: 'WeaponSpUltraStamp', duration: [7.5, 9.5, 11], radius: 8, paintRadius: 5, near: 40, far: 40, status: '11.3.0 table: swing splash 40 at 4; throw 220/60 at 3.6/8, paint 5, 450/570/660F; 100 contact is community-reported and action hitboxes are calibrated' },
  zipcaster: { name: 'Zipcaster', source: 'WeaponSpSuperHook', duration: 10, radius: 6, paintRadius: 1.4, near: 45, far: 35, status: '11.3.0 table: 1.5× ink capacity and .15/.1305/.12 per-second costs; ink reserve owns duration (10s at AP0, 12.5s at AP57). SpecialTotalFrame540 role unresolved, not an active cutoff. Hook blast45/35 at5.25/6; pull/flight mapping still calibrated' },
  killerWail: { name: 'Killer Wail 5.1', source: 'WeaponSpMicroLaser', duration: [252/60, 292/60, 312/60], radius: 27, paintRadius: 0, near: 3.5, far: 3.5, status: '11.3.0 table: 36F charge, 35 raw every 5F, 180/220/240F laser lifetime, 20F after-wait and dual launch; world conversion/lock geometry calibrated' },
  crabTank: { name: 'Crab Tank', source: 'WeaponSpChariot', duration: [8, 9.5, 11], radius: 4.8, paintRadius: 4.5, near: 30, far: 30, direct: 50, status: '11.3.0 PvP: 20F shooter/cannon start and ball exit, shooter first12F/term90F/bias.2, cannon no-shot32F, 500 armor, 480/570/660F, no shots in final25F; retained unverified defaults/model: terminal4F, cannon repeat75F/speed18, ball paint.9/speed8.5, steering and interpolation; see crab source audit' },
  reefslider: { name: 'Reefslider', source: 'WeaponSpSkewer', duration: 158/FPS, radius: 14.9, paintRadius: 7.51, near: 220, far: 70, status: '11.3.0 table: 38F grounded startup, invulnerability from25F, movement54F/cancel after15F, recovery28F and player collision radius.8; blast/contact220/70, SPU damage×1/1.1/1.2 and paint7.51/8.26/9.012; trajectory calibrated' },
  tripleInkstrike: { name: 'Triple Inkstrike', source: 'WeaponSpTripleTornado', duration: 6, radius: 7.7, paintRadius: 7, near: 37.5, far: 37.5, status: '11.3.0 table: 360F, 7.7 damage radius, 7 paint and 50F spread; 37.5 per 5F from public mechanics, marker flight calibrated' },
  superChump: { name: 'Super Chump', source: 'WeaponSpFirework', duration: 10.583, radius: 6, paintRadius: 3.5, near: 70, far: 35, status: '11.3.0 table: 70/35 at 3.6/6, paint radius 3.5/3.8/4.1 and damage radii ×1/1.1/1.2 by Special Power Up; decoy HP 60, 108F flight, 210F burst and 635F special; count/spread calibrated' },
  krakenRoyale: { name: 'Kraken Royale', source: 'WeaponSpCastle', duration: [8, 9, 10], radius: 2.65, paintRadius: 1.2, near: 60, far: 60, status: '11.3.0 table: charge cancellable through34F, charge35F, dash35F, jump60, and 480/540/600F; charge-release direction/hitbox calibration remains' },
  splattercolorScreen: { name: 'Splattercolor Screen', source: 'WeaponSpChimney', duration: 11.333, radius: 15, paintRadius: 0, near: 40, far: 40, status: '11.3.0 table: 60F startup, 560F running, 60F closing; touch 400 raw, mark 120F, saturation 360F; moving-wall scale calibrated' },
  waveBreaker: { name: 'Wave Breaker', source: 'WeaponSpShockSonar', duration: 6.5, radius: [20, 24, 27], paintRadius: 0, near: 45, far: 45, status: '11.3.0 table: pulses at 90/240/390F; wiki device lifetime ~6.5s, each wave ~2.67s, 8s tracking; 480 device HP, 30 contact damage/0.5s, 45F generator mark and 160/192/216F wave travel; ground mapping calibrated' },
});
const IDS = new Set(Object.keys(SPECIALS));
const descriptions = Object.freeze({
  tentaMissiles: { radius: 4.25, paintRadius: 3, damageMax: 150, damageMin: 30, directDamage: 150, splashBands: [[1.1, 150], [2.1, 50], [4.25, 30]] },
  inkjet: { radius: 5, paintRadius: 3.2, damageMax: 50, damageMin: 30, directDamage: 120, splashBands: [[2.55, 50], [5, 30]] },
  // The table omits NiceBall's damage. The community mechanics reference
  // reports 3.3 damage/frame; runtime keeps the distinct damage tick explicit.
  booyahBomb: { radius: 12.6, paintRadius: 13.5, damageMax: 0, damageMin: 0, directDamage: 0, splashBands: [[12.6, 0]] },
  ultraStamp: { radius: 8, paintRadius: 5, damageMax: 220, damageMin: 60, directDamage: 220, splashBands: [[3.6, 220], [8, 60]] },
  zipcaster: { radius: 6, paintRadius: 1.4, damageMax: 45, damageMin: 35, directDamage: 45, splashBands: [[5.25, 45], [6, 35]] },
  killerWail: { radius: 27, paintRadius: 0, damageMax: 3.5, damageMin: 3.5, directDamage: 3.5, splashBands: [[27, 3.5]] },
  crabTank: { radius: 4.8, paintRadius: 4.5, damageMax: 30, damageMin: 30, directDamage: 50, splashBands: [[4.8, 30]] },
  reefslider: { radius: 14.9, paintRadius: 7.51, damageMax: 220, damageMin: 70, directDamage: 220, splashBands: [[9, 220], [14.9, 70]] },
  tripleInkstrike: { radius: 7.7, paintRadius: 7, damageMax: 37.5, damageMin: 37.5, directDamage: 37.5, splashBands: [[7.7, 37.5]] },
  superChump: { radius: 6, paintRadius: 3.5, damageMax: 70, damageMin: 35, directDamage: 70, splashBands: [[3.6, 70], [6, 35]] },
  krakenRoyale: { radius: 2.65, paintRadius: 1.2, damageMax: 60, damageMin: 60, directDamage: 60, splashBands: [[2.65, 60]] },
  splattercolorScreen: { radius: 15, paintRadius: 0, damageMax: 40, damageMin: 40, directDamage: 40, splashBands: [[15, 40]] },
  waveBreaker: { radius: 27, paintRadius: 0, damageMax: 45, damageMin: 45, directDamage: 45, splashBands: [[27, 45]] },
});

const activeStampActors = new Set();
const actorStates = new WeakMap();
function setActorState(actor,state){if(state?.id==='ultraStamp')activeStampActors.add(actor);else activeStampActors.delete(actor);actorStates.set(actor,state);}
function deleteActorState(actor){activeStampActors.delete(actor);return actorStates.delete(actor);}
const booyahAfterArmor = new WeakMap();
const runtimes = new WeakMap();
const replaySeen = new WeakMap();
const nativeScreens=new WeakMap();
const tentaGroundCache=new WeakMap();
const SEEN_LIMIT = 384;
const EMPTY_ACTORS = Object.freeze([]);
const STAMP_THROW_WRAPPED = Symbol('s3StampThrowWrapped');
const _stampThrowScratch = { system: null, game: null, p: null, savedActors: null, impactPoint: null };
let activeStampThrow = null;
const _stampBlastScratch = { system: null, rt: null, p: null, at: null };
let activeStampBlast = null;
function wrapStampThrowDefense(fn){
  if(typeof fn!=='function'||fn[STAMP_THROW_WRAPPED])return fn;
  const wrapped=function(...dArgs){
    const ctx=activeStampThrow;
    if(!ctx||ctx.system!==this)return fn.apply(this,dArgs);
    const game=ctx.game,savedActors=ctx.savedActors,prevActors=game.actors;
    game.actors=savedActors;
    try{
      const res=fn.apply(this,dArgs);
      if(res?.point&&dArgs[0]===ctx.p){
        const origOnHit=res.onHit;
        res.onHit=function(...hArgs){
          ctx.impactPoint=res.point.clone();
          const prevA=game.actors;game.actors=savedActors;
          try{return origOnHit?.apply(this,hArgs);}finally{game.actors=prevA;}
        };
      }
      return res;
    }finally{game.actors=prevActors;}
  };
  wrapped[STAMP_THROW_WRAPPED]=true;
  return wrapped;
}
function wrapStampThrowBlast(fn){
  if(typeof fn!=='function'||fn[STAMP_THROW_WRAPPED])return fn;
  const wrapped=function(bp,at,...bArgs){
    const ctx=activeStampThrow;
    if(!ctx||ctx.system!==this)return fn.call(this,bp,at,...bArgs);
    if(bp===ctx.p&&at&&!ctx.impactPoint)ctx.impactPoint=at.clone();
    const game=ctx.game,prevActors=game.actors;game.actors=ctx.savedActors;
    try{return fn.call(this,bp,at,...bArgs);}finally{game.actors=prevActors;}
  };
  wrapped[STAMP_THROW_WRAPPED]=true;
  return wrapped;
}
const SPECIAL_ROUND_FIELDS = Object.freeze(['s3AllSpecial','s3AllSpecialPaintRadius','s3AllSpecialActivation','s3AllSpecialSeed','s3DamageReduce','s3StampPierced',
  's3TentaWire','s3TentaTarget','s3TentaTargetActor','s3TentaTargetLife','s3TentaAge','s3TentaDescending','s3TentaDirection','s3TentaLaunchedAt','s3TentaOffsetX','s3TentaOffsetZ','s3TentaDropAt','s3TentaDropDuration','s3TentaOriginY','s3AllSpecialMode','s3PaintNoSpecial',
  's3SpecialPowerAP','s3AllSpecialCrossPaintRadius','s3AllSpecialCrossPaintLength','s3AllSpecialSplashAroundRadius','s3AllSpecialSplashAroundCount',
  's3AllSpecialSplashAroundOffsetY','s3AllSpecialSplashAroundVelocityMin','s3AllSpecialSplashAroundVelocityMax','s3AllSpecialSplashAroundPitchMin',
  's3AllSpecialSplashAroundPitchMax','s3AllSpecialTrailPaintWidth','s3AllSpecialTrailPaintDepthScale','s3AllSpecialTrailPaintSpanFrames',
  's3AllSpecialFlight','s3AllSpecialFlightCarry','s3CrabFlightPaint']);
const specialRoundTagged = new WeakSet();
function tagSpecialRound(p) { if (p) specialRoundTagged.add(p); return p; }

function vecArray(v) {
  return v && [v.x, v.y, v.z].every(finite) ? [q2(v.x), q2(v.y), q2(v.z)] : null;
}
function normalizedSeed(seed) { return Number.isSafeInteger(seed) && seed >= 0 ? seed >>> 0 : 0; }
function actorLife(actor) { return Math.max(Number(actor?.netLife)||0,Number(actor?.net?.lastLife)||0); }
// General armor law: a single attack penetrates only its amount above 100;
// Booyah's individual mechanics page reports an 80 HP cap. Its uncertain
// break grace and Sub Resistance interaction are deliberately not invented.
// https://wikiwiki.jp/splatoon3mix/システム詳細仕様#he35f781
// https://wikiwiki.jp/splatoon3mix/ブキ/スペシャルウェポン/ナイスダマ
function booyahArmorPenetration(state,victim,amount,attacker){
  const through=total=>Math.min(80,Math.max(0,total-100)),group=victim.s3PendingHitGroup;
  if(!attacker||typeof attacker!=='object'||!validDamageGroup(group))return through(amount);
  const attackers=state.booyahArmorGroups||=new WeakMap();
  let era=attackers.get(attacker);
  if(!era||era.owner!==attacker.owner||era.life!==actorLife(attacker)){
    era={owner:attacker.owner,life:actorLife(attacker),groups:new Map()};attackers.set(attacker,era);
  }
  const before=era.groups.get(group)||0,after=before+amount;
  if(era.groups.size>=128&&!era.groups.has(group))era.groups.delete(era.groups.keys().next().value);
  era.groups.set(group,after);return through(after)-through(before);
}
function seedUnit(seed, salt = 0) {
  let x = (normalizedSeed(seed) ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d); x ^= x >>> 15; x = Math.imul(x, 0x846ca68b); x ^= x >>> 16;
  return q3((x >>> 0) / 0xffffffff);
}
function nextSeed(state) {
  state.seed = (Math.imul(state.seed >>> 0, 1664525) + 1013904223) >>> 0;
  return state.seed;
}
function activationSerial(actor) {
  actor._s3AllSpecialActivation = ((actor._s3AllSpecialActivation || 0) + 1) % 1000000000;
  if (!actor._s3AllSpecialActivation) actor._s3AllSpecialActivation = 1;
  return actor._s3AllSpecialActivation;
}
function emitAction(rt, actor, id, serial, action, pos, target = null, seed = 0, extra = {}) {
  const at = vecArray(pos), to = target ? vecArray(target) : null;
  if (!at) return null;
  const e = { actor, id, activation: serial, action, pos: at, seed: normalizedSeed(seed) };
  if (to) e.target = to;
  for (const [key, value] of Object.entries(extra)) {
    if (finite(value) || typeof value === 'string' && value.length <= 32 || typeof value === 'boolean') e[key] = value;
  }
  rt.api.emit?.('all:special', e);
  return e;
}
function upDirection(THREE) { return new THREE.Vector3(0, 1, 0); }
function inputEdges(actor, state) {
  const it = actor.intent || {};
  const fire = !!it.fire, sub = !!it.sub, jump = !!it.jump, squid = !!it.squid, booyah=!!it.booyah;
  const h = state.held || (state.held = { fire: false, sub: false, jump: false, squid: false, booyah: false });
  const e = state.edges || (state.edges = { fire: false, fireUp: false, sub: false, subUp: false, jump: false, squid: false, booyah: false });
  e.fire = fire && !h.fire; e.fireUp = !fire && h.fire;
  e.sub = sub && !h.sub; e.subUp = (!sub || it.subTouchEnd === 1) && h.sub;
  e.jump = jump && !h.jump; e.squid = squid && !h.squid;
  e.booyah = booyah && !h.booyah;
  h.fire = fire; h.sub = sub; h.jump = jump; h.squid = squid; h.booyah = booyah;
  return e;
}
function aimDirection(rt, actor, out) {
  out.copy(actor.aimPoint || actor.pos).sub(actor.pos);
  if (out.lengthSq() < 4 || out.dot(actor.aimDir) < 0) out.copy(actor.aimDir);
  if (out.lengthSq() < 1e-9) out.set(Math.sin(actor.aimYaw || 0), 0, Math.cos(actor.aimYaw || 0));
  return out.normalize();
}
function aimPoint(rt, actor, range = 22, out = rt.v0) {
  const dir = aimDirection(rt, actor, rt.v1);
  const origin = out.set(actor.pos.x, actor.pos.y + 1.05, actor.pos.z);
  let distance = range;
  const target = actor.aimPoint;
  if (target && [target.x,target.y,target.z].every(finite)) {
    const aimDistance = origin.distanceTo(target);
    if (aimDistance >= 2) distance = Math.min(range, aimDistance);
  }
  const hit = rt.hit;
  if (rt.api.G.physics?.raycast) {
    const ray = rt.api.G.physics.raycast(origin, dir, distance, hit, true);
    if (ray?.hit && ray.point && [ray.point.x,ray.point.y,ray.point.z].every(finite)) return out.copy(ray.point);
  }
  return out.addScaledVector(dir, distance);
}
function groundAt(rt, point, out = rt.v2) {
  out.copy(point);
  if (rt.api.G.physics?.raycast) {
    // The caller may use rt.v3 as its output, so the probe cannot share it.
    const from = (rt.groundProbe ||= point.clone()).copy(point); from.y += .25;
    // Preserve an already contacted surface before considering a distant floor.
    // A broad ray from 24 WU above could jump to an unrelated upper storey.
    let result = rt.api.G.physics.raycast(from, rt.down, .5, rt.hit, true);
    if(!result?.hit){from.copy(point);from.y+=.25;result=rt.api.G.physics.raycast(from,rt.down,60,rt.hit,true);}
    if (result?.hit && result.point && [result.point.x,result.point.y,result.point.z].every(finite)) return out.copy(result.point).addScaledVector(result.normal || rt.up, .08);
  }
  const g = rt.api.G.level?.groundHeight?.(point.x, point.z, point.y + .25);
  if (finite(g)) out.y = g + .08;
  else if (out.y < .08) out.y = .08;
  return out;
}
function specialDescription(id, ap = 0) {
  const source = descriptions[id];
  if (!source) return null;
  let radius = source.radius, paintRadius = source.paintRadius;
  let scale = 1;
  if (id === 'tentaMissiles') paintRadius = gearCurve(ap, 3.15, 3.465, 3.78);
  if (id === 'inkjet') {
    paintRadius = gearCurve(ap, 3.2, 3.6, 4.0);
    scale = gearCurve(ap, 1, 1.15, 1.3);
  }
  if (id === 'reefslider') {
    paintRadius = gearCurve(ap, 7.51, 8.26, 9.012);
    scale = gearCurve(ap, 1, 1.1, 1.2);
  }
  if (id === 'superChump') {
    paintRadius = gearCurve(ap, 3.5, 3.8, 4.1);
    scale = gearCurve(ap, 1, 1.1, 1.2);
  }
  if (scale !== 1) radius *= scale;
  const splashBands = source.splashBands.map(([r, damage]) => [q3(r * scale), damage]);
  return { ...source, radius, paintRadius, splashBands };
}
function specialPaintParams(id,ap=0) {
  const desc=specialDescription(id,ap);
  const result={radius:desc?.paintRadius||0,crossRadius:0,crossLength:0,splashAroundRadius:0,splashAroundCount:0,
    splashAroundOffsetY:0,splashAroundVelocityMin:0,splashAroundVelocityMax:0,splashAroundPitchMin:0,splashAroundPitchMax:0,
    trailWidth:0,trailDepthScale:1,trailSpanFrames:1};
  if(id==='tentaMissiles'){result.crossRadius=gearCurve(ap,2,2,2);result.crossLength=gearCurve(ap,3,3,3);}
  if(id==='inkjet'){
    result.splashAroundRadius=gearCurve(ap,.63,.665,.7);result.splashAroundCount=10;result.splashAroundOffsetY=.3;
    result.splashAroundVelocityMin=gearCurve(ap,.49,.505,.52);result.splashAroundVelocityMax=gearCurve(ap,.33,.34,.35);
    result.splashAroundPitchMin=5;result.splashAroundPitchMax=30;
  }
  if(id==='superChump'){
    result.crossRadius=gearCurve(ap,2.5,2.75,3);result.crossLength=gearCurve(ap,2.5,2.75,3);
    result.splashAroundRadius=1.116;result.splashAroundCount=1;result.splashAroundVelocityMin=.64;result.splashAroundVelocityMax=.64;
    result.splashAroundPitchMax=45;
  }
  if(id==='reefslider'){
    result.splashAroundRadius=gearCurve(ap,1,1.1,1.2);result.splashAroundCount=15;result.splashAroundOffsetY=.3;
    result.splashAroundVelocityMin=gearCurve(ap,.6,.65,.7);result.splashAroundVelocityMax=gearCurve(ap,.7,.75,.8);
    result.splashAroundPitchMax=30;
  }
  if(id==='zipcaster'){
    result.crossRadius=1.4;result.crossLength=1.4;result.trailWidth=1;result.trailDepthScale=1.5;result.trailSpanFrames=2;
  }
  return result;
}
function stepSourceFlight(system,p,dt,step,game) {
  const source=p?.s3AllSpecialFlight;
  if(!source||!(dt>0)||!finite(dt))return step.call(system,p,dt);
  let carry=(p.s3AllSpecialFlightCarry||0)+dt,frames=Math.floor(carry*FPS+1e-8);
  p.s3AllSpecialFlightCarry=carry-frames/FPS;
  if(!frames)return false;
  for(let i=0;i<frames;i++){
    stepSpecialProjectileForces(p);
    // The source force is integrated once per source frame above. Disable the
    // native generic force pass for this substep so host render Hz cannot alter
    // the trajectory or apply the same force a second time.
    const grav=p.grav,drag=p.drag,straightTime=p.straight;
    p.grav=0;p.drag=0;p.straight=0;
    // The collision/damage owner consumes a source frame, even when a host
    // update contains several of them. Updating damage once per render left
    // fast and slow clients applying different decay at the same contact.
    if(p.s3AllSpecial==='crabTank'&&p.type==='shot'&&!p.ghost)p.damage=crabShooterDamage((p.age||0)+1/FPS);
    let done;
    if(p.s3AllSpecial==='ultraStamp'&&p.s3AllSpecialMode==='throw'&&!p.ghost&&Array.isArray(game?.actors)){
      const savedActors=game.actors;
      if(typeof system.kitDefenseCandidate==='function'&&!system.kitDefenseCandidate[STAMP_THROW_WRAPPED])system.kitDefenseCandidate=wrapStampThrowDefense(system.kitDefenseCandidate);
      if(typeof system._blastBurst==='function'&&!system._blastBurst[STAMP_THROW_WRAPPED])system._blastBurst=wrapStampThrowBlast(system._blastBurst);
      const prevThrow=activeStampThrow;
      const useScratch=!prevThrow;
      const ctx=useScratch?_stampThrowScratch:{system,game,p,savedActors,impactPoint:null};
      if(useScratch){ctx.system=system;ctx.game=game;ctx.p=p;ctx.savedActors=savedActors;ctx.impactPoint=null;}
      activeStampThrow=ctx;
      game.actors=EMPTY_ACTORS;
      let impactPoint=null;
      try{done=step.call(system,p,1/FPS);}finally{
        impactPoint=ctx.impactPoint;
        activeStampThrow=prevThrow;
        if(useScratch){ctx.system=null;ctx.game=null;ctx.p=null;ctx.savedActors=null;ctx.impactPoint=null;}
        game.actors=savedActors;p.grav=grav;p.drag=drag;p.straight=straightTime;
      }
      if(!p.owner?.remote&&typeof system?.applyHit==='function'){
        const pierced=(p.s3StampPierced ||= new Set());
        const segFrom=p.prev;
        let toX=p.pos.x,toY=p.pos.y,toZ=p.pos.z;
        if(done&&impactPoint){toX=impactPoint.x;toY=impactPoint.y;toZ=impactPoint.z;}
        else if(done&&system._fidelityCollision){
          const c=system._fidelityCollision,hit=c.boss||(c.world?.hit?c.world:null),len=segFrom.distanceTo(p.pos);
          if(hit&&len>1e-9){
            const dist=finite(hit.dist)?hit.dist:hit.point?segFrom.distanceTo(hit.point):len;
            const frac=clamp(dist/len,0,1);
            toX=segFrom.x+(p.pos.x-segFrom.x)*frac;toY=segFrom.y+(p.pos.y-segFrom.y)*frac;toZ=segFrom.z+(p.pos.z-segFrom.z)*frac;
          }
        }
        const dx=toX-segFrom.x,dy=toY-segFrom.y,dz=toZ-segFrom.z,lenSq=dx*dx+dy*dy+dz*dz;
        const hitRad=(Number(game.PLAYER?.radius)||.45)*.95+(Number(p.size)||.4);
        const rt=runtimes.get(system?.constructor);
        for(const e of savedActors){
          if(!e?.alive||e.team===p.team||pierced.has(e))continue;
          const cx=e.pos.x,cy=e.pos.y+(e.form==='squid'?.35:.75),cz=e.pos.z;
          const t=lenSq>1e-12?clamp(((cx-segFrom.x)*dx+(cy-segFrom.y)*dy+(cz-segFrom.z)*dz)/lenSq,0,1):0;
          const dist=Math.hypot(cx-(segFrom.x+t*dx),cy-(segFrom.y+t*dy),cz-(segFrom.z+t*dz));
          if(dist<=hitRad+.45){
            pierced.add(e);
            if(rt&&activeStampActors.has(e)){
              const vState=actorStates.get(e);
              if(vState?.id==='ultraStamp'){
                const segToVec=rt.v15.set(toX,toY,toZ);
                const guard=stampGuardCandidate(rt,p,segFrom,segToVec,e,vState);
                if(guard){guard.onHit?.();continue;}
              }
            }
            system.applyHit(p.owner,e,220,'ultraStamp');
            game.fx?.burst?.(e.pos,p.vel,p.owner?.color,{count:6,speed:3,size:.07});
          }
        }
      }
    }else{
      try{done=step.call(system,p,1/FPS);}finally{p.grav=grav;p.drag=drag;p.straight=straightTime;}
    }
    if(p.s3AllSpecial==='crabTank'&&p.s3CrabFlightPaint){
      const end=p.s3CrabFlightPaint.end.copy(p.pos);
      if(p.fidelityImpactActor)end.copy(p.prev).lerp(p.pos,p.fidelityImpactT);
      else if(done&&system._fidelityCollision){
        const c=system._fidelityCollision,hit=c.boss||(c.world?.hit?c.world:null),len=p.prev.distanceTo(p.pos);
        if(hit&&len>1e-9){const distance=finite(hit.dist)?hit.dist:hit.point?p.prev.distanceTo(hit.point):len;
          end.copy(p.prev).lerp(p.pos,clamp(distance/len,0,1));}
      }
      paintCrabFlight(game,p,end,(frames-i-1)/FPS);
    }
    if(done)return done;
  }
  return false;
}
function projectileDescriptor(id, ap=0) {
  const power=Number.isFinite(ap)?clamp(ap,0,57):0;
  const spec=specialDescription(id,power);
  if (!spec) return null;
  const paint=spec.paintRadius??spec.radius;
  const bands=spec.splashBands;
  return {
    id, wid:id, kind:id, name:SPECIALS[id].name,
    type:'blast', splashRadius:spec.radius, burstRadius:spec.radius,
    ...(['inkjet','tentaMissiles'].includes(id)?{specialPowerAP:power}:{}),
    impactRadius:Math.min(paint,MAX_STAMP_RADIUS),
    paintRadius:Math.min(paint,MAX_STAMP_RADIUS),splashDamageMax:spec.damageMax,
    splashDamageMin:spec.damageMin,damageMax:spec.damageMax,damageMin:spec.damageMin,
    directDamage:spec.directDamage,splashBands:bands,damageBands:bands,status:SPECIALS[id].status,
  };
}
function directProjectileDescriptor(id, radius) {
  return { ...projectileDescriptor(id), type: 'shot', splashRadius: 0,
    burstRadius: 0, splashBands: [], impactRadius: radius, paintRadius: radius };
}
function launch(rt, actor, id, origin, direction, opts = {}) {
  const system = rt.api.G.projectiles;
  if (!system?._new || !system?._push || actor.remote) return null;
  const ap=actorStates.get(actor)?.specialPowerAP||0;
  const descriptor=opts.directOnly?directProjectileDescriptor(id,opts.radius??.22):projectileDescriptor(id,ap),p=tagSpecialRound(system._new());
  configureSpecialProjectile(p,actor,id,origin,direction,opts,ap,descriptor);
  p.seed=seedUnit(opts.seed??nextSeed(actorStates.get(actor)||{seed:1}),0);
  Object.assign(p,{vis:.19,tail0:.55,tailK:.9,wob:.04,wobF:23,nose:.12,sats:2});
  p.s3PaintNoSpecial = true;
  const paint = specialPaintParams(id, ap);
  p.s3AllSpecialPaintRadius = opts.paintRadius ?? paint.radius ?? 0;
  p.s3AllSpecialCrossPaintRadius = paint.crossRadius;
  p.s3AllSpecialCrossPaintLength = paint.crossLength;
  p.s3AllSpecialSplashAroundRadius = paint.splashAroundRadius;
  p.s3AllSpecialSplashAroundCount = paint.splashAroundCount;
  p.s3AllSpecialSplashAroundOffsetY = paint.splashAroundOffsetY;
  p.s3AllSpecialSplashAroundVelocityMin=paint.splashAroundVelocityMin;
  p.s3AllSpecialSplashAroundVelocityMax=paint.splashAroundVelocityMax;
  p.s3AllSpecialSplashAroundPitchMin=paint.splashAroundPitchMin;
  p.s3AllSpecialSplashAroundPitchMax=paint.splashAroundPitchMax;
  p.s3AllSpecialTrailPaintWidth = paint.trailWidth;
  p.s3AllSpecialTrailPaintDepthScale = paint.trailDepthScale;
  p.s3AllSpecialTrailPaintSpanFrames = paint.trailSpanFrames;
  p.s3AllSpecialActivation = actorStates.get(actor)?.serial || 0;
  p.s3AllSpecialSeed = normalizedSeed(opts.seed || 0);
  if (opts.damageReduce) p.s3DamageReduce = { ...opts.damageReduce };
  if(id==='crabTank')configureCrabProjectile(p,opts.sequence||0);
  if(opts.tenta){
    const row=opts.tenta;p.s3TentaTarget=row.dest.clone();p.s3TentaTargetActor=row.target;p.s3TentaTargetLife=actorLife(row.target);
    p.s3TentaAge=0;p.s3TentaDescending=false;p.s3TentaDirection=direction.clone();p.s3TentaLaunchedAt=row.launchedAt;
    p.s3TentaOffsetX=finite(row.ox)?row.ox:0;p.s3TentaOffsetZ=finite(row.oz)?row.oz:0;
    p.s3TentaOriginY=finite(row.originY)?row.originY:origin.y;p.s3TentaDropAt=null;p.s3TentaDropDuration=TENTA_DROP_DURATION;
    p.s3TentaWire=[p.s3AllSpecialActivation,row.index,row.target.nid??-2,p.s3TentaTargetLife,...vecArray(row.dest)];
  }
  system._push(p);
  return p;
}
function paintStamp(rt, actor, point, radius, seed) {
  if (actor.remote || !rt.api.G.paint?.splat || !(radius > 0)) return 0;
  const at = rt.v4.copy(point), top = groundAt(rt, point, rt.v5);
  at.copy(top);
  const qRadius = Math.min(MAX_STAMP_RADIUS, radius), n = seedUnit(seed, 0);
  const area = rt.api.G.paint.splat(at, qRadius, actor.team, {
    seed: n, claimOwner: actor, claimMode: 'no-special',
  });
  if (finite(area) && area > 0) actor.addTurfNoSpecial?.(area);
  return finite(area) ? area : 0;
}
function paintDiskCentres(radius){
  const spacing=2.82,rowZ=spacing*Math.sqrt(3)/2;
  const maxCentre=Math.max(0,radius-MAX_STAMP_RADIUS),centres=[[0,0]];
  for(let row=-Math.ceil(maxCentre/rowZ);row<=Math.ceil(maxCentre/rowZ);row++){
    const z=row*rowZ,shift=row&1?spacing*.5:0;
    for(let col=-Math.ceil(maxCentre/spacing);col<=Math.ceil(maxCentre/spacing);col++){
      const x=col*spacing+shift;if((x||z)&&Math.hypot(x,z)<=maxCentre)centres.push([x,z]);
    }
  }
  if(maxCentre>0){// Doubling retains every previous angle; n-to-n+1 rephasing can remove painted cells.
    const count=6*2**Math.max(0,Math.ceil(Math.log2((2*Math.PI*maxCentre/spacing)/6)));for(let i=0;i<count;i++){const angle=2*Math.PI*i/count;centres.push([Math.cos(angle)*maxCentre,Math.sin(angle)*maxCentre]);}}
  return centres;
}
function paintDiskLayout(rt, point, radius, plan = null, cache = null) {
  // Tile in the nearby contact plane. Keeping every tile at the same world Y
  // leaves large holes on slopes; projecting each tile from above can instead
  // jump between disconnected floors. The short probe avoids both mistakes.
  const normal=rt.up.clone(), from=point.clone();from.y+=.25;
  const contact=rt.api.G.physics?.raycast?.(from,rt.down,.5,rt.hit,true);
  if(contact?.hit&&contact.normal?.y>.4)normal.copy(contact.normal).normalize();
  // Always probe again: moving floors and synchronous paint callbacks can
  // change the contact plane without changing the physics object identity.
  // Only the deterministic tiling work is retained by this blast object.
  const centres=plan || paintDiskCentres(radius);
  if(cache?.layout&&cache.plan===centres&&Object.is(cache.radius,radius)&&
     Object.is(cache.x,point.x)&&Object.is(cache.y,point.y)&&Object.is(cache.z,point.z)&&
     Object.is(cache.nx,normal.x)&&Object.is(cache.ny,normal.y)&&Object.is(cache.nz,normal.z)&&
     cache.samples.length===centres.length*2){
    let same=true;
    for(let i=0;i<centres.length;i++)if(!Object.is(cache.samples[i*2],centres[i][0])||!Object.is(cache.samples[i*2+1],centres[i][1])){same=false;break;}
    if(same){rt.v4.set(cache.lastX,cache.lastY,cache.lastZ);return cache.layout;}
  }
  const tangent=new rt.api.THREE.Vector3(1,0,0).addScaledVector(normal,-normal.x).normalize();
  const bitangent=new rt.api.THREE.Vector3().crossVectors(tangent,normal).normalize();
  // A constant-radius stamp must remain inside the nominal source disk.
  // An outer ring closes lattice scallops without placing stamp centres near R.
  // Reuse one mask seed so the R=3.74 transition cannot union unrelated shapes.
  const seen=new Set(),tiles=[];
  for(const [x,z]of centres){
    const at=rt.v4.copy(point).addScaledVector(tangent,x).addScaledVector(bitangent,z);at.set(q2(at.x),q2(at.y),q2(at.z));
    const key=at.x+','+at.y+','+at.z;if(seen.has(key))continue;seen.add(key);tiles.push({x,z,key});
  }
  const layout={tangent,bitangent,tiles};
  if(cache){
    const samples=[];for(const [x,z]of centres)samples.push(x,z);
    Object.assign(cache,{layout,plan:centres,radius,x:point.x,y:point.y,z:point.z,nx:normal.x,ny:normal.y,nz:normal.z,
      samples,lastX:rt.v4.x,lastY:rt.v4.y,lastZ:rt.v4.z});
  }
  return layout;
}
function paintDiskTile(rt,actor,point,layout,tile,maskSeed){
  const at=rt.v4.copy(point).addScaledVector(layout.tangent,tile.x).addScaledVector(layout.bitangent,tile.z);
  at.set(q2(at.x),q2(at.y),q2(at.z));
  const got=rt.api.G.paint.splat(at,MAX_STAMP_RADIUS,actor.team,{seed:maskSeed,claimOwner:actor,claimMode:'no-special'});
  return finite(got)?got:0;
}
function paintDisk(rt, actor, point, radius, seed, maskSeed = seedUnit(seed,0), alreadyPainted = null, plan = null, layoutCache = null) {
  if (radius <= MAX_STAMP_RADIUS) return paintStamp(rt, actor, point, radius, seed);
  // Cluster ordinary network-admissible stamps; do not emit one over-limit paint
  // row, which the public replication owner correctly rejects.
  const layout=paintDiskLayout(rt,point,radius,plan,layoutCache);let area=0;
  for(const tile of layout.tiles){if(alreadyPainted?.has(tile.key))continue;area+=paintDiskTile(rt,actor,point,layout,tile,maskSeed);}
  if (area > 0) actor.addTurfNoSpecial?.(area);
  return area;
}
function paintBooyahGrowth(rt,object,paintFrame,paintRadius,seed){
  const growthRadius=paintRadius*paintFrame/6;
  if(paintFrame===1){const area=paintStamp(rt,object.owner,object.pos,growthRadius,seed);object.paintFrame=paintFrame;object.paintedRadius=growthRadius;return area;}
  object.paintDiskTiles||=new Set();
  if(!object.paintDiskPlan||object.paintDiskPlan.radius!==paintRadius)
    object.paintDiskPlan={radius:paintRadius,centres:paintDiskCentres(paintRadius)};
  const plan=object.paintDiskPlan.centres;
  const layoutCache=object.paintDiskLayoutCache||={};
  const layout=paintDiskLayout(rt,object.pos,paintRadius,plan,layoutCache),maskSeed=seedUnit(seed,0),limit=growthRadius-MAX_STAMP_RADIUS;
  let area=0;
  for(const tile of layout.tiles){
    if(object.paintDiskTiles.has(tile.key)||Math.hypot(tile.x,tile.z)>limit+1e-8)continue;
    area+=paintDiskTile(rt,object.owner,object.pos,layout,tile,maskSeed);object.paintDiskTiles.add(tile.key);
  }
  if(area>0)object.owner.addTurfNoSpecial?.(area);
  object.paintFrame=paintFrame;object.paintedRadius=growthRadius;
  if(paintFrame===6)paintDisk(rt,object.owner,object.pos,paintRadius,seed,maskSeed,object.paintDiskTiles,plan,layoutCache);
  return area;
}
function paintCross(rt,actor,point,radius,checkLength,seed) {
  if(!(radius>0)||!(checkLength>0))return 0;
  const directions=[[1,0],[-1,0],[0,1],[0,-1]];let painted=0;
  for(let i=0;i<directions.length;i++){
    const [x,z]=directions[i],at=rt.v6.copy(point);at.x+=x*checkLength;at.z+=z*checkLength;
    painted+=paintStamp(rt,actor,at,radius,seedUnit(seed,i));
  }
  return painted;
}
function paintSplashAround(rt,actor,point,params,seed) {
  const {splashAroundRadius:radius,splashAroundCount:count,splashAroundOffsetY:offsetY=0}=params||{};
  if(!(radius>0)||!(count>0))return 0;let painted=0;
  // Source velocity is per frame. Splash landing time and exact launch geometry
  // are not in the pinned table, so the four-frame range projection remains a
  // calibrated placement while source speed, pitch, count, and paint radius are
  // consumed independently.
  for(let i=0;i<count;i++){
    const angle=seedUnit(seed,i)*Math.PI*2,speedMin=params.splashAroundVelocityMin||0,
      speedMax=params.splashAroundVelocityMax||speedMin,
      speed=speedMin+(speedMax-speedMin)*seedUnit(seed,i+count),
      pitchMin=params.splashAroundPitchMin||0,pitchMax=params.splashAroundPitchMax||0,
      pitch=(pitchMin+(pitchMax-pitchMin)*seedUnit(seed,i+count*2))*Math.PI/180,
      reach=speed*4*Math.cos(pitch);
    const at=rt.v6.set(point.x+Math.cos(angle)*reach,point.y+offsetY,point.z+Math.sin(angle)*reach);
    painted+=paintStamp(rt,actor,at,radius,seedUnit(seed,i+count*3));
  }
  return painted;
}
function paintSpecialChannels(rt,actor,point,params,seed) {
  if(!params)return 0;
  return paintCross(rt,actor,point,params.crossRadius,params.crossLength,seed)+
    paintSplashAround(rt,actor,point,params,seed);
}
function specialObjectDamage(rt,attack,object,amount,cause=null,at=object.pos,attackSource=null) {
  if(!object||object.dead||!(object.hp>0)||object.owner?.team===attack?.team||!(amount>0)||attack?.remote)return false;
  const damage=amount*objectDamageScale(attack,object.id,cause);
  if(!(damage>0))return false;
  if(object.owner?.remote){
    const shooter=attack?.owner&&typeof attack.owner==='object'?attack.owner:attack;
    if(!shooter||shooter.remote)return false;
    const event={actor:shooter,id:object.id,activation:object.activation,action:'objectHit',pos:vecArray(object.pos),target:vecArray(at),seed:normalizedSeed(object.seed),object:object.serial||0,index:object.index||0,
      ownerNid:Number.isInteger(object.owner?.nid)?object.owner.nid:-1,ownerLife:actorLife(object.owner),attackerLife:actorLife(shooter),objectShredder:objectShredderEquipped(shooter),cause:objectDamageRow(attack,cause),damage:Math.max(0,Math.min(10000,amount)),tick:(object.proposalSerial=((object.proposalSerial||0)+1))};
    if(attackSource?.id==='superChump')Object.assign(event,{sourceSpecial:attackSource.id,sourceActivation:attackSource.activation,sourceObject:attackSource.serial,sourceIndex:attackSource.index,sourceSeed:attackSource.seed});
    Object.assign(event,rainmakerDeviceIdentity(attack));
    if(event.pos&&event.target)rt.api.emit?.('all:special',event);
    return !!event.pos&&!!event.target;
  }
  object.hp=Math.max(0,object.hp-damage);
  if(object.hp<=0)removeWorld(rt,object,'destroy');else emitObject(rt,object,'hit');
  return true;
}
function specialObjectRadius(rt,attack,center,radius,damageAt,cause=null,includeSubs=true,options={}) {
  const active=rt.system?._s3AllSpecialObjects;
  if(Array.isArray(active)&&active.length){
    const leases=rt.system._s3AllSpecialSnapshots ||= {depth:0,frames:[]},depth=leases.depth++;
    const snap=leases.frames[depth] ||= [];snap.length=active.length;
    for(let i=0;i<active.length;i++)snap[i]=active[i];
    try {
      for(let i=0;i<snap.length;i++){
        const object=snap[i];
        if(!object||object.dead||!(object.hp>0)||object.owner?.team===attack?.team||(object.kind==='decoy'&&object.phase!=='active'))continue;
        const point=options.shapeContact?(rt.shapeObjectPoint||(rt.shapeObjectPoint=new rt.api.THREE.Vector3())).copy(object.pos):object.pos;
        const distance=options.shapeContact?null:point.distanceTo(center);
        if(options.shapeContact?!options.shapeContact(object,point):distance>radius)continue;
        const distanceMethod=rt.api.THREE.Vector3.prototype.distanceTo;
        const reusable=!options.shapeContact&&point.distanceTo===distanceMethod;
        let px,py,pz,cx,cy,cz;
        if(reusable){px=point.x;py=point.y;pz=point.z;cx=center.x;cy=center.y;cz=center.z;}
        if(!options.pierceLOS&&rt.api.G.physics?.los&&!rt.api.G.physics.los(center,point))continue;
        const same=reusable&&point.distanceTo===distanceMethod&&Object.is(px,point.x)&&Object.is(py,point.y)&&Object.is(pz,point.z)&&
          Object.is(cx,center.x)&&Object.is(cy,center.y)&&Object.is(cz,center.z);
        const amount=damageAt(same?distance:point.distanceTo(center),object,point);if(amount>0)specialObjectDamage(rt,attack,object,amount,cause,options.shapeContact?point:center,options.attackSource);
      }
    } finally {snap.length=0;leases.depth--;}
  }
  if(includeSubs)rt.system?.s3DamageSubObjects?.(attack,center,radius,damageAt,cause,options.attackSource?{attackSource:options.attackSource}:undefined);
}
function damageRadius(rt, actor, id, center, near, far, radius, source = id, once = null, objectCause = source) {
  const G = rt.api.G;
  if (actor.remote || !G.projectiles?.applyHit) return;
  for (const victim of G.actors || []) {
    if (!victim?.alive || victim.team === actor.team || victim === actor || once?.has(victim)) continue;
    const dx = victim.pos.x - center.x, dy = victim.pos.y + .75 - center.y, dz = victim.pos.z - center.z;
    const d = Math.hypot(dx,dy,dz);
    if (d > radius) continue;
    if (G.physics?.los && !G.physics.los(center, rt.v6.set(victim.pos.x, victim.pos.y+.75, victim.pos.z))) continue;
    const t = clamp(d / Math.max(radius, 1e-6), 0, 1);
    const damage = d <= radius * .45 ? near : near + (far - near) * t;
    if (damage > 0) {
      G.projectiles.applyHit(actor, victim, damage, source);
      once?.add(victim);
    }
  }
  specialObjectRadius(rt,actor,center,radius,d=>d<=radius*.45?near:near+(far-near)*clamp(d/Math.max(radius,1e-6),0,1),objectCause);
}
const STAMP_SWING_BANDS=Object.freeze([Object.freeze([4,40])]),CRAB_BODY_BANDS=Object.freeze([Object.freeze([1.45,40])]),KRAKEN_JUMP_BANDS=Object.freeze([Object.freeze([2.65,60])]);
function damageBandRadius(rt, actor, center, bands, radius, source, once = null, height = 2.8, objectCause = source, attackSource = null) {
  const G = rt.api.G;let hitCount=0;
  if (actor.remote || !G.projectiles?.applyHit) return hitCount;
  for (const victim of G.actors || []) {
    if (!victim?.alive || victim.team === actor.team || victim === actor || once?.has(victim)) continue;
    const point = rt.v6.set(victim.pos.x, victim.pos.y + .75, victim.pos.z);
    if (Math.abs(point.y - center.y) > height) continue;
    const d = point.distanceTo(center);
    if (d > radius) continue;
    if (G.physics?.los && !G.physics.los(center, point)) continue;
    const amount = bands.find(([r]) => d <= r)?.[1] ?? 0;
    if (amount > 0) {
      if (activeStampActors.has(victim)) {
        const vState = actorStates.get(victim);
        const guard = vState?.id === 'ultraStamp' ? stampGuardCandidate(rt, { team: actor.team, damage: amount }, center, point, victim, vState) : null;
        if (guard) { guard.onHit?.(); once?.add(victim); continue; }
      }
      G.projectiles.applyHit(actor, victim, amount, source); once?.add(victim); hitCount++;
    }
  }
  specialObjectRadius(rt,actor,center,radius,d=>{
    return d > radius ? 0 : bands.find(([r]) => d <= r)?.[1] ?? 0;
  },objectCause,true,attackSource?{attackSource}:{});
  return hitCount;
}
// 11.3.0 WeaponSpCastle.BodyParam.CollisionDashRadiusForPlayer = 1.5.
// Test against the whole travel segment, not just the centre of one frame.
export function krakenDashSweptContact(from,to,target,radius=1.5){
  if(!finite(from?.x)||!finite(from?.z)||!finite(to?.x)||!finite(to?.z)||!finite(target?.x)||!finite(target?.z)||!finite(radius)||radius<0)return false;
  // Test-only planar positions are supported when all three omit y. Actual
  // Actor positions include y; a horizontal-only sweep incorrectly hits an
  // opponent on an upper platform through the floor.
  const missing=Number(from.y===undefined)+Number(to.y===undefined)+Number(target.y===undefined);
  if(missing!==0&&missing!==3)return false;
  if(missing===0&&(!finite(from.y)||!finite(to.y)||!finite(target.y)))return false;
  const dy=missing===3?0:to.y-from.y,dx=to.x-from.x,dz=to.z-from.z;
  const lengthSq=dx*dx+dy*dy+dz*dz;
  const proj=(target.x-from.x)*dx+(target.z-from.z)*dz+
    (missing===3?0:(target.y-from.y)*dy);
  const t=lengthSq>1e-12?clamp(proj/lengthSq,0,1):0;
  const x=target.x-(from.x+t*dx),z=target.z-(from.z+t*dz);
  const y=missing===3?0:target.y-(from.y+t*dy);
  return x*x+y*y+z*z<=radius*radius;
}
// 11.3.0 WeaponSpChariotParam: lateral X=.075/F, forward Z=.015/F.
// Preserve the native mode's 60Hz unit bridge, with a camera-relative turn.
export function crabTankAttackTargetVelocity(move,yaw=0){
  if(![move?.x,move?.z,yaw].every(finite))return {x:0,z:0};
  const length=Math.hypot(move.x,move.z),norm=length>1?1/length:1,mx=move.x*norm,mz=move.z*norm;
  const fx=Math.sin(yaw),fz=Math.cos(yaw),rx=fz,rz=-fx;
  const lateral=mx*rx+mz*rz,forward=mx*fx+mz*fz;
  return {x:(rx*lateral*.075+fx*forward*.015)*FPS,z:(rz*lateral*.075+fz*forward*.015)*FPS};
}
// Pinned 11.3.0 WeaponSpCastle values, using this repository's existing
// raw-distance/frame * 60 convention (reference/README.md). This aligns the
// normal cap with profile.player.swimSpeed; retail world-scale remains unmeasured.
// Pinned source and exact fields: reference/kraken-input-surfaces-1130.json.
export const KRAKEN_MOVEMENT = Object.freeze({
  speed: .192 * FPS, dashSpeed: .3 * FPS, dashNoPaintSpeed: .21 * FPS,
  dashWallSpeed: .22 * FPS, chargeTime: 35 / FPS, dashTime: 35 / FPS, paintSpan: 4 / FPS,
  paintWidth: 1.2, paintDepth: 1.2, paintOffset: .3, dashPaintOffset: .8,
});
export function krakenMoveSpeed(phase, chargeT=0) {
  if(phase!=='charge')return KRAKEN_MOVEMENT.speed;
  const k=clamp(chargeT/KRAKEN_MOVEMENT.chargeTime,0,1);
  return KRAKEN_MOVEMENT.speed*(.2-.1*k);
}
// Paint only a locally contacted surface, never project an airborne Kraken
// onto a distant floor. Four-frame cadence also bounds CPU/GPU paint work.
function paintKrakenMove(rt,actor,state,dt,direction,dashing=false) {
  if(actor.remote||!actor.grounded||actor.climbing){state.krakenPaintT=0;return;}
  state.krakenPaintT=(state.krakenPaintT||0)+dt;
  if(state.krakenPaintT+1e-8<KRAKEN_MOVEMENT.paintSpan)return;
  state.krakenPaintT=Math.max(0,state.krakenPaintT-KRAKEN_MOVEMENT.paintSpan);
  const heading=rt.v9.copy(direction).setY(0);
  if(heading.lengthSq()<1e-8)heading.set(Math.sin(actor.yaw||0),0,Math.cos(actor.yaw||0));else heading.normalize();
  const probe=rt.v7.copy(actor.pos).addScaledVector(heading,dashing?KRAKEN_MOVEMENT.dashPaintOffset:KRAKEN_MOVEMENT.paintOffset);
  probe.y+=.4;
  const hit=rt.api.G.physics?.raycast?.(probe,rt.down,.6,rt.hit,true);
  if(!hit?.hit||!(hit.normal?.y>.4))return;
  const at=rt.v8.copy(hit.point).addScaledVector(hit.normal,.005);
  const opts={seed:seedUnit(nextSeed(state)),kind:'source-splash',stretch:heading,
    stretchAmt:KRAKEN_MOVEMENT.paintDepth-1,claimOwner:actor,claimMode:'no-special'};
  if(Number.isInteger(hit.face)&&hit.face>=0)opts.face=hit.face;
  const area=rt.api.G.paint?.splat?.(at,KRAKEN_MOVEMENT.paintWidth,actor.team,opts);
  if(finite(area)&&area>0)actor.addTurfNoSpecial?.(area);
}

function moveActor(rt, actor, dt, state, { speed = null, squid = true, jump = true, jumpVel = null, flight = false } = {}) {
  const P = rt.api.PLAYER, move = actor.intent?.move;
  const useSquid = squid && !!actor.intent?.squid;
  if(useSquid&&!flight)return moveCombatSquid(rt,actor,dt,state,{speed,jump});
  if(!useSquid&&actor.climbing)actor._setClimb?.(false);
  actor.form = useSquid ? 'squid' : 'kid';
  const enemyInk = actor.grounded && actor.groundTeam === 2;
  if (speed == null) actor._horizontal?.(dt, useSquid, enemyInk);
  else if(speed==='crab'){
    const target=crabTankAttackTargetVelocity(move,actor.aimYaw??actor.yaw??0);
    const alpha=1-Math.exp(-8*dt);
    actor.vel.x+=(target.x-actor.vel.x)*alpha;
    actor.vel.z+=(target.z-actor.vel.z)*alpha;
  }else if(speed==='stamp'){
    // S3 Ultra Stamp: holding ZR hammers while advancing forward on its own;
    // steering is heavier than walking (official/Wiki descriptions). The
    // heading follows the aim at a bounded turn rate. Forward speed and turn
    // rate are calibrations (run speed, 180 deg/s), not extracted table rows.
    const aim=actor.aimYaw??actor.yaw??0;
    if(!Number.isFinite(state.stampHeading))state.stampHeading=aim;
    const diff=Math.atan2(Math.sin(aim-state.stampHeading),Math.cos(aim-state.stampHeading));
    const turn=STAMP_HOLD_TURN_RATE*dt;
    state.stampHeading+=Math.max(-turn,Math.min(turn,diff));
    const cap=P.runSpeed*STAMP_HOLD_FORWARD_RATE,alpha=1-Math.exp(-8*dt);
    const fx=Math.sin(state.stampHeading),fz=Math.cos(state.stampHeading);
    const mx=move?.x||0,mz=move?.z||0,mLen=Math.hypot(mx,mz),inv=mLen>1?1/mLen:1;
    const side=cap*.35*((mx*fz-mz*fx)*inv);
    actor.vel.x+=(fx*cap+fz*side-actor.vel.x)*alpha;
    actor.vel.z+=(fz*cap-fx*side-actor.vel.z)*alpha;
  }else {
    const cap = speed * (move ? Math.min(1, Math.hypot(move.x,move.z)) : 0);
    const yaw = Math.atan2(move?.x || 0, move?.z || 0);
    if (cap > .01) { const alpha=1-Math.exp(-8*dt); actor.vel.x += (Math.sin(yaw)*cap-actor.vel.x) * alpha; actor.vel.z += (Math.cos(yaw)*cap-actor.vel.z) * alpha; }
    else { const drag=Math.exp(-5*dt); actor.vel.x *= drag; actor.vel.z *= drag; }
  }
  let jumped = false;
  if (jump && actor.intent?.jump && actor.grounded && !state._jumpHeld) {
    actor.vel.y = useSquid ? P.swimJumpVel : (jumpVel ?? P.jumpVel); actor.grounded = false;
    actor.character?.trigger?.('jump'); jumped = true;
    rt.api.emit?.('actor:jump', { actor, surface: actor.groundTeam, swim: useSquid });
  }
  if (flight) {
    const py = actor.pos.y;
    actor.pos.addScaledVector(actor.vel, dt);
    actor.grounded = false;
    actor._resolve?.(false, py, false);
  } else actor._integrate?.(dt, useSquid, jumped);
  state._jumpHeld = !!actor.intent?.jump;
  return jumped;
}
function dampForSpecial(actor, dt, gravity = 25) {
  const drag=Math.exp(-6*dt); actor.vel.x *= drag; actor.vel.z *= drag;
  const py = actor.pos.y;
  if (!actor.grounded) actor.vel.y = Math.max(-36, actor.vel.y - gravity * dt);
  else actor.vel.y = 0;
  actor.pos.addScaledVector(actor.vel,dt);
  actor._resolve?.(false,py,actor.grounded);
}
// Inkjet can dive/swim/climb; Kraken is always a squid, including on grates.
// Use the same surface, wall and collision owner as ordinary movement. The
// special movement caps remain explicit calibrations; no new retail speeds
// or wall attachment windows are inferred here.
function moveCombatSquid(rt,actor,dt,state,{speed=null,jump=true,ignoreEnemy=false}={}) {
  actor.form='squid';actor._surface?.();
  actor.submerged=actor.grounded&&actor.groundTeam===1;
  actor.onEnemy=!ignoreEnemy&&actor.grounded&&actor.groundTeam===2;
  actor._updateClimb?.(dt,true);
  if(!actor.climbing){
    if(speed===null)actor._horizontal?.(dt,true,actor.onEnemy);
    else{
      const move=actor.intent.move,length=Math.hypot(move.x,move.z),scale=length>1?1/length:1,alpha=1-Math.exp(-8*dt);
      actor.vel.x+=(move.x*scale*speed-actor.vel.x)*alpha;
      actor.vel.z+=(move.z*scale*speed-actor.vel.z)*alpha;
    }
  }
  const jumped=jump&&!!actor.intent.jump&&actor.grounded&&!actor.climbing&&!state._jumpHeld;
  if(jumped){actor.vel.y=rt.api.PLAYER.swimJumpVel;actor.grounded=false;actor.character?.trigger?.('jump');rt.api.emit?.('actor:jump',{actor,surface:actor.groundTeam,swim:actor.submerged});}
  actor._integrate?.(dt,true,jumped);state._jumpHeld=!!actor.intent.jump;
  return jumped;
}
function colorOf(rt, owner) { return owner?.color || rt.api.G.teamColors?.[owner?.team] || 0xffffff; }
function fxBurst(rt, owner, point, radius, action = 'hit') {
  const G = rt.api.G, col = colorOf(rt, owner);
  if (action === 'impact' || action === 'explode') G.fx?.explosion?.(point, col, radius);
  G.fx?.ring?.(point, rt.up, col, { radius, life: .55 });
  G.fx?.burst?.(point, rt.up, col, { count: action === 'impact' ? 16 : 8, speed: 4, size: .09, paint: false });
}
function addWorld(rt, data) {
  const system = rt.system;
  (system._s3AllSpecialObjects ||= []).push(data);
  if (data?.kind === 'screen') system._s3ScreenCount = (system._s3ScreenCount || 0) + 1;
  else if (system._s3ScreenCount === undefined) system._s3ScreenCount = 0;
  return data;
}
// One immutable wave ring per runtime epoch; materials remain per object.
const waveFrontGeometryOwners = new WeakMap();
const decoyGeometryOwners=new WeakMap();
function retireDecoyGeometry(rt){
  const entry=rt._decoyGeometry;if(!entry)return;rt._decoyGeometry=null;entry.retiring=true;
  if(!entry.users)entry.geometry.dispose();
}
function borrowDecoyGeometry(rt){
  let entry=rt._decoyGeometry;
  if(!entry){const geometry=new rt.api.THREE.SphereGeometry(.42,10,8);entry=rt._decoyGeometry={geometry,users:0,retiring:false};decoyGeometryOwners.set(geometry,entry);}
  entry.users++;return entry.geometry;
}
function retireWaveFrontGeometry(rt) {
  const entry = rt._waveFrontGeometry;
  if (!entry) return;
  rt._waveFrontGeometry = null; entry.retiring = true;
  if (!entry.users) entry.geometry.dispose();
}
function borrowWaveFrontGeometry(rt) {
  let entry = rt._waveFrontGeometry;
  if (!entry) {
    const geometry = new rt.api.THREE.RingGeometry(.96,1,48);
    entry = rt._waveFrontGeometry = {geometry, users:0, retiring:false};
    waveFrontGeometryOwners.set(geometry, entry);
  }
  entry.users++;
  return entry.geometry;
}
function disposeMesh(rt, object) {
  const mesh = object?.mesh;
  if (!mesh) return;
  rt.api.G.scene?.remove?.(mesh);
  mesh.traverse?.(node => {
    const borrowed = node.userData?.s3BorrowedWaveFront === node.geometry && waveFrontGeometryOwners.get(node.geometry)
      ||node.userData?.s3BorrowedDecoy===node.geometry&&decoyGeometryOwners.get(node.geometry);
    if (borrowed) {
      delete node.userData.s3BorrowedWaveFront;delete node.userData.s3BorrowedDecoy;
      borrowed.users--;
      if (borrowed.retiring && !borrowed.users) borrowed.geometry.dispose();
    } else node.geometry?.dispose?.();
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    mats.forEach(mat => mat?.dispose?.());
  });
  object.mesh = null;
}
// Geometry + material of one deployable's world mesh. Shared with the program
// keepers in special-motion.mjs, so their warmed programs match exactly.
export function worldMeshParts(THREE, kind, color, waveGeometry = null,decoyGeometry=null) {
  let geometry, material;
  if (kind === 'screen') {
    geometry = new THREE.PlaneGeometry(8, 4.5);
    material = new THREE.MeshBasicMaterial({ color, transparent:true, opacity:.34, side:THREE.DoubleSide, depthWrite:false });
  } else if (kind === 'wave') {
    geometry = new THREE.CylinderGeometry(.38,.38,1.15,10);
    material = new THREE.MeshStandardMaterial({ color, emissive:color, emissiveIntensity:.22, roughness:.42 });
  } else if (kind === 'waveFront') {
    geometry = waveGeometry || new THREE.RingGeometry(.96,1,48);
    material = new THREE.MeshBasicMaterial({ color, transparent:true, opacity:.7, side:THREE.DoubleSide, depthWrite:false });
  } else {
    geometry = kind==='decoy'&&decoyGeometry?decoyGeometry:new THREE.SphereGeometry(kind === 'decoy' ? .42 : .7, 10, 8);
    material = new THREE.MeshStandardMaterial({ color, emissive:color, emissiveIntensity:.22, roughness:.55,
      transparent:kind === 'strike'||kind === 'crabBall', opacity:kind === 'strike'?.42:kind === 'crabBall'?.72:1 });
  }
  return { geometry, material };
}
// one of each distinct worldMeshParts material variant (other kinds share the sphere branch)
export const WORLD_MESH_KINDS = Object.freeze(['screen', 'wave', 'waveFront', 'decoy', 'strike', 'crabBall']);
function worldMesh(rt, owner, kind, center, scale = [1,1,1]) {
  const { THREE, G } = rt.api;
  if (!G.scene?.add || !THREE?.Mesh) return null;
  let mesh=rt.api.specialWorldProxy?.(kind)||null;
  if(!mesh){
    const shared = kind === 'waveFront' ? borrowWaveFrontGeometry(rt) : null;
    const decoy=kind==='decoy'?borrowDecoyGeometry(rt):null;
    const {geometry,material}=worldMeshParts(THREE,kind,colorOf(rt,owner),shared,decoy);
    mesh=new THREE.Mesh(geometry,material);
    if(shared)mesh.userData.s3BorrowedWaveFront=shared;
    if(decoy)mesh.userData.s3BorrowedDecoy=decoy;
  }
  if (kind === 'waveFront') mesh.rotation.x = -Math.PI / 2;
  mesh.position.copy(center); mesh.scale.set(...scale);
  if (kind === 'screen') mesh.position.y += 2.2;
  G.scene.add(mesh);
  return mesh;
}
function emitObject(rt, object, action) {
  if (object.remote || object.owner?.remote) return null;
  object.eventSerial=(object.eventSerial||0)+1;
  const target = object.kind === 'screen' ? object.pos.clone().add(object.normal) : object.target || null;
  return emitAction(rt, object.owner, object.id, object.activation, action,
    object.pos, target, object.seed, { object: object.serial || 0, index: object.index || 0,
      hp: object.hp || 0, radius: q2(object.maxRadius || 0), duration: q3(object.dur || 0), kind: object.kind,
      specialPowerAP: object.specialPowerAP || 0, width: object.width || 0, height: object.height || 0, waveFrame: object.maxWaveFrame || 0,
      startDelay: object.startDelay || 0, expand: object.expand || 0,
      phase:object.phase,age:object.age||0,landedAt:object.landedAt??-1,
      vx:object.vel?.x||0,vy:object.vel?.y||0,vz:object.vel?.z||0,
      gravity:object.gravity||0,airResist:object.airResist||0,
      pulse: object.pulse || 0, tick: object.eventSerial });
}
function removeWorld(rt, object, reason = 'expire') {
  const objects = rt.system._s3AllSpecialObjects || [], at = objects.indexOf(object);
  if (at < 0) return false;
  objects.splice(at,1); disposeMesh(rt,object); object.dead = true;
  if (object.kind === 'screen' && rt.system._s3ScreenCount > 0) rt.system._s3ScreenCount--;
  if(object.kind==='wave'||object.kind==='screen')endSpecialGauge(object.owner,object.id,object);
  if (!object.owner?.remote) emitObject(rt,object,reason);
  return true;
}
function paintRing(rt, actor, point, radius, seed) {
  if (!(radius > 0)) return 0;
  const stamp = Math.min(MAX_STAMP_RADIUS, 1.3);
  const count = Math.max(8, Math.ceil(2 * Math.PI * radius / (stamp * 1.65)));
  let painted = 0;
  for (let i = 0; i < count; i++) {
    const angle = i / count * Math.PI * 2;
    const at = rt.v4.set(point.x + Math.cos(angle) * radius, point.y, point.z + Math.sin(angle) * radius);
    painted += paintStamp(rt, actor, at, stamp, seedUnit(seed, i));
  }
  return painted;
}
function projectileObjectCause(p, mode=p?.s3AllSpecialMode) {
  const id=p?.s3AllSpecial||p?.s3SpecialWeapon?.id||p?.wid;
  if(id==='inkjet')return mode==='blast'?'Jetpack_BombCore':'Jetpack_Bullet';
  if(id==='tentaMissiles')return mode==='blast'?'MultiMissile_BombCore':'MultiMissile_Bullet';
  if(id==='inkVac')return mode==='blast'?'BlowerExhale_BombCore':'BlowerExhale';
  if(id==='ultraStamp')return mode==='blast'?'UltraStamp_Throw_BombCore':'UltraStamp_Throw';
  if(id==='crabTank')return mode==='blast'?'Chariot_Cannon':'Default';
  return id||null;
}
function objectHitProposal(rt, p, object, cause=projectileObjectCause(p)) {
  const shooter = p?.owner;
  if (!shooter || shooter.remote || p.ghost) return null;
  // Sample once at the original property-read position. Invalid claims still
  // consume their original proposal ordinal, preserving the event sequence of
  // later legal hits across mixed-version clients.
  let rawDamage;
  const event = {
    actor: shooter, id: object.id, activation: object.activation, action:'objectHit',
    pos: vecArray(object.pos), target: vecArray(p.pos), seed: normalizedSeed(object.seed),
    object: object.serial || 0, index: object.index || 0,
    ownerNid: Number.isInteger(object.owner?.nid) ? object.owner.nid : -1,
    ownerLife: actorLife(object.owner), attackerLife: actorLife(shooter), objectShredder: objectShredderEquipped(shooter),
    damage: Math.max(0, Math.min(10000, (rawDamage = Number(p.damage)) || 0)),cause,
    tick: (object.proposalSerial=((object.proposalSerial||0)+1)),
  };
  // A zero-damage visual was previously sent and became 1 HP at the owner.
  // Do not serialize it; keep legitimate subunit damage and the ordinal order.
  if (!Number.isFinite(rawDamage) || event.damage <= 0) return null;
  Object.assign(event,rainmakerDeviceIdentity(p));
  if (event.pos && event.target) rt.api.emit?.('all:special', event);
  return event;
}
function sphereEntry(rt, start, end, center, radius) {
  const d = rt.v7.subVectors(end,start), m = rt.v8.subVectors(start,center), a=d.lengthSq();
  if (!(a>1e-12)) return null;
  const b=m.dot(d), c=m.lengthSq()-radius*radius;
  if (c<=0) return { t:0, point:start.clone() };
  const disc=b*b-a*c; if(disc<0)return null;
  const t=(-b-Math.sqrt(disc))/a; if(t<0||t>1)return null;
  return {t,point:start.clone().addScaledVector(d,t)};
}
function breakerCandidate(rt, p, start, end, object) {
  if(object.dead||object.kind!=='wave'||object.owner?.team===p?.team)return null;
  const hit=sphereEntry(rt,start,end,object.pos,.72);if(!hit)return null;
  const length=start.distanceTo(end), point=hit.point;let settled=false;
  return {object,distance:length*hit.t,point,normal:rt.v11.subVectors(point,object.pos).normalize().clone(),kind:'wave-breaker',onHit:()=>{
    if(p?.ghost||settled||object.dead)return false;settled=true;
    return specialObjectDamage(rt,p,object,Number(p?.damage)||0,projectileObjectCause(p),hit.point);
  }};
}
function chumpCandidate(rt, p, start, end, object) {
  if(object.dead||object.kind!=='decoy'||object.phase!=='active'||object.owner?.team===p?.team)return null;
  const hit=sphereEntry(rt,start,end,object.pos,.48);if(!hit)return null;
  const length=start.distanceTo(end),point=hit.point;let settled=false;
  return {object,distance:length*hit.t,point,normal:rt.v11.subVectors(point,object.pos).normalize().clone(),kind:'super-chump',onHit:()=>{
    if(p?.ghost||settled||object.dead)return false;settled=true;
    return specialObjectDamage(rt,p,object,Number(p?.damage)||0,projectileObjectCause(p),hit.point);
  }};
}
function candidate(rt, p, start, end) {
  rt.system ||= rt.api.G.projectiles || null;
  if(!rt.system)return null;
  let best=null;
  for(const object of rt.system._s3AllSpecialObjects||[]) {
    const c=breakerCandidate(rt,p,start,end,object)||chumpCandidate(rt,p,start,end,object);
    if(c&&(!best||c.distance<best.distance))best=c;
  }
  if(activeStampActors.size>0)for(const owner of rt.api.G.actors||[]) {
    const state=actorStates.get(owner);
    if(!state||state.id!=='ultraStamp'||state.phase==='throw'||!owner?.alive||owner.team===p?.team)continue;
    if(state.expiresAt&&rt.api.G.time>state.expiresAt){if(!p?.s3Prediction&&!isNativeDeviceProbe(p))deleteActorState(owner);continue;}
    const d=stampGuardCandidate(rt,p,start,end,owner,state);
    if(d&&(!best||d.distance<best.distance))best=d;
  }
  return best;
}
function stampGuardCandidate(rt,p,start,end,owner,state) {
  if(!start||!end||p?.ghost&&!isNativeDeviceProbe(p))return null;
  // The hammer guards while attacking; simply holding the special, aiming
  // a throw or waiting for the first swing must not create a permanent wall.
  // Exact intracycle raising/lowering remains a hitbox calibration.
  if(!state.stampHolding||!(state.stampCount>0)||!owner.grounded||state.phase==='aimThrow')return null;
  const sx=start.x,sy=start.y,sz=start.z,ex=end.x,ey=end.y,ez=end.z;
  const dirVec=rt._stampGuardDir||(rt._stampGuardDir=new rt.api.THREE.Vector3());
  const direction=Number.isFinite(state.stampHeading)?dirVec.set(Math.sin(state.stampHeading),0,Math.cos(state.stampHeading)):aimDirection(rt,owner,dirVec);direction.y=0;
  if(direction.lengthSq()<1e-8)return null;
  direction.normalize();
  const dx=direction.x,dz=direction.z;
  const cx=owner.pos.x+dx*1.15,cy=owner.pos.y+.78,cz=owner.pos.z+dz*1.15;
  const d0=(sx-cx)*dx+(sz-cz)*dz,d1=(ex-cx)*dx+(ez-cz)*dz;
  if(d0<0||d1>0||d0-d1<1e-8)return null;
  const t=clamp(d0/(d0-d1),0,1);
  const px=sx+(ex-sx)*t,py=sy+(ey-sy)*t,pz=sz+(ez-sz)*t;
  const ox=px-cx,oy=py-cy,oz=pz-cz;
  if(Math.abs(ox*dz-oz*dx)>1.35||Math.abs(oy)>.95)return null;
  const length=Math.hypot(ex-sx,ey-sy,ez-sz),at=new rt.api.THREE.Vector3(px,py,pz),normal=direction.clone();
  return {distance:length*t,point:at,normal,kind:'ultra-stamp-guard',onHit:()=>{
    if(p?.ghost)return false;
    if(!owner.remote)emitAction(rt,owner,'ultraStamp',state.serial,'block',at,null,nextSeed(state),{damage:Math.max(0,Number(p?.damage)||0)});
    rt.api.G.fx?.burst?.(at,normal,colorOf(rt,owner),{count:6,speed:2,size:.07,paint:false});
    return true;
  }};
}
const hitBeamPools=new WeakMap();
function hitBeam(rt, actor, state, origin, direction, length, damage) {
  const system=rt.system;
  // Killer Wail is a piercing laser. Generic projectile arbitration would
  // truncate it at walls and apply an untagged projectile hit before the
  // source-aware MicroLaser object pass below.
  const end=rt.v12.copy(origin).addScaledVector(direction,length);
  let pool=hitBeamPools.get(rt);if(!pool)hitBeamPools.set(rt,pool=[]);
  const touched=pool.pop() || new Set();
  let segmentReady=false,dx,dy,dz,dd;
  try {
  for(const victim of rt.api.G.actors||[]) {
    if(!victim.alive||victim.team===actor.team||touched.has(victim))continue;
    const base=rt.v13.set(victim.pos.x,victim.pos.y+.7,victim.pos.z);
    // closest point on the finite beam segment; a cylinder radius of 0.85 is
    // a world-scale calibration of the sourced continuous laser capsule.
    if(!segmentReady){dx=end.x-origin.x;dy=end.y-origin.y;dz=end.z-origin.z;dd=dx*dx+dy*dy+dz*dz;segmentReady=true;}
    const t=dd>1e-9?clamp(((base.x-origin.x)*dx+(base.y-origin.y)*dy+(base.z-origin.z)*dz)/dd,0,1):0;
    const near=rt.v15.set(origin.x+dx*t,origin.y+dy*t,origin.z+dz*t);
    if(base.distanceTo(near)>.85)continue;
    rt.api.G.projectiles.applyHit(actor,victim,damage,'killerWail');touched.add(victim);
    // Synchronous hit hooks may reenter and reuse the runtime vectors.
    segmentReady=false;
  }
  if(!actor.remote&&system){
    const active=system._s3AllSpecialObjects;
    if(Array.isArray(active)&&active.length){
      const leases=system._s3AllSpecialSnapshots ||= {depth:0,frames:[]},depth=leases.depth++;
      const snap=leases.frames[depth] ||= [];snap.length=active.length;
      for(let i=0;i<active.length;i++)snap[i]=active[i];
      try {
        for(let i=0;i<snap.length;i++){
          const object=snap[i];
          if(!object||object.dead||!(object.hp>0)||object.owner?.team===actor.team)continue;
          if(beamTouchesObject(rt,origin,end,object))specialObjectDamage(rt,actor,object,damage,'MicroLaser',object.pos);
        }
      } finally {snap.length=0;leases.depth--;}
    }
    const span=origin.distanceTo(end),mid=rt.v15.copy(origin).lerp(end,.5),bound=span*.5+3;
    system.s3DamageSubObjects?.(actor,mid,bound,(d,object)=>beamTouchesObject(rt,origin,end,object)?damage:0,'MicroLaser',{pierceLOS:true});
    system.damageBigBubblerFromBeam?.(actor,origin,end,damage,'MicroLaser');
  }
  rt.api.G.fx?.ring?.(origin, direction, colorOf(rt,actor), {radius:Math.min(4,length),life:.22});
  return end;
  } finally {touched.clear();if(pool.length<2)pool.push(touched);}
}
function beamTouchesObject(rt,from,to,object) {
  const pos=object?.pos;if(!pos)return false;
  if(object.subId==='splashWall'){
    const width=object.spec?.wallWidth||2,height=object.spec?.wallHeight||3;
    const cy=pos.y+height/2,radius=Math.hypot(width/2+.2,height/2+.25,.45);
    const dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z,den=dx*dx+dy*dy+dz*dz;
    const t=den>0?Math.max(0,Math.min(1,((pos.x-from.x)*dx+(cy-from.y)*dy+(pos.z-from.z)*dz)/den)):0;
    const distance=Math.hypot(from.x+dx*t-pos.x,from.y+dy*t-cy,from.z+dz*t-pos.z);
    // The sphere encloses every accepted sample. Unusual/nonfinite inputs
    // retain the exact original loop; roundoff gets a scale-aware margin.
    const margin=1e-8*(1+Math.abs(from.x)+Math.abs(from.y)+Math.abs(from.z)+
      Math.abs(to.x)+Math.abs(to.y)+Math.abs(to.z)+Math.abs(pos.x)+Math.abs(cy)+Math.abs(pos.z)+radius);
    if(width>0&&height>0&&Number.isFinite(distance)&&Number.isFinite(radius)&&distance>radius+margin)return false;
    const yaw=object.yaw||0,tx=Math.cos(yaw),tz=-Math.sin(yaw),nx=Math.sin(yaw),nz=Math.cos(yaw);
    const span=from.distanceTo(to),steps=Math.max(1,Math.ceil(span/.35));
    let first=0,last=steps;
    if(width>0&&height>0&&span>0&&Number.isFinite(span)&&Number.isFinite(radius)&&Number.isFinite(margin)&&Number.isFinite(t)){
      const half=(radius+margin)/span;first=Math.max(0,Math.floor((t-half)*steps)-2);last=Math.min(steps,Math.ceil((t+half)*steps)+2);
    }
    for(let i=first;i<=last;i++){
      const p=rt.v14.copy(from).lerp(to,i/steps),dx=p.x-pos.x,dz=p.z-pos.z;
      if(Math.abs(dx*tx+dz*tz)<=((object.spec?.wallWidth||2)/2+.2)&&p.y>=pos.y-.25&&p.y<=pos.y+(object.spec?.wallHeight||3)+.25&&Math.abs(dx*nx+dz*nz)<=.45)return true;
    }
    return false;
  }
  const radius=object.collisionRadius||(object.kind==='decoy'?.8:object.kind==='wave'?.75:.72);
  return segmentDistance(rt,pos,from,to)<=radius;
}
function screenObjectContact(rt,screen,from,to,object) {
  if(!object?.pos)return null;
  const y=object.pos.y+(object.subId==='splashWall'?(object.spec?.wallHeight||3)/2:.45);
  const center=rt.v13.set(object.pos.x,y,object.pos.z),fromSide=rt.v14.subVectors(center,from).dot(screen.normal),toSide=rt.v15.subVectors(center,to).dot(screen.normal);
  const radius=object.subId==='splashWall'?.65:(object.collisionRadius||.72);
  if((fromSide>radius&&toSide>radius)||(fromSide< -radius&&toSide< -radius))return null;
  const denom=fromSide-toSide,t=Math.abs(denom)>1e-8?clamp(fromSide/denom,0,1):(Math.abs(fromSide)<Math.abs(toSide)?0:1);
  const sheet=rt.v12.copy(from).lerp(to,t),dx=center.x-sheet.x,dz=center.z-sheet.z;
  if(Math.abs(dx*screen.tangent.x+dz*screen.tangent.z)>screen.width/2+radius||center.y<sheet.y-radius||center.y>sheet.y+screen.height+radius)return null;
  return sheet.clone();
}
function screenDamageObjects(rt,screen,from,to) {
  if(screen.owner.remote)return;
  const now=screen.age,last=screen.lastObjectCross||=new WeakMap();
  const canHit=object=>{
    if(now-(last.get(object)??-Infinity)+1e-8<SCREEN_CONTACT_INTERVAL)return null;
    const point=screenObjectContact(rt,screen,from,to,object);if(!point)return null;
    last.set(object,now);return point;
  };
  const active=rt.system?._s3AllSpecialObjects;
  if(Array.isArray(active)&&active.length){
    const leases=rt.system._s3AllSpecialSnapshots ||= {depth:0,frames:[]},depth=leases.depth++;
    const snap=leases.frames[depth] ||= [];snap.length=active.length;
    for(let i=0;i<active.length;i++)snap[i]=active[i];
    try {
      for(let i=0;i<snap.length;i++){
        const object=snap[i];
        if(!object||object===screen||object.owner?.team===screen.team||object.dead||!(object.hp>0))continue;
        const point=canHit(object);if(point)specialObjectDamage(rt,screen.owner,object,40,'Chimney',point);
      }
    } finally {snap.length=0;leases.depth--;}
  }
  const center=rt.v12.copy(from).lerp(to,.5),radius=screen.width/2+3;
  rt.system?.s3DamageSubObjects?.(screen.owner,center,radius,(_distance,object)=>canHit(object)?40:0,'Chimney',{pierceLOS:true});
}
function screenPlayerContact(rt,screen,previous,victim) {
  // Swept native collider contact against this runtime's rectangular sheet.
  // The retail sheet's curved silhouette/vertical profile remains calibrated.
  const before=previous?.pos||victim.pos,oldSheet=previous?.screen||screen.pos;
  const fromSide=rt.v1.subVectors(before,oldSheet).dot(screen.normal);
  const toSide=rt.v2.copy(victim.pos).sub(screen.pos).dot(screen.normal);
  const delta=fromSide-toSide;
  const t=Math.abs(delta)>1e-8?clamp(fromSide/delta,0,1):0;
  const radius=Math.max(0,Number(rt.api.PLAYER?.radius)||0);
  if(Math.abs(fromSide+(toSide-fromSide)*t)>radius+SCREEN_HALF_DEPTH)return null;
  const player=rt.v3.copy(before).lerp(victim.pos,t),sheet=rt.v4.copy(oldSheet).lerp(screen.pos,t);
  const across=Math.abs(rt.v5.copy(player).sub(sheet).dot(screen.tangent));
  const height=Math.max(radius*2,Number(rt.api.PLAYER?.height)||0);
  if(across>screen.width/2+radius||player.y+height<sheet.y||player.y>sheet.y+screen.height)return null;
  return {sheet,player};
}
const WAIL_CONE_MIN_DOT = Math.cos(80 * Math.PI / 180);
function lockWailPair(rt,actor,state,index) {
  let target=selectTargets(rt,actor,1,Infinity,false,WAIL_CONE_MIN_DOT)[0]||null;
  if(!target&&state.lastInRangeTarget?.alive&&state.lastInRangeTarget.team!==actor.team&&actorLife(state.lastInRangeTarget)===state.lastInRangeLife)target=state.lastInRangeTarget;
  const direction=aimDirection(rt,actor,rt.v0).clone();
  const origins=[index*2,index*2+1].map(i=>wailSpeakerOrigin(rt.api.THREE,actor,i));
  const start=state.nextLock,warnUntil=start+WAIL_PAIR_WARNING_FRAMES/FPS,until=warnUntil+gearCurve(state.specialPowerAP,180,220,240)/FPS;
  state.beamPairs.push({index,target,targetLife:actorLife(target),direction,origins,start,warnUntil,until,nextTick:warnUntil,nextWarnTick:start,warnTick:0,laserStarted:false,tick:0,trace:[]});
  emitAction(rt,actor,'killerWail',state.serial,'target',actor.pos,target?.pos||actor.pos.clone().add(direction),nextSeed(state),{index,targetNid:target?.nid??-1,targetLife:target?actorLife(target):0});
}
function fireWailTick(rt, actor, state, pair) {
  const at=pair.nextTick-WAIL_TRACK_DELAY,trace=pair.trace;
  let lo=0,hi=trace.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(trace[mid].t<=at)lo=mid+1;else hi=mid;}
  const before=trace[lo-1]||trace[0],after=trace[lo];
  const sample=before?rt.v3.copy(before.pos):null;
  if(sample&&after&&at>before.t)sample.lerp(after.pos,clamp((at-before.t)/(after.t-before.t),0,1));
  // hitBeam uses the runtime vectors; scalar coordinates keep the paired
  // sample intact through damage/event callbacks and their nested queries.
  const sx=sample?.x,sy=sample?.y,sz=sample?.z;
  for(let i=0;i<2;i++){
    const origin=pair.origins[i];
    const dir=sample?rt.v2.set(sx,sy,sz).add(rt.v3.set(0,.75,0)).sub(origin).normalize():rt.v2.copy(pair.direction);
    const end=hitBeam(rt,actor,state,origin,dir,1000,3.5);
    emitAction(rt,actor,'killerWail',state.serial,'laser',origin,end,nextSeed(state),{index:pair.index*2+i,tick:pair.tick});
  }
  pair.tick++;
}
function stepWailPairs(rt,actor,state){
  for(const pair of state.beamPairs){
    // A committed lock is one target life. Respawning reuses the Actor but
    // must not redirect the old laser onto the new spawn. The exact retail
    // terminal tracking/fade after death remains unmeasured.
    if(pair.target&&(!pair.target.alive||actorLife(pair.target)!==pair.targetLife))pair.targetRetired=true;
    if(pair.target?.alive&&!pair.targetRetired){
      const reusable=pair.trace.length>2&&pair.trace[1].t<state.t-WAIL_TRACK_DELAY-5/FPS?pair.trace.shift():null;
      const sample=reusable||{t:0,pos:pair.target.pos.clone()};sample.t=state.t;sample.pos.copy(pair.target.pos);pair.trace.push(sample);
      // Keep the two samples bracketing the delayed damage tick. A fixed
      // 20-element ring covered only 1/6 second at 120 Hz.
      const earliest=state.t-WAIL_TRACK_DELAY-5/FPS;
      while(pair.trace.length>2&&pair.trace[1].t<earliest)pair.trace.shift();
    }
    const warnUntil=pair.warnUntil??pair.start;
    while(pair.nextWarnTick!==undefined&&pair.nextWarnTick<warnUntil-1e-8&&state.t+1e-8>=pair.nextWarnTick){
      const sample=pair.target?.alive&&!pair.targetRetired?pair.target.pos:null;
      for(let i=0;i<2;i++){
        const origin=pair.origins[i];
        const dir=sample?rt.v2.copy(sample).add(rt.v3.set(0,.75,0)).sub(origin).normalize():rt.v2.copy(pair.direction);
        const end=rt.v4.copy(origin).addScaledVector(dir,140);
        emitAction(rt,actor,'killerWail',state.serial,'telegraph',origin,end,nextSeed(state),{index:pair.index*2+i,tick:pair.warnTick});
      }
      pair.warnTick=(pair.warnTick||0)+1;pair.nextWarnTick+=5/FPS;
    }
    while(pair.nextTick<pair.until-1e-8&&state.t+1e-8>=pair.nextTick){
      if(!pair.laserStarted){pair.laserStarted=true;emitAction(rt,actor,'killerWail',state.serial,'laserStart',pair.origins[0],pair.origins[1],nextSeed(state),{index:pair.index});}
      fireWailTick(rt,actor,state,pair);pair.nextTick+=5/FPS;
    }
  }
}
function stepWailTails(rt,dt){
  const tails=rt.system?._s3WailTails;if(!tails?.length||!(dt>0))return;
  rt.system._s3WailTailClock=(rt.system._s3WailTailClock||0)+dt;
  while(rt.system._s3WailTailClock+1e-10>=1/FPS){
    rt.system._s3WailTailClock=Math.max(0,rt.system._s3WailTailClock-1/FPS);
    for(let i=tails.length-1;i>=0;i--){
      const tail=tails[i];
      if(tail.actor.remote||tail.actor.owner!==tail.owner||tail.match!==rt.api.G.match){tails.splice(i,1);continue;}
      tail.state.t+=1/FPS;stepWailPairs(rt,tail.actor,tail.state);
      if(tail.state.beamPairs.every(pair=>pair.nextTick>=pair.until-1e-8))tails.splice(i,1);
    }
    if(!tails.length){rt.system._s3WailTailClock=0;break;}
  }
}
function inkjetExhaustDamage(actor,minY,maxY,object) {
  const pos=object?.pos;if(!pos)return 0;
  const dx=pos.x-actor.pos.x,dz=pos.z-actor.pos.z;
  return dx*dx+dz*dz<=1.2*1.2&&pos.y>=minY&&pos.y<=maxY ? .5 : 0;
}
function inkjetExhaustFrame(rt,actor) {
  if(!actor?.alive||actor.remote||actor.intent?.squid||actor.form==='squid'||actor.specialActive?.id!=='inkjet')return;
  const radius=1.2,minY=actor.pos.y-2.4,maxY=actor.pos.y+.2;
  for(const victim of rt.api.G.actors||[]) {
    if(!victim?.alive||victim===actor||victim.team===actor.team)continue;
    const dx=victim.pos.x-actor.pos.x,dz=victim.pos.z-actor.pos.z,dy=victim.pos.y+.75-actor.pos.y;
    if(dx*dx+dz*dz>radius*radius||dy< -2.4||dy>.2)continue;
    const from=rt.v13.set(actor.pos.x,actor.pos.y-1.1,actor.pos.z),to=rt.v14.set(victim.pos.x,victim.pos.y+.75,victim.pos.z);
    if(rt.api.G.physics?.los&&!rt.api.G.physics.los(from,to))continue;
    withObjectDamageCause(actor,()=>rt.api.G.projectiles.applyHit(actor,victim,.5,'inkjet'),'Jetpack_Jet');
  }
  const sys=rt.system;
  if(!sys)return;
  const hasSpecials=!Array.isArray(sys._s3AllSpecialObjects)||sys._s3AllSpecialObjects.length>0;
  const hasSubs=!Array.isArray(sys._s3SubObjects)||sys._s3SubObjects.length>0||(Array.isArray(sys.bombs)&&sys.bombs.length>0);
  if(!hasSpecials&&!hasSubs)return;
  const center=rt.v12.set(actor.pos.x,actor.pos.y-1.1,actor.pos.z).clone();
  // Keep the independent center and the one escaping predicate. Unknown
  // damage hooks may retain them; only the redundant inside closure is gone.
  const damageAt=(_distance,object)=>inkjetExhaustDamage(actor,minY,maxY,object);
  if(hasSpecials)sys.s3DamageSpecialObjects?.(actor,center,2,damageAt,'Jetpack_Jet');
  if(hasSubs)sys.s3DamageSubObjects?.(actor,center,2,damageAt,'Jetpack_Jet');
}
function inkjetExhaustAdvance(rt,actor,state,dt) {
  if(!actor.alive||actor.remote||actor.intent?.squid||actor.form==='squid') {state.exhaustFrameRemainder=0;return;}
  state.exhaustFrameRemainder=(state.exhaustFrameRemainder||0)+dt;
  let ticks=0;
  while(state.exhaustFrameRemainder+1e-9>=1/FPS&&ticks++<8){
    state.exhaustFrameRemainder-=1/FPS;inkjetExhaustFrame(rt,actor);
  }
}
function deployObject(rt, actor, id, kind, pos, state, extra={}) {
  const spec=SPECIALS[id], object={
    kind,id,owner:actor,team:actor.team,specialPowerAP:state.specialPowerAP||0,activation:state.serial,serial:(state.objectSerial=((state.objectSerial||0)+1)),
    pos:pos.clone(),age:0,dur:extra.dur??spec.duration,maxRadius:extra.maxRadius??spec.radius,
    // The deploy packet is emitted in this constructor. Snapshot the WaveParam
    // source lifetime before the first packet, not after creating the device.
    maxWaveFrame:finite(extra.maxWaveFrame)&&extra.maxWaveFrame>0?extra.maxWaveFrame:0,
    damage:extra.damage??spec.near,seed:normalizedSeed(extra.seed??nextSeed(state)),dead:false,
    hp:extra.hp||0,maxHp:extra.hp||0,phase:extra.phase||'armed',index:extra.index||0,
    pulse:0,nextPulse:extra.nextPulse||.75,once:new Set(),target:extra.target?.clone?.()||null,
    width:extra.width||8,height:extra.height||4.5,normal:new rt.api.THREE.Vector3(),tangent:new rt.api.THREE.Vector3(),
    direction:extra.direction?.clone?.()||new rt.api.THREE.Vector3(),moveSpeed:extra.moveSpeed||0,
    waves:[],lastMoveEvent:0,previous:new WeakMap(),lastCross:new WeakMap(),remote:!!actor.remote,
    startDelay:extra.startDelay||0,expand:extra.expand||0,
    vel:extra.vel?.clone?.()||null,gravity:extra.gravity||0,airResist:extra.airResist||0,
  };
  if(kind==='decoy'){
    const rate=gearCurve(object.specialPowerAP,1,1.1,1.2);
    object.maxRadius=6*rate;object.paintRadius=gearCurve(object.specialPowerAP,3.5,3.8,4.1);
    object.damageBands=descriptions.superChump.splashBands.map(([r,d])=>[r*rate,d]);
  }
  if(kind==='screen'){
    const yaw=finite(extra.yaw)?extra.yaw:actor.aimYaw||actor.yaw||0;
    object.normal.set(Math.sin(yaw),0,Math.cos(yaw));object.tangent.set(Math.cos(yaw),0,-Math.sin(yaw));
  }
  object.mesh=worldMesh(rt,actor,kind,pos,extra.scale||[1,1,1]);
  addWorld(rt,object);emitObject(rt,object,'deploy');
  return object;
}
function doAreaImpact(rt, actor, id, state, center, seed=nextSeed(state), radius=null, damage=null, paint=true) {
  const spec=SPECIALS[id], d=descriptions[id], r=radius||d.radius;
  const c=groundAt(rt,center,rt.v0).clone();
  if(paint)paintDisk(rt,actor,c,Math.min(r, id==='booyahBomb'?3.7:r),seed);
  damageRadius(rt,actor,id,c,damage??d.damageMax,d.damageMin,r,id);
  fxBurst(rt,actor,c,r,'impact');
  emitAction(rt,actor,id,state.serial,'impact',c,null,seed,{radius:r,damage:damage??d.damageMax});
}
function rainmakerBarrierTarget(rt) {
  const match=rt.api.G.match,rm=match?.mode==='rainmaker'?match.ranked?.rule?.state:null;
  if(!rm?.barrier?.active||!Array.isArray(rm.pos)||rm.pos.length<3||!rm.pos.every(finite))return null;
  return {isRainmakerBarrier:true,alive:true,team:-1,nid:-2,pos:new rt.api.THREE.Vector3(rm.pos[0],rm.pos[1],rm.pos[2])};
}
function tentaTargetAlive(rt, target) {
  if(!target)return false;
  if(target.isRainmakerBarrier){
    const rm=rt.api.G.match?.mode==='rainmaker'?rt.api.G.match.ranked?.rule?.state:null;
    if(!rm?.barrier?.active||!Array.isArray(rm.pos)||rm.pos.length<3)return false;
    target.pos.set(rm.pos[0],rm.pos[1],rm.pos[2]);return true;
  }
  return !!target.alive;
}
// 11.3.0 TargetParam: OneTargetCircleArray [{Num:1,Radius:0,RandomOffset:0},{Num:9,Radius:3,RandomOffset:0.5,Bias:0.35}],
// MultiTargetCircleArray [{Num:0,RandomOffset:4,RandomOffsetBias:0.3}].
export function tentaMissileScatter(targetCount, indexInGroup, seed) {
  if(targetCount<=1){
    if(indexInGroup===0)return {ox:0,oz:0};
    const ringIdx=indexInGroup-1;
    const angle=(ringIdx/9)*Math.PI*2+seedUnit(seed,1)*0.22;
    const rOff=(Math.pow(seedUnit(seed,2),1/(1+0.35))*2-1)*0.5;
    const radius=3.0+rOff;
    return {ox:Math.cos(angle)*radius,oz:Math.sin(angle)*radius};
  }
  const angle=seedUnit(seed,1)*Math.PI*2;
  const radius=4.0*Math.pow(seedUnit(seed,2),1/(1+0.3));
  return {ox:Math.cos(angle)*radius,oz:Math.sin(angle)*radius};
}
function selectTargets(rt, actor, max=4, range=32, preview=false, minDot=.94) {
  const dir=aimDirection(rt,actor,rt.v0), out=[];
  const missiles=actor.specialActive?.id==='tentaMissiles',ap=missiles?(actorStates.get(actor)?.specialPowerAP||0):0;
  let limit;
  const actors=rt.api.G.actors,actorLen=actors?actors.length:0;
  const barrier=missiles?rainmakerBarrierTarget(rt):null;
  const total=actorLen+(barrier?1:0);
  for(let i=0;i<total;i++) {
    const target=i<actorLen?actors[i]:barrier;
    if(!target.alive||target.team===actor.team||target===actor)continue;
    const offset=rt.v1.copy(target.pos).sub(actor.pos);const d=offset.length();
    if(d>range||d<.1)continue;
    // Keep Three's zero/NaN divisor rule; the length was just sampled.
    const dot=offset.divideScalar(d||1).dot(dir);if(dot<=0)continue;
    let x=null,y=null;
    if(missiles){
      const camera=rt.api.G.camera;
      // G.camera belongs to the human viewer; bots lock through their own aim cone.
      if(camera?.isPerspectiveCamera&&!actor.isBot){const projected=(rt._missilePreview ||= target.pos.clone()).copy(target.pos);projected.y+=.7;projected.project(camera);
        const aspect=camera.aspect||1;limit??=gearCurve(ap,140,190,240)/360;
        if(projected.z< -1||Math.hypot(projected.x*aspect,projected.y)>limit)continue;
        if(preview){x=projected.x;y=projected.y;}
      }else if(dot<minDot)continue;
    }else if(dot<minDot)continue;
    out.push(preview?{actor:target,d,dot,x,y}:{actor:target,d,dot});
  }
  out.sort((a,b)=>b.dot-a.dot||a.d-b.d);
  const end=Math.trunc(+max)||0;
  out.length=end<0?Math.max(0,out.length+end):Math.min(out.length,end);
  for(let i=0;i<out.length;i++){const row=out[i];out[i]=preview?{actor:row.actor,x:row.x,y:row.y}:row.actor;}
  return out;
}
function prepareMissiles(rt, actor, state) {
  const targets=selectTargets(rt,actor,5,Infinity),origin=rt.v0.set(actor.pos.x,actor.pos.y+2.4,actor.pos.z).clone();
  if(!targets.length)return false;
  const counts=targets.length===1?[10]:targets.length===2?[5,5]:targets.map(()=>4),missiles=[];
  for(let group=0;group<targets.length;group++){
    const target=targets[group],dest=target?groundAt(rt,target.pos,rt.v2).clone():groundAt(rt,aimPoint(rt,actor,28,rt.v3),rt.v4).clone();
    const count=counts[group];
    emitAction(rt,actor,'tentaMissiles',state.serial,'target',origin,dest,nextSeed(state),{index:group,count,targetNid:target.nid??-2,targetLife:actorLife(target)});
    emitAction(rt,actor,'tentaMissiles',state.serial,'alert',dest,dest,nextSeed(state),{index:group,count,targetNid:target.nid??-2});
    for(let i=0;i<count;i++){
      const mSeed=nextSeed(state),{ox,oz}=tentaMissileScatter(targets.length,i,mSeed);
      const scatterDest=groundAt(rt,rt.v3.set(dest.x+ox,dest.y,dest.z+oz),rt.v4).clone();
      missiles.push({target,dest:scatterDest,index:i,count,ox,oz,seed:mSeed});
    }
  }
  emitAction(rt,actor,'tentaMissiles',state.serial,'lockTrigger',origin,null,nextSeed(state),{count:missiles.length});
  state.pendingMissiles=missiles;state.missileIndex=0;state.missileOrigin=origin;state.nextMissileAt=state.t;state.phase='launching';
  state.lockedTargets=targets;startSpecialGauge(actor,rt.api.G,'tentaMissiles',SPECIAL_GAUGE_FRAMES.tentaMissiles);return true;
}
function launchMissileStep(rt, actor, state) {
  const row=state.pendingMissiles?.[state.missileIndex];
  if(!row)return false;
  if(tentaTargetAlive(rt,row.target)){
    const base=groundAt(rt,row.target.pos,rt.v2);
    row.dest.copy(groundAt(rt,rt.v3.set(base.x+row.ox,base.y,base.z+row.oz),rt.v4));
  }
  const origin=state.missileOrigin,spread=(row.index-(row.count-1)/2)*.055;
  const dir=rt.v4.copy(row.dest).sub(origin);dir.x+=Math.sin(spread);dir.normalize();
  launch(rt,actor,'tentaMissiles',origin,dir,{speed:6,grav:11,drag:.08,life:TENTA_MISSILE_LIFE,arc:3.5,seed:row.seed??nextSeed(state),size:.24,
    tenta:{dest:row.dest,target:row.target,index:state.missileIndex,launchedAt:state.t,ox:row.ox,oz:row.oz,originY:origin.y}});
  state.missileIndex++;
  if(state.missileIndex>=state.pendingMissiles.length){
    emitAction(rt,actor,'tentaMissiles',state.serial,'launch',origin,null,nextSeed(state),{count:state.missileIndex});
    endSpecial(rt,actor,'launched');
  }else state.nextMissileAt+=4/FPS;
  return true;
}
// Inkjet aim: the round leaves the held Inkjet cannon (the presentation
// device mount, kid space) and must travel to the reticle point. The
// direction is taken from that same launch point; aimDirection() measured
// from the feet while the round left the chest, a parallel 1.05 WU offset
// that put every shot above the reticle. A cannon mount inside geometry
// (hugging a wall) falls back to the chest, as the main-weapon muzzle does. 11.3.0 WeaponSpJetpack gives the launcher only MoveParam.Distance=30
// and no player-velocity addition (SpawnBulletAdditionMovePlayerParam rates 0);
// the round is a Blaster-type straight shot that bursts at that range or on
// contact. Its speed is not in the table: 21 WU/s is the existing INKWAVE
// calibration, kept unchanged.
export { INKJET_RANGE, INKJET_SPEED };
const INKJET_CANNON=SPECIAL_DEVICES.inkjet.find(device=>device.aim).pos;
export function inkjetLaunchOrigin(rt,actor,out) {
  const [x,y,z]=INKJET_CANNON,yaw=actor.yaw||0,c=Math.cos(yaw),s=Math.sin(yaw);
  out.set(actor.pos.x+x*c+z*s,actor.pos.y+y,actor.pos.z-x*s+z*c);
  const physics=rt.api.G.physics,chest=rt.v3.set(actor.pos.x,actor.pos.y+1.05,actor.pos.z);
  if(typeof physics?.los==='function'&&!physics.los(chest,out))out.copy(chest);
  return out;
}
export function inkjetLaunchDirection(actor,origin,out) {
  const target=actor.aimPoint;
  out.set(0,0,0);
  if(target&&finite(target.x)&&finite(target.y)&&finite(target.z))out.copy(target).sub(origin);
  // A reticle point inside the body or behind the view keeps the camera ray.
  if(out.lengthSq()<4||(actor.aimDir&&out.dot(actor.aimDir)<0))out.copy(actor.aimDir||out);
  if(out.lengthSq()<1e-9)out.set(Math.sin(actor.aimYaw||0),0,Math.cos(actor.aimYaw||0));
  return out.normalize();
}
// Shared launch geometry for live rounds and the read-only special guide.
function specialLaunchGeometry(rt,actor,id,mode,origin,direction){
  if(id==='inkjet'){inkjetLaunchOrigin(rt,actor,origin);inkjetLaunchDirection(actor,origin,direction);}
  else if(id==='crabTank')crabLaunchGeometry(rt,actor,mode,origin,direction);
  else {origin.copy(actor.pos);origin.y+=id==='booyahBomb'?1.2:1.1;aimDirection(rt,actor,direction);}
  return {origin,direction};
}
function specialPredictionRound(rt,actor,id,mode,ap,options){
  const V=rt.api.THREE.Vector3,p={pos:new V(),prev:new V(),start:new V(),vel:new V(),fieldRadius:0,ghost:false,s3Prediction:true,fidelityMove:null};
  const geometry=specialLaunchGeometry(rt,actor,id,mode,new V(),new V());
  const opts=specialProjectileOptions(id,mode,options.charge??1,ap);
  const descriptor=opts.directOnly?directProjectileDescriptor(id,opts.radius??.22):projectileDescriptor(id,ap);
  tagSpecialRound(p);
  configureSpecialProjectile(p,actor,id,geometry.origin,geometry.direction,opts,ap,descriptor);
  if(id==='crabTank'){configureCrabProjectile(p,0);delete p.s3CrabFlightPaint;}
  return p;
}
function zipcasterHookPlan(rt,actor){
  const origin=new rt.api.THREE.Vector3(actor.pos.x,actor.pos.y+1.05,actor.pos.z);
  const direction=inkjetLaunchDirection(actor,origin,new rt.api.THREE.Vector3());
  const contact=rt.api.G.physics?.raycast?.(origin,direction,35,rt.hit,true);
  const hit=!!contact?.hit&&finite3(contact.point);
  const point=hit?contact.point.clone():origin.clone().addScaledVector(direction,35);
  const normal=hit&&finite3(contact.normal)?contact.normal.clone():new rt.api.THREE.Vector3(0,1,0);
  const distance=origin.distanceTo(point),closeFloor=hit&&normal.y>.5&&distance<3;
  return {origin,direction,point,normal,valid:hit&&distance<=35+1e-6&&!closeFloor};
}
function launchInkjet(rt,actor,state) {
  const dir=rt.v1,origin=specialLaunchGeometry(rt,actor,'inkjet',null,rt.v0,dir).origin.clone();
  launch(rt,actor,'inkjet',origin,dir,{...specialProjectileOptions('inkjet',null,1,state.specialPowerAP),seed:nextSeed(state)});
  emitAction(rt,actor,'inkjet',state.serial,'shot',origin,rt.v2.copy(origin).addScaledVector(dir,INKJET_RANGE),nextSeed(state));
}
function throwBooyah(rt,actor,state,charge) {
  paintStamp(rt,actor,actor.pos,1.8,nextSeed(state));
  const dir=rt.v1,origin=specialLaunchGeometry(rt,actor,'booyahBomb',null,rt.v0,dir).origin.clone();
  launch(rt,actor,'booyahBomb',origin,dir,{...specialProjectileOptions('booyahBomb',null,charge),seed:nextSeed(state)});
  emitAction(rt,actor,'booyahBomb',state.serial,'throw',origin,rt.v2.copy(origin).addScaledVector(dir,12),nextSeed(state),{charge:q3(charge)});
  const armor={id:'booyahBomb',t:state.t,armorHP:state.armorHP,booyahArmorGroups:state.booyahArmorGroups,until:(rt.api.G.time||0)+65/FPS};
  endSpecial(rt,actor,'thrown');booyahAfterArmor.set(actor,armor);
}
function throwStamp(rt,actor,state) {
  const dir=rt.v1,origin=specialLaunchGeometry(rt,actor,'ultraStamp','throw',rt.v0,dir).origin.clone();
  launch(rt,actor,'ultraStamp',origin,dir,{...specialProjectileOptions('ultraStamp','throw'),seed:nextSeed(state)});
  emitAction(rt,actor,'ultraStamp',state.serial,'throw',origin,rt.v2.copy(origin).addScaledVector(dir,18),nextSeed(state));
  endSpecial(rt,actor,'thrown');
}
function zipTo(rt,actor,state,target,normal) {
  state.zipStart=actor.pos.clone();state.zipTarget=target.clone();state.phase='hookStartup';state.hookStartupT=0;state.zipT=0;state.hookFlightT=0;
  // Reuse this runtime's floor/wall classification. The retail slope cutoff
  // is not exposed by the sparse hook extraction; ceilings cannot be held.
  state.zipArrivalWall=zipcasterWallContact(normal);
  state.zipNormal=normal?normal.clone():null;
  state.wallCling=false;
  // BulletBombMoveParam.SpawnSpeedZSpecUp is the hook's source velocity; the
  // player pull retains its separately calibrated 19 world-unit/s movement.
  state.hookFlightDuration=state.zipStart.distanceTo(state.zipTarget)/(3.36*FPS);
  actor.character?.trigger?.('special_zip');
  emitAction(rt,actor,'zipcaster',state.serial,'zip',actor.pos,target,nextSeed(state));
}
function zipImpact(rt,actor,state){
  state.zips++;
  const victimHits=damageBandRadius(rt,actor,state.zipTarget,descriptions.zipcaster.splashBands,6,'zipcaster');
  const impactSeed=nextSeed(state),point=groundAt(rt,state.zipTarget,rt.v1);
  paintStamp(rt,actor,point,1.4,impactSeed);paintSpecialChannels(rt,actor,point,specialPaintParams('zipcaster',state.abilityPoints||0),impactSeed);
  fxBurst(rt,actor,state.zipTarget,5.25,'hit');
  emitAction(rt,actor,'zipcaster',state.serial,'hookImpact',state.zipTarget,null,nextSeed(state),{targets:victimHits,index:state.zips});
}
// WeaponSpSkewer 11.3.0 per-frame MoveAcc=MoveBrk=.031; top speed=.405.
// A change of frame rate must not change the distance travelled in source ticks.
export function reefsliderRawSpeed(speed, braking = false, sourceFrames = 1) {
  if(!finite(speed)||!finite(sourceFrames)||sourceFrames<0)return 0;
  return clamp(speed+(braking?-.031:.031)*sourceFrames,0,.405);
}
function reefImpact(rt,actor,state,center) {
  if(state.impacted)return;state.impacted=true;
  const seed=nextSeed(state),ap=state.specialPowerAP||0,point=groundAt(rt,center,rt.v1).clone(),desc=specialDescription('reefslider',ap);
  paintDisk(rt,actor,point,state.paintRadius??desc.paintRadius,seed);
  paintSpecialChannels(rt,actor,point,specialPaintParams('reefslider',ap),seed);
  const blastCenter=rt.v2.copy(center);blastCenter.y+=.6;
  damageBandRadius(rt,actor,blastCenter,desc.splashBands,desc.radius,'reefslider',null,5);
  fxBurst(rt,actor,point,desc.radius,'impact');
  emitAction(rt,actor,'reefslider',state.serial,'impact',point,null,seed,{radius:desc.radius,paintRadius:desc.paintRadius});
  actor.invuln=Math.max(actor.invuln,28/FPS);
  actor.vel.set(0,0,0);state.phase='recovery';state.recoveryT=0;
}
function paintReefRut(rt,actor,state,from,to,dt) {
  const span=3/FPS,elapsed=state.rutPaintCarry||0;
  if(!(dt>0))return;
  for(let at=span-elapsed;at<=dt+1e-8;at+=span){
    const point=from.clone().lerp(to,clamp(at/dt,0,1));
    paintStamp(rt,actor,groundAt(rt,point,rt.v0),1.2,nextSeed(state));
  }
  state.rutPaintCarry=(elapsed+dt)%span;
}
function deployInkstrike(rt,actor,state,index) {
  const launchAt=specialDeviceLaunchOrigin(actor,rt.v2).clone();
  const flight=specialDeviceFlight(rt.api,actor,'tripleInkstrike',state.specialPowerAP);
  const marker=deployObject(rt,actor,'tripleInkstrike','marker',launchAt,state,{...flight,phase:'flight',dur:82/FPS+51/FPS,maxRadius:7.7,damage:37.5,seed:nextSeed(state),index,scale:[.36,.36,.36]});
  marker.origin=launchAt.clone();
  emitAction(rt,actor,'tripleInkstrike',state.serial,'marker',launchAt,null,marker.seed,{index});
}
function inkstrikeDamage(rt,o){
  if(o.owner.remote)return;
  // Raw BlastParam.DamageHeightUp=20; community verification measures lower
  // reach at about two trial lines (10 WU). Unlike ordinary blast LOS, this
  // column passes through solid terrain. Keep the uncertain lower bound cited.
  // https://wikiwiki.jp/splatoon3mix/ブキ/スペシャルウェポン/トリプルトルネード#a2e0a022
  const inside=pos=>pos&&Math.hypot(pos.x-o.pos.x,pos.z-o.pos.z)<=o.currentRadius
    &&pos.y-o.pos.y>=-10&&pos.y-o.pos.y<=20;
  for(const victim of rt.api.G.actors||[]){
    if(!victim?.alive||victim.team===o.team||victim===o.owner)continue;
    const center=rt.v0.copy(victim.pos);center.y+=.75;
    if(inside(center))rt.api.G.projectiles.applyHit(o.owner,victim,37.5,'tripleInkstrike');
  }
  const active=rt.system?._s3AllSpecialObjects;
  if(Array.isArray(active)&&active.length){
    const leases=rt.system._s3AllSpecialSnapshots ||= {depth:0,frames:[]},depth=leases.depth++;
    const snap=leases.frames[depth] ||= [];snap.length=active.length;
    for(let i=0;i<active.length;i++)snap[i]=active[i];
    try {
      for(let i=0;i<snap.length;i++){
        const object=snap[i];
        if(!object||object.dead)continue;
        if(inside(object.pos))specialObjectDamage(rt,o.owner,object,37.5,'tripleInkstrike',o.pos);
      }
    } finally {snap.length=0;leases.depth--;}
  }
  rt.system?.s3DamageSubObjects?.(o.owner,o.pos,Math.hypot(o.currentRadius,20),(_d,object)=>inside(object?.pos)?37.5:0,'tripleInkstrike',{pierceLOS:true});
  rt.system?.damageBigBubblerFromArea?.(o.owner,o.pos,o.currentRadius,37.5,'TripleTornado',{verticalBand:[-10,20]});
  const bombs=rt.system?.bombs;
  if(Array.isArray(bombs))for(let i=bombs.length-1;i>=0;i--){
    const b=bombs[i];
    if(!b||b.team===o.team||!inside(b.pos))continue;
    if(b.mesh)b.mesh.parent?.remove?.(b.mesh);
    bombs.splice(i,1);
  }
}
// These circles contain only deterministic numerical directions. Contact
// points, normals and terrain queries are still sampled at every use.
function specialCirclePoints(count,rotation=0,xScale=1,zScale=1){
  const points=[];
  for(let i=0;i<count;i++){
    const angle=i/count*Math.PI*2+rotation;
    points.push(Math.cos(angle)*xScale,Math.sin(angle)*zScale);
  }
  return Object.freeze(points);
}
let inkstrikePaintCircle=null;
function inkstrikePaint(rt,o,elapsed){
  if(o.owner.remote)return;
  // Raw BlastParam: PaintSpanFrame2, radius.5->7 over50F. The Wiki measures
  // floor reach +1.5/-1.2 trial lines. Preserve the existing20-point footprint
  // calibration, but never substitute damage radius7.7 or an unbounded floor.
  const radius=.5+6.5*clamp(elapsed/(50/FPS),0,1),stamp=Math.min(.78,radius),ring=radius-stamp,n=ring>0?20:1;
  const circle=n===20?(inkstrikePaintCircle ||= specialCirclePoints(20)):null;
  for(let i=0;i<n;i++){
    const from=(o._inkstrikeProbe ||= new rt.api.THREE.Vector3()).set(o.pos.x+(circle?circle[i*2]:1)*ring,o.pos.y+7.5,o.pos.z+(circle?circle[i*2+1]:0)*ring);
    const hit=rt.api.G.physics?.raycast?.(from,rt.down,13.5,rt.hit,true);let point=null;
    if(hit?.hit&&hit.normal?.y>.4&&hit.point.y>=o.pos.y-6-1e-8&&hit.point.y<=o.pos.y+7.5+1e-8)point=(o._inkstrikePoint ||= new rt.api.THREE.Vector3()).copy(hit.point).addScaledVector(hit.normal,.08);
    else {const floor=rt.api.G.level?.groundHeight?.(from.x,from.z,from.y);
      if(finite(floor)&&floor>=o.pos.y-6&&floor<=o.pos.y+7.5)point=(o._inkstrikePoint ||= new rt.api.THREE.Vector3()).copy(from).setY(floor+.08);}
    if(point)paintStamp(rt,o.owner,point,stamp,seedUnit(o.seed,(o.paintPulse||0)*32+i));
  }
  o.paintPulse=(o.paintPulse||0)+1;
}
function throwChumps(rt,actor,state) {
  if(!actor.grounded)return;
  const {target,positions}=chumpLandingPlan(rt,actor,state),origin=rt.v2.set(actor.pos.x,actor.pos.y+1.2,actor.pos.z).clone();
  const count=CHUMP_DECOY_COUNT,desc=specialDescription('superChump',state.specialPowerAP||0);
  emitAction(rt,actor,'superChump',state.serial,'target',actor.pos,target,state.seed,{count});
  for(let i=0;i<count;i++) {
    const pos=positions[i],launchDelay=chumpLaunchDelay(i);
    const obj=deployObject(rt,actor,'superChump','decoy',origin,state,{dur:chumpDuration(i),maxRadius:desc.radius,damage:70,hp:60,seed:nextSeed(state),index:i,target:pos,scale:[.72,.72,.72]});
    obj.paintRadius=desc.paintRadius;obj.splashBands=desc.splashBands;
    obj.phase='flight';obj.launchDelay=launchDelay;obj.armAt=launchDelay+CHUMP_FLIGHT_FRAMES/FPS;obj.flight=CHUMP_FLIGHT_FRAMES/FPS;obj.origin=origin.clone();
    emitAction(rt,actor,'superChump',state.serial,'balloon',origin,pos,obj.seed,{index:i});
  }
  endSpecial(rt,actor,'deployed');
}
// Presentation preview of throwChumps: the same aim, clamp and ellipse without
// advancing the activation seed. This VFX owner reuses per-activation vectors;
// the public trajectory API uses a private state copy and owns no live cache.
// Presentation read-out of the Tenta Missiles lock: the circle limit (fraction of the half screen height) and the
// opponents prepareMissiles would lock right now, so the HUD draws exactly what launches.
export function tentaMissilesLockRowsForVfx(api,actor) {
  const rt=runtimes.get(api?.Projectiles),state=actorStates.get(actor);
  if(!rt||!state||state.id!=='tentaMissiles'||!actor?.alive||actor.remote)return null;
  const limit=gearCurve(state.specialPowerAP||0,140,190,240)/360;
  const camera=rt.api.G.camera,allEnemies=[];
  if(camera?.isPerspectiveCamera&&!actor.isBot){
    const dir=aimDirection(rt,actor,rt.v0);
    for(const e of rt.api.G.actors||[]){
      if(!e?.alive||e.team===actor.team||e===actor)continue;
      const off=rt.v1.copy(e.pos).sub(actor.pos);if(off.dot(dir)<=0)continue;
      const q=(rt._missilePreview ||= e.pos.clone()).copy(e.pos);q.y+=.7;q.project(camera);
      if(q.z>=-1&&q.z<=1)allEnemies.push({actor:e,x:q.x,y:q.y});
    }
  }
  const rows=state.phase==='launching'&&Array.isArray(state.lockedTargets)
    ? state.lockedTargets.filter(t=>tentaTargetAlive(rt,t)).map(t=>({actor:t,x:null,y:null}))
    : selectTargets(rt,actor,5,Infinity,true);
  return {limit,rows,allEnemies,launching:state.phase==='launching'};
}
export function tentaMissilesLockPreview(api,actor) {
  const rt=runtimes.get(api?.Projectiles),state=actorStates.get(actor);
  if(!rt||!state||state.id!=='tentaMissiles'||!actor?.alive||actor.remote)return null;
  const selected=selectTargets(rt,actor,5,Infinity,true);
  // Preserve the public preview's Actor[] contract; VFX may reuse these
  // coordinates, while other readers continue to receive Actor references.
  return {limit:gearCurve(state.specialPowerAP||0,140,190,240)/360,
    targets:selected.map(x=>x.actor),screen:selected.map(x=>[x.x,x.y])};
}
export function superChumpLandingPreview(api,actor) {
  const rt=runtimes.get(api?.Projectiles),state=actorStates.get(actor);
  if(!rt||!state||state.id!=='superChump'||!specialTrajectoryAimReady(actor,'superChump',state))return null;
  // Collision queries stay fresh: Physics/Level expose no revision that could
  // safely certify a cached landing plan after moving colliders or platforms.
  const V=rt.api.THREE.Vector3;
  const out=state.chumpPreview||(state.chumpPreview={target:new V(),positions:Array.from({length:12},()=>new V()),direction:new V(),side:new V()});
  return chumpLandingPlan(rt,actor,state,out);
}
function chumpLandingPlan(rt,actor,state,out=null){
  let target=groundAt(rt,aimPoint(rt,actor,26,rt.v0),out?out.target:rt.v1);
  if(!out)target=target.clone();
  const offset=rt.v3.copy(target).sub(actor.pos).setY(0),distance=offset.length();
  if(distance<1e-8)offset.set(Math.sin(actor.aimYaw||0),0,Math.cos(actor.aimYaw||0));
  if(distance<18)target.copy(actor.pos).addScaledVector(offset.normalize(),18);
  else if(distance>35)target.copy(actor.pos).addScaledVector(offset.normalize(),35);
  groundAt(rt,target,target);
  return chumpPositionsFromTarget(rt,actor,state,target,out);
}
function chumpPositionsFromTarget(rt,actor,state,target,out=null){
  const count=12,positions=out?out.positions:[],rotation=seedUnit(state.seed,17)*Math.PI*2;
  const direction=(out?out.direction.copy(target):target.clone()).sub(actor.pos).setY(0).normalize(),side=out?out.side.set(direction.z,0,-direction.x):new rt.api.THREE.Vector3(direction.z,0,-direction.x);
  let ellipse=state.chumpEllipse;
  if(!ellipse||!Object.is(ellipse.rotation,rotation)){
    const outer=specialCirclePoints(8,rotation,17.5,10),inner=specialCirclePoints(4,rotation+Math.PI/4,17.5*.45,10*.45);
    ellipse=state.chumpEllipse=Object.freeze({rotation,points:Object.freeze([...outer,...inner])});
  }
  for(let i=0;i<count;i++){
    const pos=out?positions[i].copy(target):target.clone();
    pos.addScaledVector(side,ellipse.points[i*2]).addScaledVector(direction,ellipse.points[i*2+1]);
    groundAt(rt,pos,pos);
    // Public gameplay: decoys do not select a landing point outside the map.
    // Keep this deterministic preview/launch fallback inside the valid target;
    // retail edge redistribution and exact random distribution remain unmeasured.
    if(rt.api.G.level?.groundHeight?.(pos.x,pos.z,pos.y+12)===-Infinity)pos.copy(target);
    if(!out)positions.push(pos);
  }
  return out||{target,positions};
}
function deployScreen(rt,actor,state) {
  const pos=specialDeviceLaunchOrigin(actor,actor.pos.clone());
  const direction=aimDirection(rt,actor,rt.v2).setY(0);
  if(direction.lengthSq()<1e-8){const yaw=actor.aimYaw||actor.yaw||0;direction.set(Math.sin(yaw),0,Math.cos(yaw));}
  direction.normalize();
  const object=deployObject(rt,actor,'splattercolorScreen','screen',pos,state,{...specialDeviceFlight(rt.api,actor,'splattercolorScreen',state.specialPowerAP),phase:'flight',dur:680/FPS,maxRadius:15,damage:40,width:15,height:9,yaw:Math.atan2(direction.x,direction.z),direction,moveSpeed:gearCurve(state.specialPowerAP,.04,.053,.06)*FPS,seed:nextSeed(state),scale:[15/8,2,1]});
  object.target=pos.clone().add(object.normal);
  startSpecialGauge(actor,rt.api.G,'splattercolorScreen',SPECIAL_GAUGE_FRAMES.splattercolorScreen,object);
  emitObject(rt,object,'screen');
  endSpecial(rt,actor,'deployed');
}
function paintScreenDrops(rt,o,deviceAge){
  if(o.owner.remote)return;
  // WallParam:45F period,12 positions over10F, radius2.5. The raw table does
  // not expose per-drop ordering within those10F. The Wiki observes ink on
  // deployment, then drops while advancing. Emit an opening cycle, then
  // Running cycles; their phase and evenly spaced order remain calibration.
  const frame=Math.floor(deviceAge*FPS+1e-8);if(frame<0||frame>=620)return;
  o.screenPaintDrop ||= 0;
  const depth=o._screenPaintDepth||0;let lease=null;
  try {
  while(true){
    const index=o.screenPaintDrop%12,cycle=Math.floor(o.screenPaintDrop/12);
    const start=cycle===0?0:60+(cycle-1)*45;
    if(start+Math.floor(index*10/12)>frame)break;
    o.screenPaintDrop++;
    // Native raycasts consume their input synchronously. Custom raycasters
    // retain the original fresh vectors, including reference-retaining probes.
    const reusable=rt.nativeRaycast&&rt.api.G.physics?.raycast===rt.nativeRaycast;
    if(reusable&&!lease){
      const leases=o._screenPaintLeases||=([]);
      lease=leases[depth]||=( {from:o.pos.clone(),point:o.pos.clone()} );o._screenPaintDepth=depth+1;
    }
    const [x,y,z]=SCREEN_SPLASH_POSITIONS[index],from=(reusable?lease.from.copy(o.pos):o.pos.clone())
      .addScaledVector(o.tangent,x).addScaledVector(rt.up,y).addScaledVector(o.direction,z);
    const hit=rt.api.G.physics?.raycast?.(from,rt.down,60,rt.hit,true);let point=null;
    if(hit?.hit&&hit.normal?.y>.4)point=(reusable?lease.point.copy(hit.point):hit.point.clone()).addScaledVector(hit.normal,.08);
    else {const floor=rt.api.G.level?.groundHeight?.(from.x,from.z,from.y);
      if(finite(floor))point=(reusable?lease.point.copy(from):from.clone()).setY(floor+.08);}
    if(point)paintStamp(rt,o.owner,point,2.5,seedUnit(o.seed,o.screenPaintDrop));
  }
  } finally {if(lease)o._screenPaintDepth=depth;}
}
function deployWave(rt,actor,state) {
  const pos=specialDeviceLaunchOrigin(actor,actor.pos.clone());const ap=state.specialPowerAP;
  const maxRadius=gearCurve(ap,20,24,27),maxFrame=gearCurve(ap,160,192,216)/FPS;
  const object=deployObject(rt,actor,'waveBreaker','wave',pos,state,{...specialDeviceFlight(rt.api,actor,'waveBreaker',ap),phase:'flight',dur:390/FPS,maxRadius,maxWaveFrame:maxFrame,damage:45,hp:480,seed:nextSeed(state),nextPulse:1.5});
  object.hp=480;object.maxHp=480;object.pulse=0;object.maxWaveFrame=maxFrame;object.pulseFrames=[90/FPS,240/FPS,390/FPS];object.waves=[];
  startSpecialGauge(actor,rt.api.G,'waveBreaker',SPECIAL_GAUGE_FRAMES.waveBreaker,object);
  const dir=aimDirection(rt,actor,rt.v2).setY(0);
  if(dir.lengthSq()<1e-8){const yaw=actor.aimYaw||actor.yaw||0;dir.set(Math.sin(yaw),0,Math.cos(yaw));}
  object.direction=dir.normalize();
  emitObject(rt,object,'device');
  endSpecial(rt,actor,'deployed');
}
function spawnWaveFront(rt,device,pulse) {
  // An authoritative deploy packet can arrive before the remote device's
  // simulated 90/240/390F pulse. Reuse that exact wave identity rather than
  // drawing a duplicate ring with the same owner/activation/object serial.
  const serial=(device.objectSerial||device.serial)+1;
  if(device.owner.remote){
    const existing=(rt.system?._s3AllSpecialObjects||[]).find(o=>!o.dead&&o.owner===device.owner&&o.id==='waveBreaker'&&o.kind==='waveFront'&&o.activation===device.activation&&o.serial===serial);
    if(existing){device.objectSerial=serial;return existing;}
  }
  const state={serial:device.activation,objectSerial:device.objectSerial||device.serial,seed:device.seed};
  const wave=deployObject(rt,device.owner,'waveBreaker','waveFront',device.pos,state,{dur:device.maxWaveFrame,
    maxRadius:device.maxRadius,maxWaveFrame:device.maxWaveFrame,damage:45,seed:device.seed,index:pulse,scale:[1,1,1]});
  device.objectSerial=state.objectSerial;wave.maxWaveFrame=device.maxWaveFrame;wave.last=0;wave.seen=new Set();wave.pulse=pulse;
  return wave;
}
function updateWaveFront(rt,o) {
  const radius=o.maxRadius*clamp(o.age/Math.max(1/FPS,o.maxWaveFrame),0,1),previous=o.last||0;
  o.last=radius;o.currentRadius=radius;
  if(o.mesh){o.mesh.position.copy(o.pos);o.mesh.position.y+=.06;o.mesh.scale.set(radius,radius,1);}
  if(radius>0){
    for(const victim of rt.api.G.actors||[]){
      if(!victim?.alive||victim.team===o.team||o.seen.has(victim))continue;
      const dx=victim.pos.x-o.pos.x,dz=victim.pos.z-o.pos.z,outer=radius+.75;
      if((Math.abs(dx)>outer||Math.abs(dz)>outer)&&!Number.isNaN(dx)&&!Number.isNaN(dz))continue;
      const d=Math.hypot(dx,dz);
      if(d<previous-.75||d>outer)continue;
      // WaveParam's vertical range selects TERRAIN surfaces. The attack is
      // their intersection with the expanding cylinder, not an airborne
      // cylinder: a normal jump must clear the ground wave. Retain the
      // existing .08 contact skin; exact retail attack thickness is unmeasured.
      const floor=rt.api.G.level?.groundHeight?.(victim.pos.x,victim.pos.z,victim.pos.y+.6);
      const surface=victim.climbing?victim.pos.y:floor;
      if(!finite(surface)||surface-o.pos.y< -5.2||surface-o.pos.y>2.8)continue;
      if(!victim.climbing&&victim.pos.y>surface+.08)continue;
      o.seen.add(victim);
      if(!o.owner.remote)rt.api.G.projectiles.applyHit(o.owner,victim,45,'waveBreaker');
      victim.s3 ||= {};victim.s3.revealedUntil ||= {};
      victim.s3.revealedUntil[o.team]=Math.max(victim.s3.revealedUntil[o.team]||0,rt.api.G.time+8);
    }
    o.objectSeen ||= new Set();
    const active=rt.system?._s3AllSpecialObjects;
    if(Array.isArray(active)&&active.length){
      const leases=rt.system._s3AllSpecialSnapshots ||= {depth:0,frames:[]},depth=leases.depth++;
      const snap=leases.frames[depth] ||= [];snap.length=active.length;
      for(let i=0;i<active.length;i++)snap[i]=active[i];
      try {
        for(let i=0;i<snap.length;i++){
          const object=snap[i];
          if(!object||object.dead||!(object.hp>0)||object.owner?.team===o.team||o.objectSeen.has(object))continue;
          const dx=object.pos.x-o.pos.x,dz=object.pos.z-o.pos.z,r=object.collisionRadius||.72,outer=radius+r;
          if(Number.isFinite(outer)&&Number.isFinite(r)&&r>=0&&!Number.isNaN(dx)&&!Number.isNaN(dz)&&(Math.abs(dx)>outer+Math.max(1,outer)*1e-12||Math.abs(dz)>outer+Math.max(1,outer)*1e-12))continue;
          const d=Math.hypot(dx,dz);
          if(d+r<previous||d-r>radius)continue;
          const dy=object.pos.y-o.pos.y;
          if(dy<-5.2||dy>2.8)continue;
          o.objectSeen.add(object);
          specialObjectDamage(rt,o.owner,object,45,'ShockSonar_Wave',o.pos);
        }
      } finally {snap.length=0;leases.depth--;}
    }
    rt.system?.s3DamageSubObjects?.(o.owner,o.pos,radius,(d,object)=>{
      if(!object||o.objectSeen.has(object))return 0;
      const r=object.collisionRadius||.72;
      if(d+r<previous||d-r>radius)return 0;
      o.objectSeen.add(object);return 45;
    },'ShockSonar_Wave',{pierceLOS:true});
    if(!o.owner.remote)rt.system?.damageBigBubblerFromArea?.(o.owner,o.pos,o.currentRadius,45,'ShockSonar_Wave',{weakPointOnly:true,seen:o.objectSeen,innerRadius:previous,verticalBand:[-5.2,2.8]});
  }
  if(o.age>=o.dur)removeWorld(rt,o,'expire');
}
function endSpecial(rt,actor,reason='duration') {
  const state=actorStates.get(actor);
  if(!state)return;
  endActiveSpecialGauge(actor,{preserve:reason==='splat',jumping:state.id==='killerWail'&&reason==='superjump'});
  if(state.id==='zipcaster')clearZipcasterArmor(actor);
  // Fired Wail pairs are independent attacks. Death stops only pairs which
  // have not launched; a reset/teardown must not preserve gameplay objects.
  if(state.id==='killerWail'&&reason!=='reset'&&!actor.remote&&state.beamPairs.some(pair=>pair.nextTick<pair.until-1e-8)){
    const tail={...state,beamPairs:state.beamPairs};
    (rt.api.G.projectiles._s3WailTails||=[]).push({actor,owner:actor.owner,match:rt.api.G.match,state:tail});
  }
  const pos=actor.pos.clone();
  emitAction(rt,actor,state.id,state.serial,'end',pos,null,nextSeed(state),{reason});
  if(state.ballMesh){disposeMesh(rt,{mesh:state.ballMesh});state.ballMesh=null;}
  if(actor.specialActive?.id===state.id)actor.specialActive=null;
  if(actor._s3AllSpecialState===state)actor._s3AllSpecialState=null;
  deleteActorState(actor);
  actor.form='kid';
  return state;
}
function returnToOrigin(rt,actor,state,reason='duration') {
  if(!state||!actor?.alive)return endSpecial(rt,actor,reason);
  const target=state.origin.clone();
  emitAction(rt,actor,state.id,state.serial,'return',actor.pos,target,nextSeed(state));
  endSpecial(rt,actor,reason);
  // Use the public Actor super-jump path so the return shares its charge,
  // flight, landing and network events with ordinary teammate jumps.
  if(actor.superJump?.(target))return true;
  // A match transition can reject a new jump just as the special clock ends.
  // Preserve the native flight/landing implementation for that final frame.
  const from=actor.pos.clone(),distance=from.distanceTo(target);
  actor.superJumpState={phase:'flight',t:0,target,from,to:target.clone(),marker:0,dur:1.15+Math.min(.6,distance/80)};
  actor.form='squid';actor._setClimb?.(false);actor.weaponRunner?.reset?.();
  return true;
}
function crabBall(rt,actor,state,active) {
  const G=rt.api.G;
  if(state.ballMode!==!!active)emitAction(rt,actor,'crabTank',state.serial,'roll',actor.pos,null,state.seed,{rolling:!!active});
  state.ballMode=!!active;
  if(actor.specialActive){actor.specialActive.pose=active?'ball':state.cannonT>state.t?'cannon':'shooter';actor.specialActive.cannon=state.cannonT>state.t;}
  if(!active){if(state.ballMesh){disposeMesh(rt,{mesh:state.ballMesh});state.ballMesh=null;}return;}
  if(!state.ballMesh&&G.scene?.add){
    state.ballMesh=worldMesh(rt,actor,'crabBall',actor.pos,[1.28,1.05,1.28]);
    if(state.ballMesh)state.ballMesh.renderOrder=2;
  }
  if(state.ballMesh){state.ballMesh.position.copy(actor.pos);state.ballMesh.position.y+=.78;
    state.ballMesh.rotation.y=actor.yaw||0;state.ballMesh.rotation.z=Math.sin(state.t*11)*.04;}
}
function stampSwing(rt,actor,state,jump=false) {
  const dir=aimDirection(rt,actor,rt.v0),center=rt.v1.copy(actor.pos).addScaledVector(dir,jump?1.5:1.25);
  center.y+=jump?1.45:.65;
  const direct=new Set();
  for(const victim of rt.api.G.actors||[]){
    if(!victim?.alive||victim.team===actor.team||victim===actor)continue;
    const dx=victim.pos.x-center.x,dy=victim.pos.y+.7-center.y,dz=victim.pos.z-center.z;
    if(Math.hypot(dx,dz)<=1.05&&Math.abs(dy)<=(jump?2.3:1.8)){
      rt.api.G.projectiles.applyHit(actor,victim,100,'ultraStamp');direct.add(victim);
    }
  }
  damageBandRadius(rt,actor,center,STAMP_SWING_BANDS,4,'ultraStamp',direct,jump?3.5:3,'UltraStamp_Swing');
  paintStamp(rt,actor,groundAt(rt,center,rt.v2),2.2,nextSeed(state));
  fxBurst(rt,actor,center,4,'hit');
  emitAction(rt,actor,'ultraStamp',state.serial,jump?'jumpSwing':'swing',actor.pos,center,nextSeed(state),{index:state.swings++});
}
// Allied Bots answer a teammate's charging Booyah Bomb with the same Nice
// signal a player sends (one press = one released edge). Each Bot reacts after
// its own short, deterministic delay, repeats while the bomb still charges, and
// stays on its fight when it has a visible target. The press is a single-frame
// pulse so the ordinary edge, per-cheerer diminishing charge and the sender's
// gauge credit (6/3/2/1/.5) apply unchanged.
const BOT_CHEER_FIRST=.45,BOT_CHEER_SPREAD=.4,BOT_CHEER_REPEAT=.9;
function botBooyahCheer(rt,state,ally,elapsed) {
  if(!ally.bot||ally.remote||ally.specialActive||ally.bot.target)return false;
  const plan=state.botCheers||=new WeakMap();
  let next=plan.get(ally);
  if(next===undefined){
    const index=Math.max(0,(rt.api.G.actors||[]).indexOf(ally));
    next=.5+BOT_CHEER_FIRST+((index*.173)%BOT_CHEER_SPREAD);plan.set(ally,next);
  }
  if(state.cheerHeld.get(ally)===true||elapsed+1e-8<next)return false;
  plan.set(ally,elapsed+BOT_CHEER_REPEAT);
  return true;
}
function addBooyahCall(rt,owner,state,cheerer,{network=false,callId=null}={}) {
  // Every rising-edge call is a contribution. A player may call again during
  // the same activation; the five-call source cap bounds the total charge.
  if(!Number.isSafeInteger(callId)){
    cheerer._s3BooyahCheerCounter=((cheerer._s3BooyahCheerCounter||0)+1)>>>0;
    if(!cheerer._s3BooyahCheerCounter)cheerer._s3BooyahCheerCounter=1;
    callId=cheerer._s3BooyahCheerCounter;
  }
  state.cheerCalls ||= new WeakMap();
  let calls=state.cheerCalls.get(cheerer);
  if(!calls){calls={seen:new Set(),count:0};state.cheerCalls.set(cheerer,calls);}
  if(calls.seen.has(callId))return false;
  calls.seen.add(callId);
  const i=calls.count,steps=[.088,.044,.022,.011,.011];
  calls.count=i+1;
  if(i<steps.length)state.charge=Math.min(1,state.charge+steps[i]);
  creditBooyahGauge(rt,cheerer,owner,actorLife(owner),state.serial,callId,i+1);
  if(network&&Number.isInteger(owner.nid)&&Number.isInteger(actorLife(owner))&&!cheerer.remote){
    emitAction(rt,cheerer,'booyahBomb',state.serial,'cheer',cheerer.pos,owner.pos,callId,
      {ownerNid:owner.nid,ownerLife:actorLife(owner),call:i+1});
  }
  rt.api.G.fx?.burst?.(cheerer.pos,rt.up,colorOf(rt,cheerer),{count:4,speed:2,size:.07,paint:false});
  return true;
}
function creditBooyahGauge(rt,cheerer,ownerRef,ownerLife,activation,callId,ordinal=null) {
  // Splatoon 3: the cheerer's own gauge also rises. Bots simulated on this
  // client earn it like the local player; remote actors credit themselves.
  if(!(cheerer?.isLocal||cheerer?.bot)||cheerer.remote||!Number.isSafeInteger(callId))return false;
  const ownerNid=Number.isSafeInteger(ownerRef)?ownerRef:ownerRef?.nid;
  const target=ownerRef&&typeof ownerRef==='object'?ownerRef:
    rt.api.G.netm?.byNid?.get(ownerNid)||(rt.api.G.actors||[]).find(a=>a.nid===ownerNid);
  const token=typeof target?.s3CatalogueBooyah==='object'?target.s3CatalogueBooyah?.activation:target?.s3CatalogueBooyah;
  if(!target||target.team!==cheerer.team||actorLife(target)!==ownerLife||token!==activation)return false;
  const records=cheerer._s3BooyahGaugeCalls ||= new WeakMap();
  let rows=records.get(target);if(!rows){rows=new Map();records.set(target,rows);}
  const key=`${ownerLife}:${activation}`;
  let calls=rows.get(key);
  if(!calls){calls={seen:new Set(),count:0};rows.set(key,calls);}
  if(calls.seen.has(callId))return false;
  const i=Number.isSafeInteger(ordinal)&&ordinal>0?ordinal-1:calls.count;
  calls.count=Math.max(calls.count,i+1);
  if(i>=5)return false;
  calls.seen.add(callId);
  // A cheer still helps the Booyah owner, but cannot recharge the sender
  // during a placed Tacticooler's lock. Consume its identity before rejecting
  // the credit so a delayed duplicate cannot become charge after unlock.
  if(cheerer.specialActive||specialGaugeLocked(cheerer))return false;
  const points=[6,3,2,1,.5][i]||0;
  if(points<=0)return false;
  const cost=Number(cheerer.specialCost?.()??cheerer.weapon?.specialCost);
  if(!(cost>0)||!finite(cost))return false;
  const charge=Number(cheerer.s3?.modifiers?.specialCharge)||1;
  const before=Number(cheerer.special)||0,after=Math.min(cost,before+points/charge);
  if(after<=before)return false;
  cheerer.special=after;
  if(before<cost&&after>=cost)rt.api.emit?.('special:ready',{actor:cheerer});
  return true;
}
function crabRearCoreHit(victim,attacker) {
  const source=attacker?.pos;if(!source)return false;
  const dx=source.x-victim.pos.x,dy=source.y-victim.pos.y,dz=source.z-victim.pos.z,len=Math.hypot(dx,dz);
  if(dy>1.2&&dy>len*.75)return true;
  if(len<1e-6)return false;
  const yaw=Number(victim.yaw)||0,forwardX=Math.sin(yaw),forwardZ=Math.cos(yaw);
  return (dx*forwardX+dz*forwardZ)/len<-.5;
}
function segmentDistance(rt,point,from,to) {
  const d=rt.v9.subVectors(to,from),len=d.lengthSq();
  if(len<1e-9)return point.distanceTo(from);
  const t=clamp(rt.v10.subVectors(point,from).dot(d)/len,0,1);
  return point.distanceTo(rt.v11.copy(from).addScaledVector(d,t));
}
function zipContactHits(rt,actor,state,from,to) {
  state.zipHits ||= new Set();
  for(const victim of rt.api.G.actors||[]){
    if(!victim?.alive||victim.team===actor.team||state.zipHits.has(victim))continue;
    const point=rt.v12.set(victim.pos.x,victim.pos.y+.75,victim.pos.z);
    if(segmentDistance(rt,point,from,to)>1.2)continue;
    state.zipHits.add(victim);rt.api.G.projectiles.applyHit(actor,victim,60,'zipcaster');
  }
}
function stampLine(rt,actor,from,to,width,seed,depthScale=1) {
  const d=rt.v7.subVectors(to,from),len=d.length(),steps=Math.max(1,Math.ceil(len/2.5));let index=0;
  for(let i=0;i<=steps;i++){
    const p=rt.v8.copy(from).lerp(to,i/steps);
    paintStamp(rt,actor,p,Math.min(MAX_STAMP_RADIUS,width*depthScale),seedUnit(seed,index++));
  }
}
// Separate ground ink from the contact-damage cooldown. The .9 radius is the
// retained local ball footprint, NOT a recovered Nintendo paint parameter.
// Short contact probes prevent painting through bridges or while airborne.
function paintCrabRoll(rt,actor,state,from) {
  const radius=.9,to=actor.pos,length=from.distanceTo(to),steps=Math.max(1,Math.ceil(length/(radius*.5)));
  if(state.rollPaintLast&&length<1e-8&&state.rollPaintLast.distanceToSquared(to)<1e-8)return;
  const depth=state._crabPaintOptionsDepth||0;let lease=null,seedReady=false,sourceSeed,stampSeed;
  try {
  for(let i=0;i<=steps;i++){
    const probe=rt.v7.copy(from).lerp(to,i/steps);probe.y+=.25;
    const hit=rt.api.G.physics?.raycast?.(probe,rt.down,.6,rt.hit,true);
    if(!hit?.hit||!(hit.normal?.y>.4))continue;
    const point=rt.v8.copy(hit.point).addScaledVector(hit.normal,.005);
    const seed=state.rollPaintSeed;
    if(!seedReady||!Object.is(sourceSeed,seed)){
      sourceSeed=seed;stampSeed=seedUnit(seed);seedReady=seed===null||(typeof seed!=='object'&&typeof seed!=='function');
    }
    const paint=rt.api.G.paint,net=rt.api.G.netm;
    const reusable=rt.nativePaintSplat&&paint?.splat===rt.nativePaintSplat&&
      (!net||net.recSplat===rt.nativeRecSplat);
    if(reusable&&!lease){const leases=state._crabPaintOptions||=([]);lease=leases[depth]||=({});state._crabPaintOptionsDepth=depth+1;}
    const opts=reusable?lease:{};
    opts.seed=stampSeed;opts.kind='source-splash';opts.claimOwner=actor;opts.claimMode='no-special';
    if(Number.isInteger(hit.face)&&hit.face>=0)opts.face=hit.face;else delete opts.face;
    const area=rt.api.G.paint?.splat?.(point,radius,actor.team,opts);
    if(finite(area)&&area>0)actor.addTurfNoSpecial?.(area);
  }
  (state.rollPaintLast||=to.clone()).copy(to);
  } finally {if(lease){lease.claimOwner=null;state._crabPaintOptionsDepth=depth;}}
}
function crabLaunchGeometry(rt,actor,mode,origin,direction){
  crabTankShotGeometry(actor,mode,origin,direction);
  // An offset socket can extend completely through thin cover. Sweep from
  // the actor's safe centre at the authored pivot height before accepting it.
  // Keep the visible socket and the ordinary unoccluded launch identical.
  const anchor=rt.v15.copy(actor.pos);anchor.y+=CRAB_TANK_RIG.scale*CRAB_TANK_RIG[mode].pivot[1];
  const hit=rt.api.G.physics?.segment?.(anchor,origin,rt.hit,true);
  if(hit?.hit&&finite3(hit.point)&&finite3(hit.normal))
    origin.copy(hit.point).addScaledVector(hit.normal,(mode==='shooter'?.2:.1)+.005);
}
function updateWorld(rt,dt) {
  const list=rt.system._s3AllSpecialObjects;if(!Array.isArray(list)||!list.length||!(dt>0))return;
  for(let i=list.length-1;i>=0;i--)if(!list[i]||list[i].dead)list.splice(i,1);
  if(!list.length)return;
  const leases=rt.system._s3AllSpecialSnapshots ||= {depth:0,frames:[]},depth=leases.depth++;
  const snap=leases.frames[depth] ||= [];snap.length=list.length;
  for(let i=0;i<list.length;i++)snap[i]=list[i];
  try {
  for(let i=snap.length-1;i>=0;i--){
    const o=snap[i];if(!o||o.dead)continue;
    o.age+=dt;
    if(o.phase==='flight'&&o.vel&&(o.kind==='marker'||o.kind==='wave'||o.kind==='screen')){
      const from=(o._flightFrom ||= o.pos.clone()).copy(o.pos);
      const hit=stepSpecialDeviceFlight(rt.api,o,dt,rt.hit,from);
      o.mesh?.position.copy(o.pos);
      if(o.kind==='screen'||o.kind==='wave'){
        // Chimney MoveParam.DamageValueForDamageTag=4000 (400 HP) is the
        // generator's absorption tag, distinct from its40HP sheet contact.
        // A thrown Wave generator is absorbable too; its charge equivalence
        // is not exposed, so neutralize it without inventing an intake credit.
        const proxy=o.inkVacProxy ||= {owner:o.owner,team:o.team,ghost:!!o.owner.remote,
          damage:o.kind==='screen'?400:0,s3SpecialWeapon:{id:o.id}};
        for(const actor of rt.api.G.actors||[]){
          const candidate=inkVacAbsorbCandidate(actor,from,o.pos,proxy);
          if(candidate){candidate.onHit();if(proxy.s3InkVacAbsorbed)break;}
        }
        if(proxy.s3InkVacAbsorbed){removeWorld(rt,o,'expire');continue;}
      }
      if(deviceBelowWorld(rt.api,o)){removeWorld(rt,o,'expire');continue;}
      if(!hit)continue;
      if(!settleSpecialDeviceContact(o,hit))continue;
      o.landedAt=o.age;o.vel=null;
      o.phase=o.kind==='marker'?'warning':'active';
      if(o.kind==='marker')o.target=o.pos.clone();
      if(o.kind==='screen')paintScreenDrops(rt,o,0);
      emitObject(rt,o,'land');continue;
    }
    const deviceAge=o.age-(o.landedAt||0);
    if(o.kind==='marker'){
      if(deviceAge+1e-8>=82/FPS){
        // 82F from terrain attachment to the first damage frame, then 51F
        // with damage every five source frames (0,5,...50: eleven ticks).
        o.kind='strike';o.phase='active';o.dur=51/FPS;o.activeAt=o.age;
        o.maxRadius=7.7;o.currentRadius=.5;o.nextDamage=o.age+5/FPS;
        o.nextPaint=o.age+2/FPS;o.once=new Set();o.mesh?.scale.set(.2,.25,.2);
        inkstrikeDamage(rt,o);
        inkstrikePaint(rt,o,0);
        fxBurst(rt,o.owner,o.target,1.6,'deploy');emitObject(rt,o,'active');
      }
    }else if(o.kind==='strike'){
      const elapsed=o.age-(o.activeAt||0),spread=50/FPS;
      o.currentRadius=.5+(o.maxRadius-.5)*clamp(elapsed/spread,0,1);
      if(o.mesh){o.mesh.position.copy(o.pos);o.mesh.scale.set(o.currentRadius,.28,o.currentRadius);}
      const center=rt.v0.copy(o.pos);center.y+=.8;
      if(o.phase==='active'&&elapsed>=0){
        o.nextDamage=Number.isFinite(o.nextDamage)?o.nextDamage:o.age;
        if(o.age+1e-8>=o.nextDamage){
          o.nextDamage+=5/FPS;
          inkstrikeDamage(rt,o);
          rt.api.G.fx?.rain?.(center,o.currentRadius,colorOf(rt,o.owner),dt,{cloud:false});
          o.pulse=(o.pulse||0)+1;
          if(!o.owner.remote&&(o.pulse||0)%4===0)emitObject(rt,o,'pulse');
        }
        if(o.age+1e-8>=(o.nextPaint??o.age)){o.nextPaint=o.age+2/FPS;inkstrikePaint(rt,o,elapsed);}
      }
      if(elapsed+1e-8>=o.dur)removeWorld(rt,o,'expire');
    }else if(o.kind==='booyahBlast'){
      // DamageRadiusStart/End and PaintSpanFrame are 60 Hz source frames.
      // Accumulate those frames here so the per-frame 3.3 damage is invariant
      // to whether the render/update loop supplies 30, 60, or 120 Hz deltas.
      o.frameRemainder=(o.frameRemainder||0)+dt;
      o.frameCount ||= 0;
      while(o.frameRemainder+1e-9>=1/FPS&&o.frameCount<120){
        o.frameRemainder-=1/FPS;o.frameCount++;
        if(o.frameCount>30&&!o.owner.remote){
          const growth=clamp((o.frameCount-30)/40,0,1);
          const radius=o.maxRadius*growth,center=rt.v0.copy(o.pos);center.y+=.2;
          damageRadius(rt,o.owner,'booyahBomb',center,3.3,3.3,Math.max(.1,radius),'booyahBomb');
          rt.system?.damageBigBubblerFromArea?.(o.owner,center,Math.max(.1,radius),3.3,'NiceBall');
          if(o.frameCount<=36){
            const paintFrame=o.frameCount-30;
            paintBooyahGrowth(rt,o,paintFrame,o.paintRadius||13.5,o.seed);
          }
        }
      }
      const started=o.frameCount>=30,radius=started?o.maxRadius*clamp((o.frameCount-30)/40,0,1):0;
      const center=rt.v0.copy(o.pos);center.y+=.2;
      if(started)rt.api.G.fx?.ring?.(center,rt.up,colorOf(rt,o.owner),{radius,life:.1});
      if(o.frameCount>=120)removeWorld(rt,o,'expire');
    }else if(o.kind==='wave'){
      if(o.mesh)o.mesh.material.emissiveIntensity=.18+.4*Math.sin(o.age*9);
      const frame=deviceAge*FPS+1e-8,markRatio=frame<4?0:frame<10?.19+.21*(frame-4)/6:frame<18?.4+.215*(frame-10)/8:.615;
      const markRadius=o.maxRadius*markRatio,canMark=frame<=57+1e-8,
        probeBound=(canMark?Math.max(markRadius,1.2):1.2)+1e-9;
      o.contactTimes ||= new Map();
      for(const victim of rt.api.G.actors||[]){
        if(!victim?.alive||victim.team===o.team)continue;
        const dx=victim.pos.x-o.pos.x,dz=victim.pos.z-o.pos.z,dy=victim.pos.y-o.pos.y,d=Math.abs(dx)>probeBound||Math.abs(dz)>probeBound?Infinity:Math.hypot(dx,dz);
        if(canMark&&d<=markRadius&&dy>=-5.2&&dy<=2.8){
          victim.s3 ||= {};victim.s3.revealedUntil ||= {};
          // Detection has source radius records through57F; MarkingFrame45
          // is the applied status duration, not an early detector cutoff.
          // The Wiki's unspecified uniform expiry remains to be measured.
          victim.s3.revealedUntil[o.team]=Math.max(victim.s3.revealedUntil[o.team]||0,rt.api.G.time+45/FPS);
        }
        if(d<=1.2&&dy>=-.75&&dy<=2.75){
          const next=o.contactTimes.get(victim)||0;
          if(o.age+1e-8>=next){
            if(!o.owner.remote)rt.api.G.projectiles.applyHit(o.owner,victim,30,'waveBreaker');
            if(!victim.remote&&victim.vel){const inv=d>1e-6?1/d:0;victim.vel.x+=(inv?dx*inv:1)*4.5;victim.vel.z+=(inv?dz*inv:0)*4.5;}
            o.contactTimes.set(victim,o.age+.5);
          }
        }else if(o.contactTimes.get(victim)<=o.age)o.contactTimes.delete(victim);
      }
      while(o.pulse<3&&deviceAge+1e-8>=o.pulseFrames[o.pulse]){
        const pulse=o.pulse,start=o.pulseFrames[pulse];o.pulse++;
        if(!o.owner.remote)emitObject(rt,o,'pulse');
        const front=spawnWaveFront(rt,o,pulse);front.age=Math.max(0,deviceAge-start);updateWaveFront(rt,front);
      }
      if(deviceAge+1e-8>=o.dur)removeWorld(rt,o,'expire');
    }else if(o.kind==='waveFront'){
      updateWaveFront(rt,o);
      // Each emitted wave has its own source MaxFrame and must retire after
      // its last hit frame, even if the device or another wave still exists.
      if(o.age+1e-8>=o.dur)removeWorld(rt,o,'expire');
    }else if(o.kind==='decoy'){
      if(o.phase==='flight'){
        const delay=o.launchDelay||0;
        if(o.age>=delay){
          const k=clamp((o.age-delay)/Math.max(.05,o.flight||1.8),0,1);
          o.pos.copy(o.origin).lerp(o.target,k);o.pos.y+=Math.sin(k*Math.PI)*4;
          o.mesh?.position.copy(o.pos);
          if(k>=1){o.phase='active';o.mesh?.scale.setScalar(1.15);if(!o.owner.remote)paintStamp(rt,o.owner,groundAt(rt,o.pos,rt.v0),2.8,o.seed);emitObject(rt,o,'active');}
        }
      }
      if(o.age>=o.dur){
        const ap=o.specialPowerAP||0,radius=o.maxRadius||descriptions.superChump.radius;
        if(!o.owner.remote){paintDisk(rt,o.owner,o.pos,o.paintRadius,o.seed);paintSpecialChannels(rt,o.owner,o.pos,specialPaintParams('superChump',ap),o.seed);
          damageBandRadius(rt,o.owner,o.pos,o.damageBands||specialDescription('superChump',ap).splashBands,radius,'superChump',null,2.8,'superChump',o);}
        fxBurst(rt,o.owner,o.pos,radius,'explode');
        removeWorld(rt,o,'expire');
      }
    }else if(o.kind==='screen'){
      const runEnd=1+560/FPS;
      // Preserve the pre-move sample without allocating two vectors each fixed tick.
      const oldScreenPos=(o._screenOldPosScratch ||= o.pos.clone()).copy(o.lastObjectScreenPos??o.pos);
      const moving=screenRunningDelta(deviceAge,dt);
      if(moving>0)o.pos.addScaledVector(o.direction,o.moveSpeed*moving);
      o.mesh?.position.copy(o.pos).setY(o.pos.y+o.height/2);
      if(o.mesh){o.mesh.material.opacity=.27+.06*Math.sin(o.age*7);o.mesh.rotation.y=Math.atan2(o.normal.x,o.normal.z);}
      let activeVacShields=null;
      if(deviceAge>=0&&deviceAge<=runEnd){
        for(const vacOwner of rt.api.G.actors||[]){
          if(!vacOwner?.alive||vacOwner.team===o.team)continue;
          const vs=inkVacState(vacOwner);
          if(!vs||vs.phase!=='inhale')continue;
          const dx=o.pos.x-vacOwner.pos.x,dz=o.pos.z-vacOwner.pos.z,dist=Math.hypot(dx,dz);
          if(dist>18)continue;
          const aim=aimDirection(rt,vacOwner,rt.v3);aim.y=0;
          if(dist>.5&&aim.lengthSq()>1e-6&&(dx*aim.x+dz*aim.z)/(dist*aim.length())<.35)continue;
          if(!vacOwner.remote)vs.charge=Math.min(1,(vs.charge||0)+inkVacChargeFromDamage(20*dt));
          (activeVacShields ||= []).push(vacOwner);
        }
      }
      for(const victim of rt.api.G.actors||[]){
        if(!victim?.alive||victim.team===o.team)continue;
        const previous=o.previous.get(victim);
        if(deviceAge>=0&&deviceAge<=runEnd){
          const contact=screenPlayerContact(rt,o,previous,victim);
          if(contact){
            // Contact debuffs refresh continuously, independently of the 60F
            // damage cooldown. The sheet already has a hitbox during startup.
            if(!o.owner.remote||nativeScreenLive(rt,o)){
              victim.s3 ||= {};victim.s3.splattercolorUntil=Math.max(victim.s3.splattercolorUntil||0,rt.api.G.time+360/FPS);
              victim.s3.splattercolorMarkUntil=Math.max(victim.s3.splattercolorMarkUntil||0,rt.api.G.time+120/FPS);
              victim.s3.revealedUntil ||= {};victim.s3.revealedUntil[o.team]=Math.max(victim.s3.revealedUntil[o.team]||0,rt.api.G.time+120/FPS);
            }
            const vacShielded=!!activeVacShields?.some(vo=>vo.team===victim.team&&(vo===victim||vo.pos.distanceTo(victim.pos)<=8));
            const last=o.lastCross.get(victim)??-Infinity;
            // Use the source-frame object clock; G.time is shared by all
            // fixed substeps of a coarse render update.
            if(!vacShielded&&o.age-last+1e-8>=SCREEN_CONTACT_INTERVAL){
              const {sheet,player}=contact;o.lastCross.set(victim,o.age);
              if(!o.owner.remote)rt.api.G.projectiles.applyHit(o.owner,victim,40,'splattercolorScreen');
              if(!o.owner.remote){o.crossCount=(o.crossCount||0)+1;emitAction(rt,o.owner,o.id,o.activation,'cross',sheet,player,o.seed,{object:o.serial,index:o.index,tick:o.crossCount});}
            }
          }
        }
        if(previous){previous.pos.copy(victim.pos);previous.screen.copy(o.pos);}
        else o.previous.set(victim,{pos:victim.pos.clone(),screen:o.pos.clone()});
      }
      screenDamageObjects(rt,o,oldScreenPos,o.pos);(o.lastObjectScreenPos ||= o.pos.clone()).copy(o.pos);
      paintScreenDrops(rt,o,deviceAge);
      if(!o.owner.remote&&o.age-o.lastMoveEvent>=.25){o.lastMoveEvent=o.age;o.moveCount=(o.moveCount||0)+1;emitObject(rt,o,'move');}
      if(deviceAge>=o.dur)removeWorld(rt,o,'expire');
    }
  }
  } finally {snap.length=0;leases.depth--;}
}
function targetWaveOrigin(rt,actor) {
  const origin=rt.v0.set(actor.pos.x,actor.pos.y+1.7,actor.pos.z),dir=aimDirection(rt,actor,rt.v1),length=27;
  const defense=rt.system.kitBeamDefense?.(actor,origin,dir,length,42);
  let end=rt.v2.copy(origin).addScaledVector(dir,defense?Math.min(length,defense.distance):length);
  if(defense?.onHit)defense.onHit();
  for(const victim of rt.api.G.actors||[]) {
    if(!victim.alive||victim.team===actor.team)continue;
    const pos=rt.v3.set(victim.pos.x,victim.pos.y+.7,victim.pos.z),d=rt.v4.subVectors(end,origin),dd=d.lengthSq();
    const t=dd>1e-9?clamp(rt.v6.subVectors(pos,origin).dot(d)/dd,0,1):0;
    const near=rt.v5.copy(origin).addScaledVector(d,t);
    if(pos.distanceTo(near)<1.2)rt.api.G.projectiles.applyHit(actor,victim,3.5,'killerWail');
  }
  rt.api.G.fx?.ring?.(origin,dir,colorOf(rt,actor),{radius:length,life:.35});
  emitAction(rt,actor,'killerWail',actorStates.get(actor).serial,'laser',origin,end,nextSeed(actorStates.get(actor)));
}

function queueSubThrow(state,frames,thrower,arg=null) {
  if(state.throwAt!==undefined)return;
  state.throwAt=state.t+frames/FPS;state.thrower=thrower;state.throwArg=arg;
}
function runSpecialMain(actor,dt,input) {
  const special=actor.specialActive;actor.specialActive=null;
  try { actor.weaponRunner?.update?.(dt,input); }
  finally { if(actor.alive&&!actor.specialActive)actor.specialActive=special; }
}

function activeStep(rt,actor,dt) {
  const state=actorStates.get(actor),s=actor.specialActive;
  if(!state||!s||state.id!==s.id)return;
  if(!(dt>0))return;
  if(!actor.alive||actor.remote){endSpecial(rt,actor,'interrupted');return;}
  if(state.gaugeTracked&&!activeSpecialGaugeState(actor)){
    // Ownership/life/match replacement is not an authoritative action end.
    // Retire only our exact old token; never emit an end or overwrite a
    // replacement network token, form, points, or world attacks.
    if(state.id==='zipcaster')clearZipcasterArmor(actor);
    if(actor.specialActive===state.controlToken)actor.specialActive=null;
    if(actor._s3AllSpecialState===state)actor._s3AllSpecialState=null;
    deleteActorState(actor);return;
  }
  const edges=inputEdges(actor,state);
  state.t+=dt;s.t=state.t;
  syncActiveSpecialGauge(actor);
  const spec=SPECIALS[state.id],elapsed=state.t;
  if(state.throwAt!==undefined){
    if(elapsed+1e-8>=state.throwAt){const thrower=state.thrower,arg=state.throwArg;delete state.throwAt;delete state.thrower;thrower(rt,actor,state,arg);}
    return;
  }
  if(state.id==='tentaMissiles'){
    if(state.phase==='launching')dampForSpecial(actor,dt);
    else moveActor(rt,actor,dt,state,{speed:actor.intent?.squid?null:TENTA_SEARCH_MOVE_SPEED,jumpVel:TENTA_SEARCH_JUMP_VEL,squid:true});
    if(state.phase==='launching'){
      while(state.missileIndex<state.pendingMissiles.length&&elapsed+1e-8>=state.nextMissileAt)
        launchMissileStep(rt,actor,state);
    }else if(elapsed+1e-8>=state.duration)endSpecial(rt,actor,'duration');
    else if(edges.fire&&prepareMissiles(rt,actor,state))launchMissileStep(rt,actor,state);
    return;
  }
  if(state.id==='inkjet'){
    const it=actor.intent;
    if(it.squid)moveCombatSquid(rt,actor,dt,state);
    else {
      actor._setClimb?.(false);
      // Wiki hover height ~one lobby line; exact retail servo remains calibrated.
      // Query below this hover, not from above unrelated roofs/storeys.
      const probe=rt.v3.copy(actor.pos);probe.y+=.25;
      const hit=rt.api.G.physics?.raycast?.(probe,rt.down,80,rt.hit,true);
      const floor=hit?.hit&&hit.normal?.y>.4?hit.point.y:rt.api.G.level?.groundHeight?.(actor.pos.x,actor.pos.z,actor.pos.y+.25);
      if(edges.jump){state.boostUntil=elapsed+.75;emitAction(rt,actor,'inkjet',state.serial,'boost',actor.pos,null,nextSeed(state));}
      if(Number.isFinite(floor)){const boost=elapsed<(state.boostUntil||0)?2.5:0;
        actor.vel.y=clamp((floor+5+boost-actor.pos.y)*6,-12,12);
      }else actor.vel.y=Math.max(-12,actor.vel.y-24*dt);
      const move=it.move||rt.zero;
      actor.vel.x+=(move.x*5.2-actor.vel.x)*(1-Math.exp(-4*dt));
      actor.vel.z+=(move.z*5.2-actor.vel.z)*(1-Math.exp(-4*dt));
      actor.form='kid';actor.grounded=false;
      const py=actor.pos.y;actor.pos.addScaledVector(actor.vel,dt);actor._resolve?.(false,py,false);
      if(!Number.isFinite(floor)&&actor.pos.y<=(rt.api.G.level?.waterY??-4)){returnToOrigin(rt,actor,state,'void');return;}
    }
    if(it.fire&&!it.squid&&elapsed+1e-8>=(state.nextShot||0)){launchInkjet(rt,actor,state);state.nextShot=elapsed+1;}
    if(elapsed+1e-8>=state.duration)returnToOrigin(rt,actor,state,'duration');
    else inkjetExhaustAdvance(rt,actor,state,dt);
    return;
  }
  if(state.id==='booyahBomb'){
    // The user hovers at the activation point; only aim and Nice are live.
    actor.form='kid';actor.vel.set(0,0,0);actor.pos.x=state.origin.x;actor.pos.z=state.origin.z;
    actor.pos.y=state.origin.y+BOOYAH_HOVER_HEIGHT*Math.min(1,elapsed/.5);actor.grounded=false;
    if(elapsed+1e-8>=.5){
      const ap=state.specialPowerAP,chargeDt=Math.max(0,elapsed-Math.max(.5,elapsed-dt));
      state.charge=Math.min(1,state.charge+gearCurve(ap,.002,.006,.01)*chargeDt*FPS);
      if(edges.booyah&&elapsed+1e-8>=(state.nextCheer||0)){state.charge=Math.min(1,state.charge+.077);state.nextCheer=elapsed+10/FPS;}
      state.cheerHeld ||= new WeakMap();
      for(const ally of rt.api.G.actors||[])if(ally!==actor&&ally.alive&&ally.team===actor.team){
        const pressed=!!ally.intent?.booyah||botBooyahCheer(rt,state,ally,elapsed),wasPressed=state.cheerHeld.get(ally)===true;
        state.cheerHeld.set(ally,pressed);
        if(pressed&&!wasPressed)addBooyahCall(rt,actor,state,ally,{network:ally.isLocal===true});
      }
      state.armor=true;s.armor=false;s.armorHP=state.armorHP;
    }
    state.phase=state.charge>=1?'ready':'charge';s.phase=state.phase;
    if(elapsed+1e-8>=state.duration)throwBooyah(rt,actor,state,1);
    else if(state.charge>=1&&(edges.subUp||edges.fire))queueSubThrow(state,13,throwBooyah,1);
    return;
  }
  if(state.id==='ultraStamp'){
    // 11.1.0 published frame timings retained in 11.3.0:
    // activation 17F, first grounded swing windup 30F, first->second 20F,
    // continuous intervals 13F; airborne jump swing startup 8F and
    // a 40F delay before further grounded stomps. No 5F damage spam.
    const throwing=!!actor.intent.sub;
    const jumpStarted=edges.jump&&actor.intent.fire&&actor.grounded&&!throwing;
    const airAttackStarted=edges.fire&&!actor.grounded&&!throwing;
    // Holding ZR advances on its own (was a 2.6 stick-driven crawl).
    if(!(actor.intent.fire&&!throwing))state.stampHeading=null;
    moveActor(rt,actor,dt,state,{speed:actor.intent.fire&&!throwing?'stamp':null,squid:!actor.intent.fire&&!throwing,jump:true});
    if(throwing){
      if(state.stampHolding)emitAction(rt,actor,state.id,state.serial,'swingEnd',actor.pos,null,nextSeed(state));
      state.stampHolding=false;state.stampCount=0;
      state.jumpStampAt=null;state.stampHasJumpSwing=false;
    } else if(actor.intent.fire){
      if(!state.stampHolding){
        state.stampHolding=true;state.stampCount=0;
        state.nextSwing=Math.max(47/FPS,elapsed+30/FPS);
      }
      if(jumpStarted||airAttackStarted){
        state.jumpStampAt=elapsed+8/FPS;
        state.nextSwing=Math.max(state.nextSwing,elapsed+48/FPS);
      }
      if(state.jumpStampAt!==null&&elapsed+1e-8>=state.jumpStampAt){
        stampSwing(rt,actor,state,true);
        state.stampHasJumpSwing=true;
        state.jumpStampAt=null;state.nextSwing=elapsed+40/FPS;
      }else if(state.jumpStampAt===null&&elapsed+1e-8>=state.nextSwing&&actor.form!=='squid'&&actor.grounded){
        stampSwing(rt,actor,state,false);
        state.stampCount++;
        state.nextSwing=elapsed+(state.stampCount===1?20:13)/FPS;
      }
    }else{
      if(state.stampHolding)emitAction(rt,actor,state.id,state.serial,'swingEnd',actor.pos,null,nextSeed(state));
      state.stampHolding=false;state.stampCount=0;state.jumpStampAt=null;state.stampHasJumpSwing=false;
    }
    state.phase=throwing?'aimThrow':'active';s.phase=state.phase;
    if(edges.subUp || (throwing && edges.fire))queueSubThrow(state,42,throwStamp);
    else if(elapsed+1e-8>=state.duration)endSpecial(rt,actor,'duration');
    return;
  }
  if(state.id==='zipcaster'){
    let zipDt=dt;const priorForm=actor.form;
    if(state.phase==='hookStartup'){
      const remain=Math.max(0,6/FPS-(state.hookStartupT||0));
      if(zipDt+1e-8<remain){state.hookStartupT=(state.hookStartupT||0)+zipDt;actor.vel.set(0,0,0);zipDt=0;}
      else {state.hookStartupT=6/FPS;zipDt=Math.max(0,zipDt-remain);state.phase='hookFlight';}
    }
    if(state.phase==='hookFlight'){
      const remain=Math.max(0,(state.hookFlightDuration||0)-(state.hookFlightT||0));
      if(zipDt+1e-8<remain){state.hookFlightT+=zipDt;actor.vel.set(0,0,0);zipDt=0;}
      else {state.hookFlightT=state.hookFlightDuration||0;zipDt=Math.max(0,zipDt-remain);state.phase='zip';state.zipStart=actor.pos.clone();state.zipT=0;
        beginZipcasterArmor(actor,state);}
    }
    if(state.phase==='zip'&&zipDt>0){
      state.zipT+=zipDt;const from=(state._stepFrom||=new rt.api.THREE.Vector3()).copy(actor.pos),delta=rt.v0.copy(state.zipTarget).sub(actor.pos),distance=delta.length();
      if(distance<.7||state.zipT>1.35){
        zipcasterArrivalPosition(state.zipTarget,state.zipNormal,actor.pos);
        actor.vel.set(0,0,0);actor.grounded=!state.zipArrivalWall;
        state.wallCling=!!state.zipArrivalWall;
        state.phase='hookWait';state.hookWait=0;
        arriveZipcasterArmor(actor,state.zipArrivalWall);
      }
      else {delta.multiplyScalar(Math.min(1,19*zipDt/distance));actor.pos.add(delta);actor.vel.copy(delta).multiplyScalar(1/zipDt);actor.grounded=false;}
      zipContactHits(rt,actor,state,from,actor.pos);
      if(state.phase==='hookWait')zipImpact(rt,actor,state);
      state.zipPaintT=(state.zipPaintT||0)+zipDt;
      const trailPaint=specialPaintParams('zipcaster',state.abilityPoints||0),trailSpan=trailPaint.trailSpanFrames/FPS;
      if(state.zipPaintT+1e-8>=trailSpan){state.zipPaintT-=trailSpan;stampLine(rt,actor,from,actor.pos,trailPaint.trailWidth,nextSeed(state),trailPaint.trailDepthScale);}
    }else if(state.phase==='hookWait'){
      state.hookWait+=dt;actor.vel.set(0,0,0);
      if(state.wallCling){
        actor.grounded=false;
        if(state.hookWait+1e-8>=1/FPS&&actor.intent.jump&&!state._jumpHeld){
          state.wallCling=false;state.phase='ready';
          actor.vel.y=rt.api.PLAYER.jumpVel;
          if(state.zipNormal){actor.vel.x+=state.zipNormal.x*3.5;actor.vel.z+=state.zipNormal.z*3.5;}
          actor.character?.trigger?.('jump');
          rt.api.emit?.('actor:jump',{actor,surface:actor.groundTeam,swim:false});
          emitAction(rt,actor,'zipcaster',state.serial,'wallJump',actor.pos,null,nextSeed(state));
          updateZipcasterArmor(actor,{jump:true});
          actor._integrate?.(dt,false,true);
          state._jumpHeld=true;
        }else state._jumpHeld=!!actor.intent?.jump;
      }
      if(state.phase==='hookWait'&&state.hookWait+1e-8>=15/FPS)state.phase='ready';
    }else if(state.phase==='ready'){
      if(state.wallCling){
        actor.form='kid';actor.grounded=false;
        if(actor.intent.jump&&!state._jumpHeld){
          state.wallCling=false;
          actor.vel.y=rt.api.PLAYER.jumpVel;
          if(state.zipNormal){actor.vel.x+=state.zipNormal.x*3.5;actor.vel.z+=state.zipNormal.z*3.5;}
          actor.character?.trigger?.('jump');
          rt.api.emit?.('actor:jump',{actor,surface:actor.groundTeam,swim:false});
          updateZipcasterArmor(actor,{jump:true});
          actor._integrate?.(dt,false,true);
          state._jumpHeld=true;
        }else if(actor.intent.squid){
          state.wallCling=false;
          moveActor(rt,actor,dt,state,{speed:6,squid:true,jump:true});
        }else{
          actor.vel.set(0,0,0);
          state._jumpHeld=!!actor.intent?.jump;
        }
      }else moveActor(rt,actor,dt,state,{speed:actor.intent.squid?6:4.2,squid:true,jump:true});
    }
    updateZipcasterArmor(actor,{squid:priorForm!=='squid'&&actor.form==='squid'});
    state.inkFuel=Math.max(0,state.inkFuel-(state.inkDrainPerSecond??((state.inkPerSecond??.1305)*100))*dt);
    // Zipcaster has its own 1.5x special ink tank. Let the equipped native
    // WeaponRunner spend from that tank while preserving the player's normal
    // ink reserve for after the special ends. Express that reserve in native
    // main-cost units for the duration of this call: both low-ink admission
    // and debit then receive the same 67% benefit, including gear-adjusted
    // costs and progressive charge spending. Do not mutate shared/equipped
    // weapon definitions or bypass a runner's affordability check with a refund.
    const normalInk=actor.ink;
    actor.ink=state.inkFuel/ZIPCASTER_MAIN_INK_RATE;
    try{
      // WeaponSpSuperHook: ordinary shooting is allowed between hook uses,
      // never during hook flight, player pull, or 12F post-hook wait. Preserve
      // the native weapon's cadence and the single Zipcaster ink reserve.
      const canFire=(state.phase==='ready'||(state.phase==='hookWait'&&state.hookWait+1e-8>=14/FPS))&&actor.form!=='squid';
      runSpecialMain(actor,dt,{fire:canFire&&!!actor.intent.fire,
        firePressed:canFire&&edges.fire,sub:false,subReleased:false});
    }finally{
      state.inkFuel=clamp((Number(actor.ink)||0)*ZIPCASTER_MAIN_INK_RATE,0,150);
      actor.ink=normalInk;
    }
    const hookInk=state.hookInkCost??(state.hookInk??.025)*100;
    if(!actor.intent.sub)state.hookConsumed=false;
    if(state.phase==='ready'&&actor.intent.sub&&!state.hookConsumed&&elapsed+1e-8>=(state.nextHookAt||0)&&state.inkFuel>0){
      const contact=zipcasterHookPlan(rt,actor);
      // Missing terrain and floor contacts within MinLengthHook_Floor=3
      // fail exactly as the read-only hook guide reports.
      if(!contact.valid){
        state.nextHookAt=elapsed+45/FPS;state.failedHooks=(state.failedHooks||0)+1;
      }else {
        state.hookConsumed=true;
        state.nextHookAt=elapsed+ZIPCASTER_MIN_HOOK_INTERVAL;
        const target=contact.point.clone();state.inkFuel=Math.max(0,state.inkFuel-hookInk);
        state.zipHits=new Set();state.zipPaintT=0;zipTo(rt,actor,state,target,contact.normal);
      }
    }
    syncActiveSpecialGauge(actor);
    // The special tank owns duration. A last low-ink hook may complete its
    // flight/pull at zero ink; the arrival impact precedes immediate recall.
    // S3mix Zipcaster #q14bf52c, also corroborated by Inkipedia's ink-tank rule.
    if(state.inkFuel<=1e-8&&state.phase!=='hookStartup'&&state.phase!=='hookFlight'&&state.phase!=='zip')returnToOrigin(rt,actor,state,'ink');
    return;
  }
  if(state.id==='killerWail'){
    // WeaponSpMicroLaser.PlayerParam: NoShot / NoBomb / NoSquid = 40F after
    // firing. Keep ordinary movement, but do not enable the three prohibited
    // actions before their earliest source-backed recovery point.
    const controlsUnlocked=elapsed+1e-8>=40/FPS;
    moveActor(rt,actor,dt,state,{squid:controlsUnlocked});
    // Wail remains a simultaneous special layer. Once eligible, the native
    // weapon runner keeps owning main/sub cadence and ammunition.
    runSpecialMain(actor,dt,{fire:controlsUnlocked&&!!actor.intent.fire,
      firePressed:controlsUnlocked&&edges.fire,
      sub:controlsUnlocked&&!!actor.intent.sub&&actor.form!=='squid',
      subReleased:controlsUnlocked&&edges.subUp&&actor.form!=='squid'});
    const seenTarget=selectTargets(rt,actor,1,Infinity,false,WAIL_CONE_MIN_DOT)[0]||null;
    if(seenTarget){state.lastInRangeTarget=seenTarget;state.lastInRangeLife=actorLife(seenTarget);}
    while(state.beams<3&&elapsed+1e-8>=state.nextLock){lockWailPair(rt,actor,state,state.beams++);state.nextLock+=36/FPS;state.phase='laser';}
    stepWailPairs(rt,actor,state);
    if(elapsed+1e-8>=state.duration)endSpecial(rt,actor,'duration');
    return;
  }
  if(state.id==='crabTank'){
    const rolling=!!actor.intent.squid;
    state.armor=true;s.armor=false;s.armorHP=state.armorHP;
    if(state.phase==='finish'){
      crabBall(rt,actor,state,false);moveActor(rt,actor,dt,state,{speed:0,squid:false,jump:false});
      if(elapsed+1e-8>=state.finishUntil)endSpecial(rt,actor,state.finishReason||'duration');return;
    }
    if(state.armorHP<=0){
      crabBall(rt,actor,state,false);
      state.phase='finish';state.finishUntil=elapsed+25/60;state.finishReason='armorBreak';s.phase='finish';
      moveActor(rt,actor,dt,state,{speed:0,squid:false,jump:false});
      return;
    }
    if(state.wasRolling&&!rolling){state.nextShot=Math.max(state.nextShot,elapsed+20/60);state.nextCannon=Math.max(state.nextCannon,elapsed+20/60);state.fireStart=null;state.rollPaintLast=null;}
    if(rolling){state.fireStart=null;}
    state.wasRolling=rolling;
    const rollDepth=state._rollPaintFromDepth||0;
    let rollFrom=null;
    if(rolling&&actor.grounded){
      const leases=state._rollPaintFromLeases||=([]);
      rollFrom=(leases[rollDepth]||=actor.pos.clone()).copy(actor.pos);state._rollPaintFromDepth=rollDepth+1;
    }
    try {
      const wasGrounded=!!actor.grounded;
      let jumped=false;
      if(rolling){
        actor._updateClimb?.(dt,true);
        if(actor.climbing){actor.form='kid';actor._integrate?.(dt,true,false);}
        else jumped=moveActor(rt,actor,dt,state,{speed:8.5,squid:false,jump:true});
      }else jumped=moveActor(rt,actor,dt,state,{speed:'crab',squid:false,jump:true});
      if(jumped)emitAction(rt,actor,'crabTank',state.serial,'jump',actor.pos,null,nextSeed(state));
      if(!wasGrounded&&actor.grounded)emitAction(rt,actor,'crabTank',state.serial,'land',actor.pos,null,nextSeed(state));
      if(rolling&&actor.grounded)paintCrabRoll(rt,actor,state,rollFrom||actor.pos);
      else state.rollPaintLast=null;
    } finally {if(rollFrom)state._rollPaintFromDepth=rollDepth;}
    if(actor.intent.sub&&!rolling&&elapsed+1e-8<state.duration-25/60&&elapsed+1e-8>=state.nextCannon){
      const {origin,direction:dir}=specialLaunchGeometry(rt,actor,'crabTank','cannon',rt.v0,rt.v1);
      launch(rt,actor,'crabTank',origin,dir,{...specialProjectileOptions('crabTank','cannon'),seed:nextSeed(state)});
      emitAction(rt,actor,state.id,state.serial,'cannon',origin,rt.v2.copy(origin).addScaledVector(dir,16),nextSeed(state));
      state.nextCannon=elapsed+75/FPS;state.nextShot=Math.max(state.nextShot,elapsed+32/FPS);state.fireStart=null;state.cannonT=elapsed+32/60;
    }
    crabBall(rt,actor,state,rolling);
    if(!rolling&&actor.intent.fire){
      if(state.fireStart===null)state.fireStart=elapsed;
    }else state.fireStart=null;
    if(!rolling&&actor.intent.fire&&elapsed+1e-8<state.duration-25/60&&elapsed+1e-8>=state.nextShot){
      const {origin,direction:dir}=specialLaunchGeometry(rt,actor,'crabTank','shooter',rt.v0,rt.v1);
      launch(rt,actor,'crabTank',origin,dir,{...specialProjectileOptions('crabTank','shooter'),sequence:state.shotSequence++,seed:nextSeed(state)});
      emitAction(rt,actor,state.id,state.serial,'shot',origin,rt.v2.copy(origin).addScaledVector(dir,20),nextSeed(state),{damage:32});
      const progress=clamp((elapsed-state.fireStart)/(90/60),0,1),interval=12-8*Math.pow(progress,.2);
      state.nextShot=elapsed+interval/60;
    }
    if(rolling&&elapsed>=state.nextBody){state.nextBody=elapsed+.45;const c=actor.pos.clone();c.y+=.75;withObjectDamageCause(actor,()=>damageBandRadius(rt,actor,c,CRAB_BODY_BANDS,1.45,'crabTank',null,2.8,'Chariot_Body'),'Chariot_Body');}
    if(elapsed+1e-8>=state.duration){state.phase='finish';state.finishUntil=state.duration+25/60;crabBall(rt,actor,state,false);moveActor(rt,actor,dt,state,{speed:0,squid:false,jump:false});}return;
  }
  if(state.id==='reefslider'){
    if(state.phase==='recovery'){
      state.recoveryT+=dt;actor.vel.set(0,0,0);
      if(state.recoveryT+1e-8>=28/FPS)endSpecial(rt,actor,'impact');
      return;
    }
    actor.form='kid';
    if(state.phase==='startup'){
      moveActor(rt,actor,dt,state,{squid:false,jump:true});
      if(actor.grounded){state.startupT+=dt;const aim=aimDirection(rt,actor,rt.v0);aim.y=0;if(aim.lengthSq()>.01)state.direction.copy(aim.normalize());
        state.railLength=18;
        const railReach=state.railLength*clamp(state.startupT/(38/FPS),0,1);
        state.railPaintedDist=state.railPaintedDist||0;
        while(state.railPaintedDist+1.5<=railReach+1e-8){
          state.railPaintedDist+=1.5;
          const rp=rt.v1.copy(actor.pos).addScaledVector(state.direction,state.railPaintedDist);
          paintStamp(rt,actor,groundAt(rt,rp,rt.v2),1.0,nextSeed(state));
        }
        if(state.startupT+1e-8>=25/FPS)actor.invuln=Math.max(actor.invuln,1/FPS);
        if(state.startupT+1e-8>=38/FPS){
          state.phase='dash';s.phase='dash';state.dashT=0;state.travel=0;state.reefSpeedRaw=0;state.brakeQueued=false;
          actor.character?.trigger?.('special_dash');
        }}
      return;
    }
    if(state.phase==='dash'||state.phase==='brake'){
      const braking=state.phase==='brake';
      if(braking)state.brakeT+=dt;else state.dashT+=dt;
      // MoveCancelableFrame=15 forbids instant explosions. Cancel, wall contact
      // or 54F maximum dash all enter PreBurstFrame=38 braking/arming phase.
      if(!braking&&edges.fire)state.brakeQueued=true;
      if(!braking&&state.dashT+1e-8>=15/FPS&&state.brakeQueued){
        state.phase='brake';s.phase='brake';state.brakeT=0;
      }
      const isBrake=state.phase==='brake';
      const frames=clamp(dt*FPS,0,6);
      state.reefSpeedRaw=reefsliderRawSpeed(state.reefSpeedRaw||0,isBrake,frames);
      const speed=(actor.grounded?state.reefSpeedRaw:Math.min(state.reefSpeedRaw,.22))*FPS;
      actor.vel.x=state.direction.x*speed;actor.vel.z=state.direction.z*speed;
      const wasGrounded=actor.grounded;
      if(!wasGrounded)actor.vel.y=Math.max(-5,actor.vel.y-24*dt);
      const from=(state._stepFrom||=new rt.api.THREE.Vector3()).copy(actor.pos),py=actor.pos.y;
      if(actor.contacts?.wall){state.reefSpeedRaw=0;actor.vel.x=actor.vel.z=0;}
      actor.pos.addScaledVector(actor.vel,dt);
      actor._resolve?.(false,py,wasGrounded);
      paintReefRut(rt,actor,state,from,actor.pos,dt);
      if(!isBrake){
        for(const victim of rt.api.G.actors||[]){
          if(!victim?.alive||victim.team===actor.team||state.footHits.has(victim))continue;
          // WeaponSpSkewer BulletParam.CollisionRadiusForPlayer=.8 and
          // WeaponParam.OffsetLocal_DetectPlayer={X:0,Y:.8,Z:1}.
          // Sweep the rider's actual forward/upward detector, not the foot
          // position with an inflated horizontal radius (which hits upper floors).
          const point=rt.v12.set(victim.pos.x,victim.pos.y+.75,victim.pos.z);
          const detectFrom=rt.v13.copy(from).addScaledVector(state.direction,1);
          const detectTo=rt.v14.copy(actor.pos).addScaledVector(state.direction,1);
          detectFrom.y+=.8;detectTo.y+=.8;
          if(segmentDistance(rt,point,detectFrom,detectTo)<=.8){
            state.footHits.add(victim);rt.api.G.projectiles.applyHit(actor,victim,220,'reefslider');
          }
        }
      }
      // The 11.3.0 dash acceleration is horizontal: gravity must not inflate travel.
      // MoveFrame=54 is the powered slide only. The 38F preburst still
      // moves the actor, but is not extra dash distance.
      if(!isBrake)state.travel+=Math.hypot(actor.pos.x-from.x,actor.pos.z-from.z);
      actor.invuln=Math.max(actor.invuln,dt+.025);
      // Complete the 54th source movement step before starting the 38F fuse.
      if(!isBrake&&(actor.contacts?.wall||state.dashT+1e-8>=54/FPS)){
        state.phase='brake';s.phase='brake';state.brakeT=0;
      } else if(isBrake&&state.brakeT+1e-8>=38/FPS){
        reefImpact(rt,actor,state,actor.pos.clone());
      }
    }
    return;
  }
  if(state.id==='tripleInkstrike'){
    moveActor(rt,actor,dt,state,{squid:false});
    if(state.phase==='recovery'){
      if(elapsed+1e-8>=state.recoveryUntil)endSpecial(rt,actor,'deployed');
      return;
    }
    if((edges.subUp||edges.fire)&&state.shots<3)state.markerQueued=true;
    // 20F activation +14F throw. The 19F post-throw recovery and next 14F
    // throw yield a 33F spacing; this keeps the actual sub-release input path.
    if(state.markerQueued&&state.shots<3&&elapsed+14/FPS<=state.duration+1e-8
       &&elapsed+1e-8>=state.nextMarkerStart){
      state.markerQueued=false;
      queueSubThrow(state,14,(r,a,st,index)=>{
        deployInkstrike(r,a,st,index);
        st.shots++;
        st.nextMarkerStart=st.t+19/FPS;
        if(st.shots>=3){endActiveSpecialGauge(a);st.phase='recovery';st.recoveryUntil=st.t+19/FPS;if(a.specialActive)a.specialActive.phase='recovery';}
      },state.shots);
    } else if(elapsed+1e-8>=state.duration)endSpecial(rt,actor,'timeout');
    return;
  }
  if(state.id==='superChump'){
    moveActor(rt,actor,dt,state,{squid:true});
    if(edges.fire&&actor.grounded){actor.form='kid';queueSubThrow(state,13,throwChumps);return;}
    if(elapsed+1e-8>=state.duration)endSpecial(rt,actor,'duration');return;
  }
  if(state.id==='krakenRoyale'){
    // Damage helpers reuse rt.v0. Keep the aiming vector owned by this
    // activation so a simultaneous airborne attack cannot rotate a charge.
    const dir=aimDirection(rt,actor,state.aimDirection);
    if(elapsed+1e-8<1){dampForSpecial(actor,dt);state.phase='startup';s.phase=state.phase;return;}
    if(elapsed+1e-8>=state.duration){state.phase='finish';state.armor=false;s.armor=false;s.phase=state.phase;moveCombatSquid(rt,actor,dt,state,{jump:false});if(elapsed+1e-8>=state.duration+1)endSpecial(rt,actor,'duration');return;}
    if(state.phase==='startup')state.phase='active';
    state.armor=true;s.armor=true;
    actor.form='squid';actor._surface?.();actor.onEnemy=false;
    const kBombs=rt.system?.bombs;
    if(Array.isArray(kBombs))for(let i=kBombs.length-1;i>=0;i--){
      const b=kBombs[i];
      if(!b||b.team===actor.team||!b.pos)continue;
      if(Math.hypot(b.pos.x-actor.pos.x,b.pos.z-actor.pos.z)<=1.6&&Math.abs(b.pos.y-actor.pos.y)<=1.8){
        if(b.mesh)b.mesh.parent?.remove?.(b.mesh);
        kBombs.splice(i,1);
      }
    }
    if(state.phase==='dash'){
      state.dashT+=dt;const before=(state._stepFrom||=new rt.api.THREE.Vector3()).copy(actor.pos);
      // The native squid collision path follows slopes and falls through
      // grates. Removing vertical velocity every tick let a Kraken dash over
      // gaps indefinitely and collide as a humanoid with elevated platforms.
      // A released dash keeps its heading even if the movement stick changes.
      // Feed that heading into the native wall attachment path, then restore
      // the real input for the next action. A wall dash advances upward.
      const move=actor.intent.move,mx=move.x,my=move.y,mz=move.z;
      if(actor.climbing)move.set(-actor.wallN.x,0,-actor.wallN.z);
      else move.copy(state.direction);
      try{actor._updateClimb?.(dt,true);}finally{move.set(mx,my,mz);}
      const dashDirection=state.dashDirection;
      if(actor.climbing){
        dashDirection.set(0,1,0);actor.climbV=KRAKEN_MOVEMENT.dashWallSpeed;actor.vel.y=actor.climbV;
      }else{
        dashDirection.copy(state.direction);
        // Dry paintable turf is still the normal floor branch; only a
        // nonpaintable contacted face uses Dash_MoveSpeed_Floor_NoPaint.
        const face=rt.api.G.level?.faces?.[actor.ground?.face];
        const speed=face?.paintable===false?KRAKEN_MOVEMENT.dashNoPaintSpeed:KRAKEN_MOVEMENT.dashSpeed;
        actor.vel.x=dashDirection.x*speed;actor.vel.z=dashDirection.z*speed;
      }
      actor._integrate?.(dt,true,false);
      const onSurface=actor.grounded||actor.climbing;
      state.dashHits||=new Set();
      // 11.3.0 WeaponSpCastle BodyParam: CollisionDashFrontOffset=2.75,
      // CollisionDashRadiusForPlayer=1.5. Offset BOTH ends of the true
      // 3D travelled segment; never enlarge radius at the actor's feet.
      const hitFrom=rt.v13.copy(before).addScaledVector(dashDirection,2.75);
      const hitTo=rt.v14.copy(actor.pos).addScaledVector(dashDirection,2.75);
      for(const victim of (onSurface&&state.dashT<29/FPS+1e-8)?rt.api.G.actors||[]:[]){
        if(!victim?.alive||victim.team===actor.team||state.dashHits.has(victim))continue;
        if(!krakenDashSweptContact(hitFrom,hitTo,victim.pos,1.5))continue;
        // The attack capsule projects 2.75 ahead of the resolved body. A
        // solid wall can block the body while the capsule reaches past it.
        // Require native LOS from the corresponding unshifted body point.
        const sweep=rt.v2.copy(hitTo).sub(hitFrom),lengthSq=sweep.lengthSq();
        const t=lengthSq>1e-12?clamp(rt.v3.copy(victim.pos).sub(hitFrom).dot(sweep)/lengthSq,0,1):0;
        const from=rt.v3.copy(before).lerp(actor.pos,t),to=rt.v4.copy(victim.pos);
        from.y+=.05;to.y+=.05; // Avoid a floor-coplanar ray.
        if(rt.api.G.physics?.los&&!rt.api.G.physics.los(from,to))continue;
        rt.api.G.projectiles.applyHit(actor,victim,120,'krakenRoyale');
        state.dashHits.add(victim);
      }
      paintKrakenMove(rt,actor,state,dt,state.direction,true);
      // Public gameplay reference: an airborne/grate dash becomes the
      // 60-damage spinning attack, rather than retaining its grounded 120.
      if(!onSurface){state.phase='active';state.jumpAttack=true;state.jumpHits=new Set();state.jumpIndex=state.strikes++;
        // Publish the existing air-dash-to-spin transition without advancing RNG.
        emitAction(rt,actor,state.id,state.serial,'jump',actor.pos,null,state.seed,{damage:60,index:state.jumpIndex,fromDash:true});}
      else if(state.dashT+1e-8>=KRAKEN_MOVEMENT.dashTime){state.phase='active';state.dashT=0;}
    }else {
      const jumped=moveCombatSquid(rt,actor,dt,state,{speed:krakenMoveSpeed(state.phase,state.chargeT),ignoreEnemy:true});
      paintKrakenMove(rt,actor,state,dt,dir);
      if(jumped){state.jumpAttack=true;state.jumpHits=new Set();state.jumpIndex=state.strikes++;
        emitAction(rt,actor,state.id,state.serial,'jump',actor.pos,null,nextSeed(state),{damage:60,index:state.jumpIndex});}
    }
    if(state.jumpAttack){
      const center=rt.v0.copy(actor.pos);center.y+=.65;
      damageBandRadius(rt,actor,center,KRAKEN_JUMP_BANDS,2.65,'krakenRoyale',state.jumpHits||(state.jumpHits=new Set()),3);
      // The movement branch above owns contact-gated paint for jumps too.
      // Do not project an airborne spinning attack onto a distant lower floor.
      if(actor.grounded||actor.climbing){state.jumpAttack=false;
        emitAction(rt,actor,state.id,state.serial,'jumpEnd',actor.pos,null,state.seed,{index:state.jumpIndex});}
    }
    // ZR held during transformation or the previous dash starts charging as
    // soon as control returns. Startup samples input too, so an edge-only
    // check discarded that hold and required an unrelated release/repress.
    if(actor.intent.fire&&state.phase==='active'){
      state.phase='charge';state.chargeT=dt;state.direction.copy(dir).setY(0).normalize();state.dashHits=new Set();
      actor.character?.trigger?.('special_charge');
    }else if(state.phase==='charge'){
      if(actor.intent.fire){state.chargeT+=dt;state.direction.copy(dir).setY(0).normalize();}
      if(edges.fireUp){
        if(state.chargeT+1e-8>=KRAKEN_MOVEMENT.chargeTime){state.phase='dash';state.dashT=0;actor.character?.trigger?.('special_dash');}
        else {state.phase='active';state.chargeT=0;}
      }
    }
    if(elapsed+1e-8>=state.duration)endSpecial(rt,actor,'duration');return;
  }
  if(state.id==='splattercolorScreen'){
    moveActor(rt,actor,dt,state,{squid:true});
    if(edges.subUp || edges.fire)queueSubThrow(state,13,deployScreen);
    return;
  }
  if(state.id==='waveBreaker'){
    moveActor(rt,actor,dt,state,{squid:true});
    if(edges.subUp || edges.fire)queueSubThrow(state,actor.weapon.sub==='inkMine'?16:5,deployWave);
    return;
  }
}

function makeState(rt,actor,id) {
  const definition=SPECIALS[id],serial=activationSerial(actor),ap=actor.s3?.abilityPoints?.specialPower||0;
  const duration=Array.isArray(definition.duration)?gearCurve(ap,...definition.duration):definition.duration;
  const state={ id,serial,specialPowerAP:ap,t:0,duration,seed:(Math.random()*0xffffffff)>>>0,
    held:{fire:!!actor._prevIntent?.fire,sub:!!actor._prevIntent?.sub,jump:!!actor._prevIntent?.jump,squid:!!actor._prevIntent?.squid,booyah:!!actor._prevIntent?.booyah},
    phase:'active',origin:actor.pos.clone(),shots:0,beams:0,swings:0,strikes:0,zips:0,nextSwing:.05,nextBeam:.1,
    charge:0,travel:0,objectSerial:0,armor:false,hitIds:new Set(),nextBody:.2,
  };
  if(id==='booyahBomb'){state.charge=0;state.armorHP=470;state.cheerCalls=new WeakMap();state.cheerHeld=new WeakMap();actor.s3CatalogueBooyah=serial;}
  if(id==='ultraStamp'){state.stampHolding=false;state.stampCount=0;state.jumpStampAt=null;state.nextSwing=47/FPS;}
  if(id==='crabTank'){state.armorHP=500;state.cannon=false;state.nextShot=20/60;state.nextCannon=20/60;state.cannonT=0;state.fireStart=null;state.wasRolling=false;state.shotSequence=0;state.rollPaintSeed=nextSeed(state);}
  if(id==='reefslider'){state.paintRadius=gearCurve(ap,7.51,8.26,9.012);state.damageDistanceRate=gearCurve(ap,1,1.1,1.2);state.phase='startup';state.direction=aimDirection(rt,actor,new rt.api.THREE.Vector3());state.direction.y=0;state.direction.normalize();state.startupT=0;state.footHits=new Set();}
  if(id==='tripleInkstrike'){state.nextMarkerStart=20/FPS;state.markerQueued=false;}
  if(id==='waveBreaker')state.phase='ready';
  if(id==='zipcaster')state.phase='ready';
  if(id==='krakenRoyale'){state.armorHP=Infinity;state.phase='startup';state.direction=new rt.api.THREE.Vector3();state.aimDirection=new rt.api.THREE.Vector3();state.dashDirection=new rt.api.THREE.Vector3();}
  if(id==='killerWail'){
    state.phase='charge';state.beamPairs=[];state.nextLock=36/FPS;
  }
  if(id==='inkjet'){
    // Airborne/wall activation recalls to the last supported position, rather
    // than leaving its return marker suspended at the activation's height.
    // S3mix Inkjet mechanics, "特徴" (includes grate support).
    if(!actor.grounded&&finite3(actor.superJumpGround))state.origin.copy(actor.superJumpGround);
    actor.vel.y=Math.max(actor.vel.y,7.4);state.nextShot=36/FPS;
  }
  if(id==='zipcaster'){
    if(!actor.grounded&&finite3(actor.superJumpGround))state.origin.copy(actor.superJumpGround);
    state.inkFuel=150;state.abilityPoints=ap;
    state.hookInkCost=gearCurve(ap,4,2.5,1.5);state.inkDrainPerSecond=gearCurve(ap,15,13.05,12);
    state.hookInk=gearCurve(ap,.04,.025,.015);state.inkPerSecond=gearCurve(ap,.15,.1305,.12);
    state.duration=150/state.inkDrainPerSecond;}

  setActorState(actor,state);actor._s3AllSpecialState=state;
  actor.specialActive={id,t:0,phase:state.phase,armor:false,armorHP:state.armorHP,activation:serial};
  state.controlToken=actor.specialActive;
  startActiveSpecialGauge(actor,state,rt.api.G);
  if(id==='waveBreaker'||id==='splattercolorScreen'||id==='tentaMissiles')startHeldSpecialGauge(actor,rt.api.G,id);
  if(id==='superChump')startSpecialGauge(actor,rt.api.G,id,SPECIAL_GAUGE_FRAMES[id]);
  emitAction(rt,actor,id,serial,'activate',actor.pos,id==='inkjet'?state.origin:null,state.seed,{duration:q3(state.duration)});
  return state;
}


function advanceTentaMissile(rt,p,dt,targetGround,groundEpoch){
  const THREE=rt.api.THREE;
  // Retail 3-phase flight: (1) vertical rise (RiseBaseSpeedComeUnderRate=0.9),
  // (2) horizontal cruise to overhead while continuing to track target + scatter,
  // (3) 1.0s (60F) vertical drop onto the locked ground landing marker.
  const target=p.s3TentaTargetActor,ox=p.s3TentaOffsetX||0,oz=p.s3TentaOffsetZ||0;
  if(!p.s3TentaDescending&&tentaTargetAlive(rt,target)&&finite3(target.pos)&&(target.isRainmakerBarrier||actorLife(target)===p.s3TentaTargetLife)){
    const pos=target.pos,life=p.s3TentaTargetLife;let cached=targetGround.get(target);
    if(!cached){cached={pos:new THREE.Vector3()};targetGround.set(target,cached);}
    if(cached.epoch!==groundEpoch||cached.life!==life||cached.x!==pos.x||cached.y!==pos.y||cached.z!==pos.z){
      cached.x=pos.x;cached.y=pos.y;cached.z=pos.z;cached.life=life;
      groundAt(rt,pos,cached.pos);cached.epoch=groundEpoch;
    }
    if(ox||oz){
      const G=rt.api.G,physics=G?.physics,lv=G?.level;
      // Legacy levels have moving tower colliders without a static boundary.
      const hasDynamic=!Array.isArray(lv?.blocks)||lv.staticBlockCount!==lv.blocks.length;
      if(hasDynamic)tentaGroundCache.delete(p);
      const bx=cached.pos.x,by=cached.pos.y,bz=cached.pos.z,targetVec=p.s3TentaTarget,tc=tentaGroundCache.get(p);
      if(hasDynamic||!tc||tc.targetVec!==targetVec||tc.physics!==physics||tc.level!==lv||tc.bx!==bx||tc.by!==by||tc.bz!==bz||tc.ox!==ox||tc.oz!==oz){
        groundAt(rt,rt.v12.set(bx+ox,by,bz+oz),targetVec);
        if(!hasDynamic){
          if(tc){tc.level=lv;tc.targetVec=targetVec;tc.physics=physics;tc.bx=bx;tc.by=by;tc.bz=bz;tc.ox=ox;tc.oz=oz;}
          else tentaGroundCache.set(p,{level:lv,targetVec,physics,bx,by,bz,ox,oz});
        }
      }
    }else p.s3TentaTarget.copy(cached.pos);
  }
  p.s3TentaAge=(p.s3TentaAge||0)+dt;
  p.grav=0;p.drag=0;
  if(p.s3TentaAge<TENTA_RISE_TIME){
    const d=p.s3TentaDirection||rt.up,k=clamp(p.s3TentaAge/TENTA_RISE_TIME,0,1);
    p.vel.x=d.x*2.5;p.vel.z=d.z*2.5;p.vel.y=22*(1-0.1*k);
    return;
  }
  const tx=p.s3TentaTarget.x,ty=p.s3TentaTarget.y,tz=p.s3TentaTarget.z;
  const dx=tx-p.pos.x,dz=tz-p.pos.z,hDist=Math.hypot(dx,dz);
  if(!p.s3TentaDescending){
    const arrivalDist=Math.max(0.8,TENTA_CRUISE_SPEED*Math.max(dt,1/FPS));
    if(hDist<=arrivalDist||p.s3TentaAge>=TENTA_MISSILE_LIFE-TENTA_DROP_DURATION-0.2){
      p.s3TentaDescending=true;
      p.s3TentaDropAt=p.s3TentaAge;
      p.s3TentaDropDuration=TENTA_DROP_DURATION;
    }else{
      const originY=finite(p.s3TentaOriginY)?p.s3TentaOriginY:0;
      const cruiseY=Math.max(originY+14,ty+16);
      p.vel.x=(dx/hDist)*TENTA_CRUISE_SPEED;
      p.vel.z=(dz/hDist)*TENTA_CRUISE_SPEED;
      p.vel.y=clamp((cruiseY-p.pos.y)*4,-8,12);
      return;
    }
  }
  const dropDur=p.s3TentaDropDuration||TENTA_DROP_DURATION;
  const dropElapsed=Math.max(0,p.s3TentaAge-(p.s3TentaDropAt??TENTA_RISE_TIME));
  const rem=Math.max(0.05,dropDur-dropElapsed);
  p.vel.x=dx/rem;p.vel.z=dz/rem;
  p.vel.y=Math.min(-10,(ty-0.15-p.pos.y)/rem);
}

function installRuntime(api) {
  const {Actor,Projectiles,THREE}=api||{};
  if(!Actor?.prototype||!Projectiles?.prototype||!THREE?.Vector3)throw new Error('all-specials requires actual Actor, Projectiles and THREE.Vector3');
  if(Object.hasOwn(Actor.prototype,INSTALL))return runtimes.get(Projectiles)||null;
  const rt={api,Actor,Projectiles,system:api.G.projectiles||null,
    nativeRaycast:api.Physics?.prototype?.raycast,nativePaintSplat:api.PaintSystem?.prototype?.splat,
    nativeRecSplat:api.NetMatch?.prototype?.recSplat,
    v0:new THREE.Vector3(),v1:new THREE.Vector3(),v2:new THREE.Vector3(),v3:new THREE.Vector3(),v4:new THREE.Vector3(),v5:new THREE.Vector3(),
    v6:new THREE.Vector3(),v7:new THREE.Vector3(),v8:new THREE.Vector3(),v9:new THREE.Vector3(),v10:new THREE.Vector3(),v11:new THREE.Vector3(),
    v12:new THREE.Vector3(),v13:new THREE.Vector3(),v14:new THREE.Vector3(),v15:new THREE.Vector3(),
    zero:new THREE.Vector3(),up:new THREE.Vector3(0,1,0),down:new THREE.Vector3(0,-1,0),hit:api.Hit ? new api.Hit() : null};
  if(!rt.hit)rt.hit={hit:false,point:new THREE.Vector3(),normal:new THREE.Vector3(),dist:0};
  runtimes.set(Projectiles,rt);
  // The rolling Crab shell is outside the Character/deployable trees.
  // Reclaim it once the owning actor or match roster is retired.
  const retireActorPresentation=actor=>{
    if(!actor)return;
    const state=actorStates.get(actor);
    if(state?.ballMesh){disposeMesh(rt,{mesh:state.ballMesh});state.ballMesh=null;}
  };
  api.on?.('actor:removed',event=>{
    const actor=event?.actor;
    retireActorPresentation(actor);
    if(actor&&actorStates.get(actor)?.id==='ultraStamp')deleteActorState(actor);
  });
  api.on?.('match:dispose',event=>{
    retireWaveFrontGeometry(rt);retireDecoyGeometry(rt);
    for(const actor of event?.match?.actors||[])retireActorPresentation(actor);
    for(const actor of [...activeStampActors])deleteActorState(actor);
  });
  // Only native completed attacks/jumps retire wall protection. Input held
  // through hook flight / hookWait may still be denied by the action runner.
  api.on?.('weapon:fire',event=>updateZipcasterArmor(event?.actor,{fire:true}));
  api.on?.('actor:jump',event=>updateZipcasterArmor(event?.actor,{jump:true}));
  api.on?.('all:special',event=>{
    if(event?.action==='cheer'&&event.id==='booyahBomb'&&Number.isSafeInteger(event.ownerNid)&&Number.isSafeInteger(event.ownerLife)
      &&Number.isSafeInteger(event.activation)&&Number.isSafeInteger(event.seed))
      creditBooyahGauge(rt,event.actor,event.ownerNid,event.ownerLife,event.activation,event.seed,event.call);
  });
  const proto=Actor.prototype,start=proto._startSpecial,step=proto._updateSpecial,reset=proto.reset,splat=proto.splat,damage=proto.damage;
  // These presentation copies must not acquire combat authority when native
  // host adoption flips their Actor.remote flag to false. Match the ordinary
  // ghost retirement boundary and release their meshes/colliders first.
  const retireReplicas=actor=>{
    if(actor&&actorStates.get(actor)?.id==='ultraStamp')deleteActorState(actor);
    rt.system=api.G.projectiles||rt.system;if(!rt.system)return;
    for(const object of [...rt.system._s3AllSpecialObjects||[]])if(object.owner===actor&&object.remote)removeWorld(rt,object,'expire');
  };
  registerReplicaRetirement(api.G,retireReplicas);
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
  // A cancelled physical hold is not the release edge owned by this runtime.
  // Preserve already-admitted throwAt/marker startup and all action clocks.
  const cancelInput=(actor,fire,sub)=>{
    const state=actorStates.get(actor);
    if(!state||actor.remote||state.controlToken!==actor.specialActive)return;
    if(fire){
      if(state.held)state.held.fire=false;
      if(state.edges)state.edges.fireUp=false;
      if(state.id==='krakenRoyale'&&state.phase==='charge'){
        state.phase='active';state.chargeT=0;actor.specialActive.phase='active';
      }
    }
    if(sub){if(state.held)state.held.sub=false;if(state.edges)state.edges.subUp=false;}
  };
  const runner=api.WeaponRunner?.prototype;
  if(runner){
    const pending=runner.cancelPendingInput,hold=runner.cancelHold;
    runner.cancelPendingInput=function(...args){cancelInput(this.a,true,true);return pending?.apply(this,args);};
    runner.cancelHold=function(fire,sub){cancelInput(this.a,fire,sub);return hold?.call(this,fire,sub);};
  }
  const canJump=proto.canSuperJump,jump=proto.superJump,jumpStep=proto._updateSuperJump;
  Object.defineProperty(proto,INSTALL,{value:true});
  proto.canSuperJump=function(...args){
    const token=this.specialActive;
    if(token?.id!=='killerWail'||!actorStates.has(this)||this.remote)return canJump.apply(this,args);
    // Only the synchronous native admission predicate is unmasked. The
    // ordinary destination, water, life and match checks still own the jump.
    this.specialActive=null;
    try{return canJump.apply(this,args);}finally{this.specialActive=token;}
  };
  proto.superJump=function(...args){
    const wail=this.specialActive?.id==='killerWail'&&actorStates.has(this);
    const result=jump.apply(this,args);
    if(wail&&result&&this.superJumpState){endSpecial(rt,this,'superjump');this.form='squid';}
    return result;
  };
  proto._updateSuperJump=function(dt,...args){
    const gauge=activeSpecialGaugeState(this),before=this.superJumpState;
    if(gauge?.jumping&&before&&Number.isFinite(dt)&&dt>0){gauge.state.t+=dt;syncActiveSpecialGauge(this);}
    if(gauge?.jumping&&before)gauge.steppingJump=true;
    try{return jumpStep.call(this,dt,...args);}
    finally{
      if(gauge)gauge.steppingJump=false;
      if(gauge?.jumping&&before&&!this.superJumpState)endActiveSpecialGauge(this);
    }
  };
  proto._startSpecial=function(...args){
    const id=this.weapon?.special;
    if(!IDS.has(id))return start.apply(this,args);
    if(!this.alive||this.remote||this.specialActive||this.superJumpState||this.specialReady?.()===false)return undefined;
    const before=this.stats?.specials||0;
    const result=start.apply(this,args);
    if(this.alive&&this.stats?.specials===before+1&&this.special===0){
      const state=makeState(rt,this,id);rt.system=api.G.projectiles||rt.system;
      // Held main input at activation cannot stand in for a special throw.
    }
    return result;
  };
  proto._updateSpecial=function(dt,...args){
    const id=this.specialActive?.id;
    if(!IDS.has(id))return step.call(this,dt,...args);
    rt.system=api.G.projectiles||rt.system;
    if(this.remote){
      const state=actorStates.get(this);
      if(state?.gaugeTracked){endActiveSpecialGauge(this);deleteActorState(this);if(this._s3AllSpecialState===state)this._s3AllSpecialState=null;}
      this.specialActive=null;return undefined;
    }
    if(id==='crabTank'){
      if(!finite(dt)||dt<=0)return undefined;
      const state=actorStates.get(this);if(!state)return undefined;
      state.sourceCarry=(state.sourceCarry||0)+dt;
      const step=1/FPS;
      let steps=0;
      while(state.sourceCarry+1e-10>=step&&this.specialActive?.id===id&&steps<8){
        state.sourceCarry=Math.max(0,state.sourceCarry-step);
        activeStep(rt,this,step);
        steps++;
      }
      if(steps>=8&&state.sourceCarry+1e-10>=step)state.sourceCarry=0;
      return undefined;
    }
    activeStep(rt,this,dt);
    return undefined;
  };
  proto.reset=function(...args){
    const state=actorStates.get(this);if(state)endSpecial(rt,this,'reset');
    endActiveSpecialGauge(this);
    booyahAfterArmor.delete(this);this._s3AllSpecialState=null;return reset.apply(this,args);
  };
  proto.splat=function(...args){
    const state=actorStates.get(this);
    // Retail v2.0.0+: Tenta Missiles 600F gauge lock is cancelled if splatted before firing (ZR).
    if(state?.id==='tentaMissiles'&&state.phase!=='launching')endSpecialGauge(this,'tentaMissiles');
    if(state)endSpecial(rt,this,'splat');
    endActiveSpecialGauge(this,{preserve:true});
    booyahAfterArmor.delete(this);return splat.apply(this,args);
  };
  proto.damage=function(amount,attacker,source){
    const tail=booyahAfterArmor.get(this);
    if(tail&&(api.G.time||0)>=tail.until)booyahAfterArmor.delete(this);
    const state=actorStates.get(this)||((api.G.time||0)<tail?.until?tail:null);
    if(!state||!(amount>0)||source==='ink')return damage.call(this,amount,attacker,source);
    if(state.id==='krakenRoyale'&&state.t+1e-8>=1&&state.t+1e-8<state.duration){
      if(!this.remote&&this.vel&&attacker?.pos){
        const kbScale=state.phase==='dash'?0:state.phase==='charge'?1/3:1;
        if(kbScale>0){
          const dx=this.pos.x-attacker.pos.x,dz=this.pos.z-attacker.pos.z,len=Math.hypot(dx,dz);
          if(len>1e-6){
            const onTower=this._rankedOnTower===true||api.G.world?._inTowerVolume?.(this,false)===true;
            const impulse=amount*.045*kbScale*(onTower?3:1);
            this.vel.x+=(dx/len)*impulse;this.vel.z+=(dz/len)*impulse;
          }
        }
      }
      return false;
    }
    if(state.id==='crabTank'&&!state.ballMode&&crabRearCoreHit(this,attacker)){
      const armor=this.specialActive?.armor;
      if(this.specialActive)this.specialActive.armor=false;
      api.emit?.('actor:armorhit',{actor:this,absorbed:0,broken:false,core:true,kind:'crabTank'});
      try{return damage.call(this,amount,attacker,source);}finally{if(this.specialActive)this.specialActive.armor=armor;}
    }
    if((state.id==='booyahBomb'&&state.t+1e-8>=.5||state.id==='crabTank')&&state.armorHP>0){
      const shield=state.armorHP,cause=attacker?._s3AllSpecialDamageCause||source,scale=objectDamageScale(attacker,state.id,cause),scaled=amount*scale;
      const absorbed=Math.min(shield,scaled),broken=shield-absorbed<=0;
      const left=scale>0?(state.id==='booyahBomb'?(broken?booyahArmorPenetration(state,this,amount,attacker):0):Math.max(0,amount-absorbed/scale)):0;
      state.armorHP=Math.max(0,shield-absorbed);
      if(this.specialActive)this.specialActive.armorHP=state.armorHP;
      api.emit?.('actor:armorhit',{actor:this,absorbed,broken:state.armorHP<=0,kind:state.id});
      let damaged=false;
      if(scale>0&&left>0)damaged=damage.call(this,left,attacker,source);
      if(state.id==='crabTank'&&state.armorHP<=0&&actorStates.get(this)===state){
        crabBall(rt,this,state,false);
        if(state.phase!=='finish'){state.phase='finish';state.finishUntil=state.t+25/60;state.finishReason='armorBreak';if(this.specialActive)this.specialActive.phase='finish';}
      }
      return damaged;
    }
    return damage.call(this,amount,attacker,source);
  };
  const P=Projectiles.prototype,update=P.update,clear=P.clear,baseCandidate=P.kitDefenseCandidate,blast=P._blastBurst,newProjectile=P._new,projectileStep=P._step,impact=P._impact,ghostProjectile=P.ghostProjectile;
  // Projectiles are pooled, so every field owned by this module expires on reuse.
  P._new=function(...args){
    const p=newProjectile.apply(this,args);
    if(specialRoundTagged.has(p)||p.s3AllSpecial!==undefined){
      for(const key of SPECIAL_ROUND_FIELDS)if(key in p)delete p[key];
      specialRoundTagged.delete(p);
    }
    return p;
  };
  P.ghostProjectile=function(...args){
    const before=this.list.length,result=ghostProjectile.apply(this,args);
    if(this.list.length>before){const p=this.list.at(-1);
      if(p.ghost&&p.wid==='tentaMissiles'){
        const damage=p.damage;this.restoreNativeSpecialDeviceProbe?.(p,args[0],args[1]);p.damage=damage;
      }
      if(p.ghost&&p.wid==='crabTank'){
        const mode=p.type==='shot'?'shooter':'cannon';
        tagSpecialRound(p);
        p.s3AllSpecial='crabTank';p.s3AllSpecialMode=mode;p.s3PaintNoSpecial=true;
        p.s3AllSpecialFlight=sourceFlight('crabTank',mode,p.type);p.s3AllSpecialFlightCarry=0;
        configureCrabProjectile(p);
      }
    }
    return result;
  };
  if(typeof projectileStep==='function')P._step=function(p,...args){
    const cause=p?.s3AllSpecial?projectileObjectCause(p):null;
    if(cause&&!p?.ghost&&!p?.owner?.remote){
      const advance=()=>p?.s3AllSpecialFlight
        ?stepSourceFlight(this,p,args[0],projectileStep,api.G)
        :projectileStep.call(this,p,...args);
      return withObjectDamageCause(p,advance,cause);
    }
    return p?.s3AllSpecialFlight
      ?stepSourceFlight(this,p,args[0],projectileStep,api.G)
      :projectileStep.call(this,p,...args);
  };
  if(typeof impact==='function')P._impact=function(p,hit,...args){
    if(p?.s3AllSpecial==='crabTank'&&startCrabWallDrop(this,p,hit)){
      // Separate wall shock/fall/ground radii own paint at a wall contact.
      // Native impact still owns feedback; suppress its additional random disk.
      const native=api.G.paint?.splat;
      if(native){let first=true;api.G.paint.splat=function(...values){if(first){first=false;return 0;}return native.apply(this,values);};
        try{return impact.call(this,p,hit,...args);}finally{api.G.paint.splat=native;}}
    }
    return p?.s3AllSpecial==='crabTank'
      ?withCrabImpactPaint(api.G,p,hit,()=>impact.call(this,p,hit,...args))
      :impact.call(this,p,hit,...args);
  };
  P.update=function(dt){
    rt.system=this;
    const groundEpoch=rt.groundEpoch=(rt.groundEpoch||0)+1;
    const targetGround=rt.targetGround||(rt.targetGround=new WeakMap());
    // World effects use source frames too: e.g. NiceBall's 3.3 damage is per
    // 60 Hz frame, never per rendered update. Native projectile motion keeps
    // its own integrator; only catalogue devices consume this accumulator.
    if(Number.isFinite(dt)&&dt>0&&(this._s3AllSpecialObjects?.length||0)>0){
      this._s3AllSpecialWorldClock=(this._s3AllSpecialWorldClock||0)+dt;
      while(this._s3AllSpecialWorldClock+1e-10>=1/FPS){
        this._s3AllSpecialWorldClock=Math.max(0,this._s3AllSpecialWorldClock-1/FPS);
        updateWorld(rt,1/FPS);
        if(!this._s3AllSpecialObjects.length){this._s3AllSpecialWorldClock=0;break;}
      }
    }else if(!(this._s3AllSpecialObjects?.length||0))this._s3AllSpecialWorldClock=0;
    for(const p of this.list||[]){
      if(p?.s3TentaTarget&&p.s3AllSpecial==='tentaMissiles')advanceTentaMissile(rt,p,dt,targetGround,groundEpoch);
      const profile=p?.s3DamageReduce;if(!profile)continue;
      const t=Number(p.age)||0,k=clamp((t-profile.start)/Math.max(1e-6,profile.end-profile.start),0,1);
      p.damage=profile.max+(profile.min-profile.max)*k;
    }
    if(Number.isFinite(dt)&&dt>0)stepWailTails(rt,dt);
    const result=update.call(this,dt);
    updateCrabSplashVisuals(this,api.G,THREE);
    return result;
  };
  const origProtoApplyHit=P.applyHit;
  let wrappedProtoApplyHit=null;
  if(typeof origProtoApplyHit==='function'){
    wrappedProtoApplyHit=P.applyHit=function(atk,victim,dmg,src,...rest){
      const sb=activeStampBlast;
      if(sb&&sb.system===this&&activeStampActors.has(victim)&&sb.at){
        const vState=actorStates.get(victim);
        if(vState?.id==='ultraStamp'){
          const vp=sb.rt.v15.set(victim.pos.x,victim.pos.y+.75,victim.pos.z);
          const guard=stampGuardCandidate(sb.rt,sb.p||{team:atk?.team,damage:dmg},sb.at,vp,victim,vState);
          if(guard){guard.onHit?.();return false;}
        }
      }
      return origProtoApplyHit.call(this,atk,victim,dmg,src,...rest);
    };
  }
  if(typeof baseCandidate==='function')P.kitDefenseCandidate=wrapStampThrowDefense(function(p,...args){
    const ownerRt=p?.s3Prediction?predictionRt:rt;ownerRt.system=this;
    const base=baseCandidate.call(this,p,...args),from=args[0]||p?.prev,to=args[1]||p?.pos;
    const extra=from&&to?candidate(ownerRt,p,from,to):null;
    return extra&&(!base||extra.distance<base.distance)?extra:base;
  });
  if(typeof blast==='function')P._blastBurst=wrapStampThrowBlast(function(p,at,...args){
    rt.system=this;
    const deferred=p.s3TerrainBurstDeferrals||0;
    const owner=p?.owner,previousCause=owner?._s3AllSpecialDamageCause;
    const cause=projectileObjectCause(p,'blast');
    if(owner&&!p?.ghost&&!owner.remote)owner._s3AllSpecialDamageCause=cause;
    let result;
    const needStampGuard=activeStampActors.size>0&&!p?.ghost&&typeof this.applyHit==='function';
    const useProtoGuard=needStampGuard&&this.applyHit===wrappedProtoApplyHit;
    const prevStampBlast=needStampGuard?activeStampBlast:null;
    let stampBlastScratchUsed=false;
    let customOrigApplyHit=null;
    if(useProtoGuard){
      stampBlastScratchUsed=!prevStampBlast;
      const sb=stampBlastScratchUsed?_stampBlastScratch:{system:this,rt,p,at};
      if(stampBlastScratchUsed){sb.system=this;sb.rt=rt;sb.p=p;sb.at=at;}
      activeStampBlast=sb;
    }else if(needStampGuard){
      activeStampBlast=null;
      customOrigApplyHit=this.applyHit;
      this.applyHit=function(atk,victim,dmg,src,...rest){
        if(activeStampActors.has(victim)&&at){
          const vState=actorStates.get(victim);
          if(vState?.id==='ultraStamp'){
            const vp=rt.v15.set(victim.pos.x,victim.pos.y+.75,victim.pos.z);
            const guard=stampGuardCandidate(rt,p||{team:atk?.team,damage:dmg},at,vp,victim,vState);
            if(guard){guard.onHit?.();return false;}
          }
        }
        return customOrigApplyHit.call(this,atk,victim,dmg,src,...rest);
      };
    }
    try{result=blast.call(this,p,at,...args);}finally{
      if(useProtoGuard){
        activeStampBlast=prevStampBlast;
        if(stampBlastScratchUsed){_stampBlastScratch.system=null;_stampBlastScratch.rt=null;_stampBlastScratch.p=null;_stampBlastScratch.at=null;}
      }else if(customOrigApplyHit){
        this.applyHit=customOrigApplyHit;
        activeStampBlast=prevStampBlast;
      }
      if(owner){if(previousCause===undefined){if('_s3AllSpecialDamageCause' in owner)delete owner._s3AllSpecialDamageCause;}else owner._s3AllSpecialDamageCause=previousCause;}
    }
    // Terrain impact queues its complete special snapshot for the next tick.
    // Object hits and special paint belong to that flush, once, with HP damage.
    if((p.s3TerrainBurstDeferrals||0)!==deferred)return result;
    const weapon=p?.s3SpecialWeapon||p?.s3Weapon||api.WEAPONS?.[p?.wid]||api.WEAPONS?.blaster;
    const bands=weapon?.splashBands||weapon?.damageBands;
    if(!p?.ghost&&!p?.owner?.remote&&bands?.length&&p.s3AllSpecial!=='booyahBomb'){
      const radius=weapon.splashRadius||weapon.burstRadius||bands.at(-1)?.[0]||0;
      specialObjectRadius(rt,p,at,radius,d=>{
        if(p.s3AllSpecial||kitTrizookaSteppedBands(p))return bands.find(([r])=>d<=r)?.[1]??0;
        if(d<=bands[0][0])return bands[0][1];
        for(let i=1;i<bands.length;i++)if(d<=bands[i][0]){const [r0,d0]=bands[i-1],[r1,d1]=bands[i];return r1===r0?d1:d0+(d1-d0)*((d-r0)/(r1-r0));}
        return bands.at(-1)?.[1]||0;
      },cause);
    }
    if(!p?.ghost&&!p?.owner?.remote&&p?.s3AllSpecial&&p.s3AllSpecial!=='booyahBomb'&&finite(p.s3AllSpecialPaintRadius)&&p.s3AllSpecialPaintRadius>MAX_STAMP_RADIUS){
      if(p.s3AllSpecial==='crabTank'){
        // Cannon BlastParam.PaintOffsetY=.2 and PaintRadius=4.5. A remote
        // floor outside the blast cannot receive a projected full-size disk.
        const probe=rt.v7.copy(at);probe.y+=.2;
        const hit=api.G.physics?.raycast?.(probe,rt.down,p.s3AllSpecialPaintRadius+.2,rt.hit,true);
        if(hit?.hit)paintDisk(rt,p.owner,hit.point.clone().addScaledVector(hit.normal||rt.up,.08),p.s3AllSpecialPaintRadius,p.s3AllSpecialSeed||0,p.seed);
      }else paintDisk(rt,p.owner,at,p.s3AllSpecialPaintRadius,p.s3AllSpecialSeed||0,p.seed);
    }
    if(!p?.ghost&&!p?.owner?.remote&&p?.s3AllSpecial&&p.s3AllSpecial!=='booyahBomb')
      paintSpecialChannels(rt,p.owner,at,{crossRadius:p.s3AllSpecialCrossPaintRadius,crossLength:p.s3AllSpecialCrossPaintLength,
        splashAroundRadius:p.s3AllSpecialSplashAroundRadius,splashAroundCount:p.s3AllSpecialSplashAroundCount,
        splashAroundOffsetY:p.s3AllSpecialSplashAroundOffsetY,splashAroundVelocityMin:p.s3AllSpecialSplashAroundVelocityMin,
        splashAroundVelocityMax:p.s3AllSpecialSplashAroundVelocityMax,splashAroundPitchMin:p.s3AllSpecialSplashAroundPitchMin,
        splashAroundPitchMax:p.s3AllSpecialSplashAroundPitchMax},p.s3AllSpecialSeed||0);
    if(p?.s3AllSpecial==='tentaMissiles'&&at&&finite3(at)){
      const phys=api.G.physics,kbCenter=rt.v13.copy(at);kbCenter.y+=.2;
      for(const victim of api.G.actors||[]){
        if(!victim?.alive||victim.remote||victim.team===p.team||!victim.vel)continue;
        const vp=rt.v14.set(victim.pos.x,victim.pos.y+.75,victim.pos.z);
        const dist=kbCenter.distanceTo(vp);
        if(dist>=TENTA_KNOCKBACK.distance)continue;
        if(typeof phys?.los==='function'&&!phys.los(kbCenter,vp))continue;
        applySplatBombKnockback(p,victim,kbCenter,vp,dist,TENTA_KNOCKBACK);
      }
    }
    if(!p?.ghost&&!p?.owner?.remote&&p?.s3AllSpecial==='booyahBomb'){
      const seed=normalizedSeed(p.s3AllSpecialSeed||0),state=actorStates.get(p.owner)||{serial:p.s3AllSpecialActivation||1,seed,objectSerial:0};
      const pos=at.clone();
      deployObject(rt,p.owner,'booyahBomb','booyahBlast',pos,state,{dur:120/FPS,startDelay:30/FPS,expand:40/FPS,maxRadius:12.6,paintRadius:13.5,damage:3.3,seed,target:pos});
    }
    return result;
  });
  P.clear=function(...args){
    // Practice-range resetPaint clears Projectiles without resetting Actors.
    // Retire body actions now, before a later actor tick can detach old Wail
    // pairs into the otherwise freshly cleared world.
    clearActiveSpecialGauges(api.G,(actor,state)=>{
      if(actorStates.get(actor)===state)endSpecial(rt,actor,'reset');
    });
    for(const actor of [...activeStampActors])deleteActorState(actor);
    this._s3WailTails=[];this._s3WailTailClock=0;
    rt.system=this;
    clearCrabSplashVisuals(this,api.G);
    for(const object of [...(this._s3AllSpecialObjects||[])])removeWorld(rt,object,'expire');
    retireWaveFrontGeometry(rt);retireDecoyGeometry(rt);
    this._s3AllSpecialObjects=[];this._s3ScreenCount=0;delete this._s3AllSpecialSnapshots;this._s3AllSpecialWorldClock=0;return clear?.apply(this,args);
  };
  for(const [id,definition]of Object.entries(SPECIALS)){
    const current=api.SPECIALS[id]||{id,name:definition.name};
    Object.assign(current,{id,name:definition.name,duration:Array.isArray(definition.duration)?definition.duration[1]:definition.duration,
      radius:definition.radius,mechanicsInstalled:true,reference:`Leanny/splat3 11.3.0 ${definition.source}`,status:definition.status,
      projectileDescriptor:p=>id==='crabTank'&&p?.type==='shot'
        ? directProjectileDescriptor(id,finite(p.radius)?p.radius:.22) : projectileDescriptor(id,p?.s3SpecialPowerAP)});
    api.SPECIALS[id]=current;
  }
  api.allSpecialObjectCandidate=(p,startPoint,endPoint)=>candidate(rt,p,startPoint||p?.prev,endPoint||p?.pos);
  api.allSpecialObjectHit=(p,object)=>objectHitProposal(rt,p,object);
  // A separate scratch owner keeps preview queries from corrupting an active
  // combat event's vectors. State/cache writes are confined to this owner.
  const predictionRt={api,system:null,up:new THREE.Vector3(0,1,0),down:new THREE.Vector3(0,-1,0),hit:api.Hit?new api.Hit():{hit:false,point:new THREE.Vector3(),normal:new THREE.Vector3(),dist:0}};
  for(let i=0;i<16;i++)predictionRt['v'+i]=new THREE.Vector3();
  installSpecialTrajectory(api,{
    stateOf:actor=>actorStates.get(actor)||null,
    projectile:(actor,id,mode,ap,options)=>specialPredictionRound(predictionRt,actor,id,mode,ap,options),
    description:specialDescription,
    chumps:(actor,state)=>chumpLandingPlan(predictionRt,actor,{...state}),
    missiles:actor=>selectTargets(predictionRt,actor,5,Infinity,true).map(x=>x.actor),
    zipHook:actor=>zipcasterHookPlan(predictionRt,actor),
  });
  api.superChumpLandingPreview=superChumpLandingPreview;
  api.tentaMissilesLockPreview=tentaMissilesLockPreview;
  P.s3DamageSpecialObjects=function(attack,center,radius,damageAtDistance,cause=null,options={}){
    if(!attack||!center||!(radius>=0)||typeof damageAtDistance!=='function')return false;
    rt.system=this;specialObjectRadius(rt,attack,center,radius,damageAtDistance,cause,false,options);return true;
  };
  function privateProbeRuntime(system){
    const q={api,system,up:new THREE.Vector3(0,1,0),down:new THREE.Vector3(0,-1,0),zero:new THREE.Vector3(),
      hit:api.Hit?new api.Hit():{hit:false,point:new THREE.Vector3(),normal:new THREE.Vector3(),dist:0}};
    for(let i=0;i<16;i++)q['v'+i]=new THREE.Vector3();return q;
  }
  function contactSource(q){return {
    description:specialDescription,
    ground:p=>groundAt(q,p,new THREE.Vector3()),
    chumpPositions:(a,state,target)=>chumpPositionsFromTarget(q,a,state,target).positions,
    beamContact:(a,b,target)=>beamTouchesObject(q,a,b,target),
    inkjetExhaust:inkjetExhaustDamage,
  };}
  P.nativeSpecialActionDeviceContact=function(actor,payload,target,receipt,use,claimTime,options){
    const q=privateProbeRuntime(this);
    return readSpecialActionContact({api,system:this,actor,payload,target,receipt,use,claimTime,options,source:contactSource(q)})
      ||this.nativeSpecialWorldDeviceContact?.(actor,payload,target,receipt,use,claimTime,options,q)||null;
  };
  P.captureNativeSpecialWorldDeviceBirth=function(actor,payload,receipt,use){
    return sealNativeSpecialWorldDeviceBirth({api,system:this,actor,payload,receipt,use});
  };
  P.nativeSpecialWorldDeviceContact=function(actor,payload,target,receipt,use,claimTime,options,q){
    q=q||privateProbeRuntime(this);
    return readSpecialWorldContact({api,system:this,actor,payload,target,receipt,use,claimTime,options,
      screenContact:(object,start,end,device)=>screenObjectContact(q,object,start,end,device)});
  };
  P.nativeSpecialPassiveDeviceContact=function(actor,target,use,claimTime,options){
    const q=privateProbeRuntime(this);
    return readSpecialPassiveContact({api,system:this,actor,target,use,claimTime,options,source:contactSource(q)});
  };
  // Source restoration for a detached, permanently ghost contact probe. No
  // factory, pool, mesh, presentation callback or paint owner is invoked.
  P.restoreNativeSpecialDeviceProbe=function(p,actor,event){
    const id=p.wid,ap=actor.s3?.abilityPoints?.specialPower||0;
    if(id!==actor.weapon?.special)return null;
    tagSpecialRound(p);
    p.s3SpecialPowerAP=ap;
    if(id==='inkVac')return restoreNativeInkVacProbe(p)?p:null;
    if(id==='trizooka'){
      if(p.type!=='blast'||Math.abs(p.vel.length()-TRIZOOKA.spawnSpeed)>.025)return null;
      kitTrizookaGhost(p,actor,api.SPECIALS,{volleyIndex:event[28],actionIndex:event[29],specialPowerAP:ap});
      if(!Number.isInteger(p.s3VolleyIndex)||p.s3VolleyIndex<0||p.s3VolleyIndex>2||!Number.isInteger(p.s3ActionIndex)||p.s3ActionIndex<0||p.s3ActionIndex>=TRIZOOKA.maxFireActions)return null;
      p.s3Weapon=p.s3SpecialWeapon;p.damage=TRIZOOKA.directHitDamage;p.size=.22;p.life=TRIZOOKA.duration;
      p.straight=TRIZOOKA.goStraightFrames;p.grav=p.s3SpecialWeapon.grav||0;p.drag=p.s3SpecialWeapon.drag||0;p.delay=0;
      return p;
    }
    if(!['inkjet','tentaMissiles','booyahBomb','ultraStamp','crabTank'].includes(id)||!['shot','blast'].includes(p.type)||id!=='crabTank'&&p.type!=='blast')return null;
    const shot=id==='crabTank'&&p.type==='shot',mode=id==='crabTank'?(shot?'shooter':'cannon'):id==='ultraStamp'?'throw':null;
    const launch=sourceFlight(id,mode,p.type,ap),speed=launch?.spawnSpeed||(id==='inkjet'?INKJET_SPEED:id==='tentaMissiles'?6:18),kick=launch?.spawnY||(id==='tentaMissiles'?3.5:0);
    const nativeSpeed=Math.hypot(p.vel.x,p.vel.y-kick,p.vel.z);
    // The source's downward clamp is the only way a legal birth differs
    // from its sphere of launch velocities. Quantized packets get .025 WU/s.
    const clamped=launch?.spawnYMin!==undefined&&Math.abs(p.vel.y-launch.spawnYMin)<=.011&&
      Math.hypot(p.vel.x,p.vel.z)<=Math.sqrt(Math.max(0,speed*speed-(launch.spawnYMin-kick)**2))+.025;
    if(Math.abs(nativeSpeed-speed)>.025&&!clamped)return null;
    p.s3AllSpecial=id;p.s3AllSpecialMode=mode;p.s3PaintNoSpecial=true;
    p.s3SpecialWeapon=shot?directProjectileDescriptor(id,1.6):projectileDescriptor(id,ap);p.s3Weapon=p.s3SpecialWeapon;
    p.damage=shot?32:p.s3SpecialWeapon.directDamage;p.delay=0;
    if(id==='inkjet')Object.assign(p,{life:INKJET_RANGE/INKJET_SPEED,straight:INKJET_RANGE/INKJET_SPEED+1,grav:0,drag:0,size:.24});
    if(id==='tentaMissiles'){
      Object.assign(p,{life:TENTA_MISSILE_LIFE,straight:.16,grav:11,drag:.08,size:.24});
      const meta=event.find(x=>x&&typeof x==='object'&&!Array.isArray(x)&&Array.isArray(x.s3Tenta))?.s3Tenta;
      if(!Array.isArray(meta)||meta.length!==7||!meta.every(finite)||!meta.slice(0,4).every(Number.isSafeInteger)||meta[0]<1||meta[1]<0||meta[1]>=20||(meta[2]<0&&meta[2]!==-2)||meta[3]<0)return null;
      p.s3TentaWire=meta.slice();p.s3AllSpecialActivation=meta[0];p.s3TentaTarget=new THREE.Vector3(...meta.slice(4));
      p.s3TentaTargetActor=meta[2]===-2?rainmakerBarrierTarget(rt):api.G.netm?.byNid?.get(meta[2]);p.s3TentaTargetLife=meta[3];
      p.s3TentaAge=0;p.s3TentaDescending=false;p.s3TentaDirection=p.vel.clone();p.s3TentaDirection.y-=3.5;p.s3TentaDirection.normalize();
      p.s3TentaOffsetX=0;p.s3TentaOffsetZ=0;p.s3TentaOriginY=p.pos.y;p.s3TentaDropAt=null;p.s3TentaDropDuration=TENTA_DROP_DURATION;
    }
    if(id==='booyahBomb')Object.assign(p,{life:2.1,straight:0,grav:19,drag:.16,size:.48});
    if(id==='ultraStamp')Object.assign(p,{life:1.8,straight:0,grav:17,drag:.13,size:.4});
    if(id==='crabTank')Object.assign(p,{life:shot?1.25:1.7,straight:(shot?7:8)/FPS,grav:shot?4:18,drag:shot?.04:.12,size:shot?.2:.28});
    p.s3AllSpecialFlight=launch;p.s3AllSpecialFlightCarry=0;
    return p;
  };
  P.stepNativeSpecialDeviceProbe=function(p,advance){
    if(p.s3AllSpecial==='tentaMissiles'&&p.s3TentaTarget)advanceTentaMissile(privateProbeRuntime(this),p,1/FPS,new WeakMap(),1);
    if(p.s3AllSpecial==='crabTank'&&p.type==='shot')p.damage=crabShooterDamage(p.age+1/FPS);
    if(p.s3AllSpecialFlight)return stepSourceFlight(this,p,1/FPS,advance,api.G);
    return advance.call(this,p,1/FPS);
  };
  P.validateNativeSpecialProjectileContext=function(p,use,actions){
    if(p.wid!=='tentaMissiles')return true;
    const meta=p.s3TentaWire,locks=actions.filter(r=>r.payload.id==='tentaMissiles'&&r.payload.action==='target'&&r.payload.activation===meta?.[0]).sort((a,b)=>a.payload.index-b.payload.index);
    if(!meta||!locks.length||locks.length>5)return false;
    const count=locks.length===1?10:locks.length===2?5:4;let group=null;
    for(let i=0;i<locks.length;i++){const row=locks[i];if(row.payload.index!==i||row.payload.count!==count)return false;if(meta[1]>=i*count&&meta[1]<(i+1)*count)group=row;}
    if(!group||group.payload.targetNid!==meta[2]||group.payload.targetLife!==meta[3]||!p.s3TentaTargetActor||p.s3TentaTargetActor.team===p.team)return false;
    const target=p.s3TentaTargetActor,initial=new THREE.Vector3(...group.payload.target);
    // Retail OneTargetCircleArray (radius 3.0 +/- 0.5) and MultiTargetCircleArray (radius 4.0)
    // scatter landing coordinates around the locked target's ground position.
    if(Math.hypot(p.s3TentaTarget.x-initial.x,p.s3TentaTarget.z-initial.z)<=4.5)return true;
    const q=privateProbeRuntime(this),samples=[target.pos,...target.net?.buf||[]];
    return samples.some(sample=>{if(!finite3(sample))return false;const g=groundAt(q,sample,new THREE.Vector3());return Math.hypot(g.x-p.s3TentaTarget.x,g.z-p.s3TentaTarget.z)<=4.75;});
  };
  P.nativeSpecialProjectileCause=p=>objectDamageRow(p,projectileObjectCause(p));
  P.nativeSpecialProjectileBurstContact=function(p,target,at,options={}){
    if(p.s3AllSpecial==='booyahBomb'){
      // The source effect keeps its terminal point, including airborne body hits.
      const center=at.clone();center.y+=.2;
      const limit=Math.round((options.elapsed||0)*FPS);
      for(let frame=limit;frame===limit&&frame>=31&&frame<=120;frame++){
        const contactKey=options.contactKey+':booyah:'+frame;if(options.consumedKeys?.has(contactKey))continue;
        const radius=12.6*clamp((frame-30)/40,0,1),damage=this.nativeSubDeviceAreaContact?.(p,target,center,Math.max(.1,radius),()=>3.3)??this.nativeSpecialDeviceAreaContact?.(p,target,center,Math.max(.1,radius),()=>3.3);
        if(damage>0)return {damage,projectile:p,cause:'NiceBall',contactKey};
      }
      return null;
    }
    const w=p.s3SpecialWeapon,bands=w?.splashBands||w?.damageBands,radius=w?.splashRadius||w?.burstRadius||0;
    if(!bands?.length||!(radius>0))return null;
    const damageAt=d=>bands.find(([r])=>d<=r)?.[1]??0;
    const damage=this.nativeSubDeviceAreaContact?.(p,target,at,radius,damageAt)??this.nativeSpecialDeviceAreaContact?.(p,target,at,radius,damageAt);
    return damage>0?{damage,projectile:p,cause:objectDamageRow(p,projectileObjectCause(p,'blast'))}:null;
  };
  P.nativeSpecialDeviceAreaContact=function(attack,target,center,radius,damageAtDistance,options={}){
    if(!this._s3AllSpecialObjects?.includes(target)||target.dead||!(target.hp>0)||target.owner?.remote||
      target.owner?.team===attack.team)return undefined;
    const point=options.shapeContact?target.pos.clone():target.pos;
    if(options.shapeContact&&!options.shapeContact(target,point))return 0;
    const distance=point.distanceTo(center);
    if(!options.shapeContact&&distance>radius||!options.pierceLOS&&api.G.physics?.los&&!api.G.physics.los(center,point))return 0;
    return damageAtDistance(distance,target,point);
  };
  return rt;
}

/** Installs the additional actor special state machines and world-device hooks. */
export function installAllSpecials(api) { installRuntime(api); return api; }
// Cancel actor control when picking up an objective; deployed objects survive.
export function interruptSpecialForObjective(api, actor) {
  if (!actor) return;
  disposeInkVac(actor);
  endTrizooka(actor, 'objective-pickup');
  const rt = runtimes.get(api?.Projectiles);
  if (rt && actorStates.has(actor)) endSpecial(rt, actor, 'objective-pickup');
  endActiveSpecialGauge(actor);
  if (actor) { actor.specialActive = null; actor.special = 0; }
}

function replayLedger(actor) {
  let rows=replaySeen.get(actor);if(!rows){rows=new Set();replaySeen.set(actor,rows);}return rows;
}
function replayFx(rt,actor,event) {
  const pos=event.pos;if(!Array.isArray(pos)||pos.length!==3||!pos.every(finite))return false;
  const id=event.id,action=event.action;
  if(action!=='impact'&&action!=='explode'&&action!=='destroy'&&action!=='pulse'&&action!=='laser'&&action!=='swing'&&action!=='strike'&&action!=='activate'&&action!=='deploy'&&action!=='device'&&action!=='screen'&&action!=='balloon'&&action!=='marker'&&action!=='zip'&&action!=='throw')return true;
  const point=new rt.api.THREE.Vector3(...pos),radius=finite(event.radius)?clamp(event.radius,.1,30):SPECIALS[id]?.radius||1.6;
  if(action==='impact'||action==='explode'||action==='destroy')fxBurst(rt,actor,point,radius,action==='destroy'?'impact':'explode');
  else if(action==='pulse'||action==='laser'||action==='swing'||action==='strike')rt.api.G.fx?.ring?.(point,rt.up,colorOf(rt,actor),{radius,life:.5});
  else if(action==='activate'||action==='deploy'||action==='device'||action==='screen'||action==='balloon'||action==='marker'||action==='zip'||action==='throw'){
    rt.api.G.fx?.burst?.(point,rt.up,colorOf(rt,actor),{count:10,speed:3,size:.08,paint:false});
    if(event.target&&Array.isArray(event.target)&&event.target.length===3&&event.target.every(finite))
      rt.api.G.fx?.ring?.(new rt.api.THREE.Vector3(...event.target),rt.up,colorOf(rt,actor),{radius:1.5,life:.65});
  }
  return true;
}
// Find an actual owner-side device before consuming the sender's replay key.
// An early or invalid claim must never reserve the one-time admission slot for
// a later, well-formed event. The caller inserts the replay key immediately
// after this preflight and before any HP/mutation callbacks (reentrancy safe).
function findObjectHitTarget(rt,actor,event) {
  // Replay can precede the first object update; keep the original lazy system
  // binding before looking up a receiver-owned device.
  rt.system ||= rt.api.G.projectiles || null;
  if (!rt.system || !Number.isFinite(event.damage) || event.damage <= 0 || event.damage > 10000) return null;
  const owner=rt.api.G.netm?.byNid?.get(event.ownerNid)||(rt.api.G.actors||[]).find(a=>a.nid===event.ownerNid);
  if(!owner||owner.remote||owner.nid!==event.ownerNid||actorLife(owner)!==event.ownerLife||!actor.remote||actor.team===owner.team)return null;
  const object=(rt.system._s3AllSpecialObjects||[]).find(o=>o.owner===owner&&o.activation===event.activation&&o.serial===event.object&&o.id===event.id);
  // The local device has authoritative immutable birth identity. A sender
  // cannot attach a hit to an unrelated seed/index or omit its own source
  // lifetime. This is packet-identity checking, not an attack contact proof.
  if(!object||object.dead||object.kind==='screen'||!(object.hp>0)||
     event.seed!==normalizedSeed(object.seed)||event.index!==(object.index||0)||
     actorLife(actor)!==event.attackerLife)return null;
  return object;
}
function screenBirthReceipt(rt,actor,event){
  const nm=rt.api.G.netm,receipt=catalogueActionReceipt(nm,event,actor),use=nativeCatalogueSpecialActivation(nm,actor,event);
  if(!receipt||!use)return null;
  return sealNativeSpecialWorldDeviceBirth({api:rt.api,system:rt.system,actor,payload:event,receipt,use})===true?receipt:null;
}

function nativeScreenLive(rt,object){
  const r=nativeScreens.get(object),nm=rt.api.G.netm;
  if(!r)return false;
  if(nm!==r.nm||nm._disposed||nm.s!==r.session||nm.match!==r.match||rt.system!==r.system||
    object.owner!==r.actor||object.owner.net!==r.net||object.owner.owner!==r.from||nm.byNid?.get(r.actor.nid)!==r.actor||
    nm.peers?.get(r.from)!==r.peer||!nm.s?._members?.has(r.from)){nativeScreens.delete(object);return false;}
  return true;
}
function replayObjectEvent(rt,actor,event,approvedObject=null,approvedHit=null) {
  rt.system ||= rt.api.G.projectiles || null;
  if(!rt.system)return false;
  if(event.action==='objectHit'){
    const object=approvedObject||findObjectHitTarget(rt,actor,event);
    if(!object)return false;
    const admitted=approvedHit||admitDeviceHit(rt.api.G.netm,actor,object,event.damage,event.cause,event);if(!admitted)return false;
    const rate=objectDamageScale(actor,object.id,admitted.cause);
    object.hp=Math.max(0,object.hp-admitted.damage*rate);
    if(object.hp<=0)removeWorld(rt,object,'destroy');else emitObject(rt,object,'hit');
    return true;
  }
  const serial=Number.isSafeInteger(event.object)&&event.object>0?event.object:0;
  if(!serial)return false;
  const objects=rt.system._s3AllSpecialObjects||(rt.system._s3AllSpecialObjects=[]);
  const replayLife=actorLife(actor);
  let object=objects.find(o=>o.owner===actor&&o.activation===event.activation&&o.serial===serial&&o.id===event.id
    &&((o.kind!=='wave'&&o.kind!=='screen')||o.replayLife===replayLife));
  // Birth envelopes describe one instant; a delayed sibling cannot rewind a
  // locally advanced device. Land/active packets remain authoritative updates.
  const existingDeviceBirth=!!object&&(object.kind==='wave'||object.kind==='screen')
    &&(event.action==='deploy'||event.action==='device'||event.action==='screen');
  const point=new rt.api.THREE.Vector3(...event.pos);
  const target=Array.isArray(event.target)?new rt.api.THREE.Vector3(...event.target):null;
  if(['deploy','device','screen','balloon','marker'].includes(event.action)&&!object){
    const kind=typeof event.kind==='string'?event.kind:(event.id==='splattercolorScreen'?'screen':event.id==='waveBreaker'?'wave':event.id==='superChump'?'decoy':event.id==='tripleInkstrike'?'marker':'');
    if(!kind)return false;
    // Older senders emitted sparse companion rows. Wait for their complete
    // deploy rather than constructing an invalid one-second device.
    if((kind==='wave'||kind==='screen')&&event.action!=='deploy'
      &&(!finite(event.duration)||!finite(event.radius)||!finite(event.specialPowerAP)))return false;
    const receipt=kind==='screen'?screenBirthReceipt(rt,actor,event):null;
    if(kind==='screen'&&catalogueActionReceipt(rt.api.G.netm,event,actor)&&!receipt)return false;
    const state={serial:event.activation,objectSerial:serial-1,seed:event.seed,specialPowerAP:finite(event.specialPowerAP)?clamp(event.specialPowerAP,0,57):0};
    const extra={phase:['flight','warning','active'].includes(event.phase)?event.phase:undefined,dur:finite(event.duration)?event.duration:1,maxRadius:finite(event.radius)?event.radius:(SPECIALS[event.id]?.radius||1),damage:0,hp:finite(event.hp)?event.hp:0,seed:event.seed,index:event.index||0,target,width:finite(event.width)&&event.width>0?event.width:15,height:finite(event.height)&&event.height>0?event.height:9};
    if(kind==='screen'){
      const direction=target?target.clone().sub(point).setY(0).normalize():new rt.api.THREE.Vector3(Math.sin(actor.aimYaw||0),0,Math.cos(actor.aimYaw||0));
      extra.direction=direction;extra.moveSpeed=gearCurve(state.specialPowerAP,.04,.053,.06)*FPS;extra.yaw=Math.atan2(direction.x,direction.z);
    }
    if(kind==='booyahBlast'){extra.startDelay=finite(event.startDelay)?event.startDelay:30/FPS;extra.expand=finite(event.expand)?event.expand:40/FPS;extra.damage=3.3;}
    object=deployObject(rt,actor,event.id,kind,point,state,extra);
    if(receipt)nativeScreens.set(object,{...receipt,system:rt.system});
    if(kind==='wave'||kind==='screen')object.replayLife=replayLife;
    if(kind==='marker'){object.phase=extra.phase||'warning';object.origin=point.clone();if(target&&object.phase!=='flight')object.pos.copy(target);}
    if(kind==='decoy'){object.phase='flight';object.origin=point.clone();object.flight=CHUMP_FLIGHT_FRAMES/FPS;object.launchDelay=chumpLaunchDelay(clamp(object.index||0,0,CHUMP_DECOY_COUNT-1));}
    if(kind==='wave'){
      object.hp=finite(event.hp)?event.hp:480;object.maxHp=object.hp;object.pulse=0;object.maxWaveFrame=finite(event.waveFrame)&&event.waveFrame>0?event.waveFrame:160/FPS;
      object.pulseFrames=[90/FPS,240/FPS,390/FPS];object.waves=[];
    }else if(kind==='waveFront'){
      object.maxWaveFrame=finite(event.waveFrame)&&event.waveFrame>0?event.waveFrame:160/FPS;
      object.last=0;object.seen=new Set();object.pulse=event.index||0;
    }
    if(kind==='screen')object.target=target;
  }
  if(!object)return false;
  if(object.kind==='screen'&&nativeScreenLive(rt,object)&&object._nativeScreenInitialized&&['deploy','screen','land','move','active'].includes(event.action))return true;
  if(event.action==='land'&&object.replayLandAccepted||event.action==='active'&&object.replayActiveAccepted)return false;
  const previousAge=object.age,previousLandedAt=object.landedAt;
  if(!existingDeviceBirth&&['deploy','device','screen','land','active'].includes(event.action)){
    if(finite(event.age)&&event.age>=0&&event.age<=3600)object.age=Math.max(object.age,event.age);
    if(finite(event.landedAt)&&event.landedAt>=0&&event.landedAt<=object.age){
      // Once predicted land has started a device clock, even the first owner
      // correction cannot make that clock younger and repeat a wave/mark.
      object.landedAt=finite(previousLandedAt)&&previousLandedAt>=0
        ?Math.min(event.landedAt,object.age-Math.max(0,previousAge-previousLandedAt)):event.landedAt;
    }
    if(['flight','warning','active'].includes(event.phase)&&!(object.phase!=='flight'&&event.phase==='flight'))object.phase=event.phase;
    if(event.phase==='flight'&&['marker','wave','screen'].includes(object.kind)
      &&[event.vx,event.vy,event.vz].every(v=>finite(v)&&Math.abs(v)<=500)
      &&finite(event.gravity)&&event.gravity>=0&&event.gravity<=1000
      &&finite(event.airResist)&&event.airResist>=0&&event.airResist<1){
      object.vel=new rt.api.THREE.Vector3(event.vx,event.vy,event.vz);object.gravity=event.gravity;object.airResist=event.airResist;
    }
  }
  if(object.kind==='screen'&&nativeScreenLive(rt,object))object._nativeScreenInitialized=true;
  if(event.action==='land'){
    object.replayLandAccepted=true;
    object.pos.copy(point);object.vel=null;
    if(object.id==='tripleInkstrike'){
      // Local terrain prediction may have begun a ghost strike before its
      // owner's delayed attachment packet. The owner can correct that phase.
      object.kind='marker';object.phase='warning';object.target=point.clone();
      delete object.activeAt;object.currentRadius=0;
    }
    object.mesh?.position.copy(point);
  }else if(event.action==='move'){
    object.pos.copy(point);if(object.mesh){object.mesh.position.copy(point);if(object.kind==='screen')object.mesh.position.y+=object.height/2;}
    if(object.kind==='screen'&&target){const normal=target.clone().sub(point).setY(0).normalize();object.normal.copy(normal);object.direction.copy(normal);object.tangent.set(normal.z,0,-normal.x);object.target=target;}
  }else if(event.action==='active'){
    object.replayActiveAccepted=true;
    if(object.kind==='marker'){object.kind='strike';object.phase='active';object.activeAt=object.age;object.dur=51/FPS;object.maxRadius=7.7;object.currentRadius=.5;object.nextDamage=object.age+5/FPS;object.once=new Set();}
    if(object.kind==='decoy'){
      // A peer can receive this phase before its final local flight step.
      // Land at the destination already stored by the admitted birth;
      // the active row does not acquire authority to move the collider.
      if(object.target){
        object.pos.copy(object.target);
        object.mesh?.position.copy(object.pos);
      }
      object.mesh?.scale.setScalar(1.15);
      object.phase='active';
    }
  }else if(event.action==='hit')object.hp=finite(event.hp)?event.hp:object.hp;
  else if(event.action==='destroy'||event.action==='expire')removeWorld(rt,object,event.action);
  return true;
}
/**
 * Replays one validated parent-forwarded event. The event.actor must already be
 * rebound to its roster Actor by the accepted sender/life envelope. Most replay
 * is presentation-only; objectHit is an explicit proposal adjudicated only by
 * the device owner. It never grants the sender ownership or changes actor HP.
 */
export function replaySpecial(api,event) {
  const rt=runtimes.get(api?.Projectiles);const actor=event?.actor;
  if(!rt||!actor||actor.remote!==true||!IDS.has(event.id)||!Number.isSafeInteger(event.activation)||event.activation<1||event.activation>=1e9
    ||typeof event.action!=='string'||event.action.length>24||!Number.isSafeInteger(event.seed)||event.seed<0||event.seed>0xffffffff
    ||!Array.isArray(event.pos)||event.pos.length!==3||!event.pos.every(finite))return false;
  if(event.target!==undefined&&(!Array.isArray(event.target)||event.target.length!==3||!event.target.every(finite)))return false;
  if(event.tick!==undefined&&(!Number.isSafeInteger(event.tick)||event.tick<0||event.tick>1e9))return false;
  // Reject malformed objectHit before the replay ledger: a bad duplicate must
  // not consume the key for a later, valid claim. Historic peers may omit gear.
  if(event.action==='objectHit'&&(!Number.isFinite(event.damage)||event.damage<=0||event.damage>10000
    ||event.objectShredder!==undefined&&typeof event.objectShredder!=='boolean'
    ||!Number.isSafeInteger(event.tick)||event.tick<1
    ||!Number.isSafeInteger(event.object)||event.object<=0
    ||!Number.isSafeInteger(event.index)||event.index<0
    ||!Number.isSafeInteger(event.attackerLife)||event.attackerLife<0
    ||!Array.isArray(event.target)||event.target.length!==3||!event.target.every(finite)))return false;
  // Validate before the replay ledger and before any mesh/device allocation.
  if(!validSpecialWorldPayload(event)||!admitsRemoteWorldBirth((rt.system||api.G.projectiles)?._s3AllSpecialObjects||[],actor,event))return false;
  if(event.id==='splattercolorScreen'&&['deploy','screen'].includes(event.action)&&catalogueActionReceipt(api.G.netm,event,actor)&&
    !(rt.system||api.G.projectiles)?._s3AllSpecialObjects?.some(o=>o.owner===actor&&o.id===event.id&&o.activation===event.activation&&o.serial===event.object)&&!screenBirthReceipt(rt,actor,event))return false;
  let cheerOwner=null,cheerState=null;
  if(event.action==='cheer'){
    if(event.id!=='booyahBomb'||!Number.isSafeInteger(event.ownerNid)||!Number.isSafeInteger(event.ownerLife)||event.ownerLife<0)return false;
    cheerOwner=api.G.netm?.byNid?.get(event.ownerNid)||(api.G.actors||[]).find(a=>a.nid===event.ownerNid);
    if(!cheerOwner||cheerOwner.remote||cheerOwner.team!==actor.team||actorLife(cheerOwner)!==event.ownerLife||cheerOwner.s3CatalogueBooyah!==event.activation)return false;
    cheerState=actorStates.get(cheerOwner);
    if(!cheerState||cheerState.id!=='booyahBomb'||cheerState.serial!==event.activation)return false;
  }
  // `objectHit` targets may arrive after an owner-side device birth. Check that
  // target now exists before recording the attacker-controlled proposal tick.
  // The preflight does not mutate HP; the ledger is still set before callbacks.
  const approvedObject=event.action==='objectHit'
    ?findObjectHitTarget(rt,actor,event):null;
  if(event.action==='objectHit'&&!approvedObject)return false;
  const devicePacket=(event.id==='waveBreaker'&&(event.kind==='wave'||(event.kind===undefined&&event.action==='device')))
    ||(event.id==='splattercolorScreen'&&(event.kind==='screen'||(event.kind===undefined&&event.action==='screen')));
  const life=devicePacket?actorLife(actor):0;
  const deviceKey=devicePacket&&Number.isSafeInteger(event.object)&&event.object>0
    ?`device:${event.id}:${life}:${event.activation}:${event.object}`:null;
  const key=`${event.id}:${event.activation}:${event.action}:${event.object||0}:${event.index||0}:${event.seed}:${event.tick||0}${devicePacket?':life:'+life:''}`;
  const ledger=replayLedger(actor);if(ledger.has(key))return false;
  // A seen/retired device must not return via its previously missing birth
  // sibling. Keep the marker in the existing bounded per-actor replay ledger.
  if(deviceKey&&ledger.has(deviceKey)&&['deploy','device','screen'].includes(event.action)
    &&!(rt.system||api.G.projectiles)?._s3AllSpecialObjects?.some(o=>o.owner===actor&&o.id===event.id
      &&o.activation===event.activation&&o.serial===event.object&&o.replayLife===life))return false;
  const approvedHit=approvedObject?admitDeviceHit(rt.api.G.netm,actor,approvedObject,event.damage,event.cause,event):null;
  if(approvedObject&&!approvedHit){deferNativeDeviceHit(api.G.netm,actor,event,()=>replaySpecial(api,event));return false;}
  ledger.add(key);if(ledger.size>SEEN_LIMIT)ledger.delete(ledger.values().next().value);
  if(event.action==='cheer'){
    return addBooyahCall(rt,cheerOwner,cheerState,actor,{callId:event.seed});
  }
  if(actor.remote&&event.id==='ultraStamp'){
    const state=actorStates.get(actor);
    if(event.action==='activate')setActorState(actor,{id:'ultraStamp',serial:event.activation,seed:event.seed,phase:'active',stampHolding:false,stampCount:0,expiresAt:api.G.time+(finite(event.duration)?event.duration:7.5)});
    else if(state?.id==='ultraStamp'&&state.serial===event.activation){
      if(event.action==='throw'||event.action==='end')deleteActorState(actor);
      else if(event.action==='swing'||event.action==='jumpSwing'){state.stampHolding=true;state.stampCount=1;}
      else if(event.action==='swingEnd'){state.stampHolding=false;state.stampCount=0;}
    }
  }
  const objectAccepted=replayObjectEvent(rt,actor,event,approvedObject,approvedHit);
  if(deviceKey&&(objectAccepted||event.action==='destroy'||event.action==='expire')){
    ledger.add(deviceKey);if(ledger.size>SEEN_LIMIT)ledger.delete(ledger.values().next().value);
  }
  if(event.action==='objectHit')return objectAccepted;
  const accepted=replayFx(rt,actor,event);
  if(accepted&&event.id==='crabTank')api.crabTankPresentationEvent?.(event);
  return accepted;
}

export const ALL_SPECIALS = SPECIALS;
export const ALL_SPECIALS_STATUS = Object.freeze({
  reference: 'Leanny/splat3 11.3.0 source tables, pinned ref 7280ff9cde8bb1c5dcef46c700c326471584d2e6',
  implementation: 'live fixed-step controls, native Projectiles, Projectiles.applyHit, owner-claimed paint and bounded deployable lifecycles',
  calibration: 'world-unit mapping, collision widths, projectile flight/targeting, movement, attack animation and hitboxes require live INKWAVE/Splatoon 3 comparison; public-only damage entries are identified per special, while listed source frame/value rows are pinned',
  limitations: 'remote actor poses follow ordinary network snapshots; special events are presentation-only; destructible remote-device hits are proposals for parent authority, not client-owned HP',
});
