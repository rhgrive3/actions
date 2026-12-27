import test from 'node:test';
import assert from 'node:assert/strict';
import { RankedEngine } from '../runtime/ranked/engine.mjs';
import { installRankedNetwork } from '../runtime/ranked/network.mjs';

const stage = {
  id: 'power-clam-goal-provenance',
  clams: { spawns: [], goals: [[0, 0, 4], [0, 0, -4]], goalRadius: .65 },
};
const direction = team => team === 0 ? 1 : -1;
const actor = (team, z, y = 0, id = 'holder') => ({
  id, team, pos: [0, y, z * direction(team)], alive: true, grounded: y === 0,
});
const frame = (actors, { lower = false, inputs = {} } = {}) => ({
  actors, inputs, fallDeathY: -5, blocked: () => false,
  floorAt: (_, z, height) => Math.abs(z) <= 2.75 && height >= 0
    ? 0 : lower && height >= -2 ? -2 : null,
});

function acquire(engine, player, dt, count = 8) {
  for (let i = 0; i < count; i++) engine.rule._newClam('small', null, player.pos);
  engine.update(dt, frame([player]));
  assert.deepEqual(engine.rule.state.inventories[player.id], {
    team: player.team, small: count % 8, power: count === 8,
  });
}

function aimedThrow(engine, player, dt, actors = [player], passTo = null) {
  const input = { throw: true, aim: [0, 0, direction(player.team)], passTo };
  engine.update(dt, frame(actors, { inputs: { [player.id]: input } }));
}

function openByThrow(host, player, dt) {
  acquire(host, player, dt);
  aimedThrow(host, player, dt);
  advanceUntil(host, dt, frame([player]), () => host.rule.state.baskets[player.team].barrierOpen);
  assert.equal(host.counts[player.team], 80);
}

function advanceUntil(engine, dt, state, ready, seconds = 4) {
  for (let i = 0; i < Math.ceil(seconds / dt) && !ready(); i++) engine.update(dt, state);
  assert.ok(ready(), 'the ordinary engine ticks must reach the expected state');
}

function follower() {
  const delivered = [];
  class NetMatch {
    myId = 'guest'; s = { hostId: 'host', isHost: false }; cfg = { id: 'clam-match' };
    match = { mode: 'clams', state: 'playing', follower: true, actors: [], rankedGains: [0, 0],
      ranked: new RankedEngine('clams', stage),
      playRankedEvents: (events, visualOnly) => delivered.push({ events, visualOnly }) };
    get isHost() { return this.s.isHost; }
    _sendNow() {} _sendTick() {} onMessage() {} hostClock() {} onLeave() {} dispose() {}
  }
  const G = { time: 0 };
  installRankedNetwork({ NetMatch, G, emit() {} });
  const nm = G.netm = new NetMatch();
  return { nm, delivered, engine: nm.match.ranked };
}

function acceptHostState(guest, host) {
  // JSON round-trip independently checks the same state that travels over the
  // wire. A promoted client must decide the subsequent goal the same way.
  const state = JSON.parse(JSON.stringify(host.snapshot()));
  guest.nm.onMessage('host', { k: 'rkstate', rk: { match: 'clam-match', host: 'host', state, gains: [0, 0] } });
  assert.deepEqual(guest.engine.snapshot(), state);
}

