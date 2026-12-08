import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRUSH_ARCHETYPES,
  resolveBrushArchetype,
  resolveBrushCombatRange,
  shouldBrushAllowCommonRetreat,
  applyBrushTurfPaint,
  applyBrushCombat,
  applyInkbrushRetreatRoll,
} from '../runtime/bot-ai-brush.mjs';

function makeActor(overrides = {}) {
  return {
    id: 1,
    team: 0,
    hp: 100,
    pos: { x: 0, y: 0, z: 0 },
    grounded: true,
    groundTeam: 1,
    weapon: Object.freeze({
      id: 's3-brush-normal',
      sourceMainActor: 'WeaponBrushNormal',
      range: 8.2,
      catalogRecord: Object.freeze({
        family: 'brush',
        sourceActor: 'WeaponBrushNormal',
        parameters: Object.freeze({
          WeaponSwingParam: Object.freeze({ SwingFrame: 1, InkConsume: 0.027 }),
          WeaponRollParam: Object.freeze({ InkConsumeMaxPerFrame: 0.0015 }),
        }),
      }),
    }),
    weaponRunner: {
      rolling: false,
      cooldown: 0,
      catalogState: null,
    },
    intent: { fire: false, squid: false, jump: false, sub: false, special: false },
    _prevIntent: { fire: false, squid: false, jump: false, sub: false, special: false },
    ...overrides,
  };
}

function makeWeapon(kind) {
  if (kind === 'mini') {
    return Object.freeze({
      id: 's3-brush-mini',
      sourceMainActor: 'WeaponBrushMini',
      range: 6.6,
      catalogRecord: Object.freeze({
        family: 'brush',
        sourceActor: 'WeaponBrushMini',
        parameters: Object.freeze({
          WeaponSwingParam: Object.freeze({ SwingFrame: 1, InkConsume: 0.02 }),
          WeaponRollParam: Object.freeze({ NoOpInkEffect: true, SpeedNormal: 0.198 }),
        }),
      }),
    });
  }
  if (kind === 'heavy') {
    return Object.freeze({
      id: 's3-brush-heavy',
      sourceMainActor: 'WeaponBrushHeavy',
      range: 10.8,
      catalogRecord: Object.freeze({
        family: 'brush',
        sourceActor: 'WeaponBrushHeavy',
        parameters: Object.freeze({
          WeaponSwingParam: Object.freeze({ SwingFrame: 23, InkConsume: 0.048, InkRecoverStop: 50 }),
          WeaponRollParam: Object.freeze({ SpeedNormal: 0.18, InkConsumeMaxPerFrame: 0.0018 }),
        }),
      }),
    });
  }
  return Object.freeze({
    id: 's3-brush-normal',
    sourceMainActor: 'WeaponBrushNormal',
    range: 8.2,
    catalogRecord: Object.freeze({
      family: 'brush',
      sourceActor: 'WeaponBrushNormal',
      parameters: Object.freeze({
        WeaponSwingParam: Object.freeze({ SwingFrame: 1, InkConsume: 0.027 }),
        WeaponRollParam: Object.freeze({ InkConsumeMaxPerFrame: 0.0015 }),
      }),
    }),
  });
}

function makeMove(x = 0, z = 1) {
  return {
    x,
    y: 0,
    z,
    set(nx, ny, nz) {
      this.x = nx;
      this.y = ny;
      this.z = nz;
    },
  };
}

test('resolveBrushArchetype resolves all 3 Splatoon 3 brush archetypes and caches without mutating frozen weapons', () => {
  const mini = makeWeapon('mini');
  const normal = makeWeapon('normal');
  const heavy = makeWeapon('heavy');

  assert.equal(resolveBrushArchetype(mini), BRUSH_ARCHETYPES.mini);
  assert.equal(resolveBrushArchetype(normal), BRUSH_ARCHETYPES.normal);
  assert.equal(resolveBrushArchetype(heavy), BRUSH_ARCHETYPES.heavy);

  // Also works by id/alias fallbacks
  assert.equal(resolveBrushArchetype({ id: 's3-inkbrush' }).id, 'mini');
  assert.equal(resolveBrushArchetype({ id: 's3-octobrush' }).id, 'normal');
  assert.equal(resolveBrushArchetype({ id: 's3-painbrush' }).id, 'heavy');
  assert.equal(resolveBrushArchetype({ id: 'Brush_Heavy_02' }).id, 'heavy');
  assert.equal(resolveBrushArchetype(null).id, 'normal');

  // Distinctive Splatoon 3 parameters per archetype
  assert.equal(BRUSH_ARCHETYPES.mini.ignoresEnemyInkOnRoll, true);
  assert.equal(BRUSH_ARCHETYPES.normal.ignoresEnemyInkOnRoll, false);
  assert.equal(BRUSH_ARCHETYPES.heavy.hasHeavyWindup, true);
  assert.ok(BRUSH_ARCHETYPES.heavy.maxReach > BRUSH_ARCHETYPES.normal.maxReach);
  assert.ok(BRUSH_ARCHETYPES.normal.maxReach > BRUSH_ARCHETYPES.mini.maxReach);
  assert.ok(BRUSH_ARCHETYPES.heavy.inkRecoverTrigger > BRUSH_ARCHETYPES.normal.inkRecoverTrigger);
  assert.ok(BRUSH_ARCHETYPES.normal.inkRecoverTrigger > BRUSH_ARCHETYPES.mini.inkRecoverTrigger);
});

test('applyBrushTurfPaint preserves existing enemy-ink fresh-edge contract without breaking legacy tests', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);
  const actor = makeActor({
    weapon: Object.freeze({ catalogRecord: { family: 'brush' }, id: 's3-inkbrush' }),
    weaponRunner: { rolling: false, cooldown: 0, catalogState: null },
    groundTeam: 2, // Enemy ink
  });
  const brain = { _turfPaintLatch: false, _turfPaintValidated: false, t: 1.0, ph1: 0.2 };

  // Tick 1: _prevIntent.fire=false -> fires fresh press
  applyBrushTurfPaint(brain, G, actor, 0.02, move, true, 0, 0.8, { wantPaintNow: false });
  assert.equal(actor.intent.fire, true, 'must fire on fresh edge when moving on enemy ink');

  // Tick 2: _prevIntent.fire=true -> releases trigger to enforce fresh edge
  actor._prevIntent.fire = true;
  applyBrushTurfPaint(brain, G, actor, 0.02, move, true, 0, 0.8, { wantPaintNow: false });
  assert.equal(actor.intent.fire, false, 'must release trigger when held to enforce fresh edge');
});

test('applyBrushTurfPaint differentiates Inkbrush enemy-ink roll mobility from Painbrush ink discipline', () => {
  const G = { match: { mode: 'turf', time: 90 } };

  // 1. Inkbrush (パブロ): continues high-speed roll over enemy ink with gentle zigzag weave
  const miniMove = makeMove(0, 1);
  const miniActor = makeActor({
    weapon: makeWeapon('mini'),
    weaponRunner: { rolling: true, cooldown: 0, catalogState: null },
    groundTeam: 2,
  });
  const miniBrain = { _turfPaintLatch: true, t: 2.3, ph1: 0.4 };
  applyBrushTurfPaint(miniBrain, G, miniActor, 1 / 60, miniMove, true, 0, 0.65, { wantPaintNow: true });
  assert.equal(miniActor.intent.fire, true, 'Inkbrush keeps rolling over enemy ink');
  assert.equal(miniActor.intent.squid, false);
  assert.ok(Math.abs(miniMove.x) > 0.01, 'Inkbrush applies human zigzag weave while rolling');

  // 2. Painbrush (フィンセント): dives to recover ink below 30% trigger instead of burning out into 50F lock
  const heavyMove = makeMove(0, 1);
  const heavyActor = makeActor({
    weapon: makeWeapon('heavy'),
    weaponRunner: { rolling: false, cooldown: 0, catalogState: null },
    groundTeam: 1,
  });
  const heavyBrain = { _turfPaintLatch: true, t: 4.0, ph1: 0.1 };
  applyBrushTurfPaint(heavyBrain, G, heavyActor, 1 / 60, heavyMove, true, 0, 0.24, { wantPaintNow: true });
  assert.equal(heavyActor.intent.fire, false, 'Painbrush stops painting below 30% ink on own ink');
  assert.equal(heavyActor.intent.squid, true, 'Painbrush swims to recover ink');

  // 3. Painbrush mid-windup (catalogState.pending=true): never interrupts with squid
  const pendingActor = makeActor({
    weapon: makeWeapon('heavy'),
    weaponRunner: { rolling: false, cooldown: 0.3, catalogState: { pending: true } },
    groundTeam: 1,
  });
  const pendingBrain = { _turfPaintLatch: true, t: 4.2, ph1: 0.1 };
  applyBrushTurfPaint(pendingBrain, G, pendingActor, 1 / 60, heavyMove, true, 0, 0.8, { wantPaintNow: true });
  assert.equal(pendingActor.intent.fire, false);
  assert.equal(pendingActor.intent.squid, false, 'must never squid-cancel pending 23F windup');
});

