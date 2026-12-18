import test from 'node:test';
import assert from 'node:assert/strict';
import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';
import { botApplyTurfPaintMechanics, botApplyTurfCombatPaint } from '../runtime/bot-turf-paint.mjs';

function makeMove() {
  return {
    x: 0, y: 0, z: 1,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

test('strong families (shooter, dualies) are strictly untouched by botWeakWeaponCombat', () => {
  for (const family of ['shooter', 'dualies']) {
    const actor = {
      weapon: { kind: family, id: family, range: 12 },
      intent: { fire: true, squid: false },
      weaponRunner: { cooldown: 0, charging: false, charge: 0 },
      groundTeam: 1,
    };
    const move = makeMove();
    const res = botWeakWeaponCombat(
      { react: 0, strafeS: 0.5 }, {}, actor, 1 / 60, move,
      { family, dist: 8, range: 12, dx: 0, dz: 8, enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8, idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0 }
    );
    assert.equal(res, null);
    assert.equal(actor.intent.fire, true);
    assert.equal(actor.intent.squid, false);
  }
});

test('brella tap-fires in turf paint mode instead of holding fire and locking canopy open', () => {
  const G = { match: { mode: 'turf', time: 120 } };
  const move = makeMove();
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0 };
  const actor = {
    team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 1,
    weapon: { catalogRecord: { family: 'brella' }, id: 's3-shelter-normal', range: 11 },
    intent: { fire: false, squid: false, sub: false, special: false },
    _prevIntent: { fire: false },
    weaponRunner: { cooldown: 0, catalogState: { pending: false } },
  };
  botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, true, 'brella fires on fresh edge');

  // Next frame: previous fire was true -> must release so canopy does not lock open
  actor._prevIntent.fire = true;
  actor.intent.fire = true;
  botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, move, true, 0, 0.8);
  assert.equal(actor.intent.fire, false, 'brella releases fire on held frame');
});

test('brella tap-fires in combat approach and foot clearing', () => {
  const G = { match: { mode: 'turf', time: 120 } };
  const move = makeMove();
  const brain = { bombCd: 5 };
  const actor = {
    team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 2,
    weapon: { catalogRecord: { family: 'brella' }, id: 's3-shelter-normal', range: 11 },
    intent: { fire: false, squid: false, sub: false },
    _prevIntent: { fire: true },
    weaponRunner: { cooldown: 0, charging: false, catalogState: { pending: false } },
  };
  botApplyTurfCombatPaint(brain, G, actor, 1 / 60, move, true, 0, 0, 15, 11, 0.8);
  assert.equal(actor.intent.fire, false, 'brella does not hold fire during approach paint');
});

test('charger pre-charges on enemy sighting and holds until aim tightens', () => {
  const actor = {
    weapon: { kind: 'charger', id: 'charger', rangeMax: 24 },
    intent: { fire: false, squid: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0 },
    groundTeam: 1,
  };
  const move = makeMove();
  const brain = { react: 0.05 };
  // Not aimed yet (off = 0.25) -> still starts pre-charging
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, move, {
    family: 'charger', dist: 18, range: 22, dx: 0, dz: 18,
    enemyVisible: true, aimed: false, off: 0.25, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.1, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'charger begins pre-charge before aim locks');

  // Fully charged (1.0) but aim is slightly off -> holds briefly
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 1.0;
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, move, {
    family: 'charger', dist: 18, range: 22, dx: 0, dz: 18,
    enemyVisible: true, aimed: true, off: 0.09, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.08, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'charger holds full charge while tightening aim');

  // Aim locked squarely on body (off = 0.015) -> releases shot!
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, move, {
    family: 'charger', dist: 18, range: 22, dx: 0, dz: 18,
    enemyVisible: true, aimed: true, off: 0.015, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.01, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'charger releases shot when aim is on target');
});

