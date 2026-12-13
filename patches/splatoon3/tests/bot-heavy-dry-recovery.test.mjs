import test from 'node:test';
import assert from 'node:assert/strict';
import { laneFixture } from './bot-lane-fixture.mjs';

test('dry reserve gap: one legal swing, then submerged refill instead of waiting for normal painting ink', async t => {
  const run = await laneFixture();
  const trace = (id, hz, ink, prepare) => {
    let first = null, dive = null, gain = null, spent = 0, latch = false, flips = 0, previous = ink;
    const result = run(id, { ink, dt: 1 / hz, frames: prepare ? hz / 2 : 3 * hz, distance: 18, prepare,
      onStep(i, a, b) {
        if (a.intent.fire) first ??= i;
        if (a.ink < previous - 1e-6) spent++;
        if (a.submerged) {
          dive ??= i;
          if (a.ink > previous + 1e-6) gain ??= i;
        }
        previous = a.ink;
        if (!!b._brushAI?.paintRecovering !== latch) { flips++; latch = !latch; }
      },
    });
    const data = { id, hz, first, dive, gain, spent, flips, ...result };
    t.diagnostic(JSON.stringify(data));
    return data;
  };
  for (const weapon of ['s3-brush-heavy', 's3-roller-hunter']) {
    await t.test(weapon, () => {
      for (const hz of [60, 30, 120]) {
        const d = trace(weapon, hz, 12.5);
        assert.equal(d.ground, 0);
        assert.ok(d.first !== null && d.first <= 1, JSON.stringify(d));
        assert.ok(d.dive > d.first && d.dive < hz * .6 && d.gain >= d.dive && d.ink >= 70);
        assert.equal(d.spent, 1, 'no repeat swing during ink lock');
        assert.ok(d.flips <= 1);
        assert.ok(d.shots > 0 && d.cells > 0);
      }
      const own = trace(weapon, 60, 12.5, splat => {
        for (let z = 0; z <= 23; z += 2) splat(0, z, 3, 0);
      });
      assert.equal(own.ground, 1);
      assert.equal(own.dive, 0);
      assert.equal(own.spent, 0);
    });
  }
});
