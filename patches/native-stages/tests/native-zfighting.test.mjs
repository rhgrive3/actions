import test from 'node:test';
import assert from 'node:assert/strict';
import { NATIVE_ZFIGHTING_PROFILES, getNativeZFightingProfile } from '../runtime/native-zfighting-profiles.mjs';
import {
  prepareNativeZFightingPlan,
  separateBackToBackTriangles,
  applyNormalBiasToVertices,
} from '../runtime/native-zfighting.mjs';

const ALL_23_STAGES = [
  'airport', 'barnacle', 'bluefin', 'brinewater', 'crableg', 'eeltail',
  'flounder', 'hagglefish', 'hammerhead', 'humpback', 'inkblot', 'mako',
  'manta', 'mincemeat', 'museum', 'robo', 'scorch', 'shipshape',
  'sturgeon', 'umami', 'undertow', 'urchin', 'wahoo',
];

function makeQuad(x0, z0, x1, z1, y, flip = false) {
  const ny = flip ? -1 : 1;
  const verts = [
    x0, y, z0, 0, ny, 0, 0, 0,
    x1, y, z0, 0, ny, 0, 1, 0,
    x1, y, z1, 0, ny, 0, 1, 1,
    x0, y, z1, 0, ny, 0, 0, 1,
  ];
  const idx = flip ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
  return { verts, idx };
}

test('all 23 native stages have valid frozen Z-fighting profiles', () => {
  assert.equal(Object.keys(NATIVE_ZFIGHTING_PROFILES).length, 23);
  for (const id of ALL_23_STAGES) {
    const p = getNativeZFightingProfile(id);
    assert.ok(p, `missing profile for ${id}`);
    assert.ok(Array.isArray(p.hideObjects));
    assert.ok(Array.isArray(p.dedupPairs));
    assert.ok(Array.isArray(p.biasObjects));
    assert.equal(p.backToBackSeparate, true);
    for (const [keep, trim] of p.dedupPairs) {
      assert.ok(keep && trim && keep !== trim, `${id}: invalid dedupPair`);
    }
    for (const [name, bias] of p.biasObjects) {
      assert.ok(name && bias > 0 && bias <= 0.02, `${id}: invalid biasObject ${name}`);
    }
  }
});

test('prepareNativeZFightingPlan hides duplicates, trims coplanar overlaps, separates back-to-back faces, and biases decals without mutating inputs', () => {
  // Obj A (keep): 2x2 floor quad at y=0
  const a = makeQuad(0, 0, 2, 2, 0, false);
  // Obj B (trim): 1 overlapping quad at [0..2, 0..2] + 1 non-overlapping quad at [4..6, 0..2]
  const b1 = makeQuad(0, 0, 2, 2, 0.002, false);
  const b2 = makeQuad(4, 0, 6, 2, 0.002, false);
  // Obj C (hide): duplicate stack
  const c = makeQuad(0, 0, 2, 2, 0, false);
  // Obj D (back-to-back opposite winding quad at y=1)
  const dFront = makeQuad(0, 0, 2, 2, 1, false);
  const dBack = makeQuad(0, 0, 2, 2, 1.001, true);
  // Obj E (decal overlay biased along +Y)
  const e = makeQuad(0, 0, 1, 1, 0, false);

  const verts = [];
  const inds = [];
  const objects = [];
  function addObj(name, vList, iList) {
    const vo = verts.length / 8;
    const io = inds.length;
    verts.push(...vList);
    inds.push(...iList);
    objects.push({ name, active: true, material: 'm0', vo, vc: vList.length / 8, io, ic: iList.length });
  }
  addObj('keepFloor', a.verts, a.idx);
  addObj('trimFloor', [...b1.verts, ...b2.verts], [...b1.idx, ...b2.idx.map(i => i + 4)]);
  addObj('hiddenDup', c.verts, c.idx);
  addObj('doubleWall', [...dFront.verts, ...dBack.verts], [...dFront.idx, ...dBack.idx.map(i => i + 4)]);
  addObj('decalOverlay', e.verts, e.idx);

  const vertices = new Float32Array(verts);
  const indices = new Uint32Array(inds);
  const vSnap = vertices.slice();
  const iSnap = indices.slice();

  const plan = prepareNativeZFightingPlan(
    { id: 'synthetic', objects },
    vertices,
    indices,
    {
      hideObjects: ['hiddenDup'],
      dedupPairs: [['keepFloor', 'trimFloor']],
      biasObjects: [['decalOverlay', 0.004, -1, -1]],
      backToBackSeparate: true,
    },
  );

  // Inputs are strictly immutable
  assert.deepEqual(vertices, vSnap);
  assert.deepEqual(indices, iSnap);

  // Hidden object recorded
  assert.equal(plan.hiddenObjects.has('hiddenDup'), true);
  assert.equal(plan.stats.hiddenObjects, 1);

  // Trim floor dropped the 2 overlapping tris and kept the 2 non-overlapping tris
  assert.equal(plan.stats.dedupTrianglesRemoved, 2);
  const trimOv = plan.overrideByObject.get('trimFloor');
  assert.ok(trimOv);
  assert.equal(trimOv.ib.length, 6);

  // Back-to-back wall separated all 4 opposite-winding tris by +0.002 along each normal
  assert.equal(plan.stats.backToBackTrianglesSeparated, 4);
  const wallOv = plan.overrideByObject.get('doubleWall');
  assert.ok(wallOv);
  const y0 = wallOv.vb[wallOv.ib[0] * 8 + 1];
  const yBack = wallOv.vb[wallOv.ib[6] * 8 + 1];
  assert.ok(y0 > 1.0015, `front face pushed +Y, got ${y0}`);
  assert.ok(yBack < 0.9995, `back face pushed -Y, got ${yBack}`);
  assert.ok(y0 - yBack >= 0.0025, `clear separation between faces, got ${y0 - yBack}`);

  // Decal overlay biased by +0.004 along +Y
  assert.equal(plan.stats.biasedObjects, 1);
  const decalOv = plan.overrideByObject.get('decalOverlay');
  assert.ok(Math.abs(decalOv.vb[1] - 0.004) < 1e-6);
});

test('separateBackToBackTriangles returns null when no opposite-winding coplanar pairs exist', () => {
  const a = makeQuad(0, 0, 2, 2, 0, false);
  assert.equal(separateBackToBackTriangles(new Float32Array(a.verts), new Uint32Array(a.idx)), null);
});

test('applyNormalBiasToVertices falls back to face normal when vertex normal is zero', () => {
  const vb = new Float32Array([
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 1, 0, 0, 0, 0, 1,
    1, 0, 0, 0, 0, 0, 1, 0,
  ]);
  const ib = new Uint32Array([0, 1, 2]);
  const out = applyNormalBiasToVertices(vb, ib, 0.005);
  assert.ok(Math.abs(out[1] - 0.005) < 1e-6);
});
