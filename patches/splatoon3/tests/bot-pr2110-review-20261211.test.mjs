// PR #2110 external review findings (2026-12-11), each pinned with the failing input.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applySplatlingCombat } from '../runtime/bot-ai-splatling.mjs';
import { botNextHitReady } from '../runtime/bot-engagement.mjs';
import { applyStringerCombat, computeStringerCombatCharge, stringerCombatReleaseCharge } from '../runtime/bot-ai-stringer.mjs';
import { compare } from '../../../scripts/benchmarks/bot-duel-compare.mjs';

function makeMove() {
  return { x: 0, y: 0, z: 1, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; } };
}
function splatlingActor(weapon) {
  return {
    id: 7, groundTeam: 1, hp: 70, lastDamage: 0.1, alive: true, weapon,
    weaponRunner: { charging: false, streaming: false, charge: 0, cooldown: 0, burstFrac: 0 },
    intent: { fire: false, squid: false, jump: true, sub: false, special: false },
  };
}
const CTX = (range) => ({ dist: 10, range, dx: 0, dz: 10, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8 });

// DUEL-20261211-SPLATLING-HOP press tick: the runner reports `charging` only from the next tick, so on
// the press tick (charging=false, cooldown 0, react 0, jump preset by the under-fire dodge) the hop
// stayed and the charge started airborne. Expected: no hop on the press tick for the same archetypes.
test('DUEL-20261211-SPLATLING-HOP: no dodge-hop on the tick that starts the charge', () => {
  for (const weapon of [
    { id: 's3-spinner-hyper', sourceMainActor: 'WeaponSpinnerHyper', range: 22 },
    { id: 's3-spinner-hypershort', sourceMainActor: 'WeaponSpinnerHyperShort', range: 17 },
  ]) {
    const a = splatlingActor(weapon);
    const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0 };
    applySplatlingCombat(brain, {}, a, 1 / 60, makeMove(), CTX(weapon.range));
    assert.equal(a.intent.fire, true, `${weapon.id} presses to start the charge`);
    assert.equal(a.intent.jump, false, `${weapon.id} does not hop on the press tick`);
    assert.ok(brain.dodgeCd >= 0.25, `${weapon.id} floors dodgeCd on the press tick`);
  }
  // Control: the standard splatling (excluded by measurement) keeps the upstream hop.
  const std = splatlingActor({ id: 'splatling', sourceMainActor: 'WeaponSpinnerStandard', range: 18 });
  applySplatlingCombat({ react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0 }, {}, std, 1 / 60, makeMove(), CTX(18));
  assert.equal(std.intent.jump, true, 'standard splatling keeps the hop');
});

// DUEL-20261211-FLUIDV-READY: Wellstring V at charge 0.43 (past its 0.4125 cluster release) was
// "not ready" for the low-HP gate (generic 0.5), so the Bot retreated instead of firing.
test('DUEL-20261211-FLUIDV-READY: Wellstring V readiness follows its cluster release', () => {
  const wellstring = {
    id: 's3-stringer-explosion', sourceMainActor: 'WeaponStringerExplosion', range: 23,
    catalogRecord: { family: 'stringer', parameters: { spl__WeaponStringerParam: {
      ChargeParam: { ChargeFrameMinCharge: 12, ChargeFrameMidCharge: 40, ChargeFrameFullCharge: 80 },
      ShotParam: { ArrowAngleMax: 12, ArrowAngleMid: -4, ArrowAngleMin: -12 } } } },
  };
  const tri = { id: 's3-stringer-normal', sourceMainActor: 'WeaponStringerNormal', range: 25, catalogRecord: { family: 'stringer' } };
  const at = (weapon, charge) => ({ weapon, weaponRunner: { charging: true, charge } });
  assert.equal(botNextHitReady(at(wellstring, 0.43), 'stringer', 10), true, 'Wellstring V ready at 0.43 inside 13.5 m');
  assert.equal(botNextHitReady(at(wellstring, 0.35), 'stringer', 10), false, 'not ready below the cluster draw');
  // Second review finding: at 16 m (e.g. vs a charger) the combat code draws past 0.54, so 0.43 is not ready.
  assert.equal(botNextHitReady(at(wellstring, 0.43), 'stringer', 16), false, 'not ready at 0.43 outside the cluster band');
  // Third review finding (DUEL-20261211-FLUIDV-READY-FAR): at 16 m the combat code keeps drawing to
  // ~0.70 (computeStringerCombatCharge), so 0.6 is not ready; the lowest release there is 0.6836.
  assert.equal(botNextHitReady(at(wellstring, 0.6), 'stringer', 16), false, 'not ready at 0.6 at 16 m');
  assert.equal(botNextHitReady(at(wellstring, 0.69), 'stringer', 16), true, 'ready past the 16 m release');
  assert.equal(botNextHitReady(at(wellstring, 0.9), 'stringer', 20), false, 'not ready below the full draw at 20 m');
  assert.equal(botNextHitReady(at(wellstring, 0.95), 'stringer', 20), true, 'ready at the 20 m release');
  assert.equal(botNextHitReady(at(wellstring, 0.5), 'stringer', 14), false, 'below the explosive floor at 14 m');
  assert.equal(botNextHitReady(at(wellstring, 0.53), 'stringer', 14), true, 'past the explosive floor at 14 m');
  // The readiness bar never exceeds the lowest charge the combat code could release at.
  for (const d of [13.5, 14.5, 15.8, 16, 17, 18, 22]) {
    let lowest = Infinity;
    for (let c = -6; c <= 6; c += 0.5) for (let n = -1; n <= 1; n += 0.25) {
      lowest = Math.min(lowest, computeStringerCombatCharge(wellstring, d, 23, 'explosion', c, 0, n));
    }
    assert.equal(botNextHitReady(at(wellstring, lowest), 'stringer', d), true, `ready at the lowest release (${d} m)`);
  }
  assert.equal(botNextHitReady(at(wellstring, 0.43), 'stringer'), false, 'unknown distance keeps the generic 0.5');
  assert.equal(botNextHitReady(at(wellstring, 0.6), 'stringer'), true, 'unknown distance: ready at 0.5+');
  assert.equal(botNextHitReady(at(tri, 0.43), 'stringer', 10), false, 'Tri-Stringer keeps the 0.5 rule');
  assert.equal(botNextHitReady(at(tri, 0.5), 'stringer', 10), true, 'Tri-Stringer ready at 0.5');
});

