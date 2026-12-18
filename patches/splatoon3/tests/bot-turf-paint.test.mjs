import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  botEvaluateTurfPaint,
  botValidateFlankShot,
  botStabilizeTurfAim,
  botClimbSlopePitch,
  botTurfPitchReady,
  botApplyTurfPaintMechanics,
  botApplyTurfCombatPaint,
  botScorePaintCandidate,
  botRawWeaponFamily,
  botWeaponPaintProfile,
  botRefillPuddleMinInkFrac,
  botRefillThresholds,
  botApplyRefillPuddle,
  resolvePathStrafeScale,
  botMidProbeParams,
  botResolveProbeGroundY,
  botSwimTransitDist,
  botApplyTurfTransit,
  botTrySprinklerTurfThrow,
  botSafeRankedFire,
  hasRealPaintArena,
  botAdvancePathAndTrackProgress,
  botRecordPaintGoal,
} from '../runtime/bot-turf-paint.mjs';
import { MAIN_WEAPON_CATALOG } from '../runtime/main-weapon-catalog-data.mjs';
import { UNTOUCHED_PARITY_WEAPON_IDS } from '../runtime/bot-ai-weapon-turf-overrides.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from './source-fixture.mjs';
import { adaptSource } from '../adapter.mjs';

test('weapon-family & sub-archetype pitch calibration upgrades Brella, Splatana, Stringer, Roller, and sub-variants', () => {
  const G = { level: { faces: [1, 2] } };
  const brain = { sweep: 0 };

  const brellaActor = { pos: { x: 0, y: 0, z: 0 }, weapon: { catalogRecord: { family: 'brella' } } };
  assert.equal(botRawWeaponFamily(brellaActor.weapon, 'shooter'), 'brella');
  assert.equal(botStabilizeTurfAim(brain, G, brellaActor, 'shooter', 0, 0, -0.42).pitch, -0.02);

  const splatanaActor = { pos: { x: 0, y: 0, z: 0 }, weapon: { catalogRecord: { family: 'splatana' } } };
  assert.equal(botRawWeaponFamily(splatanaActor.weapon, 'splatana'), 'splatana');
  assert.equal(botStabilizeTurfAim(brain, G, splatanaActor, 'splatana', 0, 0, -0.42).pitch, -0.09);

  const stringerActor = { pos: { x: 0, y: 0, z: 0 }, weapon: { catalogRecord: { family: 'stringer' } } };
  assert.equal(botRawWeaponFamily(stringerActor.weapon, 'stringer'), 'stringer');
  assert.equal(botStabilizeTurfAim(brain, G, stringerActor, 'stringer', 0, 0, -0.42).pitch, 0.0);

  const rollerActor = { pos: { x: 0, y: 0, z: 0 }, weapon: { catalogRecord: { family: 'roller' } } };
  assert.equal(botRawWeaponFamily(rollerActor.weapon, 'roller'), 'roller');
  assert.equal(botStabilizeTurfAim(brain, G, rollerActor, 'roller', 0, 0, -0.42).pitch, -0.22);

  // Sub-archetypes: Dynamo Roller, LACT-450, Explosher
  const dynamoProf = botWeaponPaintProfile({ sourceMainActor: 'WeaponRollerHeavy' }, 'roller');
  assert.equal(dynamoProf.pitch, -0.15);
  const lactProf = botWeaponPaintProfile({ sourceMainActor: 'WeaponStringerShort' }, 'stringer');
  assert.equal(lactProf.stringerChargeCap, 0.14);
  assert.equal(lactProf.strafe, 0.40);
  const explosherProf = botWeaponPaintProfile({ sourceMainActor: 'WeaponSlosherLauncher' }, 'slosher');
  assert.equal(explosherProf.pitch, -0.06);
});

test('terrain slope compensation adjusts pitch uphill and downhill along active navigation waypoint', () => {
  const actor = { pos: { x: 0, y: 0, z: 0 }, weapon: { catalogRecord: { family: 'shooter' } } };
  const brain = { path: [0], pi: 0, sweep: 0 };

  const uphillG = { nav: { nodes: [{ x: 0, y: 1.5, z: 4 }] }, level: { faces: [1] } };
  const upAim = botStabilizeTurfAim(brain, uphillG, actor, 'shooter', 0, 0, -0.10);
  assert.ok(upAim.pitch > -0.05, `expected uphill pitch > -0.05, got ${upAim.pitch}`);

  const downhillG = { nav: { nodes: [{ x: 0, y: -1.5, z: 4 }] }, level: { faces: [1] } };
  const downAim = botStabilizeTurfAim(brain, downhillG, actor, 'shooter', 0, 0, -0.10);
  assert.ok(downAim.pitch < -0.15, `expected downhill pitch < -0.15, got ${downAim.pitch}`);
});

test('multi-point paint detection caches per perception epoch and applies Schmitt-trigger hysteresis', () => {
  let calls = 0;
  const G = {
    level: { faces: new Array(12).fill({}) },
    paint: {
      grid: new Uint8Array(64),
      regionStats(_x, _y, _z, _r, _t, out) {
        calls++;
        out.own = 0.78;
        out.enemy = 0.02;
        out.empty = 0.20;
        out.n = 20;
        return out;
      },
    },
  };
  const actor = { pos: { x: 0, y: 0, z: 0 }, team: 1, weapon: { range: 12 } };
  const brain = { _paintObservationEpoch: 1, _turfPaintLatch: true };
  const move = { x: 0, z: 1 };
  const ahead = { own: 0.78, enemy: 0.02, empty: 0.20, n: 20 };

  const keepPainting = botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
  assert.equal(keepPainting, true);
  assert.equal(calls, 3);

  const keepPaintingCached = botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
  assert.equal(keepPaintingCached, true);
  assert.equal(calls, 3);

  const wellPainted = { own: 0.92, enemy: 0.0, empty: 0.08, n: 20 };
  brain._paintObservationEpoch = 2;
  G.paint.regionStats = (_x, _y, _z, _r, _t, out) => {
    calls++;
    out.own = 0.92;
    out.enemy = 0.0;
    out.empty = 0.08;
    out.n = 20;
    return out;
  };
  const stopPainting = botEvaluateTurfPaint(brain, G, actor, move, true, 0, wellPainted, 0.8);
  assert.equal(stopPainting, false);
  assert.equal(brain._turfPaintLatch, false);
});

test('pitch-readiness gate blocks shooting into the floor immediately after foot-paint / refill puddle', () => {
  const actor = { weapon: { catalogRecord: { family: 'shooter' } } };
  const brain = {
    mode: 'paint',
    _footPaint: false,
    _footPaintCooldown: 1.8,
    aimPitch: -0.68,
    t: 5.0,
    _puddleT: 4.8,
  };
  assert.equal(botTurfPitchReady(brain, actor, 'shooter', -0.10), false);
  brain.aimPitch = -0.20;
  assert.equal(botTurfPitchReady(brain, actor, 'shooter', -0.10), true);
});

test('authentic Splatoon 3 strategy mechanics: strafe painting, special hold/unleash, buzzer-beater sub, and ally deconfliction', () => {
  const shooterActor = {
    id: 1,
    team: 0,
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, z: 4 },
    intent: { fire: true, sub: false, special: true },
    specialReady: () => true,
    weapon: { catalogRecord: { family: 'shooter' }, range: 13 },
  };
  const brain = { t: 1.0, bombCd: 0, _turfMultiCache: { flankBias: 0.25, effOwn: 0.5, effEnemy: 0.2 } };
  const move = { x: 0, z: 1 };
  const G = {
    match: { mode: 'turf', time: 42, duration: 180 },
    paint: { coverage: () => [0.48, 0.36] },
    nav: { nodes: [{ x: 12, y: 0, z: 12 }] },
    level: {
      faces: new Array(12).fill({}),
      spawnPads: [{ x: 0, y: 0, z: -40 }, { x: 0, y: 0, z: 40 }],
    },
    actors: [
      shooterActor,
      { id: 2, team: 0, dead: false, hp: 100, pos: { x: 10, y: 0, z: 10 }, bot: { goal: 0 } },
    ],
  };

  // During 30 < time <= 50s hold window, non-combat paint mode saves Special for final 30s
  botApplyTurfPaintMechanics(brain, G, shooterActor, 1 / 60, move, true, 0, 0.85);
  assert.ok(Math.abs(move.x) > 0.2, `expected lateral strafe in move.x, got ${move.x}`);
  assert.equal(shooterActor.intent.special, false, 'expected special held during 50s..30s window');

  // In final 4s, both Special unleash and buzzer-beater Sub throw activate
  G.match.time = 2.5;
  botApplyTurfPaintMechanics(brain, G, shooterActor, 1 / 60, move, true, 0, 0.85);
  assert.equal(shooterActor.intent.special, true, 'expected special unleashed in final 30s');
  assert.equal(shooterActor.intent.sub, true, 'expected buzzer-beater bomb throw in final 4s');

  // Ally deconfliction supports integer node IDs on other.bot.goal
  const st = { empty: 0.5, enemy: 0.1, own: 0.4 };
  const nearAllyScore = botScorePaintCandidate(brain, G, shooterActor, { x: 12, y: 0, z: 12 }, 10, 0.5, st, 5.0);
  const freeLaneScore = botScorePaintCandidate(brain, G, shooterActor, { x: -20, y: 0, z: 12 }, 10, 0.5, st, 5.0);
  assert.ok(freeLaneScore > nearAllyScore + 1.5, `expected free lane (${freeLaneScore}) > near-ally lane (${nearAllyScore})`);
});

test('live INKWAVE engine integration: Level + Physics + NavGraph + PaintSystem + BotBrain on Kelpline Dome', async () => {
  const headlessRenderer = () => ({
    capabilities: { getMaxAnisotropy: () => 1 }, target: null,
    getRenderTarget() { return this.target; }, getClearColor(out) { return out.setRGB(0, 0, 0); },
    getClearAlpha() { return 0; }, setRenderTarget(t) { this.target = t; },
    setClearColor() {}, clear() {}, render() {},
  });
  const f = await fixture({
    realProjectiles: true,
    adaptNative: (rel, s) => rel === 'src/game/bots.js' ? adaptBuildSource(rel, s) : adaptSource(rel, s),
    extraExports: `
      export { BotBrain } from './inkwave-public/src/game/bots.js';
      export { NavGraph } from './inkwave-public/src/game/nav.js';
      export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
    `,
  });
  const { G } = f;
  G.level = new f.Level(f.MAP_LAYOUTS.kelpline);
  G.physics = new f.Physics(G.level);
  G.nav = new f.NavGraph(G.level, G.physics);
  G.paint = new f.PaintSystem(headlessRenderer(), G.level, { atlasSize: 1024, maxDensity: 2 });
  G.match.mode = 'turf';
  G.match.time = 155;
  G.match.duration = 180;

  try {
    const a = f.make('shooter');
    a.isBot = true;
    a.pos.set(0, 2, -18);
    a.bot = new f.BotBrain(a);
    for (let i = 0; i < 120; i++) {
      G.match.time -= 1 / 60;
      f.tick(a, 1);
      a.bot.update(1 / 60);
      G.projectiles.update(1 / 60);
    }
    const [cov0] = G.paint.coverage();
    assert.ok(cov0 > 0, `expected live PaintSystem team 0 coverage > 0, got ${cov0}`);
    assert.ok(Number.isFinite(a.bot.aimPitch) && Number.isFinite(a.bot.aimYaw));
  } finally {
    G.paint.dispose?.();
  }
});

test('combat approach path-painting & foot-clearing operates across weapon families', () => {
  const G = { match: { mode: 'turf', time: 60 } };
  const move = { x: 0, z: 1 };

  // Shooter stuck on enemy ink (groundTeam === 2) clears feet with low-look shot
  const stuckShooter = {
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    groundTeam: 2,
    intent: { fire: false, squid: true },
    weapon: { catalogRecord: { family: 'shooter' }, range: 12 },
    weaponRunner: { cooldown: 0 },
  };
  const stuckBrain = {};
  const pitchOut = botApplyTurfCombatPaint(stuckBrain, G, stuckShooter, 1 / 60, move, true, 0, 0, 8, 12, 0.8);
  assert.equal(stuckShooter.intent.fire, true, 'expected fire to clear feet on enemy ink');
  assert.equal(stuckShooter.intent.squid, false, 'expected squid canceled to shoot feet');
  assert.equal(pitchOut, -0.32, 'expected steep downward pitch to hit ground underfoot');

  // Splatana approaching enemy out of range (dist > range * 1.08) on unpainted ground lays down path
  const approachingSplatana = {
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    groundTeam: 0,
    intent: { fire: false, squid: true },
    weapon: { catalogRecord: { family: 'splatana' }, range: 10 },
    weaponRunner: { cooldown: 0, charging: false },
  };
  const slashPitch = botApplyTurfCombatPaint(stuckBrain, G, approachingSplatana, 1 / 60, move, true, 0, 0, 15, 10, 0.8);
  assert.equal(approachingSplatana.intent.fire, true, 'expected tap slash to lay path');
  assert.equal(slashPitch, -0.10, 'expected forward slash pitch');

  // Roller on own ink approaching enemy switches to squid swim
  const ownInkRoller = {
    pos: { x: 0, y: 0, z: 0 },
    team: 0,
    groundTeam: 1,
    intent: { fire: true, squid: false },
    weapon: { catalogRecord: { family: 'roller' }, range: 8 },
    weaponRunner: { cooldown: 0, charging: false },
  };
  botApplyTurfCombatPaint(stuckBrain, G, ownInkRoller, 1 / 60, move, true, 0, 0, 12, 8, 0.8);
  assert.equal(ownInkRoller.intent.squid, true, 'expected swim in through own ink');
  assert.equal(ownInkRoller.intent.fire, false, 'expected fire suppressed while swimming in');
});

test('Dread Wringer & sub-variants are cleanly recognized and calibrated', () => {
  const dreadProf = botWeaponPaintProfile({ catalogRecord: { family: 'slosher' }, id: 's3-slosher-double' }, 'slosher');
  assert.equal(dreadProf.pitch, -0.11);
  assert.equal(dreadProf.sweepAmp, 0.40);
});

test('composed bots.js wires bot-turf-paint hooks exactly once and resets all state variables', () => {
  const raw = fs.readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  const composed = adaptBuildSource('src/game/bots.js', raw);
  assert.ok(composed.includes('botEvaluateTurfPaint('));
  assert.ok(composed.includes('botStabilizeTurfAim('));
  assert.ok(composed.includes('botApplyTurfPaintMechanics('));
  assert.ok(composed.includes('botScorePaintCandidate('));
  assert.ok(composed.includes('this._rollerRollTime = 0'));
  assert.ok(composed.includes('this._rollerSwimGap = 0'));
  assert.ok(composed.includes('this._smoothStrafe = null'));
});

test('p4pre L-3: composed reset assigns _brushHoldKid and _turfHoldKid exactly once each', () => {
  const raw = fs.readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  const composed = adaptBuildSource('src/game/bots.js', raw);
  const count = (needle) => composed.split(needle).length - 1;
  assert.equal(count('this._brushHoldKid = false'), 1, 'reset must assign _brushHoldKid exactly once (no duplicate)');
  assert.equal(count('this._turfHoldKid = false'), 1, 'reset must assign _turfHoldKid exactly once');
});

