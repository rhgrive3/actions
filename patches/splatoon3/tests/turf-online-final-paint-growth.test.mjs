import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

const step = 1 / 60;

function makePeer(f, id) {
  const { G, THREE } = f;
  f.installClock({ G });
  const level = new f.Level({
    bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
    spawnPads: [[-12, 0, 0], [12, 0, 0]], spawnBarrier: 0, half: [],
    single: [{ kind: 'box', min: [-20, -.25, -20], max: [20, 0, 20] }],
  });
  Object.assign(G, { level, physics: new f.Physics(level), scene: new THREE.Scene(),
    actors: [], time: 0, mode: 'match', netm: null });
  const renderer = {
    capabilities: { getMaxAnisotropy: () => 1 },
    getRenderTarget: () => null, setRenderTarget() {}, getClearColor: c => c,
    getClearAlpha: () => 1, setClearColor() {}, clear() {}, render() {},
  };
  const paint = G.paint = new f.PaintSystem(renderer, level, { atlasSize: 1024, maxDensity: 12, cell: .25 });
  G.projectiles = new f.Projectiles(G.scene);
  const match = G.match = new f.Match({ duration: 180 });
  const wire = [], map = [];
  const host = id === 'a';
  const actor = f.make('shooter'), other = f.make('shooter');
  Object.assign(actor, { owner: id, nid: host ? 0 : 1, team: host ? 0 : 1 });
  Object.assign(other, { owner: host ? 'b' : 'a', nid: host ? 1 : 0, team: host ? 1 : 0, remote: true });
  const net = new f.NetMatch({
    myId: id, hostId: 'a', isHost: host, _members: new Map([['a', 'A'], ['b', 'B']]),
    tr: { broadcast: d => wire.push(JSON.parse(JSON.stringify(d))), sendTo() {} },
  }, { id: 'turf-deadline', map: 'map' });
  net.bind(match);
  net.byNid.set(actor.nid, actor);
  net.byNid.set(other.nid, other);
  net._setupActor(other);
  match.follower = !host;
  const game = G.game = {
    match, input: { padPressed: new Set(), pollPad() {}, endFrame() {} }, rig: {},
    _padMenus() {}, _updateAttract() {},
    minimap: {
      update() { map.push(Array.from(paint.counts)); },
      // Keep the source ownership bytes at capture. This fixture is not a GPU/raster test.
      canvas: { toDataURL: () => 'data:image/png;base64,' + Buffer.from(paint.grid).toString('base64') },
    },
  };
  match.setState('playing');
  return { G, THREE, paint, match, net, actor, wire, map,
    step: () => f.runSimulation(game, step),
    close() { net.dispose(); paint.dispose(); G.projectiles.clear(); },
  };
}

const counts = peer => Array.from(peer.paint.counts);
function splat(peer, x, z, r, team, seed, options = {}) {
  return peer.paint.splat(new peer.THREE.Vector3(x, .025, z), r, team, { seed, ...options });
}

