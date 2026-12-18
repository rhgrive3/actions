import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SLOSHER_ARCHETYPES,
  resolveSlosherArchetype,
  computeSlosherCombatPitch,
  applySlosherCombat,
  applySlosherTurfPaint,
} from '../runtime/bot-ai-slosher.mjs';
import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';
import { deriveTrackBPaintProfile } from '../runtime/bot-ai-ballistic-paint.mjs';

function makeMove() {
  return {
    x: 0, y: 0, z: 1,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeSlosherActor(sourceMainActor, id, range, inkConsume, extra = {}) {
  return {
    id: 1,
    team: 0,
    alive: true,
    grounded: true,
    groundTeam: 1,
    form: 'kid',
    pos: { x: 0, y: 0, z: 0 },
    lastDamage: 5,
    weapon: {
      id,
      kind: 'slosher',
      sourceMainActor,
      range,
      catalogRecord: {
        family: 'slosher',
        sourceActor: sourceMainActor,
        matchmakingRange: range,
        parameters: {
          WeaponParam: { InkConsume: inkConsume, RepeatFrame: 30, MoveSpeed: 0.05 },
          MoveParam: { SpawnSpeed: 1.5, GoStraightToBrakeStateFrame: 3 },
        },
      },
    },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0, catalogState: { pending: false } },
    ...extra,
  };
}

test('resolveSlosherArchetype classifies all 6 Splatoon 3 Sloshers accurately', () => {
  assert.equal(resolveSlosherArchetype({ sourceMainActor: 'WeaponSlosherDiffusion' }).key, 'tri');
  assert.equal(resolveSlosherArchetype({ sourceMainActor: 'WeaponSlosherStrong' }).key, 'bucket');
  assert.equal(resolveSlosherArchetype({ sourceMainActor: 'WeaponSlosherLauncher' }).key, 'machine');
  assert.equal(resolveSlosherArchetype({ sourceMainActor: 'WeaponSlosherBathtub' }).key, 'blob');
  assert.equal(resolveSlosherArchetype({ sourceMainActor: 'WeaponSlosherWashtub' }).key, 'explosher');
  assert.equal(resolveSlosherArchetype({ sourceMainActor: 'WeaponSlosherDouble' }).key, 'dread');
  // ID fallbacks
  assert.equal(resolveSlosherArchetype({ id: 's3-slosher-diffusion' }).key, 'tri');
  assert.equal(resolveSlosherArchetype({ id: 'slosher' }).key, 'bucket');
  assert.equal(resolveSlosherArchetype({ id: 's3-slosher-launcher' }).key, 'machine');
  assert.equal(resolveSlosherArchetype({ id: 's3-slosher-bathtub' }).key, 'blob');
  assert.equal(resolveSlosherArchetype({ id: 's3-slosher-washtub' }).key, 'explosher');
  assert.equal(resolveSlosherArchetype({ id: 's3-slosher-double' }).key, 'dread');
});

test('botWeakWeaponCombat routes slosher family to applySlosherCombat (no longer excluded by STRONG_FAMILIES)', () => {
  const actor = makeSlosherActor('WeaponSlosherStrong', 'slosher', 14.5, 0.076);
  const move = makeMove();
  const res = botWeakWeaponCombat(
    { react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5 }, {}, actor, 1 / 60, move,
    {
      family: 'slosher', dist: 13.0, range: 14.5, dx: 0, dz: 13.0,
      enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.8,
      idealYaw: 0, idealPitch: -0.02, wantYaw: 0.01, wantPitch: -0.02,
    }
  );
  assert.ok(res && Number.isFinite(res.wantPitch), 'slosher combat returns ballistic aim adjustment');
  assert.equal(res.wantYaw, 0.01, 'wantYaw human aim error is strictly preserved');
  assert.ok(res.wantPitch > 0.03, `Slosher at 13m lifts arc pitch above flat, got ${res.wantPitch}`);
  assert.equal(actor.intent.fire, true);
});

test('ballistic pitch curves: Explosher aims low at mid-range for 55+35 floor splash and lifts at 20.7m', () => {
  const exp = SLOSHER_ARCHETYPES.explosher;
  const pMid = computeSlosherCombatPitch(10.0, 20.7, -0.02, -0.02, exp, false);
  const pFar = computeSlosherCombatPitch(20.7, 20.7, -0.01, -0.01, exp, false);
  assert.ok(pMid < 0 && pMid > -0.08, `Explosher at 10m aims slightly down for direct+blast with authored muzzle, got ${pMid}`);
  assert.ok(pFar > 0.04, `Explosher at 20.7m lifts gently to reach full 20.7m, got ${pFar}`);

  // Tri-Slosher lifts pitch near max range (10.5m) so wave reaches chest height instead of hitting floor
  const tri = SLOSHER_ARCHETYPES.tri;
  const triFar = computeSlosherCombatPitch(10.5, 11.0, -0.02, -0.02, tri, false);
  assert.ok(triFar > 0.04, `Tri-Slosher at 10.5m lifts arc pitch, got ${triFar}`);

  // Over-cover lob adds significant upward elevation
  const lobPitch = computeSlosherCombatPitch(12.0, 14.7, -0.02, -0.02, SLOSHER_ARCHETYPES.machine, true);
  assert.ok(lobPitch >= 0.16, `Sloshing Machine over-cover lob lifts arc >= 0.16 rad, got ${lobPitch}`);
});

test('Tri-Slosher (ヒッセン) aggressively closes distance into close range and strafes tightly', () => {
  const actor = makeSlosherActor('WeaponSlosherDiffusion', 's3-slosher-diffusion', 11.0, 0.057);
  const move = makeMove();
  const brain = { react: 0, strafeS: 0.6, t: 2.0, ph1: 0.4 };

  // At 9.5m (> sweetMax ~7.9m): pushes forward aggressively and swims in on own ink when not firing
  actor.weaponRunner.cooldown = 0.25;
  applySlosherCombat(brain, {}, actor, 1 / 60, move, {
    family: 'slosher', dist: 9.5, range: 11.0, dx: 0, dz: 9.5,
    enemyVisible: true, aimed: true, off: 0.04, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.02, wantYaw: 0, wantPitch: -0.02,
  });
  assert.ok(move.z > 0.7, `Tri-Slosher pushes toward target at 9.5m, got move.z=${move.z}`);
  assert.equal(actor.intent.squid, true, 'Tri-Slosher swims in on own ink during cooldown to close distance');

  // At 6.0m (inside close sweet spot): fires with forgiving fan tolerance (off=0.22 < 0.26)
  actor.weaponRunner.cooldown = 0;
  actor.intent.squid = false;
  applySlosherCombat(brain, {}, actor, 1 / 60, move, {
    family: 'slosher', dist: 6.0, range: 11.0, dx: 0, dz: 6.0,
    enemyVisible: true, aimed: false, off: 0.22, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.03, wantYaw: 0.1, wantPitch: -0.03,
  });
  assert.equal(actor.intent.fire, true, 'Tri-Slosher fires with forgiving ±15° fan tolerance');
});

test('Dread Wringer guards 8F delayed 2nd wave before between-shot squid-step', () => {
  const actor = makeSlosherActor('WeaponSlosherDouble', 's3-slosher-double', 15.5, 0.090);
  const move = makeMove();
  const brain = { react: 0, strafeS: 0.5, t: 1.5, ph1: 0.3 };
  const baseCtx = {
    family: 'slosher', dist: 12.0, range: 15.5, dx: 0, dz: 12.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.02, wantYaw: 0, wantPitch: -0.02,
  };

  // Triggered swing: cooldown jumps from 0 -> 0.70s -> 8F 2nd wave guard blocks immediate squid
  actor.weaponRunner.cooldown = 0.70;
  applySlosherCombat(brain, {}, actor, 1 / 60, move, baseCtx);
  assert.equal(actor.intent.squid, false, 'Dread Wringer does not squid during 8F 2nd-wave window');

  // Advance 0.18s (past 0.15s guard) with cooldown still 0.52s -> squid-steps cleanly
  actor.weaponRunner.cooldown = 0.52;
  applySlosherCombat(brain, {}, actor, 0.18, move, baseCtx);
  assert.equal(actor.intent.squid, true, 'Dread Wringer squid-steps after 2nd wave releases');
});

test('over-cover lobbing fires bounded elevated sloshes onto lastSeenPos without wall-hack', () => {
  const actor = makeSlosherActor('WeaponSlosherLauncher', 's3-slosher-launcher', 14.7, 0.092);
  const move = makeMove();
  const target = { id: 9, pos: { x: 0, y: 0, z: 11.5 } };
  const brain = { react: 0, strafeS: 0.4, t: 3.0, ph1: 0.2, target, lostTimer: 0.5 };
  const coverCtx = {
    family: 'slosher', dist: 11.5, range: 14.7, dx: 0, dz: 11.5,
    enemyVisible: false, aimed: false, off: 0.08, inkFrac: 0.75,
    idealYaw: 0, idealPitch: -0.02, wantYaw: 0.02, wantPitch: -0.02,
  };

  let shots = 0;
  for (let i = 0; i < 6; i++) {
    actor.intent.fire = false;
    const res = applySlosherCombat(brain, {}, actor, 1 / 60, move, coverCtx);
    if (actor.intent.fire) {
      shots++;
      assert.ok(res && res.wantPitch >= 0.16, `over-cover lob elevates pitch, got ${res?.wantPitch}`);
    }
  }
  assert.equal(shots, SLOSHER_ARCHETYPES.machine.coverShotCap, 'over-cover lobbing respects coverShotCap');
});

test('combat ink management dips to squid refill on own ink when below shot ink cost', () => {
  const actor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117);
  const move = makeMove();
  const brain = { react: 0, strafeS: 0.3, t: 1.0, ph1: 0.1 };

  applySlosherCombat(brain, {}, actor, 1 / 60, move, {
    family: 'slosher', dist: 16.0, range: 20.7, dx: 0, dz: 16.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.09,
    idealYaw: 0, idealPitch: -0.01, wantYaw: 0, wantPitch: -0.01,
  });
  assert.equal(actor.intent.fire, false, 'Explosher does not dry-fire below 11.7% ink cost');
  assert.equal(actor.intent.squid, true, 'Explosher dips into own ink to refill');
});

