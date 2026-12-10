const escortAction = value => value === 'barrier' || value === 'defend';
const towerCombatAction = value => value === 'ride' || value === 'defend';
// Clam collectors, carriers and basket defenders fight visible nearby enemies.
// A scoring throw keeps its rule-owned aim and release timing.
const clamCombatAction = value => value === 'collect' || value === 'carry' || value === 'defend';
import { firstThreeFinite } from './coordinates.mjs';
import { OWNED_RANKED_BLOCKED } from './frame-ownership.mjs';
import { resolveRankedTeamGoal, revalidateClamPassGoal } from './team-tactics.mjs';
import { specialAllowsMain } from '../bot-special-movement.mjs';
import { botCoverRankedDuelParams, botCoverIsTargetHidden, botCoverPreTailClearance, botCoverResetState, botCoverResetSteerState } from '../bot-cover-combat.mjs';
import {
  botEvaluateTurfPaint,
  botStabilizeTurfAim,
  botApplyTurfPaintMechanics,
  botSafeRankedFire,
  botMidProbeParams,
  botResolveProbeGroundY,
  botRawWeaponFamily,
  botWeaponPaintProfile,
} from '../bot-turf-paint.mjs';
import { selectRankedRoute, resetRankedRouteState } from './nav-routes.mjs';
import { applyRankedNavMovementPaint, clearRankedTransitLatches } from './nav-movement-paint.mjs';
import { getWallClimbIndex, findWallClimbCandidate, updateRankedWallClimb, resetRankedWallClimbState } from './nav-wall-climb.mjs';
import { getNavTopologyCache, consumeAstarBudget, towerApproachPathFast, computeTowerBoardMove, computeTowerPoleOrbit, isDropEdgeProgressSafe, guardWaterEdgeVelocity, isDualiesWeapon, isLedgeJumpSafe } from './nav-reachability.mjs';
const _navBoardScratch = { x: 0, y: 0, z: 0 };
const DEFAULT_NAV_FLAGS = Object.freeze({ routes: true, paint: true, climb: true, reachability: true });
function navTacticsFlags(G) {
  const ab = G?.match?.opts?.navTacticsAblation;
  if (!ab) return DEFAULT_NAV_FLAGS;
  return {
    routes: ab.routes !== false,
    paint: ab.paint !== false,
    climb: ab.climb !== false,
    reachability: ab.reachability !== false,
  };
}
const _rankedPaintOpts = {
  currentWantYaw: 0,
  currentWantPitch: 0,
  rankedMode: true,
  rankedLayer: 2,
  suppressStrafe: false,
  preserveAim: false,
  forcePaintLatch: false,
};
const _rankedAheadScratch = { own: 0, enemy: 0, empty: 1, n: 0 };
const clamArcMemo = new WeakMap();
// Exact, directly evaluated angles; no trigonometric approximation or reordered arithmetic.
const CLAM_ARC_SAMPLES = Array.from({ length: 211 }, (_, step) => {
  const pitch = -1.1 + step * 0.01;
  return { pitch, cosine: Math.cos(pitch), sine: Math.sin(pitch) };
});
function captureRankedTail(dt, move, yaw, pitch, distance, moving) {
  // Assigned once per brain; avoid a fresh interceptor closure per update.
  const out = this._rankedTailArguments || (this._rankedTailArguments = []);
  out.length = arguments.length;
  if (out.length > 0) out[0] = dt; if (out.length > 1) out[1] = move;
  if (out.length > 2) out[2] = yaw; if (out.length > 3) out[3] = pitch;
  if (out.length > 4) out[4] = distance; if (out.length > 5) out[5] = moving;
  for (let i = 6; i < out.length; i++) out[i] = arguments[i];
  this._rankedTailReady = true;
}
const RANKED_MODES = new Set(['zones', 'tower', 'rainmaker', 'clams']);
const CHARGE_KINDS = new Set(['charger', 'splatling', 'stringer', 'splatana']);
const finite = (n, fallback = 0) => Number.isFinite(n) ? n : fallback;
const point = value => {
  if (firstThreeFinite(value)) return { x: value[0], y: value[1], z: value[2] };
  if (!value) return null;
  const x = value.x, y = value.y, z = value.z;
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)
    ? { x: value.x, y: value.y, z: value.z } : null;
};
const actorId = actor => String(actor?.nid ?? `${actor?.team ?? 0}:${actor?.slot ?? 0}`);

function frameActor(actor, frame) {
  const id = actorId(actor);
  const found = (frame?.actors || []).find(row => row.id === id);
  const pos = actor?.pos;
  return found || {
    id, team: actor.team, slot: actor.slot,
    pos: pos ? [pos.x, pos.y, pos.z] : [0, 0, 0],
    alive: !!actor.alive, grounded: !!actor.grounded, remote: !!actor.remote,
    onTower: !!actor._rankedOnTower,
    weight: actor.weapon?.weight || 'middle', swimming: actor.form === 'squid',
  };
}

// A live tower collider owns local contact; an escort goal or nearby floor
// must not masquerade as the moving deck. Keep the geometric fallback only
// for callers that have no installed collider.
function groundedTowerRider(actor, row, engine, world, fallback = null) {
  if (!actor?.grounded) return false;
  const id = world?.towerBlockId;
  if (Number.isInteger(id) && id >= 0) return actor.ground?.hit === true && actor.ground.block === id;
  if (row?.onTower === true) return true;
  const platform = point(engine.rule?.state?.position) || fallback;
  if (!platform) return false;
  const half = finite(engine.stage?.tower?.halfSize, 1.4);
  const dy = actor.pos.y - platform.y;
  return Math.abs(actor.pos.x - platform.x) <= half
    && Math.abs(actor.pos.z - platform.z) <= half
    && dy >= -0.28 && dy <= 0.32;
}

function holdGroundedTowerRider(brain, actor) {
  if (actor.specialActive?.id === 'inkjet' || actor.specialActive?.id === 'zipcaster') return;
  actor.intent?.move?.set?.(0, 0, 0);
  actor.intent.jump = false;
  brain.mvMag = 0;
  brain.noProg = 0;
  brain._needJump = false;
}

function aimTarget(actor, goal) {
  const p = point(goal.aim) || point(goal.pos);
  // Ranked rule goals provide world-space aim points. Magnitude alone cannot
  // distinguish a point near the origin from a normalized direction vector.
  return p;
}

function clamThrowAim(actor, goal, engine, frame = null) {
  const target = point(goal.pos);
  if (!target) return null;
  const dx = target.x - actor.pos.x, dz = target.z - actor.pos.z;
  const horizontal = Math.hypot(dx, dz);
  if (horizontal < 0.05) return { point: target, reachable: true };
  const inventory = engine.rule?.state?.inventories?.[actorId(actor)];
  const speed = (inventory?.power ? 8.2 : 10.4) * 60 * 0.02;
  const targetY = target.y + (goal.pass ? 0.9 : 0.55);
  const height = targetY - (actor.pos.y + 1.15);
  let bestPitch = 0, bestError = Infinity;
  const finiteInputs = Number.isFinite(horizontal) && Number.isFinite(height) && Number.isFinite(speed);
  const memo = finiteInputs && clamArcMemo.get(actor);
  if (memo && Object.is(memo.horizontal, horizontal) && Object.is(memo.height, height) && Object.is(memo.speed, speed)) {
    bestPitch = memo.bestPitch; bestError = memo.bestError;
  } else {
  // The objective model applies a fixed loft to clam throws. Solve the
  // corresponding ballistic arc so the flight crosses the basket or pass
  // target instead of aiming along a level line.
  for (let step = 0; step <= 210; step++) {
    const { pitch, cosine, sine } = CLAM_ARC_SAMPLES[step];
    const flight = horizontal / (speed * cosine);
    const y = speed * (sine + 0.42) * flight - 4.9 * flight * flight;
    const error = Math.abs(y - height);
    if (error < bestError) { bestPitch = pitch; bestError = error; }
  }
    if (finiteInputs) clamArcMemo.set(actor, { horizontal, height, speed, bestPitch, bestError });
  }
  const reach = inventory?.power ? 14 : 18;
  let reachable = horizontal <= reach && bestError <= 1.55;
  // Two straight chords are not a physical scoring arc and can hit the
  // basket support even when the native projectile would score. Keep this
  // optional conservative gate for teammate passes only; actual scoring
  // throws are still collision- and score-checked by the unchanged rule.
  if (goal.pass && reachable && typeof frame?.blocked === 'function' && horizontal > 2.2) {
    const memoEntry = finiteInputs ? clamArcMemo.get(actor) : null;
    if (memoEntry && memoEntry.blockedFrame === frame && memoEntry.tx === target.x && memoEntry.tz === target.z) {
      if (memoEntry.arcBlocked) reachable = false;
    } else {
      const startPt = [actor.pos.x, actor.pos.y + 1.15, actor.pos.z];
      const endPt = [target.x, targetY, target.z];
      const cosP = Math.cos(bestPitch), sinP = Math.sin(bestPitch);
      const flight = horizontal / Math.max(0.1, speed * cosP);
      const halfT = flight * 0.5;
      const midY = actor.pos.y + 1.15 + speed * (sinP + 0.42) * halfT - 4.9 * halfT * halfT;
      const midPt = [actor.pos.x + dx * 0.5, Math.max(actor.pos.y + 1.2, midY), actor.pos.z + dz * 0.5];
      let arcBlocked = false;
      try {
        arcBlocked = frame.blocked(startPt, midPt) === true || frame.blocked(midPt, endPt) === true;
      } catch { /* ignore mock errors */ }
      if (memoEntry) {
        memoEntry.blockedFrame = frame;
        memoEntry.tx = target.x;
        memoEntry.tz = target.z;
        memoEntry.arcBlocked = arcBlocked;
      }
      if (arcBlocked) reachable = false;
    }
  }
  return {
    point: {
      x: actor.pos.x + dx,
      y: actor.pos.y + 1.1 + Math.tan(bestPitch) * horizontal,
      z: actor.pos.z + dz,
    },
    reachable,
  };
}

const _navCostPropsCache = new WeakMap();
function getNavCostProps(nav) {
  const nodes = nav?.nodes;
  if (!Array.isArray(nodes) || !nodes.length) return { nonNegative: false, metric: false };
  const useCache = nodes.length >= 64;
  if (useCache) {
    const cached = _navCostPropsCache.get(nodes);
    if (cached) return cached;
  }
  let nonNegative = true;
  let metric = true;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n || !Array.isArray(n.nb)) continue;
    for (let j = 0; j < n.nb.length; j++) {
      const edge = n.nb[j];
      const cost = edge?.cost;
      if (!Number.isFinite(cost) || cost < 0) {
        nonNegative = false;
        metric = false;
        break;
      }
      if (metric) {
        const dst = nodes[edge.to];
        if (!dst || !Number.isFinite(n.x) || !Number.isFinite(n.z)
          || !Number.isFinite(dst.x) || !Number.isFinite(dst.z)
          || cost + 1e-6 < Math.hypot(dst.x - n.x, dst.z - n.z)) {
          metric = false;
        }
      }
    }
    if (!nonNegative) break;
  }
  const props = { nonNegative, metric };
  if (useCache) _navCostPropsCache.set(nodes, props);
  return props;
}