for (const fractional of [false, true]) {
  test('online Turf freezes host and guest from the ' + (fractional ? 'fractional' : 'exact') + ' legal paint interval', async () => {
    let nowMs = 1000;
    const options = { productionComposition: true, fullRuntime: true, realProjectiles: true,
      vmPerformance: { now: () => nowMs },
      extraExports: "export {Match} from './inkwave-public/src/game/match.js';" };
    const host = makePeer(await fixture(options), 'a'), guest = makePeer(await fixture(options), 'b');
    try {
      // Initialize established guest-owned turf without a transport payload.
      host.G.netm = null;
      splat(host, -7, 0, 2.915, 1, .26, { kind: 'bomb' });
      host.G.netm = host.net;
      for (let i = 0; i < 40; i++) host.step();
      host.match.time = (fractional ? 6.5 : 7) * step; host.G.time = 180 - host.match.time;
      splat(host, 7, 0, 3, 0, .375, { kind: 'bomb', claimOwner: host.actor });
      for (let i = 0; i < 6; i++) host.step();
      assert.deepEqual(counts(host), [483, 478]);
      guest.G.time = host.G.time;
      const emit = z => {
        splat(guest, 1, z, .25, 1, .31, { claimOwner: guest.actor, instant: true });
        return JSON.parse(JSON.stringify(guest.net.out.at(-1)));
      };
      const eligible = emit(13);
      const receive = (event, ts, duplicate = false) => host.net.onMessage('b', {
        k: 't', ts, r: 2, u: event.at(-2), e: duplicate ? [event, [...event]] : [event],
      });
      receive(eligible, eligible[0], true);
      const queue = host.net.peers.get('b').events;
      assert.deepEqual(Array.from(queue, e => [e._netSeq, e._deadlineEligible]), [[1, true]]);
      const clock = host.paint.clock;
      host.step();
      assert.ok(Math.abs(host.paint.clock - clock - step) < 1e-10);
      const frozen = fractional ? [483, 485] : [489, 485];
      const coverage = p => Array.from(p.match.s3FinishCoverage, x => Math.round(x * host.paint.turfTotal));
      assert.deepEqual(counts(host), [489, 485], 'ownership still grows for presentation after the cutoff');
      assert.deepEqual(coverage(host), frozen);
      assert.deepEqual(host.map, [frozen]);
      const freezePacket = host.wire.find(d => d.k === 'st' && d.s === 'finish');
      assert.ok(freezePacket);
      guest.net.onMessage('a', freezePacket);
      assert.equal(guest.match.state, 'finish');
      assert.deepEqual(coverage(guest), frozen);
      assert.equal(host.match.s3FinishMapDataUrl, guest.match.s3FinishMapDataUrl);

      guest.G.time += step; nowMs += 20;
      const late = emit(-13);
      receive(late, Math.max(late[0], eligible[0] + .02));
      assert.deepEqual(Array.from(queue, e => [e._netSeq, e._deadlineEligible, e._finishPaintApplied]),
        [[1, true, true], [2, false, false]]);
      assert.equal(host.net.commitDeadlinePaint(), 0);
      for (let i = 0; i < 190; i++) host.step();
      const result = host.wire.find(d => d.k === 'res');
      assert.ok(result);
      guest.net.onMessage('a', result);
      const winner = fractional ? 1 : 0;
      assert.equal(result.win, winner);
      assert.equal(host.match.result.winner, winner);
      assert.equal(guest.match.result.winner, winner);
      assert.deepEqual(coverage(host), frozen);
      assert.deepEqual(coverage(guest), frozen);
    } finally {
      host.close(); guest.close();
    }
  });
}

test('Turf cutoff counts installed guest growth, not growth before a queued stamp is applied', async () => {
  const options = { productionComposition: true, fullRuntime: true, realProjectiles: true,
    vmPerformance: { now: () => 1000 },
    extraExports: "export {Match} from './inkwave-public/src/game/match.js';" };
  for (const played of [true, false]) {
    const host = makePeer(await fixture(options), 'a'), guest = makePeer(await fixture(options), 'b');
    try {
      host.match.time = 7 * step; host.G.time = 180 - host.match.time;
      guest.G.time = host.G.time;
      splat(guest, 1, 13, 3, 1, .375, { kind: 'bomb', claimOwner: guest.actor });
      assert.deepEqual(counts(guest), [0, 479], 'a non-instant stamp initially paints only its core');
      const event = JSON.parse(JSON.stringify(guest.net.out.at(-1)));
      host.net.onMessage('b', { k: 't', ts: event[0], r: 2, u: event.at(-2), e: [event, [...event]] });
      const peer = host.net.peers.get('b');
      assert.deepEqual(Array.from(peer.events, row => [row._netSeq, row._deadlineEligible]), [[1, true]]);
      if (played) {
        peer.tr = event[0] + .001;
        host.net._playEvents();
        assert.equal(peer.events.length, 0);
      }
      for (let i = 0; i < 6; i++) host.step();
      assert.deepEqual(counts(host), [0, played ? 483 : 0]);
      host.step();
      const frozen = [0, played ? 489 : 479];
      assert.deepEqual(counts(host), frozen);
      assert.deepEqual(host.map, [frozen]);
      const packet = host.wire.find(d => d.k === 'st' && d.s === 'finish');
      assert.ok(packet);
      guest.net.onMessage('a', packet);
      assert.deepEqual(Array.from(guest.match.s3FinishCoverage, x => Math.round(x * host.paint.turfTotal)), frozen);
      assert.equal(guest.match.s3FinishMapDataUrl, host.match.s3FinishMapDataUrl);
      assert.equal(host.net.commitDeadlinePaint(), 0);
      assert.equal(host.paint.growing.length, 1, 'the admitted stamp creates exactly one growth record');
      assert.equal(host.net._paintClockState.applied.get('b'), 1);
    } finally {
      host.close(); guest.close();
    }
  }
});
