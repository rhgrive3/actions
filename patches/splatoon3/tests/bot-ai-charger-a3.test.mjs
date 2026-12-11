import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHARGER_PAINT_TUNING,
  CHARGER_COMBAT_TUNING,
  applyChargerTurfPaint,
  applyChargerCombat,
} from '../runtime/bot-ai-charger.mjs';
import { botTrySprinklerTurfThrow, botApplyTurfPaintMechanics } from '../runtime/bot-turf-paint.mjs';
import { botWeakWeaponCombat, shouldAllowCommonRetreat } from '../runtime/bot-weak-weapon-combat.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x,
    y: 0,
    z,
    set(nx, ny, nz) {
      this.x = nx;
      this.y = ny;
      this.z = nz;
      return this;
    },
    multiplyScalar(s) {
      this.x *= s;
      this.y *= s;
      this.z *= s;
      return this;
    },
  };
}

function angleDiffRad(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

test('A3-1: R-PEN 5th loaded round does not rescan/overwrite _pencilYaws on release frame and aims at 5th lane', () => {
  let regionCalls = 0;
  const G = {
    time: 20,
    level: { bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        regionCalls++;
        out.own = 0.0;
        out.enemy = 0.0;
        out.empty = 1.0;
        out.n = 1;
        return out;
      },
    },
    match: { mode: 'turf', time: 110 },
  };
  const pencil = {
    id: 301,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: -0.60,
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', chargeTime: 1.2 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
  };
  const brain = { t: 20, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };

  // Pre-charge scan builds 5-lane queue
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
  });
  const initialYaws = Array.from(brain._pencilYaws);
  assert.equal(brain._pencilQueueLen, 5);

  // Shot 1: full charge release -> engine sets rounds = 4
  pencil.weaponRunner.charging = true;
  pencil.weaponRunner.charge = 1.0;
  pencil.intent.fire = true;
  pencil._prevIntent.fire = true;
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.48, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
  });
  assert.equal(pencil.intent.fire, false, 'releases shot 1');
  const callsAfterShot1 = regionCalls;

  // Shots 2..5: simulate real-engine press (fire=true) -> release (fire=false, emits round) -> cooldown
  pencil.weaponRunner.charging = false;
  pencil.weaponRunner.charge = 0;
  const releaseYaws = [initialYaws[0]];
  for (let r = 4; r >= 1; r--) {
    // Press frame: rounds = r, prevFire = false -> intent.fire = true
    pencil.weaponRunner.catalogState.rounds = r;
    pencil.weaponRunner.cooldown = 0;
    pencil.intent.fire = false;
    pencil._prevIntent.fire = false;
    const pressAim = applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.48, {
      pitchReady: true,
      wantPaintNow: true,
      cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
    });
    assert.equal(pencil.intent.fire, true, `press frame for round ${r}`);

    // Release frame: engine fires on !intent.fire && prevFire while rounds is STILL r!
    pencil._prevIntent.fire = true;
    pencil.intent.fire = true;
    const relAim = applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.48, {
      pitchReady: true,
      wantPaintNow: true,
      cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
    });
    assert.equal(pencil.intent.fire, false, `release frame for round ${r}`);
    assert.ok(relAim && Number.isFinite(relAim.wantYaw), `valid release yaw for round ${r}`);
    assert.ok(
      Math.abs(angleDiffRad(relAim.wantYaw, pressAim.wantYaw)) < 1e-6,
      `round ${r} release yaw (${relAim.wantYaw}) must stay locked on press yaw (${pressAim.wantYaw})`
    );
    releaseYaws.push(relAim.wantYaw);
  }

  // Must not have rescanned during shots 2..5, and 5th shot must aim at initialYaws[4].
  // M3-P2 (r3) exception: exactly one lane-validation regionStats probe per press
  // frame (4 presses) is allowed; a corridor rescan would add >=5 calls per scan
  // and overwrite _pencilYaws (checked via releaseYaws/initialYaws below).
  assert.equal(regionCalls, callsAfterShot1 + 4, 'must not trigger corridor rescan mid-magazine before 5th shot releases (only M3-P2 lane probes allowed)');
  assert.ok(
    Math.abs(angleDiffRad(releaseYaws[4], initialYaws[4])) < 1e-6,
    `5th shot release yaw (${releaseYaws[4]}) must match 5th queued lane (${initialYaws[4]})`
  );
});

