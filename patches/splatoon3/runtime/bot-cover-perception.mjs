// Track B (Role 1): Legal-information-only Bot perception snapshot & muzzle/wall-clip LOS.
// Zero per-tick heap allocations; never reads live hidden target.{pos,vel,form,hp}
// when isTargetStrictlyHidden(brain) is true.

const EPS = 1e-9;
const VEL_DECAY_TAU = 0.30;
const VEL_ZERO_AGE = 0.45;
const WALL_NORMAL_Y_MAX = 0.68;
const AIM_CLIP_MAX_DIST = 3.5;
const SCREEN_ACTIVE_START = 1;
const SCREEN_ACTIVE_END = 1 + 560 / 60;
const _screenEyeFrom = { x: 0, y: 0, z: 0 };
const _screenEyeTo = { x: 0, y: 0, z: 0 };


export function hasActiveSpecialScreens(G) {
  const proj = G?.projectiles;
  if (!proj || proj._s3ScreenCount === 0) return false;
  const list = proj._s3AllSpecialObjects;
  return Array.isArray(list) && list.length > 0;
}

function isTargetMarkedForTeam(target, team, time) {
  if (!target || !Number.isInteger(team) || team < 0 || team > 1 || !Number.isFinite(time)) return false;
  const s3 = Object.getOwnPropertyDescriptor(target, 's3')?.value;
  const until = s3?.revealedUntil?.[team];
  return Number.isFinite(until) && until > time;
}

/**
 * Returns true if an active enemy Splattercolor Screen wall
 * (kind === 'screen', deviceAge in [1, 1 + 560/60]) intersects the segment from->to.
 * Marked targets (revealedUntil[actor.team] > time) remain visible through enemy screens.
 */
export function isSegmentBlockedByEnemyScreen(G, actor, from, to, target = null) {
  if (!hasActiveSpecialScreens(G) || !actor || !from || !to) return false;
  const list = G.projectiles._s3AllSpecialObjects;
  const team = actor.team;
  const time = Number.isFinite(G?.time) ? G.time : NaN;
  if (target && isTargetMarkedForTeam(target, team, time)) return false;
  const segDx = to.x - from.x, segDy = to.y - from.y, segDz = to.z - from.z;
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (!o || o.dead || o.kind !== 'screen' || o.team === team || !o.pos) continue;
    const deviceAge = (Number.isFinite(o.age) ? o.age : 0) - (Number.isFinite(o.landedAt) ? o.landedAt : 0);
    if (deviceAge < SCREEN_ACTIVE_START || deviceAge > SCREEN_ACTIVE_END) continue;
    const nx = Number.isFinite(o.normal?.x) ? o.normal.x : 0;
    const ny = Number.isFinite(o.normal?.y) ? o.normal.y : 0;
    const nz = Number.isFinite(o.normal?.z) ? o.normal.z : 1;
    const dFrom = (from.x - o.pos.x) * nx + (from.y - o.pos.y) * ny + (from.z - o.pos.z) * nz;
    const dTo = (to.x - o.pos.x) * nx + (to.y - o.pos.y) * ny + (to.z - o.pos.z) * nz;
    if ((dFrom > 1e-4 && dTo > 1e-4) || (dFrom < -1e-4 && dTo < -1e-4)) continue;
    const denom = dFrom - dTo;
    const t = Math.abs(denom) > 1e-8 ? Math.max(0, Math.min(1, dFrom / denom)) : 0.5;
    const hx = from.x + segDx * t, hy = from.y + segDy * t, hz = from.z + segDz * t;
    const height = Number.isFinite(o.height) && o.height > 0 ? o.height : 4.5;
    if (hy < o.pos.y - 0.1 || hy > o.pos.y + height) continue;
    const tx = Number.isFinite(o.tangent?.x) ? o.tangent.x : -nz;
    const ty = Number.isFinite(o.tangent?.y) ? o.tangent.y : 0;
    const tz = Number.isFinite(o.tangent?.z) ? o.tangent.z : nx;
    const across = Math.abs((hx - o.pos.x) * tx + (hy - o.pos.y) * ty + (hz - o.pos.z) * tz);
    const halfW = (Number.isFinite(o.width) && o.width > 0 ? o.width : 12) * 0.5;
    if (across <= halfW) return true;
  }
  return false;
}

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

