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
    constructor(isLocal = false) { this.isLocal = isLocal; this.inWorld = true; this.calls = []; this.reads = []; }
    update(dt, s) { this.calls.push(dt); return 'native'; }
    getMuzzle(out) { this.reads.push(['getMuzzle', this.calls.length]); return out; }
    aimReady() { this.reads.push(['aimReady', this.calls.length]); return 1; }
    trigger(name) { this.reads.push([name, this.calls.length]); }
  }
  const G = { game: { s3Clock: new FixedClock() }, match: { local: null, opts: {} } };
  assert.equal(installIntermediateTickBudget({ Character }, G), true);
  assert.equal(installIntermediateTickBudget({ Character }, G), false, 'installs once');
  return { Character, G };
}

test('bots, replicas and the local player defer visual updates to the drawn tick with the summed dt; other kids are per tick', () => {
  const { Character, G } = harness();
  const bot = new Character(), replica = new Character(), local = new Character(true), human = new Character();
  const sBot = { isBot: true }, sReplica = { remote: true }, sLocal = { isLocal: true, isBot: false }, sHuman = {};
  G.match.local = sLocal;
  const step = (hz) => G.game.s3Clock.advance(1 / hz, (dt) => {
    bot.update(dt, sBot); replica.update(dt, sReplica); local.update(dt, sLocal); human.update(dt, sHuman);
  });
  for (let i = 0; i < 10; i++) step(30);
  for (const ch of [bot, replica, local]) {
    assert.equal(ch.calls.length, 10, 'one native update per drawn frame');
    for (const dt of ch.calls) assert.ok(Math.abs(dt - 2 / 60) < 1e-12, 'with both ticks of time');
  }
  assert.equal(human.calls.length, 20, 'kids that are neither bot, replica nor local keep every tick');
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

test('a local pose read on an undrawn tick first pays the owed visual time, once; bots keep the stale pose', () => {
  const { Character, G } = harness();
  const local = new Character(true), bot = new Character();
  const sLocal = { isLocal: true }, sBot = { isBot: true };
  G.match.local = sLocal;
  const clock = G.game.s3Clock;
  let tick = 0;
  // 20 fps: three ticks per draw; the local player fires (reads its muzzle) on tick 2 of each frame.
  const step = () => clock.advance(1 / 20, (dt) => {
    tick++;
    if (tick % 3 === 2) { local.getMuzzle({}); local.trigger('shoot'); bot.getMuzzle({}); }
    local.update(dt, sLocal); bot.update(dt, sBot);
  });
  for (let i = 0; i < 6; i++) step();
  // per frame: tick 1 deferred, tick 2's read pays tick 1 (1/60), tick 2 deferred, tick 3 drawn pays ticks 2+3
  assert.equal(local.calls.length, 12);
  for (let i = 0; i < 12; i += 2) {
    assert.ok(Math.abs(local.calls[i] - 1 / 60) < 1e-12, 'the read pays exactly the deferred tick');
    assert.ok(Math.abs(local.calls[i + 1] - 2 / 60) < 1e-12, 'the drawn tick pays the rest');
  }
  assert.ok(Math.abs(local.calls.reduce((a, b) => a + b, 0) - 18 / 60) < 1e-9, 'local visual time is conserved');
  assert.equal(local._itbFlushes, 6, 'one early payment per read tick; the trigger right after the read owes nothing');
  for (const [name, before] of local.reads) assert.equal(before % 2, 1, `${name} reads after the owed time is paid`);
  assert.equal(bot.calls.length, 6, 'bot reads do not force an update (accepted 2026-10-13)');
  // at 60 fps nothing is owed: reads never add updates
  local.calls.length = 0; local._itbFlushes = 0;
  for (let i = 0; i < 6; i++) clock.advance(1 / 60, (dt) => { local.getMuzzle({}); local.update(dt, sLocal); });
  assert.equal(local.calls.length, 6); assert.equal(local._itbFlushes, 0);
  // opted out: per tick again
  local.s3LocalLazyVisual = false; local.calls.length = 0;
  for (let i = 0; i < 3; i++) clock.advance(1 / 30, (dt) => local.update(dt, sLocal));
  assert.equal(local.calls.length, 6);
});

// Actor.update reads the previous fixed tick's weapon rig before _finishFrame.
// Driving the real input and recording physical births (not rendered trails)
// catches stale local bone state that a moving-root-only assertion cannot see.
test('local main and sub weapon inputs keep pose and physical births identical at 20/30/60 drawn fps', async () => {
  const { sourceLoadedActorFixture } = await import('../../splatoon3/tests/source-loaded-actor-fixture.mjs');
  const f = await sourceLoadedActorFixture({ sourceOnly: true, random: () => .41 });
  const { G } = f;
  async function replay(hz) {
    const a = await f.make(), ch = a.character, p = G.projectiles;
    const clock = new FixedClock();
    G.game = { s3Clock: clock };
    G.match.local = a; G.match.opts = {};
    G.time = 0; a.invuln = 0; ch.setVisible(true);
    a.weapon = { ...a.weapon, sub: 'bomb' };
    const shots = [], bombs = [], throwTicks = [], posedTicks = [], subAimTicks = [];
    const seen = new Set();
    let tick = 0;
    const trigger = ch.trigger.bind(ch), build = ch._buildPose.bind(ch);
    ch.trigger = function (name, ...args) {
      if (name === 'throw') throwTicks.push(tick);
      return trigger(name, ...args);
    };
    ch._buildPose = function (dt, state) {
      posedTicks.push(tick);
      if (state.subAim) subAimTicks.push(tick);
      return build(dt, state);
    };
    for (let frame = 0; frame < hz * 3; frame++) clock.advance(1 / hz, dt => {
      tick++;
      a.aimYaw = .25 * Math.sin(tick * .27);
      a.aimPitch = .44 * Math.sin(tick * .61);
      a.aimPoint.set(a.pos.x + Math.sin(a.aimYaw) * 30, a.pos.y + 1.1 + Math.tan(a.aimPitch) * 30, a.pos.z + Math.cos(a.aimYaw) * 30);
      a.intent.move.set(.75 * Math.cos(tick * .19), 0, .75 * Math.sin(tick * .19));
      a.intent.fire = (tick >= 24 && tick < 70) || (tick >= 88 && tick < 108) || (tick >= 134 && tick < 165);
      a.intent.sub = tick >= 111 && tick < 124;
      f.tick(a, dt);
      for (const round of p.list) if (round.owner === a && round.type === 'shot' && !seen.has(round)) {
        seen.add(round);
        shots.push([tick, ...round.start.toArray(), ...round.prev.toArray(), ...round.vel.toArray(), round.damage, a.ink]);
      }
      for (const bomb of p.bombs) if (bomb.owner === a && !seen.has(bomb)) {
        seen.add(bomb);
        bombs.push([tick, ...bomb.pos.toArray(), ...bomb.vel.toArray(), a.ink]);
      }
    });
    return {tick, shots, bombs, throwTicks, posedTicks, subAimTicks};
  }
  try {
    const baseline = await replay(60);
    assert.equal(baseline.tick, 180);
    assert.ok(baseline.shots.length >= 12, 'exercise repeated actual attacks and retrigger after idle');
    assert.equal(baseline.bombs.length, 1, 'one actual bomb');
    assert.equal(baseline.throwTicks.length, 1, 'one actual throw animation trigger');
    assert.ok(baseline.subAimTicks.length >= 8 && baseline.posedTicks.includes(baseline.throwTicks[0]), 'aim, release and same-tick pose exercised');
    for (const hz of [30, 20]) {
      f.reset();
      const candidate = await replay(hz);
      assert.deepEqual(candidate.shots, baseline.shots, `physical shot births, velocities, damage and ink at ${hz} fps`);
      assert.deepEqual(candidate.bombs, baseline.bombs, `physical bomb birth, velocity and ink at ${hz} fps`);
      assert.deepEqual(candidate.throwTicks, baseline.throwTicks, `actual throw trigger at ${hz} fps`);
      assert.deepEqual(candidate.subAimTicks, baseline.subAimTicks, `actual sub aim at ${hz} fps`);
      assert.deepEqual(candidate.posedTicks, baseline.posedTicks, `per-tick local pose at ${hz} fps`);
    }
    console.log(JSON.stringify({ shots: baseline.shots.length, bombs: baseline.bombs.length, throwTicks: baseline.throwTicks, posedTicks: baseline.posedTicks.length }));
  } finally { f.reset(); }
});

// The same inputs with this module installed on the real Character. The local
// player's visual update now runs on drawn ticks and on the ticks where gameplay
// reads its pose (muzzle, aim, throw, roller drum), integrating the skipped ticks
// in one step. Births keep their ticks, counts, damage and ink; their origin
// stays within a few centimetres of the per-tick 60 fps origin (measured
// 2026-12-21: about 1-2 cm at 30 fps, up to about 3 cm at 20 fps with this
// deliberately jittery aim), and the drawn pose is the one the shot left from.
test('local visual updates on drawn and pose-read ticks keep births within centimetres at 20/30 fps', async () => {
  const { sourceLoadedActorFixture } = await import('../../splatoon3/tests/source-loaded-actor-fixture.mjs');
  const f = await sourceLoadedActorFixture({ sourceOnly: true, random: () => .41 });
  const { G } = f;
  assert.equal(installIntermediateTickBudget({ Character: f.Character }, G), true);
  async function replay(hz, K) {
    const a = await f.make(), ch = a.character, p = G.projectiles;
    const clock = new FixedClock();
    G.game = { s3Clock: clock };
    G.match.local = a; G.match.opts = {};
    G.time = 0; a.invuln = 0; ch.setVisible(true);
    a.weapon = { ...a.weapon, sub: 'bomb' };
    const shots = [], bombs = [], throwTicks = [], seen = new Set();
    let tick = 0, poses = 0;
    const trigger = ch.trigger, build = ch._buildPose;
    ch.trigger = function (name, ...args) { if (name === 'throw') throwTicks.push(tick); return trigger.call(this, name, ...args); };
    ch._buildPose = function (...args) { poses++; return build.apply(this, args); };
    for (let frame = 0; frame < hz * 3; frame++) clock.advance(1 / hz, dt => {
      tick++;
      a.aimYaw = .25 * Math.sin(tick * .27 * K);
      a.aimPitch = .44 * Math.sin(tick * .61 * K);
      a.aimPoint.set(a.pos.x + Math.sin(a.aimYaw) * 30, a.pos.y + 1.1 + Math.tan(a.aimPitch) * 30, a.pos.z + Math.cos(a.aimYaw) * 30);
      a.intent.move.set(.75 * Math.cos(tick * .19 * K), 0, .75 * Math.sin(tick * .19 * K));
      a.intent.fire = (tick >= 24 && tick < 70) || (tick >= 88 && tick < 108) || (tick >= 134 && tick < 165);
      a.intent.sub = tick >= 111 && tick < 124;
      f.tick(a, dt);
      for (const round of p.list) if (round.owner === a && round.type === 'shot' && !seen.has(round)) {
        seen.add(round);
        shots.push({ tick, start: round.start.clone(), vel: round.vel.clone(), damage: round.damage, ink: a.ink });
      }
      for (const bomb of p.bombs) if (bomb.owner === a && !seen.has(bomb)) {
        seen.add(bomb);
        bombs.push({ tick, pos: bomb.pos.clone(), vel: bomb.vel.clone(), ink: a.ink });
      }
    });
    return { tick, shots, bombs, throwTicks, poses, flushes: ch._itbFlushes };
  }
  // K = 1: the per-tick test's input (aim swinging +-25 degrees at about 6 Hz
  // while the move stick circles twice a second); K = 0.3: a hard but human
  // sweep. Limits are the measured maxima rounded up (2026-12-21). Under the
  // K = 1 input at 20 fps the bomb leaves up to about 24 cm from the 60 fps
  // origin: the lumped body turn moves the throwing hand.
  const limits = {
    1: { 30: { pos: .03, bomb: .01 }, 20: { pos: .045, bomb: .3 } },
    .3: { 30: { pos: .025, bomb: .01 }, 20: { pos: .03, bomb: .01 } },
  };
  try {
    for (const K of [1, .3]) {
      f.reset();
      const baseline = await replay(60, K);
      assert.equal(baseline.poses, 180, 'every tick is drawn at 60 fps');
      assert.equal(baseline.flushes, 0);
      assert.ok(baseline.shots.length >= 12 && baseline.bombs.length === 1 && baseline.throwTicks.length === 1);
      for (const hz of [30, 20]) {
        f.reset();
        const c = await replay(hz, K), L = limits[K][hz];
        assert.equal(c.tick, 180);
        assert.deepEqual(c.shots.map(x => [x.tick, x.damage, x.ink]), baseline.shots.map(x => [x.tick, x.damage, x.ink]), `shot ticks, damage and ink at ${hz} fps`);
        assert.deepEqual(c.bombs.map(x => [x.tick, x.ink]), baseline.bombs.map(x => [x.tick, x.ink]), `bomb tick and ink at ${hz} fps`);
        assert.deepEqual(c.throwTicks, baseline.throwTicks, `throw trigger at ${hz} fps`);
        let pos = 0, dir = 0, speed = 0;
        for (let i = 0; i < c.shots.length; i++) {
          pos = Math.max(pos, c.shots[i].start.distanceTo(baseline.shots[i].start));
          dir = Math.max(dir, c.shots[i].vel.angleTo(baseline.shots[i].vel));
          speed = Math.max(speed, Math.abs(c.shots[i].vel.length() / baseline.shots[i].vel.length() - 1));
        }
        const bomb = c.bombs[0].pos.distanceTo(baseline.bombs[0].pos);
        console.log(JSON.stringify({ K, hz, posCm: +(pos * 100).toFixed(2), dirDeg: +(dir * 180 / Math.PI).toFixed(3), speedPct: +(speed * 100).toFixed(3), bombCm: +(bomb * 100).toFixed(2), poses: c.poses, flushes: c.flushes }));
        assert.ok(pos < L.pos, `shot origin within ${L.pos * 100} cm at ${hz} fps, K ${K}: ${pos}`);
        assert.ok(dir < .002, `shot direction within 0.11 degrees at ${hz} fps, K ${K}: ${dir}`);
        assert.ok(speed < .001, `shot speed within 0.1 % at ${hz} fps, K ${K}: ${speed}`);
        assert.ok(bomb < L.bomb, `bomb origin within ${L.bomb * 100} cm at ${hz} fps, K ${K}: ${bomb}`);
        assert.ok(c.poses <= (hz === 30 ? 120 : 90) && c.flushes > 0, `fewer local visual updates at ${hz} fps: ${c.poses}`);
      }
    }
  } finally { f.reset(); }
});
