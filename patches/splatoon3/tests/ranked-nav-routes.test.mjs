import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { selectRankedRoute, resetRankedRouteState } from '../runtime/ranked/nav-routes.mjs';

// Builds a deterministic 3-corridor diamond NavGraph (center x=0, left x=+10, right x=-10)
// from z=0 (start) to z=length (goal), with optional elevated platform on the right or climb shortcut.
function makeDiamondNav({ length = 30, leftX = 10, rightX = -10, rightY = 0, leftY = 0 } = {}) {
  const nodes = [];
  const valid = [];
  const addNode = (x, y, z, zone = -1) => {
    const id = nodes.length;
    nodes.push({ id, x, y, z, nb: [], zone });
    valid.push(1);
    return id;
  };
  const link = (a, b, cost, type = 'walk') => {
    const c = cost ?? Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z);
    nodes[a].nb.push({ to: b, cost: c, type });
    nodes[b].nb.push({ to: a, cost: c, type });
  };

  // Center spine: z = 0, 2, 4, ..., length
  const centerIds = [];
  for (let z = 0; z <= length; z += 2) centerIds.push(addNode(0, 0, z));
  for (let i = 1; i < centerIds.length; i++) link(centerIds[i - 1], centerIds[i], 2.0);

  // Left lane: connects from z=2 to z=length-2 via x=leftX (detour ~1.20x-1.25x)
  const leftIds = [];
  for (let z = 6; z <= length - 6; z += 2) leftIds.push(addNode(leftX, leftY, z));
  for (let i = 1; i < leftIds.length; i++) link(leftIds[i - 1], leftIds[i], 2.0);
  // Diagonal connector edges (cost = actual straight distance minus slight bend)
  link(centerIds[1], leftIds[0], Math.hypot(leftX, 4) * 0.82);
  link(leftIds[leftIds.length - 1], centerIds[centerIds.length - 2], Math.hypot(leftX, 4) * 0.82);

  // Right lane: connects from z=2 to z=length-2 via x=rightX
  const rightIds = [];
  for (let z = 6; z <= length - 6; z += 2) rightIds.push(addNode(rightX, rightY, z));
  for (let i = 1; i < rightIds.length; i++) link(rightIds[i - 1], rightIds[i], 2.0);
  link(centerIds[1], rightIds[0], Math.hypot(rightX, 4) * 0.82);
  link(rightIds[rightIds.length - 1], centerIds[centerIds.length - 2], Math.hypot(rightX, 4) * 0.82);

  let pathCalls = 0;

  // Simple Dijkstra/A* identical in contract to NavGraph.path
  function astar(start, goal, team, maxIter = 6000) {
    pathCalls++;
    if (start < 0 || goal < 0) return null;
    const N = nodes.length;
    const dist = new Float64Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    dist[start] = 0;
    const open = [start];
    let it = 0;
    while (open.length && it++ < maxIter) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) {
        const u = open[i], b = open[bi];
        const fu = dist[u] + Math.hypot(nodes[u].x - nodes[goal].x, nodes[u].z - nodes[goal].z);
        const fb = dist[b] + Math.hypot(nodes[b].x - nodes[goal].x, nodes[b].z - nodes[goal].z);
        if (fu < fb) bi = i;
      }
      const cur = open.splice(bi, 1)[0];
      if (cur === goal) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      for (const e of nodes[cur].nb) {
        const m = nodes[e.to];
        if (m.zone >= 0 && m.zone !== team) continue;
        const nd = dist[cur] + e.cost;
        if (nd < dist[e.to]) {
          dist[e.to] = nd;
          prev[e.to] = cur;
          open.push(e.to);
        }
      }
    }
    if (!Number.isFinite(dist[goal])) return null;
    const out = [];
    for (let k = goal; k !== -1; k = prev[k]) out.push(k);
    return out.reverse();
  }

  const nav = {
    nodes,
    valid: Uint8Array.from(valid),
    validIds: nodes.map(n => n.id),
    defaultMaxIter: 6000,
    nearest(pos, maxUp = 0.8) {
      let best = -1, bd = Infinity;
      for (const n of nodes) {
        if (!nav.valid[n.id]) continue;
        if (n.y > pos.y + maxUp) continue;
        const d = (n.x - pos.x) ** 2 + (n.z - pos.z) ** 2 + ((n.y - pos.y) * 2.5) ** 2;
        if (d < bd) { bd = d; best = n.id; }
      }
      return best;
    },
    path: astar,
    get pathCalls() { return pathCalls; },
    resetCalls() { pathCalls = 0; },
    centerIds,
    leftIds,
    rightIds,
  };
  return nav;
}

