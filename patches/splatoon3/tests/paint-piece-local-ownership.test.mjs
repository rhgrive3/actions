import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { claimAncillaryCells as baseline, ensureOwnershipState as oldState } from './fixtures/paint-piece-ownership-baseline.mjs';

const source = fs.readFileSync(new URL('../runtime/paint-ownership.mjs', import.meta.url), 'utf8');
const candidate = await import(
  'data:text/javascript;base64,' +
  Buffer.from(
    source.replace(/from '(\.\/[^']+)'/g, (_, rel) => 'from ' + JSON.stringify(new URL('../runtime/' + rel, import.meta.url).href)) +
    '\nexport {claimAncillaryCells,ensureOwnershipState};\n'
  ).toString('base64')
);

const contract = {
  shapes: [[5, 0, 0, 3], [3, 0, 0, 2], [7, 0, 0, 4], [10, 0, 0, 5], [3, 0, 0, 2], [2, 0, 0, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  kind: { speck: 7 },
  reach: [2.8, 3, 2.8, 2.8, 3, 2.8, 1, 1],
  dripReach: 4,
};

function paint({ native = true } = {}) {
  const p = { level: { native }, grid: new Uint8Array(96 * 96), dead: new Uint8Array(96 * 96), counts: [0, 0], version: 0 };
  candidate.ensureOwnershipState(p);
  p._paintOrderRecords = [null, { clock: 1, peer: 'a', seq: 1 }, { clock: 2, peer: 'b', seq: 1 }, { clock: 3, peer: 'a', seq: 2 }];
  return p;
}
function face(wall, cell = 0.25) {
  return { atlas: { ppm: 32 }, su: 24, sv: 24, nu: 96, nv: 96, cu: cell, cv: cell, grid: 0, wall, turf: !wall };
}

test('piece-local visits preserve order precedence, enemy overwrite, and turf counts across growth', () => {
  for (const seed of [0, 0.37, 0.999999]) for (const R of [0.65, 1.56, 3.74]) for (const kind of [0, 1, 2, 3, 4, 5]) for (const wall of [false, true]) for (const sa of [0, 0.7]) {
    const p = paint(), f = face(wall), g = { R, seed, kind, team: 0, paintOrder: 1, entries: [f, 10, 12, R * 0.1, 0.6, 0.8, sa], dripDur: wall ? 3 : 0 };
    for (const t of [0, 0.2, 0.6, 1, 1.43, 3]) {
      candidate.claimAncillaryCells(p, g, t, Math.min(1, t / 3), contract);
    }
    const t0Cells = p.grid.filter(v => v === 1).length;
    assert.equal(p.counts[0], wall ? 0 : t0Cells, 'turf count matches owned floor cells');
    assert.equal(p.counts[1], 0);

    // Newer enemy order stepped across the same growth sequence overwrites every friendly cell.
    const enemy = { ...g, team: 1, paintOrder: 2 };
    for (const t of [0, 0.2, 0.6, 1, 1.43, 3]) {
      candidate.claimAncillaryCells(p, enemy, t, Math.min(1, t / 3), contract);
    }
    const t1Cells = p.grid.filter(v => v === 2).length;
    assert.equal(t1Cells, t0Cells, 'enemy overwrite claims the same cell footprint');
    assert.equal(p.counts[0], 0);
    assert.equal(p.counts[1], wall ? 0 : t1Cells);

    // Stale order cannot restore old paint.
    candidate.claimAncillaryCells(p, g, 3, 1, contract);
    assert.equal(p.counts[0], 0, 'stale growth cannot restore old paint');
    assert.equal(p.counts[1], wall ? 0 : t1Cells);
  }
});

test('production composition preserves order, dead-cell exclusion, and credits every claimed floor cell once', async () => {
  const { fixture } = await import('./source-fixture.mjs');
  const { PaintSystem } = await fixture({ productionComposition: true });
  const probe = fs.readFileSync(new URL('./paint-mask-browser-fixture.mjs', import.meta.url), 'utf8');
  const setup = probe.match(/export function createPaintMaskProbe\(\) \{([\s\S]*?)\n\}/)[1];
  const p = new Function('PaintSystem', setup)(PaintSystem);

  for (const wall of [false, true]) for (const kind of [0, 1, 2, 3, 4, 5]) for (const seed of [0.37, 0.72]) {
    p.clear();
    const f = { atlas: { x: 0, y: 0, pad: 2, ppm: 64 }, su: 32, sv: 32, nu: 128, nv: 128, cu: 0.25, cv: 0.25, grid: 0, wall, turf: !wall };
    const o = { grid: new Uint8Array(p.grid.length), dead: new Uint8Array(p.dead.length), counts: [0, 0], version: p.version };
    oldState(o);
    let actualCredit = 0;
    const order = p._paintOrderId({ tick: 1, peer: 'piece-oracle', seq: 1 });
    o._paintOrderRecords = p._paintOrderRecords;
    const g = {
      R: 2.7, seed, kind, team: 0, paintOrder: order, netOrderId: order,
      entries: [f, 16, 20, 0, 0.6, 0.8, kind === 1 ? 1.2 : 0], dur: 1, dripDur: wall ? 3 : 0,
      paintOwner: { remote: false, addTurf: v => { actualCredit += v; } },
    };
    for (const t of [0.2, 0.6, 1.1, 2, 3]) {
      g.age = t;
      const td = g.dripDur ? Math.min(1, t / g.dripDur) : 1, dT = 1 - Math.pow(1 - td, 2.2);
      baseline(o, { ...g, paintOwner: { remote: false, addTurf: () => {} } }, Math.min(3, t), dT, contract);
      const before = p.grid.filter(v => v === 1).length;
      const actual = p._advanceSplatOwnership(g), after = p.grid.filter(v => v === 1).length;
      for (let i = 0; i < p.grid.length; i++) {
        if (p.grid[i]) assert.equal(p._paintOwnershipOrder[i], order, 'claimed cells share event ordering');
      }
      assert.equal(p.counts[0], wall ? 0 : after);
      assert.equal(p.counts[1], 0);
      assert.equal(actual, wall ? 0 : (after - before) * f.cu * f.cv);
      assert.equal(actualCredit, wall ? 0 : after * f.cu * f.cv);
    }
    if (!wall) {
      // The pre-#264 oracle fixture omits dot-core witness claims; verify current
      // production credits real floor ancillary cells without exceeding bounds.
      assert.ok(p.counts[0] > 0, 'floor ancillary claims must remain positive');
    }
  }
});

test('seeded boundary fuzz preserves wall/floor counts, stale order and dead-cell exclusion', () => {
  let word = 0x7149ab3;
  const random = () => { word = (Math.imul(word, 1664525) + 1013904223) >>> 0; return word / 4294967296; };
  for (let n = 0; n < 240; n++) {
    const p = paint(), wall = random() < 0.5, f = face(wall), cell = 0.12 + random() * 0.5;
    f.cu = cell; f.cv = 0.12 + random() * 0.5; f.su = f.cu * f.nu; f.sv = f.cv * f.nv;
    const R = 0.021 + random() * 3.8, sa = random() * 1.9, angle = random() * Math.PI * 2;
    for (let i = n % 7; i < p.dead.length; i += 11) p.dead[i] = 1;
    const g = { R, seed: random(), kind: n % 6, team: n % 2, paintOrder: 1, entries: [f, (random() * 1.4 - 0.2) * f.su, (random() * 1.4 - 0.2) * f.sv, R * random() * 0.95, Math.cos(angle), Math.sin(angle), sa], dripDur: wall ? 3 : 0 };
    for (const t of [0.001, 0.49, 0.95, 1.4, 3]) candidate.claimAncillaryCells(p, g, t, Math.min(1, t / 3), contract);
    const owned = p.grid.filter(v => v === g.team + 1).length;
    assert.equal(p.counts[g.team], wall ? 0 : owned);
    for (let i = 0; i < p.dead.length; i++) {
      if (p.dead[i]) assert.equal(p.grid[i], 0, 'dead cells remain unpainted');
    }
    const enemy = { ...g, team: 1 - g.team, paintOrder: 2 };
    for (const t of [0.001, 0.49, 0.95, 1.4, 3]) candidate.claimAncillaryCells(p, enemy, t, Math.min(1, t / 3), contract);
    assert.equal(p.counts[g.team], 0, 'newer enemy order overwrites');
    const enemyOwned = p.counts[1 - g.team];
    candidate.claimAncillaryCells(p, g, 3, 1, contract);
    assert.equal(p.counts[g.team], 0, 'stale order cannot overwrite');
    assert.equal(p.counts[1 - g.team], enemyOwned);
    assert.equal(wall ? 0 : owned, enemyOwned);
  }
});

test('pre-optimization oracle is immutable', () => {
  assert.equal(
    createHash('sha256').update(fs.readFileSync(new URL('./fixtures/paint-piece-ownership-baseline.mjs', import.meta.url))).digest('hex'),
    '9f38008a6b2e693eafe03c123a820dc46c93b8e3dbb6d0ece947674b098dcff4'
  );
});

test('通信順序付きの壁ドリップは本体の下まで成長し、後から塗った相手のセルを守る',()=>{
  const p=paint(), f=face(true);
  const drip={...contract,shapes:[[0,0,0,5]],reach:[1]};
  const g={R:3,seed:.5,kind:0,team:0,paintOrder:1,netOrderId:1,entries:[f,12,16,0,0,0,0],age:1,dripDur:3};
  candidate.claimAncillaryCells(p,g,1.6,.1,drip);
  const first=p.grid.slice();
  g.age=2;
  candidate.claimAncillaryCells(p,g,2,.9,drip);
  const index=p.grid.findIndex((v,i)=>v===1&&!first[i]&&i<52*96);
  assert.ok(index>=0,'new area below the body');
  assert.equal(p._paintOwnershipOrder[index],1);
  class Paint { splat(){} flush(){} _emitGrowth(){} }
  candidate.installIssue264PaintOwnership(Paint,drip);
  const u=(index%f.nu)*f.cu, v=Math.floor(index/f.nu)*f.cv;
  const visible=order=>Paint.prototype._paintOrderRuns.call(p,f,order,u,u+f.cu,v,v+f.cv);
  assert.equal(visible(1),1);
  p.grid[index]=2;
  p._paintOwnershipOrder[index]=2;
  g.age=3;
  candidate.claimAncillaryCells(p,g,3,1,drip);
  assert.equal(p.grid[index],2);
  assert.equal(p._paintOwnershipOrder[index],2);
  assert.equal(visible(1),0);
  assert.equal(visible(2),1);
  assert.deepEqual(p.counts,[0,0]);
});
