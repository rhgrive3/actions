import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';
import { regionStatsFast } from '../ink-core-perf-runtime.mjs';

class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  crossVectors(a, b) {
    const ax = a.x, ay = a.y, az = a.z, bx = b.x, by = b.y, bz = b.z;
    this.x = ay * bz - az * by;
    this.y = az * bx - ax * bz;
    this.z = ax * by - ay * bx;
    return this;
  }
  normalize() {
    const l = Math.hypot(this.x, this.y, this.z) || 1;
    this.x /= l; this.y /= l; this.z /= l;
    return this;
  }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
}

test('Bug #1: _updateTowerPaintGeometry keeps block.axes[2] orientation without 180-deg flip at all yaws', () => {
  const src = fs.readFileSync('patches/splatoon3/runtime/ranked/world.mjs', 'utf8');
  const start = src.indexOf('  _updateTowerPaintGeometry() {');
  assert.ok(start >= 0, '_updateTowerPaintGeometry exists');
  const blockBody = src.slice(start, start + 500);
  assert.ok(!blockBody.includes('face.v.negate()'), 'no 180-deg face.v flip remains');

  const fn = new Function(`
    return ({ ${src.slice(start, src.indexOf('\n    if (!this._towerPaintDeadInitialized', start))} } })._updateTowerPaintGeometry;
  `)();

  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const block = {
      center: new Vec3(0, 2, 0),
      half: new Vec3(2, 0.5, 2),
      axes: [
        new Vec3(c, 0, -s),
        new Vec3(0, 1, 0),
        new Vec3(s, 0, c),
      ],
    };
    const face = {
      n: new Vec3(),
      u: new Vec3(),
      v: new Vec3(),
      origin: new Vec3(),
      su: 4,
      sv: 4,
    };
    fn.call({ towerPaintFace: face, towerBlock: block });
    assert.ok(face.v.distanceTo(block.axes[2]) < 1e-6, `yaw=${yaw}: face.v matches block.axes[2]`);
    const expectedU = new Vec3().crossVectors(block.axes[2], block.axes[1]).normalize();
    assert.ok(face.u.distanceTo(expectedU) < 1e-6, `yaw=${yaw}: face.u matches v x n`);
  }
});

test('Bug #2: iwPaintLod(uv, 1.0) uses 4-tap 0.5*iwPaintTexel box filter and respects !iwNearActive', () => {
  const src = fs.readFileSync('patches/native-stages/runtime/native-paint-detail.mjs', 'utf8');
  const start = src.indexOf('vec4 iwPaintLod(vec2 uv,float lod){');
  assert.ok(start >= 0, 'iwPaintLod exists');
  const body = src.slice(start, src.indexOf('\nvec4 iwPaintGrad(', start));
  assert.match(body, /if\(!iwNearActive\)return vec4\(0\.0\);\s*vec2 o=vec2\(0\.5\*iwPaintTexel\);/);
  assert.match(body, /0\.25\*\(iwPaintSample0\(uv-o\)\+iwPaintSample0\(uv\+vec2\(o\.x,-o\.y\)\)\+iwPaintSample0\(uv\+vec2\(-o\.x,o\.y\)\)\+iwPaintSample0\(uv\+o\)\)/);
  const marker = 'return 0.25*(iwC00+iwC10+iwC01+iwC11);';
  const after15 = body.slice(body.indexOf(marker) + marker.length);
  assert.ok(!after15.includes('iwHasCorners'), 'lod=1.0 path does not mutate iwHasCorners');
  assert.ok(!after15.includes('iwC00'), 'lod=1.0 path does not mutate iwC00..11');
});

test('direct and ancillary paint exclude only team totals for judge-ignored cells', async () => {
  const { PaintSystem } = await fixture({ productionComposition: true });
  const probe = fs.readFileSync(new URL('../../splatoon3/tests/paint-mask-browser-fixture.mjs', import.meta.url), 'utf8');
  const setup = probe.match(/export function createPaintMaskProbe\(\) \{([\s\S]*?)\n\}/)[1];
  const makePaint = new Function('PaintSystem', setup);
  const face = { atlas: { x: 0, y: 0, pad: 2, ppm: 64 }, su: 32, sv: 32, nu: 128, nv: 128,
    cu: .25, cv: .25, grid: 0, wall: false, turf: true };

  for (const mode of ['direct', 'ancillary']) {
    const run = ignored => {
      const paint = makePaint(PaintSystem);
      if (ignored) paint.turfIgnore = new Uint8Array(paint.grid.length).map((_, i) => i % 2);
      let marks = 0;
      paint._inkMark = () => { marks++; };
      paint._inkMarkRow = null;
      const apply = team => {
        const order = paint._paintOrderId({ tick: team + 1, peer: 'judge-mask', seq: team + 1 });
        if (mode === 'direct') return paint._cpuSplat(face, 16, 20, 2.7, team, .37, .6, .8, 0, 0, order);
        let personal = 0;
        const growth = { R: 2.7, seed: .37, kind: 0, team, paintOrder: order, netOrderId: order,
          entries: [face, 16, 20, 0, .6, .8, 0], dur: 1, dripDur: 0, age: 3,
          paintOwner: { remote: false, addTurf: value => { personal += value; } } };
        const area = paint._advanceSplatOwnership(growth);
        assert.equal(personal, area, 'ancillary area also reaches the personal award path');
        return area;
      };
      const first = apply(0);
      const firstCounts = [...paint.counts];
      const second = apply(1);
      return { paint, marks, first, firstCounts, second };
    };
    const baseline = run(false), sample = run(true);
    assert.ok(sample.first > 0, mode + ': claim must exercise the ink path');
    assert.ok(sample.marks > 0, mode + ': atlas dirty path was exercised');
    assert.deepEqual(sample.paint.grid, baseline.paint.grid, mode + ': painted cells unchanged');
    assert.equal(sample.marks, baseline.marks, mode + ': ink marks unchanged');
    assert.equal(sample.first, baseline.first, mode + ': initial personal area unchanged');
    assert.equal(sample.second, baseline.second, mode + ': overwrite personal area unchanged');
    const n = sample.paint.grid.reduce((count, value, i) => count + Number(value === 2 && !sample.paint.turfIgnore[i]), 0);
    assert.ok(n > 0 && n < baseline.paint.counts[1]);
    assert.deepEqual(sample.firstCounts, [n, 0], mode + ': initially credit only judged cells');
    assert.deepEqual(sample.paint.counts, [0, n], mode + ': decrement/increment only judged cells on overwrite');
  }
});

