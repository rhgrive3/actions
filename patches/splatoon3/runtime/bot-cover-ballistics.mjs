// Track B (Role 3): Physics-driven combat ballistics, lob clearance, cover-bomb,
// anti-jitter strafe damping, and ranked duel-range scaling.
//
// Zero per-tick heap allocations (WeakMap profile cache + module-level scratch).
// Never modifies weapon parameters, game physics, or bot-ai-*.mjs.

import { specialAllowsSub } from './bot-special-movement.mjs';

const _profileCache = new WeakMap();
const _solveOut = { speed: 0, pitch: 0 };
const _p0 = { x: 0, y: 0, z: 0 };
const _p1 = { x: 0, y: 0, z: 0 };
const _lobOut = { canLob: false, lobPitch: 0 };
const _duelOut = { maxDist: 0, anchorHoldOnly: false };

// Deployables, zero-gravity Angle Shooter, and ground-sliding Curling Bomb
// cannot be lobbed over solid cover walls.
const NON_COVER_BOMB_SUBS = Object.freeze(new Set([
  'beakon', 'inkMine', 'splashWall', 'sprinkler', 'angleShooter', 'curling',
]));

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

const COVER_BOMB_CANDIDATE_PITCHES = Object.freeze([-0.26, -0.16, -0.02, 0.16, 0.36]);
// Active Splatoon 3 bomb-family flight law (sub-special-fidelity.mjs & kit-subs.mjs)
const S3_BOMB_SPAWN_SPEED_Z = 1.12 * 60;
const S3_BOMB_SPAWN_SPEED_Y = 0.24 * 60;
const S3_BOMB_SPAWN_VY_MIN = -0.4 * 60;
const S3_BOMB_GRAVITY = 0.016 * 3600;
const S3_BOMB_AIR_RESIST = 0.05866;
const S3_BOMB_DRAG_K = -60 * Math.log(1 - S3_BOMB_AIR_RESIST);
const MIN_FLIP_DWELL_SEC = 0.70;
const SHARP_REVERSAL_COS = -0.3420201433256687; // cos(110 deg)

const DEFAULT_PROFILE = Object.freeze({
  family: 'shooter',
  effectiveRange: 12,
  fuseDist: 12,
  jumpFuseDist: 0,
  jumpBlastRadius: 0,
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
});