test('roller weapon-calibrated rollHold controls rolling cycle per weapon archetype (Carbon vs Big Swig)', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = { x: 0, z: 1 };

  // 1. Carbon Roller (rollHold = 0.15s)
  const carbonActor = {
    weapon: { sourceMainActor: 'WeaponRollerCompact', id: 's3-roller-carbon' },
    weaponRunner: { rolling: true, cooldown: 0 },
    intent: { fire: true, squid: false },
    groundTeam: 1,
  };
  const carbonBrain = { _turfPaintLatch: true, _rollerRollTime: 0.14 };
  botApplyTurfPaintMechanics(carbonBrain, G, carbonActor, 0.02, move, true, 0, 0.8);
  // At 0.14 + 0.02 = 0.16s >= 0.15s, roll time expires and transitions to squid swim recovery
  assert.equal(carbonBrain._rollerRollTime, 0, 'carbon roll time reset');
  assert.equal(carbonBrain._rollerSwimGap, 0.22, 'carbon swim gap set to 0.22');
  assert.equal(carbonActor.intent.fire, false, 'fire dropped');
  assert.equal(carbonActor.intent.squid, true, 'swimming entered');

  // 2. Big Swig Roller (rollHold = 0.36s)
  const bigSwigActor = {
    weapon: { sourceMainActor: 'WeaponRollerWide', id: 's3-roller-wide' },
    weaponRunner: { rolling: true, cooldown: 0 },
    intent: { fire: true, squid: false },
    groundTeam: 1,
  };
  const bigSwigBrain = { _turfPaintLatch: true, _rollerRollTime: 0.20 };
  botApplyTurfPaintMechanics(bigSwigBrain, G, bigSwigActor, 0.05, move, true, 0, 0.8);
  // At 0.20 + 0.05 = 0.25s < 0.36s, Big Swig is STILL rolling!
  assert.ok(Math.abs(bigSwigBrain._rollerRollTime - 0.25) < 1e-6, 'big swig continues rolling past 0.20s');
  assert.equal(bigSwigActor.intent.fire, true, 'big swig maintains fire while rolling');
  assert.equal(bigSwigActor.intent.squid, false, 'not in squid yet');
});

test('macro-plaza 6.5m paint evaluation caches across nearby candidates and cross-team bots with TTL expiry', () => {
  let statsCalls = 0;
  const mockPaint = {
    grid: new Uint8Array(64),
    regionStats(x, y, z, r, team, out) {
      statsCalls++;
      out.empty = 0.40;
      out.own = 0.50; // for team 0, own is team 0
      out.enemy = 0.10;
      out.n = 64;
      return out;
    },
  };
  const G = {
    level: { faces: new Array(12).fill({}) },
    match: { mode: 'turf', time: 100 },
    paint: mockPaint,
  };
  const brain = { t: 10 };
  const team0Actor = { id: 1, team: 0, weapon: { range: 12 } };
  const team1Actor = { id: 2, team: 1, weapon: { range: 12 } };
  const nodeA = { x: 10.0, y: 0, z: 10.0 };
  const nodeB = { x: 11.0, y: 0, z: 10.5 }; // within 2.5m plaza bucket of nodeA
  const st = { empty: 0.4, enemy: 0.1, own: 0.5 };

  // First call computes macro stats
  const scoreA = botScorePaintCandidate(brain, G, team0Actor, nodeA, 10, 0.5, st, 10);
  assert.equal(statsCalls, 1, 'first candidate calls regionStats');

  // Candidate B in same plaza hits cache within 0.5s window
  const scoreB = botScorePaintCandidate(brain, G, team0Actor, nodeB, 10, 0.5, st, 10);
  assert.equal(statsCalls, 1, 'nearby candidate within 2.5m bucket hits plaza cache');
  assert.ok(Number.isFinite(scoreB));

  // Enemy bot (Team 1) in same plaza also hits cache and inverts own/enemy
  const scoreEnemy = botScorePaintCandidate(brain, G, team1Actor, nodeA, 10, 0.5, st, 10);
  assert.equal(statsCalls, 1, 'cross-team candidate hits plaza cache without regionStats re-query');
  assert.ok(Number.isFinite(scoreEnemy));

  // Advancing time past 0.5s expires cache and triggers fresh query
  G.match.time = 99.2; // 0.8s elapsed
  const scoreAExpired = botScorePaintCandidate(brain, G, team0Actor, nodeA, 10, 0.5, st, 10);
  assert.equal(statsCalls, 2, 'expired TTL recalculates macro plaza stats');
  assert.ok(Number.isFinite(scoreAExpired));
});

test('validated aim-pitch gate (_turfPaintValidated) prevents firing even when unvalidated paint latch is true', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = { x: 0, z: 1 };
  const actor = {
    weapon: { catalogRecord: { family: 'shooter' }, id: 's3-shooter-normal' },
    weaponRunner: { cooldown: 0 },
    intent: { fire: false, squid: false },
    groundTeam: 1,
  };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: false };

  // 1. With _turfPaintValidated = false, fire is suppressed despite latch = true
  botApplyTurfPaintMechanics(brain, G, actor, 0.02, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, false, 'fire must be gated off when _turfPaintValidated is false');

  // 2. Once aim pitch stabilizes and _turfPaintValidated becomes true, firing is allowed
  brain._turfPaintValidated = true;
  botApplyTurfPaintMechanics(brain, G, actor, 0.02, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, true, 'fire enabled when _turfPaintValidated is true');
});

test('LACT-450 charge cap honors configured 0.14 threshold without being clamped to 0.18', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = { x: 0, z: 1 };
  const actor = {
    weapon: { sourceMainActor: 'WeaponStringerShort', catalogRecord: { family: 'stringer' }, id: 's3-stringer-short' },
    weaponRunner: { charging: true, charge: 0.15, cooldown: 0 },
    intent: { fire: true, squid: false },
    groundTeam: 1,
  };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true };

  // Profile specifies 0.14
  const profile = botWeaponPaintProfile(actor.weapon, 'stringer');
  assert.equal(profile.stringerChargeCap, 0.14);

  // At charge = 0.15 >= 0.14, stringer releases fire (stops holding fire)
  botApplyTurfPaintMechanics(brain, G, actor, 0.02, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, false, 'LACT-450 releases charge at 0.15 >= 0.14');

  // At charge = 0.12 < 0.14, stringer continues charging (holds fire)
  actor.weaponRunner.charge = 0.12;
  actor.intent.fire = false;
  botApplyTurfPaintMechanics(brain, G, actor, 0.02, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, true, 'LACT-450 continues charging at 0.12 < 0.14');
});

test('combat foot-clearing leaves pitch untouched when weapon cannot clear ink', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = { x: 0, z: 1 };
  const brain = {};

  // 1. Charger cannot foot-clear: pitch must remain untouched at 0.05
  const chargerActor = {
    team: 0,
    groundTeam: 2,
    intent: { fire: false, squid: false },
    weapon: { catalogRecord: { family: 'charger' }, range: 14 },
    weaponRunner: { charging: false, cooldown: 0 },
  };
  const chargerPitch = botApplyTurfCombatPaint(brain, G, chargerActor, 1 / 60, move, true, 0, 0.05, 8, 14, 0.8);
  assert.equal(chargerActor.intent.fire, false, 'charger does not fire foot clear');
  assert.equal(chargerPitch, 0.05, 'charger pitch is preserved instead of being forced downward');

  // 2. Weapon on cooldown cannot foot-clear: pitch must remain untouched
  const shooterCooldownActor = {
    team: 0,
    groundTeam: 2,
    intent: { fire: false, squid: false },
    weapon: { catalogRecord: { family: 'shooter' }, range: 12 },
    weaponRunner: { charging: false, cooldown: 0.15 },
  };
  const shooterPitch = botApplyTurfCombatPaint(brain, G, shooterCooldownActor, 1 / 60, move, true, 0, 0.08, 8, 12, 0.8);
  assert.equal(shooterCooldownActor.intent.fire, false, 'shooter on cooldown cannot fire');
  assert.equal(shooterPitch, 0.08, 'pitch preserved when weapon is on cooldown');
});

test('macro-plaza cache uses 31-bit integer SMI keys and mutates entries in-place on refresh', () => {
  const mockPaint = {
    grid: new Uint8Array(64),
    regionStats(x, y, z, r, team, out) {
      out.empty = 0.50;
      out.own = 0.30;
      out.enemy = 0.20;
      out.n = 32;
      return out;
    },
  };
  const G = {
    level: { faces: new Array(12).fill({}) },
    match: { mode: 'turf', time: 100 },
    paint: mockPaint,
  };
  const brain = { t: 0 };
  const actor = { id: 1, team: 0, weapon: { range: 12 } };
  const node = { x: 5.0, y: 0, z: 5.0 };
  const st = { empty: 0.5, enemy: 0.2, own: 0.3 };

  // First candidate call initializes cache
  botScorePaintCandidate(brain, G, actor, node, 10, 0.5, st, 10);
  assert.ok(mockPaint._macroPlazaCache instanceof Map);
  assert.equal(mockPaint._macroPlazaCache.size, 1);

  // Check that key is a number (31-bit SMI integer, not a string)
  const [key, entry] = Array.from(mockPaint._macroPlazaCache.entries())[0];
  assert.equal(typeof key, 'number', 'plaza cache key must be a 31-bit integer to prevent heap string allocation');
  assert.ok(Number.isSafeInteger(key));

  // Expire TTL (0.8s later) and re-query same plaza node
  G.match.time = 99.2;
  botScorePaintCandidate(brain, G, actor, node, 10, 0.5, st, 10);
  const refreshedEntry = mockPaint._macroPlazaCache.get(key);

  // Entry object must be identical reference (in-place mutation, no new heap object allocated)
  assert.equal(refreshedEntry, entry, 'cache entry must be mutated in-place on refresh to prevent GC churn');
  assert.equal(refreshedEntry.t, 99.2, 'timestamp updated in-place');
});

test('charging weapons hold charge and do not release when pitchReady is false, and long charger fallback respects pitchReady', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = { x: 0, z: 1 };

  // 1. Charger with pitchReady = false holds charge at threshold instead of releasing shot
  const chargerActor = {
    weapon: { catalogRecord: { family: 'charger' }, id: 's3-charger-std' },
    weaponRunner: { charging: true, charge: 0.75, cooldown: 0 },
    intent: { fire: true, squid: false },
    groundTeam: 1,
  };
  const chargerBrain = { _turfPaintLatch: true, _turfPaintValidated: false };
  botApplyTurfPaintMechanics(chargerBrain, G, chargerActor, 0.02, move, true, 0, 0.8);
  assert.equal(chargerActor.intent.fire, true, 'charger must hold charge (fire=true) when pitch is not ready');

  // Once pitch stabilizes (_turfPaintValidated = true), charger releases shot (fire=false)
  chargerBrain._turfPaintValidated = true;
  botApplyTurfPaintMechanics(chargerBrain, G, chargerActor, 0.02, move, true, 0, 0.8);
  assert.equal(chargerActor.intent.fire, false, 'charger releases shot once pitch is ready');

  // Non-charging long charger fallback must not fire when pitchReady = false
  const longChargerActor = {
    weapon: { catalogRecord: { family: 'charger' }, chargeTime: 1.5, id: 's3-eliter' },
    weaponRunner: { charging: false, cooldown: 0 },
    intent: { fire: false, squid: false },
    groundTeam: 1,
  };
  const longChargerBrain = { _turfPaintLatch: true, _turfPaintValidated: false };
  botApplyTurfPaintMechanics(longChargerBrain, G, longChargerActor, 0.02, move, true, 0, 0.8);
  assert.equal(longChargerActor.intent.fire, false, 'long charger fallback must not fire when pitch is not validated');

  // 2. Stringer holds charge when pitchReady = false
  const stringerActor = {
    weapon: { catalogRecord: { family: 'stringer' }, id: 's3-stringer-std' },
    weaponRunner: { charging: true, charge: 0.25, cooldown: 0 },
    intent: { fire: true, squid: false },
    groundTeam: 1,
  };
  const stringerBrain = { _turfPaintLatch: true, _turfPaintValidated: false };
  botApplyTurfPaintMechanics(stringerBrain, G, stringerActor, 0.02, move, true, 0, 0.8);
  assert.equal(stringerActor.intent.fire, true, 'stringer holds charge when pitch is not ready');

  // 3. Splatana holds charge when pitchReady = false
  const splatanaActor = {
    weapon: { catalogRecord: { family: 'splatana' }, id: 's3-wiper-std' },
    weaponRunner: { charging: true, charge: 0.15, cooldown: 0 },
    intent: { fire: true, squid: false },
    groundTeam: 1,
  };
  const splatanaBrain = { _turfPaintLatch: true, _turfPaintValidated: false };
  botApplyTurfPaintMechanics(splatanaBrain, G, splatanaActor, 0.02, move, true, 0, 0.8);
  assert.equal(splatanaActor.intent.fire, true, 'splatana holds charge when pitch is not ready');

  // 4. Splatling holds spin when pitchReady = false
  const splatlingActor = {
    weapon: { catalogRecord: { family: 'splatling' }, id: 's3-splatling-std' },
    weaponRunner: { charging: true, charge: 0.95, cooldown: 0 },
    intent: { fire: true, squid: false },
    groundTeam: 1,
  };
  const splatlingBrain = { _turfPaintLatch: true, _turfPaintValidated: false };
  botApplyTurfPaintMechanics(splatlingBrain, G, splatlingActor, 0.02, move, true, 0, 0.8);
  assert.equal(splatlingActor.intent.fire, true, 'splatling holds spin when pitch is not ready');
});

test('shooter family firing branch requires wantPaintNow (suppresses fire on low ink or active paintPause)', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = { x: 0, z: 1 };
  const actor = {
    weapon: { catalogRecord: { family: 'shooter' }, id: 's3-shooter-normal' },
    weaponRunner: { cooldown: 0 },
    intent: { fire: false, squid: false },
    groundTeam: 1,
  };

  // Case 1: inkFrac <= 0.10 suppresses firing even if latch and validation are true
  const lowInkBrain = { _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0 };
  botApplyTurfPaintMechanics(lowInkBrain, G, actor, 0.02, move, true, 0, 0.08);
  assert.equal(actor.intent.fire, false, 'shooter must not fire when inkFrac <= 0.10');

  // Case 2: paintPause > 0 suppresses firing
  const pauseBrain = { _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0.05 };
  botApplyTurfPaintMechanics(pauseBrain, G, actor, 0.02, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, false, 'shooter must not fire when paintPause > 0');
});

test('roller catalogState.pending suppresses firing without being overwritten by following roll branches', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = { x: 0, z: 1 };
  const actor = {
    weapon: { catalogRecord: { family: 'roller' }, id: 's3-roller-normal' },
    weaponRunner: { catalogState: { pending: true }, cooldown: 0 },
    intent: { fire: true, squid: false },
    groundTeam: 1,
  };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, _rollerRollTime: 0, _rollerSwimGap: 0 };
  botApplyTurfPaintMechanics(brain, G, actor, 0.02, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, false, 'roller with catalogState.pending must set fire=false and not be overwritten');
});

test('brush weapons require a fresh edge when moving on enemy ink and in combat foot clearing', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = { x: 0, z: 1 };
  const actor = {
    weapon: { catalogRecord: { family: 'brush' }, id: 's3-inkbrush' },
    weaponRunner: { cooldown: 0 },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
    groundTeam: 2, // Enemy ink
  };
  const brain = { _turfPaintLatch: false, _turfPaintValidated: false };

  // 1. Paint mode on enemy ink: first tick with _prevIntent.fire=false fires
  botApplyTurfPaintMechanics(brain, G, actor, 0.02, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, true, 'brush fires fresh press on enemy ink');

  // Next tick with _prevIntent.fire=true releases trigger
  actor._prevIntent.fire = true;
  botApplyTurfPaintMechanics(brain, G, actor, 0.02, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, false, 'brush releases trigger on held state to enforce edge');

  // 2. Combat foot-clearing: edge-triggered check
  actor.intent.fire = false;
  actor._prevIntent.fire = false;
  actor.team = 0;
  const combatPitch1 = botApplyTurfCombatPaint(brain, G, actor, 1 / 60, move, true, 0, 0, 5, 8, 0.8);
  assert.equal(actor.intent.fire, true, 'combat foot clearing fires fresh brush press');
  assert.equal(combatPitch1, -0.32);

  // If already firing in prevIntent, combat foot-clearing does not hold trigger
  actor.intent.fire = false;
  actor._prevIntent.fire = true;
  const combatPitch2 = botApplyTurfCombatPaint(brain, G, actor, 1 / 60, move, true, 0, 0, 5, 8, 0.8);
  assert.equal(actor.intent.fire, false, 'combat foot clearing releases held brush trigger');
  assert.equal(combatPitch2, 0);
});