const _rankedZoneBoundsScratch = { hasZone: false, cx: 0, cz: 0, halfX: 0, halfZ: 0 };
function resolveZoneScanBounds(goal, engine, objective, out) {
  out.hasZone = false;
  out.cx = objective.x;
  out.cz = objective.z;
  out.halfX = 0;
  out.halfZ = 0;
  const gzW = goal?.zoneSize?.[0];
  const gzD = goal?.zoneSize?.[1];
  if (Array.isArray(goal?.zoneCenter) && Array.isArray(goal?.zoneSize)
    && Number.isFinite(goal.zoneCenter[0]) && Number.isFinite(goal.zoneCenter[2])
    && Number.isFinite(gzW) && Number.isFinite(gzD)
    && gzW > 0 && gzD > 0) {
    out.hasZone = true;
    out.cx = goal.zoneCenter[0];
    out.cz = goal.zoneCenter[2];
    out.halfX = Math.max(1.0, gzW * 0.5);
    out.halfZ = Math.max(1.0, gzD * 0.5);
    return out;
  }
  const zones = engine?.stage?.zones;
  if (Array.isArray(zones) && zones.length) {
    let bestZ = null;
    let bestD = Infinity;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      const c = z?.center || z?.pos;
      const sz = z?.size;
      if (!Array.isArray(c) || !Array.isArray(sz)) continue;
      const szW = sz[0], szD = sz[1];
      if (!Number.isFinite(c[0]) || !Number.isFinite(c[2]) || !Number.isFinite(szW) || !Number.isFinite(szD)) continue;
      if (szW <= 0 || szD <= 0) continue;
      const hx = Math.max(1.0, szW * 0.5);
      const hz = Math.max(1.0, szD * 0.5);
      const dx = Math.abs(objective.x - c[0]);
      const dz = Math.abs(objective.z - c[2]);
      if (dx <= hx + 0.5 && dz <= hz + 0.5) {
        bestZ = { cx: c[0], cz: c[2], halfX: hx, halfZ: hz };
        break;
      }
      const d = Math.hypot(dx, dz);
      if (d < bestD && d <= Math.max(hx, hz) + 4.0) {
        bestD = d;
        bestZ = { cx: c[0], cz: c[2], halfX: hx, halfZ: hz };
      }
    }
    if (bestZ) {
      out.hasZone = true;
      out.cx = bestZ.cx;
      out.cz = bestZ.cz;
      out.halfX = bestZ.halfX;
      out.halfZ = bestZ.halfZ;
    }
  }
  return out;
}

const _nonNegGraphMemo = new WeakMap();
const _unreachableGraphMemo = new WeakMap();
const UNREACHABLE_MEMO_LIMIT = 8192;

function isNavNonNegative(nav, isStandardGraph) {
  if (isStandardGraph) {
    const cached = _nonNegGraphMemo.get(nav);
    if (cached !== undefined) return cached;
  }
  const ok = nav.nodes.every(n => n.nb.every(edge => Number.isFinite(edge.cost) && edge.cost >= 0));
  if (isStandardGraph) _nonNegGraphMemo.set(nav, ok);
  return ok;
}

export function towerApproachPath(brain, target, engine, G, frame, jumpHeight, nativeTower) {
  const source = nativeTower?.approach?.(brain, target, engine, G) ?? null;
  if (source !== null) return source;
  const nav = G?.nav, actor = brain.a;
  if (!nav?.nodes?.length || typeof nav.nearest !== 'function' || typeof nav.path !== 'function') return false;
  const start = nav.nearest(actor.pos, 1.2);
  if (start < 0) return false;
  const halfSize = Math.max(0.8, finite(engine.stage?.tower?.halfSize, 1.4));
  const dx = actor.pos.x - target.x, dz = actor.pos.z - target.z;
  const radialLength = Math.hypot(dx, dz);
  let ux = radialLength > 0.1 ? dx / radialLength : 1;
  let uz = radialLength > 0.1 ? dz / radialLength : 0;
  const approachX = target.x + ux * (halfSize + 0.45);
  const approachZ = target.z + uz * (halfSize + 0.45);
  const lowY = target.y - jumpHeight - 0.2;
  // Standard runtime NavGraph (active canonical withPathMemo) is immutable after build;
  // custom or monkey-patched test graphs always verify non-negativity synchronously.
  const isStandardGraph = typeof nav.withPathMemo === 'function' && Array.isArray(nav._pathMemo);
  const nodeCount = nav.nodes.length;
  let unreachable = null;
  if (isStandardGraph) {
    unreachable = _unreachableGraphMemo.get(nav);
    if (!unreachable) {
      unreachable = new Set();
      _unreachableGraphMemo.set(nav, unreachable);
    }
  }
  const costProps = getNavCostProps(nav);
  const startNode = nav.nodes[start];
  const useMetricBound = costProps.metric && !!startNode;
  let candidateIds = nav.validIds || [];
  if (Array.isArray(nav.cells) && Number.isFinite(nav.step) && nav.step > 0
    && Number.isFinite(nav.x0) && Number.isFinite(nav.z0)
    && Number.isInteger(nav.nx) && Number.isInteger(nav.nz) && nav.nx > 0 && nav.nz > 0) {
    const rad = Math.ceil((halfSize + 1.6) / nav.step) + 1;
    const ix0 = Math.round((target.x - nav.x0) / nav.step);
    const iz0 = Math.round((target.z - nav.z0) / nav.step);
    const minIx = Math.max(0, ix0 - rad), maxIx = Math.min(nav.nx - 1, ix0 + rad);
    const minIz = Math.max(0, iz0 - rad), maxIz = Math.min(nav.nz - 1, iz0 + rad);
    const localIds = [];
    for (let iz = minIz; iz <= maxIz; iz++) {
      const rowOff = iz * nav.nx;
      for (let ix = minIx; ix <= maxIx; ix++) {
        const bucket = nav.cells[rowOff + ix];
        if (bucket) {
          for (let bi = 0; bi < bucket.length; bi++) {
            const id = bucket[bi];
            if (nav.valid ? nav.valid[id] : (nav.validIds || []).includes(id)) localIds.push(id);
          }
        }
      }
    }
    if (localIds.length > 0) {
      candidateIds = localIds;
    }
  }
  const candidates = [];
  let order = 0;
  for (const id of candidateIds) {
    const node = nav.nodes[id];
    if (!node) continue;
    const deckDx = node.x - target.x, deckDz = node.z - target.z;
    if ((Math.abs(deckDx) > halfSize + 1.5 || Math.abs(deckDz) > halfSize + 1.5) && !Number.isNaN(deckDx) && !Number.isNaN(deckDz)) continue;
    const toDeck = Math.hypot(deckDx, deckDz);
    const height = target.y - node.y;
    if (toDeck < halfSize - 0.2 || toDeck > halfSize + 1.5 || node.y < lowY || height < -0.25) continue;
    const approachError = Math.hypot(node.x - approachX, node.z - approachZ);
    const lowerScore = approachError * 1.5 + Math.abs(height - 0.45) * 0.2;
    candidates.push({ id, node, toDeck, lowerScore, bound: lowerScore + (useMetricBound ? Math.hypot(node.x - startNode.x, node.z - startNode.z) : Math.hypot(node.x - actor.pos.x, node.z - actor.pos.z) * 0.35), order: order++ });
  }
  if (!candidates.length) return false;
  const nonNegativeRouteCosts = isNavNonNegative(nav, isStandardGraph);
  if (nonNegativeRouteCosts) {
    // Evaluate id === start first (0 route cost) and then ascending lowerScore so
    // optimal candidates prune unreachable high-cost nodes without running failing A*.
    candidates.sort((a, b) => (b.id === start ? 1 : 0) - (a.id === start ? 1 : 0) || a.lowerScore - b.lowerScore || a.order - b.order);
  }
  const teamSlot = Number.isInteger(actor.team) && actor.team >= 0 && actor.team < 4 ? actor.team : -1;
  let best = null;
  for (let ci = 0; ci < candidates.length; ci++) {
    const c = candidates[ci];
    if (best && nonNegativeRouteCosts && c.lowerScore > best.score) {
      if (c.id !== start) break;
      continue;
    }
    if (best && costProps.metric && c.bound >= best.score + 1e-9) continue;
    const { id, node, toDeck, lowerScore } = c;
    const sideX = (node.x - target.x) / Math.max(toDeck, 1e-6);
    const sideZ = (node.z - target.z) / Math.max(toDeck, 1e-6);
    const jumpStart = [target.x + sideX * (halfSize + 0.45), target.y, target.z + sideZ * (halfSize + 0.45)];
    if (typeof frame?.blocked === 'function') {
      try {
        if (frame.blocked([node.x, node.y + 0.45, node.z], [jumpStart[0], jumpStart[1] + 0.45, jumpStart[2]]) === true) continue;
      } catch { continue; }
    }
    let path;
    let routeCost = 0;
    if (id === start && isStandardGraph && nonNegativeRouteCosts) {
      path = [start];
    } else {
      const useUnreachable = Boolean(unreachable && teamSlot >= 0);
      const pairKey = useUnreachable ? ((teamSlot * nodeCount + start) * nodeCount + id) : -1;
      if (useUnreachable && unreachable.has(pairKey)) continue;
      path = nav.path(start, id, actor.team);
      if (!path) {
        if (useUnreachable && unreachable.size < UNREACHABLE_MEMO_LIMIT) unreachable.add(pairKey);
        continue;
      }
      for (let i = 1; i < path.length; i++) {
        const edge = nav.nodes[path[i - 1]].nb.find(item => item.to === path[i]);
        routeCost += edge?.cost ?? 1;
      }
    }
    const score = routeCost + lowerScore;
    if (!best || score < best.score || (score === best.score && c.order < best.order)) best = { path, node, score, order: c.order };
  }
  if (!best) return false;
  brain.path = best.path;
  brain.pi = Math.min(1, best.path.length - 1);
  brain.goal = best.node.id;
  brain.bestD = Infinity;
  brain.noProg = 0;
  brain._rankedApproachGoal = { x: target.x, y: target.y, z: target.z };
  brain._rankedApproachNode = best.node.id;
  return true;
}

function compareApproach(a, b) { return a.score - b.score || a.order - b.order; }
function siftApproach(heap, index) {
  const value = heap[index], n = heap.length;
  while (index * 2 + 1 < n) {
    let child = index * 2 + 1;
    if (child + 1 < n && compareApproach(heap[child + 1], heap[child]) < 0) child++;
    if (compareApproach(value, heap[child]) <= 0) break;
    heap[index] = heap[child]; index = child;
  }
  heap[index] = value;
}

