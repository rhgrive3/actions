// Track B (Role 4): Purely geometric terrain-combat tactical layer.
// Handles high-ground posture & ledge-drop clamping, low-ground LOS evasion,
// real-groundHeight 8-sector cover retreat, and event-driven 2-height wall
// clearance / low-lip jump. Zero stage coordinate hardcoding, zero rule
// hardcoding, zero per-tick heap allocations, and strictly zero reads of live
// hidden brain.target.pos (always consumes Role 1's perception snapshot).

import { resolveWeaponFamily } from './bot-cover-perception.mjs';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function makeVec3() {
  return {
    x: 0,
    y: 0,
    z: 0,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; },
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; },
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
    length() { return Math.hypot(this.x, this.y, this.z); },
  };
}

function makeHit() {
  return {
    hit: false,
    dist: 0,
    point: makeVec3(),
    normal: makeVec3(),
    block: -1,
    face: -1,
    u: 0,
    v: 0,
  };
}

// Module-level zero-allocation scratch objects.
const _vA = makeVec3();
const _vB = makeVec3();
const _vDir = makeVec3();
const _hitKnee = makeHit();
const _hitChest = makeHit();
const _hitCorner = makeHit();
const _paintStats = { own: 0, enemy: 0, empty: 0, n: 0 };

// Precomputed trigonometry for ledge-drop tangent search (±1.45 rad, ±1.10 rad).
const LEDGE_COS_0 = Math.cos(1.45);
const LEDGE_SIN_0 = Math.sin(1.45);
const LEDGE_COS_1 = Math.cos(1.10);
const LEDGE_SIN_1 = Math.sin(1.10);

// 8-sector retreat offsets biased ±60°..±135° laterally from threat vector, plus 180° fallback.
const RETREAT_ANGLES = Object.freeze([
  1.04719755,  // +60°
  -1.04719755, // -60°
  1.57079633,  // +90°
  -1.57079633, // -90°
  2.35619449,  // +135°
  -2.35619449, // -135°
  2.79252680,  // +160°
  3.14159265,  // 180°
]);
const RETREAT_RADII = Object.freeze([3.5, 7.0, 9.5]);
const RETREAT_RADII_LONG = Object.freeze([3.5, 7.0, 10.5]);
const RETREAT_RADII_ENEMY_INK = Object.freeze([2.0, 3.5, 7.0, 9.5]);
const RETREAT_RADII_ENEMY_INK_LONG = Object.freeze([2.0, 3.5, 7.0, 10.5]);
const RETREAT_FALLBACK_ANGLES = Object.freeze([
  0.52359878,  // +30°
  -0.52359878, // -30°
  0,           // 0°
]);
const RETREAT_FALLBACK_RADII = Object.freeze([2.5, 5.0]);

export const TERRAIN_COMBAT = Object.freeze({
  highGroundMinDy: 0.85,
  highGroundMinRange: 11.0,
  highGroundMaxRangeMult: 1.05,
  ledgeDropTolerance: 0.55,
  ledgeNearProbe: 0.36,
  ledgeBaseLook: 0.42,
  ledgeVelLook: 0.16,
  lipStrafeDelay: 0.40,
  lipReleaseDelay: 0.60,
  lipReleaseCooldown: 1.2,
  lipAnchorRangeCap: 17.0,
  lowGroundMaxDy: -0.85,
  lowGroundProbeInterval: 0.25,
  retreatMaxDy: 1.6,
  wallClearReach: 0.83,
  wallKneeLift: 0.24,
  wallChestLift: 1.05,
  wallNormalYMax: 0.45,
  wallStallStep: 0.025,
  wallHoldSeconds: 0.15,
  strafeFlipCooldown: 0.25,
});

function isFinitePos(p) {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
}

function isLedgeDrop(G, x, z, py, anchorY) {
  const gy = G.level.groundHeight(x, z, py + 0.5);
  return !Number.isFinite(gy) || gy < anchorY - TERRAIN_COMBAT.ledgeDropTolerance;
}

/**
 * Evaluates high-ground hold / ledge-drop clamp and low-ground lateral LOS evasion.
 * Strictly reads threat coordinates from Role 1's `snap` (never live `brain.target.pos`).
 *
 * @returns {boolean} true while high-ground hold posture is active.
 */
