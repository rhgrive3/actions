// Pure runtime Ranked route selection module (no THREE / DOM / Node imports).
// Implements Phase 2 settled architecture: Pre-scored K=2 (P0 + best single
// dynamically probed via-waypoint or prebaked climb candidate, max 3 A*/plan),
// short-distance & urgency short-circuiting, legal-only multi-factor scoring,
// global per-tick A* budget compliance, and route-switching hysteresis.

const ordinaryNativeEdge = edge => edge.climb?.kind !== 'approach' && edge.climb?.kind !== 'gap-jump';

function canTraverseNativeApproach(actor) {
  if (actor?.weaponId !== 'shooter') return false;
  const points = actor.s3?.abilityPoints;
  if (!points) return true;
  for (const key in points) if (Object.hasOwn(points, key) && points[key] !== 0) return false;
  return true;
}

const SHORT_DIST_CUTOFF = 14.0;
const COLLECT_DIST_CUTOFF = 24.0;
const SHORT_COST_CUTOFF = 15.0;
const URGENCY_CUTOFF = 0.85;
const MAX_DETOUR_RATIO = 1.45;
const MAX_GEOM_DETOUR_RATIO = 1.60;
const MIN_LATERAL_SEPARATION = 4.5;
const MAX_EDGE_JACCARD = 0.72;
const ALT_IMPROVEMENT_RATIO = 0.88; // >= 12% score improvement required over P0
const ROUTE_HOLD_SECONDS = 1.8;
const HOLD_GOAL_MOVE_LIMIT = 2.5;
const THREAT_MEMORY_SECONDS = 4.0;
const THREAT_MAX_DIST = 18.0;
const ALLY_CELL_SIZE = 3.0;
const PAINT_SAMPLES_PER_CANDIDATE = 3;
const LOS_BUDGET_PER_CANDIDATE = 3;

const _paintScratch = { own: 0, enemy: 0, empty: 0, n: 0 };
const _losA = { x: 0, y: 0, z: 0 };
const _losB = { x: 0, y: 0, z: 0 };
const _probePos = { x: 0, y: 0, z: 0 };

// Legal teammate death memory keyed per G object (tracks only same-team alive->dead).
const _allyDeathBook = new WeakMap();
// Per-NavGraph water/cliff-edge risk mask (0=inland safe, 1=near water/narrow, 2=cliff edge).
const _waterRiskCache = new WeakMap();
const _WATER_DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071],
];

function getWaterRiskMask(nav, level) {
  if (!nav?.nodes?.length || !level || typeof level.groundHeight !== 'function') return null;
  let mask = _waterRiskCache.get(nav);
  if (!mask || mask.length !== nav.nodes.length) {
    mask = new Uint8Array(nav.nodes.length);
    mask.fill(255); // 255 = uncomputed sentinel (lazy per-node evaluation avoids >100ms startup freeze)
    _waterRiskCache.set(nav, mask);
  }
  return mask;
}

function getWaterRiskAt(mask, nav, level, nodeId, fallDeathY = -1.45) {
  if (!mask || nodeId < 0 || nodeId >= mask.length) return 0;
  const cached = mask[nodeId];
  if (cached !== 255) return cached;
  const valid = nav.valid;
  if (valid && !valid[nodeId]) {
    mask[nodeId] = 0;
    return 0;
  }
  const n = nav.nodes[nodeId];
  if (!n) {
    mask[nodeId] = 0;
    return 0;
  }
  let risk = 0;
  for (let d = 0; d < 8; d++) {
    const dx = _WATER_DIRS[d][0];
    const dz = _WATER_DIRS[d][1];
    const gyNear = level.groundHeight(n.x + dx * 1.25, n.z + dz * 1.25, n.y + 0.6);
    // Finite low floors are supported dry ground (actor.js drowning needs
    // groundHeight === -Infinity); only floorless probes are water risk.
    void fallDeathY;
    if (gyNear === -Infinity) {
      risk = 2;
      break;
    }
    if (risk < 1) {
      const gyFar = level.groundHeight(n.x + dx * 2.1, n.z + dz * 2.1, n.y + 0.6);
      if (gyFar === -Infinity) risk = 1;
    }
  }
  mask[nodeId] = risk;
  return risk;
}

const finite = (n, fallback = 0) => (Number.isFinite(n) ? n : fallback);

function readPoint(value, out) {
  if (!value) return null;
  if (Array.isArray(value)) {
    if (value.length >= 3 && Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2])) {
      out.x = value[0]; out.y = value[1]; out.z = value[2];
      return out;
    }
    return null;
  }
  if (Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.z)) {
    out.x = value.x; out.y = value.y; out.z = value.z;
    return out;
  }
  return null;
}

function nowTime(brain, G) {
  if (Number.isFinite(G?.time)) return G.time;
  if (Number.isFinite(brain?.t)) return brain.t;
  return 0;
}

function weaponRangeOf(actor) {
  const w = actor?.weapon;
  if (!w) return 12;
  if (Number.isFinite(w.rangeMax) && w.rangeMax > 0) return w.rangeMax;
  if (Number.isFinite(w.range) && w.range > 0) return w.range;
  return 12;
}

function resolveRole(actor, action, teamPlan) {
  const r = teamPlan?.role;
  if (typeof r === 'string' && r.length) {
    const low = r.toLowerCase();
    if (low.includes('anchor')) return 'anchor';
    if (low.includes('flank')) return 'flank';
    if (low.includes('objective') || low.includes('primary')) return 'objective';
    if (low.includes('vanguard') || low.includes('escort') || low.includes('support')) return 'support';
  }
  const range = weaponRangeOf(actor);
  if (action === 'carry' || action === 'ride' || action === 'throw') return 'objective';
  if (range >= 18 || action === 'defend') return 'anchor';
  return 'flank';
}

