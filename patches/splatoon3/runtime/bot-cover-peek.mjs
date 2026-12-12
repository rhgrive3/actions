// Track B (Role 2) Unified Cover & Peek-Shoot-Hide Tactical Controller.
// Purely geometry-driven (uses G.level, G.physics, G.paint), zero stage/rule hardcoding,
// zero per-tick heap allocations, and strictly consumes Role 1's perception snapshot `snap`
// (never reads live `brain.target.pos`).

const FALL_DEATH_Y_DEFAULT = -1.5;
const BODY_RADIUS = 0.35;
const BODY_LIFT = 0.32;
const BODY_HEIGHT = 1.5;
const RIGHT_SHOULDER_CLEARANCE = 0.72;
const LEFT_SHOULDER_CLEARANCE = 0.88;
const MUZZLE_RIGHT_OFFSET = 0.26;
const MUZZLE_HEIGHT = 1.05;
const EYE_HEIGHT = 1.25;
const TARGET_CHEST_HEIGHT = 1.0;

// Module-level zero-allocation scratch objects.
const _probeA = { x: 0, y: 0, z: 0 };
const _probeB = { x: 0, y: 0, z: 0 };
const _bodyPos = { x: 0, y: 0, z: 0 };
const _leftEdge = { x: 0, y: 0, z: 0, hideX: 0, hideY: 0, hideZ: 0, valid: false, side: -1 };
const _rightEdge = { x: 0, y: 0, z: 0, hideX: 0, hideY: 0, hideZ: 0, valid: false, side: 1 };
const _candOut = { x: 0, y: 0, z: 0 };
const _bestPos = { x: 0, y: 0, z: 0 };
const _queryIds = [];
const _paintStats = { own: 0, enemy: 0, empty: 0, n: 0 };

function ensureCoverState(brain) {
  let st = brain._coverState;
  if (!st) {
    st = {
      state: 'OPEN',
      stateT: 0,
      lockT: 0,
      holdDuelLock: false,
      occluderBlock: -1,
      edgeSide: 1,
      flankTried: false,
      damagedEdgeSide: 0,
      damagedEdgeT: 0,
      scanCooldown: 0,
      scanTick: 0,
      hideX: 0, hideY: 0, hideZ: 0, hasHide: false,
      peekX: 0, peekY: 0, peekZ: 0, hasPeek: false,
      suppressFire: false,
      forceSquid: false,
      justTransitioned: false,
      preChargePeek: false,
      failedPeekBlock: -1,
      failedPeekCooldown: 0,
      rejectedPeekBlock: -1,
      rejectedPeekCooldown: 0,
      prevCharging: false,
      burstWindow: 0.95,
      lastBlockHit: -1,
    };
    brain._coverState = st;
  }
  return st;
}

function resetToOpen(st, clearLock = true) {
  st.state = 'OPEN';
  st.stateT = 0;
  if (clearLock) {
    st.lockT = 0;
    st.occluderBlock = -1;
  }
  st.holdDuelLock = false;
  st.flankTried = false;
  st.hasHide = false;
  st.hasPeek = false;
  st.suppressFire = false;
  st.forceSquid = false;
  st.justTransitioned = false;
  st.preChargePeek = false;
  return st;
}

export function resetCoverPeekState(brain, preserveCooldowns = false) {
  const st = brain?._coverState;
  if (!st) return;
  if (preserveCooldowns) {
    if (st.state !== 'OPEN' && st.occluderBlock >= 0) {
      st.rejectedPeekBlock = st.occluderBlock;
      st.rejectedPeekCooldown = Math.max(st.rejectedPeekCooldown || 0, 0.20);
    }
    resetToOpen(st, true);
  } else {
    st.rejectedPeekBlock = -1;
    st.rejectedPeekCooldown = 0;
    st.failedPeekBlock = -1;
    st.failedPeekCooldown = 0;
    st.damagedEdgeSide = 0;
    st.damagedEdgeT = 0;
    st.scanCooldown = 0;
    resetToOpen(st, true);
  }
}

function fallDeathY(G) {
  const y = G?.PLAYER?.fallDeathY;
  return Number.isFinite(y) ? y : FALL_DEATH_Y_DEFAULT;
}

function isFinitePos(p) {
  return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
}

function resolveThreatPos(snap) {
  if (!snap || snap.hasTarget === false) return null;
  const p = isFinitePos(snap.pos) ? snap.pos : (snap._hasSeenPos !== false && isFinitePos(snap.lastSeenPos) ? snap.lastSeenPos : null);
  return p;
}

function getWeaponRunner(actor) {
  return actor?.weaponRuntime || actor?.weaponRunner || null;
}

function isChargeWeaponProfile(profile, actor) {
  if (profile && 'isChargeWeapon' in profile) return Boolean(profile.isChargeWeapon);
  const fam = profile?.family || actor?.weapon?.behaviorKind || actor?.weapon?.kind;
  return fam === 'charger' || fam === 'splatling';
}

function burstWindowForProfile(profile, actor) {
  if (Number.isFinite(profile?.burstWindow) && profile.burstWindow > 0) {
    return Math.max(0.65, Math.min(1.30, profile.burstWindow));
  }
  const fam = profile?.family || actor?.weapon?.behaviorKind || actor?.weapon?.kind;
  if (fam === 'charger' || fam === 'stringer') return 0.55;
  if (fam === 'blaster') return 0.60;
  if (fam === 'splatling') return 0.95;
  return 0.65;
}

/**
 * Shared zero-alloc cover candidate scorer (usable by Role 2 and Role 4).
 * Returns finite score or -Infinity if rejected.
 */