function makeActor({ team = 0, slot = 0, x = 0, y = 0, z = 0, range = 12, hp = 100 } = {}) {
  return {
    nid: `${team}:${slot}`,
    team,
    slot,
    alive: true,
    hp,
    pos: { x, y, z },
    vel: { x: 0, y: 0, z: 0 },
    weapon: { range, rangeMax: range, kind: 'shooter' },
  };
}

function makeBrain(actor, t = 10) {
  return {
    a: actor,
    t,
    path: null,
    pi: 0,
    goal: -1,
    bestD: Infinity,
    noProg: 0,
    target: null,
    seeTimer: 0,
    lostTimer: 0,
    hasLastSeen: false,
    lastSeenPos: { x: 0, y: 0, z: 0 },
  };
}

test('1. Short distance (< 14m) always short-circuits to shortest P0 with 0 extra A* calls', () => {
  const nav = makeDiamondNav({ length: 30 });
  const actor = makeActor({ x: 0, y: 0, z: 0 });
  const brain = makeBrain(actor, 10);
  const G = { time: 10, nav, actors: [actor] };
  const target = { x: 0, y: 0, z: 10 }; // 10m < 14m

  const ok = selectRankedRoute(brain, target, { pos: [0, 0, 10], action: 'paint' }, { mode: 'zones', time: 200 }, {}, G);
  assert.equal(ok, true);
  assert.equal(brain._rankedAltRoute, false);
  assert.equal(brain._rankedRouteKind, 'shortest');
  assert.equal(nav.pathCalls, 1, 'must not issue extra A* calls on short distance');
});

test('2. High urgency (overtime / time<=12 / teamPlan.focusMode) short-circuits to shortest P0', () => {
  const nav = makeDiamondNav({ length: 30 });
  const actor = makeActor({ x: 0, y: 0, z: 0 });
  const ally1 = makeActor({ slot: 1, x: 0, y: 0, z: 10 });
  ally1.bot = { path: nav.centerIds.slice(), pi: 2 };
  const ally2 = makeActor({ slot: 2, x: 0, y: 0, z: 14 });
  ally2.bot = { path: nav.centerIds.slice(), pi: 4 };
  const target = { x: 0, y: 0, z: 30 };

  for (const [label, engine, teamPlan] of [
    ['overtime', { mode: 'zones', overtime: true, time: 0 }, null],
    ['final-10s', { mode: 'tower', overtime: false, time: 10 }, null],
    ['focusMode', { mode: 'rainmaker', overtime: false, time: 180 }, { focusMode: true }],
  ]) {
    nav.resetCalls();
    const brain = makeBrain(actor, 20);
    const G = { time: 20, nav, actors: [actor, ally1, ally2] };
    const ok = selectRankedRoute(brain, target, { pos: [0, 0, 30], action: 'paint' }, engine, {}, G, { teamPlan });
    assert.equal(ok, true, label);
    assert.equal(brain._rankedAltRoute, false, `${label}: must choose shortest P0`);
    assert.equal(brain._rankedRouteKind, 'shortest', label);
    assert.equal(nav.pathCalls, 1, `${label}: must spend only 1 A*`);
  }
});

test('3. Mid/long distance with congested center allies selects lateral alternative route', () => {
  const nav = makeDiamondNav({ length: 30 });
  const actor = makeActor({ slot: 0, x: 0, y: 0, z: 0 });
  const ally1 = makeActor({ slot: 1, x: 0, y: 0, z: 10 });
  ally1.bot = { path: nav.centerIds.slice(), pi: 2 };
  const ally2 = makeActor({ slot: 2, x: 0, y: 0, z: 16 });
  ally2.bot = { path: nav.centerIds.slice(), pi: 5 };
  const brain = makeBrain(actor, 10);
  const G = { time: 10, nav, actors: [actor, ally1, ally2] };
  const target = { x: 0, y: 0, z: 30 };

  const ok = selectRankedRoute(brain, target, { pos: [0, 0, 30], action: 'paint' }, { mode: 'zones', time: 200 }, {}, G);
  assert.equal(ok, true);
  assert.equal(brain._rankedAltRoute, true, 'must branch away from congested center');
  assert.ok(brain._rankedRouteKind === 'left' || brain._rankedRouteKind === 'right');
  assert.ok(nav.pathCalls <= 3, `Pre-scored K=2 must use <= 3 A* calls (got ${nav.pathCalls})`);
});

