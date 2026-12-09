import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import {
  isClimbableWallFace,
  getWallClimbIndex,
  findWallClimbCandidate,
  updateRankedWallClimb,
  resetRankedWallClimbState,
} from '../runtime/ranked/nav-wall-climb.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeHeadlessRenderer(THREE) {
  const state = { target: null, viewport: [0, 0, 1024, 1024], scissor: [0, 0, 1024, 1024], scissorTest: false };
  return {
    capabilities: { getMaxAnisotropy: () => 1 },
    getRenderTarget: () => state.target,
    setRenderTarget(t) { state.target = t; },
    getViewport: (o) => o.set(...state.viewport),
    setViewport(...a) { state.viewport = a; },
    getScissor: (o) => o.set(...state.scissor),
    setScissor(...a) { state.scissor = a; },
    getScissorTest: () => state.scissorTest,
    setScissorTest(e) { state.scissorTest = e; },
    getClearColor: (c) => c.setHex(0),
    getClearAlpha: () => 1,
    setClearColor() {},
    clear() {},
    render() {},
    THREE,
  };
}

let _sharedFixturePromise = null;
function getSharedFixture() {
  if (!_sharedFixturePromise) {
    _sharedFixturePromise = fixture({
      fullRuntime: true,
      productionComposition: true,
      realProjectiles: true,
      adaptNative: adaptBuildSource,
      adaptRuntime: adaptBuildSource,
      vmMathRandom: mulberry32(42),
      extraExports: `
        export { BotBrain } from './inkwave-public/src/game/bots.js';
        export { NavGraph } from './inkwave-public/src/game/nav.js';
        export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
        export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
        export { createRankedStage, RankedWorld } from './patches/splatoon3/runtime/ranked/world.mjs';
      `,
    });
  }
  return _sharedFixturePromise;
}

function makeHeadlessPaint(f, level) {
  class HeadlessPaint extends f.PaintSystem {
    _initGPU() {
      this.quads = 0;
      this.dryMesh = { visible: false };
      this._dryU = { uDry: { value: 0 } };
    }
    _pushQuad() {}
    _drawQuads() { this.quads = 0; }
  }
  return new HeadlessPaint(makeHeadlessRenderer(f.THREE), level, { atlasSize: 1024, cell: 0.5 });
}

test('all 5 stages: getWallClimbIndex produces paintable-only edges, zero badAudit, zero NavGraph mutation, and native skip', async () => {
  const f = await getSharedFixture();
  const { G, THREE, PLAYER } = f;

  // Native stage guard: must return null immediately without touching nav.
  assert.equal(getWallClimbIndex({ nodes: [], validIds: [], cells: [] }, { native: true }, {}, PLAYER), null);

  for (const stageId of ['tidewater', 'kelpline', 'halyard', 'cargo', 'scorch']) {
    const layout = f.MAP_LAYOUTS[stageId];
    assert.ok(layout, `layout missing for ${stageId}`);
    const level = new f.Level(layout, f.map3ArtColliders(layout));
    const physics = new f.Physics(level);
    const paint = makeHeadlessPaint(f, level);
    const nav = new f.NavGraph(level, physics);

    // Install Tower collider & paint face to verify tower sides are 100% excluded.
    G.level = level; G.physics = physics; G.paint = paint; G.nav = nav; G.scene = new THREE.Scene();
    const stage = f.createRankedStage(G, 'tower');
    const rw = new f.RankedWorld({ G, THREE, Physics: f.Physics, Hit: f.Hit }, { mode: 'tower' }, stage);

    const beforeNbLengths = nav.nodes.map(n => n.nb.length);
    const index = getWallClimbIndex(nav, level, physics, PLAYER);
    assert.ok(index, `${stageId}: index must be created`);
    assert.ok(index.edges.length > 0, `${stageId}: expected paintable wall climb edges (got ${index.edges.length})`);

    // NavGraph.nodes must remain 100% unmutated.
    for (let i = 0; i < nav.nodes.length; i++) {
      assert.equal(nav.nodes[i].nb.length, beforeNbLengths[i], `${stageId}: nav.nodes[${i}].nb was mutated`);
    }

    // Strict audit: every sample of every edge must be a paintable non-special wall.
    let badAudit = 0;
    for (const e of index.edges) {
      assert.ok(e.rise > 1.25 && e.rise <= 4.5, `${stageId}: rise out of bounds (${e.rise})`);
      assert.ok(e.samples.length >= 2, `${stageId}: samples < 2`);
      for (const s of e.samples) {
        const fc = level.faces[s.face];
        const bl = level.blocks[s.block];
        if (!fc || !bl || !fc.wall || !fc.paintable || !fc.atlas
          || !bl.solid || bl.grate || bl.rail || bl.roof || bl.perch || bl.hidden
          || bl.tag === 'ranked-tower' || bl.tag === 'ranked-tower-pole') {
          badAudit++;
        }
      }
    }
    assert.equal(badAudit, 0, `${stageId}: found ${badAudit} invalid wall samples`);

    // Caching check: second call returns exact same index instance.
    assert.equal(getWallClimbIndex(nav, level, physics, PLAYER), index, `${stageId}: cache miss`);
    rw.dispose();
  }
});