function rainmakerBarrierApproach(brain, objective, shieldAim, frame, G, standOff = null, safeMin = 0) {
  const nav = G?.nav, actor = brain.a;
  if (!nav?.nodes?.length || typeof nav.nearest !== 'function' || typeof nav.path !== 'function') return null;
  const center = point(shieldAim) || objective;
  const target = [center.x, center.y + 1, center.z];
  const rawFamily = typeof botRawWeaponFamily === 'function' ? botRawWeaponFamily(actor.weapon, actor.weapon?.behaviorKind || actor.weapon?.kind || 'shooter') : (actor.weapon?.behaviorKind || actor.weapon?.kind || 'shooter');
  const rawRange = rawFamily === 'charger' && Number.isFinite(actor.weapon?.rangeMax)
    ? actor.weapon.rangeMax * 0.9
    : Number.isFinite(actor.weapon?.range)
      ? actor.weapon.range
      : rawFamily === 'roller' ? 6 : 12;
  const range = Math.max(5, rawRange);
  const maxApproachR = range * 0.82;
  const start = nav.nearest(actor.pos, 1.2);
  if (start < 0) return null;

  const candidates = [];
  const lazyBlocked = typeof frame?.blocked === 'function' && frame[OWNED_RANKED_BLOCKED] === frame.blocked;
  const standOffDist = standOff ? Math.min(horizontalDistance(standOff, center) - 0.5, range * 0.78) : 1.9;
  const minDistance = Math.max(safeMin, Math.max(1.9, standOffDist));
  if (minDistance > maxApproachR) return null;
  for (const id of nav.validIds || []) {
    const node = nav.nodes[id];
    const centerDx=node.x-center.x, centerDz=node.z-center.z;
    if((Math.abs(centerDx)>maxApproachR || Math.abs(centerDz)>maxApproachR) && Number.isFinite(centerDx) && Number.isFinite(centerDz))continue;
    const distance = Math.hypot(centerDx,centerDz);
    // Keep a little room for projectile spread while staying inside this
    // weapon's actual reach. A point on the live nav graph avoids steering
    // through the raised center slab to a geometrically convenient point.
    if (distance < minDistance || distance > maxApproachR) continue;
    const pitch = Math.atan2(center.y + 1 - (node.y + 1.1), distance);
    // Source-guided shooter rounds are unreliable at steep downward angles;
    // prefer a reachable level firing lane when the stage offers one.
    if (Math.abs(pitch) > 0.55) continue;
    if (!lazyBlocked && typeof frame?.blocked === 'function') {
      try {
        if (frame.blocked([node.x, node.y + 1.1, node.z], target) === true) continue;
      } catch { continue; }
    }
    const travel = Math.hypot(node.x - actor.pos.x, node.z - actor.pos.z);
    // Favor a close, exposed firing position inside native weapon reach. A
    // shorter real projectile path reduces spread and flight error; route cost
    // still breaks ties between equally close reachable positions.
    const score = travel * 0.35 + (standOff ? horizontalDistance(node,standOff)*5 : distance*5) + Math.abs(node.y - actor.pos.y) * 5;
    candidates.push({ node, score, order: candidates.length });
  }
  for (let i = (candidates.length >>> 1) - 1; i >= 0; i--) siftApproach(candidates, i);
  while (candidates.length) {
    const { node } = candidates[0], last = candidates.pop();
    if (candidates.length) { candidates[0] = last; siftApproach(candidates, 0); }
    if (lazyBlocked) {
      try { if (frame.blocked([node.x,node.y+1.1,node.z],target) === true) continue; }
      catch { continue; }
    }
    if (!nav.path(start, node.id, actor.team)) continue;
    return { x: node.x, y: node.y, z: node.z, node: node.id };
  }
  return null;
}

function decayAccidentalClimbCd(brain, dt) {
  if (brain._accidentalClimbCd > 0) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
    brain._accidentalClimbCd = Math.max(0, brain._accidentalClimbCd - safeDt);
  }
}

function wallClimbSuppressed(actor, goal, engine, row, rankedWorld) {
  if (!actor || !engine) return false;
  const id = actorId(actor);
  if (engine.mode === 'rainmaker' && engine.rule?.state?.carrier === id) return true;
  if (engine.mode === 'tower' && groundedTowerRider(actor, row, engine, rankedWorld)) return true;
  if (engine.mode === 'clams') {
    if (engine.rule?.state?.inventories?.[id]?.power) return true;
    if (goal?.action === 'throw' && clamThrowAim(actor, goal, engine)?.reachable) return true;
  }
  return false;
}

// ext7b (Devin 4867674806): replan to `target` while excluding every edge
// into `badNode` (the node Ink Vac just dropped its path for at a water
// edge), using nav.path's existing 1-argument acceptEdge contract -- no
// upstream nav/bots.js change. Passing acceptEdge bypasses the path
// memo, so the canonical cached route is untouched. Returns
// {path, goal} or null when no detour exists.
function rankedDetourPath(G, actor, target, maxUp, badNode) {
  const nav = G?.nav;
  if (!nav?.nodes?.length || typeof nav.nearest !== 'function' || typeof nav.path !== 'function') return null;
  const s = nav.nearest(actor.pos, 1.2);
  const g = nav.nearest(target, maxUp);
  if (s < 0 || g < 0) return null;
  const maxIter = Math.max(6000, nav.nodes.length * 4);
  const p = nav.path(s, g, actor.team, maxIter, e => e.to !== badNode);
  return p ? { path: p, goal: g } : null;
}