test('applySlosherTurfPaint executes rhythmic sector stepping and between-swing squid-glide', () => {
  const actor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117);
  const profile = deriveTrackBPaintProfile(actor.weapon, 'slosher');
  const brain = { _turfPaintValidated: true, _slosherPrevCd: 0 };
  const move = makeMove();

  // Right after swing (cooldown jumps 0 -> 0.70s, inkFrac=0.45 < 0.55 recovery, on own ink):
  // steps sector lane and squid-glides during long cooldown
  actor.weaponRunner.cooldown = 0.70;
  const aim = applySlosherTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.45, {
    profile, wantPaintNow: true, currentWantYaw: 0, currentWantPitch: profile.pitch,
  });
  assert.ok(aim && Math.abs(aim.wantYaw - 0.34) < 1e-6, 'Explosher steps to +0.34 rad lane between swings');
  assert.equal(actor.intent.squid, true, 'Explosher squid-glides on own ink during long 55F paint cooldown');
  assert.equal(actor.intent.fire, false);

  // When cooldown finishes: fires cleanly
  actor.weaponRunner.cooldown = 0;
  actor.intent.squid = false;
  applySlosherTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.70, {
    profile, wantPaintNow: true, currentWantYaw: 0, currentWantPitch: profile.pitch,
  });
  assert.equal(actor.intent.fire, true, 'Explosher fires when cooldown reaches 0');
});

