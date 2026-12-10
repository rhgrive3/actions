// Track B (Role 1): Legal-information-only Bot perception snapshot & muzzle/wall-clip LOS.
// Zero per-tick heap allocations; never reads live hidden target.{pos,vel,form,hp}
// when isTargetStrictlyHidden(brain) is true.

const EPS = 1e-9;
const VEL_DECAY_TAU = 0.30;
const VEL_ZERO_AGE = 0.45;
const WALL_NORMAL_Y_MAX = 0.68;
const AIM_CLIP_MAX_DIST = 3.5;

function makeVec3(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; },
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; },
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
    subVectors(a, b) { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; },
    distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
    length() { return Math.hypot(this.x, this.y, this.z); },
    clone() { return makeVec3(this.x, this.y, this.z); },
  };
}

// Module-level reusable scratch objects (zero per-tick allocations).
const _muzzle = makeVec3();
const _targetAim = makeVec3();
const _aimEnd = makeVec3();
const _aimMuzzleTmp = makeVec3();
const _chestTmp = makeVec3();
const _hit = {
  hit: false,
  dist: 0,
  point: makeVec3(),
  normal: makeVec3(),
  block: -1,
  face: -1,
  u: 0,
  v: 0,
};

function resolveRawFamily(weapon) {
  if (!weapon) return 'shooter';
  const catFam = weapon.catalogRecord?.family || weapon.family;
  if (catFam) return catFam;
  if (weapon.brush) return 'brush';
  const src = weapon.sourceMainActor || '';
  const id = weapon.id || '';
  if (src.includes('Charger') || id.includes('charger')) return 'charger';
  if (src.includes('Roller') || id.includes('roller')) return 'roller';
  if (src.includes('Brush') || id.includes('brush')) return 'brush';
  if (src.includes('Stringer') || id.includes('stringer')) return 'stringer';
  if (src.includes('Saber') || src.includes('Splatana') || id.includes('saber') || id.includes('splatana')) return 'splatana';
  if (src.includes('Spinner') || src.includes('Splatling') || id.includes('spinner') || id.includes('splatling')) return 'splatling';
  if (src.includes('Shelter') || src.includes('Brella') || id.includes('shelter') || id.includes('brella')) return 'brella';
  if (src.includes('Slosher') || id.includes('slosher')) return 'slosher';
  if (src.includes('Blaster') || id.includes('blaster')) return 'blaster';
  if (weapon.kind === 'dualies' || id.includes('dualies') || src.includes('Maneuver')) return 'dualies';
  return weapon.behaviorKind || weapon.kind || 'shooter';
}

function resolveEffRange(weapon, family) {
  if (!weapon) return 12;
  if (family === 'charger' && Number.isFinite(weapon.rangeMax) && weapon.rangeMax > 0) {
    return weapon.rangeMax;
  }
  return Number.isFinite(weapon.range) && weapon.range > 0 ? weapon.range : 12;
}

function isFiniteVec(v) {
  return Boolean(v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z));
}

function createPerceptionSnapshot() {
  return {
    hasTarget: false,
    visible: false,
    hidden: false,
    pos: null,
    vel: makeVec3(),
    form: 'human',
    lastSeenPos: makeVec3(),
    lastSeenVel: makeVec3(),
    lastSeenForm: 'human',
    lastSeenAge: 0,
    muzzleClear: true,
    occluderBlock: -1,
    occluderDist: Infinity,
    occluderNormal: makeVec3(),
    aimRayClipsWall: false,
    canLobOverCover: false,
    handChecked: 0,
    // Internal zero-alloc backing store & throttle bookkeeping
    _pos: makeVec3(),
    _hasSeenPos: false,
    _lastTarget: null,
    _tick: -1,
    _dualHand: 0,
    _forceProbe: true,
  };
}

/**
 * Returns true iff the brain has a target with a recorded sighting that was NOT
 * confirmed on the latest perception tick (seeTimer <= 1 + 1e-9).
 * Preserves legacy unit-test fixtures that set `seeTimer = 1` without `hasLastSeen`.
 */
