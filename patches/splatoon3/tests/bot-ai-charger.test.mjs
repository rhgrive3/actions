import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHARGER_PAINT_TUNING,
  CHARGER_COMBAT_TUNING,
  classifyChargerArchetype,
  supportsChargeKeep,
  applyChargerTurfPaint,
  applyChargerCombat,
} from '../runtime/bot-ai-charger.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x,
    y: 0,
    z,
    set(nx, ny, nz) {
      this.x = nx;
      this.y = ny;
      this.z = nz;
      return this;
    },
    multiplyScalar(s) {
      this.x *= s;
      this.y *= s;
      this.z *= s;
      return this;
    },
  };
}

test('classifyChargerArchetype & supportsChargeKeep cover all 8 Splatoon 3 charger weapons accurately', () => {
  assert.equal(classifyChargerArchetype({ sourceMainActor: 'WeaponChargerQuick', id: 's3-charger-quick' }), 'quick');
  assert.equal(classifyChargerArchetype({ sourceMainActor: 'WeaponChargerNormal', id: 'charger' }), 'standard');
  assert.equal(classifyChargerArchetype({ sourceMainActor: 'WeaponChargerNormalScope', id: 's3-charger-normalscope' }), 'standardScope');
  assert.equal(classifyChargerArchetype({ sourceMainActor: 'WeaponChargerLong', id: 's3-charger-long' }), 'long');
  assert.equal(classifyChargerArchetype({ id: 's3-eliter', chargeTime: 1.53 }), 'long');
  assert.equal(classifyChargerArchetype({ sourceMainActor: 'WeaponChargerLongScope', id: 's3-charger-longscope' }), 'longScope');
  assert.equal(classifyChargerArchetype({ sourceMainActor: 'WeaponChargerLight', id: 's3-charger-light' }), 'bamboo');
  assert.equal(classifyChargerArchetype({ sourceMainActor: 'WeaponChargerKeeper', id: 's3-charger-keeper' }), 'keeper');
  assert.equal(classifyChargerArchetype({ sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil' }), 'pencil');

  // Charge Keep support across all 8 weapons
  assert.equal(supportsChargeKeep({ sourceMainActor: 'WeaponChargerQuick', id: 's3-charger-quick' }, 'quick'), true);
  assert.equal(supportsChargeKeep({ sourceMainActor: 'WeaponChargerNormal', id: 'charger' }, 'standard'), true);
  assert.equal(supportsChargeKeep({ sourceMainActor: 'WeaponChargerNormalScope', id: 's3-charger-normalscope', scoped: true }, 'standardScope'), false);
  assert.equal(supportsChargeKeep({ sourceMainActor: 'WeaponChargerNormalScope', scoped: true }, 'standard'), false);
  assert.equal(supportsChargeKeep({ sourceMainActor: 'WeaponChargerLong', id: 's3-charger-long' }, 'long'), true);
  assert.equal(supportsChargeKeep({ sourceMainActor: 'WeaponChargerLongScope', id: 's3-charger-longscope', scoped: true }, 'longScope'), false);
  assert.equal(supportsChargeKeep({ sourceMainActor: 'WeaponChargerLight', id: 's3-charger-light' }, 'bamboo'), false);
  assert.equal(supportsChargeKeep({ sourceMainActor: 'WeaponChargerKeeper', id: 's3-charger-keeper' }, 'keeper'), true);
  assert.equal(supportsChargeKeep({ sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil' }, 'pencil'), false);
});

test('standard & long chargers use fast low-charge tap paint and organic non-overlapping fan sweeps', () => {
  const G = { match: { mode: 'turf', time: 120 } };
  const move = makeMove(0, 1);
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  const actor = {
    id: 1,
    groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerNormal', id: 'charger', chargeTime: 1.0 },
    weaponRunner: { charging: true, charge: CHARGER_PAINT_TUNING.standard.tapCharge + 0.01, cooldown: 0 },
    intent: { fire: true, squid: false },
  };

  // Releases promptly at low tapCharge (~0.14) instead of slow 0.42..0.50 crawl
  applyChargerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.80, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.45, effEnemy: 0.05, flankBias: 0 },
  });
  assert.equal(actor.intent.fire, false, 'standard charger releases quickly at tapCharge');

  // Collect 12 consecutive released sweep angles and confirm organic variation (not rigid 5-lane repetition)
  const sweeps = [brain.sweep];
  for (let i = 0; i < 11; i++) {
    actor.intent.fire = true;
    // Provide enough charge for both tap slots (0.14) and periodic longLine slots (0.34)
    actor.weaponRunner.charge = CHARGER_PAINT_TUNING.standard.longLineCharge + 0.02;
    applyChargerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.78, {
      pitchReady: true,
      wantPaintNow: true,
      cache: { effOwn: 0.45, effEnemy: 0.05, flankBias: 0 },
    });
    assert.equal(actor.intent.fire, false, `shot ${i + 2} releases cleanly`);
    assert.notEqual(brain.sweep, sweeps[sweeps.length - 1], 'consecutive shots must target distinct angular fan lanes');
    sweeps.push(brain.sweep);
  }
  const uniqueLanes = new Set(sweeps.map((s) => Math.round(s * 1000)));
  assert.ok(uniqueLanes.size >= 8, `expected organic non-repeating lanes (>= 8 unique in 12 shots), got ${uniqueLanes.size}`);

  // Strong positive flankBias pulls average sweep toward unpainted right flank
  const biasedBrain = { _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  let sumBias = 0;
  for (let i = 0; i < 10; i++) {
    actor.intent.fire = true;
    actor.weaponRunner.charge = CHARGER_PAINT_TUNING.standard.longLineCharge + 0.02;
    applyChargerTurfPaint(biasedBrain, G, actor, 1 / 60, move, true, 0, 0.78, {
      pitchReady: true,
      wantPaintNow: true,
      cache: { effOwn: 0.35, effEnemy: 0.15, flankBias: 0.45 },
    });
    sumBias += Math.sin(biasedBrain.sweep);
  }
  assert.ok(sumBias / 10 > 0.18, `expected sweep average pulled toward positive flankBias, got ${sumBias / 10}`);
});

test('pitchReady=false contract: holds charge instead of firing into floor, and blocks long/longScope fallback', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const move = makeMove(0, 1);

  const stdActor = {
    id: 2,
    groundTeam: 1,
    weapon: { catalogRecord: { family: 'charger' }, id: 's3-charger-std' },
    weaponRunner: { charging: true, charge: 0.75, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: false };
  applyChargerTurfPaint(brain, G, stdActor, 1 / 60, move, true, 0, 0.8, {
    pitchReady: false,
    wantPaintNow: false,
  });
  assert.equal(stdActor.intent.fire, true, 'must hold charge when pitchReady is false');

  // Once pitchReady becomes true, releases shot
  applyChargerTurfPaint(brain, G, stdActor, 1 / 60, move, true, 0, 0.8, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(stdActor.intent.fire, false, 'must release charge once pitchReady is true');

  // Long & LongScope charger fallback must not fire when pitchReady is false
  for (const id of ['s3-eliter', 's3-charger-longscope']) {
    const longActor = {
      id: 3,
      groundTeam: 1,
      weapon: { catalogRecord: { family: 'charger' }, chargeTime: 1.53, id },
      weaponRunner: { charging: false, cooldown: 0 },
      intent: { fire: false, squid: false },
    };
    applyChargerTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: false }, G, longActor, 1 / 60, move, true, 0, 0.8, {
      pitchReady: false,
      wantPaintNow: false,
    });
    assert.equal(longActor.intent.fire, false, `${id} fallback must respect pitchReady=false`);
  }
});

test('Bamboozler 14 holds to full charge to avoid no-charge gaps; Snipewriter 5H sweeps 5 loaded rounds cleanly', () => {
  const G = { match: { mode: 'turf', time: 100 } };

  // Bamboozler: at charge 0.40, must keep charging to ~0.94
  const bambooActor = {
    id: 4,
    groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerLight', id: 's3-charger-light', chargeTime: 0.33 },
    weaponRunner: { charging: true, charge: 0.40, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const bambooBrain = { _turfPaintLatch: true, _turfPaintValidated: true, sweep: 0 };
  applyChargerTurfPaint(bambooBrain, G, bambooActor, 1 / 60, makeMove(), true, 0, 0.8, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(bambooActor.intent.fire, true, 'Bamboozler holds charge past 0.40 for gapless full-charge paint');

  bambooActor.weaponRunner.charge = 0.96;
  applyChargerTurfPaint(bambooBrain, G, bambooActor, 1 / 60, makeMove(), true, 0, 0.8, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(bambooActor.intent.fire, false, 'Bamboozler releases at full charge');

  // Snipewriter 5H: while charging at 0.70, keeps charging to 1.0 even if rounds > 0 is absent
  const pencilActor = {
    id: 5,
    groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', chargeTime: 1.2 },
    weaponRunner: { charging: true, charge: 0.70, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
  };
  const pencilBrain = { _turfPaintLatch: true, _turfPaintValidated: true, sweep: 0 };
  applyChargerTurfPaint(pencilBrain, G, pencilActor, 1 / 60, makeMove(), true, 0, 0.8, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(pencilActor.intent.fire, true, 'Snipewriter holds until 1.0 full magazine load');

  // Once loaded (rounds 5 -> 1), sweeps across a continuous fan arc covering distinct lanes
  pencilActor.weaponRunner.charging = false;
  const arc = [];
  for (let r = 5; r >= 1; r--) {
    pencilActor.weaponRunner.catalogState.rounds = r;
    pencilActor.intent.fire = false;
    pencilActor._prevIntent.fire = false;
    applyChargerTurfPaint(pencilBrain, G, pencilActor, 1 / 60, makeMove(), true, 0, 0.6, {
      pitchReady: true,
      wantPaintNow: true,
      cache: { effOwn: 0.3, effEnemy: 0.1, flankBias: 0 },
    });
    assert.equal(pencilActor.intent.fire, true, `Snipewriter fires loaded round ${r}`);
    arc.push(Math.sin(pencilBrain.sweep));
  }
  const span = Math.max(...arc) - Math.min(...arc);
  assert.ok(span > 1.1, `Snipewriter 5-round sweep should fan widely across turf, got span=${span}`);
});

test('micro-refill squid hysteresis prevents hard refill stalls on own ink and applies lateral strafe painting', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, sweep: 0 };
  const actor = {
    id: 6,
    groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerNormal', id: 'charger' },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };

  // Low ink (< 0.24) on own ink -> enters brief squid micro-refill instead of draining to 0.12
  applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.17, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(brain._chargerMicroRefill, true, 'enters micro-refill below floor');
  assert.equal(actor.intent.squid, true, 'dives into own ink to recover');
  assert.equal(actor.intent.fire, false, 'pauses firing while recovering');

  // Hysteresis: still refilling at 0.35 (< 0.50 resume)
  applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.35, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(brain._chargerMicroRefill, true);
  assert.equal(actor.intent.squid, true);

  // Resumes painting with lateral strafe once ink recovers >= 0.50
  const move = makeMove(0, 1);
  applyChargerTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.55, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.4, effEnemy: 0.1, flankBias: 0.25 },
  });
  assert.equal(brain._chargerMicroRefill, false);
  assert.equal(actor.intent.fire, true);
  assert.ok(Math.abs(move.x) > 0.15, `expected lateral strafe in move.x, got ${move.x}`);
});

test('applyChargerCombat matches pre-charge, aim-hold (zero-alloc), close-range half-charge, kiting, and charge-keep behavior', () => {
  // 1. Pre-charge on enemy sighting & aim-tightening release (contract with bot-weak-weapon-combat.test.mjs)
  const actor = {
    weapon: { kind: 'charger', id: 'charger', rangeMax: 24 },
    intent: { fire: false, squid: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0 },
    groundTeam: 1,
  };
  const brain = { react: 0.05, strafeS: 0.5 };
  const move = makeMove(0, 1);

  applyChargerCombat(brain, {}, actor, 1 / 60, move, {
    family: 'charger', dist: 18, range: 22, dx: 0, dz: 18,
    enemyVisible: true, aimed: false, off: 0.25, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.1, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'pre-charges immediately on enemy sighting');

  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 1.0;
  const aimFocus1 = applyChargerCombat(brain, {}, actor, 1 / 60, move, {
    family: 'charger', dist: 18, range: 22, dx: 0, dz: 18,
    enemyVisible: true, aimed: true, off: 0.09, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.08, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'holds full charge briefly while aim converges');
  assert.ok(aimFocus1 && aimFocus1.wantYaw < 0.08 && aimFocus1.wantYaw > 0, 'tightens aim smoothly without zeroing error');

  const aimFocus2 = applyChargerCombat(brain, {}, actor, 1 / 60, move, {
    family: 'charger', dist: 18, range: 22, dx: 0, dz: 18,
    enemyVisible: true, aimed: true, off: 0.015, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.01, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'releases shot once aim is squarely on target');
  assert.equal(aimFocus2, aimFocus1, 'reuses brain._chargerAimOut without per-frame heap allocation');

  // 2. Rushed at close range (8m < 10.5m): kites backward and fires quicker half-charge (~0.52)
  const kiteMove = makeMove(0, 1);
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = CHARGER_COMBAT_TUNING.standard.closeCharge + 0.02;
  applyChargerCombat(brain, {}, actor, 1 / 60, kiteMove, {
    family: 'charger', dist: 8, range: 22, dx: 0, dz: 8,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'fires quicker half-charge at close range');
  assert.ok(kiteMove.z < 0, `expected backward kiting (move.z < 0), got ${kiteMove.z}`);

  // 3. Charge Keep when target briefly ducks behind cover on own ink
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 1.0;
  brain.lostTimer = 0.25;
  applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), {
    family: 'charger', dist: 16, range: 22, dx: 0, dz: 16,
    enemyVisible: false, aimed: false, off: 0.1, inkFrac: 0.7,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, true, 'maintains charge during brief LOS break');
  assert.equal(actor.intent.squid, true, 'uses Charge Keep swim on own ink');

  // Cancels wasted charge if target stays hidden > keepMaxLost (0.72s)
  brain.lostTimer = 0.80;
  applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), {
    family: 'charger', dist: 16, range: 22, dx: 0, dz: 16,
    enemyVisible: false, aimed: false, off: 0.1, inkFrac: 0.7,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.fire, false, 'cancels stale charge when target stays hidden');
});

test('scoped chargers (Splatterscope / 4K Scope) hold stationary anchor stance, never squid-keep, and pre-aim briefly', () => {
  for (const [id, src, expectedScale] of [
    ['s3-charger-normalscope', 'WeaponChargerNormalScope', CHARGER_COMBAT_TUNING.standardScope.chargeMoveScale],
    ['s3-charger-longscope', 'WeaponChargerLongScope', CHARGER_COMBAT_TUNING.longScope.chargeMoveScale],
  ]) {
    const actor = {
      id: 10,
      weapon: { sourceMainActor: src, id, scoped: true, rangeMax: 28 },
      intent: { fire: true, squid: false },
      weaponRunner: { cooldown: 0, charging: true, charge: 0.85 },
      groundTeam: 1,
    };
    const brain = { react: 0, strafeS: 0.5, lostTimer: 0.20 };
    const move = makeMove(0, 1);

    // Brief LOS break -> holds stationary pre-aim without attempting invalid squid-keep
    applyChargerCombat(brain, {}, actor, 1 / 60, move, {
      family: 'charger', dist: 22, range: 28, dx: 0, dz: 22,
      enemyVisible: false, aimed: false, off: 0.05, inkFrac: 0.7,
      idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
    });
    assert.equal(actor.intent.fire, true, `${id} briefly pre-aims on short LOS break`);
    assert.equal(actor.intent.squid, false, `${id} must never attempt squid Charge Keep`);
    assert.ok(Math.abs(move.z - expectedScale) < 1e-6, `${id} applies stationary anchor movement damping`);

    // Longer LOS break -> cancels cleanly
    brain.lostTimer = 0.50;
    applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), {
      family: 'charger', dist: 22, range: 28, dx: 0, dz: 22,
      enemyVisible: false, aimed: false, off: 0.05, inkFrac: 0.7,
      idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
    });
    assert.equal(actor.intent.fire, false, `${id} cancels stale scoped charge once target stays hidden`);
  }
});

test('Classic Squiffer uses jump-charge hops in mid-range combat while non-Squiffer chargers stay grounded', () => {
  const squiffer = {
    id: 11,
    grounded: true,
    climbing: false,
    weapon: { sourceMainActor: 'WeaponChargerQuick', id: 's3-charger-quick', rangeMax: 18.5 },
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { cooldown: 0, charging: true, charge: 0.35 },
    groundTeam: 1,
  };
  const sqBrain = { react: 0, strafeS: 0.5 };
  applyChargerCombat(sqBrain, {}, squiffer, 1 / 60, makeMove(), {
    family: 'charger', dist: 12, range: 18.5, dx: 0, dz: 12,
    enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.03, wantPitch: 0,
  });
  assert.equal(squiffer.intent.jump, true, 'Classic Squiffer triggers jump-charge hop leveraging 100% air charge rate');
  assert.ok(sqBrain._chargerJumpCd >= 1.15, 'Squiffer sets natural cooldown between jump-charge hops');

  // Splat Charger must not jump while charging (would incur 33% air-charge penalty)
  const std = {
    id: 12,
    grounded: true,
    climbing: false,
    weapon: { sourceMainActor: 'WeaponChargerNormal', id: 'charger', rangeMax: 26 },
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { cooldown: 0, charging: true, charge: 0.35 },
    groundTeam: 1,
  };
  applyChargerCombat({ react: 0, strafeS: 0.5 }, {}, std, 1 / 60, makeMove(), {
    family: 'charger', dist: 16, range: 26, dx: 0, dz: 16,
    enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.03, wantPitch: 0,
  });
  assert.equal(std.intent.jump, false, 'Splat Charger stays grounded while charging');
});

test('Goo Tuber uses 1-ring lethal charge & extended partial Charge Keep; Bamboozler chains full->tap 2-tap rhythm; Snipewriter protects loaded rounds', () => {
  // 1. Goo Tuber mid-range lethal half-charge (~0.74)
  const keeper = {
    id: 13,
    weapon: { sourceMainActor: 'WeaponChargerKeeper', id: 's3-charger-keeper', rangeMax: 19.8 },
    intent: { fire: true, squid: false },
    weaponRunner: { cooldown: 0, charging: true, charge: 0.76 },
    groundTeam: 1,
  };
  applyChargerCombat({ react: 0, strafeS: 0.4 }, {}, keeper, 1 / 60, makeMove(), {
    family: 'charger', dist: 14, range: 19.8, dx: 0, dz: 14,
    enemyVisible: true, aimed: true, off: 0.015, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(keeper.intent.fire, false, 'Goo Tuber releases at 1-ring 100+ dmg lethal threshold');

  // Goo Tuber extended partial Charge Keep (charge=0.55, lostTimer=1.9s -> still keeps & curves laterally)
  keeper.weaponRunner.charge = 0.55;
  keeper.intent.fire = true;
  keeper.intent.squid = false;
  const keepMove = makeMove(0, 1);
  applyChargerCombat({ react: 0, strafeS: 0.7, lostTimer: 1.9 }, {}, keeper, 1 / 60, keepMove, {
    family: 'charger', dist: 14, range: 19.8, dx: 0, dz: 14,
    enemyVisible: false, aimed: false, off: 0.1, inkFrac: 0.7,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(keeper.intent.fire, true, 'Goo Tuber sustains partial Charge Keep past standard 1.25s limit');
  assert.equal(keeper.intent.squid, true, 'Goo Tuber swims in ink during extended Charge Keep');
  assert.ok(Math.abs(keepMove.x) > 0.5, 'Goo Tuber curves laterally while keeping charge to re-open sightline');

  // 2. Bamboozler 14: opening full charge arms quick follow-up even inside closeDist, then resets
  const bamboo = {
    id: 14,
    weapon: { sourceMainActor: 'WeaponChargerLight', id: 's3-charger-light', rangeMax: 19.5 },
    intent: { fire: true, squid: false },
    weaponRunner: { cooldown: 0, charging: true, charge: 0.96 },
    groundTeam: 1,
  };
  const bambooBrain = { react: 0, strafeS: 0.5 };
  applyChargerCombat(bambooBrain, {}, bamboo, 1 / 60, makeMove(), {
    family: 'charger', dist: 13, range: 19.5, dx: 0, dz: 13,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(bamboo.intent.fire, false, 'Bamboozler fires opening full charge');
  assert.ok(bambooBrain._bambooComboT > 0.5, 'Bamboozler arms 2-tap follow-up window');

  // Follow-up tap at charge 0.18 inside closeDist (7.5m) releases immediately and resets combo
  bamboo.weaponRunner.charge = 0.18;
  bamboo.intent.fire = true;
  applyChargerCombat(bambooBrain, {}, bamboo, 1 / 60, makeMove(), {
    family: 'charger', dist: 7.5, range: 19.5, dx: 0, dz: 7.5,
    enemyVisible: true, aimed: true, off: 0.015, inkFrac: 0.75,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(bamboo.intent.fire, false, 'Bamboozler fires quick tap follow-up for 2-tap rhythm');
  assert.equal(bambooBrain._bambooComboT, 0, 'Bamboozler resets combo window after follow-up');

  // 3. Snipewriter 5H loaded rounds combat tap-fire & brief LOS magazine preservation
  const pencil = {
    id: 15,
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', rangeMax: 26 },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0, catalogState: { rounds: 4, pending: false } },
    groundTeam: 1,
  };
  applyChargerCombat({ react: 0, strafeS: 0.5 }, {}, pencil, 1 / 60, makeMove(), {
    family: 'charger', dist: 18, range: 24, dx: 0, dz: 18,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.6,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.02, wantPitch: 0,
  });
  assert.equal(pencil.intent.fire, true, 'Snipewriter fires buffered magazine round in combat');

  // Brief LOS break while loaded -> stays in kid form instead of cancelling rounds into squid
  pencil.intent.squid = true;
  applyChargerCombat({ react: 0, strafeS: 0.5, lostTimer: 0.25 }, {}, pencil, 1 / 60, makeMove(), {
    family: 'charger', dist: 18, range: 24, dx: 0, dz: 18,
    enemyVisible: false, aimed: false, off: 0.1, inkFrac: 0.6,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(pencil.intent.squid, false, 'Snipewriter stays in kid form briefly to preserve loaded rounds');
});

test('guards specialActive, it.sub, it.special, superJumpState, and climbing against input conflicts', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const baseWeapon = { sourceMainActor: 'WeaponChargerNormal', id: 'charger', rangeMax: 26 };

  // specialActive: must not overwrite fire/squid or return aim override
  const spActor = {
    id: 21, alive: true, specialActive: true, groundTeam: 1,
    weapon: baseWeapon,
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: true, squid: false, sub: false, special: false },
  };
  const spMove = makeMove(0, 1);
  applyChargerTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true }, G, spActor, 1 / 60, spMove, true, 0, 0.2, { pitchReady: true, wantPaintNow: true });
  assert.equal(spActor.intent.fire, true, 'specialActive leaves turf paint fire untouched');
  assert.equal(spActor.intent.squid, false, 'specialActive leaves turf paint squid untouched');
  const spAim = applyChargerCombat({ react: 0 }, G, spActor, 1 / 60, spMove, {
    dist: 12, range: 24, dx: 0, dz: 12, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.1, wantPitch: 0,
  });
  assert.equal(spAim, null, 'specialActive skips combat aim override');

  // it.sub & it.special: must clear fire and avoid setting squid
  for (const flag of ['sub', 'special']) {
    const act = {
      id: 22, alive: true, groundTeam: 1,
      weapon: baseWeapon,
      weaponRunner: { charging: false, charge: 0, cooldown: 0 },
      intent: { fire: true, squid: false, sub: flag === 'sub', special: flag === 'special' },
    };
    applyChargerCombat({ react: 0 }, G, act, 1 / 60, makeMove(), {
      dist: 12, range: 24, dx: 0, dz: 12, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
      idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
    });
    assert.equal(act.intent.fire, false, `it.${flag} clears conflicting main fire in combat`);
    assert.equal(act.intent.squid, false, `it.${flag} does not force squid in combat`);

    act.intent.fire = true;
    applyChargerTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true }, G, act, 1 / 60, makeMove(), true, 0, 0.2, { pitchReady: true, wantPaintNow: true });
    assert.equal(act.intent.fire, false, `it.${flag} clears conflicting main fire in turf paint`);
  }

  // superJumpState & climbing: return early without mutating intent
  for (const statePatch of [{ superJumpState: { phase: 'air' } }, { climbing: true }]) {
    const act = {
      id: 23, alive: true, groundTeam: 1, ...statePatch,
      weapon: baseWeapon,
      weaponRunner: { charging: false, charge: 0, cooldown: 0 },
      intent: { fire: false, squid: true, sub: false, special: false },
    };
    applyChargerTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true }, G, act, 1 / 60, makeMove(), true, 0, 0.8, { pitchReady: true, wantPaintNow: true });
    assert.equal(act.intent.fire, false);
    assert.equal(act.intent.squid, true);
    applyChargerCombat({ react: 0 }, G, act, 1 / 60, makeMove(), {
      dist: 10, range: 24, dx: 0, dz: 10, enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
      idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
    });
    assert.equal(act.intent.fire, false);
    assert.equal(act.intent.squid, true);
  }
});

test('resets stale per-bot charger state across deaths and netLife respawns', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const brain = {
    _turfPaintLatch: true, _turfPaintValidated: true,
    _chargerMicroRefill: true, _bambooComboT: 0.6, _chargerJumpCd: 1.0, _weakChargeHold: 0.4,
  };
  const actor = {
    id: 24, alive: true, netLife: 1, groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerLight', id: 's3-charger-light', rangeMax: 19.5 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  // First tick records netLife = 1 without wiping pre-existing state
  applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.30, { pitchReady: true, wantPaintNow: true });
  assert.equal(brain._chargerMicroRefill, true);

  // Respawn (netLife increments 1 -> 2) clears stale per-life timers and micro-refill latch
  brain._pencilAimHoldYaw = -0.26; brain._pencilAimHoldT = 0.2;
  actor.netLife = 2;
  applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.35, { pitchReady: true, wantPaintNow: true });
  assert.equal(brain._chargerMicroRefill, false);
  assert.equal(brain._bambooComboT, 0);
  assert.equal(brain._chargerJumpCd, 0);
  assert.equal(brain._weakChargeHold, 0);
  assert.equal(brain._pencilAimHoldYaw, undefined, 'respawn clears G1 lane hold yaw');
  assert.equal(brain._pencilAimHoldT, 0, 'respawn clears G1 lane hold timer');

  // Death (alive === false) resets and returns early without mutating intent.
  // R1 Low-1 / R3 M-1: enumerate EVERY field resetChargerLifeState owns (not a
  // sample) so a newly added per-life field cannot silently skip the reset.
  const LIFE_FIELDS = [
    ['_chargerMicroRefill', true, false],
    ['_bambooComboT', 0.6, 0],
    ['_chargerJumpCd', 1.0, 0],
    ['_weakChargeHold', 0.4, 0],
    ['_chargerFlankSmooth', 'stale', undefined],
    ['_chargerSmoothStrafe', 'stale', undefined],
    ['_chargerPencilDir', 'stale', undefined],
    ['_chargerSweepPos', 'stale', undefined],
    ['_chargerSweepDir', 'stale', undefined],
    ['_chargerLastNorm', 'stale', undefined],
    ['_chargerTargetYaw', 9, undefined],
    ['_chargerTargetLen', 9, 0],
    ['_chargerScanT', 123, -9],
    ['_chargerScanX', 9, 0],
    ['_chargerScanZ', 9, 0],
    ['_chargerRecentYaw0', 9, undefined],
    ['_chargerRecentYaw1', 9, undefined],
    ['_chargerRecentYaws', [0.1, 0.2], undefined],
    ['_chargerDropGroundY', 999, NaN],
    ['_chargerScanParity', 1, 0],
    ['_chargerRecentX', 9, 0],
    ['_chargerRecentZ', 9, 0],
    ['_chargerStepT', 9, 0],
    ['_chargerStepSign', -1, 1],
    ['_chargerFullHoldT', 9, 0],
    ['_pencilQueueLen', 9, 0],
    ['_pencilQueueIdx', 9, 0],
    ['_pencilLastRounds', 3, undefined],
    ['_pencilRoundArmed', true, false],
    ['_pencilCombatHoldT', 9, 0],
    ['_pencilCombatPaintPoint', { x: 1, y: 2, z: 3 }, null],
    ['_pencilCombatDischarged', true, false],
    ['_chargerActiveTargetCharge', 9, undefined],
    ['_chargerReleasing', true, false],
    ['_chargerReleasingYaw', 9, undefined],
    ['_chargerFinishT', 9, 0],
    ['_chargerSecondYaw', 9, undefined],
    ['_chargerSecondLen', 9, 0],
    ['_chargerCorridorBlocked', true, false],
    ['_chargerTargetGroundY', 9, undefined],
    ['_chargerTargetSampleD', 9, 0],
    ['_chargerTargetSampleYaw', 9, undefined],
    ['_chargerAimWaitT', 9, 0],
    ['_pencilBridgeCd', 9, 0],
    ['_chargerAltToggle', 1, 0],
    ['_chargerWideScan', true, false],
    ['_pencilAimHoldYaw', -0.26, undefined],
    ['_pencilAimHoldT', 0.2, 0],
  ];
  for (const [field, stale] of LIFE_FIELDS) brain[field] = stale;
  actor.alive = false;
  actor.intent.fire = false;
  actor.intent.squid = false;
  applyChargerCombat(brain, G, actor, 1 / 60, makeMove(), {
    dist: 10, range: 19.5, dx: 0, dz: 10, enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(brain._chargerMicroRefill, false);
  assert.equal(actor.intent.fire, false);
  for (const [field, , expected] of LIFE_FIELDS) {
    if (Number.isNaN(expected)) assert.ok(Number.isNaN(brain[field]), `${field} resets to NaN`);
    else assert.equal(brain[field], expected, `${field} resets on death`);
  }
});

test('Charge Keep continues across frames when stored in s3Stored or catalogState.stored', () => {
  // Legacy Splat Charger (s3Stored)
  const std = {
    id: 25, alive: true, groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerNormal', id: 'charger', rangeMax: 26 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, s3Stored: { charge: 1.0, remaining: 1.0 } },
    intent: { fire: false, squid: false },
  };
  const brain = { react: 0.5, strafeS: 0.5, lostTimer: 0.30 };
  applyChargerCombat(brain, {}, std, 1 / 60, makeMove(), {
    dist: 16, range: 24, dx: 0, dz: 16, enemyVisible: false, aimed: false, off: 0.2, inkFrac: 0.7,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(std.intent.fire, true, 'sustains s3Stored Charge Keep while target is briefly hidden');
  assert.equal(std.intent.squid, true, 'stays submerged in squid during s3Stored Charge Keep');

  // Target reappears in range -> pops out immediately even with high react
  applyChargerCombat(brain, {}, std, 1 / 60, makeMove(), {
    dist: 15, range: 24, dx: 0, dz: 15, enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.7,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.02, wantPitch: 0,
  });
  assert.equal(std.intent.squid, false, 'pops out of squid when target reappears');
  assert.equal(std.intent.fire, true, 'holds fire to surface stored charge');

  // Catalog Goo Tuber (catalogState.stored) in turf paint is not clobbered by micro-refill
  const keeper = {
    id: 26, alive: true, groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerKeeper', id: 's3-charger-keeper', rangeMax: 19.8 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { stored: { frames: 50, paid: 10, remaining: 3.5 } } },
    intent: { fire: false, squid: false },
  };
  const kBrain = { _turfPaintLatch: true, _turfPaintValidated: true, _chargerMicroRefill: true };
  applyChargerTurfPaint(kBrain, {}, keeper, 1 / 60, makeMove(), true, 0, 0.15, { pitchReady: true, wantPaintNow: true });
  assert.equal(kBrain._chargerMicroRefill, false, 'stored charge clears micro-refill');
  assert.equal(keeper.intent.fire, true, 'resumes stored charge to paint');
  assert.equal(keeper.intent.squid, false);
});

test('ink exhaustion releases stuck charges; Snipewriter fires 0-ink loaded rounds and avoids 36% stall', () => {
  // Combat ink exhaustion releases active charge
  const std = {
    id: 27, alive: true, groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerNormal', id: 'charger', rangeMax: 26 },
    weaponRunner: { charging: true, charge: 0.45, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  applyChargerCombat({ react: 0 }, {}, std, 1 / 60, makeMove(), {
    dist: 16, range: 24, dx: 0, dz: 16, enemyVisible: true, aimed: false, off: 0.2, inkFrac: 0.01,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(std.intent.fire, false, 'releases charge immediately on combat ink exhaustion');

  // Snipewriter 5H: ink exhausted mid-charge in turf paint releases instead of deadlocking
  const pencil = {
    id: 28, alive: true, groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', rangeMax: 26 },
    weaponRunner: { charging: true, charge: 0.85, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    intent: { fire: true, squid: false },
    _prevIntent: { fire: false },
  };
  applyChargerTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true }, {}, pencil, 1 / 60, makeMove(), true, 0, 0.01, {
    pitchReady: true, wantPaintNow: false,
  });
  assert.equal(pencil.intent.fire, false, 'Snipewriter releases charge at <= 2% ink instead of deadlocking');

  // Snipewriter 5H: does not start 37.5%-cost charge at 36.5% ink
  pencil.weaponRunner.charging = false;
  pencil.groundTeam = 0; // off own ink so micro-refill does not intercept
  applyChargerTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true }, {}, pencil, 1 / 60, makeMove(), true, 0, 0.365, {
    pitchReady: true, wantPaintNow: true,
  });
  assert.equal(pencil.intent.fire, false, 'Snipewriter waits for >= 38% ink before starting full load');

  // Snipewriter 5H: already-paid loaded rounds fire even at 1% ink in combat & turf paint
  pencil.weaponRunner.catalogState.rounds = 3;
  applyChargerCombat({ react: 0 }, {}, pencil, 1 / 60, makeMove(), {
    dist: 18, range: 24, dx: 0, dz: 18, enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.01,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(pencil.intent.fire, true, 'Snipewriter fires already-paid loaded rounds at 1% ink in combat');

  pencil.intent.fire = false;
  applyChargerTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true }, {}, pencil, 1 / 60, makeMove(), true, 0, 0.02, {
    pitchReady: true, wantPaintNow: false,
  });
  assert.equal(pencil.intent.fire, true, 'Snipewriter fires already-paid loaded rounds at 2% ink in turf paint');
});

test('writeAimOut wraps across +/-PI seam and NaN inputs never poison movement or aim', () => {
  const actor = {
    id: 29, alive: true, groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerNormal', id: 'charger', rangeMax: 26 },
    weaponRunner: { charging: true, charge: 0.96, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  const brain = { react: 0, strafeS: 0.5 };
  // idealYaw = 3.10, wantYaw = -3.10 -> shortest delta is +0.083 rad, NOT -6.20 rad
  const aim = applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), {
    dist: 18, range: 24, dx: 0, dz: 18, enemyVisible: true, aimed: true, off: 0.09, inkFrac: 0.8,
    idealYaw: 3.10, idealPitch: 0, wantYaw: -3.10, wantPitch: 0,
  });
  assert.ok(aim && Math.abs(aim.wantYaw - 3.137) < 0.02, `expected wrapped yaw near +PI, got ${aim?.wantYaw}`);

  // NaN inputs stay finite
  const move = makeMove(0, 1);
  const nanAim = applyChargerCombat(brain, {}, actor, NaN, move, {
    dist: NaN, range: NaN, dx: NaN, dz: NaN, enemyVisible: true, aimed: false, off: NaN, inkFrac: NaN,
    idealYaw: NaN, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(nanAim, null, 'non-finite aim angles return null safely');
  assert.ok(Number.isFinite(move.x) && Number.isFinite(move.z), 'move stays finite under NaN ctx');
});

// Phase 4C Layer 3 Charger tests
test('Phase 4C Layer 3: true 1.00 full-charge cliff breakthrough, 0.02-0.03 instant tap, and 5-ray corridor aimOut', () => {
  assert.ok(CHARGER_PAINT_TUNING.standard.tapCharge <= 0.04, 'standard tapCharge eliminates 8F waste');
  assert.ok(CHARGER_PAINT_TUNING.long.tapCharge <= 0.04, 'long tapCharge eliminates 8F waste');
  assert.ok(CHARGER_PAINT_TUNING.keeper.tapCharge <= 0.03, 'keeper tapCharge uses instant 1F tap');
  assert.ok(CHARGER_PAINT_TUNING.standardScope.fullChargeTarget >= 0.999, 'normalscope breaks 0.98 cliff to true 1.00');
  assert.ok(CHARGER_PAINT_TUNING.long.fullChargeTarget >= 0.999, 'long breaks 0.98 cliff to true 1.00');

  // Lightweight 5-ray scan selects the unpainted flank corridor and returns aimOut with pitch=0.0
  let statsCalls = 0;
  const G = {
    time: 10,
    level: { bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        statsCalls++;
        // Positive X (right flank, yaw > 0) is completely unpainted; negative X is already painted
        out.own = x > 1.5 ? 0.0 : 0.95;
        out.enemy = 0;
        out.empty = 1 - out.own;
        out.n = 1;
        return out;
      },
    },
    match: { mode: 'turf', time: 80 },
  };
  const brain = { t: 10, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  const actor = {
    id: 41,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerNormalScope', id: 's3-charger-normalscope', chargeTime: 1.0 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const aimOut = applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.85, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.3, effEnemy: 0, flankBias: 0 },
  });
  assert.ok(aimOut && Number.isFinite(aimOut.wantYaw), 'returns corridor aimOut on real paint grid');
  assert.equal(aimOut.wantPitch, 0, 'enforces flat 0.0 rad horizontal pitch');
  assert.ok(aimOut.wantYaw > 0.1, `selects unpainted positive-X corridor, got wantYaw=${aimOut.wantYaw}`);
  assert.ok(statsCalls <= 5, `strictly respects O(1) <= 5 regionStats budget, got ${statsCalls}`);
  assert.ok(brain._chargerActiveTargetCharge >= 0.999, 'upgrades to true 1.00 full charge on long unpainted corridor');

  // R-PEN off-ink recovery bridge: at 30% ink off own ink on real arena, fires 1 instant 0.02 tap puddle
  const pencil = {
    id: 42,
    team: 0,
    groundTeam: 0,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', chargeTime: 1.2 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
  };
  const pBrain = { t: 10, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  applyChargerTurfPaint(pBrain, G, pencil, 1 / 60, makeMove(), true, 0, 0.30, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(pencil.intent.fire, true, 'R-PEN fires 1 instant tap to create own ink off-ink below 48%');
  assert.equal(pBrain._chargerActiveTargetCharge, 0.02, 'R-PEN off-ink bridge uses 0.02 tap instead of 37.5% full charge');
});

test('scoped emergency fallback recognizes standardScope and preserves clear-LOS charged shots', () => {
  for (const [id, sourceMainActor] of [
    ['s3-charger-normalscope', 'WeaponChargerNormalScope'],
    ['s3-charger-longscope', 'WeaponChargerLongScope'],
  ]) {
    const actor = {
      id: 91, hp: 45, groundTeam: 1,
      weapon: { id, sourceMainActor, scoped: true, rangeMax: 28 },
      intent: { fire: true, squid: false },
      weaponRunner: { charging: true, charge: 1, cooldown: 0 },
    };
    const brain = { seeTimer: 2, react: 0, strafeS: 0.5 };
    const ctx = { family: 'charger', dist: 12, range: 28, dx: 0, dz: 12,
      enemyVisible: true, aimed: true, off: 0, inkFrac: 0.7,
      idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0 };
    applyChargerCombat(brain, {}, actor, 1 / 60, makeMove(), ctx);
    assert.equal(actor.intent.fire, false);
    assert.equal(actor.intent.squid, false, 'finish an aimed charged shot before retreat');
    brain.seeTimer = 0.5;
    const move = makeMove();
    applyChargerCombat(brain, {}, actor, 1 / 60, move, ctx);
    assert.equal(actor.intent.fire, false);
    assert.equal(actor.intent.squid, true, 'fallback when clear LOS is unavailable');
    assert.ok(move.z < 0);
  }
});

// W1/W2 unified design regression tests (R-PEN 5-round non-overlap & mag preservation,
// Bamboozler corridor aim, Scoped longLineInkMin, maxHold deadlock escape, 60+40 combo,
// allowMoveRefill safety guard, and zero side effects on quick/keeper).

test('W2 R-PEN 5H: 5-round magazine sweeps 5 distinct non-overlapping lanes without repeating shot 1 on shot 2', () => {
  const G = {
    time: 20,
    level: { bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        out.own = 0.0;
        out.enemy = 0.0;
        out.empty = 1.0;
        out.n = 1;
        return out;
      },
    },
    match: { mode: 'turf', time: 120 },
  };
  const pencil = {
    id: 101,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: -0.60,
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', chargeTime: 1.2 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
  };
  const brain = { t: 20, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };

  // 1. Pre-charge corridor scan initializes 5-ray queue
  const initAim = applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
  });
  assert.ok(initAim && Number.isFinite(initAim.wantYaw), 'initializes corridor aim');
  const shot1Yaw = initAim.wantYaw;

  // 2. Full-charge release (fires shot 1)
  pencil.weaponRunner.charging = true;
  pencil.weaponRunner.charge = 1.0;
  pencil.intent.fire = true;
  pencil._prevIntent.fire = true;
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.48, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
  });
  assert.equal(pencil.intent.fire, false, 'releases shot 1 at full charge');

  // 3. Remaining 4 loaded rounds (rounds 4..1) must advance through distinct lanes without repeating shot1Yaw
  pencil.weaponRunner.charging = false;
  pencil.weaponRunner.charge = 0;
  const yaws = [shot1Yaw];
  for (let r = 4; r >= 1; r--) {
    pencil.weaponRunner.catalogState.rounds = r;
    pencil.intent.fire = false;
    pencil._prevIntent.fire = false;
    const aim = applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.48, {
      pitchReady: true,
      wantPaintNow: true,
      cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
    });
    assert.equal(pencil.intent.fire, true, `fires loaded round ${r}`);
    assert.ok(aim && Number.isFinite(aim.wantYaw), `returns valid yaw for round ${r}`);
    yaws.push(aim.wantYaw);
  }
  const uniqueYaws = new Set(yaws.map((y) => Math.round(y * 1000)));
  assert.equal(uniqueYaws.size, 5, `expected 5 distinct lanes across full magazine, got ${JSON.stringify(yaws)}`);
  assert.ok(Math.abs(yaws[1] - yaws[0]) >= 0.15, `shot 2 (${yaws[1]}) must not overlap shot 1 (${yaws[0]})`);
});

test('W2 R-PEN 5H: protects loaded rounds in _turfHoldKid even when wantPaintNow turns false', async () => {
  const { botApplyTurfPaintMechanics } = await import('../runtime/bot-turf-paint.mjs');
  const G = { match: { mode: 'turf', time: 100 } };
  const brain = {
    t: 10,
    _turfPaintLatch: false,
    _turfPaintNeedPaint: false,
    _turfPaintPitchReady: true,
    _turfPaintValidated: false,
    paintPause: 0,
    _pathRemaining: () => 12,
  };
  const actor = {
    id: 102,
    alive: true,
    groundTeam: 1,
    aimPitch: 0,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', catalogRecord: { family: 'charger', sourceMainActor: 'WeaponChargerPencil' } },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 3, pending: false } },
    intent: { fire: false, squid: false, sub: false, special: false },
    _prevIntent: { fire: true },
  };
  botApplyTurfPaintMechanics(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.08);
  assert.equal(actor.intent.squid, false, 'must not dive into squid while rounds > 0');
  assert.equal(brain._turfHoldKid, true, 'must hold kid form while R-PEN rounds > 0 even when wantPaintNow is false');
});

test('W2 Bamboozler 14: enables useCorridorAim on real paint grid and avoids post-shot squid stutter', () => {
  const G = {
    time: 12,
    level: { bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        out.own = x > 1.5 ? 0.0 : 0.95;
        out.enemy = 0;
        out.empty = 1 - out.own;
        out.n = 1;
        return out;
      },
    },
    match: { mode: 'turf', time: 110 },
  };
  const bamboo = {
    id: 103,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerLight', id: 's3-charger-light', chargeTime: 0.33 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const brain = { t: 12, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  const aimOut = applyChargerTurfPaint(brain, G, bamboo, 1 / 60, makeMove(), true, 0, 0.75, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.35, effEnemy: 0, flankBias: 0 },
  });
  assert.ok(aimOut && Number.isFinite(aimOut.wantYaw), 'Bamboozler enables corridor aimOut on real paint grid');
  assert.ok(aimOut.wantYaw > 0.1, `Bamboozler targets unpainted positive-X corridor, got ${aimOut.wantYaw}`);

  // During 0.10s post-shot cooldown on own ink, stays in kid form (postShotSwimMinCd=0.14 > 0.10s) to stop 3F squid flapping
  bamboo.weaponRunner.cooldown = 0.10;
  bamboo.intent.fire = false;
  bamboo.intent.squid = false;
  applyChargerTurfPaint(brain, G, bamboo, 1 / 60, makeMove(), true, 0, 0.68, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(bamboo.intent.squid, false, 'Bamboozler avoids 3F squid flapping during 6F post-shot cooldown');
});

test('W1 Scoped chargers: longLineInkMin no longer deadlocks below swimRefillResume and allows full-charge turf lines', async () => {
  const { getWeaponTurfOverride } = await import('../runtime/bot-ai-weapon-turf-overrides.mjs');
  const G = {
    time: 15,
    level: { bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        out.own = 0.0;
        out.enemy = 0.0;
        out.empty = 1.0;
        out.n = 1;
        return out;
      },
    },
    match: { mode: 'turf', time: 100 },
  };

  for (const [id, src, arch, resumeInk] of [
    ['s3-charger-normalscope', 'WeaponChargerNormalScope', 'standardScope', CHARGER_PAINT_TUNING.standardScope.swimRefillResume],
    ['s3-charger-longscope', 'WeaponChargerLongScope', 'longScope', CHARGER_PAINT_TUNING.longScope.swimRefillResume],
  ]) {
    const ov = getWeaponTurfOverride({ id });
    if (ov && Number.isFinite(ov.longLineInkMin)) {
      assert.ok(ov.longLineInkMin < resumeInk, `${id} override longLineInkMin (${ov.longLineInkMin}) must be < swimRefillResume (${resumeInk})`);
    }
    const actor = {
      id: 104,
      team: 0,
      groundTeam: 1,
      pos: { x: 0, y: 0, z: 0 },
      aimYaw: 0,
      weapon: { sourceMainActor: src, id, scoped: true, chargeTime: arch === 'longScope' ? 1.53 : 1.0 },
      weaponRunner: { charging: false, charge: 0, cooldown: 0 },
      intent: { fire: false, squid: false },
    };
    const brain = { t: 15, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
    applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, resumeInk, {
      pitchReady: true,
      wantPaintNow: true,
      cache: { effOwn: 0.2, effEnemy: 0, flankBias: 0 },
    });
    assert.equal(actor.intent.fire, true, `${id} starts paint charge at swimRefillResume (${resumeInk})`);
    assert.ok(brain._chargerActiveTargetCharge >= 0.999, `${id} upgrades to 1.00 full line right after refill resume, got ${brain._chargerActiveTargetCharge}`);
  }
});

test('W1/W2 Combat: maxHold deadlock escape releases stuck charge and 60+40 combo preserves mid-charge / chains follow-up', () => {
  // 1. maxHold deadlock escape: off > tightTol * 2.2 must still release after extended hold instead of dying zoomed-in
  const scopeActor = {
    id: 105,
    alive: true,
    groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerLongScope', id: 's3-charger-longscope', scoped: true, rangeMax: 33 },
    weaponRunner: { cooldown: 0, charging: true, charge: 1.0 },
    intent: { fire: true, squid: false },
  };
  const scopeBrain = { seeTimer: 2, react: 0, strafeS: 0.5, _weakChargeHold: 0 };
  const ctxFar = {
    family: 'charger', dist: 20, range: 31, dx: 0, dz: 20,
    enemyVisible: true, aimed: false, off: 0.12, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.12, wantPitch: 0,
  };
  for (let i = 0; i < 60; i++) {
    applyChargerCombat(scopeBrain, {}, scopeActor, 1 / 60, makeMove(), ctxFar);
    if (!scopeActor.intent.fire) break;
  }
  assert.equal(scopeActor.intent.fire, false, 'maxHold deadlock escape releases full charge even when off > tightTol * 2.2');

  // 2. Close-range charge hysteresis + 60+40 combo: mid-charge >= 0.62 holds for 1-shot splat; fresh close intercept uses >= 0.56 + tap follow-up
  const stdScope = {
    id: 106,
    alive: true,
    groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerNormalScope', id: 's3-charger-normalscope', scoped: true, rangeMax: 26.5 },
    weaponRunner: { cooldown: 0, charging: true, charge: 0.65 },
    intent: { fire: true, squid: false },
  };
  applyChargerCombat({ seeTimer: 2, react: 0, strafeS: 0.5 }, {}, stdScope, 1 / 60, makeMove(), {
    family: 'charger', dist: 8.5, range: 26.5, dx: 0, dz: 8.5,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(stdScope.intent.fire, true, 'holds already-charged >= 0.62 shot in close range instead of dumping weak half-charge');

  // Fresh close-range opener -> 2nd shot follows up quickly
  assert.ok(CHARGER_COMBAT_TUNING.standardScope.closeCharge >= 0.56, 'standardScope closeCharge reaches 60+ dmg for 60+40 2-tap');
  assert.ok(CHARGER_COMBAT_TUNING.longScope.closeCharge >= 0.56, 'longScope closeCharge reaches 60+ dmg for 60+40 2-tap');
});

test('Round 2 microRefill safety: always halts on own ink to prevent dry-ground drift and sets form bypass', () => {
  const G = { match: { mode: 'turf', time: 90 } };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, _chargerMicroRefill: true, _pathRemaining: () => 8.0 };
  const actor = {
    id: 107,
    groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerNormal', id: 'charger', chargeTime: 1.0 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };

  // On own ink + wantMove=true -> zeroes move safely to stay submerged on own ink while refilling
  const moveOnInk = makeMove(0, 1);
  applyChargerTurfPaint(brain, G, actor, 1 / 60, moveOnInk, true, 0, 0.30, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { multiActive: true, nearOwn: 0.80 },
  });
  assert.equal(actor.intent.squid, true);
  assert.equal(actor._s3BotFormIntentBypass, true);
  assert.equal(Math.hypot(moveOnInk.x, moveOnInk.z), 0, 'micro-refill halts movement safely on own ink');

  // Unsafe nearOwn < 0.55 -> zeroes move safely to avoid drifting onto dry ground
  const moveUnsafe = makeMove(0, 1);
  applyChargerTurfPaint(brain, G, actor, 1 / 60, moveUnsafe, true, 0, 0.30, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { multiActive: true, nearOwn: 0.20 },
  });
  assert.equal(Math.hypot(moveUnsafe.x, moveUnsafe.z), 0, 'halts movement during micro-refill when nearOwn < 0.55');

  // wantMove=false -> zeroes move safely
  const moveIdle = makeMove(0, 1);
  applyChargerTurfPaint(brain, G, actor, 1 / 60, moveIdle, false, 0, 0.30, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(Math.hypot(moveIdle.x, moveIdle.z), 0, 'halts movement during micro-refill when wantMove is false');
});

test('Isolation contract: quick (Classic Squiffer) and keeper (Goo Tuber) remain 100% untouched', async () => {
  const { getWeaponTurfOverride } = await import('../runtime/bot-ai-weapon-turf-overrides.mjs');
  // Snapshot invariants on tuning tables
  assert.equal(CHARGER_PAINT_TUNING.quick.tapCharge, 0.03);
  assert.equal(CHARGER_PAINT_TUNING.quick.fullDistThresh, 8.5);
  assert.equal(CHARGER_COMBAT_TUNING.quick.allowJumpCharge, true);
  assert.equal(CHARGER_COMBAT_TUNING.quick.keepMaxLost, 0.75);

  assert.equal(CHARGER_PAINT_TUNING.keeper.tapCharge, 0.02);
  assert.equal(CHARGER_PAINT_TUNING.keeper.fullDistThresh, 99.0);
  assert.equal(CHARGER_COMBAT_TUNING.keeper.midLethalCharge, 0.74);
  assert.equal(CHARGER_COMBAT_TUNING.keeper.keepMaxLost, 2.80);
  assert.equal(CHARGER_COMBAT_TUNING.keeper.keepMinCharge, 0.45);

  // Goo Tuber keeps useCorridorAim disabled (returns null aimOut even on real paint grid)
  const G = {
    time: 10,
    level: { bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
    paint: { grid: {}, regionStats(x, y, z, r, t, out) { out.own = 0; out.enemy = 0; out.empty = 1; out.n = 1; return out; } },
    match: { mode: 'turf', time: 100 },
  };
  const keeper = {
    id: 108,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerKeeper', id: 's3-charger-keeper', chargeTime: 1.18 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const aimOut = applyChargerTurfPaint({ t: 10, _turfPaintLatch: true, _turfPaintValidated: true }, G, keeper, 1 / 60, makeMove(), true, 0, 0.80, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(aimOut, null, 'keeper must keep corridor aim disabled');
  assert.ok(getWeaponTurfOverride({ id: 's3-charger-quick' }) !== undefined);
});

test('W2 R-PEN 5H: does not skip _pencilQueueIdx while loadedRounds > 0 and cooldown > 0', () => {
  const G = {
    time: 25,
    level: { bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        out.own = 0.0;
        out.enemy = 0.0;
        out.empty = 1.0;
        out.n = 1;
        return out;
      },
    },
    match: { mode: 'turf', time: 110 },
  };
  const pencil = {
    id: 109,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: -0.64,
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', chargeTime: 1.2 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
  };
  const brain = { t: 25, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };

  // Pre-charge scan builds 5-ray queue, then full-charge release fires shot 1 and advances queue to index 1
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85, {
    pitchReady: true, wantPaintNow: true, cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
  });
  pencil.weaponRunner.charging = true;
  pencil.weaponRunner.charge = 1.0;
  pencil.intent.fire = true;
  pencil._prevIntent.fire = true;
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.48, {
    pitchReady: true, wantPaintNow: true, cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
  });
  assert.equal(brain._pencilQueueIdx, 1, 'advances to queue index 1 after shot 1');
  const expectedShot2Yaw = brain._pencilYaws[1];

  // Simulate 15 frames (0.25s) of PostDelayFrame cooldown while rounds=4
  pencil.weaponRunner.charging = false;
  pencil.weaponRunner.charge = 0;
  pencil.weaponRunner.catalogState.rounds = 4;
  for (let f = 0; f < 15; f++) {
    pencil.weaponRunner.cooldown = (15 - f) / 60;
    pencil.intent.fire = false;
    pencil._prevIntent.fire = false;
    const aim = applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.48, {
      pitchReady: true, wantPaintNow: true, cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
    });
    assert.equal(pencil.intent.fire, false, `frame ${f}: does not fire during cooldown`);
    assert.equal(pencil.intent.squid, false, `frame ${f}: preserves magazine in kid form`);
    assert.equal(brain._pencilQueueIdx, 1, `frame ${f}: _pencilQueueIdx must not advance while cooldown > 0`);
    assert.ok(aim && Math.abs(aim.wantYaw - expectedShot2Yaw) < 1e-6, `frame ${f}: holds aim on queued shot 2 yaw`);
  }

  // Once cooldown reaches 0, press frame keeps queue locked on shot 2 yaw until round is consumed
  pencil.weaponRunner.cooldown = 0;
  const fireAim = applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.48, {
    pitchReady: true, wantPaintNow: true, cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
  });
  assert.equal(pencil.intent.fire, true, 'presses fire for shot 2 once cooldown finishes');
  assert.equal(brain._pencilQueueIdx, 1, 'holds _pencilQueueIdx at 1 on press frame so release stays aimed at shot 2');
  assert.ok(fireAim && Math.abs(fireAim.wantYaw - expectedShot2Yaw) < 1e-6, 'aims shot 2 at expected queued yaw');
  // Release consumes round (rounds 4 -> 3) and advances queue to index 2 on next tick
  pencil.weaponRunner.catalogState.rounds = 3;
  pencil.weaponRunner.cooldown = 15 / 60;
  pencil.intent.fire = false;
  pencil._prevIntent.fire = false;
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.48, {
    pitchReady: true, wantPaintNow: true, cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
  });
  assert.equal(brain._pencilQueueIdx, 2, 'advances _pencilQueueIdx to 2 after shot 2 is consumed');
});

// V1/V2/V3 Swarm Round 1 regression tests:
// high-ground elevation corridor scan, V2 wall hard-cut & long-vision pre-charge / salvage,
// V3 R-PEN wall-remap / move-refill / bridge cooldown & Bamboozler 0-frame pause.

test('V2 High-ground corridor scan: resolves lower-plaza groundY within <=5 regionStats and produces drop pitch', () => {
  let statsCalls = 0;
  const G = {
    time: 30,
    level: {
      bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 },
      groundHeight(x, z, _fromY) {
        return z > 4 ? 0.0 : 4.0;
      },
    },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        statsCalls++;
        // Lower plaza exists only around y = 0 (mirrors paint.js +/-2.5m filter)
        if (Math.abs(y - 0.0) <= 2.5 && z > 4) {
          out.own = 0.0;
          out.enemy = 0.0;
          out.empty = 1.0;
          out.n = 4;
        } else {
          out.own = 0;
          out.enemy = 0;
          out.empty = 0;
          out.n = 0;
        }
        return out;
      },
    },
    match: { mode: 'turf', time: 110 },
  };
  const actor = {
    id: 201,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 4.0, z: 0 },
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerLongScope', id: 's3-charger-longscope', scoped: true, chargeTime: 1.53 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const brain = { t: 30, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  const aimOut = applyChargerTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.85, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.2, effEnemy: 0, flankBias: 0 },
  });
  assert.ok(statsCalls <= 5, `corridor scan must stay <= 5 regionStats, got ${statsCalls}`);
  assert.ok(aimOut && Number.isFinite(aimOut.wantPitch), 'returns valid aimOut from high ground');
  assert.ok(aimOut.wantPitch < -0.10, `expected downward drop pitch toward lower plaza, got ${aimOut.wantPitch}`);
  assert.ok(brain._chargerTargetLen >= 13.0, `detected long unpainted lower plaza, got ${brain._chargerTargetLen}`);
  assert.ok(brain._chargerActiveTargetCharge >= 0.999, 'upgrades to 1.00 full charge toward lower plaza');
});

