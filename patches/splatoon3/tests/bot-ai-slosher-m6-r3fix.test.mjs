import test from 'node:test';
import assert from 'node:assert/strict';
import { applySlosherCombat, applySlosherTurfPaint } from '../runtime/bot-ai-slosher.mjs';
import { deriveTrackBPaintProfile } from '../runtime/bot-ai-ballistic-paint.mjs';

// m6-r3fix regression (Phase 4 R3, m3 p4-R3-m3.md L1):
// The explosher life-change reset in getSlosherState cleared only
// disengageT / combatRefillLatch / prevCombatCd, so the remaining temporary
// slosher state (cover-lob budget, turf sector-stepping edge/index, turf
// refill latch, combat jump cooldown, second-wave timer) survived into the
// next life. Sibling adapters reset their full temporary state on life
// change; explosher must do the same. The reset now covers every slosher
// (see the respawn test below); only disengageT stays explosher-only.

function makeMove() {
  return {
    x: 0, y: 0, z: 1,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeActor(id, sourceMainActor, range, inkConsume, extra = {}) {
  return {
    id: 7, team: 0, alive: true, grounded: true, groundTeam: 1, form: 'kid',
    pos: { x: 0, y: 0, z: 0 }, lastDamage: 5, hp: 100, ink: 0.8,
    weapon: {
      id, kind: 'slosher', sourceMainActor, range,
      catalogRecord: {
        family: 'slosher', sourceActor: sourceMainActor, matchmakingRange: range,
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

function combatCtx(over = {}) {
  return {
    family: 'slosher', dist: 12.0, range: 20.7, dx: 0, dz: 12.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.02, wantYaw: 0, wantPitch: -0.02,
    ...over,
  };
}

test('r3fix: explosher turf sector/step + refill latch state does not survive a life change (turf entry)', () => {
  const actor = makeActor('s3-slosher-washtub', 'WeaponSlosherWashtub', 20.7, 0.117, { netLife: 1 });
  const profile = deriveTrackBPaintProfile(actor.weapon, 'slosher');
  const brain = { _turfPaintValidated: true, _slosherPrevCd: 0, mode: 'paint' };
  const move = makeMove();
  const turfCtx = () => ({
    profile, wantPaintNow: true, currentWantYaw: 0, currentWantPitch: profile.pitch,
  });

  // Prime sector stepping: cooldown edge 0 -> 0.70 advances the lane index.
  actor.weaponRunner.cooldown = 0.70;
  const aim1 = applySlosherTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.70, turfCtx());
  assert.equal(brain._slosherSectorIdx, 1, 'prime: sector index advanced to lane 1');
  assert.equal(brain._slosherPrevCd, 0.70, 'prime: sector edge tracker holds cooldown');
  assert.ok(Math.abs(aim1.wantYaw - 0.34) < 1e-6, 'prime: first post-swing lane is +0.34 rad');

  // Prime the turf refill latch: ink below the paint floor on own ink.
  actor.intent.squid = false;
  applySlosherTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.10, turfCtx());
  assert.equal(brain._slosherRefillLatch, true, 'prime: turf refill latch engaged at low ink');

  // Respawn: netLife changes. The very next slosher entry is turf paint
  // (no combat call in between), so the life-change reset must fire here.
  actor.netLife = 2;
  actor.weaponRunner.cooldown = 0;
  actor.intent.fire = false;
  actor.intent.squid = false;
  const aim2 = applySlosherTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.30, turfCtx());
  assert.equal(brain._slosherPrevCd, 0, 'sector edge tracker reset on life change');
  assert.equal(brain._slosherSectorIdx, 0, 'sector lane index reset on life change');
  assert.equal(brain._slosherRefillLatch, false, 'turf refill latch reset on life change');
  assert.ok(Math.abs(aim2.wantYaw) < 1e-6, `post-respawn lane is center (0 rad), got ${aim2.wantYaw}`);
  assert.equal(actor.intent.fire, true, 'post-respawn paint resumes at ink 0.30 without stale latch (resume cap 0.56)');
  assert.equal(actor.intent.squid, false, 'post-respawn bot does not squid-refill on a stale latch');
});

test('r3fix: explosher over-cover lob budget does not survive a life change', () => {
  const actor = makeActor('s3-slosher-washtub', 'WeaponSlosherWashtub', 20.7, 0.117, { netLife: 1 });
  const target = { id: 9, pos: { x: 0, y: 0, z: 12.0 } };
  const brain = { mode: 'fight', react: 0, strafeS: 0.4, t: 1.0, ph1: 0.2, target, lostTimer: 0.5 };
  const coverCtx = combatCtx({ enemyVisible: false, aimed: false });
  const move = makeMove();

  // Spend the whole coverShotCap (2) on the same lost target in life 1.
  let shots = 0;
  for (let i = 0; i < 3; i++) {
    actor.intent.fire = false;
    applySlosherCombat(brain, {}, actor, 1 / 60, move, coverCtx);
    if (actor.intent.fire) shots++;
  }
  assert.equal(shots, 2, 'prime: cover-lob budget exhausted at cap=2 within one life');

  // Respawn with the same remembered target still lost: the budget must be
  // fresh again, otherwise the new life inherits a spent cover budget.
  actor.netLife = 2;
  actor.intent.fire = false;
  applySlosherCombat(brain, {}, actor, 1 / 60, move, coverCtx);
  assert.equal(actor.intent.fire, true, 'cover-lob budget reset on life change for explosher');
});

test('respawn: s3-slosher-double brain turf state is reset on a life change', () => {
  const actor = makeActor('s3-slosher-double', 'WeaponSlosherDouble', 16.0, 0.09, { netLife: 1 });
  const brain = {
    mode: 'fight', react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5,
    _slosherPrevCd: 0.42, _slosherSectorIdx: 2, _slosherRefillLatch: true,
  };
  applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(),
    combatCtx({ range: 16.0, dist: 10.0, dz: 10.0 }));
  assert.equal(brain._slosherSectorIdx, 2, 'same life: turf state untouched by combat');
  actor.netLife = 2;
  applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(),
    combatCtx({ range: 16.0, dist: 10.0, dz: 10.0 }));
  assert.equal(brain._slosherPrevCd, 0);
  assert.equal(brain._slosherSectorIdx, 0);
  assert.equal(brain._slosherRefillLatch, false);
});

for (const [id, actorName, range] of [
  ['s3-slosher-strong', 'WeaponSlosherStrong', 16.0],
  ['s3-slosher-diffusion', 'WeaponSlosherDiffusion', 11.0],
  ['s3-slosher-launcher', 'WeaponSlosherLauncher', 16.0],
  ['s3-slosher-bathtub', 'WeaponSlosherBathtub', 16.0],
  ['s3-slosher-double', 'WeaponSlosherDouble', 16.0],
]) {
  test(`respawn: ${id} evade-hop cooldown from the previous life does not carry over`, () => {
    const actor = makeActor(id, actorName, range, 0.07, { netLife: 1, lastDamage: 0.1 });
    const brain = { mode: 'fight', react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5 };
    const ctx = () => combatCtx({ range, dist: range * 0.5, dz: range * 0.5 });
    applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), ctx());
    assert.equal(actor.intent.fire, true, 'prime: fires on aimed target');
    assert.equal(actor.intent.jump, true, 'prime: evade-hop under fire');
    // Same life, next frame: hop is on cooldown.
    actor.intent.jump = false;
    actor.intent.fire = false;
    applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), ctx());
    assert.equal(actor.intent.jump, false, 'same life: hop cooldown holds');
    // Dies and respawns; first fight of the new life under fire can hop again.
    actor.netLife = 2;
    actor.intent.jump = false;
    actor.intent.fire = false;
    applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), ctx());
    assert.equal(actor.intent.jump, true, 'new life: hop cooldown cleared');
  });
}
