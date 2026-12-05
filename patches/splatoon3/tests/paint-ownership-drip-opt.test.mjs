import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../runtime/paint-ownership.mjs', import.meta.url), 'utf8');
const SKIP_LINE = '      if (floorSettled && piece.type !== 3) continue;\n';
assert.ok(source.includes(SKIP_LINE), 'floorSettled non-drip skip must be installed in claimAncillaryCells');

function rewriteImports(code) {
  return code.replace(
    /from '(\.\/[^']+)'/g,
    (_, rel) => 'from ' + JSON.stringify(new URL('../runtime/' + rel, import.meta.url).href)
  );
}

async function loadInstrumented(code) {
  const withBoxHook = code.replace(
    '      const box = pieceCellBox(mask, piece, pad);',
    '      if (__metrics) __metrics.piecesByType[piece.type] = (__metrics.piecesByType[piece.type] || 0) + 1;\n      const box = pieceCellBox(mask, piece, pad);'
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

const optimized = await loadInstrumented(source);
const baseline = await loadInstrumented(source.replace(SKIP_LINE, ''));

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
  optimized.ensureOwnershipState(p);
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

function assertPaintBitIdentical(actual, expected, actualClaimed, expectedClaimed, label) {
  assert.equal(actualClaimed, expectedClaimed, `${label}: claimed`);
  assert.deepEqual(actual.grid, expected.grid, `${label}: grid`);
  assert.deepEqual(actual._paintOwnershipOrder, expected._paintOwnershipOrder, `${label}: ownership order`);
  assert.deepEqual(actual.counts, expected.counts, `${label}: counts`);
  assert.equal(actual.version, expected.version, `${label}: version`);
}

test('floorSettled=false processes all piece types; floorSettled=true processes only type 3 and cuts cell visits', () => {
  const optPaint = makePaint({ native: false });
  const basePaint = makePaint({ native: false });
  const face = makeFace({ wall: true });

  const makeRecord = () => ({
    R: 2.6,
    seed: 0.37,
    kind: 3,
    team: 0,
    paintOrder: 1,
    age: 0,
    entries: [face, 12, 16, 0.15, 0.6, 0.8, 0.5],
    dripDur: 3,
  });
  const gOpt = makeRecord();
  const gBase = makeRecord();

  // Phase 1: before settling (tn < settleTn) and initial settle tick (tn >= settleTn, floorSettled === false).
  for (const [age, tn, dT] of [[0.8, 0.8, 0.25], [1.5, 1.5, 0.45]]) {
    gOpt.age = age;
    gBase.age = age;
    const mOpt = freshMetrics();
    const mBase = freshMetrics();
    optimized.setMetrics(mOpt);
    baseline.setMetrics(mBase);
    const cOpt = optimized.claimAncillaryCells(optPaint, gOpt, tn, dT, fullContract);
    const cBase = baseline.claimAncillaryCells(basePaint, gBase, tn, dT, fullContract);
    optimized.setMetrics(null);
    baseline.setMetrics(null);

    assertPaintBitIdentical(optPaint, basePaint, cOpt, cBase, `unsettled age=${age}`);
    assert.deepEqual(mOpt.piecesByType, mBase.piecesByType, `unsettled age=${age}: all piece types processed identically`);
    assert.equal(mOpt.cellVisits, mBase.cellVisits, `unsettled age=${age}: identical cell visits`);
    if (tn >= 1.45) {
      for (const type of [0, 1, 2, 3]) {
        assert.ok(mOpt.piecesByType[type] > 0, `initial settle tick must process piece type ${type}`);
      }
    }
  }

  // Phase 2: subsequent drip ticks (floorSettled === true).
  let totalOptVisits = 0;
  let totalBaseVisits = 0;
  for (const [age, tn, dT] of [[1.7, 1.7, 0.55], [2.0, 2.0, 0.7], [2.4, 2.4, 0.85], [3.0, 3.0, 1.0]]) {
    gOpt.age = age;
    gBase.age = age;
    const mOpt = freshMetrics();
    const mBase = freshMetrics();
    optimized.setMetrics(mOpt);
    baseline.setMetrics(mBase);
    const cOpt = optimized.claimAncillaryCells(optPaint, gOpt, tn, dT, fullContract);
    const cBase = baseline.claimAncillaryCells(basePaint, gBase, tn, dT, fullContract);
    optimized.setMetrics(null);
    baseline.setMetrics(null);

    assertPaintBitIdentical(optPaint, basePaint, cOpt, cBase, `settled drip age=${age}`);
    assert.equal(mOpt.piecesByType[0], 0, `age=${age}: type 0 (ray) must be skipped`);
    assert.equal(mOpt.piecesByType[1], 0, `age=${age}: type 1 (bead/spatter) must be skipped`);
    assert.equal(mOpt.piecesByType[2], 0, `age=${age}: type 2 (satellite) must be skipped`);
    assert.ok(mOpt.piecesByType[3] > 0, `age=${age}: type 3 (drip) must still be processed`);
    assert.ok(mBase.piecesByType[0] > 0 && mBase.piecesByType[1] > 0 && mBase.piecesByType[2] > 0,
      `age=${age}: baseline processes non-drip pieces`);
    assert.ok(mOpt.cellVisits < mBase.cellVisits,
      `age=${age}: expected fewer cell visits (${mOpt.cellVisits} < ${mBase.cellVisits})`);
    totalOptVisits += mOpt.cellVisits;
    totalBaseVisits += mBase.cellVisits;
  }

  assert.ok(totalOptVisits < totalBaseVisits * 0.5,
    `expected >50% cell visit reduction during wall drip phase (${totalOptVisits} vs ${totalBaseVisits})`);
});

test('wall drip optimization is 100% bit-identical across seeds, radii, kinds, stretches, native/non-native, and overwrites', () => {
  for (const native of [false, true]) {
    for (const seed of [0, 0.37, 0.91]) {
      for (const R of [0.65, 2.4]) {
        for (const kind of [0, 2, 3]) {
          for (const sa of [0, 0.8]) {
            const wallFace = makeFace({ wall: true, nu: 64, nv: 64, grid: 0 });
            const floorFace = makeFace({ wall: false, nu: 64, nv: 64, grid: 64 * 64 });
            const optPaint = makePaint({ native, size: 64 * 64 * 2 });
            const basePaint = makePaint({ native, size: 64 * 64 * 2 });

            const makeG = () => ({
              R,
              seed,
              kind,
              team: 0,
              paintOrder: 1,
              age: 0,
              entries: [
                floorFace, 8, 8, R * 0.1, 0.6, 0.8, sa,
                wallFace, 8, 12, R * 0.15, 0.6, 0.8, sa,
              ],
              dripDur: 3,
            });
            const gOpt = makeG();
            const gBase = makeG();

            for (const age of [0.3, 1.0, 1.5, 1.8, 2.2, 2.6]) {
              gOpt.age = age;
              gBase.age = age;
              const tn = Math.min(3, age);
              const dT = Math.min(1, age / 3);
              const cOpt = optimized.claimAncillaryCells(optPaint, gOpt, tn, dT, fullContract);
              const cBase = baseline.claimAncillaryCells(basePaint, gBase, tn, dT, fullContract);
              assertPaintBitIdentical(optPaint, basePaint, cOpt, cBase,
                `native=${native} seed=${seed} R=${R} kind=${kind} sa=${sa} age=${age}`);

              if (age === 1.8) {
                // Mid-drip overwrite by a newer opponent stamp on the same wall region.
                const enemyOpt = { ...makeG(), team: 1, paintOrder: 2, age: 1.5 };
                const enemyBase = { ...makeG(), team: 1, paintOrder: 2, age: 1.5 };
                const eo = optimized.claimAncillaryCells(optPaint, enemyOpt, 1.5, 0.5, fullContract);
                const eb = baseline.claimAncillaryCells(basePaint, enemyBase, 1.5, 0.5, fullContract);
                assertPaintBitIdentical(optPaint, basePaint, eo, eb,
                  `enemy overwrite native=${native} seed=${seed} R=${R} kind=${kind} sa=${sa}`);
              }
            }

            // Final drip completion tick (dT === 1).
            gOpt.age = 3.0;
            gBase.age = 3.0;
            const cOptEnd = optimized.claimAncillaryCells(optPaint, gOpt, 3, 1, fullContract);
            const cBaseEnd = baseline.claimAncillaryCells(basePaint, gBase, 3, 1, fullContract);
            assertPaintBitIdentical(optPaint, basePaint, cOptEnd, cBaseEnd,
              `final tick native=${native} seed=${seed} R=${R} kind=${kind} sa=${sa}`);
          }
        }
      }
    }
  }
});

test('invalidation of floorSettled (radius, seed, order, or age rewind) restores full piece processing', () => {
  const face = makeFace({ wall: true });
  const cases = [
    ['radius change', g => { g.R = 2.9; }],
    ['seed change', g => { g.seed = 0.77; }],
    ['paintOrder change', g => { g.paintOrder = 3; }],
    ['age rewind', g => { g.age = 1.45; }],
  ];

  for (const [name, mutate] of cases) {
    const optPaint = makePaint({ native: false });
    const basePaint = makePaint({ native: false });
    const makeG = () => ({
      R: 2.2,
      seed: 0.23,
      kind: 3,
      team: 0,
      paintOrder: 1,
      age: 1.5,
      entries: [face, 12, 16, 0.1, 0.6, 0.8, 0.4],
      dripDur: 3,
    });
    const gOpt = makeG();
    const gBase = makeG();

    // First settle.
    optimized.claimAncillaryCells(optPaint, gOpt, 1.5, 0.4, fullContract);
    baseline.claimAncillaryCells(basePaint, gBase, 1.5, 0.4, fullContract);

    // Mutate record so floorSettled becomes false.
    gOpt.age = 2.0;
    gBase.age = 2.0;
    mutate(gOpt);
    mutate(gBase);

    const mOpt = freshMetrics();
    optimized.setMetrics(mOpt);
    const cOpt = optimized.claimAncillaryCells(optPaint, gOpt, 2.0, 0.7, fullContract);
    optimized.setMetrics(null);
    const cBase = baseline.claimAncillaryCells(basePaint, gBase, 2.0, 0.7, fullContract);

    assertPaintBitIdentical(optPaint, basePaint, cOpt, cBase, `invalidation: ${name}`);
    for (const type of [0, 1, 2, 3]) {
      assert.ok(mOpt.piecesByType[type] > 0, `${name}: expected piece type ${type} to be re-processed`);
    }
  }
});

test('prepareAncillary preserves piece order, n2 indices, and fields identically', () => {
  const face = makeFace({ wall: true });
  const gOpt = { R: 2.5, seed: 0.41, kind: 3, dripDur: 3 };
  const gBase = { R: 2.5, seed: 0.41, kind: 3, dripDur: 3 };

  const snap = mask => ({
    sa: mask.sa,
    sdu: mask.sdu,
    sdv: mask.sdv,
    margin: mask.margin,
    seed: mask.seed,
    dT: mask.dT,
    pieces: mask.pieces.map(p => ({ ...p, bulbR: p.bulbR })),
  });

  const actual = snap(optimized.prepareAncillary(gOpt, face, 12, 16, 0.2, 0.6, 0.8, 0.5, 2.0, 0.65, fullContract));
  const expected = snap(baseline.prepareAncillary(gBase, face, 12, 16, 0.2, 0.6, 0.8, 0.5, 2.0, 0.65, fullContract));
  assert.deepEqual(actual, expected);
});