const _familyCache = new WeakMap();

export function resolveWeaponFamily(weapon) {
  if (!weapon) return 'shooter';
  if (typeof weapon === 'object') {
    const cached = _familyCache.get(weapon);
    if (cached !== undefined) return cached;
  }
  let fam;
  const catFam = weapon.catalogRecord?.family || weapon.family;
  if (catFam) fam = catFam;
  else if (weapon.brush) fam = 'brush';
  else {
    const src = weapon.sourceMainActor || '';
    const id = weapon.id || '';
    if (src.includes('Charger') || id.includes('charger')) fam = 'charger';
    else if (src.includes('Roller') || id.includes('roller')) fam = 'roller';
    else if (src.includes('Brush') || id.includes('brush')) fam = 'brush';
    else if (src.includes('Stringer') || id.includes('stringer')) fam = 'stringer';
    else if (src.includes('Saber') || src.includes('Splatana') || id.includes('saber') || id.includes('splatana')) fam = 'splatana';
    else if (src.includes('Spinner') || src.includes('Splatling') || id.includes('spinner') || id.includes('splatling')) fam = 'splatling';
    else if (src.includes('Shelter') || src.includes('Brella') || id.includes('shelter') || id.includes('brella')) fam = 'brella';
    else if (src.includes('Slosher') || id.includes('slosher')) fam = 'slosher';
    else if (src.includes('Blaster') || id.includes('blaster')) fam = 'blaster';
    else if (weapon.kind === 'dualies' || id.includes('dualies') || src.includes('Maneuver')) fam = 'dualies';
    else fam = weapon.behaviorKind || weapon.kind || 'shooter';
  }
  if (typeof weapon === 'object') _familyCache.set(weapon, fam);
  return fam;
}

const resolveRawFamily = resolveWeaponFamily;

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
export function isTargetStrictlyHidden(brain) {
  return Boolean(brain?.target && brain.hasLastSeen && (brain.seeTimer ?? 0) <= 1 + EPS);
}

/**
 * Computes exact aim-pose muzzle world position into `out` (zero allocation).
 * Uses character.getMuzzleHand / getMuzzle when available and finite; otherwise
 * applies calibrated per-family muzzle height, forward, and Dualies hand offsets.
 */