test('Bug #4: composed paint.js regionStats and regionStatsFast (static + dynamic) exclude turfIgnore', () => {
  const paintRaw = fs.readFileSync('inkwave-public/src/world/paint.js', 'utf8');
  const paintAdapted = adaptBuildSource('src/world/paint.js', paintRaw);
  assert.ok(paintAdapted.includes('ignore = this.turfIgnore'));
  assert.ok(paintAdapted.includes('if (dead[k] || (ignore && ignore[k])) continue;'));

  const makeFace = (id, blockId, x0, z0, gridOffset, nu, nv) => ({
    id,
    block: blockId,
    turf: true,
    atlas: { x: 0, y: 0 },
    origin: new Vec3(x0, 0, z0),
    u: new Vec3(1, 0, 0),
    v: new Vec3(0, 0, 1),
    n: new Vec3(0, 1, 0),
    cu: 0.5,
    cv: 0.5,
    nu,
    nv,
    grid: gridOffset,
    nativeEmpty: false,
  });

  const staticFace = makeFace(0, 0, 0, 0, 0, 4, 4);
  const dynFace = makeFace(1, 1, 4, 0, 16, 4, 4);
  const faces = [staticFace, dynFace];
  const blocks = [
    { id: 0, dynamic: false, faces: [0, -1, -1, -1, -1, -1] },
    { id: 1, dynamic: true, faces: [1, -1, -1, -1, -1, -1] },
  ];
  const hw = 4;
  const hash = Array.from({ length: hw * hw }, () => [0, 1]);
  class MockLevel {
    _hxi(x) { return Math.max(0, Math.min(this.hw - 1, Math.floor(x / 2))); }
    _hzi(z) { return Math.max(0, Math.min(this.hw - 1, Math.floor(z / 2))); }
  }
  const level = Object.assign(new MockLevel(), {
    native: false,
    faces,
    blocks,
    hash,
    hw,
    hd: hw,
  });
  const grid = new Uint8Array(32);
  const dead = new Uint8Array(32);
  const turfIgnore = new Uint8Array(32);
  // Paint cells on static and dynamic faces
  grid[0] = 1; // static (i=0,j=0) -> ignored
  grid[2] = 2; // static (i=2,j=0) -> counted enemy
  grid[16] = 1; // dynamic (i=0,j=0) -> ignored
  grid[18] = 1; // dynamic (i=2,j=0) -> counted own
  turfIgnore[0] = 1;
  turfIgnore[16] = 1;

  const paint = { level, grid, dead, turfIgnore };

  // Static face check
  const outStatic = { own: 0, enemy: 0, empty: 0, n: 0 };
  const resStatic = regionStatsFast(paint, 1, 0, 1, 2.0, 0, outStatic);
  assert.ok(resStatic, 'regionStatsFast returned result for static face');
  assert.equal(outStatic.own, 0, 'ignored static own cell excluded');
  assert.ok(Math.abs(outStatic.enemy - 1 / 3) < 1e-12, 'non-ignored static enemy fraction is 1/3');
  assert.equal(outStatic.n, 3, 'static face sampled 4 grid cells minus 1 ignored');

  // Dynamic face check
  const outDyn = { own: 0, enemy: 0, empty: 0, n: 0 };
  const resDyn = regionStatsFast(paint, 5, 0, 1, 2.0, 0, outDyn);
  assert.ok(resDyn, 'regionStatsFast returned result for dynamic face');
  assert.ok(Math.abs(outDyn.own - 1 / 3) < 1e-12, 'non-ignored dynamic own fraction is 1/3');
  assert.equal(outDyn.enemy, 0, 'no enemy cells on dynamic face');
  assert.equal(outDyn.n, 3, 'dynamic face sampled 4 grid cells minus 1 ignored');
});