test('4. Known threat (lastSeenPos) + enemy ink on center vs own ink on flank picks safe flank', () => {
  const nav = makeDiamondNav({ length: 30 });
  const actor = makeActor({ slot: 0, x: 0, y: 0, z: 0 });
  const brain = makeBrain(actor, 15);
  brain.hasLastSeen = true;
  brain.lostTimer = 0.4;
  brain.lastSeenPos = { x: 0, y: 0, z: 16 }; // Legal last-seen enemy on center corridor

  const paint = {
    regionStats(x, _y, _z, _r, _team, out) {
      if (Math.abs(x) < 3) { out.own = 0; out.enemy = 0.9; out.empty = 0.1; out.n = 10; }
      else { out.own = 0.9; out.enemy = 0; out.empty = 0.1; out.n = 10; }
      return out;
    },
  };
  const physics = {
    los(a, b) {
      // Center has direct LOS to threat; flank is shielded by cover.
      return Math.abs(a.x) < 3 && Math.abs(b.x) < 3;
    },
  };
  const G = { time: 15, nav, paint, physics, actors: [actor] };
  const target = { x: 0, y: 0, z: 30 };

  const ok = selectRankedRoute(brain, target, { pos: [0, 0, 30], action: 'carry' }, { mode: 'rainmaker', time: 200 }, {}, G);
  assert.equal(ok, true);
  assert.equal(brain._rankedAltRoute, true);
  assert.ok(brain._rankedRouteKind === 'left' || brain._rankedRouteKind === 'right');
});

test('5. Anti-cheat proof: throwing Proxy on hidden enemy pos/vel is never accessed', () => {
  const nav = makeDiamondNav({ length: 30 });
  const actor = makeActor({ team: 0, slot: 0, x: 0, y: 0, z: 0 });
  const brain = makeBrain(actor, 12);
  brain.target = null;
  brain.seeTimer = 0;
  brain.hasLastSeen = false;

  const hiddenEnemy = new Proxy({ team: 1, slot: 0, alive: true }, {
    get(obj, prop) {
      if (prop === 'pos' || prop === 'vel') {
        throw new Error(`ANTI-CHEAT VIOLATION: accessed hidden enemy.${String(prop)}`);
      }
      return obj[prop];
    },
  });

  const G = { time: 12, nav, actors: [actor, hiddenEnemy] };
  const target = { x: 0, y: 0, z: 30 };

  assert.doesNotThrow(() => {
    const ok = selectRankedRoute(brain, target, { pos: [0, 0, 30], action: 'paint' }, { mode: 'zones', time: 200 }, {}, G);
    assert.equal(ok, true);
  });
});

test('6. mainSccMask excludes sink/isolated nodes from anchor selection', () => {
  const nav = makeDiamondNav({ length: 30 });
  const mainSccMask = new Uint8Array(nav.nodes.length).fill(1);
  // Mark entire left lane as sink/non-mainScc; slot=0 prefers left on tie, so without mask it would pick left.
  for (const id of nav.leftIds) mainSccMask[id] = 0;

  const actor = makeActor({ slot: 0, x: 0, y: 0, z: 0 });
  const ally1 = makeActor({ slot: 1, x: 0, y: 0, z: 12 });
  ally1.bot = { path: nav.centerIds.slice(), pi: 2 };
  const ally2 = makeActor({ slot: 2, x: 0, y: 0, z: 16 });
  ally2.bot = { path: nav.centerIds.slice(), pi: 4 };

  const brain = makeBrain(actor, 10);
  const G = { time: 10, nav, actors: [actor, ally1, ally2] };
  const ok = selectRankedRoute(brain, { x: 0, y: 0, z: 30 }, { pos: [0, 0, 30], action: 'paint' }, { mode: 'zones', time: 200 }, {}, G, { mainSccMask });
  assert.equal(ok, true);
  assert.equal(brain._rankedAltRoute, true);
  assert.equal(brain._rankedRouteKind, 'right', 'must skip sink left lane and pick valid right lane');
  for (const id of brain.path) assert.equal(mainSccMask[id], 1, 'chosen path must stay inside mainSccMask');
});

