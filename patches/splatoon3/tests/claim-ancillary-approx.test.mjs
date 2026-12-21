import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const REPO = path.resolve(new URL('../../..', import.meta.url).pathname);
const relPath = 'patches/splatoon3/runtime/paint-ownership.mjs';
const curSource = fs.readFileSync(path.join(REPO, relPath), 'utf8');
const headSource = execFileSync('git', ['show', `HEAD:${relPath}`], { cwd: REPO, encoding: 'utf8' });

async function loadFromSource(code) {
  const fixed = code.replace(
    /from '(\.\/[^']+)'/g,
    (_, rel) => `from ${JSON.stringify('file://' + path.join(REPO, 'patches/splatoon3/runtime', rel))}`
  );
  return import('data:text/javascript;base64,' + Buffer.from(fixed + '\nexport { claimAncillaryCells, ensureOwnershipState };\n').toString('base64'));
}

const currentMod = await loadFromSource(curSource);
const baselineMod = await loadFromSource(headSource);

const PROD_CONTRACT = {
  kind: { speck: 7 },
  shapes: [[5, 0, 0, 3], [3, 0, 0, 2], [7, 0, 0, 4], [10, 0, 0, 5], [3, 0, 0, 2], [2, 0, 0, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  reach: [1.75, 1.75, 1.75, 1.75, 1.75, 1.75, 1.25, 1.35],
  dripReach: 3.9,
};

const CELLS = 48 * 48;
const NUM_FACES = 24;

function makeFaces() {
  return Array.from({ length: NUM_FACES }, (_, i) => ({
    atlas: { ppm: i % 3 ? 4.096 : 3.2768 },
    su: 12, sv: 12, nu: 48, nv: 48, cu: 0.25, cv: 0.25,
    grid: i * CELLS,
    wall: i % 4 !== 0,
    turf: i % 4 === 0,
  }));
}

function makeEntries(fsList, R, seed) {
  const out = [];
  fsList.forEach((f, i) => out.push(f, 3 + (i % 5) * 0.7 + seed, 6 + (i % 3) * 0.9, (i % 4) * R * 0.07, i % 2 ? 0.6 : 0, i % 2 ? 0.8 : 0, i % 2 ? 0.35 : 0));
  return out;
}

function stampBody(paint, fsList, R, seed, team, order) {
  const entries = makeEntries(fsList, R, seed);
  for (let n = 0; n < entries.length; n += 7) {
    const f = entries[n], lu = entries[n + 1], lv = entries[n + 2], dn = entries[n + 3];
    const r2 = R * R - dn * dn;
    if (r2 <= 0) continue;
    const r = Math.sqrt(r2);
    const i0 = Math.max(0, Math.floor((lu - r) / f.cu)), i1 = Math.min(f.nu - 1, Math.floor((lu + r) / f.cu));
    const j0 = Math.max(0, Math.floor((lv - r) / f.cv)), j1 = Math.min(f.nv - 1, Math.floor((lv + r) / f.cv));
    for (let j = j0; j <= j1; j++) {
      const y = (j + 0.5) * f.cv - lv;
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * f.cu - lu;
        if (x * x + y * y <= r * r) {
          const idx = f.grid + j * f.nu + i;
          if (!paint.dead[idx]) {
            const prev = paint.grid[idx];
            if (prev !== team + 1) {
              if (f.turf) {
                if (prev) paint.counts[prev - 1]--;
                paint.counts[team]++;
              }
              paint.grid[idx] = team + 1;
              paint._paintOwnershipOrder[idx] = order;
            }
          }
        }
      }
    }
  }
}

function runScenario(mod, contract) {
  const fsList = makeFaces();
  const paint = {
    level: { native: true },
    grid: new Uint8Array(CELLS * NUM_FACES),
    dead: new Uint8Array(CELLS * NUM_FACES),
    counts: [0, 0],
    version: 0,
  };
  mod.ensureOwnershipState(paint);
  for (let i = 0; i < paint.dead.length; i += 11) paint.dead[i] = 1;
  paint._paintOrderRecords.push(1, 2, 3, 4, 5);
  const splats = [
    [2.5, 0.31, 3, 0, 2],
    [3.74, 0.77, 3, 0, 3],
    [5.0, 0.05, 3, 1, 4],
    [1.2, 0.50, 0, 0, 5],
  ];
  for (const [R, seed, , team, order] of splats) stampBody(paint, fsList, R, seed, team, order);
  let cacheEntries = 0;
  for (const [R, seed, kind, team, order] of splats) {
    const g = { R, seed, kind, team, paintOrder: order, entries: makeEntries(fsList, R, seed), dripDur: 3.3, dur: 0.27, age: 0 };
    for (let tick = 0; tick < 120; tick++) {
      g.age = tick / 60;
      const tn = Math.min(3, g.age / g.dur);
      const dT = 1 - Math.pow(1 - Math.min(1, g.age / g.dripDur), 2.2);
      mod.claimAncillaryCells(paint, g, tn, dT, contract);
    }
    cacheEntries += (g._s3AncillaryCells || []).flat().filter(c => c?.cells).length;
  }
  return { paint, fsList, cacheEntries };
}

test('total turf area error stays under 1.0% and floor cell agreement exceeds 99% vs HEAD baseline', () => {
  const base = runScenario(baselineMod, PROD_CONTRACT);
  const cur = runScenario(currentMod, PROD_CONTRACT);

  const baseTurf = base.paint.counts[0] + base.paint.counts[1];
  const curTurf = cur.paint.counts[0] + cur.paint.counts[1];
  const relErr = Math.abs(curTurf - baseTurf) / Math.max(baseTurf, 1);
  assert.ok(relErr < 0.01, `total turf error ${(relErr * 100).toFixed(3)}% must be < 1.0%`);

  let floorAgree = 0, floorTotal = 0;
  for (const f of base.fsList) {
    if (!f.turf) continue;
    for (let k = 0; k < CELLS; k++) {
      floorTotal++;
      if (base.paint.grid[f.grid + k] === cur.paint.grid[f.grid + k]) floorAgree++;
    }
  }
  assert.ok(floorAgree / floorTotal > 0.99, `floor agreement ${((floorAgree / floorTotal) * 100).toFixed(2)}% must exceed 99%`);
  assert.equal(cur.cacheEntries, 0, 'cellCacheSlot 34-element cache must be completely eliminated');
});

test('wall drips (type === 3) are skipped on CPU and sub-cell spatter dots are pruned', () => {
  const face = { atlas: { ppm: 4.096 }, su: 12, sv: 12, nu: 48, nv: 48, cu: 0.25, cv: 0.25, grid: 0, wall: true, turf: false };
  const paint = { level: { native: true }, grid: new Uint8Array(CELLS), dead: new Uint8Array(CELLS), counts: [0, 0], version: 0 };
  currentMod.ensureOwnershipState(paint);
  paint._paintOrderRecords.push(1, 2);
  // Contract with ONLY drips (type 3)
  const dripOnly = { kind: { speck: 7 }, shapes: [[0, 0, 0, 5], [0, 0, 0, 5], [0, 0, 0, 5], [0, 0, 0, 5]], reach: [1, 1, 1, 1], dripReach: 3.9 };
  const g = { R: 3.74, seed: 0.5, kind: 3, team: 0, paintOrder: 2, entries: [face, 6, 6, 0, 0, 0, 0], dripDur: 3.3, dur: 0.27, age: 2.0 };
  assert.equal(currentMod.claimAncillaryCells(paint, g, 3, 1, dripOnly), 0);
  assert.equal(paint.grid.some(v => v !== 0), false, 'drip-only CPU ownership claims no cells');
  assert.equal(g._s3AncillaryCells, undefined, 'no _s3AncillaryCells allocated');
});

test('enemy overwrite respects paintOrder precedence after simplification', () => {
  const face = { atlas: { ppm: 4.096 }, su: 12, sv: 12, nu: 48, nv: 48, cu: 0.25, cv: 0.25, grid: 0, wall: false, turf: true };
  const paint = { level: { native: true }, grid: new Uint8Array(CELLS), dead: new Uint8Array(CELLS), counts: [0, 0], version: 0 };
  currentMod.ensureOwnershipState(paint);
  paint._paintOrderRecords.push(1, 2, 3);
  const g1 = { R: 3.0, seed: 0.2, kind: 3, team: 0, paintOrder: 2, entries: [face, 6, 6, 0, 0, 0, 0], dripDur: 0, dur: 0.27, age: 1.0 };
  const g2 = { R: 3.0, seed: 0.2, kind: 3, team: 1, paintOrder: 3, entries: [face, 6, 6, 0, 0, 0, 0], dripDur: 0, dur: 0.27, age: 1.0 };
  const gStale = { R: 3.0, seed: 0.2, kind: 3, team: 0, paintOrder: 1, entries: [face, 6, 6, 0, 0, 0, 0], dripDur: 0, dur: 0.27, age: 1.0 };
  currentMod.claimAncillaryCells(paint, g1, 3, 1, PROD_CONTRACT);
  const t0AfterFirst = paint.counts[0];
  assert.ok(t0AfterFirst > 0, 'team 0 claims ancillary floor cells');
  currentMod.claimAncillaryCells(paint, g2, 3, 1, PROD_CONTRACT);
  assert.equal(paint.counts[0], 0, 'newer team 1 order overwrites team 0');
  assert.equal(paint.counts[1], t0AfterFirst, 'team 1 owns the same cells');
  currentMod.claimAncillaryCells(paint, gStale, 3, 1, PROD_CONTRACT);
  assert.equal(paint.counts[0], 0, 'stale order cannot overwrite newer ink');
});
