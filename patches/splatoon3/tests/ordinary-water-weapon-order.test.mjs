import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './source-fixture.mjs';

const DT = 1 / 60;
const boot = () => fixture({
  fullRuntime: true, productionComposition: true, realProjectiles: true,
  vmMathRandom: () => .4,
  extraExports: `
    export { Match } from './inkwave-public/src/game/match.js';
    export { HALYARD } from './inkwave-public/src/world/maps.js';
    export { NetMatch } from './inkwave-public/src/net/netmatch.js';
  `,
});

function play(f, { start = 20, lowerFloor = false, useWorkerClock = false, withPeer = false } = {}) {
  const { G, THREE, PLAYER } = f;
  const level = G.level = new f.Level(lowerFloor ? {
    bounds: { minX: -12, maxX: 12, minZ: -12, maxZ: 12 },
    spawnPads: [[-10, -2.2, 0], [10, -2.2, 0]], spawnBarrier: 0,
    half: [], single: [{ kind: 'box', min: [-10, -3, -10], max: [10, -2.2, 10] }],
  } : f.HALYARD);
  const [x, z] = lowerFloor ? [0, 0] : [6, -20]; // Real open water between Halyard's decks.
  G.physics = new f.Physics(level);
  G.actors = []; G.time = 0; G.projectiles.clear();
  assert.equal(level.groundHeight(x, z, PLAYER.fallDeathY + .6), lowerFloor ? -2.2 : -Infinity);
  const actor = f.make('shooter'); actor.isLocal = true;
  const enemy = withPeer ? f.make('shooter') : null;
  if (enemy) { enemy.team = 1; enemy.remote = true; enemy.nid = 'peer'; actor.nid = 'me'; actor.owner = 'view'; enemy.owner = 'owner'; }
  for (const a of G.actors) {
    a._integrate = f.Actor.prototype._integrate;
    a.character.update = () => {}; // Motion/physics/weapon code is not stubbed.
  }
  actor.spawnAt(new THREE.Vector3(x, 1.5, z), 0);
  actor.kidT = 1; actor.aimPitch = .35; actor.invuln = 0;
  if (enemy) {
    enemy.pos.set(19, 0, 15);
    actor.damage(18, enemy, 'shooter');
    assert.equal(actor.lastAttacker, enemy, 'regular recent enemy damage owns any subsequent water kill');
  }
  const match = new f.Match({ mode: 'turf', duration: 180 });
  Object.assign(match, { actors: G.actors, local: actor, state: 'playing' });
  G.match = match;
  const game = { match, s3Clock: new f.FixedClock(), rig: { mode: 'follow', target: actor } };
  G.game = game;
  // No live network. The real NetMatch proxy tick still owns the remote side;
  // a proxy without a packet is left alone, not sent through Actor.update().
  const peer = withPeer ? new f.NetMatch({
    myId: 'view', hostId: 'view', isHost: true, _members: new Set(['view', 'owner']),
    tr: { broadcast() {}, sendTo() {} },
  }, { id: 'water-fall-regression', map: 'halyard', difficulty: 'normal' }) : null;
  G.netm = null;
  peer?.bind(match);
  const events = [];
  const offFire = f.on('weapon:fire', e => { if (e.actor === actor) events.push({ event: 'fire', tick, y: actor.pos.y }); });
  const offSplat = f.on('splatted', e => {
    if (e.victim === actor) events.push({ event: 'splat', tick, y: actor.pos.y, cause: e.cause, attacker: e.attacker });
  });
  let tick = 0;
  try {
    for (tick = 1; tick <= 32; tick++) {
      actor.intent.fire = tick >= start;
      if (useWorkerClock) {
        // Same continuation step entry/options as Worker match-simulation.
        f.runSimulation(game, DT, { continuation: true, freezeInput: true, elapsed: DT, budget: 1 });
      } else {
        G.time += DT;
        match.update(DT);
      }
    }
    return { actor, enemy, events, wire: peer?.out.slice() };
  } finally {
    offFire(); offSplat(); peer?.dispose(); G.netm = null; G.game = null;
  }
}

for (const useWorkerClock of [false, true]) test(
  `ordinary shooter cannot fire in the first lethal fall tick (${useWorkerClock ? 'Worker clock' : 'normal Match'})`, async () => {
    const f = await boot();
    for (const [start, priorShotCount] of [[2, 4], [8, 3], [14, 2], [20, 1]]) {
      const { actor, events } = play(f, { start, useWorkerClock });
      const shots = events.filter(e => e.event === 'fire');
      const death = events.filter(e => e.event === 'splat');
      assert.deepEqual(death.map(e => [e.tick, e.cause]), [[28, 'water']]);
      assert.ok(death[0].y < f.PLAYER.waterY);
      assert.equal(actor.alive, false);
      assert.equal(actor.stats.deaths, 1);
      assert.equal(shots.length, priorShotCount, 'abort the below-water shot only; earlier legitimate shots remain');
      assert.ok(shots.every(s => s.tick < 28 && s.y >= f.PLAYER.fallDeathY));
    }
  });

test('ordinary above-water shots, supported lower decks and owner-only water death attribution remain legal', async () => {
  const f = await boot();
  const justBefore = play(f, { start: 19, withPeer: true });
  assert.equal(justBefore.events.filter(e => e.event === 'fire').at(-1).tick, 27);
  const death = justBefore.events.find(e => e.event === 'splat');
  assert.equal(death.tick, 28);
  assert.equal(death.attacker, justBefore.enemy);
  assert.equal(justBefore.enemy.alive, true);
  assert.equal(justBefore.actor.stats.deaths, 1);
  const waterWithPeer = play(f, { start: 20, withPeer: true });
  assert.equal(waterWithPeer.wire.filter(e => e[1] === 'p' && e[2] === 'me').length, 1,
    'only the above-water owner projectile is serialized to the network');
  assert.equal(waterWithPeer.wire.filter(e => e[1] === 'ev' && e[2] === 'splatted').length, 1);
  const supported = play(f, { lowerFloor: true });
  assert.ok(supported.events.some(e => e.event === 'fire' && e.y < f.PLAYER.fallDeathY));
  assert.ok(supported.events.every(e => e.event !== 'splat'));
  assert.equal(supported.actor.alive, true);
});
