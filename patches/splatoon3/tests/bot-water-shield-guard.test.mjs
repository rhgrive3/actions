// Stage x rule audit fixes (2026-12-19): the non-ranked water-edge brake and
// the Rainmaker shield avoidance applied after every bot update.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installRankedBots, avoidRainmakerShield } from '../runtime/ranked/bots.mjs';
import { guardWaterEdgeVelocity } from '../runtime/ranked/nav-reachability.mjs';
import { fixture } from './source-fixture.mjs';

const vec = (x = 0, y = 0, z = 0) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });

function turfBot({ traversal = false, jumpEdge = false, grounded = true, jump = false } = {}) {
  // Sea at z > 10; the bot swims at 11 m/s toward it while its path turns away.
  const level = { groundHeight: (x, z) => (z > 10 ? -Infinity : 0) };
  const nav = { edgeType: () => (jumpEdge ? 'jump' : 'walk') };
  const G = { level, nav, time: 1, match: { mode: 'turf', ranked: null, playing: () => true } };
  class BotBrain {
    constructor(a) { this.a = a; this.path = [0, 1]; this.pi = 1; this.t = 1; }
    update() {
      this.a.intent.move.set(-1, 0, 0);
      this.a.intent.squid = true;
      this.a.intent.jump = jump;
      if (traversal) this._nativeTraversalHandled = true;
    }
  }
  const dispose = installRankedBots({ G, BotBrain, PLAYER: { fallDeathY: -1.5 } });
  const a = { alive: true, grounded, form: 'squid', pos: vec(0, 0, 9), vel: vec(0, 0, 11.2), intent: { move: vec(), squid: false, jump: false } };
  const b = new BotBrain(a);
  b._nativeTraversalHandled = false;
  b.update(1 / 60);
  dispose();
  return a;
}

test('turf bots brake at the water edge like ranked bots', () => {
  const a = turfBot();
  assert.equal(a.intent.squid, false);
  assert.ok(a.intent.move.z < -0.5, `steers inland, got ${a.intent.move.z}`);
});

test('turf water brake leaves a native traversal controller its inputs', () => {
  const a = turfBot({ traversal: true, jump: true });
  assert.equal(a.intent.squid, true);
  assert.equal(a.intent.jump, true);
  assert.equal(a.intent.move.x, -1);
});

test('turf water brake keeps a requested jump and an airborne path jump', () => {
  assert.equal(turfBot({ jump: true }).intent.jump, true);
  const air = turfBot({ jumpEdge: true, grounded: false });
  assert.equal(air.intent.move.x, -1);
  assert.equal(air.intent.move.z, 0);
});

test('avoidRainmakerShield removes the inward move and steps out on contact', () => {
  const state = { pos: [0, 0, 0], barrier: { active: true, balance: 0, max: 1000 } };
  const a = { alive: true, pos: vec(2.2, 0, 0), yaw: 0, intent: { move: vec(-1, 0, 0) } };
  assert.equal(avoidRainmakerShield(a, state), true);
  assert.ok(a.intent.move.x >= 0, `no inward move, got ${a.intent.move.x}`);
  const touching = { alive: true, pos: vec(1.7, 0, 0), yaw: 0, intent: { move: vec(0, 0, 1) } };
  avoidRainmakerShield(touching, state);
  assert.ok(touching.intent.move.x > 0.3, 'steps out of the shield');
  const far = { alive: true, pos: vec(5, 0, 0), yaw: 0, intent: { move: vec(-1, 0, 0) } };
  assert.equal(avoidRainmakerShield(far, state), false);
  assert.equal(avoidRainmakerShield(a, { pos: [0, 0, 0], barrier: { active: false } }), false);
});

// Exercise the actual native BVH probes and capsule collision rather than
// a groundHeight mock that can never distinguish a ceiling and a ledge.
let nativeFixture;
function nativeWaterFixture() {
  return nativeFixture ||= fixture({
    fullRuntime: true, productionComposition: true, realProjectiles: true,
    extraExports: [
      "export { NativeLevel, NativePhysics } from './patches/native-stages/runtime/engine.mjs';",
      "export { TriangleWorld } from './patches/native-stages/runtime/triangle-world.mjs';",
      "export { BotBrain } from './inkwave-public/src/game/bots.js';",
      "export { installRankedBots } from './patches/splatoon3/runtime/ranked/bots.mjs';",
      "export { guardWaterEdgeVelocity, isLedgeJumpSafe } from './patches/splatoon3/runtime/ranked/nav-reachability.mjs';",
    ].join('\n'),
  });
}

