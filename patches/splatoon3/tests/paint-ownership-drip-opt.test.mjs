import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { nativeStoreSettledAncillary } from '../../native-stages/runtime/native-paint.mjs';

const source = fs.readFileSync(new URL('../runtime/paint-ownership.mjs', import.meta.url), 'utf8');
const SKIP_LINE = '      if (floorSettled && piece.type !== 3) continue;\n';
const DRIP_CONTRACT_LINE = '  const activeContract = floorSettled ? dripOnlyContract(contract) : contract;\n';
assert.ok(source.includes(SKIP_LINE), 'floorSettled non-drip skip must be installed in claimAncillaryCells');
assert.ok(source.includes(DRIP_CONTRACT_LINE), 'floorSettled dripOnlyContract shortcut must be installed in claimAncillaryCells');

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
const baseline = await loadInstrumented(
  source
    .replace(SKIP_LINE, '')
    .replace(DRIP_CONTRACT_LINE, '  const activeContract = contract;\n')
);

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

  const snapPiece = p => (
    p.type === 0 ? { type: p.type, ax: p.ax, ay: p.ay, bx: p.bx, by: p.by, ra: p.ra, rb: p.rb, minX: p.minX, maxX: p.maxX, minY: p.minY, maxY: p.maxY } :
    p.type === 1 ? { type: p.type, x: p.x, y: p.y, radius: p.radius, minX: p.minX, maxX: p.maxX, minY: p.minY, maxY: p.maxY } :
    p.type === 2 ? { type: p.type, x: p.x, y: p.y, ux: p.ux, uy: p.uy, el: p.el, radius: p.radius, minX: p.minX, maxX: p.maxX, minY: p.minY, maxY: p.maxY } :
    { type: p.type, x0: p.x0, yTop: p.yTop, len: p.len, w: p.w, h2: p.h2, k: p.k, r: p.r, bulbR: p.bulbR, minX: p.minX, maxX: p.maxX, minY: p.minY, maxY: p.maxY }
  );
  const snap = mask => ({
    sa: mask.sa,
    sdu: mask.sdu,
    sdv: mask.sdv,
    margin: mask.margin,
    seed: mask.seed,
    dT: mask.dT,
    pieces: mask.pieces.map(snapPiece),
  });

  const actual = snap(optimized.prepareAncillary(gOpt, face, 12, 16, 0.2, 0.6, 0.8, 0.5, 2.0, 0.65, fullContract));
  const expected = snap(baseline.prepareAncillary(gBase, face, 12, 16, 0.2, 0.6, 0.8, 0.5, 2.0, 0.65, fullContract));
  assert.deepEqual(actual, expected);
});

test('zero-drip early-out latches _ancillaryAllDone and invalidates on dripDur, seed, kind, team, or isNative change', () => {
  const floorFace = makeFace({ wall: false, nu: 64, nv: 64, grid: 0 });
  const grazingWall = makeFace({ wall: true, nu: 64, nv: 64, grid: 64 * 64 });
  const makeG = () => ({
    R: 2.0,
    seed: 0.31,
    kind: 3,
    team: 0,
    paintOrder: 1,
    age: 1.5,
    // dn=1.92 with R=2.0 => r=Math.sqrt(4 - 3.6864)=0.56 => r/R=0.28 <= 0.3 (cannot emit drips).
    entries: [
      floorFace, 8, 8, 0.1, 0.6, 0.8, 0.3,
      grazingWall, 8, 8, 1.92, 0.6, 0.8, 0.3,
    ],
    dripDur: 3,
  });

  // 1) Verify zero-drip early-out latches _ancillaryAllDone even while dT < 1 and dripDur > 0.
  const optPaint = makePaint({ native: false, size: 64 * 64 * 2 });
  const basePaint = makePaint({ native: false, size: 64 * 64 * 2 });
  const gOpt = makeG();
  const gBase = makeG();

  const c1Opt = optimized.claimAncillaryCells(optPaint, gOpt, 1.5, 0.4, fullContract);
  const c1Base = baseline.claimAncillaryCells(basePaint, gBase, 1.5, 0.4, fullContract);
  assertPaintBitIdentical(optPaint, basePaint, c1Opt, c1Base, 'zero-drip initial settle');
  assert.equal(gOpt._ancillaryDripOffsets, null, 'no wall-drip candidates should yield null _ancillaryDripOffsets');
  assert.equal(gOpt._ancillaryAllDone, 1, 'zero-drip growth should latch _ancillaryAllDone immediately');

  gOpt.age = 2.0;
  gBase.age = 2.0;
  const mSkip = freshMetrics();
  optimized.setMetrics(mSkip);
  const c2Opt = optimized.claimAncillaryCells(optPaint, gOpt, 2.0, 0.7, fullContract);
  optimized.setMetrics(null);
  const c2Base = baseline.claimAncillaryCells(basePaint, gBase, 2.0, 0.7, fullContract);
  assertPaintBitIdentical(optPaint, basePaint, c2Opt, c2Base, 'zero-drip subsequent tick');
  assert.equal(mSkip.cellVisits, 0, 'zero-drip early-out must visit 0 cells');
  assert.deepEqual(mSkip.piecesByType, [0, 0, 0, 0], 'zero-drip early-out must process 0 pieces');

  // 2) Verify invalidation when dripDur, seed, kind, team, or isNative changes.
  const mutations = [
    ['dripDur change', (p, g) => { g.dripDur = 4.5; }],
    ['seed change', (p, g) => { g.seed = 0.88; }],
    ['kind change', (p, g) => { g.kind = 2; }],
    ['team change', (p, g) => { g.team = 1; }],
    ['isNative change', (p) => { p.level.native = true; }],
  ];
  for (const [label, mutate] of mutations) {
    const pO = makePaint({ native: false, size: 64 * 64 * 2 });
    const pB = makePaint({ native: false, size: 64 * 64 * 2 });
    const gO = makeG();
    const gB = makeG();
    optimized.claimAncillaryCells(pO, gO, 1.5, 0.4, fullContract);
    baseline.claimAncillaryCells(pB, gB, 1.5, 0.4, fullContract);
    assert.equal(gO._ancillaryAllDone, 1, `${label}: pre-condition _ancillaryAllDone latched`);

    gO.age = 2.0;
    gB.age = 2.0;
    mutate(pO, gO);
    mutate(pB, gB);
    const mMut = freshMetrics();
    optimized.setMetrics(mMut);
    const cO = optimized.claimAncillaryCells(pO, gO, 2.0, 0.7, fullContract);
    optimized.setMetrics(null);
    const cB = baseline.claimAncillaryCells(pB, gB, 2.0, 0.7, fullContract);
    assertPaintBitIdentical(pO, pB, cO, cB, `zero-drip invalidation: ${label}`);
    assert.ok(mMut.piecesByType[0] > 0, `${label}: invalidation must restore full piece processing`);
  }
});

