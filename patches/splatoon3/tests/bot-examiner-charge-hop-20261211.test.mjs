// DUEL-20261211-EXAM-HOP: Examiner (s3-spinner-hypershort) must not dodge-hop while
// charging/streaming. Catalog (11.3.0, s3-spinner-hypershort): InkEmptyChargeTimes=3,
// and the catalog runner charges airborne at 1/3 rate (main-weapon-catalog.mjs airRate).
// Upstream bots.js dodge-hop triggers on lastDamage<0.25 - exactly the under-fire
// window where the 120F charge must reach its release threshold before the 4th
// enemy hit. Baseline events under the N-ZAP85/no-sub-special condition: fight-mode
// charge increments at ~1/3 rate in 172 timeline rows (vs paint ~full rate), and
// 75/255 hits taken while charging arrived while airborne.
// Failing input (base 8f1c018): hypershort charging at 10m, charge 0.30, jump preset
// true (dodge-hop already decided upstream this tick), dodgeCd 0 -> base leaves
// jump=true and dodgeCd=0; expected jump=false and dodgeCd>=0.25 (hop suppressed
// this tick and while the deficit persists), charge decision itself unchanged.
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
function makeActor({ id = 1, weapon, wr = {}, groundTeam = 1, hp = 70 } = {}) {
  return {
    id, groundTeam, hp, lastDamage: 0.1, alive: true,
    weapon,
    weaponRunner: { charging: false, streaming: false, charge: 0, cooldown: 0, burstFrac: 0, ...wr },
    intent: { fire: false, squid: false, jump: true, sub: false, special: false },
  };
}
const EXAM = { id: 's3-spinner-hypershort', sourceMainActor: 'WeaponSpinnerHyperShort', range: 17 };
const STD = { id: 'splatling', sourceMainActor: 'WeaponSpinnerStandard', range: 18 };
const CTX = { dist: 10, range: 17, dx: 0, dz: 10, enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8 };

test('EXAM-HOP: hypershort charging under fire does not dodge-hop (airborne charge is 1/3 rate)', () => {
  const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, _splatlingShotCount: 1 };
  const actor = makeActor({ id: 11, weapon: EXAM, wr: { charging: true, charge: 0.30, cooldown: 0 } });
  applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX);
  assert.equal(actor.intent.jump, false, 'hypershort charging: dodge-hop jump cleared so charge stays at grounded rate');
  assert.ok((brain.dodgeCd || 0) >= 0.25, `hypershort charging: dodgeCd floored, got ${brain.dodgeCd}`);
  assert.equal(actor.intent.fire, true, 'charge decision unchanged: still charging toward release at 0.30 < 1.0');
});

test('EXAM-HOP: hypershort streaming keeps upstream hop (charging-only scope, ablated)', () => {
  // Paired flip (2026-12-11 ablation): the charging+streaming variant was
  // direction-negative vs s3-shooter-long (-0.118 on 101..808) while streaming
  // hops do not incur the airborne charge penalty (stream cadence is timer-based),
  // so suppression is scoped to charging only. This assertion replaces the former
  // streaming-suppression assertion; the charging assertions above are unchanged.
  const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, _splatlingShotCount: 1 };
  const actor = makeActor({ id: 12, weapon: EXAM, wr: { streaming: true, burstFrac: 0.8, cooldown: 0 } });
  applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), CTX);
  assert.equal(actor.intent.jump, true, 'hypershort streaming: jump untouched (charging-only suppression)');
  assert.equal(brain.dodgeCd || 0, 0, 'hypershort streaming: dodgeCd untouched');
  assert.equal(actor.intent.fire, false, 'stream decision unchanged: stream continues');
});

test('EXAM-HOP scope: idle hypershort (not charging/streaming) keeps upstream jump; standard splatling untouched', () => {
  // Idle hypershort between bursts: no suppression (hop remains available for navigation-adjacent dodges).
  const brain1 = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, _splatlingShotCount: 1 };
  const idle = makeActor({ id: 13, weapon: EXAM, wr: { charging: false, streaming: false, charge: 0, cooldown: 0.2 } });
  applySplatlingCombat(brain1, {}, idle, 1 / 60, makeMove(0, 1), CTX);
  assert.equal(idle.intent.jump, true, 'idle hypershort: jump not suppressed (scoped to charging/streaming)');
  assert.equal(brain1.dodgeCd || 0, 0, 'idle hypershort: dodgeCd untouched');

  // Sibling standard splatling charging: byte-identical behaviour expected (no suppression leak).
  const brain2 = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, _splatlingShotCount: 1 };
  const std = makeActor({ id: 14, weapon: STD, wr: { charging: true, charge: 0.30, cooldown: 0 } });
  applySplatlingCombat(brain2, {}, std, 1 / 60, makeMove(0, 1), { ...CTX, range: 18 });
  assert.equal(std.intent.jump, true, 'standard splatling charging: jump untouched');
  assert.equal(brain2.dodgeCd || 0, 0, 'standard splatling charging: dodgeCd untouched');
});

test('EXAM-HOP fair-play: suppression reads only own weapon-runner state, never a hidden enemy', () => {
  const hiddenEnemy = new Proxy({}, {
    get() { throw new Error('hidden-truth violation: read live enemy state'); },
  });
  const brain = { react: 0, strafeS: 0.5, t: 2.0, dodgeCd: 0, lostTimer: 0, target: hiddenEnemy, _splatlingShotCount: 1 };
  const actor = makeActor({ id: 15, weapon: EXAM, wr: { charging: true, charge: 0.30, cooldown: 0 } });
  // Enemy not visible: suppression must still work from own wr.charging alone, without touching brain.target.
  applySplatlingCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), { ...CTX, enemyVisible: false });
  assert.equal(actor.intent.jump, false, 'hypershort charging suppresses hop without reading hidden enemy');
  assert.ok((brain.dodgeCd || 0) >= 0.25, 'dodgeCd floored without reading hidden enemy');
});
