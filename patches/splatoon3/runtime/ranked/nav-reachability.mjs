/**
 * Pure runtime Ranked navigation reachability, topology cache, global per-tick
 * A* budget, fast Tower approach, and Tower boarding / contested pole-orbit
 * helpers (Invariants T1-T6).
 *
 * Zero THREE / DOM / Node dependencies. Never mutates NavGraph instances
 * directly (all metadata is stored in WeakMaps).
 */

export const MAX_ASTAR_PER_TICK = 4;

const PLAYER_RADIUS = 0.38;
const DECK_EDGE_MARGIN = 0.15;
const POLE_HALF_WIDTH = 0.28;
const POLE_CLEARANCE = 0.08;
const POLE_RADIUS_CLEAR = POLE_HALF_WIDTH + PLAYER_RADIUS + POLE_CLEARANCE; // 0.74m
const TOWER_LEAD_SECONDS = 0.22;
const TOWER_ORBIT_SPEED = 0.6;
const TOWER_MAX_CANDIDATES = 4;
const TOWER_BOARD_MAX_DY = 1.55;

const TOPOLOGY_CACHE = new WeakMap();
const BUDGET_CACHE = new WeakMap();
// Reusable scratch TypedArrays for getNavTopologyCache (zero per-call GC pressure; mainSccMask is always freshly allocated).
let _scN = 0;
let _scEdgeCap = 0;
let _scFwdOff = null;
let _scInDeg = null;
let _scRevOff = null;
let _scFwd = null;
let _scRev = null;
let _scQueue = null;
let _scFwdTo = null;
let _scRevTo = null;
function ensureTopoScratch(n, edgeCap) {
  if (n > _scN || !_scInDeg) {
    _scN = Math.max(n, _scN * 2, 16384);
    _scFwdOff = new Int32Array(_scN + 1);
    _scInDeg = new Int32Array(_scN);
    _scRevOff = new Int32Array(_scN + 1);
    _scFwd = new Uint8Array(_scN);
    _scRev = new Uint8Array(_scN);
    _scQueue = new Int32Array(_scN);
  }
  if (edgeCap > _scEdgeCap) {
    _scEdgeCap = Math.max(edgeCap, _scEdgeCap * 2, 131072);
    _scFwdTo = new Int32Array(_scEdgeCap);
    _scRevTo = new Int32Array(_scEdgeCap);
  }
}
let fallbackBudgetState = { tick: -1, used: 0 };

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function readVec3(value, out) {
  if (!value) return false;
  if (Array.isArray(value)) {
    if (value.length < 3 || !Number.isFinite(value[0]) || !Number.isFinite(value[1]) || !Number.isFinite(value[2])) {
      return false;
    }
    out[0] = value[0];
    out[1] = value[1];
    out[2] = value[2];
    return true;
  }
  if (Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.z)) {
    out[0] = value.x;
    out[1] = value.y;
    out[2] = value.z;
    return true;
  }
  return false;
}

function writeMove(outMove, x, z) {
  if (!outMove) return;
  if (typeof outMove.set === 'function') {
    outMove.set(x, 0, z);
  } else if (Array.isArray(outMove)) {
    outMove[0] = x;
    outMove[1] = 0;
    outMove[2] = z;
  } else {
    outMove.x = x;
    outMove.y = 0;
    outMove.z = z;
  }
}

function tarjanLargestSccFlat(fwdOff, fwdTo, revOff, revTo, valid, n) {
  const index = new Int32Array(n).fill(-1);
  const lowlink = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const compId = new Int32Array(n).fill(-1);
  const tarjanStack = new Int32Array(n);
  let tarjanTop = 0;

  const callNode = new Int32Array(n);
  const callEdge = new Int32Array(n);
  let callTop = 0;

  let nextIndex = 0;
  let numComps = 0;
  let mainSccId = -1;
  let mainSccCount = 0;

  for (let start = 0; start < n; start++) {
    if ((valid && valid[start] !== 1) || index[start] !== -1) continue;

    index[start] = lowlink[start] = nextIndex++;
    tarjanStack[tarjanTop++] = start;
    onStack[start] = 1;
    callNode[0] = start;
    callEdge[0] = fwdOff[start];
    callTop = 1;

    while (callTop > 0) {
      const top = callTop - 1;
      const u = callNode[top];
      const end = fwdOff[u + 1];
      let ei = callEdge[top];

      let descended = false;
      while (ei < end) {
        const v = fwdTo[ei++];
        if (index[v] === -1) {
          callEdge[top] = ei;
          index[v] = lowlink[v] = nextIndex++;
          tarjanStack[tarjanTop++] = v;
          onStack[v] = 1;
          callNode[callTop] = v;
          callEdge[callTop] = fwdOff[v];
          callTop++;
          descended = true;
          break;
        } else if (onStack[v]) {
          if (index[v] < lowlink[u]) lowlink[u] = index[v];
        }
      }
      if (descended) continue;

      if (lowlink[u] === index[u]) {
        const cid = numComps++;
        let size = 0;
        while (true) {
          const w = tarjanStack[--tarjanTop];
          onStack[w] = 0;
          compId[w] = cid;
          size++;
          if (w === u) break;
        }
        if (size > mainSccCount) {
          mainSccCount = size;
          mainSccId = cid;
        }
      }

      callTop--;
      if (callTop > 0) {
        const parent = callNode[callTop - 1];
        if (lowlink[u] < lowlink[parent]) lowlink[parent] = lowlink[u];
      }
    }
  }

  const mainSccMask = new Uint8Array(n);
  const bfsQueue = new Int32Array(n);
  const canReachMain = new Uint8Array(n);
  let qHead = 0;
  let qTail = 0;

  if (mainSccId >= 0) {
    for (let i = 0; i < n; i++) {
      if (compId[i] === mainSccId) {
        mainSccMask[i] = 1;
        canReachMain[i] = 1;
        bfsQueue[qTail++] = i;
      }
    }
  }

  while (qHead < qTail) {
    const u = bfsQueue[qHead++];
    for (let e = revOff[u], end = revOff[u + 1]; e < end; e++) {
      const v = revTo[e];
      if (!canReachMain[v]) {
        canReachMain[v] = 1;
        bfsQueue[qTail++] = v;
      }
    }
  }

  // Match fast-path semantics: valid nodes with no return path to mainScc (!canReachMain).
  let sinkCount = 0;
  for (let i = 0; i < n; i++) {
    if ((!valid || valid[i] === 1) && !canReachMain[i]) sinkCount++;
  }

  return { mainSccMask, mainSccCount, sinkCount };
}

/**
 * Computes and caches static NavGraph topology via WeakMap without mutating nav:
 * - Reads JS edge objects exactly ONCE into flat CSR TypedArrays (eliminating
 *   repeated JS/cross-realm property reads).
 * - Fast-path forward + reverse BFS on flat Int32Arrays (exact largest SCC
 *   whenever |F ∩ R| > validCount / 2), with iterative Tarjan SCC fallback.
 * - Single-pass non-negative edge-cost check (hasNonNegativeCosts).
 */
