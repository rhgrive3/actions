import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture, STEP } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';

test('wide Brella: on mirrored lanes the first tap paints the open side even when the free sweep would turn away', async () => {
  const f = await makeBotSpecialFixture(), { G, THREE } = f;
  const id = 's3-shelter-wide';
  let firedYaw;
  for (const dir of [-1, 1]) {
    G.actors.length = 0;
    G.projectiles.clear();
    G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
    for (let x = -10; x < 0; x++) for (let z = -2; z < 21; z++) {
      G.paint.splat(new THREE.Vector3((x + .5) * dir, 0, z), 1.1, 0, { seed: .5 });
    }
    for (let i = 0; i < 20; i++) G.paint.advanceSimulation(STEP);
    const start = G.paint.counts[0];
    const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
    const b = f.brain(a);
    a.id = 0;
    b.t = (dir === 1 ? 4.8 : 1.2) / 2.5;
    a.special = 0;
    a.ink = 70;
    b._pathTo(new THREE.Vector3(0, 0, 11), .6);
    b.repath = 100;
    firedYaw = undefined;
    for (let i = 0; i < 57; i++) {
      G.time = i * STEP;
      b.update(STEP);
      stabilizeBotForm(a, STEP, !!b._nativeTraversalHandled, G);
      a.update(STEP);
      G.projectiles.update(STEP);
      G.paint.advanceSimulation(STEP);
      if (i === 0) assert.equal(b._turfMultiCache.shapeActiveCount, 3);
      if (G.projectiles.list.length && firedYaw === undefined) firedYaw = a.aimYaw;
    }
    assert.ok(firedYaw * dir > 0, 'actual first-shot yaw faces unpainted half');
    assert.ok(G.paint.counts[0] - start > 40, 'spread filled open turf instead of repainting the near edge');
  }
});