test('splatana uses rapid tap-slashes at close range and full charge at long range', () => {
  const actor = {
    weapon: { catalogRecord: { family: 'splatana' }, sourceMainActor: 'WeaponSaberLite', id: 's3-saber-lite', range: 16 },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
    weaponRunner: { cooldown: 0, charging: true, charge: 0.05, catalogState: { pending: false, melee: false } },
    groundTeam: 1,
  };
  const move = makeMove();
  // Close range (6m < 9.5m): releases immediately instead of waiting for 0.45
  botWeakWeaponCombat({ react: 0 }, {}, actor, 1 / 60, move, {
    family: 'splatana', dist: 6, range: 16, dx: 0, dz: 6,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'splatana releases quick horizontal slash at close range');

  // Long range (13m >= 9.5m): holds charge until 1.0 for true vertical slash
  actor.weaponRunner.charge = 0.6;
  botWeakWeaponCombat({ react: 0 }, {}, actor, 1 / 60, move, {
    family: 'splatana', dist: 13, range: 16, dx: 0, dz: 13,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'splatana holds to full charge at long range');
});

test('botWeakWeaponCombat guards specialActive, superJumpState, climbing, active sub, and NaN inputs', () => {
  const ctx = {
    family: 'charger', dist: 18, range: 22, dx: 0, dz: 18,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  };
  for (const patch of [
    { specialActive: { id: 'killerWail' } },
    { superJumpState: { phase: 'air' } },
    { climbing: true },
    { alive: false },
    { intent: { fire: false, squid: false, sub: true } },
    { weaponRunner: { cooldown: 0, charging: false, charge: 0, aimingSub: true } },
  ]) {
    const actor = {
      weapon: { kind: 'charger', id: 'charger', rangeMax: 24 },
      intent: { fire: false, squid: false, sub: false },
      weaponRunner: { cooldown: 0, charging: false, charge: 0 },
      groundTeam: 1,
      ...patch,
    };
    const res = botWeakWeaponCombat({ react: 0 }, {}, actor, 1 / 60, makeMove(), ctx);
    assert.equal(res, null);
    assert.equal(actor.intent.fire, false);
  }

  // Active cover-bomb aim must not be clobbered by weak-weapon combat
  const actor = {
    weapon: { kind: 'charger', id: 'charger', rangeMax: 24 },
    intent: { fire: false, squid: false, sub: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0 },
    groundTeam: 1,
  };
  assert.equal(botWeakWeaponCombat({ react: 0, _bombAim: true }, {}, actor, 1 / 60, makeMove(), ctx), null);

  // NaN inputs return null safely
  assert.equal(botWeakWeaponCombat({ react: 0 }, {}, actor, NaN, makeMove(), ctx), null);
  assert.equal(botWeakWeaponCombat({ react: 0 }, {}, actor, 1 / 60, makeMove(), { ...ctx, dist: NaN }), null);
  assert.equal(botWeakWeaponCombat({ react: 0 }, {}, actor, 1 / 60, makeMove(), { ...ctx, inkFrac: NaN }), null);

  // Explicit shooter catalogRecord.family is never misclassified into weak-weapon routing
  const shooterWithTrickyId = {
    weapon: { catalogRecord: { family: 'shooter' }, id: 's3-shooter-rainbow', range: 12 },
    intent: { fire: true, squid: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0 },
    groundTeam: 1,
  };
  assert.equal(
    botWeakWeaponCombat({ react: 0 }, {}, shooterWithTrickyId, 1 / 60, makeMove(), { ...ctx, family: 'shooter', dist: 8, range: 12 }),
    null,
    'explicit shooter family must remain untouched by botWeakWeaponCombat'
  );
});

import { TARGET_18_COMBAT_IDS, shouldAllowCommonRetreat } from '../runtime/bot-weak-weapon-combat.mjs';
import { stabilizeBotForm, BOT_FORM_BYPASS_COOLDOWN } from '../runtime/bot-form-stability.mjs';

test('TARGET_18_COMBAT_IDS isolates s3-shooter-heavy combat AI without touching other shooters', () => {
  assert.equal(TARGET_18_COMBAT_IDS.size, 18);

  // s3-shooter-heavy suppresses dodge-hop, cancels mid-duel sprinkler, and backpedals inside 12.2m
  const heavy = {
    weapon: { catalogRecord: { family: 'shooter' }, sourceMainActor: 'WeaponShooterHeavy', id: 's3-shooter-heavy', sub: 'sprinkler', range: 18 },
    pos: { x: 0, y: 0, z: 0 },
    intent: { fire: true, squid: false, jump: true, sub: true },
    weaponRunner: { cooldown: 0, charging: false, charge: 0 },
    groundTeam: 1,
  };
  const brain = { react: 0, dodgeCd: 0, bombCd: 7, _bombAim: true, strafeS: 0.5, path: [0, 1], pi: 0, _combatDirectTarget: null };
  const target = { pos: { x: 0, y: 0, z: 8 } };
  brain.target = target;
  brain._combatDirectTarget = target;
  const move = makeMove();
  const res = botWeakWeaponCombat(brain, {}, heavy, 1 / 60, move, {
    family: 'shooter', dist: 8, range: 18, dx: 0, dz: 8, dy: 0,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.03, wantPitch: -0.02,
  });
  assert.equal(res, null, 's3-shooter-heavy must not override aimError');
  assert.equal(heavy.intent.jump, false, 's3-shooter-heavy suppresses jump bloom');
  assert.ok(brain.dodgeCd >= 0.25, 's3-shooter-heavy sets dodgeCd >= 0.25 to block post-hook jump');
  assert.equal(heavy.intent.sub, false, 's3-shooter-heavy suppresses mid-duel sprinkler');
  assert.equal(brain._bombAim, false);
  assert.equal(brain.bombCd, 7, 'suppression must not shorten an existing .96 Gal cooldown');
  brain.bombCd = 0.2;
  heavy.intent.sub = true;
  botWeakWeaponCombat(brain, {}, heavy, 1 / 60, move, {family:'shooter',dist:8,range:18,dx:0,dz:8,enemyVisible:true,inkFrac:0.8});
  assert.equal(heavy.intent.sub, false);
  assert.equal(brain.bombCd, 1.5, 'rejected sprinkler cannot immediately re-enter the same attempt');
  assert.ok(move.z < -0.5, 's3-shooter-heavy kites back inside 12.2m');

  // Non-target shooter remains 100% untouched
  const normalShooter = {
    weapon: { catalogRecord: { family: 'shooter' }, id: 's3-shooter-precision', sub: 'burst', range: 12 },
    pos: { x: 0, y: 0, z: 0 },
    intent: { fire: true, squid: false, jump: true, sub: true },
    weaponRunner: { cooldown: 0, charging: false, charge: 0 },
    groundTeam: 1,
  };
  const normalMove = makeMove();
  botWeakWeaponCombat({ react: 0, dodgeCd: 0, _bombAim: false }, {}, normalShooter, 1 / 60, normalMove, {
    family: 'shooter', dist: 8, range: 12, dx: 0, dz: 8, dy: 0,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(normalShooter.intent.jump, true);
  assert.equal(normalShooter.intent.sub, true);
  assert.equal(normalMove.z, 1);
});

test('navOwnsMove yields movement control to Target-18 weapons on high ground within effective range', () => {
  const target = { pos: { x: 0, y: 0, z: 14 } };
  const actor = {
    weapon: { kind: 'charger', id: 's3-charger-longscope', scoped: true, rangeMax: 31 },
    pos: { x: 0, y: 3.0, z: 0 },
    intent: { fire: false, squid: false },
    weaponRunner: { cooldown: 0, charging: true, charge: 0.8 },
    groundTeam: 1,
  };
  const brain = { react: 0, seeTimer: 1.2, strafeS: 0.5, target, path: [0, 1], pi: 0, _combatDirectTarget: null };
  const move = makeMove(0, 1);
  const ctx = {
    family: 'charger', dist: 14, range: 28, dx: 0, dz: 14, dy: -3.0,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.2, wantYaw: 0, wantPitch: -0.2,
  };
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, move, ctx);
  assert.equal(ctx.preserveMove, false, 'Target-18 charger on high ground retains move ownership');
  assert.ok(move.z < 0, 'charger kites backward instead of dropping off high ground');
});

test('shouldAllowCommonRetreat guards Target-18 lethal/charged states and leaves 48 non-target weapons untouched', () => {
  // 2026-12-11 contract change (bot-engagement.mjs botLowHpRetreatWorthwhile): inside the
  // visible enemy's reach (default 9.5 m + 0.5 m margin when its weapon is unknown) a
  // non-shooter/dualies Bot with its next hit ready (loaded rounds, charge >= 0.75 for
  // chargers, cooldown <= 0.25 s) fights on; the per-weapon valves apply where escape works.
  const nonTarget = { weapon: { id: 's3-charger-quick' }, weaponRunner: { charging: true, charge: 0.9 }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 12 } } }, nonTarget), true);
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 5 } } }, nonTarget), false, 'shared gate: ready charge inside the enemy reach');

  const pencil = { weapon: { id: 's3-charger-pencil' }, weaponRunner: { catalogState: { rounds: 3 } }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2 }, pencil), false, 'R-PEN with loaded rounds must not abort into retreat');
  const pencilLowClose = { hp: 25, weapon: { id: 's3-charger-pencil' }, weaponRunner: { catalogState: { rounds: 3 } }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 11 } } }, pencilLowClose), true, 'R-PEN < 35 HP in close pinch allows retreat');
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 8 } } }, pencilLowClose), false, 'R-PEN inside the enemy reach fires its rounds');
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 18 } } }, pencilLowClose), false, 'R-PEN < 35 HP at safe range keeps firing loaded rounds');

  const nova = { weapon: { id: 's3-blaster-short' }, weaponRunner: { charging: false }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 6 } } }, nova), false, 'Luna Blaster inside 1-shot range holds ground');
  const novaLow = { hp: 35, weapon: { id: 's3-blaster-short' }, weaponRunner: { charging: false }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 6 } } }, novaLow), true, 'Luna Blaster < 48 HP allows retreat');
  const heavyLow = { hp: 40, weapon: { id: 's3-shooter-heavy' }, weaponRunner: { charging: false }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 8 } } }, heavyLow), true, '.96 Gal < 55 HP allows retreat');
  const wiperLow = { hp: 30, weapon: { id: 's3-saber-lite' }, weaponRunner: { charging: false }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 10.6 } } }, wiperLow), true, 'Wiper < 35 HP allows retreat');
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 4 } } }, wiperLow), false, 'Wiper inside the enemy reach fights on');
  const brushLow = { hp: 30, weapon: { id: 's3-brush-normal' }, weaponRunner: { charging: false }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 10.6 } } }, brushLow), true, 'Brush < 35 HP allows retreat');
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 4 } } }, brushLow), false, 'Brush inside the enemy reach fights on');
});