function computeTopologyFromArrays(nodes, valid, validIds) {
  const n = nodes.length;

  let hasNonNegativeCosts = true;
  let validCount = 0;
  ensureTopoScratch(n, Math.max(64, n * 9));
  let fwdTo = _scFwdTo;
  let cap = _scEdgeCap;
  const fwdOff = _scFwdOff;
  const inDeg = _scInDeg;
  inDeg.fill(0, 0, n);
  let edgeCount = 0;
  const hasValid = valid !== null;

  // Single pass over JS node/edge objects -> flat CSR forward graph + in-degrees + cost check
  for (let u = 0; u < n; u++) {
    fwdOff[u] = edgeCount;
    const node = nodes[u];
    if (!node) continue;
    const uValid = !hasValid || valid[u] === 1;
    if (uValid) validCount++;
    const nb = node.nb;
    if (!nb) continue;
    const len = nb.length;
    if (len === 0) continue;
    if (uValid) {
      if (edgeCount + len > cap) {
        while (edgeCount + len > cap) cap *= 2;
        const next = new Int32Array(cap);
        next.set(fwdTo.subarray(0, edgeCount));
        fwdTo = _scFwdTo = next;
        _scRevTo = new Int32Array(cap);
        _scEdgeCap = cap;
      }
      for (let j = 0; j < len; j++) {
        const e = nb[j];
        const cost = e.cost;
        if (!(cost >= 0 && cost < Infinity)) hasNonNegativeCosts = false;
        const v = e.to;
        if (v >= 0 && v < n && (!hasValid || valid[v] === 1)) {
          fwdTo[edgeCount++] = v;
          inDeg[v]++;
        }
      }
    } else if (hasNonNegativeCosts) {
      for (let j = 0; j < len; j++) {
        const cost = nb[j].cost;
        if (!(cost >= 0 && cost < Infinity)) { hasNonNegativeCosts = false; break; }
      }
    }
  }
  fwdOff[n] = edgeCount;

  // Candidate seeds (midpoint, 25%, 75%) so isolated islands never force Tarjan fallback
  const candidateSeeds = [];
  if (validIds && validIds.length > 0) {
    const vl = validIds.length;
    candidateSeeds.push(validIds[vl >> 1]);
    if (vl > 3) candidateSeeds.push(validIds[vl >> 2], validIds[(vl * 3) >> 2]);
  } else if (validCount > 0) {
    for (let i = 0; i < n; i++) {
      if (!valid || valid[i] === 1) { candidateSeeds.push(i); break; }
    }
  }

  let mainSccMask = null;
  let mainSccCount = 0;
  let sinkCount = 0;
  let revBuilt = false;
  const revOff = _scRevOff;
  const revTo = _scRevTo;
  const fwd = _scFwd;
  const rev = _scRev;
  const queue = _scQueue;

  for (let si = 0; si < candidateSeeds.length && !mainSccMask; si++) {
    const seed = candidateSeeds[si];
    if (seed < 0 || seed >= n || (valid && valid[seed] !== 1)) continue;

    fwd.fill(0, 0, n);
    let qh = 0, qt = 0;
    fwd[seed] = 1;
    queue[qt++] = seed;
    while (qh < qt) {
      const u = queue[qh++];
      for (let e = fwdOff[u], end = fwdOff[u + 1]; e < end; e++) {
        const v = fwdTo[e];
        if (!fwd[v]) {
          fwd[v] = 1;
          queue[qt++] = v;
        }
      }
    }
    const fwdCount = qt;
    if (fwdCount <= (validCount >> 1)) continue;

    // Build flat CSR reverse graph purely from TypedArrays (zero JS object reads)
    if (!revBuilt) {
      revBuilt = true;
      revOff[0] = 0;
      for (let i = 0; i < n; i++) revOff[i + 1] = revOff[i] + inDeg[i];
      for (let i = 0; i < n; i++) inDeg[i] = revOff[i];
      for (let u = 0; u < n; u++) {
        for (let e = fwdOff[u], end = fwdOff[u + 1]; e < end; e++) {
          revTo[inDeg[fwdTo[e]]++] = u;
        }
      }
    }

    rev.fill(0, 0, n);
    qh = 0; qt = 0;
    rev[seed] = 1;
    queue[qt++] = seed;
    while (qh < qt) {
      const u = queue[qh++];
      for (let e = revOff[u], end = revOff[u + 1]; e < end; e++) {
        const v = revTo[e];
        if (!rev[v]) {
          rev[v] = 1;
          queue[qt++] = v;
        }
      }
    }

    let sccSize = 0;
    for (let i = 0; i < n; i++) {
      if (fwd[i] && rev[i]) sccSize++;
    }
    if (sccSize > (validCount >> 1)) {
      const mask = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (fwd[i] && rev[i]) mask[i] = 1;
      }
      mainSccMask = mask;
      mainSccCount = sccSize;
      let sinks = 0;
      for (let i = 0; i < n; i++) {
        if ((!valid || valid[i] === 1) && !rev[i]) sinks++;
      }
      sinkCount = sinks;
    }
  }

  if (!mainSccMask) {
    if (!revBuilt) {
      revBuilt = true;
      revOff[0] = 0;
      for (let i = 0; i < n; i++) revOff[i + 1] = revOff[i] + inDeg[i];
      for (let i = 0; i < n; i++) inDeg[i] = revOff[i];
      for (let u = 0; u < n; u++) {
        for (let e = fwdOff[u], end = fwdOff[u + 1]; e < end; e++) {
          revTo[inDeg[fwdTo[e]]++] = u;
        }
      }
    }
    const res = tarjanLargestSccFlat(fwdOff, fwdTo, revOff, revTo, valid, n);
    mainSccMask = res.mainSccMask;
    mainSccCount = res.mainSccCount;
    sinkCount = res.sinkCount;
  }

  return {
    mainSccMask,
    hasNonNegativeCosts,
    sinkCount,
    mainSccCount,
    validCount,
  };
}

export function getNavTopologyCache(nav) {
  if (!nav || !Array.isArray(nav.nodes)) {
    return {
      mainSccMask: new Uint8Array(0),
      hasNonNegativeCosts: true,
      sinkCount: 0,
      mainSccCount: 0,
      validCount: 0,
    };
  }
  const cached = TOPOLOGY_CACHE.get(nav);
  if (cached) return cached;
  const entry = computeTopologyFromArrays(nav.nodes, nav.valid || null, nav.validIds || null);
  TOPOLOGY_CACHE.set(nav, entry);
  return entry;
}