test('applySlosherCombat reuses scratch _aimOut object (zero hot-path allocations)', () => {
  const actor = makeSlosherActor('WeaponSlosherStrong', 'slosher', 14.5, 0.076);
  const move = makeMove();
  const brain = { react: 0, strafeS: 0.4, t: 1.0, ph1: 0.2 };
  const ctx = {
    family: 'slosher', dist: 12.0, range: 14.5, dx: 0, dz: 12.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.02, wantYaw: 0, wantPitch: -0.02,
  };
  const r1 = applySlosherCombat(brain, {}, actor, 1 / 60, move, ctx);
  const r2 = applySlosherCombat(brain, {}, actor, 1 / 60, move, ctx);
  assert.ok(r1 !== null && r1 === r2, 'scratch _aimOut reference is reused across ticks');
});

test('Explosher (s3-slosher-washtub) physics-fitted floor-splash pitch curve & mid-duel pointSensor suppression', () => {
  const exp = SLOSHER_ARCHETYPES.explosher;
  const p7 = computeSlosherCombatPitch(7.0, 20.7, Math.atan2(-0.25, 7.0), Math.atan2(-0.25, 7.0), exp, false);
  const p14 = computeSlosherCombatPitch(14.5, 20.7, Math.atan2(-0.25, 14.5), Math.atan2(-0.25, 14.5), exp, false);
  const p207 = computeSlosherCombatPitch(20.7, 20.7, Math.atan2(-0.25, 20.7), Math.atan2(-0.25, 20.7), exp, false);
  assert.ok(p7 <= 0.02 && p7 >= -0.02, `Explosher at 7m stays inside authored-muzzle 90-dmg window, got ${p7}`);
  assert.ok(p14 <= -0.02 && p14 >= -0.05, `Explosher at 14.5m stays inside authored-muzzle 90-dmg window, got ${p14}`);
  assert.ok(p207 > 0.04, `Explosher at 20.7m lifts smoothly to full reach, got ${p207}`);

  // Suppress mid-duel 0-damage pointSensor throw when enemy is visible within 17m
  const actor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117);
  actor.weapon.sub = 'pointSensor';
  actor.intent.sub = true;
  const brain = { react: 0, strafeS: 0.5, t: 1.0, ph1: 0.2, _bombAim: true };
  applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), {
    family: 'slosher', dist: 12.0, range: 20.7, dx: 0, dz: 12.0,
    enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.7,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(actor.intent.sub, false, 'Explosher cancels 0-damage pointSensor mid-duel');
  assert.equal(actor.intent.fire, true, 'Explosher fires main shot instead of throwing pointSensor');
});

