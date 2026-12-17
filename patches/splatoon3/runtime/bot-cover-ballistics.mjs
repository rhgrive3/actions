// Track B (Role 3): Physics-driven combat ballistics, lob clearance, cover-bomb,
// anti-jitter strafe damping, and ranked duel-range scaling.
//
// Zero per-tick heap allocations (WeakMap profile cache + module-level scratch).
// Never modifies weapon parameters, game physics, or bot-ai-*.mjs.

import { specialAllowsSub } from './bot-special-movement.mjs';
import { botMainAllowsSub } from './bot-combat-quality.mjs';
import { resolveWeaponFamily } from './bot-cover-perception.mjs';

const _profileCache = new WeakMap();
const _solveOut = { speed: 0, pitch: 0 };
const _p0 = { x: 0, y: 0, z: 0 };
const _p1 = { x: 0, y: 0, z: 0 };
const _bombDir = makeScratchVec3();
const _zeroVel = Object.freeze({ x: 0, y: 0, z: 0 });
function makeScratchVec3() {
  return {
    x: 0, y: 0, z: 0,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; },
  };
}
const _velScratch = makeScratchVec3();
const _bombHit = {
  hit: false, dist: Infinity, point: makeScratchVec3(), normal: makeScratchVec3(), block: -1, face: -1, u: 0, v: 0,
  reset() { this.hit = false; this.dist = Infinity; this.block = -1; this.face = -1; this.u = 0; this.v = 0; return this; },
};
const _throwProxy = { aimYaw: 0, aimPitch: 0, vel: _zeroVel, s3: null, weapon: null };
const _lobOut = { canLob: false, lobPitch: 0 };
const _duelOut = { maxDist: 0, anchorHoldOnly: false };

// Deployables, zero-gravity Angle Shooter, and ground-sliding Curling Bomb
// cannot be lobbed over solid cover walls.
const NON_COVER_BOMB_SUBS = Object.freeze(new Set([
  'beakon', 'inkMine', 'splashWall', 'sprinkler', 'angleShooter', 'curling', 'pointSensor',
]));

// Per-sub S3 flight specs grounded in kit-subs.mjs (horizontal drag) and all-subs.mjs (3-axis drag).
const S3_COVER_SUB_SPECS = Object.freeze({
  bomb: Object.freeze({ speed: 67.2, gravity: 57.6, airResist: 0.05866, dragY: false }),
  splatBomb: Object.freeze({ speed: 67.2, gravity: 57.6, airResist: 0.05866, dragY: false }),
  suction: Object.freeze({ speed: 67.2, gravity: 57.6, airResist: 0.05866, dragY: false }),
  autobomb: Object.freeze({ speed: 67.2, gravity: 57.6, airResist: 0.05866, dragY: false }),
  burst: Object.freeze({ speed: 67.2, gravity: 57.6, airResist: 0.05866, dragY: true }),
  fizzy: Object.freeze({ speed: 81.6, gravity: 57.6, airResist: 0.05866, dragY: true }),
  torpedo: Object.freeze({ speed: 84.0, gravity: 57.6, airResist: 0.05866, dragY: true }),
  toxicMist: Object.freeze({ speed: 67.2, gravity: 57.6, airResist: 0.05866, dragY: true }),
});

const SUB_DEFAULT_COSTS = Object.freeze({
  bomb: 70,
  splatBomb: 70,
  suction: 70,
  burst: 45,
  autobomb: 55,
  fizzy: 60,
  torpedo: 65,
  toxicMist: 60,
  pointSensor: 45,
});

const COVER_BOMB_CANDIDATE_PITCHES = Object.freeze([0.25, 0.48, 0.72, 0.92]);
const COVER_BOMB_STEP_DT = 1 / 60;
const MIN_FLIP_DWELL_SEC = 0.70;
const SHARP_REVERSAL_COS = -0.3420201433256687; // cos(110 deg)

