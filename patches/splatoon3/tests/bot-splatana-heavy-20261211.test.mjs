// DUEL-20261211-SABER-REACTION-GUARD: the Decavitator (s3-saber-heavy) charge
// must NOT start (or be newly held at full) inside the bot reaction window.
//
// Why this guard exists: starting the 20F charge on a sighting while
// brain.react > 0.08 would act on that sighting before the modelled human
// reaction delay has elapsed, effectively shortening reaction time. The duel
// brief forbids changing perception/reaction; only decisions after the
// reaction delay may change. Base behaviour: canFight requires
// react <= 0.08, and the !canFight branch never starts a charge (an existing
// charge keeps building only below full, `fire = charge < FULL_CHARGE`).
//
// Failing input for a regression: heavy, enemyVisible, brain.react = 0.30
// (normal difficulty 0.32 x 0.7..1.3), seeTimer = 1.2 (confirmed sighting),
// charge = 0, dist 5 m (inside step band), inkFrac 0.85. Expected: intent.fire stays false until react
// elapses; paired control at react = 0 fires immediately (base preserved).
// Fair play: decisions use only ctx.enemyVisible + own react/ink/weapon
// state; never read hidden target live state (Proxy test below).
import test from 'node:test';
import assert from 'node:assert/strict';
import { applySplatanaCombat } from '../runtime/bot-ai-splatana.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeHeavyActor(overrides = {}) {
  return {
    id: 1, team: 0, hp: 100, grounded: true, groundTeam: 1, aimYaw: 0, aimPitch: 0,
    pos: { x: 0, y: 0, z: 0 },
    weapon: {
      id: 's3-saber-heavy', sourceMainActor: 'WeaponSaberHeavy', range: 15,
      sub: 'suction', catalogRecord: { family: 'splatana', sourceActor: 'WeaponSaberHeavy' },
    },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
    _prevIntent: { fire: false },
    weaponRunner: {
      cooldown: 0, charging: false, charge: 0,
      catalogState: { pending: false, melee: false, saberReserve: null },
    },
    ...overrides,
  };
}

function makeCtx(overrides = {}) {
  return {
    family: 'splatana', dist: 9.0, range: 15, dx: 0, dz: 9.0,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.85,
    idealYaw: 0, idealPitch: 0, wantYaw: 0.03, wantPitch: -0.01,
    ...overrides,
  };
}

function makeBrain(overrides = {}) {
  return { react: 0.30, seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 9 } }, ...overrides };
}

test('DUEL-20261211-SABER-REACTION-GUARD: heavy charge does not start during reaction window (own ink, in band)', () => {
  const actor = makeHeavyActor();
  applySplatanaCombat(makeBrain(), {}, actor, 1 / 60, makeMove(), makeCtx({ dist: 5.0, dz: 5.0 }));
  assert.equal(actor.intent.fire, false, 'charge must not start before the reaction delay elapses (react=0.30 > 0.08)');
});

test('DUEL-20261211-SABER-REACTION-GUARD: heavy charge does not start during reaction window (enemy ink)', () => {
  const actor = makeHeavyActor({ groundTeam: 2 });
  applySplatanaCombat(makeBrain(), {}, actor, 1 / 60, makeMove(), makeCtx({ dist: 5.0, dz: 5.0 }));
  assert.equal(actor.intent.fire, false, 'no charge start during reaction window regardless of surface');
});

test('DUEL-20261211-SABER-REACTION-GUARD: full charge is not newly held during reaction window', () => {
  const actor = makeHeavyActor();
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 1.0;
  applySplatanaCombat(makeBrain(), {}, actor, 1 / 60, makeMove(), makeCtx({ dist: 9.0, dz: 9.0 }));
  assert.equal(actor.intent.fire, false, 'base !canFight release at full charge stands; no hold-through-reaction');
});

test('DUEL-20261211-SABER-REACTION-GUARD control: heavy pre-charges immediately once react elapsed', () => {
  // The react-elapsed control is pinned inside the step band at dist 5 m, where
  // the base canFight pre-charge must fire immediately.
  const actor = makeHeavyActor();
  applySplatanaCombat(makeBrain({ react: 0 }), {}, actor, 1 / 60, makeMove(), makeCtx({ dist: 5.0, dz: 5.0 }));
  assert.equal(actor.intent.fire, true, 'existing canFight pre-charge behaviour preserved');
});

test('DUEL-20261211-SABER-REACTION-GUARD fair-play: never reads hidden target live state', () => {
  const guarded = new Proxy({ pos: { x: 0, y: 0, z: 9 }, vel: { x: 0, y: 0, z: 0 } }, {
    get(t, prop) {
      if (['pos', 'vel', 'hp', 'ink', 'form', 'anim'].includes(prop)) {
        throw new Error(`read of hidden/live target.${String(prop)}`);
      }
      return t[prop];
    },
  });
  for (const seeTimer of [1.2, 0.8]) {
    const actor = makeHeavyActor();
    const brain = makeBrain({ seeTimer, target: guarded });
    assert.doesNotThrow(
      () => applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(), makeCtx({ dist: 5.0, dz: 5.0 })),
      `seeTimer=${seeTimer}: combat decision must not read target live state`,
    );
  }
});