// DUEL-20261211-COMPARE-CONDITION (extension): difficulty, kill target and time limit also define the
// experiment; a pair differing in any of them is refused.
test('DUEL-20261211-COMPARE-CONDITION: difficulty / targetKills / maxSeconds mismatches are refused', () => {
  const r = (over = {}) => ({
    matchId: 'w__s1_t0', weapon: 'w', opponent: 'o', noSubSpecial: true, stage: 'depot', seed: 1, subjectTeam: 0,
    difficulty: 'normal', targetKills: 5, maxSeconds: 300, winner: 'O', durationSec: 60,
    side: { X: { kills: 1, deaths: 5, combatVolleyHits: 1, combatVolleys: 2, cpuMs: 1 } }, ...over,
  });
  assert.throws(() => compare({ results: [r()] }, { results: [r({ difficulty: 'hard' })] }), /difficulty/);
  assert.throws(() => compare({ results: [r()] }, { results: [r({ targetKills: 3 })] }), /targetKills/);
  assert.throws(() => compare({ results: [r()] }, { results: [r({ maxSeconds: 120 })] }), /maxSeconds/);
  assert.doesNotThrow(() => compare({ results: [r()] }, { results: [r()] }));
});

// DUEL-20261211-FLUIDV-READY-FAR, second review: with the brain known, readiness at >= 13.5 m uses the
// exact release charge of applyStringerCombat (same confirmed-sighting enemy motion and shot noise), so
// a stationary enemy at 15.5 m is not "ready" at 0.55 while the combat code keeps drawing to ~0.57.
test('DUEL-20261211-FLUIDV-READY-FAR: readiness matches the combat release for the visible target', () => {
  const w = {
    id: 's3-stringer-explosion', sourceMainActor: 'WeaponStringerExplosion', range: 23,
    chargeTime: 80 / 60, firstChargeTime: 40 / 60,
    catalogRecord: { family: 'stringer', parameters: { spl__WeaponStringerParam: {
      ChargeParam: { ChargeFrameMinCharge: 12, ChargeFrameMidCharge: 40, ChargeFrameFullCharge: 80 },
      ShotParam: { ArrowAngleMax: 12, ArrowAngleMid: -4, ArrowAngleMin: -12 } } } },
  };
  const mkActor = (charge) => ({
    id: 93, team: 1, weapon: w, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    intent: { fire: true, squid: false, jump: false, sub: false, special: false },
    weaponRunner: { charging: true, charge, cooldown: 0 },
  });
  const mkBrain = (dist, vel, shotIdx) => ({
    react: 0, seeTimer: 1.5, _stringerCombatShotIdx: shotIdx,
    target: { form: 'human', pos: { x: 0, y: 0, z: dist }, vel },
  });
  const stationary = mkBrain(15.5, { x: 0, y: 0, z: 0 }, 0);
  assert.equal(botNextHitReady(mkActor(0.55), 'stringer', 15.5, stationary), false, 'stationary enemy at 15.5 m: 0.55 is not ready');
  let cases = 0;
  for (const dist of [13.6, 15.5, 16, 17, 20]) {
    for (const vel of [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -4 }, { x: 0, y: 0, z: 2 }, { x: 3, y: 0, z: 0 }]) {
      for (const shotIdx of [0, 3, 7]) {
        const release = stringerCombatReleaseCharge(mkBrain(dist, vel, shotIdx), mkActor(0), dist, 'explosion');
        const need = Math.max(0.5, release);
        const ctx = { family: 'stringer', dist, range: 23, dx: 0, dz: dist, enemyVisible: true, aimed: true, off: 0.01,
          inkFrac: 0.8, idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0 };
        const below = mkActor(need - 0.01);
        assert.equal(botNextHitReady(below, 'stringer', dist, mkBrain(dist, vel, shotIdx)), false, `not ready below release (${dist} m)`);
        applyStringerCombat(mkBrain(dist, vel, shotIdx), {}, below, 1 / 60, makeMove(), ctx);
        assert.equal(below.intent.fire, true, `combat keeps drawing below release (${dist} m)`);
        const at = mkActor(release + 0.002);
        assert.equal(botNextHitReady(at, 'stringer', dist, mkBrain(dist, vel, shotIdx)), true, `ready at release (${dist} m)`);
        applyStringerCombat(mkBrain(dist, vel, shotIdx), {}, at, 1 / 60, makeMove(), ctx);
        assert.equal(at.intent.fire, false, `combat releases at release (${dist} m)`);
        cases++;
      }
    }
  }
  assert.equal(cases, 60);
});
