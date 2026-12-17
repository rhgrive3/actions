import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture, STEP } from './bot-special-fixture.mjs';
import {
  BOT_UTILITY,
  botUtilitySub,
  botCoverBomb,
  botSubHoldStep,
  botFizzyHoldGoal,
  botFizzyThreat,
} from '../runtime/bot-combat-quality.mjs';
import { POINT_SENSOR, pointSensorMark } from '../runtime/support-recon.mjs';
import { driveMeleeSpecial } from '../runtime/bot-special-melee.mjs';
import { driveRangedSpecial } from '../runtime/bot-special-ranged.mjs';

const always = () => 0;

test('I-1a: Point Sensor lobbed pitch marks enemies across distances and elevation via real flight', async () => {
  const f = await makeBotSpecialFixture();
  const { G, THREE } = f;
  // Remove far wall so flat/elevated trajectories test real landing, not wall collision
  G.level = new f.Level({
    bounds: { minX: -25, maxX: 25, minZ: -15, maxZ: 60 },
    spawnPads: [[-20, 0, -10], [20, 0, 50]], spawnBarrier: 0, half: [],
    single: [
      { kind: 'box', min: [-25, -1, -15], max: [25, 0, 60] },
      { kind: 'box', min: [-6, 0, 16], max: [6, 3, 24] }, // elevated ledge (y=3)
    ],
  });
  G.physics = new f.Physics(G.level);
  G.nav = new f.NavGraph(G.level, G.physics);

  let markedCount = 0;
  const cases = [
    { d: 14, y: 0, label: 'flat 14m' },
    { d: 18, y: 3, label: 'elevated +3m at 18m' },
    { d: 22, y: 3, label: 'elevated +3m at 22m' },
  ];
  for (const c of cases) {
    const { a, b, enemy } = f.scenario('tacticooler');
    f.applyCatalogueChoice(a, { sub: 'pointSensor', special: 'tacticooler' }, f);
    a.special = 0; a.ink = 100; a.pos.set(0, 0, 0); a.vel.set(0, 0, 0);
    enemy.pos.set(0, c.y, c.d);
    if (enemy.s3) delete enemy.s3.revealedUntil;
    f.aim(a, b, enemy.pos);
    b.mode = 'fight'; b.target = enemy; b.seeTimer = 1.2; b.hasLastSeen = true;
    b.lastSeenPos.copy(enemy.pos); b.bombCd = 0; b._utilSubCd = 0; b._quickSubDelay = 0;
    const idealYaw = Math.atan2(enemy.pos.x - a.pos.x, enemy.pos.z - a.pos.z);
    const idealPitch = Math.atan2(enemy.pos.y + 0.85 - (a.pos.y + 1.1), c.d);
    const req = botUtilitySub(b, G, a, STEP, c.d, 10, idealYaw, idealPitch, POINT_SENSOR.inkCost, always);
    assert.equal(req, 'pointSensor', `${c.label}: requests pointSensor`);
    // Arm WeaponRunner.aimingSub on the press frame (matching BotBrain._tail -> Actor.update order),
    // then let real BotBrain.update (_tail: botSubAimPitch + botSubHoldStep) settle aim spring & release.
    b._bombAim = false; b._releaseBomb = true; b._subHoldGoal = 0;
    a.intent.sub = true;
    G.time += STEP; a.update(STEP); G.projectiles.update(STEP);
    for (let t = 0; t < 120; t++) {
      b.target = enemy; b.seeTimer = 1.2; b.hasLastSeen = true; b.lastSeenPos.copy(enemy.pos);
      f.tick(a, b);
      if ((enemy.s3?.revealedUntil?.[a.team] || 0) > G.time) break;
    }
    const until = enemy.s3?.revealedUntil?.[a.team] || 0;
    if (until > G.time) markedCount++;
  }
  assert.equal(markedCount, cases.length, `all ${cases.length} Point Sensor throws must mark via real flight`);
});

