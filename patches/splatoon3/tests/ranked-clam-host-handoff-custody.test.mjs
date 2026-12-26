import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from '../../network-replication/tests/robustness-fixture.mjs';

const f = await fixture({ productionComposition: true, includeMatch: true, includeSession: true, rankedNetwork: true, randomSeed: 42 });
const stage = { id: 'clam-handoff-custody', clams: { spawns: [], goals: [[0, 0, 20], [0, 0, -20]] } };
const DT = 1 / 60;
const floorAt = x => Math.abs(x) < 10 ? 0 : null;
const parse = value => f.parseWire(JSON.stringify(value));

function seed(count = 8) {
  const host = new f.RankedEngine('clams', stage);
  const carrier = { id: '2', team: 1, pos: [0, 0, 0], alive: true, grounded: true };
  for (let i = 0; i < count; i++) host.rule._newClam('small', null, [0, 0, 0]);
  host.setCount(0, 50);
  host.setCount(1, 70);
  host.rule.state.scoredPoints = [50, 30];
  host.update(DT, { actors: [carrier], inputs: {}, floorAt });
  assert.equal(host.rule.state.inventories['2'].power, count === 8);
  assert.equal(host.rule.state.inventories['2'].small, count === 8 ? 0 : count);
  return host.snapshot();
}

function rig(count = 8) {
  const { G } = f;
  f.clock.set(1000); G.time = 1000;
  G.level.spawnPads = [{ x: 0, y: 0, z: -40 }, { x: 0, y: 0, z: 40 }];
  const session = f.makeSession('me', 'p2');
  session._subs = new Map();
  session.state = 'match';
  session.lobby = { mode: 'clams', map: 'tidewater', players: [
    { id: 'me', name: 'New', team: 1 }, { id: 'p2', name: 'Old', team: 0 }, { id: 'p3', name: 'Carrier', team: 1 },
  ] };
  const sent = [];
  session.tr.broadcast = d => { sent.push(parse(d)); return true; };
  session.tr.sendTo = () => true;
  const nm = f.makeNetMatch(session, { id: 'clam-handoff', mode: 'clams', map: 'tidewater' });
  session.match = nm;
  const local = f.makeActor({ nid: 0, owner: 'me', remote: false, team: 1, roller: false });
  const old = f.makeActor({ nid: 1, owner: 'p2', remote: true, team: 0, roller: false });
  const carrier = f.makeActor({ nid: 2, owner: 'p3', remote: true, team: 1, roller: false });
  local.pos.set(.6, 0, 0); old.pos.set(0, 0, -8); carrier.pos.set(0, 0, 0);
  local.grounded = old.grounded = carrier.grounded = true;
  const m = G.match = f.bind(nm, [local, old, carrier]);
  Object.assign(m, { mode: 'clams', local, follower: true, ranked: new f.RankedEngine('clams', stage),
    rankedWorld: { floorAt, blocked: () => false, update() {} }, rankedGains: [0, 0], rankedBarrierHits: [] });
  const state = seed(count);
  nm.onMessage('p2', parse({ k: 'rkstate', rk: { match: nm.cfg.id, host: 'p2', state, gains: [0, 0] } }));
  const e = m.ranked, rule = e.rule;
  assert.equal(e.revision, state.revision, 'authentic former-host snapshot was accepted');
  assert.equal(rule.state.inventories['2'].power, count === 8);
  const promote = () => {
    session._control({ t: 'leave', id: 'p2', host: 'me' });
    assert.equal(session.isHost, true); assert.equal(m.follower, false);
    assert.equal(carrier.owner, 'p3'); assert.equal(carrier.alive, true);
    assert.equal(nm.rankedPose?.has('2') ?? false, false);
    assert.ok(sent.some(d => d.k === 'rkstate' && d.rk.state.revision === state.revision));
  };
  const tick = (time = DT) => {
    f.clock.advance(time); G.time += time;
    const frame = f.buildFrame(m, f);
    e.update(DT, frame);
    return frame.actors.find(a => a.id === '2');
  };
  const receive = ({ throwing = false, x = 0 } = {}) => {
    const ts = f.clock.now();
    const seq = Math.round(ts * 60);
    const a = f.packActor(carrier, { x, y: 0, z: 0, f: 17 });
    nm.onMessage('p3', parse({ k: 't', ts, r: 2, u: seq, l: { 2: 0 }, a: [a],
      rki: { match: nm.cfg.id, id: '2', seq, fire: false, throw: throwing, aim: [0, 0, 1],
        special: null, specialDeployed: false, clamDrop: 0 } }));
    assert.ok(nm.rankedPose?.has('2'), 'normal surviving peer sample is admitted');
  };
  return { session, nm, carrier, e, rule, promote, tick, receive, dispose: () => nm.dispose() };
}

