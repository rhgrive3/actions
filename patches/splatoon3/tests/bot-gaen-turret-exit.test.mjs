import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';
import { catalogDualiesTurret } from '../runtime/catalog-dualies-motion.mjs';

test('Gaen stops spending ink when the lane fills, including during turret recovery', async () => {
  const f = await makeBotSpecialFixture();
  const { G, THREE } = f;
  const id = 's3-maneuver-long';
  for (const hz of [60, 30, 120]) {
    const dt = 1 / hz;
    G.actors.length = f.rounds.length = 0;
    G.projectiles.clear();
    G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
    G.paint.splat(new THREE.Vector3(), 3, 0, { seed: .5 });
    for (let i = 0; i < 20; i++) G.paint.advanceSimulation(dt);
    const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
    const b = f.brain(a);
    a.ink = 100; a.special = 0; a.kidT = a.lastFire = 10;
    a._probeGround();
    b.mode = 'paint';
    b._pathTo(new THREE.Vector3(), .6);
    let rolled = false, turretShots = 0, wasted = 0, swam = false, stale = 0;
    for (let tick = 0; tick < 2.1 * hz; tick++) {
      // Simulate allies covering the open lane after the slide. Leave
      // the real paint probes and their hysteresis in control of demand.
      if (tick === Math.round(.42 * hz)) {
        G.paint.splat(new THREE.Vector3(0, 0, 5), 23, 0, { seed: .5 });
        for (let i = 0; i < 20; i++) G.paint.advanceSimulation(dt);
      }
      G.time = tick * dt;
      b.update(dt);
      stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
      const before = f.rounds.length;
      a.update(dt);
      const post = a.weaponRunner.catalogState;
      if (rolled && !post?.roll && !catalogDualiesTurret(post) && b._gaenTurretT > 0) stale++;
      G.projectiles.update(dt);
      G.paint.advanceSimulation(dt);
      const cs = a.weaponRunner.catalogState;
      rolled ||= !!cs?.roll;
      const emitted = f.rounds.length - before;
      if (b._turfPaintNeedPaint === false) {
        wasted += emitted;
        swam ||= a.submerged;
      } else if (catalogDualiesTurret(cs)) {
        turretShots += emitted;
      }
    }
    assert.ok(rolled && turretShots >= 2, 'retain a real slide and productive burst @ ' + hz);
    assert.equal(wasted, 0, 'emissions after paint demand cleared @ ' + hz);
    assert.equal(stale, 0, 'timer must not outlive the actual stance @ ' + hz);
    assert.ok(swam, 'resumed travel through own ink @ ' + hz);
  }
});