function simulateCatalogBlasterFuseDist(p, mp, fallback) {
  const burstFrames = finitePos(p?.BlasterBurstParam?.BurstFrame, 0);
  const spawnSpeed = finitePos(mp?.SpawnSpeed, 0);
  if (!(burstFrames > 0 && spawnSpeed > 0)) return fallback;
  const straightFrames = Number.isFinite(mp?.GoStraightToBrakeStateFrame) ? mp.GoStraightToBrakeStateFrame : 4;
  const endMaxSpeed = Number.isFinite(mp?.GoStraightStateEndMaxSpeed) ? mp.GoStraightStateEndMaxSpeed : null;
  const brakeDrag = Number.isFinite(mp?.BrakeAirResist) ? mp.BrakeAirResist : 0.36;
  const freeDrag = Number.isFinite(mp?.FreeAirResist) ? mp.FreeAirResist : 0.02;
  const brakeToFreeFrames = Number.isFinite(mp?.BrakeToFreeStateFrame) ? mp.BrakeToFreeStateFrame : null;
  const brakeToFreeVxz = Number.isFinite(mp?.BrakeToFreeVelocityXZ) ? mp.BrakeToFreeVelocityXZ : 0.05;
  let v = spawnSpeed;
  let phase = 0;
  let dist = 0;
  const steps = Math.max(1, Math.round(burstFrames));
  for (let f = 1; f <= steps; f++) {
    if (f > straightFrames + 1e-6) {
      if (phase === 0) {
        if (endMaxSpeed != null && v > endMaxSpeed) v = endMaxSpeed;
        phase = 1;
      }
      const free = phase === 2;
      const drag = free ? freeDrag : brakeDrag;
      v *= (1 - drag);
      if (!free && ((brakeToFreeFrames != null && (f - straightFrames) >= brakeToFreeFrames) || v <= brakeToFreeVxz)) {
        phase = 2;
      }
    }
    dist += v;
  }
  return dist > 0.5 ? dist : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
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

  // 2. Blast radius (meters)
  let blastRadius = 0;
  const dd = bp?.DistanceDamage;
  if (Array.isArray(dd) && dd.length > 0) {
    const outer = dd[dd.length - 1]?.Distance;
    if (Number.isFinite(outer) && outer > 0) blastRadius = outer;
  }
  if (blastRadius <= 0 && Number.isFinite(weapon.splashRadius) && weapon.splashRadius > 0) {
    blastRadius = weapon.splashRadius;
  }

  // 3. Charge duration (seconds)
  let chargeDurationSec = 0;
  const chargeFrames =
    wp?.ChargeParam?.ChargeFrameFullCharge ??
    wp?.ChargeFrameFullCharge ??
    wp?.ChargeFrame_Second ??
    wp?.ChargeFrameSecond ??
    wp?.ChargeFrameMax ??
    wp?.ChargeFrameFirst;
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
  let ballisticKind = 'direct';
  if (family === 'charger') {
    ballisticKind = 'hitscan';
  } else if (family === 'blaster' || (bp && blastRadius > 0)) {
    ballisticKind = 'airburst';
  } else if (family === 'slosher' || family === 'roller' || family === 'brush' || family === 'stringer') {
    ballisticKind = 'lob';
  }

  const isLobCapable = ballisticKind === 'lob' || ballisticKind === 'airburst';
  const isChargeWeapon = family === 'charger' || family === 'splatling';

  // 5. Projectile speed, gravity, and aim-pose muzzle height (matching character.js & weapons.js)
  let projSpeed;
  let grav;
  let muzzleY;
  if (family === 'charger') {
    projSpeed = Infinity;
    grav = 0;
    muzzleY = 0.97;
  } else if (family === 'slosher') {
    const catSloshSpeed = finitePos(p?.UnitGroupParam?.Unit?.[0]?.SpawnSpeedGround, 0) * 60;
    projSpeed = finitePos(weapon.projSpeed, catSloshSpeed > 0 ? catSloshSpeed : 18);
    grav = finitePos(weapon.grav, 28);
    muzzleY = 0.87;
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

  // 5b. Blaster airburst fuse distance (catalog matchmakingRange includes outer blastRadius)
  let fuseDist = effectiveRange;
  let jumpFuseDist = 0;
  let jumpBlastRadius = 0;
  if (ballisticKind === 'airburst') {
    const catalogFallback = (Number.isFinite(cr?.matchmakingRange) && cr.matchmakingRange > 0 && blastRadius > 0)
      ? Math.max(2.0, effectiveRange - blastRadius)
      : effectiveRange;
    fuseDist = simulateCatalogBlasterFuseDist(p, mp, catalogFallback);
    if (p?.MoveJumpParam || p?.BlasterBurstJumpParam || p?.BlastJumpParam) {
      const jdd = p?.BlastJumpParam?.DistanceDamage;
      if (Array.isArray(jdd) && jdd.length > 0) {
        const jOuter = jdd[jdd.length - 1]?.Distance;
        if (Number.isFinite(jOuter) && jOuter > 0) jumpBlastRadius = jOuter;
      }
      if (jumpBlastRadius <= 0) jumpBlastRadius = blastRadius;
      jumpFuseDist = simulateCatalogBlasterFuseDist(
        { BlasterBurstParam: p?.BlasterBurstJumpParam || p?.BlasterBurstParam },
        p?.MoveJumpParam || mp,
        fuseDist
      );
    }
  }

  // 6. Optimal range band [optMin, optMax]
  let optMin;
  let optMax;
  if (ballisticKind === 'hitscan') {
    optMin = effectiveRange * 0.55;
    optMax = effectiveRange * 0.95;
  } else if (ballisticKind === 'airburst') {
    const rBlast = blastRadius > 0 ? blastRadius : 2.2;
    optMin = Math.max(2.5, fuseDist - rBlast * 0.9);
    optMax = fuseDist + rBlast * 0.7;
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
    fuseDist,
    jumpFuseDist,
    jumpBlastRadius,
    optMin,
    optMax,
    ballisticKind,
    isLobCapable,
    isChargeWeapon,
    chargeDurationSec,
    projSpeed,
    grav,
    blastRadius,
    muzzleY,
    canHoldHighGround: effectiveRange >= 11.0,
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
  if (!Number.isFinite(endY) || !Number.isFinite(targetY) || endY < targetY - 1.2 || endY > targetY + 2.2) return false;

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
export function evaluateLobClearance(G, actor, targetPos, profile, snap, nowTick) {
  _lobOut.canLob = false;
  _lobOut.lobPitch = 0;

  if (
    !profile?.isLobCapable || !actor?.pos || !targetPos || snap?.muzzleClear === true ||
    !Number.isFinite(actor.pos.x) || !Number.isFinite(actor.pos.y) || !Number.isFinite(actor.pos.z) ||
    !Number.isFinite(targetPos.x) || !Number.isFinite(targetPos.y) || !Number.isFinite(targetPos.z)
  ) {
    return _lobOut;
  }

  const useJumpMode = Boolean(
    profile.ballisticKind === 'airburst' &&
    profile.jumpFuseDist > 0 &&
    (actor.grounded === false || actor.intent?.jump)
  );

  // 15Hz stagger cache (every 4 ticks staggered by actor.slot & 3)
  const tickValid = Number.isFinite(nowTick);
  const cacheTarget = snap ? (snap._lastTarget ?? null) : null;
  if (snap && tickValid) {
    let cache = snap._lobCache;
    if (!cache) {
      cache = snap._lobCache = { tick: -999, canLob: false, lobPitch: 0, jumpMode: false, target: null };
    }
    const age = nowTick - cache.tick;
    const stagger = (actor.slot | 0) & 3;
    if (cache.target === cacheTarget && cache.jumpMode === useJumpMode && age >= 0 && age < 4 && (nowTick & 3) !== stagger) {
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
      // Blaster airburst: shell flies straight to fixed fuse distance (grounded or jump mode) and bursts with blastRadius
      const activeBlastR = useJumpMode ? profile.jumpBlastRadius : profile.blastRadius;
      const blastR = activeBlastR > 0 ? activeBlastR : 2.2;
      const burstDist = useJumpMode ? profile.jumpFuseDist : (profile.fuseDist > 0 ? profile.fuseDist : profile.effectiveRange);
      const maxReach = burstDist + blastR * 0.85;
      if (hd <= maxReach && Math.abs(hd - burstDist) <= blastR * 0.85) {
        {
          const basePitch = Math.atan2(dy + 0.35, Math.max(burstDist, 1.0));
          const cosP = Math.cos(basePitch);
          const bx = ax + ux * cosP * burstDist;
          const by = muzzleY + Math.sin(basePitch) * burstDist;
          const bz = az + uz * cosP * burstDist;
          const dBurstToTgt = Math.hypot(targetPos.x - bx, targetY - by, targetPos.z - bz);
          if (dBurstToTgt <= blastR * 0.92) {
            _p0.x = ax; _p0.y = muzzleY; _p0.z = az;
            _p1.x = bx; _p1.y = by; _p1.z = bz;
            if (isSegmentClear(G, _p0, _p1)) {
              _p0.x = bx; _p0.y = by; _p0.z = bz;
              _p1.x = targetPos.x; _p1.y = targetY; _p1.z = targetPos.z;
              if (isSegmentClear(G, _p0, _p1)) {
                canLob = true;
                lobPitch = clamp(basePitch, -0.45, 0.85);
              }
            }
          }
        }
      }
    } else if (hd <= profile.effectiveRange * 1.12) {
      // Parabolic lob (Slosher, Roller vertical flick, Stringer):
      // Strictly tests the real lower ballistic arc (weapons.js:884-892) with a small +0.08 rad lob margin.
      const g = profile.grav > 0 ? profile.grav : 28;
      const vMax = Number.isFinite(profile.projSpeed) && profile.projSpeed > 1 ? profile.projSpeed : 18;
      const base = solveLobPitch(hd, dy, vMax, g);
      const p1 = clamp(base.pitch + 0.08, 0.32, 1.12);
      if (testParabolicLob(G, ax, muzzleY, az, ux, uz, hd, targetY, base.speed, g, p1)) {
        canLob = true;
        lobPitch = p1;
      }
    }
  }

  if (snap && tickValid) {
    const cache = snap._lobCache || (snap._lobCache = { tick: -999, canLob: false, lobPitch: 0, jumpMode: false, target: null });
    cache.tick = nowTick;
    cache.canLob = canLob;
    cache.lobPitch = lobPitch;
    cache.jumpMode = useJumpMode;
    cache.target = cacheTarget;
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
export function evaluateCoverBombTactic(brain, G, actor, snap, it, dt) {
  if (!brain || !actor?.pos || !snap || !it) return null;
  if (actor.alive === false || actor.grounded === false || actor.superJumpState || actor.climbing) return null;
  if (it.special || brain._bombAim || brain._releaseBomb) return null;
  if (!specialAllowsSub(actor)) return null;
  if (!snap.hidden || !snap.lastSeenPos || snap._hasSeenPos === false) return null;
  if (!(snap.lastSeenAge >= 0.15 && snap.lastSeenAge <= 1.25)) return null;
  if ((brain.bombCd || 0) > 0) return null;
  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const seeTimerVal = Number.isFinite(brain.seeTimer) ? brain.seeTimer : 0;
  if (seeTimerVal <= 0 && actor.groundTeam === 2 && !actor.specialActive && (brain._footPaintCooldown || 0) <= stepDt) {
    return null;
  }

  const wr = actor.weaponRunner;
  if (wr && (wr.rolling || wr.streaming || wr.aimingSub || wr.catalogState?.pending || wr.catalogState?.canopy?.open || wr.catalogState?.canopy?.preparing || wr.catalogState?.canopyOpen)) {
    return null;
  }

  const subId = actor.weapon?.sub || 'bomb';
  if (NON_COVER_BOMB_SUBS.has(subId)) return null;

  const ink = Number.isFinite(actor.ink) ? actor.ink : 0;
  const subCost = Number.isFinite(actor.weapon?.subInkCost)
    ? actor.weapon.subInkCost
    : (SUB_DEFAULT_COSTS[subId] ?? 70);
  if (!(ink > subCost + 8)) return null;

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

  const curTick = Number.isFinite(brain._coverTick) ? (brain._coverTick | 0) : null;
  if (curTick !== null && Number.isFinite(brain._coverBombEvalTick)) {
    const delta = curTick - brain._coverBombEvalTick;
    if (delta >= 0 && delta < 12) return null;
  }
  if (curTick !== null) brain._coverBombEvalTick = curTick;

  const invHd = 1 / hd;
  const ux = dx * invHd;
  const uz = dz * invHd;

  // Match active S3 bomb-family physics (sub-special-fidelity.mjs + kit-subs.mjs)
  // with 0.25m bomb radius margin so bombs clear wall lips and overhangs accurately.
  const g = S3_BOMB_GRAVITY;
  const y0 = ay + 1.35;
  const radiusMargin = 0.25;
  const invDragK = 1 / S3_BOMB_DRAG_K;

  for (let c = 0; c < COVER_BOMB_CANDIDATE_PITCHES.length; c++) {
    const candPitch = COVER_BOMB_CANDIDATE_PITCHES[c];
    const pitch = clamp(candPitch, -1.05, 1.15);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const vh0 = S3_BOMB_SPAWN_SPEED_Z * cp - S3_BOMB_SPAWN_SPEED_Y * sp;
    if (!(vh0 > 1)) continue;
    const vy0 = Math.max(S3_BOMB_SPAWN_VY_MIN, S3_BOMB_SPAWN_SPEED_Z * sp + S3_BOMB_SPAWN_SPEED_Y * cp);
    // Stop at first contact of the bomb's lower surface with the landing plane.
    const landingCenterY = ly + radiusMargin + 0.02;
    const rad = vy0 * vy0 + 2 * g * (y0 - landingCenterY);
    if (rad < 0) continue;
    const tLand = (vy0 + Math.sqrt(rad)) / g;
    if (!(tLand > 0.08 && tLand < 3.0)) continue;

    const landDist = vh0 * invDragK * (1 - Math.exp(-S3_BOMB_DRAG_K * tLand));
    if (Math.abs(landDist - hd) > 3.2) continue;

    let px = ax;
    let py = y0 - radiusMargin;
    let pz = az;
    let clear = true;
    for (let s = 1; s <= 4; s++) {
      const t = (tLand * s) * 0.25;
      const dStep = vh0 * invDragK * (1 - Math.exp(-S3_BOMB_DRAG_K * t));
      const nx = ax + ux * dStep;
      const ny = (y0 + vy0 * t - 0.5 * g * t * t) - radiusMargin;
      const nz = az + uz * dStep;
      _p0.x = px; _p0.y = py; _p0.z = pz;
      _p1.x = nx; _p1.y = ny; _p1.z = nz;
      if (!isSegmentClear(G, _p0, _p1)) {
        clear = false;
        break;
      }
      px = nx; py = ny; pz = nz;
    }

    if (clear) {
      it.sub = true;
      it.fire = false;
      it.squid = false;
      brain._bombAim = true;
      brain.bombCd = 5.5;
      brain._coverBombPitch = pitch;
      brain._coverBombYaw = Math.atan2(dx, dz);
      brain._coverBombHoldT = 0.18;
      return pitch;
    }
  }

  return null;
}

/**
 * Anti-jitter lateral strafe damper applied right before _tail().
 * Enforces minFlipDwell >= 0.70s between sharp (> 110 deg) lateral reversals
 * while preserving intentional PEEK_OUT/HIDE transitions.
 */
export function resetAntiJitterState(brain) {
  const st = brain?._jitterState;
  if (!st) return;
  st.hasPrev = false;
  st.dirX = 0;
  st.dirZ = 0;
  st.latSign = 0;
  st.dwellT = MIN_FLIP_DWELL_SEC;
}

export function applyAntiJitterDamping(brain, dt, move, snap, actor, wallAdjusted = false) {
  if (!brain || !move || !snap?.hasTarget || !Number.isFinite(dt) || !(dt > 0)) return false;

  let st = brain._jitterState;
  if (!st) {
    st = brain._jitterState = { hasPrev: false, dirX: 0, dirZ: 0, latSign: 0, dwellT: MIN_FLIP_DWELL_SEC };
  }

  st.dwellT += dt;
  const mag = Math.hypot(move.x, move.z);
  if (!Number.isFinite(mag) || !(mag >= 0.05)) {
    return false;
  }

  const invMag = 1 / mag;
  const nx = move.x * invMag;
  const nz = move.z * invMag;

  // Compute threat-relative lateral projection when actor & threat position are available
  const aPos = actor?.pos || brain.a?.pos;
  const tPos = snap.pos || (snap.hidden && snap._hasSeenPos !== false ? snap.lastSeenPos : null);
  let hasThreatAxis = false;
  let tx = 0, tz = 0, rx = 0, rz = 0, lat = 0, fwd = 0, curLatSign = 0;
  if (aPos && tPos && Number.isFinite(tPos.x) && Number.isFinite(tPos.z)) {
    const tdx = tPos.x - aPos.x;
    const tdz = tPos.z - aPos.z;
    const tl = Math.hypot(tdx, tdz);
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
  const coverJustTransitioned = Boolean(
    cs?.justTransitioned || (cs && cs.state !== 'OPEN' && Number.isFinite(cs.stateT) && cs.stateT <= dt * 1.5)
  );
  const evadingFire = Boolean((Number.isFinite(actor?.lastDamage) && actor.lastDamage < 0.20) || actor?.intent?.jump);
  const explicitResetBypass = Boolean(evadingFire || cs?.justTransitioned || (coverJustTransitioned && st.dwellT >= 0.35));
  const wallBypass = Boolean(wallAdjusted || (brain._wallHoldT || 0) > 0);
  if (explicitResetBypass || wallBypass) {
    const prevDot = st.hasPrev ? (nx * st.dirX + nz * st.dirZ) : 1;
    const prevLatFlipped = st.hasPrev && hasThreatAxis && curLatSign !== 0 && st.latSign !== 0 && curLatSign !== st.latSign;
    st.hasPrev = true;
    st.dirX = nx;
    st.dirZ = nz;
    if (curLatSign !== 0) st.latSign = curLatSign;
    if (explicitResetBypass || prevDot < SHARP_REVERSAL_COS || prevLatFlipped) {
      st.dwellT = 0;
    } else if (st.dwellT > 2.0) {
      st.dwellT = 2.0;
    }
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
  const safeBase = Number.isFinite(baseDist) && baseDist > 0 ? baseDist : 12;
  if (
    !profile || (profile.family !== 'charger' && profile.family !== 'splatling') ||
    !snap ||
    snap.visible !== true ||
    snap.muzzleClear !== true ||
    action === 'carry' || action === 'throw' || action === 'barrier'
  ) {
    _duelOut.maxDist = safeBase;
    _duelOut.anchorHoldOnly = false;
    return _duelOut;
  }

  const scaled = Math.max(safeBase, Math.min(22, profile.effectiveRange * 0.95));
  const dist = Number.isFinite(distArg) ? distArg : (Number.isFinite(snap.dist) ? snap.dist : 0);
  _duelOut.maxDist = scaled;
  _duelOut.anchorHoldOnly = action === 'defend' && dist > safeBase && dist <= scaled;
  return _duelOut;
}