// The disposable match Worker does not reuse the workspace in another match.
// A prepared topology owns its own result mask; never drop or rebuild it here.
export function releasePreparedNavTopologyScratch(nav) {
  if (!_scN || !TOPOLOGY_CACHE.has(nav)) return false;
  _scFwdOff = _scInDeg = _scRevOff = _scFwd = _scRev = _scQueue = _scFwdTo = _scRevTo = null;
  _scN = _scEdgeCap = 0;
  return true;
}

function getBudgetState(G) {
  const tick = Number.isFinite(G?.time) ? Math.round(G.time * 60) : 0;
  let state;
  if (G && (typeof G === 'object' || typeof G === 'function')) {
    state = BUDGET_CACHE.get(G);
    if (!state) {
      state = { tick, used: 0 };
      BUDGET_CACHE.set(G, state);
    }
  } else {
    state = fallbackBudgetState;
  }
  if (state.tick !== tick) {
    state.tick = tick;
    state.used = 0; if (state.byTeam) { state.byTeam[0] = 0; state.byTeam[1] = 0; }
  }
  return state;
}

export function consumeAstarBudget(G, cost = 1, team = -1) {
  const n = Math.max(0, finite(cost, 1));
  if (n === 0) return true;
  const state = getBudgetState(G);
  if (state.used + n > MAX_ASTAR_PER_TICK) return false;
  if (team === 0 || team === 1) {
    if (!state.byTeam) state.byTeam = [0, 0];
    if (state.byTeam[team] + n > 2) return false;
    state.byTeam[team] += n;
  }
  state.used += n;
  return true;
}

export function remainingAstarBudget(G) {
  const state = getBudgetState(G);
  return Math.max(0, MAX_ASTAR_PER_TICK - state.used);
}

export function resetAstarBudget(G = null) {
  if (G && (typeof G === 'object' || typeof G === 'function')) {
    BUDGET_CACHE.delete(G);
  } else {
    fallbackBudgetState = { tick: -1, used: 0 };
  }
}

const _towerPosBuf = [0, 0, 0];
const _actorPosBuf = [0, 0, 0];
const _towerVelBuf = [0, 0, 0];
const _targetPosBuf = [0, 0, 0];
const _losA = { x: 0, y: 0, z: 0 };
const _losB = { x: 0, y: 0, z: 0 };

function compareApproachCandidate(a, b) {
  return a.heur - b.heur || a.id - b.id;
}

/**
 * Fast Tower approach pathfinder:
 * - Honors nativeTower?.approach first
 * - Uses 1D nav.cells local grid scan instead of O(V) nav.validIds scan
 * - Filters out sink/sourceOnly nodes via getNavTopologyCache(nav).mainSccMask
 * - Uses cached hasNonNegativeCosts (no per-tick O(V+E) edge scan)
 * - Evaluates at most 4 heuristic-ranked candidates with nav.path
 */
