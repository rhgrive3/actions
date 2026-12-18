import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import { fixture } from './source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import {
  MAX_ASTAR_PER_TICK,
  getNavTopologyCache,
  consumeAstarBudget,
  remainingAstarBudget,
  resetAstarBudget,
  towerApproachPathFast,
  computeTowerBoardMove,
  computeTowerPoleOrbit,
  isDropEdgeProgressSafe,
  guardWaterEdgeVelocity,
  isLedgeJumpSafe,
} from '../runtime/ranked/nav-reachability.mjs';

const ALL_STAGES = ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch'];

let cachedEnv = null;
async function getEnv() {
  if (cachedEnv) return cachedEnv;
  cachedEnv = await fixture({
    fullRuntime: true,
    productionComposition: true,
    adaptNative: adaptBuildSource,
    adaptRuntime: adaptBuildSource,
    extraExports: `
      export { NavGraph } from './inkwave-public/src/game/nav.js';
      export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
      export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
      export { createRankedStage } from './patches/splatoon3/runtime/ranked/world.mjs';
    `,
  });
  return cachedEnv;
}

test('getNavTopologyCache identifies cargo sink traps, builds < 25ms (warm median), and does not mutate NavGraph across all 5 stages', async () => {
  const f = await getEnv();
  const navs = {};
  for (const stageId of ALL_STAGES) {
    const layout = f.MAP_LAYOUTS[stageId];
    const level = new f.Level(layout, f.map3ArtColliders(layout));
    navs[stageId] = new f.NavGraph(level, new f.Physics(level));
  }
  // Warm up V8 TurboFan & reusable scratch buffers on largest VM-realm NavGraph before timing
  for (let w = 0; w < 2; w++) {
    const kn = navs['kelpline'];
    getNavTopologyCache({ nodes: kn.nodes, valid: kn.valid, validIds: kn.validIds });
  }
  for (const stageId of ALL_STAGES) {
    const nav = navs[stageId];

    const keysBefore = Object.keys(nav).sort();
    const topo = getNavTopologyCache(nav);
    const keysAfter = Object.keys(nav).sort();

    assert.deepEqual(keysAfter, keysBefore, `${stageId}: nav instance must not be mutated`);
    // Controlled repeated benchmark (5 uncached builds, median < 25ms) avoids single-shot GC spikes
    const samples = [];
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      const tmp = getNavTopologyCache({ nodes: nav.nodes, valid: nav.valid, validIds: nav.validIds });
      samples.push(performance.now() - t0);
      assert.equal(tmp.mainSccCount, topo.mainSccCount, `${stageId}: deterministic mainSccCount`);
      assert.equal(tmp.sinkCount, topo.sinkCount, `${stageId}: deterministic sinkCount`);
    }
    samples.sort((a, b) => a - b);
    const medianMs = samples[2];
    assert.ok(medianMs < 25, `${stageId}: topology cache median took ${medianMs.toFixed(2)}ms (samples=${samples.map(x => x.toFixed(2)).join(',')}, expected < 25ms)`);
    assert.equal(topo.hasNonNegativeCosts, true, `${stageId}: static graph costs must be non-negative`);
    assert.ok(topo.mainSccMask instanceof Uint8Array);
    assert.equal(topo.mainSccMask.length, nav.nodes.length);
    assert.ok(topo.mainSccCount > 0, `${stageId}: mainSccCount must be > 0`);

    // Second call must return exact cached WeakMap entry
    assert.strictEqual(getNavTopologyCache(nav), topo, `${stageId}: WeakMap cache hit expected`);

    if (stageId === 'cargo') {
      // Edge collision fixes can invalidate disconnected nodes; a historical
      // raw count is not a topology invariant. Independently traverse the
      // reversed valid graph from the main SCC and check the exact count.
      const incoming = nav.nodes.map(() => []);
      for (const node of nav.nodes) if (nav.valid[node.id]) {
        for (const edge of node.nb) if (nav.valid[edge.to]) incoming[edge.to].push(node.id);
      }
      const reachable = new Uint8Array(nav.nodes.length);
      const todo = [];
      for (const id of nav.validIds) if (topo.mainSccMask[id]) { reachable[id] = 1; todo.push(id); }
      for (let i = 0; i < todo.length; i++) for (const prev of incoming[todo[i]]) {
        if (!reachable[prev]) { reachable[prev] = 1; todo.push(prev); }
      }
      const expectedSinks = nav.validIds.filter(id => !reachable[id]).length;
      assert.ok(expectedSinks > 0, 'cargo still has return-unreachable valid nodes');
      assert.equal(topo.sinkCount, expectedSinks, 'exact sink count on the corrected graph');
      // Independently find all strongly connected components with iterative
      // Kosaraju. Old coordinates may now resolve to a different valid node.
      const visited = new Uint8Array(nav.nodes.length), order = [];
      for (const seed of nav.validIds) {
        if (visited[seed]) continue;
        visited[seed] = 1;
        const stack = [[seed, 0]];
        while (stack.length) {
          const frame = stack[stack.length - 1], edges = nav.nodes[frame[0]].nb;
          if (frame[1] >= edges.length) { order.push(frame[0]); stack.pop(); continue; }
          const next = edges[frame[1]++].to;
          if (nav.valid[next] && !visited[next]) { visited[next] = 1; stack.push([next, 0]); }
        }
      }
      visited.fill(0);
      let largest = [];
      for (let i = order.length - 1; i >= 0; i--) {
        const seed = order[i];
        if (visited[seed]) continue;
        const component = [seed]; visited[seed] = 1;
        for (let j = 0; j < component.length; j++) for (const prev of incoming[component[j]]) {
          if (!visited[prev]) { visited[prev] = 1; component.push(prev); }
        }
        if (component.length > largest.length) largest = component;
      }
      assert.equal(topo.mainSccCount, largest.length, 'largest SCC verified independently');
      const expectedMask = new Uint8Array(nav.nodes.length);
      for (const id of largest) expectedMask[id] = 1;
      assert.deepEqual(topo.mainSccMask, expectedMask, 'exact cargo largest SCC membership');
      for (const [x, y, z] of [[-10.5, 0, -23.5], [-22.5, 0, -15.5], [-20.5, 0, -12.5]]) {
        const nid = nav.nearest({ x, y, z }, 1.5);
        assert.ok(nid >= 0, `cargo historical pocket (${x},${z}) must resolve to a node`);
        assert.equal(topo.mainSccMask[nid], expectedMask[nid], `cargo historical pocket ${nid}: current graph membership`);
      }
    }

    if (stageId === 'halyard') {
      // Central y=5.2 platform under Tower [0, 5.6, 0] is a sourceOnly island outside mainScc
      const nid = nav.nearest({ x: 0, y: 5.6, z: 0 }, 4.2);
      assert.ok(nid >= 0);
      assert.equal(topo.mainSccMask[nid], 0, 'halyard isolated central tower island must have mainSccMask === 0');
    }
  }
});