test('I-1b: Point Sensor suppresses duplicate throws when enemy is already team-marked', async () => {
  const f = await makeBotSpecialFixture();
  const { G } = f;
  const { a, b, enemy } = f.scenario('tacticooler');
  f.applyCatalogueChoice(a, { sub: 'pointSensor', special: 'tacticooler' }, f);
  a.special = 0; a.ink = 100; a.pos.set(0, 0, 0); enemy.pos.set(0, 0, 18);
  f.aim(a, b, enemy.pos);
  G.time = 10;
  pointSensorMark(enemy, a.team, G.time, 8); // shared team mark until t=18
  b.mode = 'fight'; b.target = enemy; b.seeTimer = 1.2; b.hasLastSeen = true;
  b.lastSeenPos.copy(enemy.pos); b.bombCd = 0; b._utilSubCd = 0; b._quickSubDelay = 0;
  b._s3SeenAt = G.time;
  assert.equal(botUtilitySub(b, G, a, STEP, 18, 10, b.aimYaw, b.aimPitch, 45, always), '', 'utility suppresses duplicate on marked enemy');
  b.seeTimer = 0; b.lostTimer = 0.5;
  assert.equal(botCoverBomb(b, a, 10, 100, 45, 0.1, always), 0, 'cover bomb suppresses duplicate on marked enemy');
  // Control: once mark expires, throw is allowed again
  G.time = 19; b._s3SeenAt = 19; b.seeTimer = 1.2; b.lostTimer = 0; b._utilSubCd = 0;
  assert.equal(botUtilitySub(b, G, a, STEP, 18, 10, b.aimYaw, b.aimPitch, 45, always), 'pointSensor', 'allowed after mark expires');
});

test('I-2: Splash Wall respects fixed 7.72WU landing distance, cliff/wall checks, and ink margin', async () => {
  const f = await makeBotSpecialFixture();
  const { G } = f;
  const { a, b, enemy } = f.scenario('trizooka');
  f.applyCatalogueChoice(a, { sub: 'splashWall', special: 'trizooka' }, f);
  a.special = 0; a.ink = 100; a.lastDamage = 0.2;
  b.mode = 'fight'; b.seeTimer = 1.2; b._firing = true; b.hasLastSeen = true;

  // 1) Enemy at 5.5m is closer than fixed 7.72m throw -> would deploy BEHIND enemy, must reject
  a.pos.set(0, 0, 0); enemy.pos.set(0, 0, 5.5); f.aim(a, b, enemy.pos);
  b.bombCd = 0; b._utilSubCd = 0; b._quickSubDelay = 0; b._bombAim = false;
  assert.equal(botUtilitySub(b, G, a, STEP, 5.5, 12, b.aimYaw, b.aimPitch, 60, always), '', 'rejects wall behind 5.5m enemy');

  // 2) Cliff at z=45: standing at z=40 facing +Z, 7.72m ahead is void (z=47.72) -> must reject
  a.pos.set(0, 0, 40); enemy.pos.set(0, 0, 50); f.aim(a, b, enemy.pos);
  b.bombCd = 0; b._utilSubCd = 0; b._quickSubDelay = 0; b._bombAim = false;
  assert.equal(botUtilitySub(b, G, a, STEP, 10, 12, b.aimYaw, b.aimPitch, 60, always), '', 'rejects wall over cliff/void');

  // 3) Wall at z=29..30: standing at z=26 facing +Z -> 3m ahead hits wall -> must reject
  a.pos.set(0, 0, 26); enemy.pos.set(0, 0, 36); f.aim(a, b, enemy.pos);
  b.bombCd = 0; b._utilSubCd = 0; b._quickSubDelay = 0; b._bombAim = false;
  assert.equal(botUtilitySub(b, G, a, STEP, 10, 12, b.aimYaw, b.aimPitch, 60, always), '', 'rejects wall blocked by obstacle');

  // 4) Clear flat ground with enemy at 10m -> deploys between actor (z=0) and enemy (z=10)
  a.pos.set(0, 0, 0); enemy.pos.set(0, 0, 10); f.aim(a, b, enemy.pos);
  b.bombCd = 0; b._utilSubCd = 0; b._quickSubDelay = 0; b._bombAim = false;
  assert.equal(botUtilitySub(b, G, a, STEP, 10, 12, b.aimYaw, b.aimPitch, 60, always), 'splashWall', 'allows safe wall between actor and 10m enemy');
});

