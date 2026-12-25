import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

const DT = 1 / 60, survivor = 'survivor', oldHost = 'old', nextHost = 'next', epoch = 'dunk-handoff';
const extraExports = `
  export { Match } from './inkwave-public/src/game/match.js';
  export { NetSession } from './inkwave-public/src/net/session.js';
  export { installRanked, buildFrame } from './patches/splatoon3/runtime/ranked/install.mjs';
  export { RankedEngine } from './patches/splatoon3/runtime/ranked/engine.mjs';
  export { RankedWorld } from './patches/splatoon3/runtime/ranked/world.mjs';
  export { OWNER_CLOCK_VERSION } from './patches/network-replication/owner-clock.mjs';
`;
const stage = { id: 'dunk-promotion', rainmaker: {
  center: [0, 0, 0], goals: [[0, 0, 10], [0, 0, -10]],
  checkpoints: [[[0, 0, 5]], [[0, 0, -5]]], retreatZ: [-15, 15],
} };
const wire = value => JSON.parse(JSON.stringify(value));

async function setup(id, team, events) {
  let ms = 10000;
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true,
    extraExports, vmPerformance: { now: () => ms } });
  f.context.structuredClone = structuredClone;
  f.installRanked(f.installedRuntime);
  const { G, THREE } = f;
  const level = new f.Level({ bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
    spawnPads: [[0, 0, -18], [0, 0, 18]], spawnBarrier: 0,
    half: [], single: [{ kind: 'box', min: [-20, -1, -20], max: [20, 0, 20] }] });
  Object.assign(G, { scene: new THREE.Scene(), time: 5, mode: 'match', level, physics: new f.Physics(level) });
  G.projectiles = new f.Projectiles(G.scene);
  const match = new f.Match({ mode: 'rainmaker', duration: 300, host: id === oldHost });
  const actors = [oldHost, nextHost, survivor].map((owner, index) => {
    const a = f.make('shooter');
    Object.assign(a, { nid: index + 20, owner, team: index === 2 ? team : 1 - team, slot: index, isLocal: owner === id, netLife: 0 });
    a.pos.set(index === 2 ? 0 : 10, 0, index === 2 ? stage.rainmaker.goals[team][2] : index * 4);
    a.vel.set(0, 0, 0);
    a.character.root.position.copy(a.pos);
    a._probeGround();
    return a;
  });
  const local = actors.find(a => a.owner === id), carrier = actors[2];
  const e = new f.RankedEngine('rainmaker', stage);
  const w = { level, physics: G.physics, _a: new THREE.Vector3(), _b: new THREE.Vector3(), _hit: new f.Hit(),
    floorAt: f.RankedWorld.prototype.floorAt, blocked: f.RankedWorld.prototype.blocked, zoneCoverage: () => [], update() {}, dispose() {} };
  Object.assign(match, { actors, local, follower: id !== oldHost, ranked: e, rankedWorld: w, rankedGains: [0, 0], rankedBarrierHits: [],
    rankedEffects: { update() {}, event(event) { events.push(wire(event)); }, dispose() {} } });
  match.setState('playing');
  const session = new f.NetSession();
  Object.assign(session, { myId: id, hostId: oldHost, state: 'match', code: 'local-fixture',
    ownerClockVersion: f.OWNER_CLOCK_VERSION, _members: new Map(actors.map(a => [a.owner, a.owner])) });
  session.lobby.players = actors.map(a => ({ id: a.owner, team: a.team, host: a.owner === oldHost, name: a.owner, ready: true }));
  const packets = [], controls = [];
  session.tr = { broadcast(data) { packets.push(wire(data)); return true; }, sendTo(to, data) { controls.push({ to, data: wire(data) }); return true; } };
  const net = new f.NetMatch(session, { id: epoch, mode: 'rainmaker', map: 'tidewater' });
  session.match = net;
  Object.assign(G, { match, actors, local, net: session, netm: net, game: { match } });
  net.bind(match);
  return { f, G, e, w, match, carrier, net, session, packets, controls,
    tick() { ms += DT * 1000; G.time += DT; match.advanceRanked(DT); },
    sendOwnerTick() { ms += DT * 1000; G.time += DT; net._sendTick(); return packets.findLast(p => p.k === 't'); },
    dispose() { net.dispose(); match.dispose(); G.projectiles.dispose?.(); },
  };
}