export function evaluateElevationPosture(brain, G, actor, snap, move, dist, effectiveRange, dt, isTowerRider = false, isRanked = false, rankedAction = null, familyOverride = null) {
  if (!brain || !actor?.pos || !move) return false;
  if (isTowerRider === true || actor.alive === false || snap?.hasTarget === false) {
    brain._terrainHoldHighGround = false;
    brain._terrainLipClipT = 0;
    brain._terrainAnchorY = NaN;
    return false;
  }
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const targetPos = isFinitePos(snap?.pos) ? snap.pos : isFinitePos(snap?.lastSeenPos) ? snap.lastSeenPos : null;
  if (!targetPos || !Number.isFinite(dist) || !Number.isFinite(effectiveRange)) {
    brain._terrainHoldHighGround = false;
    brain._terrainLipClipT = 0;
    brain._terrainAnchorY = NaN;
    return false;
  }

  const px = actor.pos.x;
  const py = actor.pos.y;
  const pz = actor.pos.z;
  const dy = py - targetPos.y;
  const visible = snap?.visible === true;

  if ((brain._terrainHoldReleaseCd || 0) > 0) {
    brain._terrainHoldReleaseCd = Math.max(0, brain._terrainHoldReleaseCd - safeDt);
  }
  if (Number.isFinite(brain._coverTick)) {
    brain._terrainFlipDecayTick = brain._coverTick | 0;
  }
  if ((brain._terrainStrafeFlipCd || 0) > 0) {
    brain._terrainStrafeFlipCd = Math.max(0, brain._terrainStrafeFlipCd - safeDt);
  }

  // 1. High-ground hold (physics reach gate: effectiveRange >= 11.0 in Turf/defense;
  // in Ranked active objective actions, reserve high-ground clamping for long-range anchors >= 15.0m)
  if (dy < TERRAIN_COMBAT.highGroundMinDy && dy > TERRAIN_COMBAT.lowGroundMaxDy && !brain._terrainHoldHighGround) {
    brain._terrainLipClipT = 0;
    brain._terrainAnchorY = NaN;
    brain._ledgeSafeValid = false;
    brain._terrainLowBiasSide = 0;
    return false;
  }

  const isRankedObjPush = Boolean(isRanked && (
    rankedAction === 'paint' || rankedAction === 'ride' || rankedAction === 'carry' || rankedAction === 'collect' || rankedAction === 'barrier' || rankedAction === 'throw'
  ));
  const minHoldRange = isRankedObjPush ? 15.0 : TERRAIN_COMBAT.highGroundMinRange;
  const weaponFamT = familyOverride || resolveWeaponFamily(actor?.weapon);
  const isSplatlingT = weaponFamT === 'splatling' || weaponFamT === 'spinner';
  const canHoldHighGround =
    weaponFamT !== 'brush' &&
    weaponFamT !== 'splatana' &&
    visible &&
    !((brain._terrainHoldReleaseCd || 0) > 0) &&
    dy >= TERRAIN_COMBAT.highGroundMinDy &&
    effectiveRange >= minHoldRange &&
    dist <= effectiveRange * TERRAIN_COMBAT.highGroundMaxRangeMult &&
    (!isSplatlingT || dist >= effectiveRange * 0.55);

  if (canHoldHighGround) {
    if (!brain._terrainHoldHighGround || !Number.isFinite(brain._terrainAnchorY)) {
      if (actor.grounded !== false) brain._terrainAnchorY = py;
      brain._terrainLipClipT = 0;
    } else if (actor.grounded !== false) {
      if (py > brain._terrainAnchorY || py < brain._terrainAnchorY - TERRAIN_COMBAT.ledgeDropTolerance) {
        brain._terrainAnchorY = py;
      }
    }
    brain._terrainHoldHighGround = true;

    const dx = targetPos.x - px;
    const dz = targetPos.z - pz;
    const horiz = Math.hypot(dx, dz) || 1;
    const nx = dx / horiz;
    const nz = dz / horiz;

    // Steep-angle ledge-lip unstick: only act when eye sees target but muzzle is clipped.
    if (snap.muzzleClear === false) {
      brain._terrainLipClipT = (brain._terrainLipClipT || 0) + safeDt;
      if (isSplatlingT) {
        if (brain._terrainLipClipT > 0.30) {
          brain._terrainHoldHighGround = false;
          brain._terrainLipClipT = 0;
          brain._terrainAnchorY = NaN;
          brain._terrainHoldReleaseCd = TERRAIN_COMBAT.lipReleaseCooldown;
          return false;
        }
        // Splatlings kite laterally rather than stepping forward into the ledge while charging/streaming.
        const side = brain.strafe === -1 ? -1 : 1;
        move.set(-nz * side * 0.75, 0, nx * side * 0.75);
      } else if (brain._terrainLipClipT <= TERRAIN_COMBAT.lipStrafeDelay) {
        // Gentle forward micro-step toward lip; clamped by drop guard below.
        move.set(nx * 0.45, 0, nz * 0.45);
      } else if (brain._terrainLipClipT <= TERRAIN_COMBAT.lipReleaseDelay) {
        // Strafe laterally along the ledge tangent to widen the downward sightline.
        const side = brain.strafe === -1 ? -1 : 1;
        move.set(-nz * side * 0.75, 0, nx * side * 0.75);
      } else if (effectiveRange < TERRAIN_COMBAT.lipAnchorRangeCap || brain._terrainLipClipT > 0.90) {
        // Still clipped past delay: release high-ground hold briefly so bot repositions instead of permanent lip crab-walk.
        brain._terrainHoldHighGround = false;
        brain._terrainLipClipT = 0;
        brain._terrainAnchorY = NaN;
        brain._terrainHoldReleaseCd = TERRAIN_COMBAT.lipReleaseCooldown;
        return false;
      } else {
        const side = brain.strafe === -1 ? -1 : 1;
        move.set(-nz * side * 0.65, 0, nx * side * 0.65);
      }
    } else {
      brain._terrainLipClipT = 0;
    }

    // Velocity-scaled, anchorY-locked ledge-drop clamp: never step off the perch.
    const ml = Math.hypot(move.x, move.z);
    if (ml > 0.05 && actor.grounded !== false && typeof G?.level?.groundHeight === 'function') {
      const ux = move.x / ml;
      const uz = move.z / ml;
      const speed = actor.vel ? Math.hypot(actor.vel.x, actor.vel.z) : 0;
      const look = TERRAIN_COMBAT.ledgeBaseLook + speed * TERRAIN_COMBAT.ledgeVelLook;
      const near = TERRAIN_COMBAT.ledgeNearProbe;
      const anchorY = brain._terrainAnchorY;

      const canSkipLedgeProbe =
        brain._ledgeSafeValid === true &&
        brain._ledgeSafeAnchorY === anchorY &&
        Math.abs(look - (brain._ledgeSafeLook || 0)) < 0.08 &&
        Math.abs(px - (brain._ledgeSafeX || 0)) < 0.14 &&
        Math.abs(pz - (brain._ledgeSafeZ || 0)) < 0.14 &&
        Math.abs(py - (brain._ledgeSafeY || 0)) < 0.12 &&
        (ux * (brain._ledgeSafeUx || 0) + uz * (brain._ledgeSafeUz || 0)) > 0.92;
      if (!canSkipLedgeProbe && (isLedgeDrop(G, px + ux * near, pz + uz * near, py, anchorY) ||
          isLedgeDrop(G, px + ux * look, pz + uz * look, py, anchorY))) {
        brain._ledgeSafeValid = false;
        const prefSign = brain.strafe === -1 ? -1 : 1;
        let found = false;
        for (let i = 0; i < 4; i++) {
          const c = i < 2 ? LEDGE_COS_0 : LEDGE_COS_1;
          const baseS = i < 2 ? LEDGE_SIN_0 : LEDGE_SIN_1;
          const s = (i & 1) === 0 ? baseS * prefSign : -baseS * prefSign;
          const tx = ux * c + uz * s;
          const tz = -ux * s + uz * c;
          if (!isLedgeDrop(G, px + tx * near, pz + tz * near, py, anchorY) &&
              !isLedgeDrop(G, px + tx * look, pz + tz * look, py, anchorY)) {
            move.set(tx * ml, 0, tz * ml);
            if ((i & 1) === 1 && !((brain._terrainStrafeFlipCd || 0) > 0) && (!brain._jitterState || brain._jitterState.dwellT >= 0.70)) {
              brain.strafe = -prefSign;
              brain.strafeT = 0.9;
              brain._terrainStrafeFlipCd = TERRAIN_COMBAT.strafeFlipCooldown;
            }
            found = true;
            break;
          }
        }
        if (!found) {
          const fallDeathY = Number.isFinite(G?.PLAYER?.fallDeathY)
            ? G.PLAYER.fallDeathY
            : (Number.isFinite(G?.level?.fallDeathY) ? G.level.fallDeathY : -1.45);
          const landDist = look + 1.1;
          const nxNear = px + ux * near;
          const nzNear = pz + uz * near;
          const nxLook = px + ux * look;
          const nzLook = pz + uz * look;
          const nxLand = px + ux * landDist;
          const nzLand = pz + uz * landDist;
          const gyNear = G.level.groundHeight(nxNear, nzNear, py + 0.5);
          const gyLook = G.level.groundHeight(nxLook, nzLook, py + 0.5);
          const gyLand = G.level.groundHeight(nxLand, nzLand, py + 0.5);
          const dryDrop = typeof brain._wet !== 'function' || (
            !brain._wet(nxNear, nzNear, py) &&
            !brain._wet(nxLook, nzLook, py) &&
            !brain._wet(nxLand, nzLand, py)
          );
          const awayFromWater = typeof brain._nearWater !== 'function' || !brain._nearWater(actor, 1.5);
          const safeDrop = dryDrop && awayFromWater &&
            Number.isFinite(gyNear) && gyNear > fallDeathY + 0.5 &&
            Number.isFinite(gyLook) && gyLook > fallDeathY + 0.5 &&
            Number.isFinite(gyLand) && gyLand > fallDeathY + 0.5;
          const emergencyLowHp = Number.isFinite(actor.hp) && actor.hp < (actor.hpMax || 100) * 0.45;
          const isPerchDropFamily = (isSplatlingT || weaponFamT === 'stringer' || weaponFamT === 'charger') && (!actor.weaponRunner?.charging || emergencyLowHp);
          const dropDistFrac = isSplatlingT ? 0.75 : 0.65;
          const dropHpFrac = isSplatlingT ? 0.75 : 0.60;
          if (safeDrop && isPerchDropFamily && (dist < effectiveRange * dropDistFrac || (Number.isFinite(actor.hp) && actor.hp < (actor.hpMax || 100) * dropHpFrac))) {
            brain._terrainHoldHighGround = false;
            brain._terrainLipClipT = 0;
            brain._terrainAnchorY = NaN;
            brain._terrainHoldReleaseCd = TERRAIN_COMBAT.lipReleaseCooldown;
            move.set(move.x * 0.35, 0, move.z * 0.35);
            return false;
          }
          if (!((brain._terrainStrafeFlipCd || 0) > 0) && (!brain._jitterState || brain._jitterState.dwellT >= 0.70)) {
            brain.strafe = -prefSign;
            brain.strafeT = 0.9;
            brain._terrainStrafeFlipCd = TERRAIN_COMBAT.strafeFlipCooldown;
          }
          move.set(0, 0, 0);
        }
      } else if (!canSkipLedgeProbe) {
        brain._ledgeSafeValid = true;
        brain._ledgeSafeAnchorY = anchorY;
        brain._ledgeSafeLook = look;
        brain._ledgeSafeX = px;
        brain._ledgeSafeY = py;
        brain._ledgeSafeZ = pz;
        brain._ledgeSafeUx = ux;
        brain._ledgeSafeUz = uz;
      }
    }
    return true;
  }

  // Not holding high ground: clear latch.
  brain._terrainHoldHighGround = false;
  brain._terrainLipClipT = 0;
  brain._terrainAnchorY = NaN;
  brain._ledgeSafeValid = false;

  // 2. Low-ground disadvantage: laterally bias combat steering toward nearby cover.
  const hpMax = Number.isFinite(actor.hpMax) && actor.hpMax > 0 ? actor.hpMax : 100;
  const hpFrac = Number.isFinite(actor.hp) ? actor.hp / hpMax : 1;
  if (weaponFamT !== 'brush' && visible && dy <= TERRAIN_COMBAT.lowGroundMaxDy && (dist > effectiveRange * 0.65 || hpFrac < 0.65)) {
    const threatPos = isFinitePos(snap?.lastSeenPos) ? snap.lastSeenPos : targetPos;
    const dx = threatPos.x - px;
    const dz = threatPos.z - pz;
    const horiz = Math.hypot(dx, dz) || 1;
    const perpX = -dz / horiz;
    const perpZ = dx / horiz;

    const now = Number.isFinite(brain.t) ? brain.t : (Number.isFinite(G?.time) ? G.time : 0);
    const lastProbe = Number.isFinite(brain._terrainLowProbeT) ? brain._terrainLowProbeT : -9;
    if (now - lastProbe >= TERRAIN_COMBAT.lowGroundProbeInterval || now < lastProbe) {
      brain._terrainLowProbeT = now;
      let bestSide = 0;
      let bestScore = 0;
      const canGround = typeof G?.level?.groundHeight === 'function';
      const canLos = typeof G?.physics?.los === 'function';
      if (canLos) {
        for (let si = 0; si < 2; si++) {
          const side = si === 0 ? 1 : -1;
          for (let ri = 0; ri < 2; ri++) {
            const probeR = ri === 0 ? 2.5 : 4.0;
            const cx = px + perpX * side * probeR;
            const cz = pz + perpZ * side * probeR;
            if (typeof brain._wet === 'function' && (brain._wet(cx, cz, py) || brain._wet(px + perpX * side * 1.1, pz + perpZ * side * 1.1, py))) continue;
            const gy = canGround ? G.level.groundHeight(cx, cz, py + 0.6) : py;
            if (!Number.isFinite(gy) || Math.abs(gy - py) > 1.2) continue;
            const hidden = !G.physics.los(
              _vA.set(cx, gy + 1.0, cz),
              _vB.set(threatPos.x, threatPos.y + 1.0, threatPos.z)
            );
            if (hidden) {
              const score = ri === 0 ? 2 : 1;
              if (score > bestScore) {
                bestScore = score;
                bestSide = side;
              }
              break;
            }
          }
        }
      }
      brain._terrainLowBiasSide = bestSide;
    }

    const biasSide = brain._terrainLowBiasSide || 0;
    if (biasSide !== 0) {
      const bx = move.x + perpX * biasSide * 0.85;
      const bz = move.z + perpZ * biasSide * 0.85;
      const bl = Math.hypot(bx, bz);
      if (bl > 0.01) {
        const scale = bl > 1 ? 1 / bl : 1;
        move.set(bx * scale, 0, bz * scale);
      }
    }
  } else {
    brain._terrainLowBiasSide = 0;
  }

  return false;
}

