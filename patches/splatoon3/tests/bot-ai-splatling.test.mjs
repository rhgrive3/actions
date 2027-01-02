import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SPLATLING_ARCHETYPES,
  resolveSplatlingArchetype,
  applySplatlingTurfPaint,
  applySplatlingCombat,
} from '../runtime/bot-ai-splatling.mjs';
import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';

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

function makeActor({ id = 1, weapon, wr = {}, groundTeam = 1 } = {}) {
  return {
    id,
    groundTeam,
    weapon,
    weaponRunner: {
      charging: false,
      streaming: false,
      charge: 0,
      cooldown: 0,
      burstFrac: 0,
      ...wr,
    },
    intent: { fire: false, squid: false, jump: false },
  };
}

test('resolveSplatlingArchetype accurately classifies all 6 Splatoon 3 splatlings and fallback', () => {
  assert.equal(resolveSplatlingArchetype({ id: 's3-spinner-quick' }), SPLATLING_ARCHETYPES.quick);
  assert.equal(resolveSplatlingArchetype({ id: 'splatling' }), SPLATLING_ARCHETYPES.standard);
  assert.equal(resolveSplatlingArchetype({ id: 's3-spinner-hyper' }), SPLATLING_ARCHETYPES.hyper);
  assert.equal(resolveSplatlingArchetype({ id: 's3-spinner-downpour' }), SPLATLING_ARCHETYPES.downpour);
  assert.equal(resolveSplatlingArchetype({ id: 's3-spinner-serein' }), SPLATLING_ARCHETYPES.serein);
  assert.equal(resolveSplatlingArchetype({ id: 's3-spinner-hypershort' }), SPLATLING_ARCHETYPES.hypershort);

  assert.equal(resolveSplatlingArchetype({ sourceMainActor: 'WeaponSpinnerQuick' }), SPLATLING_ARCHETYPES.quick);
  assert.equal(resolveSplatlingArchetype({ sourceMainActor: 'WeaponSpinnerStandard' }), SPLATLING_ARCHETYPES.standard);
  assert.equal(resolveSplatlingArchetype({ sourceMainActor: 'WeaponSpinnerHyper' }), SPLATLING_ARCHETYPES.hyper);
  assert.equal(resolveSplatlingArchetype({ sourceMainActor: 'WeaponSpinnerDownpour' }), SPLATLING_ARCHETYPES.downpour);
  assert.equal(resolveSplatlingArchetype({ sourceMainActor: 'WeaponSpinnerSerein' }), SPLATLING_ARCHETYPES.serein);
  assert.equal(resolveSplatlingArchetype({ sourceMainActor: 'WeaponSpinnerHyperShort' }), SPLATLING_ARCHETYPES.hypershort);

  assert.equal(resolveSplatlingArchetype({ id: 'custom-ballpoint-kit' }), SPLATLING_ARCHETYPES.downpour);
  assert.equal(resolveSplatlingArchetype(null), SPLATLING_ARCHETYPES.standard);
});

test('standard splatling paint contract: all 5 non-Ballpoint splatlings hold spin up to >= 0.88 across shots', () => {
  const G = { match: { mode: 'turf', time: 120 } };
  const standardIds = [
    's3-spinner-quick',
    'splatling',
    's3-spinner-hyper',
    's3-spinner-serein',
    's3-spinner-hypershort',
  ];

  for (const weaponId of standardIds) {
    const brain = { _turfPaintLatch: true, _turfPaintValidated: true, sweep: 0, t: 0 };
    const actor = makeActor({
      id: 7,
      weapon: { id: weaponId, catalogRecord: { family: 'splatling' } },
      wr: { charging: true, charge: 0.87, cooldown: 0 },
    });

    for (let shot = 0; shot < 8; shot++) {
      brain._splatlingShotCount = shot;
      actor.weaponRunner.charge = 0.87;
      actor.intent.fire = false;
      applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.80, {
        pitchReady: true,
        wantPaintNow: true,
      });
      assert.equal(actor.intent.fire, true, `${weaponId} shot ${shot} must NOT release at 0.87 (< 0.88 contract)`);

      actor.weaponRunner.charge = 1.0;
      applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.80, {
        pitchReady: true,
        wantPaintNow: true,
      });
      assert.equal(actor.intent.fire, false, `${weaponId} shot ${shot} releases at full spin`);
    }
  }
});

test('Ballpoint Splatling paint contract: releases in short-range mode (~0.24) and supports bounded short-mode recharge', () => {
  const G = { match: { mode: 'turf', time: 120 } };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, sweep: 0, t: 0 };
  const actor = makeActor({
    id: 3,
    weapon: { id: 's3-spinner-downpour', sourceMainActor: 'WeaponSpinnerDownpour' },
    wr: { charging: true, charge: 0.18, cooldown: 0 },
  });

  // Below ~0.24: keeps spinning
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.80, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(actor.intent.fire, true, 'Ballpoint holds charge below short-range threshold');

  // At 0.27: releases in short-range mode
  actor.weaponRunner.charge = 0.27;
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.80, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(actor.intent.fire, false, 'Ballpoint releases around 0.24 short-range paint contract');

  // Near the end of the 0.50s short-range stream with healthy ink: triggers bounded recharge
  actor.weaponRunner.charging = false;
  actor.weaponRunner.streaming = true;
  actor.weaponRunner.catalogState = { stream: 1, streamElapsed: 0.46, streamTime: 0.65 };
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.75, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(actor.intent.fire, true, 'Ballpoint recharges near 0.50s boundary to maintain short-range paint');
  assert.ok(brain._splatlingRechargeCd > 0, 'recharge sets cooldown to prevent infinite recharge loop');

  // Immediately next frame while cooldown active: does not spam recharge
  actor.intent.fire = false;
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.75, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(actor.intent.fire, false, 'cooldown prevents back-to-back recharge spam');
});

test('pitchReady=false contract: holds spin until aimPitch recovers from floor-paint', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: false };
  const actor = makeActor({
    weapon: { catalogRecord: { family: 'splatling' }, id: 'splatling' },
    wr: { charging: true, charge: 0.95, cooldown: 0 },
  });

  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.80, {
    pitchReady: false,
    wantPaintNow: false,
  });
  assert.equal(actor.intent.fire, true, 'splatling holds spin when pitchReady is false');

  brain._turfPaintValidated = true;
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.80, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(actor.intent.fire, false, 'splatling releases spin once pitchReady is true');
});

test('Hydra micro-refill hysteresis on own ink and stream-phase lateral strafe', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, sweep: 0, t: 1.0 };
  const actor = makeActor({
    id: 4,
    weapon: { id: 's3-spinner-hyper', sourceMainActor: 'WeaponSpinnerHyper' },
    wr: { charging: false, streaming: false, charge: 0, cooldown: 0 },
    groundTeam: 1,
  });

  // Hydra (35% ink cost) enters micro-refill below 0.34
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.30, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(actor.intent.squid, true, 'Hydra dives into own ink to refill before heavy 35% spin');
  assert.equal(actor.intent.fire, false);

  // Stays in refill until resume threshold (0.64)
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.50, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(actor.intent.squid, true, 'Hydra maintains refill hysteresis until ink recovers');

  // Resumes painting once ink >= 0.64
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.68, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(actor.intent.squid, false);
  assert.equal(actor.intent.fire, true, 'Hydra resumes spinning once ink is replenished');

  // Stream applies lateral strafe to movement vector
  const move = makeMove(0, 1);
  actor.weaponRunner.streaming = true;
  actor.weaponRunner.burstFrac = 0.6;
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, move, true, 0, 0.55, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { flankBias: 0.4 },
  });
  assert.ok(Math.abs(move.x) > 0.05, 'active stream applies lateral strafe painting');
});