test('A3-2: R-PEN wall remap keeps >= 0.18 rad separation from existing valid lanes and avoids wall-blocked angles', () => {
  const G = {
    time: 30,
    level: { bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
    physics: {
      raycast(orig, dir, maxDist, out) {
        // Wall blocking left angles (sin(yaw) < -0.25)
        if (dir.x < -0.25) {
          out.hit = true;
          out.dist = 2.5;
          return out;
        }
        out.hit = false;
        out.dist = maxDist;
        return out;
      },
    },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        out.own = 0.0;
        out.enemy = 0.0;
        out.empty = 1.0;
        out.n = 1;
        return out;
      },
    },
    match: { mode: 'turf', time: 110 },
  };
  const pencil = {
    id: 302,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', chargeTime: 1.2 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
  };
  const brain = { t: 30, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0 };

  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { effOwn: 0.1, effEnemy: 0, flankBias: 0 },
  });

  const yaws = Array.from(brain._pencilYaws);
  assert.equal(yaws.length, 5);
  for (let i = 0; i < 5; i++) {
    assert.ok(Math.sin(yaws[i]) >= -0.25, `lane ${i} (${yaws[i]}) must not aim into left wall`);
    for (let j = i + 1; j < 5; j++) {
      const sep = Math.abs(angleDiffRad(yaws[i], yaws[j]));
      assert.ok(
        sep >= 0.18,
        `lanes ${i} (${yaws[i].toFixed(3)}) and ${j} (${yaws[j].toFixed(3)}) overlap (sep=${sep.toFixed(3)} < 0.18 rad)`
      );
    }
  }
});

test('A3-3: R-PEN enters micro-refill at 0.395 ink (no deadzone), moves at nearOwn=0.50, and holds sprinkler recover > 1.0s', () => {
  const G = { time: 40, match: { mode: 'turf', time: 100 } };
  const pencil = {
    id: 303,
    team: 0,
    grounded: true,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', sub: 'sprinkler', chargeTime: 1.2 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 0, pending: false } },
    intent: { fire: false, squid: false, sub: false, special: false },
  };
  const brain = { t: 40, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, bombCd: 0 };
  const move = makeMove(0, 1);

  // At 0.395 ink on own ink: must enter micro-refill instead of deadzone stall, and keep moving at nearOwn=0.50
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, move, true, 0, 0.395, {
    pitchReady: true,
    wantPaintNow: true,
    cache: { multiActive: true, nearOwn: 0.50, effOwn: 0.25 },
  });
  assert.equal(brain._chargerMicroRefill, true, 'enters micro-refill at 0.395 ink without 0.39..0.40 deadzone');
  assert.equal(pencil.intent.squid, true, 'dives to refill at 0.395 ink');
  assert.ok(Math.hypot(move.x, move.z) > 0.5, 'preserves moving micro-refill at nearOwn=0.50');

  // Sprinkler recovery timer must exceed 1.0s inkRecoverStop
  const spBrain = { bombCd: 0 };
  const spActor = {
    team: 0, grounded: true, groundTeam: 1, pos: { x: 0, y: 0, z: 0 },
    weapon: { id: 's3-charger-pencil', sub: 'sprinkler', sourceMainActor: 'WeaponChargerPencil' },
    weaponRunner: { cooldown: 0, charging: false, catalogState: { rounds: 0, pending: false } },
    intent: { fire: false, squid: false, sub: false, special: false },
  };
  const threw = botTrySprinklerTurfThrow(spBrain, G, spActor, 0.90, { multiActive: true, effOwn: 0.25 });
  assert.equal(threw, true);
  assert.ok(spBrain._sprinklerRecoverT >= 1.20, `expected R-PEN _sprinklerRecoverT >= 1.20s, got ${spBrain._sprinklerRecoverT}`);
});

