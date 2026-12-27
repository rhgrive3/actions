import test from 'node:test';
import assert from 'node:assert/strict';
import {setup, flatten} from './fixtures/bvh-query-fixture.mjs';
import {buildSourceBVH} from '../runtime/source-convert.mjs';

const {CurrentWorld, V} = await setup();
function terrain() {
  const vertices = [], normals = [], flags = [];
  for (let z = -22; z < 22; z++) for (let x = -22; x < 22; x++) {
    const y = ((x ^ z) & 3) * .25;
    vertices.push(x,y,z, x,y,z+1, x+1,y,z+1,  x,y,z, x+1,y,z+1, x+1,y,z);
    normals.push(0,1,0, 0,1,0);
    flags.push((x + z) % 5 ? 3 : 7, 3);
  }
  const triangles = new Float32Array(vertices);
  return {triangles, normals:new Float32Array(normals), flags:new Uint32Array(flags),
    objectIds:new Uint32Array(flags.length), ...buildSourceBVH(triangles)};
}
const data = terrain();
// Identical slab values in a different storage type force the original root walk.
const reference = new CurrentWorld({...data, nodes:new Float64Array(data.nodes)});
const indexed = new CurrentWorld(data);
const ids = (world, min, max) => {
  const result = [];
  world.queryBox(min, max, id => result.push(id));
  return result;
};

test('overlapping leaf cells retain exact source hits, candidate order and counters at grid edges', () => {
  assert.ok(indexed._leafGrid);
  assert.equal(reference._leafGrid, undefined);
  const run = (world, x, z, i) => {
    const start = V(x, 1, z), down = V(-0, -1, 0);
    const dx = [.9998, .9999, 1, -.9998, -16][i % 5];
    const dir = V(dx, -1, -dx * .5);
    const options = {ignoreGrates:i % 2 === 0, minNormalY:.68};
    const origins = [start, V(x-.38, 1, z+.38), V(x+.38, 1, z-.38)];
    const outputs = origins.map(() => ({point:V(), normal:V()}));
    const min = V(x-.38, 0, z-.38), max = V(x+.38, 1, z+.38);
    return [
      flatten(world.ray(start, down, 2, options)),
      flatten(world.ray(start, dir, 1, options)),
      world.ray(start, down, 2, {...options, anyHit:true, minHitY:.5}),
      world.rayDownBatch(origins, 2, options, outputs).map(flatten),
      ids(world, min, max),
      world.hasWalkableInBox(min.x, min.y, min.z, max.x, max.y, max.z, options.ignoreGrates),
      flatten(world.sweepSphere(start, V(x+dx*.4, 0, z-.5), .1, {...options, endRadius:.2})),
      world.queryCount, world.triangleTests
    ];
  };
  let i = 0;
  for (let x = -23; x <= 23; x++) for (const z of [-22, -5, -.5, 0, .5, 3, 22]) {
    for (const offset of [-1e-12, 0, 1e-12]) {
      assert.deepEqual(run(indexed, x+offset, z-offset, i), run(reference, x+offset, z-offset, i));
      i++;
    }
  }
});

test('indexed boxes retain independent stacks during nested queries and callback failures', () => {
  const lo = V(-.4, 0, -.4), hi = V(.4, 1, .4), outer = [];
  indexed.queryBox(lo, hi, id => {
    if (outer.length === 0) {
      const a = V(7, 0, 7), b = V(7.8, 1, 7.8);
      assert.deepEqual(ids(indexed, a, b), ids(reference, a, b));
      assert.throws(() => indexed.queryBox(a, b, () => { throw Error('nested'); }), /nested/);
    }
    outer.push(id);
  });
  assert.ok(outer.length);
  assert.deepEqual(outer, ids(reference, lo, hi));
  assert.equal(indexed._queryDepth, 0);
});

test('unbounded or inconsistent geometry skips the optional leaf index', () => {
  for (const bound of [NaN, -1e8, 5]) {
    const nodes = data.nodes.slice();
    nodes[0] = bound;
    assert.equal(new CurrentWorld({...data, nodes})._leafGrid, undefined);
  }
});