test('Hydra & Heavy Edit commit to full charge at mid/long combat for damage / 3F fire-rate bonuses, partial only point-blank', () => {
  const G = { time: 10 };
  for (const weaponId of ['s3-spinner-hyper', 's3-spinner-hypershort']) {
    const brain = { react: 0, strafeS: 0.6, t: 2 };
    const actor = makeActor({
      weapon: { id: weaponId, range: 22 },
      wr: { charging: true, charge: 0.90, cooldown: 0 },
    });

    // Mid range (13m / 22m = 0.59): holds past 0.90 to reach full-charge bonus
    applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
      dist: 13, range: 22, dx: 0, dz: 13,
      enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
    });
    assert.equal(actor.intent.fire, true, `${weaponId} holds past 0.90 at mid range for full-charge bonus`);

    // At 1.0: releases immediately when aimed
    actor.weaponRunner.charge = 1.0;
    applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
      dist: 13, range: 22, dx: 0, dz: 13,
      enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
    });
    assert.equal(actor.intent.fire, false, `${weaponId} releases at 1.0 full charge`);

    // Point-blank emergency (5m / 22m = 0.23): releases quick partial charge and kites backward
    const move = makeMove(0, 1);
    actor.weaponRunner.charge = 0.48;
    applySplatlingCombat(brain, G, actor, 1 / 60, move, {
      dist: 5, range: 22, dx: 0, dz: 5,
      enemyVisible: true, aimed: true, off: 0.04, inkFrac: 0.80,
    });
    assert.equal(actor.intent.fire, false, `${weaponId} uses emergency partial spin when point-blank rushed`);
    assert.ok(move.z < 0, `${weaponId} kites backward when point-blank rushed`);
  }
});

test('Mini Splatling & Heavy Splatling combat: quick partial close duels vs full long-range spins', () => {
  const G = { time: 15 };
  for (const weaponId of ['s3-spinner-quick', 'splatling']) {
    const brain = { react: 0, strafeS: 0.7, t: 1 };
    const actor = makeActor({
      weapon: { id: weaponId, range: 20 },
      wr: { charging: true, charge: 0.48, cooldown: 0 },
    });

    // Close range (7m / 20m = 0.35): releases partial spin quickly
    applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
      dist: 7, range: 20, dx: 0, dz: 7,
      enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.75,
    });
    assert.equal(actor.intent.fire, false, `${weaponId} releases mobile partial spin at close range`);

    // Long range (18m / 20m = 0.90): holds 0.70 until full spin (~0.88)
    actor.weaponRunner.charge = 0.70;
    applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
      dist: 18, range: 20, dx: 0, dz: 18,
      enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.75,
    });
    assert.equal(actor.intent.fire, true, `${weaponId} holds charge at long range for full stream`);
  }
});

test('Ballpoint Splatling combat: short-range close duel + recharge vs long-range pinpoint beam', () => {
  const G = { time: 20 };
  const brain = { react: 0, strafeS: 0.6, t: 3 };
  const actor = makeActor({
    weapon: { id: 's3-spinner-downpour', sourceMainActor: 'WeaponSpinnerDownpour', range: 24 },
    wr: { charging: true, charge: 0.31, cooldown: 0 },
  });

  // Close duel (7m / 24m = 0.29): releases in short-range mode
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
    dist: 7, range: 24, dx: 0, dz: 7,
    enemyVisible: true, aimed: true, off: 0.04, inkFrac: 0.80,
  });
  assert.equal(actor.intent.fire, false, 'Ballpoint releases quick short-range burst at close range');

  // Far duel (20m / 24m = 0.83): holds 0.55 to reach long-range beam charge
  actor.weaponRunner.charge = 0.55;
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
    dist: 20, range: 24, dx: 0, dz: 20,
    enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.80,
  });
  assert.equal(actor.intent.fire, true, 'Ballpoint charges deep for long-range combat');

  // Long-range stream tail recharge is disabled for Ballpoint under current runtime
  // (recharging resets streamElapsed back into short-range mode; re-enable once runtime preserves long-range).
  actor.weaponRunner.charging = false;
  actor.weaponRunner.streaming = true;
  actor.weaponRunner.catalogState = { stream: 1, streamElapsed: 2.7, streamTime: 3.0 };
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
    dist: 20, range: 24, dx: 0, dz: 20,
    enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.70,
  });
  assert.equal(actor.intent.fire, false, 'Ballpoint finishes long-range stream instead of self-resetting to short mode');

  // Close-range short-mode sustain recharge near 0.50s stays active
  brain._splatlingRechargeCd = 0;
  actor.weaponRunner.catalogState = { stream: 1, streamElapsed: 0.46, streamTime: 3.0 };
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
    dist: 8, range: 24, dx: 0, dz: 8,
    enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.70,
  });
  assert.equal(actor.intent.fire, true, 'Ballpoint retains close-range short-mode sustain recharge');
});

test('Nautilus 47 combat: Charge Keep on LOS break, ambush pop-out, and bounded mid-stream recharge', () => {
  const G = { time: 25 };
  const brain = { react: 0, lostTimer: 0.20, strafeS: 0.6, t: 4 };
  const actor = makeActor({
    weapon: { id: 's3-spinner-serein', sourceMainActor: 'WeaponSpinnerSerein', range: 18 },
    wr: { charging: true, charge: 0.82, cooldown: 0 },
    groundTeam: 1,
  });

  // Enemy breaks LOS while charging on own ink -> enters Charge Keep (fire=true, squid=true)
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
    dist: 12, range: 18, dx: 0, dz: 12,
    enemyVisible: false, aimed: false, off: 0.5, inkFrac: 0.70,
  });
  assert.equal(actor.intent.fire, true, 'Nautilus holds fire for Charge Keep');
  assert.equal(actor.intent.squid, true, 'Nautilus dives into squid Charge Keep when LOS breaks');

  // Enemy reappears while stored charge is active -> pops out of squid to attack
  actor.weaponRunner.charging = false;
  actor.weaponRunner.catalogState = { stored: { frames: 62, paid: 12, remaining: 2.5 } };
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
    dist: 11, range: 18, dx: 0, dz: 11,
    enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.70,
  });
  assert.equal(actor.intent.squid, false, 'Nautilus pops out of squid when target appears in range');
  assert.equal(actor.intent.fire, true, 'Nautilus resumes stored charge on pop-out');

  // Mid-stream tail recharge when target stays visible
  actor.weaponRunner.catalogState = { stream: 1, streamElapsed: 1.75, streamTime: 2.0 };
  actor.weaponRunner.streaming = true;
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
    dist: 11, range: 18, dx: 0, dz: 11,
    enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.60,
  });
  assert.equal(actor.intent.fire, true, 'Nautilus recharges near stream tail when enemy is visible');
});

