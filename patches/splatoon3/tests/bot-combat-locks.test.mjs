// Late-stage override locks (brain._combatLocks) and family movement ownership.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCK_NO_AUTO_SQUID, LOCK_NO_HIT_HOP, LOCK_NO_ANTIJITTER, LOCK_NO_MOVE_SMOOTHING,
  setCombatLock, clearCombatLock, stampCombatLock, hasCombatLock, takeCombatLock,
} from '../runtime/bot-combat-locks.mjs';
import { TARGET_18_COMBAT_IDS, SWARM2_EXTRA_COMBAT_IDS, FAMILY_MOVE_COMBAT_IDS } from '../runtime/bot-weak-weapon-combat.mjs';

test('a tick lock holds only for the brain tick it was set on', () => {
  const b = { t: 1 };
  assert.equal(hasCombatLock(b, LOCK_NO_AUTO_SQUID), false);
  setCombatLock(b, LOCK_NO_AUTO_SQUID);
  assert.equal(hasCombatLock(b, LOCK_NO_AUTO_SQUID), true);
  assert.equal(hasCombatLock(b, LOCK_NO_HIT_HOP), false);
  for (const hz of [30, 60, 120]) {
    const c = { t: 5 };
    setCombatLock(c, LOCK_NO_HIT_HOP);
    c.t += 1 / hz;
    assert.equal(hasCombatLock(c, LOCK_NO_HIT_HOP), false, `${hz} Hz`);
  }
});

test('a duration lock holds for the same seconds at 30/60/120 Hz', () => {
  for (const hz of [30, 60, 120]) {
    const b = { t: 0 };
    setCombatLock(b, LOCK_NO_ANTIJITTER, 0.25);
    let held = 0;
    for (let i = 0; i < hz; i++) { if (hasCombatLock(b, LOCK_NO_ANTIJITTER)) held += 1 / hz; b.t += 1 / hz; }
    assert.ok(Math.abs(held - 0.25) <= 1 / hz + 1e-9, `${hz} Hz held ${held}`);
  }
});

test('stamp, clear and take', () => {
  const b = { t: 2 };
  stampCombatLock(b, LOCK_NO_MOVE_SMOOTHING, true);
  assert.equal(hasCombatLock(b, LOCK_NO_MOVE_SMOOTHING), true);
  stampCombatLock(b, LOCK_NO_MOVE_SMOOTHING, false);
  assert.equal(hasCombatLock(b, LOCK_NO_MOVE_SMOOTHING), false);
  setCombatLock(b, LOCK_NO_ANTIJITTER);
  assert.equal(takeCombatLock(b, LOCK_NO_ANTIJITTER), true);
  assert.equal(takeCombatLock(b, LOCK_NO_ANTIJITTER), false, 'one-shot request is consumed');
  clearCombatLock({ t: 0 }, LOCK_NO_HIT_HOP); // no lock set yet: no throw
  assert.throws(() => setCombatLock(b, 'bogus'));
});

test('family movement ownership covers the rest of the slosher/spinner/brella catalogue without touching the retreat sets', () => {
  for (const id of ['s3-slosher-diffusion', 's3-slosher-bathtub', 's3-slosher-double',
    's3-spinner-downpour', 's3-spinner-serein', 's3-shelter-normal', 's3-shelter-compact', 's3-shelter-focus']) {
    assert.ok(FAMILY_MOVE_COMBAT_IDS.has(id), id);
    assert.ok(!TARGET_18_COMBAT_IDS.has(id) && !SWARM2_EXTRA_COMBAT_IDS.has(id), `${id} stays out of the retreat sets`);
  }
  for (const id of ['slosher', 's3-charger-quick', 's3-charger-keeper', 's3-stringer-normal']) assert.ok(!FAMILY_MOVE_COMBAT_IDS.has(id), id);
});
