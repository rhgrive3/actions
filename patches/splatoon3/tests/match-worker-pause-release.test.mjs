import { workerOwnerDeps, workerStepDeps } from './match-worker-vm-deps.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import { boot, pad, STEP } from '../../reliability/tests/pause-fixture.mjs';
import * as bridge from '../runtime/match-bridge.mjs';
import { resetPlatformInput } from '../../local-quality/platform-input.mjs';
import { FixedClock, installClock, runSimulation } from '../runtime/clock.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const rawOwner = read('../runtime/match-owner.mjs');
const rawWorker = read('../runtime/match-simulation.mjs');
const code = rawOwner.replace(/^import [^;]+;/gm, '')
  .replaceAll('export function', 'function').replaceAll('export const', 'const')
  .replace('import.meta.url', JSON.stringify('https://example.invalid/patches/splatoon3/runtime/match-owner.mjs'));
const stepText = rawWorker.slice(rawWorker.indexOf('function step('), rawWorker.indexOf('function snapshotSpecial('));

async function match(weapon) {
  const h = await boot();
  h.actor.setWeapon(weapon);
  h.actor.isLocal = true;
  h.G.projectiles.throwBomb = () => h.shots.push({ kind: 'bomb' });
  return h;
}
function actualTicks(h, n) {
  installClock({ G: h.G });
  for (let i = 0; i < n; i++) h.frame(STEP);
}
async function workerMatch(weapon) {
  const page = await match(weapon), worker = await match(weapon);
  const { port1, port2 } = new MessageChannel();
  const pass = f => function (g, dt, opts) { installClock({ G: worker.G }); return f(g, dt, opts); };
  const step = vm.runInNewContext(stepText + '\nstep;', {
    ...workerStepDeps,
    ...bridge, G: worker.G, camera() {}, resetPlatformInput, runSimulation: pass(runSimulation), diagnosticRandom: null
  });
  worker.G.game = worker.game;
  worker.G.input = worker.input;
  worker.game.s3Clock = new FixedClock();
  page.game.s3Clock = new FixedClock();
  worker.rig._advanceJumpAim = () => {};
  let portThread, disposed, failure;
  class Thread {
    constructor() { portThread = this; }
    postMessage(value, buffers = []) { port1.postMessage(value, buffers); }
    terminate() { port1.close(); port2.close(); }
    receive(data) { this.onmessage({ data }); }
  }
  const prepare = vm.runInNewContext(code + '\nprepare;', {
    ...workerOwnerDeps,
    ...bridge, Worker: Thread, URL, performance, structuredClone, setTimeout, clearTimeout,
    createSmoother: () => ({ record() {}, draw() {}, settle() {} }),
    cameraSample: () => ({ mode: 'fixed' }),
    // Startup and presentation are outside this authority-only fixture.
    present: () => {},
    on(_name, fn) { disposed = fn; return () => {}; },
    console: { warn(error) { failure = error; } }
  });
  page.G.paint.level = { faces: [] };
  for (const a of page.m.actors) a.character._rendered = true;
  const ready = prepare(page.game, page.G, page.m, { current: () => true }, '1');
  portThread.receive({ type: 'ready' });
  await ready;
  const takeovers = [], platformResets = [];
  function deliver() {
    while (true) {
      const data = receiveMessageOnPort(port2)?.message;
      if (!data) return;
      assert.equal(data.type, 'steps');
      let count = 0;
      for (const d of data.frames) {
        if (d.menuTakeover) takeovers.push({ id: d.id, freeze: d.freeze, ink: worker.actor.ink });
        if (d.platformInputReset) platformResets.push({ id: d.id, freeze: d.freeze, ink: worker.actor.ink });
        count += d.count; step(d);
      }
      portThread.receive({ first: data.frames[0].id, id: data.frames.at(-1).id, count,
        cells: new Uint32Array(), atlas: new Float64Array() });
      assert.equal(failure, undefined);
    }
  }
  function frame(dt = STEP, options = {}, drain = true) {
    page.input.pollPad();
    page.m._simulationOwner.advance(page.game, dt, options, page.game.s3Clock);
    assert.equal(failure, undefined);
    if (drain) deliver();
  }
  return { page, worker, frame, deliver, takeovers, platformResets, close: () => disposed({ match: page.m }) };
}

