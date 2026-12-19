const escortAction = value => value === 'barrier' || value === 'defend';
const towerCombatAction = value => value === 'ride' || value === 'defend';
// Clam collectors, carriers and basket defenders fight visible nearby enemies.
// A scoring throw keeps its rule-owned aim and release timing.
const clamCombatAction = value => value === 'collect' || value === 'carry' || value === 'defend';
import { firstThreeFinite } from './coordinates.mjs';
import { OWNED_RANKED_BLOCKED } from './frame-ownership.mjs';
import { resolveRankedTeamGoal, revalidateClamPassGoal } from './team-tactics.mjs';
import { specialAllowsMain } from '../bot-special-movement.mjs';
import { botCoverRankedDuelParams, botCoverIsTargetHidden, botCoverPreTailClearance, botCoverResetSteerState, botCoverHoldCommittedBombAim, botCoverReapplySubCancel, botCoverHoldingSafeRetreat } from '../bot-cover-combat.mjs';
import {
  botEvaluateTurfPaint,
  botStabilizeTurfAim,
  botApplyTurfPaintMechanics,
  botSafeRankedFire,
  botMidProbeParams,
  botResolveProbeGroundY,
  botRawWeaponFamily,
  botWeaponPaintProfile,
  botMinSafeInkFrac,
  botHasLoadedPencilRounds,
  botCanFinishRankedDraw,
} from '../bot-turf-paint.mjs';
import { selectRankedRoute, resetRankedRouteState } from './nav-routes.mjs';
import { applyRankedCoverDefense } from './cover-defense.mjs';
import { applyRankedNavMovementPaint, clearRankedTransitLatches, ownInkJustAhead } from './nav-movement-paint.mjs';
import { swimSpeedMultiplier } from '../swim-stealth.mjs';
import { rainmakerShieldSphere } from './rainmaker-shield-contact.mjs';
import { getWallClimbIndex, findWallClimbCandidate, updateRankedWallClimb, resetRankedWallClimbState } from './nav-wall-climb.mjs';
import { getNavTopologyCache, consumeAstarBudget, remainingAstarBudget, towerApproachPathFast, computeTowerBoardMove, computeTowerPoleOrbit, computeTowerPoleCoverMove, computeAnchorEvadeMove, isDropEdgeProgressSafe, guardWaterEdgeVelocity, isDualiesWeapon, isLedgeJumpSafe } from './nav-reachability.mjs';
const _navBoardScratch = { x: 0, y: 0, z: 0 };
const _contestFarSide = { x: 0, y: 0, z: 0 };
const DEFAULT_NAV_FLAGS = Object.freeze({ routes: true, paint: true, climb: true, reachability: true });
// A ranked ledge hop needs the horizontal distance to the current waypoint to
// have changed by less than LEDGE_PROGRESS_EPS over the last LEDGE_HOP_STALL_SEC
// (net, either way). A bot wedged at a lip, still or jittering, reads as stalled;
// one approaching, re-approaching after a push-back, or backing off does not.
// BotBrain.noProg is not used: below about 1.44 m/s at 60 Hz it counts a slow
// but steady approach as no progress.
const LEDGE_HOP_STALL_SEC = 0.3;
const LEDGE_PROGRESS_EPS = 0.03;
export function ledgeStalled(brain, node, pos, dt) {
  if (!node) { brain._ledgeNode = null; brain._ledgeHist = null; return false; }
  const hd = Math.hypot(node.x - pos.x, node.z - pos.z);
  if (brain._ledgeNode !== node || !Array.isArray(brain._ledgeHist)) {
    brain._ledgeNode = node; brain._ledgeHist = []; brain._ledgeClock = 0;
  }
  const h = brain._ledgeHist;
  const step = Math.max(0, finite(dt, 0));
  // A hitch as long as the window says nothing about what happened inside it.
  if (step >= LEDGE_HOP_STALL_SEC) h.length = 0;
  const now = brain._ledgeClock = finite(brain._ledgeClock, 0) + step;
  h.push(now, hd);
  // Keep the newest sample at least one window old as the reference.
  while (h.length >= 4 && h[2] <= now - LEDGE_HOP_STALL_SEC) h.splice(0, 2);
  if (now - h[0] < LEDGE_HOP_STALL_SEC) return false;
  return Math.abs(h[1] - hd) < LEDGE_PROGRESS_EPS;
}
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
  if (Number.isInteger(id) && id >= 0) {
    if (actor.ground?.hit !== true) return false;
    return typeof world?.isTowerSurfaceBlock === 'function'
      ? world.isTowerSurfaceBlock(actor.ground.block)
      : actor.ground.block === id;
  }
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
  // ext10 (4871355058): only a published official NavGraph (grid cells/step,
  // immutable after publication per nav.js) may reuse the cached cost props.
  // A mutable custom graph can change an edge cost in place under the same
  // nodes array, so it must be rescanned instead of served a stale entry.
  const useCache = nodes.length >= 64 && Array.isArray(nav.cells)
    && Number.isFinite(nav.step) && nav.step > 0 && Number.isFinite(nav.x0);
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

