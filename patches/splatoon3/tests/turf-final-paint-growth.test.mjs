import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

const step = 1 / 60;
const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, getRenderTarget: () => null, setRenderTarget() {},
  getClearColor: c => c, getClearAlpha: () => 1, setClearColor() {}, clear() {}, render() {} };

test('offline Turf last legal paint growth is counted before score/map freeze and never twice', async () => {
  const f = await fixture({ productionComposition: true, fullRuntime: true, realProjectiles: true,
    extraExports: "export {Match} from './inkwave-public/src/game/match.js';" });
  const { G, THREE: T } = f;
  f.installClock({ G });
  for (const scenario of ['exact', 'paused', 'fractional', 'host', 'follower']) {
    G.level = new f.Level({ bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
      spawnPads: [[-12, 0, 0], [12, 0, 0]], spawnBarrier: 0, half: [],
      single: [{ kind: 'box', min: [-20, -.25, -20], max: [20, 0, 20] }] });
    Object.assign(G, { physics: new f.Physics(G.level), scene: new T.Scene(), actors: [], time: 0, mode: 'match', netm: null });
    const p = G.paint = new f.PaintSystem(renderer, G.level, { atlasSize: 1024, maxDensity: 12, cell: .25 });
    G.projectiles = new f.Projectiles(G.scene);
    const m = G.match = new f.Match({ duration: 180 });
    const calls = [], finish = [], map = [];
    const game = G.game = { match: m, input: { padPressed: new Set(), pollPad() {}, endFrame() {} }, rig: {},
      _padMenus() {}, _updateAttract() {}, minimap: { update() { map.push(Array.from(p.counts)); },
        canvas: { toDataURL: () => 'data:image/png;base64,AA' } } };
    const tick = () => f.runSimulation(game, step);
    const counts = () => Array.from(p.counts);
    m.setState('playing');
    const off = f.on('match:state', e => { if (e.match === m && e.state === 'finish') finish.push(counts()); });
    try {
      p.splat(new T.Vector3(-7, .025, 0), 2.94, 0, { seed: .26, kind: 'bomb' });
      for (let i = 0; i < 40; i++) tick();
      assert.equal(p.growing.length, 0);
      const fractional = scenario === 'fractional';
      m.time = (fractional ? 6.5 : 7) * step; G.time = 180 - m.time;
      p.splat(new T.Vector3(7, .025, 0), 3, 1, { seed: .375, kind: 'bomb' });
      for (let i = 0; i < 6; i++) tick();
      assert.deepEqual(counts(), [488, 483], scenario + ' real paint before boundary');
      const advance = p.advanceSimulation;
      p.advanceSimulation = function (dt) { calls.push([m.state, dt]); return advance.call(this, dt); };
      const time = G.time, clock = p.clock;
      if (scenario === 'paused') {
        m.paused = true;
        for (let i = 0; i < 18; i++) tick();
        assert.deepEqual([G.time, p.clock, calls.length], [time, clock, 0]);
        m.paused = false;
      }
      const online = scenario === 'host' || scenario === 'follower', commit = [];
      if (online) G.netm = { isHost: scenario === 'host', commitDeadlinePaint() { commit.push(counts()); } };
      if (scenario === 'follower') m.follower = true;
      tick();
      assert.deepEqual(counts(), [488, 489], scenario + ' actual same-tick ownership after both fractions');
      assert.ok(Math.abs(p.clock - clock - step) < 1e-10, scenario + ' growth advanced exactly once');
      if (m.follower) {
        assert.equal(m.state, 'playing');
        assert.equal(m.s3FinishCoverage, null);
        assert.deepEqual(calls, [['playing', step]]);
        assert.deepEqual([finish, map, commit], [[], [], []]);
        continue;
      }
      const frozen = fractional || online ? [488, 483] : [488, 489];
      assert.equal(m.state, 'finish');
      assert.deepEqual(finish, [frozen], scenario + ' finish listener');
      assert.deepEqual(map, [frozen], scenario + ' captured minimap');
      assert.deepEqual(commit, online ? [frozen] : []);
      assert.deepEqual(Array.from(m.s3FinishCoverage, x => Math.round(x * p.turfTotal)), frozen);
      if (fractional) {
        assert.deepEqual(calls.map(c => c[0]), ['playing', 'finish']);
        assert.ok(calls.every(c => Math.abs(c[1] - step / 2) < 1e-10));
      } else {
        assert.equal(calls.length, 1);
        assert.equal(calls[0][0], online ? 'finish' : 'playing');
      }
      if (!online) {
        for (let i = 0; i < 190; i++) tick();
        assert.equal(m.result.winner, fractional ? 0 : 1);
        assert.deepEqual(Array.from(m.result.coverage, x => Math.round(x * p.turfTotal)), frozen);
        assert.equal(counts()[1], 507, 'post-deadline visuals continue without changing verdict');
      }
    } finally {
      off(); p.dispose(); G.projectiles.clear();
    }
  }
});