export function scoreCoverSpot(G, actor, threatPos, px, py, pz, isHide, edgeDamaged = false, outPos = null, opts = null) {
  if (!G || !isFinitePos(actor?.pos) || !isFinitePos(threatPos)) return -Infinity;
  if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) return -Infinity;

  const level = G.level;
  const physics = G.physics;
  const fdy = fallDeathY(G);
  const maxDy = opts?.holdHighGround ? 0.45 : 0.65;

  // 1. Ground support & edge-drop rejection (endpoint + midpoint).
  let gy = py;
  let my = gy;
  if (level && typeof level.groundHeight === 'function') {
    gy = level.groundHeight(px, pz, py + 0.6);
    if (!Number.isFinite(gy) || gy === -Infinity || gy < fdy || Math.abs(gy - py) > maxDy) {
      return -Infinity;
    }
    const mx = (actor.pos.x + px) * 0.5;
    const mz = (actor.pos.z + pz) * 0.5;
    my = level.groundHeight(mx, mz, Math.max(py, gy) + 0.6);
    if (!Number.isFinite(my) || my === -Infinity || my < fdy || Math.abs(my - py) > maxDy + 0.35) {
      return -Infinity;
    }
  }
  const brain = opts?.brain;
  const hasWet = typeof brain?._wet === 'function';
  if (hasWet) {
    const mx = (actor.pos.x + px) * 0.5;
    const mz = (actor.pos.z + pz) * 0.5;
    if (
      brain._wet(px, pz, gy) ||
      brain._wet(mx, mz, my) ||
      brain._wet(px + 0.85, pz, gy) ||
      brain._wet(px - 0.85, pz, gy) ||
      brain._wet(px, pz + 0.85, gy) ||
      brain._wet(px, pz - 0.85, gy)
    ) {
      return -Infinity;
    }
  }

  // 2. Capsule clearance check.
  if (physics && typeof physics.bodyFits === 'function') {
    _bodyPos.x = px; _bodyPos.y = gy + 0.01; _bodyPos.z = pz;
    if (!physics.bodyFits(_bodyPos, BODY_RADIUS, BODY_LIFT, BODY_HEIGHT, false, 0.01)) {
      return -Infinity;
    }
  }

  // Threat horizontal unit vector from candidate to threat.
  const tdx = threatPos.x - px;
  const tdz = threatPos.z - pz;
  const tDist = Math.hypot(tdx, tdz);
  if (!Number.isFinite(tDist) || tDist < 0.25) return -Infinity;
  const tx = tdx / tDist;
  const tz = tdz / tDist;
  // Right-hand perpendicular in Three.js Y-up: right = (-tz, 0, tx).
  const rx = -tz;
  const rz = tx;

  // 3. LOS check: hide MUST block enemy LOS; peek MUST clear enemy LOS from muzzle & eye.
  if (physics && typeof physics.los === 'function') {
    _probeB.x = threatPos.x;
    _probeB.y = threatPos.y + TARGET_CHEST_HEIGHT;
    _probeB.z = threatPos.z;
    if (isHide) {
      _probeA.x = px; _probeA.y = gy + 1.15; _probeA.z = pz;
      if (physics.los(_probeA, _probeB)) return -Infinity;
    } else {
      // Eye LOS
      _probeA.x = px; _probeA.y = gy + EYE_HEIGHT; _probeA.z = pz;
      if (!physics.los(_probeA, _probeB)) return -Infinity;
      // Right-hand muzzle LOS
      _probeA.x = px + rx * MUZZLE_RIGHT_OFFSET + tx * 0.28;
      _probeA.y = gy + MUZZLE_HEIGHT;
      _probeA.z = pz + rz * MUZZLE_RIGHT_OFFSET + tz * 0.28;
      if (!physics.los(_probeA, _probeB)) return -Infinity;
    }
  }

  let score = 0;

  // 4. Paint quality (swim-hideable friendly ink bonus).
  if (G.paint && typeof G.paint.regionStats === 'function') {
    const st = G.paint.regionStats(px, gy, pz, 1.0, actor.team, _paintStats);
    if (st && st.n > 0) {
      score += (st.own || 0) * 3.5 + (st.empty || 0) * 1.0 - (st.enemy || 0) * 2.5;
    }
  }

  // 5. Escape clearance (avoid water/void edge traps behind or beside spot).
  if (level && typeof level.groundHeight === 'function') {
    const backY = level.groundHeight(px - tx * 1.5, pz - tz * 1.5, gy + 0.6);
    const backSafe = Number.isFinite(backY) && backY !== -Infinity && backY >= fdy && Math.abs(backY - gy) <= 1.2;
    score += backSafe ? 1.5 : -8.0;
    // Hard-reject outward water/void margin (0.9m further along travel vector)
    const adx = px - actor.pos.x;
    const adz = pz - actor.pos.z;
    const al = Math.hypot(adx, adz);
    if (al > 0.2) {
      const ox = px + (adx / al) * 0.9;
      const oz = pz + (adz / al) * 0.9;
      const outY = level.groundHeight(ox, oz, gy + 0.6);
      const outSafe = Number.isFinite(outY) && outY !== -Infinity && outY >= fdy && Math.abs(outY - gy) <= 1.2;
      if (!outSafe || (hasWet && brain._wet(ox, oz, gy))) return -Infinity;
    }
  }

  // 6. Right-shoulder preference for peeks.
  if (!isHide) {
    const relX = px - actor.pos.x;
    const relZ = pz - actor.pos.z;
    const rightDot = relX * rx + relZ * rz;
    if (rightDot > 0.1) score += 1.4;
  }

  // 7. Travel distance penalty (prefer immediate cover/edge).
  const distFromActor = Math.hypot(px - actor.pos.x, pz - actor.pos.z);
  score -= distFromActor * 0.45;

  // 8. Recently damaged edge penalty (encourages opposite-side flank).
  if (edgeDamaged) score -= 2.5;
  if (!Number.isFinite(score)) return -Infinity;

  if (outPos) {
    outPos.x = px;
    outPos.y = gy;
    outPos.z = pz;
  }
  return score;
}

