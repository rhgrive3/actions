import { botRawWeaponFamily } from '../bot-turf-paint.mjs';
import { getZonesPlan, getTowerPlan } from './team-tactics-zones-tower.mjs';
import { getRainmakerPlan, getClamsPlan } from './team-tactics-rainmaker-clams.mjs';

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
const actorId = actor => String(actor?.nid ?? `${actor?.team ?? 0}:${actor?.slot ?? 0}`);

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

function buildNavCache(nav) {
  const validIds = Array.isArray(nav.validIds) && nav.validIds.length
    ? nav.validIds
    : nav.nodes.map((_, idx) => idx);
  const buckets = new Map();
  const cellSize = 2.5;

  for (let i = 0; i < validIds.length; i++) {
    const id = validIds[i];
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
    for (let j = 0; j < nodes.length; j++) {
      const b = nodes[j];
      const d2 = horizDistSq(a.x, a.z, b.x, b.z);
      if (d2 <= 36) {
        sumY += b.y;
        count++;
      }
    }
    a.localAvgY = count > 0 ? sumY / count : a.y;
  }

  const cache = {
    nodeCount: nav.nodes.length,
    nodes,
    _hgRankedCache: new Map(),
    _hgResultCache: new Map(),
    findHighGround(center, minR = 4, maxR = 20, frame = null, excludePosList = null) {
      const c = toXYZ(center);
      if (!c || !nodes.length) return null;
      const rx = Math.round(c.x);
      const rz = Math.round(c.z);
      const baseKey = `${rx}:${rz}:${minR}:${maxR}`;
      let exKey = '';
      if (excludePosList && excludePosList.length) {
        for (let i = 0; i < excludePosList.length; i++) {
          const p = excludePosList[i];
          if (!p) continue;
          const px = Array.isArray(p) ? p[0] : p.x;
          const pz = Array.isArray(p) ? p[2] : p.z;
          exKey += `${Math.round(finite(px))},${Math.round(finite(pz))};`;
        }
      }
      const fullKey = `${baseKey}|${exKey}`;
      if (this._hgResultCache.has(fullKey)) {
        return this._hgResultCache.get(fullKey);
      }
      let candidates = this._hgRankedCache.get(baseKey);
      if (!candidates) {
        const minR2 = minR * minR;
        const maxR2 = maxR * maxR;
        candidates = [];
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          const d2 = horizDistSq(n.x, n.z, c.x, c.z);
          if (d2 < minR2 || d2 > maxR2) continue;
          const elevCenter = n.y - c.y;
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
      let checked = 0;
      let firstUnexcluded = null;
      let chosen = null;
      for (let i = 0; i < candidates.length && checked < 6; i++) {
        const n = candidates[i].n;
        if (isExcluded(n.x, n.z, excludePosList, 12.25)) continue;
        if (!firstUnexcluded) firstUnexcluded = n;
        checked++;
        if (canCheckLos) {
          try {
            if (frame.blocked([n.x, n.y + 1.1, n.z], aimPos) === true) continue;
          } catch {
            continue;
          }
        }
        chosen = [n.x, n.y, n.z];
        break;
      }
      if (!chosen && firstUnexcluded) chosen = [firstUnexcluded.x, firstUnexcluded.y, firstUnexcluded.z];
      if (this._hgResultCache.size > 64) this._hgResultCache.clear();
      this._hgResultCache.set(fullKey, chosen);
      return chosen;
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
        if (isExcluded(n.x, n.z, excludePosList, 12.25)) continue;
        const lateral = dx * sx + dz * sz;
        if (lateral <= 1.0) continue;
        const forward = dx * fx + dz * fz;
        const dist = Math.sqrt(d2);
        const score = lateral * 1.6 - Math.abs(forward) * 0.35 - Math.abs(dist - (minR + maxR) * 0.5) * 0.1;
        if (score > bestScore) {
          bestScore = score;
          best = n;
        }
      }
      return best ? [best.x, best.y, best.z] : null;
    },

    findForwardNode(center, towardPos, dist = 6, excludePosList = null) {
      const c = toXYZ(center);
      const t = toXYZ(towardPos);
      if (!c || !t || !nodes.length) return null;
      const dx = t.x - c.x;
      const dz = t.z - c.z;
      const len = Math.hypot(dx, dz) || 1;
      const tx = c.x + (dx / len) * dist;
      const tz = c.z + (dz / len) * dist;
      let best = null;
      let bestD2 = Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (isExcluded(n.x, n.z, excludePosList, 9.0)) continue;
        const d2 = horizDistSq(n.x, n.z, tx, tz) + Math.abs(n.y - c.y) * 1.5;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = n;
        }
      }
      return best ? [best.x, best.y, best.z] : null;
    },

    nearestPlayable(pos) {
      const p = toXYZ(pos);
      if (!p) return null;
      if (typeof nav.nearest === 'function') {
        const id = nav.nearest(p, 1.5);
        if (id >= 0 && nav.nodes[id]) {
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

export function getNavCache(nav) {
  let cached = navCaches.get(nav);
  if (!cached || cached.nodeCount !== nav.nodes.length) {
    cached = buildNavCache(nav);
    navCaches.set(nav, cached);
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
  const allyIds = allies.map(actorId).join(',');
  const overtime = engine.overtime ? 1 : 0;
  const controllingTeam = state?.controllingTeam ?? -1;
  const riders0 = state?.riders?.[0] ?? 0;
  const riders1 = state?.riders?.[1] ?? 0;
  let checkpointIndex = -1;
  if (engine.mode === 'tower' && Array.isArray(state?.checkpointCleared?.[team])) {
    checkpointIndex = state.checkpointCleared[team].filter(Boolean).length;
  } else if (engine.mode === 'rainmaker' && Array.isArray(state?.checkpoint?.passed)) {
    checkpointIndex = state.checkpoint.passed[team] ? 1 : 0;
  }
  const carrier = state?.carrier ?? '';
  const barrierActive = state?.barrier?.active ? 1 : 0;
  const b0 = state?.baskets?.[0]?.barrierOpen ? 1 : 0;
  const b1 = state?.baskets?.[1]?.barrierOpen ? 2 : 0;
  const basketsOpenMask = b0 | b1;
  let teamPowerCount = 0;
  let smallClamMask = 0;
  let enemyPowerThreat = 0;
  if (engine.mode === 'clams' && state?.inventories) {
    for (let i = 0; i < allies.length; i++) {
      const inv = state.inventories[actorId(allies[i])];
      if (inv?.power) teamPowerCount++;
      if (finite(inv?.small, 0) >= 6) smallClamMask |= (1 << i);
    }
    // Only inspect positions of enemies carrying a public Power Clam marker
    const ownBasket = engine.stage?.clams?.goals?.[1 - team];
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
  const crisis = (enemyCountVal <= 25 || (engine.mode === 'clams' && (state?.baskets?.[1 - team]?.barrierOpen || enemyPowerThreat === 1))) ? 1 : 0;
  return {
    key: `${allyIds}|${enemyAliveCount}|${overtime}|${controllingTeam}|${riders0}|${riders1}|${checkpointIndex}|${carrier}|${barrierActive}|${basketsOpenMask}|${teamPowerCount}|${smallClamMask}|${enemyPowerThreat}|${crisis}`,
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

function recomputeTeamCache(cache, engine, frame, G, allies, team, enemyAliveCount, sig, reason, nowT, callerActor, callerBaseGoal) {
  const navCache = getNavCache(G.nav);
  const state = engine.rule?.state || {};
  const ctx = {
    team,
    allies,
    allAllies: G.actors.filter(a => a && a.team === team && a.alive),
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
  const hasBotGoalFn = typeof engine.rule?.botGoal === 'function';
  for (let i = 0; i < k; i++) {
    const ally = allies[i];
    const id = actorId(ally);
    const slotIdx = assignedPerm[i];
    const slot = slots[slotIdx];
    let allyBaseGoal = null;
    if (ally === callerActor) {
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
    const allySwitchReason = prevRole === undefined ? 'init' : (prevRole === slot.role ? 'hold' : reason);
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

  cache.lastEvalTime = nowT;
  cache.sig = sig;
  cache.focusMode = Boolean(plan.focusMode);
  cache.switchReason = reason;
  cache.valid = true;
  return true;
}

export function resolveRankedTeamGoal(brain, baseGoal, engine, frame, G) {
  const actor = brain?.a;
  if (!actor || !actor.alive || (actor.team !== 0 && actor.team !== 1)) return null;
  if (!engine || !RANKED_MODES.has(engine.mode)) return null;
  if (!G || !Array.isArray(G.actors) || !G.nav || !Array.isArray(G.nav.nodes) || !G.nav.nodes.length) {
    return null;
  }

  const team = actor.team;
  const allies = [];
  for (let i = 0; i < G.actors.length; i++) {
    const a = G.actors[i];
    if (a && a.team === team && a.alive && (a === actor || a.bot || (a.bot === undefined && a.isLocal !== true && a.isBot !== false))) allies.push(a);
  }
  if (allies.length < 2) return null;

  // Deterministic ordering by actorId
  allies.sort((a, b) => {
    const ia = actorId(a);
    const ib = actorId(b);
    return ia < ib ? -1 : ia > ib ? 1 : 0;
  });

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
      sig: null,
      focusMode: false,
      switchReason: 'init',
      prevRoleById: new Map(),
      assignmentsById: new Map(),
    };
    teamPair[team] = cache;
  }

  const nowT = Number.isFinite(engine.elapsed)
    ? engine.elapsed
    : Number.isFinite(G.time)
      ? G.time
      : 0;
  if (nowT < cache.lastEvalTime) cache.lastEvalTime = -Infinity;

  const enemyAliveCount = countHudEnemyAlive(team, frame, G);
  const allAllies = G.actors.filter(a => a && a.team === team && a.alive).sort((a,b)=>actorId(a).localeCompare(actorId(b)));
  const sig = computeSignature(engine, engine.rule?.state, team, allAllies, enemyAliveCount, frame, G);
  sig.key += ':bots:' + allies.map(actorId).join(',');
  const sigChanged = !cache.sig || cache.sig.key !== sig.key;
  const timerExpired = (nowT - cache.lastEvalTime) >= CACHE_INTERVAL_S;

  if (!cache.valid || sigChanged || timerExpired) {
    const reason = sigChanged ? classifySwitchReason(cache.sig, sig) : 'timer';
    const ok = recomputeTeamCache(cache, engine, frame, G, allies, team, enemyAliveCount, sig, reason, nowT, actor, baseGoal);
    if (!ok) return null;
  }

  const id = actorId(actor);
  const entry = cache.assignmentsById.get(id);
  if (!entry) return null;

  brain._rankedRole = entry.role;
  brain._rankedFocusMode = entry.focusMode;
  brain._rankedRoleSwitchReason = entry.switchReason;

  return {
    goal: entry.goal || baseGoal || null,
    role: entry.role,
    focusMode: entry.focusMode,
    duelMaxDist: entry.duelMaxDist,
    suppressAdvanceDuel: entry.suppressAdvanceDuel,
  };
}