test('allied Tacticooler drink pickup intent is preserved and prevents subsequent squid form overrides', () => {
  const cooler = {
    pos: { x: 2, y: 0, z: 2 },
    team: 1,
    expires: 120,
    taken: new Set(),
  };
  const G = {
    time: 10,
    match: { mode: 'turf', time: 100 },
    projectiles: { _s3SupportCoolers: [cooler] },
  };
  const move = { x: 0, z: 1 };
  const actor = {
    pos: { x: 3, y: 0, z: 3 }, // 1.41m away (< 6.8m)
    team: 1,
    groundTeam: 1, // On friendly ink
    weapon: { catalogRecord: { family: 'roller' }, id: 's3-roller-normal' },
    weaponRunner: { cooldown: 0.15 }, // Would normally trigger squid=true
    intent: { fire: false, squid: true },
  };
  const brain = { _turfPaintLatch: false, _turfPaintValidated: false, _pathRemaining: () => 10 };

  // 1. Paint mechanics maintains kid form near cooler despite roller cooldown on friendly ink
  botApplyTurfPaintMechanics(brain, G, actor, 0.02, move, true, 0, 0.8);
  assert.equal(brain._coolerPickupPending, true);
  assert.equal(actor.intent.squid, false, 'roller near cooler must stay in kid form');

  // 2. Combat paint helper preserves cooler pickup intent
  actor.intent.squid = true;
  botApplyTurfCombatPaint(brain, G, actor, 1 / 60, move, true, 0, 0, 15, 10, 0.8);
  assert.equal(brain._coolerPickupPending, true);
  assert.equal(actor.intent.squid, false, 'combat helper preserves kid form near cooler');
});


test('turf paint and combat paint no-op during specialActive, superJumpState, climbing, and guard utility subs / busy weapons / NaN', () => {
  const G = { match: { mode: 'turf', time: 2.5 } };
  const move = { x: 0, z: 1 };

  // 1. specialActive / superJumpState / climbing / alive:false must not fire, pop squid, or throw subs
  for (const statePatch of [
    { specialActive: { id: 'ultraStamp' } },
    { superJumpState: { phase: 'air' } },
    { climbing: true },
    { alive: false },
  ]) {
    const actor = {
      team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 2,
      weapon: { catalogRecord: { family: 'shooter' }, sub: 'burst', range: 12 },
      weaponRunner: { cooldown: 0 },
      intent: { fire: false, squid: true, sub: false, special: false },
      ...statePatch,
    };
    const brain = { _turfPaintLatch: true, _turfPaintValidated: true, bombCd: 0 };
    botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, move, true, 0, 0.9);
    assert.equal(actor.intent.fire, false);
    assert.equal(actor.intent.sub, false);
    assert.equal(actor.intent.squid, true);

    const p = botApplyTurfCombatPaint(brain, G, actor, 1 / 60, move, true, 0, 0.1, 8, 12, 0.9);
    assert.equal(p, 0.1);
    assert.equal(actor.intent.fire, false);
    assert.equal(actor.intent.sub, false);
  }

  // 2. Utility subs (beakon, inkMine, splashWall, sprinkler, angleShooter, pointSensor, toxicMist) are not thrown as buzzer-beaters even on unit stubs
  for (const sub of ['beakon', 'inkMine', 'splashWall', 'sprinkler', 'angleShooter', 'pointSensor', 'toxicMist']) {
    const actor = {
      team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 1,
      weapon: { catalogRecord: { family: 'shooter' }, sub, range: 12 },
      weaponRunner: { cooldown: 0 },
      intent: { fire: false, squid: true, sub: false, special: false },
    };
    const brain = { _turfPaintLatch: false, _turfPaintValidated: false, bombCd: 0 };
    botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, move, true, 0, 0.9);
    assert.equal(actor.intent.sub, false, `${sub} must not trigger buzzer-beater sub`);
  }

  // 3. Valid buzzer-beater sub clears squid=false and respects charging/canopyOpen conflict
  const burstActor = {
    team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 1,
    weapon: { catalogRecord: { family: 'brella' }, sub: 'burst', range: 11 },
    weaponRunner: { cooldown: 0, catalogState: { canopyOpen: true } },
    intent: { fire: false, squid: true, sub: false, special: false },
  };
  const burstBrain = { _turfPaintLatch: false, _turfPaintValidated: false, bombCd: 0 };
  botApplyTurfPaintMechanics(burstBrain, G, burstActor, 1 / 60, move, true, 0, 0.9);
  assert.equal(burstActor.intent.sub, false, 'must not throw sub while canopyOpen');

  burstActor.weaponRunner.catalogState.canopyOpen = false;
  botApplyTurfPaintMechanics(burstBrain, G, burstActor, 1 / 60, move, true, 0, 0.9);
  assert.equal(burstActor.intent.sub, true, 'valid buzzer-beater sub triggers when not busy');
  assert.equal(burstActor.intent.squid, false, 'buzzer-beater sub clears squid intent');

  // 4. Active cover-bomb aim (_bombAim) is preserved by botApplyTurfCombatPaint (no downward foot-clear override)
  const coverActor = {
    team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 2,
    weapon: { catalogRecord: { family: 'shooter' }, sub: 'bomb', range: 12 },
    weaponRunner: { cooldown: 0 },
    intent: { fire: false, squid: false, sub: false },
  };
  const coverBrain = { _bombAim: true, bombCd: 5 };
  const coverPitch = botApplyTurfCombatPaint(coverBrain, { match: { mode: 'turf', time: 90 } }, coverActor, 1 / 60, move, true, 0, 0.35, 8, 12, 0.9);
  assert.equal(coverPitch, 0.35, 'cover-bomb pitch lift must not be overwritten by foot-clearing');
  assert.equal(coverActor.intent.fire, false);

  // 5. Roller foot-clearing respects catalogState.pending
  const pendingRoller = {
    team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 2,
    weapon: { catalogRecord: { family: 'roller' }, range: 8 },
    weaponRunner: { cooldown: 0, catalogState: { pending: true } },
    intent: { fire: false, squid: false, sub: false },
  };
  const rollerPitch = botApplyTurfCombatPaint({ bombCd: 5 }, { match: { mode: 'turf', time: 90 } }, pendingRoller, 1 / 60, move, true, 0, 0.05, 5, 8, 0.9);
  assert.equal(pendingRoller.intent.fire, false, 'pending roller flick must not fire during foot-clear');
  assert.equal(rollerPitch, 0.05);

  // 6. Missing actor.pos in botScorePaintCandidate and NaN dt/baseYaw in strafe painting stay finite
  const backlineNoPos = { id: 9, team: 0, vel: { x: 2, z: 2 }, weapon: { catalogRecord: { family: 'charger' }, range: 22 } };
  const scoreNoPos = botScorePaintCandidate({ t: 10 }, { level: { faces: new Array(12).fill({}) }, match: { mode: 'turf', time: 100 } }, backlineNoPos, { x: 5, y: 2, z: 5 }, 10, 0.5, { empty: 0.5, enemy: 0.2, own: 0.3 }, 10);
  assert.ok(Number.isFinite(scoreNoPos));

  const nanMove = { x: 0, z: 1 };
  const strafeBrain = { t: 1, _turfPaintLatch: true, _turfPaintValidated: true };
  const strafeActor = {
    id: 1, team: 0, groundTeam: 1,
    weapon: { catalogRecord: { family: 'shooter' }, range: 12 },
    weaponRunner: { cooldown: 0 },
    intent: { fire: true, squid: false, sub: false },
  };
  botApplyTurfPaintMechanics(strafeBrain, { match: { mode: 'turf', time: 100 } }, strafeActor, NaN, nanMove, true, 0, 0.8);
  assert.ok(Number.isFinite(nanMove.x) && Number.isFinite(nanMove.z), 'NaN dt must not poison strafe move vector');
});

test('botRefillPuddleMinInkFrac accurately resolves all 65 catalog weapons and 7 legacy weapons without unit mis-scaling', () => {
  assert.equal(MAIN_WEAPON_CATALOG.records.length, 65);
  const byId = new Map();
  for (const r of MAIN_WEAPON_CATALOG.records) {
    const fakeWeapon = {
      id: r.id,
      kind: 'catalog',
      behaviorKind: r.family,
      catalogRecord: r,
      sourceMainActor: r.sourceActor,
    };
    const minInk = botRefillPuddleMinInkFrac(fakeWeapon, r.family);
    assert.ok(Number.isFinite(minInk) && minInk >= 0.03 && minInk <= 0.22, `${r.id}: got ${minInk}`);
    byId.set(r.id, minInk);
  }
  // High-cost catalog weapons reflect actual InkConsume rather than falling back to 0.03 or 0.09
  assert.ok(Math.abs(byId.get('s3-roller-heavy') - 0.215) < 1e-6, `dynamo expected 0.215, got ${byId.get('s3-roller-heavy')}`);
  assert.ok(Math.abs(byId.get('s3-roller-wide') - 0.095) < 1e-6);
  assert.ok(Math.abs(byId.get('s3-brush-heavy') - 0.053) < 1e-6);
  assert.ok(Math.abs(byId.get('s3-blaster-long') - 0.115) < 1e-6);
  assert.ok(Math.abs(byId.get('s3-slosher-washtub') - 0.122) < 1e-6);
  assert.ok(Math.abs(byId.get('s3-shelter-wide') - 0.115) < 1e-6);
  assert.ok(Math.abs(byId.get('s3-stringer-explosion') - 0.075) < 1e-6);
  assert.ok(Math.abs(byId.get('s3-saber-heavy') - 0.070) < 1e-6);
  // Catalog splatlings never multiply full-charge inkPerShot by 5
  const catMiniSplat = {
    id: 's3-spinner-quick',
    kind: 'catalog',
    behaviorKind: 'splatling',
    inkPerShot: 15,
    inkMin: 4.44,
    catalogRecord: MAIN_WEAPON_CATALOG.records.find(r => r.id === 's3-spinner-quick'),
  };
  assert.ok(Math.abs(botRefillPuddleMinInkFrac(catMiniSplat, 'splatling') - 0.0494) < 1e-4);
  const catDownpour = {
    id: 's3-spinner-downpour',
    kind: 'catalog',
    behaviorKind: 'splatling',
    inkPerShot: 25,
    inkMin: 0,
    catalogRecord: MAIN_WEAPON_CATALOG.records.find(r => r.id === 's3-spinner-downpour'),
  };
  assert.ok(Math.abs(botRefillPuddleMinInkFrac(catDownpour, 'splatling') - 0.055) < 1e-4);

  // Legacy 7 weapons (0..100 ink-point scale): shooter 0.95 & dualies 0.85 must NOT mis-scale to 0.22!
  assert.equal(botRefillPuddleMinInkFrac({ kind: 'shooter', inkPerShot: 0.95 }, 'shooter'), 0.03);
  assert.equal(botRefillPuddleMinInkFrac({ kind: 'dualies', inkPerShot: 0.85 }, 'dualies'), 0.03);
  assert.ok(Math.abs(botRefillPuddleMinInkFrac({ kind: 'roller', flickInk: 9 }, 'roller') - 0.095) < 1e-6);
  assert.ok(Math.abs(botRefillPuddleMinInkFrac({ kind: 'blaster', inkPerShot: 9 }, 'blaster') - 0.095) < 1e-6);
  assert.ok(Math.abs(botRefillPuddleMinInkFrac({ kind: 'slosher', inkPerShot: 7.5 }, 'slosher') - 0.080) < 1e-6);
  assert.ok(Math.abs(botRefillPuddleMinInkFrac({ kind: 'charger', inkFull: 18 }, 'charger') - 0.050) < 1e-6);
  assert.ok(Math.abs(botRefillPuddleMinInkFrac({ kind: 'splatling', inkPerShot: 0.7 }, 'splatling') - 0.040) < 1e-6);
});

test('botApplyRefillPuddle prevents roller stationary-roll soft-lock via rising-edge tap and shot-cost gating', () => {
  const makeRoller = () => ({
    groundTeam: 0,
    grounded: true,
    alive: true,
    weapon: { kind: 'roller', flickInk: 9 },
    weaponRunner: { cooldown: 0, flick: -1 },
    intent: { fire: false, squid: false, sub: false, special: false },
    _prevIntent: { fire: false },
  });
  const brain = { t: 10, aimPitch: -0.8, _puddleT: -9, _puddleHold: 0, _pathRemaining: () => 0.4 };

  // Below flick cost (6% < 9.5%): do not dry-fire, allow passive ink regen while aiming down
  const a = makeRoller();
  const pitchLow = botApplyRefillPuddle(brain, {}, a, 1 / 60, 'roller', 0.06, -0.1);
  assert.equal(pitchLow, -1.0);
  assert.equal(a.intent.fire, false);
  assert.equal(a.intent.squid, false);

  // Above flick cost & cooldown === 0 & !prevFire: emit clean 1-frame rising edge
  botApplyRefillPuddle(brain, {}, a, 1 / 60, 'roller', 0.11, -0.1);
  assert.equal(a.intent.fire, true);
  assert.equal(brain._puddleT, 10);

  // Next tick with _prevIntent.fire === true: drop fire so roller never enters stationary roll
  a._prevIntent.fire = true;
  botApplyRefillPuddle(brain, {}, a, 1 / 60, 'roller', 0.11, -0.1);
  assert.equal(a.intent.fire, false);

  // Remaining cooldown > 1e-6: do not whiff rising edge
  a._prevIntent.fire = false;
  a.weaponRunner.cooldown = 0.01;
  botApplyRefillPuddle(brain, {}, a, 1 / 60, 'roller', 0.11, -0.1);
  assert.equal(a.intent.fire, false);
});

test('botApplyRefillPuddle handles splatling 0.20s min-charge hold, charger tap-release, release-hold protection, and R-PEN rounds', () => {
  const dt = 1 / 60;
  // Splatling holds until 0.20s (12F > 8F ChargeFrameMinCharge) then releases cleanly
  const splatActor = {
    groundTeam: 0,
    grounded: true,
    alive: true,
    weapon: { id: 's3-spinner-quick', kind: 'catalog', behaviorKind: 'splatling', inkMin: 4.44, catalogRecord: MAIN_WEAPON_CATALOG.records.find(r => r.id === 's3-spinner-quick') },
    weaponRunner: { cooldown: 0, charging: true, charge: 0.10, streaming: false },
    intent: { fire: false, squid: false, sub: false, special: false },
    _prevIntent: { fire: true },
  };
  const splatBrain = { t: 5.0, aimPitch: -0.9, _puddleT: 5.0, _puddleHold: 0, _pathRemaining: () => 0.2 };
  for (let i = 0; i < 11; i++) {
    splatBrain.t += dt;
    botApplyRefillPuddle(splatBrain, {}, splatActor, dt, 'splatling', 0.08, -0.1);
    assert.equal(splatActor.intent.fire, true, `splatling must hold through frame ${i + 1}`);
  }
  splatBrain.t += dt;
  botApplyRefillPuddle(splatBrain, {}, splatActor, dt, 'splatling', 0.08, -0.1);
  assert.equal(splatActor.intent.fire, false, 'splatling releases at 0.20s (12F)');
  assert.equal(splatBrain._puddleHold, 0);

  // Charger releases immediately once charge >= 0.04 and updates _puddleT
  const chActor = {
    groundTeam: 0,
    grounded: true,
    alive: true,
    weapon: { kind: 'charger', inkFull: 18 },
    weaponRunner: { cooldown: 0, charging: true, charge: 0.05 },
    intent: { fire: false, squid: false, sub: false, special: false },
    _prevIntent: { fire: true },
  };
  const chBrain = { t: 12.5, aimPitch: -0.9, _puddleT: 12.4, _puddleHold: 0.02, _pathRemaining: () => 0.3 };
  botApplyRefillPuddle(chBrain, {}, chActor, dt, 'charger', 0.02, -0.1);
  assert.equal(chActor.intent.fire, false);
  assert.equal(chBrain._puddleT, 12.5);

  // s3ReleaseHold and catalogState.melee are protected (fire stays false)
  chActor.weaponRunner = { cooldown: 0, charging: false, s3ReleaseHold: true };
  botApplyRefillPuddle(chBrain, {}, chActor, dt, 'charger', 0.12, -0.1);
  assert.equal(chActor.intent.fire, false);
  chActor.weaponRunner = { cooldown: 0, charging: false, catalogState: { melee: true } };
  botApplyRefillPuddle(chBrain, {}, chActor, dt, 'splatana', 0.12, -0.1);
  assert.equal(chActor.intent.fire, false);

  // R-PEN/5H loaded rounds fire via rising-edge tap even below minInk
  const rpenActor = {
    groundTeam: 0,
    grounded: true,
    alive: true,
    weapon: { id: 's3-charger-pencil', kind: 'catalog', behaviorKind: 'charger', catalogRecord: MAIN_WEAPON_CATALOG.records.find(r => r.id === 's3-charger-pencil') },
    weaponRunner: { cooldown: 0, charging: false, catalogState: { rounds: 3 } },
    intent: { fire: false, squid: false, sub: false, special: false },
    _prevIntent: { fire: false },
  };
  botApplyRefillPuddle(chBrain, {}, rpenActor, dt, 'charger', 0.01, -0.1);
  assert.equal(rpenActor.intent.fire, true);
  rpenActor._prevIntent.fire = true;
  botApplyRefillPuddle(chBrain, {}, rpenActor, dt, 'charger', 0.01, -0.1);
  assert.equal(rpenActor.intent.fire, false);
});