export function towerApproachPathFast(actor, nav, towerPos, halfSize, nativeTower, G, opts = null) {
  if (typeof nativeTower?.approach === 'function' && opts?.brain && opts?.engine) {
    const source = nativeTower.approach(opts.brain, towerPos, opts.engine, G) ?? null;
    if (source !== null) return source;
  }
  if (!actor || !readVec3(actor.pos, _actorPosBuf) || !readVec3(towerPos, _towerPosBuf)) return null;
  if (!nav?.nodes?.length || typeof nav.nearest !== 'function' || typeof nav.path !== 'function') return null;

  const start = nav.nearest(actor.pos, 1.2);
  if (start < 0) return null;

  const ax = _actorPosBuf[0], az = _actorPosBuf[2];
  const tx = _towerPosBuf[0], ty = _towerPosBuf[1], tz = _towerPosBuf[2];
  const hs = Math.max(0.8, finite(halfSize, 1.4));
  const jumpHeight = finite(opts?.jumpHeight, 1.63);
  const maxBoardDy = Math.min(jumpHeight, TOWER_BOARD_MAX_DY);
  const lowY = ty - maxBoardDy;
  const radius = hs + 1.5;
  const level = G?.level;
  const hasGroundHeight = Boolean(level && typeof level.groundHeight === 'function');

  const dx = ax - tx, dz = az - tz;
  const radialLen = Math.hypot(dx, dz);
  const ux = radialLen > 0.1 ? dx / radialLen : 1;
  const uz = radialLen > 0.1 ? dz / radialLen : 0;
  const approachX = tx + ux * (hs + 0.45);
  const approachZ = tz + uz * (hs + 0.45);

  const topo = getNavTopologyCache(nav);
  const enforceMainScc = topo.mainSccCount > 0 && topo.mainSccMask[start] === 1;
  const nodes = nav.nodes;
  const valid = nav.valid;
  const candidates = [];

  const considerNode = id => {
    if (valid && valid[id] !== 1) return;
    if (enforceMainScc && topo.mainSccMask[id] !== 1) return;
    const node = nodes[id];
    if (!node) return;
    const deckDx = node.x - tx;
    const deckDz = node.z - tz;
    if (Math.abs(deckDx) > radius || Math.abs(deckDz) > radius) return;
    const toDeck = Math.hypot(deckDx, deckDz);
    const height = ty - node.y;
    if (toDeck < hs - 0.2 || toDeck > radius || node.y < lowY || height < -0.25) return;
    if (hasGroundHeight && toDeck > hs + 0.65) {
      const gapX = (node.x + tx) * 0.5;
      const gapZ = (node.z + tz) * 0.5;
      if (level.groundHeight(gapX, gapZ, node.y + 0.6) === -Infinity
        && (toDeck > hs + 1.05 || height > 1.05)) return;
    }
    const approachError = Math.hypot(node.x - approachX, node.z - approachZ);
    const hDist = Math.hypot(node.x - ax, node.z - az);
    const heur = hDist + approachError * 1.5 + Math.abs(height - 0.45) * 0.2;
    candidates.push({ id, node, toDeck, height, approachError, heur });
  };

  const step = nav.step || 1;
  const originX = Number.isFinite(nav.x0) ? nav.x0 - step * 0.5 : nav.minX;
  const originZ = Number.isFinite(nav.z0) ? nav.z0 - step * 0.5 : nav.minZ;
  if (nav.cells && Number.isFinite(originX) && Number.isFinite(originZ) && nav.nx > 0 && nav.nz > 0) {
    const gx0 = Math.max(0, Math.floor((tx - radius - originX) / step));
    const gx1 = Math.min(nav.nx - 1, Math.floor((tx + radius - originX) / step));
    const gz0 = Math.max(0, Math.floor((tz - radius - originZ) / step));
    const gz1 = Math.min(nav.nz - 1, Math.floor((tz + radius - originZ) / step));
    for (let gz = gz0; gz <= gz1; gz++) {
      const rowOff = gz * nav.nx;
      for (let gx = gx0; gx <= gx1; gx++) {
        const cell = nav.cells[rowOff + gx];
        if (!cell) continue;
        for (let k = 0; k < cell.length; k++) considerNode(cell[k]);
      }
    }
  } else {
    const ids = nav.validIds;
    if (ids) {
      for (let i = 0; i < ids.length; i++) considerNode(ids[i]);
    } else {
      for (let i = 0; i < nodes.length; i++) considerNode(i);
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort(compareApproachCandidate);
  const frame = opts?.frame;
  const hasBlocked = typeof frame?.blocked === 'function';

  if (opts?.nodeOnly) {
    const nodeCandidates = [];
    for (let i = 0; i < candidates.length && nodeCandidates.length < TOWER_MAX_CANDIDATES; i++) {
      const c = candidates[i];
      if (hasBlocked) {
        const sideX = (c.node.x - tx) / Math.max(c.toDeck, 1e-6);
        const sideZ = (c.node.z - tz) / Math.max(c.toDeck, 1e-6);
        const jumpStartX = tx + sideX * (hs + 0.45);
        const jumpStartZ = tz + sideZ * (hs + 0.45);
        try {
          if (frame.blocked([c.node.x, c.node.y + 0.45, c.node.z], [jumpStartX, ty + 0.45, jumpStartZ]) === true) continue;
        } catch {
          continue;
        }
      }
      nodeCandidates.push({ node: c.node, nodeId: c.id, score: c.heur });
    }
    if (!nodeCandidates.length) return null;
    const chosen = nodeCandidates[0];
    return { path: null, node: chosen.node, nodeId: chosen.nodeId, score: chosen.score, tried: 0, candidates: nodeCandidates };
  }
  let best = null;
  let tried = 0;

  for (let i = 0; i < candidates.length && tried < TOWER_MAX_CANDIDATES; i++) {
    const c = candidates[i];
    const node = c.node;
    const lowerScore = c.approachError * 1.5 + Math.abs(c.height - 0.45) * 0.2;
    if (best && topo.hasNonNegativeCosts && lowerScore >= best.score) continue;

    if (hasBlocked) {
      const sideX = (node.x - tx) / Math.max(c.toDeck, 1e-6);
      const sideZ = (node.z - tz) / Math.max(c.toDeck, 1e-6);
      const jumpStartX = tx + sideX * (hs + 0.45);
      const jumpStartZ = tz + sideZ * (hs + 0.45);
      try {
        if (frame.blocked([node.x, node.y + 0.45, node.z], [jumpStartX, ty + 0.45, jumpStartZ]) === true) continue;
      } catch {
        continue;
      }
    }

    tried++;
    const path = nav.path(start, c.id, actor.team);
    if (!path || path.length === 0) continue;

    let routeCost = 0;
    for (let pi = 1; pi < path.length; pi++) {
      const nb = nodes[path[pi - 1]]?.nb;
      let edgeCost = 1;
      if (nb) {
        for (let ei = 0; ei < nb.length; ei++) {
          if (nb[ei].to === path[pi]) {
            edgeCost = nb[ei].cost ?? 1;
            break;
          }
        }
      }
      routeCost += edgeCost;
    }
    const score = routeCost + lowerScore;
    if (!best || score < best.score) {
      best = { path, node, nodeId: node.id, score, tried };
    }
  }

  return best;
}

/**
 * Invariant T2 (Bug A fix):
 * Computes a normalized horizontal lead movement vector toward a moving Tower
 * deck when an unboarded bot is within jump-boarding distance (<= halfSize + 1.55),
 * eliminating the old `approachHorizontal > 0.8` dead zone where bots jumped in place.
 */
export function computeTowerBoardMove(actor, towerPos, towerVel, halfSize, horizontal, dy, outMove, level = null) {
  if (!actor || !outMove || !readVec3(actor.pos, _actorPosBuf) || !readVec3(towerPos, _towerPosBuf)) {
    return false;
  }
  const hs = Math.max(0.8, finite(halfSize, 1.4));
  const ax = _actorPosBuf[0], ay = _actorPosBuf[1], az = _actorPosBuf[2];
  const tx = _towerPosBuf[0], tz = _towerPosBuf[2];
  if (Number.isFinite(dy) && (dy > TOWER_BOARD_MAX_DY || dy < -1.2)) return false;
  const dist = Number.isFinite(horizontal) ? horizontal : Math.hypot(tx - ax, tz - az);
  if (dist > hs + 1.55 || dist <= 0.05) return false;

  // Reject wide over-sea boarding leaps onto a Tower passing over water.
  if (level && typeof level.groundHeight === 'function' && dist > hs + 0.65) {
    const gapX = (ax + tx) * 0.5;
    const gapZ = (az + tz) * 0.5;
    if (level.groundHeight(gapX, gapZ, ay + 0.6) === -Infinity
      && (dist > hs + 1.05 || (Number.isFinite(dy) && dy > 1.05))) {
      return false;
    }
  }

  let vx = 0, vz = 0;
  if (towerVel && readVec3(towerVel, _towerVelBuf)) {
    vx = _towerVelBuf[0];
    vz = _towerVelBuf[2];
  }
  const leadX = tx + vx * TOWER_LEAD_SECONDS;
  const leadZ = tz + vz * TOWER_LEAD_SECONDS;
  const dx = leadX - ax;
  const dz = leadZ - az;
  const len = Math.hypot(dx, dz);
  if (len <= 1e-4) return false;

  writeMove(outMove, dx / len, dz / len);
  return true;
}

function segmentIntersectsDisk2D(ax, az, bx, bz, cx, cz, radius) {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq <= 1e-8) return Math.hypot(ax - cx, az - cz) <= radius;
  let t = ((cx - ax) * dx + (cz - az) * dz) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const px = ax + dx * t;
  const pz = az + dz * t;
  const distSq = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
  return distSq <= radius * radius;
}

/**
 * Invariants T3 / T4 / T5 (Bug B fix):
 * On a contested Tower deck, if LOS to the opposing rider is occluded by the
 * central tower pole (or physics.los returns false), outputs a slow tangent
 * micro-orbit vector clamped strictly within the safe annular band
 * [r_pole_clear (0.74m), r_safe (halfSize - 0.38 - 0.15 = 0.87m)].
 * Returns false when non-contested (no targetPos) or when LOS is already clear,
 * preserving holdGroundedTowerRider() (Invariant T4).
 */
export function computeTowerPoleOrbit(actor, towerPos, halfSize, targetPos, physics, outMove) {
  if (!actor || !targetPos || !outMove) return false;
  if (!readVec3(actor.pos, _actorPosBuf) || !readVec3(towerPos, _towerPosBuf) || !readVec3(targetPos, _targetPosBuf)) {
    return false;
  }

  const ax = _actorPosBuf[0], ay = _actorPosBuf[1], az = _actorPosBuf[2];
  const tx = _towerPosBuf[0], tz = _towerPosBuf[2];
  const ex = _targetPosBuf[0], ey = _targetPosBuf[1], ez = _targetPosBuf[2];

  const poleOccluded = segmentIntersectsDisk2D(ax, az, ex, ez, tx, tz, POLE_HALF_WIDTH + POLE_CLEARANCE);
  let physicsBlocked = false;
  if (!poleOccluded && typeof physics?.los === 'function') {
    _losA.x = ax; _losA.y = ay + 0.9; _losA.z = az;
    _losB.x = ex; _losB.y = ey + 0.9; _losB.z = ez;
    physicsBlocked = physics.los(_losA, _losB) === false;
  }
  if (!poleOccluded && !physicsBlocked) return false;

  const hs = Math.max(0.8, finite(halfSize, 1.4));
  const rSafe = Math.max(0.45, hs - PLAYER_RADIUS - DECK_EDGE_MARGIN);
  const rPoleClear = Math.min(POLE_RADIUS_CLEAR, Math.max(0.35, rSafe - 0.08));
  const rx = ax - tx;
  const rz = az - tz;
  const rDist = Math.hypot(rx, rz);

  const slotSign = actor.team === 0 ? 1 : -1;
  let mx, mz;
  if (rDist > 0.05) {
    const ux = rx / rDist;
    const uz = rz / rDist;
    mx = -uz * slotSign;
    mz = ux * slotSign;
    if (rDist > rSafe || Math.abs(rx) > rSafe || Math.abs(rz) > rSafe) {
      const pull = Math.min(2.5, 1.2 + (rDist - rSafe) * 4.0);
      mx -= ux * pull;
      mz -= uz * pull;
    } else if (rDist < rPoleClear) {
      const push = Math.min(1.5, 0.6 + (POLE_RADIUS_CLEAR - rDist) * 2.5);
      mx += ux * push;
      mz += uz * push;
    }
  } else {
    mx = slotSign;
    mz = 0;
  }

  const len = Math.hypot(mx, mz) || 1;
  writeMove(outMove, (mx / len) * TOWER_ORBIT_SPEED, (mz / len) * TOWER_ORBIT_SPEED);
  return true;
}

/**
 * Guard preventing early waypoint consumption during a 'drop' edge fall
 * while airborne > 0.45m above the landing node.
 */
export function isDropEdgeProgressSafe(brain, nav, actor) {
  if (!brain || !Array.isArray(brain.path) || !nav?.nodes || !actor?.pos) return true;
  if (actor.grounded) return true;
  const pi = brain.pi;
  if (!Number.isInteger(pi) || pi <= 0 || pi >= brain.path.length) return true;

  const prevId = brain.path[pi - 1];
  const curId = brain.path[pi];
  const edgeType = typeof nav.edgeType === 'function'
    ? nav.edgeType(prevId, curId)
    : nav.nodes[prevId]?.nb?.find(e => e.to === curId)?.type;

  if (edgeType !== 'drop') return true;
  const curNode = nav.nodes[curId];
  if (!curNode) return true;

  const ay = Array.isArray(actor.pos) ? actor.pos[1] : actor.pos.y;
  if (!Number.isFinite(ay)) return true;
  return (ay - curNode.y) <= 0.45;
}

/**
 * Velocity-aware water-edge braking guard for high-speed squid swimming (10-12 m/s).
 * Upstream _edgeGuard only probes desired input `move`, allowing squid inertia along
 * `actor.vel` to slide off water corners. Uses generic `level.groundHeight` only.
 */
const _AIR_RECOVERY_DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071],
];

