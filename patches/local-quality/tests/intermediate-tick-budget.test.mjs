import test from 'node:test';
import assert from 'node:assert/strict';
import { FixedClock, STEP } from '../../splatoon3/runtime/clock.mjs';
import { installIntermediateTickBudget, intermediateTickDeferred } from '../intermediate-tick-budget.mjs';

const finals = (hz, frames) => {
  const c = new FixedClock(), rows = [];
  for (let i = 0; i < frames; i++) {
    const row = [];
    c.advance(1 / hz, () => { assert.equal(c.advancing, true); row.push(c.finalTick); });
    assert.equal(c.advancing, false);
    rows.push(row);
  }
  return rows;
};

test('the fixed clock marks only the last tick of each advance as drawn', () => {
  for (const row of finals(60, 30)) assert.deepEqual(row, [true], '60 fps: every tick is drawn');
  for (const row of finals(30, 30)) assert.deepEqual(row, [false, true], '30 fps: first of two is never drawn');
  for (const row of finals(120, 30)) assert.ok(row.length === 0 || (row.length === 1 && row[0] === true));
  for (const row of finals(24, 48)) { assert.equal(row.at(-1), true); assert.ok(row.slice(0, -1).every((f) => f === false)); }
  // the tick budget cut also counts as the last tick of the advance
  const c = new FixedClock(), seen = [];
  c.advance(10 * STEP, () => seen.push(c.finalTick), 3);
  assert.deepEqual(seen, [false, false, true]);
});

function harness() {
  class Character {
    constructor(isLocal = false) { this.isLocal = isLocal; this.inWorld = true; this.calls = []; }
    update(dt, s) { this.calls.push(dt); return 'native'; }
  }
  const G = { game: { s3Clock: new FixedClock() }, match: { local: null, opts: {} } };
  assert.equal(installIntermediateTickBudget({ Character }, G), true);
  assert.equal(installIntermediateTickBudget({ Character }, G), false, 'installs once');
  return { Character, G };
}

test('bots and replicas defer visual updates to the drawn tick with the summed dt; everyone else is per tick', () => {
  const { Character, G } = harness();
  const bot = new Character(), replica = new Character(), local = new Character(true), human = new Character();
  const sBot = { isBot: true }, sReplica = { remote: true }, sLocal = { isLocal: true, isBot: false }, sHuman = {};
  G.match.local = sLocal;
  const step = (hz) => G.game.s3Clock.advance(1 / hz, (dt) => {
    bot.update(dt, sBot); replica.update(dt, sReplica); local.update(dt, sLocal); human.update(dt, sHuman);
  });
  for (let i = 0; i < 10; i++) step(30);
  for (const ch of [bot, replica]) {
    assert.equal(ch.calls.length, 10, 'one native update per drawn frame');
    for (const dt of ch.calls) assert.ok(Math.abs(dt - 2 / 60) < 1e-12, 'with both ticks of time');
  }
  for (const ch of [local, human]) assert.equal(ch.calls.length, 20, 'local player and non-bots keep every tick');
  // at 60 fps nothing is deferred
  bot.calls.length = 0; for (let i = 0; i < 10; i++) step(60);
  assert.equal(bot.calls.length, 10); for (const dt of bot.calls) assert.ok(Math.abs(dt - 1 / 60) < 1e-12);
  // total simulated time is conserved
  const total = bot.calls.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 10 / 60) < 1e-9);
});

