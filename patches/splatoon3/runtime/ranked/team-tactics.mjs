import { getNavTopologyCache } from './nav-reachability.mjs';
import { botRawWeaponFamily } from '../bot-turf-paint.mjs';
import { getZonesPlan, getTowerPlan } from './team-tactics-zones-tower.mjs';
import { getRainmakerPlan, getClamsPlan, revalidateClamPassGoal } from './team-tactics-rainmaker-clams.mjs';
export { revalidateClamPassGoal };

export const ROLES = Object.freeze({
  OBJECTIVE_PRIMARY: 'OBJECTIVE_PRIMARY',
  VANGUARD_ESCORT: 'VANGUARD_ESCORT',
  FLANK_PRESSURE: 'FLANK_PRESSURE',
  ANCHOR_DEFEND: 'ANCHOR_DEFEND',
});

const ROLE_LIST = Object.freeze([
  ROLES.OBJECTIVE_PRIMARY,
  ROLES.VANGUARD_ESCORT,
  ROLES.FLANK_PRESSURE,
  ROLES.ANCHOR_DEFEND,
]);

const RANKED_MODES = new Set(['zones', 'tower', 'rainmaker', 'clams']);
const CACHE_INTERVAL_S = 0.30;
const HYSTERESIS_TIMER = 3.5;
const HYSTERESIS_EVENT = 0.8;

const engineCaches = new WeakMap();
const navCaches = new WeakMap();
const rainmakerNavCaches = new WeakMap();
const weaponMetaCache = new WeakMap();

// Pre-allocated scratch buffers for exact k <= 4 permutation search (zero-alloc)
const _permIndices = [0, 1, 2, 3];
const _bestPerm = [0, 1, 2, 3];
const _scoreMatrix = [
  new Float64Array(4),
  new Float64Array(4),
  new Float64Array(4),
  new Float64Array(4),
];
const _usedSlots = new Uint8Array(4);

const finite = (n, fallback = 0) => (Number.isFinite(n) ? n : fallback);
const actorId = actor => {
  const nid = actor?.nid;
  if (typeof nid === 'string') return nid;
  if (nid !== undefined && nid !== null) return '' + nid;
  return `${actor?.team ?? 0}:${actor?.slot ?? 0}`;
};

function toXYZ(p) {
  if (!p) return null;
  if (Array.isArray(p)) {
    return Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])
      ? { x: p[0], y: p[1], z: p[2] }
      : null;
  }
  return Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)
    ? { x: p.x, y: p.y, z: p.z }
    : null;
}