export function isDualiesWeapon(actor) {
  const w = actor?.weapon;
  if (!w) return false;
  return w.kind === 'dualies' || w.behaviorKind === 'dualies' || w.catalogRecord?.family === 'dualies';
}

const WATER_PROBE_RAISED_LEDGE = 1.45;
const WATER_LEDGE_LIP_PROBE = 0.06;
const WATER_LEDGE_FOOTING_STEP = 0.24;
const WATER_LEDGE_RAYS = new WeakMap();
const WATER_LEDGE_WALL_OPTIONS = { ignoreGrates: true };

function isConnectedRaisedLedge(level, x, z, refY, actor) {
  // A second down-ray alone cannot distinguish a step from a disconnected
  // bridge above water. Require the solid front of a ledge plus its lower and
  // upper lips. In the air, accept only a rising hop over the same lower
  // footing toward the ledge. A different bank across water cannot be used
  // as proof of the launch surface.
  const world = level.triangleWorld, p = actor?.pos;
  if (!actor || typeof world?.ray !== 'function' || typeof p?.clone !== 'function') return false;
  let footing = p.y;
  if (!actor.grounded) {
    if (!(actor.vel?.y > 0)) return false;
    footing = level.groundHeight(p.x, p.z, p.y + 0.6);
    if (!Number.isFinite(footing) || footing > p.y + 0.1 || footing < p.y - WATER_PROBE_RAISED_LEDGE) return false;
  }
  const raised = level.groundHeight(x, z, refY + WATER_PROBE_RAISED_LEDGE);
  if (!Number.isFinite(raised) || raised <= p.y + 0.6 || raised > p.y + WATER_PROBE_RAISED_LEDGE) return false;
  const dx = x - p.x, dz = z - p.z, dist = Math.hypot(dx, dz);
  if (dist <= WATER_LEDGE_LIP_PROBE) return false;
  const ux = dx / dist, uz = dz / dist;
  let q = WATER_LEDGE_RAYS.get(world);
  if (!q) {
    q = { origin: p.clone(), dir: p.clone(), hit: { point: p.clone(), normal: p.clone() } };
    WATER_LEDGE_RAYS.set(world, q);
  }
  const wall = world.ray(q.origin.set(p.x, p.y + 0.22, p.z), q.dir.set(ux, 0, uz), dist, WATER_LEDGE_WALL_OPTIONS, q.hit);
  if (!wall || Math.abs(wall.normal.y) > 0.30) return false;
  const sx = wall.point.x, sz = wall.point.z;
  const lipX = ux * WATER_LEDGE_LIP_PROBE, lipZ = uz * WATER_LEDGE_LIP_PROBE;
  const lower = level.groundHeight(sx - lipX, sz - lipZ, p.y + 0.6);
  if (!Number.isFinite(lower) || Math.abs(lower - footing) > 0.35) return false;
  if (!actor.grounded) {
    // Compare the strip from the body to the lower lip, not only the lip at
    // the far wall. A <=0.24 m sampling span is narrower than the body radius.
    const span = Math.hypot(sx - p.x, sz - p.z) - WATER_LEDGE_LIP_PROBE;
    const steps = Math.ceil(span / WATER_LEDGE_FOOTING_STEP);
    for (let i = 1; i < steps; i++) {
      const u = span * (i / steps);
      const under = level.groundHeight(p.x + u * ux, p.z + u * uz, p.y + 0.6);
      if (!Number.isFinite(under) || Math.abs(under - footing) > 0.35) return false;
    }
  }
  const upper = level.groundHeight(sx + lipX, sz + lipZ, refY + WATER_PROBE_RAISED_LEDGE);
  return Number.isFinite(upper) && Math.abs(upper - raised) <= 0.25 && upper > p.y + 0.6;
}

