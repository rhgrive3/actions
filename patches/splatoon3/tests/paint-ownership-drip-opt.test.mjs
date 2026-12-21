import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { nativeStoreSettledAncillary } from '../../native-stages/runtime/native-paint.mjs';

const source = fs.readFileSync(new URL('../runtime/paint-ownership.mjs', import.meta.url), 'utf8');
const SKIP_LINE = '      if (floorSettled && piece.type !== 3) continue;\n';
const DRIP_CONTRACT_LINE = '  const activeContract = floorSettled ? dripOnlyContract(contract) : contract;\n';
assert.ok(source.includes(SKIP_LINE), 'floorSettled non-drip skip must be retained for native-stages adapter compatibility');
assert.ok(source.includes(DRIP_CONTRACT_LINE), 'floorSettled dripOnlyContract anchor must be retained');

function rewriteImports(code) {
  return code.replace(
    /from '(\.\/[^']+)'/g,
    (_, rel) => 'from ' + JSON.stringify(new URL('../runtime/' + rel, import.meta.url).href)
  );
}

async function loadInstrumented(code) {
  const withBoxHook = code.replace(
    '      const box = pieceCellBox(mask, piece, basePad);',
    '      if (__metrics) __metrics.piecesByType[piece.type] = (__metrics.piecesByType[piece.type] || 0) + 1;\n      const box = pieceCellBox(mask, piece, basePad);'
  );
  assert.notEqual(withBoxHook, code, 'pieceCellBox hook point must exist');

  const withVisitHook = withBoxHook.replace(
    'function visitAncillaryCell(paint,g,face,mask,visit,stamp,value,order,index,x,y,piece){',
    'function visitAncillaryCell(paint,g,face,mask,visit,stamp,value,order,index,x,y,piece){\n if(__metrics)__metrics.cellVisits++;'
  );
  assert.notEqual(withVisitHook, withBoxHook, 'visitAncillaryCell hook point must exist');

  const moduleCode =
    'let __metrics = null;\n' +
    'export function setMetrics(m) { __metrics = m; }\n' +
    rewriteImports(withVisitHook) +
    '\nexport { claimAncillaryCells, ensureOwnershipState, prepareAncillary };\n';

  return import('data:text/javascript;base64,' + Buffer.from(moduleCode).toString('base64'));
}

const current = await loadInstrumented(source);

