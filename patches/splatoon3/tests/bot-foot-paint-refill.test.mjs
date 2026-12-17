import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { brushRollIgnoresEnemyInk } from '../runtime/brush-roll-ink.mjs';

const api = await fixture({
  productionComposition: true,
  fullRuntime: true,
  extraExports: "export { BotBrain } from './inkwave-public/src/game/bots.js';",
});
const { G, THREE, BotBrain, WEAPONS } = api;

function findWeapon(substr) {
  return Object.keys(WEAPONS).find(
    k => k === substr || k.includes(substr) || WEAPONS[k]?.sourceMainActor?.toLowerCase().includes(substr)
  );
}

const DYNAMO_ID = findWeapon('s3-roller-heavy') || findWeapon('roller-heavy');
const SHOOTER_ID = 'shooter';
const CHARGER_ID = findWeapon('s3-charger-normal') || 'charger';
const PENCIL_ID = findWeapon('s3-charger-pencil') || findWeapon('pencil');
const STRINGER_ID = findWeapon('s3-stringer-normal');
const SPLATANA_ID = findWeapon('s3-saber-normal') || findWeapon('saber') || findWeapon('splatana');
const SPINNER_ID = findWeapon('splatling') || findWeapon('spinner');
const INKBRUSH_ID = findWeapon('s3-brush-mini');
const OCTOBRUSH_ID = findWeapon('s3-brush-normal');
const PAINBRUSH_ID = findWeapon('s3-brush-heavy');

function setupWorld(actors, opts = {}) {
  G.actors = actors;
  G.time = 10;
  G.level = {
    faces: [],
    spawnPads: [new THREE.Vector3(0, 0, -20), new THREE.Vector3(0, 0, 20)],
    zones: [],
    groundHeight: () => 0,
  };
  G.nav = {
    nodes: [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: opts.goalZ ?? 5 },
      { x: 0, y: 0, z: (opts.goalZ ?? 5) + 5 },
    ],
    findPath: () => [0, 1, 2],
    path: () => [0, 1, 2],
    nearest: () => 0,
    edgeType: () => 'walk',
  };
  G.physics = {
    segment: (_a, _b, out) => {
      const r = out || { hit: false, normal: new THREE.Vector3(0, 1, 0) };
      r.hit = Boolean(opts.blockLos);
      if (r.hit) r.t = 0.5;
      return r;
    },
    capsule: () => ({ hit: false }),
    los: () => !opts.blockLos,
  };
  G.paint = {
    grid: new Uint8Array(64),
    teamAt: () => 2,
    regionStats: (_x, _y, _z, _r, _t, out) => {
      out.own = 0; out.enemy = 1; out.empty = 0; out.n = 16;
      return out;
    },
    splat: () => 1,
  };
  G.match = { active: true, ranked: false, timeLeft: 120, playing: () => true };
}

function makeBot(weaponId, opts = {}) {
  const actor = api.make(weaponId, 0);
  actor.isBot = true;
  actor.isLocal = false;
  actor.remote = false;
  actor.alive = true;
  actor.grounded = true;
  actor.groundTeam = opts.groundTeam ?? 2;
  actor.climbing = false;
  actor.superJumpState = null;
  actor.specialActive = false;
  if (actor.s3) actor.s3.squidSpawn = null;
  actor.pos.set(0, 0, 0);
  actor.vel.set(0, 0, 0);
  actor.yaw = 0;
  actor.aimYaw = 0;
  actor.aimPitch = opts.aimPitch ?? -0.35;
  actor.hp = actor.maxHp || 100;
  actor.ink = opts.ink ?? 70;
  actor.maxInk = actor.maxInk || 100;
  actor._prevIntent = { fire: Boolean(opts.prevFire), sub: false, squid: false, jump: false, special: false };
  setupWorld([actor], opts);
  const brain = new BotBrain(actor, 1);
  brain.t = 10;
  brain._wasDead = false;
  brain.think = opts.think ?? 1.0;
  brain.mode = opts.mode || 'paint';
  brain.path = opts.goalZ !== undefined ? [1] : [1, 2];
  brain.pi = 0;
  brain.goalTimer = 5;
  brain.aimYaw = 0;
  brain.aimPitch = opts.aimPitch ?? -0.35;
  brain._footPaintCooldown = 0;
  brain._footPaintTime = 0;
  actor.bot = brain;
  return { actor, brain };
}

