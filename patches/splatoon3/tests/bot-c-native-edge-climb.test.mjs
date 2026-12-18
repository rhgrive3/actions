// Behavioral regression tests for Team C:
// 1. native-bot-support: specialActive / superJumpState / squidSpawn / towerBoarding early return
// 2. _edgeGuard: side hysteresis & velocity-side preference (symmetry at 30/60/120Hz, 0 falls)
// 3. nav-wall-climb: liveWallUnpainted top-lip / unpaintable-face guard + roller tall-wall pitch lead
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from './source-fixture.mjs';
import {
  getWallClimbIndex,
  updateRankedWallClimb,
} from '../runtime/ranked/nav-wall-climb.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeHeadlessRenderer(THREE) {
  const state = { target: null, viewport: [0, 0, 1024, 1024], scissor: [0, 0, 1024, 1024], scissorTest: false };
  return {
    capabilities: { getMaxAnisotropy: () => 1 },
    getRenderTarget: () => state.target, setRenderTarget(t) { state.target = t; },
    getViewport: (o) => o.set(...state.viewport), setViewport(...a) { state.viewport = a; },
    getScissor: (o) => o.set(...state.scissor), setScissor(...a) { state.scissor = a; },
    getScissorTest: () => state.scissorTest, setScissorTest(e) { state.scissorTest = e; },
    getClearColor: (c) => c.setHex(0), getClearAlpha: () => 1,
    setClearColor() {}, clear() {}, render() {}, THREE,
  };
}

function makeHeadlessPaint(f, level) {
  class HeadlessPaint extends f.PaintSystem {
    _initGPU() { this.quads = 0; this.dryMesh = { visible: false }; this._dryU = { uDry: { value: 0 } }; }
    _pushQuad() {}
    _drawQuads() { this.quads = 0; }
  }
  return new HeadlessPaint(makeHeadlessRenderer(f.THREE), level, { atlasSize: 1024, cell: 0.5 });
}