export function resetPerceptionSnapshot(brain) {
  const snap = brain?._perception;
  if (!snap) return;
  snap.hasTarget = false;
  snap.visible = false;
  snap.hidden = false;
  snap.pos = null;
  if (snap.vel?.set) snap.vel.set(0, 0, 0);
  snap.form = 'human';
  if (snap.lastSeenPos?.set) snap.lastSeenPos.set(0, 0, 0);
  if (snap.lastSeenVel?.set) snap.lastSeenVel.set(0, 0, 0);
  snap.lastSeenForm = 'human';
  snap.lastSeenAge = 0;
  snap.muzzleClear = true;
  snap.occluderBlock = -1;
  snap.occluderDist = Infinity;
  if (snap.occluderNormal?.set) snap.occluderNormal.set(0, 0, 0);
  snap.aimRayClipsWall = false;
  snap.canLobOverCover = false;
  snap._hasSeenPos = false;
  snap._lastTarget = null;
  snap._forceProbe = true;
  if (snap._lobCache) {
    snap._lobCache.tick = -999;
    snap._lobCache.target = null;
  }
}

export function isTargetStrictlyHidden(brain) {
  const seeTimer = Number.isFinite(brain?.seeTimer) ? brain.seeTimer : 0;
  return Boolean(brain?.target && brain.hasLastSeen && seeTimer <= 1 + EPS);
}

/**
 * Computes exact aim-pose muzzle world position into `out` (zero allocation).
 * Uses character.getMuzzleHand / getMuzzle when available and finite; otherwise
 * applies calibrated per-family muzzle height, forward, and Dualies hand offsets.
 */
export function getActorMuzzlePos(actor, aimYaw, weapon, out, handOverride, G) {
  const dst = out || _muzzle;
  if (!isFiniteVec(actor?.pos)) {
    dst.x = 0; dst.y = 0; dst.z = 0;
    return dst;
  }
  const w = weapon || actor.weapon;
  const family = resolveRawFamily(w);
  const isDualies = family === 'dualies';
  const hand = handOverride !== undefined
    ? (handOverride ? 1 : 0)
    : (actor.weaponRunner?.hand ? 1 : 0);

  const ch = actor.character;
  if (ch) {
    const tmp = typeof actor.pos.clone === 'function'
      ? (actor._coverMuzzleScratch || (actor._coverMuzzleScratch = actor.pos.clone()))
      : dst;
    let got = false;
    if (isDualies && typeof ch.getMuzzleHand === 'function') {
      ch.getMuzzleHand(tmp, hand);
      got = isFiniteVec(tmp);
    } else if (typeof ch.getMuzzle === 'function') {
      ch.getMuzzle(tmp);
      got = isFiniteVec(tmp);
    }
    if (got) {
      // Mirror weapons.js:719-722: aimReady lerp + chest-to-muzzle LOS wall-poke fallback
      const wReady = typeof ch.aimReady === 'function' ? ch.aimReady() : 1;
      if (wReady < 0.98 && typeof ch.getAimMuzzle === 'function') {
        const aimScratch = typeof actor.pos.clone === 'function'
          ? (actor._coverAimMuzzleScratch || (actor._coverAimMuzzleScratch = actor.pos.clone()))
          : _aimMuzzleTmp;
        const ap = Number.isFinite(actor.aimPitch) ? actor.aimPitch : 0;
        if (ch.getAimMuzzle(aimScratch, ap) && isFiniteVec(aimScratch)) {
          const tLerp = 1 - wReady;
          tmp.x += (aimScratch.x - tmp.x) * tLerp;
          tmp.y += (aimScratch.y - tmp.y) * tLerp;
          tmp.z += (aimScratch.z - tmp.z) * tLerp;
        }
      }
      _chestTmp.set(actor.pos.x, actor.pos.y + (actor.form === 'squid' ? 0.4 : 1.05), actor.pos.z);
      const cdx = tmp.x - _chestTmp.x;
      const cdy = tmp.y - _chestTmp.y;
      const cdz = tmp.z - _chestTmp.z;
      const distSq = cdx * cdx + cdy * cdy + cdz * cdz;
      if (typeof G?.physics?.los === 'function' && (distSq > 2.5 || !G.physics.los(_chestTmp, tmp))) {
        const ad = actor.aimDir;
        if (isFiniteVec(ad)) {
          dst.x = _chestTmp.x + ad.x * 0.3;
          dst.y = _chestTmp.y + ad.y * 0.3;
          dst.z = _chestTmp.z + ad.z * 0.3;
        } else {
          const yFallback = Number.isFinite(aimYaw) ? aimYaw : (Number.isFinite(actor.aimYaw) ? actor.aimYaw : (Number.isFinite(actor.yaw) ? actor.yaw : 0));
          dst.x = _chestTmp.x + Math.sin(yFallback) * 0.3;
          dst.y = _chestTmp.y;
          dst.z = _chestTmp.z + Math.cos(yFallback) * 0.3;
        }
        return dst;
      }
      dst.x = tmp.x; dst.y = tmp.y; dst.z = tmp.z;
      return dst;
    }
  }

  const yaw = Number.isFinite(aimYaw) ? aimYaw : (Number.isFinite(actor.aimYaw) ? actor.aimYaw : (Number.isFinite(actor.yaw) ? actor.yaw : 0));
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  // Right-handed Y-up: forward = (sin y, 0, cos y), right = (-cos y, 0, sin y)
  const rx = -fz;
  const rz = fx;

  let up = 0.92;
  let fwd = 0.35;
  let lat = 0;

  if (family === 'splatling') {
    up = 0.79;
    fwd = 0.40;
  } else if (family === 'slosher') {
    up = 0.87;
    fwd = 0.35;
  } else if (family === 'charger') {
    up = 0.97;
    fwd = 0.55;
  } else if (family === 'roller' || family === 'brush') {
    up = 1.30;
    fwd = 0.60;
  } else if (isDualies) {
    up = 0.92;
    fwd = 0.35;
    lat = hand === 1 ? -0.18 : 0.18;
  } else {
    up = 0.92;
    fwd = 0.35;
  }

  dst.x = actor.pos.x + fx * fwd + rx * lat;
  dst.y = actor.pos.y + up;
  dst.z = actor.pos.z + fz * fwd + rz * lat;
  return dst;
}