test('refill mode is excluded from _footPaint even when inkFrac > 0.18 across 30/60/120Hz', () => {
  for (const hz of [30, 60, 120]) {
    const dt = 1 / hz;
    // Heavy weapon entering refill above 0.18 (enterFrac = 0.28 for Dynamo)
    {
      const { actor, brain } = makeBot(DYNAMO_ID, { ink: 24, mode: 'refill', aimPitch: -0.35, goalZ: 0.4 });
      brain.refillUntil = 0.82;
      brain.refillStartT = 9.5;
      brain._puddleAttempts = 2; // exhausted puddle attempts
      brain._puddleLastShotT = 9.9;
      brain.update(dt);
      assert.equal(brain.mode, 'refill', `hz=${hz}: should remain in refill`);
      assert.equal(brain._footPaint, false, `hz=${hz}: _footPaint must not override refill`);
      assert.equal(actor.intent.fire, false, `hz=${hz}: exhausted puddle must not be overridden by _footPaint fire`);
    }
    // Mid-refill shooter on enemy ink (inkFrac = 0.45 > 0.18) while walking to own ink
    {
      const { actor, brain } = makeBot(SHOOTER_ID, { ink: 45, mode: 'refill', aimPitch: -0.1, goalZ: 6.0 });
      brain.refillUntil = 0.82;
      brain.refillStartT = 9.5;
      brain.update(dt);
      assert.equal(brain._footPaint, false, `hz=${hz}: mid-refill transit must not trigger _footPaint`);
      assert.equal(actor.intent.fire, false, `hz=${hz}: mid-refill transit must not waste ink via _footPaint`);
    }
  }
});

test('_footPaint does not hijack active charge, R-PEN rounds, release-hold, pending/melee, or splatling streaming on lost sight', () => {
  for (const hz of [30, 60, 120]) {
    const dt = 1 / hz;
    // 1. Charger holding charge when sight expires (seeTimer = 0 -> enemyVisible = false)
    {
      const { actor, brain } = makeBot(CHARGER_ID, { ink: 75, mode: 'fight', aimPitch: -0.35, blockLos: true });
      const enemy = api.make(SHOOTER_ID, 1);
      enemy.alive = true; enemy.pos.set(0, 0, 12);
      G.actors.push(enemy);
      brain.target = enemy; brain.seeTimer = 0; brain.lastSeenPos.set(0, 0, 12); brain.hasLastSeen = true;
      actor.weaponRunner.charging = true;
      actor.weaponRunner.charge = 0.6;
      brain.update(dt);
      assert.equal(brain._footPaint, false, `hz=${hz}: must not hijack held charger charge`);
    }
    // 2. R-PEN with remaining rounds > 0
    {
      const { actor, brain } = makeBot(PENCIL_ID, { ink: 75, mode: 'fight', aimPitch: -0.35, blockLos: true });
      const enemy = api.make(SHOOTER_ID, 1);
      enemy.alive = true; enemy.pos.set(0, 0, 14);
      G.actors.push(enemy);
      brain.target = enemy; brain.seeTimer = 0; brain.lastSeenPos.set(0, 0, 14); brain.hasLastSeen = true;
      actor.weaponRunner.catalogState = { rounds: 4 };
      brain.update(dt);
      assert.equal(brain._footPaint, false, `hz=${hz}: must not dump R-PEN rounds into floor`);
      assert.equal(actor.intent.fire, false, `hz=${hz}: R-PEN must not fire at floor via _footPaint`);
    }
    // 3. Splatling actively streaming
    {
      const { actor, brain } = makeBot(SPINNER_ID, { ink: 75, mode: 'fight', aimPitch: -0.35, blockLos: true });
      const enemy = api.make(SHOOTER_ID, 1);
      enemy.alive = true; enemy.pos.set(0, 0, 12);
      G.actors.push(enemy);
      brain.target = enemy; brain.seeTimer = 0; brain.lastSeenPos.set(0, 0, 12); brain.hasLastSeen = true;
      actor.weaponRunner.streaming = true;
      actor.weaponRunner.streamTimer = 0.8;
      brain.update(dt);
      assert.equal(brain._footPaint, false, `hz=${hz}: must not hijack active splatling stream`);
    }
    // 4. Stringer paid release-hold
    {
      const { actor, brain } = makeBot(STRINGER_ID, { ink: 75, mode: 'paint', aimPitch: -0.35 });
      actor.weaponRunner.s3ReleaseHold = 0.12;
      brain.update(dt);
      assert.equal(brain._footPaint, false, `hz=${hz}: must not hijack s3ReleaseHold`);
    }
    // 5. Splatana active melee
    {
      const { actor, brain } = makeBot(SPLATANA_ID, { ink: 75, mode: 'paint', aimPitch: -0.35 });
      actor.weaponRunner.catalogState = { melee: 0.1 };
      brain.update(dt);
      assert.equal(brain._footPaint, false, `hz=${hz}: must not hijack splatana melee`);
    }
    // 6. Roller pending swing windup
    {
      const { actor, brain } = makeBot(DYNAMO_ID, { ink: 75, mode: 'paint', aimPitch: -0.35 });
      actor.weaponRunner.catalogState = { pending: { kind: 'swing', remain: 0.2 } };
      brain.update(dt);
      assert.equal(brain._footPaint, false, `hz=${hz}: must not hijack pending swing`);
    }
  }
});