test('consumeAstarBudget enforces MAX_ASTAR_PER_TICK=4 per quantized tick and resets on next tick', () => {
  assert.equal(MAX_ASTAR_PER_TICK, 4);
  const G = { time: 1.0 };
  resetAstarBudget(G);

  assert.equal(remainingAstarBudget(G), 4);
  assert.equal(consumeAstarBudget(G, 1), true);
  assert.equal(consumeAstarBudget(G, 1), true);
  assert.equal(consumeAstarBudget(G, 1), true);
  assert.equal(consumeAstarBudget(G, 1), true);
  assert.equal(remainingAstarBudget(G), 0);
  // 5th call in same tick must be rejected
  assert.equal(consumeAstarBudget(G, 1), false);

  // Advance by 1 tick (1/60s) -> budget resets
  G.time += 1 / 60;
  assert.equal(remainingAstarBudget(G), 4);
  assert.equal(consumeAstarBudget(G, 2), true);
  assert.equal(remainingAstarBudget(G), 2);
  assert.equal(consumeAstarBudget(G, 3), false);
  assert.equal(consumeAstarBudget(G, 2), true);
  assert.equal(remainingAstarBudget(G), 0);
});

test('towerApproachPathFast finds a valid path on kelpline (11,944 nodes) in < 2ms (warm) and respects nativeTower', async () => {
  const f = await getEnv();
  const layout = f.MAP_LAYOUTS['kelpline'];
  const level = new f.Level(layout, f.map3ArtColliders(layout));
  const physics = new f.Physics(level);
  const nav = new f.NavGraph(level, physics);
  f.G.level = level;
  const stage = f.createRankedStage(f.G, 'tower');
  const midPt = stage.tower.path[Math.floor(stage.tower.path.length / 2)];

  // Warm topology cache once (stage load cost)
  getNavTopologyCache(nav);

  const actor = {
    team: 0,
    pos: { x: midPt[0], y: midPt[1], z: midPt[2] - 12 },
  };
  const halfSize = stage.tower.halfSize || 1.4;

  // Warm call
  const warm = towerApproachPathFast(actor, nav, midPt, halfSize, null, f.G);
  assert.ok(warm && Array.isArray(warm.path) && warm.path.length >= 2, 'kelpline warm approach path must succeed');
  assert.ok(warm.tried <= 4, `tried candidates (${warm.tried}) must be <= 4`);

  // Timed measurement across 10 calls (median/average well under 2ms)
  const t0 = performance.now();
  const runs = 10;
  for (let i = 0; i < runs; i++) {
    const res = towerApproachPathFast(actor, nav, midPt, halfSize, null, f.G);
    assert.ok(res && res.path.length >= 2);
  }
  const avgMs = (performance.now() - t0) / runs;
  assert.ok(avgMs < 2.0, `towerApproachPathFast avg ${avgMs.toFixed(3)}ms on kelpline must be < 2ms`);

  // nativeTower.approach priority check
  const sentinel = { nativeHandled: true };
  const nativeTower = { approach: () => sentinel };
  const delegated = towerApproachPathFast(actor, nav, midPt, halfSize, nativeTower, f.G, { brain: {}, engine: {} });
  assert.strictEqual(delegated, sentinel, 'nativeTower.approach must take precedence when provided');
});

