import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from './source-loaded-actor-fixture.mjs';

const f = await sourceLoadedActorFixture({ random: () => .5, extraExports: `
  export { RankedWorld } from './patches/splatoon3/runtime/ranked/world.mjs';
  export { MAP_LAYOUTS } from './src/world/maps.js';
  export { map3ArtColliders } from './src/world/stages/map3-art.js';
` });
const { G } = f;
const stage = { id: 'lateral-clam-proof', clams: { spawns: [], goals: [[0, 0, 40], [0, 0, -40]] } };
const plain = x => JSON.parse(JSON.stringify(x));
const dt = 1 / 60;
const cases = [
  { map: 'kelpline', pos: [-5.99, 4.8, 0], floor: 0 },
  { map: 'tidewater', pos: [-27.985, -1, -27], floor: null },
  { map: 'kelpline', pos: [-4.5, 4.8, 0], floor: 4.8 },
];

async function scene({ map, pos }) {
  const layout = f.MAP_LAYOUTS[map];
  G.netm = null;
  G.level = new f.Level(layout, f.map3ArtColliders(layout));
  G.physics = new f.Physics(G.level);
  const a = await f.make(0);
  a.nid = 1;
  a.character.onEvent = null;
  a.pos.fromArray(pos);
  a.grounded = true;
  const m = Object.assign(Object.create(f.Match.prototype), {
    mode: 'clams', state: 'playing', ranked: new f.RankedEngine('clams', stage),
    actors: [a], local: a, rankedGains: [0, 0], rankedBarrierHits: [],
    rankedEffects: { event() {}, update() {} }, playing() { return this.state === 'playing'; }, canRespawn: () => false,
  });
  m.rankedWorld = new f.RankedWorld(f, m, stage);
  G.match = m;
  const r = m.ranked.rule;
  for (let i = 0; i < 5; i++) r._newClam('small', null, pos);
  m.advanceRanked(dt);
  assert.equal(r.state.inventories['1'].small, 5, 'real pickup path builds the carried inventory');
  return { a, m, r, dispose() { m.rankedWorld.dispose(); f.reset(); } };
}
for (const data of cases) test(`${data.map} y${data.pos[1]} lateral death drops honor their own floor ${data.floor}`, async () => {
  const x = await scene(data);
  const [px, y, z] = data.pos;
  try {
    const query = x.m.rankedWorld.floorAt.bind(x.m.rankedWorld);
    assert.equal(query(px, z, y + .25), y, 'on ledge or deck at the original feet');
    assert.equal(query(px - .18, z, y + .25), data.floor, 'left spread position has the expected distinct support');
    x.a.splat(null, 'weapon');
    x.m.advanceRanked(dt);
    assert.equal(x.r.state.clams.length, 3, 'five held clams still drop three');
    assert.equal(x.r.state.inventories['1'].small, 0);
    const [left, center, right] = x.r.state.clams;
    assert.deepEqual(plain([center.pos, right.pos]), [[px, y, z], [px + .18, y, z]]);
    assert.ok(center.grounded && right.grounded, 'same-deck clams retain the original placement');
    assert.equal(left.grounded, data.floor === y, 'lateral point cannot inherit support from the center');
    if (data.floor !== y) assert.ok(left.pos[1] < y && left.pos[1] > (data.floor ?? -1.45), 'starts falling, not teleporting');
    const follower = new f.RankedEngine('clams', stage);
    assert.equal(follower.restore(x.m.ranked.snapshot()), true);
    for (let i = 0; i < 120; i++) {
      x.m.advanceRanked(dt);
      follower.update(dt, f.buildFrame(x.m, f));
    }
    assert.deepEqual(plain(follower.rule.state.clams), plain(x.r.state.clams), 'restored authoritative state follows the same drop path');
    if (data.floor === null) assert.ok(!x.r.state.clams.includes(left), 'the void removes the dropped clam before its lifetime');
    else { assert.ok(x.r.state.clams.includes(left)); assert.equal(left.grounded, true); assert.equal(left.pos[1], data.floor); }
  } finally { x.dispose(); }
});

test('a Power Clam pickup also leaves lateral small drops airborne on a real ledge', async () => {
  const data = cases[0], x = await scene(data);
  try {
    x.r._newClam('power', 0, data.pos);
    x.m.advanceRanked(dt);
    assert.equal(x.r.state.inventories['1'].power, true);
    assert.equal(x.r.state.inventories['1'].small, 0);
    assert.equal(x.r.state.clams.length, 5);
    const [left, next] = x.r.state.clams;
    assert.equal(left.grounded, false);
    assert.equal(next.grounded, false);
    assert.ok(x.r.state.clams.slice(2).every(c => c.grounded && c.pos[1] === 4.8));
    for (let i = 0; i < 120; i++) x.m.advanceRanked(dt);
    assert.ok(left.grounded && next.grounded);
    assert.deepEqual(plain([left.pos[1], next.pos[1]]), [0, 0]);
  } finally { x.dispose(); }
});