test('wall-drip offset list filters mixed floor and wall faces with bit-exact parity', () => {
  const N = 48;
  const stride = N * N;
  const faces = [
    makeFace({ wall: false, nu: N, nv: N, grid: 0 * stride }),
    makeFace({ wall: true, nu: N, nv: N, grid: 1 * stride }),   // grazing (r/R <= 0.3)
    makeFace({ wall: true, nu: N, nv: N, grid: 2 * stride }),   // active drip candidate (offset 14)
    makeFace({ wall: false, nu: N, nv: N, grid: 3 * stride }),
    makeFace({ wall: true, nu: N, nv: N, grid: 4 * stride }),   // active drip candidate (offset 28)
    makeFace({ wall: true, nu: N, nv: N, grid: 5 * stride }),   // grazing (r/R <= 0.3)
  ];
  const makeG = () => ({
    R: 2.0,
    seed: 0.47,
    kind: 3,
    team: 0,
    paintOrder: 1,
    age: 0,
    entries: [
      faces[0], 6, 6, 0.1, 0.6, 0.8, 0.3,
      faces[1], 6, 6, 1.92, 0.6, 0.8, 0.3,
      faces[2], 6, 9, 0.15, 0.6, 0.8, 0.3,
      faces[3], 6, 6, 0.2, 0.6, 0.8, 0.3,
      faces[4], 6, 9, 0.25, 0.6, 0.8, 0.3,
      faces[5], 6, 6, 1.95, 0.6, 0.8, 0.3,
    ],
    dripDur: 3,
  });

  const optPaint = makePaint({ native: false, size: faces.length * stride });
  const basePaint = makePaint({ native: false, size: faces.length * stride });
  const gOpt = makeG();
  const gBase = makeG();

  // Initial settled pass populates _ancillaryDripOffsets with only the 2 active wall entries (indices 2 and 4 => offsets 14 and 28).
  gOpt.age = 1.5;
  gBase.age = 1.5;
  const c0Opt = optimized.claimAncillaryCells(optPaint, gOpt, 1.5, 0.4, fullContract);
  const c0Base = baseline.claimAncillaryCells(basePaint, gBase, 1.5, 0.4, fullContract);
  assertPaintBitIdentical(optPaint, basePaint, c0Opt, c0Base, 'mixed faces initial settle');
  assert.deepEqual(gOpt._ancillaryDripOffsets, [14, 28], 'only active wall-drip offsets should be retained');

  for (const [age, dT] of [[1.9, 0.6], [2.4, 0.85], [3.0, 1.0]]) {
    gOpt.age = age;
    gBase.age = age;
    const mOpt = freshMetrics();
    optimized.setMetrics(mOpt);
    const cOpt = optimized.claimAncillaryCells(optPaint, gOpt, age, dT, fullContract);
    optimized.setMetrics(null);
    const cBase = baseline.claimAncillaryCells(basePaint, gBase, age, dT, fullContract);
    assertPaintBitIdentical(optPaint, basePaint, cOpt, cBase, `mixed faces drip age=${age}`);
    assert.equal(mOpt.piecesByType[0], 0);
    assert.equal(mOpt.piecesByType[1], 0);
    assert.equal(mOpt.piecesByType[2], 0);
    assert.ok(mOpt.piecesByType[3] > 0);
  }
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

  // Extensible contract memoizes dripContract and invalidates when shapes reference changes.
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