test('I-3: Fizzy Bomb actively drives FIZZY_ACCEL through real BotBrain+WeaponRunner and preserves safety invariants', async () => {
  const f = await makeBotSpecialFixture();
  const { G } = f;
  const threePopSecByHz = {};
  for (const hz of [30, 60, 120]) {
    const dt = 1 / hz;
    for (const [calm, expectedPops, maxSec] of [[false, 2, 0.42], [true, 3, 0.95]]) {
      const { a, b, enemy } = f.scenario('trizooka');
      f.applyCatalogueChoice(a, { sub: 'fizzy', special: 'trizooka' }, f);
      a.special = 0; a.ink = 100; a.lastDamage = 10; a.hp = 100;
      enemy.pos.set(0, 0, 16);
      if (calm) { b.target = null; b.seeTimer = 0; b.hasLastSeen = false; b.mode = 'paint'; }
      else { b.target = enemy; b.seeTimer = 1.2; b.hasLastSeen = true; b.lastSeenPos.copy(enemy.pos); b.mode = 'fight'; }
      b.bombCd = 0; b._bombAim = true; b._releaseBomb = false; b._subHoldGoal = 0;
      let launched = null, prevJump = false, jumpEdges = 0;
      for (let t = 0; t < hz * 2.5; t++) {
        if (!calm) { b.target = enemy; b.seeTimer = 1.2; }
        b.update(dt);
        if (a.intent.jump && !prevJump) jumpEdges++;
        prevJump = !!a.intent.jump;
        G.time += dt; a.update(dt); G.projectiles.update(dt);
        const fz = (G.projectiles._s3SubObjects || []).find(o => o.subId === 'fizzy');
        if (fz) { launched = { sec: (t + 1) * dt, popLimit: fz.popLimit }; break; }
      }
      assert.ok(launched, `${hz}Hz pops=${expectedPops}: launched`);
      assert.equal(launched.popLimit, expectedPops, `${hz}Hz pops=${expectedPops}: popLimit`);
      assert.ok(launched.sec <= maxSec, `${hz}Hz pops=${expectedPops}: shake shortened charge (${launched.sec.toFixed(3)}s <= ${maxSec}s)`);
      const edgesPerSec = jumpEdges / launched.sec;
      assert.ok(edgesPerSec <= 12.5, `${hz}Hz pops=${expectedPops}: human jump cadence (${edgesPerSec.toFixed(1)}/s <= 12.5/s)`);
      if (expectedPops === 3) threePopSecByHz[hz] = launched.sec;
    }
  }
  const spread3 = Math.max(...Object.values(threePopSecByHz)) - Math.min(...Object.values(threePopSecByHz));
  assert.ok(spread3 <= 0.12, `Fizzy 3-pop charge time is framerate-independent across 30/60/120Hz (spread=${spread3.toFixed(3)}s)`);
  // Low HP danger releases immediately; Boss keeps tap; squid is cancelled on release
  const aLow = { weapon: { sub: 'fizzy' }, hp: 40, lastDamage: 1.5, pos: { x: 0, y: 0, z: 0 }, alive: true, intent: { squid: true }, weaponRunner: { aimingSub: true } };
  const bLow = { target: {}, seeTimer: 1.2, hasLastSeen: true, lastSeenPos: { x: 0, y: 0, z: 12 } };
  assert.equal(botFizzyThreat(bLow, aLow), true, 'low HP with recent damage triggers immediate release');
  assert.equal(botFizzyHoldGoal({ ...bLow, mode: 'boss' }, { ...aLow, hp: 100, lastDamage: 10 }), 0, 'Boss keeps tap');
  assert.equal(botSubHoldStep(bLow, aLow, STEP), false, 'releases on danger');
  assert.equal(aLow.intent.squid, false, 'cancels squid on release');
});

