// DUEL-20261211-SPLATLING-HOP (follow-up to DUEL-20261211-EXAM-HOP, L1/L3):
// every splatling charges airborne at a reduced rate in the catalog runner
// (main-weapon-catalog.mjs: airRate = 1/InkEmptyChargeTimes, default 3):
//   standard  splatling            48F/72F,  times absent->3 (1/3 rate)
//   hyper     s3-spinner-hyper    120F/150F, times=3        (1/3 rate)
//   downpour  s3-spinner-downpour   1F/100F, times=6        (1/6 rate)
//   serein    s3-spinner-serein    38F/76F,  times=5        (1/5 rate)
// Yet only quick (pre-existing) and hypershort (EXAM-HOP) suppressed the
// upstream bots.js under-fire dodge-hop (lastDamage<0.25 -> jump) while
// charging. A hop therefore tripled (standard/hyper) to sextupled (downpour)
// the remaining charge time exactly while being shot.
// Candidate-all measurement (base 6e7cf208b vs candidate, NZAP85 no-sub-special
// both sides + long opponent, see REPORT.md): hyper and downpour were
// non-negative on both NZAP sets (13101..13808, 101..808) and are KEPT below;
// standard (negative on all sets) and serein (negative on 101..808) are
// REJECTED and asserted untouched. This split replaces the candidate-all
// assertion for those two weapons; hypershort (EXAM-HOP) is the kept guard.
// Failing input (base 6e7cf208b): each kept weapon below, charging at 10m,
// charge 0.30, jump preset true (hop already decided), dodgeCd 0 ->
// base leaves jump=true and dodgeCd=0; expected jump=false, dodgeCd>=0.25,
// fire decision unchanged (still charging: 0.30 is below every band's
// release spin at 10m). Hypershort is the already-integrated guard.
// Streaming keeps the hop (timer-based stream cadence; the EXAM-HOP
// charging+streaming variant measured direction-negative, M3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { applySplatlingCombat } from '../runtime/bot-ai-splatling.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}
function makeActor({ id = 1, weapon, wr = {}, groundTeam = 1, hp = 70, netLife } = {}) {
  return {
    id, groundTeam, hp, lastDamage: 0.1, alive: true, netLife,
    weapon,
    weaponRunner: { charging: false, streaming: false, charge: 0, cooldown: 0, burstFrac: 0, ...wr },
    intent: { fire: false, squid: false, jump: true, sub: false, special: false },
  };
}

const CANDIDATES = [
  { key: 'hyper', weapon: { id: 's3-spinner-hyper', sourceMainActor: 'WeaponSpinnerHyper', range: 22 } },
  { key: 'downpour', weapon: { id: 's3-spinner-downpour', sourceMainActor: 'WeaponSpinnerDownpour', range: 20 } },
  { key: 'hypershort', weapon: { id: 's3-spinner-hypershort', sourceMainActor: 'WeaponSpinnerHyperShort', range: 17 } },
];
// Measured and rejected (see header): suppression must NOT leak into these.
const REJECTED = [
  { key: 'standard', weapon: { id: 'splatling', sourceMainActor: 'WeaponSpinnerStandard', range: 18 } },
  { key: 'serein', weapon: { id: 's3-spinner-serein', sourceMainActor: 'WeaponSpinnerSerein', range: 19 } },
];
const CTX = (range) => ({ dist: 10, range, dx: 0, dz: 10, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8 });

for (const { key, weapon } of CANDIDATES) {
  test(`SPLATLING-HOP: ${key} charging under fire does not dodge-hop`, () => {
    const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, _splatlingShotCount: 1 };
    const actor = makeActor({ id: 21, weapon, wr: { charging: true, charge: 0.30, cooldown: 0 } });
    applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX(weapon.range));
    assert.equal(actor.intent.jump, false, `${key} charging: dodge-hop cleared so charge stays at grounded rate`);
    assert.ok((brain.dodgeCd || 0) >= 0.25, `${key} charging: dodgeCd floored, got ${brain.dodgeCd}`);
    assert.equal(actor.intent.fire, true, `${key} charge decision unchanged: still charging at 0.30 below release spin`);
  });

  test(`SPLATLING-HOP: ${key} streaming keeps upstream hop (charging-only scope)`, () => {
    const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, _splatlingShotCount: 1 };
    const actor = makeActor({ id: 22, weapon, wr: { streaming: true, burstFrac: 0.8, cooldown: 0 } });
    applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX(weapon.range));
    assert.equal(actor.intent.jump, true, `${key} streaming: jump untouched`);
    assert.equal(brain.dodgeCd || 0, 0, `${key} streaming: dodgeCd untouched`);
  });

  test(`SPLATLING-HOP: ${key} idle keeps upstream jump`, () => {
    const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, _splatlingShotCount: 1 };
    const actor = makeActor({ id: 23, weapon, wr: { charging: false, streaming: false, charge: 0, cooldown: 0.2 } });
    applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX(weapon.range));
    assert.equal(actor.intent.jump, true, `${key} idle: jump not suppressed`);
    assert.equal(brain.dodgeCd || 0, 0, `${key} idle: dodgeCd untouched`);
  });
}