function actorKeyOf(actor) {
  if (!actor) return null;
  if (actor.nid !== undefined && actor.nid !== null) return String(actor.nid);
  if (typeof actor.id === 'string' && actor.id.length) return actor.id;
  if (Number.isInteger(actor.team) && Number.isInteger(actor.slot)) return `${actor.team}:${actor.slot}`;
  return null;
}

function computeUrgency(engine, action, straightDist, teamPlan, opts, actor = null) {
  if (Number.isFinite(opts?.urgency)) return Math.max(0, Math.min(1, opts.urgency));
  let u = 0;
  if (teamPlan?.focusMode === true) u = Math.max(u, 0.90);
  if (engine?.overtime === true) u = Math.max(u, 0.92);
  if (Number.isFinite(engine?.time) && engine.time <= 12) u = Math.max(u, 0.90);
  const counts = engine?.counts;
  if (Array.isArray(counts) && counts.length >= 2) {
    const minCount = Math.min(finite(counts[0], 100), finite(counts[1], 100));
    if (minCount <= 15) u = Math.max(u, 0.88);
    else if (minCount <= 30) u = Math.max(u, 0.55);
  }
  if (engine?.mode === 'clams' && (action === 'throw' || action === 'carry')) {
    const invs = engine.rule?.state?.inventories;
    const aid = actorKeyOf(actor);
    if (invs && aid && invs[aid]?.power === true) {
      // Power Clam holder is publicly visible and must score immediately via shortest route.
      u = Math.max(u, 0.90);
    }
    const baskets = engine.rule?.state?.baskets;
    if (Array.isArray(baskets)) {
      for (let bi = 0; bi < baskets.length; bi++) {
        if (baskets[bi]?.barrierOpen && !baskets[bi]?.tucked) {
          u = Math.max(u, 0.88);
          break;
        }
      }
    }
  }
  if (action === 'throw' && straightDist <= 28) u = Math.max(u, 0.90);
  if ((action === 'ride' || action === 'carry') && straightDist <= 14) u = Math.max(u, 0.88);
  return u;
}

function computePathCost(nav, path) {
  if (!path || path.length < 2) return 0;
  const nodes = nav.nodes;
  let cost = 0;
  for (let i = 1; i < path.length; i++) {
    const prev = nodes[path[i - 1]];
    const toId = path[i];
    if (!prev) { cost += 1; continue; }
    let edgeCost = 1;
    const nb = prev.nb;
    if (nb) {
      for (let j = 0; j < nb.length; j++) {
        if (nb[j].to === toId) { edgeCost = finite(nb[j].cost, 1); break; }
      }
    }
    cost += edgeCost;
  }
  return cost;
}

function countJumpEdges(nav, path) {
  if (!path || path.length < 2) return 0;
  const nodes = nav.nodes;
  let jumps = 0;
  for (let i = 1; i < path.length; i++) {
    const prev = nodes[path[i - 1]];
    const toId = path[i];
    const nb = prev?.nb;
    if (!nb) continue;
    for (let j = 0; j < nb.length; j++) {
      if (nb[j].to === toId) {
        if (nb[j].type === 'jump') jumps++;
        break;
      }
    }
  }
  return jumps;
}

function dedupLoop(path) {
  const seen = new Map();
  const out = [];
  for (let i = 0; i < path.length; i++) {
    const id = path[i];
    if (seen.has(id)) {
      const prev = seen.get(id);
      while (out.length > prev + 1) seen.delete(out.pop());
    } else {
      seen.set(id, out.length);
      out.push(id);
    }
  }
  return out;
}

function edgeJaccard(pathA, pathB) {
  if (!pathA || !pathB || pathA.length < 2 || pathB.length < 2) return 0;
  const setA = new Set();
  for (let i = 1; i < pathA.length; i++) {
    const u = pathA[i - 1], v = pathA[i];
    setA.add(u < v ? `${u}:${v}` : `${v}:${u}`);
  }
  let inter = 0;
  const setB = new Set();
  for (let i = 1; i < pathB.length; i++) {
    const u = pathB[i - 1], v = pathB[i];
    const key = u < v ? `${u}:${v}` : `${v}:${u}`;
    if (!setB.has(key)) {
      setB.add(key);
      if (setA.has(key)) inter++;
    }
  }
  const uni = setA.size + setB.size - inter;
  return uni > 0 ? inter / uni : 1;
}

function minDistToPath(nav, node, path) {
  const nodes = nav.nodes;
  let best = Infinity;
  const step = Math.max(1, Math.floor(path.length / 10));
  for (let i = 0; i < path.length; i += step) {
    const n = nodes[path[i]];
    if (!n) continue;
    const d = Math.hypot(node.x - n.x, node.z - n.z);
    if (d < best) best = d;
  }
  const last = nodes[path[path.length - 1]];
  if (last) {
    const d = Math.hypot(node.x - last.x, node.z - last.z);
    if (d < best) best = d;
  }
  return best;
}

function cellKey(x, z) {
  return (((Math.floor(x / ALLY_CELL_SIZE) + 16384) & 0x7fff) << 15) | ((Math.floor(z / ALLY_CELL_SIZE) + 16384) & 0x7fff);
}