test('V2 Wall hard-cut (<3.5m only) & ADV baseline aimBlend invariant', () => {
  // ADV invariant: aimBlend must remain strictly at baseline 08632b1cf values
  assert.equal(CHARGER_COMBAT_TUNING.standard.aimBlend, 0.45);
  assert.equal(CHARGER_COMBAT_TUNING.standardScope.aimBlend, 0.40);
  assert.equal(CHARGER_COMBAT_TUNING.long.aimBlend, 0.44);
  assert.equal(CHARGER_COMBAT_TUNING.longScope.aimBlend, 0.38);

  // 1. Nose-to-wall (<3.5m across all 5 rays) -> swims out instead of shooting wall
  const makeWallG = (wallDist) => ({
    time: 32,
    level: { bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 } },
    physics: {
      raycast(_orig, _dir, _maxD, out) {
        out.hit = true;
        out.dist = wallDist;
        return out;
      },
    },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        out.own = 0.0;
        out.enemy = 0.0;
        out.empty = 1.0;
        out.n = 1;
        return out;
      },
    },
    match: { mode: 'turf', time: 100 },
  });
  const actor = {
    id: 202,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerNormalScope', id: 's3-charger-normalscope', scoped: true, chargeTime: 1.0 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const brainBlocked = { t: 32, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  applyChargerTurfPaint(brainBlocked, makeWallG(2.8), actor, 1 / 60, makeMove(0, 1), true, 0, 0.85, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.2, effEnemy: 0, flankBias: 0 },
  });
  assert.equal(brainBlocked._chargerCorridorBlocked, true, 'marks corridor blocked only when nose-to-wall (<3.5m)');
  assert.equal(actor.intent.fire, false, 'does not shoot into nose-to-wall');
  assert.equal(actor.intent.squid, true, 'swims out of wall-blocked angle on own ink');

  // 2. Narrow corridor (5.5m to obstacle) -> must still paint instead of stalling in squid
  actor.intent.fire = false;
  actor.intent.squid = false;
  const brainNarrow = { t: 33, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  applyChargerTurfPaint(brainNarrow, makeWallG(5.5), actor, 1 / 60, makeMove(0, 1), true, 0, 0.85, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.2, effEnemy: 0, flankBias: 0 },
  });
  assert.equal(brainNarrow._chargerCorridorBlocked, false, 'does not block painting in 5.5m narrow corridors');
  assert.equal(actor.intent.fire, true, 'continues painting narrow corridors');
});