test('applyBrushTurfPaint reuses aimOut object across frames (zero per-frame allocation) and sweeps naturally', () => {
  const G = { match: { mode: 'turf', time: 110 } };
  const move = makeMove(0, 1);
  const actor = makeActor({ weapon: makeWeapon('normal'), groundTeam: 1 });
  const brain = { _turfPaintLatch: true, t: 0, ph1: 0.17 };

  const yaws = [];
  let firstAimRef = null;
  for (let i = 0; i < 40; i++) {
    brain.t = i * (1 / 60) * 6;
    actor._prevIntent.fire = false;
    actor.weaponRunner.cooldown = 0;
    const out = applyBrushTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.85, { wantPaintNow: true });
    if (out) {
      if (!firstAimRef) firstAimRef = out;
      assert.equal(out, firstAimRef, 'aimOut object must be reused with zero per-frame allocations');
      yaws.push(out.wantYaw);
    }
  }
  assert.ok(yaws.length >= 3, 'produces multiple painting swings');
  const minYaw = Math.min(...yaws);
  const maxYaw = Math.max(...yaws);
  assert.ok(maxYaw - minYaw > 0.25, 'brush painting sweeps across a wide fan instead of fixed heading');
});

test('applyBrushCombat enforces Painbrush 23F windup commitment, reach discipline, and aimError preservation', () => {
  const G = { time: 20 };
  const move = makeMove(0, 1);
  const actor = makeActor({ weapon: makeWeapon('heavy'), groundTeam: 1 });
  const brain = { react: 0, strafeS: 0.8, t: 1.5, ph1: 0.3 };

  // 1. Out of reach (13.5m > 11.4m): does NOT whiff a slow 23F swing; swims to close gap
  applyBrushCombat(brain, G, actor, 1 / 60, move, {
    dist: 13.5, dx: 0, dz: 13.5, dy: 0, enemyVisible: true, aimed: true, off: 0.04, inkFrac: 0.8, wantYaw: 0.12, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'Painbrush must not whiff 23F swing outside effective reach');
  assert.equal(actor.intent.squid, true, 'Painbrush closes distance in squid form on own ink');

  // 2. Inside effective reach (9.5m) with elevated enemy: fires fresh press and preserves aimError in wantYaw
  const aimOut = applyBrushCombat(brain, G, actor, 1 / 60, move, {
    dist: 9.5, dx: 0, dz: 9.5, dy: 1.2, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8, wantYaw: 0.12, wantPitch: 0.05,
  });
  assert.equal(actor.intent.fire, true, 'Painbrush commits swing inside reach');
  assert.equal(actor.intent.squid, false);
  assert.equal(aimOut.wantYaw, 0.12, 'must preserve existing wantYaw aimError (no aimError zeroing cheat)');
  assert.ok(aimOut.wantPitch > 0.05, 'Painbrush applies gentle upward lob bias for elevated targets');

  // 3. During 23F pending windup: never squid-cancels
  actor.weaponRunner.catalogState = { pending: true };
  actor._prevIntent.fire = true;
  applyBrushCombat(brain, G, actor, 1 / 60, move, {
    dist: 9.5, dx: 0, dz: 9.5, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.75, wantYaw: 0.12, wantPitch: 0,
  });
  assert.equal(actor.intent.squid, false, 'must never squid-cancel during 23F pending windup');
  assert.equal(actor.intent.fire, false, 'releases fire during windup so it does not drop into unintended roll');
});

test('applyBrushCombat gives Inkbrush zigzag evasion, enemy-ink roll approach, and low-HP retreat without wallhack', () => {
  const G = { time: 30 };

  // 1. Zigzag approach varies lateral direction over time (not rigid straight-line or constant vector)
  const actor = makeActor({ weapon: makeWeapon('mini'), groundTeam: 2 });
  const brain = { react: 0, strafeS: 0.9, t: 0, ph1: 0.1 };
  const move = makeMove(0, 1);
  const xs = [];
  for (let i = 0; i < 12; i++) {
    brain.t = i * 0.12;
    actor._prevIntent.fire = false;
    actor.weaponRunner.rolling = true;
    applyBrushCombat(brain, G, actor, 1 / 60, move, {
      dist: 8.5, dx: 0, dz: 8.5, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.7, wantYaw: 0, wantPitch: 0,
    });
    xs.push(move.x);
    assert.equal(actor.intent.fire, true, 'Inkbrush maintains enemy-ink-immune roll while closing from 8.5m');
  }
  assert.ok(Math.max(...xs) - Math.min(...xs) > 0.3, 'Inkbrush combat approach weaves laterally in a human zigzag');

  // 2. Low HP disengage outside killDist: retreats diagonally away from enemy (move.z < 0)
  actor.hp = 30;
  actor.weaponRunner.rolling = false;
  actor.groundTeam = 1;
  applyBrushCombat(brain, G, actor, 1 / 60, move, {
    dist: 6.5, dx: 0, dz: 6.5, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.7, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(move.z < -0.3, 'low-HP Inkbrush retreats away from enemy');
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, true);

  // 3. Hidden enemy (enemyVisible=false): never fires blindly (no wallhack)
  actor.hp = 100;
  actor._prevIntent.fire = false;
  applyBrushCombat(brain, G, actor, 1 / 60, move, {
    dist: 4.0, dx: 0, dz: 4.0, dy: 0, enemyVisible: false, aimed: true, off: 0, inkFrac: 0.9, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'must never fire at hidden target (no wallhack)');
});

test('applyBrushCombat preserves Octobrush wide strafe-dueling and strict fresh-edge tap cadence', () => {
  const G = { time: 40 };
  const move = makeMove(0, 1);
  const actor = makeActor({ weapon: makeWeapon('normal'), groundTeam: 1 });
  const brain = { react: 0, strafeS: 0.85, t: 1.0, ph1: 0.25 };

  // Inside 3-shot range (5.0m): fires on fresh edge and strafes laterally
  applyBrushCombat(brain, G, actor, 1 / 60, move, {
    dist: 5.0, dx: 0, dz: 5.0, dy: 0, enemyVisible: true, aimed: false, off: 0.35, inkFrac: 0.75, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'Octobrush swings within wide horizontal tolerance at 5.0m');
  assert.equal(actor.intent.squid, false);
  assert.ok(Math.abs(move.x) > 0.4, 'Octobrush strafes laterally during close combat');

  // Next tick with _prevIntent.fire=true: releases trigger to generate next fresh edge
  actor._prevIntent.fire = true;
  applyBrushCombat(brain, G, actor, 1 / 60, move, {
    dist: 5.0, dx: 0, dz: 5.0, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.72, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'Octobrush releases trigger on held frame to enforce fresh edge');
});

test('applyBrushTurfPaint and applyBrushCombat respect superJumpState, specialActive, it.special, it.sub, and climbing', () => {
  const G = { match: { mode: 'turf', time: 90 }, time: 20 };
  const move = makeMove(0, 1);
  const combatCtx = {
    dist: 5.0, dx: 0, dz: 5.0, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.85, wantYaw: 0.1, wantPitch: 0,
  };

  // 1. superJumpState: suppresses fire/squid and resets timers
  const sjActor = makeActor({ superJumpState: { phase: 'flight' }, intent: { fire: true, squid: true, jump: false, sub: false, special: false } });
  const sjBrain = { _turfPaintLatch: true, t: 1 };
  applyBrushTurfPaint(sjBrain, G, sjActor, 1 / 60, move, true, 0, 0.8, { wantPaintNow: true });
  assert.equal(sjActor.intent.fire, false);
  assert.equal(sjActor.intent.squid, false);

  // 2. specialActive: preserves special intent without clobbering
  const spActor = makeActor({ specialActive: { id: 'stamp' }, intent: { fire: true, squid: false, jump: false, sub: false, special: false } });
  assert.equal(applyBrushCombat({ react: 0, t: 1 }, G, spActor, 1 / 60, move, combatCtx), null);
  assert.equal(spActor.intent.fire, true, 'specialActive intent must not be overwritten');

  // 3. it.sub & it.special: suppresses main fire/squid so sub/special executes cleanly
  const subActor = makeActor({ intent: { fire: false, squid: false, jump: false, sub: true, special: false } });
  assert.equal(applyBrushCombat({ react: 0, t: 1 }, G, subActor, 1 / 60, move, combatCtx), null);
  assert.equal(subActor.intent.fire, false);
  assert.equal(subActor.intent.squid, false);
  assert.equal(subActor.intent.sub, true);

  const trigSpActor = makeActor({ intent: { fire: false, squid: false, jump: false, sub: false, special: true } });
  assert.equal(applyBrushTurfPaint({ _turfPaintLatch: true, t: 1 }, G, trigSpActor, 1 / 60, move, true, 0, 0.8, { wantPaintNow: true }), null);
  assert.equal(trigSpActor.intent.fire, false);
  assert.equal(trigSpActor.intent.special, true);

  // 4. climbing: never fires or cancels squid while climbing wall
  const climbActor = makeActor({ climbing: true, intent: { fire: false, squid: true, jump: false, sub: false, special: false } });
  assert.equal(applyBrushTurfPaint({ _turfPaintLatch: true, t: 1 }, G, climbActor, 1 / 60, move, true, 0, 0.8, { wantPaintNow: true }), null);
  assert.equal(climbActor.intent.fire, false);
  assert.equal(climbActor.intent.squid, true);
  assert.equal(applyBrushCombat({ react: 0, t: 1 }, G, climbActor, 1 / 60, move, combatCtx), null);
  assert.equal(climbActor.intent.fire, false);
  assert.equal(climbActor.intent.squid, true);
});

test('brush per-bot state resets cleanly on death (!actor.alive) and across netLife respawns', () => {
  const G = { match: { mode: 'turf', time: 90 }, time: 20 };
  const move = makeMove(0, 1);
  const actor = makeActor({ weapon: makeWeapon('heavy'), alive: true, netLife: 1, groundTeam: 1 });
  const brain = { _turfPaintLatch: true, react: 0, t: 2.0, ph1: 0.2 };

  // Enter paintRecovering in life 1
  applyBrushTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.20, { wantPaintNow: true });
  assert.equal(brain._brushAI.paintRecovering, true);
  brain._brushAI.swimGapT = 0.25;
  brain._brushAI.combatChaining = true;

  // Respawn with netLife = 2 (without brain.reset())
  actor.netLife = 2;
  applyBrushTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.50, { wantPaintNow: true });
  assert.equal(brain._brushAI.paintRecovering, false, 'stale paintRecovering must reset on respawn');
  assert.equal(brain._brushAI.swimGapT, 0, 'stale swimGapT must reset on respawn');
  assert.equal(brain._brushAI.combatChaining, false, 'stale combatChaining must reset on respawn');
  assert.equal(actor.intent.fire, true, 'respawned brush swings cleanly without stale recovery lock');

  // Dead actor (!actor.alive) clears fire/squid
  actor.alive = false;
  actor.intent.fire = true;
  applyBrushCombat(brain, G, actor, 1 / 60, move, {
    dist: 5.0, dx: 0, dz: 5.0, enemyVisible: true, aimed: true, off: 0, inkFrac: 1,
  });
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, false);
});

test('applyBrushTurfPaint and applyBrushCombat handle string actor.id and NaN/undefined inputs safely', () => {
  const G = { match: { mode: 'turf', time: NaN }, time: 10 };
  const move = makeMove(0, 1);
  const actor = makeActor({
    id: 'bot-alpha-3',
    hp: NaN,
    weapon: Object.freeze({ id: 's3-brush-mini', sourceMainActor: 'WeaponBrushMini', range: Infinity }),
    weaponRunner: { rolling: true, cooldown: NaN, catalogState: null },
    groundTeam: 2,
  });
  const brain = { _turfPaintLatch: true, react: NaN, strafeS: NaN, aimYaw: NaN, aimPitch: NaN, t: NaN };

  assert.equal(applyBrushTurfPaint(null, G, actor, NaN, move, true, NaN, NaN), null);
  assert.equal(applyBrushCombat(null, G, actor, NaN, move, {}), null);

  // Rolling with string actor.id and NaN baseYaw must keep move finite
  applyBrushTurfPaint(brain, G, actor, NaN, move, true, NaN, 0.7, { wantPaintNow: true, cache: { flankBias: NaN } });
  assert.ok(Number.isFinite(move.x) && Number.isFinite(move.z), 'move must stay finite with string id and NaN baseYaw');

  // Combat with string actor.id and NaN ctx values must keep move and aimOut finite
  actor.weaponRunner.rolling = false;
  const aim = applyBrushCombat(brain, G, actor, NaN, move, {
    dist: NaN, dx: NaN, dz: NaN, dy: 1.5, enemyVisible: true, aimed: true, off: NaN, inkFrac: NaN, wantYaw: NaN, wantPitch: NaN,
  });
  assert.ok(Number.isFinite(move.x) && Number.isFinite(move.z), 'combat move must stay finite under string id and NaN ctx');
  if (aim) {
    assert.ok(Number.isFinite(aim.wantYaw) && Number.isFinite(aim.wantPitch), 'aimOut must stay finite');
  }
});

test('applyBrushTurfPaint emerges cleanly from squid form before firing rising edge', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);
  const actor = makeActor({ weapon: makeWeapon('normal'), form: 'squid', groundTeam: 1 });
  const brain = { _turfPaintLatch: true, t: 1.0, ph1: 0.2 };

  // Frame 1: submerged -> pops up without wasting rising edge or incrementing paintSwings
  applyBrushTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.85, { wantPaintNow: true });
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, false);
  assert.equal(brain._brushAI.paintSwings, 0);

  // Frame 2: emerged -> fires fresh rising edge cleanly
  actor.form = 'human';
  applyBrushTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.85, { wantPaintNow: true });
  assert.equal(actor.intent.fire, true);
  assert.equal(brain._brushAI.paintSwings, 1);
});