test('integrity & lightweight performance: no weapon/aimError mutation, no wall-hack firing, O(1) hot path', () => {
  const G = { match: { mode: 'turf', time: 90 }, time: 12 };
  const frozenWeapon = Object.freeze({
    id: 'splatling',
    sourceMainActor: 'WeaponSpinnerStandard',
    range: 21,
  });
  const brain = {
    _turfPaintLatch: true,
    _turfPaintValidated: true,
    aimError: 0.14,
    react: 0,
    lostTimer: 0.9,
    sweep: 0,
    t: 0,
  };
  const actor = makeActor({ weapon: frozenWeapon, wr: { charging: false, streaming: false, charge: 0, cooldown: 0 } });
  const move = makeMove(0, 1);

  // Wall-hack check: enemy not visible -> must NOT start firing
  const ret = applySplatlingCombat(brain, G, actor, 1 / 60, move, {
    dist: 10, range: 21, dx: 0, dz: 10,
    enemyVisible: false, aimed: true, off: 0.0, inkFrac: 0.90,
  });
  assert.equal(ret, null, 'combat returns null to preserve native aimError pipeline');
  assert.equal(actor.intent.fire, false, 'must not open fire when enemy is behind cover');
  assert.equal(brain.aimError, 0.14, 'aimError is never modified');

  // Hot-path performance & NaN safety over 6000 frames
  const t0 = performance.now();
  for (let i = 0; i < 6000; i++) {
    brain.t = i / 60;
    actor.weaponRunner.charging = (i % 3) === 1;
    actor.weaponRunner.streaming = (i % 3) === 2;
    actor.weaponRunner.charge = (i % 100) / 100;
    applySplatlingTurfPaint(brain, G, actor, 1 / 60, move, true, 0.2, 0.75, {
      pitchReady: true,
      wantPaintNow: true,
    });
    applySplatlingCombat(brain, G, actor, 1 / 60, move, {
      dist: 12, range: 21, dx: 3, dz: 11.6,
      enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.75,
    });
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(Number.isFinite(move.x) && Number.isFinite(move.z), 'movement stays finite');
  assert.ok(elapsedMs < 200, `6000 paint+combat ticks should stay lightweight (< 200ms), got ${elapsedMs.toFixed(2)}ms`);
});

test('guards specialActive, it.sub, it.special, superJumpState, and climbing against input conflicts', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const weapon = { id: 'splatling', sourceMainActor: 'WeaponSpinnerStandard', range: 21 };

  // specialActive: must not overwrite fire/squid
  const spActor = makeActor({ id: 21, weapon, wr: { charging: false, streaming: false } });
  spActor.alive = true;
  spActor.specialActive = true;
  spActor.intent.fire = true;
  applySplatlingTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true }, G, spActor, 1 / 60, makeMove(), true, 0, 0.2, { pitchReady: true, wantPaintNow: true });
  assert.equal(spActor.intent.fire, true);
  assert.equal(spActor.intent.squid, false);

  // it.sub & it.special: clear fire, do not set squid
  for (const flag of ['sub', 'special']) {
    const act = makeActor({ id: 22, weapon, wr: { charging: false, streaming: false } });
    act.alive = true;
    act.intent.fire = true;
    act.intent[flag] = true;
    applySplatlingCombat({ react: 0 }, G, act, 1 / 60, makeMove(), {
      dist: 12, range: 21, dx: 0, dz: 12, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    });
    assert.equal(act.intent.fire, false, `it.${flag} clears conflicting fire in combat`);
    assert.equal(act.intent.squid, false);

    act.intent.fire = true;
    applySplatlingTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true }, G, act, 1 / 60, makeMove(), true, 0, 0.2, { pitchReady: true, wantPaintNow: true });
    assert.equal(act.intent.fire, false, `it.${flag} clears conflicting fire in turf paint`);
  }

  // superJumpState & climbing: return early without mutating intent
  for (const patch of [{ superJumpState: { phase: 'air' } }, { climbing: true }]) {
    const act = makeActor({ id: 23, weapon, wr: { charging: false, streaming: false } });
    Object.assign(act, { alive: true, ...patch });
    act.intent.squid = true;
    applySplatlingTurfPaint({ _turfPaintLatch: true, _turfPaintValidated: true }, G, act, 1 / 60, makeMove(), true, 0, 0.8, { pitchReady: true, wantPaintNow: true });
    assert.equal(act.intent.fire, false);
    assert.equal(act.intent.squid, true);
  }
});

test('resets stale per-bot splatling state across deaths and netLife respawns', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const weapon = { id: 's3-spinner-hyper', sourceMainActor: 'WeaponSpinnerHyper', range: 24 };
  const brain = {
    _turfPaintLatch: true, _turfPaintValidated: true,
    _splatlingMicroRefill: 1, _splatlingRechargeCd: 0.7, _splatlingKeepT: 0.5, _splatlingHold: 0.3,
  };
  const actor = makeActor({ id: 24, weapon, wr: { charging: false, streaming: false } });
  actor.alive = true;
  actor.netLife = 1;

  // Initial call records netLife = 1 without wiping pre-populated state
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.40, { pitchReady: true, wantPaintNow: true });
  assert.equal(brain._splatlingMicroRefill, 1);

  // Respawn (netLife 1 -> 2) clears all stale per-life state
  actor.netLife = 2;
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.40, { pitchReady: true, wantPaintNow: true });
  assert.equal(brain._splatlingMicroRefill, 0);
  assert.equal(brain._splatlingRechargeCd, 0);
  assert.equal(brain._splatlingKeepT, 0);
  assert.equal(brain._splatlingHold, 0);

  // Death resets state and returns early
  brain._splatlingMicroRefill = 1;
  actor.alive = false;
  actor.intent.fire = false;
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(), {
    dist: 12, range: 24, dx: 0, dz: 12, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
  });
  assert.equal(brain._splatlingMicroRefill, 0);
  assert.equal(actor.intent.fire, false);
});

test('combat ink exhaustion releases stuck spin; Nautilus keepExpired consumes stored charge and turf micro-refill preserves it', () => {
  // Combat ink exhaustion releases active spin instead of holding Fire forever
  const heavy = makeActor({
    id: 25,
    weapon: { id: 'splatling', sourceMainActor: 'WeaponSpinnerStandard', range: 21 },
    wr: { charging: true, charge: 0.40, cooldown: 0 },
  });
  heavy.intent.fire = true;
  applySplatlingCombat({ react: 0, _splatlingHold: 0.2 }, {}, heavy, 1 / 60, makeMove(), {
    dist: 12, range: 21, dx: 0, dz: 12, enemyVisible: true, aimed: false, off: 0.2, inkFrac: 0.01,
  });
  assert.equal(heavy.intent.fire, false, 'releases splatling spin immediately on combat ink exhaustion');

  // Nautilus keepExpired pops out with fire=true to consume catalogState.stored (preventing uncleared-stored oscillation)
  const naut = makeActor({
    id: 26,
    weapon: { id: 's3-spinner-serein', sourceMainActor: 'WeaponSpinnerSerein', range: 18 },
    wr: { charging: false, streaming: false, catalogState: { stored: { frames: 50, paid: 10, remaining: 2.0 } } },
    groundTeam: 1,
  });
  const nBrain = { react: 0, lostTimer: 1.2, _splatlingKeepT: 1.2 };
  applySplatlingCombat(nBrain, {}, naut, 1 / 60, makeMove(), {
    dist: 14, range: 18, dx: 0, dz: 14, enemyVisible: false, aimed: false, off: 0.5, inkFrac: 0.6,
  });
  assert.equal(naut.intent.squid, false, 'Nautilus surfaces when Charge Keep expires');
  assert.equal(naut.intent.fire, true, 'Nautilus holds fire on surface frame to consume catalogState.stored');
  assert.equal(nBrain._splatlingKeepT, 0);

  // Nautilus turf-paint micro-refill does not cancel stored charge
  const pBrain = { _turfPaintLatch: true, _turfPaintValidated: true, _splatlingMicroRefill: 1 };
  applySplatlingTurfPaint(pBrain, {}, naut, 1 / 60, makeMove(), true, 0, 0.15, { pitchReady: true, wantPaintNow: true });
  assert.equal(pBrain._splatlingMicroRefill, 0, 'stored charge clears micro-refill latch');
  assert.equal(naut.intent.fire, true, 'resumes stored charge for painting');
  assert.equal(naut.intent.squid, false);
});

test('NaN inputs never poison splatling movement or sweep state', () => {
  const actor = makeActor({
    id: 27,
    weapon: { id: 'splatling', sourceMainActor: 'WeaponSpinnerStandard', range: 21 },
    wr: { charging: true, charge: NaN, streaming: false, cooldown: 0 },
  });
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, sweep: 0, t: NaN };
  const move = makeMove(0, 1);
  applySplatlingTurfPaint(brain, {}, actor, NaN, move, true, NaN, NaN, { pitchReady: true, wantPaintNow: true });
  applySplatlingCombat(brain, {}, actor, NaN, move, {
    dist: NaN, range: NaN, dx: NaN, dz: NaN, enemyVisible: true, aimed: false, off: NaN, inkFrac: NaN,
  });
  assert.ok(Number.isFinite(move.x) && Number.isFinite(move.z), 'move remains finite under NaN inputs');
  assert.ok(Number.isFinite(brain.sweep), 'sweep remains finite under NaN inputs');
});