/**
 * 8-sector real-groundHeight tactical retreat cover selection.
 * Strictly evaluates endpoint and midpoint LOS against unextrapolated `snap.lastSeenPos`
 * (never live hidden `brain.target.pos`).
 *
 * @returns {boolean} true when a valid cover destination is written to `outPos`.
 */
/**
 * Zero-leak check for whether the bot is already safely hidden in own-ink cover
 * and undisturbed (so 1.0s repathing should preserve healing instead of leaving cover).
 * Strictly uses actor's own state and snap.lastSeenPos / snap.visible (never live hidden target.pos).
 */
export function isSafeRetreatCover(brain, G, actor, snap) {
  if (!brain || !actor?.pos || !snap) return false;
  if (actor.grounded === false || actor.groundTeam !== 1 || actor.ground?.grate) return false;
  if (Number.isFinite(actor.lastDamage) && actor.lastDamage < 0.45) return false;
  const threatPos = snap?.hasTarget === false ? null : (isFinitePos(snap?.lastSeenPos) ? snap.lastSeenPos : isFinitePos(snap?.pos) ? snap.pos : null);
  if (!threatPos) return true;
  if (snap?.visible === true) return false;
  const ax = actor.pos.x;
  const ay = actor.pos.y;
  const az = actor.pos.z;
  if (Math.hypot(threatPos.x - ax, threatPos.z - az) < 4.5) return false;
  if (typeof G?.physics?.los === 'function') {
    if (G.physics.los(_vA.set(ax, ay + 1.0, az), _vB.set(threatPos.x, threatPos.y + 1.0, threatPos.z))) {
      return false;
    }
  }
  return true;
}

