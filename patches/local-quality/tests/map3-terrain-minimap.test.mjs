import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

let cached;
async function boot() {
  if (cached) return cached;
  const api = await fixture({ productionComposition: true, fullRuntime: true, extraExports: `
    export { Physics, Hit } from './src/game/physics.js';
    export { map3MinimapCeiling } from './inkwave-public/src/world/stages/map3-minimap.js';
    export { Minimap } from './inkwave-public/src/game/minimap.js';
    export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
    export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
  ` });
  api.labels = [];
  api.context.document = { createElement(name) {
    assert.equal(name, 'canvas');
    const canvas = { width: 0, height: 0 }, context = new Proxy({
      canvas,
      createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      fillText: text => api.labels.push(text),
    }, { get: (target, key) => key in target ? target[key] : () => {} });
    canvas.getContext = () => context; return canvas;
  } };
  api.G.settings = { minimap: true }; api.G.netm = null; api.G.local = null;
  return cached = api;
}

function make(api, id, map3 = true) {
  const layout = api.MAP_LAYOUTS[id];
  const level = new api.Level(map3 ? layout : { ...layout, map3: undefined }, api.map3ArtColliders(layout));
  // Real paint packing, dead-cell mask, CPU splats and samples; GPU calls alone
  // are inert. This is an ink/Canvas2D selection test, not a rendered GPU test.
  const renderer = {
    capabilities: { getMaxAnisotropy: () => 1 }, getRenderTarget: () => null,
    setRenderTarget() {}, getClearColor: c => c.set(0), getClearAlpha: () => 0,
    setClearColor() {}, clear() {}, render() {},
  };
  const paint = new api.PaintSystem(renderer, level, { atlasSize: 1024, maxDensity: 2 });
  const map = new api.Minimap(level, paint, 2, { deferActivation: true });
  api.G.level = level; api.G.paint = paint; api.G.local = null;
  map.ensure();
  return { level, paint, map };
}

function pixel(map, x, z) {
  const p = map.toCanvas(x, z);
  return Math.floor(p.y) * map.w + Math.floor(p.x);
}
function pointFace(level, x, y, z) {
  return level.faces.find(f => f.turf && Math.abs(f.origin.y - y) < 1e-8 &&
    x > level.blocks[f.block].aabbMin.x && x < level.blocks[f.block].aabbMax.x &&
    z > level.blocks[f.block].aabbMin.z && z < level.blocks[f.block].aabbMax.z);
}