test('botApplyRefillPuddle enforces shot-cost gating, aim convergence, edge guards, opt-out, and composed death-clear', () => {
  const dt = 1 / 60;
  const makeBlaster = () => ({
    groundTeam: 0,
    grounded: true,
    alive: true,
    weapon: { kind: 'blaster', inkPerShot: 9 },
    weaponRunner: { cooldown: 0, s3PostShotRemaining: 0 },
    intent: { fire: false, squid: false, sub: false, special: false },
    _prevIntent: { fire: false },
  });
  const brain = { t: 8.0, aimPitch: -0.05, _puddleT: -9, _puddleHold: 0, _pathRemaining: () => 0.5 };

  // Waiting for downward aimPitch convergence
  const b = makeBlaster();
  assert.equal(botApplyRefillPuddle(brain, {}, b, dt, 'blaster', 0.11, -0.1), -1.0);
  assert.equal(b.intent.fire, false);

  // Aim converged but ink below shot cost (6% < 9.5%)
  brain.aimPitch = -0.8;
  botApplyRefillPuddle(brain, {}, b, dt, 'blaster', 0.06, -0.1);
  assert.equal(b.intent.fire, false);

  // Aim converged & ink >= shot cost -> fires & records _puddleT
  botApplyRefillPuddle(brain, {}, b, dt, 'blaster', 0.11, -0.1);
  assert.equal(b.intent.fire, true);
  assert.equal(brain._puddleT, 8.0);

  // specialAllowsMain: killerWail post-40F allows refill puddle, trizooka blocks it
  b.specialActive = { id: 'killerWail', t: 1.0 };
  botApplyRefillPuddle(brain, {}, b, dt, 'blaster', 0.11, -0.1);
  assert.equal(b.intent.fire, true);
  b.specialActive = { id: 'trizooka', t: 1.0 };
  botApplyRefillPuddle(brain, {}, b, dt, 'blaster', 0.11, -0.1);
  assert.equal(b.intent.fire, false);
  b.specialActive = null;

  // remaining = NaN safely skips puddle logic
  const nanBrain = { ...brain, _pathRemaining: () => NaN };
  b.intent.fire = false;
  assert.equal(botApplyRefillPuddle(nanBrain, {}, b, dt, 'blaster', 0.11, -0.1), -0.1);
  assert.equal(b.intent.fire, false);

  // alive === false and s3.squidSpawn suppress firing
  b.alive = false;
  botApplyRefillPuddle(brain, {}, b, dt, 'blaster', 0.11, -0.1);
  assert.equal(b.intent.fire, false);
  b.alive = true; b.s3 = { squidSpawn: { active: true } };
  botApplyRefillPuddle(brain, {}, b, dt, 'blaster', 0.11, -0.1);
  assert.equal(b.intent.fire, false);
  b.s3 = null;

  // _disableTurfPaintPatch falls back to legacy > 0.03 puddle behavior
  const optBrain = { ...brain, _disableTurfPaintPatch: true, _puddleFire: () => true };
  botApplyRefillPuddle(optBrain, {}, b, dt, 'blaster', 0.06, -0.1);
  assert.equal(b.intent.fire, true);

  // Composed bots.js wires botApplyRefillPuddle once and clears _puddleT/_puddleHold on reset & death
  const rawBots = fs.readFileSync('inkwave-public/src/game/bots.js', 'utf8');
  const builtBots = adaptBuildSource('src/game/bots.js', rawBots);
  assert.equal((builtBots.match(/botApplyRefillPuddle\(/g) || []).length, 1);
  assert.ok(builtBots.includes('this._puddleT = -9; this._puddleHold = 0; it.move.set(0, 0, 0);'));
});

test('Track A: resolvePathStrafeScale enforces <= 0.55 cap, speed scaling, and G-3 safety zero guards', () => {
  const navG = { nav: { nodes: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 5 }, { x: 0, y: 0, z: 10 }, { x: 0, y: 0, z: 15 }, { x: 0, y: 0, z: 20 }] } };
  const baseBrain = { path: [0, 1, 2], pi: 1, noProg: 0, _pathRemaining: () => 10, _nearWater: () => false };
  const baseActor = { pos: { x: 0, y: 0, z: 0 }, _rankedOnTower: false };

  const lightWeapon = { catalogRecord: { parameters: { WeaponParam: { MoveSpeed: 0.086 } } } }; // 5.16 m/s
  const heavyWeapon = { catalogRecord: { parameters: { WeaponParam: { MoveSpeed: 0.040 } } } }; // 2.40 m/s
  const lightScale = resolvePathStrafeScale(baseBrain, navG, baseActor, lightWeapon, 'splatling', null);
  const heavyScale = resolvePathStrafeScale(baseBrain, navG, baseActor, heavyWeapon, 'splatling', null);
  assert.ok(lightScale <= 0.55 && lightScale > heavyScale, `expected light (${lightScale}) <= 0.55 and > heavy (${heavyScale})`);
  assert.ok(Math.abs(heavyScale - 0.22) < 1e-6, `expected heavy 0.22, got ${heavyScale}`);

  // G-3 zero guards
  assert.equal(resolvePathStrafeScale({ ...baseBrain, noProg: 0.40 }, navG, baseActor, lightWeapon, 'splatling', null), 0);
  assert.equal(resolvePathStrafeScale(baseBrain, navG, { ...baseActor, _rankedOnTower: true }, lightWeapon, 'splatling', null), 0);
  assert.equal(resolvePathStrafeScale(baseBrain, navG, baseActor, lightWeapon, 'splatling', { suppressStrafe: true }), 0);
  const navGWithLevel = { ...navG, level: { groundHeight: () => 0 } };
  assert.equal(resolvePathStrafeScale({ ...baseBrain, _nearWater: () => true }, navGWithLevel, baseActor, lightWeapon, 'splatling', null), 0);
  // Regression guard: _nearWater must NOT be invoked when G.level.groundHeight is absent
  assert.ok(resolvePathStrafeScale({ ...baseBrain, _nearWater: () => { throw new Error('must not call _nearWater without groundHeight'); } }, navG, baseActor, lightWeapon, 'splatling', null) > 0);
  assert.equal(resolvePathStrafeScale({ ...baseBrain, _pathRemaining: () => 2.0 }, navG, baseActor, lightWeapon, 'splatling', null), 0);
  const steepG = { nav: { nodes: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0.5, z: 5 }, { x: 0, y: 1, z: 10 }, { x: 0, y: 1, z: 15 }, { x: 0, y: 1, z: 20 }] } };
  assert.equal(resolvePathStrafeScale(baseBrain, steepG, baseActor, lightWeapon, 'splatling', null), 0);
});

test('Track A: catalog ID fixes (WeaponRollerNormal=0.45, WeaponSaber*, WeaponSlosherWashtub), PR-1 cache, G-2 high-ground guard, storm & 96-3 sprinkler', () => {
  assert.equal(botWeaponPaintProfile({ id: 'roller', sourceMainActor: 'WeaponRollerNormal' }, 'roller').rollHold, 0.45);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponSaberHeavy' }, 'splatana').sweepAmp, 0.38);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponSaberNormal' }, 'splatana').sweepAmp, 0.44);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponSaberLite' }, 'splatana').strafe, 0.36);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponSlosherWashtub' }, 'slosher').pitch, -0.02);

  // PR-1 probe scaling & cache fields (mock safe defaults)
  const shortP = botMidProbeParams({ range: 10 }, 'shooter');
  const longP = botMidProbeParams({ range: 26 }, 'charger');
  assert.ok(longP.dMid > shortP.dMid && longP.dFlank > shortP.dFlank);

  const mockBrain = { _paintObservationEpoch: 1 };
  botEvaluateTurfPaint(mockBrain, { level: { faces: [1] } }, { pos: { x: 0, y: 0, z: 0 }, team: 0, weapon: { range: 20 } }, { x: 0, z: 1 }, true, 0, { own: 0.4, enemy: 0.2, n: 10 }, 0.8);
  assert.ok(Number.isFinite(mockBrain._turfMultiCache.farNeed));
  assert.ok(Number.isFinite(mockBrain._turfMultiCache.probeReach));
  assert.ok(Number.isFinite(mockBrain._turfMultiCache.farUnpaintedDist));
  assert.equal(typeof mockBrain._turfMultiCache.nearUnpainted, 'boolean');

  // G-2 high-ground empty-fire guard (dy <= -3.6)
  const hgBrain = { path: [0], pi: 0, sweep: 0 };
  const hgActor = { pos: { x: 0, y: 5.0, z: 0 }, weapon: { catalogRecord: { family: 'charger' }, sourceMainActor: 'WeaponChargerLong' } };
  const hgG = { nav: { nodes: [{ x: 0, y: 0.5, z: 8 }] }, level: { faces: [1] } };
  const hgAim = botStabilizeTurfAim(hgBrain, hgG, hgActor, 'charger', 0, 0, 0.02);
  assert.ok(hgAim.pitch <= -0.08, `expected high-ground drop pitch <= -0.08, got ${hgAim.pitch}`);

  // 'storm' special unleash in final 30s + buzzer-beater 'bomb'
  const stormActor = {
    team: 0, grounded: true, pos: { x: 0, y: 0, z: 0 },
    weapon: { catalogRecord: { family: 'slosher' }, special: 'storm', sub: 'bomb', range: 15 },
    weaponRunner: { cooldown: 0 },
    specialReady: () => true,
    intent: { fire: false, squid: false, sub: false, special: false },
  };
  const stormBrain = { bombCd: 0, _turfPaintLatch: false, _turfPaintValidated: false };
  botApplyTurfPaintMechanics(stormBrain, { match: { mode: 'turf', time: 2.0 } }, stormActor, 1 / 60, { x: 0, z: 1 }, true, 0, 0.85);
  assert.equal(stormActor.intent.special, true, 'storm special must unleash in final 30s');
  assert.equal(stormActor.intent.sub, true, 'bomb buzzer-beater must trigger at timeLeft=2.0');

  // 96-3 sprinkler strict guard (ink >= 0.85, cd >= 25s, own < 0.25, high-cost exclusions)
  const spActor = {
    team: 0, grounded: true, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-shooter-heavy', catalogRecord: { family: 'shooter' }, sub: 'sprinkler', range: 16 },
    weaponRunner: { cooldown: 0 },
    intent: { fire: false, squid: false, sub: false, special: false },
  };
  const spBrain = { bombCd: 0 };
  const unpaintedCache = { multiActive: true, effOwn: 0.18, effEnemy: 0.05 };
  const paintedCache = { multiActive: true, effOwn: 0.30, effEnemy: 0.05 };
  assert.equal(botTrySprinklerTurfThrow(spBrain, { match: { mode: 'turf', time: 60 }, time: 10 }, spActor, 0.80, unpaintedCache), false, 'blocked below 0.85 ink');
  assert.equal(botTrySprinklerTurfThrow(spBrain, { match: { mode: 'turf', time: 60 }, time: 10 }, spActor, 0.90, paintedCache), false, 'blocked when effOwn >= 0.25');
  assert.equal(botTrySprinklerTurfThrow(spBrain, { match: { mode: 'turf', time: 60 }, time: 10 }, spActor, 0.90, null), false, 'blocked without multiActive cache');
  assert.equal(botTrySprinklerTurfThrow(spBrain, { match: { mode: 'turf', time: 60 }, time: 10 }, spActor, 0.90, unpaintedCache), true, 'allowed at >= 0.85 ink and effOwn < 0.25');
  assert.equal(spActor.intent.sub, true);
  assert.ok(spBrain.bombCd >= 25.0, `expected cooldown >= 25s, got ${spBrain.bombCd}`);
  assert.ok(spBrain._sprinklerRecoverT > 0);
  // High-cost soft-lock exclusions (s3-charger-pencil, s3-blaster-precision)
  for (const excludedId of ['s3-charger-pencil', 's3-blaster-precision']) {
    const exActor = {
      team: 0, grounded: true, pos: { x: 0, y: 0, z: 0 },
      weapon: { id: excludedId, sub: 'sprinkler', range: 20 },
      weaponRunner: { cooldown: 0 },
      intent: { fire: false, squid: false, sub: false, special: false },
    };
    assert.equal(botTrySprinklerTurfThrow({ bombCd: 0 }, { match: { mode: 'turf', time: 60 }, time: 10 }, exActor, 0.95, unpaintedCache), false, `${excludedId} must be excluded from flat-paint sprinkler throw`);
  }

  // botSafeRankedFire: non-spy brella rising edge vs spy continuous
  const paraActor = {
    weapon: { catalogRecord: { family: 'brella', sourceActor: 'WeaponShelterNormal' } },
    weaponRunner: { cooldown: 0 },
    intent: { fire: true },
  };
  const paraBrain = {};
  botSafeRankedFire(paraBrain, paraActor, 1 / 60, 0.8);
  assert.equal(paraActor.intent.fire, true, 'first tick rising edge');
  botSafeRankedFire(paraBrain, paraActor, 1 / 60, 0.8);
  assert.equal(paraActor.intent.fire, false, 'second tick releases to prevent canopy lock');
  assert.ok(botSwimTransitDist({ range: 12 }, 'shooter') > 2.5);
});

test('Track B: all 26 catalog shooters, dualies, and sloshers derive physics-based profiles without NaN', () => {
  const trackBRecords = MAIN_WEAPON_CATALOG.records.filter(
    r => r.family === 'shooter' || r.family === 'dualies' || r.family === 'slosher'
  );
  assert.equal(trackBRecords.length, 26, `expected 26 Track B catalog weapons, got ${trackBRecords.length}`);

  const byId = new Map();
  for (const rec of trackBRecords) {
    const weapon = {
      id: rec.id,
      kind: 'catalog',
      behaviorKind: rec.family,
      sourceMainActor: rec.sourceActor,
      range: rec.matchmakingRange,
      catalogRecord: rec,
    };
    const prof = botWeaponPaintProfile(weapon, rec.family);
    assert.equal(prof.isTrackBCatalog, true, `${rec.id} must use Track B physics derivation`);
    for (const k of ['pitch', 'sweepAmp', 'sweepRate', 'strafe', 'minPaintInk']) {
      assert.ok(Number.isFinite(prof[k]), `${rec.id}.${k} must be finite, got ${prof[k]}`);
    }
    byId.set(rec.id, { weapon, prof });
  }

  // Long-range shooters (6) & dualies (3) horizontalize to [-0.02, 0.00]
  const longHorizontalIds = [
    's3-shooter-expert', 's3-shooter-heavy', 's3-shooter-long',
    's3-shooter-quicklong', 's3-shooter-triplequick', 's3-shooter-triplemiddle',
    's3-maneuver-gallon', 's3-maneuver-dual', 's3-maneuver-long',
  ];
  for (const id of longHorizontalIds) {
    const { weapon, prof } = byId.get(id);
    assert.ok(prof.pitch >= -0.02 && prof.pitch <= 0.0, `${id} expected horizontal pitch in [-0.02, 0], got ${prof.pitch}`);
    const stabilized = botStabilizeTurfAim({ sweep: 0 }, { level: { faces: [1] } }, { pos: { x: 0, y: 0, z: 0 }, weapon }, weapon.behaviorKind, 0, 0, -0.10);
    assert.equal(stabilized.pitch, prof.pitch, `${id} botStabilizeTurfAim must apply derived horizontal pitch`);
  }

  // Bottle Geyser (C3LB-5): excluded from long-range horizontalization and far probe expansion
  const bottle = byId.get('s3-shooter-flash');
  assert.equal(bottle.prof.isBottleHold, true);
  assert.ok(bottle.prof.pitch <= -0.05, `Bottle hold-auto must NOT horizontalize, got ${bottle.prof.pitch}`);
  assert.equal(botMidProbeParams(bottle.weapon, 'shooter').range, 11.18);

  // MoveSpeed-driven strafe & DegSwerve-driven sweepAmp monotonicity
  assert.ok(byId.get('s3-shooter-quickmiddle').prof.strafe > byId.get('s3-shooter-heavy').prof.strafe, 'N-ZAP85 strafe > .96 Gal');
  assert.ok(byId.get('s3-maneuver-short').prof.strafe > byId.get('s3-maneuver-gallon').prof.strafe, 'Dapple strafe > Glooga');
  assert.ok(byId.get('s3-shooter-precision').prof.sweepAmp > byId.get('s3-shooter-blaze').prof.sweepAmp, 'Splash-o-matic 0 deg sweepAmp > Aerospray');

  // All 6 sloshers derive flat-ground level-to-upward arc [+0.015, +0.05]
  for (const rec of trackBRecords.filter(r => r.family === 'slosher')) {
    const { prof } = byId.get(rec.id);
    assert.ok(prof.pitch >= 0.015 && prof.pitch <= 0.05, `${rec.id} slosher flat pitch expected in [0.015, 0.05], got ${prof.pitch}`);
  }
});

