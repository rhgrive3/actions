import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

test('Kelpline: the low end of the signal walk does not kick a coasting squid sideways into the water', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, extraExports: `
    export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
    export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';` });
  const { G, THREE } = f, layout = f.MAP_LAYOUTS.kelpline;
  G.level = new f.Level(layout, f.map3ArtColliders(layout));
  G.physics = new f.Physics(G.level);
  const hz = 60, dt = 1 / hz;
  for (const s of [1, -1]) {
    const actor = f.make('shooter'), team = s > 0 ? 0 : 1;
    actor.team = team;
    delete actor._integrate; delete actor._spawnBarrier;
    G.actors = [actor]; G.paint.sample = () => team + 1;
    const x = -18.2 * s, targets = [-27, -22, -17, -13, -10.8].map(z => z * s);
    actor.spawnAt(new THREE.Vector3(x, 3.6, -32.65 * s), 0);
    actor.intent.squid = true;
    let at = 0;
    for (let i = 0; i < 12 * hz && at < targets.length; i++) {
      const dx = x - actor.pos.x, dz = targets[at] - actor.pos.z, distance = Math.hypot(dx, dz);
      if (distance < .18) { at++; continue; }
      const scale = Math.min(1, distance / .70) / distance;
      actor.intent.move.set(dx * scale, 0, dz * scale);
      G.time += dt; actor.update(dt);
    }
    assert.equal(at, targets.length, 'the approach must actually reach the release point');
    actor.intent.move.set(0, 0, 0);
    for (let i = 0; i < 1.25 * hz; i++) {
      G.time += dt; actor.update(dt);
      assert.ok(Math.abs(actor.pos.x - x) < .33,
        `team ${team}: coasting actor was pushed across the water edge at ${actor.pos.toArray()}`);
      assert.ok(actor.alive, `team ${team}: the same existing dry landing must remain reachable`);
    }
    assert.ok(actor.grounded && Math.abs(actor.pos.y) < .05, 'verify the actual lower landing, not an early sample');
  }
});