export function getActorMuzzlePos(actor, aimYaw, weapon, out, handOverride, G) {
  const dst = out || _muzzle;
  if (!actor?.pos) {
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
    const apNow = Number.isFinite(actor.aimPitch) ? actor.aimPitch : 0;
    const ayNow = Number.isFinite(actor.aimYaw) ? actor.aimYaw : (actor.yaw || 0);
    const wReadyNow = typeof ch.aimReady === 'function' ? ch.aimReady() : 1;
    const gTimeNow = Number.isFinite(G?.time) ? G.time : NaN;
    const hasGTime = Number.isFinite(gTimeNow);
    const argYawNow = Number.isFinite(aimYaw) ? aimYaw : NaN;
    const mcKey = hand === 1 ? '_coverMuzzleCache1' : '_coverMuzzleCache0';
    const mc = actor[mcKey];
    if (
      mc && hasGTime &&
      mc.t === gTimeNow && mc.wr === wReadyNow &&
      mc.px === actor.pos.x && mc.py === actor.pos.y && mc.pz === actor.pos.z &&
      mc.form === actor.form && mc.hand === hand &&
      mc.ch === ch && mc.g === G &&
      ((wReadyNow >= 0.98 && !mc.wallPoked) || (
        Math.abs(mc.ap - apNow) < 1e-3 && Math.abs(mc.ay - ayNow) < 1e-3 &&
        (mc.argY === argYawNow || (Number.isNaN(mc.argY) && Number.isNaN(argYawNow)))
      ))
    ) {
      dst.x = mc.x; dst.y = mc.y; dst.z = mc.z;
      return dst;
    }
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
      const wReady = wReadyNow;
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
      let losBlocked = false;
      let losChecked = false;
      let losOkVal;
      if (typeof G?.physics?.los === 'function') {
        if (distSq > 2.5) {
          losBlocked = true;
        } else if (
          mc && hasGTime && mc.losT === gTimeNow && mc.g === G && mc.losOk !== undefined && mc.form === actor.form &&
          Math.abs(mc.lpx - _chestTmp.x) < 1e-2 && Math.abs(mc.lpy - _chestTmp.y) < 1e-2 && Math.abs(mc.lpz - _chestTmp.z) < 1e-2 &&
          Math.abs(mc.ltx - tmp.x) < 1e-2 && Math.abs(mc.lty - tmp.y) < 1e-2 && Math.abs(mc.ltz - tmp.z) < 1e-2
        ) {
          losBlocked = !mc.losOk;
          losChecked = true;
          losOkVal = mc.losOk;
        } else {
          const losOk = Boolean(G.physics.los(_chestTmp, tmp));
          losBlocked = !losOk;
          losChecked = true;
          losOkVal = losOk;
          if (mc) {
            mc.losOk = losOk;
            mc.losT = gTimeNow;
            mc.lpx = _chestTmp.x; mc.lpy = _chestTmp.y; mc.lpz = _chestTmp.z;
            mc.ltx = tmp.x; mc.lty = tmp.y; mc.ltz = tmp.z;
          }
        }
      }
      if (losBlocked) {
        const ad = actor.aimDir;
        if (isFiniteVec(ad)) {
          dst.x = _chestTmp.x + ad.x * 0.3;
          dst.y = _chestTmp.y + ad.y * 0.3;
          dst.z = _chestTmp.z + ad.z * 0.3;
        } else {
          const yFallback = Number.isFinite(aimYaw) ? aimYaw : (actor.aimYaw || actor.yaw || 0);
          dst.x = _chestTmp.x + Math.sin(yFallback) * 0.3;
          dst.y = _chestTmp.y;
          dst.z = _chestTmp.z + Math.cos(yFallback) * 0.3;
        }
        if (hasGTime) {
          if (actor[mcKey]) {
            const c = actor[mcKey];
            c.t = gTimeNow; c.wr = wReadyNow; c.argY = argYawNow; c.wallPoked = true;
            c.px = actor.pos.x; c.py = actor.pos.y; c.pz = actor.pos.z;
            c.ap = apNow; c.ay = ayNow; c.form = actor.form; c.hand = hand; c.ch = ch; c.g = G;
            c.x = dst.x; c.y = dst.y; c.z = dst.z;
          } else {
            actor[mcKey] = { t: gTimeNow, wr: wReadyNow, argY: argYawNow, wallPoked: true, losOk: losChecked ? losOkVal : undefined, losT: losChecked ? gTimeNow : NaN, lpx: _chestTmp.x, lpy: _chestTmp.y, lpz: _chestTmp.z, ltx: tmp.x, lty: tmp.y, ltz: tmp.z, px: actor.pos.x, py: actor.pos.y, pz: actor.pos.z, ap: apNow, ay: ayNow, form: actor.form, hand, ch, g: G, x: dst.x, y: dst.y, z: dst.z };
          }
        }
        return dst;
      }
      dst.x = tmp.x; dst.y = tmp.y; dst.z = tmp.z;
      if (hasGTime) {
        if (actor[mcKey]) {
          const c = actor[mcKey];
          c.t = gTimeNow; c.wr = wReadyNow; c.argY = argYawNow; c.wallPoked = false;
          c.px = actor.pos.x; c.py = actor.pos.y; c.pz = actor.pos.z;
          c.ap = apNow; c.ay = ayNow; c.form = actor.form; c.hand = hand; c.ch = ch; c.g = G;
          c.x = dst.x; c.y = dst.y; c.z = dst.z;
        } else {
          actor[mcKey] = { t: gTimeNow, wr: wReadyNow, argY: argYawNow, wallPoked: false, losOk: losChecked ? losOkVal : undefined, losT: losChecked ? gTimeNow : NaN, lpx: _chestTmp.x, lpy: _chestTmp.y, lpz: _chestTmp.z, ltx: tmp.x, lty: tmp.y, ltz: tmp.z, px: actor.pos.x, py: actor.pos.y, pz: actor.pos.z, ap: apNow, ay: ayNow, form: actor.form, hand, ch, g: G, x: dst.x, y: dst.y, z: dst.z };
        }
      }
      return dst;
    }
  }

  const yaw = Number.isFinite(aimYaw) ? aimYaw : (Number.isFinite(actor.aimYaw) ? actor.aimYaw : (actor.yaw || 0));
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
  if (!target && !snap.hasTarget && snap._lastTarget === null) {
    snap.hidden = false;
    snap.visible = false;
    snap.canLobOverCover = false;
    return snap;
  }
  const targetChanged = target !== snap._lastTarget;
  if (targetChanged) {
    snap._lastTarget = target;
    snap._hasSeenPos = false;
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
    snap.lastSeenAge = 0;
    snap.muzzleClear = true;
    snap.occluderBlock = -1;
    snap.occluderDist = Infinity;
    snap.occluderNormal.set(0, 0, 0);
    snap.aimRayClipsWall = false;
    return snap;
  }

  if (visible) {
    const hasPerceiveSeq = Number.isInteger(brain._coverPerceiveSeq) && brain._coverPerceiveSeq > 0;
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

  // Enemy active Splattercolor Screen blocks LOS unless the target is marked.
  if (visible && snap.pos && actor?.pos && hasActiveSpecialScreens(G)) {
    _screenEyeFrom.x = actor.pos.x; _screenEyeFrom.y = actor.pos.y + 1.3; _screenEyeFrom.z = actor.pos.z;
    _screenEyeTo.x = snap.pos.x; _screenEyeTo.y = snap.pos.y + (snap.form === 'squid' ? 0.30 : 0.85); _screenEyeTo.z = snap.pos.z;
    if (isSegmentBlockedByEnemyScreen(G, actor, _screenEyeFrom, _screenEyeTo, target)) {
      snap.visible = false;
      snap.hidden = true;
      snap.muzzleClear = false;
      snap.occluderBlock = -1;
      snap.occluderDist = Infinity;
      snap.occluderNormal.set(0, 0, 0);
      snap.aimRayClipsWall = false;
      return snap;
    }
  }

  // ---- Amortized 1-ray muzzle-to-target segment & aim-ray wall-clip check ----
  const physics = G?.physics;
  if (!actor || actor.alive === false || !snap.pos || !actor.pos || !physics || typeof physics.segment !== 'function') {
    snap.muzzleClear = visible;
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

  if ((family === 'brush' && (!G?.match?.ranked || brain._brushHoldKid)) || flatDist > effRange * 1.35) {
    snap.muzzleClear = true;
    snap.occluderBlock = -1;
    snap.occluderDist = Infinity;
    snap.occluderNormal.set(0, 0, 0);
    snap.aimRayClipsWall = false;
    return snap;
  }

  if (brain.mode === 'refill' || brain.mode === 'retreat') {
    snap._forceProbe = true;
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
      // WeaponRunner._dualies() flips hand before firing, so the next shot leaves
      // from the other hand: judge cover from that muzzle, as the live check does
      // (review 4901421329).
      hand = wrHand ^ 1;
    } else {
      snap._dualHand ^= 1;
      hand = snap._dualHand;
    }
  }
  snap.handChecked = hand;

  const aimYaw = Number.isFinite(brain.aimYaw) ? brain.aimYaw : (Number.isFinite(actor.aimYaw) ? actor.aimYaw : (actor.yaw || 0));
  getActorMuzzlePos(actor, aimYaw, w, _muzzle, isDualies ? hand : undefined, G);

  const targetLift = snap.form === 'squid' ? 0.30 : 0.85;
  _targetAim.set(snap.pos.x, snap.pos.y + targetLift, snap.pos.z);

  const tdx = _targetAim.x - _muzzle.x;
  const tdy = _targetAim.y - _muzzle.y;
  const tdz = _targetAim.z - _muzzle.z;
  const targetRayLen = Math.hypot(tdx, tdy, tdz);

  _hit.hit = false;
  _hit.dist = Infinity;
  _hit.block = -1;
  _hit.normal.set(0, 0, 0);

  const res = physics.segment(_muzzle, _targetAim, _hit, true) || _hit;
  const hitScreen = isSegmentBlockedByEnemyScreen(G, actor, _muzzle, _targetAim, target);
  const hitWall = Boolean((res.hit && Number.isFinite(res.dist) && res.dist < targetRayLen - 0.08) || hitScreen);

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
        } else if (!hitWall && brain.mode !== 'ranked' && brain.mode !== 'refill' && brain.mode !== 'retreat' && family !== 'splatana' && (isPeekingOut || (family !== 'slosher' && family !== 'blaster' && family !== 'roller' && family !== 'brush' && (family !== 'stringer' || w?.sourceMainActor === 'WeaponStringerShort' || w?.catalogRecord?.sourceActor === 'WeaponStringerShort')))) {
          // Aim ray diverges from target ray: probe short 3.5m segment along actual aimDir
          _aimEnd.set(_muzzle.x + ax * clipMax, _muzzle.y + ay * clipMax, _muzzle.z + az * clipMax);
          _hit.hit = false;
          _hit.dist = Infinity;
          _hit.block = -1;
          _hit.normal.set(0, 0, 0);
          const aimRes = physics.segment(_muzzle, _aimEnd, _hit, true) || _hit;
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

  const hasPerceiveSeq = Number.isInteger(brain._coverPerceiveSeq) && brain._coverPerceiveSeq > 0;
  const fallbackPerceivedNow = !hasPerceiveSeq || brain._coverPerceivedThisTick === true;
  if (target && (brain.seeTimer ?? 0) > 1 + EPS && fallbackPerceivedNow && isFiniteVec(target.pos)) {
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
  } else if (brain.hasLastSeen && isFiniteVec(brain.lastSeenPos)) {
    ghost.pos.x = brain.lastSeenPos.x;
    ghost.pos.y = brain.lastSeenPos.y;
    ghost.pos.z = brain.lastSeenPos.z;
    ghost.vel.x = 0; ghost.vel.y = 0; ghost.vel.z = 0;
    ghost.form = brain._lastSeenForm === 'squid' ? 'human' : (brain._lastSeenForm || 'human');
  } else {
    ghost.pos.x = 0; ghost.pos.y = 0; ghost.pos.z = 0;
    ghost.vel.x = 0; ghost.vel.y = 0; ghost.vel.z = 0;
    ghost.form = 'human';
  }

  return ghost;
}

