import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';

// Real bot, movement, ground, ink, runner and emitted projectiles. Crossing
// the refill threshold on round one used to suspend the other two for ~2.6 s.
test('refill completes an in-flight three-round burst before diving on own ink', async () => {
  const f = await makeBotSpecialFixture();
  const { G, THREE } = f;
  for (const id of ['s3-shooter-triplequick', 's3-shooter-triplemiddle']) {
    for (const hz of [60, 30, 120]) {
      const dt = 1 / hz, label = id + ' @ ' + hz;
      G.actors.length = f.rounds.length = 0;
      G.projectiles.clear();
      G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
      G.paint.splat(new THREE.Vector3(), 3, 0, { seed: .5 });
      for (let i = 0; i < 20; i++) G.paint.advanceSimulation(1 / 60);
      const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
      const b = f.brain(a);
      a.ink = 12.1; a.special = 0; a.kidT = a.lastFire = 10;
      a._probeGround();
      b.mode = 'paint';
      assert.ok(b._pathTo(new THREE.Vector3(0, 0, 14), .6));
      const gap = Math.ceil(a.weapon.catalogRecord.parameters.WeaponParam.RepeatFrame * hz / 60);
      const shots = [];
      let beforeRecovery;
      for (let tick = 0; tick <= hz; tick++) {
        G.time = tick * dt;
        b.update(dt);
        stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
        const n = f.rounds.length;
        a.update(dt);
        G.projectiles.update(dt);
        G.paint.advanceSimulation(dt);
        if (f.rounds.length > n) shots.push(tick);
        if (tick === 1) assert.equal(b.mode, 'refill', label);
        if (tick > 0) assert.equal(a.intent.fire, false, 'no second trigger: ' + label);
        if (tick === 2 * gap) {
          assert.deepEqual(shots, [0, gap, 2 * gap], label);
          assert.equal(a.weaponRunner.catalogState.burst, 0, label);
          beforeRecovery = a.ink;
        }
        if (tick > 2 * gap) assert.ok(a.submerged, 'no unnecessary post-burst hold: ' + label);
      }
      assert.ok(a.ink > beforeRecovery, 'actual recovery: ' + label);
      assert.equal(f.rounds.length, 3, label);
    }
  }
});