test('Phase 4 Layer 3: monotonic edge-to-edge stream sweep, sampledMidOwn skip-boost, and preserveAim Layer 1 guard', () => {
  const G = { match: { mode: 'turf', time: 60 } };
  const weapon = { id: 'splatling', sourceMainActor: 'WeaponSpinnerStandard', range: 21 };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, sweep: 0, t: 1.0 };
  const actor = makeActor({
    id: 31,
    weapon,
    wr: { charging: false, streaming: true, burstFrac: 0.85, cooldown: 0 },
    groundTeam: 1,
  });

  // Stream sweeps monotonically from unpainted edge toward opposite edge without reversing
  const ctx = {
    pitchReady: true,
    wantPaintNow: true,
    currentWantPitch: 0.0,
    shapeActive: true,
    shapeActiveCount: 3,
    shapeLeftYaw: -0.60,
    shapeRightYaw: 0.60,
    shapeCenterYaw: 0.0,
    shapeSpan: 1.20,
    cache: { multiActive: true, leftNeed: 0.10, rightNeed: 0.85, sampledMidOwn: 0.25 },
  };
  const yaws = [];
  for (let i = 0; i < 15; i++) {
    const out = applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.75, ctx);
    assert.ok(out && Number.isFinite(out.wantYaw) && Number.isFinite(out.wantPitch));
    yaws.push(out.wantYaw);
  }
  for (let i = 1; i < yaws.length; i++) {
    assert.ok(yaws[i] > yaws[i - 1], `expected monotonic yaw increase at step ${i}: ${yaws[i - 1]} -> ${yaws[i]}`);
  }

  // Painted gap (sampledMidOwn = 0.90) accelerates sweep speed over unpainted band (0.25)
  const slowDelta = yaws[2] - yaws[1];
  ctx.cache.sampledMidOwn = 0.90;
  const outFast = applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.75, ctx);
  const fastDelta = outFast.wantYaw - yaws[yaws.length - 1];
  assert.ok(fastDelta > slowDelta * 1.2, `expected painted gap skip-boost: fast=${fastDelta} > slow=${slowDelta}`);

  // preserveAim=true (Ranked Layer 1) suppresses aimOut override completely
  const layer1Out = applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.75, {
    ...ctx,
    preserveAim: true,
  });
  assert.equal(layer1Out, null, 'preserveAim=true must not return aimOut');
});


test('idle paint rejects inherited fire intent below the spin start floor',()=>{
 const actor=makeActor({weapon:{id:'splatling'},groundTeam:0});
 const brain={_turfPaintLatch:true,_turfPaintValidated:true};
 const ctx={pitchReady:true,wantPaintNow:true,cache:{multiActive:true}};
 actor.intent.fire=true;
 applySplatlingTurfPaint(brain,{},actor,1/60,makeMove(),true,0,0.12,ctx);
 assert.equal(actor.intent.fire,false);
 applySplatlingTurfPaint(brain,{},actor,1/60,makeMove(),true,0,0.50,ctx);
 assert.equal(actor.intent.fire,true);
});