test('outside the clock, in the range, out of the world or opted out: full per-call update', () => {
  const { Character, G } = harness();
  const ch = new Character(), s = { isBot: true };
  const clock = G.game.s3Clock;
  clock.advancing = true; clock.finalTick = false;
  assert.equal(intermediateTickDeferred(ch, s, G), true);
  assert.equal(intermediateTickDeferred(ch, s, { ...G, match: { opts: { range: true } } }), false);
  assert.equal(intermediateTickDeferred(ch, s, { ...G, match: null }), false);
  assert.equal(intermediateTickDeferred({ ...ch, inWorld: false }, s, G), false);
  assert.equal(intermediateTickDeferred({ ...ch, s3IntermediateTickBudget: false }, s, G), false);
  clock.advancing = false;
  assert.equal(intermediateTickDeferred(ch, s, G), false, 'showcase/menu callers outside the clock');
  // owed time from a deferred tick is paid by the next real call, once
  clock.advancing = true;
  ch.update(1 / 60, s);
  clock.finalTick = true;
  ch.update(1 / 60, s);
  ch.update(1 / 60, s);
  assert.deepEqual(ch.calls.map((x) => Math.round(x * 600)), [20, 10]);
  clock.advancing = false;
});

test('local player defers visual-only Character sub-steps on intermediate ticks while preserving per-tick state/clocks/form lifecycle', async () => {
  const { register } = await import('node:module');
  register(new URL('../../../scripts/composer-target-three-loader.mjs', import.meta.url), import.meta.url);
  const THREE = await import('../../../inkwave-public/vendor/three/build/three.module.js');
  const { G } = await import('../../../inkwave-public/src/core/ctx.js');
  const { Character } = await import('../../../inkwave-public/src/game/character.js');

  const prevScene = G.scene, prevPhysics = G.physics, prevGame = G.game, prevMatch = G.match;
  try {
    const scene = new THREE.Scene();
    G.scene = scene;
    G.physics = { raycast: () => ({ hit: false }) };
    const clock = new FixedClock();
    G.game = { s3Clock: clock };
    const sLocal = { isLocal: true, isBot: false, form: 'kid', grounded: true, speed: 4, firing: false };
    G.match = { local: sLocal, opts: {} };

    const ch = new Character({ team: 0, style: { hair: 0, hat: 0, species: 'inkling' }, isLocal: true });
    scene.add(ch.root);
    ch.setVisible(true);
    ch.setWeapon('shooter');

    let buildSeenThisDt = 0;
    const counts = { track: 0, states: 0, formScales: 0, feet: 0, build: 0, apply: 0, squid: 0, mats: 0, lod: 0 };
    const lastVdt = { feet: 0, build: 0, apply: 0, squid: 0, mats: 0, lod: 0 };
    const wrap = (name, key, trackDt = false) => {
      const orig = ch[name].bind(ch);
      ch[name] = (dt, s) => { counts[key]++; if (trackDt) lastVdt[key] = dt; if (key === 'build') buildSeenThisDt = ch._dt; return orig(dt, s); };
    };
    wrap('_trackRoot', 'track');
    wrap('_updateStates', 'states');
    wrap('_updateFormScales', 'formScales');
    wrap('_updateFeet', 'feet', true);
    wrap('_buildPose', 'build', true);
    wrap('_applyPose', 'apply', true);
    wrap('_updateSquid', 'squid', true);
    wrap('_updateMaterials', 'mats', true);
    wrap('_updateLod', 'lod', true);

    // Prime one normal tick so muzzle/world matrices exist
    clock.advancing = true; clock.finalTick = true;
    ch.update(1 / 60, sLocal);
    const muzzle0 = ch.getMuzzle(new THREE.Vector3());

    // Reset counters and run 4 intermediate ticks + 1 final tick
    for (const k of Object.keys(counts)) counts[k] = 0;
    const t0 = ch.t, formT0 = ch.formT;
    clock.finalTick = false;
    for (let i = 0; i < 4; i++) {
      ch.root.position.x += 0.25;
      ch.update(1 / 60, sLocal);
    }

    // Per-tick state/clock/form hooks MUST have run all 4 times
    assert.equal(counts.track, 4);
    assert.equal(counts.states, 4);
    assert.equal(counts.formScales, 4);
    assert.ok(Math.abs((ch.t - t0) - 4 / 60) < 1e-12);
    assert.ok(Math.abs((ch.formT - formT0) - 4 / 60) < 1e-12);

    // Visual-only hooks MUST have been skipped on intermediate ticks
    assert.equal(counts.feet, 0);
    assert.equal(counts.build, 0);
    assert.equal(counts.apply, 0);
    assert.equal(counts.squid, 0);
    assert.equal(counts.mats, 0);
    assert.equal(counts.lod, 0);
    assert.ok(Math.abs(ch._localVisualDeferredDt - 4 / 60) < 1e-12);

    // getMuzzle on an intermediate tick still reflects updated root.position
    const muzzleMid = ch.getMuzzle(new THREE.Vector3());
    assert.ok(Math.abs((muzzleMid.x - muzzle0.x) - 1.0) < 1e-4, `expected muzzle x to follow root (+1.0), got ${muzzleMid.x - muzzle0.x}`);

    // Final tick drains accumulated dt once (clamped to <= 0.1)
    clock.finalTick = true;
    ch.update(1 / 60, sLocal);
    assert.equal(counts.track, 5);
    assert.equal(counts.states, 5);
    assert.equal(counts.formScales, 5);
    assert.equal(counts.feet, 1);
    assert.equal(counts.build, 1);
    assert.equal(counts.apply, 1);
    assert.equal(counts.squid, 1);
    assert.equal(counts.mats, 1);
    assert.equal(counts.lod, 1);
    assert.equal(ch._localVisualDeferredDt, 0);
    assert.ok(Math.abs(lastVdt.build - 5 / 60) < 1e-12);
    assert.ok(Math.abs(lastVdt.apply - 5 / 60) < 1e-12);
    assert.ok(Math.abs(lastVdt.lod - 5 / 60) < 1e-12);
    // this._dt is accumulated during visual steps (for edge triggers) and restored after update()
    assert.ok(Math.abs(buildSeenThisDt - 5 / 60) < 1e-12);
    assert.ok(Math.abs(ch._dt - 1 / 60) < 1e-12);

    // Active combat states passed by Actor._finishFrame (firing / subAim / rolling / charge)
    // flush visual pose immediately so local muzzle origin never drifts with framerate.
    for (const patch of [{ firing: true }, { subAim: true }, { rolling: true }, { charge: 0.5 }]) {
      for (const k of Object.keys(counts)) counts[k] = 0;
      clock.finalTick = false;
      ch.update(1 / 60, { ...sLocal, ...patch });
      assert.equal(counts.build, 1, `expected immediate _buildPose for ${JSON.stringify(patch)}`);
      assert.equal(counts.apply, 1, `expected immediate _applyPose for ${JSON.stringify(patch)}`);
    }

    // Form change on an intermediate tick flushes visual updates immediately
    for (const k of Object.keys(counts)) counts[k] = 0;
    clock.finalTick = false;
    ch.update(1 / 60, { ...sLocal, form: 'squid' });
    assert.equal(counts.squid, 1);
    assert.equal(counts.mats, 1);
    assert.equal(counts.lod, 1);

    // Huge catch-up clamps visual dt at 0.1s while keeping per-tick clocks (single visual build)
    clock.finalTick = true;
    ch.update(1 / 60, sLocal); // return to kid form before starting the 10-tick defer sequence
    for (const k of Object.keys(counts)) counts[k] = 0;
    clock.finalTick = false;
    for (let i = 0; i < 10; i++) ch.update(1 / 60, sLocal);
    assert.equal(counts.build, 0, 'all 10 intermediate ticks should defer');
    clock.finalTick = true;
    ch.update(1 / 60, sLocal);
    assert.equal(counts.build, 1);
    assert.equal(counts.apply, 1);
    assert.equal(ch._localVisualDeferredDt, 0);
    assert.equal(lastVdt.build, 0.1);

    // Range mode opts out of local visual deferral
    for (const k of Object.keys(counts)) counts[k] = 0;
    G.match.opts.range = true;
    clock.finalTick = false;
    ch.update(1 / 60, sLocal);
    assert.equal(counts.build, 1);
    assert.equal(counts.apply, 1);

    ch.dispose();
  } finally {
    G.scene = prevScene;
    G.physics = prevPhysics;
    G.game = prevGame;
    G.match = prevMatch;
  }
});