// Collect legal ally corridor density (3m cells) AND legal ally death positions.
// Strictly skips any actor with other.team !== actor.team (never reads enemy actors).
function collectAllyContext(actor, nav, G, nowT) {
  const cells = new Map();
  const allyDeaths = [];
  const actors = G?.actors;
  if (!Array.isArray(actors) || !actors.length) return { cells, allyDeaths };

  let book = G ? _allyDeathBook.get(G) : null;
  if (G && !book) {
    book = { aliveMap: new WeakMap(), deaths: [] };
    _allyDeathBook.set(G, book);
  }

  const team = actor.team;
  const nodes = nav.nodes;
  for (let i = 0; i < actors.length; i++) {
    const other = actors[i];
    // STRICT ANTI-CHEAT: never inspect enemy team actors here.
    if (!other || other === actor || other.team !== team) continue;

    if (book) {
      const prevAlive = book.aliveMap.get(other);
      if (prevAlive === true && other.alive === false && other.pos && Number.isFinite(other.pos.x)) {
        book.deaths.push({ team, x: other.pos.x, y: finite(other.pos.y), z: other.pos.z, at: nowT });
        if (book.deaths.length > 16) book.deaths.shift();
      }
      book.aliveMap.set(other, !!other.alive);
    }

    if (!other.alive) continue;
    const allyPath = other.bot?.path;
    const allyPi = Number.isInteger(other.bot?.pi) ? other.bot.pi : 0;
    if (Array.isArray(allyPath) && allyPath.length >= 2 && allyPi < allyPath.length) {
      const startIdx = Math.max(0, allyPi);
      const stride = allyPath.length - startIdx > 18 ? 2 : 1;
      for (let k = startIdx; k < allyPath.length; k += stride) {
        const n = nodes[allyPath[k]];
        if (!n) continue;
        const key = cellKey(n.x, n.z);
        cells.set(key, (cells.get(key) || 0) + 1);
      }
    } else if (other.pos && Number.isFinite(other.pos.x) && Number.isFinite(other.pos.z)) {
      // Human player or bot without active path: use legal pos + vel projection.
      const ox = other.pos.x, oz = other.pos.z;
      const k0 = cellKey(ox, oz);
      cells.set(k0, (cells.get(k0) || 0) + 1);
      const vx = finite(other.vel?.x), vz = finite(other.vel?.z);
      if (vx * vx + vz * vz > 0.25) {
        for (const dt of [0.5, 1.0]) {
          const kp = cellKey(ox + vx * dt, oz + vz * dt);
          cells.set(kp, (cells.get(kp) || 0) + 1);
        }
      }
    }
  }

  if (book && book.deaths.length) {
    let write = 0;
    for (let i = 0; i < book.deaths.length; i++) {
      const d = book.deaths[i];
      const age = nowT - d.at;
      if (age >= 0 && age <= THREAT_MEMORY_SECONDS) {
        book.deaths[write++] = d;
        if (d.team === team) {
          allyDeaths.push({ x: d.x, y: d.y, z: d.z, age, weight: 0.65 });
        }
      }
    }
    book.deaths.length = write;
  }

  return { cells, allyDeaths };
}

// Collect ONLY legal threat positions:
// 1) Currently visible enemy (brain.seeTimer > 0 && brain.target.alive)
// 2) Last-seen memory (brain.hasLastSeen && brain.lastSeenPos)
// 3) Same-team recent death locations
// 4) Public rule objective threats (e.g. enemy Rainmaker carrier public marker)
// 5) Optional teamPlan.avoidCorridors
function collectLegalThreats(brain, actor, engine, allyDeaths, teamPlan, opts) {
  const threats = [];
  const targetDirectlySeen = brain.seeTimer > 1 + 1e-9 || (brain.seeTimer > 0 && !brain.hasLastSeen);
  if (brain.target && targetDirectlySeen && brain.target.alive && brain.target.team !== actor.team) {
    const tp = brain.target.pos;
    if (tp && Number.isFinite(tp.x) && Number.isFinite(tp.z)) {
      threats.push({ x: tp.x, y: finite(tp.y), z: tp.z, age: 0, weight: 1.0, fromSight: true });
    }
  } else if (brain.hasLastSeen && brain.lastSeenPos && Number.isFinite(brain.lastSeenPos.x) && Number.isFinite(brain.lastSeenPos.z)) {
    const age = Math.max(0, Math.min(THREAT_MEMORY_SECONDS, finite(brain.lostTimer, 0.5)));
    threats.push({
      x: brain.lastSeenPos.x,
      y: finite(brain.lastSeenPos.y),
      z: brain.lastSeenPos.z,
      age,
      weight: 0.85,
      fromSight: false,
    });
  }

  for (let i = 0; i < allyDeaths.length; i++) threats.push(allyDeaths[i]);

  // Public Rainmaker carrier position when held by enemy team.
  if (engine?.mode === 'rainmaker') {
    const st = engine.rule?.state;
    if (st && st.carrier !== null && st.carrierTeam === 1 - actor.team && Array.isArray(st.pos) && st.pos.length >= 3) {
      if (Number.isFinite(st.pos[0]) && Number.isFinite(st.pos[2])) {
        threats.push({ x: st.pos[0], y: finite(st.pos[1]), z: st.pos[2], age: 0, weight: 0.75, fromSight: false });
      }
    }
  }

  if (Array.isArray(teamPlan?.avoidCorridors)) {
    for (let i = 0; i < teamPlan.avoidCorridors.length; i++) {
      const c = teamPlan.avoidCorridors[i];
      if (c && Number.isFinite(c.x) && Number.isFinite(c.z)) {
        threats.push({ x: c.x, y: finite(actor.pos?.y), z: c.z, age: 0, weight: 0.8, fromSight: false });
      }
    }
  }

  if (Array.isArray(opts?.knownThreats)) {
    for (let i = 0; i < opts.knownThreats.length; i++) {
      const t = opts.knownThreats[i];
      if (t && Number.isFinite(t.x) && Number.isFinite(t.z)) {
        const age = finite(t.age, 0);
        if (age <= THREAT_MEMORY_SECONDS) {
          threats.push({ x: t.x, y: finite(t.y), z: t.z, age, weight: finite(t.weight, 0.9), fromSight: !!t.fromSight });
        }
      }
    }
  }

  return threats;
}

