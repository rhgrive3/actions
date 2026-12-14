import test from 'node:test';
import assert from 'node:assert/strict';
import { laneFixture } from './bot-lane-fixture.mjs';

test('Tenta Brella: transit adapter swims between taps, not instead of the short-lane follow-up', async () => {
  const run = await laneFixture();
  const prepare = splat => {
    for (let x = -5; x <= 0; x++) {
      for (let z = -3; z < 25; z++) splat(x, z, .9, 0);
    }
  };
  const long = run('s3-shelter-wide', { distance: 11, prepare });
  const short = run('s3-shelter-wide', { distance: 2.7, prepare });
  assert.ok(long.shots > 0 && long.submerged >= 40 && long.z > 8, JSON.stringify(long));
  assert.ok(short.shots === 2 * long.shots && short.submerged < 20, JSON.stringify(short));
});