for (const [id, x, z, upperY] of [
  // Kelpline v5: the centre bridge was rebuilt as an island, so the frozen
  // boarding deck over the frozen service street is the same-XZ case.
  ['tidewater', -19, -3, 4.8], ['kelpline', -8, -14, 3.6],
  // These two lower floors did not exist in the frozen blockout. Reverting the
  // map3Playable projection would hide their ink and mislabel the real actor.
  ['tidewater', -32, -10, 4.8], ['kelpline', 6, -16, 3.6],
]) {
  test(`${id} at ${x},${z}: real upper/lower ink remains independent and cached map projection follows the actor after hysteresis`, async t => {
    const api = await boot(), { G, THREE } = api, { level, paint, map } = make(api, id);
    const lowerY = id === 'tidewater' ? -1 : 0;
    const lower = pointFace(level, x, lowerY, z), upper = pointFace(level, x, upperY, z);
    assert.ok(lower && upper && lower !== upper);
    paint.splat(new THREE.Vector3(x, lowerY + .03, z), 1.25, 0, { face: lower.id, seed: .4, instant: true });
    paint.splat(new THREE.Vector3(x, upperY + .03, z), 1.25, 1, { face: upper.id, seed: .7, instant: true });
    const sample = f => {
      const p = new THREE.Vector3(x, f.origin.y, z).sub(f.origin);
      return paint.sample(f.id, p.dot(f.u), p.dot(f.v));
    };
    assert.equal(sample(lower), 1); assert.equal(sample(upper), 2);
    const ix = pixel(map, x, z), upperCells = map.pixCell, upperBase = map.base;
    assert.equal(paint.grid[upperCells[ix]], 2);
    G.local = { alive: true, pos: new THREE.Vector3(x, lowerY, z) };
    map.update(.1, true);
    assert.equal(map.map3Layer, 'upper', 'brief crossing does not switch the raster');
    map.update(.1, true);
    assert.equal(map.map3Layer, 'lower');
    assert.equal(paint.grid[map.pixCell[ix]], 1, 'lower ink owns same XZ in the lower map');
    assert.ok(Math.abs(map.hgt[ix] - lowerY) < .01);
    const lowerCells = map.pixCell, lowerBase = map.base;
    assert.notEqual(lowerCells, upperCells); assert.notEqual(lowerBase, upperBase);
    const builds = { count: 0 }, build = map._build;
    map._build = function (...args) { builds.count++; return build.apply(this, args); };
    G.local.pos.y = lowerY + 1.5;
    map.update(.3, true);
    assert.equal(map.map3Layer, 'lower', 'jump beneath ceiling remains in lower projection');
    // Rising onto the actual upper deck uses its independent paint cells.
    G.local.pos.y = upperY; map.update(.2, true);
    assert.equal(map.map3Layer, 'upper'); assert.equal(map.pixCell, upperCells); assert.equal(map.base, upperBase);
    assert.equal(paint.grid[map.pixCell[ix]], 2);
    G.local.pos.y = lowerY; map.update(.2, true);
    assert.equal(map.map3Layer, 'lower'); assert.equal(map.pixCell, lowerCells); assert.equal(map.base, lowerBase);
    assert.equal(builds.count, 0, 'repeated layer switching reuses both static rasters');
    assert.ok(api.labels.includes('↓ 下層') && api.labels.includes('↑ 上層'));
    assert.equal(sample(lower), 1); assert.equal(sample(upper), 2, 'projection never mutates paint ownership');
    // Viewer flip rebuilds the selected layer once, without reusing reversed pixels.
    map.setViewerTeam(1); map.update(.2, true);
    assert.equal(map.flip, true); assert.equal(map.map3Layer, 'lower');
    assert.equal(paint.grid[map.pixCell[pixel(map, x, z)]], 1);
    for (const b of level.blocks.filter(b => b.hidden && !b.paint)) assert.ok(!map.topBlock.includes(b.id), 'support piers do not become minimap floors');
    t.diagnostic(`real paint turf ${paint.turfArea.toFixed(2)} WU²; separate same-XZ paint cells, two cached rasters, label, jump hysteresis and viewer flip verified`);
  });
}