function seed(f, team) {
  const e = new f.RankedEngine('rainmaker', stage);
  e.time = 50; e.elapsed = 250; e.revision = 15000;
  const actor = { id: '22', alive: true, grounded: true, team, pos: [0, 0, 0] };
  const hit = { team, damage: 1000, kind: 'Shooter' };
  const frame = { actors: [actor], inputs: {}, floorAt: () => 0 };
  e.update(DT, { ...frame, barrierHits: [hit] });
  assert.equal(e.rule.state.carrier, '22');
  actor.pos = stage.rainmaker.checkpoints[team][0].slice();
  e.update(DT, frame);
  assert.equal(e.rule.state.checkpoint.passed[team], true);
  assert.equal(e.rule.state.carrier, null);
  assert.equal(e.rule.state.barrier.active, true, 'checkpoint drops and shields the objective');
  e.update(DT, { ...frame, barrierHits: [hit] });
  assert.equal(e.rule.state.carrier, '22');
  actor.pos = stage.rainmaker.goals[team].slice();
  e.update(DT, frame);
  for (let i = 0; i < 12; i++) e.update(DT, frame);
  assert.equal(e.winner, null);
  assert.ok(Math.abs(e.rule.state.goalHold.remaining - .3) < 1e-9);
  return wire(e.snapshot());
}

async function pair(team) {
  const events = [], next = await setup(nextHost, team, events), source = await setup(survivor, team, []);
  const challenge = next.controls.find(packet => packet.to === survivor && packet.data.k === 'ocq');
  assert.ok(challenge, 'owner clock handshake starts during native bind');
  source.net.onMessage(nextHost, challenge.data);
  const answer = source.controls.find(packet => packet.to === nextHost && packet.data.k === 'oca');
  assert.ok(answer, 'the real owner answers the receiver challenge');
  next.net.onMessage(survivor, answer.data);
  next.net.onMessage(survivor, source.sendOwnerTick());
  assert.equal(next.carrier.net.lastLife, 0, 'ordinary receiver has the surviving actor life before host migration');
  const state = seed(next.f, team);
  const snapshot = { k: 'rkstate', rk: { state, gains: [0, 0], match: epoch, host: oldHost } };
  next.net.onMessage(oldHost, snapshot);
  source.net.onMessage(oldHost, snapshot);
  assert.deepEqual(wire(next.e.snapshot()), state);
  assert.deepEqual(wire(source.e.snapshot()), state);
  next.session._control({ t:'leave', id: oldHost, host: nextHost });
  source.session._control({ t:'leave', id: oldHost, host: nextHost });
  assert.equal(next.net.isHost, true);
  assert.equal(next.match.follower, false);
  assert.equal(next.match.s3NoContest, undefined);
  assert.equal(next.carrier.remote, true);
  assert.equal(next.carrier.alive, true);
  assert.equal(next.net.rankedPose?.has('22') || false, false);
  return { next, source, state, events,
    deliver() {
      const packet = source.sendOwnerTick();
      assert.ok(packet?.a?.length, 'the surviving owner produces a normal native tick');
      next.net.onMessage(survivor, packet);
      assert.ok(next.net.rankedPose?.get('22'), 'the regular receive path admits the fresh pose');
    },
    close() { next.dispose(); source.dispose(); },
  };
}