/**
 * Ranks up to `maxCount` spatially distinct tactical retreat candidates in descending score order.
 * Strictly zero-leak (uses only snap.lastSeenPos / snap.pos) and strictly deterministic.
 *
 * @returns {number} number of valid candidates written into `outList[0..count-1]`.
 */
export function selectTacticalRetreatCandidates(brain, G, actor, snap, outList, maxCount = 4, includeForwardFallback = false) {
  if (!brain || !actor?.pos || typeof G?.level?.groundHeight !== 'function' || !Array.isArray(outList) || maxCount <= 0) return 0;
  const ax = actor.pos.x;
  const ay = actor.pos.y;
  const az = actor.pos.z;
  const threatPos = snap?.hasTarget === false ? null : (isFinitePos(snap?.lastSeenPos) ? snap.lastSeenPos : isFinitePos(snap?.pos) ? snap.pos : null);

  let baseAng = Number.isFinite(actor.yaw) ? actor.yaw : 0;
  let threatBaseDist = 0;
  let threatDx = 0;
  let threatDz = 1;
  if (threatPos) {
    threatDx = threatPos.x - ax;
    threatDz = threatPos.z - az;
    threatBaseDist = Math.hypot(threatDx, threatDz);
    if (threatBaseDist > 1e-4) {
      baseAng = Math.atan2(threatDz, threatDx);
    }
  }

  const canLos = !!(threatPos && typeof G?.physics?.los === 'function');
  const canPaint = typeof G?.paint?.regionStats === 'function';
  const angles = includeForwardFallback ? RETREAT_FALLBACK_ANGLES : RETREAT_ANGLES;
  const isLong = (actor?.weapon?.range || 12) >= 15;
  const radii = includeForwardFallback
    ? RETREAT_FALLBACK_RADII
    : (actor.groundTeam === 2
        ? (isLong ? RETREAT_RADII_ENEMY_INK_LONG : RETREAT_RADII_ENEMY_INK)
        : (isLong ? RETREAT_RADII_LONG : RETREAT_RADII));
  const ownWeight = actor.groundTeam !== 1 ? 12 : 8;
  const cap = Math.min(maxCount, outList.length);
  if (cap <= 0) return 0;
  let count = 0;

  for (let ai = 0; ai < angles.length; ai++) {
    const ang = baseAng + angles[ai];
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    for (let ri = 0; ri < radii.length; ri++) {
      const r = radii[ri];
      const cx = ax + ca * r;
      const cz = az + sa * r;
      if (typeof brain._wet === 'function' && brain._wet(cx, cz, ay)) continue;
      const gy = G.level.groundHeight(cx, cz, ay + 0.6);
      if (!Number.isFinite(gy) || gy < -100 || Math.abs(gy - ay) > TERRAIN_COMBAT.retreatMaxDy) continue;

      const mx = (ax + cx) * 0.5;
      const mz = (az + cz) * 0.5;
      if (typeof brain._wet === 'function') {
        if (brain._wet(mx, mz, ay)) continue;
        if (r >= 7.0 && (brain._wet(ax + ca * (r * 0.25), az + sa * (r * 0.25), ay) || brain._wet(ax + ca * (r * 0.75), az + sa * (r * 0.75), ay))) continue;
      }
      const my = G.level.groundHeight(mx, mz, (ay > gy ? ay : gy) + 0.6);
      if (!Number.isFinite(my) || my < -100 || Math.abs(my - ay) > TERRAIN_COMBAT.retreatMaxDy) continue;

      let own = 0;
      let enemy = 0;
      if (canPaint) {
        const st = G.paint.regionStats(cx, gy, cz, 1.4, actor.team, _paintStats);
        if (st && st.n > 0) {
          if (Number.isFinite(st.own)) own = st.own;
          if (Number.isFinite(st.enemy)) enemy = st.enemy;
        }
      }

      const away = threatPos ? Math.hypot(cx - threatPos.x, cz - threatPos.z) - threatBaseDist : 0;
      const baseScore =
        own * ownWeight -
        enemy * 12 +
        clamp(away, -2, 10) * 1.0 +
        (gy - ay > 0.4 ? 2.0 : 0) -
        r * 0.08;
      const floorScore = count > 0 && count >= cap ? outList[count - 1].score : -Infinity;
      // Exact branch-and-bound pruning against the worst retained top-K score.
      if (canLos && baseScore + 10.5 <= floorScore) continue;
      const endHidden = canLos
        ? (!G.physics.los(
            _vA.set(cx, gy + 1.0, cz),
            _vB.set(threatPos.x, threatPos.y + 1.0, threatPos.z)
          ) ? 1 : 0)
        : 0;
      const midHidden = (canLos && baseScore + endHidden * 7 + 3.5 > floorScore)
        ? (!G.physics.los(
            _vA.set(mx, my + 1.0, mz),
            _vB.set(threatPos.x, threatPos.y + 1.0, threatPos.z)
          ) ? 1 : 0)
        : 0;

      const score = baseScore + endHidden * 7 + midHidden * 3.5;
      if (count >= cap && score <= floorScore) continue;

      // Keep top-K spatially distinct (>= 2.0m apart) so fallback tries genuine alternatives.
      let nearIdx = -1;
      for (let k = 0; k < count; k++) {
        const dxk = outList[k].x - cx;
        const dzk = outList[k].z - cz;
        if (dxk * dxk + dzk * dzk < 4.0) {
          nearIdx = k;
          break;
        }
      }
      if (nearIdx >= 0) {
        if (score <= outList[nearIdx].score) continue;
        outList[nearIdx].x = cx;
        outList[nearIdx].y = gy;
        outList[nearIdx].z = cz;
        outList[nearIdx].score = score;
        // Bubble up to maintain descending order.
        let j = nearIdx;
        while (j > 0 && outList[j].score > outList[j - 1].score) {
          const tmp = outList[j - 1];
          outList[j - 1] = outList[j];
          outList[j] = tmp;
          j--;
        }
        continue;
      }

      const ins = count < cap ? count++ : cap - 1;
      outList[ins].x = cx;
      outList[ins].y = gy;
      outList[ins].z = cz;
      outList[ins].score = score;
      let j = ins;
      while (j > 0 && outList[j].score > outList[j - 1].score) {
        const tmp = outList[j - 1];
        outList[j - 1] = outList[j];
        outList[j] = tmp;
        j--;
      }
    }
  }
  return count;
}

