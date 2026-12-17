// Bot combat quality rules (2026-11-05): pure decisions plus the composed
// bots.js anchors. Match-level effects are measured with
// scripts/measure-inkwave-bot-duel.mjs / measure-inkwave-bot-combat.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BOT_COMBAT, botNoteSighting, botTickAlert, botAlertPitch, botClearShot, botBlasterAimPoint, botBambooSquidAimPoint, botFireReach, blasterRadius, botStrafePlan, botCoverBomb } from '../runtime/bot-combat-quality.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

test('alert keeps a painting Bot aim near the horizon for a few seconds after a sighting', () => {
  const b = {};
  assert.equal(botAlertPitch(b, -.42), -.42);
  botNoteSighting(b, { pos: { x: 1, y: 2, z: 3 } }, 10);
  assert.deepEqual(b._s3LastSeen, { x: 1, y: 2, z: 3 });
  assert.equal(botAlertPitch(b, -.42), BOT_COMBAT.alertPitch);
  assert.equal(botAlertPitch(b, .3), .3, 'never lowers an upward paint aim');
  botTickAlert(b, BOT_COMBAT.alertSeconds + .01);
  assert.equal(botAlertPitch(b, -.42), -.42);
});

test('fire only with a line of sight from the latest perception tick; lobbers exempt', () => {
  assert.equal(botClearShot({ seeTimer: 1.2 }, 'shooter'), true, 'seen on the latest tick');
  assert.equal(botClearShot({ seeTimer: 1.2 - .2 }, 'shooter'), false, 'one tick without a sighting');
  assert.equal(botClearShot({ seeTimer: .4 }, 'slosher'), true);
  assert.equal(botClearShot({}, 'blaster'), false);
});

test('Blaster feet aim is off by default (measured worse); its rule and the blast reach stay testable', () => {
  const t = { pos: { x: 0, y: 1, z: 8 }, form: 'kid', grounded: true }, v = { y: 1.85 };
  assert.equal(BOT_COMBAT.blasterFeetAim, false);
  assert.equal(botBlasterAimPoint('blaster', t, 8, 10, v), false); assert.equal(v.y, 1.85, 'body aim kept');
  assert.equal(botBlasterAimPoint('blaster', t, 8, 10, v, true), true); assert.ok(Math.abs(v.y - 1.1) < 1e-12);
  for (const [family, target, dist] of [['shooter', t, 8], ['blaster', t, 2], ['blaster', t, 11], ['blaster', { ...t, grounded: false }, 8], ['blaster', { ...t, form: 'squid' }, 8]]) {
    const w = { y: 1.85 }; assert.equal(botBlasterAimPoint(family, target, dist, 10, w, true), false); assert.equal(w.y, 1.85);
  }
  const catalog = { catalogRecord: { parameters: { BlastParam: { DistanceDamage: [{ Distance: 1 }, { Distance: 3.385 }] } } } };
  assert.equal(blasterRadius(catalog), 3.385);
  assert.equal(blasterRadius({ splashRadius: 2.6 }), 2.6);
  assert.ok(Math.abs(botFireReach('blaster', 10, catalog) - (10 + 3.385 * .7)) < 1e-12);
  assert.ok(Math.abs(botFireReach('shooter', 10, catalog) - 10.8) < 1e-12);
});

test('strafe keeps its direction for at least a second and flips only sometimes', () => {
  // each plan draws: duration, side (first time) or flip, amplitude
  const plan = (b, draws) => { let i = 0; botStrafePlan(b, () => draws[i++]); };
  const b = {};
  plan(b, [.9, .1, .5]); assert.equal(b.strafe, -1); assert.ok(b.strafeT >= BOT_COMBAT.strafeMin && b.strafeT <= BOT_COMBAT.strafeMin + BOT_COMBAT.strafeSpan);
  plan(b, [.9, .9, .5]); assert.equal(b.strafe, -1, 'draw above the flip share keeps the side');
  plan(b, [.9, .2, .5]); assert.equal(b.strafe, 1, 'draw below the flip share flips');
});

test('cover bomb only for a target that just broke line of sight at throwing distance', () => {
  const actor = { grounded: true };
  const base = () => ({ bombCd: 0, seeTimer: 0, target: {}, lostTimer: .5 });
  assert.equal(botCoverBomb(base(), actor, 8, 100, 70, 1, () => 0), BOT_COMBAT.coverBombLift);
  for (const [patch, dist, ink] of [[{ seeTimer: .5 }, 8, 100], [{ lostTimer: 2 }, 8, 100], [{ bombCd: 1 }, 8, 100], [{}, 2, 100], [{}, 20, 100], [{}, 8, 60]])
    assert.equal(botCoverBomb({ ...base(), ...patch }, actor, dist, ink, 70, 1, () => 0), 0);
  const b = base(); botCoverBomb(b, actor, 8, 100, 70, 1, () => 0);
  assert.equal(b._bombAim, true); assert.ok(b.bombCd >= 5);
});