test('_footPaint does not clobber committed sub weapon inputs or drag throw pitch down', () => {
  for (const label of ['_bombAim', '_releaseBomb', 'aimingSub', 's3SubReady', '_coverBomb']) {
    const { actor, brain } = makeBot(SHOOTER_ID, { ink: 85, mode: 'paint', aimPitch: 0.25 });
    if (label === '_bombAim') brain._bombAim = true;
    if (label === '_releaseBomb') { brain._releaseBomb = true; brain._subHoldGoal = 0.12; brain._subHoldT = 0; }
    if (label === 'aimingSub') { actor.weaponRunner.aimingSub = true; actor.intent.sub = true; }
    if (label === 's3SubReady') { actor.weaponRunner.s3SubReady = { pending: true, age: 0.08 }; }
    if (label === '_coverBomb') {
      brain._coverBomb = { phase: 'aim', yaw: 0, pitch: 0.4, holdT: 0.05, releaseT: 0, targetX: 0, targetY: 0, targetZ: 10 };
    }
    brain.update(1 / 60);
    assert.equal(brain._footPaint, false, `${label}: _footPaint must yield to committed sub`);
  }
});

test('brushes and rollers: Octobrush/Painbrush tap-flick, Inkbrush keeps NoOpInkEffect roll, Rollers recover rollHoldBroken', () => {
  for (const hz of [30, 60, 120]) {
    const dt = 1 / hz;
    // Octobrush & Painbrush: when prevFire is true, must release (tap-flick) instead of holding slow enemy-ink roll
    for (const wid of [OCTOBRUSH_ID, PAINBRUSH_ID]) {
      const { actor, brain } = makeBot(wid, { ink: 75, mode: 'paint', aimPitch: -0.35, prevFire: true });
      brain.update(dt);
      assert.equal(brain._footPaint, true, `hz=${hz} ${wid}: should still clear feet`);
      assert.equal(actor.intent.fire, false, `hz=${hz} ${wid}: must release fire on prevFire=true to flick instead of slow enemy-ink roll`);
    }
    // Inkbrush (NoOpInkEffect=true): keeps holding fire while moving & !rollHoldBroken to preserve enemy-ink-ignoring roll
    {
      const { actor, brain } = makeBot(INKBRUSH_ID, { ink: 75, mode: 'paint', aimPitch: -0.35, prevFire: true });
      actor.weaponRunner.rolling = true;
      actor.vel.set(0, 0, 10);
      brain.update(dt);
      assert.equal(brain._footPaint, true, `hz=${hz} inkbrush: footPaint active`);
      assert.equal(actor.intent.fire, true, `hz=${hz} inkbrush: must keep holding roll when !rollHoldBroken`);
      assert.equal(brushRollIgnoresEnemyInk(actor), true, `hz=${hz} inkbrush: NoOpInkEffect roll remains active`);
    }
    // Inkbrush & Dynamo with rollHoldBroken=true: must release 1 tick to re-press instead of stalling forever
    for (const wid of [INKBRUSH_ID, DYNAMO_ID]) {
      const { actor, brain } = makeBot(wid, { ink: 75, mode: 'paint', aimPitch: -0.35, prevFire: true });
      actor.weaponRunner.catalogState = { rollHoldBroken: true };
      brain.update(dt);
      assert.equal(brain._footPaint, true, `hz=${hz} ${wid}: footPaint active`);
      assert.equal(actor.intent.fire, false, `hz=${hz} ${wid}: must release fire when rollHoldBroken=true to recover`);
    }
    // Roller with !rollHoldBroken: keeps holding roll when moving (avoids expensive double-swings)
    {
      const { actor, brain } = makeBot(DYNAMO_ID, { ink: 75, mode: 'paint', aimPitch: -0.35, prevFire: true });
      brain.update(dt);
      assert.equal(brain._footPaint, true, `hz=${hz} dynamo: footPaint active`);
      assert.equal(actor.intent.fire, true, `hz=${hz} dynamo: keeps roll when moving and !rollHoldBroken`);
    }
  }
});

