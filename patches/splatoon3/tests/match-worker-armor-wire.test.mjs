import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import { fixture } from './source-fixture.mjs';

// Exercise the production frame/onmessage code and the real clone/transfer.
// Only the scheduler is stubbed: the Actor, damage and armor are computed in
// the composed realm before each reply. No WebGL or game audio is needed.
const workerSource = readFileSync(new URL('../runtime/match-simulation.mjs', import.meta.url), 'utf8');
const replyHandlers = workerSource.slice(workerSource.indexOf('function actorFields('))
  .replace('export function listen()', 'function listen()') + '\nlisten();';

async function setup() {
  const f = await fixture({
    productionComposition: true, realProjectiles: true,
    extraExports: `
      export { installRespawnLifecycle, advanceSpawnProtection } from './patches/splatoon3/runtime/respawn-lifecycle.mjs';
      export { kitTrizookaApplyHit } from './patches/splatoon3/runtime/trizooka-collision.mjs';
      export { fields, dirtyCells, trackShots, wallDropView } from './patches/splatoon3/runtime/match-bridge.mjs';
    `,
  });
  const { G, THREE } = f;
  f.installRespawnLifecycle(f, f.profile);
  G.level = new f.Level({
    bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
    spawnPads: [[0, 2.2, 0], [0, 2.2, 18]],
    spawnBarrier: 4.2,
    single: [{ kind: 'box', min: [-6, -1, -12], max: [6, 0, 12] }], half: [],
  });
  G.physics = new f.Physics(G.level);
  const attacker = f.make(), victim = f.make();
  attacker.team = 1;
  victim.slot = 0;
  for (const { character } of G.actors) {
    character.root = new THREE.Object3D();
    character.setVisible = function (visible) { this.visible = this.root.visible = visible; };
  }
  Object.assign(G.match, { mode: 'turf', opts: {}, actors: G.actors, local: victim, state: 'playing', stateT: 100, time: 80 });
  G.rig = { yaw: 0, pitch: 0 };
  G.input = {};
  Object.assign(G.paint, { _workerDirty: new Set(), grid: new Uint8Array(1), counts: [0, 0], clock: 1, version: 0 });
  victim.splat(attacker);
  victim.respawn();
  assert.equal(victim.s3.squidSpawn.phase, 'aim');
  victim.intent.fire = true;
  f.tick(victim);
  victim.intent.fire = false;
  assert.equal(victim.s3.squidSpawn.phase, 'flight');

  const { port1, port2 } = new MessageChannel();
  const receive = () => receiveMessageOnPort(port2)?.message;
  const self = { postMessage: (...args) => port1.postMessage(...args) };
  const { fields, dirtyCells, trackShots, wallDropView } = f;
  runInNewContext(replyHandlers, {
    G, events: [], wakes: new Map(), deadline: null, verify: false, step() {},
    beginAtlas() {}, finishAtlas: () => new Float64Array(), resetAtlas() {},
    self, fields, dirtyCells, shotId: trackShots(G.projectiles), wallDropView,
  });
  assert.equal(receive()?.type, 'boot');
  const reply = async (id) => {
    await self.onmessage({ data: { type: 'step', id, count: 1 } });
    const result = receive();
    assert.equal(result?.type, 'frame', result?.message);
    assert.equal(result.id, id);
    return result.actors[1];
  };
  const land = () => {
    for (let i = 0; i < 90 && victim.s3.squidSpawn; i++) f.tick(victim);
    assert.equal(victim.s3.squidSpawn, undefined);
    assert.equal(victim.invuln, 0);
    assert(victim.s3.spawnArmor.remaining > 0);
  };
  const close = () => { port1.close(); port2.close(); };
  return { f, victim, attacker, land, reply, close };
}

test('grouped Trizooka hits during spawn armor clone safely without disturbing the same action ledger', async (t) => {
  const { f, victim, attacker, land, reply, close } = await setup();
  t.after(close);
  const action = { wid: 'trizooka', damageOwner: true, owner: attacker, s3TrizookaVolleyDamage: new WeakMap() };
  const directOrSplash = damage => f.kitTrizookaApplyHit(f.G.projectiles, action, victim, damage);
  directOrSplash(53);
  assert.equal(action.s3TrizookaVolleyDamage.has(victim), false, 'flight invulnerability rejects the hit');
  assert.equal((await reply(1)).spawn.phase, 'flight');
  land();
  const unhit = await reply(2);
  const startingTime = unhit.armor.remaining;
  assert.equal(unhit.armor.hp, f.profile.spawnArmor.hp);
  assert.equal(unhit.armor.breakRemaining, null);
  directOrSplash(53);
  const ledger = victim.s3.spawnArmor.groupPenetration;
  assert(ledger?.has(attacker));
  const first = await reply(3);
  assert.deepEqual(first.armor, { hp: 0, remaining: startingTime, breakRemaining: f.profile.spawnArmor.breakDelay });
  assert.equal(first.body.hp, 100);
  directOrSplash(120);
  const next = await reply(4);
  assert.deepEqual(next.armor, first.armor);
  assert.equal(victim.s3.spawnArmor.groupPenetration, ledger);
  assert.equal(victim.hp, 80, 'the 100 HP absorption threshold applies once across the two contacts');
  assert.equal(next.body.hp, victim.hp);
  for (let i = 0; i < 30; i++) f.advanceSpawnProtection(victim, 1 / 60);
  assert.equal((await reply(5)).armor, null);
});

test('normal damage, expiry, splat and re-entry still report the armor clock and absence', async (t) => {
  const { f, victim, attacker, land, reply, close } = await setup();
  t.after(close);
  assert.equal((await reply(1)).armor.hp, f.profile.spawnArmor.hp);
  land();
  f.G.projectiles.applyHit(attacker, victim, 10, 'shooter');
  assert.equal(victim.s3.spawnArmor.groupPenetration, undefined);
  assert.equal((await reply(2)).armor.hp, f.profile.spawnArmor.hp - 10);
  victim.splat(attacker);
  assert.equal((await reply(3)).armor, null);
  victim.respawn();
  const next = await reply(4);
  assert.equal(next.spawn.phase, 'aim');
  assert.equal(next.armor, null, 'the next life has no armor until launch');
});