const DEFAULT_PROFILE = Object.freeze({
  family: 'shooter',
  effectiveRange: 12,
  realRange: 12,
  optMin: 4.2,
  optMax: 10.56,
  ballisticKind: 'direct',
  isLobCapable: false,
  isChargeWeapon: false,
  chargeDurationSec: 0,
  projSpeed: 30,
  grav: 28,
  blastRadius: 0,
  muzzleY: 0.92,
  canHoldHighGround: true,
  lobPhysics: null,
});

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function angleDiff(from, to) {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function finitePos(v, fallback) {
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

function resolveFamily(weapon) {
  const f = weapon.catalogRecord?.family ||
    weapon.family ||
    weapon.behaviorKind ||
    (weapon.kind === 'catalog' ? weapon.modelKind : weapon.kind);
  return typeof f === 'string' && f.length > 0 ? f : 'shooter';
}

function isSegmentClear(G, a, b) {
  const phys = G?.physics;
  if (!phys) return true;
  if (typeof phys.los === 'function') return phys.los(a, b) === true;
  if (typeof phys.segment === 'function') return !phys.segment(a, b, undefined, true)?.hit;
  return true;
}

function isBombSegmentClear(G, a, b) {
  const phys = G?.physics;
  if (!phys) return true;
  if (typeof phys.raycast === 'function') {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len <= 1e-6) return true;
    _bombDir.x = dx / len; _bombDir.y = dy / len; _bombDir.z = dz / len;
    _bombHit.reset();
    return !phys.raycast(a, _bombDir, len, _bombHit, false, null, true)?.hit;
  }
  if (typeof phys.segment === 'function') {
    _bombHit.reset();
    return !phys.segment(a, b, _bombHit, false)?.hit;
  }
  if (typeof phys.los === 'function') return phys.los(a, b) === true;
  return true;
}

/**
 * WeakMap-cached ballistic profile extractor grounded in actual catalog / legacy weapon params.
 */
export function deriveCombatBallistics(weapon) {
  if (!weapon || typeof weapon !== 'object') return DEFAULT_PROFILE;
  const cached = _profileCache.get(weapon);
  if (cached) return cached;

  const family = resolveFamily(weapon);
  const cr = weapon.catalogRecord;
  const p = cr?.parameters || null;
  const mp = p?.MoveParam || p?.UnitGroupParam?.Unit?.[0]?.MoveParam || null;
  const wp = p?.WeaponParam || p?.spl__WeaponStringerParam || p?.spl__WeaponSaberParam || null;
  const bp = p?.BlastParam || null;
  // Sourced Explosher (WeaponSlosherWashtub) nests its explosion one level
  // deeper (BlastParam.BlastParam.DistanceDamage), as main-weapon-catalog's
  // impact handler reads it; blasters keep DistanceDamage at the top level.
  const blastRow = bp?.BlastParam && typeof bp.BlastParam === 'object' ? bp.BlastParam : bp;

  // 1. Effective range (meters)
  let effectiveRange = 12;
  if (Number.isFinite(cr?.matchmakingRange) && cr.matchmakingRange > 0) {
    effectiveRange = cr.matchmakingRange;
  } else if (family === 'charger') {
    effectiveRange = finitePos(
      mp?.DistanceFullCharge ?? weapon.rangeMax ?? weapon.range,
      22
    );
  } else {
    effectiveRange = finitePos(weapon.range ?? weapon.rangeMax, 12);
  }
  const realRange = family === 'charger'
    ? finitePos(mp?.DistanceFullCharge ?? weapon.rangeMax ?? weapon.range, effectiveRange)
    : finitePos(weapon.rangeMax ?? weapon.range, effectiveRange);

  // 2. Blast radius (meters)
  let blastRadius = 0;
  const dd = blastRow?.DistanceDamage;
  if (Array.isArray(dd) && dd.length > 0) {
    const outer = dd[dd.length - 1]?.Distance;
    if (Number.isFinite(outer) && outer > 0) blastRadius = outer;
  }
  if (blastRadius <= 0 && Number.isFinite(weapon.splashRadius) && weapon.splashRadius > 0) {
    blastRadius = weapon.splashRadius;
  }

  // 3. Charge duration (seconds)
  let chargeDurationSec = 0;
  const cp = p?.ChargeParam || wp?.ChargeParam || null;
  const chargeFrames =
    wp?.ChargeFrameFullCharge ??
    cp?.ChargeFrameFullCharge ??
    wp?.ChargeFrame_Second ??
    cp?.ChargeFrame_Second ??
    wp?.ChargeFrameSecond ??
    cp?.ChargeFrameSecond ??
    wp?.ChargeFrameMax ??
    cp?.ChargeFrameMax ??
    wp?.ChargeFrame_First ??
    cp?.ChargeFrame_First ??
    wp?.ChargeFrameFirst ??
    cp?.ChargeFrameFirst;
  if (Number.isFinite(chargeFrames) && chargeFrames > 0) {
    chargeDurationSec = chargeFrames / 60;
  } else if (Number.isFinite(weapon.chargeTime) && weapon.chargeTime > 0) {
    chargeDurationSec = weapon.chargeTime;
  } else if (family === 'charger') {
    chargeDurationSec = 0.95;
  } else if (family === 'splatling') {
    chargeDurationSec = 1.0;
  } else if (family === 'stringer') {
    chargeDurationSec = 0.9;
  } else if (family === 'splatana') {
    chargeDurationSec = 0.4;
  }

  // 4. Ballistic classification (physics-driven)
  const isShortStringer = family === 'stringer' && (
    weapon.sourceMainActor === 'WeaponStringerShort' ||
    cr?.sourceActor === 'WeaponStringerShort'
  );
  let ballisticKind = 'direct';
  if (family === 'charger') {
    ballisticKind = 'hitscan';
  } else if (family === 'blaster' || (bp && blastRadius > 0 && family !== 'slosher')) {
    // A slosher's blast (Explosher) detonates where its lobbed glob lands:
    // its flight is still the slosher lob model, not a blaster airburst.
    ballisticKind = 'airburst';
  } else if (family === 'slosher' || family === 'roller' || family === 'brush' || (family === 'stringer' && !isShortStringer)) {
    ballisticKind = 'lob';
  }

  const isLobCapable = ballisticKind === 'lob' || ballisticKind === 'airburst';
  const isChargeWeapon = family === 'charger' || family === 'splatling';
  const isFastCharge = isChargeWeapon && chargeDurationSec < 0.45;

  // 5. Projectile speed, gravity, and aim-pose muzzle height (matching character.js & weapons.js)
  let projSpeed;
  let grav;
  let muzzleY;
  if (family === 'charger') {
    projSpeed = Infinity;
    grav = 0;
    muzzleY = 0.97;
  } else if (family === 'slosher') {
    const u0 = p?.UnitGroupParam?.Unit?.[0];
    const srcSpd = u0 ? finitePos(u0.SpawnSpeedGround ?? u0.SpawnSpeedAir, 0) : 0;
    projSpeed = srcSpd > 0 ? srcSpd * 60 : finitePos(weapon.projSpeed, 18);
    grav = finitePos(weapon.grav, 28);
    const srcActor = weapon.sourceMainActor || cr?.sourceActor || '';
    muzzleY = (srcActor === 'WeaponSlosherDiffusion' || srcActor === 'WeaponSlosherDouble') ? 1.05 : 0.87;
  } else if (family === 'roller') {
    projSpeed = finitePos(weapon.flickSpeed ?? weapon.projSpeed, 17.5);
    grav = finitePos(weapon.grav, 26);
    muzzleY = 1.30;
  } else if (family === 'brush') {
    projSpeed = finitePos(weapon.flickSpeed ?? weapon.projSpeed, 16);
    grav = finitePos(weapon.grav, 26);
    muzzleY = 1.15;
  } else if (family === 'stringer') {
    projSpeed = finitePos(weapon.projSpeed, 24);
    grav = finitePos(weapon.grav, 24);
    muzzleY = 0.96;
  } else if (family === 'blaster') {
    projSpeed = finitePos(weapon.projSpeed, 22);
    grav = 0;
    muzzleY = 0.92;
  } else if (family === 'splatling') {
    projSpeed = finitePos(weapon.projSpeed, 32);
    grav = finitePos(weapon.grav, 28);
    muzzleY = 0.79;
  } else {
    projSpeed = finitePos(weapon.projSpeed, 30);
    grav = finitePos(weapon.grav, 28);
    muzzleY = 0.92;
  }

  // 6. Optimal range band [optMin, optMax]
  let optMin;
  let optMax;
  if (ballisticKind === 'hitscan') {
    optMin = effectiveRange * 0.55;
    optMax = effectiveRange * 0.95;
  } else if (ballisticKind === 'airburst') {
    const rBlast = blastRadius > 0 ? blastRadius : 2.2;
    optMin = Math.max(2.5, effectiveRange - rBlast * 0.9);
    optMax = effectiveRange + rBlast * 0.7;
  } else if (isChargeWeapon) {
    optMin = effectiveRange * 0.48;
    optMax = effectiveRange * 0.92;
  } else if (family === 'roller') {
    optMin = effectiveRange >= 14.0 ? effectiveRange * 0.35 : 2.0;
    optMax = effectiveRange * 0.88;
  } else if (ballisticKind === 'lob') {
    optMin = effectiveRange * 0.42;
    optMax = effectiveRange * 0.92;
  } else {
    optMin = effectiveRange * 0.35;
    optMax = effectiveRange * 0.88;
  }

  const profile = Object.freeze({
    family,
    effectiveRange,
    realRange,
    optMin,
    optMax,
    ballisticKind,
    isLobCapable,
    isChargeWeapon,
    isFastCharge,
    isShortStringer,
    chargeDurationSec,
    projSpeed,
    grav,
    blastRadius,
    muzzleY,
    canHoldHighGround: effectiveRange >= 11.0 && family !== 'brush' && family !== 'splatana',
    lobPhysics: (() => {
      if (family === 'slosher') {
        const u0 = p?.UnitGroupParam?.Unit?.[0];
        if (!u0) return null;
        const rawSpd = finitePos(u0.SpawnSpeedGround ?? u0.SpawnSpeedAir, 0);
        if (!(rawSpd > 0)) return null;
        const m = u0.MoveParam || mp || {};
        const srcActor = weapon.sourceMainActor || cr?.sourceActor || '';
        const bodyOrigin = srcActor === 'WeaponSlosherDiffusion' || srcActor === 'WeaponSlosherDouble';
        // Bloblobber (WeaponSlosherBathtub) bubbles rebound off the floor
        // (main-weapon-catalog.mjs: two floor rebounds, the third floor contact
        // ends the bubble; the floor contact is tested with the unit's core
        // Field radius; the row's BounceAfterMaxSpeed, when present, caps the
        // rebound's upward speed). Its runtime life guard is 480F.
        const bounceRows = srcActor === 'WeaponSlosherBathtub' ? p?.BounceGroupParam?.BounceParam : null;
        const bounceRow = Array.isArray(bounceRows) ? (bounceRows.find((b) => (b?.UnitOrderNum ?? 0) === 0) || {}) : null;
        const coreFieldR = Number.isFinite(u0.CollisionParam?.InitRadiusForField) ? u0.CollisionParam.InitRadiusForField : 0.075;
        return Object.freeze({
          spawnSpeed: rawSpd * 60,
          addSpeedYRate: Number.isFinite(u0.AddSpawnSpeedYRateByXZ) ? u0.AddSpawnSpeedYRateByXZ : (Number.isFinite(u0.AddSpawnSpeedYRateBySpeed) ? u0.AddSpawnSpeedYRateBySpeed : 0),
          scaleLiftByXZ: Number.isFinite(u0.AddSpawnSpeedYRateByXZ),
          spawnRotXRad: (Number.isFinite(u0.SpawnRotateXDegree) ? u0.SpawnRotateXDegree : (Number.isFinite(u0.SpawnRotateXDegreeBase) ? u0.SpawnRotateXDegreeBase : 0)) * (Math.PI / 180),
          straightFrames: Math.max(0, Number.isFinite(m.GoStraightToBrakeStateFrame) ? m.GoStraightToBrakeStateFrame : 4),
          straightEndCap: Number.isFinite(m.GoStraightStateEndMaxSpeed) ? m.GoStraightStateEndMaxSpeed * 60 : null,
          brakeToFreeFrame: Number.isFinite(m.BrakeToFreeStateFrame) ? m.BrakeToFreeStateFrame : null,
          brakeDrag: clamp(Number.isFinite(m.BrakeAirResist) ? m.BrakeAirResist : 0.10, 0, 0.9),
          freeDrag: clamp(Number.isFinite(m.FreeAirResist) ? m.FreeAirResist : 0.12, 0, 0.9),
          brakeGravPerTick: (Number.isFinite(m.BrakeGravity) ? m.BrakeGravity : 0.04) * 60,
          freeGravPerTick: (Number.isFinite(m.FreeGravity) ? m.FreeGravity : 0.05) * 60,
          brakeToFreeVelXZ: (Number.isFinite(m.BrakeToFreeVelocityXZ) ? m.BrakeToFreeVelocityXZ : 0.15) * 60,
          brakeToFreeVelY: (Number.isFinite(m.BrakeToFreeVelocityY) ? m.BrakeToFreeVelocityY : 0.15) * 60,
          forwardZ: bodyOrigin ? 0.30 : 0,
          maxCandPitch: 0.45,
          floorContacts: bounceRow ? 3 : 0,
          bounceMaxUpSpeed: bounceRow && Number.isFinite(bounceRow.BounceAfterMaxSpeed) ? bounceRow.BounceAfterMaxSpeed * 60 : null,
          contactRadius: bounceRow ? coreFieldR : 0,
          maxFlightFrames: bounceRow ? 480 : 72,
        });
      }
      if (family === 'stringer') {
        const m = p?.spl__BulletStringerParam?.MoveParam || mp;
        const cp = p?.spl__WeaponStringerParam?.ChargeParam || p?.WeaponParam || p?.ChargeParam || {};
        const rawSpd = m ? finitePos(m.SpawnSpeed, 0) : 0;
        const spdMin = m && Number.isFinite(m.SpawnSpeedMin) && m.SpawnSpeedMin > 0 ? m.SpawnSpeedMin * 60 : 0;
        const spdMid = m && Number.isFinite(m.SpawnSpeedMid) && m.SpawnSpeedMid > 0 ? m.SpawnSpeedMid * 60 : 0;
        const spdMax = m && Number.isFinite(m.SpawnSpeedMax) && m.SpawnSpeedMax > 0 ? m.SpawnSpeedMax * 60 : 0;
        const spd = rawSpd > 0 ? rawSpd * 60 : (spdMax > 0 ? spdMax : (Number.isFinite(weapon.projSpeed) && weapon.projSpeed > 40 ? weapon.projSpeed : 0));
        if (!m || !(spd > 0)) return null;
        const fullF = Number.isFinite(cp.ChargeFrameFullCharge) && cp.ChargeFrameFullCharge > 0
          ? cp.ChargeFrameFullCharge
          : (Number.isFinite(cp.ChargeFrame_Second) && cp.ChargeFrame_Second > 0 ? cp.ChargeFrame_Second : 60);
        const minF = Number.isFinite(cp.ChargeFrameMinCharge) ? cp.ChargeFrameMinCharge : 8;
        const midF = Number.isFinite(cp.ChargeFrameMidCharge) ? cp.ChargeFrameMidCharge : fullF;
        return Object.freeze({
          isStringer: true,
          spawnSpeed: spd,
          spawnSpeedMin: spdMin > 0 ? spdMin : spd,
          spawnSpeedMid: spdMid > 0 ? spdMid : null,
          spawnSpeedMax: spdMax > 0 ? spdMax : spd,
          chargeMinF: minF,
          chargeMidF: midF,
          chargeFullF: fullF,
          addSpeedYRate: 0,
          scaleLiftByXZ: false,
          spawnRotXRad: 0,
          straightFrames: Math.max(0, Number.isFinite(m.GoStraightToBrakeStateFrame) ? m.GoStraightToBrakeStateFrame : 4),
          straightEndCap: Number.isFinite(m.GoStraightStateEndMaxSpeed) ? m.GoStraightStateEndMaxSpeed * 60 : null,
          brakeToFreeFrame: Number.isFinite(m.BrakeToFreeStateFrame) ? m.BrakeToFreeStateFrame : null,
          brakeDrag: clamp(Number.isFinite(m.BrakeAirResist) ? m.BrakeAirResist : 0.12, 0, 0.9),
          freeDrag: clamp(Number.isFinite(m.FreeAirResist) ? m.FreeAirResist : 0.24, 0, 0.9),
          brakeGravPerTick: (Number.isFinite(m.BrakeGravity) ? m.BrakeGravity : 0.06) * 60,
          freeGravPerTick: (Number.isFinite(m.FreeGravity) ? m.FreeGravity : 0.15) * 60,
          brakeToFreeVelXZ: (Number.isFinite(m.BrakeToFreeVelocityXZ) ? m.BrakeToFreeVelocityXZ : 0.15) * 60,
          brakeToFreeVelY: (Number.isFinite(m.BrakeToFreeVelocityY) ? m.BrakeToFreeVelocityY : 0.15) * 60,
          forwardZ: 0,
          maxCandPitch: 0.42,
        });
      }
      return null;
    })(),
  });

  _profileCache.set(weapon, profile);
  return profile;
}

function testParabolicLob(G, ax, muzzleY, az, ux, uz, hd, targetY, speed, grav, pitch) {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const vh = speed * cp;
  if (vh < 1.0) return false;
  const vy0 = speed * sp;
  const totalT = hd / vh;
  if (!Number.isFinite(totalT) || totalT <= 0.02 || totalT > 2.4) return false;

  // Verify the arc actually reaches near targetY at horizontal distance hd
  const endY = muzzleY + vy0 * totalT - 0.5 * grav * totalT * totalT;
  if (endY < targetY - 1.2 || endY > targetY + 2.2) return false;

  // 4-segment parabolic integration against world collision
  let px = ax;
  let py = muzzleY;
  let pz = az;
  for (let s = 1; s <= 4; s++) {
    const t = (totalT * s) * 0.25;
    const nx = ax + ux * (vh * t);
    const ny = muzzleY + vy0 * t - 0.5 * grav * t * t;
    const nz = az + uz * (vh * t);
    _p0.x = px; _p0.y = py; _p0.z = pz;
    _p1.x = nx; _p1.y = ny; _p1.z = nz;
    if (!isSegmentClear(G, _p0, _p1)) return false;
    px = nx; py = ny; pz = nz;
  }
  return true;
}

function resolveCatalogLobSpeed(lp, actor) {
  if (!lp?.isStringer) return lp.spawnSpeed;
  const wr = actor?.weaponRunner;
  if (!wr?.charging) return lp.spawnSpeedMax;
  const charge = Number.isFinite(wr.charge) ? clamp(wr.charge, 0, 1) : 0;
  const frames = charge * lp.chargeFullF;
  const a = lp.spawnSpeedMin;
  const c = lp.spawnSpeedMax;
  if (lp.spawnSpeedMid === null || lp.chargeMidF >= lp.chargeFullF) {
    const t = clamp((frames - lp.chargeMinF) / Math.max(1e-6, lp.chargeFullF - lp.chargeMinF), 0, 1);
    return a + (c - a) * t;
  }
  const b = lp.spawnSpeedMid;
  if (frames <= lp.chargeMidF) {
    const t = clamp((frames - lp.chargeMinF) / Math.max(1e-6, lp.chargeMidF - lp.chargeMinF), 0, 1);
    return a + (b - a) * t;
  }
  const t = clamp((frames - lp.chargeMidF) / Math.max(1e-6, lp.chargeFullF - lp.chargeMidF), 0, 1);
  return b + (c - b) * t;
}

// Waypoints every 4 frames plus one per floor contact, for up to 480 frames.
const _lobWpDist = new Float64Array(128);
const _lobWpY = new Float64Array(128);

function testCatalogLob(G, ax, muzzleY, az, ux, uz, hd, targetY, lp, pitch, speedOverride, floorY) {
  const DT = 1 / 60;
  const shotPitch = pitch + lp.spawnRotXRad;
  const cp = Math.cos(shotPitch);
  const sp = Math.sin(shotPitch);
  const spd0 = Number.isFinite(speedOverride) && speedOverride > 0 ? speedOverride : lp.spawnSpeed;
  let vh = cp * spd0;
  if (vh < 1.0) return false;
  const liftScale = lp.scaleLiftByXZ ? Math.abs(cp) : 1;
  let vy = sp * spd0 + spd0 * lp.addSpeedYRate * liftScale;

  // Single-pass pure-math integration + 4-step waypoint capture (0 raycasts until reachability confirmed).
  let dist = lp.forwardZ;
  let y = muzzleY;
  let phase = 0;
  let reaches = false;
  let endY = y;
  let nWp = 0;
  const yFloor = Math.min(muzzleY, targetY) - 2.2;
  const maxFrames = lp.maxFlightFrames > 0 ? lp.maxFlightFrames : 72;
  // Floor-rebounding lobs (Bloblobber): one flat floor plane at the lower of
  // the shooter's and the target's feet. Walls are left to the clearance
  // checks below (a wall contact rejects the lob instead of reflecting it).
  const bounceFloor = lp.floorContacts > 0 && Number.isFinite(floorY) ? floorY : NaN;
  let contacts = 0;
  for (let step = 1; step <= maxFrames; step++) {
    if (step > lp.straightFrames) {
      if (phase === 0) {
        if (lp.straightEndCap !== null) {
          const spd = Math.hypot(vh, vy);
          if (spd > lp.straightEndCap && spd > 1e-6) {
            const s = lp.straightEndCap / spd;
            vh *= s;
            vy *= s;
          }
        }
        phase = 1;
      }
      const free = phase === 2;
      const drag = free ? lp.freeDrag : lp.brakeDrag;
      const gravTick = free ? lp.freeGravPerTick : lp.brakeGravPerTick;
      vh *= (1 - drag);
      vy = vy * (1 - drag) - gravTick;
      if (!free && (
        (lp.brakeToFreeFrame !== null && (step - lp.straightFrames) >= lp.brakeToFreeFrame) ||
        (Math.abs(vh) <= lp.brakeToFreeVelXZ && vy <= lp.brakeToFreeVelY)
      )) {
        phase = 2;
      }
    }
    const prevDist = dist;
    const prevY = y;
    dist += vh * DT;
    y += vy * DT;
    let contacted = false;
    if (vy < 0 && Number.isFinite(bounceFloor)) {
      const contactY = bounceFloor + lp.contactRadius * Math.pow(0.75, contacts);
      if (y < contactY && prevY >= contactY) {
        const span = prevY - y;
        const f = span > 1e-9 ? (prevY - contactY) / span : 1;
        dist = prevDist + (dist - prevDist) * f;
        y = contactY;
        contacted = true;
      }
    }
    if (dist >= hd) {
      const span = dist - prevDist;
      const frac = span > 1e-6 ? clamp((hd - prevDist) / span, 0, 1) : 1;
      endY = prevY + (y - prevY) * frac;
      reaches = endY >= targetY - 1.25 && endY <= targetY + 1.85;
      break;
    }
    if (contacted) {
      contacts++;
      if (contacts >= lp.floorContacts) break;
      vy = -vy;
      if (lp.bounceMaxUpSpeed !== null && vy > lp.bounceMaxUpSpeed) vy = lp.bounceMaxUpSpeed;
      if (nWp < _lobWpDist.length) {
        _lobWpDist[nWp] = dist;
        _lobWpY[nWp] = y;
        nWp++;
      }
      continue;
    }
    if (y < yFloor) break;
    if ((step & 3) === 0 && nWp < _lobWpDist.length) {
      _lobWpDist[nWp] = dist;
      _lobWpY[nWp] = y;
      nWp++;
    }
  }
  if (!reaches) return false;

  let segX = ax + ux * lp.forwardZ;
  let segY = muzzleY;
  let segZ = az + uz * lp.forwardZ;
  for (let i = 0; i < nWp; i++) {
    const wpD = _lobWpDist[i];
    const wpY = _lobWpY[i];
    const nx = ax + ux * wpD;
    const nz = az + uz * wpD;
    _p0.x = segX; _p0.y = segY; _p0.z = segZ;
    _p1.x = nx; _p1.y = wpY; _p1.z = nz;
    if (!isSegmentClear(G, _p0, _p1)) return false;
    segX = nx; segY = wpY; segZ = nz;
  }
  _p0.x = segX; _p0.y = segY; _p0.z = segZ;
  _p1.x = ax + ux * hd; _p1.y = endY; _p1.z = az + uz * hd;
  return isSegmentClear(G, _p0, _p1);
}

function findCatalogLobPitch(G, ax, muzzleY, az, ux, uz, hd, targetY, lp, proposedPitch, speed, floorY) {
  if (Number.isFinite(proposedPitch) && testCatalogLob(G, ax, muzzleY, az, ux, uz, hd, targetY, lp, proposedPitch, speed, floorY)) {
    return proposedPitch;
  }
  const baseP = Number.isFinite(proposedPitch) ? clamp(proposedPitch, -0.1, lp.maxCandPitch) : 0.16;
  const c0 = clamp(baseP + 0.08, 0.16, lp.maxCandPitch);
  const c1 = clamp(baseP + 0.16, 0.24, lp.maxCandPitch);
  const c2 = lp.maxCandPitch;
  if (testCatalogLob(G, ax, muzzleY, az, ux, uz, hd, targetY, lp, c0, speed, floorY)) return c0;
  if (c1 > c0 + 1e-3 && testCatalogLob(G, ax, muzzleY, az, ux, uz, hd, targetY, lp, c1, speed, floorY)) return c1;
  if (c2 > c1 + 1e-3 && testCatalogLob(G, ax, muzzleY, az, ux, uz, hd, targetY, lp, c2, speed, floorY)) return c2;
  return NaN;
}

function solveLobPitch(hd, dy, vMax, g) {
  // Matches weapons.js:884-892 lower ballistic solution
  const T0 = 0.32;
  const cosT0 = Math.cos(T0);
  const den = 2 * cosT0 * cosT0 * (hd * Math.tan(T0) - dy);
  const vT = den > 1e-3 ? Math.sqrt((g * hd * hd) / den) : Infinity;
  if (vT <= vMax) {
    _solveOut.speed = Math.max(5.5, vT);
    _solveOut.pitch = T0;
    return _solveOut;
  }
  const v2 = vMax * vMax;
  const disc = v2 * v2 - g * (g * hd * hd + 2 * dy * v2);
  _solveOut.speed = vMax;
  _solveOut.pitch = disc >= 0
    ? clamp(Math.atan((v2 - Math.sqrt(disc)) / (g * hd)), T0, 1.15)
    : Math.PI * 0.25;
  return _solveOut;
}

/**
 * Gated 4-segment parabolic lob / airburst clearance check.
 * Runs ONLY when profile.isLobCapable && !snap.muzzleClear && targetPos,
 * throttled to 15Hz (every 4 ticks staggered by actor.slot & 3, cached on snap._lobCache).
 */
export function evaluateLobClearance(G, actor, targetPos, profile, snap, nowTick, proposedPitch) {
  _lobOut.canLob = false;
  _lobOut.lobPitch = 0;

  if (!profile?.isLobCapable || !actor?.pos || !targetPos || snap?.muzzleClear === true) {
    return _lobOut;
  }

  const catalogSpeed = profile.lobPhysics ? resolveCatalogLobSpeed(profile.lobPhysics, actor) : 0;
  const isFullCharge = Boolean(
    profile.lobPhysics &&
    profile.lobPhysics.chargeFullF > 0 &&
    ((actor?.weaponRunner?.charge ?? 0) * profile.lobPhysics.chargeFullF) >= profile.lobPhysics.chargeFullF - 0.001
  );
  const speedKey = isFullCharge ? (10000 + Math.round(catalogSpeed)) : Math.round(catalogSpeed * 0.25);

  // 15Hz stagger cache (every 4 ticks staggered by actor.slot & 3), invalidated on speed stage change
  const tickValid = Number.isFinite(nowTick);
  if (snap && tickValid) {
    let cache = snap._lobCache;
    if (!cache) {
      cache = snap._lobCache = { tick: -999, canLob: false, lobPitch: 0, speedKey: -1 };
    }
    const age = nowTick - cache.tick;
    const stagger = (actor.slot | 0) & 3;
    if (age >= 0 && age < 4 && (nowTick & 3) !== stagger && cache.speedKey === speedKey) {
      _lobOut.canLob = cache.canLob;
      _lobOut.lobPitch = cache.lobPitch;
      return _lobOut;
    }
  }

  const ax = actor.pos.x;
  const ay = actor.pos.y;
  const az = actor.pos.z;
  const dx = targetPos.x - ax;
  const dz = targetPos.z - az;
  const hd = Math.hypot(dx, dz);
  const muzzleY = ay + profile.muzzleY;
  const targetY = targetPos.y + 0.85;
  const dy = targetY - muzzleY;

  let canLob = false;
  let lobPitch = 0;

  if (hd >= 1.0) {
    const invHd = 1 / hd;
    const ux = dx * invHd;
    const uz = dz * invHd;

    if (profile.ballisticKind === 'airburst') {
      // Blaster airburst: approximate straight travel along the admitted aim.
      const blastR = profile.blastRadius > 0 ? profile.blastRadius : 2.2;
      const maxReach = profile.effectiveRange + blastR * 0.85;
      if (hd <= maxReach) {
        const burstDist = Math.min(hd, profile.effectiveRange);
        if (Math.abs(hd - burstDist) <= blastR * 0.85) {
          const basePitch = clamp(Math.atan2(dy + 0.35, Math.max(burstDist, 1.0)), -0.45, 0.85);
          const horizontal = Math.cos(basePitch) * burstDist;
          const bx = ax + ux * horizontal;
          const by = muzzleY + Math.sin(basePitch) * burstDist;
          const bz = az + uz * horizontal;
          const dBurstToTgt = Math.hypot(targetPos.x - bx, targetY - by, targetPos.z - bz);
          if (dBurstToTgt <= blastR * 0.92) {
            _p0.x = ax; _p0.y = muzzleY; _p0.z = az;
            _p1.x = bx; _p1.y = by; _p1.z = bz;
            if (isSegmentClear(G, _p0, _p1)) {
              _p0.x = bx; _p0.y = by; _p0.z = bz;
              _p1.x = targetPos.x; _p1.y = targetY; _p1.z = targetPos.z;
              if (isSegmentClear(G, _p0, _p1)) {
                canLob = true;
                lobPitch = basePitch;
              }
            }
          }
        }
      }
    } else if (hd <= profile.effectiveRange * 1.12) {
      if (profile.lobPhysics) {
        const lp = profile.lobPhysics;
        const floorY = Math.min(ay, targetPos.y);
        let foundPitch = findCatalogLobPitch(G, ax, muzzleY, az, ux, uz, hd, targetY, lp, proposedPitch, catalogSpeed, floorY);
        if (!Number.isFinite(foundPitch) && lp.isStringer && !actor?.weaponRunner?.charging && lp.spawnSpeedMid !== null) {
          foundPitch = findCatalogLobPitch(G, ax, muzzleY, az, ux, uz, hd, targetY, lp, proposedPitch, lp.spawnSpeedMid, floorY);
        }
        if (Number.isFinite(foundPitch)) {
          canLob = true;
          lobPitch = foundPitch;
        }
      } else {
        // Legacy parabolic lob fallback (non-catalog Slosher/Roller/Stringer):
        const g = profile.grav > 0 ? profile.grav : 28;
        const vMax = Number.isFinite(profile.projSpeed) && profile.projSpeed > 1 ? profile.projSpeed : 18;
        const base = solveLobPitch(hd, dy, vMax, g);
        if (Number.isFinite(proposedPitch) && testParabolicLob(G, ax, muzzleY, az, ux, uz, hd, targetY, base.speed, g, proposedPitch)) {
          canLob = true;
          lobPitch = proposedPitch;
        } else {
          const p1 = clamp(base.pitch + 0.08, 0.32, 1.12);
          if (testParabolicLob(G, ax, muzzleY, az, ux, uz, hd, targetY, base.speed, g, p1)) {
            canLob = true;
            lobPitch = p1;
          }
        }
      }
    }
  }

  if (snap && tickValid) {
    const cache = snap._lobCache || (snap._lobCache = { tick: -999, canLob: false, lobPitch: 0 });
    cache.tick = nowTick;
    cache.canLob = canLob;
    cache.lobPitch = lobPitch;
    cache.speedKey = speedKey;
  }

  _lobOut.canLob = canLob;
  _lobOut.lobPitch = lobPitch;
  return _lobOut;
}

/**
 * Event-gated ballistic cover-bomb tactic.
 * Triggers immediately on LOS break (lastSeenAge in [0.15, 1.25]s) and verifies
 * 2 candidate pitches (+0.25, +0.48) x 4 parabolic segments against world geometry.
 * Returns aim pitch if thrown, else null.
 */
export function canStringerFullChargeLob(G, actor, targetPos, profile, proposedPitch) {
  const lp = profile?.lobPhysics;
  if (!lp?.isStringer || !G?.physics || !actor?.pos || !targetPos) return false;
  const ax = actor.pos.x;
  const ay = actor.pos.y;
  const az = actor.pos.z;
  const tx = targetPos.x;
  const ty = targetPos.y;
  const tz = targetPos.z;
  const dx = tx - ax;
  const dz = tz - az;
  const hd = Math.hypot(dx, dz);
  if (hd < 1.0 || hd > profile.effectiveRange * 1.12) return false;
  const curFrames = (actor.weaponRunner?.charging && Number.isFinite(actor.weaponRunner.charge))
    ? clamp(actor.weaponRunner.charge, 0, 1) * lp.chargeFullF
    : 0;
  const belowMid = lp.spawnSpeedMid !== null && curFrames < lp.chargeMidF;
  const gTime = Number.isFinite(G.time) ? G.time : NaN;
  const pKey = Number.isFinite(proposedPitch) ? proposedPitch : 0;
  const cache = actor._strFullLobCache;
  if (
    cache &&
    Number.isFinite(gTime) &&
    cache.g === G &&
    cache.lp === lp &&
    cache.belowMid === belowMid &&
    gTime >= cache.t &&
    (gTime - cache.t) < 0.066 &&
    Math.abs(ax - cache.ax) < 0.35 &&
    Math.abs(ay - cache.ay) < 0.25 &&
    Math.abs(az - cache.az) < 0.35 &&
    Math.abs(tx - cache.tx) < 0.35 &&
    Math.abs(ty - cache.ty) < 0.35 &&
    Math.abs(tz - cache.tz) < 0.35 &&
    Math.abs(pKey - cache.pitch) < 0.05
  ) {
    return cache.res;
  }
  const invHd = 1 / hd;
  const ux = dx * invHd;
  const uz = dz * invHd;
  const muzzleY = ay + profile.muzzleY;
  const targetY = ty + 0.85;
  let res = false;
  if (Number.isFinite(findCatalogLobPitch(G, ax, muzzleY, az, ux, uz, hd, targetY, lp, proposedPitch, lp.spawnSpeedMax))) {
    res = true;
  } else if (belowMid) {
    res = Number.isFinite(findCatalogLobPitch(G, ax, muzzleY, az, ux, uz, hd, targetY, lp, proposedPitch, lp.spawnSpeedMid));
  }
  if (Number.isFinite(gTime)) {
    if (cache) {
      cache.g = G; cache.lp = lp; cache.t = gTime; cache.belowMid = belowMid;
      cache.ax = ax; cache.ay = ay; cache.az = az;
      cache.tx = tx; cache.ty = ty; cache.tz = tz;
      cache.pitch = pKey; cache.res = res;
    } else {
      actor._strFullLobCache = { g: G, lp, t: gTime, belowMid, ax, ay, az, tx, ty, tz, pitch: pKey, res };
    }
  }
  return res;
}

export function canCatalogLobAtPitch(G, actor, targetPos, profile, pitch, yawOverride) {
  const lp = profile?.lobPhysics;
  if (!lp || !G?.physics || !actor?.pos || !targetPos || !Number.isFinite(pitch)) return false;
  const ax = actor.pos.x;
  const ay = actor.pos.y;
  const az = actor.pos.z;
  const tx = targetPos.x;
  const ty = targetPos.y;
  const tz = targetPos.z;
  const dx = tx - ax;
  const dz = tz - az;
  const hd = Math.hypot(dx, dz);
  if (hd < 1.0 || hd > profile.effectiveRange * 1.12) return false;
  const speed = resolveCatalogLobSpeed(lp, actor);
  const gTime = Number.isFinite(G.time) ? G.time : NaN;
  const yKey = Number.isFinite(yawOverride) ? yawOverride : NaN;
  const capFull = Boolean(lp.chargeFullF > 0 && ((actor?.weaponRunner?.charge ?? 0) * lp.chargeFullF) >= lp.chargeFullF - 0.001);
  const spdKey = capFull ? (10000 + Math.round(speed)) : Math.round(speed * 0.25);
  if (Number.isFinite(gTime)) {
    const c = actor._catLobAtPitchCache;
    if (
      c && c.g === G && c.lp === lp && c.spdKey === spdKey &&
      gTime >= c.t && (gTime - c.t) < 0.066 &&
      Math.abs(ax - c.ax) < 0.25 && Math.abs(ay - c.ay) < 0.25 && Math.abs(az - c.az) < 0.25 &&
      Math.abs(tx - c.tx) < 0.30 && Math.abs(ty - c.ty) < 0.30 && Math.abs(tz - c.tz) < 0.30 &&
      Math.abs(pitch - c.pitch) < 0.03 &&
      ((Number.isNaN(yKey) && Number.isNaN(c.yKey)) || Math.abs(yKey - c.yKey) < 0.03)
    ) {
      return c.res;
    }
  }
  let ux;
  let uz;
  if (Number.isFinite(yawOverride)) {
    ux = Math.sin(yawOverride);
    uz = Math.cos(yawOverride);
  } else {
    const invHd = 1 / hd;
    ux = dx * invHd;
    uz = dz * invHd;
  }
  const res = testCatalogLob(G, ax, ay + profile.muzzleY, az, ux, uz, hd, ty + 0.85, lp, pitch, speed, Math.min(ay, ty));
  if (Number.isFinite(gTime)) {
    const c = actor._catLobAtPitchCache;
    if (c) {
      c.g = G; c.lp = lp; c.t = gTime; c.spdKey = spdKey;
      c.ax = ax; c.ay = ay; c.az = az; c.tx = tx; c.ty = ty; c.tz = tz;
      c.pitch = pitch; c.yKey = yKey; c.res = res;
    } else {
      actor._catLobAtPitchCache = { g: G, lp, t: gTime, spdKey, ax, ay, az, tx, ty, tz, pitch, yKey, res };
    }
  }
  return res;
}

// On a grate a squid cancel would drop through it, so the bot keeps the sub held
// and hops: the squid cancel happens in the air (a legal human input), and it is
// human again before landing. If it still cannot leave the grate after this long
// (seconds, frame-rate independent), it releases along the arc it committed to.
const COVER_BOMB_GRATE_HOLD_MAX_SEC = 1.5;

function applyLegalSubCancelIntent(actor, it) {
  if (!it) return;
  it.sub = false;
  // Legal human sub-hold cancel: release the sub button with the squid button
  // held (S3: ZL while holding R), on any floor and in the air. sub-ready.mjs
  // cancels a held sub only when the release comes with squid input; without it
  // the release commits the throw (review 4899729267 / 4899729617).
  // A Super Jump or a special start cancels the hold on its own.
  if (actor && actor.alive !== false && !actor.superJumpState && !it.special) {
    it.squid = true;
    // Travel-form steering drops squid input near grates later in the same
    // update, which would turn this cancel into a throw. Mark the tap so it
    // keeps it unless the bot stands on the grate itself (bot-navigation.mjs).
    it.subCancelTap = true;
    // Travel steering consumes its tap before form stabilization. Preserve
    // the identity of this uncommitted hold for that last input filter.
    const ready = actor.weaponRunner?.s3SubReady;
    if (ready && !ready.pending) actor._s3BotCoverCancel = ready;
  }
}

// Calls (resets, re-applies, aim holds) a forced release may span before the
// weapon books it; past this the engine did not take it and the wrapper goes.
const COVER_BOMB_FORCED_RELEASE_MAX_CALLS = 12;

export function keepForcedCoverBombRelease(brain, actor, it) {
  const active = brain?._coverBomb;
  if (!active || active.phase !== 'release' || active.forcedRelease !== true) return false;
  // Booked by the weapon: from here it is an ordinary committed release.
  if (actor?.weaponRunner?.s3SubReady?.pending) { active.forcedRelease = false; return false; }
  active.forcedCalls = (active.forcedCalls | 0) + 1;
  if (active.forcedCalls > COVER_BOMB_FORCED_RELEASE_MAX_CALLS || !Number.isFinite(active.yaw) || !Number.isFinite(active.pitch)) {
    brain._coverBomb = null;
    return false;
  }
  brain.aimYaw = active.yaw; brain.aimPitch = active.pitch;
  if (actor) { actor.aimYaw = active.yaw; actor.aimPitch = active.pitch; }
  if (it) { it.sub = false; it.fire = false; it.squid = false; it.jump = false; }
  return true;
}

export function cancelCoverBombHold(brain, actor, it, dt = 0) {
  const active = brain?._coverBomb;
  if (!active) return false;
  const targetActor = actor || brain.a;
  const ready = targetActor?.weaponRunner?.s3SubReady;
  if (active.phase === 'release') {
    // Never abort or refund an already-committed release throw; let the engine finish it cleanly.
    if (ready?.pending) { active.forcedRelease = false; return false; }
    // Thrown and finished: only the wrapper is left.
    if (!ready) {
      brain._coverBomb = null;
      return false;
    }
    // The grate last-resort release is sent before the weapon books it (the
    // character update runs after the bot update). A later reset in the same
    // update must keep that release, not turn it back into a hold.
    if (keepForcedCoverBombRelease(brain, targetActor, it)) return false;
    // A forced release the weapon never booked has been dropped: the sub was
    // already released for every call, so there is nothing left to hold.
    if (active.forcedRelease === true && brain._coverBomb !== active) return false;
  }
  // A release the engine has not committed yet is cancelled like a hold: once the
  // wrapper is gone, ranked steering takes over the aim, and an uncancelled release
  // would throw the bomb along an arc nobody validated (review 4899729621).
  // bombCd is left as it is either way.
  // Squid form on a grate drops through it (review 4901475597), and releasing
  // without squid would throw: keep holding the sub until the bot is off the
  // grate, then cancel with squid.
  if (targetActor && targetActor.alive !== false && !targetActor.superJumpState && !it?.special
      && targetActor.grounded !== false && targetActor.ground?.grate) {
    if (active.phase !== 'cancelHold') {
      active.phase = 'cancelHold';
      active.cancelHeldT = 0;
    }
    active.cancelHeldT += Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (active.cancelHeldT >= COVER_BOMB_GRATE_HOLD_MAX_SEC - 1e-6 && Number.isFinite(active.yaw) && Number.isFinite(active.pitch)) {
      // Last resort (the hop never left the grate): throw along the committed,
      // validated arc instead of blocking the main weapon indefinitely.
      active.phase = 'release';
      active.releaseT = 0;
      active.forcedRelease = true;
      active.forcedCalls = 0;
      brain.bombCd = Math.max(brain.bombCd || 0, 5.5);
      keepForcedCoverBombRelease(brain, targetActor, it);
      return true;
    }
    if (it) { it.sub = true; it.fire = false; it.squid = false; it.jump = true; }
    return true;
  }
  brain._coverBomb = null;
  applyLegalSubCancelIntent(targetActor, it);
  return true;
}

/**
 * Later steering in the same update (ranked objective following) rewrites
 * sub/squid/jump input. Re-apply this update's cover-bomb cancel so the held
 * bomb is neither thrown by accident nor dropped through a grate.
 */
export function botCoverReapplySubCancel(brain, it) {
  if (!brain || !it) return false;
  if (keepForcedCoverBombRelease(brain, brain.a, it)) return true;
  if (brain._coverBomb?.phase === 'cancelHold') {
    it.sub = true; it.fire = false; it.squid = false; it.jump = true;
    return true;
  }
  if (it.subCancelTap === true) {
    it.sub = false; it.squid = true;
    return true;
  }
  return false;
}

const _bombWpX = new Float64Array(48);
const _bombWpY = new Float64Array(48);
const _bombWpZ = new Float64Array(48);

function validateCoverBombArc(G, actor, yaw, pitch, targetX, targetY, targetZ) {
  if (!G?.physics || !actor?.pos || !Number.isFinite(yaw) || !Number.isFinite(pitch)) return false;
  const ox = actor.pos.x;
  const oy = actor.pos.y + 1.35;
  const oz = actor.pos.z;
  const bombRadius = 0.25;
  const landingCenterY = targetY + bombRadius + 0.02;

  let vx = 0;
  let vy = 0;
  let vz = 0;
  let g = 25;
  let airResist = 0;
  let dragY = false;

  if (typeof G.projectiles?.throwVelocity === 'function') {
    _throwProxy.aimYaw = yaw;
    _throwProxy.aimPitch = pitch;
    _throwProxy.vel = actor.vel || _zeroVel;
    _throwProxy.s3 = actor.s3 || null;
    _throwProxy.weapon = actor.weapon || null;
    const subId = actor.weapon?.sub || 'bomb';
    const s3Spec = S3_COVER_SUB_SPECS[subId] || S3_COVER_SUB_SPECS.bomb;
    const subPower = Number.isFinite(actor.s3?.modifiers?.subPower) ? actor.s3.modifiers.subPower : 1;
    const throwSpeed = Number.isFinite(G.projectiles.s3PreviewSubSpeed)
      ? G.projectiles.s3PreviewSubSpeed
      : (actor.s3 ? s3Spec.speed * subPower : 13.5);
    const outV = G.projectiles.throwVelocity(_throwProxy, throwSpeed, _velScratch) || _velScratch;
    const initSpeed = Math.hypot(outV.x, outV.y, outV.z);
    const isS3Flight = Boolean(actor.s3) || initSpeed > 25;
    if (isS3Flight) {
      // Match kitBombStep() (horizontal drag) / all-subs.mjs advanceInitialSubFlight() (3-axis drag) + S3 gravity.
      vx = outV.x;
      vy = outV.y;
      vz = outV.z;
      g = Number.isFinite(G.projectiles.bombGravity) ? G.projectiles.bombGravity : s3Spec.gravity;
      airResist = s3Spec.airResist;
      dragY = s3Spec.dragY;
    } else {
      const dragKeep = 0.90;
      vx = outV.x * dragKeep;
      vy = outV.y * dragKeep;
      vz = outV.z * dragKeep;
      g = Number.isFinite(G.projectiles.bombGravity) ? G.projectiles.bombGravity : 25;
    }
  } else {
    const dragKeep = 0.90;
    const effPitch = clamp(pitch + 0.28, -0.3, 1.1);
    const cp = Math.cos(effPitch);
    const sp = Math.sin(effPitch);
    const speed = 13.5;
    const avx = Number.isFinite(actor.vel?.x) ? actor.vel.x : 0;
    const avz = Number.isFinite(actor.vel?.z) ? actor.vel.z : 0;
    vx = (Math.sin(yaw) * cp * speed + avx * 0.4) * dragKeep;
    vy = (sp * speed + 1.5) * dragKeep;
    vz = (Math.cos(yaw) * cp * speed + avz * 0.4) * dragKeep;
  }

  if (airResist > 0) {
    const keep = 1 - airResist;
    // Single-pass S3 drag integration + 4-frame waypoint capture (0 raycasts until landing verified).
    let px = ox, py = oy, pz = oz;
    let landsNear = false;
    let landX = 0, landZ = 0;
    let nWp = 0;
    for (let f = 1; f <= 180; f++) {
      vx *= keep;
      vz *= keep;
      vy -= g * COVER_BOMB_STEP_DT;
      if (dragY) vy *= keep;
      const nx = px + vx * COVER_BOMB_STEP_DT;
      const ny = py + vy * COVER_BOMB_STEP_DT;
      const nz = pz + vz * COVER_BOMB_STEP_DT;
      if (vy < 0 && py < landingCenterY) break;
      if (vy < 0 && py >= landingCenterY && ny <= landingCenterY) {
        const denom = py - ny;
        const frac = denom > 1e-6 ? clamp((py - landingCenterY) / denom, 0, 1) : 1;
        landX = px + (nx - px) * frac;
        landZ = pz + (nz - pz) * frac;
        const tLand = (f - 1 + frac) * COVER_BOMB_STEP_DT;
        landsNear = tLand > 0.1 && tLand < 3.0 && Math.hypot(landX - targetX, landZ - targetZ) <= 3.2;
        break;
      }
      if ((f & 3) === 0) {
        _bombWpX[nWp] = nx;
        _bombWpY[nWp] = ny - bombRadius;
        _bombWpZ[nWp] = nz;
        nWp++;
      }
      px = nx; py = ny; pz = nz;
    }
    if (!landsNear) return false;
    let segX = ox;
    let segY = oy - bombRadius;
    let segZ = oz;
    for (let i = 0; i < nWp; i++) {
      const wx = _bombWpX[i];
      const wy = _bombWpY[i];
      const wz = _bombWpZ[i];
      _p0.x = segX; _p0.y = segY; _p0.z = segZ;
      _p1.x = wx; _p1.y = wy; _p1.z = wz;
      if (!isBombSegmentClear(G, _p0, _p1)) return false;
      segX = wx; segY = wy; segZ = wz;
    }
    _p0.x = segX; _p0.y = segY; _p0.z = segZ;
    _p1.x = landX; _p1.y = landingCenterY - bombRadius; _p1.z = landZ;
    return isBombSegmentClear(G, _p0, _p1);
  }

  const rad = vy * vy + 2 * g * (oy - landingCenterY);
  if (rad < 0) return false;
  const tLand = (vy + Math.sqrt(rad)) / g;
  if (!(tLand > 0.1 && tLand < 3.0)) return false;

  const landX = ox + vx * tLand;
  const landZ = oz + vz * tLand;
  if (Math.hypot(landX - targetX, landZ - targetZ) > 3.2) return false;

  let px = ox;
  let py = oy - bombRadius;
  let pz = oz;
  for (let s = 1; s <= 4; s++) {
    const t = (tLand * s) * 0.25;
    const nx = ox + vx * t;
    const ny = (oy + vy * t - 0.5 * g * t * t) - bombRadius;
    const nz = oz + vz * t;
    _p0.x = px; _p0.y = py; _p0.z = pz;
    _p1.x = nx; _p1.y = ny; _p1.z = nz;
    if (!isBombSegmentClear(G, _p0, _p1)) return false;
    px = nx; py = ny; pz = nz;
  }
  return true;
}

export function evaluateCoverBombTactic(brain, G, actor, snap, it, dt, preProfile = null) {
  if (!brain || !actor?.pos || !snap || !it) return null;
  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : (1 / 60);
  if ((brain._coverBombFailCd || 0) > 0) {
    brain._coverBombFailCd = Math.max(0, brain._coverBombFailCd - stepDt);
  }

  // Continue an in-flight cover bomb hold/release until actual aim spring converges and throw completes.
  const active = brain._coverBomb;
  if (active) {
    if (actor.alive === false || actor.superJumpState || actor.climbing || it.special || !specialAllowsSub(actor)) {
      brain._coverBomb = null;
      it.sub = false;
      return null;
    }
    if (active.phase === 'cancelHold') {
      cancelCoverBombHold(brain, actor, it, stepDt);
      return null;
    }
    if (active.phase === 'release') {
      active.releaseT += stepDt;
      it.sub = false;
      it.fire = false;
      if (actor.weaponRunner?.s3SubReady?.pending && active.releaseT < 0.25) {
        it.squid = false;
        return active.pitch;
      }
      brain._coverBomb = null;
      return null;
    }
    active.holdT += stepDt;
    if (actor.grounded === false || active.holdT > 0.45) {
      cancelCoverBombHold(brain, actor, it, stepDt);
      return null;
    }
    const curYaw = Number.isFinite(brain.aimYaw) ? brain.aimYaw : (Number.isFinite(actor.aimYaw) ? actor.aimYaw : active.yaw);
    const curPitch = Number.isFinite(brain.aimPitch) ? brain.aimPitch : (Number.isFinite(actor.aimPitch) ? actor.aimPitch : active.pitch);
    const yawOk = Math.abs(angleDiff(curYaw, active.yaw)) <= 0.08;
    const pitchOk = Math.abs(curPitch - active.pitch) <= 0.05;
    const subArmed = actor.weaponRunner ? Boolean(actor.weaponRunner.aimingSub) : true;
    if (yawOk && pitchOk && subArmed) {
      // Re-validate release trajectory from live moved position, velocity, and converged aim before committing throw.
      if (
        Number.isFinite(active.targetX) &&
        Number.isFinite(active.targetY) &&
        Number.isFinite(active.targetZ) &&
        !validateCoverBombArc(G, actor, curYaw, curPitch, active.targetX, active.targetY, active.targetZ)
      ) {
        cancelCoverBombHold(brain, actor, it, stepDt);
        return null;
      }
      it.sub = false;
      it.fire = false;
      it.squid = false;
      brain.bombCd = 5.5;
      active.phase = 'release';
      active.releaseT = 0;
      return active.pitch;
    }
    it.sub = true;
    it.fire = false;
    it.squid = false;
    return active.pitch;
  }

  if (actor.alive === false || actor.grounded === false || actor.superJumpState || actor.climbing) return null;
  if (it.special || brain._bombAim || brain._releaseBomb) return null;
  if (!specialAllowsSub(actor)) return null;
  if (!snap.hidden || !snap.lastSeenPos) return null;
  if (!(snap.lastSeenAge >= 0.15 && snap.lastSeenAge <= 1.25)) return null;
  if ((brain.bombCd || 0) > 0) return null;
  if ((brain._coverBombFailCd || 0) > 0 && brain._coverBombFailTarget === brain.target) return null;

  const wr = actor.weaponRunner;
  if (brain._quickSubDelay || !botMainAllowsSub(wr)) return null;

  const subId = actor.weapon?.sub || 'bomb';
  if (NON_COVER_BOMB_SUBS.has(subId)) return null;
  if (subId === 'torpedo') {
    const subs = G?.projectiles?._s3SubObjects;
    if (Array.isArray(subs) && subs.some(o => o && !o.dead && o.owner === actor && o.subId === 'torpedo' && o.phase !== 'ghostWait')) {
      return null;
    }
  }

  const cbProfile = preProfile || deriveCombatBallistics(actor.weapon);
  if (cbProfile?.family === 'splatling' && cbProfile.chargeDurationSec >= 2.2) return null;
  if (cbProfile?.family === 'brush') {
    if (!G?.match?.ranked || brain._brushHoldKid) return null;
  }
  if (cbProfile?.isFastCharge && (brain._bambooComboT || 0) > 0) return null;

  const ink = Number.isFinite(actor.ink) ? actor.ink : 0;
  const baseSubCost = Number.isFinite(actor.weapon?.subInkCost)
    ? actor.weapon.subInkCost
    : (SUB_DEFAULT_COSTS[subId] ?? 70);
  const subSaver = Number.isFinite(actor.s3?.modifiers?.inkSaverSub) ? actor.s3.modifiers.inkSaverSub : 1;
  const subCost = baseSubCost * subSaver;
  const minInkForCoverBomb = cbProfile?.family === 'splatling'
    ? Math.max(subCost + 35, 90)
    : (cbProfile?.isFastCharge ? Math.max(subCost + 30, 90) : Math.max(subCost + 18, 82));
  if (!(ink >= minInkForCoverBomb)) return null;
  if (snap.muzzleClear === true && snap.occluderBlock < 0) return null;

  const ax = actor.pos.x;
  const ay = actor.pos.y;
  const az = actor.pos.z;
  const lx = snap.lastSeenPos.x;
  const ly = snap.lastSeenPos.y;
  const lz = snap.lastSeenPos.z;
  const dx = lx - ax;
  const dz = lz - az;
  const hd = Math.hypot(dx, dz);
  if (!(hd >= 5.0 && hd <= 17.0)) return null;

  const candYaw = Math.atan2(dx, dz);

  for (let c = 0; c < COVER_BOMB_CANDIDATE_PITCHES.length; c++) {
    const candPitch = COVER_BOMB_CANDIDATE_PITCHES[c];
    if (validateCoverBombArc(G, actor, candYaw, candPitch, lx, ly, lz)) {
      it.sub = true;
      it.fire = false;
      it.squid = false;
      // Hold aim via _coverBomb state machine instead of native 1-frame _bombAim/_releaseBomb,
      // and consume bombCd only once actual aim converges and live release arc is verified.
      let pool = brain._coverBombPool;
      if (!pool) {
        pool = brain._coverBombPool = { yaw: 0, pitch: 0, holdT: 0, releaseT: 0, phase: 'aim', targetX: 0, targetY: 0, targetZ: 0 };
      }
      pool.yaw = candYaw;
      pool.pitch = candPitch;
      pool.holdT = 0;
      pool.releaseT = 0;
      // A previous grate timeout may have expired before the weapon booked
      // it. Its forced-release budget must not consume this new throw.
      pool.forcedRelease = false;
      pool.forcedCalls = 0;
      pool.cancelHeldT = 0;
      pool.phase = 'aim';
      pool.targetX = lx;
      pool.targetY = ly;
      pool.targetZ = lz;
      brain._coverBomb = pool;
      // throwVelocity adds +0.28 to actor.aimPitch itself; return the input angle.
      return candPitch;
    }
  }

  brain._coverBombFailCd = 0.25;
  brain._coverBombFailTarget = brain.target || null;
  return null;
}

/**
 * Anti-jitter lateral strafe damper applied right before _tail().
 * Enforces minFlipDwell >= 0.70s between sharp (> 110 deg) lateral reversals
 * while preserving intentional PEEK_OUT/HIDE transitions.
 */
export function applyAntiJitterDamping(brain, dt, move, snap, actor, wallAdjusted = false) {
  if (!brain || !move || !snap?.hasTarget || !(dt > 0)) return false;
  const weaponFam = resolveWeaponFamily(actor?.weapon);
  if (weaponFam === 'brush' || (weaponFam === 'splatling' && (actor?.weaponRunner?.streaming || actor?.weaponRunner?.charging))) return false;

  let st = brain._jitterState;
  if (!st) {
    st = brain._jitterState = { hasPrev: false, dirX: 0, dirZ: 0, latSign: 0, dwellT: MIN_FLIP_DWELL_SEC };
  }

  st.dwellT += dt;
  const mag = Math.hypot(move.x, move.z);
  if (mag < 0.05) {
    return false;
  }

  const invMag = 1 / mag;
  const nx = move.x * invMag;
  const nz = move.z * invMag;

  // Compute threat-relative lateral projection when actor & threat position are available
  const aPos = actor?.pos || brain.a?.pos;
  const tPos = snap.pos || (snap.hidden ? snap.lastSeenPos : null);
  let hasThreatAxis = false;
  let tx = 0, tz = 0, rx = 0, rz = 0, lat = 0, fwd = 0, curLatSign = 0;
  if (aPos && tPos && Number.isFinite(tPos.x) && Number.isFinite(tPos.z)) {
    const tdx = tPos.x - aPos.x;
    const tdz = tPos.z - aPos.z;
    const tl = Math.hypot(tdx, tdz);
    if (tl < 3.5) {
      // Close-quarters CQC: crossing past an opponent naturally flips lateral sign; do not lock movement.
      st.hasPrev = true;
      st.dirX = nx;
      st.dirZ = nz;
      st.latSign = 0;
      st.dwellT = 0;
      return false;
    }
    if (tl > 0.25) {
      tx = tdx / tl;
      tz = tdz / tl;
      rx = -tz;
      rz = tx;
      fwd = nx * tx + nz * tz;
      lat = nx * rx + nz * rz;
      curLatSign = lat > 0.22 ? 1 : (lat < -0.22 ? -1 : 0);
      hasThreatAxis = true;
    }
  }

  // Never suppress intentional PEEK_OUT / HIDE state transitions or active wall/corner escapes
  const cs = brain._coverState;
  const coverMoveTransition = Boolean(
    cs && (cs.state === 'HIDE' || cs.state === 'PEEK_OUT') && Number.isFinite(cs.stateT) && cs.stateT <= dt * 1.5
  );
  const coverJustTransitioned = Boolean(
    cs?.justTransitioned || (cs && cs.state !== 'OPEN' && Number.isFinite(cs.stateT) && cs.stateT <= dt * 1.5)
  );
  if (wallAdjusted || (brain._wallHoldT || 0) > 0 || cs?.justTransitioned || coverMoveTransition || (coverJustTransitioned && st.dwellT >= 0.35)) {
    st.hasPrev = true;
    st.dirX = nx;
    st.dirZ = nz;
    if (curLatSign !== 0) st.latSign = curLatSign;
    st.dwellT = 0;
    return false;
  }

  if (!st.hasPrev) {
    st.hasPrev = true;
    st.dirX = nx;
    st.dirZ = nz;
    st.latSign = curLatSign;
    st.dwellT = 0;
    return false;
  }

  const dot = nx * st.dirX + nz * st.dirZ;
  const latFlipped = hasThreatAxis && curLatSign !== 0 && st.latSign !== 0 && curLatSign !== st.latSign;

  // Never block urgent straight-back kiting/retreat reversals when rushed
  if (hasThreatAxis && fwd < -0.55) {
    st.hasPrev = true;
    st.dirX = nx;
    st.dirZ = nz;
    if (curLatSign !== 0) st.latSign = curLatSign;
    if (dot < SHARP_REVERSAL_COS || latFlipped) st.dwellT = 0;
    return false;
  }

  if (dot < SHARP_REVERSAL_COS || latFlipped) {
    if (st.dwellT < MIN_FLIP_DWELL_SEC) {
      // Suppress rapid < 0.70s reversal: hold previous lateral sign (or previous heading)
      if (latFlipped && dot >= SHARP_REVERSAL_COS) {
        const heldLat = Math.abs(lat) * st.latSign;
        const hx = tx * fwd + rx * heldLat;
        const hz = tz * fwd + rz * heldLat;
        const hl = Math.hypot(hx, hz) || 1;
        move.x = (hx / hl) * mag;
        move.z = (hz / hl) * mag;
      } else {
        move.x = st.dirX * mag;
        move.z = st.dirZ * mag;
      }
      return true;
    }
    // Allowed reversal after dwell: commit new direction cleanly & reset dwell timer
    st.dwellT = 0;
    st.dirX = nx;
    st.dirZ = nz;
    if (curLatSign !== 0) st.latSign = curLatSign;
    return false;
  }

  // Smooth normal heading tracking
  st.dirX = nx;
  st.dirZ = nz;
  if (curLatSign !== 0) st.latSign = curLatSign;
  return false;
}

/**
 * Ranked duelMaxDist scaling for long-range weapons (Chargers / Splatlings).
 * Strictly gated on visible && muzzleClear and non-objective-lock actions;
 * sets anchorHoldOnly = true beyond baseDist so snipers hold position instead of chasing.
 */
export function computeRankedDuelMaxDist(baseDist, profile, snap, action, distArg) {
  if (Number.isFinite(baseDist) && baseDist <= 0) {
    _duelOut.maxDist = 0;
    _duelOut.anchorHoldOnly = false;
    return _duelOut;
  }
  const safeBase = Number.isFinite(baseDist) && baseDist > 0 ? baseDist : 12;
  if (
    !profile || (profile.family !== 'charger' && profile.family !== 'splatling') ||
    !snap ||
    snap.visible !== true ||
    snap.muzzleClear !== true ||
    action === 'carry' ||
    action === 'throw' ||
    action === 'barrier' ||
    action === 'ride' ||
    action === 'collect' ||
    (action === 'paint' && safeBase <= 8)
  ) {
    _duelOut.maxDist = safeBase;
    _duelOut.anchorHoldOnly = false;
    return _duelOut;
  }

  const capRange = Number.isFinite(profile.realRange) && profile.realRange > 0
    ? Math.min(profile.effectiveRange, profile.realRange)
    : profile.effectiveRange;
  const scaled = Math.max(safeBase, Math.min(28, capRange * 1.02));
  const dist = Number.isFinite(distArg) ? distArg : (Number.isFinite(snap.dist) ? snap.dist : 0);
  _duelOut.maxDist = scaled;
  _duelOut.anchorHoldOnly = dist > safeBase && dist <= scaled;
  return _duelOut;
}