test('SPLATLING-HOP fair-play: suppression reads only own runner state, never a hidden enemy', () => {
  const hiddenEnemy = new Proxy({}, {
    get() { throw new Error('hidden-truth violation: read live enemy state'); },
  });
  for (const { key, weapon } of CANDIDATES) {
    const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, lostTimer: 0, target: hiddenEnemy, _splatlingShotCount: 1 };
    const actor = makeActor({ id: 24, weapon, wr: { charging: true, charge: 0.30, cooldown: 0 } });
    applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), { ...CTX(weapon.range), enemyVisible: false });
    assert.equal(actor.intent.jump, false, `${key}: hop suppressed from own wr.charging alone`);
    assert.ok((brain.dodgeCd || 0) >= 0.25, `${key}: dodgeCd floored without reading hidden enemy`);
  }
});

test('SPLATLING-HOP death residual (L1): floored dodgeCd does not survive a life change', () => {
  // bots.js returns early while dead (before its dodgeCd decrement), so a
  // suppression-floored 0.25 would otherwise freeze across death and decay
  // over the first 0.25s of the next life. The splatling life-state sync runs
  // at the top of applySplatlingCombat on the respawn tick, before the
  // upstream hop check, so clearing the suppression residual there is enough.
  const weapon = CANDIDATES[2].weapon; // hypershort: already-integrated guard
  const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, _splatlingShotCount: 1 };
  const actor = makeActor({ id: 25, weapon, netLife: 1, wr: { charging: true, charge: 0.30, cooldown: 0 } });
  applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX(weapon.range));
  assert.ok((brain.dodgeCd || 0) >= 0.25, 'charging tick floored dodgeCd');
  // Respawn: new netLife, idle. The floored residual must be gone.
  actor.netLife = 2;
  actor.weaponRunner = { charging: false, streaming: false, charge: 0, cooldown: 0.2, burstFrac: 0 };
  actor.intent.jump = true;
  applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX(weapon.range));
  assert.equal(brain.dodgeCd || 0, 0, 'suppression residual cleared across death/life change');
});

test('SPLATLING-HOP scope: life change does not clear an upstream (non-suppression) dodgeCd', () => {
  // Upstream hop sets dodgeCd 2..4.5s; that baseline cooldown must survive a
  // life change untouched -- only the <=0.25 suppression floor is ours to clear.
  const weapon = CANDIDATES[2].weapon; // hypershort (flag never set in this scenario)
  const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 2.5, _splatlingShotCount: 1, _splatlingLife: 1 };
  const actor = makeActor({ id: 26, weapon, netLife: 2, wr: { charging: false, streaming: false, charge: 0, cooldown: 0.2 } });
  applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX(weapon.range));
  assert.equal(brain.dodgeCd, 2.5, 'upstream dodgeCd preserved across life change');
});

test('SPLATLING-HOP scope: stale suppression flag does not clear a later upstream dodgeCd', () => {
  // Our floor is <=0.25s. If the upstream hop later fires (only possible once
  // dodgeCd<=0) it replaces dodgeCd with 2..4.5s; a subsequent life change
  // must preserve that upstream cooldown, not our stale residual flag.
  const weapon = CANDIDATES[1].weapon; // hyper
  const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, _splatlingShotCount: 1 };
  const actor = makeActor({ id: 27, weapon, netLife: 1, wr: { charging: true, charge: 0.30, cooldown: 0 } });
  applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX(weapon.range));
  assert.ok((brain.dodgeCd || 0) >= 0.25, 'charging tick floored dodgeCd');
  brain.dodgeCd = 2.5; // upstream hop cooldown after our residual expired
  actor.netLife = 2;
  actor.weaponRunner = { charging: false, streaming: false, charge: 0, cooldown: 0.2, burstFrac: 0 };
  applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX(weapon.range));
  assert.equal(brain.dodgeCd, 2.5, 'upstream dodgeCd preserved despite stale suppression flag');
});

for (const { key, weapon } of REJECTED) {
  test(`SPLATLING-HOP rejected: ${key} charging keeps upstream hop (measured negative, no leak)`, () => {
    const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, _splatlingShotCount: 1 };
    const actor = makeActor({ id: 28, weapon, wr: { charging: true, charge: 0.30, cooldown: 0 } });
    applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX(weapon.range));
    assert.equal(actor.intent.jump, true, `${key} charging: jump untouched (rejected by bench)`);
    assert.equal(brain.dodgeCd || 0, 0, `${key} charging: dodgeCd untouched (rejected by bench)`);
  });
}