function pointThreatRisk(px, py, pz, threats) {
  let risk = 0;
  for (let i = 0; i < threats.length; i++) {
    const th = threats[i];
    const d = Math.hypot(px - th.x, pz - th.z);
    if (d >= THREAT_MAX_DIST) continue;
    const decay = Math.max(0.15, 1 - th.age / THREAT_MEMORY_SECONDS);
    const prox = 1 - d / THREAT_MAX_DIST;
    risk += prox * prox * th.weight * decay;
  }
  return risk;
}

function chordAllyHits(sx, sz, vx, vz, gx, gz, allyCells) {
  if (!allyCells.size) return 0;
  let hits = 0;
  const pts = [
    [sx * 0.5 + vx * 0.5, sz * 0.5 + vz * 0.5],
    [vx, vz],
    [vx * 0.5 + gx * 0.5, vz * 0.5 + gz * 0.5],
  ];
  for (let i = 0; i < pts.length; i++) {
    hits += allyCells.get(cellKey(pts[i][0], pts[i][1])) || 0;
  }
  return hits;
}

function selectBestPreScoredAnchor(
  brain, actor, startId, goalId, p0, nav,
  allyCells, threats, role, weaponRange, teamPlan, opts
) {
  const nodes = nav.nodes;
  const s = nodes[startId], g = nodes[goalId];
  const dx = g.x - s.x, dz = g.z - s.z;
  const dist = Math.hypot(dx, dz);
  if (dist < SHORT_DIST_CUTOFF * 0.8) return null;

  const ux = dx / dist, uz = dz / dist;
  const nx = uz, nz = -ux;
  const midNode = nodes[p0[p0.length >> 1]] || s;
  const mainSccMask = opts.mainSccMask || null;
  const waterRisk = opts._waterRisk || null;
  const team = actor.team;
  const laneHint = teamPlan?.laneHint || null;
  const slotPrefLeft = (finite(actor.slot, 0) % 2) === 0;

  const candidates = [];
  const offsets = dist < 24 ? [7, 12] : [9, 15];

  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? 1 : -1;
    let bestSide = null;
    for (const t of [0.42, 0.56]) {
      const bx = s.x + dx * t, bz = s.z + dz * t;
      for (let oi = 0; oi < offsets.length; oi++) {
        const off = offsets[oi];
        _probePos.x = bx + nx * sign * off;
        _probePos.y = midNode.y;
        _probePos.z = bz + nz * sign * off;
        const vid = nav.nearest(_probePos, 2.5);
        if (vid < 0 || !nav.valid?.[vid]) continue;
        if (mainSccMask && mainSccMask[vid] !== 1) continue;
        const wRisk = waterRisk ? getWaterRiskAt(waterRisk, nav, opts._level, vid, opts._fallDeathY) : 0;
        if (wRisk >= 2) continue;
        const vn = nodes[vid];
        if (!vn || (vn.zone >= 0 && vn.zone !== team)) continue;
        const sep = minDistToPath(nav, vn, p0);
        if (sep < MIN_LATERAL_SEPARATION) continue;
        const geomRatio = (Math.hypot(vn.x - s.x, vn.z - s.z) + Math.hypot(g.x - vn.x, g.z - vn.z)) / dist;
        if (geomRatio > MAX_GEOM_DETOUR_RATIO) continue;

        const allyHits = chordAllyHits(s.x, s.z, vn.x, vn.z, g.x, g.z, allyCells);
        const thRisk = pointThreatRisk(vn.x, vn.y, vn.z, threats);
        const elevDiff = vn.y - midNode.y;
        const elevBonus = (role === 'anchor' || weaponRange >= 17) && elevDiff >= 0.8 ? -2.2 : 0;
        const hintBonus = laneHint === side ? -3.0 : 0;
        const slotTie = (side === 'left') === slotPrefLeft ? -0.35 : 0;
        const sepBonus = wRisk === 0 ? -Math.min(sep, 14) * 0.22 : 6.5;
        const preScore = geomRatio * 10
          + allyHits * 4.5
          + thRisk * 6.5
          + sepBonus
          + elevBonus + hintBonus + slotTie;
        if (!bestSide || preScore < bestSide.preScore) {
          bestSide = { id: vid, kind: side, preScore, climbLeg: null };
        }
      }
    }
    if (bestSide) candidates.push(bestSide);
  }

  // High-ground probe for long-range / anchor roles.
  if (role === 'anchor' || weaponRange >= 17 || laneHint === 'high') {
    let bestHigh = null;
    for (const t of [0.48, 0.62]) {
      const bx = s.x + dx * t, bz = s.z + dz * t;
      for (const off of [-10, 0, 10]) {
        _probePos.x = bx + nx * off;
        _probePos.y = midNode.y + 2.5;
        _probePos.z = bz + nz * off;
        const vid = nav.nearest(_probePos, 3.2);
        if (vid < 0 || !nav.valid?.[vid]) continue;
        if (mainSccMask && mainSccMask[vid] !== 1) continue;
        const wRisk = waterRisk ? getWaterRiskAt(waterRisk, nav, opts._level, vid, opts._fallDeathY) : 0;
        if (wRisk >= 2) continue;
        const vn = nodes[vid];
        if (!vn || (vn.zone >= 0 && vn.zone !== team)) continue;
        if (vn.y < midNode.y + 0.8) continue;
        const sep = minDistToPath(nav, vn, p0);
        if (sep < MIN_LATERAL_SEPARATION) continue;
        const geomRatio = (Math.hypot(vn.x - s.x, vn.z - s.z) + Math.hypot(g.x - vn.x, g.z - vn.z)) / dist;
        if (geomRatio > MAX_GEOM_DETOUR_RATIO) continue;

        const allyHits = chordAllyHits(s.x, s.z, vn.x, vn.z, g.x, g.z, allyCells);
        const thRisk = pointThreatRisk(vn.x, vn.y, vn.z, threats);
        const hintBonus = laneHint === 'high' ? -3.5 : 0;
        const waterEdgePen = wRisk === 1 ? 6.5 : 0;
        const preScore = geomRatio * 10 + allyHits * 4.0 + thRisk * 5.5 - 3.5 + hintBonus + waterEdgePen;
        if (!bestHigh || preScore < bestHigh.preScore) {
          bestHigh = { id: vid, kind: 'high', preScore, climbLeg: null };
        }
      }
    }
    if (bestHigh) candidates.push(bestHigh);
  }

  // Optional external prebaked wall-climb shortcut candidate (from Agent 3).
  // Skip optional climb detours on rapid clam collect/throw (p0 === null rescue still applies).
  const skipOptionalClimb = opts._action === 'collect' || opts._action === 'throw'
    || ((opts._mode === 'clams' || opts._mode === 'rainmaker') && opts._action === 'carry');
  if (typeof opts.findClimbCandidate === 'function' && !skipOptionalClimb) {
    const climb = opts.findClimbCandidate(brain, startId, goalId, nav, opts);
    if (climb && Number.isInteger(climb.lowerId) && Number.isInteger(climb.upperId)
      && nav.valid?.[climb.lowerId] && nav.valid?.[climb.upperId]) {
      const sccOk = !mainSccMask || (mainSccMask[climb.lowerId] === 1 && mainSccMask[climb.upperId] === 1);
      const ln = nodes[climb.lowerId], un = nodes[climb.upperId];
      if (sccOk && ln && un && (ln.zone < 0 || ln.zone === team) && (un.zone < 0 || un.zone === team)) {
        const geomRatio = (Math.hypot(ln.x - s.x, ln.z - s.z) + Math.hypot(g.x - un.x, g.z - un.z) + finite(climb.rise, 2)) / dist;
        if (geomRatio <= MAX_GEOM_DETOUR_RATIO) {
          const allyHits = chordAllyHits(s.x, s.z, ln.x, ln.z, g.x, g.z, allyCells);
          const thRisk = pointThreatRisk(un.x, un.y, un.z, threats);
          const preScore = geomRatio * 10 + allyHits * 4.0 + thRisk * 5.5 - 0.8;
          candidates.push({ id: climb.lowerId, kind: 'climb', preScore, climbLeg: climb });
        }
      }
    }
  }

  if (!candidates.length) return null;
  let best = candidates[0];
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].preScore < best.preScore) best = candidates[i];
  }
  return best;
}