test('Mini Splatling (s3-spinner-quick): 8F min-charge floor, 1st-ring 18F velocity guarantee, and 0.45x double-slowdown fix', () => {
  const G = { time: 10 };
  const quickW = { id: 's3-spinner-quick', sourceMainActor: 'WeaponSpinnerQuick', range: 15, sub: 'burst' };

  // Close range (0.35 * 15 = 5.25m): holds at 0.30 (above 8F=0.296, below 0.42), releases at 0.48
  const brain = { react: 0, strafeS: 0.7, t: 1.0 };
  const actor = makeActor({
    id: 5,
    weapon: quickW,
    wr: { charging: true, charge: 0.30, cooldown: 0 },
  });
  actor.intent.jump = true;
  actor.intent.sub = false;
  const movePreScaled = makeMove(0, 0.45); // simulates upstream bots.js move.multiplyScalar(0.45)
  applySplatlingCombat(brain, G, actor, 1 / 60, movePreScaled, {
    dist: 5.25, range: 15, dx: 0, dz: 5.25,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.equal(actor.intent.fire, true, 'quick holds past 0.30 at close range for 4-shot kill burst');
  assert.equal(actor.intent.jump, false, 'quick suppresses damage-hop jump while charging');
  assert.ok(brain.dodgeCd >= 0.25, 'quick sets dodgeCd >= 0.25 to block bots.js:314 jump overwrite');
  const speedAfter = Math.hypot(movePreScaled.x, movePreScaled.z);
  assert.ok(Math.abs(speedAfter - 0.92) < 1e-4, `quick undoes 0.45x double-slowdown to 0.92, got ${speedAfter}`);
  assert.ok(Math.abs(movePreScaled.x) > 0.30, 'quick kites with lateral strafe inside retreatRangeRatio (0.40)');

  actor.weaponRunner.charge = 0.48;
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(0, 0.45), {
    dist: 5.25, range: 15, dx: 0, dz: 5.25,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.equal(actor.intent.fire, false, 'quick releases at 0.48 close range');

  // Mid range (0.60 * 15 = 9.0m): holds at 0.56 (< 18F first-ring 0.667), applies active lateral strafe, releases at 0.72 (>= 18F)
  actor.weaponRunner.charge = 0.56;
  const midMove = makeMove(0, 0.45);
  applySplatlingCombat(brain, G, actor, 1 / 60, midMove, {
    dist: 9.0, range: 15, dx: 0, dz: 9.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.equal(actor.intent.fire, true, 'quick holds 0.56 at mid range to guarantee 18F 1st-ring velocity');
  assert.ok(Math.abs(midMove.x) > 0.6, 'quick applies strong lateral strafe at mid range while charging');

  actor.weaponRunner.charge = 0.72;
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(0, 0.45), {
    dist: 9.0, range: 15, dx: 0, dz: 9.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.equal(actor.intent.fire, false, 'quick releases at 0.72 mid range with full 1st-ring velocity');

  // Isolation: Heavy Splatling (standard) keeps original 0.45x * 0.52 = 0.234 behavior and does not touch dodgeCd
  const stdBrain = { react: 0, strafeS: 0.7, t: 1.0 };
  const stdActor = makeActor({
    id: 6,
    weapon: { id: 'splatling', sourceMainActor: 'WeaponSpinnerStandard', range: 21 },
    wr: { charging: true, charge: 0.70, cooldown: 0 },
  });
  const stdMove = makeMove(0, 0.45);
  applySplatlingCombat(stdBrain, G, stdActor, 1 / 60, stdMove, {
    dist: 13, range: 21, dx: 0, dz: 13,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.ok(Math.abs(Math.hypot(stdMove.x, stdMove.z) - 0.45 * 0.52) < 1e-4, 'standard splatling move scale untouched');
  assert.equal(stdBrain.dodgeCd, undefined, 'standard splatling dodgeCd untouched');
});

test('Mini Splatling (s3-spinner-quick): post-stream Burst Bomb followup, anti-wallhack guard, and netLife reset', () => {
  const G = { time: 12 };
  const quickW = { id: 's3-spinner-quick', sourceMainActor: 'WeaponSpinnerQuick', range: 15, sub: 'burst' };
  const brain = { react: 0, strafeS: 0.6, t: 2.0, bombCd: 0 };
  const actor = makeActor({
    id: 8,
    weapon: quickW,
    wr: { charging: false, streaming: true, cooldown: 0, burstFrac: 0.2 },
  });
  actor.alive = true;
  actor.netLife = 1;
  actor.intent.jump = true;
  actor.intent.sub = false;

  // Streaming tick sets _splatlingWasStreaming and suppresses jump
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(0, 1), {
    dist: 12, range: 15, dx: 0, dz: 12,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.equal(brain._splatlingWasStreaming, true);
  assert.equal(actor.intent.jump, false, 'suppresses jump while streaming');

  // Stream ends: low ink (< 0.55) does NOT throw Burst Bomb
  actor.weaponRunner.streaming = false;
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(0, 1), {
    dist: 10, range: 15, dx: 0, dz: 10,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.40,
  });
  assert.equal(actor.intent.sub, false, 'must not throw Burst Bomb below 0.55 ink');

  // Enemy hidden (enemyVisible=false) does NOT throw Burst Bomb
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(0, 1), {
    dist: 10, range: 15, dx: 0, dz: 10,
    enemyVisible: false, aimed: false, off: 0.5, inkFrac: 0.80,
  });
  assert.equal(actor.intent.sub, false, 'must not throw Burst Bomb when enemy is not visible');

  // Visible + aimed + healthy ink within 0.45s window -> throws Burst Bomb followup
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(0, 1), {
    dist: 10, range: 15, dx: 0, dz: 10,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.70,
  });
  assert.equal(actor.intent.sub, true, 'throws Burst Bomb followup right after stream ends');
  assert.equal(actor.intent.fire, false);
  assert.equal(brain._splatlingBurstWindow, 0);
  assert.ok(brain.bombCd >= 3.5);

  // netLife respawn resets _splatlingWasStreaming and _splatlingBurstWindow
  brain._splatlingWasStreaming = true;
  brain._splatlingBurstWindow = 0.40;
  actor.netLife = 2;
  actor.intent.sub = false;
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(0, 1), {
    dist: 10, range: 15, dx: 0, dz: 10,
    enemyVisible: false, aimed: false, off: 0.5, inkFrac: 0.70,
  });
  assert.equal(brain._splatlingWasStreaming, false);
  assert.equal(brain._splatlingBurstWindow, 0);
});

test('Mini Splatling (s3-spinner-quick) turf paint: early-commit >= 0.25 prevents charge cancel while honoring pitchReady=false', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  const quickW = { id: 's3-spinner-quick', sourceMainActor: 'WeaponSpinnerQuick', range: 15 };
  const brain = { _turfPaintLatch: true, _turfPaintValidated: true, sweep: 0, t: 1.0 };

  // wantPaintNow flips false while charging >= 0.25 with pitchReady=true -> releases immediately to fire instead of cancelling
  const actor = makeActor({ id: 9, weapon: quickW, wr: { charging: true, charge: 0.32, cooldown: 0 } });
  actor.intent.fire = true;
  actor.intent.squid = true;
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.65, { pitchReady: true, wantPaintNow: false });
  assert.equal(actor.intent.fire, false, 'quick releases >= 0.25 charge instead of cancelling when wantPaintNow turns false');
  assert.equal(actor.intent.squid, false, 'does not squid-cancel the shot on release');

  // Low ink (< 0.18) while charging >= 0.25 -> releases cleanly to fire before microRefill/refill
  actor.intent.fire = true;
  actor.weaponRunner.charge = 0.28;
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.16, { pitchReady: true, wantPaintNow: true });
  assert.equal(actor.intent.fire, false, 'quick releases >= 0.25 charge when ink drops below 0.18');
  assert.equal(actor.intent.squid, false);

  // pitchReady=false contract still holds even when wantPaintNow=false
  actor.intent.fire = false;
  actor.weaponRunner.charge = 0.50;
  applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(), true, 0, 0.65, { pitchReady: false, wantPaintNow: false });
  assert.equal(actor.intent.fire, true, 'quick still holds spin when pitchReady is false');

  // Standard Heavy Splatling does not early-commit at 0.32 when wantPaintNow=false
  const stdActor = makeActor({ id: 10, weapon: { id: 'splatling', sourceMainActor: 'WeaponSpinnerStandard', range: 21 }, wr: { charging: true, charge: 0.32, cooldown: 0 } });
  applySplatlingTurfPaint(brain, G, stdActor, 1 / 60, makeMove(), true, 0, 0.65, { pitchReady: true, wantPaintNow: false });
  assert.equal(stdActor.intent.fire, true, 'standard splatling behavior untouched');
});

test('Heavy Edit (s3-spinner-hypershort) holds strict 1.00 full-charge in mid combat for 3F shredder and Hydra bounces forward turf sweep', () => {
  const G = { match: { mode: 'turf', time: 100 } };
  // 1. Heavy Edit mid-range combat holds past 0.985 to reach strict 1.00 3F rapid-fire
  const editBrain = { react: 0, strafeS: 0.5, t: 2.0, _splatlingShotCount: 1 };
  const editActor = makeActor({
    id: 9,
    weapon: { id: 's3-spinner-hypershort', sourceMainActor: 'WeaponSpinnerHyperShort', range: 17 },
    wr: { charging: true, streaming: false, charge: 0.985, cooldown: 0 },
  });
  applySplatlingCombat(editBrain, G, editActor, 1 / 60, makeMove(0, 1), {
    dist: 10, range: 17, dx: 0, dz: 10, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.85,
  });
  assert.equal(editActor.intent.fire, true, 'Heavy Edit holds past 0.985 at mid combat to trigger 3F full charge');

  // 2. Hydra 4.33s turf stream bounces inside forward [-halfArc, +halfArc] without behind-spin
  const hydraBrain = { _turfPaintLatch: true, _turfPaintValidated: true, _splatlingShotCount: 1, t: 1.0 };
  const hydraActor = makeActor({
    id: 11,
    weapon: { id: 's3-spinner-hyper', sourceMainActor: 'WeaponSpinnerHyper', range: 24.5 },
    wr: { charging: false, streaming: true, burstFrac: 0.8, cooldown: 0 },
  });
  for (let i = 0; i < 240; i++) {
    const aim = applySplatlingTurfPaint(hydraBrain, G, hydraActor, 1 / 60, makeMove(0, 1), true, 0, 0.70, {
      pitchReady: true, wantPaintNow: true,
    });
    assert.ok(aim && Math.abs(aim.wantYaw) <= 1.05, `Hydra stream sweep stays in forward arc at frame ${i}, got ${aim?.wantYaw}`);
  }
});

test('Hydra (s3-spinner-hyper) strictly holds 1.00 full-charge at mid combat for 40-dmg 3-shot, suppresses mid-charge autobomb, and avoids 0.45x double-slowdown', () => {
  const G = { time: 20 };
  const brain = { react: 0, strafeS: 0.5, t: 2.0, _splatlingShotCount: 2, lostTimer: 0 };
  const actor = makeActor({
    id: 10,
    weapon: { id: 's3-spinner-hyper', sourceMainActor: 'WeaponSpinnerHyper', range: 24.5, sub: 'autobomb' },
    wr: { charging: true, streaming: false, charge: 0.985, cooldown: 0 },
  });
  actor.intent.sub = true;

  // At mid-range (15m / 24.5m = 0.61) and charge=0.985: must NOT release early (0.98 bug) and must cancel mid-charge autobomb
  const move = makeMove(0, 0.45); // simulates upstream bots.js 0.45x slowdown
  applySplatlingCombat(brain, G, actor, 1 / 60, move, {
    dist: 15, range: 24.5, dx: 0, dz: 15,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.75,
  });
  assert.equal(actor.intent.sub, false, 'Hydra cancels mid-charge autobomb to preserve 35% ink spin');
  assert.equal(actor.intent.fire, true, 'Hydra holds past 0.985 at mid range to trigger 40-dmg 3-shot full charge');
  assert.ok(Math.hypot(move.x, move.z) >= 0.55, `Hydra undoes 0.45x double-slowdown while charging, got len=${Math.hypot(move.x, move.z)}`);

  // Brief LOS loss (0.85s < 1.15s) at high charge (0.80) preserves Hydra 2.5s charge
  actor.weaponRunner.charge = 0.80;
  actor.intent.fire = true;
  brain.lostTimer = 0.85;
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(0, 1), {
    dist: 18, range: 24.5, dx: 0, dz: 18,
    enemyVisible: false, aimed: false, off: 0.2, inkFrac: 0.75,
  });
  assert.equal(actor.intent.fire, true, 'Hydra preserves high charge across brief 0.85s LOS break');
});