function isWaterHazardAt(level, x, z, refY, actor) {
  // Match actor.js drowning: a finite low floor (e.g. a dry dock below the
  // waterline) is supported ground, never sea.
  const gy = level.groundHeight(x, z, refY + 0.6);
  return gy === -Infinity && !isConnectedRaisedLedge(level, x, z, refY, actor);
}

/**
 * Checks whether a stalled-ledge recovery jump toward `node` is physically safe:
 * - Prevents dualies dodge-roll misfire when firing or within post-fire `firingT > 0` window.
 * - Requires desired `move` to align with the target node rather than facing off a cliff.
 * - Rejects jumps when horizontal velocity or immediate step ahead points over water.
 */
export function isLedgeJumpSafe(actor, move, node, level, fallDeathY = -1.5) {
  if (!actor?.pos || !node || !move) return false;
  // Dualies convert jump -> dodge roll while intent.fire or weaponRunner.firingT > 0 (weapons.js:293-299).
  if (isDualiesWeapon(actor)) {
    const firingT = Number.isFinite(actor.weaponRunner?.firingT) ? actor.weaponRunner.firingT : 0;
    if (firingT > 0) {
      if (actor.intent) actor.intent.fire = false;
      return false;
    }
  }
  const ndx = node.x - actor.pos.x;
  const ndz = node.z - actor.pos.z;
  const nlen = Math.hypot(ndx, ndz);
  const ml = Math.hypot(move.x || 0, move.z || 0);
  if (nlen > 0.15 && ml > 0.05) {
    const align = ((move.x * ndx) + (move.z * ndz)) / (ml * nlen);
    if (align < 0.30) return false;
  }
  if (level && typeof level.groundHeight === 'function') {
    const py = actor.pos.y;
    const refY = Math.max(py, finite(node.y, py));
    const vx = Number.isFinite(actor.vel?.x) ? actor.vel.x : 0;
    const vz = Number.isFinite(actor.vel?.z) ? actor.vel.z : 0;
    const spd = Math.hypot(vx, vz);
    if (spd > 0.4) {
      const ux = vx / spd, uz = vz / spd;
      if (isWaterHazardAt(level, actor.pos.x + ux * 0.9, actor.pos.z + uz * 0.9, refY, actor)) {
        return false;
      }
    }
    if (ml > 0.05) {
      const ux = move.x / ml, uz = move.z / ml;
      if (isWaterHazardAt(level, actor.pos.x + ux * 0.85, actor.pos.z + uz * 0.85, refY, actor)) {
        return false;
      }
    }
  }
  return true;
}