test('halyard Tower starting high platform (y=5.2m) is reachable via verified paintable wall climb candidate', async () => {
  const f = await getSharedFixture();
  const { THREE, PLAYER } = f;
  const layout = f.MAP_LAYOUTS.halyard;
  const level = new f.Level(layout, f.map3ArtColliders(layout));
  const physics = new f.Physics(level);
  makeHeadlessPaint(f, level);
  const nav = new f.NavGraph(level, physics);

  const index = getWallClimbIndex(nav, level, physics, PLAYER);
  const topNodeId = nav.nearest(new THREE.Vector3(0, 5.6, 0), 4.2);
  const topNode = nav.nodes[topNodeId];
  assert.ok(topNode && topNode.y >= 4.8, 'expected halyard y=5.2m tower start node');

  const islandClimbs = index.edges.filter(e => Math.hypot(e.upper[0], e.upper[2]) < 5 && e.upper[1] >= 4.8);
  assert.ok(islandClimbs.length >= 4, `expected >= 4 paintable climb edges onto halyard center platform, got ${islandClimbs.length}`);

  const lowerStartId = nav.nearest(new THREE.Vector3(-0.5, 3.8, -3.5), 1.0);
  const candidate = findWallClimbCandidate(nav, level, physics, PLAYER, lowerStartId, topNodeId, 12);
  assert.ok(candidate, 'expected findWallClimbCandidate to locate a paintable wall climb onto halyard center');
  assert.ok(candidate.upper[1] >= 4.8, `expected candidate upper y >= 4.8, got ${candidate.upper[1]}`);
});

test('unpaintable walls, grates, rails, roofs, perches, noPaint faces, and tower sides are strictly rejected', () => {
  const mockLevel = {
    faces: [
      { wall: true, paintable: true, atlas: {} },   // 0: valid paintable wall
      { wall: true, paintable: false, atlas: null }, // 1: noPaint / unpaintable wall
      { wall: false, paintable: true, atlas: {} },  // 2: floor (not wall)
      { wall: true, paintable: true, atlas: null }, // 3: missing atlas
    ],
    blocks: [
      { solid: true, grate: false, rail: false, roof: false, perch: false, hidden: false, tag: null },
      { solid: true, grate: true, rail: false, roof: false, perch: false, hidden: false, tag: 'grate' },
      { solid: true, grate: false, rail: true, roof: false, perch: false, hidden: false, tag: 'rail' },
      { solid: true, grate: false, rail: false, roof: true, perch: false, hidden: false, tag: 'roof' },
      { solid: true, grate: false, rail: false, roof: false, perch: true, hidden: false, tag: 'perch' },
      { solid: true, grate: false, rail: false, roof: false, perch: false, hidden: true, tag: 'prop' },
      { solid: true, grate: false, rail: false, roof: false, perch: false, hidden: false, tag: 'ranked-tower' },
      { solid: true, grate: false, rail: false, roof: false, perch: false, hidden: false, tag: 'ranked-tower-pole' },
    ],
  };

  assert.equal(isClimbableWallFace(mockLevel, 0, 0, true), true);
  assert.equal(isClimbableWallFace(mockLevel, 0, 1, true), false, 'unpaintable/noPaint face rejected');
  assert.equal(isClimbableWallFace(mockLevel, 0, 2, true), false, 'non-wall face rejected');
  assert.equal(isClimbableWallFace(mockLevel, 0, 3, true), false, 'missing atlas rejected');
  for (let b = 1; b < mockLevel.blocks.length; b++) {
    assert.equal(isClimbableWallFace(mockLevel, b, 0, true), false, `special block ${mockLevel.blocks[b].tag} rejected`);
  }
});

