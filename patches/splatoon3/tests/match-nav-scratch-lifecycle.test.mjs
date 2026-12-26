import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const runtime = new URL('../runtime/', import.meta.url);
const [navSource, warmSource, simulation, owner] = await Promise.all([
  'ranked/nav-reachability.mjs', 'match-warmup.mjs', 'match-simulation.mjs', 'match-owner.mjs',
].map(file => fs.readFile(new URL(file, runtime), 'utf8')));
const data = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const perf = new URL('../../local-quality/ink-core-perf-runtime.mjs', import.meta.url).href;
let realmId = 0;

async function cacheRealm() {
  // Observe the roots without adding a memory/profiler API to the game.
  const anchor = 'function computeTopologyFromArrays(nodes, valid, validIds) {';
  assert.equal(navSource.split(anchor).length, 2);
  const instrumented = navSource.replace(anchor, 'let builds = 0;\n' + anchor + '\n  builds++;');
  const url = data(instrumented + '\n// test realm ' + (++realmId) + '\n' + `
    export function roots() {
      return [_scFwdOff, _scInDeg, _scRevOff, _scFwd, _scRev, _scQueue, _scFwdTo, _scRevTo];
    }
    export function stats() { return { builds, nodeCapacity: _scN, edgeCapacity: _scEdgeCap }; }
  `);
  assert.equal(warmSource.split('./ranked/nav-reachability.mjs').length, 2);
  const warm = warmSource.replace('./ranked/nav-reachability.mjs', url)
    .replace('../../local-quality/ink-core-perf-runtime.mjs', perf);
  const [cache, lifecycle] = await Promise.all([import(url), import(data(warm))]);
  return { ...cache, ...lifecycle };
}

function graph(n = 64) {
  return {
    nodes: Array.from({ length: n }, (_, i) => ({ x: i, y: 0, z: 0, nb: [
      { to: (i + 1) % n, cost: 1 }, { to: (i + n - 1) % n, cost: 1 },
    ] })),
    valid: new Uint8Array(n).fill(1),
    validIds: Array.from({ length: n }, (_, i) => i),
  };
}

const match = () => ({ state: 'init', opts: { mode: 'turf' } });
const session = nav => ({ match: match(), actors: [{ bot: {} }], level: { native: true }, nav });
const held = f => f.roots().reduce((sum, root) => sum + (root?.byteLength || 0), 0);

// Run the production init handoff with synthetic Match/Nav owners. Tests for
// the larger Worker source graph don't need to load stage, image or sound assets.
const handoff = simulation.match(/  if \(!d\.verify && G\.match === m && G\.nav === nav[\s\S]*?releasePreparedNavTopologyScratch\(nav\);/);
assert(handoff, 'actual Worker init owns the nav-workspace handoff');
const releaseAtHandoff = new Function('d', 'G', 'm', 'nav', 'releasePreparedNavTopologyScratch', handoff[0]);

test('retirement in the Worker init is after cache warmup and before initial GO/ready; owner creates a new Worker', () => {
  const warm = simulation.indexOf('await prepareMatchCaches(THREE, a, G)');
  const go = simulation.indexOf('  m.start();', handoff.index);
  const ready = simulation.indexOf("self.postMessage({ type: 'ready'", handoff.index);
  assert(warm >= 0 && warm < handoff.index && handoff.index < go && go < ready);
  assert.match(owner, /worker = new Worker\(new URL\('\.\.\/\.\.\/\.\.\/match-worker\//);
  assert.match(owner, /worker\?\.terminate\(\)/);
});

test('normal Worker retains ready topology and retires only workspace; later live lookups allocate nothing', async () => {
  const f = await cacheRealm();
  const G = session(graph(4560));
  assert(f.prepareBotCaches(G));
  assert.equal(held(f), 1_343_496);
  const ready = f.getNavTopologyCache(G.nav);
  const expected = ready.mainSccMask.slice();
  releaseAtHandoff({ verify: false }, G, G.match, G.nav, f.releasePreparedNavTopologyScratch);
  assert.deepEqual(f.stats(), { builds: 1, nodeCapacity: 0, edgeCapacity: 0 });
  assert(f.roots().every(root => root === null));
  G.match.state = 'playing';
  for (let i = 0; i < 10; i++) assert.equal(f.getNavTopologyCache(G.nav), ready);
  assert.deepEqual(ready.mainSccMask, expected);
  assert.equal(f.stats().builds, 1);
  assert.equal(held(f), 0);
});

test('Main reuse, verify and rejected Worker handoffs keep existing workspace roots', async () => {
  const f = await cacheRealm(), G = session(graph());
  assert(f.prepareBotCaches(G));
  const roots = f.roots();
  G.match = match();
  assert(f.prepareBotCaches(G)); // Main rematch never calls the release.
  assert.equal(f.stats().builds, 1);
  G.nav = graph(4560); // Another Main stage can still reuse the workspace.
  assert(f.prepareBotCaches(G));
  const tries = [
    [{ verify: true }, G.match, G.nav],
    [{ verify: false }, match(), G.nav], // superseded match
    [{ verify: false }, G.match, graph()], // superseded world
  ];
  for (const [d, m, nav] of tries) {
    releaseAtHandoff(d, G, m, nav, f.releasePreparedNavTopologyScratch);
    assert.equal(held(f), 1_343_496);
  }
  for (const update of [
    m => { m.state = 'playing'; },
    m => { m.ranked = {}; },
    m => { m.attract = true; },
    m => { m.opts.range = true; },
    m => { m.opts.roster = []; },
    m => { m.opts.mode = 'boss'; },
  ]) {
    const m = (G.match = match());
    update(m);
    releaseAtHandoff({ verify: false }, G, m, G.nav, f.releasePreparedNavTopologyScratch);
    assert.equal(held(f), 1_343_496);
  }
  for (let i = 0; i < roots.length; i++) assert.equal(f.roots()[i], roots[i]);
  assert.equal(f.stats().builds, 2);
  assert.equal(held(f), 1_343_496);
});

test('unprepared nav does not retire another cache; a synthetic Worker reinit can grow and cache correctly', async () => {
  const f = await cacheRealm(), oldNav = graph(), G = session(oldNav);
  assert(f.prepareBotCaches(G));
  const old = f.getNavTopologyCache(oldNav);
  assert.equal(f.releasePreparedNavTopologyScratch(graph()), false);
  assert.equal(held(f), 1_343_496);
  releaseAtHandoff({ verify: false }, G, G.match, oldNav, f.releasePreparedNavTopologyScratch);
  assert.equal(held(f), 0);
  G.match = match();
  G.nav = graph(17_333);
  assert(f.prepareBotCaches(G));
  const next = f.getNavTopologyCache(G.nav);
  assert.equal(next.mainSccCount, 17_333);
  releaseAtHandoff({ verify: false }, G, G.match, G.nav, f.releasePreparedNavTopologyScratch);
  assert.equal(f.getNavTopologyCache(oldNav), old);
  assert.equal(f.getNavTopologyCache(G.nav), next);
  assert.deepEqual(f.stats(), { builds: 2, nodeCapacity: 0, edgeCapacity: 0 });
});