function horizDistSq(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

function isExcluded(nx, nz, excludePosList, minGapSq = 12.25) {
  if (!excludePosList || !excludePosList.length) return false;
  for (let i = 0; i < excludePosList.length; i++) {
    const p = excludePosList[i];
    if (!p) continue;
    const px = Array.isArray(p) ? p[0] : p.x;
    const pz = Array.isArray(p) ? p[2] : p.z;
    if (Number.isFinite(px) && Number.isFinite(pz) && horizDistSq(nx, nz, px, pz) < minGapSq) {
      return true;
    }
  }
  return false;
}

export function weaponMeta(actor) {
  const w = actor?.weapon;
  if (w && weaponMetaCache.has(w)) return weaponMetaCache.get(w);
  const rawFamily = botRawWeaponFamily(w, w?.behaviorKind || w?.kind || 'shooter');
  const range = rawFamily === 'charger' && Number.isFinite(w?.rangeMax)
    ? w.rangeMax * 0.9
    : Number.isFinite(w?.range)
      ? w.range
      : rawFamily === 'roller'
        ? 6
        : 12;
  const isAnchor = rawFamily === 'charger' || rawFamily === 'splatling' || rawFamily === 'stringer' || range >= 16;
  const isShortRange = !isAnchor && (
    range <= 10.5 || rawFamily === 'roller' || rawFamily === 'brush'
    || rawFamily === 'splatana' || rawFamily === 'dualies'
  );
  const sp = w?.special;
  const isSupport = rawFamily === 'brella'
    || sp === 'tacticooler' || sp === 'bigBubbler' || sp === 'inkStorm'
    || sp === 'storm' || sp === 'waveBreaker'
    || (!isAnchor && !isShortRange);
  const meta = Object.freeze({ range, isAnchor, isShortRange, isSupport, family: rawFamily });
  if (w && typeof w === 'object') weaponMetaCache.set(w, meta);
  return meta;
}

function buildNavCache(nav, mainRainmakerRoutes) {
  const validIds = Array.isArray(nav.validIds) && nav.validIds.length
    ? nav.validIds
    : nav.nodes.map((_, idx) => idx);
  const topology = getNavTopologyCache(nav);
  // Position-only fixtures and single-node graphs have no connected circuit.
  // Real tactical destinations stay on the returnable graph, before thinning.
  const mainMask = topology.mainSccCount > 1 ? topology.mainSccMask : null;
  const buckets = new Map();
  const cellSize = 2.5;

  for (let i = 0; i < validIds.length; i++) {
    const id = validIds[i];
    if (mainMask && mainMask[id] !== 1) continue;
    const n = nav.nodes[id];
    if (!n || (n.zone !== undefined && n.zone >= 0)) continue;
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y) || !Number.isFinite(n.z)) continue;
    const gx = Math.round(n.x / cellSize);
    const gz = Math.round(n.z / cellSize);
    const key = `${gx},${gz}`;
    const prev = buckets.get(key);
    if (!prev || n.y > prev.y) {
      buckets.set(key, { id: n.id ?? id, x: n.x, y: n.y, z: n.z, gx, gz, localAvgY: n.y });
    }
  }

  const nodes = Array.from(buckets.values());
  // Compute local floor average around each thinned node (radius ~6m) for high-ground detection
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    let sumY = 0;
    let count = 0;
    const reach = Math.ceil(6 / cellSize);
    for (let dx=-reach;dx<=reach;dx++) for(let dz=-reach;dz<=reach;dz++) {
      const b=buckets.get(`${a.gx+dx},${a.gz+dz}`);
      if (b && horizDistSq(a.x,a.z,b.x,b.z)<=36) {sumY+=b.y;count++;}
    }
    a.localAvgY = count > 0 ? sumY / count : a.y;
  }

  const cache = {
    nodeCount: nav.nodes.length,
    nodes,
    _hgRankedCache: new Map(),
    findHighGround(center, minR = 4, maxR = 20, frame = null, excludePosList = null, preferBackAxis = null) {
      const c = toXYZ(center);
      if (!c || !nodes.length) return null;
      // 0.5m quantized key prevents cache thrashing on moving objectives (Tower/Rainmaker).
      const qx = Math.round(c.x * 2), qy = Math.round(c.y * 2), qz = Math.round(c.z * 2);
      // Keep the proven main Rainmaker scoring/order while validating changes separately.
      const baseKey = mainRainmakerRoutes
        ? `${qx}:${qy}:${qz}:${Math.round(minR * 2)}:${Math.round(maxR * 2)}`
        : `${qx}:${qy}:${qz}:${minR}:${maxR}`;
      let candidates = this._hgRankedCache.get(baseKey);
      if (!candidates) {
        const cx = qx * 0.5, cy = qy * 0.5, cz = qz * 0.5;
        const minR2 = minR * minR;
        const maxR2 = maxR * maxR;
        candidates = [];
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          const d2 = horizDistSq(n.x, n.z, cx, cz);
          if (d2 < minR2 || d2 > maxR2) continue;
          const elevCenter = n.y - cy;
          const elevLocal = n.y - n.localAvgY;
          if (elevCenter < -0.5 && elevLocal < 0.5) continue;
          const dist = Math.sqrt(d2);
          const midR = (minR + maxR) * 0.5;
          const score = elevLocal * 2.5 + elevCenter * 1.5 - Math.abs(dist - midR) * 0.15;
          candidates.push({ n, score });
        }
        candidates.sort((a, b) => b.score - a.score);
        if (this._hgRankedCache.size > 64) this._hgRankedCache.clear();
        this._hgRankedCache.set(baseKey, candidates);
      }
      if (!candidates.length) return null;
      const canCheckLos = typeof frame?.blocked === 'function';
      const aimPos = [c.x, c.y + 1.0, c.z];
      const hasBack = Array.isArray(preferBackAxis) && Number.isFinite(preferBackAxis[0]) && Number.isFinite(preferBackAxis[2]);
      const passes = hasBack ? 2 : 1;
      for (let pass = 0; pass < passes; pass++) {
        for (let i = 0; i < candidates.length; i++) {
          const n = candidates[i].n;
          if (hasBack) {
            const dot = (n.x - c.x) * preferBackAxis[0] + (n.z - c.z) * preferBackAxis[2];
            // In Rainmaker retain main’s second-pass eligibility/LOS order.
            if (mainRainmakerRoutes ? (pass === 0 && dot > 3.0) : ((dot > 3.0) !== (pass === 1))) continue;
          }
          if (isExcluded(n.x, n.z, excludePosList, 12.25)) continue;
          if (canCheckLos) {
            try {
              if (frame.blocked([n.x, n.y + 1.1, n.z], aimPos) === true) continue;
            } catch {
              continue;
            }
          }
          return [n.x, n.y, n.z];
        }
      }
      return null;
    },

    findFlankNode(center, axisDir, sideSign = 1, minR = 5, maxR = 22, excludePosList = null) {
      const c = toXYZ(center);
      if (!c || !nodes.length) return null;
      const ax = Array.isArray(axisDir) ? finite(axisDir[0]) : finite(axisDir?.x);
      const az = Array.isArray(axisDir)
        ? finite(axisDir.length >= 3 ? axisDir[2] : axisDir[1])
        : finite(axisDir?.z);
      const aLen = Math.hypot(ax, az) || 1;
      const fx = ax / aLen;
      const fz = az / aLen;
      const sx = -fz * (sideSign >= 0 ? 1 : -1);
      const sz = fx * (sideSign >= 0 ? 1 : -1);
      const minR2 = minR * minR;
      const maxR2 = maxR * maxR;
      let best = null;
      let bestScore = -Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const dx = n.x - c.x;
        const dz = n.z - c.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < minR2 || d2 > maxR2) continue;
        const lateral = dx * sx + dz * sz;
        if (lateral <= 1.0) continue;
        const forward = dx * fx + dz * fz;
        const dist = Math.sqrt(d2);
        const score = lateral * 1.6 - Math.abs(forward) * 0.35 - Math.abs(dist - (minR + maxR) * 0.5) * 0.1;
        if (score <= bestScore) continue;
        if (isExcluded(n.x, n.z, excludePosList, 12.25)) continue;
        bestScore = score;
        best = n;
      }
      return best ? [best.x, best.y, best.z] : null;
    },

    // ext10 (4869992728): minCenterDist optionally rejects nodes closer than
    // that to the center (e.g. inside the 7 m Rainmaker blast radius), even
    // when they are nearest to the projected point.
    findForwardNode(center, towardPos, dist = 6, excludePosList = null, minCenterDist = 0) {
      const c = toXYZ(center);
      const t = toXYZ(towardPos);
      if (!c || !t || !nodes.length) return null;
      const minCenterD2 = Number.isFinite(minCenterDist) && minCenterDist > 0 ? minCenterDist * minCenterDist : 0;
      const dx = t.x - c.x;
      const dz = t.z - c.z;
      const len = Math.hypot(dx, dz) || 1;
      const tx = c.x + (dx / len) * dist;
      const tz = c.z + (dz / len) * dist;
      let best = null;
      let bestD2 = Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (minCenterD2 && horizDistSq(n.x, n.z, c.x, c.z) < minCenterD2) continue;
        const d2 = horizDistSq(n.x, n.z, tx, tz) + Math.abs(n.y - c.y) * 1.5;
        if (d2 >= bestD2) continue;
        if (isExcluded(n.x, n.z, excludePosList, 9.0)) continue;
        bestD2 = d2;
        best = n;
      }
      return best ? [best.x, best.y, best.z] : null;
    },

    nearestPlayable(pos) {
      const p = toXYZ(pos);
      if (!p) return null;
      if (typeof nav.nearest === 'function') {
        const id = nav.nearest(p, 1.5);
        if (id >= 0 && nav.nodes[id] && (!mainMask || mainMask[id] === 1)) {
          const n = nav.nodes[id];
          if (n.zone === undefined || n.zone < 0) return [n.x, n.y, n.z];
        }
      }
      let best = null;
      let bestD2 = Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const d2 = horizDistSq(n.x, n.z, p.x, p.z) + (n.y - p.y) * (n.y - p.y);
        if (d2 < bestD2) {
          bestD2 = d2;
          best = n;
        }
      }
      return best ? [best.x, best.y, best.z] : null;
    },
  };
  return cache;
}

