import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import {
  applyHarnessSoftPush,
  stepHarnessTick,
} from '../../../scripts/benchmarks/ranked-nav-tactics-harness.mjs';
import { fixture } from './source-fixture.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');

function makeMockActor(id, x, y, z, { alive = true, remote = false } = {}) {
  return {
    id,
    alive,
    remote,
    pos: { x, y, z },
    vel: { x: 0, y: 0, z: 0 },
    bot: null,
    update() {},
  };
}

function makeOpenPhysics() {
  return {
    bodyFits() {
      return true;
    },
  };
}

test('applyHarnessSoftPush matches adapter-composed production Match.prototype.update across boundaries and remote flags', async () => {
  const f = await fixture({
    productionComposition: true,
    fullRuntime: true,
    adaptNative: adaptBuildSource,
    adaptRuntime: adaptBuildSource,
    extraExports: `
      export { Match } from './inkwave-public/src/game/match.js';
      export { softPushActor } from './patches/splatoon3/runtime/movement-physics.mjs';
    `,
  });
  const { Match, PLAYER, softPushActor, G } = f;
  assert.equal(typeof Match?.prototype?.update, 'function');
  assert.equal(typeof softPushActor, 'function');
  assert.ok(PLAYER?.radius > 0);

  const softR = PLAYER.radius * 1.7;
  const cases = [
    { name: 'exact overlap (d=0)', a: [0, 0, 0], b: [0, 0, 0] },
    { name: 'sub-1e-4 on +z (d=5e-5)', a: [0, 0, 0], b: [0, 0, 5e-5] },
    { name: 'boundary d=1e-4 on +z (fallback X)', a: [0, 0, 0], b: [0, 0, 1e-4] },
    { name: 'boundary d=1e-4+1e-7 on +z (normal Z)', a: [0, 0, 0], b: [0, 0, 1e-4 + 1e-7] },
    { name: 'sub-3mm on +x (d=0.002, d2=4e-6 < 1e-5)', a: [0, 0, 0], b: [0.002, 0, 0] },
    { name: 'sub-3mm diagonal (d=0.002)', a: [0, 0, 0], b: [0.0012, 0, 0.0016] },
    { name: 'boundary d=sqrt(1e-5) (d2===1e-5)', a: [0, 0, 0], b: [Math.sqrt(1e-5), 0, 0] },
    { name: 'boundary d=softR-1e-4 (pushes)', a: [0, 0, 0], b: [softR - 1e-4, 0, 0] },
    { name: 'boundary d=softR (no push)', a: [0, 0, 0], b: [softR, 0, 0] },
    { name: 'vertical dy=1.19 (pushes)', a: [0, 0, 0], b: [0.1, 1.19, 0] },
    { name: 'vertical dy=1.2 (no push)', a: [0, 0, 0], b: [0.1, 1.2, 0] },
    { name: 'remote: local + local', a: [0, 0, 0], b: [0.2, 0, 0], aRemote: false, bRemote: false },
    { name: 'remote: local + remote', a: [0, 0, 0], b: [0.2, 0, 0], aRemote: false, bRemote: true },
    { name: 'remote: remote + local', a: [0, 0, 0], b: [0.2, 0, 0], aRemote: true, bRemote: false },
    { name: 'remote: remote + remote', a: [0, 0, 0], b: [0.2, 0, 0], aRemote: true, bRemote: true },
  ];

  const prevPhysics = G.physics;
  const prevNet = G.net;
  try {
    G.physics = makeOpenPhysics();
    G.net = null;

    for (const tc of cases) {
      // Production composed Match.prototype.update
      const pa = makeMockActor('a', tc.a[0], tc.a[1], tc.a[2], { remote: !!tc.aRemote });
      const pb = makeMockActor('b', tc.b[0], tc.b[1], tc.b[2], { remote: !!tc.bRemote });
      const mockMatch = {
        state: 'playing',
        mode: 'zones',
        paused: false,
        ranked: { time: 300 },
        stateT: 0,
        time: 300,
        actors: [pa, pb],
        _oneMin: true,
        _lastCount: 0,
        playing() { return true; },
        setState() {},
      };
      Match.prototype.update.call(mockMatch, 1 / 60);

      // Harness applyHarnessSoftPush
      const ha = makeMockActor('a', tc.a[0], tc.a[1], tc.a[2], { remote: !!tc.aRemote });
      const hb = makeMockActor('b', tc.b[0], tc.b[1], tc.b[2], { remote: !!tc.bRemote });
      applyHarnessSoftPush([ha, hb], G.physics, PLAYER, softPushActor);

      assert.ok(
        Math.abs(ha.pos.x - pa.pos.x) < 1e-12 && Math.abs(ha.pos.z - pa.pos.z) < 1e-12,
        `${tc.name} actor A mismatch: harness=(${ha.pos.x}, ${ha.pos.z}) prod=(${pa.pos.x}, ${pa.pos.z})`,
      );
      assert.ok(
        Math.abs(hb.pos.x - pb.pos.x) < 1e-12 && Math.abs(hb.pos.z - pb.pos.z) < 1e-12,
        `${tc.name} actor B mismatch: harness=(${hb.pos.x}, ${hb.pos.z}) prod=(${pb.pos.x}, ${pb.pos.z})`,
      );
    }

    // Explicit sanity checks that coincident and sub-3mm actors actually separate
    const ca = makeMockActor('a', 0, 0, 0);
    const cb = makeMockActor('b', 0.002, 0, 0);
    applyHarnessSoftPush([ca, cb], G.physics, PLAYER, softPushActor);
    assert.ok(cb.pos.x - ca.pos.x > softR - 1e-6, 'sub-3mm actors must separate to softR');
  } finally {
    G.physics = prevPhysics;
    G.net = prevNet;
  }
});