test('stabilizeBotForm consumes _s3BotFormIntentBypass once and enforces minimum cooldown', () => {
  const a = { alive: true, intent: { squid: false, fire: false, sub: false, special: false } };
  stabilizeBotForm(a, 1);
  a.intent.squid = true;
  stabilizeBotForm(a, 1);
  assert.equal(a.intent.squid, true);

  // Immediately after switching to squid (t=0.02 < 0.08), bypass is still blocked to prevent chatter
  a.intent.squid = false;
  a._s3BotFormIntentBypass = true;
  stabilizeBotForm(a, 0.02);
  assert.equal(a.intent.squid, true, 'bypass blocked below 0.08s anti-chatter cooldown');
  assert.equal(a._s3BotFormIntentBypass, false, 'bypass flag consumed every frame');

  // After 0.08s (< 0.30s BOT_FORM_HOLD), bypass allows tactical form switch
  a.intent.squid = false;
  a._s3BotFormIntentBypass = true;
  stabilizeBotForm(a, BOT_FORM_BYPASS_COOLDOWN);
  assert.equal(a.intent.squid, false, 'bypass succeeds once cooldown >= 0.08s');
  assert.equal(a._s3BotFormIntentBypass, false);
});

test('navOwnsMove preserves nav route when Target-18 roller has enemy on upper floor (dy >= 0.9)', () => {
  const target = { pos: { x: 0, y: 4.0, z: 1 } };
  const actor = {
    weapon: { kind: 'roller', id: 'roller', range: 9.5 },
    pos: { x: 0, y: 0, z: 0 },
    intent: { fire: false, squid: false },
    weaponRunner: { cooldown: 0, charging: false },
    groundTeam: 1,
  };
  const brain = { react: 0, seeTimer: 1.2, strafeS: 0.5, target, path: [0], pi: 0, _combatDirectTarget: null };
  const move = makeMove().set(1, 0, 0);
  const ctx = {
    family: 'roller', dist: 1, range: 9.5, dx: 0, dz: 1, dy: 4.0,
    enemyVisible: true, aimed: false, off: 0, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0.8, wantYaw: 0, wantPitch: 0.8,
  };
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, move, ctx);
  assert.equal(ctx.preserveMove, true, 'roller must keep nav route when enemy is on upper floor');
  assert.ok(move.x > 0.5 && Math.abs(move.z) < 1e-8, 'nav move vector preserved');
});

