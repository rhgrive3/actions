import * as THREE from 'three';
import { G } from '../../src/core/ctx.js';
import { PLAYER } from '../../src/config.js';
import { Hit } from '../../src/game/physics.js';
import { getNavTopologyCache } from '../splatoon3/runtime/ranked/nav-reachability.mjs';

// nearest() returns from the first occupied ring. Under a deck that can be
// the bot's own floor even when a sample on the remembered floor is one cell
// away. Correct only the remembered goal, never the start or graph edges.
export function lastSeenFloorGoal(nav, start, goal, pos, team, maxUp, acceptEdge = null) {
  const n = nav.nodes?.[goal];
  if (start < 0 || !nav.nodes[start] || !n || !nav.cells || !(nav.step > 0) ||
      Math.abs(n.y - pos.y) <= 0.5) return goal;
  const { mainSccMask, mainSccCount } = getNavTopologyCache(nav);
  if (!mainSccCount) return goal;
  const restrictMain = !!mainSccMask[start];
  // The fallback endpoint must itself count as arrival. Keep the normal
  // upper bound and leave team restrictions and traversal to the same A*.
  const ix = Math.round((pos.x - nav.x0) / nav.step);
  const iz = Math.round((pos.z - nav.z0) / nav.step);
  const radius = Math.min(3, Math.ceil(2.2 / nav.step));
  let best = -1, score = Infinity;
  // Team and weapon permissions can further restrict the static largest SCC.
  // Traverse once; the caller still owns the single actual A* route.
  const reachable = new Uint8Array(nav.nodes.length);
  if (reachable) {
    const queue = [start]; reachable[start] = 1;
    for (let i = 0; i < queue.length; i++) {
      for (const e of nav.nodes[queue[i]].nb) {
        const next = nav.nodes[e.to];
        if (!next || !nav.valid[e.to] || reachable[e.to] || (next.zone >= 0 && next.zone !== team) || (acceptEdge && !acceptEdge(e))) continue;
        reachable[e.to] = 1; queue.push(e.to);
      }
    }
  }
  for (let z = Math.max(0, iz - radius); z <= Math.min(iz + radius, nav.nz - 1); z++) {
    for (let x = Math.max(0, ix - radius); x <= Math.min(ix + radius, nav.nx - 1); x++) {
      const cell = nav.cells[z * nav.nx + x];
      if (!cell) continue;
      for (const id of cell) {
        if ((restrictMain && !mainSccMask[id]) || (reachable && !reachable[id]) || !nav.valid[id]) continue;
        const candidate = nav.nodes[id];
        if (candidate.zone >= 0 && candidate.zone !== team) continue;
        const dy = candidate.y - pos.y;
        const d2 = (candidate.x - pos.x) ** 2 + (candidate.z - pos.z) ** 2;
        if (dy > maxUp || Math.abs(dy) > 0.5 || d2 >= 2.2 ** 2) continue;
        const cost = d2 + (dy * 2.5) ** 2;
        if (cost < score) { best = id; score = cost; }
      }
    }
  }
  // An airborne sighting may retain its original approach, but never take a
  // main-component start into a sink or return a weapon-inaccessible route.
  return best >= 0 ? best : (reachable[goal] && (!restrictMain || mainSccMask[goal])) ? goal : -1;
}

// All policy durations/distances are INKWAVE tuning, not measured Nintendo AI.
export function rememberBotGoalFailure(brain, nav, id) {
  if (!nav?.nodes[id]) return;
  const failed = brain._failedGoals || (brain._failedGoals = []);
  const existing = failed.find(f => f.nav === nav && f.id === id);
  if (existing) { existing.until = brain.t + 8; return; }
  if (failed.length >= 6) failed.shift();
  failed.push({ nav, id, until: brain.t + 8 });
}

export function botGoalAllowed(brain, nav, node) {
  if (!brain._failedGoals) return true;
  for (const failure of brain._failedGoals) {
    if (failure.nav !== nav || failure.until <= brain.t) continue;
    const n = nav.nodes[failure.id];
    if (n && Math.abs(n.y - node.y) < 1.2 && (n.x - node.x) ** 2 + (n.z - node.z) ** 2 < 9) return false;
  }
  return true;
}