test('Kelpline diagonal ramps: the lower projection matches collision and selects the right ink on both teams', async () => {
  const api = await boot(), { THREE, G } = api, { level, paint, map } = make(api, 'kelpline');
  const physics = new api.Physics(level), up = new THREE.Vector3(0, 1, 0), down = up.clone().negate();
  const cast = (x, y, z, dir, ids) => physics.raycast(new THREE.Vector3(x, y, z), dir, 9, new api.Hit(), false, ids);
  for (const sign of [1, -1]) {
    const x = sign * 7, z = -x;
    // Real column at ground & above the slope. Sample both the pitched floor
    // and sloping underside, not a constant cutoff from a shape's bounds.
    for (const d of [6, 7, 8, 9]) {
      const px = sign * d, pz = -px;
      const bottom = cast(px, .2, pz, up);
      assert.ok(bottom.hit && level.blocks[bottom.block].tag.endsWith('_island_ramp'));
      assert.ok(Math.abs(api.map3MinimapCeiling(map, px, pz) - bottom.point.y) < 1e-6);
    }
    // Straddle each long edge by just 2 cm to catch inflated footprint masks.
    for (const side of [-1, 1]) for (const halfWidth of [2.48, 2.52]) {
      const offset = side * halfWidth / Math.SQRT2, px = x + offset, pz = z + offset;
      const h = cast(px, .2, pz, up), ceiling = api.map3MinimapCeiling(map, px, pz);
      assert.equal(h.hit, halfWidth < 2.5);
      if (h.hit) assert.ok(Math.abs(ceiling - h.point.y) < 1e-6);
      else assert.equal(ceiling, Infinity);
    }
    // These opposite corners are inside this ramp's plan AABB but outside
    // its rotated width; a rectangular mask would switch layers here.
    for (const [dx, dz] of [[4, -8], [8, -4]]) {
      const px = dx * sign, pz = dz * sign;
      assert.equal(cast(px, .2, pz, up).hit, false);
      assert.equal(api.map3MinimapCeiling(map, px, pz), Infinity);
    }
    const floor = cast(x, 2, z, down), ramp = cast(x, 7, z, down);
    assert.ok(floor.hit && Math.abs(floor.point.y) < 1e-6);
    assert.ok(ramp.hit && level.blocks[ramp.block].tag.endsWith('_island_ramp'));
    for (const [hit, team] of [[floor, 0], [ramp, 1]]) {
      paint.splat(hit.point.clone().addScaledVector(hit.normal, .03), 1.4, team,
        { face: hit.face, seed: .4, instant: true });
    }
    G.local = { alive: true, pos: ramp.point.clone() };
    map.update(.2, true);
    assert.equal(map.map3Layer, 'upper');
    assert.equal(paint.grid[map.pixCell[pixel(map, x, z)]], 2);
    G.local.pos.copy(floor.point);
    map.update(.1, true); assert.equal(map.map3Layer, 'upper');
    map.update(.1, true); assert.equal(map.map3Layer, 'lower');
    const i = pixel(map, x, z);
    assert.equal(map.topBlock[i], floor.block);
    assert.equal(paint.grid[map.pixCell[i]], 1);
    G.local.pos.copy(ramp.point); map.update(.2, true);
    assert.equal(map.map3Layer, 'upper');
    assert.equal(map.topBlock[i], ramp.block);
    assert.equal(paint.grid[map.pixCell[i]], 2);
    G.local.pos.copy(floor.point); map.update(.2, true); assert.equal(map.map3Layer, 'lower');
    G.local.pos.set(4 * sign, 0, -8 * sign); map.update(.2, true);
    assert.equal(map.map3Layer, 'upper');
  }
});

test('ordinary layouts without MAP3 retain the original highest-floor projection', async () => {
  const api = await boot(), { map, paint } = make(api, 'kelpline', false);
  const before = map.pixCell;
  api.G.local = { alive: true, pos: new api.THREE.Vector3(-8, 0, -14) };
  for (let i = 0; i < 30; i++) map.update(1 / 60);
  assert.equal(map.map3Layer, undefined); assert.equal(map._map3Layers, undefined);
  assert.equal(map.pixCell, before); assert.ok(Math.abs(map.hgt[pixel(map, -8, -14)] - 3.6) < 1e-6);
  assert.ok(paint.turfArea > 0);
});

test('solid terrace ramps never cut the minimap down to the floor buried inside their wedge', async () => {
  const api = await boot(), { THREE } = api;
  for (const id of ['tidewater', 'kelpline']) {
    const { level, map } = make(api, id), stage = level.layout.map3Playable || level.layout.map3;
    const physics = new api.Physics(level), down = new THREE.Vector3(0, -1, 0);
    const solid = stage.ramps.filter(r => r.solid);
    if (id === 'tidewater') assert.ok(solid.some(r => /court_east_terrace_ramp$/.test(r.id)) && solid.length >= 4);
    for (const r of solid) {
      const axis = r.axis === 'x' ? 0 : 2, side = axis === 0 ? 2 : 0;
      const mid = (r.rect[side] + r.rect[side + 1]) / 2;
      for (const t of [.25, .5, .75]) {
        const along = r.rect[axis] + (r.rect[axis + 1] - r.rect[axis]) * t;
        const [x, z] = axis === 0 ? [along, mid] : [mid, along];
        // The walkable top is the ramp itself; nothing open lies beneath it.
        const hit = physics.raycast(new THREE.Vector3(x, Math.max(r.y0, r.y1) + 2, z), down, 9, new api.Hit(), false);
        assert.ok(hit.hit && level.blocks[hit.block].tag === r.id, `${r.id} top at ${x},${z}`);
        // A real bridge may still pass overhead, but the cut must never fall
        // below the ramp's own walkable top (the old top - thickness slab rule).
        const top = r.y0 + (r.y1 - r.y0) * t;
        assert.ok(api.map3MinimapCeiling(map, x, z) >= top - 1e-6, `${r.id} at ${x},${z}`);
      }
    }
  }
  // Heydeer's reported column on the east court terrace ramp.
  assert.equal(api.map3MinimapCeiling(make(api, 'tidewater').map, 9.5, -33), Infinity);
});