test('Track B: Bottle hold-auto latch (C3LB-4), L3 burst cadence, Gaen GA-4 strict guards, and Slosher G-2/V-split/hysteresis', () => {
  const makeCatalogWeapon = (id) => {
    const rec = MAIN_WEAPON_CATALOG.records.find(r => r.id === id);
    return {
      id: rec.id,
      kind: 'catalog',
      behaviorKind: rec.family,
      sourceMainActor: rec.sourceActor,
      range: rec.matchmakingRange,
      catalogRecord: rec,
    };
  };

  // 1. Bottle Geyser continuous hold-auto across inkFrac 0.25 -> 0.13 (no s.frame reset)
  const bottleW = makeCatalogWeapon('s3-shooter-flash');
  const bottleActor = {
    team: 0, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    weapon: bottleW,
    weaponRunner: { cooldown: 0.05 },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
  };
  const bottleBrain = { _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0 };
  for (const ink of [0.25, 0.18, 0.15, 0.13]) {
    botEvaluateTurfPaint(bottleBrain, { level: { faces: [1] } }, bottleActor, { x: 0, z: 1 }, true, 0, { own: 0.78, enemy: 0, n: 10 }, ink);
    botApplyTurfPaintMechanics(bottleBrain, { match: { mode: 'turf', time: 60 } }, bottleActor, 1 / 60, { x: 0, z: 1 }, true, 0, ink);
    assert.equal(bottleActor.intent.fire, true, `Bottle must hold fire continuously at inkFrac=${ink}`);
  }

  // 2. L3 Nozzlenose burst rising-edge cadence
  const l3W = makeCatalogWeapon('s3-shooter-triplequick');
  const l3Actor = {
    team: 0, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    weapon: l3W,
    weaponRunner: { cooldown: 0, catalogState: { pending: false } },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
    _prevIntent: { fire: false },
  };
  const l3Brain = { _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0 };
  botApplyTurfPaintMechanics(l3Brain, { match: { mode: 'turf', time: 60 } }, l3Actor, 1 / 60, { x: 0, z: 1 }, true, 0, 0.8);
  assert.equal(l3Actor.intent.fire, true, 'L3 fires on rising edge');
  l3Actor._prevIntent.fire = true;
  botApplyTurfPaintMechanics(l3Brain, { match: { mode: 'turf', time: 60 } }, l3Actor, 1 / 60, { x: 0, z: 1 }, true, 0, 0.8);
  assert.equal(l3Actor.intent.fire, false, 'L3 releases between bursts for next rising edge');

  // 3. Gaen FF GA-4 strict guards (blocked on active nav path, noProg > 0, nearWater, low ink; allowed in open flat)
  const gaenW = makeCatalogWeapon('s3-maneuver-long');
  const makeGaenActor = () => ({
    team: 0, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    weapon: gaenW,
    weaponRunner: { cooldown: 0, rollsLeft: 1, dodge: false },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
  });
  const denseCache = { multiActive: true, totalN: 20, effOwn: 0.25, effEnemy: 0.1, flankBias: 0 };
  const navG = { match: { mode: 'turf', time: 60 }, nav: { nodes: [{}, {}, {}, {}, {}] } };

  // Blocked on active nav path without clearance
  const g1 = makeGaenActor();
  const b1 = { _turfPaintLatch: true, _turfPaintValidated: true, _turfMultiCache: denseCache, path: [0, 1, 2], pi: 0, noProg: 0, _nearWater: () => false };
  botApplyTurfPaintMechanics(b1, navG, g1, 1 / 60, { x: 0, z: 1 }, true, 0, 0.8);
  assert.equal(g1.intent.jump, false, 'GA-4 must NOT slide on active narrow nav path');

  // Blocked when noProg > 0
  const g2 = makeGaenActor();
  const b2 = { _turfPaintLatch: true, _turfPaintValidated: true, _turfMultiCache: denseCache, path: null, noProg: 0.1, _nearWater: () => false };
  botApplyTurfPaintMechanics(b2, navG, g2, 1 / 60, { x: 0, z: 1 }, true, 0, 0.8);
  assert.equal(g2.intent.jump, false, 'GA-4 must NOT slide when noProg > 0');

  // Allowed in open flat unpainted area with all 6 guards satisfied, then exits cleanly at ink <= 0.20
  const g3 = makeGaenActor();
  const b3 = { _turfPaintLatch: true, _turfPaintValidated: true, _turfMultiCache: denseCache, path: null, noProg: 0, _nearWater: () => false };
  botApplyTurfPaintMechanics(b3, navG, g3, 1 / 60, { x: 0, z: 1 }, true, 0, 0.75);
  assert.equal(g3.intent.jump, true, 'GA-4 triggers 1-slide turret when all 6 guards pass');
  assert.ok(b3._gaenTurretT > 0);
  botApplyTurfPaintMechanics(b3, navG, g3, 1 / 60, { x: 0, z: 1 }, true, 0, 0.18);
  assert.equal(b3._gaenTurretT, 0, 'GA-4 aborts turret when inkFrac <= 0.20');
  assert.equal(g3.intent.squid, true, 'GA-4 transitions immediately to squid refill on own ink');

  // 4. Explosher G-2 high-ground guard + high-cost hysteresis (minPaintInk >= 0.23)
  const expW = makeCatalogWeapon('s3-slosher-washtub');
  const expActor = {
    team: 0, grounded: true, groundTeam: 1, pos: { x: 0, y: 5.0, z: 0 },
    weapon: expW,
    weaponRunner: { cooldown: 0 },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
  };
  const hgG = { nav: { nodes: [{ x: 0, y: 0.5, z: 8 }] }, level: { faces: [1] } };
  const expHgAim = botStabilizeTurfAim({ path: [0], pi: 0, sweep: 0 }, hgG, expActor, 'slosher', 0, 0, -0.14);
  assert.ok(expHgAim.pitch <= -0.08, `Explosher high-ground G-2 guard must prevent skyward empty-fire, got ${expHgAim.pitch}`);

  const expBrain = { _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0 };
  botApplyTurfPaintMechanics(expBrain, { match: { mode: 'turf', time: 60 } }, expActor, 1 / 60, { x: 0, z: 1 }, true, 0, 0.20);
  assert.equal(expActor.intent.fire, false, 'Explosher stops firing below high-cost hysteresis floor');
  assert.equal(expActor.intent.squid, true, 'Explosher squids on own ink to recover');

  // 5. Dread Wringer (WeaponSlosherDouble) 8F delayed 2nd-wave V-split yaw kick & mid-swing lockDamp unlock
  const mopW = makeCatalogWeapon('s3-slosher-double');
  const mopActor = {
    team: 0, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    weapon: mopW,
    weaponRunner: { cooldown: 0.30 },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
  };
  const mopBrain = { _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, _moprinPrevCd: 0 };
  const mopAim = botApplyTurfPaintMechanics(mopBrain, { match: { mode: 'turf', time: 60 } }, mopActor, 1 / 60, { x: 0, z: 1 }, true, 0, 0.80, { currentWantYaw: 0.5 });
  assert.ok(mopAim && Math.abs(Math.abs(mopAim.wantYaw - 0.5) - 0.21) < 1e-6, 'Dread Wringer applies ±0.21 rad V-split yaw kick during 8F window');

  // Mid-swing sweep unlocked (lockDamp === 1.0) vs Explosher damped (0.35)
  const sweepBrain = { sweep: Math.PI / 2, _turfMultiCache: { multiActive: true, flankBias: 0, nearOwn: 0.9 } };
  const mopSweep = botStabilizeTurfAim({ ...sweepBrain }, { level: { faces: [1] } }, mopActor, 'slosher', 0, 0, -0.14);
  assert.ok(Math.abs(mopSweep.yaw) > 0.45, `Dread Wringer mid-swing sweep must be undamped, got yaw=${mopSweep.yaw}`);
});

test('Track A Iteration 2: [G2-BLK-1] flat-ground profiles & [G2-BLK-2] transitSkip sampledMidOwn', () => {
  // [G2-BLK-1] Chargers (0.0), Splatlings (0.0), Brellas (-0.02), Stringers (0.0, Wellstring cap 0.15)
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponChargerPencil' }, 'charger').pitch, 0.0);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponChargerQuick' }, 'charger').pitch, 0.0);
  assert.equal(botWeaponPaintProfile({ id: 'charger', range: 26 }, 'charger').pitch, 0.0);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponSpinnerQuick' }, 'splatling').pitch, 0.0);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponSpinnerHyper', range: 24 }, 'splatling').pitch, 0.0);
  assert.equal(botWeaponPaintProfile({ id: 'splatling', range: 18 }, 'splatling').pitch, 0.0);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponShelterNormal' }, 'brella').pitch, -0.02);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponShelterCompact' }, 'brella').pitch, -0.02);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponStringerShort' }, 'stringer').pitch, 0.0);
  const wellProf = botWeaponPaintProfile({ sourceMainActor: 'WeaponStringerExplosion' }, 'stringer');
  assert.equal(wellProf.pitch, 0.0);
  assert.equal(wellProf.stringerChargeCap, 0.15);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponRollerHunter' }, 'roller').pitch, -0.14);
  assert.equal(botWeaponPaintProfile({ sourceMainActor: 'WeaponBrushHeavy' }, 'brush').sweepAmp, 0.54);
  const hokusaiProf = botWeaponPaintProfile({ sourceMainActor: 'WeaponBrushNormal' }, 'brush');
  assert.equal(hokusaiProf.pitch, 0.06);
  assert.equal(hokusaiProf.sweepAmp, 0.66);
  const pabloProf = botWeaponPaintProfile({ sourceMainActor: 'WeaponBrushMini' }, 'brush');
  assert.equal(pabloProf.pitch, 0.03);
  assert.equal(pabloProf.sweepAmp, 0.72);

  // [G2-BLK-2] transitSkip === true using cache.sampledMidOwn >= 0.58
  const mkPaintG = (nearOwn) => ({
    level: { faces: [1, 2, 3, 4, 5, 6, 7] },
    paint: {
      grid: {},
      regionStats: (_x, _y, _z, r, _team, out) => {
        out.own = r === 2.0 ? nearOwn : 0.70;
        out.enemy = 0.0;
        out.empty = 1 - out.own;
        out.n = 10;
        return out;
      },
    },
  });
  const tsActor = { team: 0, groundTeam: 1, pos: { x: 0, y: 0, z: 0 }, weapon: { range: 12 }, alive: true, hp: 100 };
  const tsBrain = { _paintObservationEpoch: 1, _pathRemaining: () => 12.0 };
  const skipped = botEvaluateTurfPaint(tsBrain, mkPaintG(0.68), tsActor, { x: 0, z: 1 }, true, 0, { own: 0.60, enemy: 0.0, n: 10 }, 0.70);
  assert.equal(skipped, false, 'transitSkip must return false when sampledMidOwn >= 0.58 and nearOwn >= 0.62');
  assert.equal(tsBrain._turfMultiCache.sampledMidOwn, 0.60);

  // When sampledMidOwn < 0.58, transitSkip does NOT trigger
  const tsBrain2 = { _paintObservationEpoch: 2, _pathRemaining: () => 12.0 };
  const notSkipped = botEvaluateTurfPaint(tsBrain2, mkPaintG(0.68), tsActor, { x: 0, z: 1 }, true, 0, { own: 0.50, enemy: 0.0, n: 10 }, 0.70);
  assert.equal(notSkipped, true, 'must keep painting when sampledMidOwn < 0.58');
});

test('Phase 4 Layer 1: pitchReady/needPaint separation, hasRealPaintArena, shape sweep, Look-Ahead progress, ping-pong penalty & Tier 2 transitSkip', () => {
  // 1. hasRealPaintArena enables 60x60 flat box arena while keeping minimal mocks false
  assert.equal(hasRealPaintArena({ level: { faces: [1, 2] } }), false);
  assert.equal(hasRealPaintArena({ level: { faces: [1, 2, 3, 4, 5], bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } }, nav: { nodes: new Array(100) } }), true);

  // 2. _turfPaintNeedPaint=false does NOT poison pitchReady for charging weapons (Role 4/5 fix)
  const strActor = {
    team: 0, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    weapon: { catalogRecord: { family: 'stringer', sourceActor: 'WeaponStringerNormal' }, sourceMainActor: 'WeaponStringerNormal', range: 14 },
    weaponRunner: { charging: true, charge: 0.45, cooldown: 0 },
    intent: { fire: true, squid: false, sub: false, special: false },
  };
  const strBrain = { _turfPaintLatch: false, _turfPaintNeedPaint: false, _turfPaintPitchReady: true, _turfPaintValidated: false, aimPitch: 0 };
  botApplyTurfPaintMechanics(strBrain, { match: { mode: 'turf', time: 60 } }, strActor, 1 / 60, { x: 0, z: 1 }, true, 0, 0.8);
  assert.equal(strActor.intent.fire, false, 'stringer releases charge cleanly when pitchReady=true even if needPaint=false');

  // 3. Look-Ahead waypoint consumption prevents false noProg while moving past path[pi] toward path[ti]
  const nodes = Array.from({ length: 10 }, (_, i) => ({ x: 0, y: 0, z: i * 1.5 }));
  const navG = { nav: { nodes }, level: { faces: [1, 2, 3, 4, 5], bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } } };
  const moveActor = { pos: { x: 0.9, y: 0, z: 2.2 }, grounded: true, groundTeam: 1, intent: { fire: true } };
  const moveBrain = { mode: 'paint', path: [0, 1, 2, 3, 4, 5], pi: 0, noProg: 0.4, bestD: 2.0, _lastStepX: 0.9, _lastStepZ: 2.1 };
  const out = { x: 0, z: 1 };
  botAdvancePathAndTrackProgress(moveBrain, navG, moveActor, 1 / 60, out, 5, 2.38);
  assert.ok(moveBrain.pi >= 2, `expected forward projection to consume passed nodes, pi=${moveBrain.pi}`);
  assert.ok(moveBrain.noProg < 0.4, `expected noProg to decay while moving forward, noProg=${moveBrain.noProg}`);

  // Role 8 contract: refill on own ink resets noProg & _trueStuckT
  const refBrain = { mode: 'refill', noProg: 1.5, _trueStuckT: 0.8 };
  botAdvancePathAndTrackProgress(refBrain, navG, moveActor, 1 / 60, out, 0, 1.0);
  assert.equal(refBrain.noProg, 0);
  assert.equal(refBrain._trueStuckT, 0);

  // 4. Ping-pong ring buffer penalizes recently visited goals
  const ppBrain = { t: 10 };
  const ppActor = { id: 1, team: 0, weapon: { range: 12 } };
  const ppG = { time: 10, level: { faces: new Array(12).fill({}) } };
  const node1 = { x: 10, y: 0, z: 10, nb: [1, 2, 3, 4] };
  const st = { empty: 0.5, enemy: 0.0, own: 0.5, n: 16 };
  const scoreBefore = botScorePaintCandidate(ppBrain, ppG, ppActor, node1, 8, 0.5, st, 10);
  botRecordPaintGoal(ppBrain, ppG, node1);
  const scoreAfter = botScorePaintCandidate(ppBrain, { ...ppG, time: 12 }, ppActor, node1, 8, 0.5, st, 10);
  assert.ok(scoreAfter < scoreBefore - 5.0, `expected ping-pong penalty, before=${scoreBefore}, after=${scoreAfter}`);

  // 5. Tier 2 transitSkip triggers even at full ink (0.95) when all 5 sectors are painted
  const fullPaintedG = {
    level: { faces: [1, 2, 3, 4, 5], bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
    nav: { nodes: new Array(100) },
    paint: {
      grid: {},
      regionStats: (_x, _y, _z, _r, _t, out) => { out.own = 0.88; out.enemy = 0; out.empty = 0.12; out.n = 20; return out; },
    },
  };
  const ts2Actor = { team: 0, groundTeam: 1, pos: { x: 0, y: 0, z: 0 }, weapon: { range: 12 }, alive: true, hp: 100 };
  const ts2Brain = { _paintObservationEpoch: 1, _pathRemaining: () => 8.0 };
  const need2 = botEvaluateTurfPaint(ts2Brain, fullPaintedG, ts2Actor, { x: 0, z: 1 }, true, 0, { own: 0.85, enemy: 0, empty: 0.15, n: 20 }, 0.95);
  assert.equal(need2, false, 'Tier 2 transitSkip must skip painting at full ink when all 5 sectors are painted');
  assert.equal(ts2Brain._turfMultiCache.shapeActiveCount, 0);
});