function scoreCandidatePath(
  path, pathCost, kind, baseCost,
  nav, actor, goalNode, G,
  allyCells, threats, role, weaponRange, action, urgency,
  holdKind, isHolding
) {
  const nodes = nav.nodes;
  const len = path.length;
  const team = actor.team;

  // 1. Paint speed factor (at most 3 regionStats samples per candidate, zero-alloc scratch).
  let paintFactor = 1.0;
  if (G?.paint && typeof G.paint.regionStats === 'function' && len >= 2) {
    let ownSum = 0, enemySum = 0, emptySum = 0, samples = 0;
    for (let s = 0; s < PAINT_SAMPLES_PER_CANDIDATE; s++) {
      const frac = 0.25 + s * 0.25;
      const idx = Math.min(len - 1, Math.max(0, Math.floor(frac * (len - 1))));
      const n = nodes[path[idx]];
      if (!n) continue;
      const st = G.paint.regionStats(n.x, n.y, n.z, 1.8, team, _paintScratch);
      if (st && st.n > 0) {
        ownSum += finite(st.own);
        enemySum += finite(st.enemy);
        emptySum += finite(st.empty);
        samples++;
      }
    }
    if (samples > 0) {
      const own = ownSum / samples;
      const enemy = enemySum / samples;
      const empty = emptySum / samples;
      paintFactor = (1 / (1 + 0.45 * own)) + 0.65 * enemy + 0.15 * empty;
    }
  }

  // 2. Interior ally corridor overlap (20%..85% excludes unavoidable spawn/goal convergence).
  let allyOverlap = 0;
  if (allyCells.size && len >= 3) {
    const iStart = Math.max(1, Math.floor(len * 0.20));
    const iEnd = Math.min(len - 1, Math.ceil(len * 0.85));
    const stride = Math.max(1, Math.floor((iEnd - iStart) / 6));
    let total = 0, hitWeight = 0;
    for (let i = iStart; i < iEnd; i += stride) {
      const n = nodes[path[i]];
      if (!n) continue;
      total++;
      const c = allyCells.get(cellKey(n.x, n.z)) || 0;
      if (c > 0) hitWeight += Math.min(c, 3);
    }
    if (total > 0) allyOverlap = hitWeight / total;
  }

  // 3. Legal known-threat proximity & capped LOS exposure (max 3 LOS checks/candidate).
  let threatExposure = 0;
  if (threats.length && len >= 2) {
    const hasLos = typeof G?.physics?.los === 'function';
    let losUsed = 0;
    for (let s = 0; s < LOS_BUDGET_PER_CANDIDATE; s++) {
      const frac = 0.30 + s * 0.25;
      const idx = Math.min(len - 1, Math.max(0, Math.floor(frac * (len - 1))));
      const n = nodes[path[idx]];
      if (!n) continue;
      for (let ti = 0; ti < threats.length; ti++) {
        const th = threats[ti];
        const d = Math.hypot(n.x - th.x, n.z - th.z);
        if (d >= THREAT_MAX_DIST) continue;
        const decay = Math.max(0.15, 1 - th.age / THREAT_MEMORY_SECONDS);
        const prox = 1 - d / THREAT_MAX_DIST;
        let losMult = 1.0;
        if (hasLos && losUsed < LOS_BUDGET_PER_CANDIDATE) {
          losUsed++;
          _losA.x = n.x; _losA.y = n.y + 1.1; _losA.z = n.z;
          _losB.x = th.x; _losB.y = th.y + 1.1; _losB.z = th.z;
          if (!G.physics.los(_losA, _losB)) losMult = 0.20;
        }
        threatExposure += prox * prox * th.weight * decay * losMult;
      }
    }
  }

  // 4. Weapon range / high-ground terrain suitability.
  let terrainCost = 0;
  if (goalNode && len >= 3) {
    const lateStart = Math.floor(len * 0.60);
    const lateEnd = Math.max(lateStart + 1, Math.floor(len * 0.95));
    let ySum = 0, yCount = 0;
    for (let i = lateStart; i < lateEnd; i++) {
      const n = nodes[path[i]];
      if (n) { ySum += n.y; yCount++; }
    }
    const avgLateY = yCount > 0 ? ySum / yCount : goalNode.y;
    const elevDiff = avgLateY - goalNode.y;
    if (role === 'anchor' || weaponRange >= 17 || action === 'defend') {
      if (elevDiff >= 0.8 && elevDiff <= 3.8) terrainCost -= 4.5;
    } else if (action === 'carry' || action === 'ride' || weaponRange <= 12) {
      terrainCost += countJumpEdges(nav, path) * 1.2;
    }
  }

  // 5. Role & urgency weights.
  const wTime = 1.0 + 1.5 * urgency;
  let wAlly = (1.0 - 0.7 * urgency) * (role === 'flank' ? 1.4 : 1.0);
  const hpFrac = Number.isFinite(actor.hp) ? Math.max(0, Math.min(1, actor.hp / 100)) : 1;
  let wThreat = (1.0 - 0.5 * urgency)
    * (action === 'carry' || hpFrac < 0.55 ? 1.6 : role === 'flank' ? 1.3 : 1.0);
  const wTerrain = role === 'anchor' ? 1.4 : 1.0;

  // 6. Hysteresis stability bonus for currently held route kind.
  const hystBonus = isHolding && kind === holdKind ? baseCost * 0.12 : 0;

  // 7. Water-edge & cliff exposure penalty (avoids high-speed drowning detours).
  let waterPenalty = 0;
  const wMask = getWaterRiskMask(nav, G?.level);
  const fallDeathY = Number.isFinite(G?.PLAYER?.fallDeathY) ? G.PLAYER.fallDeathY : -1.45;
  if (wMask && len >= 3) {
    let rSum = 0, cliffHits = 0;
    for (let i = 1; i < len; i++) {
      const r = getWaterRiskAt(wMask, nav, G.level, path[i], fallDeathY);
      rSum += r;
      if (r >= 2) cliffHits++;
    }
    const rCnt = len - 1;
    waterPenalty = (rSum / rCnt) * baseCost * 0.45 + Math.min(cliffHits, 4) * Math.max(1.5, baseCost * 0.08);
  }

  return wTime * (pathCost * paintFactor)
    + wAlly * (allyOverlap * Math.max(6.0, baseCost * 0.55))
    + wThreat * (threatExposure * Math.max(8.0, baseCost * 0.55))
    + wTerrain * terrainCost
    + waterPenalty
    - hystBonus;
}