test('Explosher H1: 60Hz ballistic pitch curve matches flat landing & attenuates high-ground downward drop', () => {
  const exp = SLOSHER_ARCHETYPES.explosher;
  const flatCases = [
    [6.0, 0.010],
    [8.0, -0.008],
    [10.0, -0.020],
    [12.0, -0.030],
    [14.0, -0.035],
    [16.0, -0.025],
    [18.0, 0.000],
    [20.0, 0.035],
    [20.7, 0.060],
  ];
  for (const [d, expected] of flatCases) {
    const ideal = Math.atan2(-0.25, d);
    const got = computeSlosherCombatPitch(d, 20.7, ideal, ideal, exp, false);
    assert.ok(
      Math.abs(got - expected) <= 0.012,
      `Explosher flat pitch at ${d}m: expected ~${expected}, got ${got}`
    );
  }

  // High-ground downward shot (dy=-3m at d=14m -> idealPitch ~ -0.21): must attenuate negative arcComp
  // so projectile does not short-fall into the ledge/ground far ahead of target.
  const highGroundPitch = computeSlosherCombatPitch(14.0, 20.7, -0.21, -0.21, exp, false);
  assert.ok(
    highGroundPitch > -0.32 && highGroundPitch < -0.21,
    `Explosher high-ground downward pitch attenuates negative arcComp, got ${highGroundPitch}`
  );
});