import { SWARM2_EXTRA_COMBAT_IDS } from '../runtime/bot-weak-weapon-combat.mjs';

test('Swarm 2: SWARM2_EXTRA_COMBAT_IDS isolates shooters/dualies/quick/keeper/diffusion/shelter-normal while preserving TARGET_18_COMBAT_IDS.size === 18', () => {
  assert.equal(TARGET_18_COMBAT_IDS.size, 18);
  for (const id of SWARM2_EXTRA_COMBAT_IDS) {
    assert.equal(id.startsWith('s3-shooter-') || id === 'shooter', false, 'shooter ' + id + ' must not be in SWARM2_EXTRA_COMBAT_IDS');
    assert.equal(id.startsWith('s3-maneuver-') || id === 'dualies', false, 'dualies ' + id + ' must not be in SWARM2_EXTRA_COMBAT_IDS');
    assert.notEqual(id, 's3-charger-quick');
    assert.notEqual(id, 's3-charger-keeper');
    assert.notEqual(id, 's3-stringer-normal');
    assert.notEqual(id, 's3-slosher-diffusion');
    assert.notEqual(id, 's3-shelter-normal');
  }
});

test('Swarm 2: high-ground hold for s3-slosher-washtub and strict upper-floor (dy >= 0.9) nav preservation', () => {
  const washtub = {
    weapon: { catalogRecord: { family: 'slosher' }, sourceMainActor: 'WeaponSlosherWashtub', id: 's3-slosher-washtub', range: 20.7 },
    pos: { x: 0, y: 3.0, z: 0 },
    intent: { fire: false, squid: false },
    weaponRunner: { cooldown: 0, charging: false },
    groundTeam: 1,
  };
  const lowTarget = { pos: { x: 0, y: 0, z: 14 } };
  const ctxHigh = {
    family: 'slosher', dist: 14, range: 20.7, dx: 0, dz: 14, dy: -3.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.2, wantYaw: 0, wantPitch: -0.2,
  };
  botWeakWeaponCombat({ react: 0, seeTimer: 1.2, strafeS: 0.5, target: lowTarget, path: [0, 1], pi: 0, _combatDirectTarget: null }, {}, washtub, 1 / 60, makeMove(), ctxHigh);
  assert.equal(ctxHigh.preserveMove, false, 's3-slosher-washtub on high ground retains move ownership');

  // Upper floor enemy (dy >= 0.9) MUST preserve nav route
  const upperTarget = { pos: { x: 0, y: 6.0, z: 10 } };
  const ctxUpper = {
    family: 'slosher', dist: 10, range: 20.7, dx: 0, dz: 10, dy: 3.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0.3, wantYaw: 0, wantPitch: 0.3,
  };
  const upperMove = makeMove().set(1, 0, 0);
  botWeakWeaponCombat({ react: 0, seeTimer: 1.2, strafeS: 0.5, target: upperTarget, path: [0, 1], pi: 0, _combatDirectTarget: null }, {}, washtub, 1 / 60, upperMove, ctxUpper);
  assert.equal(ctxUpper.preserveMove, true, 's3-slosher-washtub preserves nav route when enemy is on upper floor');
  assert.ok(upperMove.x > 0.5 && Math.abs(upperMove.z) < 1e-8, 'upper floor nav vector preserved');
});

