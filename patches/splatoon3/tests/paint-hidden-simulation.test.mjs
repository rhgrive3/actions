import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './source-fixture.mjs';
import { makePaintWorld } from './paint-authority-fixture.mjs';

async function scenario({ hidden, rate, wall = false, network = false }) {
  const f = await fixture({ productionComposition: true, fullRuntime: true, realProjectiles: true });
  f.context.document = { hidden };
  const { level, V } = makePaintWorld(f, { wall });
  let draws = 0;
  const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, getRenderTarget: () => null,
    getClearColor: c => c, getClearAlpha: () => 0, setRenderTarget() {}, setClearColor() {}, clear() {},
    render() { draws++; } };
  const paint = new f.PaintSystem(renderer, level, { atlasSize: 4096, maxDensity: 30, cell: .25 });
  f.G.paint = paint;
  const owners = [f.make('shooter'), f.make('shooter')]; owners[1].team = 1;
  const point = wall ? V(0, 10, 8) : V(0, 0, 5);
  function splat(team, seq, x = 0) {
    const opts = { seed: team ? .72 : .37, claimOwner: owners[team] };
    if (network) opts.__netOrder = { clock: seq, peer: 'owner-' + team, seq, epoch: 'match' };
    const p = point.clone(); p.x += x;
    owners[team].addTurf(paint.splat(p, 2.7, team, opts));
  }
  splat(0, 1);
  const initial = paint.grid.slice();
  for (let frame = 0; frame < rate * 5; frame++) {
    if (frame === rate / 2) splat(1, 2, 1);
    if (frame === rate) splat(0, 3, -1);
    paint.advanceSimulation(1 / rate);
    paint.flush(1 / rate);
  }
  const receipt = { grid: Array.from(paint.grid), counts: Array.from(paint.counts),
    credit: owners.map(a => [a.stats.turf, a.special]), clock: paint.clock,
    orders: Array.from(paint._paintOwnershipOrder), records: JSON.parse(JSON.stringify(paint._paintOrderRecords)),
    coverage: Array.from(paint.coverage()), growing: paint.growing.length };
  assert.ok(receipt.grid.some((v, i) => v !== initial[i]));
  assert.equal(receipt.growing, 0);
  if (wall) assert.deepEqual(receipt.credit, [[0, 0], [0, 0]], 'walls never charge special/turf');
  if (hidden) {
    assert.equal(draws, 0, 'real PaintSystem draw path must submit no hidden GPU work');
    assert.ok(paint._hiddenPaintGrowth.size <= 3, 'only one snapshot per stamp, not one per simulation frame');
    assert.ok([...paint._hiddenPaintGrowth.values()].every(row => row.g.entries.length && row.g.paintOwner === null),
      'snapshot owns pooled entries but does not retain Actor references');
    f.context.document.hidden = false;
    paint.flush(1 / rate);
    assert.ok(draws > 0, 'restoration presents the final masks even without another simulation tick');
    assert.equal(paint._hiddenPaintGrowth, null);
    assert.deepEqual(Array.from(paint.grid), receipt.grid, 'presentation restoration cannot mutate ownership');
    assert.deepEqual(owners.map(a => [a.stats.turf, a.special]), receipt.credit, 'restoration cannot double-credit');
  }
  paint.dispose();
  return receipt;
}
for (const wall of [false, true]) for (const network of [false, true]) {
  test(`hidden paint preserves visible simulation on ${wall ? 'wall' : 'floor'}, ${network ? 'network' : 'local'} at 30/60/120 Hz`, async () => {
    const expected = await scenario({ hidden: false, rate: 60, wall, network });
    for (const rate of [30, 60, 120]) assert.deepEqual(await scenario({ hidden: true, rate, wall, network }), expected);
  });
}

test('hidden paint does not invent elapsed time and clear discards retained presentation', async () => {
  const f = await fixture({ productionComposition: true, fullRuntime: true, realProjectiles: true });
  f.context.document = { hidden: true };
  const { paint, V } = makePaintWorld(f), owner = f.make('shooter');
  paint.useFixedPaintClock(); paint.splat(V(0, 0, 5), 2.7, 0, { seed: .37, claimOwner: owner });
  const before = { clock: paint.clock, age: paint.growing[0].age, grid: Array.from(paint.grid) };
  for (let i = 0; i < 300; i++) paint.flush(1 / 30);
  assert.deepEqual({ clock: paint.clock, age: paint.growing[0].age, grid: Array.from(paint.grid) }, before,
    'offline pause which does not call advanceSimulation stays paused');
  paint._clearPaintOwnership();
  assert.equal(paint._hiddenPaintGrowth, null, 'stage reset cannot replay stale retained masks');
});

test('long hidden overwrite stream retains bounded current owners and survives pooled reuse', async () => {
  const f = await fixture({ productionComposition: true, fullRuntime: true, realProjectiles: true });
  f.context.document = { hidden: true };
  const { paint, V } = makePaintWorld(f), point = V(0, 0, 5);
  for (let i = 0; i < 600; i++) {
    paint.splat(point, .62, i % 2, { seed: .37, instant: true, __netOrder: { clock: i + 1, seq: i + 1, peer: 'hidden-owner', epoch: 'long-test' } });
    if (i % 5 === 0) paint.advanceSimulation(1 / 60);
  }
  assert.ok(paint._splatPoolStats.growthRecordsReused > 590);
  assert.ok(paint._hiddenPaintGrowth.size <= 128, 'fully overwritten stamps cannot accumulate for every emission');
  const latest = [...paint._hiddenPaintGrowth.values()].at(-1);
  assert.equal(latest.g.team, 1); assert.ok(latest.g.entries.length > 0);
  const expected = Array.from(paint.grid);
  f.context.document.hidden = false; paint.flush(0);
  assert.deepEqual(Array.from(paint.grid), expected);
  assert.equal(paint._hiddenPaintGrowth, null);
});