function steerRanked(brain, dt, goal, engine, frame, G, PLAYER, nativeTower) {
  const a = brain.a, it = a.intent;
  // Native perception already decided this tick whether to shoot the enemy ink
  // underfoot (grounded on enemy ink, no visible enemy, not retreating, ink
  // left; bounded 1.5 s with a 2 s rest) and set the family's fire input.
  const nativeFootPaint = !!brain._footPaint, nativeFootFire = !!it.fire;
  const objective = point(engine.mode === 'rainmaker' && goal.action === 'barrier' ? (goal.aim || goal.pos) : goal.pos);
  if (!objective) return false;
    let action = typeof goal.action === 'string' ? goal.action : 'paint';
    brain._rankedAction = action;
  let target = objective;
  let aimGoal = goal;
  if (engine.mode === 'rainmaker' && action === 'barrier') {
    // Choose a reachable static firing position with real world line of sight.
    // The shortest radial point can sit behind the raised center slab, where
    // native projectiles correctly collide with geometry before reaching the
    // shield.
    const standOff = goal._tacticalStandOff ? point(goal.pos) : null;
    const barrier=engine.rule?.state?.barrier;
    const urgentRetreat=barrier?.team===1-a.team && barrier.health<350;
    const safeMin=urgentRetreat?8.2:0;
    const standOffChanged = Boolean(standOff) !== Boolean(brain._rankedBarrierStandOff) || (standOff && horizontalDistance(standOff,brain._rankedBarrierStandOff) > 0.8);
    if (standOffChanged || brain._rankedBarrierSafeMin !== safeMin || !brain._rankedBarrierCenter || horizontalDistance(brain._rankedBarrierCenter, objective) > 0.8 || (urgentRetreat && !brain._rankedBarrierApproach && !brain._rankedBarrierRetreat)) {
      brain._rankedBarrierCenter = { ...objective };
      const shieldAim = point(goal.aim) || objective;
      brain._rankedBarrierStandOff = standOff;
      brain._rankedBarrierSafeMin = safeMin;
      brain._rankedBarrierApproach = rainmakerBarrierApproach(brain, objective, shieldAim, frame, G, standOff, safeMin);
      // Tactical spacing is a preference, not permission to bypass the native
      // line-of-sight, weapon-range and reachability checks.
      if (!brain._rankedBarrierApproach && standOff) {
        brain._rankedBarrierApproach = rainmakerBarrierApproach(brain, objective, shieldAim, frame, G, null, safeMin);
      }
      brain._rankedBarrierRetreat = null;
      if (!brain._rankedBarrierApproach && urgentRetreat) {
        // No legal firing position: cache nearest reachable node outside blast radius (bounded top-8 A*).
        const nav = G?.nav;
        const start = nav?.nearest?.(a.pos, 1.2);
        if (Number.isInteger(start) && start >= 0 && typeof nav.path === 'function') {
          const top = [];
          for (const id of nav.validIds || []) {
            const n = nav.nodes[id];
            if (!n || horizontalDistance(n, objective) < safeMin) continue;
            const d = horizontalDistance(n, a.pos);
            if (top.length < 8 || d < top[top.length - 1].d) {
              top.push({ id, n, d });
              top.sort((u, v) => u.d - v.d);
              if (top.length > 8) top.length = 8;
            }
          }
          for (let i = 0; i < top.length; i++) {
            if (nav.path(start, top[i].id, a.team)) {
              brain._rankedBarrierRetreat = point(top[i].n);
              break;
            }
          }
        }
      } else if (!brain._rankedBarrierApproach && !urgentRetreat) {
        // If the nav graph has no valid firing node, only use a short radial
        // fallback when native collision confirms that its shot ray is clear.
        const dx = a.pos.x - objective.x, dz = a.pos.z - objective.z;
        const radius = Math.hypot(dx, dz);
        const ux = radius > 0.1 ? dx / radius : Math.sin(a.yaw);
        const uz = radius > 0.1 ? dz / radius : Math.cos(a.yaw);
        const radial = { x: objective.x + ux * 3.2, y: objective.y, z: objective.z + uz * 3.2 };
        const aim = [shieldAim.x, shieldAim.y + 1, shieldAim.z];
        let clear = true;
        if (typeof frame?.blocked === 'function') {
          try { clear = frame.blocked([radial.x, radial.y + 1.1, radial.z], aim) !== true; }
          catch { clear = false; }
        }
        if (clear) brain._rankedBarrierApproach = radial;
      }
    }
    if (urgentRetreat && !brain._rankedBarrierApproach) {
      target = brain._rankedBarrierRetreat || point(a.pos);
      action = 'defend';
    } else target = brain._rankedBarrierApproach || objective;
    const shieldAim = point(goal.aim) || objective;
    aimGoal = { ...goal, aim: { x: shieldAim.x, y: shieldAim.y + 1, z: shieldAim.z } };
  } else {
    brain._rankedBarrierCenter = null;
    brain._rankedBarrierApproach = null;
    brain._rankedBarrierRetreat = null;
  }
  const navFlags = navTacticsFlags(G);
  const dx = target.x - a.pos.x, dy = target.y - a.pos.y, dz = target.z - a.pos.z;
  const horizontal = Math.hypot(dx, dz);
  const towerRideEarly = engine.mode === 'tower' && action === 'ride';
  const towerPlatformEarly = engine.mode === 'tower' && (action === 'ride' || action === 'defend');
  const rowEarly = towerPlatformEarly && a.grounded ? frameActor(a, frame) : null;
  const alreadyRidingEarly = towerPlatformEarly
    && groundedTowerRider(a, rowEarly, engine, G.match?.rankedWorld, towerRideEarly ? objective : null);
  brain._rankedPathRetry = Math.max(0, finite(brain._rankedPathRetry) - dt);
  const movedLimit = action === 'collect' ? 0.25 : 1.1;
  const movedTarget = !brain._rankedGoalKey
    || (brain._rankedGoalAction != null && brain._rankedGoalAction !== action)
    || horizontalDistance(brain._rankedGoalPos, target) > movedLimit
    || (brain._rankedGoalPos && Math.abs(target.y - brain._rankedGoalPos.y) > 0.6);
  const pathChanged = brain.path !== brain._rankedPathRef;
  const pathExhausted = (!brain.path && brain._rankedPathRetry <= 0)
    || (Boolean(brain.path) && brain.pi >= brain.path.length
      && (!navFlags.reachability || brain._rankedPathRetry <= 0)
      && brain.repath <= 0);
  const pathDone = brain.pi >= brain.path?.length;
  const needPathTowerDone = pathDone && brain._rankedPathRetry <= 0 && brain.repath <= 0;
  const needPath = !(navFlags.reachability && alreadyRidingEarly)
    && (movedTarget || pathChanged || brain.repath <= 0 || pathExhausted || needPathTowerDone);
  if (needPath && typeof brain._pathTo === 'function') {
    const key = `${action}:${target.x.toFixed(1)}:${target.y.toFixed(1)}:${target.z.toFixed(1)}`;
    const jumpVelocity = finite(PLAYER?.jumpVel, 8.4);
    const gravity = Math.max(1, finite(PLAYER?.gravity, 25));
    const maxJumpHeight = jumpVelocity * jumpVelocity / (2 * gravity) + 0.22;
    const prevNoProg = brain.noProg;
    const prevBestD = brain.bestD;
    const prevNode = brain.path?.[brain.pi];
    let foundTowerApproach = false;
    let farTowerCandidates = null;
    if (towerRideEarly && specialAllowsMain(a)) {
      if (navFlags.reachability) {
        const halfSize = Math.max(0.8, finite(engine.stage?.tower?.halfSize, 1.4));
        const farTowerRoute = navFlags.routes && horizontal >= 14.0;
        const fastRes = towerApproachPathFast(a, G?.nav, target, halfSize, nativeTower, G, {
          brain, engine, frame, jumpHeight: maxJumpHeight, nodeOnly: farTowerRoute,
        });
        if (fastRes === true) {
          foundTowerApproach = true;
        } else if (farTowerRoute && fastRes?.node) {
          farTowerCandidates = Array.isArray(fastRes.candidates) && fastRes.candidates.length
            ? fastRes.candidates
            : [{ node: fastRes.node, nodeId: fastRes.nodeId, score: fastRes.score }];
        } else if (fastRes && Array.isArray(fastRes.path) && fastRes.path.length) {
          brain.path = fastRes.path;
          brain.pi = Math.min(1, fastRes.path.length - 1);
          brain.goal = fastRes.nodeId;
          brain.bestD = Infinity;
          brain.noProg = 0;
          brain._rankedApproachNode = fastRes.nodeId;
          foundTowerApproach = true;
        }
      } else {
        foundTowerApproach = towerApproachPath(brain, target, engine, G, frame, maxJumpHeight, nativeTower);
      }
    }
    if (!foundTowerApproach) brain._rankedApproachNode = null;
    const maxUp = action === 'ride' ? 4.2 : 2.5;
    let routed = foundTowerApproach;
    const topo = !routed && navFlags.routes && navFlags.reachability && G?.nav ? getNavTopologyCache(G.nav) : null;
    const rowForClimb = rowEarly || (engine.mode === 'tower' && a.grounded ? frameActor(a, frame) : null);
    const climbAllowed = navFlags.climb && !G?.level?.native && G?.nav
      && !wallClimbSuppressed(a, goal, engine, rowForClimb, G.match?.rankedWorld);
    const climbIdx = !routed && navFlags.routes && climbAllowed ? getWallClimbIndex(G.nav, G.level, G.physics, PLAYER) : null;
    const wRange = !routed && navFlags.routes ? finite(typeof brain._range === 'function' ? brain._range() : a.weapon?.range, 10) : 10;
    const routeOpts = !routed && navFlags.routes ? {
      action,
      maxUp,
      mainSccMask: topo?.mainSccMask || null,
      climbIndex: climbIdx,
      consumeBudget: navFlags.reachability ? consumeAstarBudget : null,
      findClimbCandidate: climbIdx
        ? (br, sId, gId, n, o) => findWallClimbCandidate(n, G.level, G.physics, PLAYER, sId, gId, wRange, o.mainSccMask, br._rankedClimbBlacklist, G.time)
        : null,
    } : null;
    if (!routed && farTowerCandidates) {
      for (let ci = 0; ci < farTowerCandidates.length; ci++) {
        const cand = farTowerCandidates[ci];
        const ok = (navFlags.routes && selectRankedRoute(brain, cand.node, goal, engine, frame, G, routeOpts))
          || brain._pathTo(cand.node, maxUp);
        if (ok) {
          brain._rankedApproachNode = cand.nodeId;
          routed = true;
          break;
        }
      }
    }
    if (!routed && navFlags.routes) {
      routed = selectRankedRoute(brain, target, goal, engine, frame, G, routeOpts);
    }
    // ext7b (Devin 4867674806): an Ink Vac drop at a water edge records the
    // rejected segment on the brain (bot-special-ranged). Replanning the
    // same fixed goal deterministically returns that segment's node as the
    // first hop, looping stop -> drop -> replan forever; exclude entering
    // the rejected node while the actor stays at the drop point so the
    // detour is chosen. No detour -> treat as plan failure below (stand
    // still, retry on the normal interval). Tower-ride routing (own
    // approach candidates) is left untouched via the !towerRideEarly guard.
    let badNode = -1;
    const blockedSeg = brain._nvBlocked;
    if (blockedSeg && Number.isInteger(blockedSeg.to)) {
      blockedSeg.ttl = finite(blockedSeg.ttl, 0) - dt;
      const nearX = a.pos.x - blockedSeg.x, nearZ = a.pos.z - blockedSeg.z;
      if (blockedSeg.ttl > 0 && nearX * nearX + nearZ * nearZ <= 1) badNode = blockedSeg.to;
      else brain._nvBlocked = null;
    }
    let planned = routed || brain._pathTo(target, maxUp);
    if (planned && !foundTowerApproach && !towerRideEarly && badNode >= 0 && Array.isArray(brain.path) && brain.path[1] === badNode) {
      const detour = rankedDetourPath(G, a, target, maxUp, badNode);
      if (detour) {
        // Same post-path state _pathTo installs on success (bots.js);
        // repath is overwritten by the success branch below.
        brain.path = detour.path;
        brain.pi = Math.min(1, detour.path.length - 1);
        brain.goal = detour.goal;
        brain.bestD = Infinity;
        brain.noProg = 0;
      } else {
        planned = false;
        brain.path = null;
      }
    }
    if (planned) {
      if (!movedTarget && !pathChanged && prevNoProg > 0) {
        brain.noProg = prevNoProg;
        if (brain.path?.[brain.pi] === prevNode && Number.isFinite(prevBestD)) brain.bestD = prevBestD;
      }
      brain._rankedPathRef = brain.path;
      brain._rankedGoalKey = key;
      brain._rankedGoalAction = action;
      brain._rankedGoalPos = { ...target };
      brain.repath = action === 'ride' ? 0.45 : (brain._rankedAltRoute && engine.mode !== 'clams' ? 1.2 : 0.7);
      brain._rankedPathRetry = navFlags.reachability ? (towerRideEarly ? 0.35 : 0.30) : 0;
    } else {
      brain._rankedPathRef = brain.path;
      brain._rankedGoalKey = key;
      brain._rankedGoalAction = action;
      brain._rankedGoalPos = { ...target };
      brain.repath = 0.35;
      brain._rankedPathRetry = 0.35;
    }
  }

    const prevPiForDrop = brain.pi;
    const dropUnsafe = navFlags.reachability && G?.nav && !isDropEdgeProgressSafe(brain, G.nav, a);
    const prevMode = brain.mode;
    brain.mode = 'ranked';
    let move = typeof brain._steer === 'function' ? brain._steer(dt) : null;
    if (dropUnsafe && brain.pi > prevPiForDrop) {
      brain.pi = prevPiForDrop;
      const dropNode = G.nav.nodes[brain.path[prevPiForDrop]];
      if (dropNode && move && typeof move.set === 'function') {
        const ddx = dropNode.x - a.pos.x, ddz = dropNode.z - a.pos.z;
        const ddl = Math.hypot(ddx, ddz);
        if (ddl > 0.15) move.set(ddx / ddl, 0, ddz / ddl);
        else move.set(0, 0, 0);
      }
    }
    if (!move || typeof move.set !== 'function') {
      brain.mode = prevMode;
      return false;
    }
  // A moving tower deck (and a few dropped objective objects) may not be a
  // node in the static navigation mesh. If replanning fails, walk the final
  // short approach directly when the world adapter confirms a clear segment.
  const pathFinished = !brain.path || brain.pi >= brain.path.length;
  const sourceBoarding = G.level?.native && engine.mode === 'tower' && action === 'ride' ? brain._nativeTowerBoarding : null;
  let approachDx = sourceBoarding ? sourceBoarding.proof.start[0] - a.pos.x : dx;
  let approachDz = sourceBoarding ? sourceBoarding.proof.start[2] - a.pos.z : dz;
  let approachHorizontal = Math.hypot(approachDx,approachDz);
  if (engine.mode === 'tower' && action === 'ride' && pathFinished
    && !sourceBoarding && Number.isInteger(brain._rankedApproachNode) && horizontal > 0.1) {
    const halfSize = Math.max(0.8, finite(engine.stage?.tower?.halfSize, 1.4));
    const ux = dx / horizontal, uz = dz / horizontal;
    const edgeX = target.x - ux * (halfSize + 0.45);
    const edgeZ = target.z - uz * (halfSize + 0.45);
    approachDx = edgeX - a.pos.x; approachDz = edgeZ - a.pos.z;
    approachHorizontal = Math.hypot(approachDx, approachDz);
    let clear = true;
    if (typeof frame?.blocked === 'function') {
      try { clear = frame.blocked([a.pos.x, a.pos.y + 0.45, a.pos.z], [edgeX, a.pos.y + 0.45, edgeZ]) !== true; }
      catch { clear = false; }
    }
    if (!clear) approachHorizontal = Infinity;
  }
  if (approachHorizontal > 0.8 && approachHorizontal < 12 && pathFinished) {
    let clear = true;
    if (engine.mode !== 'tower' && typeof frame?.blocked === 'function') {
      try { clear = frame.blocked([a.pos.x, a.pos.y, a.pos.z], [target.x, target.y, target.z]) !== true; }
      catch { clear = false; }
    }
    if (clear) move.set(approachDx / approachHorizontal, 0, approachDz / approachHorizontal);
  }
  if(sourceBoarding&&pathFinished&&approachHorizontal>1e-6){
    const mag=Math.min(.35,Math.max(.03,(approachHorizontal-.09)*.65));
    move.set(approachDx/approachHorizontal*mag,0,approachDz/approachHorizontal*mag);
  }
  const towerRide = towerRideEarly;
  const towerPlatformAction = towerPlatformEarly;
  const alreadyRiding = alreadyRidingEarly;
  let towerBoardAllowed = true;
  let towerBoarding = false;
  if (navFlags.reachability && towerRide && !sourceBoarding && !alreadyRiding) {
    const hs = Math.max(0.8, finite(engine.stage?.tower?.halfSize, 1.4));
    if (computeTowerBoardMove(a, target, engine.rule?.observedVelocity, hs, horizontal, dy, _navBoardScratch, G?.level)) {
      move.set(_navBoardScratch.x, 0, _navBoardScratch.z);
      towerBoarding = true;
    } else if (horizontal <= hs + 1.55) {
      towerBoardAllowed = false;
    }
  }
  if (alreadyRiding) move.set(0, 0, 0);

  const originalSpecial = !!it.special;
  const originalJump = !!it.jump;
  // A clam collector lays an ink path while walking in. Far swims on its own
  // ink keep the squid route below, matching the carry-style swim exception.
  const clamCollectFire = engine.mode === 'clams' && action === 'collect'
    && (a.groundTeam !== 1 || horizontal <= 3);
  it.fire = (action === 'paint' || action === 'defend' || action === 'barrier' || action === 'carry' || clamCollectFire)
    && finite(a.ink, 0) > 2;
  it.sub = false;
  it.special = originalSpecial;
  it.squid = a.groundTeam === 1 && horizontal > 3 && (!it.fire || action === 'carry') && !(brain._accidentalClimbCd > 0);
  it.jump = originalJump;
  it.throw = false;

  let aim = aimTarget(a, aimGoal);
  const clamThrow = action === 'throw' ? clamThrowAim(a, goal, engine, frame) : null;
  if (clamThrow) aim = clamThrow.point;
  let wantYaw = horizontal > 0.25 ? Math.atan2(dx, dz) : a.yaw;
  let wantPitch = -0.18;
  let aimDist = 6;
  if (aim) {
    const ax = aim.x - a.pos.x, ay = aim.y - a.pos.y - 1.1, az = aim.z - a.pos.z;
    const flat = Math.hypot(ax, az);
    aimDist = Math.max(1, Math.hypot(flat, ay));
    wantYaw = Math.atan2(ax, az);
    wantPitch = Math.atan2(ay, flat);
  }

  // Hop onto the moving tower deck when the route reaches its side. The
  // normal path graph remains authoritative for safe approach and edge checks.
  const maxHopDy = finite(PLAYER?.jumpVel, 8.4) ** 2 / (2 * Math.max(1, finite(PLAYER?.gravity, 25))) + 0.22;
  if (towerRide && towerBoardAllowed && !sourceBoarding && !alreadyRiding && a.grounded && dy > 0.25 && dy <= maxHopDy
    && horizontal <= finite(engine.stage?.tower?.halfSize, 1.4) + (navFlags.reachability ? 1.55 : 1.35) && brain.jumpCd <= 0) {
    it.jump = true; brain.jumpCd = 0.65;
  }

  // A walk edge can end on a raised lip (0.35 < dy <= 0.50m) that the native
  // collision stepUp (0.35m) cannot climb. Recover with ordinary jump input
  // across all ranked actions when stalled at a nearby reachable path node.
  let dualiesLedgeFireSuppress = false;
  if (!alreadyRiding && !(engine.mode === 'rainmaker' && action === 'carry')) {
    const node = G.nav?.nodes?.[brain.path?.[brain.pi]];
    if (node && a.grounded && specialAllowsMain(a) && brain.jumpCd <= 0
      && Math.hypot(a.vel.x, a.vel.z) < 1.2
      && Math.hypot(node.x - a.pos.x, node.z - a.pos.z) < 1.65
      && node.y - a.pos.y > 0.28
      && node.y - a.pos.y <= maxHopDy) {
      const ledgeSafe = !navFlags.reachability || isLedgeJumpSafe(a, move, node, G?.level, finite(PLAYER?.fallDeathY, -1.5));
      if (ledgeSafe) {
        it.squid = false;
        it.jump = true;
        brain.jumpCd = 0.55;
        if (isDualiesWeapon(a)) {
          it.fire = false;
          dualiesLedgeFireSuppress = true;
        }
      } else if (isDualiesWeapon(a) && (it.fire || finite(a.weaponRunner?.firingT) > 0)) {
        it.fire = false;
        dualiesLedgeFireSuppress = true;
      }
    }
  }

  if (action === 'throw') {
    brain._rankedThrowCd = Math.max(0, finite(brain._rankedThrowCd) - dt);
  } else brain._rankedThrowCd = 0;

  // Rainmaker fire charges while held and fires only on release. Cycle the
  // dedicated shot at full charge; a permanently held input never launches.
  const state = engine.rule?.state;
  const rainmakerCarrier = engine.mode === 'rainmaker' && state?.carrier === actorId(a);
  if (rainmakerCarrier) {
    it.fire = finite(state.charge?.seconds) < 1 && finite(a.ink, 0) > 2;
    const trackedEnemy = typeof brain._trackedTarget === 'function' ? brain._trackedTarget() : brain.target;
    if (trackedEnemy && !botCoverIsTargetHidden(brain) && trackedEnemy.team !== a.team && brain.seeTimer > 0) {
      const enemy = trackedEnemy;
      const lead = 0.08;
      const y = enemy.pos.y + (enemy.smoothY || 0) + (enemy.form === 'squid' ? 0.3 : 0.85);
      const ex = enemy.pos.x + (enemy.vel?.x || 0) * lead;
      const ez = enemy.pos.z + (enemy.vel?.z || 0) * lead;
      aim = { x: ex, y, z: ez };
    }
    if (aim) {
      const ax = aim.x - a.pos.x, ay = aim.y - a.pos.y - 1.1, az = aim.z - a.pos.z;
      const flat = Math.hypot(ax, az);
      aimDist = Math.max(1, Math.hypot(flat, ay));
      wantYaw = Math.atan2(ax, az);
      wantPitch = Math.atan2(ay, flat);
    }
  }

  // Track A Single-Authority Ranked Firing & Painting (Layer 0 / Layer 1 / Layer 2):
  // - Layer 0 (rainmakerCarrier / throw / !specialAllowsMain): untouched.
  // - Layer 1 (barrier / alreadyRiding / aimed defend / own-ink carry): keep aim & movement,
  //   apply weapon-safe firing cadence (prevents charge & non-spy brella lockups).
  // - Layer 2 (zones paint / clamCollectFire / off-ink carry / unaimed defend): delegate to
  //   bot-turf-paint.mjs (9-arg unified contract) so all 11 weapon families paint properly.
  brain._rankedFloorPaint = false;
  let rankedTransitHandled = false;
  if (navFlags.paint && !rainmakerCarrier && !dualiesLedgeFireSuppress && specialAllowsMain(a)) {
    const halfSizeForTransit = Math.max(0.8, finite(engine.stage?.tower?.halfSize, 1.4));
    const wRangeTransit = finite(typeof brain._range === 'function' ? brain._range() : a.weapon?.range, 10);
    let barrierClear = false;
    if (action === 'barrier') {
      barrierClear = true;
      if (typeof frame?.blocked === 'function' && aim) {
        try { barrierClear = frame.blocked([a.pos.x, a.pos.y + 1.1, a.pos.z], [aim.x, aim.y, aim.z]) !== true; }
        catch { barrierClear = false; }
      }
    }
    const transit = applyRankedNavMovementPaint(brain, dt, move, target, goal, engine, frame, G, {
      action, horizontal, dy, wantYaw, wantPitch, alreadyRiding, rainmakerCarrier, clamThrow,
      towerHalfSize: halfSizeForTransit, barrierLosClear: barrierClear, weaponRange: wRangeTransit,
    });
    if (transit?.handled) {
      rankedTransitHandled = true;
      if (Number.isFinite(transit.wantYaw)) wantYaw = transit.wantYaw;
      if (Number.isFinite(transit.wantPitch)) wantPitch = transit.wantPitch;
    }
  }
  if (!rankedTransitHandled && !rainmakerCarrier && !dualiesLedgeFireSuppress && action !== 'throw' && specialAllowsMain(a)) {
    const inkFrac = Math.max(0, Math.min(1, finite(a.ink, 0) / 100));
    const hasPaintField = !!(G?.paint && typeof G.paint.regionStats === 'function');
    const hasExplicitAim = Boolean(point(aimGoal?.aim));
    const isLayer1 =
      action === 'barrier' ||
      alreadyRiding ||
      (action === 'carry' && a.groundTeam === 1) ||
      (action === 'defend' && hasExplicitAim);
    const isLayer2 = !isLayer1 && hasPaintField && (
      action === 'paint' ||
      clamCollectFire ||
      (action === 'carry' && a.groundTeam !== 1) ||
      (action === 'defend' && !hasExplicitAim && !alreadyRiding)
    );
    if (isLayer1 || !isLayer2) {
      if (it.fire) {
        botSafeRankedFire(brain, a, dt, inkFrac);
      } else {
        brain._rankedSafePrevFire = false;
      }
    } else if (isLayer2 && inkFrac > 0.02) {
      brain._rankedFloorPaint = true;
      const rawFam = botRawWeaponFamily(a.weapon, a.weapon?.behaviorKind || a.weapon?.kind || 'shooter');
      const paintProfile = botWeaponPaintProfile(a.weapon, rawFam);
      // Advance sweep phase in Ranked Layer 2 so aim never freezes on a single ray (RK-2)
      brain.sweep = (brain.sweep || 0) + dt * (rawFam === 'charger' ? 1.4 : 2.3);
      // RK-1: Prevent steep downward floor-look (-1.10 rad) when standing near zone goal.pos
      if (action === 'paint' && Number.isFinite(paintProfile?.pitch)) {
        wantPitch = paintProfile.pitch;
      }
      let baseYaw = action === 'paint' && aim ? wantYaw : (horizontal > 0.25 ? Math.atan2(dx, dz) : a.yaw);
      // RK-2 + Roller ACTIVITY_STALL fix: when near zone center, scan 4 zone quadrants (0.25s cache, zero-alloc),
      // steer & orient toward the most unpainted quadrant so bots paint the full zone and keep wantMove active.
      if (engine.mode === 'zones' && action === 'paint' && horizontal < 7.5 && G?.paint && typeof G.paint.regionStats === 'function' && a.pos) {
        const zb = resolveZoneScanBounds(goal, engine, objective, _rankedZoneBoundsScratch);
        const nowT = Number.isFinite(brain.t) ? brain.t : 0;
        const lastScan = Number.isFinite(brain._rankedZoneScanT) ? brain._rankedZoneScanT : -9;
        if (nowT - lastScan >= 0.25 || nowT < lastScan || !Number.isFinite(brain._rankedZoneTargetYaw)) {
          brain._rankedZoneScanT = nowT;
          let bestNeed = -1, bestQx = zb.cx, bestQz = zb.cz;
          // Pass 1: inner zone core; Pass 2 (only if core is painted): outer zone edges clamped inside actual zone bounds
          for (let ring = 0; ring < 2; ring++) {
            const offX = zb.hasZone
              ? (ring === 0 ? Math.min(3.2, Math.max(0.6, zb.halfX * 0.55)) : Math.min(6.2, Math.max(0.8, zb.halfX - 0.5)))
              : (ring === 0 ? 3.2 : 6.2);
            const offZ = zb.hasZone
              ? (ring === 0 ? Math.min(3.2, Math.max(0.6, zb.halfZ * 0.55)) : Math.min(6.2, Math.max(0.8, zb.halfZ - 0.5)))
              : (ring === 0 ? 3.2 : 6.2);
            const rad = zb.hasZone
              ? Math.min(ring === 0 ? 2.2 : 2.6, Math.max(0.8, Math.min(zb.halfX, zb.halfZ) * 0.45))
              : (ring === 0 ? 2.2 : 2.6);
            for (let qi = 0; qi < 4; qi++) {
              const qx = zb.cx + ((qi & 1) ? offX : -offX);
              const qz = zb.cz + ((qi & 2) ? offZ : -offZ);
              if (typeof brain._wet === 'function' && brain._wet(qx, qz, objective.y)) continue;
              const qst = G.paint.regionStats(qx, objective.y, qz, rad, a.team, _rankedAheadScratch);
              const qn = qst?.n ?? 0;
              if (qn <= 0) continue;
              const qEmpty = qst.empty ?? Math.max(0, 1 - (qst.own || 0) - (qst.enemy || 0));
              const qNeed = qEmpty + (qst.enemy || 0) * 1.35;
              if (qNeed > bestNeed) { bestNeed = qNeed; bestQx = qx; bestQz = qz; }
            }
            if (bestNeed > 0.12) break;
          }
          if (bestNeed > 0.08) {
            const qdx = bestQx - a.pos.x, qdz = bestQz - a.pos.z;
            const qDist = Math.hypot(qdx, qdz);
            brain._rankedZoneTargetYaw = qDist > 0.15 ? Math.atan2(qdx, qdz) : baseYaw;
            if (qDist > 0.45) {
              brain._rankedZoneMoveX = qdx / qDist;
              brain._rankedZoneMoveZ = qdz / qDist;
            } else {
              const ang = (brain.sweep || 0) * 0.5;
              brain._rankedZoneMoveX = Math.sin(ang);
              brain._rankedZoneMoveZ = Math.cos(ang);
            }
          } else {
            // Entire zone & immediate perimeter painted: gently patrol inside zone bounds
            const ang = (brain.sweep || 0) * 0.45;
            const patrolRx = zb.hasZone ? Math.min(5.2, Math.max(0.8, zb.halfX - 0.6)) : 5.2;
            const patrolRz = zb.hasZone ? Math.min(5.2, Math.max(0.8, zb.halfZ - 0.6)) : 5.2;
            const px = zb.cx + Math.sin(ang) * patrolRx;
            const pz = zb.cz + Math.cos(ang) * patrolRz;
            const pdx = px - a.pos.x, pdz = pz - a.pos.z;
            const pDist = Math.hypot(pdx, pdz) || 1;
            brain._rankedZoneTargetYaw = Math.atan2(pdx, pdz);
            brain._rankedZoneMoveX = pdx / pDist;
            brain._rankedZoneMoveZ = pdz / pDist;
          }
        }
        if (horizontal < 3.0 && Number.isFinite(brain._rankedZoneTargetYaw)) {
          baseYaw = brain._rankedZoneTargetYaw;
        } else if (horizontal >= 3.0 && horizontal < 7.5 && (brain._rankedZoneMoveX || brain._rankedZoneMoveZ) && Number.isFinite(brain._rankedZoneTargetYaw)) {
          baseYaw = brain._rankedZoneTargetYaw;
        }
        if ((move.lengthSq() <= 0.01 || horizontal < 6.8) && !alreadyRiding) {
          const zmx = brain._rankedZoneMoveX || 0, zmz = brain._rankedZoneMoveZ || 0;
          if (zmx * zmx + zmz * zmz > 0.01) {
            const insideLeash = zb.hasZone
              ? (Math.abs(a.pos.x - zb.cx) <= zb.halfX + 1.0 && Math.abs(a.pos.z - zb.cz) <= zb.halfZ + 1.0)
              : (Math.hypot(a.pos.x - objective.x, a.pos.z - objective.z) < 7.2);
            if (insideLeash) {
              move.set(zmx, 0, zmz);
            } else {
              const bx = zb.cx - a.pos.x, bz = zb.cz - a.pos.z;
              const bl = Math.hypot(bx, bz) || 1;
              move.set(bx / bl, 0, bz / bl);
            }
          }
        }
      }
      const wantMove = move.lengthSq() > 0.01;
      const midP = botMidProbeParams(a.weapon, rawFam);
      let ahead = _rankedAheadScratch;
      if (G?.paint && typeof G.paint.regionStats === 'function' && a.pos) {
        const midX = a.pos.x + Math.sin(baseYaw) * midP.dMid;
        const midZ = a.pos.z + Math.cos(baseYaw) * midP.dMid;
        const midY = midP.useGroundY ? botResolveProbeGroundY(G, midX, midZ, a.pos.y) : a.pos.y;
        ahead = G.paint.regionStats(
          midX,
          midY,
          midZ,
          midP.rMid,
          a.team,
          _rankedAheadScratch
        ) || _rankedAheadScratch;
      } else {
        ahead.own = 0; ahead.enemy = 0; ahead.empty = 1; ahead.n = 1;
      }
      const needPaint = botEvaluateTurfPaint(brain, G, a, move, wantMove, baseYaw, ahead, inkFrac);
      const forcedPaint = needPaint || action === 'paint' || clamCollectFire;
      brain._turfPaintNeedPaint = forcedPaint;
      brain._turfPaintPitchReady = true;
      brain._turfPaintValidated = forcedPaint;
      const sweepYaw = action === 'paint'
        ? baseYaw + Math.sin(brain.sweep || 0) * Math.min(0.55, paintProfile?.sweepAmp ?? 0.45)
        : wantYaw;
      const stab = botStabilizeTurfAim(brain, G, a, rawFam, baseYaw, sweepYaw, wantPitch);
      if (stab) {
        if (Number.isFinite(stab.yaw)) wantYaw = stab.yaw;
        if (Number.isFinite(stab.pitch)) wantPitch = stab.pitch;
      }
      if (action === 'paint' && wantPitch < -0.35 && Number.isFinite(paintProfile?.pitch)) {
        wantPitch = paintProfile.pitch;
      }
      _rankedPaintOpts.currentWantYaw = wantYaw;
      _rankedPaintOpts.currentWantPitch = wantPitch;
      _rankedPaintOpts.rankedMode = true;
      _rankedPaintOpts.rankedLayer = 2;
      _rankedPaintOpts.suppressStrafe = alreadyRiding || action === 'carry';
      _rankedPaintOpts.preserveAim = false;
      _rankedPaintOpts.forcePaintLatch = action === 'paint' || clamCollectFire;
      const mechAim = botApplyTurfPaintMechanics(brain, G, a, dt, move, wantMove, baseYaw, inkFrac, _rankedPaintOpts);
      // Gate 1 [G1-BLK-1(5)]: Respect weapon-specific aimOut when provided
      if (mechAim) {
        if (Number.isFinite(mechAim.wantYaw)) wantYaw = mechAim.wantYaw;
        if (Number.isFinite(mechAim.wantPitch)) wantPitch = mechAim.wantPitch;
      }
      if (alreadyRiding) move.set(0, 0, 0);
    }
  }

  // Objective steering used to replace that decision, so bots walked straight
  // through enemy ink at its slow speed. Keep it, except for the Rainmaker
  // carrier's charge cycle, a shield attack (already firing) and a ready throw.
  const throwReady = action === 'throw' && clamThrow?.reachable && brain._rankedThrowCd <= 0;
  if (!rankedTransitHandled && !dualiesLedgeFireSuppress && nativeFootPaint && !rainmakerCarrier && action !== 'barrier' && !throwReady) {
    if (nativeFootFire) brain._rankedFloorPaint = true;
    it.fire = nativeFootFire;
    it.squid = false;
    wantPitch = -0.42;
    if (move.lengthSq() > 0.01) wantYaw = Math.atan2(move.x, move.z);
  } else {
    brain._footPaint = false;
  }

  botCoverResetState(brain, true);
  brain.mode = 'ranked';
  brain._bombAim = false;
  brain._releaseBomb = false;
  if (!alreadyRiding && (brain.noProg || 0) > 0.25) {
    botCoverPreTailClearance(brain, G, a, dt, move, it, alreadyRiding);
  } else {
    if (Number.isFinite(brain._wallHoldT) && brain._wallHoldT > 0) brain._wallHoldT = Math.max(0, brain._wallHoldT - dt);
    if (Number.isFinite(brain._terrainStrafeFlipCd) && brain._terrainStrafeFlipCd > 0) brain._terrainStrafeFlipCd = Math.max(0, brain._terrainStrafeFlipCd - dt);
  }
  let waterBraked = false;
  const allowWaterJump = Boolean(it.jump);
  const waterNowT = Number.isFinite(brain.t) ? brain.t : finite(G?.time, 0);
  if (navFlags.reachability && !alreadyRiding && !towerBoarding && !throwReady && G?.level) {
    waterBraked = guardWaterEdgeVelocity(a, move, G.level, finite(PLAYER?.fallDeathY, -1.5), {
      brain, nowT: waterNowT, allowJump: allowWaterJump,
    });
    if (waterBraked) brain._needJump = false;
  }
  if (alreadyRiding) holdGroundedTowerRider(brain, a);
  const dualiesFiringWait = isDualiesWeapon(a) && finite(a.weaponRunner?.firingT) > 0;
  const deferDualiesNeedJump = dualiesFiringWait && Boolean(brain._needJump);
  if (deferDualiesNeedJump) {
    brain._needJump = false;
    it.fire = false;
    brain._jumpCdDeferred = true;
  }
  brain._tail(dt, move, wantYaw, wantPitch, aimDist, move.lengthSq() > 0.01);
  if (deferDualiesNeedJump) {
    brain._needJump = true;
    a.intent.fire = false;
  }
  if (a.intent.jump && isDualiesWeapon(a)) {
    a.intent.fire = false;
    if (dualiesFiringWait) a.intent.jump = false;
  }
  if (waterBraked) {
    a.intent.move.set(move.x, 0, move.z);
    if (!a.grounded || !allowWaterJump) a.intent.jump = false;
  }
  if (alreadyRiding) holdGroundedTowerRider(brain, a);
  // Preserve the native aim spring: a throw must not leave the hand until its
  // actual smoothed ray is lined up with the rule-owned ballistic target.
  // Otherwise the cooldown starts on a miss even though the bot was turning.
  if (!a.specialActive && !it.special && action === 'throw' && clamThrow?.reachable && brain._rankedThrowCd <= 0) {
    const actualYaw = Number.isFinite(brain.aimYaw) ? brain.aimYaw : wantYaw;
    const actualPitch = Number.isFinite(brain.aimPitch) ? brain.aimPitch : wantPitch;
    const yawError = Math.atan2(Math.sin(wantYaw - actualYaw), Math.cos(wantYaw - actualYaw));
    if (Math.abs(yawError) <= 0.05 && Math.abs(wantPitch - actualPitch) <= 0.05) {
      it.throw = true;
      brain._rankedThrowCd = 0.9;
    }
  }
  // Ranked objectives use a fixed six-unit eye ray in BotBrain's generic tail,
  // which can stop short of a Rainmaker shield that is farther away. Preserve
  // the native aim spring, but extend its smoothed ray to the actual target
  // distance so shooter flight and collision remain authoritative.
  if (specialAllowsMain(a) && !it.special && engine.mode === 'rainmaker' && action === 'barrier' && aim) {
    const cp = Math.cos(a.aimPitch);
    a.aimPoint.set(a.pos.x + Math.sin(a.aimYaw) * cp * aimDist,
      a.pos.y + 1.1 + Math.sin(a.aimPitch) * aimDist,
      a.pos.z + Math.cos(a.aimYaw) * cp * aimDist);
  }
  return true;
}