test('Explosher H1: no sloshAimOffTol self-lock at 8..10m when aimPitch tracks ballistic targetPitch', () => {
  const exp = SLOSHER_ARCHETYPES.explosher;
  for (const dist of [8.0, 10.0]) {
    const idealPitch = Math.atan2(-0.25, dist);
    const targetPitch = computeSlosherCombatPitch(dist, 20.7, idealPitch, idealPitch, exp, false);
    const actor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117);
    const brain = {
      react: 0, strafeS: 0.4, t: 1.0, ph1: 0.2,
      aimYaw: 0.02, aimPitch: targetPitch,
    };
    // Simulate bots.js off = hypot(aimYaw - idealYaw, aimPitch - idealPitch) >= 0.22
    const offVsIdeal = Math.hypot(0.02, targetPitch - idealPitch);
    const res = applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), {
      family: 'slosher', dist, range: 20.7, dx: 0, dz: dist,
      enemyVisible: true, aimed: false, off: Math.max(offVsIdeal, 0.24), inkFrac: 0.8,
      idealYaw: 0, idealPitch, wantYaw: 0, wantPitch: idealPitch,
    });
    assert.equal(actor.intent.fire, true, `Explosher at ${dist}m fires without self-lock (offVsIdeal=${offVsIdeal.toFixed(3)})`);
    assert.ok(res && Math.abs(res.wantPitch - targetPitch) < 1e-6, `Explosher maintains ballistic targetPitch at ${dist}m`);
  }
});

test('Explosher H2: botWeakWeaponCombat integrated path suppresses mid-duel 0-damage pointSensor', () => {
  const actor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117);
  actor.weapon.sub = 'pointSensor';
  actor.intent.sub = true;
  const brain = { react: 0, strafeS: 0.4, t: 1.0, ph1: 0.2, _bombAim: true, aimYaw: 0, aimPitch: -0.186 };
  const res = botWeakWeaponCombat(brain, {}, actor, 1 / 60, makeMove(), {
    family: 'slosher', dist: 12.0, range: 20.7, dx: 0, dz: 12.0,
    enemyVisible: true, aimed: true, off: 0.05, inkFrac: 0.75,
    idealYaw: 0, idealPitch: -0.02, wantYaw: 0, wantPitch: -0.02,
  });
  assert.equal(actor.intent.sub, false, 'integrated botWeakWeaponCombat cancels pointSensor mid-duel');
  assert.equal(brain._bombAim, false, 'integrated botWeakWeaponCombat clears _bombAim');
  assert.equal(actor.intent.fire, true, 'integrated botWeakWeaponCombat fires main Explosher shot');
  assert.ok(res && Number.isFinite(res.wantPitch), 'integrated path returns ballistic pitch');
});

test('Non-target sloshers (Bucket/Tri/Machine/Blob/Dread) remain unaffected by Explosher changes', () => {
  const cases = [
    ['bucket', 12.0, 14.5],
    ['tri', 8.5, 11.0],
    ['machine', 12.0, 14.7],
    ['blob', 15.0, 18.0],
    ['dread', 12.0, 15.5],
  ];
  for (const [key, dist, range] of cases) {
    const a = SLOSHER_ARCHETYPES[key];
    const u = Math.max(0, Math.min(1, (dist - a.arcStartDist) / Math.max(1.0, a.arcEndDist - a.arcStartDist)));
    const expected = -0.02 + (a.arcPitchNear + (a.arcPitchFar - a.arcPitchNear) * u);
    const got = computeSlosherCombatPitch(dist, range, -0.02, -0.02, a, false);
    assert.ok(Math.abs(got - expected) < 1e-6, `${key} combat pitch unchanged: expected ${expected}, got ${got}`);
  }
});