const fullContract = {
  shapes: [
    [5, 3, 3, 3],
    [3, 2, 2, 2],
    [7, 4, 3, 4],
    [10, 4, 4, 5],
    [3, 2, 2, 2],
    [2, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
  kind: { speck: 7 },
  reach: [2.8, 3, 2.8, 2.8, 3, 2.8, 1, 1],
  dripReach: 4,
};

function makePaint({ native = false, size = 96 * 96 } = {}) {
  const p = {
    level: { native },
    grid: new Uint8Array(size),
    dead: new Uint8Array(size),
    counts: [0, 0],
    version: 0,
  };
  current.ensureOwnershipState(p);
  p._paintOrderRecords = [
    null,
    { clock: 1, peer: 'a', seq: 1 },
    { clock: 2, peer: 'b', seq: 1 },
    { clock: 3, peer: 'a', seq: 2 },
  ];
  return p;
}

function makeFace({ wall = true, cell = 0.25, nu = 96, nv = 96, grid = 0 } = {}) {
  return {
    atlas: { ppm: 32 },
    su: nu * cell,
    sv: nv * cell,
    nu,
    nv,
    cu: cell,
    cv: cell,
    grid,
    wall,
    turf: !wall,
  };
}

function freshMetrics() {
  return { piecesByType: [0, 0, 0, 0], cellVisits: 0 };
}

test('wall drips (type 3) are never processed on CPU and settled records exit in O(1)', () => {
  const paint = makePaint({ native: false });
  const face = makeFace({ wall: true });
  const g = { R: 2.6, seed: 0.37, kind: 3, team: 0, paintOrder: 1, age: 0, entries: [face, 12, 16, 0.15, 0.6, 0.8, 0.5], dripDur: 3 };

  // Unsettled and initial settle ticks process non-drip pieces only.
  for (const [age, tn, dT] of [[0.8, 0.8, 0.25], [1.5, 1.5, 0.45]]) {
    g.age = age;
    const m = freshMetrics();
    current.setMetrics(m);
    current.claimAncillaryCells(paint, g, tn, dT, fullContract);
    current.setMetrics(null);
    assert.equal(m.piecesByType[3], 0, `age=${age}: type 3 drips must be skipped on CPU`);
    assert.ok(m.piecesByType[0] > 0, `age=${age}: rays (type 0) still processed`);
  }

  // After settling, _ancillaryAllDone is latched immediately and later drip ticks visit 0 cells.
  assert.equal(g._ancillaryAllDone, 1, 'settled growth latches _ancillaryAllDone immediately without drip loop');
  for (const [age, tn, dT] of [[1.7, 1.7, 0.55], [2.0, 2.0, 0.7], [2.4, 2.4, 0.85], [3.0, 3.0, 1.0]]) {
    g.age = age;
    const m = freshMetrics();
    current.setMetrics(m);
    const claimed = current.claimAncillaryCells(paint, g, tn, dT, fullContract);
    current.setMetrics(null);
    assert.equal(claimed, 0);
    assert.equal(m.cellVisits, 0, `age=${age}: settled record visits 0 cells`);
    assert.deepEqual(m.piecesByType, [0, 0, 0, 0]);
  }
});

test('invalidation (radius, seed, order, age rewind, dripDur, kind, team, isNative) restores piece processing', () => {
  const face = makeFace({ wall: true });
  const cases = [
    ['radius change', (p, g) => { g.R = 2.9; }],
    ['seed change', (p, g) => { g.seed = 0.77; }],
    ['paintOrder change', (p, g) => { g.paintOrder = 3; }],
    ['age rewind', (p, g) => { g.age = 1.45; }],
    ['dripDur change', (p, g) => { g.dripDur = 4.5; }],
    ['kind change', (p, g) => { g.kind = 2; }],
    ['team change', (p, g) => { g.team = 1; }],
    ['isNative change', (p) => { p.level.native = true; }],
  ];
  for (const [name, mutate] of cases) {
    const paint = makePaint({ native: false });
    const g = { R: 2.2, seed: 0.23, kind: 3, team: 0, paintOrder: 1, age: 1.5, entries: [face, 12, 16, 0.1, 0.6, 0.8, 0.4], dripDur: 3 };
    current.claimAncillaryCells(paint, g, 1.5, 0.4, fullContract);
    assert.equal(g._ancillaryAllDone, 1, `${name}: initially settled`);

    g.age = 2.0;
    mutate(paint, g);
    const m = freshMetrics();
    current.setMetrics(m);
    current.claimAncillaryCells(paint, g, 2.0, 0.7, fullContract);
    current.setMetrics(null);
    assert.ok(m.piecesByType[0] > 0, `${name}: invalidation restores non-drip piece processing`);
    assert.equal(m.piecesByType[3], 0, `${name}: wall drips remain skipped on CPU`);
  }
});

test('enemy overwrite respects paintOrder precedence and stale growth cannot restore old paint', () => {
  const floorFace = makeFace({ wall: false, nu: 64, nv: 64, grid: 0 });
  const wallFace = makeFace({ wall: true, nu: 64, nv: 64, grid: 64 * 64 });
  const paint = makePaint({ native: true, size: 64 * 64 * 2 });
  const base = { R: 2.4, seed: 0.37, kind: 3, team: 0, paintOrder: 1, age: 1.5, entries: [floorFace, 8, 8, 0.1, 0.6, 0.8, 0.4, wallFace, 8, 12, 0.15, 0.6, 0.8, 0.4], dripDur: 3 };

  current.claimAncillaryCells(paint, { ...base }, 3, 1, fullContract);
  const t0Floor = paint.counts[0];
  assert.ok(t0Floor > 0, 'team 0 claims floor cells');

  current.claimAncillaryCells(paint, { ...base, team: 1, paintOrder: 2 }, 3, 1, fullContract);
  assert.equal(paint.counts[0], 0, 'newer order overwrites team 0');
  assert.equal(paint.counts[1], t0Floor, 'team 1 owns overwritten cells');

  current.claimAncillaryCells(paint, { ...base, team: 0, paintOrder: 1 }, 3, 1, fullContract);
  assert.equal(paint.counts[0], 0, 'stale order cannot restore old paint');
  assert.equal(paint.counts[1], t0Floor);
});

test('nativeStoreSettledAncillary handles frozen contracts without throwing and memoizes extensible contracts', () => {
  const frozenShapes = Object.freeze([Object.freeze([5, 3, 3, 3]), Object.freeze([3, 2, 2, 2])]);
  const frozenContract = Object.freeze({
    kind: { speck: 7 },
    reach: [2.8, 3],
    dripReach: 4,
    shapes: frozenShapes,
  });
  const g = { R: 2.0, kind: 0, seed: 0.5 };
  const slotA = { stored: false };
  const slotB = { stored: false };

  assert.doesNotThrow(() => {
    nativeStoreSettledAncillary(slotA, g, frozenContract, true, 32, 0.1, 0, 1, 0, [], 0.05, 0.5);
    nativeStoreSettledAncillary(slotB, g, frozenContract, true, 32, 0.1, 0, 1, 0, [], 0.05, 0.5);
  });
  assert.deepEqual(slotA.dripContract.shapes, [[0, 0, 0, 3], [0, 0, 0, 2]]);
  assert.equal('_iwDripOnly' in frozenContract, false, 'frozen contract must remain untouched');

  const mutableContract = { kind: { speck: 7 }, reach: [2.8], dripReach: 4, shapes: [[5, 3, 3, 3]] };
  const slot1 = { stored: false };
  const slot2 = { stored: false };
  nativeStoreSettledAncillary(slot1, g, mutableContract, true, 32, 0.1, 0, 1, 0, [], 0.05, 0.5);
  nativeStoreSettledAncillary(slot2, g, mutableContract, true, 32, 0.1, 0, 1, 0, [], 0.05, 0.5);
  assert.equal(slot1.dripContract, slot2.dripContract, 'extensible contract reuses memoized dripContract');

  mutableContract.shapes = [[5, 3, 3, 5]];
  const slot3 = { stored: false };
  nativeStoreSettledAncillary(slot3, g, mutableContract, true, 32, 0.1, 0, 1, 0, [], 0.05, 0.5);
  assert.notEqual(slot3.dripContract, slot1.dripContract, 'replaced shapes reference invalidates memoized dripContract');
  assert.deepEqual(slot3.dripContract.shapes, [[0, 0, 0, 5]]);
});