test('Phase 4C: continuous shape-driven aimOut, painted-turf roll guard, and ctx.strafeHandled contract', () => {
  const G = { match: { mode: 'turf', time: 80 } };

  // 1. Continuous aimOut during pending & cooldown follows [shapeLeftYaw, shapeRightYaw] without null drop
  const normalActor = makeActor({
    weapon: makeWeapon('normal'),
    weaponRunner: { rolling: false, cooldown: 0.12, catalogState: { pending: true } },
    groundTeam: 1,
  });
  const brain = { _turfPaintLatch: true, t: 1.0, ph1: 0.1 };
  const ctx = {
    wantPaintNow: true,
    shapeActive: true,
    shapeActiveCount: 3,
    shapeLeftYaw: 0.10,
    shapeRightYaw: 0.55,
    shapeCenterYaw: 0.32,
    strafeHandled: false,
  };
  const aimPending = applyBrushTurfPaint(brain, G, normalActor, 1 / 60, makeMove(0, 1), true, 0, 0.8, ctx);
  assert.ok(aimPending && Number.isFinite(aimPending.wantYaw), 'returns continuous aimOut during pending windup');
  assert.equal(ctx.strafeHandled, true, 'marks ctx.strafeHandled during active brush painting');

  // 2. Inkbrush must NOT trigger brush-roll over a tiny dry seam inside painted turf (effOwn >= 0.30)
  const miniActor = makeActor({
    weapon: makeWeapon('mini'),
    weaponRunner: { rolling: false, cooldown: 0, catalogState: null },
    groundTeam: 0,
  });
  const miniBrain = {
    _turfPaintLatch: false,
    t: 2.0,
    ph1: 0.2,
    _pathRemaining: () => 16.0,
    _turfMultiCache: { multiActive: true, effOwn: 0.85, sampledMidOwn: 0.90, effEnemy: 0 },
  };
  applyBrushTurfPaint(miniBrain, G, miniActor, 1 / 60, makeMove(0, 1), true, 0, 0.85, { wantPaintNow: false });
  assert.equal(miniActor.intent.fire, false, 'does not trigger high-overlap brush roll when ahead turf is already painted');

  // 3. Octobrush seals flat turf roll transition (never wastes transition frames)
  const octoActor = makeActor({
    weapon: makeWeapon('normal'),
    weaponRunner: { rolling: false, cooldown: 0, catalogState: null },
    groundTeam: 0,
  });
  const octoBrain = {
    _turfPaintLatch: false,
    t: 2.0,
    ph1: 0.2,
    _pathRemaining: () => 16.0,
    _turfMultiCache: { multiActive: true, effOwn: 0.10, sampledMidOwn: 0.10, effEnemy: 0 },
  };
  applyBrushTurfPaint(octoBrain, G, octoActor, 1 / 60, makeMove(0, 1), true, 0, 0.85, { wantPaintNow: false });
  assert.equal(octoActor.intent.fire, false, 'Octobrush stays off flat turf brush-roll transitions');
});

