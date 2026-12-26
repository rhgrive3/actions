import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { convertSource } from '../../native-stages/runtime/source-convert.mjs';

const f = await fixture({ productionComposition: true, fullRuntime: true, realProjectiles: true, extraExports: `
  export { installRanked } from './patches/splatoon3/runtime/ranked/install.mjs';
  export { BotBrain } from './inkwave-public/src/game/bots.js';
  export { NetSession } from './inkwave-public/src/net/session.js';
  export { Match } from './inkwave-public/src/game/match.js';
  export { NativeLevel, NativePhysics } from './patches/native-stages/runtime/engine.mjs';
  export { RankedEngine } from './patches/splatoon3/runtime/ranked/engine.mjs';
  export { RankedWorld } from './patches/splatoon3/runtime/ranked/world.mjs';
  export { createRankedEffects } from './patches/splatoon3/runtime/ranked/combat.mjs';
` });
const { G, THREE: T } = f;
f.context.structuredClone = structuredClone;
f.installRanked({ ...f.installedRuntime, G, Match: f.Match, BotBrain: f.BotBrain, NetSession: f.NetSession, structuredClone });
f.installClock({ G });

const layout = { id: 'tower-contact-layers', internal: 'Vss_Test',
  bounds: { minX: -14, maxX: 14, minZ: -8, maxZ: 8 }, spawnPads: [[-10, 0, 0], [10, 0, 0]], spawnBarrier: 0 };
const stage = { id: layout.id, tower: { path: [[-10, 1, 0], [0, 1, 0], [10, 1, 0]],
  centerIndex: 1, halfSize: 1, speed: 1.2, checkpoints: [[], []] } };
const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, getRenderTarget: () => null, setRenderTarget() {},
  getClearColor: c => c.setHex(0), getClearAlpha: () => 1, setClearColor() {}, clear() {}, render() {} };
const floor = (name, first, y, extent) => [
  'o ' + name, 'usemtl Concrete00',
  `v ${-extent} ${y} -5`, `v ${-extent} ${y} 5`, `v ${extent} ${y} -5`, `v ${extent} ${y} 5`,
  'vn 0 1 0', 'vn 0 1 0', 'vn 0 1 0', 'vn 0 1 0', `f ${first}//${first} ${first + 1}//${first + 1} ${first + 2}//${first + 2}`,
  `f ${first + 2}//${first + 2} ${first + 1}//${first + 1} ${first + 3}//${first + 3}`
].join('\n');
const buildData = () => convertSource(layout, [
  floor('Fld_LowerDeck', 1, -1, 10),
  floor('Fld_UpperWalkway', 5, 4.13, 6),
].join('\n'), 'newmtl Concrete00\nKd 1 1 1\n', {});

function makeRound() {
  const level = new f.NativeLevel(buildData()), physics = new f.NativePhysics(level);
  Object.assign(G, { time: 0, mode: 'match', netm: null, scene: new T.Scene(), actors: [], level, physics });
  const paint = G.paint = new f.PaintSystem(renderer, level, { atlasSize: 512, maxDensity: 18, cell: .25 });
  G.projectiles = new f.Projectiles(G.scene);
  const match = G.match = new f.Match({ mode: 'tower', duration: 300 });
  const api = { ...f.installedRuntime, Physics: f.Physics, Hit: f.Hit };
  match.ranked = new f.RankedEngine('tower', stage);
  const world = match.rankedWorld = new f.RankedWorld(api, match, stage);
  match.rankedEffects = f.createRankedEffects(api, match);
  match.rankedBarrierHits = []; match.rankedGains = [0, 0]; match.setState('playing');
  match.actors = G.actors;
  function add(team, x, y, z) {
    const a = f.make('shooter');
    delete a._integrate;
    a.character.update = () => {};
    a.team = team; a.nid = `${team}:0`; a.slot = 0;
    a.spawnAt(new T.Vector3(x, y, z), 0); a._probeGround();
    assert.equal(a.grounded, true);
    assert.equal(a.ground.hit, true);
    return a;
  }
  const game = G.game = { match, input: { padPressed: new Set(), pollPad() {}, endFrame() {} },
    rig: { mode: 'follow' }, _padMenus() {}, _updateAttract() {} };
  return { match, world, add, state: match.ranked.rule.state,
    tick: () => f.runSimulation(game, 1 / 60), dispose() { match.dispose(); paint.dispose(); } };
}

test('confirmed off-deck contacts on separate storeys do not move or contest the tower', () => {
  for (const y of [-1, 4.13]) {
    const r = makeRound();
    try {
      const a = r.add(0, .97, y, .97);
      const before = r.state.pathDistance;
      assert.equal(r.world._riderOnBlock(a), false, 'the actual support does not belong to the platform');
      assert.ok(Math.abs(a.pos.y - y) < 1e-5);
      r.tick();
      assert.equal(r.world.riderAfterActors(a), false);
      assert.deepEqual(Array.from(r.state.riders), [0, 0], 'position below or above is not physical support');
      assert.equal(r.state.pathDistance, before);
      assert.deepEqual(Array.from(r.match.ranked.counts), [100, 100]);
    } finally { r.dispose(); }
  }

  const r = makeRound();
  try {
    const a = r.add(0, .97, 4.13, .97);
    const b = r.add(1, -.67, 1, -.32);
    assert.equal(r.world._riderOnBlock(a), false);
    assert.equal(r.world._riderOnBlock(b), true, 'the deck or outer grate bears the actual rider');
    const path = r.state.pathDistance;
    r.tick();
    assert.deepEqual(Array.from(r.state.riderIds, row => Array.from(row)), [[], ['1:0']]);
    assert.equal(r.state.controllingTeam, 1);
    assert.ok(r.state.pathDistance < path, 'a player on the independent upper floor cannot halt the real rider');
    const replay = new f.RankedEngine('tower', stage);
    const wire = JSON.parse(JSON.stringify(r.match.ranked.snapshot()));
    assert.equal(replay.restore(wire), true);
    assert.deepEqual(JSON.parse(JSON.stringify(replay.snapshot())), wire, 'rider/scoring snapshot is unchanged');
  } finally { r.dispose(); }
});

test('the positional fallback remains when no authoritative tower support is supplied', () => {
  const rule = new f.RankedEngine('tower', stage).rule;
  rule.update(1 / 60, { actors: [{ id:'unknown', team: 0, alive: true, grounded: true, pos: [0, 1, 0], onTower: false }] });
  assert.equal(rule.state.riders[0], 1);
});