test('I-5: Kraken Royale turns to a safe direction to release instead of holding 4s at cliff, and never dashes off all-cliff island', async () => {
  const f = await makeBotSpecialFixture();
  const { a, b, enemy } = f.scenario('krakenRoyale');
  a.pos.set(0, 0, 40); enemy.pos.set(0, 0, 44.5);
  f.aim(a, b, enemy.pos);
  a._startSpecial();
  for (let t = 0; t < 65; t++) f.tick(a, b);
  a._s3AllSpecialState.phase = 'charge';
  a._s3AllSpecialState.chargeT = 35 / 60;
  let heldFrames = 0, dashed = false, fell = false;
  for (let t = 0; t < 180 && a.specialActive; t++) {
    f.tick(a, b);
    if (a._s3AllSpecialState?.phase === 'charge') heldFrames++;
    if (a._s3AllSpecialState?.phase === 'dash') dashed = true;
    if (a.pos.y < -0.5) fell = true;
  }
  assert.equal(fell, false, 'never falls off the cliff');
  assert.equal(dashed, true, 'finds a safe direction and releases dash');
  assert.ok(heldFrames < 100, `releases within <1.67s instead of holding forever (held ${heldFrames}F)`);

  // All-cliff small island: must NEVER force-dash off the ledge
  const f2 = await makeBotSpecialFixture();
  f2.G.level = new f2.Level({
    bounds: { minX: -25, maxX: 25, minZ: -15, maxZ: 45 },
    spawnPads: [[0, 0, 0], [0, 0, 10]], spawnBarrier: 0, half: [],
    single: [{ kind: 'box', min: [-3, -1, -3], max: [3, 0, 3] }],
  });
  f2.G.physics = new f2.Physics(f2.G.level);
  f2.G.nav = new f2.NavGraph(f2.G.level, f2.G.physics);
  const s2 = f2.scenario('krakenRoyale');
  s2.a.pos.set(0, 0, 0); s2.enemy.pos.set(0, 0, 2.5);
  f2.aim(s2.a, s2.b, s2.enemy.pos);
  s2.a._startSpecial();
  for (let t = 0; t < 65; t++) f2.tick(s2.a, s2.b);
  s2.a._s3AllSpecialState.phase = 'charge';
  s2.a._s3AllSpecialState.chargeT = 35 / 60;
  let islandDash = false, islandFell = false;
  for (let t = 0; t < 90 && s2.a.specialActive; t++) {
    f2.tick(s2.a, s2.b);
    if (s2.a._s3AllSpecialState?.phase === 'dash') islandDash = true;
    if (s2.a.pos.y < -0.5) islandFell = true;
  }
  assert.equal(islandDash, false, 'never forces a dash when no safe direction exists');
  assert.equal(islandFell, false, 'never falls off tiny island');
});

test('I-6: Ultra Stamp releases fire while strafing around a low wall instead of wall-stuck hammering', async () => {
  const f = await makeBotSpecialFixture();
  const { G } = f;
  G.level = new f.Level({
    bounds: { minX: -25, maxX: 25, minZ: -15, maxZ: 45 },
    spawnPads: [[-20, 0, -10], [20, 0, 40]], spawnBarrier: 0, half: [],
    single: [
      { kind: 'box', min: [-25, -1, -15], max: [25, 0, 45] },
      { kind: 'box', min: [-4, 0, 4], max: [4, 0.95, 5] },
    ],
  });
  G.physics = new f.Physics(G.level);
  G.nav = new f.NavGraph(G.level, G.physics);
  const { a, b, enemy } = f.scenario('ultraStamp');
  a.pos.set(0, 0, 2.5); enemy.pos.set(0, 0, 6.2);
  f.aim(a, b, enemy.pos);
  a._startSpecial();
  for (let t = 0; t < 20; t++) { b.target = enemy; b.seeTimer = 1.2; f.tick(a, b); }
  let maxAbsX = 0;
  for (let t = 0; t < 120 && a.specialActive; t++) {
    b.target = enemy; b.seeTimer = 1.2;
    f.tick(a, b);
    maxAbsX = Math.max(maxAbsX, Math.abs(a.pos.x));
  }
  assert.ok(maxAbsX > 1.5, `strafes laterally around wall instead of sticking at x~0 (maxAbsX=${maxAbsX.toFixed(2)})`);
});