export function getNavCache(nav, mainRainmakerRoutes = false) {
  // Avoid sharing entries with the differently keyed non-Rainmaker cache.
  const cacheMap = mainRainmakerRoutes ? rainmakerNavCaches : navCaches;
  let cached = cacheMap.get(nav);
  if (!cached || cached.nodeCount !== nav.nodes.length) {
    cached = buildNavCache(nav, mainRainmakerRoutes);
    cacheMap.set(nav, cached);
  }
  return cached;
}

function countHudEnemyAlive(team, frame, G) {
  const enemyTeam = 1 - team;
  const list = Array.isArray(frame?.actors) && frame.actors.length ? frame.actors : G.actors;
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a && a.team === enemyTeam && a.alive !== false) count++;
  }
  return count;
}

function computeSignature(engine, state, team, allies, enemyAliveCount, frame, G) {
  let allyIds = '';
  for (let i = 0; i < allies.length; i++) {
    if (i > 0) allyIds += ',';
    allyIds += actorId(allies[i]);
  }
  const overtime = engine.overtime ? 1 : 0;
  const controllingTeam = state?.controllingTeam ?? -1;
  let zoneOwnerMask = 0;
  let zoneThreatMask = 0;
  if (engine.mode === 'zones' && Array.isArray(state?.zones)) {
    const zCov = Array.isArray(frame?.zoneCoverage) ? frame.zoneCoverage : null;
    for (let i = 0; i < state.zones.length; i++) {
      zoneOwnerMask |= (((state.zones[i]?.team ?? -1) + 1) & 3) << (i * 2);
      const c = zCov?.[i];
      if (state.zones[i]?.team === team && Array.isArray(c)) {
        const own = finite(c[team], 0), enm = finite(c[1 - team], 0);
        if (own + enm > 0 && (enm >= 0.15 || own < 0.65)) zoneThreatMask |= (1 << i);
      }
    }
  }
  const riders0 = state?.riders?.[0] ?? 0;
  const riders1 = state?.riders?.[1] ?? 0;
  let checkpointIndex = -1;
  let checkpointInProgress = 0;
  if (engine.mode === 'tower' && Array.isArray(state?.checkpointCleared?.[team])) {
    const cleared = state.checkpointCleared[team];
    let clearedCount = 0;
    for (let i = 0; i < cleared.length; i++) if (cleared[i]) clearedCount++;
    checkpointIndex = clearedCount;
    const cpIdx = state?.checkpointIndex?.[team] ?? clearedCount;
    if (!cleared[cpIdx] && finite(state?.checkpointProgress?.[team]?.[cpIdx], 0) > 0) {
      checkpointInProgress = 1;
    }
  } else if (engine.mode === 'rainmaker' && Array.isArray(state?.checkpoint?.passed)) {
    checkpointIndex = (state.checkpoint.passed[0] ? 1 : 0) | (state.checkpoint.passed[1] ? 2 : 0);
  }
  const carrier = state?.carrier ?? '';
  const barrierActive = state?.barrier?.active ? 1 : 0;
  const barrierDanger = state?.barrier?.team === 1 - team && state?.barrier?.health < 350 ? 1 : 0;
  const barrierRespawning = engine.mode === 'rainmaker' && !barrierActive && !carrier && finite(state?.respawnRemaining, 0) > 0 ? 1 : 0;
  const pendingBreakMask = (state?.baskets?.[0]?.pendingBreak ? 1 : 0) | (state?.baskets?.[1]?.pendingBreak ? 2 : 0);
  const tuckedMask = ((state?.baskets?.[0]?.tucked || finite(state?.baskets?.[0]?.cooldown, 0) > 0) ? 1 : 0)
    | ((state?.baskets?.[1]?.tucked || finite(state?.baskets?.[1]?.cooldown, 0) > 0) ? 2 : 0);
  const b0 = state?.baskets?.[0]?.barrierOpen ? 1 : 0;
  const b1 = state?.baskets?.[1]?.barrierOpen ? 2 : 0;
  const basketsOpenMask = b0 | b1;
  let teamPowerCount = 0;
  let smallClamMask = 0;
  let openSmallMask = 0;
  let enemyPowerThreat = 0;
  if (engine.mode === 'clams' && state?.inventories) {
    const attackBasketOpen = Boolean(state?.baskets?.[team]?.barrierOpen && !state?.baskets?.[team]?.tucked);
    for (let i = 0; i < allies.length; i++) {
      const inv = state.inventories[actorId(allies[i])];
      if (inv?.power) teamPowerCount++;
      const sm = finite(inv?.small, 0);
      if (sm >= 6) smallClamMask |= (1 << i);
      if (attackBasketOpen && sm > 0) openSmallMask |= (1 << i);
    }
    // Only inspect positions of enemies carrying a public Power Clam marker
    const ownBasket = state?.baskets?.[1 - team]?.goal || engine.stage?.clams?.goals?.[1 - team];
    const bx = Array.isArray(ownBasket) ? ownBasket[0] : ownBasket?.x;
    const bz = Array.isArray(ownBasket) ? ownBasket[2] : ownBasket?.z;
    if (Number.isFinite(bx) && Number.isFinite(bz)) {
      const list = Array.isArray(frame?.actors) && frame.actors.length ? frame.actors : G.actors;
      const enemyTeam = 1 - team;
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (!a || a.team !== enemyTeam || a.alive === false) continue;
        const id = String(a.id ?? actorId(a));
        if (state.inventories[id]?.power !== true) continue;
        const px = Array.isArray(a.pos) ? a.pos[0] : a.pos?.x;
        const pz = Array.isArray(a.pos) ? a.pos[2] : a.pos?.z;
        if (Number.isFinite(px) && Number.isFinite(pz) && horizDistSq(px, pz, bx, bz) <= 26 * 26) {
          enemyPowerThreat = 1;
          break;
        }
      }
    }
  }
  const enemyCountVal = engine.counts?.[1 - team] ?? 100;
  const ownBasketObj = engine.mode === 'clams' ? state?.baskets?.[1 - team] : null;
  const ownBasketTucked = ownBasketObj ? (!!ownBasketObj.tucked || finite(ownBasketObj.cooldown, 0) > 0) : false;
  const ownBasketThreat = ownBasketObj ? ((!!ownBasketObj.barrierOpen || !!ownBasketObj.pendingBreak) && !ownBasketTucked) : false;
  const crisis = (enemyCountVal <= 25 || (engine.mode === 'clams' && (ownBasketThreat || enemyPowerThreat === 1))) ? 1 : 0;
  return {
    key: `${allyIds}|${enemyAliveCount}|${overtime}|${controllingTeam}|${zoneOwnerMask}|${zoneThreatMask}|${riders0}|${riders1}|${checkpointIndex}|${carrier}|${barrierActive}|${barrierDanger}|${barrierRespawning}|${pendingBreakMask}|${tuckedMask}|${checkpointInProgress}|${basketsOpenMask}|${teamPowerCount}|${smallClamMask}|${openSmallMask}|${enemyPowerThreat}|${crisis}`,
    allyIds,
    enemyAliveCount,
    overtime,
    crisis,
  };
}