/**
 * Projects G.level.blocks[blockId] OBB onto horizontal R = (-tz, 0, tx) (0 queryBlocks calls!)
 * and computes left-shoulder (`outLeft`, side=-1) and right-shoulder (`outRight`, side=+1)
 * peek & hide inset coordinates.
 */
function fillOccluderSide(out, side, clearance, cx, cz, ay, rx, rz, tx, tz, E, backAlong, frontAlong, hideInset, physics, threatPos) {
  if (!out) return;
  // side = +1 -> right-shoulder (+R), side = -1 -> left-shoulder (-R)
  const lat = side * (E + clearance);
  let px = cx + rx * lat + tx * backAlong;
  let pz = cz + rz * lat + tz * backAlong;
  // For deep blocks (e.g. fuel-hut), if standing behind the near face still clips the far corner,
  // advance along the flank toward the front corner so muzzle clears without overshooting outward.
  if (frontAlong !== backAlong && physics && typeof physics.los === 'function') {
    _probeA.x = px + rx * MUZZLE_RIGHT_OFFSET + tx * 0.28;
    _probeA.y = ay + MUZZLE_HEIGHT;
    _probeA.z = pz + rz * MUZZLE_RIGHT_OFFSET + tz * 0.28;
    _probeB.x = threatPos.x;
    _probeB.y = threatPos.y + TARGET_CHEST_HEIGHT;
    _probeB.z = threatPos.z;
    if (!physics.los(_probeA, _probeB)) {
      px = cx + rx * lat + tx * frontAlong;
      pz = cz + rz * lat + tz * frontAlong;
    }
  }
  out.x = px;
  out.y = ay;
  out.z = pz;
  out.hideX = cx + rx * (side * hideInset) + tx * backAlong;
  out.hideY = ay;
  out.hideZ = cz + rz * (side * hideInset) + tz * backAlong;
  out.side = side;
  out.valid = true;
}

export function computeOccluderPeekEdges(G, actor, threatPos, blockId, outLeft, outRight) {
  if (outLeft) outLeft.valid = false;
  if (outRight) outRight.valid = false;
  const b = G?.level?.blocks?.[blockId];
  if (!b || !b.solid || b.grate || b.rail || !isFinitePos(actor?.pos) || !isFinitePos(threatPos)) return false;
  // Ignore floor slabs that don't rise above waist height relative to actor.
  if (b.aabbMax && b.aabbMax.y < actor.pos.y + 0.75) return false;

  const tdx = threatPos.x - actor.pos.x;
  const tdz = threatPos.z - actor.pos.z;
  const tLen = Math.hypot(tdx, tdz);
  if (!Number.isFinite(tLen) || tLen < 0.25) return false;
  const tx = tdx / tLen;
  const tz = tdz / tLen;
  // Horizontal axes: T = (tx, 0, tz), R (right-shoulder) = (-tz, 0, tx), L (left-shoulder) = (tz, 0, -tx).
  const rx = -tz;
  const rz = tx;

  const ax0 = b.axes[0];
  const ax2 = b.axes[2];
  const hx = b.half.x;
  const hz = b.half.z;
  const E = Math.abs(ax0.x * rx + ax0.z * rz) * hx + Math.abs(ax2.x * rx + ax2.z * rz) * hz;
  const D = Math.abs(ax0.x * tx + ax0.z * tz) * hx + Math.abs(ax2.x * tx + ax2.z * tz) * hz;

  const cx = b.center.x;
  const cz = b.center.z;
  if (!Number.isFinite(E) || !Number.isFinite(D) || !Number.isFinite(cx) || !Number.isFinite(cz)) return false;
  const ay = actor.pos.y;
  const physics = G.physics;

  const backAlong = -(D + 0.72);
  const frontAlong = D > 0.6 ? D * 0.65 : backAlong;
  const hideInset = Math.max(0, E - 0.55);

  fillOccluderSide(outRight, 1, RIGHT_SHOULDER_CLEARANCE, cx, cz, ay, rx, rz, tx, tz, E, backAlong, frontAlong, hideInset, physics, threatPos);
  fillOccluderSide(outLeft, -1, LEFT_SHOULDER_CLEARANCE, cx, cz, ay, rx, rz, tx, tz, E, backAlong, frontAlong, hideInset, physics, threatPos);
  return true;
}

/**
 * Throttled nearby cover search (<= 5Hz staggered by actor.slot, max 6 blocks, max 4 candidates).
 * Called ONLY when entering HIDE with no known occluder block.
 */