test('normal self-escape preserved: idle shooter, charger 2-tick tap release, and splatling spin-up continue across ticks', () => {
  for (const hz of [30, 60, 120]) {
    const dt = 1 / hz;
    // Idle shooter clears feet
    {
      const { actor, brain } = makeBot(SHOOTER_ID, { ink: 70, mode: 'paint', aimPitch: -0.35 });
      brain.update(dt);
      assert.equal(brain._footPaint, true, `hz=${hz}: idle shooter must clear feet`);
      assert.equal(actor.intent.fire, true, `hz=${hz}: idle shooter must fire to clear feet`);
    }
    // Idle charger starts tap on tick 1 and releases tap on tick 2 (not aborted by own charging state!)
    {
      const { actor, brain } = makeBot(CHARGER_ID, { ink: 70, mode: 'paint', aimPitch: -0.35 });
      brain.update(dt);
      assert.equal(brain._footPaint, true, `hz=${hz}: charger tick 1 enters _footPaint`);
      assert.equal(actor.intent.fire, true, `hz=${hz}: charger tick 1 presses fire`);
      // Simulate engine entering charge from our tick-1 press
      actor.weaponRunner.charging = true;
      actor.weaponRunner.charge = 0.05;
      actor._prevIntent.fire = true;
      brain.update(dt);
      assert.equal(brain._footPaint, true, `hz=${hz}: charger tick 2 stays in _footPaint to release own tap`);
      assert.equal(actor.intent.fire, false, `hz=${hz}: charger tick 2 releases tap shot into feet`);
    }
    // Idle splatling spins up on tick 1 and continues spin-up on tick 2 (not aborted by own charging state!)
    {
      const { actor, brain } = makeBot(SPINNER_ID, { ink: 70, mode: 'paint', aimPitch: -0.35 });
      brain.update(dt);
      assert.equal(brain._footPaint, true, `hz=${hz}: splatling tick 1 enters _footPaint`);
      assert.equal(actor.intent.fire, true, `hz=${hz}: splatling tick 1 starts spin-up`);
      actor.weaponRunner.charging = true;
      actor.weaponRunner.charge = 0.2;
      actor._prevIntent.fire = true;
      brain.update(dt);
      assert.equal(brain._footPaint, true, `hz=${hz}: splatling tick 2 continues own spin-up`);
      assert.equal(actor.intent.fire, true, `hz=${hz}: splatling tick 2 keeps charging until 0.45`);
    }
  }
});

test('2-world hidden-truth invariance + visible control: invisible enemy state never alters _footPaint decision', () => {
  function runWorld({ enemyPresent, enemyVisible, enemyX, enemyHp, enemyInk }) {
    const { actor, brain } = makeBot(SHOOTER_ID, {
      ink: 70, mode: 'paint', aimPitch: -0.35, blockLos: !enemyVisible, think: 0,
    });
    if (enemyPresent) {
      const enemy = api.make(SHOOTER_ID, 1);
      enemy.alive = true;
      enemy.pos.set(enemyX, 0, 10);
      enemy.hp = enemyHp;
      enemy.ink = enemyInk;
      G.actors.push(enemy);
      if (enemyVisible) {
        brain.target = enemy;
        brain.seeTimer = 1.2;
      }
    }
    brain.update(1 / 60);
    return {
      footPaint: brain._footPaint,
      fire: actor.intent.fire,
      squid: actor.intent.squid,
      sub: actor.intent.sub,
      aimYaw: brain.aimYaw,
      aimPitch: brain.aimPitch,
    };
  }

  const worldA = runWorld({ enemyPresent: false, enemyVisible: false, enemyX: 0, enemyHp: 100, enemyInk: 100 });
  const worldB = runWorld({ enemyPresent: true, enemyVisible: false, enemyX: 3.5, enemyHp: 12, enemyInk: 5 });
  assert.deepEqual(worldA, worldB, 'invisible enemy behind cover must produce bit-for-bit identical _footPaint output');
  assert.equal(worldA.footPaint, true, 'no visible enemy -> _footPaint activates normally');

  // Visible control: visible enemy legitimately suppresses _footPaint
  const worldVisible = runWorld({ enemyPresent: true, enemyVisible: true, enemyX: 0, enemyHp: 100, enemyInk: 100 });
  assert.equal(worldVisible.footPaint, false, 'visible enemy control must suppress _footPaint');
});

import { botApplyFootPaint } from '../runtime/bot-turf-paint.mjs';

test('botApplyFootPaint safely handles null inputs, non-function readyPress, and null move', () => {
  assert.equal(botApplyFootPaint(null, null, null, 1 / 60, 'shooter', false, 0.8, false, null, false, 0, 0, null), null);
  const { actor, brain } = makeBot(CHARGER_ID, { ink: 80, mode: 'paint', aimPitch: -0.35 });
  brain.aimPitch = -0.35;
  actor.groundTeam = 2;
  const out = botApplyFootPaint(brain, actor, actor.intent, 1 / 60, 'charger', false, 0.8, false, null, true, 0.5, 0, null);
  assert.ok(out && Number.isFinite(out.wantYaw) && out.wantPitch < 0, 'returns valid aim without throwing when readyPress/move are null');
  assert.equal(actor.intent.fire, false, 'non-function readyPress safely defaults to false');
});