function classifySwitchReason(prevSig, nextSig) {
  if (!prevSig) return 'init';
  if (prevSig.allyIds !== nextSig.allyIds || prevSig.enemyAliveCount !== nextSig.enemyAliveCount) {
    return 'ally-delta';
  }
  if (prevSig.overtime !== nextSig.overtime) return 'overtime';
  if (!prevSig.crisis && nextSig.crisis) return 'crisis';
  return 'objective-shift';
}

function baseRoleSuitability(actor, role, meta, engine, state) {
  const hpFrac = finite(actor.hp, 100) / 100;
  const inkFrac = finite(actor.ink, 100) / 100;
  const spReady = typeof actor.specialReady === 'function' ? !!actor.specialReady() : false;
  let score = 0;

  if (role === ROLES.OBJECTIVE_PRIMARY) {
    if (engine.mode === 'tower') {
      score += meta.isAnchor ? 3.2 : meta.isSupport ? 2.4 : 0.6;
      score += hpFrac * 2.0;
    } else if (engine.mode === 'rainmaker') {
      const isCarrier = state?.carrier === actorId(actor);
      if (isCarrier) score += 100;
      else score += meta.isAnchor ? 0.5 : 2.5;
    } else if (engine.mode === 'clams') {
      const inv = state?.inventories?.[actorId(actor)];
      if (inv?.power) score += 50;
      else score += finite(inv?.small, 0) * 2.5 + (meta.isShortRange ? 1.5 : 0.8);
    } else {
      score += meta.isSupport ? 2.8 : meta.isShortRange ? 2.2 : 1.0;
    }
    score += inkFrac * 1.2 + (spReady ? 1.0 : 0);
  } else if (role === ROLES.VANGUARD_ESCORT) {
    score += meta.isShortRange ? 3.5 : meta.isSupport ? 2.0 : 0.2;
    score += hpFrac * 1.8 + inkFrac * 1.0 + (spReady ? 1.5 : 0);
  } else if (role === ROLES.FLANK_PRESSURE) {
    const lightBonus = actor.weapon?.weight === 'light' ? 1.5 : 0;
    score += (meta.isShortRange ? 3.0 : meta.isSupport ? 1.5 : -1.0) + lightBonus;
    score += hpFrac * 1.2 + inkFrac * 1.0;
  } else if (role === ROLES.ANCHOR_DEFEND) {
    score += meta.isAnchor ? 4.2 : meta.isSupport ? 1.8 : 0.3;
    score += (hpFrac < 0.5 ? 1.2 : 0.4) + inkFrac * 0.8;
  }
  return score;
}