test('D1/D2/D3 Turf Paint: all spinners hold kid on release; Heavy Edit keeps its forward sweep and 1.00 charge', () => {
  const G = { match: { mode: 'turf', time: 100 } };

  // D1: Charge-release tick sets ctx.holdKid = true for hyper & hypershort so bots.js swim-transit cannot squid-cancel
  for (const [weaponId, sourceMainActor] of [
    ['s3-spinner-hyper', 'WeaponSpinnerHyper'],
    ['s3-spinner-hypershort', 'WeaponSpinnerHyperShort'],
  ]) {
    const brain = { _turfPaintLatch: true, _turfPaintValidated: true, _splatlingShotCount: 1, t: 1.0 };
    const actor = makeActor({
      id: 41,
      weapon: { id: weaponId, sourceMainActor, range: weaponId === 's3-spinner-hyper' ? 24.5 : 17 },
      wr: { charging: true, streaming: false, charge: 1.0, cooldown: 0 },
      groundTeam: 1,
    });
    const ctx = { pitchReady: true, wantPaintNow: true, holdKid: false };
    applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(0, 1), true, 0, 0.80, ctx);
    assert.equal(actor.intent.fire, false, `${weaponId} releases full charge`);
    assert.equal(actor.intent.squid, false, `${weaponId} stays kid on release tick`);
    assert.equal(ctx.holdKid, true, `${weaponId} sets ctx.holdKid=true on release tick`);
  }

  // All variants must protect the release edge, not ordinary charge ticks.
  for (const [weaponId, sourceMainActor, releaseChg] of [
    ['s3-spinner-quick', 'WeaponSpinnerQuick', 1.0],
    ['splatling', 'WeaponSpinnerStandard', 1.0],
    ['s3-spinner-downpour', 'WeaponSpinnerDownpour', 0.27],
    ['s3-spinner-serein', 'WeaponSpinnerSerein', 1.0],
  ]) {
    const brain = { _turfPaintLatch: true, _turfPaintValidated: true, _splatlingShotCount: 1, t: 1.0 };
    const actor = makeActor({
      id: 42,
      weapon: { id: weaponId, sourceMainActor, range: 18 },
      wr: { charging: true, streaming: false, charge: releaseChg, cooldown: 0 },
      groundTeam: 1,
    });
    const ctx = { pitchReady: true, wantPaintNow: true, holdKid: false };
    applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(0, 1), true, 0, 0.80, ctx);
    assert.equal(actor.intent.fire, false, `${weaponId} releases at its own threshold`);
    assert.equal(actor.intent.squid, false);
    assert.equal(ctx.holdKid, true, `${weaponId} protects the release edge`);

    const charging = { pitchReady: true, wantPaintNow: true, holdKid: false };
    actor.weaponRunner.charge = 0.10;
    applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(0, 1), true, 0, 0.80, charging);
    assert.equal(actor.intent.fire, true, `${weaponId} still charges below its threshold`);
    assert.equal(charging.holdKid, false, `${weaponId} does not claim a release while winding up`);
  }

  // D3: Heavy Edit strictly holds past 0.985 in turf paint so WeaponFullChargeParam (3F / 180F) always fires
  for (let shot = 0; shot < 8; shot++) {
    const brain = { _turfPaintLatch: true, _turfPaintValidated: true, _splatlingShotCount: shot, t: 1.0 };
    const actor = makeActor({
      id: 43,
      weapon: { id: 's3-spinner-hypershort', sourceMainActor: 'WeaponSpinnerHyperShort', range: 17 },
      wr: { charging: true, streaming: false, charge: 0.985, cooldown: 0 },
      groundTeam: 1,
    });
    applySplatlingTurfPaint(brain, G, actor, 1 / 60, makeMove(0, 1), true, 0, 0.80, { pitchReady: true, wantPaintNow: true });
    assert.equal(actor.intent.fire, true, `Heavy Edit shot ${shot} holds past 0.985 to guarantee 1.00 3F full-charge`);
  }

  // D2: Heavy Edit 3.0s turf stream bounces cleanly inside forward [-halfArc, +halfArc] without behind-spin
  // and caps paintStrafe at <= 0.34 to avoid side-wall stall pushes
  const editBrain = { _turfPaintLatch: true, _turfPaintValidated: true, _splatlingShotCount: 1, t: 1.0 };
  const editActor = makeActor({
    id: 44,
    weapon: { id: 's3-spinner-hypershort', sourceMainActor: 'WeaponSpinnerHyperShort', range: 17 },
    wr: { charging: false, streaming: true, burstFrac: 0.85, cooldown: 0 },
    groundTeam: 1,
  });
  let maxMoveX = 0;
  for (let i = 0; i < 200; i++) {
    const mv = makeMove(0, 1);
    const aim = applySplatlingTurfPaint(editBrain, G, editActor, 1 / 60, mv, true, 0, 0.70, {
      pitchReady: true, wantPaintNow: true,
    });
    assert.ok(aim && Math.abs(aim.wantYaw) <= 1.05, `Heavy Edit stream sweep stays in forward arc at frame ${i}, got ${aim?.wantYaw}`);
    if (Math.abs(mv.x) > maxMoveX) maxMoveX = Math.abs(mv.x);
  }
  assert.ok(maxMoveX > 0.25 && maxMoveX <= 0.36, `Heavy Edit caps paintStrafe <= 0.34, got maxMoveX=${maxMoveX.toFixed(4)}`);
});

