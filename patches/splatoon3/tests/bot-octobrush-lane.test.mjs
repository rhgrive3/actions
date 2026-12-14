import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBrushTurfPaint } from '../runtime/bot-ai-brush.mjs';

function brush() {
  const brain = { _pathRemaining: () => 12, t: 2 };
  const actor = {
    id: 2, form: 'kid', alive: true, hp: 100, groundTeam: 1, grounded: true,
    weapon: { id: 's3-brush-normal', sourceMainActor: 'WeaponBrushNormal' },
    weaponRunner: { cooldown: 0, catalogState: {} },
    intent: {}, _prevIntent: {},
  };
  const cache = { multiActive: true, effOwn: 0.70, nearOwn: 0.39, sampledMidOwn: 0.9,
    nearUnpainted: true, effEnemy: 0 };
  const move = { x: 0, z: 1, set(x, y, z) { this.x = x; this.z = z; } };
  function tick(ink) {
    actor._prevIntent = actor.intent;
    actor.intent = { fire: false, squid: false };
    return applyBrushTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, ink,
      { cache, wantPaintNow: true, timeLeft: 30 });
  }
  return { brain, actor, cache, tick };
}

test('Octobrush can make a refill lane after sliding onto dry ground without changing aim', () => {
  const { actor, brain, tick } = brush();
  tick(0.20);
  assert.equal(actor.intent.squid, true);
  actor.groundTeam = 0;
  actor.form = 'squid';
  tick(0.20);
  assert.equal(actor.intent.squid, false);
  assert.equal(actor.intent.fire, false);
  actor.form = 'kid';
  assert.equal(tick(0.20), null);
  assert.equal(actor.intent.fire, true);
  tick(0.17);
  assert.equal(actor.intent.fire, false, 'no continuous roll');
  actor.groundTeam = 1;
  tick(0.17);
  assert.equal(brain._brushAI.paintRecovering, true);
  assert.equal(actor.intent.squid, true);
});

test('Octobrush recovery respects cooldown and the reserve for returning to refill routing', () => {
  const { actor, brain, tick } = brush();
  actor.groundTeam = 0;
  tick(0.2);
  actor.weaponRunner.cooldown = 0.08;
  tick(0.2);
  assert.equal(actor.intent.fire, false);
  assert.equal(brain._brushAI.paintRecovering, true);
  actor.weaponRunner.cooldown = 0;
  tick(0.11);
  assert.equal(actor.intent.fire, false);
  assert.equal(brain._brushAI.paintRecovering, false);
});