test('Phase 4 Layer 2 (Role 8): botRefillThresholds, own-ink hold (RC-1), no dry-squid (RC-3), puddle guard (RC-5), and death reset (RC-2)', () => {
  // 1. Weapon-calibrated thresholds: heavy ink-consume / long lock enters higher and exits earlier than light shooter
  const lightW = { kind: 'shooter', inkPerShot: 0.9, inkRecoverStop: 0.33 };
  const heavyW = { kind: 'blaster', inkPerShot: 11.0, inkRecoverStop: 1.17 };
  const thLight = botRefillThresholds(lightW, 'shooter');
  const thHeavy = botRefillThresholds(heavyW, 'blaster');
  assert.ok(thHeavy.enterFrac > thLight.enterFrac, `heavy enterFrac (${thHeavy.enterFrac}) > light (${thLight.enterFrac})`);
  assert.ok(thHeavy.exitMin < thLight.exitMin, `heavy exitMin (${thHeavy.exitMin}) < light (${thLight.exitMin})`);
  assert.equal(botRefillThresholds(heavyW, 'blaster'), thHeavy, 'WeakMap cache returns identical frozen object');

  // 2. RC-1: onOwnInk holds submerged position (zeroes move) and never fires
  const move = { x: 1, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
  const ownActor = { alive: true, grounded: true, groundTeam: 1, weapon: heavyW, intent: { fire: true, squid: false }, weaponRunner: { cooldown: 0 } };
  const ownBrain = { mode: 'refill', t: 10, _refillElapsed: 0.5, _puddleAttempts: 1, _pathRemaining: () => 5.0 };
  botApplyRefillPuddle(ownBrain, {}, ownActor, 1 / 60, 'blaster', 0.30, -0.1, move);
  assert.equal(ownActor.intent.squid, true);
  assert.equal(ownActor.intent.fire, false);
  assert.equal(move.x, 0);
  assert.equal(move.z, 0);
  assert.equal(ownBrain._puddleAttempts, 0);

  // 3. RC-3: off own ink with remaining > 2 MUST NOT enter dry-ground squid (rate=0 recovery)
  const dryActor = { alive: true, grounded: true, groundTeam: 0, weapon: heavyW, intent: { fire: false, squid: false }, weaponRunner: { cooldown: 0 } };
  const dryBrain = { mode: 'refill', t: 10, _refillElapsed: 0.2, _pathRemaining: () => 6.0 };
  botApplyRefillPuddle(dryBrain, {}, dryActor, 1 / 60, 'blaster', 0.20, -0.1, move);
  assert.equal(dryActor.intent.squid, false, 'must stay in kid form off own ink so inkRefillKid runs');

  // 4. RC-5: puddle landing wait (0.25s) and max 2 attempts cap
  const pudActor = { alive: true, grounded: true, groundTeam: 0, weapon: heavyW, intent: { fire: false, squid: false }, weaponRunner: { cooldown: 0 } };
  const pudBrain = { mode: 'refill', t: 10.0, aimPitch: -0.9, _puddleLastShotT: -9, _puddleAttempts: 0, _pathRemaining: () => 0.3 };
  botApplyRefillPuddle(pudBrain, {}, pudActor, 1 / 60, 'blaster', 0.20, -0.1);
  assert.equal(pudActor.intent.fire, true, 'first puddle shot fires');
  assert.equal(pudBrain._puddleAttempts, 1);
  pudBrain.t = 10.10; // within 0.25s landing wait
  botApplyRefillPuddle(pudBrain, {}, pudActor, 1 / 60, 'blaster', 0.20, -0.1);
  assert.equal(pudActor.intent.fire, false, 'waits 0.25s for first puddle to land');
  pudBrain.t = 10.40;
  botApplyRefillPuddle(pudBrain, {}, pudActor, 1 / 60, 'blaster', 0.20, -0.1);
  assert.equal(pudActor.intent.fire, true, 'second puddle shot fires after wait');
  assert.equal(pudBrain._puddleAttempts, 2);
  pudBrain.t = 10.80;
  botApplyRefillPuddle(pudBrain, {}, pudActor, 1 / 60, 'blaster', 0.20, -0.1);
  assert.equal(pudActor.intent.fire, false, 'blocks 3rd puddle attempt after cap=2');
});

test('refill traverses a long progressing route, never submerges on a grate, and abandons a stalled route',()=>{
 const path=[0,1,2],brain={mode:'refill',path,t:0,_pathRemaining:()=>remaining};
 const actor={alive:true,grounded:true,groundTeam:1,ground:{grate:true},weapon:{id:'shooter',kind:'shooter'},intent:{fire:false,squid:true},weaponRunner:{cooldown:0}};
 let remaining=30;
 const move={x:1,y:0,z:0,set(x,y,z){this.x=x;this.y=y;this.z=z;}};
 for(let i=0;i<600;i++){
  remaining=30-i*.03;brain.t+=1/60;
  botApplyRefillPuddle(brain,{},actor,1/60,'shooter',.08,-.1,move);
  assert.equal(brain.mode,'refill');
  assert.equal(brain.path,path);
  assert.equal(actor.intent.squid,false);
  assert.equal(move.x,1);
 }
 for(let i=0;i<300&&brain.mode==='refill';i++){
  brain.t+=1/60;
  botApplyRefillPuddle(brain,{},actor,1/60,'shooter',.08,-.1,move);
 }
 assert.equal(brain.mode,'paint');
 assert.equal(brain.path,null);
});

test('V1: per-weapon unpainted probe params honor DistanceFullCharge, legacy rangeMax, ADV bounds, and 1-bit non-target isolation', () => {
  const recById = new Map(MAIN_WEAPON_CATALOG.records.map((r) => [r.id, r]));

  // Active target 6 long-range weapons receive calibrated probe distances + high-ground elevation flag
  const targetCases = [
    ['s3-charger-longscope', 'charger', 31.05, 14.8, 14.5],
    ['s3-charger-normalscope', 'charger', 26.037, 14.0, 13.8],
    ['s3-charger-pencil', 'charger', 26.037, 13.8, 13.6],
    ['charger', 'charger', 24.037, 13.5, 13.2],
    ['s3-charger-light', 'charger', 19.564, 11.2, 12.6],
    ['s3-spinner-hyper', 'splatling', 24.5, 13.5, 13.2],
    ['s3-slosher-washtub', 'slosher', 20.7, 14.0, 13.5],
  ];
  for (const [id, fam, expectedRange, expectedDMid, expectedDFlank] of targetCases) {
    const rec = recById.get(id);
    assert.ok(rec, `catalog record must exist for ${id}`);
    const weapon = { id, sourceMainActor: rec.sourceActor, catalogRecord: rec };
    const p = botMidProbeParams(weapon, fam);
    assert.ok(Math.abs(p.range - expectedRange) < 1e-6, `${id}: expected range=${expectedRange}, got ${p.range}`);
    assert.equal(p.dMid, expectedDMid, `${id}: dMid mismatch`);
    assert.equal(p.dFlank, expectedDFlank, `${id}: dFlank mismatch`);
    assert.ok(p.dMid <= 15.0 && p.dFlank <= 14.5 && p.rMid >= 2.6, `${id}: ADV bounds violated`);
    assert.equal(p.useGroundY, true, `${id}: useGroundY must be true`);
  }

  // Legacy charger without catalogRecord resolves rangeMax (27) instead of falling back to 12
  {
    const legacyW = { id: 'charger', kind: 'charger', rangeMax: 27 };
    const p = botMidProbeParams(legacyW, 'charger');
    assert.equal(p.range, 27, 'charger legacy rangeMax must resolve to 27');
    assert.equal(p.useGroundY, true);
  }

  // Strict 1-bit non-target isolation: all shooters, dualies, and all 22 UNTOUCHED_PARITY_WEAPON_IDS
  // must return the exact 6-field baseline formula object (no useGroundY key, zero drift).
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const baselineProbe = (rec, fam) => {
    const actor = rec.sourceActor || '';
    let base = actor === 'WeaponChargerKeeper' ? 12.6
      : actor === 'WeaponStringerShort' ? 9.6
      : actor === 'WeaponStringerNormal' ? 13.9
      : actor === 'WeaponShooterFlash' ? 11.18
      : actor === 'WeaponBrushMini' ? 9.5
      : actor === 'WeaponBrushNormal' ? 11.4
      : actor === 'WeaponBrushHeavy' ? 12.2
      : (Number.isFinite(rec.matchmakingRange) && rec.matchmakingRange > 0 ? rec.matchmakingRange : 12);
    const range = clamp(base, 6, 33);
    return {
      dMid: clamp(range * 0.42, 3.5, 12.0),
      rMid: clamp(range * 0.22, 2.6, 4.5),
      dNear: clamp(range * 0.28, 1.8, 4.2),
      dFlank: clamp(range * 0.56, 3.2, 11.5),
      flankAngle: clamp(0.54 - Math.max(0, range - 12) * 0.012, 0.30, 0.54),
      range,
    };
  };
  const untouchedSet = new Set(UNTOUCHED_PARITY_WEAPON_IDS);
  for (const rec of MAIN_WEAPON_CATALOG.records) {
    if (rec.id !== 's3-slosher-washtub' && (rec.family === 'shooter' || rec.family === 'dualies' || untouchedSet.has(rec.id) || rec.id === 's3-charger-quick' || rec.id === 's3-charger-keeper')) {
      const w = { id: rec.id, sourceMainActor: rec.sourceActor, catalogRecord: rec };
      const actual = botMidProbeParams(w, rec.family);
      const expected = baselineProbe(rec, rec.family);
      assert.deepEqual(actual, expected, `Non-target ${rec.id} must match 6-field baseline bit-for-bit`);
      assert.equal('useGroundY' in actual, false, `Non-target ${rec.id} must not have useGroundY key`);
    }
  }
  // Explicit non-target charger isolation: s3-charger-quick (Classic Squiffer) must stay strictly at baseline matchmakingRange=18.5
  const quickRec = recById.get('s3-charger-quick');
  const quickProbe = botMidProbeParams({ id: 's3-charger-quick', sourceMainActor: quickRec.sourceActor, rangeMax: 16.765, catalogRecord: quickRec }, 'charger');
  assert.equal(quickProbe.range, 18.5, 's3-charger-quick must remain at baseline range=18.5 (isolated from DistanceFullCharge)');
  assert.deepEqual(quickProbe, baselineProbe(quickRec, 'charger'), 's3-charger-quick must match 6-field baseline bit-for-bit');
  assert.equal('useGroundY' in quickProbe, false, 's3-charger-quick must not enable useGroundY');

  const genericMock = botMidProbeParams({ range: 12 }, 'shooter');
  assert.deepEqual(genericMock, {
    dMid: 12 * 0.42, rMid: 12 * 0.22, dNear: 12 * 0.28, dFlank: 12 * 0.56, flankAngle: 0.54, range: 12,
  });
});

test('V1: high-ground elevation probe resolves groundY for target chargers while preserving 3-call budget and non-target zero overhead', () => {
  // Unit checks for botResolveProbeGroundY safety guards (normal drop, water, void, >8m cliff, mock)
  assert.equal(botResolveProbeGroundY({}, 0, 0, 4.0), 4.0);
  assert.equal(botResolveProbeGroundY({ level: { groundHeight: () => 0.0 } }, 0, 14, 4.0), 0.0);
  assert.equal(botResolveProbeGroundY({ level: { groundHeight: () => -Infinity } }, 0, 14, 4.0), 4.0);
  assert.equal(botResolveProbeGroundY({ level: { groundHeight: () => -1.6 } }, 0, 14, 4.0), 4.0);
  assert.equal(botResolveProbeGroundY({ level: { groundHeight: () => -5.0 } }, 0, 14, 4.0), 4.0);

  // Target charger on y=4.0 perch overlooking y=0.0 unpainted floor: regionStats receives y=0.0 (3 calls exact)
  const probedYs = [];
  let ghCalls = 0;
  const G = {
    level: {
      faces: new Array(12).fill({}),
      groundHeight(_x, z) { ghCalls++; return z > 3 ? 0.0 : 4.0; },
    },
    paint: {
      grid: new Uint8Array(64),
      regionStats(_x, y, _z, _r, _t, out) {
        probedYs.push(y);
        // Simulate PaintSystem's +/-2.5m filter around floor at y=0
        if (Math.abs(y - 0.0) <= 2.5) {
          out.own = 0.0; out.enemy = 0.0; out.empty = 1.0; out.n = 24;
        } else {
          out.own = 0.0; out.enemy = 0.0; out.empty = 0.0; out.n = 0;
        }
        return out;
      },
    },
  };
  const eliterRec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === 's3-charger-longscope');
  const chargerActor = {
    team: 0, slot: 1, hp: 100, alive: true, pos: { x: 0, y: 4.0, z: 0 },
    weapon: { id: 's3-charger-longscope', sourceMainActor: eliterRec.sourceActor, catalogRecord: eliterRec },
  };
  const chargerBrain = { _paintObservationEpoch: 1, _turfPaintLatch: false, target: null };
  const need = botEvaluateTurfPaint(chargerBrain, G, chargerActor, { x: 0, z: 1 }, true, 0, { own: 0.0, enemy: 0.0, empty: 1.0, n: 24 }, 0.9);
  assert.equal(need, true);
  assert.equal(probedYs.length, 3, 'exact 3-call regionStats budget preserved');
  assert.deepEqual(probedYs, [0.0, 0.0, 0.0], 'all 3 probes resolve lower mid floor y=0.0');
  assert.ok(chargerBrain._turfMultiCache.leftNeed > 0.9 && chargerBrain._turfMultiCache.rightNeed > 0.9);
  assert.equal(chargerBrain._turfMultiCache.probeReach, 14.8);

  // Non-target shooter on same perch makes ZERO groundHeight calls
  ghCalls = 0;
  probedYs.length = 0;
  const shooterActor = {
    team: 0, slot: 2, hp: 100, alive: true, pos: { x: 0, y: 4.0, z: 0 },
    weapon: { id: 'shooter', kind: 'shooter', range: 12 },
  };
  const shooterBrain = { _paintObservationEpoch: 1, _turfPaintLatch: false, target: null };
  botEvaluateTurfPaint(shooterBrain, G, shooterActor, { x: 0, z: 1 }, true, 0, { own: 0.5, enemy: 0.0, empty: 0.5, n: 10 }, 0.9);
  assert.equal(ghCalls, 0, 'non-target shooter must incur zero groundHeight calls');
  assert.deepEqual(probedYs, [4.0, 4.0, 4.0], 'non-target shooter keeps exact actor.pos.y');
});