test('Swarm 2: shouldAllowCommonRetreat handles V2 long charger safety valve, W2 brushes, W5 washtub/saber-heavy/spinner-hyper, and leaves diffusion untouched', () => {
  // V2 long charger critical HP + close rush + partial charge allows retreat
  const longScope = { hp: 28, weapon: { id: 's3-charger-longscope' }, weaponRunner: { charging: true, charge: 0.55 }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 9 } } }, longScope), true);
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 18 } } }, longScope), false);

  // W5 Hydra Splatling: streaming holds ground; close rush before streaming allows retreat
  const hydraStream = { hp: 30, weapon: { id: 's3-spinner-hyper' }, weaponRunner: { streaming: true, charging: false }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 9 } } }, hydraStream), false);
  const hydraCloseCharge = { hp: 30, weapon: { id: 's3-spinner-hyper' }, weaponRunner: { streaming: false, charging: true, charge: 0.55 }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 9 } } }, hydraCloseCharge), true);

  // W5 Decavitator combo followup holds; s3-slosher-diffusion remains untouched (returns true)
  const decav = { hp: 40, weapon: { id: 's3-saber-heavy' }, weaponRunner: { charging: false }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ _splatanaAI: { comboFollowupT: 0.4 }, seeTimer: 1.2 }, decav), false);
  const tri = { hp: 32, weapon: { id: 's3-slosher-diffusion' }, weaponRunner: { charging: false }, pos: { x: 0, y: 0, z: 0 } };
  // 2026-12-11 contract change (bot-engagement.mjs botLowHpRetreatWorthwhile): inside the
  // visible enemy's reach (default 9.5 m + 0.5 m margin when its weapon is unknown) a
  // non-shooter/dualies Bot with its next hit ready (loaded rounds, charge >= 0.75 for
  // chargers, cooldown <= 0.25 s) fights on; the per-weapon valves apply where escape works.
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 10.6 } } }, tri), true);
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 7 } } }, tri), false);

  // W2 Brush individual kill distances
  const heavyBrush = { hp: 40, weapon: { id: 's3-brush-heavy' }, weaponRunner: { charging: false }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 7.5 } } }, heavyBrush), false);
  const miniBrush = { hp: 40, weapon: { id: 's3-brush-mini' }, weaponRunner: { charging: false }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 10.6 } } }, miniBrush), true);
  assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 5.0 } } }, miniBrush), false);
});

