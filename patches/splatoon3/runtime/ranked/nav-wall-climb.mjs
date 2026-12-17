// Ranked wall-painting, squid climbing, ledge mantling, and accidental-climb guard.
// Pure runtime module: no THREE / DOM / Node dependencies, zero mutation of NavGraph.nodes.
// Native stages (G.level.native === true) are delegated exclusively to native-climb/drop/surge.

const CELL_SIZE = 4.0;
const CLIMB_MIN_RISE = 1.25;
const CLIMB_MAX_RISE = 4.5;
const FIRST_NORMAL_MAX_Y = 0.2;
const FIRST_NORMAL_DOT_MAX = -0.55; // Supports rotated OBOX stages (e.g. cargo) while > climbAttachDot (0.5)
const CONTINUITY_DOT_MIN = 0.95;
const DETACH_PUSH_DOT_MIN = 0.5;
const PAINT_PHASE_TIMEOUT = 2.0;
const APPROACH_STANCE_TIMEOUT = 1.2;
const TOTAL_CLIMB_TIMEOUT = 4.6;
const CLIMB_STALL_TIMEOUT = 1.2;
const MANTLE_TIMEOUT = 0.75;
const BLACKLIST_DURATION = 8.0;
const MAX_REPAINT_RETRIES = 2;

const _indexCache = new WeakMap();

// Lightweight Vector3-compatible scratch (no THREE import required).
function makeVec(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; },
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeHit() {
  return { hit: false, dist: 0, point: makeVec(), normal: makeVec(), block: -1, face: -1, u: 0, v: 0 };
}

function makeGroundHit() {
  return { hit: false, y: 0, normal: makeVec(0, 1, 0), block: -1, face: -1, u: 0, v: 0, center: false, grate: false };
}

// Module-level zero-allocation scratch objects.
const _sHit = makeHit();
const _sGround = makeGroundHit();
const _sOrigin = makeVec();
const _sDir = makeVec();
const _sInto = makeVec();
const _sNormal = makeVec();
const _sWallPt = makeVec();
const _sSpine = makeVec();
const _sProbe = makeVec();
const _sEye = makeVec();
const _sDelta = makeVec();

function cellKey(x, z) {
  const cx = Math.floor(x / CELL_SIZE) + 32768;
  const cz = Math.floor(z / CELL_SIZE) + 32768;
  return (cx * 65536) + cz;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function turnAngle(current, target, maxStep) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return current + clamp(d, -maxStep, maxStep);
}

function angleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function behaviorFamily(weapon) {
  const fam = weapon?.behaviorKind || (weapon?.kind === 'catalog' ? weapon?.modelKind : weapon?.kind) || 'shooter';
  if (fam === 'brush') return 'brush';
  if (fam === 'brella') return 'brella';
  return fam;
}

function isReadyPress(actor) {
  const wr = actor.weaponRunner;
  if (!wr) return !actor._prevIntent?.fire;
  return (wr.cooldown || 0) <= 1e-6 && !wr.catalogState?.pending && !actor._prevIntent?.fire;
}

/**
 * Strict wall climbability check: excludes unpaintable walls, glass/noPaint,
 * grates, rails, roofs, perches, hidden prop colliders, and tower sides.
 */
function isTrueSea(level, x, z, refY = 50, fallDeathY = -1.45) {
  if (!level || typeof level.groundHeight !== 'function') return false;
  // True sea = no floor (actor.js drowning also requires groundHeight ===
  // -Infinity); a finite low floor is a supported dry dock, not sea.
  void fallDeathY;
  const gy = level.groundHeight(x, z, refY + 0.6);
  return gy === -Infinity;
}

function nearTrueSea(level, x, z, r, refY = 50, fallDeathY = -1.45) {
  if (!level || typeof level.groundHeight !== 'function') return false;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    if (isTrueSea(level, x + Math.cos(a) * r, z + Math.sin(a) * r, refY, fallDeathY)) return true;
  }
  return false;
}

export function isClimbableWallFace(level, blockId, faceId, requireAtlas = true) {
  if (!level || faceId < 0 || blockId < 0) return false;
  const f = level.faces?.[faceId];
  const b = level.blocks?.[blockId];
  if (!f || !b) return false;
  if (f.wall !== true || f.paintable !== true) return false;
  if (requireAtlas && f.atlas === null) return false;
  if (!b.solid || b.grate || b.rail || b.roof || b.perch || b.hidden) return false;
  if (b.tag === 'ranked-tower' || b.tag === 'ranked-tower-pole') return false;
  return true;
}

/**
 * Lazily builds and caches (per NavGraph) a read-only spatial index of verified
 * paintable wall-climb edges without mutating nav.nodes.
 */