function solvePermutations(k, scoreMatrix, bestPerm) {
  for (let i = 0; i < k; i++) _permIndices[i] = i;
  let bestScore = -Infinity;

  function permute(depth, acc) {
    if (depth === k) {
      if (acc > bestScore) {
        bestScore = acc;
        for (let i = 0; i < k; i++) bestPerm[i] = _permIndices[i];
      }
      return;
    }
    for (let i = depth; i < k; i++) {
      const tmp = _permIndices[depth];
      _permIndices[depth] = _permIndices[i];
      _permIndices[i] = tmp;

      const slotIdx = _permIndices[depth];
      permute(depth + 1, acc + scoreMatrix[depth][slotIdx]);

      _permIndices[i] = _permIndices[depth];
      _permIndices[depth] = tmp;
    }
  }
  permute(0, 0);
}

function solveLargeTeam(k, scoreMatrix, bestPerm) {
  const used = new Uint8Array(k);
  for (let i = 0; i < k; i++) {
    let bestJ = -1;
    let bestS = -Infinity;
    for (let j = 0; j < k; j++) {
      if (!used[j] && scoreMatrix[i][j] > bestS) {
        bestS = scoreMatrix[i][j];
        bestJ = j;
      }
    }
    bestPerm[i] = bestJ;
    used[bestJ] = 1;
  }
  // 2-opt pairwise swap refinement
  let improved = true;
  let iter = 0;
  while (improved && iter++ < 12) {
    improved = false;
    for (let a = 0; a < k; a++) {
      for (let b = a + 1; b < k; b++) {
        const ja = bestPerm[a];
        const jb = bestPerm[b];
        const cur = scoreMatrix[a][ja] + scoreMatrix[b][jb];
        const swp = scoreMatrix[a][jb] + scoreMatrix[b][ja];
        if (swp > cur + 1e-9) {
          bestPerm[a] = jb;
          bestPerm[b] = ja;
          improved = true;
        }
      }
    }
  }
}