test('Hydra sub guard suppresses a fresh low-ink autobomb but preserves an already aimed sub', () => {
  for (const aimingSub of [false, true]) {
    const actor = {
      team: 0, pos: {x:0,y:0,z:0}, groundTeam: 1, hp: 100,
      weapon: {kind:'splatling',id:'s3-spinner-hyper',sub:'autobomb',range:20},
      intent: {fire:false,squid:false,sub:true,special:false},
      weaponRunner: {cooldown:0,charging:false,streaming:false,charge:0,aimingSub},
    };
    const brain = {react:0,strafeS:0.5,seeTimer:1.2,_bombAim:true,target:{pos:{x:0,y:0,z:10}}};
    botWeakWeaponCombat(brain,{},actor,1/60,makeMove(),{
      family:'splatling',dist:10,range:20,dx:0,dz:10,dy:0,enemyVisible:true,
      aimed:true,off:0.01,inkFrac:0.70,idealYaw:0,idealPitch:0,wantYaw:0,wantPitch:0
    });
    assert.equal(actor.intent.sub,aimingSub);
    assert.equal(brain._bombAim,aimingSub);
  }
});

test('Hydra suppresses a queued cover bomb before native tail converts it into a sub press', () => {
  for (const row of [
    {id:'s3-spinner-hyper', sub:'autobomb', inkFrac:0.70, charging:false, aimingSub:false, suppressed:true},
    {id:'s3-spinner-hyper', sub:'autobomb', inkFrac:0.85, charging:false, aimingSub:false, suppressed:false},
    {id:'s3-spinner-hyper', sub:'autobomb', inkFrac:0.95, charging:true, aimingSub:false, suppressed:true},
    {id:'s3-spinner-hyper', sub:'autobomb', inkFrac:0.70, charging:false, aimingSub:true, suppressed:false},
    {id:'s3-spinner-hypershort', sub:'curling', inkFrac:0.95, charging:true, aimingSub:false, suppressed:true},
    {id:'s3-spinner-quick', sub:'autobomb', inkFrac:0.70, charging:false, aimingSub:false, suppressed:false},
  ]) {
    const actor = {
      id:90, alive:true, team:0, pos:{x:0,y:0,z:0}, groundTeam:1, hp:100,
      weapon:{kind:'splatling',catalogRecord:{family:'splatling'},id:row.id,sub:row.sub,range:20},
      intent:{fire:false,squid:false,sub:false,special:false},
      weaponRunner:{cooldown:0,charging:row.charging,streaming:false,charge:row.charging?0.5:0,aimingSub:row.aimingSub},
    };
    const brain = {react:0,strafeS:0.5,seeTimer:0,lostTimer:0.4,_bombAim:true,_releaseBomb:false,target:{pos:{x:0,y:0,z:10}}};
    botWeakWeaponCombat(brain,{},actor,1/60,makeMove(),{
      family:'splatling',dist:10,range:20,dx:0,dz:10,dy:0,enemyVisible:false,
      aimed:false,off:0.01,inkFrac:row.inkFrac,idealYaw:0,idealPitch:0,wantYaw:0,wantPitch:0
    });
    assert.equal(brain._bombAim,!row.suppressed,JSON.stringify(row));
    assert.equal(actor.intent.sub,false,'no input press is introduced by suppression');
    assert.equal(brain._releaseBomb,false);
  }
});