test('opt-in sparse bands keep real Tidewater upper/lower caches, flash and ink identical', async () => {
  const api = await boot(), { G, THREE } = api, { level, paint } = make(api, 'tidewater');
  const a = new api.Minimap(level, paint, 7, { deferActivation: true });
  const b = new api.Minimap(level, paint, 7, { deferActivation: true });
  const maps = [a, b], uploads = new Map(maps.map(m => [m, []]));
  const count = { upper: 0, lower: 0 }, fn = b._drawSparseInk;
  b._drawSparseInk = function (...args) { count[this.map3Layer]++; return fn.apply(this, args); };
  a._inkSparseOptIn = false;
  api.context.location = { search: '?minimapSparse=1' };
  for (const m of maps) for (const name of ['ictx', 'fctx']) {
    m[name].putImageData = (_, ...rect) => uploads.get(m).push([name, ...rect]);
  }
  function compare() {
    const bytes = x => Buffer.from(x.buffer, x.byteOffset, x.byteLength);
    assert.equal(a.map3Layer, b.map3Layer);
    assert.equal(a._band, b._band);
    assert.equal(a.flashT, b.flashT);
    assert.equal(JSON.stringify(a._lastFlashBox), JSON.stringify(b._lastFlashBox));
    for (const k of ['_alpha', '_tm', '_tt', 'owner', 'pixCell']) assert.equal(Buffer.compare(bytes(a[k]), bytes(b[k])), 0, k);
    for (const k of ['inkImg', 'flashImg']) assert.equal(Buffer.compare(bytes(a[k].data), bytes(b[k].data)), 0, k);
    assert.deepEqual(uploads.get(a), uploads.get(b));
    for (const list of uploads.values()) list.length = 0;
  }
  const bounds = level.bounds;
  let gen = 1;
  function step(dt, force = false) {
    const rec = { gen: ++gen, full: false, x0: bounds.minX, z0: bounds.minZ, x1: bounds.maxX, z1: bounds.maxZ };
    for (const m of maps) { paint.inkDirty = { ...rec }; m.update(dt, force); }
    compare();
  }
  function updates(n) {
    for (let k = 0; k < n; k++) {
      // Change real paint owners selected by the currently visible layer.
      const c = a.pixCell;
      for (let i = 223 + k * 7; i < c.length; i += 1999) {
        const cell = c[i];
        if (cell >= 0) paint.grid[cell] = (paint.grid[cell] + 1) % 3;
      }
      paint.version++;
      step(0.16); step(0.016); step(0.016);
    }
  }
  try {
    G.local = null;
    step(0.16, true);
    assert.equal(a.map3Layer, 'upper');
    updates(4);
    assert.ok(count.upper > 0, JSON.stringify({ w: b.w, h: b.h, opt: b._inkSparseOptIn, bands: b._inkSparseBands, build: !!b._inkSparseRaster, world: !!b._drawDirtyInk, owner: paint.grid.constructor.name, backing: paint.grid.buffer?.constructor.name, native: level.native, proj: !!level.layout.minimapProjection, map3: !!level.layout.map3, expectedAllowed: b._allowSparseInkBands(10) }));
    const upper = a.pixCell;
    G.local = { alive: true, pos: new THREE.Vector3(-19, -1, -3) };
    step(0.1); step(0.1);
    assert.equal(a.map3Layer, 'lower');
    assert.notEqual(a.pixCell, upper);
    updates(4);
    assert.ok(count.lower > 0);
    G.local.pos.y = 4.8;
    step(0.2);
    assert.equal(a.map3Layer, 'upper');
    assert.equal(a.pixCell, upper);
    updates(4);
  } finally {
    G.local = null;
    delete api.context.location;
  }
});