for (const hz of [30, 60, 120]) for (const team of [0, 1]) {
  const dt = 1 / hz;
  for (const kind of ['death over void', 'death over lower floor', 'leave', 'forced ejection']) {
    test(`${kind} in goal volume cannot consume a passive Power Clam, ${hz}Hz/team${team}`, () => {
      const host = new RankedEngine('clams', stage), rule = host.rule;
      const holder = actor(team, 2);
      acquire(host, holder, dt);
      holder.pos[1] = 2;
      holder.pos[2] = 4 * direction(team);
      holder.grounded = false;
      const lower = kind !== 'death over void';
      if (kind === 'leave') {
        host.update(dt, frame([holder], { lower }));
        rule.removeActor(holder.id);
      } else if (kind === 'forced ejection') {
        holder.clamDrop = 1;
        holder.special = 'krakenRoyale';
      } else holder.alive = false;

      host.update(dt, frame(kind === 'leave' ? [] : [holder], {
        lower, inputs: holder.alive ? {} : { [holder.id]: { throw: true, aim: [0, 0, direction(team)] } },
      }));
      assert.equal(rule.state.inventories[holder.id]?.power ?? false, false);
      assert.equal(rule.state.baskets[team].pendingBreak, null, 'a fall is not a scoring throw');
      assert.equal(rule.state.clams.length, 1, 'the basket must not consume the dropped clam');
      assert.equal(rule.state.clams[0].grounded, false, 'a lower deck is not immediate support');
      assert.ok(!Object.hasOwn(rule.state.clams[0], 'passTo'));
      const drop = host.events.find(event => event.kind === 'clam-drop');
      assert.equal(drop.clamKind, 'power');
      assert.equal(drop.pos[1], 2, 'the drop originates at the actual height');

      const guest = follower();
      acceptHostState(guest, host);
      const noActors = frame([], { lower });
      advanceUntil(host, dt, noActors, () => lower ? rule.state.clams[0]?.grounded : rule.state.clams.length === 0);
      advanceUntil(guest.engine, dt, noActors, () => lower ? guest.engine.rule.state.clams[0]?.grounded : guest.engine.rule.state.clams.length === 0);
      assert.deepEqual(guest.engine.snapshot(), host.snapshot(), 'promoted host continues the same landing or loss');
      assert.deepEqual(host.counts, [100, 100]);
      assert.ok(host.events.every(event => !['clam-throw', 'clam-barrier-drill', 'clam-score'].includes(event.kind)));
      if (lower) assert.equal(rule.state.clams[0].pos[1], -2);
      else assert.ok(host.events.some(event => event.kind === 'clam-lost'));
    });
  }

  test(`a genuine Power Clam throw scores after the thrower dies and authority moves, ${hz}Hz/team${team}`, () => {
    const host = new RankedEngine('clams', stage);
    const holder = actor(team, 2);
    acquire(host, holder, dt);
    host.update(dt, frame([holder], { inputs: { [holder.id]: { throw: true, aim: [0, 0, direction(team)] } } }));
    assert.equal(host.rule.state.clams.length, 1, 'the projectile has not yet hit');
    assert.equal(host.rule.state.clams[0].passTo, null, 'an aimed throw is not an aimed pass');
    assert.equal(host.events.filter(event => event.kind === 'clam-throw').length, 1);
    const guest = follower(), before = guest.engine.snapshot();
    const thrown = host.events.filter(event => event.kind === 'clam-throw');
    const packet = { k: 'rkevent', match: 'clam-match', seq: 1, events: thrown };
    guest.nm.onMessage('host', packet);
    guest.nm.onMessage('host', packet);
    assert.deepEqual(guest.delivered, [{ events: thrown, visualOnly: true }]);
    assert.deepEqual(guest.engine.snapshot(), before, 'a read-only presentation event cannot score');
    acceptHostState(guest, host);
    holder.alive = false;
    advanceUntil(host, dt, frame([holder]), () => host.counts[team] !== 100);
    advanceUntil(guest.engine, dt, frame([holder]), () => guest.engine.counts[team] !== 100);
    assert.deepEqual(guest.engine.snapshot(), host.snapshot());
    assert.equal(host.counts[team], 80);
    assert.equal(host.events.filter(event => event.kind === 'clam-barrier-drill').length, 1);
    assert.equal(host.events.filter(event => event.kind === 'clam-score').length, 1);
    assert.equal(host.events.filter(event => event.kind === 'clam-drop').length, 0);
  });

  test(`an open basket still rejects a drop but accepts a genuine targeted throw, ${hz}Hz/team${team}`, () => {
    const host = new RankedEngine('clams', stage);
    const holder = actor(team, 2);
    acquire(host, holder, dt);
    const basket = host.rule.state.baskets[team];
    basket.barrierOpen = true;
    basket.openTimer = 10;
    holder.pos = [0, 2, 4 * direction(team)];
    holder.alive = holder.grounded = false;
    host.update(dt, frame([holder]));
    assert.equal(host.counts[team], 100, 'absence of a barrier does not turn a fall into a throw');
    assert.equal(host.rule.state.clams.length, 1);
    const sender = actor(team, 2, 0, 'sender'), receiver = actor(team, 6, 0, 'receiver');
    acquire(host, sender, dt);
    host.update(dt, frame([sender, receiver], { inputs: { sender: { throw: true, passTo: receiver.id } } }));
    assert.equal(host.rule.state.clams.find(clam => clam.thrower === sender.id)?.passTo, receiver.id);
    advanceUntil(host, dt, frame([sender, receiver]), () => host.counts[team] !== 100);
    assert.equal(host.counts[team], 80);
    assert.equal(host.events.filter(event => event.kind === 'clam-score').length, 1);
  });

  test(`an ally can pick up a recovered drop and score by throwing it, ${hz}Hz/team${team}`, () => {
    const host = new RankedEngine('clams', stage), holder = actor(team, 2);
    acquire(host, holder, dt);
    holder.pos[1] = 2;
    holder.pos[2] = 4 * direction(team);
    holder.alive = false;
    holder.grounded = false;
    const falling = frame([holder], { lower: true });
    advanceUntil(host, dt, falling, () => host.rule.state.clams[0]?.grounded);
    const ally = actor(team, 4, -2, 'ally');
    host.update(dt, frame([ally], { lower: true }));
    assert.equal(host.rule.state.inventories.ally.power, true);
    assert.deepEqual(host.counts, [100, 100]);
    ally.pos = [0, 0, 2 * direction(team)]; // Return to the throwing position.
    ally.grounded = true;
    host.update(dt, frame([ally], { inputs: { ally: { throw: true, aim: [0, 0, direction(team)] } } }));
    advanceUntil(host, dt, frame([ally]), () => host.counts[team] !== 100);
    assert.equal(host.counts[team], 80);
    assert.equal(host.events.filter(event => event.kind === 'clam-drop').length, 1);
    assert.equal(host.events.filter(event => event.kind === 'clam-throw').length, 1);
  });

  test(`small clams ejected inside a genuinely opened basket remain unscored, ${hz}Hz/team${team}`, () => {
    for (const count of [1, 7]) {
      const host = new RankedEngine('clams', stage);
      const holder = actor(team, 2);
      openByThrow(host, holder, dt);
      acquire(host, holder, dt, count);
      holder.pos = [0, .55, 4 * direction(team)];
      holder.grounded = false;
      holder.clamDrop = 1;
      holder.special = 'krakenRoyale';
      const ejectFrame = frame([holder], { lower: true });
      host.update(dt, ejectFrame);
      assert.equal(host.counts[team], 80, 'forced inventory loss must not score');
      assert.equal(host.rule.state.inventories[holder.id].small, 0);
      assert.equal(host.rule.state.clams.length, count);
      assert.ok(host.rule.state.clams.every(clam => clam.kind === 'small' && clam.thrower === holder.id
        && clam.ownerTeam === team && !Object.hasOwn(clam, 'passTo')));
      const guest = follower();
      acceptHostState(guest, host);
      for (let i = 0; i < hz / 2; i++) {
        host.update(dt, ejectFrame);
        guest.engine.update(dt, ejectFrame);
      }
      assert.deepEqual(guest.engine.snapshot(), host.snapshot());
      assert.equal(host.counts[team], 80, 'air time and host handoff do not turn ejection into a throw');
      assert.equal(host.events.filter(event => event.kind === 'clam-throw').length, 1);
      assert.equal(host.events.filter(event => event.kind === 'clam-score').length, 1);
    }
  });

  test(`a genuine small throw still bounces off a closed basket, ${hz}Hz/team${team}`, () => {
    const host = new RankedEngine('clams', stage), thrower = actor(team, 2);
    acquire(host, thrower, dt, 1);
    aimedThrow(host, thrower, dt);
    const clam = host.rule.state.clams[0];
    assert.ok(Object.hasOwn(clam, 'passTo'));
    assert.equal(clam.passTo, null);
    advanceUntil(host, dt, frame([thrower]), () => host.events.some(event => event.kind === 'clam-goal-blocked'));
    assert.ok(host.events.some(event => event.kind === 'clam-goal-blocked' && event.reason === 'barrier'));
    assert.equal(host.counts[team], 100);
    assert.equal(clam.bounces, 1);
    assert.ok(clam.velocity[2] * direction(team) < 0);
  });

  test(`an open basket scores a genuine small throw across the host-state transfer, ${hz}Hz/team${team}`, () => {
    const host = new RankedEngine('clams', stage), thrower = actor(team, 2);
    openByThrow(host, thrower, dt);
    acquire(host, thrower, dt, 1);
    aimedThrow(host, thrower, dt);
    const guest = follower();
    acceptHostState(guest, host);
    const transferred = guest.engine.rule.state.clams[0];
    assert.ok(Object.hasOwn(transferred, 'passTo'));
    assert.equal(transferred.passTo, null);
    thrower.alive = false;
    const next = frame([thrower]);
    advanceUntil(host, dt, next, () => host.counts[team] !== 80);
    advanceUntil(guest.engine, dt, next, () => guest.engine.counts[team] !== 80);
    assert.deepEqual(guest.engine.snapshot(), host.snapshot());
    assert.equal(host.counts[team], 77);
    assert.equal(host.events.findLast(event => event.kind === 'clam-score').clamKind, 'small');
  });

  test(`a targeted small pass can still be caught and rethrown through the open goal, ${hz}Hz/team${team}`, () => {
    const host = new RankedEngine('clams', stage);
    const thrower = actor(team, 2), receiver = actor(team, 2, 0, 'receiver');
    openByThrow(host, thrower, dt);
    thrower.pos[2] = 0;
    acquire(host, thrower, dt, 1);
    aimedThrow(host, thrower, dt, [thrower, receiver], receiver.id);
    assert.equal(host.rule.state.clams[0].passTo, receiver.id);
    const next = frame([thrower, receiver]);
    advanceUntil(host, dt, next, () => host.rule.state.inventories.receiver?.small === 1);
    assert.equal(host.counts[team], 80);
    assert.equal(host.rule.state.clams.length, 0);
    assert.ok(host.events.some(event => event.kind === 'clam-pass' && event.actor === receiver.id));
    aimedThrow(host, receiver, dt, [thrower, receiver]);
    advanceUntil(host, dt, next, () => host.counts[team] !== 80);
    assert.equal(host.counts[team], 77);
  });
}