test('Explosher H3: suppresses damage-hop jump and triggers rear squid disengage latch under close threat', () => {
  // 1. Suppresses involuntary jump under immediate fire (evadeJumpCd === 0 and dodgeCd suppressed)
  const actor1 = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117, { hp: 80, lastDamage: 0.1 });
  actor1.intent.jump = true;
  const brain1 = { react: 0, strafeS: 0.4, t: 1.0, ph1: 0.2, dodgeCd: 0, aimYaw: 0, aimPitch: -0.163 };
  applySlosherCombat(brain1, {}, actor1, 1 / 60, makeMove(), {
    family: 'slosher', dist: 14.0, range: 20.7, dx: 0, dz: 14.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.018, wantYaw: 0, wantPitch: -0.018,
  });
  assert.equal(actor1.intent.jump, false, 'Explosher suppresses damage-hop jump');
  assert.ok(brain1.dodgeCd > 0, 'Explosher sets dodgeCd to suppress bots.js damage-hop');

  // 2. Close danger (<12m, hp<55, lastDamage<0.8, onOwnInk) triggers rear squid disengage latch
  const actor2 = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117, { hp: 45, lastDamage: 0.2 });
  const move2 = makeMove();
  const brain2 = { react: 0, strafeS: 0.4, t: 1.0, ph1: 0.2, aimYaw: 0, aimPitch: -0.207 };
  applySlosherCombat(brain2, {}, actor2, 1 / 60, move2, {
    family: 'slosher', dist: 10.0, range: 20.7, dx: 0, dz: 10.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.025, wantYaw: 0, wantPitch: -0.025,
  });
  assert.equal(actor2.intent.squid, true, 'Explosher enters squid disengage under close low-HP threat');
  assert.equal(actor2.intent.fire, false, 'Explosher stops firing during emergency rear disengage');
  assert.ok(move2.z < -0.7, `Explosher retreats away from close threat, got move.z=${move2.z}`);
});

test('Explosher H4: uniform 3-lane turf sector cycle and reduced paint form-switching', () => {
  const actor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117);
  const profile = deriveTrackBPaintProfile(actor.weapon, 'slosher');
  const brain = { _turfPaintValidated: true, _slosherPrevCd: 0 };
  const move = makeMove();
  const yaws = [];
  for (let i = 0; i < 3; i++) {
    // Simulate cooldown jump (0 -> 0.70) for each swing
    brain._slosherPrevCd = 0;
    actor.weaponRunner.cooldown = 0.70;
    const aim = applySlosherTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.70, {
      profile, wantPaintNow: true, currentWantYaw: 0, currentWantPitch: profile.pitch,
    });
    yaws.push(Number(aim.wantYaw.toFixed(2)));
  }
  // Must visit +0.34, -0.34, 0.00 evenly (no 50% center duplication)
  assert.deepEqual(yaws, [0.34, -0.34, 0], `Explosher turf swings cycle 3 uniform lanes, got ${JSON.stringify(yaws)}`);

  // Mid ink (< 0.80) during cooldown (> 0.14): squid-glides on own ink to advance & recover ink without holdKid lock
  actor.intent.squid = false;
  actor.weaponRunner.cooldown = 0.40;
  brain._slosherPrevCd = 0.42;
  const midInkCtx = {
    profile, wantPaintNow: true, currentWantYaw: 0, currentWantPitch: profile.pitch, holdKid: false,
  };
  applySlosherTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.65, midInkCtx);
  assert.equal(actor.intent.squid, true, 'Explosher squid-glides during cooldown when ink < 0.80');
  assert.equal(midInkCtx.holdKid, false, 'Explosher does not lock holdKid=true during between-swing squid glide');

  // Low ink (< 0.55) with cd > 0.22: dips into squid-glide to recover ink
  actor.intent.squid = false;
  actor.weaponRunner.cooldown = 0.30;
  const lowInkCtx = {
    profile, wantPaintNow: true, currentWantYaw: 0, currentWantPitch: profile.pitch, holdKid: false,
  };
  applySlosherTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.45, lowInkCtx);
  assert.equal(actor.intent.squid, true, 'Explosher squid-glides when ink < 0.55 and cd > 0.22');
});

