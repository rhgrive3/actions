import test from 'node:test';
import assert from 'node:assert/strict';
import { applySlosherCombat } from '../runtime/bot-ai-slosher.mjs';

// m6-leak regression: s3-slosher-double is NOT a #2092 target weapon, so its
// behaviour must remain identical to the pre-#2092 (A) behaviour. #2092's
// expanded early-return in applySlosherCombat (brain.mode !== 'fight' guard)
// leaked to every slosher archetype. For non-target sloshers the combat
// module must still engage outside 'fight' mode exactly as in A; the mode
// guard is retained only for the #2092 target (explosher / washtub).

function makeMove() {
  return {
    x: 0, y: 0, z: 1,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeActor(id, sourceMainActor, range) {
  return {
    id: 7, team: 0, alive: true, grounded: true, groundTeam: 1, form: 'kid',
    pos: { x: 0, y: 0, z: 0 }, lastDamage: 5, hp: 100, ink: 0.8,
    weapon: {
      id, kind: 'slosher', sourceMainActor, range,
      catalogRecord: {
        family: 'slosher', sourceActor: sourceMainActor, matchmakingRange: range,
        parameters: {
          WeaponParam: { InkConsume: 0.09, RepeatFrame: 30, MoveSpeed: 0.05 },
          MoveParam: { SpawnSpeed: 1.5, GoStraightToBrakeStateFrame: 3 },
        },
      },
    },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
    weaponRunner: { cooldown: 0, charging: false, charge: 0, catalogState: { pending: false } },
  };
}

function combatCtx(over = {}) {
  return {
    family: 'slosher', dist: 8.0, range: 16.0, dx: 0, dz: 8.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: -0.02, wantYaw: 0, wantPitch: -0.02,
    ...over,
  };
}

test('leak: s3-slosher-double combat still engages when brain.mode is not fight (A behaviour)', () => {
  const actor = makeActor('s3-slosher-double', 'WeaponSlosherDouble', 16.0);
  const brain = { mode: 'paint', react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5 };
  const res = applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), combatCtx());
  assert.notEqual(res, null, 'double combat must not early-return in paint mode (leaked guard)');
  assert.equal(actor.intent.fire, true, 'double fires on aimed target in paint mode as in A');
});

test('leak: s3-slosher-double combat engages with mode undefined (A behaviour)', () => {
  const actor = makeActor('s3-slosher-double', 'WeaponSlosherDouble', 16.0);
  const brain = { react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5 };
  const res = applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(), combatCtx());
  assert.notEqual(res, null);
  assert.equal(actor.intent.fire, true);
});

test('target preserved: explosher (s3-slosher-washtub) still early-returns outside fight mode', () => {
  const actor = makeActor('s3-slosher-washtub', 'WeaponSlosherWashtub', 20.7);
  const brain = { mode: 'paint', react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5 };
  const res = applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(),
    combatCtx({ range: 20.7, dist: 12.0, dz: 12.0 }));
  assert.equal(res, null, 'explosher #2092 mode guard must be retained');
  assert.equal(actor.intent.fire, false);
});

test('respawn: s3-slosher-double combat refill latch is cleared on netLife change', () => {
  // The per-life reset now applies to every slosher (it used to be
  // explosher-only, which leaked combat timers into the next life).
  const actor = makeActor('s3-slosher-double', 'WeaponSlosherDouble', 16.0);
  actor.netLife = 1;
  const brain = { mode: 'fight', react: 0, strafeS: 0.5, t: 1.0, ph1: 0.5 };
  const r1 = applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(),
    combatCtx({ dist: 12.0, dz: 12.0, inkFrac: 0.01 }));
  assert.equal(r1, null, 'latch engages: combat returns null for refill');
  assert.equal(actor.intent.squid, true);
  actor.netLife = 2;
  actor.intent.squid = false;
  actor.intent.fire = false;
  applySlosherCombat(brain, {}, actor, 1 / 60, makeMove(),
    combatCtx({ dist: 10.0, dz: 10.0, inkFrac: 0.15 }));
  assert.equal(actor.intent.fire, true, 'new life fires without the previous life refill latch');
});
