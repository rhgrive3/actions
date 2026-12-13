import test from 'node:test';
import assert from 'node:assert/strict';
import { laneFixture } from './bot-lane-fixture.mjs';

test('Flingza keeps the vertical cast for open lanes, fans at a tall wall with room to clear feet', async () => {
  const run = await laneFixture();
  for (const distance of [2.7, 18]) {
    const open = run('s3-roller-hunter', { distance });
    assert.ok(open.cells > 350 && open.jumps > 0, JSON.stringify(open));
  }
  for (const z of [25, 26]) {
    const wall = run('s3-roller-hunter', { z, distance: 28 - z });
    assert.equal(wall.jumps, 1, 'skip the blocked cast, keep the next jump on the open return path');
    assert.ok(wall.cells >= 20 && wall.ink > 49, JSON.stringify(wall));
  }
  const close = run('s3-roller-hunter', { z: 27.75, distance: .25 });
  assert.ok(close.cells >= 25 && close.jumps > 0, 'do not fire a ground fan at point blank');
});