test('V3/V1: R-PEN/5H & Bamboozler hold kid form on full-charge release frame and R-PEN sprinkler requires own ink & 0 rounds', () => {
  const move = { x: 0, z: 1 };
  for (const id of ['s3-charger-pencil', 's3-charger-light']) {
    const rec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === id);
    const brain = { _turfPaintNeedPaint: false, _turfPaintPitchReady: true, _turfPaintLatch: false };
    const actor = {
      team: 0, alive: true, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
      weapon: { id, sourceMainActor: rec.sourceActor, catalogRecord: rec },
      weaponRunner: { charging: true, charge: 1.0, cooldown: 0, catalogState: { rounds: 0, pending: false } },
      intent: { fire: false, squid: false, sub: false, special: false },
    };
    botApplyTurfPaintMechanics(brain, { match: { mode: 'turf', time: 100 } }, actor, 1 / 60, move, true, 0, 0.7);
    assert.equal(brain._turfHoldKid, true, `${id} must hold kid form while releasing charge even when wantPaintNow=false`);
  }

  // R-PEN sprinkler: allowed on own ink with rounds=0 & ink>=0.82, blocked when rounds>0 or off own ink
  const penRec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === 's3-charger-pencil');
  const cache = { multiActive: true, effOwn: 0.28, effEnemy: 0.05 };
  const makePen = (groundTeam, rounds) => ({
    team: 0, grounded: true, groundTeam, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-charger-pencil', sub: 'sprinkler', sourceMainActor: penRec.sourceActor, catalogRecord: penRec },
    weaponRunner: { cooldown: 0, charging: false, catalogState: { rounds, pending: false } },
    intent: { fire: false, squid: false, sub: false, special: false },
  });
  assert.equal(botTrySprinklerTurfThrow({ bombCd: 0 }, { match: { mode: 'turf', time: 60 }, time: 30 }, makePen(0, 0), 0.90, cache), false, 'R-PEN blocked off own ink');
  assert.equal(botTrySprinklerTurfThrow({ bombCd: 0 }, { match: { mode: 'turf', time: 60 }, time: 30 }, makePen(1, 3), 0.90, cache), false, 'R-PEN blocked with loaded rounds');
  const okPen = makePen(1, 0);
  const okBrain = { bombCd: 0 };
  assert.equal(botTrySprinklerTurfThrow(okBrain, { match: { mode: 'turf', time: 60 }, time: 30 }, okPen, 0.85, cache), true, 'R-PEN allowed on own ink with 0 rounds');
  assert.equal(okPen.intent.sub, true);
  assert.equal(okBrain._sprinklerRecoverT, 1.25);
});

test('p4fix F-m2-2: early return clears stale _turfHoldKid for splatana and charger suppliers', () => {
  // _turfHoldKid is fully recomputed on every normal paint tick (1429-ish),
  // so the death / super-jump / climbing early return must drop any value a
  // previous tick left behind for every weapon that can supply it — not only
  // the spinner/stringer/washtub/brush ids in the original clear list.
  // Splatana supplies hold via ctx.holdKid (paid charge); chargers supply it
  // via loaded rounds / charging clauses.
  const cases = [
    ['s3-saber-heavy', { climbing: true }],
    ['s3-saber-lite', { alive: false }],
    ['s3-charger-pencil', { climbing: true }],
    ['charger', { superJumpState: true }],
    ['s3-charger-longscope', { alive: false }],
    // Control: already cleared before the fix.
    ['s3-spinner-hyper', { climbing: true }],
  ];
  for (const [id, state] of cases) {
    const brain = { _turfHoldKid: true };
    const actor = {
      team: 0, alive: true, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
      weapon: { id },
      weaponRunner: { cooldown: 0, charging: true, catalogState: { rounds: 1, pending: false } },
      intent: { fire: false, squid: false, sub: false, special: false },
      ...state,
    };
    const out = botApplyTurfPaintMechanics(brain, {}, actor, 1 / 60, { x: 0, z: 0, set() {} }, true, 0, 0.7);
    assert.equal(out, null, `${id} early return must not run paint mechanics`);
    assert.equal(brain._turfHoldKid, false,
      `${id} must not retain stale _turfHoldKid through ${Object.keys(state).join('+')}`);
  }
});

test('p4fix R-L2: loaded charger holds kid on the pre-climb tick, cleared once climbing', () => {
  // Review m4 R-L2 asked whether clearing _turfHoldKid on climbing ticks
  // loosens transit-squid suppression at the wrong moment. Engine order:
  // botApplyTurfPaintMechanics runs immediately before the adapter reader
  // (bot-turf-paint-adapter hook), and actor._updateClimb only engages when
  // the actor is already squid-form. So the tick that decides squid-vs-kid
  // (climbing still false) recomputes the hold and suppresses transit; the
  // clear only fires on ticks where the actor is already squid-climbing.
  const rec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === 'charger');
  const brain = { _turfPaintNeedPaint: false, _turfPaintPitchReady: true, _turfPaintLatch: false };
  const actor = {
    team: 0, alive: true, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 'charger', sourceMainActor: rec.sourceActor, catalogRecord: rec },
    weaponRunner: { charging: true, charge: 1.0, cooldown: 0, catalogState: { rounds: 1, pending: false } },
    intent: { fire: false, squid: false, sub: false, special: false },
  };
  const move = { x: 0, z: 1 };
  botApplyTurfPaintMechanics(brain, { match: { mode: 'turf', time: 100 } }, actor, 1 / 60, move, true, 0, 0.7);
  assert.equal(brain._turfHoldKid, true, 'pre-climb tick must hold kid (transit squid suppressed at the decision tick)');

  actor.climbing = true;
  botApplyTurfPaintMechanics(brain, { match: { mode: 'turf', time: 100 } }, actor, 1 / 60, move, true, 0, 0.7);
  assert.equal(brain._turfHoldKid, false, 'once climbing (already squid-form) the stale hold is dropped');
});

test('arriving at the capped look-ahead node consumes the nodes before it instead of circling it', () => {
  // The bot cut a corner: path[pi] is 6 m behind and outside the 1.6 m segment corridor,
  // while it stands on the look-ahead target path[ti]. Without consuming up to ti the
  // look-ahead stayed capped at ti and the bot orbited that node (paint-mode trace, 2026-12-12).
  const nodes = [
    { x: 0, y: 0, z: 0 }, { x: 6, y: 0, z: 0 }, { x: 6, y: 0, z: 1.5 }, { x: 6, y: 0, z: 3 },
    { x: 6, y: 0, z: 4.5 }, { x: 6, y: 0, z: 6 }, { x: 6, y: 0, z: 7.5 },
  ];
  const navG = { nav: { nodes }, level: { faces: [1, 2, 3, 4, 5], bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } } };
  for (const fire of [false, true]) {
    const actor = { pos: { x: 5.6, y: 0, z: 4.7 }, grounded: true, groundTeam: 1, intent: { fire } };
    const brain = { mode: 'paint', path: [0, 1, 2, 3, 4, 5, 6], pi: 0, noProg: 0.3, bestD: 6, _lastStepX: 5.5, _lastStepZ: 4.6 };
    botAdvancePathAndTrackProgress(brain, navG, actor, 1 / 60, { x: 0, z: 1 }, 4, 6.0);
    assert.equal(brain.pi, 4, `fire=${fire}: the reached look-ahead node becomes the current waypoint`);
  }
  // A look-ahead node on another floor is not "reached" from below it.
  const upper = nodes.map((n, i) => (i === 4 ? { ...n, y: 2.5 } : n));
  const brain = { mode: 'paint', path: [0, 1, 2, 3, 4, 5, 6], pi: 0, noProg: 0, bestD: 6 };
  botAdvancePathAndTrackProgress(brain, { ...navG, nav: { nodes: upper } }, { pos: { x: 6, y: 0, z: 4.5 }, grounded: true, intent: {} }, 1 / 60, { x: 0, z: 1 }, 4, 6.0);
  assert.equal(brain.pi, 0);
});


test('deliberate funded stringer turf release survives an outer transit decision, but transit abort is unchanged', () => {
  for (const id of ['s3-stringer-normal', 's3-stringer-short']) {
    const rec = MAIN_WEAPON_CATALOG.records.find(r => r.id === id);
    assert.ok(rec, id);
    for (const needPaint of [true, false]) {
      const brain = { _turfPaintNeedPaint: needPaint, _turfPaintPitchReady: true,
        _turfPaintLatch: needPaint, paintPause: 0.01, _sprinklerRecoverT: .2, _pathRemaining: () => 12 };
      const actor = {
        team: 0, alive: true, grounded: true, groundTeam: 1,
        pos: { x: 0, y: 0, z: 0 },
        weapon: { id, sourceMainActor: rec.sourceActor, catalogRecord: rec },
        weaponRunner: { charging: true, charge: 0.30, cooldown: 0 },
        intent: { fire: true, squid: false, sub: false, special: false },
      };
      botApplyTurfPaintMechanics(brain, { match: { mode: 'turf', time: 100 } },
        actor, 1 / 60, { x: 0, z: 1 }, true, 0, 0.8);
      assert.equal(actor.intent.fire, false, id);
      assert.equal(brain._turfHoldKid, needPaint, `${id}: only deliberate paint release holds kid`);
      botApplyTurfTransit(brain, actor, botRawWeaponFamily(actor.weapon));
      assert.equal(actor.intent.squid, !needPaint, `${id}: transit control swims; funded release stays kid`);
    }
  }
});

test('all charger release-hold states retain kid form against transit and sprinkler recovery', () => {
  for (const id of ['s3-charger-quick', 's3-charger-keeper', 'charger']) {
    const rec = MAIN_WEAPON_CATALOG.records.find(r => r.id === id);
    assert.ok(rec, id);
    const brain = { _turfPaintNeedPaint: false, _turfPaintPitchReady: true,
      _turfPaintLatch: false, _sprinklerRecoverT: 0.2, _pathRemaining: () => 12 };
    const actor = {
      team: 0, alive: true, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
      weapon: { id, sourceMainActor: rec.sourceActor, catalogRecord: rec },
      weaponRunner: { charging: false, charge: 0, cooldown: 0, ...(id === 'charger' ? {s3ReleaseHold: true} : {catalogState:{pending:{}}}) },
      intent: { fire: false, squid: false, sub: false, special: false },
    };
    const G = { match: { mode: 'turf', time: 100 } };
    botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, { x: 0, z: 1 }, true, 0, 0.8);
    assert.equal(brain._turfHoldKid, true, id);
    assert.equal(actor.intent.squid, false, id);
    assert.equal(actor.intent.fire, false, id);
    botApplyTurfTransit(brain,actor,'charger');
    assert.equal(actor.intent.squid,false,'outer transit preserves pending shot');
    actor.weaponRunner.s3ReleaseHold = false;
    if (actor.weaponRunner.catalogState) actor.weaponRunner.catalogState.pending = null;
    botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, { x: 0, z: 1 }, true, 0, 0.8);
    assert.equal(brain._turfHoldKid, false, `${id}: no stale hold after release`);
  }
});

test('production composition delegates the outer turf transit decision to its shared owner', () => {
  const src = fs.readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url),'utf8');
  const composed = adaptBuildSource('src/game/bots.js',src);
  assert.ok(composed.includes('botApplyTurfTransit(this, a, _rawFam);'));
});

test('side-only turf demand follows the actual sweep, honors priorities and expires after recolor', () => {
  let painted = false, samples = 0, remaining = 4, rays = 0, blocked = false;
  const G = {
    match: { mode: 'turf' }, physics: { los() { rays++; return !blocked; } }, level: { faces: Array(8) },
    paint: { grid: new Uint8Array(1), regionStats(x, y, z, radius, team, out) {
      samples++;
      const left = x > 2 && !painted;
      return Object.assign(out, { own: left ? 0 : 1, enemy: left ? 1 : 0, empty: 0, n: 10 });
    } },
  };
  const a = { pos: { x: 0, y: 0, z: 0 }, team: 0, grounded: true, groundTeam: 1, weapon: { id: 'shooter', kind: 'shooter', range: 12 } };
  const b = { t: 1, mode: 'paint', aimYaw: 0, _pathRemaining: () => remaining };
  const decide = (ink = 1) => botEvaluateTurfPaint(b, G, a, null, true, 0, { n: 10, own: 1, enemy: 0, empty: 0 }, ink);
  assert.equal(decide(), false, 'do not fire forward');
  b.aimYaw = -0.48;
  assert.equal(decide(), false, 'do not fire toward the opposite flank');
  b.aimYaw = 0.48;
  remaining = 7;
  assert.equal(decide(), false, 'preserve fast transit at full ink');
  remaining = 4;
  assert.equal(decide(0.2), false, 'recover the ink reserve first');
  b._s3Alert = 0.2;
  assert.equal(decide(), false);
  b._s3Alert = 0;
  b.mode = 'refill';
  assert.equal(decide(), false);
  b.mode = 'paint';
  G.match.mode = 'zones';
  assert.equal(decide(), false, 'do not override ranked steering');
  G.match.mode = 'turf';
  a.specialActive = { id: 'trizooka' };
  assert.equal(decide(), false);
  a.specialActive = null;
  assert.equal(botEvaluateTurfPaint(b, G, a, null, true, Math.PI, { n: 10, own: 1, enemy: 0, empty: 0 }, 1), false, 'ignore a stale flank during a sharp turn');
  assert.equal(rays, 0);
  assert.equal(decide(), true);
  assert.equal(decide(), true);
  assert.equal(rays, 1, 'reuse the same origin ray');
  a.pos.x = 0.01; blocked = true;
  assert.equal(decide(), false, 'moving around an edge must recheck LOS even within the sample lifetime');
  assert.equal(rays, 2);
  a.pos.x = 0; blocked = false;
  assert.equal(decide(), true);
  assert.equal(rays, 3);
  // A real Character in squid/swim pose has no humanoid muzzle yet.
  // Do not discard a clear eye-ray sector on that pre-emergence forecast.
  let muzzleChecks = 0, sameBlockedLane = true;
  G.projectiles = {
    botFlankHeadSupported: () => true,
    botFlankHeadClear(_actor, _distance, probe) {
      muzzleChecks++;
      if (probe) probe.testLane = true;
      return false;
    },
    botFlankRetryStillBlocked(_actor, _distance, _yaw, _pitch, probe) {
      assert.equal(probe.testLane, true, 'recheck the captured rejection');
      return sameBlockedLane;
    },
  };
  a.character = { form: 'swim' };
  assert.equal(decide(), true);
  a.aimYaw = b.aimYaw; a.aimPitch = -.1; a.intent = { fire: true };
  botValidateFlankShot(b,G,a);
  assert.equal(a.intent.fire, true);
  assert.equal(muzzleChecks, 0, 'submerged decisions skip the muzzle forecast until emergence');
  a.character.form = 'kid';
  // A real actor has already left squid form, but its gun pose may still be
  // transitioning. The pre-movement preview must not veto its admission.
  a.form = 'kid'; a.kidT = 0;
  assert.equal(decide(), true, 'pending real Actor admission owns the muzzle decision');
  assert.equal(muzzleChecks, 0, 'do not reject the transitional pose');
  a.intent.fire = true;
  botValidateFlankShot(b,G,a);
  assert.equal(a.intent.fire, true, 'final eye-ray remains valid until the real payment gate');
  assert.equal(muzzleChecks, 0);
  delete a.form; delete a.kidT;
  assert.equal(decide(), false, 'reject blocked actual humanoid muzzle before interrupting travel');
  assert.equal(muzzleChecks, 1);
  a.character.form = 'swim';
  assert.equal(decide(), false, 'do not repeat a rejected pop-out on the same lane');
  assert.equal(muzzleChecks, 1);
  sameBlockedLane = false;
  assert.equal(decide(), true, 'an open lane permits a new pop-out before the retry expires');
  assert.equal(muzzleChecks, 1, 'retry hint does not forecast from the submerged muzzle');
  delete a.character; delete G.projectiles;
  // A different final ray in the same sector must not reuse a clear answer.
  b.aimYaw = 0.53;
  assert.equal(decide(), true);
  const oldLos = G.physics.los;
  G.physics.los = (from,to) => Math.atan2(to.x-from.x,to.z-from.z) > 0.45;
  a.aimYaw = 0.37; a.aimPitch = -.1; a.intent = {fire:true};
  botValidateFlankShot(b,G,a);
  assert.equal(a.intent.fire,false,'corner blocks actual shot despite clear sector centre');
  G.physics.los = (from,to) => Math.atan2(to.x-from.x,to.z-from.z) < 0.45;
  b.aimYaw = 0.37;
  assert.equal(decide(),true,'clear actual ray is allowed even when centre is blocked');
  a.intent.fire = true;
  botValidateFlankShot(b,G,a);
  assert.equal(a.intent.fire,true);
  G.physics.los = oldLos;
  assert.equal(b._turfPaintLatch, false, 'side fire must not latch forward fire');
  assert.equal(samples, 3, 'reuse the existing three probes');
  painted = true;
  b.t += 0.20;
  assert.equal(decide(), false, 'even without movement or a new perception epoch');
  assert.equal(samples, 6);
  assert.equal(decide(), false);
  assert.equal(samples, 6);
});