test('7. consumeBudget rejection skips extra A* and falls back cleanly to shortest P0', () => {
  const nav = makeDiamondNav({ length: 30 });
  const actor = makeActor({ slot: 0, x: 0, y: 0, z: 0 });
  const ally1 = makeActor({ slot: 1, x: 0, y: 0, z: 12 });
  ally1.bot = { path: nav.centerIds.slice(), pi: 2 };
  const brain = makeBrain(actor, 10);
  const G = { time: 10, nav, actors: [actor, ally1] };

  let budgetChecked = false;
  const ok = selectRankedRoute(brain, { x: 0, y: 0, z: 30 }, { pos: [0, 0, 30], action: 'paint' }, { mode: 'zones', time: 200 }, {}, G, {
    consumeBudget(_G, cost) {
      budgetChecked = true;
      assert.equal(cost, 2);
      return false; // Simulate per-tick global A* budget exhausted
    },
  });
  assert.equal(ok, true);
  assert.equal(budgetChecked, true);
  assert.equal(nav.pathCalls, 1, 'must not call extra A* when budget is exhausted');
  assert.equal(brain._rankedAltRoute, false);
  assert.equal(brain._rankedRouteKind, 'shortest');
});

test('8. Route hysteresis holds route for 1.8s without oscillation and resetRankedRouteState clears state', () => {
  const nav = makeDiamondNav({ length: 30 });
  const actor = makeActor({ slot: 0, x: 0, y: 0, z: 0 });
  const ally1 = makeActor({ slot: 1, x: 0, y: 0, z: 12 });
  ally1.bot = { path: nav.centerIds.slice(), pi: 2 };
  const ally2 = makeActor({ slot: 2, x: 0, y: 0, z: 16 });
  ally2.bot = { path: nav.centerIds.slice(), pi: 4 };
  const brain = makeBrain(actor, 10);
  const G = { time: 10, nav, actors: [actor, ally1, ally2] };
  const target = { x: 0, y: 0, z: 30 };

  selectRankedRoute(brain, target, { pos: [0, 0, 30], action: 'paint' }, { mode: 'zones', time: 200 }, {}, G);
  const firstKind = brain._rankedRouteKind;
  const firstPath = brain.path;
  assert.equal(brain._rankedAltRoute, true);

  // 0.6s later (inside 1.8s hold): even if allies disperse, fast-hold retains current path with 0 A* calls.
  nav.resetCalls();
  G.time = 10.6;
  brain.t = 10.6;
  G.actors = [actor];
  const ok2 = selectRankedRoute(brain, target, { pos: [0, 0, 30], action: 'paint' }, { mode: 'zones', time: 199.4 }, {}, G);
  assert.equal(ok2, true);
  assert.equal(brain.path, firstPath, 'must retain held route inside 1.8s hysteresis window');
  assert.equal(brain._rankedRouteKind, firstKind);
  assert.equal(nav.pathCalls, 0, 'fast-hold must spend 0 A* calls');

  // resetRankedRouteState clears all temporary routing state
  resetRankedRouteState(brain);
  assert.equal(brain._rankedAltRoute, false);
  assert.equal(brain._rankedRouteKind, 'shortest');
  assert.equal(brain._rankedClimbLeg, null);
  assert.equal(brain._rankedRouteHoldUntil, 0);
  assert.equal(brain._rankedRouteGoalPos, null);
});

test('9. Human ally fallback (no bot.path, uses pos + vel) registers congestion cleanly', () => {
  const nav = makeDiamondNav({ length: 30 });
  const actor = makeActor({ slot: 0, x: 0, y: 0, z: 0 });
  const human1 = { team: 0, slot: 1, alive: true, pos: { x: 0, y: 0, z: 12 }, vel: { x: 0, y: 0, z: 6 }, bot: null };
  const human2 = { team: 0, slot: 2, alive: true, pos: { x: 0, y: 0, z: 18 }, vel: { x: 0, y: 0, z: 6 }, bot: null };
  const brain = makeBrain(actor, 10);
  const G = { time: 10, nav, actors: [actor, human1, human2] };

  const ok = selectRankedRoute(brain, { x: 0, y: 0, z: 30 }, { pos: [0, 0, 30], action: 'paint' }, { mode: 'zones', time: 200 }, {}, G);
  assert.equal(ok, true);
  assert.equal(brain._rankedAltRoute, true);
});