test('Explosher R1: flat 1.5m pitch unattenuated & C0 continuity across -0.26 / +0.36 boundaries', () => {
  const exp = SLOSHER_ARCHETYPES.explosher;
  const flat15Ideal = Math.atan2(-0.25, 1.5);
  const p15 = computeSlosherCombatPitch(1.5, 20.7, flat15Ideal, flat15Ideal, exp, false);
  assert.ok(Math.abs(p15 - 0.030) < 1e-6, `flat 1.5m pitch must not attenuate, got ${p15}`);

  const loIn = computeSlosherCombatPitch(12.0, 20.7, -0.2599, -0.2599, exp, false);
  const loOut = computeSlosherCombatPitch(12.0, 20.7, -0.2601, -0.2601, exp, false);
  assert.ok(Math.abs(loIn - loOut) < 0.002, `continuous across -0.26 boundary: ${loIn} vs ${loOut}`);

  const hiIn = computeSlosherCombatPitch(12.0, 20.7, 0.3599, 0.3599, exp, false);
  const hiOut = computeSlosherCombatPitch(12.0, 20.7, 0.3601, 0.3601, exp, false);
  assert.ok(Math.abs(hiIn - hiOut) < 0.002, `continuous across +0.36 boundary: ${hiIn} vs ${hiOut}`);
});

test('Explosher R1: disengageT guards water, wall-stuck, high-ground, Ranked preserveMove, and respawn/turf reset', () => {
  const baseCtx = {
    family: 'slosher', dist: 9.0, range: 20.7, dx: 0, dz: 9.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.028, wantYaw: 0, wantPitch: -0.028,
  };

  // 1. High ground (dy <= -0.9) and Ranked preserveMove block disengage
  for (const extraCtx of [{ dy: -1.5 }, { preserveMove: true }]) {
    const actor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117, { hp: 40, lastDamage: 0.2 });
    const brain = { react: 0, strafeS: 0.4, t: 1.0, ph1: 0.2, aimYaw: 0, aimPitch: -0.22 };
    applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), { ...baseCtx, ...extraCtx });
    assert.equal(actor.intent.squid, false, `disengage blocked for ${JSON.stringify(extraCtx)}`);
  }

  // 2. Near-water fallback steers laterally and clears latch instead of backing into water
  const waterActor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117, { hp: 40, lastDamage: 0.2 });
  const waterBrain = { react: 0, strafeS: 0.5, t: 1.0, ph1: 0.2, aimYaw: 0, aimPitch: -0.22, _nearWater: () => false };
  applySlosherCombat(waterBrain, {}, waterActor, 1 / 60, makeMove(), baseCtx);
  assert.equal(waterActor.intent.squid, true, 'disengage starts safely away from water');
  waterBrain._nearWater = () => true;
  waterActor.intent.squid = false;
  const waterMove = makeMove();
  applySlosherCombat(waterBrain, {}, waterActor, 1 / 60, waterMove, baseCtx);
  assert.equal(waterActor.intent.squid, false, 'near-water cancels rear squid disengage');
  assert.ok(Math.abs(waterMove.x) > 0.5, `near-water falls back to lateral evasion, got x=${waterMove.x}`);

  // 3. Wall-stuck (noProg >= 0.25) falls back to lateral evasion
  const wallActor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117, { hp: 40, lastDamage: 0.2 });
  const wallBrain = { react: 0, strafeS: 0.5, t: 1.0, ph1: 0.2, aimYaw: 0, aimPitch: -0.22, noProg: 0 };
  applySlosherCombat(wallBrain, {}, wallActor, 1 / 60, makeMove(), baseCtx);
  wallBrain.noProg = 0.30;
  wallActor.intent.squid = false;
  const wallMove = makeMove();
  applySlosherCombat(wallBrain, {}, wallActor, 1 / 60, wallMove, baseCtx);
  assert.equal(wallActor.intent.squid, false, 'wall-stuck cancels rear squid disengage');

  // 4. Respawn (!actor.alive) and applySlosherTurfPaint clear stale disengageT
  const deadActor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117, { hp: 40, lastDamage: 0.2 });
  const deadBrain = { react: 0, strafeS: 0.5, t: 1.0, ph1: 0.2, aimYaw: 0, aimPitch: -0.22 };
  applySlosherCombat(deadBrain, {}, deadActor, 1 / 60, makeMove(), baseCtx);
  deadActor.alive = false;
  applySlosherCombat(deadBrain, {}, deadActor, 1 / 60, makeMove(), baseCtx);
  deadActor.alive = true;
  deadActor.hp = 100;
  deadActor.lastDamage = 5;
  deadActor.intent.squid = false;
  applySlosherCombat(deadBrain, {}, deadActor, 1 / 60, makeMove(), { ...baseCtx, dist: 11.0 });
  assert.equal(deadActor.intent.squid, false, 'respawn clears stale disengageT latch');
});