function normalizeSlots(rawSlots, k) {
  const slots = Array.isArray(rawSlots) ? rawSlots.slice(0, k) : [];
  let padIdx = 0;
  while (slots.length < k) {
    slots.push({ role: ROLE_LIST[padIdx % ROLE_LIST.length], slotIndex: slots.length });
    padIdx++;
  }
  return slots;
}

function selectPlan(mode, ctx) {
  if (mode === 'zones') return getZonesPlan(ctx);
  if (mode === 'tower') return getTowerPlan(ctx);
  if (mode === 'rainmaker') return getRainmakerPlan(ctx);
  if (mode === 'clams') return getClamsPlan(ctx);
  return null;
}

function recomputeTeamCache(cache, engine, frame, G, allies, allAllies, team, enemyAliveCount, sig, reason, nowT, callerActor, callerBaseGoal) {
  const navCache = getNavCache(G.nav, engine.mode === 'rainmaker');
  const state = engine.rule?.state || {};
  const ctx = {
    team,
    allies,
    allAllies,
    enemyAliveCount,
    engine,
    rule: engine.rule,
    state,
    frame,
    G,
    navCache,
    weaponMeta,
    ROLES,
  };

  const plan = selectPlan(engine.mode, ctx);
  if (!plan || typeof plan.buildGoal !== 'function') {
    cache.valid = false;
    return false;
  }

  const k = allies.length;
  const slots = normalizeSlots(plan.slots, k);
  const hystBonus = reason === 'timer' ? HYSTERESIS_TIMER : reason === 'init' ? 0 : HYSTERESIS_EVENT;

  // Build score matrix
  let matrix = _scoreMatrix;
  if (k > 4) {
    matrix = Array.from({ length: k }, () => new Float64Array(k));
  }
  for (let i = 0; i < k; i++) {
    const ally = allies[i];
    const id = actorId(ally);
    const meta = weaponMeta(ally);
    const prevRole = cache.prevRoleById.get(id);
    for (let j = 0; j < k; j++) {
      const slot = slots[j];
      let s = baseRoleSuitability(ally, slot.role, meta, engine, state);
      if (typeof plan.scoreBonus === 'function') {
        s += finite(plan.scoreBonus(ally, slot, j, ctx), 0);
      }
      if (prevRole === slot.role) s += hystBonus;
      matrix[i][j] = s;
    }
  }

  const assignedPerm = k <= 4 ? _bestPerm : new Int32Array(k);
  if (k <= 4) solvePermutations(k, matrix, assignedPerm);
  else solveLargeTeam(k, matrix, assignedPerm);

  const planState = { claimedClams: new Set(), claimedPositions: [] };
  cache.assignmentsById.clear();

  const frameActors = Array.isArray(frame?.actors) ? frame.actors : null;
  const needsBaseGoal = plan.needsBaseGoal !== false;
  const hasBotGoalFn = needsBaseGoal && typeof engine.rule?.botGoal === 'function';
  for (let i = 0; i < k; i++) {
    const ally = allies[i];
    const id = actorId(ally);
    const slotIdx = assignedPerm[i];
    const slot = slots[slotIdx];
    let allyBaseGoal = null;
    if (needsBaseGoal && ally === callerActor) {
      allyBaseGoal = callerBaseGoal;
    } else if (hasBotGoalFn) {
      let allyRow = frameActors ? frameActors.find(r => r && String(r.id) === id) : null;
      if (!allyRow) {
        allyRow = {
          id,
          team: ally.team,
          slot: ally.slot,
          pos: [finite(ally.pos?.x), finite(ally.pos?.y), finite(ally.pos?.z)],
          alive: true,
          grounded: !!ally.grounded,
          weight: ally.weapon?.weight || 'middle',
        };
      }
      allyBaseGoal = engine.rule.botGoal(allyRow, frame);
    }
    const built = plan.buildGoal(ally, slot, slotIdx, allyBaseGoal, planState, ctx) || {};
    const prevRole = cache.prevRoleById.get(id);
    const allySwitchReason = prevRole === undefined ? 'init' : (reason === 'timer' && prevRole === slot.role ? 'hold' : reason);
    cache.prevRoleById.set(id, slot.role);
    cache.assignmentsById.set(id, {
      goal: built.goal ?? null,
      role: slot.role,
      switchReason: allySwitchReason,
      focusMode: Boolean(plan.focusMode),
      duelMaxDist: Number.isFinite(built.duelMaxDist) ? built.duelMaxDist : 16,
      suppressAdvanceDuel: Boolean(built.suppressAdvanceDuel),
    });
  }

  cache.brakePending = false;
  if (engine.mode === 'clams') {
    for (const [from, { goal }] of cache.assignmentsById) {
      if (!goal?.pass || goal.passTo == null) continue;
      const receiver = cache.assignmentsById.get(goal.passTo);
      if (receiver && !receiver.incoming) receiver.incoming = { from, goal };
    }
    // One collection cycle can be spent braking a moving Bot with seven
    // clams. This is NOT a throw goal. Only a subsequent plan may select the
    // now-stationary teammate through the normal pass checks.
    if (!plan.focusMode && typeof frame?.blocked === 'function') {
      const inv = state?.inventories;
      for (const receiver of allies) {
        const id = actorId(receiver), entry = cache.assignmentsById.get(id);
        const action = entry?.goal?.action;
        if (entry?.incoming || (action !== 'collect' && action !== 'carry')
            || inv?.[id]?.small !== 7 || inv[id].power || receiver.bot?.a !== receiver
            || receiver.isLocal || receiver.remote || !receiver.grounded || receiver.groundTeam !== 1
            || !(Math.hypot(receiver.vel?.x, receiver.vel?.z) > 0.6)) continue;
        let best = Infinity;
        for (const donor of allies) {
          const from = actorId(donor), source = cache.assignmentsById.get(from);
          if (source?.goal?.action !== 'collect' || source.role === ROLES.ANCHOR_DEFEND
              || source.offered || donor.bot?.a !== donor || donor.isLocal || donor.remote
              || !(inv[from]?.small >= 1 && inv[from].small <= 3) || inv[from].power) continue;
          const a = donor.pos, b = receiver.pos;
          if (!a || !b) continue;
          const d = Math.hypot(a.x - b.x, a.z - b.z);
          if (d >= 4 && d <= 8 && d < best) {
            entry.incoming = { from, brakeOnly: true };
            best = d;
          }
        }
        if (entry.incoming) {
          cache.brakePending = true;
          cache.assignmentsById.get(entry.incoming.from).offered = true;
        }
      }
    }
  }
  cache.lastEvalTime = nowT;
  cache.sig = sig;
  cache.focusMode = Boolean(plan.focusMode);
  cache.switchReason = reason;
  cache.valid = true;
  return true;
}

