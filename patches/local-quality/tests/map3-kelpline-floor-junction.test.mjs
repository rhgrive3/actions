import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

test('Kelpline: both isolated boarding seams close, but the side drop, layered service and outer water remain', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, extraExports: `
    export { MAP_LAYOUTS } from './src/world/maps.js';
    export { map3ArtColliders } from './src/world/stages/map3-art.js';
  ` });
  const l = f.MAP_LAYOUTS.kelpline, level = new f.Level(l, f.map3ArtColliders(l)), physics = new f.Physics(level);
  const down = new f.THREE.Vector3(0, -1, 0), origin = new f.THREE.Vector3(), hit = new f.Hit();
  const cast = (x, z, y = 8, passGrates = false) => physics.raycast(origin.set(x, y, z), down, 18, hit, passGrates);
  for (const m of [1, -1]) {
    const team = m > 0 ? 'A' : 'B';
    // Test the full 10 × 2 WU strip rather than just the centre of the new slab.
    for (let i = 0; i < 40; i++) for (let j = 0; j < 8; j++) {
      const h = cast(m * (-22 + (i + .5) / 4), m * (-34 + (j + .5) / 4));
      assert.ok(h.hit && Math.abs(h.point.y - 3.6) < 1e-8);
      assert.equal(level.blocks[h.block].tag, team + '_boarding_joint');
      assert.ok(level.faces[h.face].paintable && level.faces[h.face].turf);
    }
    // The joint meets the main deck and rear court without a traversable seam.
    for (const [x, z] of [[-18, -32.01], [-18, -31.99], [-12.01, -33], [-11.99, -33]]) {
      const h = cast(m * x, m * z, 4);
      assert.ok(h.hit && Math.abs(h.point.y - 3.6) < 1e-8);
    }
    const cargo = cast(34 * m, -21 * m);
    assert.ok(cargo.hit && cargo.point.y > 1.2, 'cargo incline still present');
    assert.equal(cast(39 * m, -20 * m).hit, false, 'water channel beside ferry must stay open');
    const drop = cast(-31.5 * m, -21 * m);
    assert.ok(drop.hit && Math.abs(drop.point.y) < 1e-8);
    const grate = cast(-26 * m, -25 * m, 8, true);
    assert.ok(grate.hit && Math.abs(grate.point.y) < 1e-8);
    const street = cast(6 * m, -16 * m, 2);
    assert.ok(street.hit && Math.abs(street.point.y) < 1e-8);
    for (const [id, category] of [['boarding_main', -5], ['cargo', -6], ['island_ramp', -5], ['freight_ramp_median', -6]]) {
      const faces = level.faces.filter(q => level.blocks[q.block].tag === team + '_' + id);
      assert.ok(faces.some(q => q.turf && q.paintable && q.mural === category), id + ' top finish must take ink');
      assert.ok(faces.every(q => q.turf || q.mural !== category), id + ' must not paint guide rails on walls');
    }
  }
});