test('composed bots.js wires each rule exactly once', () => {
  const code = adaptBuildSource('src/game/bots.js', fs.readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8'));
  for (const call of ['botTickAlert(this, dt)', 'if (this.target && this.seeTimer >= 1.2 - 1e-9) botNoteSighting(this, this.target, G.time);', 'botBlasterAimPoint(family, t, dist, range, _v)', 'if (this.strafeT <= 0) botStrafePlan(this);',
    'botClearShot(this, family)', 'botFireReach(family, range, w)', 'botCoverBomb(this, a, dist, a.ink, selectedSubCost(a, SUB), dt)', 'wantPitch = botAlertPitch(this, wantPitch);'])
    assert.equal(code.split(call).length - 1, 1, call);
});

test('cover bomb blocks non-lob utility subs, special/jump/climb/busy weapon states, and NaN inputs', () => {
  const base = () => ({ bombCd: 0, seeTimer: 0, target: {}, lostTimer: .5 });

  // Non-lob / deployable / zero-gravity subs must not be lobbed with +0.35 lift
  for (const sub of ['beakon', 'inkMine', 'splashWall', 'sprinkler', 'angleShooter']) {
    const b = base();
    const actor = { grounded: true, weapon: { sub } };
    assert.equal(botCoverBomb(b, actor, 8, 100, 60, 1, () => 0), 0, `${sub} must not trigger cover bomb`);
    assert.equal(b._bombAim, undefined);
  }

  // Lobbed bombs & utility clouds remain allowed
  for (const sub of ['bomb', 'suction', 'burst', 'autobomb', 'fizzy', 'torpedo', 'pointSensor', 'toxicMist']) {
    const b = base();
    const actor = { grounded: true, weapon: { sub } };
    assert.equal(botCoverBomb(b, actor, 8, 100, 60, 1, () => 0), BOT_COMBAT.coverBombLift, `${sub} should allow cover bomb`);
  }

  // Special, super jump, climbing, dead, or busy weapon states must block cover bomb
  for (const patch of [
    { specialActive: { id: 'ultraStamp' } },
    { superJumpState: { phase: 'air' } },
    { climbing: true },
    { alive: false },
    { intent: { special: true } },
    { weaponRunner: { rolling: true } },
    { weaponRunner: { streaming: true } },
    { weaponRunner: { aimingSub: true } },
    { weaponRunner: { catalogState: { pending: true } } },
    { weaponRunner: { catalogState: { canopyOpen: true } } },
  ]) {
    const b = base();
    const actor = { grounded: true, weapon: { sub: 'bomb' }, ...patch };
    assert.equal(botCoverBomb(b, actor, 8, 100, 70, 1, () => 0), 0);
    assert.equal(b._bombAim, undefined);
  }

  // NaN / non-positive inputs must not bypass range or probability checks
  const actor = { grounded: true, weapon: { sub: 'bomb' } };
  assert.equal(botCoverBomb(base(), actor, NaN, 100, 70, 1, () => 0), 0);
  assert.equal(botCoverBomb(base(), actor, 8, 100, 70, NaN, () => 0), 0);
  assert.equal(botCoverBomb(base(), actor, 8, 100, 70, 0, () => 0), 0);
  assert.equal(botCoverBomb(base(), actor, 8, NaN, 70, 1, () => 0), 0);

  // botTickAlert must not poison _s3Alert on NaN dt
  const alertBrain = { _s3Alert: 2.0 };
  botTickAlert(alertBrain, NaN);
  assert.equal(alertBrain._s3Alert, 2.0);
});

test('botBambooSquidAimPoint lifts squid aim height strictly for Bamboozler', () => {
  const target = { pos: { x: 1, y: 2, z: 3 }, smoothY: 0.25, form: 'squid' };
  const bamboo = { id: 's3-charger-light', sourceMainActor: 'WeaponChargerLight' };
  const out = { x: 1, y: 2.55, z: 3 };
  assert.equal(botBambooSquidAimPoint('charger', bamboo, target, out), true);
  assert.ok(Math.abs(out.y - (2 + 0.25 + BOT_COMBAT.bambooSquidAimHeight)) < 1e-9);

  // Non-bamboo chargers, non-chargers, and human form stay untouched
  for (const [fam, w, form] of [
    ['charger', { id: 's3-charger-keeper', sourceMainActor: 'WeaponChargerKeeper' }, 'squid'],
    ['charger', { id: 's3-charger-long', sourceMainActor: 'WeaponChargerLong' }, 'squid'],
    ['charger', bamboo, 'human'],
    ['shooter', bamboo, 'squid'],
  ]) {
    const o = { x: 1, y: 2.55, z: 3 };
    assert.equal(botBambooSquidAimPoint(fam, w, { ...target, form }, o), false);
    assert.equal(o.y, 2.55);
  }
});