function findNearbyCoverSpot(st, G, actor, threatPos, opts) {
  const level = G?.level;
  if (!level || typeof level.queryBlocks !== 'function') return false;
  if (st.scanCooldown > 0) return false;
  const slotMod = (actor.slot || 0) % 12;
  if (st.scanTick > 1 && (st.scanTick % 12) !== slotMod && st.hasHide) return false;
  st.scanCooldown = 0.20;

  const ax = actor.pos.x;
  const ay = actor.pos.y;
  const az = actor.pos.z;
  const tdx = threatPos.x - ax;
  const tdz = threatPos.z - az;
  const tLen = Math.hypot(tdx, tdz);
  if (tLen < 0.5) return false;
  const tx = tdx / tLen;
  const tz = tdz / tLen;

  const ids = level.queryBlocks(ax - 6, az - 6, ax + 6, az + 6, _queryIds);
  let bestScore = -Infinity;
  let bestBlock = -1;
  let checkedBlocks = 0;
  let evaluated = 0;

  for (let i = 0; i < ids.length && checkedBlocks < 6 && evaluated < 4; i++) {
    const bid = ids[i];
    if (bid === st.failedPeekBlock && (st.failedPeekCooldown || 0) > 0) continue;
    const b = level.blocks[bid];
    if (!b || !b.solid || b.grate || b.rail) continue;
    if (b.aabbMax.y < ay + 0.95 || b.aabbMin.y > ay + 0.65) continue;
    checkedBlocks++;

    const ax0 = b.axes[0];
    const ax2 = b.axes[2];
    const D = Math.abs(ax0.x * tx + ax0.z * tz) * b.half.x + Math.abs(ax2.x * tx + ax2.z * tz) * b.half.z;
    const hx = b.center.x - tx * (D + 0.72);
    const hz = b.center.z - tz * (D + 0.72);
    if (Math.hypot(hx - ax, hz - az) > 6.5) continue;

    evaluated++;
    const sc = scoreCoverSpot(G, actor, threatPos, hx, ay, hz, true, false, _candOut, opts);
    if (sc > bestScore) {
      bestScore = sc;
      bestBlock = bid;
      _bestPos.x = _candOut.x;
      _bestPos.y = _candOut.y;
      _bestPos.z = _candOut.z;
    }
  }

  if (bestBlock >= 0 && bestScore > -4.0) {
    st.occluderBlock = bestBlock;
    st.hideX = _bestPos.x;
    st.hideY = _bestPos.y;
    st.hideZ = _bestPos.z;
    st.hasHide = true;
    st.hasPeek = false;
    return true;
  }
  return false;
}

function selectPeekEdge(st, G, actor, threatPos, blockId, preferredSide, opts) {
  if (!computeOccluderPeekEdges(G, actor, threatPos, blockId, _leftEdge, _rightEdge)) {
    st.hasPeek = false;
    st.rejectedPeekBlock = blockId;
    st.rejectedPeekCooldown = 0.25;
    st.hasHide = false;
    return false;
  }
  const leftDmg = st.damagedEdgeSide === -1 && st.damagedEdgeT > 0;
  const rightDmg = st.damagedEdgeSide === 1 && st.damagedEdgeT > 0;

  const maxEdgeDistSq = 7.5 * 7.5;
  const leftNear = _leftEdge.valid && ((_leftEdge.x - actor.pos.x) ** 2 + (_leftEdge.z - actor.pos.z) ** 2) <= maxEdgeDistSq;
  const rightNear = _rightEdge.valid && ((_rightEdge.x - actor.pos.x) ** 2 + (_rightEdge.z - actor.pos.z) ** 2) <= maxEdgeDistSq;
  let scL = leftNear
    ? scoreCoverSpot(G, actor, threatPos, _leftEdge.x, _leftEdge.y, _leftEdge.z, false, leftDmg, _candOut, opts)
    : -Infinity;
  const ly = _candOut.y;
  let scR = rightNear
    ? scoreCoverSpot(G, actor, threatPos, _rightEdge.x, _rightEdge.y, _rightEdge.z, false, rightDmg, _candOut, opts)
    : -Infinity;
  const ry = _candOut.y;

  if (preferredSide === -1 && scL > -Infinity) scL += 0.85;
  if (preferredSide === 1 && scR > -Infinity) scR += 0.85;

  if (scR <= -4.0 && scL <= -4.0) {
    st.hasPeek = false;
    st.hasHide = false;
    st.rejectedPeekBlock = blockId;
    st.rejectedPeekCooldown = 0.25;
    return false;
  }
  if (st.rejectedPeekBlock === blockId) {
    st.rejectedPeekBlock = -1;
    st.rejectedPeekCooldown = 0;
  }
  let chosenHideX, chosenHideZ;
  if (scR >= scL) {
    st.edgeSide = 1;
    st.peekX = _rightEdge.x; st.peekY = ry; st.peekZ = _rightEdge.z;
    chosenHideX = _rightEdge.hideX; chosenHideZ = _rightEdge.hideZ;
  } else {
    st.edgeSide = -1;
    st.peekX = _leftEdge.x; st.peekY = ly; st.peekZ = _leftEdge.z;
    chosenHideX = _leftEdge.hideX; chosenHideZ = _leftEdge.hideZ;
  }
  st.hasPeek = true;
  const hideScore = scoreCoverSpot(G, actor, threatPos, chosenHideX, actor.pos.y, chosenHideZ, true, false, _candOut, opts);
  if (hideScore > -Infinity) {
    st.hideX = _candOut.x; st.hideY = _candOut.y; st.hideZ = _candOut.z;
    st.hasHide = true;
  } else {
    st.hasHide = false;
  }
  return true;
}

function steerToward(move, actor, tx, tz, stopRadius = 0.18) {
  if (!move || typeof move.set !== 'function' || !isFinitePos(actor?.pos) || !Number.isFinite(tx) || !Number.isFinite(tz)) return false;
  const dx = tx - actor.pos.x;
  const dz = tz - actor.pos.z;
  const d = Math.hypot(dx, dz);
  if (!Number.isFinite(d) || d <= stopRadius) {
    move.set(0, 0, 0);
    return true;
  }
  move.set(dx / d, 0, dz / d);
  return false;
}

/**
 * Unified 4-state Cover & Peek-Shoot-Hide tactical controller.
 * Consumes Role 1's `snap`, Role 3's `profile`, and optional `opts`
 * (`isRanked`, `isTowerRider`, `isObjectiveCarrier`, `holdHighGround`).
 * Mutates `move`, `it`, and `brain._coverState` in place with zero per-tick allocations.
 */