test('10. Optional findClimbCandidate integrates external prebaked climb leg without mutating NavGraph', () => {
  const nav = makeDiamondNav({ length: 30, rightY: 2.2 });
  const actor = makeActor({ slot: 0, x: 0, y: 0, z: 0, range: 22 });
  const ally1 = makeActor({ slot: 1, x: 0, y: 0, z: 12 });
  ally1.bot = { path: nav.centerIds.slice(), pi: 2 };
  const ally2 = makeActor({ slot: 2, x: 0, y: 0, z: 16 });
  ally2.bot = { path: nav.centerIds.slice(), pi: 4 };
  const brain = makeBrain(actor, 10);
  const G = { time: 10, nav, actors: [actor, ally1, ally2] };

  const climbLeg = {
    lowerId: nav.rightIds[1],
    upperId: nav.rightIds[2],
    rise: 2.2,
    cost: 2.0,
    tag: 'mock-climb',
  };
  const ok = selectRankedRoute(brain, { x: 0, y: 0, z: 30 }, { pos: [0, 0, 30], action: 'defend' }, { mode: 'zones', time: 200 }, {}, G, {
    teamPlan: { role: 'ANCHOR_DEFEND', laneHint: 'high' },
    findClimbCandidate: () => climbLeg,
  });
  assert.equal(ok, true);
  assert.equal(brain._rankedAltRoute, true);
  assert.ok(brain._rankedRouteKind === 'climb' || brain._rankedRouteKind === 'high');
});

test('11. Isolated high platform (p0 === null) rescues reachability via findClimbCandidate 2-leg join', () => {
  const nodes = [
    { id: 0, x: 0, y: 0, z: 0, nb: [{ to: 1, cost: 2 }] },
    { id: 1, x: 0, y: 0, z: 2, nb: [{ to: 0, cost: 2 }] },
    { id: 2, x: 0, y: 3, z: 3, nb: [{ to: 3, cost: 2 }] },
    { id: 3, x: 0, y: 3, z: 5, nb: [{ to: 2, cost: 2 }] },
  ];
  const nav = {
    nodes,
    valid: [1, 1, 1, 1],
    nearest(pt) { return pt.z < 2.5 ? 0 : 3; },
    path(s, g) {
      if (s === 0 && g === 3) return null; // isolated high platform
      if (s === 0 && g === 1) return [0, 1];
      if (s === 2 && g === 3) return [2, 3];
      return null;
    },
  };
  const actor = { team: 0, slot: 0, alive: true, hp: 100, pos: { x: 0, y: 0, z: 0 }, weapon: { range: 12 } };
  const brain = { a: actor, t: 10, path: null, pi: 0, noProg: 0 };
  const G = { nav, actors: [actor], time: 10 };
  const climbEdge = { id: 'wall-0', lowerId: 1, upperId: 2, rise: 3.0, cost: 5.0, samples: [] };
  const ok = selectRankedRoute(brain, { x: 0, y: 3, z: 5 }, { action: 'paint' }, { mode: 'zones' }, {}, G, {
    action: 'paint',
    findClimbCandidate: () => climbEdge,
  });
  assert.equal(ok, true);
  assert.deepEqual(brain.path, [0, 1, 2, 3]);
  assert.equal(brain._rankedRouteKind, 'climb');
  assert.equal(brain._rankedClimbLeg?.edge, climbEdge);
  assert.equal(brain._rankedClimbLeg?.upperIndex, 2);
});

test('12. Anti-cheat boundary: 0 < seeTimer <= 1.0 with hasLastSeen never reads live target.pos', () => {
  const nodes = [
    { id: 0, x: 0, y: 0, z: 0, nb: [{ to: 1, cost: 10 }, { to: 2, cost: 11 }] },
    { id: 1, x: 0, y: 0, z: 10, nb: [{ to: 3, cost: 10 }] },
    { id: 2, x: 8, y: 0, z: 10, nb: [{ to: 3, cost: 11 }] },
    { id: 3, x: 0, y: 0, z: 20, nb: [] },
  ];
  const nav = {
    nodes,
    valid: [1, 1, 1, 1],
    nearest(pt) {
      let best = 0, bd = Infinity;
      for (const n of nodes) {
        const d = Math.hypot(n.x - pt.x, n.z - pt.z);
        if (d < bd) { bd = d; best = n.id; }
      }
      return best;
    },
    path(s, g) {
      if (s === 0 && g === 3) return [0, 1, 3];
      if (s === 0 && g === 2) return [0, 2];
      if (s === 2 && g === 3) return [2, 3];
      return null;
    },
  };
  const hiddenEnemy = {
    team: 1,
    alive: true,
    get pos() { throw new Error('WALLHACK: read live target.pos while 0 < seeTimer <= 1.0'); },
  };
  const actor = { team: 0, slot: 0, alive: true, hp: 100, pos: { x: 0, y: 0, z: 0 }, weapon: { range: 12 } };
  const brain = {
    a: actor, t: 10, path: null, pi: 0, noProg: 0,
    target: hiddenEnemy, seeTimer: 0.8, hasLastSeen: true, lastSeenPos: { x: 0, y: 0, z: 10 },
  };
  const G = { nav, actors: [actor, hiddenEnemy], time: 10 };
  const ok = selectRankedRoute(brain, { x: 0, y: 0, z: 20 }, { action: 'paint' }, { mode: 'zones' }, {}, G, { action: 'paint' });
  assert.equal(ok, true);
});