test('computeTowerBoardMove eliminates Bug A dead zone at 1.85m with horizontal lead vector', () => {
  const outMove = { x: 0, y: 0, z: 0 };
  const towerPos = [0, 0.4, 0];
  const towerVel = [0, 0, 1.2];
  const halfSize = 1.4;

  // Old Bug A dead zone: bot standing 1.85m outside tower edge (approachHorizontal <= 0.8)
  const actor = { pos: { x: 1.85, y: 0, z: 0 } };
  const ok = computeTowerBoardMove(actor, towerPos, towerVel, halfSize, 1.85, 0.4, outMove);
  assert.equal(ok, true, 'must return true inside boarding envelope (1.85m <= 2.95m)');
  const mag = Math.hypot(outMove.x, outMove.z);
  assert.ok(Math.abs(mag - 1.0) < 1e-6, `outMove must be normalized (got ${mag})`);
  assert.ok(outMove.x < -0.9, 'must drive inward toward tower center (-x)');
  assert.ok(outMove.z > 0.1, 'must lead moving tower velocity (+z)');

  // Outside boarding envelope (> halfSize + 1.55 = 2.95m) -> returns false
  const farActor = { pos: { x: 4.0, y: 0, z: 0 } };
  assert.equal(computeTowerBoardMove(farActor, towerPos, towerVel, halfSize, 4.0, 0.4, outMove), false);
});