let _shared = null;
function getShared() {
  if (!_shared) {
    _shared = fixture({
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
        export { nativeSourceTravelInput, nativeOpenFloorPassed } from './patches/native-stages/runtime/native-bot-support.mjs';
        export { installMainWeaponCatalogRuntime } from './patches/splatoon3/runtime/main-weapon-catalog.mjs';
      `,
    }).then((f) => {
      const profile = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'patches/splatoon3/profile.json'), 'utf8'));
      f.installMainWeaponCatalogRuntime(f, profile);
      return f;
    });
  }
  return _shared;
}

test('nativeSourceTravelInput and nativeOpenFloorPassed yield to specialActive, superJumpState, squidSpawn, and towerBoarding', async () => {
  const f = await getShared();
  const { G, nativeSourceTravelInput, nativeOpenFloorPassed } = f;
  const nodes = [];
  for (let iz = 0; iz < 5; iz++) {
    for (let ix = 0; ix < 5; ix++) nodes.push({ id: iz * 5 + ix, x: ix, y: 0, z: iz, ix, iz, nb: [] });
  }
  for (const n of nodes) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const x = n.ix + dx, z = n.iz + dz;
        if (x < 0 || z < 0 || x > 4 || z > 4) continue;
        n.nb.push({ to: z * 5 + x, cost: Math.hypot(dx, dz), type: 'walk' });
      }
    }
  }
  const prevLevel = G.level, prevNav = G.nav;
  G.level = { ...prevLevel, native: true };
  G.nav = { nodes, step: 1, edgeType: () => 'walk' };
  try {
    for (const [label, setupState] of [
      ['specialActive', (a) => { a.specialActive = { id: 'krakenRoyale', phase: 'active' }; }],
      ['superJumpState', (a) => { a.superJumpState = { phase: 'flight' }; }],
      ['squidSpawn', (a) => { a.s3 = { ...(a.s3 || {}), squidSpawn: { active: true } }; }],
      ['towerBoarding', (a, b) => { b._nativeTowerBoarding = { phase: 'hop' }; }],
    ]) {
      const a = f.make('shooter');
      const b = new f.BotBrain(a, 'normal');
      a.bot = b; a.alive = true; a.grounded = true;
      b.path = [11, 12]; b.pi = 1; b.target = null; // route end -> cautiousSourceTurn === true
      a.pos.set(1.2, 0, 2); a.vel.set(6, 0, 0);
      a.intent.squid = true; a.intent.move.set(1, 0, 0);
      setupState(a, b);
      nativeSourceTravelInput(b, G);
      assert.equal(a.intent.squid, true, `${label}: must not clear squid intent`);
      assert.ok(a.intent.move.length() > 0.99, `${label}: must not clamp move intent (${a.intent.move.length()})`);

      // Also check nativeOpenFloorPassed does not advance pi while special/state owns actor
      b.path = [11, 12, 13]; b.pi = 1;
      a.pos.set(2.8, 0, 2.1);
      assert.equal(nativeOpenFloorPassed(G, a, nodes[12], b), false, `${label}: nativeOpenFloorPassed must return false`);
    }
  } finally {
    G.level = prevLevel; G.nav = prevNav;
  }
});

test('_edgeGuard mirror L-catwalk turns are symmetric with 0 flips and 0 falls across 30/60/120Hz', async () => {
  const f = await getShared();
  const { G, THREE } = f;
  const run = (signZ, hz) => {
    const prevLevel = G.level;
    const groundFn = (x, z) => (
      (x >= -1 && x <= 10.0 && Math.abs(z) <= 0.8)
      || (x >= 8.4 && x <= 10.0 && signZ * z >= -0.8 && signZ * z <= 14)
    ) ? 0 : -Infinity;
    G.level = { ...prevLevel, native: false, groundHeight: groundFn };
    try {
      const a = f.make('shooter');
      a.pos.set(0, 0, 0); a.vel.set(0, 0, 0); a.grounded = true; a.form = 'squid';
      const brain = new f.BotBrain(a, 'normal');
      a.bot = brain; brain.path = [0]; brain.mode = 'paint';
      const dt = 1 / hz, steps = Math.round(8 * hz);
      const move = new THREE.Vector3();
      let flips = 0, falls = 0, prevSign = 0, arrivedAt = -1;
      for (let i = 0; i < steps; i++) {
        brain.t += dt;
        const dx = 9.2 - a.pos.x, dz = signZ * 12 - a.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.6) { arrivedAt = i * dt; break; }
        move.set(dx / (dist || 1), 0, dz / (dist || 1));
        const yaw = Math.atan2(move.x, move.z);
        brain.mvYaw = brain.mvYaw ?? yaw;
        brain._tail(dt, move, yaw, 0, 6, true);
        const it = a.intent.move;
        const ml = Math.hypot(it.x, it.z);
        if (ml >= 0.05) {
          const cross = move.x * it.z - move.z * it.x;
          const sign = Math.abs(cross) > 0.15 ? (cross > 0 ? 1 : -1) : 0;
          if (sign !== 0 && prevSign !== 0 && sign !== prevSign) flips++;
          if (sign !== 0) prevSign = sign;
        }
        const rate = ml > 0.05 ? 10 : 12;
        a.vel.x += (it.x * 8.5 - a.vel.x) * (1 - Math.exp(-rate * dt));
        a.vel.z += (it.z * 8.5 - a.vel.z) * (1 - Math.exp(-rate * dt));
        a.pos.x += a.vel.x * dt; a.pos.z += a.vel.z * dt;
        if (groundFn(a.pos.x, a.pos.z, a.pos.y) === -Infinity) { falls++; break; }
      }
      return { arrivedAt, flips, falls };
    } finally {
      G.level = prevLevel;
    }
  };

  for (const hz of [30, 60, 120]) {
    const pos = run(1, hz);
    const neg = run(-1, hz);
    assert.equal(pos.falls, 0, `${hz}Hz +Z: 0 falls`);
    assert.equal(neg.falls, 0, `${hz}Hz -Z: 0 falls`);
    assert.ok(pos.arrivedAt > 0 && neg.arrivedAt > 0, `${hz}Hz: both directions arrive`);
    assert.equal(pos.flips, 0, `${hz}Hz +Z: 0 flips`);
    assert.equal(neg.flips, 0, `${hz}Hz -Z: 0 flips (BASE had 10 flips at 60Hz)`);
    assert.ok(Math.abs(pos.arrivedAt - neg.arrivedAt) <= 1 / hz + 1e-6, `${hz}Hz: symmetric arrival times (${pos.arrivedAt} vs ${neg.arrivedAt})`);
  }
});

test('nav-wall-climb: liveWallUnpainted does not drop bot on unpainted top lip / unpaintable upper trim', () => {
  // Synthetic climb right below top ledge (upper.y = 3.0):
  // All edge.samples (0.3..2.92) are painted own ink, but ray at y+0.85 hits y=2.99 (above samples) or unpaintable trim at y=3.02.
  const edge = {
    id: 7, lowerId: 0, upperId: 1,
    lower: [0, 0, 0], upper: [0, 3.0, -1], rise: 3.0,
    wallPoint: [0, 0.3, -0.5], normal: [0, 0, 1], spine: [0, 0, -0.08],
    paintStance: [0, 0, 1.8], stanceDist: 2.3, upperGrate: false,
    samples: [
      { point: [0, 0.3, -0.5], face: 0, block: 0, u: 0.5, v: 0.1 },
      { point: [0, 2.92, -0.5], face: 0, block: 0, u: 0.5, v: 0.9 },
    ],
  };
  for (const [label, hitY, paintable] of [
    ['unpainted top lip at upper.y - 0.01', 2.99, true],
    ['unpaintable upper curb at upper.y + 0.02', 3.02, false],
    ['unpaintable mid-wall trim', 2.50, false],
  ]) {
    const a = {
      alive: true, team: 0, ink: 100, grounded: false, climbing: true, form: 'squid',
      pos: { x: 0, y: hitY - 0.85, z: -0.08 },
      wallN: { x: 0, y: 0, z: 1 },
      intent: { fire: false, squid: true, jump: false, sub: false, special: false, move: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } } },
      weapon: { kind: 'shooter', range: 12 },
    };
    const brain = {
      a, t: 1.0, path: [0, 1], pi: 1, noProg: 0,
      _rankedClimbLeg: { edge, upperIndex: 1 },
      _rankedWallClimb: { edge, phase: 'SWIM_CLIMB', totalT: 0.8, paintT: 0.2, approachT: 0, stallT: 0, mantleT: 0, lastY: a.pos.y, wasClimbing: true, repaintCount: 0, swimEntered: true },
    };
    const G = {
      time: 1.0,
      level: {
        native: false,
        faces: [
          { wall: true, paintable: true, atlas: {} },
          { wall: true, paintable, atlas: paintable ? {} : null },
        ],
        blocks: [{ solid: true, grate: false, rail: false, roof: false, perch: false, hidden: false, tag: null }],
        groundHeight: () => 0,
      },
      paint: { sample: (face) => (face === 0 ? 1 : 0) },
      physics: {
        raycast(origin, dir, dist, out) {
          out.hit = true;
          out.face = Math.abs(origin.y - hitY) < 0.02 ? 1 : 0;
          out.block = 0;
          out.point.set(0, origin.y, -0.5);
          out.normal.set(0, 0, 1);
          out.u = 0.5; out.v = 0.99;
        },
      },
    };
    updateRankedWallClimb(brain, G, 1 / 60, { radius: 0.38 });
    assert.equal(brain._rankedWallClimb.phase, 'SWIM_CLIMB', `${label}: must stay in SWIM_CLIMB without dropping`);
    assert.equal(a.intent.squid, true, `${label}: must keep squid=true`);
    assert.equal(brain._rankedWallClimb.repaintCount, 0, `${label}: must not burn repaintCount`);
  }
});

test('nav-wall-climb: roller climbs tall walls on halyard (3.20m) and tidewater (3.70m) without PAINT_PHASE_TIMEOUT', async () => {
  const f = await getShared();
  const { G, THREE, PLAYER } = f;
  for (const [stageId, minRise] of [['halyard', 3.15], ['tidewater', 3.65]]) {
    const layout = f.MAP_LAYOUTS[stageId];
    const level = new f.Level(layout, f.map3ArtColliders(layout));
    const physics = new f.Physics(level);
    makeHeadlessPaint(f, level);
    const nav = new f.NavGraph(level, physics);
    const index = getWallClimbIndex(nav, level, physics, PLAYER);
    const edge = index.edges.find(e => e.rise >= minRise);
    assert.ok(edge, `${stageId}: expected tall edge >= ${minRise}m`);

    G.level = level; G.physics = physics; G.nav = nav;
    G.scene = new THREE.Scene(); G.camera = { position: new THREE.Vector3(0, 24, 0) };
    G.time = 0; G.actors = []; G.projectiles = new f.Projectiles(G.scene); G.projectiles.clear();
    G.paint = makeHeadlessPaint(f, level);
    G.match = { mode: 'zones', opts: {}, state: 'playing', duration: 300, time: 300, actors: G.actors, playing: () => true, canRespawn: () => true };

    const a = f.make('roller');
    delete a._integrate; delete a._finishFrame; delete a._spawnBarrier;
    a.team = 0; a.slot = 0; a.nid = '0:0'; a.isBot = true; a.alive = true; a.form = 'kid';
    a.spawnAt(new THREE.Vector3(...edge.paintStance), Math.atan2(-edge.normal[0], -edge.normal[2]));
    a.invuln = 0; a.kidT = 5;
    if (a.character) {
      a.character.actor = a; a.character.update = () => {};
      a.character.getMuzzle = (out) => out.copy(a.pos).add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(a.aimDir, 0.3);
    }
    const brain = new f.BotBrain(a, 'normal');
    a.bot = brain; brain.path = [edge.lowerId, edge.upperId]; brain.pi = 1;
    brain._rankedClimbLeg = { edge, upperIndex: 1 };

    let landed = false;
    for (let tick = 0; tick < 360; tick++) {
      G.time = tick / 60; brain.t = G.time;
      updateRankedWallClimb(brain, G, 1 / 60, PLAYER);
      stabilizeBotForm(a, 1 / 60, false, G);
      a.update(1 / 60); G.projectiles.update(1 / 60); G.paint.advanceSimulation(1 / 60);
      if (a.grounded && a.pos.y >= edge.upper[1] - 0.35 && Math.hypot(a.pos.x - edge.upper[0], a.pos.z - edge.upper[2]) < 1.2) {
        landed = true;
        break;
      }
    }
    assert.equal(landed, true, `${stageId} rise=${edge.rise.toFixed(2)}m: roller must paint and summit`);
  }
});

test('nav-wall-climb: zero Math.random() inside ranked/nav-wall-climb.mjs', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'patches/splatoon3/runtime/ranked/nav-wall-climb.mjs'), 'utf8');
  assert.equal(src.includes('Math.random'), false, 'ranked/* must not call Math.random()');
});
