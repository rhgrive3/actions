import test from 'node:test';
import assert from 'node:assert/strict';
import { createBotMotionAudit, summarizeMotionAudit } from '../../../scripts/benchmarks/lib/bot-motion-audit.mjs';

const STEP = 1 / 60;

function actor() {
  return {
    alive: true, grounded: true, groundTeam: 1, submerged: false, yaw: 0,
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, contacts: {},
    intent: { move: { x: 0, z: 0 }, fire: false, squid: false, jump: false },
  };
}

// The Actor grants a squid request unless the callback sets a.refuseSquid (a
// weapon-busy refusal); the audit reads the realized a.form.
function drive(seconds, update) {
  const a = actor(), b = { mode: 'paint', aimYaw: 0 };
  const audit = createBotMotionAudit({ actors: [a], brains: [b], stepSec: STEP });
  for (let tick = 0; tick < seconds * 60; tick++) {
    update(a, b, tick * STEP);
    a.form = a.intent.squid && !a.refuseSquid ? 'squid' : 'kid';
    a.pos.x += a.vel.x * STEP; a.pos.z += a.vel.z * STEP;
    audit.afterTick(tick);
  }
  return audit.finalize()[0];
}

test('a straight swim reads as natural', () => {
  const row = drive(5, (a) => { a.vel.x = 0; a.vel.z = 6; a.intent.squid = true; a.submerged = true; });
  assert.equal(row.reversals, 0);
  assert.equal(row.loopTicks, 0);
  assert.equal(row.squidFlickers, 0);
  assert.equal(row.swimWobbles, 0);
  assert.equal(row.controllableTicks, 300);
});

test('circling on the spot counts as a loop', () => {
  // 1 m radius, one lap per second: ~6.3 m of path every second, no net progress.
  const row = drive(6, (a, _b, t) => {
    const w = Math.PI * 2;
    a.vel.x = Math.cos(w * t) * w; a.vel.z = -Math.sin(w * t) * w;
  });
  assert.ok(row.loopTicks > 120, `loop ticks ${row.loopTicks}`);
  assert.ok(row.byMode.paint.loopTicks === row.loopTicks);
});

test('walking back and forth every 0.4 s is dithering', () => {
  const row = drive(4, (a, _b, t) => { a.vel.z = Math.floor(t / 0.4) % 2 === 0 ? 4 : -4; });
  assert.ok(row.reversals >= 8, `reversals ${row.reversals}`);
  assert.ok(row.ditherTicks > 60, `dither ticks ${row.ditherTicks}`);
  assert.ok(Object.keys(row.ctx).some((k) => k.startsWith('dither:paint,human,nofire,')));
});

test('a two-tick dive between shots is a squid flicker with its context', () => {
  const row = drive(3, (a, _b, t) => {
    const phase = Math.floor(t * 60) % 30;
    a.intent.squid = phase < 2;
    a.intent.fire = phase >= 2 && phase < 10;
    a.vel.z = 3;
  });
  assert.ok(row.squidFlickers >= 5, `flickers ${row.squidFlickers}`);
  assert.ok(Object.keys(row.ctx).some((k) => k.startsWith('flicker:brief-squid,g1,')));
  const sum = summarizeMotionAudit([row]);
  assert.ok(sum.squidFlickersPerMin > 100);
  assert.ok(Math.abs(sum.controllableMinutes - 3 / 60) < 1e-9);
});

test('dead or super-jumping actors are not audited', () => {
  const dead = drive(1, (a, _b, t) => { a.alive = t > 0.5 - 1e-9; a.vel.z = 4; });
  assert.equal(dead.controllableTicks, 30);
  const jumping = drive(1, (a, _b, t) => { a.superJumpState = t < 0.25 - 1e-9 ? { phase: 'flight' } : null; a.vel.z = 4; });
  assert.equal(jumping.controllableTicks, 45);
});

test('a squid request the weapon refuses is audited as the kid form it stays in', () => {
  const row = drive(2, (a) => { a.intent.squid = true; a.refuseSquid = true; a.vel.z = 4; });
  assert.equal(row.squidToggles, 0);
  assert.equal(row.squidFlickers, 0);
  assert.equal(row.swimTicks, 0);
  assert.ok(row.walkOwnInkTicks > 100, `walk on own ink ${row.walkOwnInkTicks}`);
});

test('an excluded stretch clears the heading history: walking the other way after it is no reversal', () => {
  // North for 1 s, dead for 1 s, then south: no reversal was ever made while controllable.
  const row = drive(3, (a, _b, t) => { a.alive = !(t >= 1 && t < 2); a.vel.z = t < 1.5 ? 4 : -4; });
  assert.equal(row.reversals, 0);
});