test('13. Clams Power Clam holder short-circuits to P0 even before barrier opens, and pass goal breaks hold quickly', () => {
  const nav = makeDiamondNav({ length: 40 });
  const actor = makeActor({ team: 0, slot: 0, x: 0, y: 0, z: 0 });
  actor.id = '0:0';
  const brain = makeBrain(actor, 10.0);
  const G = { time: 10.0, nav, actors: [actor], level: { groundHeight: () => 0 }, paint: null, physics: null };
  const engine = {
    mode: 'clams',
    time: 90,
    counts: [100, 100],
    rule: {
      state: {
        baskets: [{ barrierOpen: false, tucked: false }, { barrierOpen: false, tucked: false }],
        inventories: { '0:0': { power: true, clams: 0 } },
      },
    },
  };
  nav.resetCalls();
  const ok = selectRankedRoute(brain, { x: 0, y: 0, z: 40 }, { action: 'throw', pos: [0, 0, 40] }, engine, {}, G, { action: 'throw' });
  assert.equal(ok, true);
  assert.equal(brain._rankedAltRoute, false, 'Power Clam holder must take shortest P0');
  assert.equal(nav.pathCalls, 1, 'Power Clam short-circuit must use 0 extra A* calls');

  // Dynamic pass goal moving by 1.2m must break hold immediately
  engine.rule.state.inventories['0:0'].power = false;
  resetRankedRouteState(brain);
  selectRankedRoute(brain, { x: 0, y: 0, z: 30 }, { action: 'throw', pass: true }, engine, {}, G, { action: 'throw', urgency: 0.2 });
  nav.resetCalls();
  G.time = 10.2;
  brain.t = 10.2;
  selectRankedRoute(brain, { x: 1.2, y: 0, z: 30 }, { action: 'throw', pass: true }, engine, {}, G, { action: 'throw', urgency: 0.2 });
  assert.ok(nav.pathCalls >= 1, 'moving pass target (>=0.8m) must repath instead of holding stale path');
});

test('14. Power Clam urgency resolves actor.nid when actor.id is absent (real runtime contract)', () => {
  const nav = makeDiamondNav({ length: 40 });
  const actor = makeActor({ team: 0, slot: 0, x: 0, y: 0, z: 0 });
  actor.nid = 7;
  const brain = makeBrain(actor, 10.0);
  const G = { time: 10.0, nav, actors: [actor], level: { groundHeight: () => 0 }, paint: null, physics: null };
  const engine = {
    mode: 'clams',
    time: 90,
    counts: [100, 100],
    rule: {
      state: {
        baskets: [{ barrierOpen: false, tucked: false }, { barrierOpen: false, tucked: false }],
        inventories: { '7': { power: true, clams: 0 } },
      },
    },
  };
  nav.resetCalls();
  const ok = selectRankedRoute(brain, { x: 0, y: 0, z: 40 }, { action: 'throw', pos: [0, 0, 40] }, engine, {}, G, { action: 'throw' });
  assert.equal(ok, true);
  assert.equal(brain._rankedAltRoute, false, 'Power Clam holder keyed by actor.nid must short-circuit to P0');
  assert.equal(nav.pathCalls, 1, 'Power Clam short-circuit must use 0 extra A* calls');
});

