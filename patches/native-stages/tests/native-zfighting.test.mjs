import test from 'node:test';
import assert from 'node:assert/strict';
import { NATIVE_ZFIGHTING_PROFILES, getNativeZFightingProfile } from '../runtime/native-zfighting-profiles.mjs';
import {
  prepareNativeZFightingPlan,
  prepareNativeZFightingPlanSteps,
  separateBackToBackTriangles,
  applyNormalBiasToVertices,
} from '../runtime/native-zfighting.mjs';

const ALL_25_STAGES = [
  'airport', 'barnacle', 'bluefin', 'brinewater', 'crableg', 'eeltail',
  'flounder', 'hagglefish', 'hammerhead', 'humpback', 'inkblot', 'lemuria', 'mahi', 'mako',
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

test('all 25 native stages have valid frozen Z-fighting profiles', () => {
  assert.equal(Object.keys(NATIVE_ZFIGHTING_PROFILES).length, 25);
  for (const id of ALL_25_STAGES) {
    const p = getNativeZFightingProfile(id);
    assert.ok(p, `missing profile for ${id}`);
    assert.ok(Array.isArray(p.hideObjects));
    assert.ok(Array.isArray(p.dedupPairs));
    assert.ok(Array.isArray(p.biasObjects));
    assert.equal(p.backToBackSeparate, true);
    assert.ok(Array.isArray(p.backToBackObjects), `${id}: missing backToBackObjects array`);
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

  // Back-to-back wall uses single-sided push (+0.004 on canonical +normal side only):
  // separates 2 triangles (half the vertices) while preserving the exact same relative gap.
  assert.equal(plan.stats.backToBackTrianglesSeparated, 2);
  const wallOv = plan.overrideByObject.get('doubleWall');
  assert.ok(wallOv);
  const y0 = wallOv.vb[wallOv.ib[0] * 8 + 1];
  const yBack = wallOv.vb[wallOv.ib[6] * 8 + 1];
  assert.ok(Math.abs(y0 - 1.004) < 1e-5, `front face pushed +0.004 along +Y, got ${y0}`);
  assert.ok(Math.abs(yBack - 1.001) < 1e-5, `back face stays unmoved at 1.001, got ${yBack}`);
  assert.ok(y0 - yBack >= 0.0029, `clear separation between faces, got ${y0 - yBack}`);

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

test('separateBackToBackTriangles single-sided push preserves 0.004 separation and halves added vertices', () => {
  const front = makeQuad(0, 0, 2, 2, 1.0, false);
  const back = makeQuad(0, 0, 2, 2, 1.0, true);
  const vb = new Float32Array([...front.verts, ...back.verts]);
  const ib = new Uint32Array([...front.idx, ...back.idx.map(i => i + 4)]);
  const sep = separateBackToBackTriangles(vb, ib);
  assert.ok(sep);
  // Only the 2 positive-hemisphere triangles are pushed; 2 * 3 = 6 vertices added (half of 12).
  assert.equal(sep.separatedTriangles, 2);
  assert.equal(sep.vb.length / 8, 8 + 6);
  const yFront = sep.vb[sep.ib[0] * 8 + 1];
  const yBack = sep.vb[sep.ib[6] * 8 + 1];
  assert.ok(Math.abs((yFront - yBack) - 0.004) < 1e-5, `relative separation must be 0.004, got ${yFront - yBack}`);
  assert.equal(sep.ib[6], 4, 'negative-hemisphere triangle must retain original vertex indices');
});

test('prepareNativeZFightingPlan honors backToBackObjects allow-list and skipBackToBack ghost exclusion', () => {
  const f = makeQuad(0, 0, 2, 2, 1.0, false);
  const b = makeQuad(0, 0, 2, 2, 1.0, true);
  const quadVerts = [...f.verts, ...b.verts];
  const quadIdx = [...f.idx, ...b.idx.map(i => i + 4)];
  const verts = new Float32Array([...quadVerts, ...quadVerts, ...quadVerts]);
  const inds = new Uint32Array([...quadIdx, ...quadIdx, ...quadIdx]);
  const objects = [
    { name: 'listedObj', active: true, material: 'm0', vo: 0, vc: 8, io: 0, ic: 12 },
    { name: 'unlistedObj', active: true, material: 'm0', vo: 8, vc: 8, io: 12, ic: 12 },
    { name: 'ghostObj', active: true, material: 'm0', vo: 16, vc: 8, io: 24, ic: 12 },
  ];

  // Restrict to backToBackObjects: only listedObj and ghostObj are candidates; ghostObj is excluded by skipBackToBack
  const plan = prepareNativeZFightingPlan(
    { id: 'synthetic', objects },
    verts,
    inds,
    { hideObjects: [], dedupPairs: [], biasObjects: [], backToBackSeparate: true, backToBackObjects: ['listedObj', 'ghostObj'] },
    { skipBackToBack: new Set(['ghostObj']) },
  );
  assert.equal(plan.overrideByObject.has('listedObj'), true);
  assert.equal(plan.overrideByObject.has('unlistedObj'), false);
  assert.equal(plan.overrideByObject.has('ghostObj'), false);
  assert.equal(plan.stats.backToBackTrianglesSeparated, 2);
});

test('prepareNativeZFightingPlanSteps yields incrementally and produces results identical to synchronous prepareNativeZFightingPlan', () => {
  const f = makeQuad(0, 0, 2, 2, 1.0, false);
  const b = makeQuad(0, 0, 2, 2, 1.0, true);
  const decal = makeQuad(0, 0, 1, 1, 0.0, false);
  const verts = new Float32Array([...f.verts, ...b.verts, ...decal.verts]);
  const inds = new Uint32Array([...f.idx, ...b.idx.map(i => i + 4), ...decal.idx]);
  const objects = [
    { name: 'wall', active: true, material: 'm0', vo: 0, vc: 8, io: 0, ic: 12 },
    { name: 'decal', active: true, material: 'm1', vo: 8, vc: 4, io: 12, ic: 6 },
  ];
  const profile = {
    hideObjects: [],
    dedupPairs: [],
    biasObjects: [['decal', 0.004, -1, -1]],
    backToBackSeparate: true,
    backToBackObjects: ['wall'],
  };
  const syncPlan = prepareNativeZFightingPlan({ id: 'synthetic', objects }, verts, inds, profile);
  const gen = prepareNativeZFightingPlanSteps({ id: 'synthetic', objects }, verts, inds, profile);
  let yields = 0;
  let step = gen.next();
  while (!step.done) {
    yields++;
    step = gen.next();
  }
  const genPlan = step.value;
  assert.ok(yields >= 2, `expected incremental yields, got ${yields}`);
  assert.deepEqual(genPlan.stats, syncPlan.stats);
  assert.deepEqual([...genPlan.hiddenObjects], [...syncPlan.hiddenObjects]);
  assert.deepEqual([...genPlan.biasByObject.entries()], [...syncPlan.biasByObject.entries()]);
  assert.deepEqual([...genPlan.overrideByObject.keys()], [...syncPlan.overrideByObject.keys()]);
  for (const [k, v] of syncPlan.overrideByObject.entries()) {
    assert.deepEqual(genPlan.overrideByObject.get(k).vb, v.vb);
    assert.deepEqual(genPlan.overrideByObject.get(k).ib, v.ib);
  }
});

function coveragePlan(points, keepIndices, keepFlags = {}, options = {}) {
  const trim = [[0, 0, 0], [0, 0, 10], [10, 0, 0]];
  const objects = [
    { name: 'cover', material: 'm', active: true, vo: 0, vc: points.length, io: 0, ic: keepIndices.length, ...keepFlags },
    { name: 'floor', active: true, vo: points.length, vc: 3, io: keepIndices.length, ic: 3 },
  ];
  return prepareNativeZFightingPlan({ objects, materials: { cutout: { hasAlpha: true } } },
    new Float32Array([...points, ...trim].flatMap(p => [...p, 0, 1, 0, 0, 0])),
    new Uint32Array([...keepIndices, 0, 1, 2]),
    { dedupPairs: [['cover', 'floor']], backToBackSeparate: false }, options);
}

test('partial, repeated and almost complete overlap leave the uncovered floor intact', () => {
  for (const [width, repeats] of [[3.6, 1], [1.8, 6], [9.99, 1]]) {
    const p = coveragePlan([[0, 0, 0], [0, 0, 10], [width, 0, 0]], Array(repeats).fill([0, 1, 2]).flat());
    assert.equal(p.stats.dedupTrianglesRemoved, 0);
    assert.equal(p.hiddenObjects.has('floor'), false);
    assert.equal(p.overrideByObject.has('floor'), false);
    assert.equal(p.biasByObject.has('floor'), false);
  }
});

test('disjoint halves can cover the floor but overlapping halves cannot hide a gap', () => {
  const vertices = [[0, 0, 0], [0, 0, 10], [10, 0, 0], [5, 0, 5], [4, 0, 6]];
  const full = coveragePlan(vertices, [0, 1, 3, 0, 3, 2]);
  assert.equal(full.stats.dedupTrianglesRemoved, 1);
  assert.ok(full.hiddenObjects.has('floor'));
  const partial = coveragePlan(vertices, [0, 1, 3, 0, 1, 4, 0, 1, 4]);
  assert.equal(partial.stats.dedupTrianglesRemoved, 0);
});

test('cutouts, ghost objects and sloping surfaces are not proof of coverage', () => {
  const tri = [[0, 0, 0], [0, 0, 10], [10, 0, 0]];
  for (const flags of [{ material: 'cutout' }, { glass: true }, { dynamic: true }, { grate: true }]) {
    assert.equal(coveragePlan(tri, [0, 1, 2], flags).stats.dedupTrianglesRemoved, 0);
  }
  assert.equal(coveragePlan(tri, [0, 1, 2], {}, { skipOccluders: new Set(['cover']) }).stats.dedupTrianglesRemoved, 0);
  assert.equal(coveragePlan([[0, 0, 0], [0, 0, 10], [10, 0.03, 0]], [0, 1, 2]).stats.dedupTrianglesRemoved, 0);
});

test('legacy name-only instructions cannot overwrite a same-named sibling',()=>{
  const mesh=makeQuad(0,0,1,1,0);
  const objects=['unique','repeat','repeat','repeat'].map((name,k)=>({
    active:true,name,vo:k*4,vc:4,io:k*6,ic:6,material:'floor'
  }));
  const vertices=new Float32Array(objects.flatMap(()=>mesh.verts));
  const indices=new Uint32Array(objects.flatMap(()=>mesh.idx));
  for(const hideObjects of [[],['repeat']]){
    const plan=prepareNativeZFightingPlan({objects,materials:{}},vertices,indices,{
      hideObjects,dedupPairs:[['unique','repeat'],['repeat','unique']],
      biasObjects:[['repeat',.004,-1,-1]],backToBackObjects:['repeat']
    });
    assert.equal(plan.hiddenObjects.size,0);
    assert.equal(plan.overrideByObject.size,0);
    assert.equal(plan.biasByObject.size,0);
    assert.equal(plan.stats.dedupPairsChecked,0);
  }
});