const _singleCandidate = [{ x: 0, y: 0, z: 0, score: -Infinity }];

export function selectTacticalRetreatGoal(brain, G, actor, snap, outPos) {
  const count = selectTacticalRetreatCandidates(brain, G, actor, snap, _singleCandidate, 1, false);
  if (count > 0) {
    if (outPos) {
      outPos.x = _singleCandidate[0].x;
      outPos.y = _singleCandidate[0].y;
      outPos.z = _singleCandidate[0].z;
    }
    return true;
  }
  return false;
}

/**
 * Event-driven 2-height wall-clearance slide, strafe flip, corner outward bisector,
 * and low climbable lip jump (0.30-0.85m). Hard-bypassed on Tower decks and during free motion.
 *
 * @returns {boolean} true when steering or jump was adjusted.
 */
export function clampCombatMoveClearance(brain, G, actor, move, it, stepDist, dt, isTowerRider) {
  if (isTowerRider === true || !brain || !actor?.pos || !move || !actor.grounded) return false;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if ((brain._wallHoldT || 0) > 0) brain._wallHoldT = Math.max(0, brain._wallHoldT - safeDt);
  if ((brain._wallMissCd || 0) > 0) brain._wallMissCd = Math.max(0, brain._wallMissCd - safeDt);
  const flipNotDecayedThisTick = !Number.isFinite(brain._coverTick) || brain._terrainFlipDecayTick !== (brain._coverTick | 0);
  if (flipNotDecayedThisTick && (brain._terrainStrafeFlipCd || 0) > 0) {
    if (Number.isFinite(brain._coverTick)) brain._terrainFlipDecayTick = brain._coverTick | 0;
    brain._terrainStrafeFlipCd = Math.max(0, brain._terrainStrafeFlipCd - safeDt);
  }

  const mlSq = move.x * move.x + move.z * move.z;
  if (mlSq < 0.01) return false;

  // Event-driven CPU gate: 0 raycasts during normal unobstructed movement.
  const isSlowCombatMove = Boolean(it?.fire || actor.groundTeam === 2 || actor.weaponRunner?.charging || actor.weaponRunner?.streaming);
  const dtScale = safeDt > 0 ? safeDt * 60 : 1;
  const stallThresh = (isSlowCombatMove ? 0.008 : TERRAIN_COMBAT.wallStallStep) * dtScale;
  const stalled = Number.isFinite(stepDist) && stepDist < stallThresh;
  if (!stalled && !((brain._wallHoldT || 0) > 0)) return false;
  if (typeof G?.physics?.raycast !== 'function') return false;

  const ml = Math.sqrt(mlSq);
  const ux = move.x / ml;
  const uz = move.z / ml;
  const px = actor.pos.x;
  const py = actor.pos.y;
  const pz = actor.pos.z;
  if ((brain._wallMissCd || 0) > 0 && !((brain._wallHoldT || 0) > 0)) {
    const dirDot = ux * (brain._wallMissUx || 0) + uz * (brain._wallMissUz || 0);
    if (dirDot > 0.75 && Math.abs(px - (brain._wallMissX || 0)) < 0.25 && Math.abs(pz - (brain._wallMissZ || 0)) < 0.25) return false;
  }
  const reach = TERRAIN_COMBAT.wallClearReach;

  const knee = G.physics.raycast(
    _vA.set(px, py + TERRAIN_COMBAT.wallKneeLift, pz),
    _vDir.set(ux, 0, uz),
    reach,
    _hitKnee
  );
  const kneeWall = !!(knee && knee.hit && Math.abs(knee.normal.y) < TERRAIN_COMBAT.wallNormalYMax);

  const chest = G.physics.raycast(
    _vA.set(px, py + TERRAIN_COMBAT.wallChestLift, pz),
    _vDir.set(ux, 0, uz),
    reach,
    _hitChest
  );
  const chestWall = !!(chest && chest.hit && Math.abs(chest.normal.y) < TERRAIN_COMBAT.wallNormalYMax);

  // 1. Low climbable lip (0.18-0.85m): knee blocked, chest clear -> emit safe jump (or fall through to slide).
  if (kneeWall && !chestWall) {
    const aheadGy = typeof G?.level?.groundHeight === 'function'
      ? G.level.groundHeight(px + ux * 0.9, pz + uz * 0.9, py + 1.25)
      : py;
    const safeAhead = Number.isFinite(aheadGy) && aheadGy >= py - TERRAIN_COMBAT.ledgeDropTolerance;
    const safeWater = typeof brain._nearWater !== 'function' || !brain._nearWater(actor, 1.2);
    if (it && safeAhead && safeWater && (brain.jumpCd || 0) <= 0 && !actor.weaponRunner?.charging && brain.mode !== 'paint') {
      it.squid = false;
      it.jump = true;
      brain.jumpCd = 0.65;
      brain._wallHoldT = TERRAIN_COMBAT.wallHoldSeconds;
      return true;
    }
    // If jump is merely on cooldown on a safe lip, don't slide sideways off the approach;
    // only fall through to tangent slide when jumping ahead is unsafe (gap/water).
    if (safeAhead && safeWater) return false;
  }

  // 2. Full vertical wall: project onto wall tangent, flip combat strafe, escape corners.
  if (chestWall || kneeWall) {
    const srcNormal = chestWall ? chest.normal : knee.normal;
    const nLen = Math.hypot(srcNormal.x, srcNormal.z) || 1;
    const nx = srcNormal.x / nLen;
    const nz = srcNormal.z / nLen;

    if (brain.mode === 'fight' && !((brain._terrainStrafeFlipCd || 0) > 0) && (!brain._jitterState || brain._jitterState.dwellT >= 0.70)) {
      brain.strafe = brain.strafe === -1 ? 1 : -1;
      brain.strafeT = 0.9;
      brain._terrainStrafeFlipCd = TERRAIN_COMBAT.strafeFlipCooldown;
    }

    const canWet = typeof brain._wet === 'function';
    const isSlideDirDry = (dx, dz) => !canWet || (!brain._wet(px + dx * 0.65, pz + dz * 0.65, py) && !brain._wet(px + dx * 1.35, pz + dz * 1.35, py));
    const applySafeSlide = (dx, dz, altX, altZ) => {
      if (isSlideDirDry(dx, dz)) {
        move.set(dx * ml, 0, dz * ml);
      } else if (altX !== undefined && isSlideDirDry(altX, altZ)) {
        move.set(altX * ml, 0, altZ * ml);
      } else if (isSlideDirDry(nx, nz)) {
        move.set(nx * ml, 0, nz * ml);
      } else {
        move.set(0, 0, 0);
      }
    };

    const dot = ux * nx + uz * nz;
    if (dot < 0) {
      let tx = ux - dot * nx;
      let tz = uz - dot * nz;
      const tl = Math.hypot(tx, tz);
      if (tl > 0.12) {
        tx /= tl;
        tz /= tl;
        // Corner detection: check if the tangent itself is blocked by a second wall.
        const corner = G.physics.raycast(
          _vA.set(px, py + TERRAIN_COMBAT.wallChestLift, pz),
          _vDir.set(tx, 0, tz),
          reach,
          _hitCorner
        );
        if (corner && corner.hit && Math.abs(corner.normal.y) < TERRAIN_COMBAT.wallNormalYMax) {
          const cLen = Math.hypot(corner.normal.x, corner.normal.z) || 1;
          const bx = nx + corner.normal.x / cLen;
          const bz = nz + corner.normal.z / cLen;
          const bl = Math.hypot(bx, bz);
          if (bl > 0.05) applySafeSlide(bx / bl, bz / bl, nx, nz);
          else applySafeSlide(nx, nz);
        } else {
          applySafeSlide(tx, tz, -tx, -tz);
        }
      } else {
        // Head-on wall impact: try perpendicular tangents, then corner bisector / outward normal.
        const pref = brain.strafe === -1 ? -1 : 1;
        const p1x = -nz * pref;
        const p1z = nx * pref;
        const c1 = G.physics.raycast(
          _vA.set(px, py + TERRAIN_COMBAT.wallChestLift, pz),
          _vDir.set(p1x, 0, p1z),
          reach,
          _hitCorner
        );
        const p1Blocked = Boolean(c1 && c1.hit && Math.abs(c1.normal.y) < TERRAIN_COMBAT.wallNormalYMax);
        if (!p1Blocked && isSlideDirDry(p1x, p1z)) {
          move.set(p1x * ml, 0, p1z * ml);
        } else {
          const p2x = -p1x;
          const p2z = -p1z;
          const c2 = G.physics.raycast(
            _vA.set(px, py + TERRAIN_COMBAT.wallChestLift, pz),
            _vDir.set(p2x, 0, p2z),
            reach,
            _hitCorner
          );
          const p2Blocked = Boolean(c2 && c2.hit && Math.abs(c2.normal.y) < TERRAIN_COMBAT.wallNormalYMax);
          if (!p2Blocked && isSlideDirDry(p2x, p2z)) {
            move.set(p2x * ml, 0, p2z * ml);
          } else {
            // Both tangents blocked or wet: push cleanly outward along wall normal if dry.
            applySafeSlide(nx, nz);
          }
        }
      }
    }
    brain._wallHoldT = TERRAIN_COMBAT.wallHoldSeconds;
    brain._wallMissCd = 0;
    return true;
  }

  brain._wallMissCd = 0.12;
  brain._wallMissUx = ux;
  brain._wallMissUz = uz;
  brain._wallMissX = px;
  brain._wallMissZ = pz;
  return false;
}