/**
 * Updates the reused `brain._perception` snapshot with strictly legal information.
 * Never reads live `target.pos`, `target.vel`, `target.form`, or `target.hp` when
 * `isTargetStrictlyHidden(brain)` is true (or whenever `!visible`).
 */
export function updatePerceptionSnapshot(brain, G, actor, dt, weapon) {
  if (!brain) return null;
  let snap = brain._perception;
  if (!snap) {
    snap = createPerceptionSnapshot();
    brain._perception = snap;
  }

  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  snap._tick = (snap._tick + 1) | 0;

  const target = brain.target || null;
  const targetChanged = target !== snap._lastTarget;
  if (targetChanged) {
    snap._lastTarget = target;
    snap._hasSeenPos = false;
    snap.lastSeenPos.set(0, 0, 0);
    snap.lastSeenAge = 0;
    snap.lastSeenVel.set(0, 0, 0);
    snap.lastSeenForm = 'human';
    snap.muzzleClear = true;
    snap.occluderBlock = -1;
    snap.occluderDist = Infinity;
    snap.occluderNormal.set(0, 0, 0);
    snap.aimRayClipsWall = false;
    snap.canLobOverCover = false;
    if (snap._lobCache) snap._lobCache.tick = -999;
    snap._lastPerceiveSeq = -1;
    snap._forceProbe = true;
  }

  const hasTarget = Boolean(target);
  const hidden = isTargetStrictlyHidden(brain);
  const seeTimer = Number.isFinite(brain.seeTimer) ? brain.seeTimer : 0;
  const visible = Boolean(hasTarget && !hidden && seeTimer > 1 + EPS);

  snap.hasTarget = hasTarget;
  snap.hidden = hidden;
  snap.visible = visible;
  snap.canLobOverCover = false;

  if (!hasTarget) {
    snap.pos = null;
    snap.vel.set(0, 0, 0);
    snap.form = 'human';
    snap._hasSeenPos = false;
    snap.lastSeenPos.set(0, 0, 0);
    snap.lastSeenVel.set(0, 0, 0);
    snap.lastSeenForm = 'human';
    snap.lastSeenAge = 0;
    snap.muzzleClear = true;
    snap.occluderBlock = -1;
    snap.occluderDist = Infinity;
    snap.occluderNormal.set(0, 0, 0);
    snap.aimRayClipsWall = false;
    if (snap._lobCache) snap._lobCache.tick = -999;
    return snap;
  }

  if (visible) {
    const hasPerceiveSeq = Number.isInteger(brain._coverPerceiveSeq);
    const perceivedNow = !hasPerceiveSeq || (brain._coverPerceiveSeq !== snap._lastPerceiveSeq);
    if (perceivedNow) {
      if (hasPerceiveSeq) snap._lastPerceiveSeq = brain._coverPerceiveSeq;
      // Live LOS confirmed on this perceive tick: legal to read target.{pos,vel,form} and refresh memory.
      const tp = target.pos;
      if (isFiniteVec(tp)) {
        snap.lastSeenPos.copy(tp);
        snap._pos.copy(tp);
        snap.pos = snap._pos;
        snap._hasSeenPos = true;
      } else {
        snap.pos = null;
      }
      const tv = target.vel;
      if (isFiniteVec(tv)) {
        snap.lastSeenVel.copy(tv);
        snap.vel.copy(tv);
      } else {
        snap.lastSeenVel.set(0, 0, 0);
        snap.vel.set(0, 0, 0);
      }
      const tf = target.form;
      const formVal = (tf === 'squid' || tf === 'kid' || tf === 'human') ? tf : 'human';
      snap.lastSeenForm = formVal;
      snap.form = formVal;
      snap.lastSeenAge = 0;
    } else {
      // Inter-perceive tick: do NOT read live target.{pos,vel,form} in case target ducked behind cover.
      if (!snap._hasSeenPos && brain.hasLastSeen && isFiniteVec(brain.lastSeenPos)) {
        snap.lastSeenPos.copy(brain.lastSeenPos);
        snap._hasSeenPos = true;
      }
      if (snap._hasSeenPos) {
        snap._pos.copy(snap.lastSeenPos);
        snap.pos = snap._pos;
      } else {
        snap.pos = null;
      }
      snap.vel.copy(snap.lastSeenVel);
      snap.form = snap.lastSeenForm;
    }
  } else {
    // Occluded or unconfirmed LOS: ZERO reads of target.{pos,vel,form,hp}!
    snap.lastSeenAge += stepDt;

    if (!snap._hasSeenPos && brain.hasLastSeen && isFiniteVec(brain.lastSeenPos)) {
      snap.lastSeenPos.copy(brain.lastSeenPos);
      snap._hasSeenPos = true;
    }

    if (brain.hasLastSeen && snap._hasSeenPos) {
      snap._pos.copy(snap.lastSeenPos);
      snap.pos = snap._pos;
    } else {
      snap.pos = null;
      if (!brain.hasLastSeen) {
        snap._hasSeenPos = false;
        snap.lastSeenPos.set(0, 0, 0);
        snap.lastSeenVel.set(0, 0, 0);
        snap.lastSeenForm = 'human';
        snap.vel.set(0, 0, 0);
      }
    }

    if (snap.lastSeenAge > VEL_ZERO_AGE) {
      snap.vel.set(0, 0, 0);
    } else {
      const decay = Math.exp(-snap.lastSeenAge / VEL_DECAY_TAU);
      snap.vel.set(
        snap.lastSeenVel.x * decay,
        snap.lastSeenVel.y * decay,
        snap.lastSeenVel.z * decay,
      );
    }
    snap.form = snap.lastSeenForm;
  }

  // ---- Amortized 1-ray muzzle-to-target segment & aim-ray wall-clip check ----
  const physics = G?.physics;
  if (!actor || actor.alive === false || !snap.pos || !isFiniteVec(actor.pos) || !physics || typeof physics.segment !== 'function') {
    snap.muzzleClear = isFiniteVec(actor?.pos) ? visible : false;
    snap.occluderBlock = -1;
    snap.occluderDist = Infinity;
    snap.occluderNormal.set(0, 0, 0);
    snap.aimRayClipsWall = false;
    return snap;
  }

  const w = weapon || actor.weapon;
  const family = resolveRawFamily(w);
  const effRange = resolveEffRange(w, family);

  const dx = snap.pos.x - actor.pos.x;
  const dz = snap.pos.z - actor.pos.z;
  const flatDist = Math.hypot(dx, dz);

  if (flatDist > effRange * 1.35) {
    snap.muzzleClear = true;
    snap.occluderBlock = -1;
    snap.occluderDist = Infinity;
    snap.occluderNormal.set(0, 0, 0);
    snap.aimRayClipsWall = false;
    return snap;
  }

  const slot = (actor.slot ?? 0) | 0;
  const isPeekingOut = brain._coverState?.state === 'PEEK_OUT';
  const shouldProbe = snap._forceProbe || (
    isPeekingOut
      ? (((snap._tick + slot) & 1) === 0)
      : (((snap._tick + slot) & 3) === 0)
  );

  if (!shouldProbe) {
    return snap;
  }
  snap._forceProbe = false;

  const isDualies = family === 'dualies';
  let hand = 0;
  if (isDualies) {
    const wrHand = actor.weaponRunner?.hand;
    if (wrHand === 0 || wrHand === 1) {
      hand = wrHand ^ 1;
    } else {
      snap._dualHand ^= 1;
      hand = snap._dualHand;
    }
  }
  snap.handChecked = hand;

  const aimYaw = Number.isFinite(brain.aimYaw) ? brain.aimYaw : (Number.isFinite(actor.aimYaw) ? actor.aimYaw : (Number.isFinite(actor.yaw) ? actor.yaw : 0));
  getActorMuzzlePos(actor, aimYaw, w, _muzzle, isDualies ? hand : undefined, G);

  const targetLift = snap.form === 'squid' ? 0.30 : 0.85;
  _targetAim.set(snap.pos.x, snap.pos.y + targetLift, snap.pos.z);

  const tdx = _targetAim.x - _muzzle.x;
  const tdy = _targetAim.y - _muzzle.y;
  const tdz = _targetAim.z - _muzzle.z;
  const targetRayLen = Math.hypot(tdx, tdy, tdz);

  const res = segmentBypassTowerPole(G, actor, brain, visible, _muzzle, _targetAim, _hit, targetRayLen);
  const hitWall = Boolean(res.hit && Number.isFinite(res.dist) && res.dist < targetRayLen - 0.08);

  if (hitWall) {
    snap.muzzleClear = false;
    snap.occluderBlock = Number.isInteger(res.block) ? res.block : -1;
    snap.occluderDist = res.dist;
    if (isFiniteVec(res.normal)) {
      snap.occluderNormal.copy(res.normal);
    } else {
      snap.occluderNormal.set(0, 0, 0);
    }
  } else {
    snap.muzzleClear = true;
    snap.occluderBlock = -1;
    snap.occluderDist = Infinity;
    snap.occluderNormal.set(0, 0, 0);
  }

  // Check if actual aim ray (actor.aimDir or brain.aimYaw/aimPitch) within 3.5m clips a vertical wall (|normal.y| < 0.68) closer than target
  const aimDir = actor.aimDir;
  let clipsWall = false;
  const clipMax = Math.min(AIM_CLIP_MAX_DIST, Math.max(0, targetRayLen - 0.08));

  if (clipMax > 0.05) {
    let ax = 0, ay = 0, az = 0, hasAimVec = false;
    if (isFiniteVec(aimDir)) {
      const adLen = Math.hypot(aimDir.x, aimDir.y, aimDir.z);
      if (adLen > 1e-4) {
        const invAd = 1 / adLen;
        ax = aimDir.x * invAd; ay = aimDir.y * invAd; az = aimDir.z * invAd;
        hasAimVec = true;
      }
    } else if (Number.isFinite(brain.aimYaw)) {
      const ap = Number.isFinite(brain.aimPitch) ? brain.aimPitch : 0;
      const cp = Math.cos(ap);
      ax = Math.sin(brain.aimYaw) * cp;
      ay = Math.sin(ap);
      az = Math.cos(brain.aimYaw) * cp;
      hasAimVec = true;
    }
    if (hasAimVec) {
      {
        const invT = targetRayLen > 1e-4 ? 1 / targetRayLen : 0;
        const dot = (ax * tdx + ay * tdy + az * tdz) * invT;

        if (dot >= 0.996) {
          // Aim ray is aligned with muzzle->target ray: reuse the segment result (zero extra ray!)
          clipsWall = Boolean(
            hitWall &&
            res.dist <= clipMax &&
            Math.abs(snap.occluderNormal.y) < WALL_NORMAL_Y_MAX
          );
        } else {
          // Aim ray diverges from target ray: probe short 3.5m segment along actual aimDir
          _aimEnd.set(_muzzle.x + ax * clipMax, _muzzle.y + ay * clipMax, _muzzle.z + az * clipMax);
          const aimRes = segmentBypassTowerPole(G, actor, brain, visible, _muzzle, _aimEnd, _hit, clipMax);
          clipsWall = Boolean(
            aimRes.hit &&
            Number.isFinite(aimRes.dist) &&
            aimRes.dist <= clipMax &&
            isFiniteVec(aimRes.normal) &&
            Math.abs(aimRes.normal.y) < WALL_NORMAL_Y_MAX
          );
        }
      }
    } else if (hitWall && res.dist <= clipMax && Math.abs(snap.occluderNormal.y) < WALL_NORMAL_Y_MAX) {
      clipsWall = true;
    }
  }
  snap.aimRayClipsWall = clipsWall;

  return snap;
}