export function getWallClimbIndex(nav, level, physics, PLAYER) {
  if (!nav || !level || !physics || level.native) return null;
  if (!Array.isArray(nav.nodes) || !Array.isArray(nav.validIds) || !nav.cells) return null;
  const cached = _indexCache.get(nav);
  const hasAnyAtlas = Array.isArray(level.faces) && level.faces.some(f => f && f.atlas !== null);
  if (cached && cached.level === level && cached.requireAtlas === hasAnyAtlas) return cached;
  const requireAtlas = hasAnyAtlas;

  const radius = Number.isFinite(PLAYER?.radius) ? PLAYER.radius : 0.38;
  const height = Number.isFinite(PLAYER?.height) ? PLAYER.height : 1.45;
  const stepUp = Number.isFinite(PLAYER?.stepUp) ? PLAYER.stepUp : 0.35;
  const stepDown = Number.isFinite(PLAYER?.stepDown) ? PLAYER.stepDown : 0.45;
  const footRadius = Number.isFinite(PLAYER?.footRadius) ? PLAYER.footRadius : 0.24;
  const squidBodyLift = Number.isFinite(PLAYER?.squidBodyLift) ? PLAYER.squidBodyLift : 0.16;
  const squidHeight = Number.isFinite(PLAYER?.squidHeight) ? PLAYER.squidHeight : 0.55;
  const fallDeathY = Number.isFinite(PLAYER?.fallDeathY) ? PLAYER.fallDeathY : -1.45;

  const edges = [];
  const byLower = new Map();
  const byUpper = new Map();
  const cellGrid = new Map();
  const dirs4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const step = nav.step || 1.0;
  const ys = [];

  for (let idx = 0; idx < nav.validIds.length; idx++) {
    const lid = nav.validIds[idx];
    const lower = nav.nodes[lid];
    if (!lower || lower.y <= fallDeathY + 0.3) continue;

    for (let d = 0; d < 4; d++) {
      const jx = lower.ix + dirs4[d][0];
      const jz = lower.iz + dirs4[d][1];
      if (jx < 0 || jz < 0 || jx >= nav.nx || jz >= nav.nz) continue;
      const cell = nav.cells[jz * nav.nx + jx];
      if (!cell || !cell.length) continue;

      for (let ci = 0; ci < cell.length; ci++) {
        const uid = cell[ci];
        if (!nav.valid?.[uid]) continue;
        const upper = nav.nodes[uid];
        if (!upper) continue;
        const rise = upper.y - lower.y;
        if (rise <= CLIMB_MIN_RISE || rise > CLIMB_MAX_RISE) continue;
        const dx = upper.x - lower.x;
        const dz = upper.z - lower.z;
        const len = Math.hypot(dx, dz);
        if (len < 0.1 || len > step * 1.05) continue;

        _sDir.set(dx / len, 0, dz / len);
        _sOrigin.set(lower.x, lower.y + 0.3, lower.z);
        physics.raycast(_sOrigin, _sDir, len + 0.25, _sHit, false);
        if (!_sHit.hit) continue;
        if (Math.abs(_sHit.normal.y) >= FIRST_NORMAL_MAX_Y) continue;
        if (_sHit.normal.dot(_sDir) > FIRST_NORMAL_DOT_MAX) continue;
        if (!isClimbableWallFace(level, _sHit.block, _sHit.face, requireAtlas)) continue;

        _sNormal.copy(_sHit.normal);
        const nl = Math.hypot(_sNormal.x, _sNormal.z);
        if (nl < 1e-4) continue;
        _sNormal.set(_sNormal.x / nl, 0, _sNormal.z / nl);
        _sInto.set(-_sNormal.x, 0, -_sNormal.z);
        _sWallPt.copy(_sHit.point);
        _sSpine.set(_sWallPt.x + _sNormal.x * (radius + 0.04), lower.y, _sWallPt.z + _sNormal.z * (radius + 0.04));

        // Vertical continuity along -normal (handles rotated OBOX stages cleanly).
        ys.length = 0;
        for (let y = lower.y + 0.3; y < upper.y - 0.15; y += 0.4) ys.push(y);
        ys.push(upper.y - 0.08);
        const samples = [];
        let ok = true;
        for (let yi = 0; yi < ys.length; yi++) {
          _sProbe.set(_sSpine.x, ys[yi], _sSpine.z);
          physics.raycast(_sProbe, _sInto, radius + 0.35, _sHit, false);
          if (!_sHit.hit || !isClimbableWallFace(level, _sHit.block, _sHit.face, requireAtlas)
            || _sHit.normal.dot(_sNormal) < CONTINUITY_DOT_MIN) {
            ok = false;
            break;
          }
          samples.push({
            point: [_sHit.point.x, _sHit.point.y, _sHit.point.z],
            face: _sHit.face,
            block: _sHit.block,
            u: _sHit.u,
            v: _sHit.v,
          });
        }
        if (!ok || samples.length < 2) continue;

        // Grounded paint stance coordinates & cheap sea-hazard rejection BEFORE expensive bodyFits.
        const stanceDist = clamp((rise - 0.5) / Math.tan(0.85), 1.4, 3.6);
        const sx = _sWallPt.x + _sNormal.x * stanceDist;
        const sz = _sWallPt.z + _sNormal.z * stanceDist;
        // Exclude climb edges whose landing, stance, push-back, or mantle overshoot is over true sea.
        if (nearTrueSea(level, lower.x, lower.z, 0.95, lower.y, fallDeathY)
          || nearTrueSea(level, sx, sz, 0.95, lower.y, fallDeathY)
          || nearTrueSea(level, upper.x, upper.z, 0.95, upper.y, fallDeathY)
          || isTrueSea(level, sx + _sNormal.x * 1.0, sz + _sNormal.z * 1.0, lower.y, fallDeathY)
          || isTrueSea(level, lower.x + _sNormal.x * 1.0, lower.z + _sNormal.z * 1.0, lower.y, fallDeathY)
          || isTrueSea(level, upper.x - _sNormal.x * 0.9, upper.z - _sNormal.z * 0.9, upper.y, fallDeathY)
          || isTrueSea(level, upper.x - _sNormal.x * 1.4, upper.z - _sNormal.z * 1.4, upper.y, fallDeathY)) {
          continue;
        }

        // Vertical squid capsule clearance.
        for (let y = lower.y; y <= upper.y + 0.4; y += 0.3) {
          _sProbe.set(_sSpine.x, y, _sSpine.z);
          if (!physics.bodyFits(_sProbe, radius, squidBodyLift, squidHeight, true, 0.015)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;

        // Top ledge mantle clearance.
        for (let k = 1; k <= 4; k++) {
          const t = k / 4;
          _sProbe.set(
            _sSpine.x + (upper.x - _sSpine.x) * t,
            upper.y + 0.42,
            _sSpine.z + (upper.z - _sSpine.z) * t
          );
          if (!physics.bodyFits(_sProbe, radius, squidBodyLift, squidHeight, true, 0.015)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        for (let k = 0; k <= 4; k++) {
          const t = k / 4;
          const px = lower.x + (sx - lower.x) * t;
          const pz = lower.z + (sz - lower.z) * t;
          physics.groundProbe(px, lower.y, pz, stepUp, stepDown, footRadius, _sGround, false);
          if (!_sGround.hit || _sGround.grate || Math.abs(_sGround.y - lower.y) > 0.25) {
            ok = false;
            break;
          }
          _sProbe.set(px, lower.y + 0.01, pz);
          if (!physics.bodyFits(_sProbe, radius, stepUp, height, false, 0.015)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;

        _sEye.set(sx, lower.y + 1.05, sz);
        for (let si = 0; si < samples.length; si++) {
          const pt = samples[si].point;
          _sDelta.set(pt[0] - _sEye.x, pt[1] - _sEye.y, pt[2] - _sEye.z);
          const dl = Math.hypot(_sDelta.x, _sDelta.y, _sDelta.z);
          if (dl < 0.05) continue;
          _sDelta.multiplyScalar(1 / dl);
          physics.raycast(_sEye, _sDelta, dl - 0.05, _sHit, true);
          if (_sHit.hit) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;

        // Check if upper landing is a grate (so mantle can exit squid before touchdown).
        physics.groundProbe(upper.x, upper.y, upper.z, stepUp, stepDown, footRadius, _sGround, false);
        const upperGrate = !!(_sGround.hit && _sGround.grate);

        const edge = {
          id: edges.length,
          lowerId: lid,
          upperId: uid,
          lower: [lower.x, lower.y, lower.z],
          upper: [upper.x, upper.y, upper.z],
          rise,
          cost: len + rise * 1.6 + 3.2,
          wallPoint: [_sWallPt.x, _sWallPt.y, _sWallPt.z],
          normal: [_sNormal.x, 0, _sNormal.z],
          spine: [_sSpine.x, lower.y, _sSpine.z],
          paintStance: [sx, lower.y, sz],
          stanceDist,
          upperGrate,
          samples,
        };
        edges.push(edge);

        let lowList = byLower.get(lid);
        if (!lowList) { lowList = []; byLower.set(lid, lowList); }
        lowList.push(edge);

        let upList = byUpper.get(uid);
        if (!upList) { upList = []; byUpper.set(uid, upList); }
        upList.push(edge);

        const ck = cellKey(lower.x, lower.z);
        let cList = cellGrid.get(ck);
        if (!cList) { cList = []; cellGrid.set(ck, cList); }
        cList.push(edge);
      }
    }
  }

  const index = { level, requireAtlas, edges, byLower, byUpper, cellGrid };
  _indexCache.set(nav, index);
  return index;
}

/**
 * Finds the best verified paintable wall-climb edge between startId and goalId
 * using the 4m spatial cell grid. Returns null if no suitable edge exists.
 */
export function findWallClimbCandidate(nav, level, physics, PLAYER, startId, goalId, weaponRange = 12, mainSccMask = null, blacklist = null, nowT = 0) {
  const index = getWallClimbIndex(nav, level, physics, PLAYER);
  if (!index || !index.edges.length || startId < 0 || goalId < 0) return null;
  const start = nav.nodes[startId];
  const goal = nav.nodes[goalId];
  if (!start || !goal) return null;

  const maxRise = Math.max(1.8, (Number.isFinite(weaponRange) ? weaponRange : 12) * 0.78);
  const pad = 8.0;
  const minCx = Math.floor((Math.min(start.x, goal.x) - pad) / CELL_SIZE);
  const maxCx = Math.floor((Math.max(start.x, goal.x) + pad) / CELL_SIZE);
  const minCz = Math.floor((Math.min(start.z, goal.z) - pad) / CELL_SIZE);
  const maxCz = Math.floor((Math.max(start.z, goal.z) + pad) / CELL_SIZE);
  const goalIsolated = !!(mainSccMask && mainSccMask[goalId] !== 1);

  let best = null;
  let bestScore = Infinity;

  const minX = Math.min(start.x, goal.x) - pad;
  const maxX = Math.max(start.x, goal.x) + pad;
  const minZ = Math.min(start.z, goal.z) - pad;
  const maxZ = Math.max(start.z, goal.z) + pad;
  const cellCount = (maxCx - minCx + 1) * (maxCz - minCz + 1);

  if (cellCount > index.edges.length) {
    const bx0 = minCx * CELL_SIZE;
    const bx1 = (maxCx + 1) * CELL_SIZE;
    const bz0 = minCz * CELL_SIZE;
    const bz1 = (maxCz + 1) * CELL_SIZE;
    const allEdges = index.edges;
    for (let i = 0; i < allEdges.length; i++) {
      const e = allEdges[i];
      const lx = e.lower[0], lz = e.lower[2];
      if (lx < bx0 || lx >= bx1 || lz < bz0 || lz >= bz1) continue;
      if (e.rise > maxRise) continue;
      if (blacklist && (blacklist.get(e.id) || 0) > nowT) continue;
      if (mainSccMask && mainSccMask[e.lowerId] !== 1) continue;
      if (!goalIsolated && e.upper[1] > goal.y + 1.8 && goal.y <= start.y + 0.5) continue;

      const dStart = Math.hypot(lx - start.x, lz - start.z) + Math.abs(e.lower[1] - start.y) * 1.5;
      const dGoal = Math.hypot(goal.x - e.upper[0], goal.z - e.upper[2]) + Math.abs(goal.y - e.upper[1]) * 2.5;
      const score = dStart + e.cost + dGoal;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  for (let cz = minCz; cz <= maxCz; cz++) {
    for (let cx = minCx; cx <= maxCx; cx++) {
      const list = index.cellGrid.get(((cx + 32768) * 65536) + (cz + 32768));
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.rise > maxRise) continue;
        if (blacklist && (blacklist.get(e.id) || 0) > nowT) continue;
        if (mainSccMask && mainSccMask[e.lowerId] !== 1) continue;
        // Skip edges whose upper height overshoots the goal excessively unless goal is elevated.
        if (!goalIsolated && e.upper[1] > goal.y + 1.8 && goal.y <= start.y + 0.5) continue;

        const dStart = Math.hypot(e.lower[0] - start.x, e.lower[2] - start.z) + Math.abs(e.lower[1] - start.y) * 1.5;
        const dGoal = Math.hypot(goal.x - e.upper[0], goal.z - e.upper[2]) + Math.abs(goal.y - e.upper[1]) * 2.5;
        const score = dStart + e.cost + dGoal;
        if (score < bestScore) {
          bestScore = score;
          best = e;
        }
      }
    }
  }
  return best;
}

export function resetRankedWallClimbState(brain, preserveCooldown = false) {
  if (!brain) return;
  const leg = brain._rankedClimbLeg;
  const hasUntraversedClimbPath = Boolean(
    leg && Array.isArray(brain.path) && brain.path.length >= 2 && (
      !Number.isInteger(leg.upperIndex)
      || (
        (brain.pi ?? 0) <= leg.upperIndex
        && (
          !leg.edge
          || !Number.isInteger(leg.edge.lowerId)
          || !Number.isInteger(leg.edge.upperId)
          || (brain.path[leg.upperIndex - 1] === leg.edge.lowerId && brain.path[leg.upperIndex] === leg.edge.upperId)
        )
      )
    )
  );
  if (hasUntraversedClimbPath) {
    brain.path = null;
    brain.repath = 0;
    brain._rankedRouteHoldUntil = 0;
    if (brain._rankedRouteKind === 'climb') {
      brain._rankedRouteKind = 'shortest';
      brain._rankedAltRoute = false;
    }
  }
  brain._rankedWallClimb = null;
  brain._rankedClimbLeg = null;
  brain._rankedWallClimbActive = false;
  brain._navClimbIntent = false;
  if (!preserveCooldown) brain._accidentalClimbCd = 0;
}

function findFirstUnpaintedSample(edge, paint, team, minY = -Infinity) {
  if (!edge?.samples || !paint) return null;
  const own = team + 1;
  for (let i = 0; i < edge.samples.length; i++) {
    const s = edge.samples[i];
    if (s.point[1] >= minY && paint.sample(s.face, s.u, s.v) !== own) return s;
  }
  return null;
}

function liveWallUnpainted(actor, edge, G, PLAYER) {
  if (actor.pos.y >= edge.upper[1] - 0.45) return null;
  const radius = Number.isFinite(PLAYER?.radius) ? PLAYER.radius : 0.38;
  const own = actor.team + 1;
  _sInto.set(-edge.normal[0], 0, -edge.normal[2]);
  for (let k = 0; k < 2; k++) {
    const lift = k === 0 ? 0.3 : 0.85;
    const probeY = actor.pos.y + lift;
    if (probeY > edge.upper[1] - 0.06) continue;
    _sOrigin.set(actor.pos.x, probeY, actor.pos.z);
    G.physics.raycast(_sOrigin, _sInto, radius + 0.45, _sHit, false);
    if (_sHit.hit && _sHit.face >= 0 && Math.abs(_sHit.normal.y) < 0.25
      && _sHit.point.y <= edge.upper[1] - 0.06
      && isClimbableWallFace(G.level, _sHit.block, _sHit.face, false)
      && G.paint.sample(_sHit.face, _sHit.u, _sHit.v) !== own) {
      return { point: [_sHit.point.x, _sHit.point.y, _sHit.point.z], face: _sHit.face, u: _sHit.u, v: _sHit.v };
    }
  }
  return null;
}

function applyWeaponWallFire(actor, it, aimed, ink) {
  if (!aimed || ink <= 8) {
    it.fire = false;
    return;
  }
  const w = actor.weapon;
  const fam = behaviorFamily(w);
  const wr = actor.weaponRunner;

  if (wr?.s3ShooterCancelMain) {
    it.fire = false;
    return;
  }
  if (fam === 'charger' || fam === 'stringer' || fam === 'splatana') {
    const pencil = w?.sourceMainActor === 'WeaponChargerPencil';
    if (pencil && (wr?.catalogState?.rounds || 0) > 0) {
      it.fire = isReadyPress(actor);
    } else if (wr?.charging) {
      const releaseAt = fam === 'splatana' ? 0.4 : 0.48;
      it.fire = wr.charge < releaseAt;
    } else {
      it.fire = isReadyPress(actor);
    }
    return;
  }
  if (fam === 'splatling') {
    if (wr?.streaming) it.fire = false;
    else if (wr?.charging) it.fire = wr.charge < 0.45;
    else it.fire = true;
    return;
  }
  if (fam === 'roller' || fam === 'brush') {
    it.fire = isReadyPress(actor);
    return;
  }
  if (fam === 'brella') {
    it.fire = isReadyPress(actor);
    return;
  }
  it.fire = true;
}

function blacklistEdge(brain, edgeId, nowT) {
  if (!brain._rankedClimbBlacklist) brain._rankedClimbBlacklist = new Map();
  brain._rankedClimbBlacklist.set(edgeId, nowT + BLACKLIST_DURATION);
}

function abortWallClimb(brain, edge, nowT, pushNormal = false) {
  if (edge) blacklistEdge(brain, edge.id, nowT);
  const it = brain.a?.intent;
  if (it) {
    it.fire = false;
    it.squid = false;
    it.jump = false;
    if (pushNormal && edge?.normal) {
      it.move.set(edge.normal[0], 0, edge.normal[2]);
      if (brain.a?.grounded && typeof brain._edgeGuard === 'function') {
        brain._edgeGuard(brain.a, it.move);
      } else if (brain.a && !brain.a.grounded) {
        it.move.set(0, 0, 0);
      }
    }
  }
  brain._rankedWallClimb = null;
  brain._rankedClimbLeg = null;
  brain._rankedWallClimbActive = false;
  brain._navClimbIntent = false;
  brain.path = null;
  brain.repath = 0;
}

/**
 * State machine for Ranked wall-painting, squid climbing, and ledge mantling.
 * Returns true when this controller owns the actor's intents for the current tick.
 */
export function updateRankedWallClimb(brain, G, dt, PLAYER = null) {
  const a = brain?.a;
  if (!G?.level || G.level.native || !a?.alive || a.superJumpState || a.specialActive) {
    if (brain?._rankedWallClimb || brain?._rankedWallClimbActive) resetRankedWallClimbState(brain);
    return false;
  }

  const it = a.intent;
  const nowT = Number.isFinite(G.time) ? G.time : (Number.isFinite(brain.t) ? brain.t : 0);
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
  const P = PLAYER || { radius: 0.38 };

  if (brain._accidentalClimbCd > 0) {
    brain._accidentalClimbCd = Math.max(0, brain._accidentalClimbCd - safeDt);
  }

  // Case A: Incidental wall attachment (actor entered climbing without a planned climb leg).
  // Never sets _navClimbIntent = true (reserved strictly for planned climbs).
  if (!brain._rankedWallClimb && !brain._rankedClimbLeg) {
    if (!a.climbing) {
      brain._rankedWallClimbActive = false;
      brain._navClimbIntent = false;
      brain._incidentalClimbT = 0;
      return false;
    }
    const nextNode = brain.path && brain.pi < brain.path.length ? G.nav?.nodes?.[brain.path[brain.pi]] : null;
    const nx = a.wallN?.x || 0, nz = a.wallN?.z || 0;
    const nl = Math.hypot(nx, nz);
    let aligned = false;
    if (nextNode && nl > 1e-4) {
      const toX = nextNode.x - a.pos.x, toZ = nextNode.z - a.pos.z;
      const toL = Math.hypot(toX, toZ);
      aligned = toL < 0.25 || ((toX * (-nx) + toZ * (-nz)) / (toL * nl)) > 0.25;
    }
    const goalHigher = !!(nextNode && nextNode.y > a.pos.y + 0.5 && aligned);
    if (!brain._incidentalClimbT) {
      brain._incidentalClimbLastY = a.pos.y;
      brain._incidentalClimbStallT = 0;
    } else if (a.pos.y > (brain._incidentalClimbLastY ?? a.pos.y) + 0.12) {
      brain._incidentalClimbLastY = a.pos.y;
      brain._incidentalClimbStallT = 0;
    } else {
      brain._incidentalClimbStallT = (brain._incidentalClimbStallT || 0) + safeDt;
    }
    brain._incidentalClimbT = (brain._incidentalClimbT || 0) + safeDt;
    if (goalHigher && (brain._accidentalClimbCd || 0) <= 0
      && brain._incidentalClimbT <= 0.45 && (brain._incidentalClimbStallT || 0) <= 0.22) {
      brain._rankedWallClimbActive = true;
      brain._navClimbIntent = false;
      it.fire = false;
      it.sub = false;
      it.special = false;
      it.jump = false;
      it.squid = true;
      const dnl = nl || 1;
      it.move.set(-nx / dnl, 0, -nz / dnl);
      return true;
    }
    // Unintended wall cling: detach cleanly without 30Hz squid<->kid flapping.
    // When dry land exists behind +wallN, pushing away in squid form triggers native
    // climbExit (0.3s, actor.js:644-648) with 0 form flips; over water, drop to kid + edgeGuard.
    brain._rankedWallClimbActive = false;
    brain._navClimbIntent = false;
    brain._incidentalClimbT = 0;
    brain._incidentalClimbStallT = 0;
    brain._accidentalClimbCd = 0.65;
    it.fire = false;
    it.jump = false;
    it.sub = false;
    it.special = false;
    brain._bombAim = false;
    const fallDeathY = Number.isFinite(P?.fallDeathY) ? P.fallDeathY : -1.45;
    const safePushBack = nl > 1e-4
      && !isTrueSea(G.level, a.pos.x + (nx / nl) * 1.2, a.pos.z + (nz / nl) * 1.2, a.pos.y, fallDeathY);
    if (nl > 1e-4) {
      it.move.set(nx / nl, 0, nz / nl);
      if (typeof brain._edgeGuard === 'function') brain._edgeGuard(a, it.move);
    }
    const mh = Math.hypot(it.move.x, it.move.z);
    const detachPush = nl > 1e-4 && mh > 0.01 && ((it.move.x * nx + it.move.z * nz) / (mh * nl)) > DETACH_PUSH_DOT_MIN;
    it.squid = safePushBack && detachPush && a.form === 'squid';
    return true;
  }

  const leg = brain._rankedClimbLeg;
  const edge = brain._rankedWallClimb?.edge || (leg?.edge ?? (leg?.samples ? leg : null));
  if (!edge) {
    resetRankedWallClimbState(brain);
    return false;
  }

  // Already reached top landing: finish cleanly.
  const distUpper = Math.hypot(a.pos.x - edge.upper[0], a.pos.z - edge.upper[2]);
  if (a.grounded && Math.abs(a.pos.y - edge.upper[1]) <= 0.4 && distUpper <= 0.95) {
    if (leg && Number.isInteger(leg.upperIndex) && brain.path) {
      brain.pi = Math.min(brain.path.length, leg.upperIndex + 1);
    }
    brain._rankedWallClimb = null;
    brain._rankedClimbLeg = null;
    brain._rankedWallClimbActive = false;
    brain._navClimbIntent = false;
    brain.noProg = 0;
    return false;
  }

  // Wait until close enough to the wall base (both horizontally and vertically) before taking ownership.
  const distLower = Math.hypot(a.pos.x - edge.lower[0], a.pos.z - edge.lower[2]);
  if (!brain._rankedWallClimb && !a.climbing
    && (distLower > (edge.stanceDist || 2.0) + 0.8 || Math.abs(a.pos.y - edge.lower[1]) > 1.2)) {
    brain._rankedWallClimbActive = false;
    brain._navClimbIntent = false;
    return false;
  }
  if (brain._rankedWallClimb && !a.climbing && brain._rankedWallClimb.phase !== 'LEDGE_MANTLE'
    && distLower > (edge.stanceDist || 2.0) + 3.0) {
    resetRankedWallClimbState(brain);
    return false;
  }

  let st = brain._rankedWallClimb;
  if (!st || st.edge !== edge) {
    st = brain._rankedWallClimb = {
      edge,
      phase: 'APPROACH_STANCE',
      totalT: 0,
      paintT: 0,
      approachT: 0,
      stallT: 0,
      mantleT: 0,
      lastY: a.pos.y,
      wasClimbing: !!a.climbing,
      repaintCount: 0,
      swimEntered: false,
    };
  }

  st.totalT += safeDt;
  if (a.pos.y > st.lastY + 0.12) {
    st.lastY = a.pos.y;
    st.stallT = 0;
  } else if (st.phase === 'SWIM_CLIMB') {
    st.stallT += safeDt;
  }

  // Emergency combat abort: visible close enemy actively damaging us.
  const enemy = brain.target;
  if (enemy?.alive && brain.seeTimer > 1 + 1e-9 && !(typeof brain._targetHidden === 'function' && brain._targetHidden()) && a.lastDamage < 0.4) {
    const ed = Math.hypot(enemy.pos.x - a.pos.x, enemy.pos.z - a.pos.z);
    const combatAbortDist = (!a.climbing && st.phase !== 'LEDGE_MANTLE') ? 10.0 : 7.0;
    if (ed < combatAbortDist) {
      abortWallClimb(brain, edge, nowT, true);
      return false;
    }
  }

  // Global & stall timeouts.
  if (st.totalT > TOTAL_CLIMB_TIMEOUT || st.stallT > CLIMB_STALL_TIMEOUT) {
    abortWallClimb(brain, edge, nowT, true);
    return false;
  }

  brain._rankedWallClimbActive = true;
  brain._navClimbIntent = true;
  brain.noProg = 0;
  it.fire = false;
  it.squid = false;
  it.jump = false;
  it.sub = false;
  it.special = false;
  it.move.set(0, 0, 0);

  // Detect transition from climbing -> airborne ledge pop (must be near top AND airborne/climbExit).
  if (st.wasClimbing && !a.climbing) {
    if (a.pos.y >= edge.upper[1] - 0.65 && (a.climbExit > 0 || !a.grounded)) {
      st.phase = 'LEDGE_MANTLE';
      st.mantleT = 0;
    }
  }
  st.wasClimbing = !!a.climbing;

  // Phase: LEDGE_MANTLE
  if (st.phase === 'LEDGE_MANTLE') {
    st.mantleT += safeDt;
    if (st.mantleT > MANTLE_TIMEOUT) {
      abortWallClimb(brain, edge, nowT, false);
      return false;
    }
    const mx = edge.upper[0] - a.pos.x;
    const mz = edge.upper[2] - a.pos.z;
    const ml = Math.hypot(mx, mz);
    if (ml > 0.05) it.move.set(mx / ml, 0, mz / ml);
    else it.move.set(-edge.normal[0], 0, -edge.normal[2]);
    if (a.grounded && typeof brain._edgeGuard === 'function') brain._edgeGuard(a, it.move);
    const fallDeathY = Number.isFinite(P?.fallDeathY) ? P.fallDeathY : -1.45;
    const mantleWaterAhead = isTrueSea(G.level, a.pos.x + it.move.x * 1.4, a.pos.z + it.move.z * 1.4, edge.upper[1], fallDeathY);
    // Avoid falling through a grate or overshooting into water at the top landing.
    it.squid = !(edge.upperGrate || a.ground?.grate || mantleWaterAhead);
    if (mantleWaterAhead) it.move.set(it.move.x * 0.4, 0, it.move.z * 0.4);
    if (a.grounded && a.pos.y >= edge.upper[1] - 0.5) {
      if (leg && Number.isInteger(leg.upperIndex) && brain.path) {
        brain.pi = Math.min(brain.path.length, leg.upperIndex + 1);
      }
      brain._rankedWallClimb = null;
      brain._rankedClimbLeg = null;
      brain._rankedWallClimbActive = false;
      brain._navClimbIntent = false;
      return false;
    }
    return true;
  }

  // Check ink coverage along vertical wall samples.
  const minSampleY = a.climbing ? a.pos.y + 0.15 : -Infinity;
  let missing = findFirstUnpaintedSample(edge, G.paint, a.team, minSampleY);
  if (!missing && a.climbing) {
    missing = liveWallUnpainted(a, edge, G, P);
  }

  if (missing) {
    if (st.phase === 'SWIM_CLIMB') {
      if (st.repaintCount >= MAX_REPAINT_RETRIES) {
        abortWallClimb(brain, edge, nowT, true);
        return false;
      }
      st.repaintCount++;
      st.swimEntered = false;
    }
    if (a.ink < 8) {
      // Do not blacklist a climbable wall merely because the bot arrived low on ink.
      resetRankedWallClimbState(brain, true);
      return false;
    }
    st.paintT += safeDt;
    if (st.paintT > PAINT_PHASE_TIMEOUT) {
      abortWallClimb(brain, edge, nowT, true);
      return false;
    }

    // Desired stance distance adapted to weapon range.
    const wRange = typeof brain._range === 'function' ? brain._range() : (a.weapon?.range || 12);
    const wantDist = clamp(wRange * 0.42, 1.2, Math.min(edge.stanceDist || 3.4, Math.max(1.4, wRange * 0.72)));
    const sx = edge.wallPoint[0] + edge.normal[0] * wantDist;
    const sz = edge.wallPoint[2] + edge.normal[2] * wantDist;
    const dStanceX = sx - a.pos.x;
    const dStanceZ = sz - a.pos.z;
    const dStance = Math.hypot(dStanceX, dStanceZ);

    st.phase = dStance > 0.65 ? 'APPROACH_STANCE' : 'PAINT_WALL';
    if (st.phase === 'APPROACH_STANCE') {
      st.approachT = (st.approachT || 0) + safeDt;
      if (st.approachT > APPROACH_STANCE_TIMEOUT) {
        abortWallClimb(brain, edge, nowT, true);
        return false;
      }
    }
    if (dStance > 0.22) {
      it.move.set(dStanceX / dStance, 0, dStanceZ / dStance);
      if (a.grounded && typeof brain._edgeGuard === 'function') brain._edgeGuard(a, it.move);
    }

    // Aim directly at the unpainted wall sample with smooth turn rate.
    const ax = missing.point[0] - a.pos.x;
    const ay = missing.point[1] - (a.pos.y + 1.05);
    const az = missing.point[2] - a.pos.z;
    const flat = Math.hypot(ax, az);
    const targetYaw = Math.atan2(ax, az);
    const fam = behaviorFamily(a.weapon);
    const pitchLead = (fam === 'roller' || fam === 'brush') && ay > 0.35 ? clamp(flat * 0.055, 0, 0.16) : 0;
    const targetPitch = clamp(Math.atan2(ay, Math.max(0.25, flat)) + pitchLead, -0.6, 0.98);
    const maxStep = 8.0 * safeDt;
    brain.aimYaw = turnAngle(Number.isFinite(brain.aimYaw) ? brain.aimYaw : a.yaw, targetYaw, maxStep);
    brain.aimPitch = turnAngle(Number.isFinite(brain.aimPitch) ? brain.aimPitch : 0, targetPitch, maxStep);
    a.aimYaw = brain.aimYaw;
    a.aimPitch = brain.aimPitch;

    const cp = Math.cos(a.aimPitch);
    const aimDist = Math.max(0.8, Math.hypot(flat, ay));
    if (a.aimPoint?.set) {
      a.aimPoint.set(
        a.pos.x + Math.sin(a.aimYaw) * cp * aimDist,
        a.pos.y + 1.05 + Math.sin(a.aimPitch) * aimDist,
        a.pos.z + Math.cos(a.aimYaw) * cp * aimDist
      );
    }

    const yawErr = Math.abs(angleDiff(a.aimYaw, targetYaw));
    const pitchErr = Math.abs(a.aimPitch - targetPitch);
    const aimed = yawErr < 0.35 && pitchErr < 0.35;
    applyWeaponWallFire(a, it, aimed && dStance <= Math.max(1.8, wRange * 0.8), a.ink);
    it.squid = false;
    return true;
  }

  // All vertical samples are painted with own ink -> SWIM_CLIMB.
  if (st.phase !== 'SWIM_CLIMB') {
    st.phase = 'SWIM_CLIMB';
    st.stallT = 0;
  }

  it.fire = false;
  it.jump = false; // Never hold jump during normal climb (prevents unintended Squid Surge charge).

  // Keep lateral alignment on spine while pushing firmly into -normal (into > 0.5).
  const nx = edge.normal[0];
  const nz = edge.normal[2];
  const dxSpine = edge.spine[0] - a.pos.x;
  const dzSpine = edge.spine[2] - a.pos.z;
  const distToSpine = Math.hypot(dxSpine, dzSpine);
  const dotN = dxSpine * nx + dzSpine * nz;
  const sideX = dxSpine - nx * dotN;
  const sideZ = dzSpine - nz * dotN;

  // Avoid dry-ground squid while still approaching the painted wall base.
  it.squid = !(!a.climbing && distToSpine > 0.65 && a.groundTeam !== 1);
  if (it.squid && !st.swimEntered) {
    // Single-frame form-stability bypass only on the actual tick squid entry is requested.
    a._s3BotFormIntentBypass = true;
    st.swimEntered = true;
  }

  if (!a.climbing && a.pos.y < edge.upper[1] - 0.35 && distToSpine > 0.35) {
    it.move.set(dxSpine / distToSpine, 0, dzSpine / distToSpine);
    if (a.grounded && typeof brain._edgeGuard === 'function') brain._edgeGuard(a, it.move);
  } else {
    const mx = -nx + sideX * 2.5;
    const mz = -nz + sideZ * 2.5;
    const ml = Math.hypot(mx, mz) || 1;
    it.move.set(mx / ml, 0, mz / ml);
  }
  return true;
}