test('Explosher m6-r1 E1: paint refill latch resumes at 0.56 cap, not #2092 0.86 (regression)', () => {
  // Fails on D (3eaeb3991): resume threshold 0.86 keeps the latch at inkFrac 0.60
  // (fire=false, squid=true). Expected on E1: latch clears (0.60 >= 0.56 cap for
  // minPaintInk 0.234) and validated paint fires at cd=0. Non-Explosher sloshers
  // use the same formula in both builds, so this also guards the shared path.
  const actor = makeSlosherActor('WeaponSlosherWashtub', 's3-slosher-washtub', 20.7, 0.117);
  const profile = deriveTrackBPaintProfile(actor.weapon, 'slosher');
  const brain = { _turfPaintValidated: true, _slosherPrevCd: 0, _slosherRefillLatch: true };
  actor.weaponRunner.cooldown = 0;
  applySlosherTurfPaint(brain, {}, actor, 1 / 60, makeMove(), true, 0, 0.60, {
    profile, wantPaintNow: true, currentWantYaw: 0, currentWantPitch: profile.pitch,
  });
  assert.equal(brain._slosherRefillLatch, false, 'Explosher paint latch clears at inkFrac 0.60 (resume cap 0.56)');
  assert.equal(actor.intent.fire, true, 'Explosher resumes paint fire at inkFrac 0.60 without waiting for 0.86');
  assert.equal(actor.intent.squid, false, 'Explosher does not stay in squid-refill at inkFrac 0.60');
});

test('Tri-Slosher closes in ink during a long recovery but does not dive right before an aimed swing', () => {
  const actor = makeSlosherActor('WeaponSlosherDiffusion','s3-slosher-diffusion',11,0.057);
  const brain = {react:0,strafeS:0.6,t:2,ph1:0.4};
  const ctx = {family:'slosher',dist:9.5,range:11,dx:0,dz:9.5,enemyVisible:true,aimed:true,off:0.04,inkFrac:0.8,
    idealYaw:0,idealPitch:-0.02,wantYaw:0,wantPitch:-0.02};
  for (const [cd,squid,fire] of [[0.25,true,false],[0.10,false,false],[0,false,true]]) {
    actor.weaponRunner.cooldown=cd;
    actor.intent.fire=false;
    actor.intent.squid=false;
    const move=makeMove();
    applySlosherCombat(brain,{},actor,1/60,move,ctx);
    assert.equal(actor.intent.squid,squid,'own-ink stance at cooldown '+cd);
    assert.equal(actor.intent.fire,fire,'shot at cooldown '+cd);
    assert.ok(move.z>0.7,'continue closing the gap');
  }
});