// How long the ranked transit keeps a bot surfaced after this guard surfaced it.
export const WATER_GUARD_SURFACE_SEC = 0.6;
export function guardWaterEdgeVelocity(actor, move, level, fallDeathY = -1.5, opts = null) {
  if (!actor?.pos || !move || typeof move.set !== 'function') return false;
  if (!level || typeof level.groundHeight !== 'function') return false;

  const px = actor.pos.x;
  const py = actor.pos.y;
  const pz = actor.pos.z;
  const vx = Number.isFinite(actor.vel?.x) ? actor.vel.x : 0;
  const vz = Number.isFinite(actor.vel?.z) ? actor.vel.z : 0;
  const speed = Math.hypot(vx, vz);
  const allowJump = opts?.allowJump === true;
  const brain = opts?.brain || null;
  const nowT = Number.isFinite(opts?.nowT) ? opts.nowT : 0;

  // Matches actor.js:337 (drowning needs groundHeight === -Infinity; supported low floors are walkable).
  const isWet = (x, z) => isWaterHazardAt(level, x, z, py, actor);
  const syncWaterSlow = () => {
    if (brain) {
      brain._rkNavWaterSlowUntil = Math.max(finite(brain._rkNavWaterSlowUntil, 0), nowT + 0.55);
      // This guard has just surfaced the bot: the transit walks near water for a
      // moment instead of diving again on the next tick (squid/human flicker).
      brain._rkNavWaterSurfaceUntil = Math.max(finite(brain._rkNavWaterSurfaceUntil, 0), nowT + WATER_GUARD_SURFACE_SEC);
    }
  };

  // Airborne water-edge recovery: prevent mid-air strafe or inertia from carrying the bot off a cliff.
  if (!actor.grounded) {
    const ml = Math.hypot(move.x || 0, move.z || 0);
    // Escape destinations must be real floor below the body; the raised
    // exception is only for tracking an ongoing hop toward a proven ledge.
    const isWaterColumn = (x, z) => level.groundHeight(x, z, py + 0.6) === -Infinity;
    const overWaterNow = isWaterColumn(px, pz);
    const isAirWet = overWaterNow ? isWaterColumn : isWet;
    let velOverWater = false;
    if (speed >= 1.2) {
      const ux = vx / speed, uz = vz / speed;
      velOverWater = isAirWet(px + ux * 0.75, pz + uz * 0.75) || isAirWet(px + ux * 1.35, pz + uz * 1.35);
    }
    let moveOverWater = false;
    if (ml > 0.1) {
      const mx = move.x / ml, mz = move.z / ml;
      moveOverWater = isAirWet(px + mx * 0.75, pz + mz * 0.75) || isAirWet(px + mx * 1.3, pz + mz * 1.3);
    }
    if (!overWaterNow && !velOverWater && !moveOverWater) return false;
    if (actor.intent) actor.intent.squid = false;
    syncWaterSlow();
    // Steer back toward nearest dry land direction (preferring opposing velocity).
    const prefX = speed >= 0.8 ? -vx / speed : (ml > 0.1 ? -move.x / ml : 0);
    const prefZ = speed >= 0.8 ? -vz / speed : (ml > 0.1 ? -move.z / ml : 0);
    let bestX = 0, bestZ = 0, bestScore = -Infinity;
    for (let i = 0; i < _AIR_RECOVERY_DIRS.length; i++) {
      const dx = _AIR_RECOVERY_DIRS[i][0];
      const dz = _AIR_RECOVERY_DIRS[i][1];
      if (!isWaterColumn(px + dx * 0.9, pz + dz * 0.9) && !isWaterColumn(px + dx * 1.6, pz + dz * 1.6)) {
        const sc = dx * prefX + dz * prefZ;
        if (sc > bestScore) { bestScore = sc; bestX = dx; bestZ = dz; }
      }
    }
    if (bestScore > -Infinity) {
      move.set(bestX, 0, bestZ);
    } else if (speed >= 0.8) {
      move.set(-vx / speed, 0, -vz / speed);
    } else {
      move.set(0, 0, 0);
    }
    return true;
  }

  if (speed >= 2.2) {
    const ux = vx / speed;
    const uz = vz / speed;
    const isSquid = actor.form === 'squid' || Boolean(actor.intent?.squid);
    const tLook = isSquid ? 0.28 : 0.16;
    const maxLook = Math.min(isSquid && speed >= 8.0 ? 3.6 : 3.0, 0.55 + speed * tLook);
    const midLook = maxLook * 0.55;
    const nearLook = Math.min(1.15, 0.45 + speed * 0.10);
    const wetNear = isWet(px + ux * nearLook, pz + uz * nearLook);
    const wetFar = wetNear || isWet(px + ux * midLook, pz + uz * midLook) || isWet(px + ux * maxLook, pz + uz * maxLook);
    if (wetFar) {
      if (actor.intent) {
        actor.intent.squid = false;
        if (!allowJump) actor.intent.jump = false;
      }
      actor._s3BotFormIntentBypass = true;
      syncWaterSlow();

      // At low/medium speed with water still far (>1.15m), decelerate along safe tangent instead of
      // reversing violently (prevents bridge/pier oscillation stucks while still stopping squid inertia).
      if (!wetNear && speed < 6.0) {
        const ml = Math.hypot(move.x || 0, move.z || 0);
        if (ml > 0.1) {
          const dotV = move.x * ux + move.z * uz;
          let tx = move.x - Math.max(0, dotV) * ux;
          let tz = move.z - Math.max(0, dotV) * uz;
          const tl = Math.hypot(tx, tz);
          if (tl > 0.15 && !isWet(px + (tx / tl) * 1.1, pz + (tz / tl) * 1.1)) {
            move.set((tx / tl) * 0.7, 0, (tz / tl) * 0.7);
            return true;
          }
        }
      }

      const bx = -ux;
      const bz = -uz;
      if (!isWet(px + bx * 1.1, pz + bz * 1.1)) {
        const mx = (move.x || 0) * 0.25 + bx * 0.85;
        const mz = (move.z || 0) * 0.25 + bz * 0.85;
        const ml = Math.hypot(mx, mz);
        if (ml > 1e-4) {
          const nx = mx / ml, nz = mz / ml;
          if (!isWet(px + nx * 1.1, pz + nz * 1.1)) {
            move.set(nx, 0, nz);
            return true;
          }
        }
        move.set(bx, 0, bz);
        return true;
      }
      const angles = [0.75, -0.75, 1.5, -1.5, 2.25, -2.25];
      for (let i = 0; i < angles.length; i++) {
        const c = Math.cos(angles[i]);
        const sn = Math.sin(angles[i]);
        const rx = bx * c + bz * sn;
        const rz = -bx * sn + bz * c;
        if (!isWet(px + rx * 1.1, pz + rz * 1.1)) {
          move.set(rx, 0, rz);
          return true;
        }
      }
      move.set(0, 0, 0);
      return true;
    }
  }

  const ml = Math.hypot(move.x || 0, move.z || 0);
  if (ml > 0.1 && (actor.intent?.squid || actor.form === 'squid')) {
    const mx = move.x / ml;
    const mz = move.z / ml;
    const look = Math.min(2.6, 1.2 + speed * 0.15);
    if (isWet(px + mx * look, pz + mz * look)) {
      if (actor.intent) {
        actor.intent.squid = false;
        if (!allowJump) actor.intent.jump = false;
      }
      actor._s3BotFormIntentBypass = true;
      syncWaterSlow();
      // Only steer/override move if we replace it with a verified dry direction;
      // otherwise let native _edgeGuard handle deflection without overwriting it.
      if (isWet(px + mx * 1.3, pz + mz * 1.3)) {
        const tangents = [
          [-mz, mx], [mz, -mx],
          [(-mx - mz) * 0.7071, (-mz + mx) * 0.7071],
          [(-mx + mz) * 0.7071, (-mz - mx) * 0.7071],
          [-mx, -mz],
        ];
        for (let i = 0; i < tangents.length; i++) {
          const tx = tangents[i][0], tz = tangents[i][1];
          if (!isWet(px + tx * 1.1, pz + tz * 1.1)) {
            move.set(tx * 0.65, 0, tz * 0.65);
            return true;
          }
        }
        move.set(0, 0, 0);
        return true;
      }
      // Surfaced with the move kept: a move scaled for a slow swim near water
      // (applyRankedNavMovementPaint, this tick) goes back to its walking scale.
      const rescale = brain?._rkNavWaterSwimRescale;
      if (rescale && rescale.t === nowT && Number.isFinite(rescale.r) && rescale.r > 0) {
        move.set(move.x * rescale.r, 0, move.z * rescale.r);
        brain._rkNavWaterSwimRescale = null;
      }
      return false;
    }
  }
  return false;
}

const _anchorEnemyBuf = [0, 0, 0];
const _anchorPostBuf = [0, 0, 0];
const _coverTowerBuf = [0, 0, 0];
const _coverThreatBuf = [0, 0, 0];

/**
 * Safe high-ground lateral evade for anchor roles (`suppressAdvanceDuel` / `anchorHoldOnly`).
 * Discards all forward movement toward the enemy, clamps to the defend post leash (1.8m/2.2m),
 * and rejects any direction with water or a ledge drop (> 0.35m).
 * Returns true if a safe evade vector was written to `outMove`.
 */