function commitRoute(brain, path, goalId, targetPt, isAltRoute, routeKind, climbLeg, nowT, action = null) {
  brain.path = path;
  brain._rankedPathRef = path;
  brain.pi = Math.min(1, path.length - 1);
  brain.goal = goalId;
  brain.bestD = Infinity;
  brain.noProg = 0;
  brain._rankedAltRoute = !!isAltRoute;
  brain._rankedRouteKind = routeKind;
  brain._rankedClimbLeg = climbLeg || null;
  const holdSec = (action === 'collect' || action === 'pass') ? 0.6 : ROUTE_HOLD_SECONDS;
  brain._rankedRouteHoldUntil = nowT + holdSec;
  brain._rankedRouteAction = action;
  if (!brain._rankedRouteGoalPos) {
    brain._rankedRouteGoalPos = { x: targetPt.x, y: targetPt.y, z: targetPt.z };
  } else {
    brain._rankedRouteGoalPos.x = targetPt.x;
    brain._rankedRouteGoalPos.y = targetPt.y;
    brain._rankedRouteGoalPos.z = targetPt.z;
  }
}

export function resetRankedRouteState(brain) {
  if (!brain) return;
  brain._rankedAltRoute = false;
  brain._rankedRouteKind = 'shortest';
  brain._rankedClimbLeg = null;
  brain._rankedRouteHoldUntil = 0;
  brain._rankedRouteGoalPos = null;
  brain._rankedRouteAction = null;
}