for (const count of [4, 8]) test('a surviving peer keeps its already-owned clams across a normal host migration: ' + count, () => {
  const r = rig(count);
  try {
    r.promote();
    // The next genuinely-owned position has not reached the new host.
    assert.equal(r.tick().alive, false, 'unknown pose earns no objective authority');
    assert.equal(r.rule.state.inventories['2'].power, count === 8);
    assert.equal(r.rule.state.inventories['2'].small, count === 8 ? 0 : count);
    assert.equal(r.rule.state.inventories['0'].power, false);
    assert.equal(r.rule.state.inventories['0'].small, 0);
    assert.equal(r.e.events.some(e => e.kind === 'clam-drop'), false);
    assert.equal(r.rule.state.clams.length, 0);
    r.receive({ throwing: true });
    assert.equal(r.tick().alive, true);
    assert.ok(r.e.events.some(e => e.kind === 'clam-throw' && e.actor === '2'));
  } finally { r.dispose(); }
});

test('a genuine carrier death or departure is processed even inside promotion grace', () => {
  for (const depart of [false, true]) {
    const r = rig();
    try {
      r.promote(); r.tick();
      assert.equal(r.rule.state.inventories['2'].power, true);
      r.carrier.pos.set(15, -2, 0); // unadmitted proxy interpolation is not a drop origin
      if (depart) r.session._control({ t: 'leave', id: 'p3', host: 'me' });
      else r.nm._remoteSplat(r.carrier, null, 'weapon');
      r.tick();
      const drops = r.e.events.filter(e => e.kind === 'clam-drop' && e.actor === '2');
      assert.equal(drops.length, 1);
      assert.deepEqual([...drops[0].pos], [0, 0, 0], 'drop at the last confirmed position, not the visual proxy');
      assert.equal(r.rule.state.inventories['2']?.power ?? false, false);
    } finally { r.dispose(); }
  }
});

test('stalled pose admission has a short finite limit and cannot create a score or adopt interpolated coordinates', () => {
  const r = rig();
  try {
    r.promote(); r.carrier.pos.set(15, -2, 0); // a newer rendered interpolation is not promoted to objective authority
    for (let i = 0; i < 14; i++) r.tick();
    assert.equal(r.rule.state.inventories['2'].power, true);
    assert.deepEqual([...r.rule.state.actorPositions['2']], [0, 0, 0], 'keep the last accepted custody position');
    assert.deepEqual([...r.e.counts], [50, 70]);
    r.tick(); // the 15th fixed tick reaches the quarter-second boundary
    assert.equal(r.rule.state.inventories['2'].power, false);
    const drops = r.e.events.filter(e => e.kind === 'clam-drop' && e.actor === '2');
    assert.equal(drops.length, 1);
    assert.deepEqual([...drops[0].pos], [0, 0, 0], 'drop at the last confirmed position, not the visual proxy');
    assert.deepEqual([...r.rule.state.actorPositions['2']], [0, 0, 0]);
    assert.deepEqual([...r.e.counts], [50, 70]);
  } finally { r.dispose(); }
});