test('composed shooter turns actual shots into new turf on either flank without stopping a long swim', async () => {
  const { makeBotSpecialFixture, STEP } = await import('./bot-special-fixture.mjs');
  const f = await makeBotSpecialFixture({ includeCharacter: true });
  const { stabilizeBotForm } = await import('../runtime/bot-form-stability.mjs');
  const { G, THREE } = f;
  const shots = [];
  const push = G.projectiles._push;
  G.projectiles._push = function (p) {
    shots.push({ yaw: p.owner.aimYaw, trajectory: Math.atan2(p.vel.x, p.vel.z) });
    return push.call(this, p);
  };
  for (const [side, distance, color, wall, realCharacter, wallEnd = 43] of [[1, 4, 2], [-1, 4, 0], [1, 25, 2], [1, 4, 2, 0.25], [1, 4, 2, 0.65], [1, 4, 2, 5], [1, 4, 2, 0.35, true], [1, 4, 2, 0.42, true], [1, 4, 2, 0.65, true], [1, 4, 2, 0.65, true, 5]]) {
    if (wall) {
      G.level = new f.Level({ bounds: { minX: -25, maxX: 25, minZ: -15, maxZ: 45 },
        spawnPads: [[-20, 0, -10], [20, 0, 40]], spawnBarrier: 0, half: [],
        single: [{ kind: 'box', min: [-25, -1, -15], max: [25, 0, 45] },
          { kind: 'box', min: [1.75, 0, -12], max: [2.25, wall, wallEnd] }] });
      G.physics = new f.Physics(G.level);
      G.nav = new f.NavGraph(G.level, G.physics);
    }
    G.actors.length = 0;
    G.time = 0;
    G.projectiles.clear();
    shots.length = 0;
    const paint = G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: 0.5 });
    const actor = realCharacter
      ? new f.Actor({ team: 0, name: 'flank fixture', weapon: 'shooter', isBot: true, CharacterClass: f.Character,
        style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } })
      : f.make('trizooka', 0, [0, 0, 0], 'shooter');
    if (realCharacter) {
      actor.character.actor = actor;
      actor.character.onEvent = null;
      actor._spawnBarrier = () => {};
      G.scene.add(actor.character.root);
      G.actors.push(actor);
      actor.character.update(STEP, { form: 'kid', grounded: true, speed: 0,
        localMove: { x: 0, z: 0 }, firing: false, charge: 0, ink: 1, hp: 1, vy: 0 });
    }
    actor.special = 0;
    actor.groundTeam = 1;
    actor.grounded = true;
    const brain = f.brain(actor);
    // Isolate steering along the lane. Do not force aim, firing, actor updates or projectile landing.
    brain._steer = () => new THREE.Vector3(0, 0, 1);
    brain._pathRemaining = () => distance;
    actor.aimYaw = brain.aimYaw = 0;
    actor.aimPitch = brain.aimPitch = -0.10;
    const edge = botMidProbeParams(actor.weapon, 'shooter').rMid;
    for (const face of G.level.faces) {
      if (!face.turf || !face.atlas) continue;
      for (let j = 0; j < face.nv; j++) for (let i = 0; i < face.nu; i++) {
        const k = face.grid + j * face.nu + i;
        if (paint.dead[k]) continue;
        const x = face.origin.x + face.u.x * (i + .5) * face.cu + face.v.x * (j + .5) * face.cv;
        const z = face.origin.z + face.u.z * (i + .5) * face.cu + face.v.z * (j + .5) * face.cv;
        const value = side * x >= edge && z >= 0 ? color : 1;
        paint.grid[k] = value;
        if (value) paint.counts[value - 1]++;
      }
    }
    const before = paint.counts[0];
    let sawSwimPose = false;
    const trace = {tagged:0, fireIntent:0, kid:0, retries:0, firstPending:0, swimPending:0};
    for (let i = 0; i < 90; i++) {
      brain.update(STEP);
      if (brain._turfFlankEmitT === brain.t) trace.tagged++;
      if (actor.intent.fire) trace.fireIntent++;
      if (actor.form === 'kid') trace.kid++;
      if (brain._turfFlankRetryAt > brain.t) trace.retries++;
      if (actor.weaponRunner.s3ShooterPendingFirst) trace.firstPending++;
      if (actor.weaponRunner.s3SwimFireQueued) trace.swimPending++;
      if (realCharacter) stabilizeBotForm(actor, STEP, !!brain._nativeTraversalHandled, G);
      G.time += STEP;
      actor.update(STEP);
      sawSwimPose ||= actor.character.form === 'swim' || actor.character.form === 'squid';
      G.projectiles.update(STEP);
      paint.advanceSimulation(STEP);
    }
    if (realCharacter) assert.ok(sawSwimPose, 'the real Character actually entered its swimming pose');
    if (distance === 25 || wall === 5 || (wall === 0.65 && wallEnd === 43)) {
      assert.equal(shots.length, 0);
      assert.ok(actor.pos.z > 14, JSON.stringify({side,distance,wall,z:actor.pos.z,form:actor.form,ink:actor.ink}));
    } else {
      assert.ok(shots.length > 0, `clear flank or cleared wall end must be painted: wall=${wall}, end=${wallEnd}, trace=${JSON.stringify(trace)}`);
      assert.ok(shots.every(s => side * s.yaw > 0.2 && side * s.trajectory > 0.2));
      assert.ok(paint.counts[0] > before && actor.stats.turf > 0);
    }
  }
});


test('flank retry rechecks pitch against real terrain without authorizing a shot', async () => {
  const { makeBotSpecialFixture } = await import('./bot-special-fixture.mjs');
  const f = await makeBotSpecialFixture();
  const { G } = f;
  const actor = f.make(f.WEAPONS.shooter.special, 0, [0, 0, 0], 'shooter');
  const distance = 4, radius = .03;
  for (const yaw of [0, Math.PI / 2]) {
    const sideways = yaw !== 0;
    for (const wall of [.5, 2]) {
      G.level = new f.Level({ bounds: { minX: -25, maxX: 25, minZ: -15, maxZ: 45 },
        spawnPads: [[-20, 0, -10], [20, 0, 40]], spawnBarrier: 0, half: [],
        single: [{ kind: 'box', min: [-25, -1, -15], max: [25, 0, 45] },
          { kind: 'box', min: sideways ? [1.75, 0, -2] : [-2, 0, 1.75],
            max: sideways ? [2.25, wall, 2] : [2, wall, 2.25] }] });
      G.physics = new f.Physics(G.level);
      const probe = { physics:G.physics, weapon:actor.weapon, distance, yaw, pitch:0,
        ox:0, oy:0, oz:0, radius, from:sideways ? [1.4,.42,0] : [0,.42,1.4],
        to:sideways ? [2.6,.42,0] : [0,.42,2.6] };
      const blocked = pitch => G.projectiles.botFlankRetryStillBlocked(actor,distance,yaw,pitch,probe);
      const ink = actor.ink, rounds = f.rounds.length;
      assert.equal(blocked(0),true,'unchanged low ray is blocked');
      assert.equal(blocked(-.10),true,'lowering aim cannot clear the wall');
      assert.equal(blocked(.10),wall === 2,'raised aim clears only the low wall');
      assert.equal(actor.ink,ink,'retry hint never spends ink');
      assert.equal(f.rounds.length,rounds,'retry hint never emits a projectile');
    }
  }
});

test('actual Actor admission consumes the pending flank pop-out marker', async () => {
  const { makeBotSpecialFixture, STEP } = await import('./bot-special-fixture.mjs');
  const f = await makeBotSpecialFixture();
  const { G } = f;
  const original = G.projectiles.botFlankHeadClear;
  try {
    for (const clear of [true, false]) {
      G.projectiles.clear();
      G.actors.length = 0;
      const actor = f.make(f.WEAPONS.shooter.special, 0, [0, 0, 0], 'shooter');
      const brain = f.brain(actor);
      actor.special = 0;
      actor.form = 'kid';
      actor.kidT = 99;
      actor.intent.fire = true;
      actor.intent.squid = false;
      brain.mode = 'paint';
      brain._turfFlankEmitT = brain.t;
      brain._turfFlankDistance = 4;
      brain._turfFlankPopoutUntil = brain.t + 0.75;
      let checks = 0;
      G.projectiles.botFlankHeadClear = (_actor, distance) => {
        assert.equal(_actor, actor);
        assert.equal(distance, 4);
        checks++;
        return clear;
      };
      G.time += STEP;
      actor.update(STEP);
      assert.ok(checks > 0, 'the actual Actor pre-payment gate must be exercised');
      assert.equal(brain._turfFlankPopoutUntil, -Infinity, 'admission or rejection consumes the pending marker');
      if (!clear) assert.equal(brain._turfFlankRetryAt, brain.t + 1.5);
      else assert.ok(!(brain._turfFlankRetryAt > brain.t), 'accepted shot does not start retry cooldown');
    }
  } finally { G.projectiles.botFlankHeadClear = original; }
});

test('delayed shooter flank reservations recheck before payment without cancelling ordinary reservations', async () => {
  const { makeBotSpecialFixture } = await import('./bot-special-fixture.mjs');
  const f = await makeBotSpecialFixture();
  const { G } = f;
  const original = G.projectiles.botFlankHeadClear;
  let shots = 0;
  const fire = G.projectiles.fireShooter;
  let clear = false, requiredDistance = null;
  G.projectiles.botFlankHeadClear = (_actor, distance) => clear && (requiredDistance === null || distance === requiredDistance);
  G.projectiles.fireShooter = function (...args) { shots++; return fire.apply(this, args); };
  try {
    for (const hz of [30, 60, 120]) for (const phase of ['swim', 'first']) for (const autopilot of [false, true]) for (const scenario of (phase === 'first' ? ['ordinary', 'blocked', 'demand-lost', 'valid', 'combat-replacement', 'fresh-flank', 'transient-loss'] : ['ordinary', 'blocked', 'demand-lost', 'valid', 'combat-replacement', 'fresh-flank'])) for (const id of ['shooter', 'support', 'shooter-01', 'shooter-02']) {
      const tagged = scenario !== 'ordinary';
      clear = scenario !== 'blocked';
      requiredDistance = scenario === 'fresh-flank' ? 5 : null;
      G.actors.length = 0; G.projectiles.clear(); shots = 0;
      const actor = f.make(f.WEAPONS[id].special, 0, [0, 0, 0], id);
      f.brain(actor);
      actor.isBot = !autopilot; actor.isLocal = autopilot;
      const runner = actor.weaponRunner, dt = 1 / hz, ink = actor.ink;
      // A seeded swim queue must be at the actual emerge boundary; a 99s-old
      // humanoid would legitimately have a new first-shot windup.
      actor.intent.fire = false; actor.kidT = phase === 'swim' ? actor.weapon.swimFirstShotDelay : 99;
      const distance = tagged ? 4 : null;
      if (phase === 'swim') {
        runner.s3WasSquid = false; runner.s3SwimFireQueued = true;
        runner.s3SwimFireRemaining = dt; runner.s3SwimFlankDistance = distance;
      } else {
        runner.s3ShooterPendingFirst = true; runner.s3ShooterFirstRemaining = scenario === 'transient-loss' ? 2 * dt : dt;
        runner.s3FirstFlankDistance = distance;
      }
      for (let i = 0; i < hz; i++) {
        runner.s3InputFlankDistance = scenario === 'fresh-flank' ? 5 : scenario === 'valid' || scenario === 'blocked' || (scenario === 'transient-loss' && i === 1) ? 4 : null;
        runner.update(dt, {fire:scenario === 'combat-replacement' && i === 0, firePressed:false, sub:false, subReleased:false});
        if (i === 0 && scenario === 'transient-loss') {
          assert.equal(shots, 0);
          assert.equal(runner.s3ShooterPendingFirst, true, 'temporary loss preserves the elapsed wait');
        }
        if (i === 0 && scenario === 'combat-replacement') assert.equal(shots, 1, 'inherit the elapsed physical timer');
      }
      const allowed = ['ordinary','valid','combat-replacement','fresh-flank','transient-loss'].includes(scenario);
      assert.equal(shots, allowed ? 1 : 0, phase + ' at ' + hz + ' Hz ' + scenario + ' autopilot=' + autopilot);
      assert.equal(actor.ink < ink, allowed, 'only a currently authorized or ordinary reservation may pay ink');
    }
  } finally { G.projectiles.botFlankHeadClear = original; G.projectiles.fireShooter = fire; }
});

test('botClimbSlopePitch & botStabilizeTurfAim look upward while wall climbing or ascending slopes without affecting combat/puddle/flat', () => {
  const climbActor = { pos: { x: 0, y: 1.0, z: 0 }, climbing: true, grounded: false, weapon: { catalogRecord: { family: 'shooter' } } };
  const paintBrain = { mode: 'paint', path: [0], pi: 0, sweep: 0 };
  const climbStab = botStabilizeTurfAim(paintBrain, { level: { faces: [1] } }, climbActor, 'shooter', 0, 0, -0.30);
  assert.ok(climbStab.pitch >= 0.60, `expected wall-climb pitch >= 0.60, got ${climbStab.pitch}`);
  assert.ok(botClimbSlopePitch({ mode: 'refill' }, {}, climbActor, 0, -0.10) >= 0.60);

  // Uphill ramp via live groundHeight even without nav nodes
  const rampG = { level: { faces: [1], groundHeight: (_x, z) => Math.max(0, z * 0.45) } };
  const rampActor = { pos: { x: 0, y: 0, z: 0 }, climbing: false, grounded: true, weapon: { catalogRecord: { family: 'roller' } } };
  const rampPitch = botClimbSlopePitch({ mode: 'paint' }, rampG, rampActor, 0, -0.22);
  assert.ok(rampPitch > 0.25, `expected uphill ramp pitch > 0.25, got ${rampPitch}`);
  const rampStab = botStabilizeTurfAim({ mode: 'paint', sweep: 0 }, rampG, rampActor, 'roller', 0, 0, -0.22);
  assert.ok(rampStab.pitch > 0.15, `expected uphill ramp stabilized pitch > 0.15, got ${rampStab.pitch}`);

  // Guards: combat, foot-paint, refill puddle, and flat ground stay untouched
  assert.equal(botClimbSlopePitch({ mode: 'fight' }, rampG, climbActor, 0, -0.20), -0.20);
  assert.equal(botClimbSlopePitch({ mode: 'paint', _footPaint: true }, rampG, rampActor, 0, -0.42), -0.42);
  assert.equal(botClimbSlopePitch({ mode: 'refill' }, rampG, { ...rampActor, intent: { fire: true } }, 0, -1.0), -1.0);
  const flatG = { level: { faces: [1], groundHeight: () => 0 } };
  assert.equal(botClimbSlopePitch({ mode: 'paint' }, flatG, rampActor, 0, -0.22), -0.22);
  // Sheer box wall / raised ledge must not falsely trigger uphill ramp pitch
  const ledgeG = { level: { faces: [1], groundHeight: (_x, z) => (z >= 1.5 && z <= 2.5 ? 0.65 : 0) } };
  assert.equal(botClimbSlopePitch({ mode: 'paint' }, ledgeG, rampActor, 0, -0.22), -0.22);
  const plateauG = { level: { faces: [1], groundHeight: (_x, z) => (z >= 1.5 ? 0.65 : 0) } };
  assert.equal(botClimbSlopePitch({ mode: 'paint' }, plateauG, rampActor, 0, -0.22), -0.22);
});