test('V2 Long-vision pre-charge (28.5-35m), scoped proactive disengage, and charge-to-paint salvage', () => {
  // 1. Pre-charge just outside 31.05m reach when V1 long vision spots enemy at 32.0m (<= 1.05x effRange)
  const lsActor = {
    id: 203,
    alive: true,
    hp: 100,
    groundTeam: 1,
    aimYaw: 0.2,
    weapon: { sourceMainActor: 'WeaponChargerLongScope', id: 's3-charger-longscope', scoped: true, rangeMax: 31.05 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const lsBrain = { seeTimer: 2, react: 0, strafeS: 0.5 };
  applyChargerCombat(lsBrain, {}, lsActor, 1 / 60, makeMove(), {
    family: 'charger', dist: 32.0, range: 27.95, dx: 0, dz: 32.0,
    enemyVisible: true, aimed: false, off: 0.05, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.05, wantPitch: 0,
  });
  assert.equal(lsActor.intent.fire, true, 'starts pre-charge when enemy is spotted at 32m');
  assert.equal(lsActor.intent.squid, false);

  // A stationary enemy outside shot range must not strand a charged scope.
  lsActor.weaponRunner.charging = true;
  lsActor.weaponRunner.charge = 1;
  const approach = makeMove(0, 1);
  applyChargerCombat(lsBrain, {}, lsActor, 1 / 60, approach, {
    family: 'charger', dist: 32, range: 27.95, dx: 0, dz: 32,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.ok(approach.z > 0, 'charged scope retains approach outside actual reach');
  assert.equal(lsActor.intent.fire, true, 'holds rather than shooting outside range');

  // 2. Scoped close-rush disengage. 2026-12-11: the HP<85-within-13m rule was replaced for
  // anchor chargers by a reach-based break-off (bot-ai-charger.mjs ANCHOR_CHARGER_IDS): the
  // remembered Splattershot reach is 12.9 x 0.72 = 9.29 m, so at 11.5 m the scope now opens
  // with a charge (the shooter hits 5-12% of its volleys there) and only breaks off inside
  // the reach. Both halves are asserted.
  const shooterTarget = { weapon: { id: 'shooter', kind: 'shooter', family: 'shooter', range: 12.9 } };
  const outsideActor = {
    id: 203,
    alive: true,
    hp: 75,
    groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerNormalScope', id: 's3-charger-normalscope', scoped: true, rangeMax: 26.04 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  applyChargerCombat({ target: shooterTarget, seeTimer: 2, react: 0, strafeS: 0.5 }, {}, outsideActor, 1 / 60, makeMove(), {
    family: 'charger', dist: 11.5, range: 23.4, dx: 0, dz: 11.5,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(outsideActor.intent.fire, true, 'opens with a charge outside the remembered shooter reach');
  assert.equal(outsideActor.intent.squid, false);
  const nsActor = {
    id: 204,
    alive: true,
    hp: 75,
    groundTeam: 1,
    weapon: { sourceMainActor: 'WeaponChargerNormalScope', id: 's3-charger-normalscope', scoped: true, rangeMax: 26.04 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const nsMove = makeMove();
  applyChargerCombat({ target: shooterTarget, seeTimer: 2, react: 0, strafeS: 0.5 }, {}, nsActor, 1 / 60, nsMove, {
    family: 'charger', dist: 8.0, range: 23.4, dx: 0, dz: 8.0,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(nsActor.intent.fire, false, 'does not commit slow scoped charge inside the shooter reach');
  assert.equal(nsActor.intent.squid, true, 'disengages in squid form to restore range advantage');
  assert.ok(nsMove.z < 0, 'retreats away from rushing opponent');

  // 3. Charge-to-paint salvage when LOS expires with high charge >= 0.65
  const salvageActor = {
    id: 205,
    alive: true,
    hp: 100,
    groundTeam: 1,
    aimYaw: 0.35,
    weapon: { sourceMainActor: 'WeaponChargerNormalScope', id: 's3-charger-normalscope', scoped: true, rangeMax: 26.04 },
    weaponRunner: { charging: true, charge: 0.85, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  const salvageAim = applyChargerCombat({ seeTimer: 0.2, lostTimer: 0.60, react: 0, strafeS: 0.5 }, {}, salvageActor, 1 / 60, makeMove(), {
    family: 'charger', dist: 20.0, range: 23.4, dx: 0, dz: 20.0,
    enemyVisible: false, aimed: false, off: 0.1, inkFrac: 0.7,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(salvageActor.intent.fire, false, 'releases high charge on LOS expiry');
  assert.ok(salvageAim && salvageAim.wantPitch === 0.0, 'salvages high charge horizontally onto turf');
});

test('V3 R-PEN 5H wall-remap, move-while-refill, bridge cooldown, and Bamboozler 0-frame pause', () => {
  // 1. R-PEN wall-remap: left 2 rays blocked by wall -> queue avoids blocked rays
  const G = {
    time: 40,
    level: { bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 } },
    physics: {
      raycast(_orig, dir, _maxD, out) {
        if (dir.x < -0.15) {
          out.hit = true;
          out.dist = 3.0;
        } else {
          out.hit = false;
          out.dist = 0;
        }
        return out;
      },
    },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        out.own = 0.0;
        out.enemy = 0.0;
        out.empty = 1.0;
        out.n = 1;
        return out;
      },
    },
    match: { mode: 'turf', time: 110 },
  };
  const pencil = {
    id: 206,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', chargeTime: 1.2 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
  };
  const pBrain = { t: 40, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  applyChargerTurfPaint(pBrain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
  });
  assert.equal(pBrain._pencilQueueLen, 5, 'builds full 5-round queue even with left wall');
  let blockedHits = 0;
  for (let i = 0; i < 5; i++) {
    if (pBrain._pencilYaws[i] < -0.30) blockedHits++;
  }
  assert.equal(blockedHits, 0, `remapped R-PEN queue avoids wall-blocked left rays, got ${Array.from(pBrain._pencilYaws)}`);

  // 2. R-PEN move-while-refill on safe own ink (nearOwn >= 0.72)
  const moveRefill = makeMove(0, 1);
  pBrain._chargerMicroRefill = true;
  applyChargerTurfPaint(pBrain, G, pencil, 1 / 60, moveRefill, true, 0, 0.45, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { multiActive: true, nearOwn: 0.85 },
  });
  assert.equal(pencil.intent.squid, true, 'stays submerged during R-PEN micro-refill');
  assert.ok(Math.hypot(moveRefill.x, moveRefill.z) > 0.5, 'preserves squid swim movement on safe own ink for R-PEN');

  // 3. R-PEN off-ink bridge cooldown prevents rapid tap ping-pong
  pencil.groundTeam = 0;
  pBrain._chargerMicroRefill = false;
  pBrain._pencilBridgeCd = 0;
  applyChargerTurfPaint(pBrain, G, pencil, 1 / 60, makeMove(), true, 0, 0.30, { pitchReady: true, wantPaintNow: true });
  assert.equal(pencil.intent.fire, true, 'fires initial off-ink bridge tap');
  assert.ok(pBrain._pencilBridgeCd > 0.5, 'arms bridge cooldown');
  pencil.intent.fire = false;
  applyChargerTurfPaint(pBrain, G, pencil, 1 / 60, makeMove(), true, 0, 0.30, { pitchReady: true, wantPaintNow: true });
  assert.equal(pencil.intent.fire, false, 'does not spam off-ink bridge tap during cooldown');

  // 4. Bamboozler 14 sets paintPause = 0 on release (zero 1F idle waste)
  const bamboo = {
    id: 207,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerLight', id: 's3-charger-light', chargeTime: 0.33 },
    weaponRunner: { charging: true, charge: 1.0, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  const bBrain = { t: 40, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };
  applyChargerTurfPaint(bBrain, G, bamboo, 1 / 60, makeMove(), true, 0, 0.75, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.2, effEnemy: 0, flankBias: 0 },
  });
  assert.equal(bamboo.intent.fire, false, 'releases Bamboozler full charge');
  assert.equal(bBrain.paintPause, 0, 'Bamboozler eliminates 0.015s post-release paintPause');
});

// m7 F2 (p4fix): longScope close-disengage must not overwrite the move vector
// when water is behind the actor or navigation owns the move (preserveNav).
test('p4fix F2: longScope disengage respects near-water and preserveMove', () => {
  const baseActor = () => ({
    id: 92, hp: 40, groundTeam: 0, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-charger-longscope', sourceMainActor: 'WeaponChargerLongScope', scoped: true, rangeMax: 33 },
    intent: { fire: true, squid: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    _prevIntent: { fire: false },
  });
  const baseCtx = () => ({ family: 'charger', dist: 8, range: 28, dx: 0, dz: 8,
    enemyVisible: true, aimed: true, off: 0, inkFrac: 0.7,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0 });

  // Near water behind: move must be left untouched (disengage still cancels fire).
  {
    const actor = baseActor();
    const brain = { seeTimer: 2, react: 0, strafeS: 0.5, _nearWater: () => true };
    const move = makeMove(0.3, 0.5);
    applyChargerCombat(brain, {}, actor, 1 / 60, move, baseCtx());
    assert.equal(actor.intent.fire, false, 'disengage still cancels fire near water');
    assert.equal(move.x, 0.3, 'near water: move.x must not be overwritten');
    assert.equal(move.z, 0.5, 'near water: move.z must not be overwritten');
  }
  // preserveMove (navigation owns move): must be left untouched.
  {
    const actor = baseActor();
    const brain = { seeTimer: 2, react: 0, strafeS: 0.5, _nearWater: () => false };
    const move = makeMove(0.3, 0.5);
    const ctx = baseCtx(); ctx.preserveMove = true;
    applyChargerCombat(brain, {}, actor, 1 / 60, move, ctx);
    assert.equal(actor.intent.fire, false, 'disengage still cancels fire under preserveMove');
    assert.equal(move.x, 0.3, 'preserveMove: move.x must not be overwritten');
    assert.equal(move.z, 0.5, 'preserveMove: move.z must not be overwritten');
  }
  // Control: no water / no preserveNav -> backward disengage overwrites move as before.
  {
    const actor = baseActor();
    const brain = { seeTimer: 2, react: 0, strafeS: 0.5, _nearWater: () => false };
    const move = makeMove(0.3, 0.5);
    applyChargerCombat(brain, {}, actor, 1 / 60, move, baseCtx());
    assert.equal(actor.intent.fire, false);
    assert.ok(move.z < 0, `control: move overwritten backward, got z=${move.z}`);
  }
});

// m2 review F1 (p4fix2): the site2 (2a fallback) longScope disengage exclusion
// must mirror the full site1 guard (clearLos && inThreatRange && inkFrac>0.06).
// At inkFrac<=0.06 the site1 engagement block is skipped, so site2 must still
// disengage (pre-dedup behavior), while respecting water/preserveNav (I2).
test('p4fix2 F1: longScope fallback disengages in inkFrac<=0.06 band, respecting water/preserveNav', () => {
  const baseActor = () => ({
    id: 93, hp: 40, groundTeam: 0, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-charger-longscope', sourceMainActor: 'WeaponChargerLongScope', scoped: true, rangeMax: 33 },
    intent: { fire: true, squid: false },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    _prevIntent: { fire: false },
  });
  const baseCtx = (inkFrac) => ({ family: 'charger', dist: 8, range: 28, dx: 0, dz: 8,
    enemyVisible: true, aimed: true, off: 0, inkFrac,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0 });

  // A. clearLos + inThreatRange but inkFrac<=0.06: site1 skipped, site2 must disengage.
  {
    const actor = baseActor();
    const brain = { seeTimer: 2, react: 0, strafeS: 0.5, _nearWater: () => false };
    const move = makeMove(0.3, 0.5);
    applyChargerCombat(brain, {}, actor, 1 / 60, move, baseCtx(0.03));
    assert.equal(actor.intent.fire, false, 'ink<=0.06 band: fallback disengage must cancel fire');
    assert.ok(move.z < 0, `ink<=0.06 band: fallback disengage must overwrite move backward, got z=${move.z}`);
  }
  // B. Same band near water: fire cancelled, move untouched (site2 water guard, I2).
  {
    const actor = baseActor();
    const brain = { seeTimer: 2, react: 0, strafeS: 0.5, _nearWater: () => true };
    const move = makeMove(0.3, 0.5);
    applyChargerCombat(brain, {}, actor, 1 / 60, move, baseCtx(0.03));
    assert.equal(actor.intent.fire, false, 'site2 near water: fire still cancelled');
    assert.equal(move.x, 0.3, 'site2 near water: move.x untouched');
    assert.equal(move.z, 0.5, 'site2 near water: move.z untouched');
  }
  // C. Same band under preserveMove: fire cancelled, move untouched (site2 nav guard, I2).
  {
    const actor = baseActor();
    const brain = { seeTimer: 2, react: 0, strafeS: 0.5, _nearWater: () => false };
    const move = makeMove(0.3, 0.5);
    const ctx = baseCtx(0.03); ctx.preserveMove = true;
    applyChargerCombat(brain, {}, actor, 1 / 60, move, ctx);
    assert.equal(actor.intent.fire, false, 'site2 preserveMove: fire still cancelled');
    assert.equal(move.x, 0.3, 'site2 preserveMove: move.x untouched');
    assert.equal(move.z, 0.5, 'site2 preserveMove: move.z untouched');
  }
  // D. Gap case retained: not clearLos (seeTimer<=1), normal ink -> site2 disengages.
  {
    const actor = baseActor();
    const brain = { seeTimer: 0.5, react: 0, strafeS: 0.5, _nearWater: () => false };
    const move = makeMove(0.3, 0.5);
    applyChargerCombat(brain, {}, actor, 1 / 60, move, baseCtx(0.5));
    assert.equal(actor.intent.fire, false, 'gap case (seeTimer<=1): fallback disengage cancels fire');
    assert.ok(move.z < 0, `gap case: move overwritten backward, got z=${move.z}`);
  }
});