function horizontalDistance(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function installRankedBots(api = {}) {
  const { G, BotBrain } = api;
  const proto = BotBrain?.prototype;
  if (!proto || proto._rankedBotWrapped) return () => {};
  Object.defineProperty(proto, '_rankedBotWrapped', { value: true, configurable: true });
  const update = proto.update;
  const rankedUpdate = function (dt) {
    const match = G?.match, engine = match?.ranked, actor = this.a;
    if (!engine || !RANKED_MODES.has(engine.mode) || !actor?.alive || actor.superJumpState
      || (typeof match.playing === 'function' && !match.playing())) {
      if(this._nativeTowerBoarding)this._nativeTowerBoarding=null;
      this._rankedBarrierCenter = null;
      this._rankedBarrierApproach = null;
      this._rankedGoalKey = null;
      this._rankedThrowCd = 0;
      this._rankedRole = undefined;
      this._rankedFocusMode = undefined;
      this._rankedRoleSwitchReason = undefined;
      this._rankedCarrier = false;
      this._rankedRetreatBypass = false;
      this._rankedAction = null;
      this._rankedRetreatBlockT = 0;
      if (!actor?.alive) {
        this.mode = 'paint';
        this.refillUntil = 0;
        this.retreatT = 0;
        this._refillElapsed = 0;
        this._puddleAttempts = 0;
        this._rankedSafePrevFire = false;
        resetRankedRouteState(this);
        clearRankedTransitLatches(this);
        resetRankedWallClimbState(this);
        botCoverResetState(this, false, !actor?.alive);
      }
      return update.call(this, dt);
    }
    if(engine.mode!=='tower'&&this._nativeTowerBoarding)this._nativeTowerBoarding=null;

    this._nativeTraversalHandled = false;
    if(this._nativeTowerBoarding){
      const boardingFrame=engine.frame||{actors:[],inputs:{}};
      const nativeGoal=engine.rule?.botGoal?.(frameActor(actor,boardingFrame),boardingFrame);
      const boardingGoal=resolveRankedTeamGoal(this,nativeGoal,engine,boardingFrame,G)?.goal || nativeGoal;
      if(!specialAllowsMain(actor) || boardingGoal?.action!=='ride')this._nativeTowerBoarding=null;
      else if(api.nativeTower?.update?.(this,G,engine,dt))return;
    }
    const savedLastStepX = this._lastStepX;
    const savedLastStepZ = this._lastStepZ;
    const savedPrevTrackNode = this._prevTrackNode;
    const savedBestD = this.bestD;
    const savedDropPath = this.path;
    const savedDropPi = this.pi;
    const savedDropUnsafe = !isDropEdgeProgressSafe(this,G.nav,actor);
    const savedNoProg = this.noProg;
    const savedTrueStuckT = this._trueStuckT;
    const savedWallEscapeT = this._wallEscapeT;
    const savedWallEscapeYaw = this._wallEscapeYaw;
    const savedWallSlideTick = this._wallSlideTick;
    const savedLaT = this._laT;
    const savedLaPi = this._laPi;
    const savedLaPath = this._laPath;
    const savedLaTi = this._laTi;
    const savedRankedPath = this.path;
    const savedRankedPi = this.pi;
    const savedRankedGoal = this.goal;
    const savedRankedRepath = this.repath;
    const savedJumpCd = this.jumpCd;
    const savedBombCd = this.bombCd;
    const savedWallHoldT = this._wallHoldT;
    const savedLipStallCount = this._lipStallCount;
    const savedNeedJump = this._needJump;
    const savedChargeHoldWallT = this._chargeHoldWallT;
    const savedDodgeCd = this.dodgeCd;
    const savedTerrainStrafeFlipCd = this._terrainStrafeFlipCd;
    const savedTerrainFlipDecayTick = this._terrainFlipDecayTick;

    const carrier = engine.mode === 'rainmaker' && engine.rule?.state?.carrier === actorId(actor);
    const preRawFrame = engine.frame;
    let preRow = null;
    let preGoal = null;
    let preReachableClamThrow = false;
    if (engine.mode === 'clams') {
      const preFrame = preRawFrame || { actors: [], inputs: {} };
      preRow = frameActor(actor, preFrame);
      preGoal = engine.rule?.botGoal?.(preRow, preFrame) ?? null;
      preReachableClamThrow = Boolean(preGoal?.action === 'throw' && clamThrowAim(actor, preGoal, engine)?.reachable);
    }
    this._rankedCarrier = carrier;
    this._rankedRetreatBypass = carrier || preReachableClamThrow;
    const preFrameNow = engine.frame || { actors: [], inputs: {} };
    const preRowNow = engine.mode === 'clams' ? preRow : frameActor(actor, preFrameNow);
    const preGoalNow = engine.mode === 'clams' ? preGoal : engine.rule?.botGoal?.(preRowNow, preFrameNow);
    this._rankedAction = preGoalNow?.action || null;
    this._rankedObjectiveCarry = carrier || preGoalNow?.action === 'carry' || preGoalNow?.action === 'ride' || preGoalNow?.action === 'barrier';
    const hpMaxPre = G?.PLAYER?.hp || 100;
    const preHpFrac = (Number.isFinite(actor.hp) ? actor.hp : hpMaxPre) / hpMaxPre;
    this._rankedRetreatBlockT = Math.max(0, (this._rankedRetreatBlockT || 0) - dt);
    let blockNativeRetreat = false;
    if (this.mode === 'retreat' || preHpFrac < 0.34) {
      const preGoal = preGoalNow;
      const preObjLocked = Boolean(preGoal && (preGoal.action === 'carry' || preGoal.action === 'ride'
        || preGoal.action === 'barrier' || (preGoal.action === 'paint' && preHpFrac >= 0.25)));
      const preCanRetreat = !carrier && !preObjLocked && preHpFrac < 0.34
        && (actor.lastDamage ?? 99) < 0.75 && this.retreatT > 1.5
        && Boolean(this.path && this.pi < this.path.length);
      if (this.mode === 'retreat' && !preCanRetreat && (carrier || preObjLocked)) {
        this.mode = this.target ? 'fight' : 'paint';
        this.retreatT = 0;
        this.path = null;
        if (this._rankedRetreatBlockT <= 0) this._rankedRetreatBlockT = 1.5;
      }
      blockNativeRetreat = preHpFrac < 0.34
        && (carrier || preObjLocked || this._rankedRetreatBlockT > 0 || (actor.lastDamage ?? 99) >= 0.75);
    }
    const savedDiff = this.diff;
    if (blockNativeRetreat && savedDiff) {
      let zd = this._rankedZeroDisciplineDiff;
      if (!zd || zd._base !== savedDiff) {
        zd = Object.defineProperty({ ...savedDiff, fireDiscipline: 0 }, '_base', { value: savedDiff });
        this._rankedZeroDisciplineDiff = zd;
      }
      this.diff = zd;
    }
    let nativeTail = null;
    const hadOwnTail = Object.prototype.hasOwnProperty.call(this, '_tail');
    const oldTail = this._tail;
    this._rankedTailReady = false;
    this._pendingCoverShotReservation = null;
    this._tail = this._rankedTailInterceptor || (this._rankedTailInterceptor = captureRankedTail.bind(this));
    // Native paint-goal selection owns RNG, route state and fallback behavior.
    // The existing scoped path memo shares duplicate endpoint searches safely.
    let result;
    try { result = update.call(this, dt); }
    finally {
      this.diff = savedDiff;
      if (hadOwnTail) this._tail = oldTail; else delete this._tail;
    }
    if (this._rankedTailReady) nativeTail = this._rankedTailArguments;

    // A screened native wall/drop transition owns ordinary inputs until actual
    // touchdown. Objective steering resumes after that physical transition.
    if (G.level?.native && this._nativeTraversalHandled) return result;
    if (!actor?.alive || actor.superJumpState) {
      if (this._nativeTowerBoarding) this._nativeTowerBoarding = null;
      this._rankedGoalKey = null;
      this._rankedCarrier = false;
      this._rankedRetreatBypass = false;
      this._rankedAction = null;
      this._pendingCoverShotReservation = null;
      if (!actor?.alive) botCoverResetState(this, false, true);
      return result;
    }
    const _rkFlags = navTacticsFlags(G);
    const frame = engine.frame || { actors: [], inputs: {} };
    // Integration (team-tactics pre-goal x #2099): preGoalNow already fetched the
    // rule goal for this frame before the native update. Reuse it when the frame
    // object is unchanged so botGoal runs once per frame; a frame swap during the
    // native update still fetches a fresh goal below.
    const reusePreGoal = engine.frame === (engine.mode === 'clams' ? preRawFrame : preFrameNow);
    let rowForGoal = reusePreGoal ? (engine.mode === 'clams' ? preRow : preRowNow) : frameActor(actor, frame);
    const baseGoal = reusePreGoal ? preGoalNow : engine.rule?.botGoal?.(rowForGoal, frame);
    const teamPlan = resolveRankedTeamGoal(this, baseGoal, engine, frame, G);
    let goal = teamPlan ? teamPlan.goal : baseGoal;
    if (teamPlan && goal !== baseGoal && goal?.pass) {
      goal = revalidateClamPassGoal(actor, goal, baseGoal, engine, G);
    }
    if (!goal) {
      if (nativeTail && typeof oldTail === 'function') {
        const wb = _rkFlags.reachability && G?.level && nativeTail[1]
          && guardWaterEdgeVelocity(actor, nativeTail[1], G.level, finite(api.PLAYER?.fallDeathY, -1.5), { brain: this, nowT: Number.isFinite(this.t) ? this.t : finite(G?.time, 0) });
        if (wb) this._needJump = false;
        oldTail.apply(this, nativeTail);
        if (wb) { actor.intent.move.set(nativeTail[1].x, 0, nativeTail[1].z); actor.intent.jump = false; }
      }
      this._pendingCoverShotReservation = null;
      return result;
    }
    // Ranked objective steering used to replace the native combat tail every
    // frame. That made nearby opponents invisible to the final action even
    // after BotBrain had acquired them, so every Rainmaker escort could keep
    // firing at the shield. Let the native combat controller own nearby,
    // genuinely visible duels and resume objective steering when they end.
    const enemy = typeof this._trackedTarget === 'function' ? this._trackedTarget() : this.target;
    const enemyHidden = botCoverIsTargetHidden(this) || Boolean(this._perception && !this._perception.visible);
    // HT-9 (anti-cheat): duel delegation is decided by the tracked target --
    // the live actor while visible, else the last-sighting ghost -- never by
    // the hidden enemy's live position. With a perception snapshot, snap.pos
    // already holds that ghost/live copy; without one, _trackedTarget() does.
    // The no-tracker fallback (unit mocks only; production brains always
    // provide _trackedTarget per the bots.js invariant) trusts a live pos
    // only when the target is not strictly hidden -- target + lastSeen
    // record + seeTimer <= 1 -- so hidden production targets still read null.
    const enemyPos = this._perception
      ? (this._perception.hasTarget ? this._perception.pos : null)
      : (typeof this._trackedTarget === 'function'
        ? (enemy?.pos || null)
        : (enemy?.alive && !enemyHidden ? (enemy?.pos || null) : null));
    const enemyDist = enemyPos ? Math.hypot(enemyPos.x - actor.pos.x, enemyPos.z - actor.pos.z) : Infinity;
    const rankedEscort = engine.mode === 'rainmaker'
      && !carrier
      && (teamPlan
        ? (escortAction(goal?.action) || goal?.action === 'paint' || goal?.action === 'pickup' || goal?.action === 'carry')
        : (escortAction(goal?.action)
          && (actor.slot % 2 === 1 || (enemy?.pos && Math.hypot(enemy.pos.x - actor.pos.x, enemy.pos.z - actor.pos.z) <= 8.5))));
    const towerCombat = engine.mode === 'tower' && (towerCombatAction(goal.action) || (teamPlan && goal.action === 'paint'));
    // A clam holder heading for the basket fights a visible enemy too, unless
    // the throw itself is already in reach.
    const reachableClamThrow = reusePreGoal
      ? preReachableClamThrow
      : (engine.mode === 'clams' && goal.action === 'throw' && Boolean(clamThrowAim(actor, goal, engine)?.reachable));
    const clamCombat = engine.mode === 'clams' && (clamCombatAction(goal.action)
      || (teamPlan && goal.action === 'paint')
      || (goal.action === 'throw' && !reachableClamThrow));
    this._rankedAction = goal?.action || null;
    this._rankedObjectiveCarry = carrier || goal?.action === 'carry' || goal?.action === 'ride' || goal?.action === 'barrier';
    // Refill owns its swim/paint cycle until the native controller releases it.
    // Replacing it with an objective fire input strands an empty tank on land.
    const refill = !carrier && !reachableClamThrow && this.mode === 'refill';
    const retreat = !carrier && !reachableClamThrow && this.mode === 'retreat';
    const zonesCombat = engine.mode === 'zones' && (goal.action === 'paint' || goal.action === 'defend');
    const baseDuelMaxDist = zonesCombat ? 12 : 16;
    const duelParams = botCoverRankedDuelParams(this, baseDuelMaxDist, goal?.action, actor, enemyDist);
    const duelMaxDist = Number.isFinite(teamPlan?.duelMaxDist)
      ? teamPlan.duelMaxDist
      : duelParams.duelMaxDist;
    // enemyDist is tracked-target based (ghost last sighting while hidden),
    // so the delegation decision never keys on the hidden live position
    // (HT-9). A strictly-hidden target (perception snapshot says not visible,
    // or target+lastSeen record with seeTimer <= 1) does not seize the tick
    // through clause 1 -- steerRanked owns it and speculative cover state is
    // discarded/refunded there (R27/R28); coverPeek's holdDuelLock remains
    // the extension path for locked duels. Brains without a perception
    // snapshot (HT-9 mocks) are not strictly hidden, so clause 1 keys on the
    // tracked ghost distance exactly as HT-9 requires.
    const duel = !retreat && (rankedEscort || towerCombat || clamCombat || zonesCombat) && enemy && this.target?.team !== actor.team
      && ((!enemyHidden && this.seeTimer > 0 && enemyDist <= duelMaxDist)
        || (duelParams.holdDuelLock && enemyDist <= duelMaxDist));
    if ((refill || retreat || duel) && nativeTail
      && typeof oldTail === 'function') {
      const row = rowForGoal;
      const riding = towerCombat && groundedTowerRider(actor, row, engine, match.rankedWorld);
      clearRankedTransitLatches(this);
      decayAccidentalClimbCd(this, dt);
      resetRankedWallClimbState(this, true);
      let poleOrbiting = false;
      if (riding && !refill && !retreat) {
        const riders = engine.rule?.state?.riders;
        const contested = Array.isArray(riders) && riders[0] > 0 && riders[1] > 0;
        const towerPos = engine.rule?.state?.position;
        const hs = Math.max(0.8, finite(engine.stage?.tower?.halfSize, 1.4));
        const tpX = Array.isArray(towerPos) ? towerPos[0] : towerPos?.x;
        const tpZ = Array.isArray(towerPos) ? towerPos[2] : towerPos?.z;
        const orbitEnemyVisible = this.seeTimer > 1 + 1e-9 && !(typeof this._targetHidden === 'function' && this._targetHidden());
        const orbitEnemyPos = orbitEnemyVisible ? enemy?.pos : (this.hasLastSeen && this.seeTimer > 0 ? this.lastSeenPos : null);
        const enemyOnDeck = orbitEnemyPos && Number.isFinite(tpX) && Number.isFinite(tpZ)
          && Math.hypot(orbitEnemyPos.x - tpX, orbitEnemyPos.z - tpZ) <= hs + 1.5;
        if (_rkFlags.reachability && contested && enemyOnDeck
          && computeTowerPoleOrbit(actor, towerPos, hs, orbitEnemyPos, G.physics, _navBoardScratch)) {
          nativeTail[1].set(_navBoardScratch.x, 0, _navBoardScratch.z);
          nativeTail[5] = true;
          this._needJump = false;
          actor.intent.jump = false;
          poleOrbiting = true;
        } else {
          // Aim and weapon-specific charge/release still come from combat. A
          // rider must not strafe off the moving deck while defending it.
          nativeTail[1].set(0, 0, 0);
          nativeTail[5] = false;
          this.mvMag = 0;
          this.noProg = 0;
          this._needJump = false;
          actor.intent.jump = false;
        }
      } else if (teamPlan?.suppressAdvanceDuel && duel && !refill && this.mode !== 'retreat' && actor.grounded && nativeTail[1]?.set) {
        // Anchor roles hold high ground instead of walking down into short range.
        nativeTail[1].set(0, 0, 0);
        nativeTail[5] = false;
      }
      let duelWaterBraked = false;
      if (_rkFlags.reachability && !riding && G?.level && nativeTail[1]) {
        duelWaterBraked = guardWaterEdgeVelocity(actor, nativeTail[1], G.level, finite(api.PLAYER?.fallDeathY, -1.5), {
          brain: this, nowT: Number.isFinite(this.t) ? this.t : finite(G?.time, 0),
        });
        if (duelWaterBraked) this._needJump = false;
      }
      if (!riding && duel && duelParams.anchorHoldOnly && !refill && !retreat) {
        nativeTail[1].set(0, 0, 0);
        nativeTail[5] = false;
        this.mvMag = 0;
        this._needJump = false;
        if (this._coverClearanceJumpedTick != null && this._coverClearanceJumpedTick === (this._coverTick | 0) && actor.intent) {
          const safeDtAnchor = Number.isFinite(dt) && dt > 0 ? dt : 0;
          actor.intent.jump = false;
          this._coverClearanceJumpedTick = -1;
          this.jumpCd = Number.isFinite(savedJumpCd) ? savedJumpCd - safeDtAnchor : savedJumpCd;
          this._wallHoldT = Number.isFinite(savedWallHoldT) ? Math.max(0, savedWallHoldT - safeDtAnchor) : savedWallHoldT;
          this._lipStallCount = savedLipStallCount;
        }
      }
      oldTail.apply(this, nativeTail);
      if (duelWaterBraked) {
        actor.intent.move.set(nativeTail[1].x, 0, nativeTail[1].z);
        actor.intent.jump = false;
      }
      this._pendingCoverShotReservation = null;
      if (riding && !refill && !retreat && !poleOrbiting) holdGroundedTowerRider(this, actor);
      return result;
    }
    if (!point(goal.pos)) {
      if (nativeTail && typeof oldTail === 'function') oldTail.apply(this, nativeTail);
      return result;
    }
    const ridingTower = towerCombat && groundedTowerRider(actor, rowForGoal, engine, match.rankedWorld, goal.action === 'ride' ? point(goal.pos) : null);
    const nativeJump = Boolean(nativeTail?.[6]?.jump ?? actor.intent?.jump);
    const dodgedThisTick = !carrier && !ridingTower && nativeJump && Number.isFinite(this.dodgeCd) && Number.isFinite(savedDodgeCd) && this.dodgeCd > savedDodgeCd;
    if (dodgedThisTick && nativeTail && typeof oldTail === 'function') {
      oldTail.apply(this, nativeTail);
      return result;
    }
    // Native perception and reaction timing still run; restore steer progress
    // fields before steerRanked runs its own _steer(dt) so same-tick double
    // steering never reports stepDist === 0 or double-decays timers.
    if (wallClimbSuppressed(actor, goal, engine, rowForGoal, match.rankedWorld)) {
      decayAccidentalClimbCd(this, dt);
      resetRankedWallClimbState(this, true);
    } else if (_rkFlags.climb && !G.level?.native && updateRankedWallClimb(this, G, dt, api.PLAYER)) {
      if (this._navClimbIntent) clearRankedTransitLatches(this);
      return result;
    }
    // Native perception and reaction timing still run; snapshot post-update
    // steering/path state for !steered fallback, then restore pre-update
    // steer progress fields before steerRanked runs its own _steer(dt) so
    // same-tick double steering never reports stepDist === 0 or double-decays timers.
    const specLastStepX = this._lastStepX;
    const specLastStepZ = this._lastStepZ;
    const specPrevTrackNode = this._prevTrackNode;
    const specBestD = this.bestD;
    const specNoProg = this.noProg;
    const specTrueStuckT = this._trueStuckT;
    const specWallEscapeT = this._wallEscapeT;
    const specWallEscapeYaw = this._wallEscapeYaw;
    const specWallSlideTick = this._wallSlideTick;
    const specLaT = this._laT;
    const specLaPi = this._laPi;
    const specLaPath = this._laPath;
    const specLaTi = this._laTi;
    const specPath = this.path;
    const specPi = this.pi;
    const specGoal = this.goal;
    const specRepath = this.repath;
    this._lastStepX = savedLastStepX;
    this._lastStepZ = savedLastStepZ;
    this._prevTrackNode = savedPrevTrackNode;
    this.bestD = savedBestD;
    this.noProg = savedNoProg;
    this._trueStuckT = savedTrueStuckT;
    this._wallEscapeT = savedWallEscapeT;
    this._wallEscapeYaw = savedWallEscapeYaw;
    this._wallSlideTick = savedWallSlideTick;
    this._laT = savedLaT;
    this._laPi = savedLaPi;
    this._laPath = savedLaPath;
    this._laTi = savedLaTi;
    this.jumpCd = Number.isFinite(savedJumpCd) ? savedJumpCd - dt : savedJumpCd;
    this._wallHoldT = savedWallHoldT;
    this._terrainStrafeFlipCd = savedTerrainStrafeFlipCd;
    this._terrainFlipDecayTick = savedTerrainFlipDecayTick;
    if (_rkFlags.reachability && savedDropUnsafe && this.path === savedDropPath && this.pi > savedDropPi) this.pi = savedDropPi;
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if ((savedRankedPath && savedRankedPath === this._rankedPathRef) ||
        (savedRankedPath === null && this._rankedPathRef === null && (this._rankedPathRetry || 0) > 0)) {
      this.path = savedRankedPath;
      this.pi = savedRankedPi;
      this.goal = savedRankedGoal;
      if (Number.isFinite(savedRankedRepath)) this.repath = savedRankedRepath - safeDt;
    }
    const specJumpCd = this.jumpCd;
    const specBombCd = this.bombCd;
    const specWallHoldT = this._wallHoldT;
    const specLipStallCount = this._lipStallCount;
    const specNeedJump = this._needJump;
    const specIntentJump = Boolean(actor.intent?.jump);
    const specClearanceJumpedTick = this._coverClearanceJumpedTick;
    const specChargeHoldWallT = this._chargeHoldWallT;
    const specCoverChargeCancelledTick = this._coverChargeCancelledTick;
    const specCoverBombPitch = this._coverBombPitch;
    const specCoverBombYaw = this._coverBombYaw;
    const specCoverBombHoldT = this._coverBombHoldT;
    this.jumpCd = Number.isFinite(savedJumpCd) ? savedJumpCd - safeDt : savedJumpCd;
    this.bombCd = Number.isFinite(savedBombCd) ? savedBombCd - safeDt : savedBombCd;
    this._wallHoldT = savedWallHoldT;
    this._lipStallCount = savedLipStallCount;
    this._needJump = savedNeedJump;
    if (this._coverClearanceJumpedTick != null && this._coverClearanceJumpedTick === (this._coverTick | 0) && actor.intent) {
      actor.intent.jump = false;
      this._coverClearanceJumpedTick = -1;
    }
    this._chargeHoldWallT = savedChargeHoldWallT;
    const pendingCoverShot = this._pendingCoverShotReservation;
    this._pendingCoverShotReservation = null;
    if (actor.intent) actor.intent.jump = false;
    botCoverResetSteerState(this);
    const steered = steerRanked(this, dt, goal, engine, frame, G, api.PLAYER, api.nativeTower);
    if (!steered && nativeTail && typeof oldTail === 'function') {
      this._lastStepX = specLastStepX;
      this._lastStepZ = specLastStepZ;
      this._prevTrackNode = specPrevTrackNode;
      this.bestD = specBestD;
      this.noProg = specNoProg;
      this._trueStuckT = specTrueStuckT;
      this._wallEscapeT = specWallEscapeT;
      this._wallEscapeYaw = specWallEscapeYaw;
      this._wallSlideTick = specWallSlideTick;
      this._laT = specLaT;
      this._laPi = specLaPi;
      this._laPath = specLaPath;
      this._laTi = specLaTi;
      this.path = specPath;
      this.pi = specPi;
      this.goal = specGoal;
      this.repath = specRepath;
      this.jumpCd = specJumpCd;
      this.bombCd = specBombCd;
      this._wallHoldT = specWallHoldT;
      this._lipStallCount = specLipStallCount;
      this._needJump = specNeedJump;
      if (actor.intent) actor.intent.jump = specIntentJump;
      this._coverClearanceJumpedTick = specClearanceJumpedTick;
      this._chargeHoldWallT = specChargeHoldWallT;
      this._coverChargeCancelledTick = specCoverChargeCancelledTick;
      this._coverBombPitch = specCoverBombPitch;
      this._coverBombYaw = specCoverBombYaw;
      this._coverBombHoldT = specCoverBombHoldT;
      this._pendingCoverShotReservation = pendingCoverShot;
      const fbWb = _rkFlags.reachability && G?.level && nativeTail[1]
        && guardWaterEdgeVelocity(actor, nativeTail[1], G.level, finite(api.PLAYER?.fallDeathY, -1.5), { brain: this, nowT: Number.isFinite(this.t) ? this.t : finite(G?.time, 0) });
      if (fbWb) this._needJump = false;
      oldTail.apply(this, nativeTail);
      if (fbWb) { actor.intent.move.set(nativeTail[1].x, 0, nativeTail[1].z); actor.intent.jump = false; }
      this._pendingCoverShotReservation = null;
    } else if (pendingCoverShot) {
      pendingCoverShot.coverShots = Math.max(0, pendingCoverShot.coverShots - 1);
    }
    return result;
  };
  proto.update = function (dt) {
    const nav = G?.nav, engine = G?.match?.ranked;
    const entryJumpCd = this.jumpCd;
    this._jumpCdDeferred = false;
    const result = (engine && RANKED_MODES.has(engine.mode) && typeof nav?.withPathMemo === 'function')
      ? nav.withPathMemo(rankedUpdate, this, dt)
      : rankedUpdate.call(this, dt);
    // PR #2098: a deferred _needJump must not consume jumpCd for that tick
    // (the save/restore wrappers decay it by dt). Ordinary ticks keep the
    // decay, including below 0.
    if (this._jumpCdDeferred && Number.isFinite(entryJumpCd)) this.jumpCd = entryJumpCd;
    return result;
  };
  return () => { proto.update = update; delete proto._rankedBotWrapped; };
}