const _liveMuzzle = makeVec3();
const _liveEnd = makeVec3();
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
export function checkLiveMuzzleWallClip(G, actor, brain, weapon, distToTarget, snap, useAimPoint = true, verticalWallOnly = false) {
  const physics = G?.physics;
  if (!physics || typeof physics.segment !== 'function' || !actor?.pos) return false;
  const w = weapon || actor.weapon;
  const family = resolveRawFamily(w);
  const effRange = resolveEffRange(w, family);
  const checkDist = Math.min(effRange, Math.max(0, (Number.isFinite(distToTarget) ? distToTarget : effRange) - 0.35));
  if (checkDist <= 0.15) return false;

  const aimYaw = Number.isFinite(brain?.aimYaw) ? brain.aimYaw : (actor.aimYaw || actor.yaw || 0);
  const aimPitch = Number.isFinite(brain?.aimPitch) ? brain.aimPitch : (actor.aimPitch || 0);
  const hand = family === 'dualies' ? (actor.weaponRunner?.hand ? 0 : 1) : undefined;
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
  const gTimeNow = Number.isFinite(G?.time) ? G.time : NaN;
  const snapVisKey = snap ? (snap.visible ? 1 : 0) : -1;
  const lc = actor._liveClipCache;
  if (
    lc && Number.isFinite(gTimeNow) && lc.t === gTimeNow && lc.g === G &&
    lc.vo === verticalWallOnly && lc.sv === snapVisKey && lc.ua === useAimPoint &&
    ((lc.ox - _liveMuzzle.x) * (lc.ox - _liveMuzzle.x) + (lc.oy - _liveMuzzle.y) * (lc.oy - _liveMuzzle.y) + (lc.oz - _liveMuzzle.z) * (lc.oz - _liveMuzzle.z)) < 1e-4 &&
    // Same tick and (to float noise) the same ray only: 1 - 1e-7 is about 0.03 deg,
    // under 5 mm at 10 m, so an aim that moves across a wall edge is checked again.
    (lc.dx * dirX + lc.dy * dirY + lc.dz * dirZ) >= 1 - 1e-7
  ) {
    if (!lc.blocked && checkDist <= lc.cd) return false;
    if (lc.blocked && lc.hitDist < checkDist - 0.05) {
      const lipSafe = lc.ny < WALL_NORMAL_Y_MAX || verticalWallOnly || (snap && !snap.visible) || lc.hitDist < checkDist - 0.5;
      if (lipSafe) {
        if (snap) {
          if (lc.ny < WALL_NORMAL_Y_MAX) snap.aimRayClipsWall = true;
          if (lc.block >= 0) {
            snap.occluderBlock = lc.block;
            snap.occluderDist = lc.hitDist;
          }
        }
        return true;
      }
    }
  }

  _liveEnd.set(
    _liveMuzzle.x + dirX * checkDist,
    _liveMuzzle.y + dirY * checkDist,
    _liveMuzzle.z + dirZ * checkDist,
  );

  _liveHit.hit = false;
  _liveHit.dist = Infinity;
  _liveHit.block = -1;
  _liveHit.normal.set(0, 0, 0);
  _liveHit.point.set(0, 0, 0);

  const res = physics.segment(_liveMuzzle, _liveEnd, _liveHit, true) || _liveHit;
  const hitValid = Boolean(res.hit && Number.isFinite(res.dist) && res.dist < checkDist - 0.05);
  let blocked = false;
  let ny = 0;
  let hitBlock = -1;
  let hitDist = Infinity;
  if (hitValid) {
    ny = isFiniteVec(res.normal) ? Math.abs(res.normal.y) : 0;
    const floorRefY = isFiniteVec(snap?.pos) ? Math.min(actor.pos.y, snap.pos.y) : actor.pos.y;
    const earlyLedgeLip = res.dist < checkDist - 0.5 && isFiniteVec(res.point) && res.point.y > floorRefY + 0.15;
    blocked = verticalWallOnly ? (ny < WALL_NORMAL_Y_MAX) : (ny < WALL_NORMAL_Y_MAX || earlyLedgeLip || Boolean(snap && !snap.visible));
    hitDist = res.dist;
    if (Number.isInteger(res.block) && res.block >= 0) hitBlock = res.block;
    if (blocked && snap) {
      if (ny < WALL_NORMAL_Y_MAX) snap.aimRayClipsWall = true;
      if (hitBlock >= 0) {
        snap.occluderBlock = hitBlock;
        snap.occluderDist = hitDist;
      }
    }
  }
  if (Number.isFinite(gTimeNow)) {
    if (lc) {
      lc.t = gTimeNow; lc.g = G; lc.vo = verticalWallOnly; lc.sv = snapVisKey; lc.ua = useAimPoint;
      lc.ox = _liveMuzzle.x; lc.oy = _liveMuzzle.y; lc.oz = _liveMuzzle.z;
      lc.dx = dirX; lc.dy = dirY; lc.dz = dirZ;
      lc.cd = checkDist; lc.blocked = blocked; lc.hitDist = hitDist; lc.ny = ny; lc.block = hitBlock;
    } else {
      actor._liveClipCache = {
        t: gTimeNow, g: G, vo: verticalWallOnly, sv: snapVisKey, ua: useAimPoint,
        ox: _liveMuzzle.x, oy: _liveMuzzle.y, oz: _liveMuzzle.z,
        dx: dirX, dy: dirY, dz: dirZ,
        cd: checkDist, blocked, hitDist, ny, block: hitBlock,
      };
    }
  }
  return blocked;
}