test('I-7: Crab Tank rolls in ball form to close from beyond 33m range and exits to shoot', async () => {
  const f = await makeBotSpecialFixture();
  const { G } = f;
  G.level = new f.Level({
    bounds: { minX: -25, maxX: 25, minZ: -15, maxZ: 55 },
    spawnPads: [[-20, 0, -10], [20, 0, 50]], spawnBarrier: 0, half: [],
    single: [{ kind: 'box', min: [-25, -1, -15], max: [25, 0, 55] }],
  });
  G.physics = new f.Physics(G.level);
  G.nav = new f.NavGraph(G.level, G.physics);
  const { a, b, enemy } = f.scenario('crabTank');
  b.diff.awareness = 42;
  a.pos.set(0, 0, 0); enemy.pos.set(0, 0, 36);
  f.aim(a, b, enemy.pos);
  a._startSpecial();
  let rolled = false, firedInRange = false;
  const startHp = enemy.hp;
  for (let t = 0; t < 180 && a.specialActive; t++) {
    b.target = enemy; b.seeTimer = 1.2;
    f.tick(a, b);
    if (a.intent.squid) rolled = true;
    if (!a.intent.squid && a.intent.fire && a.pos.distanceTo(enemy.pos) <= 32) firedInRange = true;
  }
  assert.equal(rolled, true, 'uses ball mode to close from >33m');
  assert.equal(firedInRange, true, 'exits ball mode once inside firing range');
  assert.ok(enemy.hp < startHp, `deals actual damage after closing (dmg=${startHp - enemy.hp})`);
});

test('I-AntiCheat: Two-world hidden truth invariance for sub & special decisions + visible control', () => {
  const makeWorld = (hiddenPos, hiddenHp, visible) => {
    const enemy = {
      alive: true, team: 1, hp: hiddenHp,
      pos: { x: hiddenPos[0], y: hiddenPos[1], z: hiddenPos[2] },
      vel: { x: hiddenPos[0] * 0.1, y: 0, z: -2 },
    };
    const actor = {
      alive: true, grounded: true, team: 0, ink: 100, hp: 100, lastDamage: 5, groundTeam: 1,
      pos: { x: 0, y: 0, z: 0, clone() { return { ...this }; } },
      aimYaw: 0, aimPitch: 0, yaw: 0,
      weapon: { sub: 'pointSensor' }, weaponRunner: {},
      intent: { fire: false, sub: false, squid: false, special: false, jump: false, move: { x: 0, y: 0, z: 0 } },
    };
    const brain = {
      a: actor, mode: 'fight', bombCd: 0, target: enemy, seeTimer: visible ? 1.2 : 0.4, lostTimer: visible ? 0 : 0.6,
      hasLastSeen: true, lastSeenPos: { x: 0, y: 0, z: 14 }, aimYaw: 0, aimPitch: 0, _firing: true, _s3SeenAt: 10,
    };
    const world = { time: 10.6, projectiles: { _s3SubObjects: [] }, level: { blocks: [] } };
    const u = botUtilitySub(brain, world, actor, STEP, 14, 10, 0, 0, 45, always);
    const cb = botCoverBomb({ ...brain, seeTimer: 0, _bombAim: false }, actor, 10, 100, 45, 0.1, always);
    // Kraken melee hidden-truth check
    const move = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    const ctx = {
      actor: { ...actor, _s3AllSpecialState: { id: 'krakenRoyale', phase: 'active', t: 2, duration: 9 } },
      intent: { fire: false, sub: false, jump: false, squid: false, special: false },
      memory: {}, dt: STEP, special: 'krakenRoyale', state: { id: 'krakenRoyale', t: 2 },
      enemy: visible ? enemy : null, visible, distance: visible ? Math.hypot(hiddenPos[0], hiddenPos[2]) : Infinity,
      height: visible ? hiddenPos[1] : Infinity, world, move, brain,
      aimAt() {}, isAimed: () => true, safePath: () => true, moveToward: () => true,
    };
    driveMeleeSpecial(ctx);
    return { u, cb, move: { x: move.x, y: move.y, z: move.z }, kFire: ctx.intent.fire };
  };
  const wA = makeWorld([2, 0, 6], 100, false);
  const wB = makeWorld([-20, 5, 40], 10, false);
  assert.deepEqual(wA, wB, 'two worlds with identical visible state and different hidden enemy truth produce identical decisions');
  // Control: when visible, decisions respond to actual enemy
  const vClose = makeWorld([0, 0, 6], 100, true);
  assert.equal(vClose.kFire, true, 'visible enemy in charge range triggers Kraken charge');
});