const grateNodes = new WeakMap();
const NATIVE_SWIM_SPECIALS = new Set([
  'killerWail', 'tentaMissiles', 'storm', 'tacticooler',
  'waveBreaker', 'splattercolorScreen', 'superChump', 'trizooka', 'ultraStamp',
]);

export function botTravelForm(brain) {
  const a = brain.a, it = a.intent, nav = G.nav, L = G.level;
  // Ranked replays the native steering tail; a superseded tail cannot leave
  // behind an urgent form transition for its replacement intent.
  if (a._s3BotTerrainExit) a._s3BotTerrainExit = false;
  // A sub-hold cancel (bot-cover-ballistics.mjs) marks its squid tap for this
  // update only. Off the grate itself it must survive, or the held sub is
  // released as a throw.
  const subCancelTap = it.subCancelTap === true;
  it.subCancelTap = false;
  // Native source transitions paint and qualify their own wall corridors and
  // deliberate grate drops. Do not override those state machines.
  if (L?.native || !it.squid || !a.alive || !a.grounded || a.climbing || a.superJumpState ||
    (a.specialActive && !NATIVE_SWIM_SPECIALS.has(a.specialActive.id))) return;
  if (a.ground?.grate) { it.squid = false; return; }
  if (subCancelTap) return;
  if (!nav || !G.physics?.raycast || it.move.lengthSq() < 0.01) return;
  let probe = brain._travelProbe;
  if (!probe) probe = brain._travelProbe = { origin: new THREE.Vector3(), dir: new THREE.Vector3(), hit: new Hit() };
  let grates = grateNodes.get(nav);
  if (!grates) { grates = new Int8Array(nav.nodes.length); grateNodes.set(nav, grates); }
  // Static support classification is lazy and shared by all brains on this
  // graph. One support ray per visited route node, never a per-tick scan.
  for (let k = Math.max(0, brain.pi - 1); brain.path && k < Math.min(brain.path.length, brain.pi + 2); k++) {
    const n = nav.nodes[brain.path[k]];
    if (!n || Math.abs(n.y - a.pos.y) > 0.6 || Math.hypot(n.x - a.pos.x, n.z - a.pos.z) > 2) continue;
    if (!grates[n.id]) {
      const h = G.physics.raycast(probe.origin.set(n.x, n.y + 0.1, n.z), probe.dir.set(0, -1, 0), 0.25, probe.hit);
      grates[n.id] = h.hit && L.blocks[h.block]?.grate ? 1 : -1;
    }
    if (grates[n.id] === 1) {
      it.squid = false;
      const prev = brain.path[k - 1];
      const forward = (n.x - a.pos.x) * it.move.x + (n.z - a.pos.z) * it.move.z;
      // A confirmed walk onto the grate cannot wait out the ordinary form
      // hold: a swimming body does not collide with that deck. Leave the
      // filter alone for past/adjacent grates and for a committed jump.
      if (a.form === 'squid' && !it.jump && k >= brain.pi && forward > 0.05 &&
          prev != null && nav.edgeType?.(prev, n.id) === 'walk') a._s3BotTerrainExit = true;
      return;
    }
  }
  const next = nav.nodes[brain.path?.[brain.pi]];
  if (!next || (next.y - a.pos.y <= 0.4 && brain.noProg < 0.2)) return;
  // Only screen a stalled/rising approach. Ordinary travel adds no wall rays.
  probe.dir.copy(it.move).normalize();
  for (const lift of [0.3, 0.85]) {
    const h = G.physics.raycast(probe.origin.set(a.pos.x, a.pos.y + lift, a.pos.z), probe.dir, PLAYER.radius + 0.45, probe.hit);
    if (h.hit && Math.abs(h.normal.y) < 0.5 && (h.face < 0 || G.paint.sample(h.face, h.u, h.v) !== a.team + 1)) {
      it.squid = false;
      return;
    }
  }
}