test('real physics E2E (fail-before -> pass-after): unpainted wall -> paint -> verify ink -> squid climb -> ledge pop landing', async () => {
  const f = await getSharedFixture();
  const { G, THREE, PLAYER } = f;
  const layout = f.MAP_LAYOUTS.tidewater;
  const level = new f.Level(layout, f.map3ArtColliders(layout));
  const physics = new f.Physics(level);
  const nav = new f.NavGraph(level, physics);

  // Pick a clean representative paintable wall climb edge (height ~1.8m-3.0m) on tidewater.
  const paintInit = makeHeadlessPaint(f, level);
  const index = getWallClimbIndex(nav, level, physics, PLAYER);
  const edge = index.edges.find(e => e.rise >= 1.6 && e.rise <= 3.0) || index.edges[0];
  assert.ok(edge, 'expected a paintable wall climb edge on tidewater');

  function runScenario(weaponId, useWallClimb) {
    G.level = level;
    G.physics = physics;
    G.nav = nav;
    G.scene = new THREE.Scene();
    G.camera = { position: new THREE.Vector3(0, 24, 0) };
    G.time = 0;
    G.actors = [];
    G.projectiles = new f.Projectiles(G.scene);
    G.projectiles.clear();
    G.paint = makeHeadlessPaint(f, level);
    G.match = {
      mode: 'zones', opts: {}, state: 'playing', duration: 300, time: 300,
      actors: G.actors, playing: () => true, canRespawn: () => true,
    };

    const a = f.make(weaponId);
    delete a._integrate; delete a._finishFrame; delete a._spawnBarrier;
    a.team = 0; a.slot = 0; a.nid = '0:0'; a.isBot = true; a.alive = true; a.form = 'kid';
    const startX = edge.paintStance[0];
    const startY = edge.paintStance[1];
    const startZ = edge.paintStance[2];
    const faceYaw = Math.atan2(-edge.normal[0], -edge.normal[2]);
    a.spawnAt(new THREE.Vector3(startX, startY, startZ), faceYaw);
    a.invuln = 0; a.kidT = 5;
    if (a.character) {
      a.character.actor = a;
      a.character.update = () => {};
      a.character.getMuzzle = (out) =>
        out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
    }

    const brain = new f.BotBrain(a, 'normal');
    a.bot = brain;
    brain.path = [edge.lowerId, edge.upperId];
    brain.pi = 1;
    if (useWallClimb) {
      brain._rankedClimbLeg = { edge, upperIndex: 1 };
    }

    const STEP = 1 / 60;
    let sawClimbing = false;
    let landedTop = false;
    let maxY = a.pos.y;
    for (let tick = 0; tick < 360; tick++) {
      G.time = tick * STEP;
      brain.t = G.time;
      if (useWallClimb) {
        updateRankedWallClimb(brain, G, STEP, PLAYER);
        stabilizeBotForm(a, STEP, false, G);
      } else {
        // Baseline failure mode: squid into unpainted wall without painting.
        a.intent.squid = true;
        a.intent.fire = false;
        a.intent.jump = false;
        a.intent.move.set(-edge.normal[0], 0, -edge.normal[2]);
        stabilizeBotForm(a, STEP, false, G);
      }
      a.update(STEP);
      G.projectiles.update(STEP);
      G.paint.advanceSimulation(STEP);
      if (a.climbing) sawClimbing = true;
      if (a.pos.y > maxY) maxY = a.pos.y;
      if (a.grounded && a.pos.y >= edge.upper[1] - 0.35 && Math.hypot(a.pos.x - edge.upper[0], a.pos.z - edge.upper[2]) < 1.2) {
        landedTop = true;
        // Run one more controller tick to verify clean state reset on arrival.
        if (useWallClimb) updateRankedWallClimb(brain, G, STEP, PLAYER);
        break;
      }
    }
    return { sawClimbing, landedTop, maxY, finalY: a.pos.y, active: !!brain._rankedWallClimbActive, intentFlag: !!brain._navClimbIntent };
  }

  // Fail-before: without wall-climb controller, bot never attaches or reaches top of unpainted wall.
  const before = runScenario('shooter', false);
  assert.equal(before.sawClimbing, false, 'fail-before: unpainted wall must not allow climbing');
  assert.equal(before.landedTop, false, 'fail-before: bot must not reach top without painting');

  // Pass-after: across multiple weapon families, bot paints wall -> climbs -> ledge-pops -> lands cleanly on top.
  for (const wid of ['shooter', 'charger', 'roller']) {
    const after = runScenario(wid, true);
    assert.equal(after.sawClimbing, true, `pass-after (${wid}): expected actor.climbing === true`);
    assert.equal(after.landedTop, true, `pass-after (${wid}): expected landing on top (maxY=${after.maxY.toFixed(2)}, target=${edge.upper[1].toFixed(2)})`);
    assert.equal(after.active, false, `pass-after (${wid}): active flag must clear after landing`);
    assert.equal(after.intentFlag, false, `pass-after (${wid}): climb intent flag must clear after landing`);
  }
});

