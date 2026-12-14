import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';
import { applyChargerCombat } from '../runtime/bot-ai-charger.mjs';

const f = await fixture({ productionComposition: true, fullRuntime: true, realProjectiles: true });

// Break sight on the last paid tick before full charge. This is a Bot
// decision test using real Runner admission, not a retail timing claim.
function keepAfterBreak(id, hz, threshold) {
  const a = f.make(id);
  const { G } = f;
  G.actors = [a];
  Object.assign(a, { ink: 100, form: 'kid', kidT: 4, aimPitch: 0, groundTeam: 1 });
  a.aimPoint.set(0, 1.05, 33);
  const brain = { t: 2, seeTimer: 0.9, lostTimer: 0.1, react: 0 };
  const move = new f.THREE.Vector3();
  const wr = a.weaponRunner;
  const dt = 1 / hz;
  function step() {
    brain.t += dt;
    G.time += dt;
    stabilizeBotForm(a, dt, false, G);
    a.update(dt);
  }
  while (wr.charge < threshold && brain.t < 5) {
    a.intent.fire = true;
    a.intent.squid = false;
    step();
  }
  const start = wr.charge;
  const before = a.ink;
  let earlyDive = false;
  const diveCharges = [];
  let lock = 0;
  for (let k = 0; k < 5; k++) {
    move.set(0, 0, 1);
    a.intent.fire = a.intent.squid = false;
    applyChargerCombat(brain, G, a, dt, move, {
      dist: 16, range: 22, dx: 0, dz: 16, enemyVisible: false, aimed: false, off: 1, inkFrac: a.ink / 100,
    });
    if (k === 0) earlyDive = a.intent.squid;
    if (a.intent.squid) diveCharges.push(wr.charge);
    step();
    lock = Math.max(lock, wr.s3ChargerCancelSwimRemaining || 0);
    if (wr.s3Stored || wr.catalogState?.stored) break;
  }
  return { start, before, earlyDive, diveCharges, lock, swimming: a.form === 'squid', stored: !!(wr.s3Stored || wr.catalogState?.stored) };
}

test('Splat Charger: complete the last 1–2 ticks before diving on broken sight', t => {
  for (const hz of [60, 120]) {
    const result = keepAfterBreak('charger', hz, 0.98);
    t.diagnostic(JSON.stringify({ hz, ...result }));
    assert.ok(result.start >= 0.98 && result.start < 1 && result.before < 100);
    assert.equal(result.lock, 0);
    assert.equal(result.earlyDive, false);
    assert.equal(result.stored, true);
    assert.equal(result.swimming, true);
  }
});

test('E-liter and Squiffer only store full charges; Goo Tuber keeps its partial dive', () => {
  for (const hz of [30, 60, 120]) {
    for (const id of ['s3-charger-long', 's3-charger-quick', 's3-charger-keeper']) {
      const partial = id === 's3-charger-keeper';
      const result = keepAfterBreak(id, hz, partial ? 0.5 : 0.98);
      assert.equal(result.earlyDive, partial || result.start >= 1 - 1e-6, id + ':' + hz);
      assert.ok(result.diveCharges.length > 0, 'observed dive: '+id+':'+hz);
      if (!partial) assert.ok(result.diveCharges.every(c=>c>=1-1e-6), 'every dive must preserve a full charge: '+id+':'+hz);
      assert.equal(result.stored, true, id + ':' + hz);
      assert.equal(result.swimming, true, id + ':' + hz);
    }
    assert.equal(keepAfterBreak('charger', hz, 1 - 1e-6).earlyDive, true);
    assert.equal(keepAfterBreak('s3-charger-longscope', hz, 0.98).stored, false);
  }
});