for (const [weapon, button, isArmed] of [
  ['charger', 7, r => r.charging || r.s3ReleaseHold],
  ['shooter', 5, r => r.aimingSub || r.s3SubReady?.pending],
]) {
  test(`${weapon}: offline pause cancels an admitted held gamepad action`, async t => {
    // The direct owner is the existing reference for the same physical input.
    const direct = await match(weapon);
    direct.setPads(pad([button])); actualTicks(direct, 25);
    assert.ok(isArmed(direct.actor.weaponRunner), 'direct real runner must be armed');
    const directInk = direct.actor.ink;
    direct.game.pause();
    direct.setPads(pad([]));
    direct.game.resume();
    actualTicks(direct, 6);
    assert.equal(direct.shots.length, 0);
    assert.ok(direct.actor.ink >= directInk);

    for (const race of ['pause ticks', 'no tick', 'delayed queue', 'full tick budget', 'frozen resume', 'hold through resume']) await t.test(race, async () => {
      const h = await workerMatch(weapon);
      try {
        const { page, worker, frame } = h;
        page.setPads(pad([button]));
        for (let i = 0; i < 25; i++) frame();
        assert.ok(isArmed(worker.actor.weaponRunner), 'Worker actually received and armed');
        if (race === 'delayed queue') { frame(STEP, {}, false); frame(STEP, {}, false); }
        if (race === 'full tick budget') {
          frame(6 * STEP, {}, false); frame(6 * STEP, {}, false);
          const { sentTicks, ticks } = page.game.matchWorkerStats;
          assert.equal(sentTicks - ticks, 12, 'exercise the complete outstanding-tick cap');
        }
        const priorPacket = page.game.matchWorkerStats.sent;
        page.game.pause();
        page.setPads(pad(race === 'hold through resume' ? [button] : []));
        if (race === 'pause ticks') for (let i = 0; i < 6; i++) frame();
        if (race === 'no tick') frame(STEP / 2);
        page.game.resume();
        if (race === 'frozen resume') frame(STEP, { freezeInput: true });
        if (race === 'delayed queue' || race === 'full tick budget') {
          frame(STEP, {}, false);
          if (race === 'full tick budget') assert.equal(page.game.matchWorkerStats.sent, priorPacket, 'the full queue must refuse the new packet');
          h.deliver();
        }
        for (let i = 0; i < 6; i++) frame();
        assert.equal(worker.shots.length, 0, 'menu release is not a shot or bomb throw');
        assert.equal(!!isArmed(worker.actor.weaponRunner), false);
        assert.equal(h.takeovers.length, 1);
        assert.ok(worker.actor.ink >= h.takeovers[0].ink, 'nothing is spent after the true cancellation boundary');
        assert.equal(h.takeovers[0].id, priorPacket + 1, 'never rewrite an older queued input');
        if (race === 'frozen resume') assert.equal(h.takeovers[0].freeze, true);
        if (race === 'hold through resume') {
          page.setPads(pad([]));
          for (let i = 0; i < 6; i++) frame();
          assert.equal(worker.shots.length, 0, 'release of interrupted hold remains canceled');
        }
        page.setPads(pad([button]));
        for (let i = 0; i < 40; i++) frame();
        page.setPads(pad([]));
        for (let i = 0; i < 10; i++) frame();
        assert.equal(worker.shots.length, 1, 'new legitimate hold and release works');
        assert.equal(h.takeovers.length, 1, 'later packets cannot cancel the fresh action');
      } finally { h.close(); }
    });
  });
}

for (const [weapon, button, isArmed] of [
  ['charger', 7, r => r.charging || r.s3ReleaseHold],
  ['shooter', 5, r => r.aimingSub || r.s3SubReady?.pending],
]) {
  test(`${weapon}: platform reset retires the Worker hold, even at a full queue`, async () => {
    const h = await workerMatch(weapon);
    try {
      const { page, worker, frame } = h;
      page.setPads(pad([button]));
      for (let i = 0; i < 25; i++) frame();
      assert.ok(isArmed(worker.actor.weaponRunner), 'Worker owned the interrupted hold');
      frame(6 * STEP, {}, false); frame(6 * STEP, {}, false);
      const before = page.game.matchWorkerStats.sent;
      resetPlatformInput(page.input, page.controller); // the actual fullscreen/blur handler
      page.setPads(pad([]));
      frame(STEP, {}, false);
      assert.equal(page.game.matchWorkerStats.sent, before);
      h.deliver();
      frame(STEP, { freezeInput: true });
      for (let i = 0; i < 6; i++) frame();
      assert.equal(worker.shots.length, 0);
      assert.equal(!!isArmed(worker.actor.weaponRunner), false);
      assert.deepEqual(h.platformResets.map(x => [x.id, x.freeze]), [[before + 1, true]]);
      assert.equal(h.takeovers.length, 0, 'platform reset is not a menu event');
      page.setPads(pad([button]));
      for (let i = 0; i < 40; i++) frame();
      page.setPads(pad([]));
      for (let i = 0; i < 10; i++) frame();
      assert.equal(worker.shots.length, 1, 'a new legitimate release still works');
      assert.equal(h.platformResets.length, 1);
    } finally { h.close(); }
  });
}