test('A3-4: R-PEN suppresses mid-duel sprinkler with loaded rounds/charging, allows hp<50 close retreat, and bounds round hold stall', () => {
  const move = makeMove(0, 1);
  const pencil = {
    id: 304,
    team: 0,
    alive: true,
    hp: 80,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', sub: 'sprinkler', rangeMax: 26.04 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds: 3, pending: false } },
    intent: { fire: false, squid: false, sub: true, special: false },
    _prevIntent: { fire: false },
  };
  const brain = { react: 0, strafeS: 0.5, _bombAim: true, bombCd: 0 };

  botWeakWeaponCombat(brain, {}, pencil, 1 / 60, move, {
    family: 'charger', dist: 24.5, range: 23.4, dx: 0, dz: 24.5,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.80,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(pencil.intent.sub, false, 'suppresses mid-duel sprinkler when loadedRounds > 0');
  assert.equal(brain._bombAim, false, 'clears _bombAim when suppressing mid-duel sprinkler');
  assert.equal(pencil.intent.fire, true, 'fires loaded round within real 26.04m reach instead of throwing sprinkler');

  // Close-range hp < 50 retreat valve
  const lowPencil = {
    hp: 45,
    weapon: { id: 's3-charger-pencil' },
    weaponRunner: { catalogState: { rounds: 3 } },
    pos: { x: 0, y: 0, z: 0 },
  };
  // 2026-12-11 contract change (bot-engagement.mjs botLowHpRetreatWorthwhile): inside the
  // visible enemy's reach (default 9.5 m + 0.5 m margin when its weapon is unknown) a
  // non-shooter/dualies Bot with its next hit ready (loaded rounds, charge >= 0.75 for
  // chargers, cooldown <= 0.25 s) fights on; the per-weapon valves apply where escape works.
  assert.equal(
    shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 11 } } }, lowPencil),
    true,
    'R-PEN with hp=45 and enemy at 11m allows retreat even with loaded rounds'
  );
  assert.equal(
    shouldAllowCommonRetreat({ seeTimer: 1.2, target: { pos: { x: 0, y: 0, z: 8 } } }, lowPencil),
    false,
    'R-PEN inside the enemy reach fires its loaded rounds'
  );

  // A falling edge fires an already-paid loaded round, not a free cancel.
  const holdBrain = { react: 0, strafeS: 0.5 };
  pencil.intent.sub = false;
  pencil.intent.fire = true;
  pencil._prevIntent.fire = true;
  for (let i = 0; i < 15; i++) {
    applyChargerCombat(holdBrain, {}, pencil, 0.02, makeMove(), {
      dist: 16, range: 23.4, dx: 0, dz: 16,
      enemyVisible: true, aimed: false, off: 0.30, inkFrac: 0.50,
      idealYaw: 0, idealPitch: 0, wantYaw: 0.30, wantPitch: 0,
    });
    assert.equal(pencil.intent.fire,true,'off-target loaded round must survive the old timer limit');
  }
  applyChargerCombat(holdBrain, {}, pencil, 0.02, makeMove(), {
    dist:16,range:23.4,dx:0,dz:16,enemyVisible:true,aimed:true,off:0.01,inkFrac:0.50,
    idealYaw:0,idealPitch:0,wantYaw:0.01,wantPitch:0,
  });
  assert.equal(pencil.intent.fire,false,'release once aim converges');
});

test('A3-5: Bamboozler 14 enters micro-refill at 0.18 ink before falling below 0.12 common refill threshold', () => {
  const G = { time: 20, match: { mode: 'turf', time: 100 } };
  const bamboo = {
    id: 305,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { sourceMainActor: 'WeaponChargerLight', id: 's3-charger-light', chargeTime: 0.33 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  const brain = { t: 20, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0 };

  applyChargerTurfPaint(brain, G, bamboo, 1 / 60, makeMove(), true, 0, 0.18, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(brain._chargerMicroRefill, true, 'Bamboozler enters micro-refill at 0.18 ink');
  assert.equal(bamboo.intent.squid, true, 'Bamboozler submerges to micro-refill at 0.18 ink');
  assert.equal(bamboo.intent.fire, false, 'Bamboozler does not start 0.07-cost full charge at 0.18 ink');
});

test('A3-6: Bamboozler 14 does not flap into squid during 0.09s post-shot cooldown', () => {
  const G = { time: 22, match: { mode: 'turf', time: 100 } };
  const bamboo = {
    id: 306,
    team: 0,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    weapon: { sourceMainActor: 'WeaponChargerLight', id: 's3-charger-light', chargeTime: 0.33 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0.09 },
    intent: { fire: false, squid: false },
  };
  const brain = { t: 22, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0 };

  applyChargerTurfPaint(brain, G, bamboo, 1 / 60, makeMove(), true, 0, 0.70, {
    pitchReady: true,
    wantPaintNow: true,
  });
  assert.equal(bamboo.intent.squid, false, 'Bamboozler suppresses 3F squid dip during 0.09s post-shot cooldown');
});

test('A3-7: s3-charger-quick, s3-charger-keeper, and Bamboozler combat closeCharge remain strictly untouched', () => {
  assert.equal(CHARGER_PAINT_TUNING.quick.swimRefillFloor, 0.20);
  assert.equal(CHARGER_PAINT_TUNING.quick.postShotSwimMinCd, 0.05);
  assert.equal(CHARGER_PAINT_TUNING.keeper.swimRefillFloor, 0.18);
  assert.equal(CHARGER_PAINT_TUNING.keeper.postShotSwimMinCd, 0.05);
  assert.equal(CHARGER_COMBAT_TUNING.bamboo.closeCharge, 0.62, 'Bamboozler combat closeCharge must remain unchanged');

  for (const id of ['s3-charger-quick', 's3-charger-keeper']) {
    const actor = {
      hp: 20,
      weapon: { id },
      weaponRunner: { charging: true, charge: 0.8 },
      pos: { x: 0, y: 0, z: 0 },
    };
    assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.5, target: { pos: { x: 0, y: 0, z: 12 } } }, actor), true);
    // Shared escape-feasibility gate (2026-12-11): a ready 0.8 charge inside the enemy reach is fired.
    assert.equal(shouldAllowCommonRetreat({ seeTimer: 1.5, target: { pos: { x: 0, y: 0, z: 8 } } }, actor), false);
  }
});

