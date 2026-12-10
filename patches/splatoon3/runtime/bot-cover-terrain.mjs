// Track B (Role 4): Purely geometric terrain-combat tactical layer.
// Handles high-ground posture & ledge-drop clamping, low-ground LOS evasion,
// real-groundHeight 8-sector cover retreat, and event-driven 2-height wall
// clearance / low-lip jump. Zero stage coordinate hardcoding, zero rule
// hardcoding, zero per-tick heap allocations, and strictly zero reads of live
// hidden brain.target.pos (always consumes Role 1's perception snapshot).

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
const _bodyPos = makeVec3();
const _topScores = [-Infinity, -Infinity, -Infinity];
const _topX = [0, 0, 0];
const _topY = [0, 0, 0];
const _topZ = [0, 0, 0];
const BODY_RADIUS = 0.35;
const BODY_LIFT = 0.32;
const BODY_HEIGHT = 1.5;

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
const RETREAT_RADII = Object.freeze([3.2, 6.4]);

export const TERRAIN_COMBAT = Object.freeze({
  highGroundMinDy: 0.85,
  highGroundMinRange: 11.0,
  highGroundMaxRangeMult: 1.05,
  ledgeDropTolerance: 0.55,
  ledgeNearProbe: 0.36,
  ledgeBaseLook: 0.42,
  ledgeVelLook: 0.16,
  lipStrafeDelay: 0.60,
  lipReleaseDelay: 0.85,
  lipAnchorReleaseDelay: 1.50,
  lipReleaseCooldown: 1.2,
  lipAnchorRangeCap: 17.0,
  lowGroundMaxDy: -0.85,
  lowGroundProbeInterval: 0.25,
  retreatMaxDy: 0.55,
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

export function isHighGroundMoveDrop(G, actor, anchorY, mx, mz) {
  if (!G || !isFinitePos(actor?.pos) || actor.grounded === false || !Number.isFinite(anchorY) || typeof G?.level?.groundHeight !== 'function') {
    return false;
  }
  const ml = Math.hypot(mx, mz);
  if (!Number.isFinite(ml) || ml <= 0.05) return false;
  const ux = mx / ml;
  const uz = mz / ml;
  const px = actor.pos.x;
  const py = actor.pos.y;
  const pz = actor.pos.z;
  const rawSpeed = actor.vel ? Math.hypot(actor.vel.x, actor.vel.z) : 0;
  const speed = Number.isFinite(rawSpeed) ? rawSpeed : 0;
  const look = TERRAIN_COMBAT.ledgeBaseLook + speed * TERRAIN_COMBAT.ledgeVelLook;
  const near = TERRAIN_COMBAT.ledgeNearProbe;
  return isLedgeDrop(G, px + ux * near, pz + uz * near, py, anchorY) ||
    isLedgeDrop(G, px + ux * look, pz + uz * look, py, anchorY);
}

function isDirWet(brain, px, py, pz, dx, dz, dist = 0.9) {
  return typeof brain._wet === 'function' && brain._wet(px + dx * dist, pz + dz * dist, py);
}

function isSlideDirSafe(brain, G, px, py, pz, dx, dz) {
  if (typeof brain._wet === 'function') {
    if (
      brain._wet(px + dx * 0.45, pz + dz * 0.45, py) ||
      brain._wet(px + dx * 0.9, pz + dz * 0.9, py) ||
      brain._wet(px + dx * 1.4, pz + dz * 1.4, py)
    ) {
      return false;
    }
  }
  if (brain._terrainHoldHighGround && Number.isFinite(brain._terrainAnchorY) && typeof G?.level?.groundHeight === 'function') {
    const anchorY = brain._terrainAnchorY;
    if (
      isLedgeDrop(G, px + dx * 0.45, pz + dz * 0.45, py, anchorY) ||
      isLedgeDrop(G, px + dx * 0.9, pz + dz * 0.9, py, anchorY)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Evaluates high-ground hold / ledge-drop clamp and low-ground lateral LOS evasion.
 * Strictly reads threat coordinates from Role 1's `snap` (never live `brain.target.pos`).
 *
 * @returns {boolean} true while high-ground hold posture is active.
 */
function decayStrafeFlipCd(brain, safeDt) {
  if (!brain || !(safeDt > 0)) return;
  if (Number.isFinite(brain._coverTick)) {
    const tick = brain._coverTick | 0;
    if (brain._terrainStrafeFlipTick === tick) return;
    brain._terrainStrafeFlipTick = tick;
  }
  if ((brain._terrainStrafeFlipCd || 0) > 0) {
    brain._terrainStrafeFlipCd = Math.max(0, brain._terrainStrafeFlipCd - safeDt);
  }
}

export function evaluateElevationPosture(brain, G, actor, snap, move, dist, effectiveRange, dt, isTowerRider = false, isRanked = false, rankedAction = null) {
  if (!brain) return false;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if ((brain._terrainHoldReleaseCd || 0) > 0 && safeDt > 0) {
    if (Number.isFinite(brain._coverTick)) {
      const tick = brain._coverTick | 0;
      if (brain._terrainHoldReleaseTick !== tick) {
        brain._terrainHoldReleaseCd = Math.max(0, brain._terrainHoldReleaseCd - safeDt);
        brain._terrainHoldReleaseTick = tick;
      }
    } else {
      brain._terrainHoldReleaseCd = Math.max(0, brain._terrainHoldReleaseCd - safeDt);
    }
  }
  decayStrafeFlipCd(brain, safeDt);
  brain._terrainLedgeClamped = false;
  if (!isFinitePos(actor?.pos) || !move) return false;
  if (isTowerRider === true || actor.alive === false || snap?.hasTarget === false) {
    brain._terrainHoldHighGround = false;
    brain._terrainLipClipT = 0;
    brain._terrainAnchorY = NaN;
    brain._terrainLowBiasSide = 0;
    brain._terrainLowProbeT = -9;
    return false;
  }
  const hasValidLastSeen = snap?._hasSeenPos !== false && isFinitePos(snap?.lastSeenPos);
  const targetPos = isFinitePos(snap?.pos) ? snap.pos : (hasValidLastSeen ? snap.lastSeenPos : null);
  if (!targetPos || !Number.isFinite(dist) || !Number.isFinite(effectiveRange)) {
    brain._terrainHoldHighGround = false;
    brain._terrainLipClipT = 0;
    brain._terrainAnchorY = NaN;
    brain._terrainLowBiasSide = 0;
    brain._terrainLowProbeT = -9;
    return false;
  }

  const px = actor.pos.x;
  const py = actor.pos.y;
  const pz = actor.pos.z;
  const dy = py - targetPos.y;
  const visible = snap?.visible === true;

  // 1. High-ground hold (physics reach gate: effectiveRange >= 11.0 in Turf/defense;
  // in Ranked active objective actions, reserve high-ground clamping for long-range anchors >= 15.0m)
  const isRankedObjPush = Boolean(isRanked && (
    rankedAction === 'paint' || rankedAction === 'ride' || rankedAction === 'carry' || rankedAction === 'collect' || rankedAction === 'barrier' || rankedAction === 'throw'
  ));
  const minHoldRange = isRankedObjPush ? 15.0 : TERRAIN_COMBAT.highGroundMinRange;
  const canHoldHighGround =
    visible &&
    !((brain._terrainHoldReleaseCd || 0) > 0) &&
    dy >= TERRAIN_COMBAT.highGroundMinDy &&
    effectiveRange >= minHoldRange &&
    dist <= effectiveRange * TERRAIN_COMBAT.highGroundMaxRangeMult;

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
    const coverState = brain._coverState?.state;
    const isCoverPeekOrHide = coverState === 'PEEK_OUT' || coverState === 'HIDE';
    if (snap.muzzleClear === false && !isCoverPeekOrHide) {
      brain._terrainLipClipT = (brain._terrainLipClipT || 0) + safeDt;
      if (brain._terrainLipClipT <= TERRAIN_COMBAT.lipStrafeDelay) {
        // Gentle forward micro-step toward lip; clamped by drop guard below.
        move.set(nx * 0.45, 0, nz * 0.45);
      } else if (brain._terrainLipClipT <= TERRAIN_COMBAT.lipReleaseDelay) {
        // Strafe laterally along the ledge tangent to widen the downward sightline.
        const side = brain.strafe === -1 ? -1 : 1;
        move.set(-nz * side * 0.75, 0, nx * side * 0.75);
      } else if (
        effectiveRange < TERRAIN_COMBAT.lipAnchorRangeCap ||
        brain._terrainLipClipT > TERRAIN_COMBAT.lipAnchorReleaseDelay
      ) {
        // Still clipped past 0.85s (non-anchor) or 1.50s (anchor): release high-ground hold to reposition.
        brain._terrainHoldHighGround = false;
        brain._terrainLipClipT = 0;
        brain._terrainAnchorY = NaN;
        brain._terrainHoldReleaseCd = TERRAIN_COMBAT.lipReleaseCooldown;
        return false;
      } else {
        const side = brain.strafe === -1 ? -1 : 1;
        move.set(-nz * side * 0.65, 0, nx * side * 0.65);
      }
    } else if (!isCoverPeekOrHide) {
      brain._terrainLipClipT = 0;
    }

    // Velocity-scaled, anchorY-locked ledge-drop clamp: never step off the perch.
    const ml = Math.hypot(move.x, move.z);
    if (Number.isFinite(ml) && ml > 0.05 && actor.grounded !== false && typeof G?.level?.groundHeight === 'function') {
      const ux = move.x / ml;
      const uz = move.z / ml;
      const rawSpeed = actor.vel ? Math.hypot(actor.vel.x, actor.vel.z) : 0;
      const speed = Number.isFinite(rawSpeed) ? rawSpeed : 0;
      const look = TERRAIN_COMBAT.ledgeBaseLook + speed * TERRAIN_COMBAT.ledgeVelLook;
      const near = TERRAIN_COMBAT.ledgeNearProbe;
      const anchorY = brain._terrainAnchorY;

      if (isLedgeDrop(G, px + ux * near, pz + uz * near, py, anchorY) ||
          isLedgeDrop(G, px + ux * look, pz + uz * look, py, anchorY)) {
        brain._terrainLedgeClamped = true;
        const prefSign = brain.strafe === -1 ? -1 : 1;
        let found = false;
        for (let i = 0; i < 4; i++) {
          const c = i < 2 ? LEDGE_COS_0 : LEDGE_COS_1;
          const baseS = i < 2 ? LEDGE_SIN_0 : LEDGE_SIN_1;
          const s = (i & 1) === 0 ? baseS * prefSign : -baseS * prefSign;
          const tx = ux * c + uz * s;
          const tz = -ux * s + uz * c;
          if (!isLedgeDrop(G, px + tx * near, pz + tz * near, py, anchorY) &&
              !isLedgeDrop(G, px + tx * look, pz + tz * look, py, anchorY) &&
              !isDirWet(brain, px, py, pz, tx, tz, near) &&
              !isDirWet(brain, px, py, pz, tx, tz, look)) {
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
          // Try inward / backward safe escape directions on narrow perches before freezing.
          const INV_SQRT2 = 0.70710678;
          let escaped = false;
          for (let ei = 0; ei < 3; ei++) {
            let ex, ez;
            if (ei === 0) {
              ex = -ux;
              ez = -uz;
            } else {
              const sgn = ei === 1 ? prefSign : -prefSign;
              ex = (-ux + uz * sgn) * INV_SQRT2;
              ez = (-uz - ux * sgn) * INV_SQRT2;
            }
            if (!isLedgeDrop(G, px + ex * near, pz + ez * near, py, anchorY) &&
                !isLedgeDrop(G, px + ex * look, pz + ez * look, py, anchorY) &&
                !isDirWet(brain, px, py, pz, ex, ez, 0.9)) {
              move.set(ex * ml * 0.65, 0, ez * ml * 0.65);
              escaped = true;
              break;
            }
          }
          if (!escaped) {
            if (!((brain._terrainStrafeFlipCd || 0) > 0) && (!brain._jitterState || brain._jitterState.dwellT >= 0.70)) {
              brain.strafe = -prefSign;
              brain.strafeT = 0.9;
              brain._terrainStrafeFlipCd = TERRAIN_COMBAT.strafeFlipCooldown;
            }
            move.set(0, 0, 0);
          }
        }
      }
    }
    brain._terrainLowBiasSide = 0;
    brain._terrainLowProbeT = -9;
    return true;
  }

  // Not holding high ground: clear latch.
  brain._terrainHoldHighGround = false;
  brain._terrainLedgeClamped = false;
  brain._terrainLipClipT = 0;
  brain._terrainAnchorY = NaN;

  // 2. Low-ground disadvantage: laterally bias combat steering toward nearby cover.
  const hpMax = Number.isFinite(actor.hpMax) && actor.hpMax > 0 ? actor.hpMax : 100;
  const hpFrac = Number.isFinite(actor.hp) ? actor.hp / hpMax : 1;
  const coverStateLow = brain._coverState?.state;
  const isCoverPeekOrHideLow = coverStateLow === 'PEEK_OUT' || coverStateLow === 'HIDE';
  if (!isCoverPeekOrHideLow && visible && dy <= TERRAIN_COMBAT.lowGroundMaxDy && (dist > effectiveRange * 0.65 || hpFrac < 0.65)) {
    const threatPos = hasValidLastSeen ? snap.lastSeenPos : targetPos;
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
            if (typeof brain._wet === 'function' && (
              brain._wet(cx, cz, py) ||
              brain._wet(px + perpX * side * (probeR * 0.5), pz + perpZ * side * (probeR * 0.5), py)
            )) continue;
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
      if (Number.isFinite(bl) && bl > 0.01 && !isDirWet(brain, px, py, pz, bx / bl, bz / bl, 0.45) && !isDirWet(brain, px, py, pz, bx / bl, bz / bl, 0.9)) {
        const scale = bl > 1 ? 1 / bl : 1;
        move.set(bx * scale, 0, bz * scale);
      }
    }
  } else {
    brain._terrainLowBiasSide = 0;
    brain._terrainLowProbeT = -9;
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
export function selectTacticalRetreatGoal(brain, G, actor, snap, outPos) {
  if (!brain || !isFinitePos(actor?.pos) || typeof G?.level?.groundHeight !== 'function') return false;
  const ax = actor.pos.x;
  const ay = actor.pos.y;
  const az = actor.pos.z;
  const hasValidLastSeen = snap?._hasSeenPos !== false && isFinitePos(snap?.lastSeenPos);
  const threatPos = snap?.hasTarget === false ? null : (hasValidLastSeen ? snap.lastSeenPos : isFinitePos(snap?.pos) ? snap.pos : null);

  const yaw = Number.isFinite(actor.yaw) ? actor.yaw : 0;
  let threatDx = Math.sin(yaw);
  let threatDz = Math.cos(yaw);
  let baseAng = Math.atan2(threatDz, threatDx);
  let threatBaseDist = 0;
  if (threatPos) {
    const dx = threatPos.x - ax;
    const dz = threatPos.z - az;
    const d = Math.hypot(dx, dz);
    if (d > 1e-4) {
      threatDx = dx;
      threatDz = dz;
      threatBaseDist = d;
      baseAng = Math.atan2(threatDz, threatDx);
    }
  }

  const canLos = !!(threatPos && typeof G?.physics?.los === 'function');
  const canPaint = typeof G?.paint?.regionStats === 'function';
  _topScores[0] = -Infinity;
  _topScores[1] = -Infinity;
  _topScores[2] = -Infinity;

  for (let ai = 0; ai < RETREAT_ANGLES.length; ai++) {
    const ang = baseAng + RETREAT_ANGLES[ai];
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    for (let ri = 0; ri < RETREAT_RADII.length; ri++) {
      const r = RETREAT_RADII[ri];
      const cx = ax + ca * r;
      const cz = az + sa * r;
      const canWet = typeof brain._wet === 'function';
      if (canWet && brain._wet(cx, cz, ay)) continue;
      const gy = G.level.groundHeight(cx, cz, ay + 0.6);
      if (!Number.isFinite(gy) || gy < -100 || Math.abs(gy - ay) > TERRAIN_COMBAT.retreatMaxDy) continue;
      // Pre-filter 8-direction 1.0m water margin so water-edge spots never crowd out safe inland candidates in Top-3
      if (canWet && (
        brain._wet(cx + 1.0, cz, gy) ||
        brain._wet(cx - 1.0, cz, gy) ||
        brain._wet(cx, cz + 1.0, gy) ||
        brain._wet(cx, cz - 1.0, gy) ||
        brain._wet(cx + 0.71, cz + 0.71, gy) ||
        brain._wet(cx + 0.71, cz - 0.71, gy) ||
        brain._wet(cx - 0.71, cz + 0.71, gy) ||
        brain._wet(cx - 0.71, cz - 0.71, gy)
      )) continue;

      const mx = (ax + cx) * 0.5;
      const mz = (az + cz) * 0.5;
      if (canWet && brain._wet(mx, mz, ay)) continue;
      const my = G.level.groundHeight(mx, mz, (ay > gy ? ay : gy) + 0.6);
      if (!Number.isFinite(my) || my < -100 || Math.abs(my - ay) > 1.2) continue;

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
      const endHidden = canLos
        ? (!G.physics.los(
            _vA.set(cx, gy + 1.0, cz),
            _vB.set(threatPos.x, threatPos.y + 1.0, threatPos.z)
          ) ? 1 : 0)
        : 0;
      const midHidden = canLos
        ? (!G.physics.los(
            _vA.set(mx, my + 1.0, mz),
            _vB.set(threatPos.x, threatPos.y + 1.0, threatPos.z)
          ) ? 1 : 0)
        : 0;

      const score =
        endHidden * 7 +
        midHidden * 3.5 +
        own * 8 -
        enemy * 12 +
        clamp(away, -2, 8) * 0.5 +
        (gy - ay > 0.4 ? 2.0 : 0) -
        r * 0.55;

      if (score > _topScores[0]) {
        _topScores[2] = _topScores[1]; _topX[2] = _topX[1]; _topY[2] = _topY[1]; _topZ[2] = _topZ[1];
        _topScores[1] = _topScores[0]; _topX[1] = _topX[0]; _topY[1] = _topY[0]; _topZ[1] = _topZ[0];
        _topScores[0] = score; _topX[0] = cx; _topY[0] = gy; _topZ[0] = cz;
      } else if (score > _topScores[1]) {
        _topScores[2] = _topScores[1]; _topX[2] = _topX[1]; _topY[2] = _topY[1]; _topZ[2] = _topZ[1];
        _topScores[1] = score; _topX[1] = cx; _topY[1] = gy; _topZ[1] = cz;
      } else if (score > _topScores[2]) {
        _topScores[2] = score; _topX[2] = cx; _topY[2] = gy; _topZ[2] = cz;
      }
    }
  }

  // Lazy Top-3 Validation: verify bodyFits capsule and NavGraph reachability.
  const canFit = typeof G?.physics?.bodyFits === 'function';
  const canNav = typeof G?.nav?.nearest === 'function';
  const canPath = canNav && typeof G?.nav?.path === 'function';
  const startId = canPath ? G.nav.nearest(actor.pos, 1.2) : -1;
  let found = false;
  let bestX = 0;
  let bestY = 0;
  let bestZ = 0;

  for (let ti = 0; ti < 3; ti++) {
    if (!Number.isFinite(_topScores[ti])) break;
    const cx = _topX[ti];
    const cy = _topY[ti];
    const cz = _topZ[ti];
    if (canFit) {
      _bodyPos.set(cx, cy + 0.01, cz);
      if (!G.physics.bodyFits(_bodyPos, BODY_RADIUS, BODY_LIFT, BODY_HEIGHT, false, 0.01)) {
        continue;
      }
    }
    if (canNav) {
      const nid = G.nav.nearest(_vA.set(cx, cy, cz), 0.5);
      if (nid < 0) continue;
      const nn = G.nav.nodes?.[nid];
      if (nn && (Math.hypot(nn.x - cx, nn.z - cz) > 2.2 || Math.abs(nn.y - cy) > 0.8)) continue;
      if (canPath && startId >= 0 && !G.nav.path(startId, nid, actor.team)) continue;
    }
    bestX = cx;
    bestY = cy;
    bestZ = cz;
    found = true;
    break;
  }

  // Always record a dry local lateral tangent escape fallback for when A* returns null.
  const escapeSign = brain.strafe === -1 ? -1 : 1;
  const tLen = Math.hypot(threatDx, threatDz) || 1;
  const escX = (-threatDz / tLen) * escapeSign;
  const escZ = (threatDx / tLen) * escapeSign;
  if (!isDirWet(brain, ax, ay, az, escX, escZ, 1.2)) {
    brain._terrainRetreatEscapeX = escX;
    brain._terrainRetreatEscapeZ = escZ;
  } else if (!isDirWet(brain, ax, ay, az, -escX, -escZ, 1.2)) {
    brain._terrainRetreatEscapeX = -escX;
    brain._terrainRetreatEscapeZ = -escZ;
  } else if (!isDirWet(brain, ax, ay, az, -threatDx / tLen, -threatDz / tLen, 1.2)) {
    brain._terrainRetreatEscapeX = -threatDx / tLen;
    brain._terrainRetreatEscapeZ = -threatDz / tLen;
  } else {
    brain._terrainRetreatEscapeX = 0;
    brain._terrainRetreatEscapeZ = 0;
  }

  if (found) {
    if (outPos) {
      outPos.x = bestX;
      outPos.y = bestY;
      outPos.z = bestZ;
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
  if (!brain || !actor?.pos || !move) return false;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if ((brain._wallHoldT || 0) > 0 && safeDt > 0) brain._wallHoldT = Math.max(0, brain._wallHoldT - safeDt);
  decayStrafeFlipCd(brain, safeDt);
  if (isTowerRider === true || !actor.grounded || !isFinitePos(actor.pos)) return false;

  const mlSq = move.x * move.x + move.z * move.z;
  if (!Number.isFinite(mlSq) || mlSq < 0.01) return false;

  // Event-driven CPU gate: 0 raycasts during normal unobstructed movement.
  const stalled = Number.isFinite(stepDist) && stepDist < TERRAIN_COMBAT.wallStallStep;
  if (!stalled && !((brain._wallHoldT || 0) > 0)) {
    brain._lipStallCount = 0;
    return false;
  }
  if (typeof G?.physics?.raycast !== 'function') return false;

  const ml = Math.sqrt(mlSq);
  const ux = move.x / ml;
  const uz = move.z / ml;
  const px = actor.pos.x;
  const py = actor.pos.y;
  const pz = actor.pos.z;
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
    const hasGroundFn = typeof G?.level?.groundHeight === 'function';
    const aheadGy = hasGroundFn
      ? G.level.groundHeight(px + ux * 0.9, pz + uz * 0.9, py + 1.25)
      : py;
    const landGy = hasGroundFn
      ? G.level.groundHeight(px + ux * 1.5, pz + uz * 1.5, py + 1.25)
      : py;
    const farGy = hasGroundFn
      ? G.level.groundHeight(px + ux * 1.9, pz + uz * 1.9, py + 1.25)
      : py;
    const safeAhead =
      Number.isFinite(aheadGy) && aheadGy >= py - TERRAIN_COMBAT.ledgeDropTolerance && aheadGy <= py + 0.90 &&
      Number.isFinite(landGy) && landGy >= py - TERRAIN_COMBAT.ledgeDropTolerance && landGy <= py + 0.90 &&
      Number.isFinite(farGy) && farGy >= py - TERRAIN_COMBAT.ledgeDropTolerance;
    const checkY = Number.isFinite(landGy) ? landGy : py;
    const safeWater =
      (typeof brain._nearWater !== 'function' || !brain._nearWater(actor, 1.2)) &&
      !isDirWet(brain, px, checkY, pz, ux, uz, 1.5) &&
      !isDirWet(brain, px, checkY, pz, ux, uz, 1.9) &&
      !isDirWet(brain, px, checkY, pz, ux, uz, 2.4);
    if (it && safeAhead && safeWater && (brain.jumpCd || 0) <= 0 && (brain._lipStallCount || 0) < 2) {
      const wr = actor.weaponRunner;
      const keepChargeSquid = Boolean(
        it.squid && (
          wr?.catalogState?.stored ||
          wr?.s3Stored ||
          (it.fire && (wr?.charging || wr?.streaming))
        )
      );
      if (!keepChargeSquid) it.squid = false;
      it.jump = true;
      brain.jumpCd = 0.65;
      brain._wallHoldT = TERRAIN_COMBAT.wallHoldSeconds;
      brain._lipStallCount = (brain._lipStallCount || 0) + 1;
      return true;
    }
    // If jump is on cooldown on a safe lip, allow one cooldown cycle before falling through to wall slide.
    if (safeAhead && safeWater && (brain._lipStallCount || 0) < 2) return false;
  } else {
    brain._lipStallCount = 0;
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

    const dot = ux * nx + uz * nz;
    if (dot >= 0) return false;
    let tx = ux - dot * nx;
    let tz = uz - dot * nz;
    const tl = Math.hypot(tx, tz);
    if (tl > 0.12) {
      tx /= tl;
      tz /= tl;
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
        if (bl > 0.05 && isSlideDirSafe(brain, G, px, py, pz, bx / bl, bz / bl)) {
          move.set((bx / bl) * ml, 0, (bz / bl) * ml);
        } else if (isSlideDirSafe(brain, G, px, py, pz, nx, nz)) {
          move.set(nx * ml, 0, nz * ml);
        } else {
          move.set(0, 0, 0);
        }
      } else if (isSlideDirSafe(brain, G, px, py, pz, tx, tz)) {
        move.set(tx * ml, 0, tz * ml);
      } else {
        const oppCorner = G.physics.raycast(
          _vA.set(px, py + TERRAIN_COMBAT.wallChestLift, pz),
          _vDir.set(-tx, 0, -tz),
          reach,
          _hitCorner
        );
        const oppClear = !(oppCorner && oppCorner.hit && Math.abs(oppCorner.normal.y) < TERRAIN_COMBAT.wallNormalYMax);
        if (oppClear && isSlideDirSafe(brain, G, px, py, pz, -tx, -tz)) {
          move.set(-tx * ml, 0, -tz * ml);
        } else if (isSlideDirSafe(brain, G, px, py, pz, nx, nz)) {
          move.set(nx * ml, 0, nz * ml);
        } else {
          move.set(0, 0, 0);
        }
      }
    } else {
      const pref = brain.strafe === -1 ? -1 : 1;
      const p1x = -nz * pref;
      const p1z = nx * pref;
      const c1 = G.physics.raycast(
        _vA.set(px, py + TERRAIN_COMBAT.wallChestLift, pz),
        _vDir.set(p1x, 0, p1z),
        reach,
        _hitCorner
      );
      const p1Ok = !(c1 && c1.hit && Math.abs(c1.normal.y) < TERRAIN_COMBAT.wallNormalYMax) &&
        isSlideDirSafe(brain, G, px, py, pz, p1x, p1z);
      if (p1Ok) {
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
        const p2Ok = !(c2 && c2.hit && Math.abs(c2.normal.y) < TERRAIN_COMBAT.wallNormalYMax) &&
          isSlideDirSafe(brain, G, px, py, pz, p2x, p2z);
        if (p2Ok) {
          move.set(p2x * ml, 0, p2z * ml);
        } else if (isSlideDirSafe(brain, G, px, py, pz, nx, nz)) {
          move.set(nx * ml, 0, nz * ml);
        } else {
          move.set(0, 0, 0);
        }
      }
    }
    brain._wallHoldT = TERRAIN_COMBAT.wallHoldSeconds;
    return true;
  }

  return false;
}
