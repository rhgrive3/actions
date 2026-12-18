import test from 'node:test';
import assert from 'node:assert/strict';
import { laneFixture } from './bot-lane-fixture.mjs';
import { rollerOwnExit } from '../runtime/bot-ai-roller.mjs';

test('a far target does not make the roller swing into an own-ink escape lane', async () => {
  const run = await laneFixture();
  const prepare = splat => {
    for (let x = -5; x <= 5; x++) {
      for (let z = -3; z <= 20; z++) splat(x, z, .9, 0);
    }
    splat(0, 0, .35, 1);
  };
  const config = { prepare, fight: true, distance: 19, frames: 48 };
  const edge = run('roller', { ...config, z: .46 });
  assert.equal(edge.ground, 2, 'starts on enemy ink');
  assert.equal(edge.shots, 0, 'neither family AI nor the shared approach should reassert fire');
  assert.ok(edge.submerged > 35 && edge.ink > 90 && edge.z > 6, JSON.stringify(edge));
  const center = run('roller', config);
  assert.equal(center.ground, 2);
  assert.ok(center.shots > 0 && center.cells > 0, 'far targets must not suppress genuine foot clearing');
});

test('roller exit probes respect team, face limits and a blocked movement owner', () => {
  const face = { u: { x: 1, z: 0 }, v: { x: 0, z: 1 }, su: 5, sv: 5 };
  const G = { level: { faces: [face] }, paint: { sample: () => 2 } };
  const actor = { weapon: { id: 'roller' }, grounded: true, team: 1, groundTeam: 2,
    ground: { hit: true, face: 0, u: 1, v: 1 } };
  const move = { x: 0, z: 1 };
  assert.equal(rollerOwnExit({}, G, actor, move, 19), true);
  assert.equal(rollerOwnExit({}, G, actor, move, 5), false);
  assert.equal(rollerOwnExit({ noProg: .4 }, G, actor, move, 19), false);
  assert.equal(rollerOwnExit({}, G, actor, { x: 0, z: 0 }, 19), false);
  actor.ground.v = 4;
  assert.equal(rollerOwnExit({}, G, actor, move, 19), false);
  actor.ground.v = 1;
  G.paint.sample = (_f, _u, v) => v > 1.5 ? 1 : 2;
  assert.equal(rollerOwnExit({}, G, actor, move, 19), false);
});