test('A3-8 (Phase 4 R2): longscope override longLineInkMin=0.30, bamboo lowInkFloor=0.08 holds full charge at 0.14 ink, and _sprinklerRecoverT protects R-PEN rounds', () => {
  // 1. s3-charger-longscope at inkFrac=0.29 must NOT start full charge (override longLineInkMin=0.30)
  const lsBrain = { t: 10, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0, _chargerTargetLen: 22 };
  const lsActor = {
    id: 401,
    team: 0,
    alive: true,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    aimPitch: 0,
    weapon: { id: 's3-charger-longscope', sourceMainActor: 'WeaponChargerLongScope', scoped: true, chargeTime: 1.53 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0 },
    intent: { fire: false, squid: false },
  };
  applyChargerTurfPaint(lsBrain, { time: 10, paint: { grid: new Uint8Array(4), regionStats: () => ({ own: 0, enemy: 0, empty: 1, n: 10 }) } }, lsActor, 1 / 60, { x: 0, y: 0, z: 1, set() {}, multiplyScalar() {} }, true, 0, 0.29, {
    wantPaintNow: true,
    pitchReady: true,
    cache: { effOwn: 0.1, effEnemy: 0, farUnpaintedDist: 20, farNeed: 0.9, nearUnpainted: false },
  });
  assert.ok(
    (lsBrain._chargerActiveTargetCharge || 0) < 0.95,
    `s3-charger-longscope at 0.29 ink must not start full charge (got targetCharge=${lsBrain._chargerActiveTargetCharge})`
  );

  // 2. Bamboozler 14 mid-charge at 0.145 ink (started at 0.215, spent 0.07) must NOT emergency-release before 1.00
  const bBrain = { t: 10, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, sweep: 0, _chargerActiveTargetCharge: 1.0 };
  const bActor = {
    id: 402,
    team: 0,
    alive: true,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    aimPitch: 0,
    weapon: { id: 's3-charger-light', sourceMainActor: 'WeaponChargerLight', chargeTime: 0.33 },
    weaponRunner: { charging: true, charge: 0.92, cooldown: 0 },
    intent: { fire: true, squid: false },
  };
  applyChargerTurfPaint(bBrain, { time: 10 }, bActor, 1 / 60, { x: 0, y: 0, z: 1, set() {}, multiplyScalar() {} }, true, 0, 0.145, {
    wantPaintNow: true,
    pitchReady: true,
    cache: { effOwn: 0.1, effEnemy: 0, farUnpaintedDist: 14, farNeed: 0.9, nearUnpainted: false },
  });
  assert.equal(bActor.intent.fire, true, 'Bamboozler 14 at 0.145 ink / 0.92 charge must finish 1.00 full charge without lowInk abort');

  // 3. R-PEN _sprinklerRecoverT must NOT force it.squid=true while loaded rounds > 0
  const pBrain = {
    t: 10,
    _sprinklerRecoverT: 0.8,
    _turfPaintLatch: true,
    _turfPaintValidated: true,
    paintPause: 0,
    sweep: 0,
    _pencilYaws: [0, 0.2, -0.2, 0.4, -0.4],
    _pencilQueueLen: 5,
    _pencilQueueIdx: 1,
    _pencilLastRounds: 4,
  };
  const pActor = {
    id: 403,
    team: 0,
    alive: true,
    groundTeam: 1,
    pos: { x: 0, y: 0, z: 0 },
    aimYaw: 0,
    aimPitch: 0,
    weapon: { id: 's3-charger-pencil', sourceMainActor: 'WeaponChargerPencil', family: 'charger', chargeTime: 1.2 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0.05, catalogState: { rounds: 4 } },
    intent: { fire: false, squid: false },
  };
  botApplyTurfPaintMechanics(pBrain, { time: 10 }, pActor, 1 / 60, { x: 0, y: 0, z: 1, set() {}, multiplyScalar() {} }, true, 0, 0.5, {
    wantPaintNow: false,
    pitchReady: true,
    cache: { effOwn: 0.8, effEnemy: 0, farUnpaintedDist: 4, farNeed: 0.1, nearUnpainted: false },
  });
  assert.equal(pActor.intent.squid, false, '_sprinklerRecoverT must not force squid=true and cancel R-PEN loaded rounds');
});