test('D4 Combat: Heavy Edit (s3-spinner-hypershort) undoes 0.45x double-slowdown, suppresses mid-charge/stream sub, responds quickly <=8.5m, and keeps mid full-charge & non-target isolation', () => {
  const G = { time: 25 };
  const editW = { id: 's3-spinner-hypershort', sourceMainActor: 'WeaponSpinnerHyperShort', range: 17, sub: 'curling' };

  // 1. Mid-range (10m / 17m = 0.588 > 0.50): holds 0.985 to reach 1.00, undoes 0.45x double-slowdown to 0.66, suppresses curling sub
  const brain = { react: 0, strafeS: 0.5, t: 2.0, _splatlingShotCount: 1 };
  const actor = makeActor({
    id: 51,
    weapon: editW,
    wr: { charging: true, streaming: false, charge: 0.985, cooldown: 0 },
  });
  actor.intent.sub = true;
  const move = makeMove(0, 0.45); // simulates upstream bots.js 0.45x slowdown
  applySplatlingCombat(brain, G, actor, 1 / 60, move, {
    dist: 10, range: 17, dx: 0, dz: 10,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.equal(actor.intent.sub, false, 'Heavy Edit suppresses mid-charge curling sub');
  assert.equal(actor.intent.fire, true, 'Heavy Edit still holds past 0.985 at mid range (10m/17m)');
  const moveLen = Math.hypot(move.x, move.z);
  assert.ok(Math.abs(moveLen - 0.66) < 1e-4, `Heavy Edit undoes 0.45x double-slowdown to 0.66, got ${moveLen}`);

  // 2. Streaming sub suppression: curling sub does not cancel active stream
  actor.weaponRunner.charging = false;
  actor.weaponRunner.streaming = true;
  actor.intent.sub = true;
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(0, 1), {
    dist: 10, range: 17, dx: 0, dz: 10,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.equal(actor.intent.sub, false, 'Heavy Edit suppresses mid-stream curling sub');

  // 3. Close-range responsiveness (8.0m / 17m = 0.471 < 0.50): releases quick 0.38 spin instead of waiting for 1.00
  actor.weaponRunner.streaming = false;
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.38;
  applySplatlingCombat(brain, G, actor, 1 / 60, makeMove(0, 0.45), {
    dist: 8.0, range: 17, dx: 0, dz: 8.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.equal(actor.intent.fire, false, 'Heavy Edit releases quick partial spin (0.38) inside 0.50 close-range ratio');

  // 4. Non-target isolation: standard, downpour, serein keep 0.45x scaling and do not suppress it.sub
  for (const [weaponId, sourceMainActor, expectedScale] of [
    ['splatling', 'WeaponSpinnerStandard', 0.45 * 0.52],
    ['s3-spinner-downpour', 'WeaponSpinnerDownpour', 0.45 * 0.66],
    ['s3-spinner-serein', 'WeaponSpinnerSerein', 0.45 * 0.42],
  ]) {
    const ntBrain = { react: 0, strafeS: 0.5, t: 2.0 };
    const ntActor = makeActor({
      id: 52,
      weapon: { id: weaponId, sourceMainActor, range: 20, sub: 'sprinkler' },
      wr: { charging: true, streaming: false, charge: 0.60, cooldown: 0 },
    });
    ntActor.intent.sub = true;
    applySplatlingCombat(ntBrain, G, ntActor, 1 / 60, makeMove(0, 0.45), {
      dist: 12, range: 20, dx: 0, dz: 12,
      enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
    });
    assert.equal(ntActor.intent.sub, true, `non-target ${weaponId} preserves it.sub`);
    assert.equal(ntActor.intent.fire, false, `non-target ${weaponId} yields fire to it.sub`);

    ntActor.intent.sub = false;
    const ntMove = makeMove(0, 0.45);
    applySplatlingCombat(ntBrain, G, ntActor, 1 / 60, ntMove, {
      dist: 15, range: 20, dx: 0, dz: 15,
      enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
    });
    assert.ok(Math.abs(Math.hypot(ntMove.x, ntMove.z) - expectedScale) < 1e-4, `non-target ${weaponId} preserves 0.45x scale`);
  }
});

test('p4-pre-m1 L-2: splatling aimingSub=true yields fire and preserves pending sub (hyper & hypershort)', () => {
  const G = { match: { mode: 'turf', time: 80 }, time: 30 };
  for (const [weaponId, sourceMainActor, sub] of [
    ['s3-spinner-hyper', 'WeaponSpinnerHyper', 'autobomb'],
    ['s3-spinner-hypershort', 'WeaponSpinnerHyperShort', 'curling'],
  ]) {
    const ctx = {
      dist: 12, range: 17, dx: 0, dz: 12,
      enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
    };
    // A. aimingSub=true while charging, no sub pending (m1 L-2 repro):
    //    bot yields the tick — fire cleared, null return, pending flags untouched.
    const brainA = { react: 0, strafeS: 0.5, t: 2.0, _bombAim: false };
    const actorA = makeActor({
      id: 9101,
      weapon: { id: weaponId, sourceMainActor, range: 17, sub },
      wr: { charging: true, streaming: false, charge: 0.70, cooldown: 0, aimingSub: true },
    });
    actorA.intent.fire = true;
    actorA.intent.sub = false;
    const resA = applySplatlingCombat(brainA, G, actorA, 1 / 60, makeMove(0, 1), ctx);
    assert.equal(resA, null, `${weaponId} aimingSub=true returns null`);
    assert.equal(actorA.intent.fire, false, `${weaponId} aimingSub=true clears fire`);
    assert.equal(actorA.intent.sub, false, `${weaponId} aimingSub=true leaves it.sub unchanged`);
    assert.equal(brainA._bombAim, false, `${weaponId} aimingSub=true leaves _bombAim unchanged`);

    // B. aimingSub=true with sub pending: NOT suppressed (native sub aim owns the tick),
    //    in direct contrast to the aimingSub=false suppression covered by the Phase 4 R1 test.
    const brainB = { react: 0, strafeS: 0.5, t: 2.0, _bombAim: true, _releaseBomb: true };
    const actorB = makeActor({
      id: 9102,
      weapon: { id: weaponId, sourceMainActor, range: 17, sub },
      wr: { charging: true, streaming: false, charge: 0.70, cooldown: 0, aimingSub: true },
    });
    actorB.intent.fire = true;
    actorB.intent.sub = true;
    const resB = applySplatlingCombat(brainB, G, actorB, 1 / 60, makeMove(0, 1), ctx);
    assert.equal(resB, null, `${weaponId} aimingSub=true with pending sub returns null`);
    assert.equal(actorB.intent.fire, false, `${weaponId} aimingSub=true yields fire even with sub pending`);
    assert.equal(actorB.intent.sub, true, `${weaponId} aimingSub=true must not suppress pending sub`);
    assert.equal(brainB._bombAim, true, `${weaponId} aimingSub=true leaves _bombAim for native sub aim`);
    assert.equal(brainB._releaseBomb, true, `${weaponId} aimingSub=true leaves _releaseBomb unchanged`);

    // C. Control: identical setup with aimingSub=false DOES suppress (pins the branch difference).
    const brainC = { react: 0, strafeS: 0.5, t: 2.0, _bombAim: true, _releaseBomb: true };
    const actorC = makeActor({
      id: 9103,
      weapon: { id: weaponId, sourceMainActor, range: 17, sub },
      wr: { charging: true, streaming: false, charge: 0.70, cooldown: 0, aimingSub: false },
    });
    actorC.intent.fire = true;
    actorC.intent.sub = true;
    applySplatlingCombat(brainC, G, actorC, 1 / 60, makeMove(0, 1), ctx);
    assert.equal(actorC.intent.sub, false, `${weaponId} control aimingSub=false suppresses it.sub`);
    assert.equal(brainC._bombAim, false, `${weaponId} control aimingSub=false clears _bombAim`);
    assert.equal(brainC._releaseBomb, false, `${weaponId} control aimingSub=false clears _releaseBomb`);
  }
});

test('Phase 4 R1: botWeakWeaponCombat _bombAim sub-suppression, stuck strafe cut, baseYaw bounce clamp, and Heavy Edit under-fire counter-fire', () => {
  const G = { match: { mode: 'turf', time: 80 }, time: 30 };

  // 1. Live dispatch via botWeakWeaponCombat with brain._bombAim=true suppresses it.sub for hyper & hypershort
  for (const [weaponId, sourceMainActor, sub] of [
    ['s3-spinner-hyper', 'WeaponSpinnerHyper', 'autobomb'],
    ['s3-spinner-hypershort', 'WeaponSpinnerHyperShort', 'curling'],
  ]) {
    const brain = { react: 0, strafeS: 0.5, t: 2.0, _bombAim: true, _releaseBomb: true };
    const actor = makeActor({
      id: 61,
      weapon: { id: weaponId, sourceMainActor, range: 17, sub, catalogRecord: { family: 'splatling' } },
      wr: { charging: true, streaming: false, charge: 0.70, cooldown: 0, aimingSub: false },
    });
    actor.alive = true;
    actor.pos = { x: 0, y: 0, z: 0 };
    actor.intent.sub = true;
    botWeakWeaponCombat(brain, G, actor, 1 / 60, makeMove(0, 1), {
      family: 'splatling', dist: 12, range: 17, dx: 0, dz: 12,
      enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
    });
    assert.equal(actor.intent.sub, false, `botWeakWeaponCombat suppresses ${weaponId} ${sub} even when _bombAim=true`);
    assert.equal(brain._bombAim, false, `${weaponId} clears stale _bombAim flag`);
  }

  // 2. _trueStuckT > 0.08 or noProg > 0.08 zeros lateral strafe during streaming
  for (const stuckPatch of [{ _trueStuckT: 0.12, noProg: 0 }, { _trueStuckT: 0, noProg: 0.12 }]) {
    const brain = { _turfPaintLatch: true, _turfPaintValidated: true, t: 1.0, ...stuckPatch };
    const actor = makeActor({
      id: 62,
      weapon: { id: 's3-spinner-hypershort', sourceMainActor: 'WeaponSpinnerHyperShort', range: 17 },
      wr: { charging: false, streaming: true, burstFrac: 0.7, cooldown: 0 },
    });
    const mv = makeMove(0, 1);
    applySplatlingTurfPaint(brain, G, actor, 1 / 60, mv, true, 0, 0.75, { pitchReady: true, wantPaintNow: true });
    assert.equal(mv.x, 0, `strafe cut to 0 under ${JSON.stringify(stuckPatch)}`);
  }

  // 3. Sudden baseYaw jump during forward bounce clamps _splatlingSweepYaw within new [baseYaw - halfArc, baseYaw + halfArc]
  const bounceBrain = {
    _turfPaintLatch: true, _turfPaintValidated: true, t: 1.0,
    _splatlingSweepActive: true, _splatlingSweepDir: 1,
    _splatlingSweepYaw: 1.02, _splatlingSweepEnd: 0.98,
  };
  const bounceActor = makeActor({
    id: 63,
    weapon: { id: 's3-spinner-hypershort', sourceMainActor: 'WeaponSpinnerHyperShort', range: 17 },
    wr: { charging: false, streaming: true, burstFrac: 0.6, cooldown: 0 },
  });
  const newBaseYaw = Math.PI; // sudden 180-deg turn
  const bounced = applySplatlingTurfPaint(bounceBrain, G, bounceActor, 1 / 60, makeMove(0, -1), true, newBaseYaw, 0.75, {
    pitchReady: true, wantPaintNow: true,
  });
  let rel = bounced.wantYaw - newBaseYaw;
  while (rel > Math.PI) rel -= Math.PI * 2;
  while (rel < -Math.PI) rel += Math.PI * 2;
  assert.ok(Math.abs(rel) <= 0.99, `bounced sweepYaw clamped to new forward arc, got rel=${rel.toFixed(4)}`);

  // 4. Heavy Edit mid-range (10m/17m): under fire releases at 0.68, while healthy holds 0.985 for 1.00
  const editW = { id: 's3-spinner-hypershort', sourceMainActor: 'WeaponSpinnerHyperShort', range: 17, sub: 'curling' };
  const hurtActor = makeActor({ id: 64, weapon: editW, wr: { charging: true, charge: 0.68, cooldown: 0 } });
  hurtActor.hp = 55;
  hurtActor.lastDamage = 0.2;
  applySplatlingCombat({ react: 0, strafeS: 0.5, t: 2.0 }, G, hurtActor, 1 / 60, makeMove(0, 0.45), {
    dist: 10, range: 17, dx: 0, dz: 10, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.equal(hurtActor.intent.fire, false, 'Heavy Edit releases early (~0.62) at 10m when taking damage');

  const healthyActor = makeActor({ id: 65, weapon: editW, wr: { charging: true, charge: 0.985, cooldown: 0 } });
  healthyActor.hp = 100;
  healthyActor.lastDamage = 2.0;
  applySplatlingCombat({ react: 0, strafeS: 0.5, t: 2.0 }, G, healthyActor, 1 / 60, makeMove(0, 0.45), {
    dist: 10, range: 17, dx: 0, dz: 10, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
  });
  assert.equal(healthyActor.intent.fire, true, 'Healthy Heavy Edit still holds 0.985 at 10m for 1.00 3F full-charge');
});

test('m7-leak: non-target splatlings keep the baseline sub gate in combat', () => {
  // #2092 broadened the combat sub gate to _bombAim/_releaseBomb/aimingSub
  // for hyper/hypershort. Identity verification (A vs D, bit-exact) showed
  // that broadening leaking into barrel/quick/downpour/serein: with it.sub
  // false they early-returned (fire=false, move untouched) where baseline
  // main proceeds into combat movement/fire logic.
  const G = { match: { mode: 'turf', time: 80 }, time: 30 };
  for (const [weaponId, sourceMainActor] of [
    ['splatling', 'WeaponSpinnerStandard'],
    ['s3-spinner-quick', 'WeaponSpinnerQuick'],
    ['s3-spinner-downpour', 'WeaponSpinnerDownpour'],
    ['s3-spinner-serein', 'WeaponSpinnerSerein'],
  ]) {
    for (const gatePatch of [{ _bombAim: true }, { _releaseBomb: true }, { aimingSub: true }]) {
      const brain = { react: 0, strafeS: 0.5, t: 2.0, ...gatePatch };
      const actor = makeActor({
        id: 71,
        weapon: { id: weaponId, sourceMainActor, range: 20, sub: 'sprinkler' },
        wr: { charging: true, streaming: false, charge: 0.60, cooldown: 0, aimingSub: gatePatch.aimingSub === true },
      });
      actor.intent.sub = false;
      actor.intent.special = false;
      const mv = makeMove(0, 0.45);
      applySplatlingCombat(brain, G, actor, 1 / 60, mv, {
        dist: 15, range: 20, dx: 0, dz: 15,
        enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.80,
      });
      const len = Math.hypot(mv.x, mv.z);
      assert.ok(Math.abs(len - 0.45) > 1e-4,
        `non-target ${weaponId} with ${JSON.stringify(gatePatch)} must keep baseline gate (combat proceeds, move scaled), got untouched move length ${len}`);
    }
  }
});

test('Ballpoint long-range mode lead correction uses catalogRecord.parameters, preserves aimError, and honors zero-leak contract', () => {
  const G = { time: 30 };
  const dt = 1 / 60;
  const downpourW = {
    id: 's3-spinner-downpour',
    sourceMainActor: 'WeaponSpinnerDownpour',
    range: 24,
    projSpeed: 66,
    catalogRecord: {
      parameters: {
        VariableMoveParam: { SpawnSpeed: 2.21915 },
        VariableShotParam: { VariableInterpolatedFrame: 10 },
      },
    },
  };
  const enemyVel = { x: 5.0, y: 0, z: 0 };
  let trackedCalls = 0;
  const brain = {
    react: 0, strafeS: 0.5, t: 2.0,
    _trackedTarget() { trackedCalls++; return { pos: { x: 0, y: 0, z: 20 }, vel: enemyVel }; },
  };
  const actor = makeActor({
    id: 74, weapon: downpourW,
    wr: { charging: false, streaming: true, cooldown: 0, catalogState: { stream: 1, streamElapsed: 0.80, streamTime: 3.0 } },
  });
  const dist = 20;
  const overLeadYaw = Math.atan2(enemyVel.x * (dist / 66), 20);
  const humanAimErr = 0.025;
  const botsWantYaw = overLeadYaw + humanAimErr;
  const expectedLongIdealYaw = Math.atan2(enemyVel.x * (dist / 133.149), 20);

  const resLong = applySplatlingCombat(brain, G, actor, dt, makeMove(), {
    dist, range: 24, dx: 0, dz: 20, enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.70,
    idealYaw: overLeadYaw, wantYaw: botsWantYaw, wantPitch: -0.04,
  });
  assert.ok(resLong && Math.abs(resLong.wantYaw - (expectedLongIdealYaw + humanAimErr)) < 1e-4);
  assert.equal(resLong.wantPitch, -0.04);

  actor.weaponRunner.catalogState.streamElapsed = 34 / 60;
  const midSpeed = 66 + (133.149 - 66) * 0.5;
  const expectedMidIdealYaw = Math.atan2(enemyVel.x * (dist / midSpeed), 20);
  const resMid = applySplatlingCombat(brain, G, actor, dt, makeMove(), {
    dist, range: 24, dx: 0, dz: 20, enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.70,
    idealYaw: overLeadYaw, wantYaw: botsWantYaw, wantPitch: -0.04,
  });
  assert.ok(resMid && Math.abs(resMid.wantYaw - (expectedMidIdealYaw + humanAimErr)) < 1e-4);

  const callsBeforeHidden = trackedCalls;
  const resHidden = applySplatlingCombat(brain, G, actor, dt, makeMove(), {
    dist, range: 24, dx: 0, dz: 20, enemyVisible: false, aimed: false, off: 0.5, inkFrac: 0.70,
    idealYaw: overLeadYaw, wantYaw: botsWantYaw, wantPitch: -0.04,
  });
  assert.equal(resHidden, null);
  assert.equal(trackedCalls, callsBeforeHidden);
});

test('a stuck Hydra skips the strafe terrain check and resumes at the original threshold', () => {
  const actor = makeActor({ weapon: { id: 's3-spinner-hyper', sourceMainActor: 'WeaponSpinnerHyper' },
    wr: { streaming: true, burstFrac: .6 } });
  const brain = { t: 1, path: [0, 1], _turfPaintLatch: true };
  const G = { nav: { nodes: Array(5) }, match: { mode: 'turf', time: 100 } };
  for (const hz of [30, 60, 120]) {
    for (const noProg of [.081, .08]) {
      brain.noProg = noProg;
      let checks = 0;
      const ctx = { pitchReady: true, wantPaintNow: true, cache: { flankBias: .4 },
        resolvePathStrafeScale() { checks++; return 1; } };
      const move = makeMove();
      applySplatlingTurfPaint(brain, G, actor, 1 / hz, move, true, 0, .55, ctx);
      assert.equal(checks, noProg > .08 ? 0 : 1);
      assert.equal(move.x === 0, noProg > .08);
      assert.equal(ctx.strafeHandled, true);
    }
  }
});
