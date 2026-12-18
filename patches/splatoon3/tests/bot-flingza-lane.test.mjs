import test from 'node:test';
import assert from 'node:assert/strict';
import { laneFixture } from './bot-lane-fixture.mjs';
import { applyRollerTurfPaint } from '../runtime/bot-ai-roller.mjs';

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

test('Flingza lane guard preserves navigation and rejects partial obstructions', () => {
  const wall = (a, b) => b.z <= 2;
  function jump(los, ctx = {}, nav = false) {
    const G = { match: { mode: 'turf', time: 90 }, physics: { los } };
    const brain = { _turfPaintLatch: true, _pathRemaining: () => 3 };
    const a = { grounded: true, pos: { x: 0, y: 0, z: 0 }, groundTeam: 0,
      weapon: { id: 's3-roller-hunter', sourceMainActor: 'WeaponRollerHunter' },
      weaponRunner: { flick: -1 }, intent: { jump: nav } };
    applyRollerTurfPaint(brain, G, a, 1 / 60, { x: 0, z: 1 }, true, 0, .8, ctx);
    return a.intent.jump;
  }
  assert.equal(jump(wall), false);
  assert.equal(jump(wall, {}, true), true);
  assert.equal(jump(wall, { rankedMode: true }), true);
  assert.equal(jump(wall, { preserveAim: true }), true);
  assert.equal(jump((a, b) => wall(a, b) || b.x > 1), true, 'one edge open');
  assert.equal(jump((a, b) => wall(a, b) || a.y > 1), true, 'low barrier');
  assert.equal(jump((a, b) => wall(a, b) || a.y < 1), true, 'overhang');
});
