import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

const api = fixture({ productionComposition: true, fullRuntime: true, extraExports: `
  export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
  export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
` });

test('real MAP3 render finishes are on inkable floor tops, never walls, grates, or unrelated layouts', async () => {
  const { Level, MAP_LAYOUTS, map3ArtColliders } = await api;
  const found = new Set();
  for (const id of ['tidewater', 'kelpline']) {
    const layout = MAP_LAYOUTS[id], level = new Level(layout, map3ArtColliders(layout));
    for (const f of level.faces) if (f.mural < -1) {
      const b = level.blocks[f.block];
      assert.ok(f.n.y > .9 && f.paintable && f.turf && !b.grate, id + '/' + b.tag);
      found.add(f.mural);
    }
    const upland = tags => level.faces.filter(f => f.n.y > .9 && tags.includes(level.blocks[f.block].tag));
    const pairs = id === 'tidewater'
      ? [[-3, ['A_lower_court', 'B_lower_court']], [-4, ['A_market_edge', 'B_market_edge']]]
      : [[-5, ['A_boarding_main', 'B_boarding_main']], [-5, ['A_boarding_signal_walk', 'B_boarding_signal_walk']], [-6, ['A_cargo_inner', 'B_cargo_inner']]];
    for (const [mark, tags] of pairs) {
      const top = upland(tags);
      assert.equal(top.length, 2);
      assert.ok(top.every(f => f.mural === mark));
    }
  }
  assert.deepEqual([...found].sort((a, b) => a - b), [-6, -5, -4, -3, -2]);
  for (const id of ['cargo', 'halyard']) {
    assert.ok(MAP_LAYOUTS[id], id);
    assert.ok(new Level(MAP_LAYOUTS[id]).faces.every(f => f.mural >= -1), id);
  }
});

test('Tidewater wood plates meet flush with the same material and world tangent under both ends', async () => {
  const { Level, MAP_LAYOUTS, map3ArtColliders, Physics, THREE } = await api;
  const layout = MAP_LAYOUTS.tidewater, level = new Level(layout, map3ArtColliders(layout));
  const physics = new Physics(level), down = new THREE.Vector3(0, -1, 0);
  for (const sign of [1, -1]) {
    const tags = sign === 1 ? ['A_market_hall', 'A_market_edge'] : ['B_market_hall', 'B_market_edge'];
    const tops = tags.map(tag => level.faces.find(f => f.n.y > .99 && level.blocks[f.block].tag === tag));
    assert.ok(tops.every(Boolean));
    assert.equal(tops[0].pattern, tops[1].pattern);
    assert.ok(tops[0].color.equals(tops[1].color));
    assert.ok(tops[0].u.equals(tops[1].u) && tops[0].v.equals(tops[1].v));
    assert.ok(tops.every(f => f.mural === -4));
    for (const offset of [-.02, -.001, .001, .02]) {
      const hit = physics.raycast(new THREE.Vector3(-35 * sign, 5.0, (-6 + offset) * sign), down, 0.3);
      assert.ok(hit.hit && Math.abs(hit.point.y - 4.8) < 1e-6);
    }
  }
});

test('Tidewater approach runners stop at the six real descent tops; paired tide covers sit on inkable stone', async () => {
  const { Level, MAP_LAYOUTS, map3ArtColliders, Physics, THREE } = await api;
  const layout = MAP_LAYOUTS.tidewater, level = new Level(layout, map3ArtColliders(layout));
  const ramps = level.faces.filter(f => f.mural === -3 && f.n.y < .995);
  const tags = ['main_descent', 'east_court_descent', 'central_descent'];
  assert.deepEqual(Array.from(ramps, f => level.blocks[f.block].tag).sort(),
    tags.flatMap(tag => ['A_' + tag, 'B_' + tag]).sort());
  for (const f of ramps) {
    assert.ok(f.paintable && f.turf && f.su >= 6 && f.sv > 4);
    assert.equal(Math.sign(f.v.y), level.blocks[f.block].tag.startsWith('A_') ? -1 : 1);
  }
  const quays = level.faces.filter(f => f.mural === -3 && f.n.y >= .995 && f.pattern === 3);
  assert.deepEqual(Array.from(quays, f => level.blocks[f.block].tag).sort(), ['C_east_underpass', 'C_west_underpass']);
  assert.ok(quays.every(f => f.su > f.sv && f.v.z === 1 && f.paintable && f.turf));
  const physics = new Physics(level), down = new THREE.Vector3(0, -1, 0);
  const basin = level.faces.find(f => f.mural === 13);
  assert.ok(basin && basin.paintable && basin.turf && level.blocks[basin.block].tag === 'C_basin');
  for (const side of [-1, 1]) for (const dx of [-1.1, 0, 1.1]) for (const dz of [-1.1, 0, 1.1]) {
    const hit = physics.raycast(new THREE.Vector3(side * 2.75 + dx, 8, side * -4.75 + dz), down, 12);
    assert.ok(hit.hit && Math.abs(hit.point.y - basin.origin.y) < 1e-6);
  }
});
