import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChargerCombat, chargerShotFitsBody, CHARGER_BODY_GATE_MAX_WAIT } from '../runtime/bot-ai-charger.mjs';

const makeMove = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }, multiplyScalar(s) { this.x *= s; this.z *= s; return this; } });
const chargerActor = () => ({
  id: 7, alive: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
  weapon: { id: 'charger', kind: 'charger', sourceMainActor: 'WeaponChargerNormal', chargeTime: 1, rangeMax: 24.037,
    catalogRecord: { parameters: { CollisionParam: { InitRadiusForPlayer: 0.125 } } } },
  weaponRunner: { charging: true, charge: 1, cooldown: 0 },
  intent: { fire: true, squid: false },
});
const ctxAt = (dist) => ({ family: 'charger', dist, range: 24, dx: 0, dz: dist, enemyVisible: true, aimed: true,
  off: 0.03, inkFrac: 0.8, idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0 });

test('body gate: a lethal charge fits only when the line passes within hurt radius + shot radius', () => {
  const actor = chargerActor();
  // 20 m: 0.3 m lateral miss fits (0.35 + 0.125 hit radius), 0.6 m does not.
  assert.equal(chargerShotFitsBody({ aimYaw: 0.3 / 20, aimPitch: 0, target: { form: 'kid' } }, actor, ctxAt(20), 20), true);
  assert.equal(chargerShotFitsBody({ aimYaw: 0.6 / 20, aimPitch: 0, target: { form: 'kid' } }, actor, ctxAt(20), 20), false);
  // A swimming target has the larger 0.675 m sphere.
  assert.equal(chargerShotFitsBody({ aimYaw: 0.6 / 20, aimPitch: 0, target: { form: 'squid' } }, actor, ctxAt(20), 20), true);
});

test('body gate: the old 0.032 rad floor no longer releases a near miss; the wait cap still releases', () => {
  const actor = chargerActor();
  // 0.03 rad at 20 m = 0.6 m: inside the old tightTol floor, outside the body.
  const brain = { seeTimer: 2, react: 0, strafeS: 0.5, aimYaw: 0.03, aimPitch: 0, target: { form: 'kid' } };
  applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), ctxAt(20));
  assert.equal(actor.intent.fire, true, 'keeps holding the full charge on a near miss');
  let t = 1 / 60;
  while (actor.intent.fire && t < 2) { applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), ctxAt(20)); t += 1 / 60; }
  assert.equal(actor.intent.fire, false, 'releases once the wait cap passes');
  assert.ok(t >= CHARGER_BODY_GATE_MAX_WAIT - 1e-9, `waited ${t.toFixed(2)} s`);
  // On the body it releases at once.
  const onBody = chargerActor();
  applyChargerCombat({ seeTimer: 2, react: 0, strafeS: 0.5, aimYaw: 0.01, aimPitch: 0, target: { form: 'kid' } }, {}, onBody, 1 / 60, makeMove(), ctxAt(20));
  assert.equal(onBody.intent.fire, false);
});