/**
 * Returns a safe, legal-information-only target ghost `{ pos, vel, form, alive }`
 * built strictly from `brain._perception` (never touches live hidden target fields).
 */
export function buildTrackedGhost(brain, out) {
  if (!brain) return null;
  let ghost = out || brain._trackedGhost;
  if (!ghost) {
    ghost = {
      pos: makeVec3(),
      vel: makeVec3(),
      form: 'human',
      alive: false,
    };
    if (!out) brain._trackedGhost = ghost;
  } else {
    if (!ghost.pos) ghost.pos = makeVec3();
    if (!ghost.vel) ghost.vel = makeVec3();
  }

  const target = brain.target || null;
  ghost.alive = Boolean(target && target.alive !== false);

  const snap = brain._perception;
  if (snap && snap.hasTarget) {
    if (snap.pos) {
      ghost.pos.x = snap.pos.x;
      ghost.pos.y = snap.pos.y;
      ghost.pos.z = snap.pos.z;
    } else {
      ghost.pos.x = 0; ghost.pos.y = 0; ghost.pos.z = 0;
    }
    ghost.vel.x = snap.vel.x;
    ghost.vel.y = snap.vel.y;
    ghost.vel.z = snap.vel.z;
    ghost.form = snap.form || 'human';
    return ghost;
  }

  // Fallback if updatePerceptionSnapshot has not been called yet: still strictly leak-free!
  if (isTargetStrictlyHidden(brain)) {
    if (isFiniteVec(brain.lastSeenPos)) {
      ghost.pos.x = brain.lastSeenPos.x;
      ghost.pos.y = brain.lastSeenPos.y;
      ghost.pos.z = brain.lastSeenPos.z;
    } else {
      ghost.pos.x = 0; ghost.pos.y = 0; ghost.pos.z = 0;
    }
    ghost.vel.x = 0; ghost.vel.y = 0; ghost.vel.z = 0;
    ghost.form = 'human';
    return ghost;
  }

  if (target && Number.isFinite(brain.seeTimer) && brain.seeTimer > 1 + EPS && isFiniteVec(target.pos)) {
    ghost.pos.x = target.pos.x;
    ghost.pos.y = target.pos.y;
    ghost.pos.z = target.pos.z;
    if (isFiniteVec(target.vel)) {
      ghost.vel.x = target.vel.x;
      ghost.vel.y = target.vel.y;
      ghost.vel.z = target.vel.z;
    } else {
      ghost.vel.x = 0; ghost.vel.y = 0; ghost.vel.z = 0;
    }
    ghost.form = target.form || 'human';
  } else {
    ghost.pos.x = 0; ghost.pos.y = 0; ghost.pos.z = 0;
    ghost.vel.x = 0; ghost.vel.y = 0; ghost.vel.z = 0;
    ghost.form = 'human';
  }

  return ghost;
}