test('I-1c: Point Sensor keeps throw pitch locked across sub-ready pending frames until actual launch', async () => {
  const f = await makeBotSpecialFixture();
  const { G } = f;
  const { a, b, enemy } = f.scenario('tacticooler');
  f.applyCatalogueChoice(a, { sub: 'pointSensor', special: 'tacticooler' }, f);
  a.pos.set(0, 0, 0); a.vel.set(0, 0, 0); enemy.pos.set(0, 0, 18);
  f.aim(a, b, enemy.pos);
  a.ink = 100; a.special = 0; a.lastDamage = 10;
  b.mode = 'fight'; b.target = enemy; b.seeTimer = 1.2; b.hasLastSeen = true; b.lastSeenPos.copy(enemy.pos);
  b.bombCd = 0; b._utilSubCd = 0; b._quickSubDelay = 0; b._bombAim = false;
  const picked = botUtilitySub(b, G, a, STEP, 18, 10, b.aimYaw, b.aimPitch, POINT_SENSOR.inkCost, always);
  assert.equal(picked, 'pointSensor');
  const targetPitch = b._utilThrowPitch;
  assert.ok(Number.isFinite(targetPitch), 'target lob pitch set');
  b._bombAim = false; b._releaseBomb = true; b._subHoldGoal = 0;
  a.intent.sub = true;
  G.time += STEP; a.update(STEP); G.projectiles.update(STEP);

  let releaseFramePitch = NaN, launchFramePitch = NaN, launched = false, releaseSeen = false;
  for (let t = 0; t < 40; t++) {
    b.target = enemy; b.seeTimer = 1.2; b.hasLastSeen = true; b.lastSeenPos.copy(enemy.pos);
    const wasReleasing = b._releaseBomb;
    b.update(STEP);
    if (wasReleasing && !b._releaseBomb && !releaseSeen) {
      releaseSeen = true;
      releaseFramePitch = a.aimPitch;
    }
    G.time += STEP; a.update(STEP); G.projectiles.update(STEP);
    if (a.ink < 99 && !a.weaponRunner.aimingSub) {
      launched = true;
      launchFramePitch = a.aimPitch;
      break;
    }
  }
  assert.equal(launched, true, 'Point Sensor launched');
  assert.ok(Number.isFinite(releaseFramePitch) && Number.isFinite(launchFramePitch), 'captured release and launch pitches');
  assert.ok(Math.abs(launchFramePitch - targetPitch) <= Math.abs(releaseFramePitch - targetPitch) + 0.015,
    `launch pitch (${launchFramePitch.toFixed(3)}) must not drift back away from target (${targetPitch.toFixed(3)}) after R release (${releaseFramePitch.toFixed(3)})`);
  // Next tick after launch clears the throw pitch latch.
  b.update(STEP);
  assert.ok(Number.isNaN(b._utilThrowPitch), 'throw pitch cleared after launch completes');
});

test('I-5b: Kraken Royale keeps safe escape turn when target is lost near a cliff', async () => {
  const f = await makeBotSpecialFixture();
  const { a, b, enemy } = f.scenario('krakenRoyale');
  // Cliff at z=45; actor at z=37 (8m from cliff), last seen enemy at z=42 (5m ahead: walkable 1.2m, unsafe for 11m rush).
  a.pos.set(0, 0, 37); enemy.pos.set(0, 0, 42);
  f.aim(a, b, enemy.pos);
  a._startSpecial();
  for (let t = 0; t < 65; t++) f.tick(a, b);
  a._s3AllSpecialState.phase = 'charge';
  a._s3AllSpecialState.chargeT = 35 / 60;
  // Lose sight of the enemy (move out of view while keeping recent sighting at z=42).
  b.target = null; b.seeTimer = 0; b.hasLastSeen = true; b.lastSeenPos.set(0, 0, 42);
  let dashed = false, fell = false;
  for (let t = 0; t < 150 && a.specialActive; t++) {
    b.target = null; b.seeTimer = 0;
    f.tick(a, b);
    if (a._s3AllSpecialState?.phase === 'dash') dashed = true;
    if (a.pos.y < -0.5) fell = true;
  }
  assert.equal(fell, false, 'never falls off cliff when target is lost');
  assert.equal(dashed, true, 'turns to safe escape direction and releases dash without roam overwriting aim');
});