function towerApproachPath(brain, target, engine, G, frame, jumpHeight, nativeTower) {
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
  let best = null;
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
  const scoredCandidates = [];
  let order = 0;
  for (let ci = 0; ci < candidateIds.length; ci++) {
    const id = candidateIds[ci];
    const node = nav.nodes[id];
    if (!node) continue;
    const deckDx = node.x - target.x, deckDz = node.z - target.z;
    if ((Math.abs(deckDx) > halfSize + 1.5 || Math.abs(deckDz) > halfSize + 1.5) && !Number.isNaN(deckDx) && !Number.isNaN(deckDz)) continue;
    const toDeck = Math.hypot(deckDx, deckDz);
    const height = target.y - node.y;
    if (toDeck < halfSize - 0.2 || toDeck > halfSize + 1.5 || node.y < lowY || height < -0.25) continue;
    const approachError = Math.hypot(node.x - approachX, node.z - approachZ);
    const lowerScore = approachError * 1.5 + Math.abs(height - 0.45) * 0.2;
    const bound = useMetricBound
      ? lowerScore + Math.hypot(node.x - startNode.x, node.z - startNode.z)
      : lowerScore + Math.hypot(node.x - actor.pos.x, node.z - actor.pos.z) * 0.35;
    scoredCandidates.push({ id, node, toDeck, height, approachError, lowerScore, bound, order: order++ });
  }
  scoredCandidates.sort((a, b) => a.bound - b.bound);
  for (let ci = 0; ci < scoredCandidates.length; ci++) {
    const c = scoredCandidates[ci];
    const { id, node, toDeck, height, approachError, lowerScore, bound } = c;
    if (best) {
      // Exact branch-and-bound: when edge costs satisfy Euclidean metric, remaining sorted bounds cannot beat best.score.
      if (useMetricBound && bound >= best.score + 1e-9) break;
      if (costProps.nonNegative && lowerScore >= best.score + 1e-9) continue;
    }
    const sideX = (node.x - target.x) / Math.max(toDeck, 1e-6);
    const sideZ = (node.z - target.z) / Math.max(toDeck, 1e-6);
    const jumpStart = [target.x + sideX * (halfSize + 0.45), target.y, target.z + sideZ * (halfSize + 0.45)];
    if (typeof frame?.blocked === 'function') {
      try {
        if (frame.blocked([node.x, node.y + 0.45, node.z], [jumpStart[0], jumpStart[1] + 0.45, jumpStart[2]]) === true) continue;
      } catch { continue; }
    }
    const path = nav.path(start, id, actor.team);
    if (!path) continue;
    let routeCost = 0;
    for (let i = 1; i < path.length; i++) {
      const edge = nav.nodes[path[i - 1]].nb.find(item => item.to === path[i]);
      routeCost += edge?.cost ?? 1;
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

function pushApproach(heap, entry) {
  let index = heap.length;
  heap.push(entry);
  while (index > 0) {
    const parent = (index - 1) >>> 1;
    if (compareApproach(heap[parent], entry) <= 0) break;
    heap[index] = heap[parent];
    index = parent;
  }
  heap[index] = entry;
}

const BARRIER_APPROACH_PENDING = Symbol('barrier approach pending');
const BARRIER_APPROACH_RAY_LIMIT = 32;
const BARRIER_APPROACH_PATH_LIMIT = 2;

// The directed NavGraph blocks entry into the opponent spawn. A cheap small
// component probe eliminates disconnected candidates without rejecting legal
// one-way drops. If it would turn into a graph-wide walk, abandon the probe.
function smallBarrierReachableSet(nav, start, team) {
  if (typeof nav.withPathMemo !== 'function' || typeof nav._pathUncached !== 'function') return null;
  const seen = new Set([start]), queue = [start];
  for (let i = 0; i < queue.length; i++) {
    for (const edge of nav.nodes[queue[i]].nb) {
      const n = nav.nodes[edge.to];
      if ((n.zone >= 0 && n.zone !== team) || seen.has(edge.to)) continue;
      if (seen.size === 128) return null;
      seen.add(edge.to);
      queue.push(edge.to);
    }
  }
  return seen;
}

function barrierCandidates(search, standOff, frame, target) {
  // Custom collision callbacks can be stateful. Preserve their existing
  // eagerly evaluated order; engine-owned terrain rays are safe to defer.
  const eagerBlocked = typeof frame?.blocked === 'function' && frame[OWNED_RANKED_BLOCKED] !== frame.blocked;
  const { nav, center, origin, range, safeMin, reachable } = search;
  const maxR = range * 0.82;
  const standOffDist = standOff ? Math.min(horizontalDistance(standOff, center) - 0.5, range * 0.78) : 1.9;
  const minR = Math.max(safeMin, 1.9, standOffDist, eagerBlocked ? search.shieldClear : 0);
  const candidates = [];
  if (minR > maxR) return candidates;
  for (const id of nav.validIds || []) {
    if (reachable && !reachable.has(id)) continue;
    const node = nav.nodes[id];
    const dx = node.x - center.x, dz = node.z - center.z;
    if (Math.abs(dx) > maxR || Math.abs(dz) > maxR) continue;
    const distance = Math.hypot(dx, dz);
    if (distance < minR || distance > maxR) continue;
    if (Math.abs(Math.atan2(center.y + 1 - (node.y + 1.1), distance)) > 0.55) continue;
    if (eagerBlocked) {
      try { if (frame.blocked([node.x, node.y + 1.1, node.z], target) === true) continue; }
      catch { continue; }
    }
    const travel = Math.hypot(node.x - origin.x, node.z - origin.z);
    const score = travel * 0.35 + (standOff ? horizontalDistance(node, standOff) : distance) * 5
      + Math.abs(node.y - origin.y) * 5;
    candidates.push({ node, score, order: candidates.length });
  }
  for (let i = (candidates.length >>> 1) - 1; i >= 0; i--) siftApproach(candidates, i);
  return candidates;
}

function barrierApproachRange(actor) {
  const rawFamily = typeof botRawWeaponFamily === 'function' ? botRawWeaponFamily(actor.weapon, actor.weapon?.behaviorKind || actor.weapon?.kind || 'shooter') : (actor.weapon?.behaviorKind || actor.weapon?.kind || 'shooter');
  const rawRange = rawFamily === 'charger' && Number.isFinite(actor.weapon?.rangeMax)
    ? actor.weapon.rangeMax * 0.9 : Number.isFinite(actor.weapon?.range)
      ? actor.weapon.range : rawFamily === 'roller' ? 6 : 12;
  return Math.max(5, rawRange);
}

function barrierShieldClearance(range, state) {
  // Preserve main's clearance outside the growing contact-damage sphere,
  // capped slightly inside weapon reach. The final movement guard is separate.
  const shield = rainmakerShieldSphere(state);
  return Math.min(range * 0.82 - 0.4, shield ? shield.radius + SHIELD_BODY_RADIUS + 0.3 : 0);
}

function rainmakerBarrierApproach(brain, objective, shieldAim, frame, G, standOff = null, safeMin = 0,
    range = barrierApproachRange(brain.a), shieldClear = barrierShieldClearance(range, G?.match?.ranked?.rule?.state)) {
  const center = point(shieldAim) || objective;
  const nav = G?.nav, actor = brain.a;
  const start = typeof nav?.nearest === 'function' ? nav.nearest(actor.pos, 1.2) : -1;
  if (!nav?.nodes?.[start] || typeof nav.path !== 'function') {
    brain._rankedBarrierApproachSearch = null;
    return null;
  }
  const hasBlocked = typeof frame?.blocked === 'function';
  const lazyBlocked = hasBlocked && frame[OWNED_RANKED_BLOCKED] === frame.blocked;
  const eagerBlocked = hasBlocked && !lazyBlocked;
  let search = brain._rankedBarrierApproachSearch;
  if (!search || search.nav !== nav || search.start !== start || search.team !== actor.team || search.range !== range
      || search.safeMin !== safeMin || horizontalDistance(search.center, center) > 0.8 || search.center.y !== center.y
      || search.eagerBlocked !== eagerBlocked || (eagerBlocked && search.shieldClear !== shieldClear)
      || Boolean(search.standOff) !== Boolean(standOff) || (standOff && horizontalDistance(search.standOff, standOff) > 0.8)) {
    search = { nav, start, team: actor.team, origin: point(actor.pos), center, standOff,
      range, safeMin, loose: !standOff, candidates: null, failed: new Set(), reachable: null,
      eagerBlocked, shieldClear, shieldCenter: center, shieldDeferred: [] };
    brain._rankedBarrierApproachSearch = search;
  } else if (eagerBlocked) {
    // Only engine-owned terrain rays can be retained between callbacks.
    // Rebuild in the custom callback's original eager order but retain the
    // existing failed A* pairs; a newly open strict candidate takes priority.
    search.candidates = null;
    search.loose = !standOff;
    search.shieldDeferred.length = 0;
  }
  // Re-admit temporarily unsafe nodes if the sphere shrinks; never rebuild
  // the owned terrain heap or redo failed paths merely because it grew.
  if (search.candidates && search.shieldDeferred.length &&
      (shieldClear < search.shieldClear || horizontalDistance(search.shieldCenter, center) > 0)) {
    let keep = 0;
    for (const entry of search.shieldDeferred) {
      if (horizontalDistance(entry.node, center) >= shieldClear) pushApproach(search.candidates, entry);
      else search.shieldDeferred[keep++] = entry;
    }
    search.shieldDeferred.length = keep;
  }
  search.shieldClear = shieldClear;
  search.shieldCenter = center;
  const target = [center.x, center.y + 1, center.z];
  const budgetGated = navTacticsFlags(G).reachability && Number.isFinite(G?.time);
  // Keep room for an emergency retreat in the very same update. Normal
  // approach attempts also share the ranked global/per-team A* budget.
  const pathLimit = safeMin > 0 ? 1 : BARRIER_APPROACH_PATH_LIMIT;
  let rays = 0, paths = 0;
  while (true) {
    const candidates = search.candidates ?? (search.candidates = barrierCandidates(search, search.loose ? null : search.standOff, frame, target));
    if (!candidates.length) {
      // The tactical ring is a preference; only enter the loose tier after
      // exhausting it, never when admission merely deferred our next query.
      if (search.loose) break;
      search.loose = true;
      search.candidates = null;
      search.shieldDeferred.length = 0;
      continue;
    }
    const entry = candidates[0];
    const { node } = entry;
    if (shieldClear > 0 && horizontalDistance(node, center) < shieldClear) {
      search.shieldDeferred.push(entry);
    } else if (!search.failed.has(node.id) && (!search.reachable || search.reachable.has(node.id))) {
      if (rays >= BARRIER_APPROACH_RAY_LIMIT || paths >= pathLimit) return BARRIER_APPROACH_PENDING;
      let blocked = false;
      if (lazyBlocked) {
        rays++;
        try { blocked = frame.blocked([node.x, node.y + 1.1, node.z], target) === true; }
        catch { blocked = true; }
      }
      if (!blocked) {
        // Do not consume the final shared slot before a possible emergency
        // escape (unless this bot already has one).
        if (budgetGated && ((safeMin > 0 && !brain._rankedBarrierRetreat && !search.retreatExhausted && remainingAstarBudget(G) <= 1)
            || !consumeAstarBudget(G, 1, actor.team))) return BARRIER_APPROACH_PENDING;
        paths++;
        if (nav.path(start, node.id, actor.team)) {
          brain._rankedBarrierApproachSearch = null;
          return { x: node.x, y: node.y, z: node.z, node: node.id };
        }
        // Canonical NavGraph is immutable and uses a deterministic A* limit.
        // Avoid repeating the same failed pair in the looser tier.
        if (!search.failed.size) search.reachable = smallBarrierReachableSet(nav, start, actor.team);
        search.failed.add(node.id);
      }
    }
    const last = candidates.pop();
    if (candidates.length) { candidates[0] = last; siftApproach(candidates, 0); }
  }
  brain._rankedBarrierApproachSearch = null;
  return null;
}

function decayAccidentalClimbCd(brain, dt) {
  if (brain._accidentalClimbCd > 0) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
    brain._accidentalClimbCd = Math.max(0, brain._accidentalClimbCd - safeDt);
  }
}

// ext10 (4871355097): frame is the steering frame; the pass-reachability
// result here must match the frame-aware throw gate/emission exactly.
function wallClimbSuppressed(actor, goal, engine, row, rankedWorld, frame = null) {
  if (!actor || !engine) return false;
  const id = actorId(actor);
  if (engine.mode === 'rainmaker' && engine.rule?.state?.carrier === id) return true;
  if (engine.mode === 'tower' && groundedTowerRider(actor, row, engine, rankedWorld)) return true;
  if (engine.mode === 'clams') {
    if (engine.rule?.state?.inventories?.[id]?.power) return true;
    if (goal?.action === 'throw' && clamThrowAim(actor, goal, engine, frame)?.reachable) return true;
  }
  return false;
}
// ext7b (Devin 4867674806) + ext10 (CR 4870005046): replan to `target`
// while excluding only the rejected DIRECTED segment badFrom->badNode
// (the hop Ink Vac just dropped its path for at a water edge), using
// nav.path's existing 1-argument acceptEdge contract -- no upstream
// nav/bots.js change. Excluding every edge into badNode would also
// reject safe re-entries (0->1 wet but 0->N->1->G safe), leaving no
// route to a goal reachable only via badNode. Nav edges carry no
// `from` field ({to,cost,type}), so the rejected segment is matched
// by edge-object identity against nodes[badFrom].nb. Passing
// acceptEdge bypasses the path memo, so the canonical cached route is
// untouched. Returns {path, goal} or null when no detour exists.
function rankedDetourPath(G, actor, target, maxUp, badNode, badFrom) {
  const nav = G?.nav;
  if (!nav?.nodes?.length || typeof nav.nearest !== 'function' || typeof nav.path !== 'function') return null;
  const s = nav.nearest(actor.pos, 1.2);
  const g = nav.nearest(target, maxUp);
  if (s < 0 || g < 0) return null;
  const maxIter = Math.max(6000, nav.nodes.length * 4);
  const rejected = Number.isInteger(badFrom) && badFrom >= 0
    ? new Set((nav.nodes[badFrom]?.nb || []).filter(e => e.to === badNode))
    : null;
  const p = nav.path(s, g, actor.team, maxIter, rejected ? e => !rejected.has(e) : e => e.to !== badNode);
  return p ? { path: p, goal: g } : null;
}

// Tower rider on a contested deck: move towards the far side of the pole.
// Reads only public state (both teams riding, the Tower's position), never
// where the other rider stands. Returns false when there is nothing to do.
export function towerContestSearchMove(a, engine, physics, outMove) {
  if (!a?.pos || a.specialActive || engine?.mode !== 'tower' || !outMove) return false;
  const riders = engine.rule?.state?.riders, towerPos = point(engine.rule?.state?.position);
  if (!Array.isArray(riders) || !(riders[0] > 0 && riders[1] > 0) || !towerPos) return false;
  _contestFarSide.x = 2 * towerPos.x - a.pos.x;
  _contestFarSide.y = a.pos.y;
  _contestFarSide.z = 2 * towerPos.z - a.pos.z;
  const hs = Math.max(0.8, finite(engine.stage?.tower?.halfSize, 1.4));
  return computeTowerPoleOrbit(a, towerPos, hs, _contestFarSide, physics, outMove) === true;
}

// The actor's effective top swim speed, as Actor._horizontal applies it (gear.mjs).
function rankedSwimTopSpeed(a, PLAYER) {
  let mul = 1;
  try { mul = finite(swimSpeedMultiplier(a), 1); } catch { mul = 1; }
  return finite(PLAYER?.swimSpeed, 11.8) * mul;
}

// The native pass is speculative if Layer 2 takes ownership. Save only
// Stringer paint state; leave perception, route selection and emergency
// actions with the native controller. Reuse the per-brain scratch.
const STRINGER_PAINT_FIELDS = Object.freeze([
  '_stringerFullCommit', '_stringerPaintShort', '_stringerPaintShotIdx',
  '_stringerLowPaintRun', '_stringerTileT', '_stringerTileDir',
  '_stringerPitchHoldT', '_stringerTurfPitchBias', 'sweep',
]);
function saveRankedStringerPaint(brain, actor) {
  if (botRawWeaponFamily(actor.weapon, actor.weapon?.behaviorKind || actor.weapon?.kind) !== 'stringer') return null;
  const state = brain._rankedStringerPaintScratch || (brain._rankedStringerPaintScratch = []);
  for (let i = 0; i < STRINGER_PAINT_FIELDS.length; i++) state[i] = brain[STRINGER_PAINT_FIELDS[i]];
  state.life = actor.netLife;
  state.paintLife = brain._stringerLife;
  return state;
}
function restoreRankedStringerPaint(brain, actor, state) {
  if (!state || state.life !== actor.netLife ||
      (state.paintLife != null && state.paintLife !== actor.netLife)) return;
  for (let i = 0; i < STRINGER_PAINT_FIELDS.length; i++) brain[STRINGER_PAINT_FIELDS[i]] = state[i];
}

function steerRanked(brain, dt, goal, engine, frame, G, PLAYER, nativeTower, teamPlan, savedStringerPaint) {
  const a = brain.a, it = a.intent;
  // Native perception already decided this tick whether to shoot the enemy ink
  // underfoot (grounded on enemy ink, no visible enemy, not retreating, ink
  // left; bounded 1.5 s with a 2 s rest) and set the family's fire input.
  const nativeFootPaint = !!brain._footPaint, nativeFootFire = !!it.fire;
  const shield = engine.mode === 'rainmaker' ? engine.rule?.state?.barrier : null;
  // A skirmish escort without a duel should contribute to the public shield,
  // not waste ink on its look-out point. Never override emergency evacuation.
  if (goal.action === 'defend' && !goal._tacticalEvacuate && !brain.target && shield?.active === true &&
      !(shield.team === 1 - a.team && shield.health < 350) && point(engine.rule?.state?.pos)) {
    goal = { ...goal, action: 'barrier', aim: engine.rule.state.pos, _tacticalStandOff: true };
  }
  const objective = point(engine.mode === 'rainmaker' && goal.action === 'barrier' ? (goal.aim || goal.pos) : goal.pos);
  if (!objective) return false;
  let action = typeof goal.action === 'string' ? goal.action : 'paint';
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
    const shieldAim = point(goal.aim) || objective;
    const approachRange = barrierApproachRange(a);
    const shieldClear = barrierShieldClearance(approachRange, engine.rule?.state);
    const approachUnsafe = brain._rankedBarrierApproach &&
      horizontalDistance(brain._rankedBarrierApproach, shieldAim) < shieldClear;
    if (approachUnsafe) brain._rankedBarrierApproach = null;
    const standOffChanged = Boolean(standOff) !== Boolean(brain._rankedBarrierStandOff) || (standOff && horizontalDistance(standOff,brain._rankedBarrierStandOff) > 0.8);
    // ext10 (4869992711): a failed urgent search (no firing position and no
    // reachable retreat candidate) is throttled instead of rescanning the
    // graph + retrying every A* next tick (the native path memo is cleared
    // per bot update). Retry after the TTL or when the start node changes.
    let barrierSearchSkip = false;
    if (finite(brain._rankedBarrierFailTtl, 0) > 0) {
      brain._rankedBarrierFailTtl = Math.max(0, finite(brain._rankedBarrierFailTtl, 0) - dt);
      if (brain._rankedBarrierFailTtl > 0 && urgentRetreat && brain._rankedBarrierSafeMin === safeMin
        && brain._rankedBarrierCenter && horizontalDistance(brain._rankedBarrierCenter, objective) <= 0.8
        && !brain._rankedBarrierApproach && !brain._rankedBarrierRetreat) {
        const failStart = G?.nav?.nearest?.(a.pos, 1.2);
        barrierSearchSkip = Number.isInteger(failStart) && failStart >= 0 && failStart === brain._rankedBarrierFailStart;
      }
    }
    const barrierGoalChanged = standOffChanged || brain._rankedBarrierSafeMin !== safeMin || !brain._rankedBarrierCenter
      || horizontalDistance(brain._rankedBarrierCenter, objective) > 0.8
      || brain._rankedBarrierCenter.y !== objective.y;
    if (barrierGoalChanged) {
      brain._rankedBarrierApproachSearch = null;
      brain._rankedBarrierRetreatSearch = null;
      brain._rankedBarrierRetreat = null;
    }
    if (barrierGoalChanged || approachUnsafe || (!barrierSearchSkip && (brain._rankedBarrierApproachSearch || (urgentRetreat && !brain._rankedBarrierApproach && !brain._rankedBarrierRetreat)))) {
      brain._rankedBarrierCenter = { ...objective };
      brain._rankedBarrierStandOff = standOff;
      brain._rankedBarrierSafeMin = safeMin;
      const approach = rainmakerBarrierApproach(brain, objective, shieldAim, frame, G, standOff, safeMin, approachRange, shieldClear);
      const approachPending = approach === BARRIER_APPROACH_PENDING;
      brain._rankedBarrierApproach = approachPending ? null : approach;
      let budgetBlocked = false;
      // Don't postpone a safe escape merely because firing-position work was
      // deferred. Keep a valid escape target while the firing search resumes.
      if (!brain._rankedBarrierApproach && urgentRetreat && !brain._rankedBarrierRetreat
          && !brain._rankedBarrierApproachSearch?.retreatExhausted) {
        // No legal firing position: cache nearest reachable node outside blast radius (bounded top-8 A*).
        const nav = G?.nav;
        const start = nav?.nearest?.(a.pos, 1.2);
        if (Number.isInteger(start) && start >= 0 && typeof nav.path === 'function') {
          let pending = brain._rankedBarrierRetreatSearch;
          if (!pending || pending.nav !== nav || pending.start !== start
            || pending.team !== a.team || pending.safeMin !== safeMin
            || pending.objective.x !== objective.x || pending.objective.y !== objective.y
            || pending.objective.z !== objective.z) {
            const top = [];
            for (const id of nav.validIds || []) {
              const n = nav.nodes[id];
              if (!n || horizontalDistance(n, objective) < safeMin) continue;
              const d = horizontalDistance(n, a.pos);
              if (top.length < 8 || d < top[top.length - 1].d) {
                top.push({ id, d });
                top.sort((u, v) => u.d - v.d);
                if (top.length > 8) top.length = 8;
              }
            }
            pending = brain._rankedBarrierRetreatSearch = {
              nav, start, team: a.team, safeMin, objective: { ...objective }, top, next: 0,
            };
          }
          // Retain the cursor only on budget denial; a complete failure may
          // be retried after the existing failure TTL.
          const budgetGated = navTacticsFlags(G).reachability && Number.isFinite(G?.time);
          while (pending.next < pending.top.length) {
            const candidate = pending.top[pending.next];
            if (brain._rankedBarrierApproachSearch?.failed.has(candidate.id)) { pending.next++; continue; }
            if (budgetGated && consumeAstarBudget(G, 1) === false) { budgetBlocked = true; break; }
            pending.next++;
            if (nav.path(start, candidate.id, a.team)) {
              brain._rankedBarrierRetreat = point(nav.nodes[candidate.id]);
              if (brain._rankedBarrierRetreat) break;
            }
          }
          if (!budgetBlocked) {
            brain._rankedBarrierRetreatSearch = null;
            if (brain._rankedBarrierApproachSearch && !brain._rankedBarrierRetreat)
              brain._rankedBarrierApproachSearch.retreatExhausted = true;
          }
        } else {
          brain._rankedBarrierRetreatSearch = null;
        }
      } else if (!brain._rankedBarrierApproach && !urgentRetreat && !approachPending) {
        // If the nav graph has no valid firing node, only use a short radial
        // fallback when native collision confirms that its shot ray is clear.
        const dx = a.pos.x - objective.x, dz = a.pos.z - objective.z;
        const radius = Math.hypot(dx, dz);
        const ux = radius > 0.1 ? dx / radius : Math.sin(a.yaw);
        const uz = radius > 0.1 ? dz / radius : Math.cos(a.yaw);
        const radialDistance = Math.max(3.2, shieldClear);
        const radial = { x: objective.x + ux * radialDistance, y: objective.y, z: objective.z + uz * radialDistance };
        const aim = [shieldAim.x, shieldAim.y + 1, shieldAim.z];
        let clear = true;
        if (typeof frame?.blocked === 'function') {
          try { clear = frame.blocked([radial.x, radial.y + 1.1, radial.z], aim) !== true; }
          catch { clear = false; }
        }
        if (clear) brain._rankedBarrierApproach = radial;
      }
      if (!urgentRetreat || brain._rankedBarrierApproach) {
        brain._rankedBarrierRetreatSearch = null;
        brain._rankedBarrierRetreat = null;
      }
      if (urgentRetreat && !brain._rankedBarrierApproach && !brain._rankedBarrierRetreat && !budgetBlocked && !approachPending) {
        brain._rankedBarrierFailTtl = 0.5;
        const failStart = G?.nav?.nearest?.(a.pos, 1.2);
        brain._rankedBarrierFailStart = Number.isInteger(failStart) ? failStart : -1;
      } else {
        brain._rankedBarrierFailTtl = 0;
      }
    }
    if (urgentRetreat && !brain._rankedBarrierApproach) {
      target = brain._rankedBarrierRetreat || point(a.pos);
      action = 'defend';
    } else target = brain._rankedBarrierApproach || (brain._rankedBarrierApproachSearch ? point(a.pos) : objective);
    aimGoal = { ...goal, aim: { x: shieldAim.x, y: shieldAim.y + 1, z: shieldAim.z } };
  } else {
    brain._rankedBarrierCenter = null;
    brain._rankedBarrierApproach = null;
    brain._rankedBarrierApproachSearch = null;
    brain._rankedBarrierRetreat = null;
    brain._rankedBarrierRetreatSearch = null;
    brain._rankedBarrierFailTtl = 0;
    brain._rankedBarrierFailStart = -1;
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
    || brain._rankedGoalAction !== action
    || horizontalDistance(brain._rankedGoalPos, target) > movedLimit
    || (brain._rankedGoalPos && Math.abs(target.y - brain._rankedGoalPos.y) > 0.6);
  const pathChanged = brain.path !== brain._rankedPathRef;
  // ext10 (4871355069): a finished path respects the retry timer in both
  // configurations; the reachability-disabled bypass reran the Tower
  // approach search every update. A moved target still searches at once
  // via movedTarget above.
  const pathExhausted = (!brain.path && brain._rankedPathRetry <= 0)
    || (Boolean(brain.path) && brain.pi >= brain.path.length && brain._rankedPathRetry <= 0);
  const needPath = !(navFlags.reachability && alreadyRidingEarly)
    && (movedTarget || pathChanged || brain.repath <= 0 || pathExhausted);
  if (needPath && typeof brain._pathTo === 'function') {
    const key = `${action}:${target.x.toFixed(1)}:${target.y.toFixed(1)}:${target.z.toFixed(1)}`;
    // ext10 (4871355086): stall progress snapshot before any install below
    // resets it (bots.js _pathTo sets noProg=0/bestD=Infinity).
    const prevGoalKey = brain._rankedGoalKey;
    const prevWp = Array.isArray(brain.path) ? brain.path[brain.pi] : undefined;
    const prevNoProg = brain.noProg;
    const prevBestD = brain.bestD;
    const jumpVelocity = finite(PLAYER?.jumpVel, 8.4);
    const gravity = Math.max(1, finite(PLAYER?.gravity, 25));
    const maxJumpHeight = jumpVelocity * jumpVelocity / (2 * gravity) + 0.22;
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
    // ext10 (4871355079): whether selectRankedRoute installed the path.
    // _pathTo / tower-approach / detour installs are shortest-route installs
    // and must clear stale alternate-route metadata on commit below.
    let routeSelected = false;
    const topo = !routed && navFlags.routes && navFlags.reachability && G?.nav ? getNavTopologyCache(G.nav) : null;
    const rowForClimb = rowEarly || (engine.mode === 'tower' && a.grounded ? frameActor(a, frame) : null);
    const climbAllowed = navFlags.climb && !G?.level?.native && G?.nav
      && !wallClimbSuppressed(a, goal, engine, rowForClimb, G.match?.rankedWorld, frame);
    const climbIdx = !routed && navFlags.routes && climbAllowed ? getWallClimbIndex(G.nav, G.level, G.physics, PLAYER) : null;
    const wRange = !routed && navFlags.routes ? finite(typeof brain._range === 'function' ? brain._range() : a.weapon?.range, 10) : 10;
    const routeOpts = !routed && navFlags.routes ? {
      action,
      maxUp,
      // Forward the resolved team tactics (role/focusMode) so route urgency
      // and role scoring in nav-routes see them; null keeps count-based fallback.
      teamPlan: teamPlan || null,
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
        const selected = navFlags.routes ? selectRankedRoute(brain, cand.node, goal, engine, frame, G, routeOpts) : false;
        if (selected) routeSelected = true;
        const ok = selected || brain._pathTo(cand.node, maxUp);
        if (ok) {
          brain._rankedApproachNode = cand.nodeId;
          routed = true;
          break;
        }
      }
    }
    // Rainmaker barrier/carry keeps plain shortest-path steering: these
    // are live rule objectives, and scored alt-routes delay the barrier
    // break and the checkpoint push (team-tactics breakPos x nav-routes
    // scoring interaction).
    if (!routed && navFlags.routes && !(engine.mode === 'rainmaker' && (action === 'barrier' || action === 'carry'))) {
      routed = selectRankedRoute(brain, target, goal, engine, frame, G, routeOpts);
      if (routed) routeSelected = true;
    }
    // ext7b (Devin 4867674806): an Ink Vac drop at a water edge records the
    // rejected segment on the brain (bot-special-ranged). Replanning the
    // same fixed goal deterministically returns that segment's node as the
    // first hop, looping stop -> drop -> replan forever; exclude that
    // segment for its TTL (entering the rejected node, near the drop point,
    // for a record without `from`) so the detour is chosen and kept. No detour -> treat as plan failure below (stand
    // still, retry on the normal interval).
    // (nocover port: grafted onto the routes/climb planning above instead
    // of the pre-routes `foundTowerApproach || _pathTo` shape.)
    let badNode = -1;
    let badFrom = -1;
    const blockedSeg = brain._nvBlocked;
    if (blockedSeg && Number.isInteger(blockedSeg.to)) {
      const nearX = a.pos.x - blockedSeg.x, nearZ = a.pos.z - blockedSeg.z;
      const hasFrom = Number.isInteger(blockedSeg.from) && blockedSeg.from >= 0;
      // A directed segment stays rejected for its whole TTL: the bot walking
      // the detour is re-planned every repath interval, still from the
      // segment's start node, and without the exclusion it turned back to the
      // wet hop as soon as it was 1 m from the drop point. Only routes that
      // take that directed segment are re-planned (see crossesBad below).
      // A record without `from` keeps the drop-point radius.
      if (blockedSeg.ttl > 0 && (hasFrom || nearX * nearX + nearZ * nearZ <= 1)) {
        badNode = blockedSeg.to;
        badFrom = hasFrom ? blockedSeg.from : -1;
      }
      else brain._nvBlocked = null;
    }
    let detourApplied = false;
    let planned = routed || brain._pathTo(target, maxUp);
    // A record with `from` rejects that directed segment wherever the new
    // route takes it: replanned from the next detour node, the shortest route
    // can run back through the start node and over the wet hop further along.
    let crossesBad = false;
    if (planned && !foundTowerApproach && badNode >= 0 && Array.isArray(brain.path)) {
      if (badFrom < 0) crossesBad = brain.path[1] === badNode;
      else {
        for (let i = 0; i + 1 < brain.path.length; i++) {
          if (brain.path[i] === badFrom && brain.path[i + 1] === badNode) { crossesBad = true; break; }
        }
      }
    }
    if (crossesBad) {
      const detour = rankedDetourPath(G, a, target, maxUp, badNode, badFrom);
      if (detour) {
        // Same post-path state _pathTo installs on success (bots.js);
        // repath is overwritten by the success branch below.
        brain.path = detour.path;
        brain.pi = Math.min(1, detour.path.length - 1);
        brain.goal = detour.goal;
        brain.bestD = Infinity;
        brain.noProg = 0;
        detourApplied = true;
      } else {
        planned = false;
        brain.path = null;
      }
    }
    if (planned) {
      // ext10 (4871355079): commit shortest-route metadata with a
      // non-selected install; keep the flag selectRankedRoute set when it
      // actually installed the alternate route.
      if (!routeSelected || detourApplied) {
        // Clear route ownership before resetting climb state, so the new plain
        // path cannot be mistaken for the old, untraversed climb path.
        resetRankedRouteState(brain);
        resetRankedWallClimbState(brain, true);
      }
      // ext10 (4871355086): same goal + same active waypoint -> keep stall
      // progress so native waypoint-skip/stuck thresholds stay reachable.
      if (!detourApplied && prevGoalKey === key && prevWp !== undefined
        && Array.isArray(brain.path) && brain.path[brain.pi] === prevWp) {
        brain.noProg = prevNoProg;
        brain.bestD = prevBestD;
      }
      brain._rankedPathRef = brain.path;
      brain._rankedGoalKey = key;
      brain._rankedGoalAction = action;
      brain._rankedGoalPos = { ...target };
      brain.repath = action === 'ride' ? 0.45 : (brain._rankedAltRoute && engine.mode !== 'clams' ? 1.2 : 0.7);
      brain._rankedPathRetry = towerRideEarly ? 0.35 : 0.30;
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
  if (!move || typeof move.set !== 'function') return false;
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
  // The tactical escape and the failed stand-off search both use defend.
  // The shield is a threat marker, not a request to fire back at it.
  const evacuating = engine.mode === 'rainmaker' && action === 'defend'
    && (goal._tacticalEvacuate === true || goal.action === 'barrier');
  it.fire = !evacuating && (action === 'paint' || action === 'defend' || action === 'barrier' || action === 'carry' || clamCollectFire)
    && (finite(a.ink, 0) > 2 || (action === 'barrier' && botHasLoadedPencilRounds(a)));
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
    // Slow alone is not stalled: turning or starting also drops below 1.2 m/s
    // and the native stepUp then walks the lip. Hop only after progress stops.
    const stalled = ledgeStalled(brain, node, a.pos, dt);
    if (node && a.grounded && specialAllowsMain(a) && brain.jumpCd <= 0
      && Math.hypot(a.vel.x, a.vel.z) < 1.2 && stalled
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

  // Rainmaker fire charges while held and fires only on release. Cycle the
  // dedicated shot at full charge; a permanently held input never launches.
  const state = engine.rule?.state;
  const rainmakerCarrier = engine.mode === 'rainmaker' && state?.carrier === actorId(a);
  if (rainmakerCarrier) {
    const targetHidden = botCoverIsTargetHidden(brain);
    const trackedEnemy = typeof brain._trackedTarget === 'function' ? brain._trackedTarget() : (targetHidden ? null : brain.target);
    const tracking = !!trackedEnemy && (targetHidden || !!trackedEnemy.alive) && brain.target?.team !== a.team && brain.seeTimer > 0;
    const visible = tracking && !targetHidden && (!brain._perception || brain._perception.visible);
    // Fire wins simultaneous presses. Swim the open lane instead of starting
    // a shot, but never cancel a real windup, held charge or release by diving.
    const seconds = finite(state.charge?.seconds);
    const moveHasDir = move.lengthSq() > 0.01;
    const travelYaw = moveHasDir ? Math.atan2(move.x, move.z) : wantYaw;
    it.squid = it.squid && !visible && !state.charge?.firing && seconds === 0
      && !a.ground?.grate && (a.grounded !== false || a.form === 'squid')
      && ownInkJustAhead(brain, a, G, travelYaw) === 'own';
    if (!state.charge?.firing && seconds === 0) {
      let longClearLane = horizontal >= 12;
      if (longClearLane && typeof frame?.blocked === 'function') {
        const sx = a.pos.x, sy = a.pos.y + 1.1, sz = a.pos.z;
        const fx = sx + Math.sin(travelYaw) * 12;
        const fz = sz + Math.cos(travelYaw) * 12;
        try { longClearLane = frame.blocked([sx, sy, sz], [fx, sy, fz]) !== true; }
        catch { longClearLane = true; }
      }
      brain._rmFullCharge = Boolean(visible || longClearLane);
    } else if (visible || tracking) {
      brain._rmFullCharge = true;
    }
    const releaseSeconds = brain._rmFullCharge ? 1 : (20 / 60);
    const curYaw = Number.isFinite(a.aimYaw) ? a.aimYaw : (Number.isFinite(a.yaw) ? a.yaw : travelYaw);
    const yawErr = Math.abs(Math.atan2(Math.sin(travelYaw - curYaw), Math.cos(travelYaw - curYaw)));
    const waitTurnForPaint = !tracking && moveHasDir && !brain._rmFullCharge
      && seconds >= releaseSeconds - 1e-9 && seconds < 1 - 1e-9 && yawErr > 0.22;
    it.fire = !it.squid && (seconds < releaseSeconds - 1e-9 || waitTurnForPaint) && finite(a.ink, 0) > 2;
    if (tracking) {
      const enemy = trackedEnemy;
      const lead = 0.08;
      const y = enemy.pos.y + (enemy.smoothY || 0) + (enemy.form === 'squid' ? 0.3 : 0.85);
      const ex = enemy.pos.x + (enemy.vel?.x || 0) * lead;
      const ez = enemy.pos.z + (enemy.vel?.z || 0) * lead;
      aim = { x: ex, y, z: ez };
    }
    if (!tracking && moveHasDir) {
      wantYaw = travelYaw;
      wantPitch = -0.10;
      aimDist = Math.max(6, Math.min(12, horizontal));
    } else if (aim) {
      const ax = aim.x - a.pos.x, ay = aim.y - a.pos.y - 1.1, az = aim.z - a.pos.z;
      const flat = Math.hypot(ax, az);
      aimDist = Math.max(1, Math.hypot(flat, ay));
      wantYaw = Math.atan2(ax, az);
      wantPitch = Math.atan2(ay, flat);
    }
  } else {
    brain._rmFullCharge = false;
  }

  // Track A Single-Authority Ranked Firing & Painting (Layer 0 / Layer 1 / Layer 2):
  // - Layer 0 (rainmakerCarrier / throw / !specialAllowsMain): untouched.
  // - Layer 1 (barrier / alreadyRiding / aimed defend / own-ink carry): keep aim & movement,
  //   apply weapon-safe firing cadence (prevents charge & non-spy brella lockups).
  // - Layer 2 (zones paint / clamCollectFire / off-ink carry / unaimed defend): delegate to
  //   bot-turf-paint.mjs (9-arg unified contract) so all 11 weapon families paint properly.
  let rankedTransitHandled = false;
  // Only the selected transit or objective paint input may establish a new plan.
  let stringerPaintOwnsInput = false;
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
      action, horizontal, dy, wantYaw, wantPitch, alreadyRiding, rainmakerCarrier, clamThrow, evacuating,
      towerHalfSize: halfSizeForTransit, barrierLosClear: barrierClear, weaponRange: wRangeTransit,
      swimTopSpeed: rankedSwimTopSpeed(a, PLAYER),
      savedStringerPaint, restoreStringerPaint: restoreRankedStringerPaint,
    });
    if (transit?.handled) {
      rankedTransitHandled = true;
      stringerPaintOwnsInput = transit.stringerPaintOwnsInput === true;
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
    // A look-out point is not a target. Do not start a speculative shot
    // cycle while defending an empty lane. Keep actual foot paint, active
    // charge/stream cycles and the uncaptured zone's paint owner intact.
    const watchingDefense = action === 'defend' && isLayer1 && !brain.target
      && (engine.mode !== 'zones' || engine.rule?.state?.controllingTeam === a.team)
      && a.groundTeam !== 2 && !nativeFootPaint
      && !a.weaponRunner?.charging && !a.weaponRunner?.streaming;
    const pendingFamily = a.weapon?.catalogRecord?.family;
    const paidWindup = (pendingFamily === 'splatana' || pendingFamily === 'stringer') &&
      !!a.weaponRunner?.catalogState?.pending && !it.special && !it.sub;
    // Read the admitted plan, not the speculative native pass's new latch.
    const savedShortPaint = savedStringerPaint && savedStringerPaint.life === a.netLife &&
      (savedStringerPaint.paintLife == null || savedStringerPaint.paintLife === a.netLife) &&
      savedStringerPaint[1] === true;
    const finishPaidPaintDraw = isLayer2 && !evacuating && !nativeFootPaint &&
      inkFrac <= botMinSafeInkFrac(a.weapon) && botCanFinishRankedDraw(a, savedShortPaint);
    if (paidWindup && !isLayer2) {
      it.fire = false;
      it.squid = false;
      brain._rankedSafePrevFire = false;
    } else if (watchingDefense) {
      // Idle watch must not spend loaded R-PEN ammunition. Preserve the
      // held trigger; a real target or required paint owns its release.
      const loadedPencil = botHasLoadedPencilRounds(a);
      it.fire = loadedPencil && Boolean(a.weaponRunner.catalogState.pressed ?? a._prevIntent?.fire);
      brain._rankedSafePrevFire = it.fire;
      const busyRelease = Boolean(
        a.weaponRunner?.catalogState?.pending
        || a.weaponRunner?.catalogState?.melee
        || (a.weaponRunner?.s3ReleaseHold || 0) > 0
      );
      if (loadedPencil || busyRelease) {
        it.squid = false;
      } else if (!alreadyRiding && !it.fire && !it.sub && !it.special && !brain._bombAim
        && a.groundTeam === 1 && a.grounded !== false
        && !a.ground?.grate && !a.climbing && !a.specialActive
        && !a.weaponRunner?.aimingSub && !(brain._accidentalClimbCd > 0)) {
        it.squid = true;
      }
    } else if (isLayer1 || !isLayer2) {
      if (it.fire) {
        botSafeRankedFire(brain, a, dt, inkFrac, move, action === 'barrier' ? aimDist : Infinity);
      } else {
        brain._rankedSafePrevFire = false;
      }
    } else if (isLayer2 && !paidWindup && !finishPaidPaintDraw && inkFrac <= botMinSafeInkFrac(a.weapon)) {
      // Loaded R-PEN rounds still fire at low ink (review 4901422764).
      if (botHasLoadedPencilRounds(a)) {
        botSafeRankedFire(brain, a, dt, inkFrac);
      } else {
        it.fire = false;
        brain._rankedSafePrevFire = false;
      }
    } else if (isLayer2) {
      const rawFam = botRawWeaponFamily(a.weapon, a.weapon?.behaviorKind || a.weapon?.kind || 'shooter');
      const paintProfile = botWeaponPaintProfile(a.weapon, rawFam);
      if (rawFam === 'stringer' && !nativeFootPaint && !it.special && !it.sub && !a.weaponRunner?.aimingSub) {
        restoreRankedStringerPaint(brain, a, savedStringerPaint);
      }
      // Advance sweep phase in Ranked Layer 2 so aim never freezes on a single ray (RK-2)
      brain.sweep = (brain.sweep || 0) + dt * (rawFam === 'charger' ? 1.4 : 2.3);
      // RK-1: Prevent steep downward floor-look (-1.10 rad) when standing near zone goal.pos
      if (action === 'paint' && Number.isFinite(paintProfile?.pitch)) {
        wantPitch = paintProfile.pitch;
      }
      let baseYaw = action === 'paint' && aim ? wantYaw : (horizontal > 0.25 ? Math.atan2(dx, dz) : a.yaw);
      // RK-2 + Roller ACTIVITY_STALL fix: when near zone center, scan 4 zone quadrants (0.25s cache, zero-alloc),
      // steer & orient toward the most unpainted quadrant so bots paint the full zone and keep wantMove active.
      const zb = (engine.mode === 'zones' && action === 'paint' && G?.paint && typeof G.paint.regionStats === 'function' && a.pos)
        ? resolveZoneScanBounds(goal, engine, objective, _rankedZoneBoundsScratch)
        : null;
      const zoneScanRange = zb?.hasZone ? Math.max(7.5, Math.hypot(zb.halfX, zb.halfZ) + 2.0) : 7.5;
      if (zb && horizontal < zoneScanRange) {
        const nowT = Number.isFinite(brain.t) ? brain.t : 0;
        const lastScan = Number.isFinite(brain._rankedZoneScanT) ? brain._rankedZoneScanT : -9;
        if (nowT - lastScan >= 0.25 || nowT < lastScan || !Number.isFinite(brain._rankedZoneTargetYaw)) {
          brain._rankedZoneScanT = nowT;
          let bestNeed = -1, bestQx = zb.cx, bestQz = zb.cz;
          // Pass 1: inner zone core; Pass 2 (only if core is painted): outer zone edges clamped inside actual zone bounds
          for (let ring = 0; ring < 2; ring++) {
            const offX = zb.hasZone
              ? (ring === 0 ? Math.min(3.2, Math.max(0.6, zb.halfX * 0.55)) : Math.min(9.5, Math.max(0.8, zb.halfX - 0.5)))
              : (ring === 0 ? 3.2 : 6.2);
            const offZ = zb.hasZone
              ? (ring === 0 ? Math.min(3.2, Math.max(0.6, zb.halfZ * 0.55)) : Math.min(9.5, Math.max(0.8, zb.halfZ - 0.5)))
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
      let mechAim = null;
      // Keep the admitted paint plan, including Tri-Stringer short taps.
      // An inherited draw without a paint plan keeps generic long cadence.
      const stringerActor = a.weapon?.sourceMainActor || a.weapon?.catalogRecord?.sourceActor || a.weapon?.catalogRecord?.sourceMainActor;
      const shortStringerDraw = rawFam === 'stringer' && (
        brain._stringerPaintShort === true || stringerActor === 'WeaponStringerShort' || a.weapon?.id === 's3-stringer-short' ||
        (stringerActor === 'WeaponStringerExplosion' || a.weapon?.id === 's3-stringer-explosion') && brain._stringerFullCommit === false);
      if (finishPaidPaintDraw && !shortStringerDraw) {
        // Preserve the objective's stabilized aim; only the active paid draw
        // borrows the Layer 1 release policy, never a new low-ink shot.
        botSafeRankedFire(brain, a, dt, inkFrac, move);
        it.squid = false;
        brain._turfHoldKid = true;
      } else {
        mechAim = botApplyTurfPaintMechanics(brain, G, a, dt, move, wantMove, baseYaw, inkFrac, _rankedPaintOpts);
        stringerPaintOwnsInput = rawFam === 'stringer' && !nativeFootPaint && !it.special && !it.sub && !a.weaponRunner?.aimingSub;
        if (finishPaidPaintDraw && shortStringerDraw && a.weaponRunner?.charging &&
            !it.sub && !it.special && !a.weaponRunner.aimingSub) {
          // A release request is not an acknowledgement from the runner.
          // Keep the short plan through any remaining minimum-frame windup.
          if (stringerActor === 'WeaponStringerExplosion' || a.weapon?.id === 's3-stringer-explosion') brain._stringerFullCommit = false;
          it.squid = false;
          brain._turfHoldKid = true;
        }
      }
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
    it.fire = nativeFootFire;
    it.squid = false;
    wantPitch = -0.42;
    if (move.lengthSq() > 0.01) wantYaw = Math.atan2(move.x, move.z);
  }

  const prevMode = brain.mode;
  brain.mode = 'ranked';
  brain._bombAim = false;
  brain._releaseBomb = false;
  if (!alreadyRiding && !rainmakerCarrier && action !== 'barrier' && action !== 'throw' && (brain.noProg || 0) > 0.25) {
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
  // A contested deck is public (the Tower HUD shows it); the other rider's
  // position is not. When nobody is in sight, they can only be behind the
  // pole, so circle towards its far side until the duel path sees them.
  // steerRanked only runs on ticks the duel path declined, so no separate
  // sight test here: a remembered rider (seeTimer <= 1) or a visible enemy
  // beyond duel range must not hold the rider still either.
  // Without this both riders can hold opposite sides forever and the Tower
  // never moves again.
  let contestSearch = false;
  if (navFlags.reachability && alreadyRiding && towerContestSearchMove(a, engine, G?.physics, _navBoardScratch)) {
    move.set(_navBoardScratch.x, 0, _navBoardScratch.z);
    brain._needJump = false;
    it.jump = false;
    contestSearch = true;
  }
  if (alreadyRiding && !contestSearch) holdGroundedTowerRider(brain, a);
  const dualiesFiringWait = isDualiesWeapon(a) && finite(a.weaponRunner?.firingT) > 0;
  const deferDualiesNeedJump = dualiesFiringWait && Boolean(brain._needJump);
  // Recovery in _tail may skip a waypoint or abandon the route. A deferred
  // input must not become a fresh request on that replacement edge.
  const jumpPath = deferDualiesNeedJump ? brain.path : null, jumpPi = brain.pi;
  const jumpFrom = jumpPath?.[jumpPi - 1], jumpTo = jumpPath?.[jumpPi];
  if (deferDualiesNeedJump) {
    brain._needJump = false;
    it.fire = false;
  }
  // Preserve Layer 2's paint aim and movement throughout an admitted swing,
  // but never let the aim controller start a second shot or dive into ink.
  const pendingPaintFamily = a.weapon?.catalogRecord?.family;
  if ((pendingPaintFamily === 'splatana' || pendingPaintFamily === 'stringer') &&
      a.weaponRunner?.catalogState?.pending && !it.special && !it.sub && !throwReady && !waterBraked) {
    it.fire = false;
    it.squid = false;
    brain._rankedSafePrevFire = false;
  }
  // Objective steering above rewrites sub/squid/jump; keep this update's
  // cover-bomb cancel so the held bomb is not thrown or dropped through a grate.
  botCoverReapplySubCancel(brain, it);
  brain._tail(dt, move, wantYaw, wantPitch, aimDist, move.lengthSq() > 0.01);
  if (deferDualiesNeedJump) {
    if (brain.path === jumpPath && brain.pi === jumpPi &&
        jumpPath?.[jumpPi - 1] === jumpFrom && jumpPath?.[jumpPi] === jumpTo) brain._needJump = true;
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
  if (alreadyRiding && !contestSearch) holdGroundedTowerRider(brain, a);
  const committedFamily = a.weapon?.catalogRecord?.family;
  if ((committedFamily === 'splatana' || committedFamily === 'stringer') &&
      a.weaponRunner?.catalogState?.pending && !it.special && !it.sub && !throwReady && !waterBraked) {
    it.fire = false;
    it.squid = false;
  }
  if (engine.mode === 'clams' && (action === 'collect' || action === 'carry') && !waterBraked
      && receivingClam(brain, teamPlan, engine, frame, G, prevMode)) {
    it.move.set(0, 0, 0);
    brain.mvMag = 0;
    brain.noProg = 0;
  }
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
  // The native pass may have proposed a short paint draw which the final
  // ranked input did not adopt. Never attach that plan to a new aimed shot.
  // An already charging draw keeps the plan from its actual admission.
  if (savedStringerPaint) {
    const activeDraw = a.weaponRunner?.charging || a.weaponRunner?.catalogState?.pending;
    const validLife = savedStringerPaint.life === a.netLife &&
      (savedStringerPaint.paintLife == null || savedStringerPaint.paintLife === a.netLife);
    if (!stringerPaintOwnsInput) {
      brain._stringerPaintShort = activeDraw && validLife ? savedStringerPaint[1] : null;
      brain._stringerFullCommit = activeDraw && validLife ? savedStringerPaint[0] : null;
    } else if (!activeDraw && (!it.fire || it.squid || it.sub || it.special || it.throw || a.weaponRunner?.aimingSub)) {
      brain._stringerPaintShort = null;
      brain._stringerFullCommit = null;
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

// A stationary teammate selected for a pass would immediately accelerate
// away on its own collect order. Coordinate only actual bot-to-bot passes,
// without loosening either the velocity check or the native aim gate.
function receivingClam(brain, teamPlan, engine, frame, G, prevMode) {
  const a = brain.a, state = engine.rule?.state, now = engine.elapsed;
  if (!Number.isFinite(now) || a.bot !== brain || a.isLocal || a.remote || !a.grounded
    || a.groundTeam !== 1 || a.climbing || a.specialActive || a.intent.special || a.intent.jump
    || brain.target || brain._perception?.hasTarget || a.lastDamage < 1) return false;
  const speed = Math.hypot(a.vel?.x, a.vel?.z);
  if (!Number.isFinite(speed) || (speed > 0.6 && !teamPlan?.incoming?.brakeOnly)) return false;
  const id = actorId(a), inv = state?.inventories?.[id];
  if (inv?.power || !(inv?.small === 6 || inv?.small === 7)
    || state.baskets?.some(b => b?.barrierOpen || b?.pendingBreak)) return false;
  const catchPlan = brain._rankedReceive;
  if (speed <= 0.6 && catchPlan && now >= catchPlan.start && now - catchPlan.start < 1.5) {
    // A thrown clam remains in flight beyond the team plan's 0.30s lifetime.
    if (state.clams?.some(c => c?.kind === 'small' && !c.grounded && !c.bounces && c.pos && c.velocity
        && c.ownerTeam === a.team && c.thrower === catchPlan.from && c.age <= Math.min(0.95, now - catchPlan.start + 1e-6)
        && (a.pos.x - c.pos[0]) * c.velocity[0] + (a.pos.z - c.pos[2]) * c.velocity[2] > 0)) return true;
    if (now - catchPlan.start >= 0.45) return false;
  }
  const pass = teamPlan?.incoming;
  if (!pass || typeof frame?.blocked !== 'function') return false;
  const donor = G.actors.find(other => other?.team === a.team && actorId(other) === pass.from);
  if (!donor?.alive || donor.remote || donor.bot?.a !== donor || donor.specialActive || donor.superJumpState
    || donor.bot.target || donor.bot.mode === 'refill' || donor.bot.mode === 'retreat'
    || (donor.bot._rankedThrowCd > 0 && !donor.intent?.throw)) return false;
  if (pass.brakeOnly) {
    // Withhold ordinary movement input, never override velocity or send a
    // throw request. Stop waiting if the donor cannot make the pass.
    const source = state.inventories[pass.from];
    if (inv.small !== 7 || !source || source.power || !(source.small >= 1 && source.small <= 3)
        || donor.isLocal || !(a.lastDamage >= 1 && donor.lastDamage >= 1)
        || donor.bot._perception?.hasTarget || !donor.grounded || donor.climbing
        || a.intent.fire || a.intent.sub || prevMode === 'refill' || prevMode === 'retreat'
        || (catchPlan && now >= catchPlan.start && now - catchPlan.start < 1.5)) return false;
    const d = horizontalDistance(donor.pos, a.pos);
    if (!(d >= 3 && d <= 10)) return false;
    const previous = brain._rankedBrakeOffer;
    if (previous && now >= previous.start && now - previous.start < 1.5
        && (previous.from !== pass.from || now - previous.start >= 0.35)) return false;
    const pos = [a.pos.x, a.pos.y, a.pos.z];
    try {
      if (frame.blocked([donor.pos.x, donor.pos.y + 1.15, donor.pos.z],
          [a.pos.x, a.pos.y + 0.9, a.pos.z]) !== false) return false;
    } catch { return false; }
    if (!clamThrowAim(donor, { pos, pass: true }, engine, frame)?.reachable) return false;
    if (!previous || now < previous.start || now - previous.start >= 1.5) {
      brain._rankedBrakeOffer = { from: pass.from, start: now };
    }
    return true;
  }
  const goal = revalidateClamPassGoal(donor, pass.goal, null, engine, G);
  if (!goal?.pass || !clamThrowAim(donor, goal, engine, frame)?.reachable) return false;
  if (!catchPlan || now < catchPlan.start || now - catchPlan.start >= 1.5) {
    brain._rankedReceive = { from: pass.from, start: now };
  }
  return brain._rankedReceive.from === pass.from;
}

function horizontalDistance(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function retreatHpThreshold(actor) {
  const wr = actor?.weaponRunner;
  if ((wr?.catalogState?.rounds || 0) > 0) return 0.50;
  const fam = actor?.weapon?.catalogRecord?.family || actor?.weapon?.kind;
  if ((fam === 'splatling' || fam === 'spinner') && wr?.charging && (wr?.charge || 0) >= 0.45) return 0.45;
  return 0.34;
}

// Every steering layer (routes, duels, paint) treated the active Rainmaker
// shield as open floor: paths through the center ran into it, and a duel move
// kept pressing into it while the contact pushed the bot back and dealt
// 10 damage every 3 frames until it was splatted. Drop the inward part of the
// final move inside a margin around the shield and step out when touching.
const SHIELD_BODY_RADIUS = 0.38, SHIELD_AVOID_MARGIN = 0.7, SHIELD_BODY_HEIGHT = 1.45;
export function avoidRainmakerShield(actor, state) {
  const move = actor?.intent?.move;
  if (!actor?.alive || actor.remote || !move || !actor.pos) return false;
  const s = rainmakerShieldSphere(state);
  if (!s) return false;
  if (actor.pos.y > s.y + s.radius || actor.pos.y + SHIELD_BODY_HEIGHT < s.y - s.radius) return false;
  const dx = actor.pos.x - s.x, dz = actor.pos.z - s.z, d = Math.hypot(dx, dz);
  const touch = s.radius + SHIELD_BODY_RADIUS;
  if (d >= touch + SHIELD_AVOID_MARGIN) return false;
  const nx = d > 1e-6 ? dx / d : Math.sin(actor.yaw || 0), nz = d > 1e-6 ? dz / d : Math.cos(actor.yaw || 0);
  const len = Math.hypot(move.x || 0, move.z || 0);
  const inward = (move.x || 0) * nx + (move.z || 0) * nz;
  let x = move.x || 0, z = move.z || 0;
  if (inward < 0) { x -= nx * inward; z -= nz * inward; }
  if (d < touch + 0.25) { x += nx * 0.6; z += nz * 0.6; }
  const out = Math.hypot(x, z), cap = Math.max(len, 0.6);
  if (out > cap && out > 1e-6) { x *= cap / out; z *= cap / out; }
  move.set(x, move.y || 0, z);
  return true;
}

export function installRankedBots(api = {}) {
  const { G, BotBrain } = api;
  const proto = BotBrain?.prototype;
  if (!proto || proto._rankedBotWrapped) return () => {};
  Object.defineProperty(proto, '_rankedBotWrapped', { value: true, configurable: true });
  const update = proto.update;
  const rankedUpdate = function (dt) {
    const match = G?.match, engine = match?.ranked, actor = this.a;
    if (!engine || !RANKED_MODES.has(engine.mode) || !actor?.alive || actor.superJumpState || actor.s3?.squidSpawn
      || (typeof match.playing === 'function' && !match.playing())) {
      if(this._nativeTowerBoarding)this._nativeTowerBoarding=null;
      this._rankedBarrierCenter = null;
      this._rankedBarrierApproach = null;
      this._rankedBarrierApproachSearch = null;
      this._rankedBarrierRetreat = null;
      this._rankedBarrierRetreatSearch = null;
      this._rankedBarrierFailTtl = 0;
      this._rankedBarrierFailStart = -1;
      this._rankedGoalKey = null;
      this._rankedThrowCd = 0;
      this._rankedReceive = null;
      this._rankedBrakeOffer = null;
      this._rankedRetreatBlockT = 0;
      this._rankedRetreatHpThreshold = 0;
      this._rankedAction = null;
      this._rankedCarrier = false;
      this._rmFullCharge = false;
      this._rankedObjectiveCarry = false;
      this._rankedBlockNativeRetreat = false;
      this._duelMuzzleGraceT = 0;
      this._rankedDuelDwellT = 0;
      this._rankedNoGoalGraceT = 0;
      this._rankedDuelTargetRef = null;
      this._rankedRole = undefined;
      this._rankedFocusMode = undefined;
      this._rankedRoleSwitchReason = undefined;
      // Death, super jump or a paused match: do not carry stall time across.
      ledgeStalled(this, null);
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
      }
      if (!actor?.alive || actor.superJumpState || actor.s3?.squidSpawn) botCoverResetSteerState(this);
      const result = update.call(this, dt);
      // Turf and other non-ranked matches never reached the ranked water-edge
      // brake: a swimming bot (~11 m/s) that turns a path corner beside the
      // sea slid off the deck (halyard). Same guard as the ranked tails.
      // A native traversal controller (approach, jump-attach, drop, climb,
      // surge) owns this frame's inputs, and a path jump edge owns its launch
      // and flight over a gap: leave both to them, as the ranked tails do.
      const pathEdge = Array.isArray(this.path) && this.pi > 0 && this.pi < this.path.length && typeof G?.nav?.edgeType === 'function'
        ? G.nav.edgeType(this.path[this.pi - 1], this.path[this.pi]) : null;
      if (actor?.alive && !actor.superJumpState && !actor.s3?.squidSpawn && actor.intent?.move && G?.level
        && !this._nativeTraversalHandled && !(pathEdge === 'jump' && !actor.grounded)
        && !(typeof match?.playing === 'function' && !match.playing())) {
        guardWaterEdgeVelocity(actor, actor.intent.move, G.level, finite(api.PLAYER?.fallDeathY, -1.5),
          { brain: this, nowT: Number.isFinite(this.t) ? this.t : finite(G?.time, 0), allowJump: Boolean(actor.intent.jump) });
      }
      return result;
    }
    // Expire rejected Ink Vac edges once per ranked tick, including native-tail replay.
    if (this._nvBlocked) {
      this._nvBlocked.ttl = finite(this._nvBlocked.ttl, 0) - dt;
      if (!(this._nvBlocked.ttl > 0)) this._nvBlocked = null;
    }
    if(engine.mode!=='tower'&&this._nativeTowerBoarding)this._nativeTowerBoarding=null;

    this._nativeTraversalHandled = false;
    if(this._nativeTowerBoarding){
      const boardingFrame=engine.frame||{actors:[],inputs:{}};
      const nativeGoal=engine.rule?.botGoal?.(frameActor(actor,boardingFrame),boardingFrame);
      const boardingGoal=resolveRankedTeamGoal(this,nativeGoal,engine,boardingFrame,G)?.goal || nativeGoal;
      if(!specialAllowsMain(actor) || boardingGoal?.action!=='ride')this._nativeTowerBoarding=null;
      else if(api.nativeTower?.update?.(this,G,engine,dt)){this._rankedDuelDwellT=0;return;}
    }
    const savedLastStepX = this._lastStepX;
    const savedLastStepZ = this._lastStepZ;
    const savedPrevTrackNode = this._prevTrackNode;
    const savedBestD = this.bestD;
    const savedDropPath = this.path;
    const savedDropPi = this.pi;
    const savedProgressWp = Array.isArray(this.path) ? this.path[this.pi] : undefined;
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
    const savedDodgeCd = this.dodgeCd;
    const savedWallHoldT = this._wallHoldT;
    const savedTerrainStrafeFlipCd = this._terrainStrafeFlipCd;
    const savedTerrainFlipDecayTick = this._terrainFlipDecayTick;

    const carrier = engine.mode === 'rainmaker' && engine.rule?.state?.carrier === actorId(actor);
    this._rankedCarrier = carrier;
    const preFrameNow = engine.frame || { actors: [], inputs: {} };
    const preRowNow = frameActor(actor, preFrameNow);
    const preGoalNow = engine.rule?.botGoal?.(preRowNow, preFrameNow);
    const prevModeBeforeUpdate = this.mode;
    const prevRankedAction = this._rankedAction;
    this._rankedAction = preGoalNow?.action || null;
    this._rankedObjectiveCarry = carrier || preGoalNow?.action === 'carry' || preGoalNow?.action === 'ride' || preGoalNow?.action === 'barrier';
    const hpMaxPre = G?.PLAYER?.hp || 100;
    const preHpFrac = (Number.isFinite(actor.hp) ? actor.hp : hpMaxPre) / hpMaxPre;
    this._rankedRetreatBlockT = Math.max(0, (this._rankedRetreatBlockT || 0) - dt);
    const rawPreRetreatHp = retreatHpThreshold(actor);
    const preRetreatHp = this.mode === 'retreat'
      ? Math.max(rawPreRetreatHp, this._rankedRetreatHpThreshold || 0)
      : rawPreRetreatHp;
    if (this.mode !== 'retreat') this._rankedRetreatHpThreshold = 0;
    let blockNativeRetreat = false;
    const retreatGateHp = Math.max(preRetreatHp, 0.34);
    if (this.mode === 'retreat' || preHpFrac < retreatGateHp) {
      const preGoal = preGoalNow;
      const preObjLocked = Boolean(
        (preGoal && (preGoal.action === 'carry' || preGoal.action === 'ride'
          || preGoal.action === 'barrier' || (preGoal.action === 'paint' && preHpFrac >= 0.25)))
        || (prevRankedAction === 'carry' || prevRankedAction === 'ride'
          || prevRankedAction === 'barrier' || (prevRankedAction === 'paint' && preHpFrac >= 0.25))
      );
      const preRetreatExitHp = Math.min(0.72, Math.max(preRetreatHp + 0.26, 0.60));
      const preHasPath = Boolean(this.path && this.pi < this.path.length);
      // An active escape route cannot simultaneously own stationary cover.
      if (preHasPath && this._retreatHoldingCover) this._retreatHoldingCover = false;
      const preHoldingCover = !preHasPath && botCoverHoldingSafeRetreat(this, G, actor);
      const preCanRetreat = !carrier && !preObjLocked
        && (!Number.isFinite(actor.hp) || (preHpFrac < preRetreatExitHp && this.retreatT > 0 && (
          preHoldingCover || (preHasPath && (actor.lastDamage ?? 99) < 2.6)
        )));
      if (this.mode === 'retreat' && !preCanRetreat) {
        const preHealDone = Number.isFinite(actor.hp) && preHpFrac >= preRetreatExitHp;
        this.mode = this.target ? 'fight' : 'paint';
        this.retreatT = 0;
        this.path = null;
        this._retreatHoldingCover = false;
        this._rankedRetreatHpThreshold = 0;
        if (this._rankedRetreatBlockT <= 0) this._rankedRetreatBlockT = preHealDone ? 0.5 : 1.5;
      }
      blockNativeRetreat = preHpFrac < retreatGateHp
        && (carrier || preObjLocked || preHpFrac >= preRetreatHp || this._rankedRetreatBlockT > 0 || (actor.lastDamage ?? 99) >= 0.8);
    }
    this._rankedBlockNativeRetreat = blockNativeRetreat;
    const savedStringerPaint = saveRankedStringerPaint(this, actor);
    let nativeTail = null;
    const hadOwnTail = Object.prototype.hasOwnProperty.call(this, '_tail');
    const oldTail = this._tail;
    this._rankedTailReady = false;
    this._tail = this._rankedTailInterceptor || (this._rankedTailInterceptor = captureRankedTail.bind(this));
    // Native paint-goal selection owns RNG, route state and fallback behavior.
    // The existing scoped path memo shares duplicate endpoint searches safely.
    let result;
    try { result = update.call(this, dt); }
    finally {
      this._rankedBlockNativeRetreat = false;
      if (hadOwnTail) this._tail = oldTail; else delete this._tail;
    }
    if (this._rankedTailReady) nativeTail = this._rankedTailArguments;

    // A screened native wall/drop transition owns ordinary inputs until actual
    // touchdown. Objective steering resumes after that physical transition.
    if (G.level?.native && this._nativeTraversalHandled) { this._rankedDuelDwellT = 0; return result; }
    const _rkFlags = navTacticsFlags(G);
    const frame = engine.frame || { actors: [], inputs: {} };
    let rowForGoal;
    const baseGoal = (frame === engine.frame && preFrameNow === engine.frame)
      ? ((rowForGoal = preRowNow), preGoalNow)
      : engine.rule?.botGoal?.((rowForGoal = frameActor(actor, frame)), frame);
    const teamPlan = resolveRankedTeamGoal(this, baseGoal, engine, frame, G);
    let goal = teamPlan ? teamPlan.goal : baseGoal;
    // Team assignments can remain cached for 0.30 s. A teammate who was
    // stationary at planning time may already be running when we throw.
    // Revalidate the recipient and refresh the aim at use time, or resume the
    // rule's original goal instead of wasting a clam at a stale position.
    if (teamPlan && goal !== baseGoal && goal?.pass) {
      goal = revalidateClamPassGoal(actor, goal, baseGoal, engine, G);
    }
    if (!goal) {
      this._rankedDuelDwellT = 0;
      let noGoalHoldRanked = false;
      if (prevModeBeforeUpdate === 'ranked') {
        if (!this.target && this.mode === 'paint') {
          noGoalHoldRanked = true;
        } else if (this.target && this.mode === 'fight') {
          const ngEnemy = typeof this._trackedTarget === 'function' ? this._trackedTarget() : this.target;
          const ngHidden = botCoverIsTargetHidden(this) || Boolean(this._perception && !this._perception.visible);
          const ngPos = this._perception
            ? (this._perception.hasTarget ? this._perception.pos : null)
            : (ngHidden ? null : (ngEnemy?.pos || null));
          const ngDist = ngPos ? Math.hypot(ngPos.x - actor.pos.x, ngPos.z - actor.pos.z) : Infinity;
          if (ngHidden || ngDist > 12) noGoalHoldRanked = true;
        }
      }
      if (noGoalHoldRanked) {
        const ng = (this._rankedNoGoalGraceT || 0) + dt;
        this._rankedNoGoalGraceT = ng;
        if (ng <= 0.40) this.mode = 'ranked';
      } else {
        this._rankedNoGoalGraceT = 0;
      }
      if (nativeTail && typeof oldTail === 'function') {
        const wb = _rkFlags.reachability && G?.level && nativeTail[1]
          && guardWaterEdgeVelocity(actor, nativeTail[1], G.level, finite(api.PLAYER?.fallDeathY, -1.5), { brain: this, nowT: Number.isFinite(this.t) ? this.t : finite(G?.time, 0) });
        if (wb) this._needJump = false;
        oldTail.apply(this, nativeTail);
        if (wb) { actor.intent.move.set(nativeTail[1].x, 0, nativeTail[1].z); actor.intent.jump = false; }
      }
      return result;
    }
    this._rankedNoGoalGraceT = 0;
    // Ranked objective steering used to replace the native combat tail every
    // frame. That made nearby opponents invisible to the final action even
    // after BotBrain had acquired them, so every Rainmaker escort could keep
    // firing at the shield. Let the native combat controller own nearby,
    // genuinely visible duels and resume objective steering when they end.
    const enemy = typeof this._trackedTarget === 'function' ? this._trackedTarget() : this.target;
    const enemyHidden = botCoverIsTargetHidden(this) || Boolean(this._perception && !this._perception.visible);
    const enemyPos = this._perception
      ? (this._perception.hasTarget ? this._perception.pos : null)
      : (enemy?.pos || null);
    const enemyDist = enemyPos ? Math.hypot(enemyPos.x - actor.pos.x, enemyPos.z - actor.pos.z) : Infinity;
    const rankedEscort = engine.mode === 'rainmaker'
      && !carrier
      && (teamPlan
        ? (escortAction(goal?.action) || goal?.action === 'paint' || goal?.action === 'carry')
        : (escortAction(goal?.action)
          && (actor.slot % 2 === 1 || (!enemyHidden && enemyDist <= 8.5))));
    const towerCombat = engine.mode === 'tower' && (towerCombatAction(goal.action) || (teamPlan && goal.action === 'paint'));
    // A clam holder heading for the basket fights a visible enemy too, unless
    // the throw itself is already in reach.
    // ext10 (4869779096 + 4869992721): reachability is judged on the FINAL
    // goal (after team-tactics resolution/revalidation above) with the same
    // frame steering uses, never on a pre-resolution goal. A reachable
    // final-goal throw owns its tick ahead of both duel and refill replay.
    if (goal.action === 'throw') {
      this._rankedThrowCd = Math.max(0, finite(this._rankedThrowCd) - dt);
    } else this._rankedThrowCd = 0;
    const clamThrowReachable = engine.mode === 'clams' && goal?.action === 'throw'
      && clamThrowAim(actor, goal, engine, frame)?.reachable === true;
    const clamCombat = engine.mode === 'clams' && (clamCombatAction(goal.action)
      || (teamPlan && goal.action === 'paint')
      || goal.action === 'throw' && !clamThrowReachable);
    this._rankedAction = goal?.action || null;
    this._rankedObjectiveCarry = carrier || goal?.action === 'carry' || goal?.action === 'ride' || goal?.action === 'barrier';
    // Refill owns its swim/paint cycle until the native controller releases it.
    // Replacing it with an objective fire input strands an empty tank on land.
    // Exception: a reachable throw that is ready for release owns the tick.
    const clamThrowReady = clamThrowReachable && this._rankedThrowCd <= 0
      && !actor.specialActive && !actor.intent?.special;
    // A paid saber wind-up is no longer marked charging; it must retain its
    // kid form until the already-admitted projectile is emitted.
    const committedFamily = actor.weapon?.catalogRecord?.family;
    const committedWindup = (committedFamily === 'splatana' || committedFamily === 'stringer') &&
      !!actor.weaponRunner?.catalogState?.pending && !actor.intent?.special && !actor.intent?.sub;
    const refill = !carrier && this.mode === 'refill' && !clamThrowReady && !committedWindup;
    const hpMax = G?.PLAYER?.hp || 100;
    const hpFrac = (Number.isFinite(actor.hp) ? actor.hp : hpMax) / hpMax;
    const objectiveLocked = goal.action === 'carry' || goal.action === 'ride' || goal.action === 'barrier'
      || (goal.action === 'paint' && hpFrac >= 0.25);
    const rawRetreatHp = retreatHpThreshold(actor);
    const retreatHp = this.mode === 'retreat'
      ? Math.max(rawRetreatHp, this._rankedRetreatHpThreshold || 0, preRetreatHp)
      : rawRetreatHp;
    const retreatExitHp = Math.min(0.72, Math.max(retreatHp + 0.26, 0.60));
    const activeRetreatHp = prevModeBeforeUpdate === 'retreat' ? retreatExitHp : retreatHp;
    const hasRetreatPath = Boolean(this.path && this.pi < this.path.length);
    if (hasRetreatPath && this._retreatHoldingCover) this._retreatHoldingCover = false;
    const holdingSafeCover = !hasRetreatPath && botCoverHoldingSafeRetreat(this, G, actor);
    const retreating = !carrier && !objectiveLocked && !clamThrowReachable && this.mode === 'retreat'
      && (!Number.isFinite(actor.hp) || (hpFrac < activeRetreatHp && this.retreatT > 0 && (
        holdingSafeCover
        || (hasRetreatPath && (actor.lastDamage ?? 99) < (prevModeBeforeUpdate === 'retreat' ? 2.6 : 0.8))
      )));
    const retreatRejected = !retreating && this.mode === 'retreat';
    const wrRet = actor.weaponRunner;
    const famRet = actor.weapon?.catalogRecord?.family || actor.weapon?.kind;
    const keepCharging = Boolean(retreatRejected && wrRet?.charging && ((famRet === 'charger' && (wrRet.charge || 0) >= 0.45) || (wrRet.charge || 0) >= 0.85));
    if (retreating) {
      this._rankedRetreatHpThreshold = retreatHp;
    } else if (retreatRejected) {
      const healDone = prevModeBeforeUpdate === 'retreat' && Number.isFinite(actor.hp) && hpFrac >= activeRetreatHp;
      this.mode = keepCharging ? 'fight' : 'ranked';
      this.retreatT = 0;
      this._retreatHoldingCover = false;
      if (!keepCharging) {
        this.path = null;
        this.pi = 0;
      }
      this._rankedRetreatHpThreshold = 0;
      if (this._rankedRetreatBlockT <= 0) this._rankedRetreatBlockT = healDone ? 0.5 : 1.5;
    } else {
      if (prevModeBeforeUpdate === 'retreat' && Number.isFinite(actor.hp) && hpFrac >= retreatExitHp && this._rankedRetreatBlockT <= 0) {
        this._rankedRetreatBlockT = 0.5;
      }
      this._rankedRetreatHpThreshold = 0;
    }
    const zonesCombat = engine.mode === 'zones' && (goal.action === 'paint' || goal.action === 'defend');
    const baseDuelMaxDist = Number.isFinite(teamPlan?.duelMaxDist)
      ? teamPlan.duelMaxDist
      : (zonesCombat ? 12 : 16);
    const duelActionForParams = (goal?.action === 'paint' && (engine.mode === 'rainmaker' || engine.mode === 'clams')) ? 'carry' : goal?.action;
    const duelParams = botCoverRankedDuelParams(this, baseDuelMaxDist, duelActionForParams, actor, enemyDist, dt);
    const towerContested = towerCombat
      && Array.isArray(engine.rule?.state?.riders)
      && engine.rule.state.riders[0] > 0
      && engine.rule.state.riders[1] > 0
      && groundedTowerRider(actor, rowForGoal, engine, match.rankedWorld);
    if (this.target && this._rankedDuelTargetRef && this._rankedDuelTargetRef !== this.target) {
      this._rankedDuelDwellT = 0;
    }
    if (this.target) this._rankedDuelTargetRef = this.target;
    const allowDuelHysteresis = duelParams.duelMaxDist > 8
      && goal?.action !== 'carry' && goal?.action !== 'throw'
      && goal?.action !== 'barrier' && goal?.action !== 'collect'
      && !(goal?.action === 'paint' && (engine.mode === 'rainmaker' || engine.mode === 'clams'));
    const allowCompactExitHysteresis = !allowDuelHysteresis && duelParams.duelMaxDist > 0 && goal?.action !== 'throw';
    const prevDuelDwell = (allowDuelHysteresis || allowCompactExitHysteresis) ? Math.max(0, (this._rankedDuelDwellT || 0) - dt) : 0;
    const wasDueling = (allowDuelHysteresis || allowCompactExitHysteresis) && prevModeBeforeUpdate === 'fight' && prevDuelDwell > 0;
    const duelExitMaxDist = wasDueling
      ? (duelParams.duelMaxDist + (allowDuelHysteresis ? 2.0 : 1.75))
      : duelParams.duelMaxDist;
    const briefHiddenOk = wasDueling && (
      (allowDuelHysteresis && this.seeTimer > 0.70)
      || (allowCompactExitHysteresis && this.seeTimer > 0.80)
    );
    const ghostDuelBlocked = enemyHidden && !clamCombat && !towerContested && !briefHiddenOk;
    const retreatAllowsDuel = !retreatRejected || keepCharging;
    const duel = this.mode !== 'retreat' && retreatAllowsDuel && (rankedEscort || towerCombat || clamCombat || zonesCombat)
      && enemy?.pos && this.target?.team !== actor.team
      && ((!ghostDuelBlocked && this.seeTimer > 0 && enemyDist <= duelExitMaxDist)
        || (duelParams.holdDuelLock && enemyDist <= duelExitMaxDist));
    if (duel && (allowDuelHysteresis || allowCompactExitHysteresis) && !refill && !retreating) {
      if (!enemyHidden && this.seeTimer > 0 && enemyDist <= duelParams.duelMaxDist) {
        this._rankedDuelDwellT = allowDuelHysteresis ? 0.40 : 0.30;
      } else {
        this._rankedDuelDwellT = prevDuelDwell;
      }
    } else {
      this._rankedDuelDwellT = 0;
    }
    if ((refill || retreating || duel) && nativeTail
      && typeof oldTail === 'function') {
      const row = rowForGoal;
      const riding = towerCombat && groundedTowerRider(actor, row, engine, match.rankedWorld);
      clearRankedTransitLatches(this);
      decayAccidentalClimbCd(this, dt);
      resetRankedWallClimbState(this, true);
      let poleOrbiting = false;
      let poleCovering = false;
      let anchorEvading = false;
      let holdRefillOnTower = false;
      if (riding && refill) {
        const tState = engine.rule?.state;
        const ownRiders = finite(tState?.riders?.[actor.team], 0);
        const cpIdx = Math.trunc(finite(tState?.checkpointIndex?.[actor.team], 0));
        const atCheckpoint = ownRiders > 0 && !tState?.checkpointCleared?.[actor.team]?.[cpIdx]
          && finite(tState?.checkpointProgress?.[actor.team]?.[cpIdx], 0) > 0;
        const otTeam = tState?.overtimeTeam === 0 || tState?.overtimeTeam === 1
          ? tState.overtimeTeam : engine.overtimeTeam;
        const overtimeHold = Boolean(engine.overtime && otTeam === actor.team);
        holdRefillOnTower = actor.groundTeam === 1 || ownRiders <= 1 || atCheckpoint || overtimeHold;
        if (holdRefillOnTower) {
          nativeTail[1].set(0, 0, 0);
          nativeTail[5] = false;
          this.mvMag = 0;
          this.noProg = 0;
          this._needJump = false;
          actor.intent.jump = false;
          if (actor.groundTeam !== 1) {
            this.path = null;
            this.repath = Math.max(finite(this.repath, 0), 0.35);
          }
        }
      }
      if (riding && !refill) {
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
        const coverThreatPos = orbitEnemyVisible
          ? enemy?.pos
          : (this.hasLastSeen && this.seeTimer > 0 && Number.isFinite(actor.lastDamage) && actor.lastDamage < 0.9 ? this.lastSeenPos : null);
        const rawTowerHs = Number.isFinite(engine.stage?.tower?.halfSize) ? engine.stage.tower.halfSize : 1.4;
        if (_rkFlags.reachability && contested && enemyOnDeck
          && computeTowerPoleOrbit(actor, towerPos, hs, orbitEnemyPos, G.physics, _navBoardScratch)) {
          nativeTail[1].set(_navBoardScratch.x, 0, _navBoardScratch.z);
          nativeTail[5] = true;
          this._needJump = false;
          actor.intent.jump = false;
          poleOrbiting = true;
        } else if (_rkFlags.reachability && !contested && !enemyOnDeck && coverThreatPos
          && (orbitEnemyVisible || (Number.isFinite(actor.lastDamage) && actor.lastDamage < 1.0))
          && computeTowerPoleCoverMove(this, actor, towerPos, rawTowerHs, coverThreatPos, _navBoardScratch)) {
          nativeTail[1].set(_navBoardScratch.x, 0, _navBoardScratch.z);
          nativeTail[5] = true;
          this.noProg = 0;
          this._needJump = false;
          actor.intent.jump = false;
          poleCovering = true;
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
        // Anchor roles hold high ground instead of walking down into short range,
        // while allowing bounded ledge-safe lateral evade when taking pressure.
        const anchorEnemyVisible = this.seeTimer > 1 + 1e-9 && !(typeof this._targetHidden === 'function' && this._targetHidden());
        const anchorThreatPos = anchorEnemyVisible ? enemy?.pos : (this.hasLastSeen && this.seeTimer > 0 ? this.lastSeenPos : null);
        if (anchorThreatPos && computeAnchorEvadeMove(
          this, actor, anchorThreatPos, goal?.pos, nativeTail[1], G, finite(api.PLAYER?.fallDeathY, -1.5), _navBoardScratch
        )) {
          nativeTail[1].set(_navBoardScratch.x, 0, _navBoardScratch.z);
          nativeTail[5] = true;
          anchorEvading = true;
        } else {
          nativeTail[1].set(0, 0, 0);
          nativeTail[5] = false;
        }
      }
      if (duel && !refill && !riding) {
        applyRankedCoverDefense(this, G, engine, goal, nativeTail, {
          riding, refill, carrier, anchor: Boolean(teamPlan?.suppressAdvanceDuel),
        });
      }
      let duelWaterBraked = false;
      if (_rkFlags.reachability && !riding && G?.level && nativeTail[1]) {
        duelWaterBraked = guardWaterEdgeVelocity(actor, nativeTail[1], G.level, finite(api.PLAYER?.fallDeathY, -1.5), {
          brain: this, nowT: Number.isFinite(this.t) ? this.t : finite(G?.time, 0),
        });
        if (duelWaterBraked) this._needJump = false;
      }
      if (keepCharging && duel && !refill && !retreating && actor.intent) {
        const releaseAt = Number.isFinite(this.chargeRelease) ? this.chargeRelease : 0.92;
        if ((wrRet?.charge || 0) < releaseAt) actor.intent.fire = true;
        actor.intent.squid = false;
      }
      if (!riding && !anchorEvading && duel && duelParams.anchorHoldOnly && engine.mode !== 'rainmaker' && !(engine.mode === 'clams' && (goal?.action === 'carry' || goal?.action === 'throw' || goal?.action === 'paint')) && !refill && !retreating) {
        nativeTail[1].set(0, 0, 0);
        nativeTail[5] = false;
        this.mvMag = 0;
      }
      oldTail.apply(this, nativeTail);
      if (duelWaterBraked) {
        actor.intent.move.set(nativeTail[1].x, 0, nativeTail[1].z);
        actor.intent.jump = false;
      }
      if (riding && (!refill || holdRefillOnTower) && !poleOrbiting && !poleCovering) holdGroundedTowerRider(this, actor);
      return result;
    }
    if (savedRankedPath && savedRankedPath === this._rankedPathRef) {
      this.path = savedRankedPath;
      this.pi = savedRankedPi;
      this.goal = savedRankedGoal;
      if (Number.isFinite(savedRankedRepath)) this.repath = savedRankedRepath - dt;
    }
    if (_rkFlags.reachability && savedDropUnsafe && this.path === savedDropPath && this.pi > savedDropPi) this.pi = savedDropPi;
    if (wallClimbSuppressed(actor, goal, engine, rowForGoal, match.rankedWorld, frame)) {
      decayAccidentalClimbCd(this, dt);
      resetRankedWallClimbState(this, true);
    } else if (_rkFlags.climb && !G.level?.native && updateRankedWallClimb(this, G, dt, api.PLAYER)) {
      if (prevModeBeforeUpdate === 'ranked') this.mode = 'ranked';
      if (this._navClimbIntent) clearRankedTransitLatches(this);
      botCoverResetSteerState(this);
      return result;
    }
    if (!point(goal.pos)) {
      if (nativeTail && typeof oldTail === 'function') {
        const npWb = _rkFlags.reachability && G?.level && nativeTail[1]
          && guardWaterEdgeVelocity(actor, nativeTail[1], G.level, finite(api.PLAYER?.fallDeathY, -1.5), { brain: this, nowT: Number.isFinite(this.t) ? this.t : finite(G?.time, 0) });
        if (npWb) this._needJump = false;
        oldTail.apply(this, nativeTail);
        if (npWb) { actor.intent.move.set(nativeTail[1].x, 0, nativeTail[1].z); actor.intent.jump = false; }
      }
      return result;
    }
    const ridingTower = towerCombat && groundedTowerRider(actor, rowForGoal, engine, match.rankedWorld, goal.action === 'ride' ? point(goal.pos) : null);
    const nativeJump = Boolean(nativeTail?.[6]?.jump ?? actor.intent?.jump);
    const dodgedThisTick = !carrier && !ridingTower && nativeJump && Number.isFinite(this.dodgeCd) && Number.isFinite(savedDodgeCd) && this.dodgeCd > savedDodgeCd;
    if (dodgedThisTick && nativeTail && typeof oldTail === 'function') {
      if (prevModeBeforeUpdate === 'ranked') this.mode = 'ranked';
      oldTail.apply(this, nativeTail);
      return result;
    }
    // Native perception and reaction timing still run; restore steer progress
    // fields before steerRanked runs its own _steer(dt) so same-tick double
    // steering never reports stepDist === 0 or double-decays timers.
    this._lastStepX = savedLastStepX;
    this._lastStepZ = savedLastStepZ;
    this._prevTrackNode = savedPrevTrackNode;
    if (_rkFlags.reachability && savedDropUnsafe && this.path === savedDropPath && this.pi > savedDropPi) this.pi = savedDropPi;
    const currentProgressWp = Array.isArray(this.path) ? this.path[this.pi] : undefined;
    if (savedProgressWp !== undefined && currentProgressWp === savedProgressWp) {
      this.bestD = savedBestD;
      this.noProg = savedNoProg;
    } else if (savedProgressWp !== currentProgressWp) {
      this.bestD = Infinity;
      this.noProg = 0;
    }
    this._trueStuckT = savedTrueStuckT;
    this._wallEscapeT = savedWallEscapeT;
    this._wallEscapeYaw = savedWallEscapeYaw;
    this._wallSlideTick = savedWallSlideTick;
    this._laT = savedLaT;
    this._laPi = savedLaPi;
    this._laPath = savedLaPath;
    this._laTi = savedLaTi;
    this.jumpCd = Number.isFinite(savedJumpCd) ? Math.max(0, savedJumpCd - dt) : savedJumpCd;
    this._wallHoldT = savedWallHoldT;
    this._terrainStrafeFlipCd = savedTerrainStrafeFlipCd;
    this._terrainFlipDecayTick = savedTerrainFlipDecayTick;
    if (actor.intent) actor.intent.jump = false;
    botCoverResetSteerState(this);
    if (!steerRanked(this, dt, goal, engine, frame, G, api.PLAYER, api.nativeTower, teamPlan, savedStringerPaint) && nativeTail && typeof oldTail === 'function') {
      const fbWb = _rkFlags.reachability && G?.level && nativeTail[1]
        && guardWaterEdgeVelocity(actor, nativeTail[1], G.level, finite(api.PLAYER?.fallDeathY, -1.5), { brain: this, nowT: Number.isFinite(this.t) ? this.t : finite(G?.time, 0) });
      if (fbWb) this._needJump = false;
      oldTail.apply(this, nativeTail);
      if (fbWb) { actor.intent.move.set(nativeTail[1].x, 0, nativeTail[1].z); actor.intent.jump = false; }
    }
    // Objective steering moves the bot but must not re-aim a committed cover bomb.
    botCoverHoldCommittedBombAim(this, actor);
    return result;
  };
  proto.update = function (dt) {
    const nav = G?.nav, engine = G?.match?.ranked;
    const result = engine && RANKED_MODES.has(engine.mode) && typeof nav?.withPathMemo === 'function'
      ? nav.withPathMemo(rankedUpdate, this, dt)
      : rankedUpdate.call(this, dt);
    if (engine?.mode === 'rainmaker') avoidRainmakerShield(this.a, engine.rule?.state);
    return result;
  };
  return () => { proto.update = update; delete proto._rankedBotWrapped; };
}

export { towerApproachPath };