test('incidental climbing guard prevents 1-tick drop and abort blacklists persistently unpainted wall', async () => {
  const f = await getSharedFixture();
  const { THREE } = f;

  // 1. Incidental wall cling with higher next waypoint -> holds squid + -wallN cleanly.
  const makeFakeBrain = (climbing, nextY) => {
    const a = {
      alive: true, climbing, grounded: !climbing, ink: 100, team: 0, lastDamage: 9,
      pos: new THREE.Vector3(0, 0, 0), wallN: new THREE.Vector3(0, 0, 1),
      yaw: 0, aimYaw: 0, aimPitch: 0, aimPoint: new THREE.Vector3(),
      intent: { move: new THREE.Vector3(), fire: true, squid: false, jump: false, sub: false, special: false },
      weapon: { kind: 'shooter', range: 12 },
    };
    return { a, t: 10, path: [0, 1], pi: 1, noProg: 0, repath: 0 };
  };

  const fakeG = {
    level: { native: false },
    nav: { nodes: [{ id: 0, x: 0, y: 0, z: 0 }, { id: 1, x: 0, y: 2.0, z: -1 }] },
    paint: { sample: () => 0 },
    physics: { raycast: (_o, _d, _m, out) => { out.hit = false; return out; } },
  };

  const bUp = makeFakeBrain(true, 2.0);
  const handledUp = updateRankedWallClimb(bUp, fakeG, 1 / 60);
  assert.equal(handledUp, true);
  assert.equal(bUp.a.intent.squid, true);
  assert.equal(bUp.a.intent.fire, false);
  assert.ok(bUp.a.intent.move.z < -0.9, 'pushes into wall (-wallN)');

  // 2. Incidental wall cling with flat next waypoint -> detaches cleanly along +wallN.
  fakeG.nav.nodes[1].y = 0;
  const bFlat = makeFakeBrain(true, 0);
  const handledFlat = updateRankedWallClimb(bFlat, fakeG, 1 / 60);
  assert.equal(handledFlat, true);
  assert.equal(bFlat.a.intent.squid, false);
  assert.ok(bFlat.a.intent.move.z > 0.9, 'detaches away from wall (+wallN)');

  // 3. Persistent unpainted wall (enemy repaint simulation) -> aborts within PAINT_PHASE_TIMEOUT and blacklists edge for 8s.
  const fakeEdge = {
    id: 77, lowerId: 0, upperId: 1,
    lower: [0, 0, 0], upper: [0, 2.2, -1], rise: 2.2, cost: 8,
    wallPoint: [0, 0.3, -0.5], normal: [0, 0, 1], spine: [0, 0, -0.08],
    paintStance: [0, 0, 1.5], stanceDist: 2.0, upperGrate: false,
    samples: [{ point: [0, 0.5, -0.5], face: 0, block: 0, u: 0.5, v: 0.5 }],
  };
  const bAbort = makeFakeBrain(false, 2.2);
  bAbort.a.pos.set(0, 0, 1.5);
  bAbort._rankedClimbLeg = { edge: fakeEdge, upperIndex: 1 };
  let aborted = false;
  for (let i = 0; i < 160; i++) {
    bAbort.t += 1 / 60;
    const owned = updateRankedWallClimb(bAbort, fakeG, 1 / 60);
    if (!owned && !bAbort._rankedWallClimb) { aborted = true; break; }
  }
  assert.equal(aborted, true, 'must abort when wall paint never succeeds');
  assert.ok(bAbort._rankedClimbBlacklist?.get(77) > bAbort.t, 'failed edge must be blacklisted');

  resetRankedWallClimbState(bAbort);
  assert.equal(bAbort._rankedWallClimbActive, false);
  assert.equal(bAbort._navClimbIntent, false);
});