test('15. PR2098-regression (#1, #17): collect 0.25m & vertical 0.6m break hold; Rainmaker carry skips optional climb', () => {
  const nav = makeDiamondNav({ length: 40 });
  const actor = makeActor({ team: 0, slot: 0, x: 0, y: 0, z: 0 });
  const brain = makeBrain(actor, 10.0);
  const G = { time: 10.0, nav, actors: [actor], level: { groundHeight: () => 0 }, paint: null, physics: null };
  const engine = { mode: 'clams', time: 120, counts: [100, 100], rule: { state: { baskets: [{}, {}], inventories: {} } } };

  // Collect hold: 0.15m stays held, 0.5m breaks hold
  selectRankedRoute(brain, { x: 0, y: 0, z: 30 }, { action: 'collect' }, engine, {}, G, { action: 'collect', urgency: 0.1 });
  nav.resetCalls();
  G.time = 10.2; brain.t = 10.2;
  selectRankedRoute(brain, { x: 0.15, y: 0, z: 30 }, { action: 'collect' }, engine, {}, G, { action: 'collect', urgency: 0.1 });
  assert.equal(nav.pathCalls, 0, 'collect move < 0.25m should stay held');
  G.time = 10.4; brain.t = 10.4;
  selectRankedRoute(brain, { x: 0.5, y: 0, z: 30 }, { action: 'collect' }, engine, {}, G, { action: 'collect', urgency: 0.1 });
  assert.ok(nav.pathCalls >= 1, 'collect move >= 0.25m must break hold and repath');

  // Vertical move > 0.6m breaks hold even with 0m horizontal delta
  resetRankedRouteState(brain);
  G.time = 12.0; brain.t = 12.0;
  selectRankedRoute(brain, { x: 0, y: 0, z: 30 }, { action: 'ride' }, { mode: 'tower', time: 120, counts: [100, 100], rule: { state: {} } }, {}, G, { action: 'ride', urgency: 0.1 });
  nav.resetCalls();
  G.time = 12.2; brain.t = 12.2;
  selectRankedRoute(brain, { x: 0, y: 0.3, z: 30 }, { action: 'ride' }, { mode: 'tower', time: 120, counts: [100, 100], rule: { state: {} } }, {}, G, { action: 'ride', urgency: 0.1 });
  assert.equal(nav.pathCalls, 0, 'vertical move <= 0.6m should stay held');
  G.time = 12.4; brain.t = 12.4;
  selectRankedRoute(brain, { x: 0, y: 0.8, z: 30 }, { action: 'ride' }, { mode: 'tower', time: 120, counts: [100, 100], rule: { state: {} } }, {}, G, { action: 'ride', urgency: 0.1 });
  assert.ok(nav.pathCalls >= 1, 'vertical move > 0.6m must break hold and repath');

  // Rainmaker carry must skip optional climb candidate
  resetRankedRouteState(brain);
  G.time = 20.0; brain.t = 20.0;
  let climbCalled = false;
  const rmEngine = { mode: 'rainmaker', time: 120, counts: [100, 100], rule: { state: { carrier: '0:0' } } };
  const ok = selectRankedRoute(brain, { x: 0, y: 0, z: 40 }, { action: 'carry' }, rmEngine, {}, G, {
    action: 'carry',
    urgency: 0.1,
    findClimbCandidate: () => { climbCalled = true; return { lowerId: 1, upperId: 2, rise: 2.0 }; },
  });
  assert.equal(ok, true);
  assert.equal(climbCalled, false, 'Rainmaker carry must skip optional climb shortcut');
});

test('ext10-4869779102: finite low floor beside the center spine is not water risk', () => {
  const nav = makeDiamondNav({ length: 40 });
  const actor = makeActor({ slot: 0, x: 0, y: 0, z: 0 });
  const brain = makeBrain(actor, 10);
  // Center spine probes (|x| < 1.3) find a finite dry-dock floor at y=-2,
  // below fallDeathY=-1.45; flanks find y=0. A finite floor is supported
  // ground (actor.js drowning needs -Infinity), so no water penalty may
  // push the bot off the shortest center route.
  const level = { groundHeight: (x) => (Math.abs(x) < 1.3 ? -2 : 0) };
  const G = { time: 10, nav, actors: [actor], level };
  const target = { x: 0, y: 0, z: 40 };
  const ok = selectRankedRoute(brain, target, { pos: [0, 0, 40], action: 'paint' }, { mode: 'zones', time: 200 }, {}, G);
  assert.equal(ok, true);
  assert.equal(brain._rankedAltRoute, false, 'finite low floor must not be scored as water risk');
  assert.equal(brain._rankedRouteKind, 'shortest');

  // Control: floorless sea beside the spine still penalizes the center.
  // Fresh nav: the water-risk mask is cached per NavGraph (WeakMap).
  const seaBrain = makeBrain(actor, 10);
  const seaLevel = { groundHeight: (x) => (Math.abs(x) < 1.3 ? -Infinity : 0) };
  const seaG = { time: 10, nav: makeDiamondNav({ length: 40 }), actors: [actor], level: seaLevel };
  const seaOk = selectRankedRoute(seaBrain, target, { pos: [0, 0, 40], action: 'paint' }, { mode: 'zones', time: 200 }, {}, seaG);
  assert.equal(seaOk, true);
  assert.equal(seaBrain._rankedAltRoute, true, 'floorless sea beside the spine must still divert the route');
});