const _liveMuzzle = makeVec3();
const _liveEnd = makeVec3();
const _poleStart = makeVec3();
const _liveHit = {
  hit: false,
  dist: 0,
  point: makeVec3(),
  normal: makeVec3(),
  block: -1,
  face: -1,
  u: 0,
  v: 0,
};

/**
 * Exact firing-tick 1-ray muzzle clearance check along actual (brain.aimYaw, brain.aimPitch).
 * Runs ONLY when a direct-fire bot actually intends to shoot (it.fire === true),
 * preventing both noLos wall-shooting and corner-clipping with ~0.004 ms/tick total cost.
 */


function segmentBypassTowerPole(G, actor, brain, isVisible, start, end, outHit, totalLen) {
  const physics = G.physics;
  outHit.hit = false;
  outHit.dist = Infinity;
  outHit.block = -1;
  outHit.normal.set(0, 0, 0);
  if (outHit.point) outHit.point.set(0, 0, 0);
  let res = physics.segment(start, end, outHit, true) || outHit;
  if (!isVisible || !res.hit || !Number.isFinite(res.dist) || res.dist >= totalLen - 0.05) return res;
  if (!resolveTowerRider(G, actor, brain, false) || !isTowerPoleBlock(G, res.block)) return res;

  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const len = Math.hypot(dx, dy, dz);
  if (len <= 1e-4) return res;
  const invLen = 1 / len;
  let walked = 0;
  let localDist = res.dist;
  for (let step = 0; step < 4; step++) {
    const adv = Math.max(localDist, 0.02) + 0.02;
    walked += adv;
    if (walked >= len - 0.05) {
      outHit.hit = false;
      outHit.dist = Infinity;
      outHit.block = -1;
      outHit.normal.set(0, 0, 0);
      if (outHit.point) outHit.point.set(0, 0, 0);
      return outHit;
    }
    _poleStart.set(start.x + dx * invLen * walked, start.y + dy * invLen * walked, start.z + dz * invLen * walked);
    outHit.hit = false;
    outHit.dist = Infinity;
    outHit.block = -1;
    outHit.normal.set(0, 0, 0);
    if (outHit.point) outHit.point.set(0, 0, 0);
    res = physics.segment(_poleStart, end, outHit, true) || outHit;
    if (!res.hit || !Number.isFinite(res.dist)) return res;
    localDist = res.dist;
    res.dist = localDist + walked;
    if (!isTowerPoleBlock(G, res.block)) return res;
  }
  if (res.hit && isTowerPoleBlock(G, res.block)) {
    return res;
  }
  return res;
}