for (const team of [0, 1]) test(`same-life team ${team} dunk waits for the surviving owner's normal pose after promotion`, async () => {
  // No delivery delay: ordinary post-election movement progresses.
  const control = await pair(team);
  try {
    control.deliver();
    for (let i = 0; i < 17; i++) control.next.tick();
    assert.equal(control.next.e.winner, null);
    control.next.tick();
    assert.equal(control.next.e.winner, team);
  } finally { control.close(); }

  const r = await pair(team);
  try {
    const before = r.state.rule.goalHold.remaining;
    for (let i = 0; i < 4; i++) {
      r.next.tick();
      assert.equal(r.next.e.winner, null);
      assert.equal(r.next.e.frame.actors.find(row => row.id === '22').alive, false, 'retaining an existing hold never changes other objective authority');
      assert.equal(r.next.e.rule.state.carrier, '22');
      assert.equal(r.next.e.rule.state.goalHold.remaining, before);
    }
    assert.equal(r.next.e.rule.state.checkpoint.passed[team], true);
    assert.equal(r.events.some(event => event.kind === 'rainmaker-drop'), false);
    r.deliver();
    for (let i = 0; i < 17; i++) r.next.tick();
    assert.equal(r.next.e.winner, null);
    r.next.tick();
    assert.equal(r.next.e.winner, team);
    assert.equal(r.next.e.counts[team], 0);
    for (let i = 0; i < 8; i++) r.next.tick();
    assert.equal(r.events.filter(event => event.kind === 'finish').length, 1, 'goal completion is committed once');
  } finally { r.close(); }
});

test('real departure still drops; live but unsupported fresh pose ends only the current hold', async () => {
  const departed = await pair(0);
  try {
    departed.next.session._control({ t:'leave', id: survivor, host: nextHost });
    assert.equal(departed.next.e.rule.state.carrier, null);
    assert.equal(departed.next.e.rule.state.goalHold, null);
    assert.equal(departed.next.e.winner, null);
    assert.equal(departed.next.e.rule.state.checkpoint.passed[0], true);
  } finally { departed.close(); }

  const unsupported = await pair(0);
  try {
    unsupported.next.tick();
    unsupported.source.carrier.pos.y = .3;
    unsupported.source.carrier.grounded = false;
    unsupported.deliver();
    unsupported.next.tick();
    assert.equal(unsupported.next.e.rule.state.carrier, '22', 'ordinary airborne carrier can keep holding');
    assert.equal(unsupported.next.e.rule.state.goalHold, null, 'no dunk without actual grounded pose');
    assert.equal(unsupported.next.e.winner, null);
  } finally { unsupported.close(); }
});

test('an accepted same-life death and a missing pose expiry never dunk or use the extrapolated proxy position', async () => {
  const { next, source, deliver, close } = await pair(1);
  try {
    next.tick();
    source.carrier.splat(null, 'water');
    deliver();
    next.tick();
    assert.equal(next.e.rule.state.carrier, null, 'accepted real death immediately ends the hold');
    assert.equal(next.e.winner, null);
    assert.deepEqual(wire(next.e.rule.state.pos), stage.rainmaker.goals[1]);
  } finally { close(); }

  const missing = await pair(1);
  try {
    const before = missing.state.rule.goalHold.remaining;
    missing.next.carrier.pos.set(25, -4, 0); // drawing proxy only, not an admitted movement sample
    for (let i = 0; i < 14; i++) {
      missing.next.tick();
      assert.equal(missing.next.e.rule.state.goalHold.remaining, before);
    }
    missing.next.tick();
    assert.equal(missing.next.e.rule.state.carrier, null);
    assert.equal(missing.next.e.winner, null);
    assert.deepEqual(wire(missing.next.e.rule.state.pos), stage.rainmaker.goals[1], 'missing data drops at the last confirmed grounded position');
    assert.equal(missing.events.findLast(event => event.kind === 'rainmaker-drop')?.reason, 'death');
    assert.equal(missing.next.e.rule.state.checkpoint.passed[1], true);
  } finally { missing.close(); }
});
