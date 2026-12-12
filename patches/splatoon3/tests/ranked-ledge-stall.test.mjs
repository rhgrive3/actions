import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgeStallTime } from '../runtime/ranked/bots.mjs';

// A slow but steady approach must not count as a stall at any update rate;
// standing still at the lip must, after about the same time at any rate.
const node = { x: 0, y: 0.33, z: 0 };
function approach(hz, speed, seconds) {
  const brain = {}, dt = 1 / hz, pos = { x: 0, y: 0, z: -1.4 };
  let peak = 0;
  for (let i = 0; i < Math.round(seconds * hz); i++) {
    pos.z = Math.min(0, pos.z + speed * dt);
    peak = Math.max(peak, ledgeStallTime(brain, node, pos, dt));
  }
  return peak;
}

test('slow approach toward a ledge node never reads as stalled', () => {
  for (const hz of [30, 60, 120, 144]) for (const speed of [0.4, 0.9, 1.15]) {
    assert.ok(approach(hz, speed, 1.2) < 0.3, `${hz} Hz at ${speed} m/s`);
  }
});

test('standing at the lip crosses 0.3 s at the same time for any update rate', () => {
  for (const hz of [30, 60, 120, 144]) {
    const brain = {}, dt = 1 / hz, pos = { x: 0, y: 0, z: -0.5 };
    let t = 0, crossed = NaN;
    for (let i = 0; i < hz; i++) { t += dt; if (ledgeStallTime(brain, node, pos, dt) > 0.3 && !Number.isFinite(crossed)) crossed = t; }
    assert.ok(crossed > 0.3 && crossed < 0.3 + 2 / hz + 1e-9, `${hz} Hz crossed at ${crossed}`);
  }
});

test('a new waypoint or renewed progress resets the stall time', () => {
  const brain = {}, pos = { x: 0, y: 0, z: -0.5 };
  for (let i = 0; i < 30; i++) ledgeStallTime(brain, node, pos, 1 / 60);
  assert.ok(brain._ledgeStallT > 0.4);
  assert.equal(ledgeStallTime(brain, { x: 1, y: 0.33, z: 0 }, pos, 1 / 60), 0);
  for (let i = 0; i < 30; i++) ledgeStallTime(brain, node, pos, 1 / 60);
  pos.z = -0.4;
  assert.equal(ledgeStallTime(brain, node, pos, 1 / 60), 0);
  assert.equal(ledgeStallTime(brain, null, pos, 1 / 60), 0);
});

test('a bot pushed back from the waypoint is not stalled while it walks back in', () => {
  for (const hz of [30, 60, 120, 144]) {
    const brain = {}, dt = 1 / hz, pos = { x: 0, y: 0, z: -1.4 };
    while (pos.z < -0.6) { pos.z = Math.min(-0.6, pos.z + 0.9 * dt); ledgeStallTime(brain, node, pos, dt); }
    pos.z = -0.95; // contact push-back on the same waypoint
    let peak = ledgeStallTime(brain, node, pos, dt);
    for (let i = 0; i < hz; i++) { pos.z = Math.min(0, pos.z + 0.9 * dt); peak = Math.max(peak, ledgeStallTime(brain, node, pos, dt)); }
    assert.ok(peak < 0.3, `${hz} Hz peak ${peak}`);
    // Standing still afterwards still reads as stalled.
    let t = 0; for (let i = 0; i < hz; i++) t = ledgeStallTime(brain, node, pos, dt);
    assert.ok(t > 0.3, `${hz} Hz still ${t}`);
  }
});
