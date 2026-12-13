import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgeStalled } from '../runtime/ranked/bots.mjs';

// The ledge hop fires only when the distance to the current waypoint has not
// changed by 3 cm, net, over the last 0.3 s. Every case runs at several update
// rates so the decision does not depend on the frame interval.
const node = { x: 0, y: 0.33, z: 0 };
const RATES = [30, 60, 120, 144];
function run(hz, seconds, zAt, brain = {}) {
  const dt = 1 / hz, pos = { x: 0, y: 0, z: zAt(0) };
  let first = NaN, any = false;
  for (let i = 1; i <= Math.round(seconds * hz); i++) {
    pos.z = zAt(i * dt);
    if (ledgeStalled(brain, node, pos, dt)) { any = true; if (!Number.isFinite(first)) first = i * dt; }
  }
  return { first, any, brain };
}

test('slow approach toward a ledge node never reads as stalled', () => {
  for (const hz of RATES) for (const speed of [0.4, 0.9, 1.15]) {
    assert.equal(run(hz, 1.2, t => Math.min(-0.05, -1.4 + speed * t)).any, false, `${hz} Hz at ${speed} m/s`);
  }
});

test('standing at the lip reads as stalled once a full window has passed', () => {
  for (const hz of RATES) {
    const { first } = run(hz, 1, () => -0.5);
    assert.ok(first >= 0.3 - 1e-9 && first < 0.3 + 2 / hz + 1e-9, `${hz} Hz first stalled at ${first}`);
  }
});

test('a bot wedged at the lip and jittering by more than 3 cm still reads as stalled', () => {
  for (const hz of RATES) for (const amp of [0.04, 0.08]) {
    const { first } = run(hz, 1.5, t => -0.5 + amp * Math.sin(2 * Math.PI * 3.1 * t));
    assert.ok(first < 1.0, `${hz} Hz amplitude ${amp} first stalled at ${first}`);
  }
});

test('backing off slowly is not a stall', () => {
  for (const hz of RATES) for (const speed of [0.15, 0.5]) {
    assert.equal(run(hz, 1.2, t => -0.5 - speed * t).any, false, `${hz} Hz backing at ${speed} m/s`);
  }
});

test('a bot pushed back from the waypoint is not stalled while it walks back in', () => {
  for (const hz of RATES) {
    // 0.9 m/s to 0.60 m, pushed to 0.95 m at 1 s, then 0.9 m/s again.
    const z = t => t < 0.8889 ? -1.4 + 0.9 * t : t < 1 ? -0.6 : Math.min(-0.05, -0.95 + 0.9 * (t - 1));
    const walk = run(hz, 1.9, z);
    assert.equal(walk.any, false, `${hz} Hz`);
    // Standing at the lip afterwards is still a stall.
    assert.ok(run(hz, 0.6, () => -0.05, walk.brain).any, `${hz} Hz standing still after push-back`);
  }
});

test('a single update as long as the window does not count as a stall', () => {
  const brain = {}, pos = { x: 0, y: 0, z: -0.5 };
  ledgeStalled(brain, node, pos, 1 / 60);
  assert.equal(ledgeStalled(brain, node, pos, 0.4), false);
  for (let i = 0; i < 17; i++) assert.equal(ledgeStalled(brain, node, pos, 1 / 60), false);
  for (let i = 0; i < 2; i++) ledgeStalled(brain, node, pos, 1 / 60);
  assert.equal(ledgeStalled(brain, node, pos, 1 / 60), true);
});

test('a new waypoint, death or pause clears the window', () => {
  const brain = {}, pos = { x: 0, y: 0, z: -0.5 };
  for (let i = 0; i < 30; i++) ledgeStalled(brain, node, pos, 1 / 60);
  assert.equal(ledgeStalled(brain, node, pos, 1 / 60), true);
  assert.equal(ledgeStalled(brain, { x: 1, y: 0.33, z: 0 }, pos, 1 / 60), false);
  for (let i = 0; i < 30; i++) ledgeStalled(brain, node, pos, 1 / 60);
  assert.equal(ledgeStalled(brain, null, pos, 1 / 60), false);
  assert.equal(ledgeStalled(brain, node, pos, 1 / 60), false);
});
