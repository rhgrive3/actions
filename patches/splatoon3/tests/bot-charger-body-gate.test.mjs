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
  // A swimming target is a 0.675 m sphere centred above the low squid aim point.
  assert.equal(chargerShotFitsBody({ aimYaw: 0.5 / 20, aimPitch: 0, target: { form: 'squid' } }, actor, ctxAt(20), 20), true);
});

test('body gate: a squid miss below and to the side does not fit', () => {
  const actor = chargerActor();
  // 8.8 m, 0.073 rad to the side and 0.052 rad low: the line passes under the sphere.
  assert.equal(chargerShotFitsBody({ aimYaw: 0.073, aimPitch: -0.052, target: { form: 'squid' } }, actor, ctxAt(8.8), 8.8), false);
  // Aimed high by the same amount the line crosses the sphere.
  assert.equal(chargerShotFitsBody({ aimYaw: 0, aimPitch: 0.052, target: { form: 'squid' } }, actor, ctxAt(8.8), 8.8), true);
});

test('body gate: height difference does not change the side tolerance', () => {
  const actor = chargerActor();
  const pitch = Math.atan2(-4.8, 12); // shooting down 4.8 m at 12 m horizontal
  const ctx = { ...ctxAt(12), idealPitch: pitch };
  assert.equal(chargerShotFitsBody({ aimYaw: 0.39 / 12, aimPitch: pitch, target: { form: 'kid' } }, actor, ctx, 12), true);
  assert.equal(chargerShotFitsBody({ aimYaw: 0.39 / 12, aimPitch: 0, target: { form: 'kid' } }, actor, ctxAt(12), 12), true);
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

test('body gate: bamboozler (2-shot) bypasses the 0.9s lethal wait and uses its fast maxHold cadence', () => {
  const actor = chargerActor();
  actor.weapon = { ...actor.weapon, id: 's3-charger-light', sourceMainActor: 'WeaponChargerLight', chargeTime: 0.33, rangeMax: 19.56 };
  const brain = { seeTimer: 2, react: 0, strafeS: 0.5, aimYaw: 0.03, aimPitch: 0, target: { form: 'kid' } };
  let t = 0;
  while (actor.intent.fire && t < 1.0) {
    applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), { ...ctxAt(14), range: 19.56, off: 0.04 });
    t += 1 / 60;
  }
  assert.equal(actor.intent.fire, false, 'bamboozler releases well before 0.9s lethal wait');
  assert.ok(t < 0.5, `expected fast bamboozler release (<0.5s), got ${t.toFixed(2)}s`);
});

test('body gate: close-range lethal hold caps wait below 0.9s so rushed chargers do not stall', () => {
  const actor = chargerActor();
  actor.weapon = { ...actor.weapon, id: 's3-charger-normalscope', sourceMainActor: 'WeaponChargerNormalScope', scoped: true, rangeMax: 26.04 };
  // dist=7.5 < closeDist(10.5), charge=1.0 -> fullCharge at close range
  const brain = { seeTimer: 2, react: 0, strafeS: 0.5, aimYaw: 0.12, aimPitch: 0, target: { form: 'kid' } };
  let t = 0;
  while (actor.intent.fire && t < 1.0) {
    applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), { ...ctxAt(7.5), range: 26.04, off: 0.12 });
    t += 1 / 60;
  }
  assert.equal(actor.intent.fire, false, 'releases at close-range wait cap');
  assert.ok(t < CHARGER_BODY_GATE_MAX_WAIT - 0.15, `expected close-range cap <0.75s, got ${t.toFixed(2)}s`);
});

test('body gate: goo tuber (keeper) does not deadlock when aim stays outside tightTol * 2.2', () => {
  const actor = chargerActor();
  actor.weapon = { ...actor.weapon, id: 's3-charger-keeper', sourceMainActor: 'WeaponChargerKeeper', chargeTime: 1.25, rangeMax: 20.0 };
  actor.weaponRunner = { charging: true, charge: 0.80, cooldown: 0 };
  // off=0.20 > tightTol*2.2 (~0.07): previously keeper had no force-release fallback
  const brain = { seeTimer: 2, react: 0, strafeS: 0.5, aimYaw: 0.20, aimPitch: 0, target: { form: 'kid' } };
  let t = 0;
  while (actor.intent.fire && t < 2.0) {
    applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), { ...ctxAt(14), range: 20.0, off: 0.20 });
    t += 1 / 60;
  }
  assert.equal(actor.intent.fire, false, 'keeper force-releases after waitCap + 0.3s instead of deadlocking');
  assert.ok(t >= CHARGER_BODY_GATE_MAX_WAIT + 0.3 - 1e-6 && t < 1.3, `expected ~1.2s release, got ${t.toFixed(2)}s`);
});