test('native Ranked planning reuses admitted stock-shooter paths without weakening restricted edges', async () => {
  const f = await fixture({ productionComposition: true, fullRuntime: true, extraExports: `
    export { NavGraph } from './inkwave-public/src/game/nav.js';
    export { selectRankedRoute as composedSelect } from './patches/splatoon3/runtime/ranked/nav-routes.mjs';
  ` });
  const level = { native: true, manifest: { sourceNavigation: { wallApproach: true } } };
  const nav = new f.NavGraph(level, null, { deferBuild: true });
  const edge = { to: 1, cost: 2, type: 'jump', climb: { kind: 'gap-jump' } };
  nav.nodes = [
    { id: 0, x: 0, y: 0, z: 0, zone: -1, nb: [edge, { to: 2, cost: 2, type: 'walk' }] },
    { id: 1, x: 2, y: 0, z: 0, zone: -1, nb: [] },
    { id: 2, x: 1, y: 0, z: 1, zone: -1, nb: [{ to: 1, cost: 2, type: 'walk' }] },
  ];
  nav.nearest = pos => pos.x === 0 ? 0 : 1;
  const G = { nav, level, time: 2 };
  const target = { x: 2, y: 0, z: 0 }, goal = { action: 'defend' }, engine = { mode: 'zones' };
  for (const [weaponId, abilityPoints, expected, searches] of [
    ['shooter', {}, [0, 1], 1],
    ['shooter', { runSpeed: 0 }, [0, 1], 1],
    ['shooter', { runSpeed: 1 }, [0, 2, 1], 2],
    ['dualies', {}, [0, 2, 1], 2],
  ]) {
    const a = { pos: { x: 0, y: 0, z: 0 }, team: 0, weaponId, s3: { abilityPoints } };
    const startStamp = nav._stamp || 0;
    nav.withPathMemo(() => {
      for (let i = 0; i < 2; i++) {
        const brain = { a, t: 2 };
        assert.equal(f.composedSelect(brain, target, goal, engine, {}, G), true);
        assert.deepEqual([...brain.path], expected);
      }
    });
    assert.equal(nav._stamp - startStamp, searches, 'real NavGraph A* count');
    // Rainmaker preserves main’s per-search acceptance callback and therefore
    // the original fresh A* path decision in a certified native graph.
    const rainmakerStart = nav._stamp || 0;
    nav.withPathMemo(() => {
      for (let i = 0; i < 2; i++) {
        const brain = { a, t: 2 };
        assert.equal(f.composedSelect(brain, target, goal, { mode: 'rainmaker' }, {}, G), true);
        assert.deepEqual([...brain.path], expected, 'native eligibility matches the main rule');
      }
    });
    assert.equal(nav._stamp - rainmakerStart, 2, 'Rainmaker keeps main’s uncached route checks');
  }
  // A held native jump must still be discarded if the actor changes to a
  // loadout whose movement was not certified for that pre-baked edge.
  const brain = { a: { pos: { x: 0, y: 0, z: 0 }, team: 0, weaponId: 'shooter' }, t: 2 };
  assert.equal(f.composedSelect(brain, target, goal, engine, {}, G), true);
  brain.a.weaponId = 'dualies';
  brain.t += 1 / 60;
  assert.equal(f.composedSelect(brain, target, goal, engine, {}, G), true);
  assert.deepEqual([...brain.path], [0, 2, 1]);
  // An expired route never wins hysteresis and must not touch its old edges.
  let staleReads = 0;
  nav.nodes.push({ id: 3, get nb() { staleReads++; return [{ to: 4 }]; } }, { id: 4, nb: [] });
  brain.path = [3, 4];
  brain.pi = 1;
  brain.t = brain._rankedRouteHoldUntil + 1;
  assert.equal(f.composedSelect(brain, target, goal, engine, {}, G), true);
  assert.deepEqual([...brain.path], [0, 2, 1]);
  assert.equal(staleReads, 0, 'the expired route was not scanned');
  // An eligible loadout still may not hold a stale route disconnected from
  // this navigation graph (for example, a stale path after graph replacement).
  brain.a.weaponId = 'shooter';
  brain.path = brain._rankedPathRef = [0, 3];
  brain.pi = 1;
  brain.t += 1 / 60;
  assert.equal(f.composedSelect(brain, target, goal, engine, {}, G), true);
  assert.deepEqual([...brain.path], [0, 1]);
});
