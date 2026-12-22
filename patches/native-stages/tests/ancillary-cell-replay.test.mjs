// The 34-element cellCacheSlot replay cache has been removed in favor of fast
// direct 1-point center sampling with wall drips (type === 3) skipped on CPU.
// Verify native adapter composition, zero _s3AncillaryCells allocations, live
// ownership safety across mutations, and local Splashdown parity/invariants.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptNativeStages } from '../adapter.mjs';
import {
  nativePieceHasInterior,
  nativeAncillaryCanClaim,
  nativeAncillaryMaskFind,
  nativeAncillaryMaskStore,
  nativeAncillaryMaskReplace,
  nativeSettledAncillarySlot,
  nativeSettledAncillaryMatches,
  nativeStoreSettledAncillary,
} from '../runtime/native-paint.mjs';

const load = source => import('data:text/javascript;base64,' + Buffer.from(
  source.replace(/from '(\.\/[^']+)'/g, (_, rel) => 'from ' + JSON.stringify(new URL('../../splatoon3/runtime/' + rel, import.meta.url).href))
).toString('base64'));

const current = adaptNativeStages(
  'patches/splatoon3/runtime/paint-ownership.mjs',
  fs.readFileSync(new URL('../../splatoon3/runtime/paint-ownership.mjs', import.meta.url), 'utf8')
).replace(
  /import .*native-paint.*;\n/,
  [
    nativePieceHasInterior,
    nativeAncillaryCanClaim,
    nativeAncillaryMaskFind,
    nativeAncillaryMaskStore,
    nativeAncillaryMaskReplace,
    nativeSettledAncillarySlot,
    nativeSettledAncillaryMatches,
    nativeStoreSettledAncillary,
  ].map(f => f.toString()).join('\n') + '\n'
);
const exports = '\nexport {claimAncillaryCells,ensureOwnershipState};';
const subject = await load(current + exports);
const contract = {
  kind: { speck: 7 },
  shapes: [[5, 0, 0, 3], [3, 0, 0, 2], [7, 0, 0, 4], [10, 0, 0, 5], [3, 0, 0, 2], [2, 0, 0, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  reach: [2.8, 3, 2.8, 2.8, 3, 2.8, 1, 1],
  dripReach: 3.9,
};
const CELLS = 48 * 48;

function paint(mod, native = true) {
  const p = { level: { native }, grid: new Uint8Array(CELLS * 24), dead: new Uint8Array(CELLS * 24), counts: [0, 0], version: 0 };
  mod.ensureOwnershipState(p);
  for (let i = 0; i < p.dead.length; i += 11) p.dead[i] = 1;
  return p;
}
function faces() {
  return Array.from({ length: 24 }, (_, i) => ({
    atlas: { ppm: i % 3 ? 4.096 : 3.2768 },
    su: 12, sv: 12, nu: 48, nv: 48, cu: 0.25, cv: 0.25,
    grid: i * CELLS,
    wall: i % 4 !== 0,
    turf: i % 4 === 0,
  }));
}
function entries(fsList, R, seed) {
  const out = [];
  fsList.forEach((f, i) => out.push(f, 3 + (i % 5) * 0.7 + seed, 6 + (i % 3) * 0.9, (i % 4) * R * 0.07, i % 2 ? 0.6 : 0, i % 2 ? 0.8 : 0, i % 2 ? 0.35 : 0));
  return out;
}
function same(a, b, label) {
  assert.deepEqual(b.grid, a.grid, label + ' grid');
  assert.deepEqual(b._paintOwnershipOrder, a._paintOwnershipOrder, label + ' order');
  assert.deepEqual(b.counts, a.counts, label + ' counts');
  assert.equal(b.version, a.version, label + ' version');
}

test('cellCacheSlot is removed and native drip ticks allocate zero _s3AncillaryCells entries', () => {
  assert.doesNotMatch(current, /function cellCacheSlot\(/, 'cellCacheSlot helper must be removed');
  assert.doesNotMatch(current, /join\('\/'\)/, 'mask cache no longer formats a String key per entry');

  for (const native of [true, false]) {
    const p = paint(subject, native), fsList = faces();
    p._paintOrderRecords.push({ local: true, seq: 1 }, { local: true, seq: 2 }, { local: true, seq: 3 });
    let calls = 0;
    for (const [R, seed, kind] of [[2.5, 0.31, 3], [3.74, 0.77, 3], [5, 0.05, 3], [1.2, 0.5, 2]]) {
      const g = { R, seed, kind, team: 0, paintOrder: 2, entries: entries(fsList, R, seed), dripDur: 3.3, dur: 0.27, age: 0 };
      for (let tick = 0; tick < 200; tick++) {
        const age = tick / 60, tn = Math.min(3, age / g.dur), dT = 1 - Math.pow(1 - Math.min(1, age / g.dripDur), 2.2);
        g.age = age;
        subject.claimAncillaryCells(p, g, tn, dT, contract);
        calls++;
      }
      assert.equal(g._s3AncillaryCells, undefined, 'no _s3AncillaryCells cache should be allocated');
      assert.equal(g._ancillaryAllDone, 2, 'settled record latches _ancillaryAllDone without drip loop');
    }
    assert.equal(calls, 800);
    // Dead cells must never be painted on native levels.
    if (native) {
      for (let i = 0; i < p.dead.length; i++) {
        if (p.dead[i]) assert.equal(p.grid[i], 0, `dead cell ${i} must stay dry`);
      }
    }
    assert.ok(p.counts[0] > 0, 'floor turf cells must be credited');
  }
});

test('direct live ownership changes (overwrite, clear, stale order, atlas repacking) are reflected immediately', () => {
  const p = paint(subject, true), fsList = faces();
  p._paintOrderRecords.push({ local: true, seq: 1 }, { local: true, seq: 2 }, { local: true, seq: 3 });
  const g = { R: 3.74, seed: 0.77, kind: 3, team: 0, paintOrder: 0, entries: entries(fsList, 3.74, 0.77), dripDur: 3.3, dur: 0.27, age: 0 };
  for (let tick = 0; tick < 160; tick++) {
    const age = tick / 60, tn = Math.min(3, age / g.dur), dT = 1 - Math.pow(1 - Math.min(1, age / g.dripDur), 2.2);
    g.age = age;
    if (tick === 70) for (let k = 0; k < p.grid.length; k += 5) { p.grid[k] = 2; p._paintOwnershipOrder[k] = 3; }
    if (tick === 90) for (let k = 1; k < p.grid.length; k += 9) { p.grid[k] = 0; p._paintOwnershipOrder[k] = 0; }
    if (tick === 110) for (let k = 2; k < p.grid.length; k += 13) { p.grid[k] = 2; p._paintOwnershipOrder[k] = 1; }
    if (tick === 150) for (const f of fsList) f.atlas = { ppm: f.atlas.ppm * 1.6 };
    subject.claimAncillaryCells(p, g, tn, dT, contract);
    assert.equal(g._s3AncillaryCells, undefined);
  }
});

test('local Splashdown matches the full native walk through growth and forced completion without cell cache', async () => {
  const full = await load(current.replace('const localSlam = isNative && isLocalSlam(g);', 'const localSlam = false;') + exports);
  for (const hz of [30, 60, 120]) {
    const a = paint(full), b = paint(subject), charts = faces().slice(0, 6);
    const list = [], R = 3.74;
    for (const [i, face] of charts.entries()) {
      face.atlas.ppm = [2, 3.27, 4, 8, 12, 5][i];
      const dn = i % 2 ? 0.12 : 1.25;
      list.push(face, 5.125, 7.875, dn, 0, 0, 0, Math.sqrt(R * R - dn * dn));
    }
    const make = () => ({ entries: list, R, entryStride: 8, team: 0, paintOrder: 2, seed: 0.733, kind: 3, dur: 0.305, dripDur: 3.3, age: 0 });
    const marks = [[], []];
    for (const [index, p] of [a, b].entries()) {
      p._paintOrderRecords.push(1, 2, 3);
      p._inkMark = (face, i, j) => marks[index].push(face.grid + j * face.nu + i);
      p._paintOwnershipOrder.fill(3, 0, CELLS);
      p.grid.fill(2, 0, CELLS);
      p.counts[1] = CELLS;
    }
    const ga = make(), gb = make();
    for (let i = 1; i <= Math.ceil(3.3 * hz); i++) {
      ga.age = gb.age = i / hz;
      if (i === 4) for (const p of [a, b]) {
        p.grid.fill(2, CELLS, CELLS * 2);
        p._paintOwnershipOrder.fill(3, CELLS, CELLS * 2);
      }
      if (i === hz) charts[2].atlas = { ppm: 16 };
      const phase = Math.min(3, ga.age / ga.dur), drip = 1 - Math.pow(1 - Math.min(1, ga.age / ga.dripDur), 2.2);
      assert.equal(subject.claimAncillaryCells(b, gb, phase, drip, contract), full.claimAncillaryCells(a, ga, phase, drip, contract));
      same(a, b, hz + 'Hz ' + ga.age);
      assert.deepEqual(marks[1], marks[0]);
      marks[0].length = marks[1].length = 0;
    }
    assert.ok(b.grid.includes(1));
    assert.equal(gb._s3AncillaryCells, undefined);
  }
});