test('stepHarnessTick enforces production tick order, _nativeTraversalHandled reset, ranked clock sync, and delayed paint order', () => {
  const trace = [];
  const actor0 = { alive: true, pos: { x: 0, y: 0, z: 0 }, update() { trace.push('actor0.update'); } };
  const actor1 = { alive: true, pos: { x: 0.002, y: 0, z: 0 }, update() { trace.push('actor1.update'); } };
  const bot0 = {
    _nativeTraversalHandled: true, // stale true from prior tick must be reset before update
    update() {
      trace.push(`bot0.update:preReset=${this._nativeTraversalHandled}`);
      this._nativeTraversalHandled = true;
    },
  };
  const bot1 = {
    _nativeTraversalHandled: true, // stale true from prior tick must be reset before update
    update() {
      trace.push(`bot1.update:preReset=${this._nativeTraversalHandled}`);
    },
  };

  const G = {
    time: -1,
    actors: [actor0, actor1],
    physics: makeOpenPhysics(),
    match: {
      time: 300,
      playRankedEvents(events) {
        trace.push(`playRankedEvents:matchTime=${G.match.time}:count=${events.length}`);
      },
    },
    projectiles: {
      update() { trace.push('projectiles.update'); },
    },
    paint: {
      advanceSimulation() { trace.push('paint.advanceSimulation'); },
    },
  };

  const ranked = {
    time: 300,
    events: [],
    frame: null,
    update(dt) {
      this.time = 299.5;
      this.events.push({ kind: 'tick-test' });
      trace.push(`ranked.update:dt=${dt.toFixed(4)}`);
    },
  };
  const rankedWorld = {
    beforeActors() { trace.push('rankedWorld.beforeActors'); },
    update() { trace.push('rankedWorld.update'); },
  };
  const rankedEffects = {
    update() { trace.push('rankedEffects.update'); },
  };

  const f = {
    installedRuntime: {},
    beginActorMotionTick(actors) {
      assert.strictEqual(actors, G.actors);
      trace.push('beginActorMotionTick');
    },
    stabilizeBotForm(actor, _dt, traversal, world) {
      assert.strictEqual(world, G);
      const idx = actor === actor0 ? 0 : 1;
      trace.push(`stabilizeBotForm${idx}:traversal=${traversal}`);
    },
    softPushActor(_physics, _playerCfg, actor, dx, dz) {
      const idx = actor === actor0 ? 0 : 1;
      trace.push(`softPushActor${idx}:dx=${dx !== 0}:dz=${dz !== 0}`);
    },
    buildFrame() {
      trace.push('buildFrame');
      return { ok: true };
    },
  };

  stepHarnessTick({
    G,
    bots: [{ a: actor0, b: bot0 }, { a: actor1, b: bot1 }],
    f,
    softPlayer: { radius: 0.38 },
    ranked,
    rankedWorld,
    rankedEffects,
    isRanked: true,
    durationSec: 90,
    tick: 1,
    step: 1 / 60,
  });

  assert.deepEqual(trace, [
    'beginActorMotionTick',
    'rankedWorld.beforeActors',
    'bot0.update:preReset=false',
    'stabilizeBotForm0:traversal=true',
    'bot1.update:preReset=false',
    'stabilizeBotForm1:traversal=false',
    'actor0.update',
    'actor1.update',
    'softPushActor0:dx=true:dz=false',
    'softPushActor1:dx=true:dz=false',
    'projectiles.update',
    'buildFrame',
    'ranked.update:dt=0.0167',
    'playRankedEvents:matchTime=299.5:count=1',
    'rankedWorld.update',
    'rankedEffects.update',
    'paint.advanceSimulation',
  ]);
  assert.equal(G.match.time, 299.5);
});