// m8 E regression (LACT-450 / s3-stringer-short, #2092 exclusion):
// Reason: #2092 added a low-HP close-range retreat valve for s3-stringer-short
//   (hp<35, LOS<10.5m while charging>=0.45). Round-1 policy excludes #2092 LACT
//   behaviour changes pending proof, restoring A: charged LACT does not abort
//   into common retreat. Repro: hp=20, charge=0.6, target 8m away, seeTimer=1.2.
// Expected (A/E): false. Fails on D (true), passes on E.
test('m8 E regression: LACT-450 charged low-HP close target does not allow common retreat (A behaviour)', () => {
  const lact = { hp: 20, weapon: { id: 's3-stringer-short' }, weaponRunner: { charging: true, charge: 0.6 }, pos: { x: 0, y: 0, z: 0 } };
  assert.equal(
    shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 8 } } }, lact),
    false,
    'LACT-450 (A) holds charged shot at hp=20, dist=8m instead of retreating',
  );
});

// m2 Low (p4fix): R-PEN sprinkler suppression must not shorten bombCd.
// Math.min(bombCd,1.5) let a suppressed duel throw become available sooner
// than the remaining cooldown; the splatana twin pattern uses Math.max to
// floor the delay at 1.5s while preserving any longer remaining cooldown.
test('p4fix m2: R-PEN sprinkler suppression floors bombCd at 1.5 without shortening it', () => {
  const actor = {
    team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 1, alive: true,
    weapon: { id: 's3-charger-pencil', sub: 'sprinkler', range: 26 },
    intent: { fire: false, squid: false, sub: true, special: false },
    _prevIntent: { fire: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0, catalogState: { rounds: 3, pending: false } },
  };
  const brain = { bombCd: 5, _bombAim: true, react: 0 };
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, makeMove(), {
    family: 'charger', dist: 10, range: 26, dx: 0, dz: 10,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.sub, false, 'sprinkler throw suppressed while rounds loaded');
  assert.equal(brain._bombAim, false, 'bomb aim cleared by suppression');
  assert.equal(brain.bombCd, 5, 'suppression must not shorten remaining bombCd');
});

// m2 review I1 (p4fix2): pin the floor side of the R-PEN bombCd fix —
// a short remaining cooldown is raised to the 1.5s floor, not left as-is.
test('p4fix2 I1: R-PEN sprinkler suppression floors short bombCd up to 1.5', () => {
  const actor = {
    team: 0, pos: { x: 0, y: 0, z: 0 }, groundTeam: 1, alive: true,
    weapon: { id: 's3-charger-pencil', sub: 'sprinkler', range: 26 },
    intent: { fire: false, squid: false, sub: true, special: false },
    _prevIntent: { fire: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0, catalogState: { rounds: 3, pending: false } },
  };
  const brain = { bombCd: 0.2, _bombAim: true, react: 0 };
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, makeMove(), {
    family: 'charger', dist: 10, range: 26, dx: 0, dz: 10,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.sub, false, 'sprinkler throw suppressed while rounds loaded');
  assert.equal(brain.bombCd, 1.5, 'suppression must floor short remaining bombCd at 1.5');
});