function clearBrainRole(brain) {
  if (!brain) return null;
  brain._rankedRole = undefined;
  brain._rankedFocusMode = undefined;
  brain._rankedRoleSwitchReason = undefined;
  return null;
}

export function resolveRankedTeamGoal(brain, baseGoal, engine, frame, G) {
  const actor = brain?.a;
  if (!actor || !actor.alive || (actor.team !== 0 && actor.team !== 1)) return clearBrainRole(brain);
  if (!engine || !RANKED_MODES.has(engine.mode)) return clearBrainRole(brain);
  if (!G || !Array.isArray(G.actors) || !G.nav || !Array.isArray(G.nav.nodes) || !G.nav.nodes.length) {
    return clearBrainRole(brain);
  }

  const team = actor.team;
  let teamPair = engineCaches.get(engine);
  if (!teamPair) {
    teamPair = [null, null];
    engineCaches.set(engine, teamPair);
  }
  let cache = teamPair[team];
  if (!cache) {
    cache = {
      valid: false,
      lastEvalTime: -Infinity,
      lastTickFrame: null,
      lastTickTime: -Infinity,
      lastTickRev: NaN,
      lastAliveMask: 0,
      lastBotMask: 0,
      lastAliveCount: 0,
      lastBotCount: 0,
      lastEnemyMask: 0,
      lastEnemyCount: 0,
      sig: null,
      focusMode: false,
      switchReason: 'init',
      prevRoleById: new Map(),
      assignmentsById: new Map(),
    };
    teamPair[team] = cache;
  }

  const hasClock = Number.isFinite(engine.elapsed) || Number.isFinite(G.time);
  const nowT = Number.isFinite(engine.elapsed)
    ? engine.elapsed
    : Number.isFinite(G.time)
      ? G.time
      : 0;
  if (nowT < cache.lastEvalTime) {
    cache.lastEvalTime = -Infinity;
    cache.lastTickFrame = null;
  }

  // Zero-alloc single pass to check ally/enemy roster and per-tick cache hit
  let aliveMask = 0;
  let botMask = 0;
  let aliveCount = 0;
  let botCount = 0;
  let rosterBotCount = 0;
  let enemyMask = 0;
  let enemyCount = 0;
  const enemyTeam = 1 - team;
  const actorsList = G.actors;
  const canUseMask = actorsList.length <= 31;
  for (let i = 0; i < actorsList.length; i++) {
    const a = actorsList[i];
    if (!a) continue;
    if (a.team === team) {
      const isBot = a === actor || a.bot || (a.bot === undefined && a.isLocal !== true && a.isBot !== false);
      if (isBot) rosterBotCount++;
      if (!a.alive) continue;
      aliveCount++;
      if (canUseMask) aliveMask |= (1 << i);
      if (isBot) {
        botCount++;
        if (canUseMask) botMask |= (1 << i);
      }
    } else if (a.alive && a.team === enemyTeam) {
      enemyCount++;
      if (canUseMask) enemyMask |= (1 << i);
    }
  }
  // Solo and two-bot setups keep standalone fallback; a temporarily depleted
  // squad still needs a solo tactical plan from the same objective owner.
  if (botCount === 0 || (botCount < 2 && rosterBotCount < 3)) return clearBrainRole(brain);

  const tickRev = Number.isFinite(engine.revision) ? engine.revision : 0;
  // Same simulation tick & roster (requires monotonic clock, non-follower, <=31 actors)
  const sameTickHit = cache.valid
    && hasClock
    && canUseMask
    && !G.match?.follower
    && frame != null
    && cache.lastTickFrame === frame
    && cache.lastTickTime === nowT
    && cache.lastTickRev === tickRev
    && cache.lastAliveMask === aliveMask
    && cache.lastBotMask === botMask
    && cache.lastAliveCount === aliveCount
    && cache.lastBotCount === botCount
    && cache.lastEnemyMask === enemyMask
    && cache.lastEnemyCount === enemyCount;

  if (!sameTickHit) {
    const allies = [];
    const allAllies = [];
    for (let i = 0; i < actorsList.length; i++) {
      const a = actorsList[i];
      if (!a || a.team !== team || !a.alive) continue;
      allAllies.push(a);
      if (a === actor || a.bot || (a.bot === undefined && a.isLocal !== true && a.isBot !== false)) {
        allies.push(a);
      }
    }
    const cmpActorId = (a, b) => {
      const ia = actorId(a);
      const ib = actorId(b);
      return ia < ib ? -1 : ia > ib ? 1 : 0;
    };
    allies.sort(cmpActorId);
    if (allAllies.length === allies.length) {
      for (let i = 0; i < allies.length; i++) allAllies[i] = allies[i];
    } else {
      allAllies.sort(cmpActorId);
    }

    const enemyAliveCount = countHudEnemyAlive(team, frame, G);
    const sig = computeSignature(engine, engine.rule?.state, team, allAllies, enemyAliveCount, frame, G);
    let botIdsKey = ':bots:';
    for (let i = 0; i < allies.length; i++) {
      if (i > 0) botIdsKey += ',';
      botIdsKey += actorId(allies[i]);
    }
    sig.key += botIdsKey;
    const sigChanged = !cache.sig || cache.sig.key !== sig.key;
    const timerExpired = (nowT - cache.lastEvalTime) >= CACHE_INTERVAL_S;

    // An actual swim stop may land just after the periodic 0.30s plan.
    // Re-evaluate once on crossing the native readiness gate, not a second
    // full cycle later. Recompute consumes the offer; no per-frame replan.
    const brakeReady = cache.brakePending && allies.some(a =>
      cache.assignmentsById.get(actorId(a))?.incoming?.brakeOnly &&
      Math.hypot(a.vel?.x, a.vel?.z) <= 0.6);
    if (!cache.valid || sigChanged || timerExpired || brakeReady) {
      const reason = sigChanged ? classifySwitchReason(cache.sig, sig) : brakeReady ? 'brake-ready' : 'timer';
      const ok = recomputeTeamCache(cache, engine, frame, G, allies, allAllies, team, enemyAliveCount, sig, reason, nowT, actor, baseGoal);
      if (!ok) return clearBrainRole(brain);
    }
    cache.lastTickFrame = frame;
    cache.lastTickTime = nowT;
    cache.lastTickRev = tickRev;
    cache.lastAliveMask = aliveMask;
    cache.lastBotMask = botMask;
    cache.lastAliveCount = aliveCount;
    cache.lastBotCount = botCount;
    cache.lastEnemyMask = enemyMask;
    cache.lastEnemyCount = enemyCount;
  }

  const id = actorId(actor);
  const entry = cache.assignmentsById.get(id);
  if (!entry) return clearBrainRole(brain);

  brain._rankedRole = entry.role;
  brain._rankedFocusMode = entry.focusMode;
  brain._rankedRoleSwitchReason = entry.switchReason;

  let resolvedGoal = entry.goal || baseGoal || null;
  // Keep moving Tower ride goal aligned to live tower position during the 0.30s cache window.
  if (engine.mode === 'tower' && resolvedGoal?.action === 'ride') {
    const livePos = engine.rule?.state?.position;
    if (Array.isArray(livePos) && livePos.length >= 3 && Number.isFinite(livePos[0]) && Number.isFinite(livePos[2])) {
      resolvedGoal = { ...resolvedGoal, pos: [livePos[0], livePos[1], livePos[2]] };
    }
  }

  return {
    goal: resolvedGoal,
    role: entry.role,
    incoming: entry.incoming,
    focusMode: entry.focusMode,
    duelMaxDist: entry.duelMaxDist,
    suppressAdvanceDuel: entry.suppressAdvanceDuel,
  };
}