test('composed production src/game/match.js keeps coincident soft-push adapter and has no unmirrored core/trace hook', () => {
  const rawMatch = fs.readFileSync(
    path.join(REPO_ROOT, 'inkwave-public/src/game/match.js'),
    'utf8',
  );
  const composedMatch = adaptBuildSource('src/game/match.js', rawMatch);
  const harnessSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'scripts/benchmarks/ranked-nav-tactics-harness.mjs'),
    'utf8',
  );

  assert.match(
    composedMatch,
    /const nx = d > 1e-4 \? dx \/ d : 1, nz = d > 1e-4 \? dz \/ d : 0;/,
    'composed production match.js must include audit-fixes-20261122 coincident soft-push normal fallback',
  );
  assert.doesNotMatch(
    composedMatch,
    /d2 < r \* r && Math\.abs\(dy\) < 1\.2 && d2 > 1e-5/,
    'composed production match.js must not retain the upstream d2 > 1e-5 deadzone',
  );
  assert.doesNotMatch(composedMatch, /core\/trace/, 'composed match.js has no core/trace hook');
  assert.doesNotMatch(harnessSrc, /core\/trace/, 'harness has no core/trace hook');
});

test('ext10 4869992786: ranked-nav workers ignore inherited fixture source overrides', async () => {
  const harnessPath = path.join(REPO_ROOT, 'scripts', 'benchmarks', 'ranked-nav-tactics-harness.mjs');
  const harnessSrc = fs.readFileSync(harnessPath, 'utf8');
  assert.ok(harnessSrc.includes('delete env.INKWAVE_UPSTREAM_SOURCE'), 'harness must delete INKWAVE_UPSTREAM_SOURCE for workers');
  assert.ok(/env:\s*sanitizedWorkerEnv\(\)/.test(harnessSrc), 'workers must receive sanitizedWorkerEnv()');

  const { sanitizedWorkerEnv } = await import('../../../scripts/benchmarks/ranked-nav-tactics-harness.mjs');
  const prev = process.env.INKWAVE_UPSTREAM_SOURCE;
  process.env.INKWAVE_UPSTREAM_SOURCE = '/tmp/elsewhere-checkout';
  try {
    const env = sanitizedWorkerEnv();
    assert.equal(env.INKWAVE_UPSTREAM_SOURCE, undefined, 'inherited upstream override must not reach workers');
    assert.equal(env.PATH, process.env.PATH, 'unrelated vars preserved');
  } finally {
    if (prev === undefined) delete process.env.INKWAVE_UPSTREAM_SOURCE;
    else process.env.INKWAVE_UPSTREAM_SOURCE = prev;
  }
});