function nativeWaterEdge(f, kind, height = 1.1, bank = null) {
  const { THREE, TriangleWorld, NativeLevel } = f;
  const V = (...args) => new THREE.Vector3(...args);
  const quad = (a, b, c, d) => [[...a, ...b, ...c], [...a, ...c, ...d]];
  const deck = (lo, hi, y) => quad([lo,y,-20], [lo,y,20], [hi,y,20], [hi,y,-20]);
  const triangles = deck(bank?.start ?? -20, bank?.end ?? 0, 0);
  if (bank) {
    const { wall, lipY, lipWidth } = bank;
    triangles.push(...deck(wall - lipWidth, wall, lipY), ...deck(wall, 8, height),
      ...quad([wall,lipY,-20], [wall,lipY,20], [wall,height,20], [wall,height,-20]));
  } else {
    if (kind !== 'water') triangles.push(...deck(kind === 'ledge' ? 0 : 0.03, 8, height));
    if (kind === 'ledge') triangles.push(...quad([0,-2,-20], [0,-2,20], [0,height,20], [0,height,-20]));
  }
  const mirror = bank?.mirror === true;
  if (mirror) for (const tri of triangles) {
    tri[0] = -tri[0]; tri[3] = -tri[3]; tri[6] = -tri[6];
    tri.splice(3, 6, ...tri.slice(6), ...tri.slice(3, 6)); // keep the walkable normals upward
  }
  const normals = triangles.flatMap(t => new THREE.Triangle(V(...t.slice(0,3)), V(...t.slice(3,6)), V(...t.slice(6,9))).getNormal(V()).toArray());
  const world = new TriangleWorld({
    triangles: Float64Array.from(triangles.flat()), normals: Float64Array.from(normals),
    nodes: Float64Array.from([mirror ? -8 : -20, -2, -20, mirror ? 20 : 8, height, 20, -1, triangles.length]),
    order: Uint32Array.from(triangles.map((_, i) => i)), flags: new Uint32Array(triangles.length).fill(3),
    objectIds: new Uint32Array(triangles.length),
  });
  return Object.assign(Object.create(NativeLevel.prototype), {
    native: true, triangleWorld: world,
    _probe: V(), _groundHit: { point: V(), normal: V() }, _groundOptions: { minNormalY: 0.68 },
    _supportOptions: { minNormalY: 0.68, anyHit: true, minHitY: -Infinity },
    staticBlockCount: 1, blocks: [{}], faces: [{ origin: V(), u: V(1,0,0), v: V(0,0,1) }],
    data: { triangleFace: new Int32Array(triangles.length) },
    blockForTriangle: () => 0,
    queryBlocks(_x0, _z0, _x1, _z1, out) { out.length = 0; return out; },
    queryDynamicBlocks(_x0, _z0, _x1, _z1, out) { out.length = 0; return out; },
  });
}

function probeNativeWater(f, level, grounded, speed, tangent = false) {
  const V = (...args) => new f.THREE.Vector3(...args);
  const a = { grounded, form: 'squid', pos: V(-0.55, 0, 0), vel: V(speed, 0, 0), intent: { squid: true, jump: false } };
  const move = tangent ? V(0, 0, 1) : V(1, 0, 0);
  const braked = f.guardWaterEdgeVelocity(a, move, level, f.PLAYER.fallDeathY, { brain: {}, nowT: 1 });
  const canJump = f.isLedgeJumpSafe(a, V(1, 0, 0), { x: 1, y: 0, z: 0 }, level, f.PLAYER.fallDeathY);
  return { braked, move, canJump, squid: a.intent.squid };
}

test('connected raised native ledge permits a grounded approach without slowing', async () => {
  const f = await nativeWaterFixture(), level = nativeWaterEdge(f, 'ledge');
  assert.equal(level.groundHeight(0.6, 0, 0.6), -Infinity);
  assert.equal(level.groundHeight(0.6, 0, 1.45), 1.1);
  const r = probeNativeWater(f, level, true, 0.3);
  assert.equal(r.braked, false);
  assert.deepEqual([...r.move.toArray()], [1,0,0]);
  assert.equal(r.canJump, true);
});

test('disconnected raised floor does not cancel ground or air water braking', async () => {
  const f = await nativeWaterFixture();
  for (const kind of ['water', 'overhang']) {
    const level = nativeWaterEdge(f, kind);
    assert.equal(level.groundHeight(0.6, 0, 0.6), -Infinity);
    if (kind === 'overhang') assert.equal(level.groundHeight(0.6, 0, 1.45), 1.1);
    for (const grounded of [true, false]) {
      const r = probeNativeWater(f, level, grounded, 11.2, true);
      assert.equal(r.braked, true, kind + ' grounded=' + grounded);
      assert.equal(r.squid, false);
      assert.ok(r.move.x < -0.8);
      assert.equal(r.canJump, false);
    }
  }
});

