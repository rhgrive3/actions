import test from 'node:test';
import assert from 'node:assert/strict';
import { installIntermediateTickBudget } from '../intermediate-tick-budget.mjs';
import { installDistanceOffscreenThrottle } from '../distance-offscreen-throttle.mjs';

const DT = 1 / 60;
function fixture(slot = 0) {
  const calls = [];
  const G = { poseUnseen: true, game: { s3Clock: { advancing: true, finalTick: true } }, match: { opts: {}, state: 'playing', actors: [1, 2, 3, 4] } };
  class Character {
    constructor() { Object.assign(this, { inWorld: true, rootInit: true, form: 'kid', elapsed: 0, _dotSlot: slot }); }
    update(dt, s) { calls.push([dt, s.firing]); this.elapsed += dt; this.form = s.form; }
    getMuzzle() { return this.elapsed; }
  }
  installDistanceOffscreenThrottle({ Character }, G);
  installIntermediateTickBudget({ Character }, G);
  return { G, calls, ch: new Character(), s: { isBot: true, form: 'kid', firing: false, charge: 0 } };
}

test('a bot pose nobody sees is updated on every fourth tick and loses no time', () => {
  for (let slot = 0; slot < 8; slot++) {
    const f = fixture(slot);
    for (let i = 0; i < 400; i++) f.ch.update(DT, f.s);
    assert.ok(f.calls.length >= 99 && f.calls.length <= 102, `${f.calls.length} updates`);
    assert.ok(f.calls.every(([dt]) => dt <= 4 / 60 + 1e-9));
    assert.ok(Math.abs(f.ch.elapsed + f.ch._itbDeferredDt - 400 / 60) < 1e-9);
  }
});

test('a muzzle read always sees the pose of the previous tick', () => {
  for (const every of [1, 2, 3, 5, 6, 7]) {
    const f = fixture(3);
    for (let i = 1; i <= 240; i++) {
      if (i % every === 0) assert.ok(Math.abs(f.ch.getMuzzle() - (i - 1) / 60) < 1e-9);
      f.ch.update(DT, f.s);
    }
  }
});

test('a changed state pays the owed ticks under the old state and starts on its own tick', () => {
  const f = fixture(1);
  for (let i = 0; i < 6; i++) f.ch.update(DT, f.s);
  const before = f.calls.length;
  assert.ok(f.ch._itbDeferredDt > 0);
  f.s.firing = true;
  f.ch.update(DT, f.s);
  const added = f.calls.slice(before);
  assert.deepEqual(added.map(([, firing]) => firing), [false, true]);
  assert.equal(added[1][0], DT);
  f.s.form = 'swim';
  f.ch.update(DT, f.s);
  assert.equal(f.ch.form, 'swim', 'a form change is applied on its own tick');
});

test('specials, death, the local player, replicas, other states and the page keep every tick', () => {
  const cases = [
    (f) => { f.s.specialActive = true; }, (f) => { f.s.alive = false; }, (f) => { f.s.isBot = false; f.s.isLocal = true; },
    (f) => { f.s.isBot = false; f.s.remote = true; f.ch.s3DistanceThrottle = false; }, (f) => { f.G.match.state = 'intro'; },
    (f) => { f.G.poseUnseen = false; f.ch.s3DistanceThrottle = false; }, (f) => { f.ch.s3UnseenPoseBudget = false; f.ch.s3DistanceThrottle = false; },
  ];
  cases.forEach((prepare, i) => {
    const f = fixture(); prepare(f);
    for (let n = 0; n < 20; n++) f.ch.update(DT, f.s);
    assert.equal(f.calls.length, 20, `case ${i}`);
  });
});

test('procedural Worker bots reach six ticks only while no pose consumer needs them', () => {
  for (let slot = 0; slot < 8; slot++) {
    const { ch, s, calls } = fixture(slot);
    ch.proceduralBotPose = true;
    for (let i = 0; i < 360; i++) {
      if (i >= 180 && i % 5 === 0) assert.ok(Math.abs(ch.getMuzzle() - i * DT) < 1e-9);
      if (i === 180) assert.ok(calls.length >= 30 && calls.length <= 32);
      ch.update(DT, s);
    }
    assert.ok(calls.every(([dt]) => dt <= .1));
    assert.equal(ch._itbDroppedDt, 0);
    assert.ok(Math.abs(ch.getMuzzle() - 6) < 1e-9);
    s.firing = true;
    ch.update(DT, s);
    assert.deepEqual(calls.at(-1), [DT, true]);
  }
});

test('a deferred worker bot reads a stable animation key once per tick', () => {
  const { ch, s } = fixture(0);
  let reads = 0;
  Object.defineProperty(s, 'extraState', { enumerable: true, get() { reads++; return 'stable'; } });
  ch.update(DT, s);
  ch.update(DT, s);
  assert.ok(ch._itbDeferredDt > 0);
  reads = 0;
  ch.update(DT, s);
  assert.equal(reads, 1);
  assert.equal(ch._itbDeferredDt, 2 * DT);
  assert.equal(ch.getMuzzle(), 3 * DT);
});