export function resolveTowerRider(G, actor, brain, explicit = false) {
  if (explicit === true || actor?._rankedOnTower || brain?._rankedTowerRider) return true;
  const towerBlockId = G?.match?.rankedWorld?.towerBlockId;
  return Boolean(Number.isInteger(towerBlockId) && actor?.ground?.hit === true && actor.ground.block === towerBlockId);
}

export function isTowerPoleBlock(G, blockId) {
  if (!Number.isInteger(blockId) || blockId < 0) return false;
  const poleId = G?.match?.rankedWorld?.towerPoleBlockId;
  if (Number.isInteger(poleId) && poleId >= 0 && blockId === poleId) return true;
  return G?.level?.blocks?.[blockId]?.tag === 'ranked-tower-pole';
}

export function checkLiveMuzzleWallClip(G, actor, brain, weapon, distToTarget, snap, mutateSnap = true, skipEarlyLedgeLip = false, useAimPoint = true) {
  const physics = G?.physics;
  if (!physics || typeof physics.segment !== 'function' || !isFiniteVec(actor?.pos)) return false;
  const w = weapon || actor.weapon;
  const family = resolveRawFamily(w);
  const effRange = resolveEffRange(w, family);
  const checkDist = Math.min(effRange, Math.max(0, (Number.isFinite(distToTarget) ? distToTarget : effRange) - 0.35));
  if (checkDist <= 0.15) return false;

  const aimYaw = Number.isFinite(brain?.aimYaw) ? brain.aimYaw
    : (Number.isFinite(actor.aimYaw) ? actor.aimYaw
      : (Number.isFinite(actor.yaw) ? actor.yaw : 0));
  const aimPitch = Number.isFinite(brain?.aimPitch) ? brain.aimPitch
    : (Number.isFinite(actor.aimPitch) ? actor.aimPitch : 0);
  const hand = family === 'dualies' ? ((actor.weaponRunner?.hand ? 1 : 0) ^ 1) : undefined;
  getActorMuzzlePos(actor, aimYaw, w, _liveMuzzle, hand, G);

  const cp = Math.cos(aimPitch);
  const eyeDx = Math.sin(aimYaw) * cp;
  const eyeDy = Math.sin(aimPitch);
  const eyeDz = Math.cos(aimYaw) * cp;
  let dirX = eyeDx;
  let dirY = eyeDy;
  let dirZ = eyeDz;
  if (useAimPoint && isFiniteVec(actor.aimPoint)) {
    // Normal-stance Dualies fire parallel per-hand rays (weapons-fidelity.mjs:255-290);
    // only post-roll turret stance (s3Turret) converges both hands onto actor.aimPoint.
    const isParallelDualies = family === 'dualies' && !actor.weaponRunner?.s3Turret;
    const originX = isParallelDualies ? (actor.pos.x + Math.sin(aimYaw) * 0.35) : _liveMuzzle.x;
    const originZ = isParallelDualies ? (actor.pos.z + Math.cos(aimYaw) * 0.35) : _liveMuzzle.z;
    const ax = actor.aimPoint.x - originX;
    const ay = actor.aimPoint.y - _liveMuzzle.y;
    const az = actor.aimPoint.z - originZ;
    const alen = Math.hypot(ax, ay, az);
    if (alen >= 2.0 && (ax * eyeDx + ay * eyeDy + az * eyeDz) >= 0) {
      const inv = 1 / alen;
      dirX = ax * inv;
      dirY = ay * inv;
      dirZ = az * inv;
    }
  }
  _liveEnd.set(
    _liveMuzzle.x + dirX * checkDist,
    _liveMuzzle.y + dirY * checkDist,
    _liveMuzzle.z + dirZ * checkDist,
  );

  const isVisible = Boolean(snap ? snap.visible : (brain?.mode === 'ranked' || brain?._perception?.visible));
  const res = segmentBypassTowerPole(G, actor, brain, isVisible, _liveMuzzle, _liveEnd, _liveHit, checkDist);
  if (!res.hit || !Number.isFinite(res.dist) || res.dist >= checkDist - 0.05) return false;

  const ny = isFiniteVec(res.normal) ? Math.abs(res.normal.y) : 0;
  const floorRefY = isFiniteVec(snap?.pos) ? Math.min(actor.pos.y, snap.pos.y) : actor.pos.y;
  const earlyLedgeLip = !skipEarlyLedgeLip && res.dist < checkDist - 0.5 && isFiniteVec(res.point) && res.point.y > floorRefY + 0.15;
  const blocked = ny < WALL_NORMAL_Y_MAX || earlyLedgeLip || Boolean(snap && !snap.visible);
  if (blocked && snap && mutateSnap) {
    if (ny < WALL_NORMAL_Y_MAX) snap.aimRayClipsWall = true;
    if (Number.isInteger(res.block) && res.block >= 0) {
      snap.occluderBlock = res.block;
      snap.occluderDist = res.dist;
    }
  }
  return blocked;
}