test('squid moving toward water below a disconnected native floor survives the rim turn', async () => {
  const f = await nativeWaterFixture(), { G, THREE, PLAYER } = f;
  const level = nativeWaterEdge(f, 'overhang');
  G.level = level;
  G.physics = new f.NativePhysics(level);
  G.paint = { sample: () => 1, splat: () => 0 };
  G.rig = { gameCam: { position: new THREE.Vector3(300, 300, 300) } };
  G.time = 0;
  G.actors = [];
  const a = f.make('shooter');
  delete a._integrate; // retain the real Actor/NativePhysics movement path
  a.pos.set(-0.10, 0, 0);
  a.vel.set(10, 0, 0);
  a.groundN.set(0, 1, 0);
  a.form = 'squid';
  let cause = null;
  const splat = a.splat;
  a.splat = function (attacker, how) { cause = how; return splat.call(this, attacker, how); };
  const brain = {};
  for (let i = 0; i < 65 && a.alive; ++i) {
    G.time += 1 / 60;
    a.intent.squid = true;
    a.intent.move.set(0, 0, 1); // safe desired direction; old velocity still points toward water
    f.guardWaterEdgeVelocity(a, a.intent.move, level, PLAYER.fallDeathY, { brain, nowT: G.time });
    a.update(1 / 60);
  }
  assert.equal(cause, null);
  assert.equal(a.alive, true);
});

test('a hop onto a connected 1.2 m ledge is not turned back in the air', async () => {
  // The airborne recovery probes from the body, so just after takeoff the
  // upper floor still reads -Infinity. The ledge proven from the ground keeps
  // the hop; the disconnected floor above water (previous tests) still brakes.
  const f = await nativeWaterFixture(), { G, THREE, PLAYER } = f;
  const level = nativeWaterEdge(f, 'ledge', 1.2);
  G.level = level;
  G.physics = new f.NativePhysics(level);
  G.paint = { sample: () => 1, splat: () => 0 };
  G.rig = { gameCam: { position: new THREE.Vector3(300, 300, 300) } };
  G.time = 0;
  G.actors = [];
  const a = f.make('shooter');
  delete a._integrate;
  a.pos.set(-0.35, 0, 0);
  a.vel.set(0, 0, 0);
  a.groundN.set(0, 1, 0);
  a.form = 'kid';
  const brain = {};
  let jumps = 0, turnedBack = 0;
  for (let i = 0; i < 180 && !(a.grounded && a.pos.y > 1); ++i) {
    G.time += 1 / 60;
    a.intent.squid = false;
    a.intent.move.set(1, 0, 0);
    a.intent.jump = false;
    if (a.grounded && f.isLedgeJumpSafe(a, a.intent.move, { x: 0.5, y: 1.2, z: 0 }, level, PLAYER.fallDeathY)) { a.intent.jump = true; jumps++; }
    f.guardWaterEdgeVelocity(a, a.intent.move, level, PLAYER.fallDeathY, { brain, nowT: G.time, allowJump: a.intent.jump });
    if (a.intent.move.x < 0) turnedBack++;
    a.update(1 / 60);
  }
  assert.equal(turnedBack, 0);
  assert.ok(a.grounded && a.pos.y > 1, `lands on the ledge, y=${a.pos.y.toFixed(2)} after ${jumps} jumps`);
  assert.equal(jumps, 1);
});


test('a separate raised bank is not an airborne recovery direction', async () => {
  const f = await nativeWaterFixture(), { THREE, PLAYER } = f;
  for (const overWater of [true, false]) {
    const level = nativeWaterEdge(f, 'bank', 1.2, { end: overWater ? -0.55 : -0.35, wall: 0, lipY: -0.2, lipWidth: 0.08 });
    const dir = overWater ? -1 : 1;
    const a = { grounded: false, form: 'squid', pos: new THREE.Vector3(-0.4, 0.4, 0),
      vel: new THREE.Vector3(1.3 * dir, -2, 0), intent: { squid: true, jump: false } };
    const move = new THREE.Vector3(dir, 0, 0);
    assert.equal(level.groundHeight(-0.4, 0, 1) === -Infinity, overWater);
    assert.equal(f.guardWaterEdgeVelocity(a, move, level, PLAYER.fallDeathY), true);
    assert.ok(move.x < -0.7, 'retreat to the lower bank, not toward the disconnected raised wall');
  }
});