export function selectRankedRoute(brain, target, goal, engine, frame, G, opts = {}) {
  const nav = G?.nav;
  const actor = brain?.a;
  if (!nav?.nodes?.length || typeof nav.nearest !== 'function' || typeof nav.path !== 'function' || !actor?.pos) {
    return false;
  }

  const nativeApproach = Boolean(G.level?.native && G.level?.manifest?.sourceNavigation?.wallApproach);
  // Rainmaker keeps main's path callback and memo eligibility. The certified
  // loadout can use every edge in the other modes without an always-true callback.
  const mainRainmakerRoutes = nativeApproach && engine?.mode === 'rainmaker';
  const acceptEdge = mainRainmakerRoutes ? edge => ordinaryNativeEdge(edge) || canTraverseNativeApproach(actor)
    : nativeApproach && !canTraverseNativeApproach(actor) ? ordinaryNativeEdge : null;
  const routeMaxIter = nav.defaultMaxIter || G.level?.manifest?.sourceNavigation?.pathMaxIter || undefined;
  const findPath = (from, to, limit = routeMaxIter) => nav.path(from, to, actor.team, limit, acceptEdge);
  const mainRainmakerHoldAllowed = !mainRainmakerRoutes || !Array.isArray(brain.path)
    || brain.path.slice(Math.max(0,(brain.pi || 0)-1)).every((id,i,ids) => i === 0 || nav.nodes[ids[i-1]]?.nb?.some(e => e.to === id && acceptEdge(e)));
  const targetPt = readPoint(target, { x: 0, y: 0, z: 0 }) || readPoint(goal?.pos, { x: 0, y: 0, z: 0 });
  if (!targetPt) return false;

  const action = typeof opts.action === 'string' ? opts.action : (typeof goal?.action === 'string' ? goal.action : 'paint');
  const maxUp = Number.isFinite(opts.maxUp) ? opts.maxUp : 1.6;
  const teamPlan = opts.teamPlan || null;
  const nowT = nowTime(brain, G);

  const straightDist = Math.hypot(targetPt.x - actor.pos.x, targetPt.z - actor.pos.z);
  const urgency = computeUrgency(engine, action, straightDist, teamPlan, opts, actor);
  const routeActionKey = (action === 'throw' && goal?.pass === true) ? 'pass' : action;

  // Hysteresis fast-hold: while inside the hold window, if the current path
  // is still valid, progressing, and aimed near the same target, keep it without
  // oscillating or spending extra A* budget.
  const isHolding = Number.isFinite(brain._rankedRouteHoldUntil) && nowT < brain._rankedRouteHoldUntil;
  const holdKind = brain._rankedRouteKind || 'shortest';
  const prevGoal = brain._rankedRouteGoalPos;
  const goalMoved = prevGoal ? Math.hypot(targetPt.x - prevGoal.x, targetPt.z - prevGoal.z) : Infinity;
  const goalMovedY = prevGoal ? Math.abs(targetPt.y - prevGoal.y) : Infinity;

  const holdMoveLimit = routeActionKey === 'collect' ? 0.25 : (routeActionKey === 'pass' ? 0.8 : HOLD_GOAL_MOVE_LIMIT);
  const holdNoProgLimit = (routeActionKey === 'collect' || routeActionKey === 'pass') ? 0.35 : 0.6;
  if (mainRainmakerHoldAllowed && isHolding && brain._rankedRouteAction === routeActionKey && urgency < URGENCY_CUTOFF
    && goalMoved < holdMoveLimit && goalMovedY <= 0.6
    && Array.isArray(brain.path) && brain.path.length >= 2
    && (!brain._rankedPathRef || brain.path === brain._rankedPathRef)
    && brain.pi < brain.path.length && finite(brain.noProg, 0) < holdNoProgLimit) {
    // Inspect old edges only when all other hold conditions pass.
    let heldPathAllowed = true;
    if (nativeApproach && !mainRainmakerRoutes) {
      for (let i = Math.max(1, Math.trunc(brain.pi || 0)); i < brain.path.length; i++) {
        if (!nav.nodes[brain.path[i - 1]]?.nb?.some(e => e.to === brain.path[i] && (!acceptEdge || acceptEdge(e)))) {
          heldPathAllowed = false;
          break;
        }
      }
    }
    if (heldPathAllowed) return true;
  }

  const startId = nav.nearest(actor.pos, 1.2);
  const goalId = nav.nearest(targetPt, maxUp);
  if (startId < 0 || goalId < 0) return false;

  const p0 = findPath(startId, goalId);
  if (!p0 || !p0.length) {
    // Isolated high platform reachable only via a paintable wall climb (NavGraph stays immutable).
    if (typeof opts.findClimbCandidate === 'function') {
      const climb = opts.findClimbCandidate(brain, startId, goalId, nav, opts);
      if (climb && Number.isInteger(climb.lowerId) && Number.isInteger(climb.upperId)
        && nav.valid?.[climb.lowerId] && nav.valid?.[climb.upperId]
        && (typeof opts.consumeBudget !== 'function' || opts.consumeBudget(G, 2, actor.team))) {
        const defaultMaxIter = nav.defaultMaxIter
          || (!nav.level?.native && nav.level?.layout?.map3 ? (nav.level.layout.navPathMaxIter ?? 6000) : 6000);
        const legMaxIter = Math.max(1800, Math.round(defaultMaxIter * 0.40));
        const l1 = findPath(startId, climb.lowerId, legMaxIter);
        const l2 = l1 ? findPath(climb.upperId, goalId, legMaxIter) : null;
        if (l1 && l2) {
          const merged = dedupLoop(l1.concat(l2));
          let joinIdx = -1;
          for (let i = 0; i < merged.length - 1; i++) {
            if (merged[i] === climb.lowerId && merged[i + 1] === climb.upperId) { joinIdx = i; break; }
          }
          if (joinIdx >= 0) {
            commitRoute(brain, merged, goalId, targetPt, true, 'climb', { edge: climb, upperIndex: joinIdx + 1 }, nowT, routeActionKey);
            return true;
          }
        }
      }
    }
    return false;
  }

  const baseCost = computePathCost(nav, p0);

  // Short-circuit: short distance (24m for rapid clam collect) or high urgency takes pure shortest P0 (0 extra A*).
  const distCutoff = action === 'collect' ? COLLECT_DIST_CUTOFF : SHORT_DIST_CUTOFF;
  if (straightDist < distCutoff || baseCost < SHORT_COST_CUTOFF || urgency >= URGENCY_CUTOFF) {
    commitRoute(brain, p0, goalId, targetPt, false, 'shortest', null, nowT, routeActionKey);
    return true;
  }

  // Legal context gathering (zero hidden enemy access).
  const { cells: allyCells, allyDeaths } = collectAllyContext(actor, nav, G, nowT);
  const threats = collectLegalThreats(brain, actor, engine, allyDeaths, teamPlan, opts);
  const weaponRange = weaponRangeOf(actor);
  const role = resolveRole(actor, action, teamPlan);

  // O(1) Pre-scored K=2 anchor selection (with cached water-edge risk mask).
  const anchorOpts = {
    ...opts,
    _waterRisk: getWaterRiskMask(nav, G?.level),
    _level: G?.level || null,
    _fallDeathY: Number.isFinite(G?.PLAYER?.fallDeathY) ? G.PLAYER.fallDeathY : -1.45,
    _action: action,
    _mode: engine?.mode || null,
  };
  const anchor = selectBestPreScoredAnchor(
    brain, actor, startId, goalId, p0, nav,
    allyCells, threats, role, weaponRange, teamPlan, anchorOpts
  );

  if (!anchor) {
    commitRoute(brain, p0, goalId, targetPt, false, 'shortest', null, nowT, routeActionKey);
    return true;
  }

  // Global per-tick A* budget gate before issuing the 2 additional A* calls.
  if (typeof opts.consumeBudget === 'function' && !opts.consumeBudget(G, 2, actor.team)) {
    commitRoute(brain, p0, goalId, targetPt, false, 'shortest', null, nowT, routeActionKey);
    return true;
  }

  const defaultMaxIter = nav.defaultMaxIter
    || (!nav.level?.native && nav.level?.layout?.map3 ? (nav.level.layout.navPathMaxIter ?? 6000) : 6000);
  const legMaxIter = Math.max(1800, Math.round(defaultMaxIter * 0.40));

  let altPath = null;
  let altCost = Infinity;
  let resolvedClimbLeg = null;
  if (anchor.kind === 'climb' && anchor.climbLeg) {
    const l1 = findPath(startId, anchor.climbLeg.lowerId, legMaxIter);
    const l2 = l1 ? findPath(anchor.climbLeg.upperId, goalId, legMaxIter) : null;
    if (l1 && l2) {
      const merged = dedupLoop(l1.concat(l2));
      let joinIdx = -1;
      for (let i = 0; i < merged.length - 1; i++) {
        if (merged[i] === anchor.climbLeg.lowerId && merged[i + 1] === anchor.climbLeg.upperId) {
          joinIdx = i;
          break;
        }
      }
      if (joinIdx >= 0) {
        altPath = merged;
        altCost = computePathCost(nav, l1) + computePathCost(nav, l2) + finite(anchor.climbLeg.cost, finite(anchor.climbLeg.rise, 2) * 1.6 + 3.2);
        resolvedClimbLeg = { edge: anchor.climbLeg, upperIndex: joinIdx + 1 };
      }
    }
  } else {
    const l1 = findPath(startId, anchor.id, legMaxIter);
    const l2 = l1 ? findPath(anchor.id, goalId, legMaxIter) : null;
    if (l1 && l2) {
      altPath = dedupLoop(l1.concat(l2.slice(1)));
      altCost = computePathCost(nav, altPath);
    }
  }

  // Validate detour bound & topological independence from P0.
  if (!altPath || altPath.length < 2 || altCost / Math.max(baseCost, 1e-3) > MAX_DETOUR_RATIO
    || edgeJaccard(p0, altPath) > MAX_EDGE_JACCARD) {
    commitRoute(brain, p0, goalId, targetPt, false, 'shortest', null, nowT, routeActionKey);
    return true;
  }

  const goalNode = nav.nodes[goalId];
  const p0Score = scoreCandidatePath(
    p0, baseCost, 'shortest', baseCost,
    nav, actor, goalNode, G,
    allyCells, threats, role, weaponRange, action, urgency,
    holdKind, isHolding
  );
  const altScore = scoreCandidatePath(
    altPath, altCost, anchor.kind, baseCost,
    nav, actor, goalNode, G,
    allyCells, threats, role, weaponRange, action, urgency,
    holdKind, isHolding
  );

  // Adopt alternative route cleanly without double-stacking hysteresis bonus + ratio.
  const adoptRatio = (isHolding && holdKind === 'shortest') ? 0.98 : ALT_IMPROVEMENT_RATIO;
  if (altScore <= p0Score * adoptRatio) {
    commitRoute(brain, altPath, goalId, targetPt, true, anchor.kind, resolvedClimbLeg, nowT, routeActionKey);
  } else {
    commitRoute(brain, p0, goalId, targetPt, false, 'shortest', null, nowT, routeActionKey);
  }
  return true;
}