test('hidden local sub-cell ink survives pruning of unrelated network stamps', async () => {
  const f = await fixture({ productionComposition: true, fullRuntime: true, realProjectiles: true });
  f.context.document = { hidden: true };
  const { paint, V } = makePaintWorld(f);
  paint.splat(V(0, 0, 5), .019, 0, { seed: .37, instant: true });
  const tiny = [...paint._hiddenPaintGrowth.values()][0];
  assert.equal(paint.counts[0], 0, 'fixture is genuinely smaller than the nearest cell samples');
  for (let i = 0; i < 150; i++) paint.splat(V(8, 0, 5), .62, i % 2,
    { seed: .37, instant: true, __netOrder: { clock: i + 1, seq: i + 1, peer: 'remote', epoch: 'tiny-test' } });
  assert.ok([...paint._hiddenPaintGrowth.values()].includes(tiny), 'unclipped local visual mask must not be discarded');
});

test('network growth initially owning no cell is reinserted after pruning when late ink gains a cell',async()=>{
 async function run(hidden){
  const f=await fixture({productionComposition:true,fullRuntime:true,realProjectiles:true});f.context.document={hidden};
  const {paint,V}=makePaintWorld(f,{cell:2});
  paint.splat(V(0,0,5),.7,0,{seed:.37,__netOrder:{clock:1,seq:1,peer:'late',epoch:'test'}});
  assert.equal(paint.counts[0],0,'coarse cell fixture starts without an owner');
  const id=paint.growing[0].paintOrder;
  for(let i=0;i<150;i++)paint.splat(V(20,0,20),.62,i%2,{seed:.37,instant:true,__netOrder:{clock:i+2,seq:i+2,peer:'other',epoch:'test'}});
  if(hidden)assert.equal(paint._hiddenPaintGrowth.has(id),false,'unowned network mask was pruned');
  for(let i=0;i<180;i++)paint.advanceSimulation(1/60);
  assert.ok(paint.counts[0]>0,'native delayed satellite actually claims its first cell');
  if(hidden){assert.ok(paint._hiddenPaintGrowth.has(id),'late emission reinserts the retained presentation');f.context.document.hidden=false;paint.flush(0);}
  return{grid:Array.from(paint.grid),orders:Array.from(paint._paintOwnershipOrder)};
 }
 assert.deepEqual(await run(true),await run(false));
});

test('foreground Worker reply never overtakes hidden atlas quads, even across draw capacity', async () => {
  const f = await fixture({ productionComposition: true, compositionOptions: {},
    extraExports: "export { replayPaint } from './patches/splatoon3/runtime/match-bridge.mjs';" });
  const document = f.context.document = { hidden: false };
  const { level } = makePaintWorld(f);
  level.faces[0].id = 0;
  const callerTarget = { label: 'outside atlas' };
  let current = callerTarget, cubeFace = 4, mipLevel = 2;
  let submitted = [], teams = [], paint;
  const renderer = {
    autoClear: true,
    capabilities: { getMaxAnisotropy: () => 1 },
    getRenderTarget: () => current, getActiveCubeFace: () => cubeFace, getActiveMipmapLevel: () => mipLevel,
    setRenderTarget(target, face = 0, level = 0) { current = target; cubeFace = face; mipLevel = level; },
    getClearColor: c => c, getClearAlpha: () => 0, setClearColor() {}, clear() {},
    render() {
      if (!paint?.quads) return; // Ignore atlas initialization/mipmap passes.
      assert.equal(document.hidden, false);
      assert.equal(current, paint.rt);
      for (let i = 0; i < paint.quads; i++) {
        // Each marked seed is exactly representable in the buffer; the seed
        // serves as a command identifier, not a GPU/visual precision test.
        submitted.push(paint.aSplat[16 * i + 2]);
        teams.push(paint.aSplat[16 * i + 1]);
      }
    },
  };
  function packet(count, start, team) {
    const q = new Float64Array(count * 18 + 2);
    for (let i = 0; i < count; i++) {
      q.set([0, 1, 2, 1, 2, 1.5, 1.5, 0, .6, team, start + i, 0, 0, 0, 0, 3, 1, 0], i * 18);
    }
    q.set([-1, 0], count * 18);
    return q;
  }

  for (const count of [1, 31, 6001, 12001]) {
    submitted = []; teams = []; paint = null;
    paint = f.G.paint = new f.PaintSystem(renderer, level, { atlasSize: 1024, maxDensity: 8, cell: 1 });
    try {
      paint.useFixedPaintClock();
      renderer.setRenderTarget(callerTarget, 4, 2);
      document.hidden = true;
      const first = Math.ceil(count / 2);
      f.replayPaint(paint, packet(first, 1, 0));
      if (count > first) f.replayPaint(paint, packet(count - first, first + 1, 0));
      assert.equal(submitted.length, 0);
      // Empty replies are common during pause/map transitions; they must not
      // force a draw or drain the queue ahead of the normal frame.
      document.hidden = false;
      f.replayPaint(paint, new Float64Array());
      assert.equal(submitted.length, 0);
      f.replayPaint(paint, packet(1, count + 1, 1)); // before the next rAF
      assert.equal(current, callerTarget);
      assert.equal(cubeFace, 4);
      assert.equal(mipLevel, 2);
      paint.flush(0);
      assert.deepEqual(submitted, Array.from({ length: count + 1 }, (_, i) => i + 1));
      assert.equal(teams.at(-1), 1, 'latest opposing stroke wins');
    } finally {
      paint.dispose();
    }
  }
});