test('rising over a lower bank does not make a separate raised wall a connected ledge', async () => {
  const f = await nativeWaterFixture(), { THREE, PLAYER } = f;
  const level = nativeWaterEdge(f, 'bank', 1.1, { wall: 0.7, lipY: -0.2, lipWidth: 0.11 });
  const a = { grounded: false, form: 'squid', pos: new THREE.Vector3(-0.12, 0.12, 0),
    vel: new THREE.Vector3(4, 2, 0), intent: { squid: true, jump: false } };
  const move = new THREE.Vector3(1, 0, 0);
  assert.equal(level.groundHeight(a.pos.x, a.pos.z, a.pos.y + 0.6), 0);
  assert.equal(f.guardWaterEdgeVelocity(a, move, level, PLAYER.fallDeathY), true);
  assert.equal(a.intent.squid, false);
});

test('grounded squid remain on the near bank through the native edge guard at 4 and 7 m/s', async () => {
  const f = await nativeWaterFixture(), { G, THREE, PLAYER } = f;
  G.paint = { sample: () => 1, splat: () => 0 };
  G.rig = { gameCam: { position: new THREE.Vector3(300, 300, 300) } };
  G.match = { mode: 'turf', ranked: null, playing: () => true, canRespawn: () => false };
  for (const mirror of [false, true]) {
    const sign = mirror ? -1 : 1;
    // Near bank x<=0, then water to x=0.59, then a lower toe and raised wall.
    const level = nativeWaterEdge(f, 'bank', 1.1, { wall: 0.7, lipY: -0.2, lipWidth: 0.11, mirror });
    assert.equal(level.groundHeight(0.3 * sign, 0, 0.6), -Infinity);
    level.spawnPads = [new THREE.Vector3(-2 * sign, 0, -15), new THREE.Vector3(-2 * sign, 0, 15)];
    level.spawnBarrier = 0;
    G.level = level;
    G.physics = new f.NativePhysics(level);
    class TowardBankBot extends f.BotBrain {
      update() {
        const a = this.a;
        this.t = G.time;
        a.intent.squid = true;
        a.intent.move.set(sign, 0, 0);
        if (a.grounded) this._edgeGuard(a, a.intent.move);
      }
    }
    const dispose = f.installRankedBots({ G, BotBrain: TowardBankBot, PLAYER });
    try {
      for (const speed of [4, 7]) {
        G.time = 0;
        G.actors = [];
        const a = f.make('shooter');
        delete a._integrate;
        delete a._spawnBarrier;
        a.pos.set(-0.12 * sign, 0, 0);
        a.vel.set(speed * sign, 0, 0);
        a.groundN.set(0, 1, 0);
        a.form = 'squid';
        const brain = new TowardBankBot(a);
        let cause = null, airborne = 0;
        const splat = a.splat;
        a.splat = function (attacker, how) { cause ??= how; return splat.call(this, attacker, how); };
        for (let i = 0; i < 120 && a.alive && !cause; ++i) {
          G.time += 1 / 60;
          brain.update(1 / 60); // production Turf wrapper follows the native desired input guard
          a.update(1 / 60);
          if (!a.grounded) airborne++;
        }
        const context = speed + 'm/s, mirror=' + mirror;
        assert.equal(cause, null, context + ': water brake must not cause a water death');
        assert.equal(a.alive, true, context);
        assert.equal(airborne, 0, context + ': stays supported on the near bank');
      }
    } finally {
      dispose();
    }
  }
});

test('a squid descending near a remote lower lip does not slide into the sea', async () => {
  const f = await nativeWaterFixture(), { G, THREE, PLAYER } = f;
  const level = nativeWaterEdge(f, 'bank', 1.1, { start: -0.58, wall: 0.7, lipY: -1.2, lipWidth: 0.11 });
  G.level = level;
  G.physics = new f.NativePhysics(level);
  G.paint = { sample: () => 1, splat: () => 0 };
  G.rig = { gameCam: { position: new THREE.Vector3(300, 300, 300) } };
  G.time = 0;
  G.actors = [];
  const a = f.make('shooter');
  delete a._integrate;
  a.pos.set(-0.12, 0.12, 0);
  a.vel.set(4, -2, 0);
  a.groundN.set(0, 1, 0);
  a.grounded = false;
  a.form = 'squid';
  let cause = null;
  const splat = a.splat;
  a.splat = function (attacker, how) { cause = how; return splat.call(this, attacker, how); };
  for (let i = 0; i < 65 && a.alive; ++i) {
    G.time += 1 / 60;
    a.intent.squid = true;
    a.intent.move.set(1, 0, 0);
    f.guardWaterEdgeVelocity(a, a.intent.move, level, PLAYER.fallDeathY,
      { brain: {}, nowT: G.time });
    a.update(1 / 60);
  }
  assert.equal(cause, null);
  assert.equal(a.alive, true);
});
