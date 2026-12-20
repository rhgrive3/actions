import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

test('Tower Control scores current support, keeping legitimate jump grace and rider carry', async () => {
  const f = await fixture({ productionComposition: true, fullRuntime: true, realProjectiles: true, extraExports: `
    export {Match} from './inkwave-public/src/game/match.js';
    export {BotBrain} from './inkwave-public/src/game/bots.js';
    export {NetSession} from './inkwave-public/src/net/session.js';
    export {RankedEngine} from './patches/splatoon3/runtime/ranked/engine.mjs';
    export {installRanked} from './patches/splatoon3/runtime/ranked/install.mjs';
    export {createRankedStage,RankedWorld} from './patches/splatoon3/runtime/ranked/world.mjs';
    export {createRankedEffects} from './patches/splatoon3/runtime/ranked/combat.mjs';
    export {MAP_LAYOUTS} from './inkwave-public/src/world/maps.js';
    export {map3ArtColliders} from './inkwave-public/src/world/stages/map3-art.js';
  ` });
  f.context.structuredClone = structuredClone;
  const { G, THREE: T } = f;
  f.installRanked({ ...f.installedRuntime, G, Match: f.Match, BotBrain: f.BotBrain, NetSession: f.NetSession, structuredClone });
  f.installClock({ G });
  const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, getRenderTarget: () => null, setRenderTarget() {},
    getClearColor: c => c.setHex(0), getClearAlpha: () => 1, setClearColor() {}, clear() {}, render() {} };
  const layout = f.MAP_LAYOUTS.tidewater;
  for (const action of ['stay', 'jump-in-place', 'jump-off']) {
    Object.assign(G, { time: 0, mode: 'match', netm: null, scene: new T.Scene(), actors: [] });
    const level = G.level = new f.Level(layout, f.map3ArtColliders(layout));
    G.physics = new f.Physics(level);
    const paint = G.paint = new f.PaintSystem(renderer, level, { atlasSize: 2048, maxDensity: 18, cell: .25 });
    G.projectiles = new f.Projectiles(G.scene);
    const m = G.match = new f.Match({ mode: 'tower', duration: 300 });
    const stage = f.createRankedStage(G, 'tower');
    const api = { ...f.installedRuntime, Physics: f.Physics, Hit: f.Hit };
    m.ranked = new f.RankedEngine('tower', stage);
    m.rankedWorld = new f.RankedWorld(api, m, stage);
    m.rankedEffects = f.createRankedEffects(api, m);
    m.rankedBarrierHits = []; m.rankedGains = [0, 0]; m.setState('playing');
    const state = m.ranked.rule.state, w = m.rankedWorld;
    const rider = f.make('shooter');
    delete rider._integrate;
    rider.character.update = () => {};
    rider.nid = '0:0'; rider.slot = 0;
    m.actors = G.actors;
    const side = w.towerBlock.axes[0].clone();
    rider.spawnAt(new T.Vector3(...state.position).addScaledVector(side, .7).addScaledVector(w.towerBlock.axes[2], .5), 0);
    rider._probeGround();
    assert.ok(w._riderOnBlock(rider), 'real ground support before advancing');
    const game = G.game = { match: m, input: { padPressed: new Set(), pollPad() {}, endFrame() {} },
      rig: { mode: 'follow', target: rider }, _padMenus() {}, _updateAttract() {} };
    const advance = m.advanceRanked, gains = [];
    let exited = 0, grace = 0;
    m.advanceRanked = function (dt) {
      const path = state.pathDistance, count = m.ranked.counts[0];
      const air = !rider.grounded && !!rider._rankedOnTower;
      const within = w._inTowerVolume(rider, true), direct = w._riderOnBlock(rider);
      advance.call(this, dt);
      if (air && within) {
        grace++;
        assert.equal(state.riders[0], 1, 'jump within allowed volume still counts');
      }
      if (air && !within && !direct) {
        exited++;
        assert.equal(state.riders[0], 0, 'the first tick outside allowed volume cannot count');
        assert.equal(state.pathDistance, path, 'cannot move the platform after departure');
        assert.equal(m.ranked.counts[0], count, 'cannot cross a point boundary after departure');
      }
      gains.push(state.pathDistance - path);
    };
    try {
      for (let tick = 0; tick < 100; tick++) {
        if (action === 'jump-off' && tick >= 23) rider.intent.move.copy(side);
        rider.intent.jump = rider.intent.jumpPressed = action !== 'stay' && tick === 25;
        f.runSimulation(game, 1 / 60);
      }
      assert.ok(gains.slice(0, 23).every(g => g > 0), 'actual deck boarding continues to move');
      assert.ok(action === 'stay' ? grace === 0 : grace > 0);
      assert.equal(exited, action === 'jump-off' ? 1 : 0, action);
      assert.equal(m.ranked.counts[0], action === 'jump-off' ? 100 : 98, action);
      assert.equal(state.riders[0], action === 'jump-off' ? 0 : 1, action);
    } finally { m.dispose(); paint.dispose(); }
  }
});