test('Inkbrush retreat mobility uses legal input without changing engagement decisions', () => {
  const brain = { mode: 'retreat' };
  const actor = makeActor({ weapon: makeWeapon('mini'), groundTeam: 2, form: 'squid' });
  actor.intent.squid = true;
  assert.equal(applyInkbrushRetreatRoll(brain, actor, 0.7, true), true);
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, false);
  actor.form = 'kid';
  assert.equal(applyInkbrushRetreatRoll(brain, actor, 0.7, true), true);
  assert.equal(actor.intent.fire, true);
  actor._prevIntent.fire = true;
  actor.weaponRunner.catalogState = { pending: true };
  assert.equal(applyInkbrushRetreatRoll(brain, actor, 0.7, true), true);
  assert.equal(actor.intent.fire, true);
  actor.weaponRunner.catalogState.pending = false;
  actor.weaponRunner.rolling = true;
  assert.equal(applyInkbrushRetreatRoll(brain, actor, 0.7, true), true);
  assert.equal(actor.intent.fire, true);
  for (const [mode, groundTeam, ink, move] of [
    ['fight', 2, 0.7, true], ['retreat', 1, 0.7, true],
    ['retreat', 2, 0.1, true], ['retreat', 2, 0.7, false],
  ]) {
    brain.mode = mode; actor.groundTeam = groundTeam;
    actor.intent.fire = false; actor.intent.squid = true;
    assert.equal(applyInkbrushRetreatRoll(brain, actor, ink, move), false);
    assert.equal(actor.intent.fire, false);
    assert.equal(actor.intent.squid, true);
  }
  brain.mode = 'retreat'; actor.groundTeam = 2; actor.weapon = makeWeapon('normal');
  assert.equal(applyInkbrushRetreatRoll(brain, actor, 0.7, true), false);
});

test('W3-1: resolveBrushCombatRange returns per-archetype effective reach above 6m roller cap', () => {
  assert.ok(resolveBrushCombatRange(makeWeapon('mini')) >= 7.0);
  assert.ok(resolveBrushCombatRange(makeWeapon('normal')) >= 8.6);
  assert.ok(resolveBrushCombatRange(makeWeapon('heavy')) >= 11.4);
  assert.equal(BRUSH_ARCHETYPES.mini.paintCadenceJitter, 0);
  assert.equal(BRUSH_ARCHETYPES.mini.sectorDoneOwn, 0.52);
  assert.equal(BRUSH_ARCHETYPES.mini.inkRecoverTarget, 0.68);
  assert.equal(BRUSH_ARCHETYPES.mini.preferredDist, 2.4);
  assert.equal(BRUSH_ARCHETYPES.mini.zigzagAmp, 1.08);
  assert.equal(BRUSH_ARCHETYPES.mini.zigzagFreq, 1.85);
  assert.equal(BRUSH_ARCHETYPES.heavy.inkRecoverTarget, 0.76);
});