test('Tenta Brella combat canopy follow (brain._brellaAiState.combatFollowT) holds the common retreat', () => {
  const tenta = {
    hp: 30,
    weapon: { id: 's3-shelter-wide', sourceMainActor: 'WeaponShelterWide', catalogRecord: { family: 'brella' } },
    weaponRunner: { charging: false },
    pos: { x: 0, y: 0, z: 0 },
  };
  const brain = { seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 12 } }, _brellaAiState: { combatFollowT: 1.2 } };
  assert.equal(shouldAllowCommonRetreat(brain, tenta), false, 'following the launched canopy does not turn into a retreat');
  brain._brellaAiState.combatFollowT = 0;
  assert.equal(shouldAllowCommonRetreat(brain, tenta), true, 'retreat allowed again once the follow window ends');
});

test('Splatana Stamper (s3-saber-normal) is a managed combat weapon like Wiper and Decavitator', () => {
  assert.equal(SWARM2_EXTRA_COMBAT_IDS.has('s3-saber-normal'), true);
  assert.equal(TARGET_18_COMBAT_IDS.size, 18);
  // Managed weapons keep their dedicated movement while visibly engaged even with a stale nav path.
  const actor = {
    weapon: { id: 's3-saber-normal', sourceMainActor: 'WeaponSaberNormal', range: 16.5, catalogRecord: { family: 'splatana', sourceActor: 'WeaponSaberNormal' } },
    pos: { x: 0, y: 0, z: 0 }, hp: 100, grounded: true, groundTeam: 1, aimYaw: 0,
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
    _prevIntent: { fire: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0, catalogState: { pending: false, melee: false } },
  };
  const brain = { react: 0, seeTimer: 1.2, path: [1, 2, 3], pi: 0, _combatDirectTarget: null, target: { pos: { x: 0, y: 0, z: 8 } } };
  const move = { x: 0, y: 0, z: 1, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }, multiplyScalar(s) { this.x *= s; this.z *= s; return this; } };
  const ctx = { family: 'splatana', dist: 8, range: 16.5, dx: 0, dz: 8, dy: 0, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0 };
  botWeakWeaponCombat(brain, {}, actor, 1 / 60, move, ctx);
  assert.equal(ctx.preserveMove, false, 'Stamper owns its combat movement instead of the nav route');
});

test('navOwnsMove suppresses accidental splatana forward-step on real move while preserving non-forward nav routes', () => {
  for (const [id, src, charge] of [
    ['s3-saber-lite', 'WeaponSaberLite', 0.55],
    ['s3-saber-normal', 'WeaponSaberNormal', 0.75],
    ['s3-saber-heavy', 'WeaponSaberHeavy', 0.75],
  ]) {
    const actor = {
      id: 11,
      weapon: { id, sourceMainActor: src, range: 14, catalogRecord: { family: 'splatana', sourceActor: src } },
      pos: { x: 0, y: 0, z: 0 }, hp: 100, grounded: true, groundTeam: 1, aimYaw: 0,
      intent: { fire: false, squid: false, sub: false, special: false, jump: false },
      _prevIntent: { fire: false },
      weaponRunner: { cooldown: 0, charging: true, charge, catalogState: { pending: false, melee: false } },
    };
    const brain = { react: 0, seeTimer: 1.2, bombCd: 5, target: { pos: { x: 0, y: 1.5, z: 10 } } };
    // Forward nav move (dot=1.0) with elevated target (dy=1.5 >= 0.9 -> navOwnsMove=true) must be deflected
    const fwdMove = makeMove();
    const ctx = {
      family: 'splatana', dist: 10, range: 14, dx: 0, dy: 1.5, dz: 10,
      enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
      idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
    };
    botWeakWeaponCombat(brain, {}, actor, 1 / 60, fwdMove, ctx);
    assert.equal(ctx.preserveMove, true, `${id} keeps navOwnsMove on elevated target`);
    assert.ok(fwdMove.z < 0.78 && fwdMove.z > 0.70, `${id} scales forward step in-place under navOwnsMove (z=${fwdMove.z})`);
    assert.equal(fwdMove.x, 0, `${id} preserves nav direction without lateral ledge deflection`);

    // Lateral nav move (dot=0.0) under navOwnsMove must remain untouched
    const latMove = makeMove();
    latMove.set(1, 0, 0);
    botWeakWeaponCombat(brain, {}, actor, 1 / 60, latMove, ctx);
    assert.equal(latMove.x, 1, `${id} preserves non-forward nav route x`);
    assert.equal(latMove.z, 0, `${id} preserves non-forward nav route z`);
  }
});
