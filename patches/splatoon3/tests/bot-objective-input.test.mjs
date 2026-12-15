import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture, STEP } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { botSafeRankedFire } from '../runtime/bot-turf-paint.mjs';
import { installRankedCombat } from '../runtime/ranked/combat.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';

function spawn(f, id, z = 0) {
  const { G } = f;
  G.actors.length = 0;
  G.projectiles.clear();
  G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
  const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, z], id);
  a.special = 0;
  a.nid = '0:0';
  return a;
}

function step(f, a, i, dt = STEP) {
  f.G.time = i * dt;
  a.bot.update(dt);
  stabilizeBotForm(a, dt, !!a.bot._nativeTraversalHandled, f.G);
  a.update(dt);
  f.G.projectiles.update(dt);
  f.G.paint.advanceSimulation(dt);
}

test('paint Dualies clear a one-metre ledge without converting the navigation hop into a roll', async () => {
  const f = await makeBotSpecialFixture(), { G, THREE } = f;
  G.level = new f.Level({
    bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 20 },
    spawnPads: [[-8, 0, -8], [8, 1, 18]], spawnBarrier: 0, half: [],
    single: [{ kind: 'box', min: [-10, -1, -10], max: [10, 0, 20] },
      { kind: 'box', min: [-10, 0, 1], max: [10, 1, 20] }],
  });
  G.physics = new f.Physics(G.level);
  G.nav = new f.NavGraph(G.level, G.physics);
  let dodges = 0;
  f.on('weapon:dodge', () => dodges++);
  for (const id of ['dualies', 's3-maneuver-dual', 's3-maneuver-short', 's3-maneuver-stepper', 's3-maneuver-long', 's3-maneuver-gallon']) {
    const a = spawn(f, id, -1.8);
    const b = a.bot = new f.BotBrain(a);
    b.think = b.bombCd = b.dodgeCd = b.goalTimer = 100;
    assert.ok(b._pathTo(new THREE.Vector3(0, 1, 12), .6));
    assert.ok(b.path.some((n, i) => i && G.nav.edgeType(b.path[i - 1], n) === 'jump'));
    b.repath = 100;
    for (let i = 0; i < 90; i++) step(f, a, i);
    assert.equal(dodges, 0, id);
    assert.ok(a.s3JumpSerial > 0 && a.pos.z > 1 && a.pos.y >= .99, id);
  }

  // A deliberate jump+fire present BEFORE the navigation tail stays a dodge.
  for (const id of ['dualies', 's3-maneuver-long']) {
    const a = spawn(f, id, -3), b = a.bot = new f.BotBrain(a);
    b.mvMag = 1; b.mvYaw = 0;
    a.intent.fire = a.intent.jump = true;
    const before = dodges;
    b._tail(STEP, new THREE.Vector3(0, 0, 1), 0, -.12, 6, true);
    a.update(STEP);
    assert.equal(dodges, before + 1, id);
  }
});

test('empty tower defense saves ink; moving fire intent and low-ink admission remain correct', async () => {
  const f = await makeBotSpecialFixture(), { G } = f;
  let fires = 0;
  f.on('weapon:fire', () => fires++);
  for (const id of ['roller', 's3-roller-wide']) {
    const a = spawn(f, id), b = f.brain(a);
    Object.assign(a.ground, { hit: true, block: 0 });
    G.match.rankedWorld = { towerBlockId: 0 };
    G.match.mode = 'tower';
    G.match.ranked = { mode: 'tower', frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 0, 0] }], inputs: {} },
      rule: { state: { tower: { x: 0, y: 0, z: 0 } }, botGoal: () => ({ action: 'defend', pos: [0, 0, 0], aim: [0, .85, 4] }) } };
    fires = 0;
    for (let i = 0; i < 180; i++) {
      step(f, a, i);
      assert.equal(b.mode, 'ranked');
      assert.equal(a.intent.move.lengthSq(), 0);
      assert.equal(a.weaponRunner.rolling, false);
    }
    assert.equal(fires, 0, id);
    for (let i = 0; i < 3; i++) {
      botSafeRankedFire(b, a, STEP, 1, { x: 1, z: 0 });
      assert.equal(a.intent.fire, true);
    }
    botSafeRankedFire(b, a, STEP, 0, { x: 0, z: 0 });
    assert.equal(a.intent.fire, false);
  }
});