export function evaluateCoverPeek(brain, G, actor, dt, move, it, snap, profile = null, opts = null) {
  if (!brain || !actor) return null;
  const st = ensureCoverState(brain);

  // Hard bypass for Tower riders, objective carriers, or active nav stall recovery.
  if (opts?.isTowerRider || opts?.isObjectiveCarrier || (brain.noProg || 0) > 0.30) {
    const wasNonOpen = st.state !== 'OPEN';
    resetToOpen(st);
    st.justTransitioned = wasNonOpen;
    return st;
  }

  const threatPos = resolveThreatPos(snap);
  if (!threatPos || !isFinitePos(actor.pos) || !actor.alive || actor.superJumpState || actor.climbing) {
    return resetToOpen(st);
  }

  const step = Number.isFinite(dt) && dt > 0 ? dt : (1 / 60);
  st.scanTick = (st.scanTick + 1) | 0;
  st.scanCooldown = Math.max(0, st.scanCooldown - step);
  st.damagedEdgeT = Math.max(0, st.damagedEdgeT - step);
  if (st.damagedEdgeT <= 0) st.damagedEdgeSide = 0;
  st.failedPeekCooldown = Math.max(0, (st.failedPeekCooldown || 0) - step);
  if (st.failedPeekCooldown <= 0) st.failedPeekBlock = -1;
  st.rejectedPeekCooldown = Math.max(0, (st.rejectedPeekCooldown || 0) - step);
  if (st.rejectedPeekCooldown <= 0) st.rejectedPeekBlock = -1;
  const prevState = st.state;
  const prevStateT = st.stateT;
  st.stateT += step;
  st.suppressFire = false;
  st.forceSquid = false;
  st.justTransitioned = false;
  st.preChargePeek = false;

  const wr = getWeaponRunner(actor);
  const isCharge = isChargeWeaponProfile(profile, actor);
  const charging = Boolean(wr?.charging);
  const chargeVal = Number.isFinite(wr?.charge) ? wr.charge : 0;
  const isMagLoaded = Boolean((wr?.catalogState?.rounds ?? 0) > 0 && !charging && !wr?.streaming);
  const isMagPressed = Boolean(isMagLoaded && (wr?.catalogState?.pressed || actor._prevIntent?.fire));
  const hasStoredCharge = Boolean(isCharge && (wr?.catalogState?.stored || wr?.s3Stored));
  const isSplatanaCharging = Boolean(profile?.family === 'splatana' && charging);
  const _wParam = actor.weapon?.catalogRecord?.parameters?.WeaponParam;
  const _wId = String(actor.weapon?.id || '');
  const _wSrc = String(actor.weapon?.sourceMainActor || actor.weapon?.sourceActor || '');
  const _canSplatlingRecharge = (_wParam && typeof _wParam.EnableRecharge === 'boolean')
    ? _wParam.EnableRecharge
    : (_wId === 's3-spinner-downpour' || _wId === 's3-spinner-serein' || _wSrc === 'WeaponSpinnerDownpour' || _wSrc === 'WeaponSpinnerSerein');
  const isSplatlingRecharge = Boolean(profile?.family === 'splatling' && wr?.streaming && it?.fire && _canSplatlingRecharge);
  const _canKeepAnytime = Boolean(actor.weapon?.catalogRecord?.parameters?.WeaponKeepChargeParam?.EnableKeepChargeAnytime || _wId === 's3-spinner-serein' || _wSrc === 'WeaponSpinnerSerein');
  const enteringChargeKeep = Boolean(isCharge && (charging || (isSplatlingRecharge && _canKeepAnytime)) && it?.fire && it?.squid && actor.groundTeam === 1);
  const chargeProtected = (isCharge && charging) || hasStoredCharge || isSplatlingRecharge || isSplatanaCharging || isMagPressed;
  const justReleasedCharge = isCharge && !isMagLoaded && !hasStoredCharge && st.prevCharging && !charging;
  const brellaCanopyProtected = Boolean(opts?.brellaCanopyOpen);
  st.prevCharging = charging;

  const hpMax = G?.PLAYER?.hp || 100;
  const inkMax = G?.PLAYER?.inkMax || 100;
  const hpFrac = (Number.isFinite(actor.hp) ? actor.hp : hpMax) / hpMax;
  const inkFrac = (Number.isFinite(actor.ink) ? actor.ink : inkMax) / inkMax;
  const lastDmg = Number.isFinite(actor.lastDamage) ? actor.lastDamage : 99;
  const dist = Math.hypot(threatPos.x - actor.pos.x, threatPos.z - actor.pos.z);
  const dyThreat = threatPos.y - actor.pos.y;
  const sameFloorCqb = dist < 5.0 && Math.abs(dyThreat) < 0.85;
  const effRange = Number.isFinite(profile?.effectiveRange) && profile.effectiveRange > 0 ? profile.effectiveRange : 14;
  const isBrellaContinuous = Boolean(wr?.catalogState?.canopy?.continuous || actor.weapon?.catalogRecord?.sourceActor === 'WeaponShelterCompact' || actor.weapon?.sourceMainActor === 'WeaponShelterCompact' || actor.weapon?.catalogRecord?.parameters?.WeaponParam?.CanopyContinuous);
  const isBrellaShield = Boolean(profile?.family === 'brella' && !isBrellaContinuous && (wr?.catalogState?.canopy?.open || wr?.catalogState?.canopy?.preparing || wr?.catalogState?.canopyOpen || wr?.catalogState?.pending));
  const rangeExitMult = st.state === 'OPEN' ? 1.08 : 1.22;
  if (isBrellaShield || dist > effRange * rangeExitMult) {
    if (st.state !== 'OPEN') resetToOpen(st);
    return st;
  }

  const muzzleClear = snap.muzzleClear !== false;
  const aimClips = Boolean(snap.aimRayClipsWall);
  const canLob = Boolean(snap.canLobOverCover);
  const isLobOrBrawl = Boolean(profile?.isLobCapable || profile?.ballisticKind === 'lob' || profile?.ballisticKind === 'airburst');
  const isCloseMelee = Boolean((profile?.family === 'roller' || profile?.family === 'brush') && dist <= 7.5);
  const shotBlocked = !canLob && !isLobOrBrawl && (!muzzleClear || aimClips);
  // Allow lob/blaster weapons to peek out when neither direct muzzle nor lob arc can clear the wall
  const needPeekOut = !canLob && !isCloseMelee && !muzzleClear;
  const occluderBlock = Number.isInteger(snap.occluderBlock) && snap.occluderBlock >= 0 ? snap.occluderBlock : -1;
  if (occluderBlock >= 0) {
    if (st.occluderBlock !== occluderBlock) { st.hasPeek = false; st.hasHide = false; }
    st.occluderBlock = occluderBlock;
  }

  const isRanked = Boolean(opts?.isRanked);
  const minHold = 0.25;
  const maxHold = isRanked ? 0.55 : 0.85;
  const peekTimeout = 0.45;
  const lastSeenAge = Number.isFinite(snap.lastSeenAge) ? snap.lastSeenAge : 0;
  st.burstWindow = burstWindowForProfile(profile, actor);

  const peekCooldownActive = st.occluderBlock >= 0 && st.occluderBlock === st.failedPeekBlock && (st.failedPeekCooldown || 0) > 0;
  const rejectedCooldownActive = st.occluderBlock >= 0 && st.occluderBlock === st.rejectedPeekBlock && (st.rejectedPeekCooldown || 0) > 0;
  let flankFlipped = false;

  // ---------------- State Transitions & Actions ----------------
  const bombBusy = Boolean(brain._bombAim || brain._releaseBomb || it?.sub || (!it?.sub && (actor?._prevIntent?.sub || actor?.weaponRunner?.aimingSub)));
  const isStreaming = Boolean(wr?.streaming);

  if (st.state === 'OPEN') {
    st.lockT = Math.max(0, st.lockT - step * 0.5);
    if (occluderBlock < 0 && snap.visible && muzzleClear) {
      st.occluderBlock = -1;
    }
    // Never break open LOS on first sighting: only duck from OPEN when LOS is already broken
    // or when HP/ink are critically low. Normal peek-shoot-hide cycles flow via PEEK_OUT -> SHOOT -> HIDE.
    const wantPreChargeHide = !bombBusy && !isStreaming && !hasStoredCharge && isCharge && profile?.family !== 'stringer' && !charging && !isMagLoaded && !snap.visible && dist > 6.5 && inkFrac >= 0.25;
    const releasingProtectedCharge = Boolean(chargeProtected && it && !it.fire);
    const readyChargeNoHide = Boolean(isCharge && (hasStoredCharge || (charging && chargeVal >= 0.72)));
    const wantRecoveryHide = !isStreaming && !isLobOrBrawl && !sameFloorCqb && !releasingProtectedCharge && !readyChargeNoHide && (
      !snap.visible
        ? (hpFrac < 0.60 || inkFrac < 0.28)
        : ((hpFrac < 0.38 && lastDmg < 0.45) || inkFrac < 0.14)
    );

    if (wantPreChargeHide || (!shotBlocked && wantRecoveryHide)) {
      let haveHide = false;
      let triedPeekEdge = false;
      let peekEdgeOk = false;
      if (st.occluderBlock >= 0 && !peekCooldownActive && !rejectedCooldownActive) {
        triedPeekEdge = true;
        peekEdgeOk = selectPeekEdge(st, G, actor, threatPos, st.occluderBlock, st.edgeSide, opts);
        if (peekEdgeOk && st.hasHide) haveHide = true;
      }
      if (!haveHide) {
        haveHide = findNearbyCoverSpot(st, G, actor, threatPos, opts);
      }
      if (haveHide) {
        st.state = 'HIDE';
        st.stateT = 0;
        st.flankTried = false;
        steerToward(move, actor, st.hideX, st.hideZ, 0.22);
        if (it) {
          if (chargeProtected || (!bombBusy && isCharge && !isMagLoaded && inkFrac >= 0.25)) {
            it.fire = true;
            if (!hasStoredCharge && !enteringChargeKeep) it.squid = false;
          } else {
            it.fire = false;
            st.suppressFire = true;
            if (!bombBusy && actor.groundTeam === 1) { it.squid = true; st.forceSquid = true; }
          }
        }
      } else if (shotBlocked || (needPeekOut && isLobOrBrawl && isRanked)) {
        if (shotBlocked && it && !chargeProtected && !brellaCanopyProtected) {
          it.fire = false;
          st.suppressFire = true;
        }
        const canPeek = needPeekOut && !sameFloorCqb && st.occluderBlock >= 0 && !peekCooldownActive && (
          triedPeekEdge ? peekEdgeOk : (!rejectedCooldownActive && selectPeekEdge(st, G, actor, threatPos, st.occluderBlock, st.edgeSide, opts))
        );
        if (canPeek) {
          st.state = 'PEEK_OUT';
          st.stateT = 0;
          st.flankTried = false;
          steerToward(move, actor, st.peekX, st.peekZ, 0.20);
        } else if (triedPeekEdge && peekEdgeOk && !st.hasHide) {
          st.rejectedPeekBlock = st.occluderBlock;
          st.rejectedPeekCooldown = 0.25;
        }
      } else if (triedPeekEdge && peekEdgeOk && !st.hasHide) {
        st.rejectedPeekBlock = st.occluderBlock;
        st.rejectedPeekCooldown = 0.25;
      }
    } else if (shotBlocked || (needPeekOut && isLobOrBrawl && isRanked)) {
      // Direct-fire wall-clip or aim-ray corner-clip: suppress fire (except protected charge / open brella canopy).
      if (shotBlocked && it && !chargeProtected && !brellaCanopyProtected) {
        it.fire = false;
        st.suppressFire = true;
      }
      // Only enter PEEK_OUT when muzzle->target is genuinely occluded (not transient aim-ray clip).
      if (needPeekOut && !sameFloorCqb) {
        const blk = st.occluderBlock;
        if (blk >= 0 && !peekCooldownActive && !rejectedCooldownActive && selectPeekEdge(st, G, actor, threatPos, blk, st.edgeSide, opts)) {
          st.state = 'PEEK_OUT';
          st.stateT = 0;
          st.flankTried = false;
          steerToward(move, actor, st.peekX, st.peekZ, 0.20);
        } else if ((blk < 0 || peekCooldownActive) && move && typeof move.set === 'function') {
          // Safe fallback lateral step ONLY when occluder block id is unavailable (never override rejected ledges/water)
          const tdx = threatPos.x - actor.pos.x;
          const tdz = threatPos.z - actor.pos.z;
          const tl = Math.hypot(tdx, tdz) || 1;
          const rx = -tdz / tl;
          const rz = tdx / tl;
          const deathY = fallDeathY(G);
          const maxDy = opts?.holdHighGround ? 0.45 : 0.75;
          const level = G?.level;
          let chosenSide = 0;
          const hasGround = typeof level?.groundHeight === 'function';
          const hasWet = typeof brain._wet === 'function';
          if (hasGround || hasWet) {
            for (let attempt = 0; attempt < 2; attempt++) {
              const side = attempt === 0 ? st.edgeSide : -st.edgeSide;
              let sideOk = true;
              for (let di = 0; di < 3; di++) {
                const probeD = di === 0 ? 0.55 : di === 1 ? 1.1 : 1.6;
                const pxProbe = actor.pos.x + rx * side * probeD;
                const pzProbe = actor.pos.z + rz * side * probeD;
                if (hasWet && brain._wet(pxProbe, pzProbe, actor.pos.y)) {
                  sideOk = false;
                  break;
                }
                if (hasGround) {
                  const gy = level.groundHeight(pxProbe, pzProbe, actor.pos.y + 0.6);
                  if (!Number.isFinite(gy) || gy < deathY + 0.5 || Math.abs(gy - actor.pos.y) > maxDy) {
                    sideOk = false;
                    break;
                  }
                }
              }
              if (sideOk) {
                chosenSide = side;
                break;
              }
            }
          }
          if (chosenSide !== 0) {
            move.set(rx * chosenSide, 0, rz * chosenSide);
          }
        }
      }
    }
  } else if (st.state === 'HIDE') {
    if (isStreaming) {
      resetToOpen(st);
    } else {
    // If damaged while hiding behind this edge, flip to opposite edge immediately!
    if (lastDmg < 0.25 && st.stateT >= 0.05 && st.damagedEdgeT <= 0) {
      st.damagedEdgeSide = st.edgeSide;
      st.damagedEdgeT = 2.4;
      st.edgeSide = -st.edgeSide;
      if (st.occluderBlock >= 0 && !peekCooldownActive && !rejectedCooldownActive) {
        selectPeekEdge(st, G, actor, threatPos, st.occluderBlock, st.edgeSide, opts);
      }
    }

    const chargeReadyToPeek = isCharge && (hasStoredCharge || (charging && chargeVal >= 0.72));
    const recovered = (hpFrac >= 0.60 || st.stateT >= Math.min(maxHold, 0.32)) && inkFrac >= 0.28;
    const exitHide = st.stateT >= maxHold || chargeReadyToPeek || (st.stateT >= minHold && recovered && (!isCharge || isMagLoaded || hasStoredCharge || chargeVal >= 0.72));

    if (exitHide) {
      if (peekCooldownActive) {
        resetToOpen(st);
      } else {
        if (st.occluderBlock >= 0 && !st.hasPeek && !rejectedCooldownActive) {
          selectPeekEdge(st, G, actor, threatPos, st.occluderBlock, st.edgeSide, opts);
        }
        if (st.hasPeek) {
          st.state = 'PEEK_OUT';
          st.stateT = 0;
          st.flankTried = false;
          steerToward(move, actor, st.peekX, st.peekZ, 0.20);
          if (it && (chargeProtected || (!bombBusy && isCharge && !isMagLoaded))) {
            if (!(chargeProtected && muzzleClear && !aimClips && !it.fire)) {
              it.fire = true;
              st.preChargePeek = true;
            }
          }
        } else {
          resetToOpen(st);
        }
      }
    } else {
      if (st.hasHide) steerToward(move, actor, st.hideX, st.hideZ, 0.32);
      if (it) {
        if (chargeProtected || (!bombBusy && profile?.family === 'stringer') || (!bombBusy && isCharge && !isMagLoaded && inkFrac >= 0.25)) {
          // Charge-weapon safety: hold pre-charge behind cover until peeking out (refill in squid if low ink)
          it.fire = true;
          if (!hasStoredCharge && !enteringChargeKeep) it.squid = false;
        } else {
          it.fire = false;
          st.suppressFire = true;
          if (!bombBusy && actor.groundTeam === 1) {
            it.squid = true;
            st.forceSquid = true;
          }
        }
      }
    }
    }
  } else if (st.state === 'PEEK_OUT') {
    if (muzzleClear && !aimClips) {
      st.state = 'SHOOT';
      st.stateT = 0;
      st.flankTried = false;
      if (st.hasPeek) steerToward(move, actor, st.peekX, st.peekZ, 0.35);
    } else if (st.stateT >= peekTimeout) {
      if (!isRanked && !st.flankTried && st.occluderBlock >= 0 && lastSeenAge < 0.55) {
        // Flip to opposite edge once before releasing back to nav
        st.flankTried = true;
        st.damagedEdgeSide = st.edgeSide;
        st.damagedEdgeT = 2.0;
        st.edgeSide = -st.edgeSide;
        if (selectPeekEdge(st, G, actor, threatPos, st.occluderBlock, st.edgeSide, opts)) {
          st.stateT = 0;
          flankFlipped = true;
          steerToward(move, actor, st.peekX, st.peekZ, 0.20);
          if (it && chargeProtected) it.fire = true;
        } else {
          st.failedPeekBlock = st.occluderBlock;
          st.failedPeekCooldown = 1.2;
          resetToOpen(st, true);
        }
      } else {
        st.failedPeekBlock = st.occluderBlock;
        st.failedPeekCooldown = 1.2;
        resetToOpen(st, true);
      }
    } else {
      if (st.hasPeek) steerToward(move, actor, st.peekX, st.peekZ, 0.18);
      if (it && chargeProtected) {
        // Keep holding charge while stepping out so full charge is never released into wall
        it.fire = true;
      } else if (it && !canLob && !isLobOrBrawl && !brellaCanopyProtected) {
        it.fire = false;
        st.suppressFire = true;
      }
    }
  } else if (st.state === 'SHOOT') {
    if (sameFloorCqb) {
      resetToOpen(st);
    } else {
    const effectiveBurst = (hpFrac >= 0.78 && lastDmg >= 0.6 && !isCharge) ? Math.max(st.burstWindow, 0.95) : st.burstWindow;
    const releasingSplatlingStream = Boolean(profile?.family === 'splatling' && charging && !it?.fire);
    const driftedFromPeek = isRanked && !isCharge && (
      (st.hasPeek && Math.hypot(st.peekX - actor.pos.x, st.peekZ - actor.pos.z) > 4.5) ||
      (st.hasHide && Math.hypot(st.hideX - actor.pos.x, st.hideZ - actor.pos.z) > 5.5)
    );
    const burstExpired = isRanked && !isCharge
      ? (st.stateT >= st.burstWindow * 1.8 && (hpFrac < 0.72 || inkFrac < 0.35))
      : st.stateT >= st.burstWindow;
    const needDuck = !isStreaming && !releasingSplatlingStream && !chargeProtected && (
      st.stateT >= effectiveBurst ||
      burstExpired ||
      justReleasedCharge ||
      inkFrac < 0.22 ||
      (hpFrac < 0.55 && lastDmg < 0.35)
    );

    if (needDuck) {
      let haveHide = st.hasHide && Math.hypot(st.hideX - actor.pos.x, st.hideZ - actor.pos.z) <= 5.5;
      if (!haveHide) st.hasHide = false;
      if (!haveHide && st.occluderBlock >= 0 && !peekCooldownActive && !rejectedCooldownActive) {
        haveHide = selectPeekEdge(st, G, actor, threatPos, st.occluderBlock, st.edgeSide, opts)
          && st.hasHide
          && Math.hypot(st.hideX - actor.pos.x, st.hideZ - actor.pos.z) <= 5.5;
        if (!haveHide) st.hasHide = false;
      }
      if (!haveHide) {
        haveHide = findNearbyCoverSpot(st, G, actor, threatPos, opts);
      }
      if (haveHide) {
        st.state = 'HIDE';
        st.stateT = 0;
        steerToward(move, actor, st.hideX, st.hideZ, 0.22);
        if (it && !chargeProtected) {
          it.fire = false;
          st.suppressFire = true;
          if (!bombBusy && !isCharge && actor.groundTeam === 1) { it.squid = true; st.forceSquid = true; }
        }
      } else {
        resetToOpen(st);
      }
    } else if (shotBlocked || (needPeekOut && isLobOrBrawl && isRanked)) {
      if (shotBlocked && it && !chargeProtected && !brellaCanopyProtected) {
        it.fire = false;
        st.suppressFire = true;
      }
      if (st.occluderBlock >= 0 && !peekCooldownActive && !rejectedCooldownActive && selectPeekEdge(st, G, actor, threatPos, st.occluderBlock, st.edgeSide, opts)) {
        st.state = 'PEEK_OUT';
        st.stateT = 0;
        st.flankTried = false;
        steerToward(move, actor, st.peekX, st.peekZ, 0.20);
      } else {
        resetToOpen(st, false);
      }
    } else if (driftedFromPeek) {
      resetToOpen(st);
    } else if (st.hasPeek && (isCharge || !isRanked)) {
      // Hold within peekPos +/- 0.35m for charge weapons / turf (non-charge Ranked bots may advance to finish kills)
      const dx = st.peekX - actor.pos.x;
      const dz = st.peekZ - actor.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.35 && move && typeof move.set === 'function') {
        move.set(dx / d, 0, dz / d);
      }
    }
    }
  }

  // ---------------- Ranked Duel Lock (strictly bounded) ----------------
  st.justTransitioned = flankFlipped || (st.state !== prevState && (
    prevStateT >= 0.55 ||
    (prevState === 'HIDE' && st.state === 'PEEK_OUT') ||
    (prevState === 'SHOOT' && st.state === 'HIDE')
  ));
  const inCoverTransition = st.state === 'HIDE' || st.state === 'PEEK_OUT';
  if (inCoverTransition) {
    st.lockT += step;
  }
  st.holdDuelLock =
    inCoverTransition &&
    lastSeenAge <= 0.55 &&
    st.lockT <= 0.55 &&
    !opts?.isTowerRider &&
    !opts?.isObjectiveCarrier;

  return st;
}