test('computeTowerPoleOrbit resolves Bug B pole occlusion within r_safe=0.87m and returns false when non-contested or LOS clear', () => {
  const towerPos = [0, 0.4, 0];
  const halfSize = 1.4;
  const rSafe = halfSize - 0.38 - 0.15; // 0.87m
  const outMove = { x: 0, y: 0, z: 0 };

  // 1. Non-contested (targetPos === null) -> false (Invariant T4)
  const rider = { team: 0, slot: 0, pos: { x: 0.8, y: 0.4, z: 0 } };
  assert.equal(computeTowerPoleOrbit(rider, towerPos, halfSize, null, null, outMove), false);

  // 2. Contested but LOS clear (both on same side of pole, physics.los = true) -> false (Invariant T4)
  const clearEnemy = [0.75, 0.4, 0.5];
  const clearPhysics = { los: () => true };
  assert.equal(computeTowerPoleOrbit(rider, towerPos, halfSize, clearEnemy, clearPhysics, outMove), false);

  // 3. Contested across central pole (Bug B exact setup: opposite sides of [0, 0.4, 0]) -> tangent orbit!
  const oppositeEnemy = [-0.8, 0.4, 0];
  const ok = computeTowerPoleOrbit(rider, towerPos, halfSize, oppositeEnemy, clearPhysics, outMove);
  assert.equal(ok, true, 'must activate pole orbit when opposing rider is occluded by central pole');
  assert.ok(Math.abs(outMove.z) > 0.4, `expected tangent motion along z, got (${outMove.x}, ${outMove.z})`);

  // 4. Rider near outer edge (rDist = 1.1m > rSafe = 0.87m) -> must pull inward toward center
  const edgeRider = { team: 0, slot: 0, pos: { x: 1.1, y: 0.4, z: 0 } };
  const edgeMove = { x: 0, y: 0, z: 0 };
  assert.equal(computeTowerPoleOrbit(edgeRider, towerPos, halfSize, oppositeEnemy, clearPhysics, edgeMove), true);
  assert.ok(edgeMove.x < -0.2, `rider outside r_safe (${rSafe}m) must be pulled inward (-x), got x=${edgeMove.x}`);
});

test('isDropEdgeProgressSafe blocks early waypoint consumption while falling > 0.45m above drop target', () => {
  const nav = {
    nodes: [
      { id: 0, x: 0, y: 3.0, z: 0, nb: [{ to: 1, type: 'drop', cost: 1.8 }] },
      { id: 1, x: 1, y: 0.0, z: 0, nb: [{ to: 2, type: 'walk', cost: 1.0 }] },
      { id: 2, x: 2, y: 0.0, z: 0, nb: [] },
    ],
    edgeType(u, v) {
      return this.nodes[u]?.nb?.find(e => e.to === v)?.type ?? null;
    },
  };
  const brain = { path: [0, 1, 2], pi: 1 };

  // Airborne 1.5m above landing node -> NOT safe to consume waypoint early
  assert.equal(isDropEdgeProgressSafe(brain, nav, { grounded: false, pos: { x: 1, y: 1.5, z: 0 } }), false);
  // Near landing (0.3m above) -> safe
  assert.equal(isDropEdgeProgressSafe(brain, nav, { grounded: false, pos: { x: 1, y: 0.3, z: 0 } }), true);
  // Grounded -> always safe
  assert.equal(isDropEdgeProgressSafe(brain, nav, { grounded: true, pos: { x: 1, y: 1.5, z: 0 } }), true);
  // Walk edge -> always safe
  assert.equal(isDropEdgeProgressSafe({ path: [0, 1, 2], pi: 2 }, nav, { grounded: false, pos: { x: 2, y: 1.5, z: 0 } }), true);
});

test('computeTowerPoleOrbit assigns opposite angular directions for all 1v1 pairs including 0:0 vs 1:1', () => {
  const towerPos = [0, 0, 0];
  const hs = 1.4;
  const a0 = { team: 0, slot: 0, pos: { x: 0.8, y: 0.4, z: 0 } };
  const a1 = { team: 1, slot: 1, pos: { x: -0.8, y: 0.4, z: 0 } };
  const phys = { los: () => false };
  const out0 = { x: 0, y: 0, z: 0 };
  const out1 = { x: 0, y: 0, z: 0 };
  assert.equal(computeTowerPoleOrbit(a0, towerPos, hs, a1.pos, phys, out0), true);
  assert.equal(computeTowerPoleOrbit(a1, towerPos, hs, a0.pos, phys, out1), true);
  // Angular velocity sign around pole = x * vz - z * vx; opposite signs guarantee closing angle!
  const ang0 = a0.pos.x * out0.z - a0.pos.z * out0.x;
  const ang1 = a1.pos.x * out1.z - a1.pos.z * out1.x;
  assert.ok(ang0 * ang1 < 0, `expected opposite angular directions, got ang0=${ang0}, ang1=${ang1}`);
});