export function computeAnchorEvadeMove(brain, actor, enemyPos, postPos, nativeMove, G, fallDeathY, outMove) {
  if (!brain || !actor?.pos || !outMove) return false;
  if (actor.grounded !== true || actor.climbing) return false;
  if (typeof G?.level?.groundHeight !== 'function') return false;
  const hurt = Number.isFinite(actor.lastDamage) && actor.lastDamage < 0.9;
  const lowHp = Number.isFinite(actor.hp) && actor.hp < 85;
  if (!hurt && !lowHp) return false;
  if (!readVec3(actor.pos, _actorPosBuf) || !readVec3(enemyPos, _anchorEnemyBuf)) return false;

  const ax = _actorPosBuf[0], ay = _actorPosBuf[1], az = _actorPosBuf[2];
  const ex = _anchorEnemyBuf[0], ez = _anchorEnemyBuf[2];
  const edx = ex - ax, edz = ez - az;
  const ed = Math.hypot(edx, edz);
  if (ed < 1e-4) return false;
  const enx = edx / ed, enz = edz / ed;
  // Perpendicular lateral unit vector
  const lx = -enz, lz = enx;

  let side = 0;
  if (nativeMove && Number.isFinite(nativeMove.x) && Number.isFinite(nativeMove.z)) {
    const latDot = nativeMove.x * lx + nativeMove.z * lz;
    if (Math.abs(latDot) > 0.1) side = latDot >= 0 ? 1 : -1;
  }
  if (side === 0) side = brain.strafe === -1 ? -1 : 1;

  const hasPost = readVec3(postPos, _anchorPostBuf);
  const px0 = hasPost ? _anchorPostBuf[0] : ax;
  const pz0 = hasPost ? _anchorPostBuf[2] : az;
  const deathY = finite(fallDeathY, -1.5);

  const _anchorPaintScratch = { own: 0, enemy: 0, empty: 1, n: 0 };
  const isAnchorStepSafe = (ux, uz, checkPaint) => {
    if (typeof G?.physics?.raycast === 'function') {
      const hit = G.physics.raycast({ x: ax, y: ay + 0.9, z: az }, { x: ux, y: 0, z: uz }, 1.05);
      if (hit && hit.hit && hit.normal && Math.abs(hit.normal.y) < 0.5) return false;
    }
    for (let k = 0; k < 2; k++) {
      const probe = k === 0 ? 0.5 : 1.1;
      const nx = ax + ux * probe;
      const nz = az + uz * probe;
      if (typeof brain._wet === 'function' && brain._wet(nx, nz, ay)) return false;
      const gy = G.level.groundHeight(nx, nz, ay + 0.6);
      if (!Number.isFinite(gy) || gy < deathY || Math.abs(gy - ay) > 0.35) return false;
      if (hasPost && Math.hypot(nx - px0, nz - pz0) > 2.2) return false;
      if (checkPaint && k === 1 && typeof G?.paint?.regionStats === 'function' && Number.isFinite(actor.team)) {
        const st = G.paint.regionStats(nx, gy, nz, 0.7, actor.team, _anchorPaintScratch);
        if (st && st.n > 0 && st.enemy > 0.45 && st.own < 0.2) return false;
      }
    }
    return true;
  };

  let vx = lx * side;
  let vz = lz * side;
  if (hasPost) {
    const pdx = px0 - ax, pdz = pz0 - az;
    const pDist = Math.hypot(pdx, pdz);
    if (pDist > 1.8) {
      vx = pdx / pDist;
      vz = pdz / pDist;
      // Never pull forward toward the enemy
      const fwd = vx * enx + vz * enz;
      if (fwd > 0) {
        vx -= enx * fwd;
        vz -= enz * fwd;
        const vl = Math.hypot(vx, vz);
        if (vl < 1e-4) return false;
        vx /= vl; vz /= vl;
      }
    }
  }

  if (!isAnchorStepSafe(vx, vz, true)) {
    const ox = -lx * side;
    const oz = -lz * side;
    if (isAnchorStepSafe(ox, oz, true)) {
      vx = ox; vz = oz;
    } else if (!isAnchorStepSafe(vx, vz, false)) {
      if (isAnchorStepSafe(ox, oz, false)) { vx = ox; vz = oz; }
      else return false;
    }
  }

  const speed = actor.weaponRunner?.charging ? 0.25 : 0.55;
  writeMove(outMove, vx * speed, vz * speed);
  return true;
}

/**
 * Deck-bounded pole-cover micro-evade for a grounded Tower rider facing off-tower threats.
 * Uses only legally perceived `threatPos`, deterministic `brain.t`, and strict OBB + annular
 * safety bounds so the rider never slips off the moving deck.
 */
export function computeTowerPoleCoverMove(brain, actor, towerPos, halfSize, threatPos, outMove) {
  if (!brain || !actor?.pos || !outMove) return false;
  if (!Number.isFinite(halfSize) || halfSize < 1.2) return false;
  if (!readVec3(actor.pos, _actorPosBuf) || !readVec3(towerPos, _coverTowerBuf) || !readVec3(threatPos, _coverThreatBuf)) {
    return false;
  }

  const hurt = (Number.isFinite(actor.lastDamage) && actor.lastDamage < 0.9) || (Number.isFinite(actor.hp) && actor.hp < 65);
  // Only take pole cover when under fire/injured (or not actively firing); never break a healthy firing rider's own LOS.
  if (!hurt && actor.intent?.fire) return false;

  const ax = _actorPosBuf[0], az = _actorPosBuf[2];
  const tx = _coverTowerBuf[0], tz = _coverTowerBuf[2];
  const ex = _coverThreatBuf[0], ez = _coverThreatBuf[2];

  const tdx = tx - ex, tdz = tz - ez;
  const td = Math.hypot(tdx, tdz);
  if (td < 1e-4) return false;

  // Match world.mjs physical deck half-size clamp [0.8, 1.4] and use rotation-invariant inscribed rSafe.
  const hs = Math.max(0.8, Math.min(1.4, halfSize));
  const rSafe = Math.max(0.45, hs - 0.38 - 0.15);
  const rPoleClear = Math.min(0.74, Math.max(0.35, rSafe - 0.08));
  const rBand = (rPoleClear + rSafe) * 0.5;

  const rx = ax - tx, rz = az - tz;
  const rDist = Math.hypot(rx, rz);

  // Base cover bearing: directly behind the tower pole relative to the threat
  const baseAng = Math.atan2(tdz, tdx);
  const tVal = Number.isFinite(brain.t) ? brain.t : 0;
  // When injured, tuck directly behind the pole; when healthy & idle/reloading, micro-shift outside the pole cone.
  const offsetAng = hurt ? 0 : Math.sin(tVal * 1.8) * 0.45;
  const targetAng = baseAng + offsetAng;

  const goalRx = Math.cos(targetAng) * rBand;
  const goalRz = Math.sin(targetAng) * rBand;
  const gx = goalRx - rx;
  const gz = goalRz - rz;
  const gDist = Math.hypot(gx, gz);
  if (gDist <= 0.12 && rDist <= rSafe) {
    return false;
  }

  // Emergency inward pull if near/beyond inscribed safe deck radius
  if (rDist > rSafe) {
    const inv = rDist > 1e-4 ? (1 / rDist) : 0;
    writeMove(outMove, -rx * inv * 0.40, -rz * inv * 0.40);
    return true;
  }

  // Steer tangentially around the pole rather than cutting through the pole cylinder
  const curAng = rDist > 1e-4 ? Math.atan2(rz, rx) : baseAng;
  let dAng = targetAng - curAng;
  while (dAng > Math.PI) dAng -= Math.PI * 2;
  while (dAng < -Math.PI) dAng += Math.PI * 2;

  const dirSign = dAng >= 0 ? 1 : -1;
  const tanX = -Math.sin(curAng) * dirSign;
  const tanZ = Math.cos(curAng) * dirSign;
  const radX = Math.cos(curAng);
  const radZ = Math.sin(curAng);
  const radialBias = rDist < rPoleClear ? 0.55 : (rDist > rBand + 0.05 ? -0.45 : 0);

  let vx = tanX * Math.min(1, Math.abs(dAng) * 2.5) + radX * radialBias;
  let vz = tanZ * Math.min(1, Math.abs(dAng) * 2.5) + radZ * radialBias;
  const vl = Math.hypot(vx, vz);
  if (vl < 1e-4) return false;
  vx /= vl; vz /= vl;

  const speed = Math.min(0.40, Math.max(0.18, gDist * 0.8));
  writeMove(outMove, vx * speed, vz * speed);
  return true;
}
