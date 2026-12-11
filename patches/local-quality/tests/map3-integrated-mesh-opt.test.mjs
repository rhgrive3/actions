import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

const extraExports = `
  export { createMap3Art, map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
  export { MAP3_LAYOUTS } from './inkwave-public/src/world/stages/map3-layout.js';
`;

function geometryMetrics(art) {
  let vertices = 0, bytes = 0;
  for (const mesh of art.group.children) {
    const g = mesh.geometry, p = g.attributes.position.array;
    const sphere = g.boundingSphere, box = g.boundingBox;
    assert.ok(sphere && box && Number.isFinite(sphere.radius) && sphere.radius >= 0);
    vertices += g.attributes.position.count;
    bytes += g.index.array.byteLength;
    for (const a of Object.values(g.attributes)) {
      bytes += a.array.byteLength;
      for (const n of a.array) assert.ok(Number.isFinite(n), mesh.name);
    }
    for (const index of g.index.array) assert.ok(index < g.attributes.position.count, mesh.name);
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i+1], z = p[i+2];
      assert.ok(x >= box.min.x && x <= box.max.x && y >= box.min.y && y <= box.max.y && z >= box.min.z && z <= box.max.z, mesh.name + ': box');
      assert.ok(Math.hypot(x-sphere.center.x,y-sphere.center.y,z-sphere.center.z) <= sphere.radius+1e-4, mesh.name + ': sphere');
    }
  }
  return { triangles: art.stats.triangles, draws: art.stats.draws, vertices, bytes };
}

for (const productionComposition of [false, true]) {
  test(`MAP3 integrated mesh optimization: both stages, both qualities, production=${productionComposition}`, async () => {
    let seed = 42, calls = 0;
    const random = () => { calls++; seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
    const f = await fixture({ productionComposition, extraExports, vmMathRandom: random });
    f.G.settings = null;
    for (const stage of ['tidewater','kelpline']) {
      const layout = f.MAP3_LAYOUTS[stage];
      const colliders = JSON.stringify(f.map3ArtColliders(layout));
      for (const quality of ['high','low']) {
        const measurements = [];
        for (const optimizeMeshes of [false,true]) {
          const scene = new f.THREE.Scene();
          calls = 0; seed = 42;
          const art = f.createMap3Art(scene,{ layout },{ quality,optimizeMeshes });
          try {
            measurements.push({ ...geometryMetrics(art), calls, seed });
            assert.equal(JSON.stringify(f.map3ArtColliders(layout)),colliders);
          } finally { art.dispose(); }
        }
        const [baseline,candidate] = measurements;
        const label = stage + '/' + quality;
        assert.equal(candidate.calls,baseline.calls,label + ': UUID random consumption');
        assert.equal(candidate.seed,baseline.seed,label + ': PRNG state');
        assert.equal(candidate.draws,baseline.draws,label + ': draw calls');
        assert.ok(candidate.triangles < baseline.triangles,label + ': triangles');
        assert.ok(candidate.vertices < baseline.vertices,label + ': vertices');
        assert.ok(candidate.bytes < baseline.bytes,label + ': buffer bytes');
      }
    }
  });
}