test('R-PEN held round preserves active detour and survives short LOS loss at 30/60/120 Hz', () => {
  for (const hz of [30,60,120]) {
    const target = {};
    const brain = {react:0, strafeS:0.5, target, path:[0,1], pi:0, _combatDirectTarget:null, lostTimer:0};
    const actor = {
      id:501, team:0, alive:true, hp:100, groundTeam:1, pos:{x:0,y:0,z:0},
      weapon:{id:'s3-charger-pencil',sourceMainActor:'WeaponChargerPencil',rangeMax:26.04},
      weaponRunner:{charging:false,charge:0,cooldown:0,catalogState:{rounds:3,pending:false,pressed:true}},
      intent:{fire:true,squid:false}, _prevIntent:{fire:true},
    };
    const ctx = {dist:20,range:23.4,dx:0,dz:20,enemyVisible:true,aimed:false,off:0.30,inkFrac:0.8,
      idealYaw:0,idealPitch:0,wantYaw:0.30,wantPitch:0};
    for (let i=0;i<Math.ceil(hz*0.3);i++) {
      const move=makeMove(1,0);
      applyChargerCombat(brain,{},actor,1/hz,move,ctx);
      assert.equal(actor.intent.fire,true);
      assert.equal(move.x,1);
      assert.equal(move.z,0);
    }
    brain.lostTimer=0.1;
    applyChargerCombat(brain,{},actor,1/hz,makeMove(),{...ctx,enemyVisible:false});
    assert.equal(actor.intent.fire,true,'temporary LOS loss must not consume a loaded round');
    applyChargerCombat(brain,{},actor,1/hz,makeMove(),{...ctx,aimed:true,off:0.01});
    assert.equal(actor.intent.fire,false,'release after the aim converges');
  }
});

test('R-PEN persistent tracking error switches to verified floor aim and releases once settled', () => {
  for (const hz of [30,60,120]) {
    const brain={react:0,strafeS:0.5,aimYaw:0,aimPitch:0};
    const actor={id:502,team:0,alive:true,grounded:true,hp:100,groundTeam:1,pos:{x:0,y:0,z:0},
      weapon:{id:'s3-charger-pencil',sourceMainActor:'WeaponChargerPencil',rangeMax:26.04},
      weaponRunner:{charging:false,charge:0,cooldown:0,catalogState:{rounds:3,pending:false,pressed:true}},
      intent:{fire:true,squid:false},_prevIntent:{fire:true}};
    const ctx={dist:8,range:23.4,dx:0,dz:8,enemyVisible:true,aimed:false,off:0.30,inkFrac:0.8,
      idealYaw:0.3,idealPitch:0,wantYaw:0.3,wantPitch:0};
    let blocked=true;
    const G={level:{groundHeight:()=>0},paint:{regionStats(x,y,z,r,team,out){return Object.assign(out,{own:0,enemy:0,empty:1,n:1});}},
      physics:{raycast(o,d,len,out){out.hit=blocked;out.dist=blocked?1:0;return out;}}};
    for(let i=0;i<hz;i++) {
      applyChargerCombat(brain,G,actor,1/hz,makeMove(),ctx);
      assert.equal(actor.intent.fire,true,'obstructed floor must not trigger blind release');
    }
    blocked=false;
    const aim=applyChargerCombat(brain,G,actor,1/hz,makeMove(),ctx);
    assert.ok(aim.wantPitch<0);
    assert.equal(actor.intent.fire,true,'wait until the normal aim controller settles');
    brain.aimYaw=aim.wantYaw;brain.aimPitch=aim.wantPitch;
    brain.seeTimer=1;brain.lostTimer=0.2;
    applyChargerCombat(brain,G,actor,1/hz,makeMove(),ctx);
    assert.equal(actor.intent.fire,true,'remembered enemy is not current visibility');
    brain.seeTimer=2;brain.lostTimer=0;
    // Reacquire after brief occlusion: the hold timer was reset.
    for(let i=0;i<Math.ceil(0.65*hz);i++) applyChargerCombat(brain,G,actor,1/hz,makeMove(),ctx);
    applyChargerCombat(brain,G,actor,1/hz,makeMove(),ctx);
    assert.equal(actor.intent.fire,false,'release held round only after aligning with verified floor');
  }
});