test('W3-2: Octobrush and Painbrush hold kid form (_brushHoldKid) and pre-buffer inside 6.9m-11.4m combat', () => {
  const G = { time: 20 };
  const octo = makeActor({ weapon: makeWeapon('normal'), groundTeam: 1 });
  octo.weaponRunner.cooldown = 0.06;
  const octoBrain = { react: 0, strafeS: 0.5, t: 1.0, ph1: 0.2 };
  applyBrushCombat(octoBrain, G, octo, 1 / 60, makeMove(0, 1), {
    dist: 7.8, dx: 0, dz: 7.8, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(octoBrain._brushHoldKid, true, 'Octobrush holds kid form at 7.8m during cooldown');
  assert.equal(octo.intent.fire, true, 'Octobrush pre-buffers swing at cooldown <= 0.07s');
  assert.equal(octo.intent.squid, false);

  const heavy = makeActor({ weapon: makeWeapon('heavy'), groundTeam: 1 });
  heavy.weaponRunner.cooldown = 0.07;
  const heavyBrain = { react: 0, strafeS: 0.5, t: 1.0, ph1: 0.2 };
  applyBrushCombat(heavyBrain, G, heavy, 1 / 60, makeMove(0, 1), {
    dist: 10.2, dx: 0, dz: 10.2, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(heavyBrain._brushHoldKid, true, 'Painbrush holds kid form at 10.2m during cooldown');
  assert.equal(heavy.intent.fire, true, 'Painbrush pre-buffers swing at cooldown <= 0.08s');
});

test('W3-3: Inkbrush retreat roll, emerge, and roll/pending combat set _s3BotFormIntentBypass and dodgeCd', () => {
  const brain = { mode: 'retreat', dodgeCd: 0 };
  const actor = makeActor({ weapon: makeWeapon('mini'), groundTeam: 2, form: 'squid' });
  actor.intent.squid = true;
  assert.equal(applyInkbrushRetreatRoll(brain, actor, 0.7, true), true);
  assert.equal(actor._s3BotFormIntentBypass, true, 'retreat roll sets form stability bypass');
  assert.ok(brain.dodgeCd >= 0.25, 'retreat roll suppresses damage jump');

  const heavy = makeActor({ weapon: makeWeapon('heavy'), groundTeam: 1 });
  heavy.weaponRunner.catalogState = { pending: true };
  const hBrain = { react: 0, dodgeCd: 0, t: 1.0 };
  applyBrushCombat(hBrain, { time: 10 }, heavy, 1 / 60, makeMove(0, 1), {
    dist: 8.0, dx: 0, dz: 8.0, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(hBrain.dodgeCd >= 0.25, 'Painbrush pending 23F windup suppresses damage jump');
  assert.equal(hBrain._brushHoldKid, true);
});

test('W3-4: shouldBrushAllowCommonRetreat blocks defenseless retreat in killDist and prevents wallhack on hidden target', () => {
  const actor = makeActor({ weapon: makeWeapon('normal'), pos: { x: 0, y: 0, z: 0 } });
  const brain = {
    seeTimer: 1.2,
    target: { pos: { x: 0, y: 0, z: 4.2 } },
  };
  assert.equal(shouldBrushAllowCommonRetreat(brain, actor, 0.28, 0.50), false, 'stay and finish kill inside killDist');
  brain.target.pos.z = 9.5;
  assert.equal(shouldBrushAllowCommonRetreat(brain, actor, 0.28, 0.50), true, 'allow retreat outside killDist');
  brain.target.pos.z = 4.2;
  assert.equal(shouldBrushAllowCommonRetreat(brain, actor, 0.10, 0.50), true, 'allow retreat at critical HP < 16%');

  const hiddenBrain = {
    seeTimer: 0,
    target: {
      get pos() { throw new Error('wallhack: accessed hidden target.pos'); },
      get vel() { throw new Error('wallhack: accessed hidden target.vel'); },
    },
  };
  assert.equal(shouldBrushAllowCommonRetreat(hiddenBrain, actor, 0.25, 0.50), true);
  assert.doesNotThrow(() => applyBrushCombat(hiddenBrain, { time: 10 }, actor, 1 / 60, makeMove(0, 1), {
    dist: 5.0, dx: 0, dz: 5.0, dy: 0, enemyVisible: false, aimed: false, off: 0.5, inkFrac: 0.8, wantYaw: 0, wantPitch: 0,
  }));
});

test('W3-5: Inkbrush exits narrow roll on unpainted turf, uses zero jitter, and initiates spontaneous combat flank/escape rolls on enemy ink', () => {
  const G = { match: { mode: 'turf', time: 90 }, time: 30 };
  const mini = makeActor({
    weapon: makeWeapon('mini'),
    weaponRunner: { rolling: true, cooldown: 0, catalogState: null },
    groundTeam: 0,
  });
  const miniBrain = { _turfPaintLatch: true, t: 2.0, ph1: 0.2 };
  applyBrushTurfPaint(miniBrain, G, mini, 1 / 60, makeMove(0, 1), true, 0, 0.7, { wantPaintNow: true });
  assert.equal(mini.intent.fire, false, 'Inkbrush exits narrow roll on unpainted turf when wantPaintNow=true');

  // Spontaneous enemy-ink flank roll initiation from non-rolling state
  const flankMini = makeActor({ weapon: makeWeapon('mini'), groundTeam: 2, hp: 100 });
  const flankMove = makeMove(0, 1);
  const flankBrain = { react: 0, strafeS: 0.8, t: 1.0, ph1: 0.5 };
  applyBrushCombat(flankBrain, G, flankMini, 1 / 60, flankMove, {
    dist: 8.0, dx: 0, dz: 8.0, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(flankMini.intent.fire, true, 'Inkbrush initiates flank roll on enemy ink outside killDist');
  assert.ok(Math.abs(flankMove.x) > 0.5, 'flank roll approaches at an oblique flank angle');

  // Spontaneous enemy-ink escape roll when low HP while swinging (rolling=false)
  const escMini = makeActor({ weapon: makeWeapon('mini'), groundTeam: 2, hp: 25 });
  const escMove = makeMove(0, 1);
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.5 }, G, escMini, 1 / 60, escMove, {
    dist: 6.0, dx: 0, dz: 6.0, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(escMini.intent.fire, true, 'low-HP Inkbrush initiates roll escape on enemy ink even from non-rolling state');
  assert.ok(escMove.z < -0.3, 'escape roll moves away from enemy');
});

test('W3-6: Painbrush deep recovery cycle (26% -> 76%), smooth wide sweep, and highGroundDrop pitch clamp', () => {
  const G = { match: { mode: 'turf', time: 90 } };
  const move = makeMove(0, 1);
  const heavy = makeActor({ weapon: makeWeapon('heavy'), groundTeam: 1 });
  const brain = { _turfPaintLatch: true, t: 1.0, ph1: 0.1 };

  // Enter recovery below 26%
  applyBrushTurfPaint(brain, G, heavy, 1 / 60, move, true, 0, 0.24, { wantPaintNow: true });
  assert.equal(brain._brushAI.paintRecovering, true);
  assert.equal(heavy.intent.squid, true);

  // Stay recovering at 70% (< 76% target)
  applyBrushTurfPaint(brain, G, heavy, 1 / 60, move, true, 0, 0.70, { wantPaintNow: true });
  assert.equal(brain._brushAI.paintRecovering, true);
  assert.equal(heavy.intent.fire, false);

  // Exit recovery at 78% (>= 76%)
  applyBrushTurfPaint(brain, G, heavy, 1 / 60, move, true, 0, 0.78, { wantPaintNow: true });
  assert.equal(brain._brushAI.paintRecovering, false);
  assert.equal(heavy.intent.fire, true);

  // Smooth wide sweep across consecutive swings & highGroundDrop clamp
  const yaws = [];
  for (let i = 0; i < 12; i++) {
    heavy._prevIntent.fire = false;
    heavy.weaponRunner.cooldown = 0;
    const out = applyBrushTurfPaint(brain, G, heavy, 0.20, move, true, 0, 0.90, {
      wantPaintNow: true,
      highGroundDrop: i === 11,
      currentWantPitch: -0.18,
    });
    if (out) {
      yaws.push(out.wantYaw);
      if (i === 11) assert.ok(out.wantPitch <= -0.18, 'highGroundDrop clamps Painbrush upward pitch downward');
    }
  }
  assert.ok(Math.max(...yaws) - Math.min(...yaws) > 0.30, 'Painbrush smooth wide sweep covers wide lanes');
});

test('W3-7: All 3 brushes prioritize rapid tap-swings over rolling in paint mode while preserving Inkbrush enemy-ink roll contract', () => {
  const G = { match: { mode: 'turf', time: 90 } };
  const move = makeMove(0, 1);

  // Octobrush & Painbrush immediately exit rolling even on enemy/unpainted ink to resume 11F/14F tap-swings
  for (const kind of ['normal', 'heavy']) {
    const actor = makeActor({
      weapon: makeWeapon(kind),
      weaponRunner: { rolling: true, cooldown: 0, catalogState: null },
      groundTeam: 2,
    });
    applyBrushTurfPaint({ _turfPaintLatch: true, t: 2.0, ph1: 0.2 }, G, actor, 1 / 60, move, true, 0, 0.8, { wantPaintNow: true });
    assert.equal(actor.intent.fire, false, `${kind} lifts brush immediately from roll to resume tap-swings`);
  }

  // Inkbrush with wantPaintNow=true on enemy ink while not rolling uses tap-swing instead of starting a roll
  const mini = makeActor({ weapon: makeWeapon('mini'), groundTeam: 2 });
  const miniBrain = { _turfPaintLatch: true, t: 2.0, ph1: 0.2, _pathRemaining: () => 12.0 };
  applyBrushTurfPaint(miniBrain, G, mini, 1 / 60, move, true, 0, 0.8, { wantPaintNow: true });
  assert.equal(mini.intent.fire, true, 'Inkbrush fires tap-swing when wantPaintNow=true');
  assert.equal(miniBrain._brushAI.wantRollTransition, false, 'Inkbrush does not enter roll transition when wantPaintNow=true');
});

test('W2-1: applyBrushTurfPaint breaks squid-emerge deadlock on Frame 2+ while preserving Frame 1 clean emerge', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);
  const actor = makeActor({ weapon: makeWeapon('mini'), form: 'squid', groundTeam: 1 });
  const brain = { _turfPaintLatch: true, t: 2.0, ph1: 0.2, _pathRemaining: () => 12.0 };

  // Frame 1: submerged -> clean emerge without wasting rising edge
  applyBrushTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.85, { wantPaintNow: true });
  assert.equal(actor.intent.fire, false, 'Frame 1 must not fire while emerging');
  assert.equal(actor.intent.squid, false);
  assert.equal(brain._brushAI.emergeStuckFrames, 1);

  // Frame 2: still submerged (outer transit rule overwrote squid=true) -> action-emerge fire pulse
  const aim = applyBrushTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.85, { wantPaintNow: true });
  assert.equal(actor.intent.fire, true, 'Frame 2+ pulses fire to break squid-emerge deadlock');
  assert.equal(actor.intent.squid, false);
  assert.equal(brain._brushAI.emergeStuckFrames, 0);
  assert.ok(aim && Number.isFinite(aim.wantYaw), 'returns reused aimOut on deadlock-break frame');
});

test('W2-2: sectorDoneOwn guard refuses premature squid-dive on half-painted sectors and skips only when well-painted', () => {
  const G = { match: { mode: 'turf', time: 90 } };
  const move = makeMove(0, 1);

  // Half-painted sector (effOwn=0.58): Inkbrush must keep swinging instead of diving to squid
  const mini = makeActor({ weapon: makeWeapon('mini'), form: 'kid', groundTeam: 1 });
  const miniBrain = {
    _turfPaintLatch: true, t: 3.0, ph1: 0.1, _pathRemaining: () => 12.0,
    _turfMultiCache: { multiActive: true, effOwn: 0.58, nearOwn: 0.55, sampledMidOwn: 0.56, nearUnpainted: true, effEnemy: 0 },
  };
  applyBrushTurfPaint(miniBrain, G, mini, 1 / 60, move, true, 0, 0.80, { wantPaintNow: true, shapeActiveCount: 3 });
  assert.equal(mini.intent.fire, true, 'must keep swinging on 58% painted sector');
  assert.equal(mini.intent.squid, false);

  // Genuinely painted sector (effOwn=0.74, nearOwn=0.72, sampledMidOwn=0.72, shapeActiveCount<=1): skips cleanly to squid
  mini._prevIntent.fire = false;
  miniBrain._turfMultiCache = { multiActive: true, effOwn: 0.74, nearOwn: 0.72, sampledMidOwn: 0.72, nearUnpainted: false, effEnemy: 0 };
  applyBrushTurfPaint(miniBrain, G, mini, 1 / 60, move, true, 0, 0.80, { wantPaintNow: true, shapeActiveCount: 1 });
  assert.equal(mini.intent.fire, false, 'skips painting on >=70% well-painted sector');
  assert.equal(mini.intent.squid, true, 'dives to squid for transit past well-painted sector');
});

test('W2-3: paintRecovering paints a foot-puddle on dry ground, slows drift on own ink, and releases below minPaintInk', () => {
  const G = { match: { mode: 'turf', time: 90 } };
  const move = makeMove(0, 1);
  const heavy = makeActor({ weapon: makeWeapon('heavy'), form: 'kid', groundTeam: 1 });
  const brain = { _turfPaintLatch: true, t: 4.0, ph1: 0.1 };

  // Enter recovery on own ink -> slows move to stay submerged on own ink patch
  applyBrushTurfPaint(brain, G, heavy, 1 / 60, move, true, 0, 0.24, { wantPaintNow: true });
  assert.equal(brain._brushAI.paintRecovering, true);
  assert.equal(heavy.intent.squid, true);
  assert.ok(Math.hypot(move.x, move.z) <= 0.25, 'slows drift to stay submerged on own ink');

  // Stepped onto dry ground while recovering with >= minPaintInk (0.22 >= 0.16) -> 1 downward puddle swing
  heavy.groundTeam = 0;
  const puddleAim = applyBrushTurfPaint(brain, G, heavy, 1 / 60, makeMove(0, 1), true, 0, 0.22, { wantPaintNow: true });
  assert.equal(heavy.intent.fire, true, 'fires 1 foot-puddle swing on dry ground during recovery');
  assert.equal(heavy.intent.squid, false);
  assert.ok(puddleAim && puddleAim.wantPitch <= -0.30, 'aims downward for foot puddle');

  // Below minPaintInk (0.10 < 0.16) on dry ground -> releases paintRecovering to bots.js refill
  heavy._prevIntent.fire = false;
  applyBrushTurfPaint(brain, G, heavy, 1 / 60, makeMove(0, 1), true, 0, 0.10, { wantPaintNow: true });
  assert.equal(brain._brushAI.paintRecovering, false, 'releases recovery below minPaintInk on dry ground');
  assert.equal(heavy.intent.fire, false);
});

test('W2-4: Inkbrush dry long-distance roll transit, outranged survival disengage, and combat emerge deadlock break', () => {
  const G = { match: { mode: 'turf', time: 90 }, time: 30 };

  // 1. Inkbrush initiates roll on long dry unpainted transit (!onOwnInk, !wantPaintNow, pathRem > 10.5, aheadOwn < 0.30)
  const mini = makeActor({ weapon: makeWeapon('mini'), form: 'kid', groundTeam: 0 });
  const miniBrain = {
    _turfPaintLatch: false, t: 2.0, ph1: 0.2, _pathRemaining: () => 14.0,
    _turfMultiCache: { multiActive: true, effOwn: 0.10, sampledMidOwn: 0.10, effEnemy: 0 },
  };
  applyBrushTurfPaint(miniBrain, G, mini, 1 / 60, makeMove(0, 1), true, 0, 0.65, { wantPaintNow: false });
  assert.equal(mini.intent.fire, true, 'Inkbrush starts roll on long dry unpainted transit');
  assert.equal(miniBrain._brushAI.wantRollTransition, true);

  // 2. Outranged Inkbrush (dist=9.5m > maxReach 7.0+0.5) at 48% HP disengages instead of feeding
  const outMini = makeActor({ weapon: makeWeapon('mini'), form: 'kid', groundTeam: 1, hp: 48 });
  const outMove = makeMove(0, 1);
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, outMini, 1 / 60, outMove, {
    dist: 9.5, dx: 0, dz: 9.5, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(outMove.z < -0.3, 'outranged Inkbrush at 48% HP retreats instead of feeding');
  assert.equal(outMini.intent.fire, false);
  assert.equal(outMini.intent.squid, true);

  // 3. Combat squid-emerge deadlock breaker (Octobrush at 7.8m > 6.9m)
  const octo = makeActor({ weapon: makeWeapon('normal'), form: 'squid', groundTeam: 1, hp: 100 });
  const octoBrain = { react: 0, strafeS: 0.5, t: 1.0, ph1: 0.2 };
  const cCtx = { dist: 7.8, dx: 0, dz: 7.8, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8, wantYaw: 0, wantPitch: 0 };
  applyBrushCombat(octoBrain, G, octo, 1 / 60, makeMove(0, 1), cCtx);
  assert.equal(octo.intent.fire, false, 'combat Frame 1 emerges cleanly');
  assert.equal(octoBrain._brushAI.combatEmergeFrames, 1);
  applyBrushCombat(octoBrain, G, octo, 1 / 60, makeMove(0, 1), cCtx);
  assert.equal(octo.intent.fire, true, 'combat Frame 2+ pulses fire to break squid-emerge deadlock');
  assert.equal(octoBrain._brushAI.combatEmergeFrames, 0);
});

test('W2-5: Octobrush keeps 22%->64% recovery & swim mobility, paints dry foot-puddle, and enforces unified 0.68/0.70 sectorDone gate', () => {
  const G = { match: { mode: 'turf', time: 90 }, time: 30 };
  assert.equal(BRUSH_ARCHETYPES.normal.inkRecoverTrigger, 0.22);
  assert.equal(BRUSH_ARCHETYPES.normal.inkRecoverTarget, 0.64);
  assert.equal(BRUSH_ARCHETYPES.normal.sectorDoneOwn, 0.68);

  // 1. Octobrush preserves full squid swim move speed during paintRecovering on own ink (no mid-map sitting duck)
  const move = makeMove(0, 1);
  const octo = makeActor({ weapon: makeWeapon('normal'), form: 'kid', groundTeam: 1 });
  const brain = { _turfPaintLatch: true, t: 3.0, ph1: 0.2 };
  applyBrushTurfPaint(brain, G, octo, 1 / 60, move, true, 0, 0.16, { wantPaintNow: true });
  assert.equal(brain._brushAI.paintRecovering, true);
  assert.equal(octo.intent.squid, true);
  assert.ok(Math.hypot(move.x, move.z) > 0.9, 'Octobrush retains full swim mobility while recovering on own ink');

  // 1b. Stepped onto dry ground while recovering with >= minPaintInk (0.16 >= 0.12) -> 1 downward foot-puddle swing
  octo.groundTeam = 0;
  octo._prevIntent.fire = false;
  const puddleAim = applyBrushTurfPaint(brain, G, octo, 1 / 60, makeMove(0, 1), true, 0, 0.16, { wantPaintNow: true });
  assert.equal(brain._brushAI.paintRecovering, true, 'Octobrush stays in paintRecovering on dry ground above minPaintInk');
  assert.equal(octo.intent.fire, true, 'Octobrush paints 1 downward foot-puddle swing on dry ground during recovery');
  assert.equal(octo.intent.squid, false);
  assert.ok(puddleAim && puddleAim.wantPitch <= -0.30, 'Octobrush aims downward for dry recovery puddle');

  // 2. Octobrush refuses premature squid-dive on half-painted sector (0.62) and skips only when well-painted (>=0.70/0.68)
  const octo2 = makeActor({ weapon: makeWeapon('normal'), form: 'kid', groundTeam: 1 });
  const brain2 = {
    _turfPaintLatch: true, t: 3.0, ph1: 0.2, _pathRemaining: () => 12.0,
    _turfMultiCache: { multiActive: true, effOwn: 0.62, nearOwn: 0.60, sampledMidOwn: 0.60, nearUnpainted: true, effEnemy: 0 },
  };
  const halfCtx = { wantPaintNow: true, shapeActiveCount: 2, holdKid: false };
  applyBrushTurfPaint(brain2, G, octo2, 1 / 60, makeMove(0, 1), true, 0, 0.80, halfCtx);
  assert.equal(octo2.intent.fire, true, 'Octobrush keeps swinging on half-painted 0.62 sector');
  assert.equal(octo2.intent.squid, false);
  assert.equal(halfCtx.holdKid, true);

  octo2._prevIntent.fire = false;
  brain2._turfMultiCache = { multiActive: true, effOwn: 0.72, nearOwn: 0.70, sampledMidOwn: 0.70, nearUnpainted: false, effEnemy: 0 };
  const doneCtx = { wantPaintNow: true, shapeActiveCount: 1, holdKid: false };
  applyBrushTurfPaint(brain2, G, octo2, 1 / 60, makeMove(0, 1), true, 0, 0.80, doneCtx);
  assert.equal(octo2.intent.fire, false);
  assert.equal(octo2.intent.squid, true, 'Octobrush transitions to squid transit when sector is genuinely painted');
  assert.equal(doneCtx.holdKid, false, 'sectorDone transit must not set ctx.holdKid');

  // 3. Octobrush at 9.2m with 44% HP keeps closing in instead of turning its back to retreat
  const octo3 = makeActor({ weapon: makeWeapon('normal'), form: 'kid', groundTeam: 1, hp: 44 });
  const cMove = makeMove(0, 1);
  applyBrushCombat({ react: 0, strafeS: 0.5, t: 1.0, ph1: 0.2 }, G, octo3, 1 / 60, cMove, {
    dist: 9.2, dx: 0, dz: 9.2, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(cMove.z > 0.3, 'Octobrush at 44% HP closes in rather than turning back to retreat');
});

test('P3-1: D1 multi-frame squid->kid emergeDelay transition sets ctx.holdKid, suppresses wasted pulse while kidT<0.07, and fires real swing without squid oscillation', () => {
  const G = { match: { mode: 'turf', time: 90 }, time: 30 };
  const dt = 1 / 60;

  for (const kind of ['mini', 'normal', 'heavy']) {
    const actor = makeActor({ weapon: makeWeapon(kind), form: 'squid', groundTeam: 1, kidT: 0 });
    const brain = { _turfPaintLatch: true, t: 3.0, ph1: 0.2, _pathRemaining: () => 14.0 };
    const move = makeMove(0, 1);

    let formSwitches = 0;
    let realSwings = 0;
    let wastedPulses = 0;

    for (let frame = 0; frame < 10; frame++) {
      brain.t += dt;
      const ctx = { wantPaintNow: true, holdKid: false };
      actor.intent.fire = false;
      actor.intent.squid = false;
      applyBrushTurfPaint(brain, G, actor, dt, move, true, 0, 0.85, ctx);

      // Simulate bot-turf-paint-adapter.mjs:68 outer squid transit overwrite
      const turfHoldKid = Boolean(ctx.holdKid === true && !actor.intent.squid);
      if (!actor.intent.fire && !turfHoldKid && brain._pathRemaining() > 5.0 && actor.groundTeam === 1) {
        actor.intent.squid = true;
      }

      // Simulate actor.js form transition + kidT + emergeDelay (0.07s)
      const firePressed = actor.intent.fire && !actor._prevIntent.fire;
      actor._prevIntent.fire = actor.intent.fire;
      actor._prevIntent.squid = actor.intent.squid;

      const wantSquid = actor.intent.squid && !actor.intent.fire;
      if (wantSquid !== (actor.form === 'squid')) {
        actor.form = wantSquid ? 'squid' : 'kid';
        formSwitches++;
        if (!wantSquid) actor.kidT = 0;
      } else if (actor.form === 'kid') {
        actor.kidT += dt;
      }

      if (firePressed) {
        if (actor.form === 'kid' && actor.kidT >= 0.07 - 1e-6) {
          realSwings++;
          actor.weaponRunner.cooldown = 0.12;
        } else {
          wastedPulses++;
        }
      } else if (actor.weaponRunner.cooldown > 0) {
        actor.weaponRunner.cooldown = Math.max(0, actor.weaponRunner.cooldown - dt);
      }

      assert.equal(ctx.holdKid, true, `${kind} frame ${frame}: must set ctx.holdKid while painting/emerging`);
    }

    assert.equal(formSwitches, 1, `${kind}: exactly 1 squid->kid switch without oscillation`);
    assert.equal(wastedPulses, 0, `${kind}: zero wasted fire pulses during emergeDelay`);
    assert.ok(realSwings >= 1, `${kind}: completes real swing once kidT >= 0.07`);
  }

  // Verify ctx.holdKid is NEVER set during paintRecovering, sectorDone, or !wantPaintNow
  const recActor = makeActor({ weapon: makeWeapon('mini'), form: 'kid', groundTeam: 1 });
  const recCtx = { wantPaintNow: true, holdKid: false };
  applyBrushTurfPaint({ _turfPaintLatch: true, t: 3.0, ph1: 0.2 }, G, recActor, dt, makeMove(0, 1), true, 0, 0.12, recCtx);
  assert.equal(recCtx.holdKid, false, 'paintRecovering must not set ctx.holdKid');

  const noPaintCtx = { wantPaintNow: false, holdKid: false };
  applyBrushTurfPaint({ _turfPaintLatch: false, t: 3.0, ph1: 0.2, _pathRemaining: () => 14.0 }, G, makeActor({ weapon: makeWeapon('normal'), form: 'kid', groundTeam: 1 }), dt, makeMove(0, 1), true, 0, 0.85, noPaintCtx);
  assert.equal(noPaintCtx.holdKid, false, '!wantPaintNow must not set ctx.holdKid');

  // Painbrush real-catalog cadence (23F pending, 35F->14F cooldown, preBufferCd=0.13) chains without dropping
  assert.equal(BRUSH_ARCHETYPES.heavy.preBufferCd, 0.13);
  const pb = makeActor({ weapon: makeWeapon('heavy'), form: 'kid', groundTeam: 1, kidT: 1.0 });
  const pbBrain = { _turfPaintLatch: true, t: 4.0, ph1: 0.2, _pathRemaining: () => 8.0 };
  pb.weaponRunner.catalogState = { pending: { remaining: 23 / 60 } };
  pb.weaponRunner.cooldown = 35 / 60;
  const pendCtx = { wantPaintNow: true, holdKid: false };
  applyBrushTurfPaint(pbBrain, G, pb, dt, makeMove(0, 1), true, 0, 0.85, pendCtx);
  assert.equal(pendCtx.holdKid, true, 'Painbrush holds kid form during 23F initial pending');
  assert.equal(pb.intent.fire, false);

  pb.weaponRunner.catalogState = { pending: null };
  pb.weaponRunner.cooldown = 7 / 60; // 0.1167s <= preBufferCd 0.13s (within 0.16s swingBuffer)
  pb._prevIntent.fire = false;
  const bufCtx = { wantPaintNow: true, holdKid: false };
  applyBrushTurfPaint(pbBrain, G, pb, dt, makeMove(0, 1), true, 0, 0.85, bufCtx);
  assert.equal(pb.intent.fire, true, 'Painbrush pre-buffers 14F follow-up swing inside 0.13s window');
  assert.equal(bufCtx.holdKid, true);

  // Painbrush keeps swinging (ctx.holdKid = true) when mid/near unpainted turf remains ahead
  const pbUnpainted = makeActor({ weapon: makeWeapon('heavy'), form: 'kid', groundTeam: 1, kidT: 1.0 });
  const pbUnpaintedBrain = {
    _turfPaintLatch: true, t: 4.0, ph1: 0.2, _pathRemaining: () => 13.0,
    _turfMultiCache: { multiActive: true, effOwn: 0.58, nearOwn: 0.60, sampledMidOwn: 0.40, nearUnpainted: true, effEnemy: 0 },
  };
  const unpaintedCtx = { wantPaintNow: true, holdKid: false };
  applyBrushTurfPaint(pbUnpaintedBrain, G, pbUnpainted, dt, makeMove(0, 1), true, 0, 0.85, unpaintedCtx);
  assert.equal(unpaintedCtx.holdKid, true, 'Painbrush keeps holdKid=true when sampledMidOwn=0.40 & nearUnpainted=true');
  assert.equal(pbUnpainted.intent.squid, false, 'Painbrush does not break 14F chain into squid over unpainted mid turf');

  // Painbrush long own-ink transit swims only when nearOwn/sampledMidOwn/effOwn are painted & !nearUnpainted
  const pbTransit = makeActor({ weapon: makeWeapon('heavy'), form: 'kid', groundTeam: 1, kidT: 1.0 });
  const pbTransitBrain = {
    _turfPaintLatch: true, t: 4.0, ph1: 0.2, _pathRemaining: () => 13.0,
    _turfMultiCache: { multiActive: true, effOwn: 0.65, nearOwn: 0.60, sampledMidOwn: 0.65, nearUnpainted: false, effEnemy: 0 },
  };
  const transitCtx = { wantPaintNow: true, holdKid: false };
  applyBrushTurfPaint(pbTransitBrain, G, pbTransit, dt, makeMove(0, 1), true, 0, 0.85, transitCtx);
  assert.equal(transitCtx.holdKid, false, 'Painbrush long own-ink transit releases holdKid when ahead is painted');
  assert.equal(pbTransit.intent.squid, true, 'Painbrush swims on long own-ink transit when sampledMidOwn/effOwn >= threshold and !nearUnpainted');
});

test('P3-2: D6 combat delegates emergeDelay to actor.js fireBuffer with elevPitchBias, Painbrush fires at 12.0m & caps >12.58m, and Inkbrush rolls out on enemy ink', () => {
  const G = { match: { mode: 'turf', time: 90 }, time: 30 };
  const dt = 1 / 60;

  // 1. Combat while kidT < 0.07: delegates to native actor.js fireBuffer immediately and preserves elevPitchBias
  const octo = makeActor({ weapon: makeWeapon('normal'), form: 'kid', groundTeam: 1, hp: 100, kidT: 0.03 });
  const octoBrain = { react: 0, strafeS: 0.5, t: 2.0, ph1: 0.2 };
  const cCtx = { dist: 5.0, dx: 0, dz: 5.0, dy: 1.0, enemyVisible: true, aimed: true, off: 0.04, inkFrac: 0.85, wantYaw: 0, wantPitch: 0 };
  const lobAim = applyBrushCombat(octoBrain, G, octo, dt, makeMove(0, 1), cCtx);
  assert.equal(octo.intent.fire, true, 'combat fires immediately while kidT < 0.07 so actor.js fireBuffer catches it');
  assert.equal(octo.intent.squid, false);
  assert.equal(octoBrain._brushHoldKid, true, 'holds kid form during combat emerge');
  assert.ok(lobAim && lobAim.wantPitch > 0, 'preserves elevPitchBias lob assist while kidT < 0.07');

  // 2. Painbrush (weapon.range=13.1): fires initial 23F swing at 12.0m (<= 12.58m), suppresses out-of-reach whiff at 13.5m
  const heavyWeapon = Object.freeze({
    id: 's3-brush-heavy',
    sourceMainActor: 'WeaponBrushHeavy',
    range: 13.1,
    catalogRecord: Object.freeze({
      family: 'brush',
      sourceActor: 'WeaponBrushHeavy',
      parameters: Object.freeze({ WeaponSwingParam: Object.freeze({ SwingFrame: 23, InkConsume: 0.048 }) }),
    }),
  });
  const heavyMid = makeActor({ weapon: heavyWeapon, form: 'kid', groundTeam: 1, hp: 100, kidT: 1.0 });
  applyBrushCombat({ react: 0, strafeS: 0.5, t: 2.0, ph1: 0.2 }, G, heavyMid, dt, makeMove(0, 1), {
    dist: 12.0, dx: 0, dz: 12.0, dy: 0, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.90, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(heavyMid.intent.fire, true, 'Painbrush starts 23F initial swing at 12.0m (<= weaponRange*0.96)');

  const heavyFar = makeActor({ weapon: heavyWeapon, form: 'kid', groundTeam: 1, hp: 100, kidT: 1.0 });
  applyBrushCombat({ react: 0, strafeS: 0.5, t: 2.0, ph1: 0.2 }, G, heavyFar, dt, makeMove(0, 1), {
    dist: 13.5, dx: 0, dz: 13.5, dy: 0, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.90, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(heavyFar.intent.fire, false, 'Painbrush suppresses 23F initial whiff beyond 12.58m (at 13.5m)');

  // 2b. Painbrush kidT 0 -> 0.03 -> 0.07: combatChaining stays false before emergeDelay acceptance & fireBuffer suppresses redundant re-issue
  const heavyEmerge = makeActor({ weapon: heavyWeapon, form: 'kid', groundTeam: 1, hp: 100, kidT: 0 });
  heavyEmerge.fireBuffer = 0;
  const heavyEmergeBrain = { react: 0, strafeS: 0.5, t: 2.0, ph1: 0.2 };
  const heavyCtx = { dist: 12.0, dx: 0, dz: 12.0, dy: 0, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.90, wantYaw: 0, wantPitch: 0 };
  applyBrushCombat(heavyEmergeBrain, G, heavyEmerge, dt, makeMove(0, 1), heavyCtx);
  assert.equal(heavyEmerge.intent.fire, true, 'kidT=0 emits initial pulse for actor.js fireBuffer');
  assert.equal(heavyEmergeBrain._brushAI.combatChaining, false, 'kidT=0 must not set combatChaining before fire acceptance');

  // Simulate actor.js latching fireBuffer while kidT advances to 0.03 (< 0.07)
  heavyEmerge.kidT = 0.03;
  heavyEmerge.fireBuffer = 0.06;
  heavyEmerge._prevIntent.fire = false;
  applyBrushCombat(heavyEmergeBrain, G, heavyEmerge, dt, makeMove(0, 1), heavyCtx);
  assert.equal(heavyEmerge.intent.fire, false, 'kidT=0.03 with active fireBuffer suppresses redundant fire re-issue');
  assert.equal(heavyEmergeBrain._brushAI.combatChaining, false, 'kidT=0.03 must keep combatChaining=false before emergeDelay completes');

  // Advance to kidT=0.07 (emergeDelay complete, fire accepted)
  heavyEmerge.kidT = 0.07;
  heavyEmerge.fireBuffer = 0;
  heavyEmerge._prevIntent.fire = false;
  applyBrushCombat(heavyEmergeBrain, G, heavyEmerge, dt, makeMove(0, 1), heavyCtx);
  assert.equal(heavyEmerge.intent.fire, true, 'kidT=0.07 fires and accepts swing');
  assert.equal(heavyEmergeBrain._brushAI.combatChaining, true, 'kidT=0.07 sets combatChaining=true upon fire acceptance');

  // 3. Inkbrush on enemy ink at 40% HP and 3.2m initiates enemy-ink-immune roll escape
  const mini = makeActor({ weapon: makeWeapon('mini'), form: 'kid', groundTeam: 2, hp: 40, kidT: 1.0 });
  const miniBrain = { react: 0, strafeS: 0.5, t: 2.0, ph1: 0.2 };
  const escMove = makeMove(0, 1);
  applyBrushCombat(miniBrain, G, mini, dt, escMove, {
    dist: 3.2, dx: 0, dz: 3.2, dy: 0, enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.65, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(escMove.z < -0.3, 'Inkbrush on enemy ink at 40% HP / 3.2m disengages away from enemy');
  assert.equal(miniBrain._brushAI.combatRollTransition, true, 'Inkbrush starts enemy-ink-immune roll escape');
  assert.equal(mini.intent.fire, true);
  assert.equal(mini.intent.squid, false);
});