test('preserveCooldown prevents 30Hz accidental-climb flapping, height guard blocks cross-floor hijack, and low ink skips blacklist', () => {
  const brain = {
    _accidentalClimbCd: 0.65,
    _rankedWallClimb: { phase: 'PAINT_WALL' },
    _rankedClimbLeg: { edge: { id: 1 } },
    _rankedWallClimbActive: true,
    _navClimbIntent: true,
  };
  resetRankedWallClimbState(brain, true);
  assert.equal(brain._rankedWallClimbActive, false);
  assert.equal(brain._accidentalClimbCd, 0.65, 'preserveCooldown=true must keep _accidentalClimbCd');
  resetRankedWallClimbState(brain, false);
  assert.equal(brain._accidentalClimbCd, 0, 'preserveCooldown=false (death) must reset _accidentalClimbCd');

  // Cross-floor hijack check: actor is 2.5m above edge.lower -> must not hijack control
  const edge = {
    id: 77,
    lowerId: 1,
    upperId: 2,
    lower: [0, 0, 0],
    upper: [0, 2.0, -1],
    wallPoint: [0, 0.5, -0.5],
    normal: [0, 0, 1],
    spine: [0, 0, -0.1],
    paintStance: [0, 0, 1.5],
    stanceDist: 1.5,
    upperGrate: false,
    samples: [{ point: [0, 0.6, -0.5], face: 0, block: 0, u: 0.5, v: 0.5 }],
  };
  const mkMove = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } });
  const hiBrain = {
    a: {
      alive: true, grounded: true, climbing: false, form: 'kid', team: 0, ink: 50,
      pos: { x: 0, y: 2.5, z: 1.0 }, yaw: 0, aimYaw: 0, aimPitch: 0,
      weapon: { kind: 'shooter', range: 12 },
      intent: { fire: false, squid: false, jump: false, sub: false, special: false, move: mkMove() },
    },
    _rankedClimbLeg: { edge, upperIndex: 1 },
    _rankedClimbBlacklist: new Map(),
  };
  const G = {
    time: 10.0,
    level: { native: false, groundHeight: () => 0 },
    paint: { sample: () => 0 },
  };
  assert.equal(updateRankedWallClimb(hiBrain, G, 1 / 60, { fallDeathY: -1.45 }), false);
  assert.equal(hiBrain._rankedWallClimbActive, false);

  // Low ink (<8) arrival must abort cleanly WITHOUT blacklisting the climbable wall
  hiBrain.a.pos.y = 0.0;
  hiBrain.a.ink = 5;
  assert.equal(updateRankedWallClimb(hiBrain, G, 1 / 60, { fallDeathY: -1.45 }), false);
  assert.equal(hiBrain._rankedClimbBlacklist.has(77), false, 'low-ink arrival must not blacklist a valid wall');
});

test('R1-regressions: Case A incidental detach checks _edgeGuard before keeping squid & getWallClimbIndex respects atlas state', () => {
  const mkVec = (x = 0, y = 0, z = 0) => ({ x, y, z, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } });
  const level = {
    native: false,
    faces: [{ atlas: null, paintable: true }],
    groundHeight() { return 0; },
  };
  const actor = {
    alive: true,
    pos: { x: 0, y: 1, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    climbing: true,
    form: 'squid',
    grounded: false,
    wallN: { x: 0, y: 0, z: 1 },
    intent: { fire: false, sub: false, special: false, jump: false, squid: true, move: mkVec() },
  };
  const brain = {
    a: actor,
    t: 1,
    _edgeGuard(_a, mv) {
      // Simulate water behind the wall forcing 90-degree tangent deflection
      mv.set(1, 0, 0);
    },
  };
  const G = { level, nav: null, physics: null, time: 1 };
  const handled = updateRankedWallClimb(brain, G, 1 / 60, { fallDeathY: -1.45 });
  assert.equal(handled, true);
  assert.equal(actor.intent.squid, false, 'must drop squid when _edgeGuard deflects away from climbDetachDot');

  // getWallClimbIndex must not return stale requireAtlas=false cache after faces gain atlas
  const nav = {
    nodes: [{ id: 0, x: 0, y: 0, z: 0, nb: [] }],
    validIds: [0],
    valid: [1],
    cells: new Map(),
  };
  const idxNoAtlas = getWallClimbIndex(nav, level, {}, {});
  assert.equal(idxNoAtlas.requireAtlas, false);
  level.faces[0].atlas = {};
  const idxWithAtlas = getWallClimbIndex(nav, level, {}, {});
  assert.equal(idxWithAtlas.requireAtlas, true);
});