test('LACT short fan reaches the nearby shield; far and single-target shots still charge', async () => {
  const f = await makeBotSpecialFixture(), { G, THREE } = f;
  installRankedCombat(f.installedRuntime);
  const a = spawn(f, 's3-stringer-short'), b = f.brain(a), r = a.weaponRunner;
  f.aim(a, b, new THREE.Vector3(0, 0, 5));
  G.match.rankedBarrierHits = [];
  G.match.mode = 'rainmaker';
  G.match.ranked = { mode: 'rainmaker', frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 0, 0] }], inputs: {} },
    rule: { state: { barrier: { active: true, balance: 0, max: 1000 }, pos: [0, 0, 5], carrier: null },
      botGoal: () => ({ action: 'barrier', pos: [0, 0, 5], aim: [0, 0, 5] }) } };
  assert.ok(b.chargeRelease >= .95);
  for (let i = 0; i < 60; i++) step(f, a, i);
  assert.ok(G.match.rankedBarrierHits.reduce((total, hit) => total + hit.damage, 0) >= 270);
  r.charging = true; r.charge = .25;
  for (const [distance, hold] of [[undefined, true], [11, true], [5, false]]) {
    botSafeRankedFire(b, a, STEP, 1, a.intent.move, distance);
    assert.equal(a.intent.fire, hold);
  }
});


test('hidden airborne sightings finish on their support floor, not beneath a real upper deck', async () => {
  const f = await makeBotSpecialFixture(), { G } = f;
  const a = spawn(f, 'shooter'), b = f.brain(a);
  a.grounded = true;
  b.lastSeenPos.set(0, 1.2, 0);
  assert.equal(b._reachedLastSeen(), true, 'airborne sighting on flat floor');
  b.lastSeenPos.set(0, 5.8, 29.5);
  a.pos.set(0, 0, 28.8);
  assert.equal(b._reachedLastSeen(), false, 'do not abandon a real upper platform from below');
  a.pos.set(0, 5, 29.5);
  assert.equal(b._reachedLastSeen(), true, 'airborne sighting above upper support');
  // The centre is beyond the block edge but the real foot ring touches it.
  b.lastSeenPos.set(0, 5.1, 28.9);
  assert.equal(G.level.groundHeight(0, 28.9, 5.15), 0);
  a.pos.set(0, 0, 28.8);
  assert.equal(b._reachedLastSeen(), false, 'do not abandon an overhanging upper-deck sighting');
  b.lastSeenPos.set(0, 5.8, 28.9);
  a.pos.set(0, 5, 28.9);
  assert.equal(b._reachedLastSeen(), true, 'arrival at the same ledge support');
  a.pos.set(0, 0, 0);
  b.lastSeenPos.set(0, 1.2, 0);
  const enemy = f.make('trizooka', 1, [0, 1.2, 0]);
  b.target = enemy; b.hasLastSeen = true; b.seeTimer = .8; b.think = 100;
  b.update(STEP);
  assert.equal(b.target, null);
  assert.equal(b.mode, 'paint');
});

