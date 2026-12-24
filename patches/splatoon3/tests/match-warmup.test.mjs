import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from './source-loaded-actor-fixture.mjs';

const EXPORTS = `
  export { prepareMotionProfiles, prepareBotCaches } from './patches/splatoon3/runtime/match-warmup.mjs';
  export { getNavTopologyCache } from './patches/splatoon3/runtime/ranked/nav-reachability.mjs';`;

test('prepared gait profiles are the ones play uses, and preparing them leaves the pose unchanged', async () => {
  const run = async prepare => {
    const f = await sourceLoadedActorFixture({ extraExports: EXPORTS, random: () => 0.5 });
    const a = await f.make(), motion = a.character.sourceMotion, bank = motion.bank, late = [];
    if (prepare) assert.ok(await f.prepareMotionProfiles(a.character) >= 10);
    // A gait profile samples a whole clip; each bank.profile() call during play marks one built late.
    const profile = bank.profile, seen = new Set();
    bank.profile = function (name) { if (/^(Walk|Run|Wait)/.test(name)) seen.add(name); return profile.call(this, name); };
    const poses = [];
    for (const dt of [1 / 30, 1 / 60, 1 / 120]) for (let i = 0; i < 40; i++) {
      const s = { form: 'kid', grounded: true, speed: i % 40 < 6 ? 0 : 1 + i % 6, localMove: { x: Math.sin(i * .3), z: Math.cos(i * .3) }, firing: i % 20 > 9, ink: 1, hp: 1, vy: 0, aimPitch: .1 };
      a.character.root.position.x += Math.sin(i * .3) * s.speed * dt; a.character.root.position.z += Math.cos(i * .3) * s.speed * dt;
      a.character.update(dt, s); poses.push(...a.character.boneList.flatMap(b => [...b.position.toArray(), ...b.quaternion.toArray()]));
    }
    late.push(...seen);
    return { poses, late };
  };
  const plain = await run(false), warm = await run(true);
  assert.deepEqual(warm.poses, plain.poses, 'bit-identical poses at 30, 60 and 120 Hz');
  assert.ok(plain.late.some(name => name.startsWith('Walk')), 'control: play builds them without the preparation');
  assert.deepEqual(warm.late, [], 'nothing left to build during play');
});

test('bot caches are built once for the current graph, and ranked or bot-free matches are left alone', async () => {
  const f = await sourceLoadedActorFixture({ extraExports: EXPORTS });
  let stats = 0;
  const nav = { nodes: [{ id: 0, nb: [{ to: 1, c: 1 }] }, { id: 1, nb: [{ to: 0, c: 1 }] }], valid: new Uint8Array([1, 1]), validIds: [0, 1] };
  const G = { match: {}, actors: [{ bot: {} }], nav, level: { spawnPads: [{ x: 0, y: 0, z: 0 }] }, paint: { regionStats() { stats++; } } };
  assert.equal(f.prepareBotCaches({ ...G, match: { ranked: {} } }), false);
  assert.equal(f.prepareBotCaches({ ...G, actors: [{}] }), false);
  assert.equal(stats, 0);
  assert.equal(f.prepareBotCaches(G), true);
  assert.equal(stats, 1);
  assert.equal(f.getNavTopologyCache(nav).mainSccCount, 2);
  assert.equal(f.prepareBotCaches({ match: null, actors: [{ bot: {} }], nav: null }), true, 'a stage without a graph is not an error');
});

test('the first warm of a match prepares its character before anything links character.actor', async () => {
  const f = await sourceLoadedActorFixture({ extraExports: EXPORTS });
  const a = await f.make(), bank = a.character.sourceMotion.bank, profile = bank.profile, built = new Set();
  bank.profile = function (name) { if (/^(Walk|Run)Left/.test(name)) built.add(name); return profile.call(this, name); };
  a.character.actor = null;
  f.G.actors = [a]; f.G.match = { attract: true };
  const renderer = { compileAsync: async o => o, getRenderTarget: () => null, setRenderTarget() {}, info: { render: { frame: 1 } }, shadowMap: {} };
  const warm = () => a.character.warmAll(renderer, new f.THREE.PerspectiveCamera(), new f.THREE.Scene()).catch(() => {});
  await warm();
  assert.deepEqual([...built], [], 'control: the title demo prepares nothing');
  a.character.actor = null; f.G.match = {};
  await warm();
  assert.ok(built.size > 0);
});