test('guardWaterEdgeVelocity brakes high-speed squid inertia sliding toward water cliff', () => {
  // Cliff at z > 10 is sea (-Infinity); bot at z=9.0 moving at 11.2 m/s toward +Z while turning -X.
  const level = { groundHeight: (x, z) => (z > 10 ? -Infinity : 0) };
  const actor = {
    grounded: true,
    form: 'squid',
    pos: { x: 0, y: 0, z: 9.0 },
    vel: { x: 0, y: 0, z: 11.2 },
    intent: { squid: true },
  };
  const move = { x: -1, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
  const braked = guardWaterEdgeVelocity(actor, move, level, -1.5);
  assert.equal(braked, true);
  assert.equal(actor.intent.squid, false, 'must exit squid for kid-form braking');
  assert.ok(move.z < -0.5, `must steer inland (-Z) against +Z inertia, got move.z=${move.z}`);
});

test('isLedgeJumpSafe blocks dualies dodge-roll misfire during firingT window and off-cliff jumps', () => {
  const level = { groundHeight: (x, z) => (z < -21.2 ? -Infinity : 1.8) };
  const node = { x: 10.5, y: 2.6, z: -20.5 };
  const dualiesActor = {
    pos: { x: 9.6, y: 1.8, z: -20.6 },
    vel: { x: 0, y: 0, z: 0 },
    grounded: true,
    weapon: { kind: 'dualies' },
    weaponRunner: { firingT: 0.25 },
    intent: { fire: false, jump: false, squid: false },
  };
  assert.equal(isLedgeJumpSafe(dualiesActor, { x: 1, y: 0, z: 0 }, node, level, -1.5), false);
  dualiesActor.weaponRunner.firingT = 0;
  assert.equal(isLedgeJumpSafe(dualiesActor, { x: 1, y: 0, z: 0 }, node, level, -1.5), true);
  // Facing off-cliff (-Z) toward water must be rejected
  assert.equal(isLedgeJumpSafe(dualiesActor, { x: 0, y: 0, z: -1 }, node, level, -1.5), false);
});

test('guardWaterEdgeVelocity recovers airborne cliff drift, syncs _rkNavWaterSlowUntil, and respects allowJump', () => {
  const level = { groundHeight: (x, z) => (z < -10 ? -Infinity : 0) };
  const move = { x: 0, y: 0, z: -1, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
  const brain = { _rkNavWaterSlowUntil: 0 };
  const airActor = {
    pos: { x: 0, y: 1.2, z: -9.5 },
    vel: { x: 0, y: 2.0, z: -2.0 },
    grounded: false,
    form: 'squid',
    intent: { squid: true, jump: false },
  };
  const braked = guardWaterEdgeVelocity(airActor, move, level, -1.5, { brain, nowT: 5.0 });
  assert.equal(braked, true);
  assert.equal(airActor.intent.squid, false);
  assert.ok(move.z > 0, 'airborne recovery must steer back toward dry land (+Z)');
  assert.ok(brain._rkNavWaterSlowUntil >= 5.5, 'must extend _rkNavWaterSlowUntil to avoid re-submerge chatter');
  assert.ok(brain._rkNavWaterSurfaceUntil >= 5.6 - 1e-9, 'keeps the transit surfaced so it does not dive straight back in');

  const jumpActor = {
    pos: { x: 0, y: 0, z: -8.0 },
    vel: { x: 0, y: 0, z: -8.0 },
    grounded: true,
    form: 'squid',
    intent: { squid: true, jump: true },
  };
  const jMove = { x: 0, y: 0, z: -1, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
  guardWaterEdgeVelocity(jumpActor, jMove, level, -1.5, { brain, nowT: 6.0, allowJump: true });
  assert.equal(jumpActor.intent.jump, true, 'allowJump=true must preserve intentional jump input');
});

test('R1-regressions: empty nav topology, upward ledge refY, catalog dualies, and low-speed squid guard', () => {
  // 1. Empty nav.nodes does not crash ensureTopoScratch
  const emptyNav = { nodes: [], valid: [], validIds: [] };
  const emptyTopo = getNavTopologyCache(emptyNav);
  assert.equal(emptyTopo.mainSccCount, 0);

  // 2. Upward ledge hop (0.6 < dy <= 1.63) with no lower slab under upper edge is NOT misclassified as water
  const upperOnlyLevel = {
    groundHeight(x, z, yMax) {
      if (z > 0.5 && yMax >= 1.2) return 1.2;
      if (z <= 0.5 && yMax >= 0.0) return 0.0;
      return -Infinity;
    },
  };
  const climber = {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    weapon: { kind: 'shooter' },
    intent: { fire: false },
  };
  const upNode = { x: 0, y: 1.2, z: 0.9 };
  assert.equal(isLedgeJumpSafe(climber, { x: 0, z: 1 }, upNode, upperOnlyLevel, -1.5), true);

  // 3. Catalog dualies (kind: 'catalog', behaviorKind: 'dualies') blocked when firingT > 0
  const catalogDualies = {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    weapon: { kind: 'catalog', behaviorKind: 'dualies', catalogRecord: { family: 'dualies' } },
    weaponRunner: { firingT: 0.2 },
    intent: { fire: false },
  };
  assert.equal(isLedgeJumpSafe(catalogDualies, { x: 0, z: 1 }, { x: 0, y: 0.5, z: 0.9 }, upperOnlyLevel, -1.5), false);

  // 4. Low-speed squid approaching water without immediate 1.3m cliff lets native _edgeGuard handle direction
  const dryNearLevel = {
    groundHeight(x, z) {
      return z >= 1.32 ? -Infinity : 0;
    },
  };
  const slowSquid = {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 2.0 },
    grounded: true,
    form: 'squid',
    intent: { squid: true, jump: false },
  };
  const mv = { x: 0, y: 0, z: 1, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
  const overrode = guardWaterEdgeVelocity(slowSquid, mv, dryNearLevel, -1.5, { nowT: 5 });
  assert.equal(overrode, false, 'must not overwrite native _edgeGuard when only canceling squid >1.3m from water');
  assert.equal(slowSquid.intent.squid, false);
});

test('R2-regression: isLedgeJumpSafe allows dualies jump when firingT=0 even if intent.fire was pre-set', () => {
  const level = { groundHeight: () => 0 };
  const dualiesPreFire = {
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    weapon: { kind: 'dualies' },
    weaponRunner: { firingT: 0 },
    intent: { fire: true },
  };
  assert.equal(isLedgeJumpSafe(dualiesPreFire, { x: 0, z: 1 }, { x: 0, y: 0.5, z: 0.9 }, level, -1.5), true);
});

test('PR2098-regression (#6): Tarjan fallback sinkCount matches fast-path !canReachMain semantics', () => {
  // 8 valid nodes:
  //   0 <-> 1 <-> 2 (mainScc, size 3 <= 8/2 = 4, forcing Tarjan fallback)
  //   3 -> 0 (sourceOnly -> canReachMain)
  //   3 -> 4 (dead-end drop from sourceOnly -> !fwd && !rev, must count as sink)
  //   2 -> 5 (dead-end drop from mainScc -> fwd && !rev, must count as sink)
  //   6 <-> 7 (isolated 2-node component -> !canReachMain, 2 sinks)
  const nodes = [
    { id: 0, nb: [{ to: 1, cost: 1 }] },
    { id: 1, nb: [{ to: 2, cost: 1 }] },
    { id: 2, nb: [{ to: 0, cost: 1 }, { to: 5, cost: 1 }] },
    { id: 3, nb: [{ to: 0, cost: 1 }, { to: 4, cost: 1 }] },
    { id: 4, nb: [] },
    { id: 5, nb: [] },
    { id: 6, nb: [{ to: 7, cost: 1 }] },
    { id: 7, nb: [{ to: 6, cost: 1 }] },
  ];
  const valid = new Uint8Array(8).fill(1);
  const topo = getNavTopologyCache({ nodes, valid, validIds: [0, 1, 2, 3, 4, 5, 6, 7] });
  assert.equal(topo.mainSccCount, 3);
  assert.equal(topo.sinkCount, 4, 'nodes 4, 5, 6, 7 cannot return to mainScc');
});

test('PR2098-regression (#14, #3): Halyard central tower excludes unboardable y=3.8 node and all stages match computeTowerBoardMove', async () => {
  const f = await getEnv();
  const hLayout = f.MAP_LAYOUTS.halyard;
  const hLevel = new f.Level(hLayout, f.map3ArtColliders(hLayout));
  const hNav = new f.NavGraph(hLevel, new f.Physics(hLevel));
  const hStage = f.createRankedStage({ level: hLevel }, 'tower');
  const hTopo = getNavTopologyCache(hNav);
  const mainId = hNav.validIds.find(id => hTopo.mainSccMask[id] === 1);
  const spawnNode = hNav.nodes[mainId];
  const actor = { pos: { x: spawnNode.x, y: spawnNode.y, z: spawnNode.z }, team: 0 };
  const startTowerPos = hStage.tower.path[Math.floor(hStage.tower.path.length / 2)];
  const hRes = towerApproachPathFast(actor, hNav, startTowerPos, hStage.tower.halfSize, false, { level: hLevel, nav: hNav }, {
    jumpHeight: 1.63,
    nodeOnly: true,
  });
  assert.equal(hRes, null, 'Halyard central tower (y=5.6) must not select unboardable y=3.8 lower deck (dy=1.8 > 1.55)');

  // Across all 5 stages, every approach node returned by towerApproachPathFast must pass computeTowerBoardMove
  const scratch = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
  for (const stageId of ALL_STAGES) {
    const layout = f.MAP_LAYOUTS[stageId];
    const level = new f.Level(layout, f.map3ArtColliders(layout));
    const nav = new f.NavGraph(level, new f.Physics(level));
    const stage = f.createRankedStage({ level }, 'tower');
    const stTopo = getNavTopologyCache(nav);
    const mId = nav.validIds.find(id => stTopo.mainSccMask[id] === 1) ?? nav.validIds[0];
    const sn = nav.nodes[mId];
    const a = { pos: { x: sn.x, y: sn.y, z: sn.z }, team: 0 };
    for (const wp of stage.tower.path) {
      const res = towerApproachPathFast(a, nav, wp, stage.tower.halfSize, false, { level, nav }, {
        jumpHeight: 1.63,
        nodeOnly: true,
      });
      if (!res) continue;
      assert.ok(Array.isArray(res.candidates) && res.candidates.length >= 1, `${stageId}: nodeOnly must expose candidates list`);
      for (const cand of res.candidates) {
        const horiz = Math.hypot(wp[0] - cand.node.x, wp[2] - cand.node.z);
        const dy = wp[1] - cand.node.y;
        const ok = computeTowerBoardMove({ pos: cand.node }, wp, null, stage.tower.halfSize, horiz, dy, scratch, level);
        assert.equal(ok, true, `${stageId}: returned tower approach node y=${cand.node.y} for wp y=${wp[1]} (dy=${dy.toFixed(2)}) must satisfy computeTowerBoardMove`);
      }
    }
  }
});

test('PR2098-regression (#14 E2E): Halyard central tower actually boards via wall-climb and advances score count', async () => {
  const { execFileSync } = await import('node:child_process');
  const raw = execFileSync(
    process.execPath,
    [
      '--experimental-vm-modules',
      ...(process.versions.node.startsWith('18.') ? ['--experimental-global-webcrypto'] : []),
      'scripts/benchmarks/ranked-nav-tactics-harness.mjs',
      '--modes', 'tower',
      '--stages', 'halyard',
      '--seconds', '35',
      '--seeds', '1',
      '--no-side-swap',
    ],
    { encoding: 'utf-8', maxBuffer: 8 * 1024 * 1024 },
  );
  const jsonStart = raw.indexOf('{');
  assert.ok(jsonStart >= 0, 'harness must emit JSON summary');
  const summary = JSON.parse(raw.slice(jsonStart));
  const tower = summary.summaryByMode?.tower;
  assert.ok(tower, 'tower mode summary must be present');
  assert.ok(tower.towerRideSecTotal > 0, `Halyard tower must achieve real boarding contact (got towerRideSecTotal=${tower.towerRideSecTotal})`);
  assert.ok(tower.avgScoreProgress > 0, `Halyard tower must advance score count (got avgScoreProgress=${tower.avgScoreProgress})`);
});

test('ext10-4869779102: finite low floor below fallDeathY is supported ground, not water', () => {
  // actor.js drowning requires groundHeight === -Infinity in addition to
  // pos.y < fallDeathY; a dry dock at y=-2 with fallDeathY=-1.45 is safe.
  const lowLevel = { groundHeight: () => -2 };
  const mkMove = () => ({ x: 1, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } });

  const groundedActor = {
    grounded: true, form: 'squid',
    pos: { x: 0, y: -2, z: 0 }, vel: { x: 3, y: 0, z: 0 },
    intent: { squid: true, jump: true },
  };
  const groundedMove = mkMove();
  assert.equal(guardWaterEdgeVelocity(groundedActor, groundedMove, lowLevel, -1.45), false,
    'supported low floor must not trigger water-edge braking');
  assert.deepEqual([groundedMove.x, groundedMove.z], [1, 0], 'move must pass through unchanged on a dry dock');
  assert.equal(groundedActor.intent.squid, true, 'squid form must not be cancelled over a finite low floor');

  const airActor = {
    grounded: false, form: 'kid',
    pos: { x: 0, y: -1, z: 0 }, vel: { x: 3, y: 0, z: 0 },
    intent: { squid: false, jump: true },
  };
  const airMove = mkMove();
  assert.equal(guardWaterEdgeVelocity(airActor, airMove, lowLevel, -1.45), false,
    'airborne over a finite low floor must not trigger water recovery');
  assert.deepEqual([airMove.x, airMove.z], [1, 0]);

  // Control: floorless sea still brakes.
  const seaLevel = { groundHeight: () => -Infinity };
  const seaActor = {
    grounded: true, form: 'squid',
    pos: { x: 0, y: -2, z: 0 }, vel: { x: 3, y: 0, z: 0 },
    intent: { squid: true, jump: true },
  };
  assert.equal(guardWaterEdgeVelocity(seaActor, mkMove(), seaLevel, -1.45), true,
    'floorless sea must still trigger water-edge braking');
});

test('guardWaterEdgeVelocity restores the walking input when it surfaces a slow near-water swim without replacing the move', () => {
  // Water from z > 1.4: the 1.2 + 0.15 * speed look (1.485 m) sees it, the 1.3 m check does not,
  // so the guard only surfaces the bot and keeps its move.
  const level = { groundHeight: (x, z) => (z > 1.4 ? -Infinity : 0) };
  const mk = (x, z) => ({ x, y: 0, z, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } });
  const actor = () => ({ grounded: true, form: 'squid', pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 1.9 }, intent: { squid: true, jump: false } });

  // Swim input scaled this tick from a 0.35 walking input: back to 0.35 on surfacing.
  const brain = { _rkNavWaterSwimRescale: { t: 4, r: 0.35 / 0.175 } };
  const a1 = actor(), m1 = mk(0, 0.175);
  assert.equal(guardWaterEdgeVelocity(a1, m1, level, -1.5, { brain, nowT: 4 }), false);
  assert.equal(a1.intent.squid, false);
  assert.ok(Math.abs(m1.z - 0.35) < 1e-12, `walking input ${m1.z}`);
  assert.equal(brain._rkNavWaterSwimRescale, null);

  // A record from an earlier tick is not applied.
  const old = { _rkNavWaterSwimRescale: { t: 3.9, r: 2 } };
  const m2 = mk(0, 0.175);
  guardWaterEdgeVelocity(actor(), m2, level, -1.5, { brain: old, nowT: 4 });
  assert.equal(m2.z, 0.175);
});