test('hidden pursuit uses the sighted form at a grate edge, not the live enemy form', async () => {
  const f = await makeBotSpecialFixture(), { G } = f;
  const a = spawn(f, 'shooter'), b = f.brain(a);
  G.level = new f.Level({
    bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 20 },
    spawnPads: [[-8, 0, -8], [8, 0, 18]], spawnBarrier: 0, half: [],
    single: [{ kind: 'box', min: [-10, -1, -10], max: [10, 0, 20] },
      { kind: 'box', grate: true, min: [-3, 4.2, 1], max: [3, 4.8, 5] }],
  });
  G.physics = new f.Physics(G.level);
  a.grounded = true;
  a.pos.set(0, 0, .9);
  b.lastSeenPos.set(0, 5.6, .9);
  b.hasLastSeen = true; b.seeTimer = .8;
  b.target = { get form() { throw new Error('hidden live form must not be read'); } };
  assert.equal(G.level.groundHeight(0, .9, 5.65), 0);
  b._lastSeenForm = 'kid';
  assert.equal(b._reachedLastSeen(), false, 'human sighting can land on the grate');
  b._lastSeenForm = 'squid';
  assert.equal(b._reachedLastSeen(), true, 'squid sighting passes through the grate');
  a.pos.set(0, 4.8, .9);
  b._lastSeenForm = 'kid';
  assert.equal(b._reachedLastSeen(), true, 'human arrival on the grate');
  b._lastSeenForm = 'squid';
  assert.equal(b._reachedLastSeen(), false, 'grate cannot count as squid support');
});

test('a confirmed sighting freezes position and form until another perception pass', async () => {
  const f = await makeBotSpecialFixture(), { G } = f;
  const a = spawn(f, 'shooter'), b = f.brain(a);
  const enemy = f.make('trizooka', 1, [0, 0, 5]);
  enemy.form = 'squid';
  const los = G.physics.los.bind(G.physics);
  G.physics.los = () => true;
  b._perceive();
  assert.equal(b.target, enemy);
  assert.equal(b._lastSeenForm, 'squid');
  assert.equal(b.lastSeenPos.z, 5);
  enemy.form = 'kid';
  enemy.pos.z = 6;
  G.physics.los = () => false;
  b.think = 100;
  b.update(STEP);
  assert.equal(b._lastSeenForm, 'squid', 'inter-perception form stays frozen');
  assert.equal(b.lastSeenPos.z, 5, 'inter-perception position stays frozen');
  b._perceive();
  assert.equal(b._lastSeenForm, 'squid', 'failed LOS cannot overwrite form');
  assert.equal(b.lastSeenPos.z, 5);
  G.physics.los = () => true;
  b._perceive();
  assert.equal(b._lastSeenForm, 'kid', 'new visible sighting refreshes form');
  assert.equal(b.lastSeenPos.z, 6);
  G.physics.los = los;
});

test('ranked shield steering admits paid R-PEN rounds at zero ink only while loaded', async () => {
  const f = await makeBotSpecialFixture(), { G, THREE } = f;
  installRankedCombat(f.installedRuntime);
  const a = spawn(f, 's3-charger-pencil'), b = f.brain(a), r = a.weaponRunner;
  f.aim(a, b, new THREE.Vector3(0, 0, 5));
  G.match.mode = 'rainmaker';
  G.match.rankedBarrierHits = [];
  G.match.ranked = { mode: 'rainmaker', frame: { actors: [{ id: '0:0', team: 0, alive: true, pos: [0, 0, 0] }], inputs: {} },
    rule: { state: { barrier: { active: true, balance: 0, max: 1000 }, pos: [0, 0, 5], carrier: null },
      botGoal: () => ({ action: 'barrier', pos: [0, 0, 5], aim: [0, 0, 5] }) } };
  // The catalog owner allocates its state on the first real runner update.
  a.intent.fire = a.intent.sub = a.intent.squid = false;
  a.update(STEP);
  assert.ok(r.catalogState, 'real catalog state initialized');
  a.ink = 0;
  r.catalogState.rounds = 4;
  r.catalogState.pending = null;
  r.cooldown = 0;
  b._rankedSafePrevFire = false;
  b.update(STEP);
  assert.equal(a.intent.fire, true, 'paid magazine can request a shot without ink');
  r.catalogState.rounds = 0;
  a.ink = 0;
  b.update(STEP);
  assert.equal(a.intent.fire, false, 'unloaded weapon cannot begin a new charge at zero ink');
});
