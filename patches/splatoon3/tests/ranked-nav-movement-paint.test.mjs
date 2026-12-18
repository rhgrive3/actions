import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRankedNavMovementPaint,
  clearRankedTransitLatches,
  SWIM_ENTRY_PROBE_RADIUS,
} from '../runtime/ranked/nav-movement-paint.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';
import { WATER_GUARD_SURFACE_SEC } from '../runtime/ranked/nav-reachability.mjs';

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const k of Object.keys(obj)) deepFreeze(obj[k]);
  return obj;
}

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
  };
}

function makeFixture(overrides = {}) {
  const weapon = deepFreeze(overrides.weapon || {
    id: 'shooter',
    kind: 'shooter',
    behaviorKind: 'shooter',
    range: 12,
    inkCost: 0.9,
    inkRecoverStop: 0.33,
    catalogRecord: { family: 'shooter' },
  });
  const actor = {
    alive: true,
    team: 0,
    slot: 0,
    grounded: true,
    groundTeam: overrides.groundTeam ?? 0,
    ground: overrides.ground || { grate: false },
    climbing: overrides.climbing ?? false,
    superJumpState: overrides.superJumpState ?? null,
    specialActive: overrides.specialActive ?? null,
    ink: overrides.ink ?? 85,
    pos: { x: 0, y: 0, z: 0, ...(overrides.pos || {}) },
    yaw: 0,
    aimPitch: 0,
    weapon,
    weaponRunner: {
      cooldown: 0,
      charging: false,
      charge: 0,
      streaming: false,
      rolling: false,
      s3ReleaseHold: false,
      catalogState: { pending: false, rounds: 0 },
      ...(overrides.weaponRunner || {}),
    },
    intent: {
      fire: overrides.initFire ?? false,
      squid: overrides.initSquid ?? false,
      sub: false,
      special: overrides.initSpecial ?? false,
      jump: false,
      throw: false,
      move: makeMove(0, 1),
    },
    _prevIntent: { fire: false, squid: false },
    _s3BotFormIntentBypass: false,
  };
  const brain = {
    a: actor,
    t: 1.0,
    path: null,
    pi: 0,
    diff: deepFreeze({ awareness: 21, reaction: 0.25, aimError: 0.08, fireDiscipline: 0.7 }),
    _rankedWallClimbActive: overrides.wallClimbActive ?? false,
  };
  // Forward probe (radius 1 m) and swim-entry probe (SWIM_ENTRY_PROBE_RADIUS) are counted apart.
  let probeCalls = 0;
  let entryProbeCalls = 0;
  let entryPaintState = null;
  let paintState = { own: overrides.fwdOwn ?? 0, enemy: overrides.fwdEnemy ?? 0, empty: 1 - (overrides.fwdOwn ?? 0) - (overrides.fwdEnemy ?? 0), n: 12 };
  const G = {
    time: 1.0,
    paint: {
      regionStats(x, y, z, r, team, out) {
        const entry = r === SWIM_ENTRY_PROBE_RADIUS;
        if (entry) entryProbeCalls++; else probeCalls++;
        const st = entry && entryPaintState ? entryPaintState : paintState;
        const res = out || {};
        res.own = st.own;
        res.enemy = st.enemy;
        res.empty = Math.max(0, 1 - st.own - st.enemy);
        res.n = st.n;
        return res;
      },
    },
    level: { groundHeight: () => 0 },
  };
  return {
    actor,
    brain,
    G,
    getProbeCalls: () => probeCalls,
    getEntryProbeCalls: () => entryProbeCalls,
    setPaintState(own, enemy = 0, n = 12) {
      paintState = { own, enemy, empty: Math.max(0, 1 - own - enemy), n };
    },
    // Ground just ahead (swim-entry probe); null follows setPaintState.
    setEntryPaintState(own, enemy = 0, n = 12) {
      entryPaintState = { own, enemy, empty: Math.max(0, 1 - own - enemy), n };
    },
  };
}

test('Tower ride (far unpainted ground): paints forward, then transitions to swim with single-edge form bypass', () => {
  const { actor, brain, G, setPaintState } = makeFixture({ groundTeam: 0, fwdOwn: 0.0 });
  const move = makeMove(0, 1);
  const engine = { mode: 'tower' };
  const goal = { pos: [0, 0, 20], action: 'ride' };

  // 1. Far unpainted ground -> TRANSIT_PAINT
  const r1 = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, engine, {}, G, {
    action: 'ride',
    horizontal: 20,
    dy: 0,
    wantYaw: 0,
    wantPitch: -0.1,
    alreadyRiding: false,
    rainmakerCarrier: false,
    clamThrow: null,
    towerHalfSize: 1.4,
    weaponRange: 12,
  });
  assert.equal(r1.handled, true);
  assert.equal(actor.intent.fire, true);
  assert.equal(actor.intent.squid, false);
  assert.equal(actor._s3BotFormIntentBypass, false);

  // 2. Own ink established underfoot and ahead after >=0.28s paint -> TRANSIT_SWIM with 1-frame bypass edge
  actor.groundTeam = 1;
  setPaintState(0.85, 0);
  brain.t += 0.30;
  const r2 = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 18 }, goal, engine, {}, G, {
    action: 'ride',
    horizontal: 18,
    dy: 0,
    wantYaw: 0,
    wantPitch: -0.1,
    alreadyRiding: false,
    rainmakerCarrier: false,
    clamThrow: null,
    towerHalfSize: 1.4,
    weaponRange: 12,
  });
  assert.equal(r2.handled, true);
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, true);
  assert.equal(actor._s3BotFormIntentBypass, false);

  // 3. Subsequent swim frame must NOT re-trigger _s3BotFormIntentBypass (anti-flicker)
  actor._s3BotFormIntentBypass = false;
  brain.t += 1 / 60;
  const r3 = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 17.8 }, goal, engine, {}, G, {
    action: 'ride',
    horizontal: 17.8,
    dy: 0,
    wantYaw: 0,
    wantPitch: -0.1,
    alreadyRiding: false,
    rainmakerCarrier: false,
    clamThrow: null,
    towerHalfSize: 1.4,
    weaponRange: 12,
  });
  assert.equal(r3.handled, true);
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, true);
  assert.equal(actor._s3BotFormIntentBypass, false);
});

test('Clams throw: paints when out of range (25m) and yields { handled: false } when reachable', () => {
  const { actor, brain, G } = makeFixture({ groundTeam: 0, fwdOwn: 0.1 });
  const move = makeMove(1, 0);
  const engine = { mode: 'clams' };
  const goal = { pos: [25, 0, 0], action: 'throw', aim: [25, 2, 0] };

  const outOfRange = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 25, y: 0, z: 0 }, goal, engine, {}, G, {
    action: 'throw',
    horizontal: 25,
    dy: 0,
    wantYaw: Math.PI / 2,
    wantPitch: 0.2,
    alreadyRiding: false,
    rainmakerCarrier: false,
    clamThrow: { reachable: false, point: { x: 25, y: 2, z: 0 } },
    weaponRange: 12,
  });
  assert.equal(outOfRange.handled, true);
  assert.equal(actor.intent.fire, true);
  assert.equal(actor.intent.squid, false);

  const inRange = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 10, y: 0, z: 0 }, goal, engine, {}, G, {
    action: 'throw',
    horizontal: 10,
    dy: 0,
    wantYaw: Math.PI / 2,
    wantPitch: 0.3,
    alreadyRiding: false,
    rainmakerCarrier: false,
    clamThrow: { reachable: true, point: { x: 10, y: 2, z: 0 } },
    weaponRange: 12,
  });
  assert.equal(inRange.handled, false);
});

test('Zones paint: swims without waste when far on own ink; yields { handled: false } within 7.5m', () => {
  const { actor, brain, G } = makeFixture({ groundTeam: 1, fwdOwn: 0.85, initFire: true, initSquid: false });
  const move = makeMove(0, 1);
  const engine = { mode: 'zones' };
  const goal = { pos: [0, 0, 22], action: 'paint' };

  const far = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 22 }, goal, engine, {}, G, {
    action: 'paint',
    horizontal: 22,
    dy: 0,
    wantYaw: 0,
    wantPitch: -0.1,
    alreadyRiding: false,
    rainmakerCarrier: false,
    weaponRange: 12,
  });
  assert.equal(far.handled, true);
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, true);

  const near = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 6 }, goal, engine, {}, G, {
    action: 'paint',
    horizontal: 6.0,
    dy: 0,
    wantYaw: 0,
    wantPitch: -0.1,
    alreadyRiding: false,
    rainmakerCarrier: false,
    weaponRange: 12,
  });
  assert.equal(near.handled, false);
});

test('Rainmaker carry & barrier: strict fire/squid mutual exclusion and carrier/LOS protection', () => {
  const { actor, brain, G } = makeFixture({ groundTeam: 1, fwdOwn: 0.9, initFire: true, initSquid: true });
  const move = makeMove(0, 1);
  const engine = { mode: 'rainmaker' };

  // Non-carrier carry on own ink: must eliminate fire+squid simultaneous ON bug
  const carryRes = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 18 }, { pos: [0, 0, 18], action: 'carry' }, engine, {}, G, {
    action: 'carry',
    horizontal: 18,
    dy: 0,
    wantYaw: 0,
    wantPitch: 0,
    alreadyRiding: false,
    rainmakerCarrier: false,
    weaponRange: 12,
  });
  assert.equal(carryRes.handled, true);
  assert.equal(actor.intent.fire && actor.intent.squid, false);
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, true);

  // Rainmaker carrier -> strictly unhandled
  const carrierRes = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 18 }, { pos: [0, 0, 18], action: 'carry' }, engine, {}, G, {
    action: 'carry',
    horizontal: 18,
    dy: 0,
    wantYaw: 0,
    wantPitch: 0,
    alreadyRiding: false,
    rainmakerCarrier: true,
    weaponRange: 12,
  });
  assert.equal(carrierRes.handled, false);

  // Barrier out of range on own ink -> swim; in range with clear LOS -> unhandled
  const barrierFar = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 24 }, { pos: [0, 0, 24], action: 'barrier', aim: [0, 1, 24] }, engine, {}, G, {
    action: 'barrier',
    horizontal: 24,
    dy: 0,
    wantYaw: 0,
    wantPitch: 0,
    alreadyRiding: false,
    rainmakerCarrier: false,
    barrierLosClear: true,
    weaponRange: 12,
  });
  assert.equal(barrierFar.handled, true);
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, true);

  const barrierNear = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 8 }, { pos: [0, 0, 8], action: 'barrier', aim: [0, 1, 8] }, engine, {}, G, {
    action: 'barrier',
    horizontal: 8,
    dy: 0,
    wantYaw: 0,
    wantPitch: 0,
    alreadyRiding: false,
    rainmakerCarrier: false,
    barrierLosClear: true,
    weaponRange: 12,
  });
  assert.equal(barrierNear.handled, false);
});

test('Objective & traversal guards return { handled: false } (riding, tower hop, wall climb, close defend/collect, idle move)', () => {
  const { actor, brain, G } = makeFixture({ groundTeam: 0, fwdOwn: 0 });
  const move = makeMove(0, 1);

  // alreadyRiding
  assert.equal(
    applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 1 }, { pos: [0, 0, 1], action: 'defend' }, { mode: 'tower' }, {}, G, {
      action: 'defend', horizontal: 10, alreadyRiding: true,
    }).handled,
    false
  );

  // Tower hop guard (horizontal <= towerHalfSize + 2.2 = 3.6)
  assert.equal(
    applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 1, z: 3.5 }, { pos: [0, 1, 3.5], action: 'ride' }, { mode: 'tower' }, {}, G, {
      action: 'ride', horizontal: 3.5, towerHalfSize: 1.4, alreadyRiding: false,
    }).handled,
    false
  );

  // Wall climb active clears transit latches and yields
  brain._rkNavPaintLatch = true;
  brain._rankedWallClimbActive = true;
  assert.equal(
    applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 15 }, { pos: [0, 0, 15], action: 'ride' }, { mode: 'tower' }, {}, G, {
      action: 'ride', horizontal: 15, alreadyRiding: false,
    }).handled,
    false
  );
  assert.equal(brain._rkNavPaintLatch, false);
  brain._rankedWallClimbActive = false;

  // Close aimed defend
  assert.equal(
    applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 5 }, { pos: [0, 0, 5], action: 'defend', aim: [0, 1, 5] }, { mode: 'rainmaker' }, {}, G, {
      action: 'defend', horizontal: 5, weaponRange: 12,
    }).handled,
    false
  );

  // Close collect
  assert.equal(
    applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 2 }, { pos: [0, 0, 2], action: 'collect' }, { mode: 'clams' }, {}, G, {
      action: 'collect', horizontal: 2.0,
    }).handled,
    false
  );

  // Tiny move (< 0.05)
  assert.equal(
    applyRankedNavMovementPaint(brain, 1 / 60, makeMove(0.01, 0.01), { x: 0, y: 0, z: 15 }, { pos: [0, 0, 15], action: 'ride' }, { mode: 'tower' }, {}, G, {
      action: 'ride', horizontal: 15,
    }).handled,
    false
  );
});

test('Safe ink refill on own ink vs no dry-ground squid when low ink off own ink', () => {
  // Low ink on own ink with unpainted ahead -> hold submerged on own ink
  const f1 = makeFixture({ groundTeam: 1, fwdOwn: 0.1, ink: 12 });
  const move1 = makeMove(0, 1);
  const r1 = applyRankedNavMovementPaint(f1.brain, 1 / 60, move1, { x: 0, y: 0, z: 20 }, { pos: [0, 0, 20], action: 'ride' }, { mode: 'tower' }, {}, f1.G, {
    action: 'ride', horizontal: 20, weaponRange: 12,
  });
  assert.equal(r1.handled, true);
  assert.equal(f1.actor.intent.fire, false);
  assert.equal(f1.actor.intent.squid, true);
  assert.equal(move1.x, 0);
  assert.equal(move1.z, 0);

  // Very low ink off own ink -> NEVER enter dry-ground squid; return UNHANDLED for native fallback
  const f2 = makeFixture({ groundTeam: 0, fwdOwn: 0.0, ink: 5 });
  const move2 = makeMove(0, 1);
  const r2 = applyRankedNavMovementPaint(f2.brain, 1 / 60, move2, { x: 0, y: 0, z: 20 }, { pos: [0, 0, 20], action: 'ride' }, { mode: 'tower' }, {}, f2.G, {
    action: 'ride', horizontal: 20, weaponRange: 12,
  });
  assert.equal(r2.handled, false);
  assert.equal(f2.actor.intent.fire, false);
  assert.equal(f2.actor.intent.squid, false);
});

test('Weapon-family legal controls & zero mutation of frozen weapon/diff across shooter, roller, charger, splatling, brush, brella', () => {
  const weapons = [
    { id: 'shooter', kind: 'shooter', behaviorKind: 'shooter', range: 12, inkCost: 0.9, catalogRecord: { family: 'shooter' } },
    { id: 'roller', kind: 'roller', behaviorKind: 'roller', range: 9, inkCost: 8.5, catalogRecord: { family: 'roller' } },
    { id: 'charger', kind: 'charger', behaviorKind: 'charger', range: 24, rangeMax: 24, inkCost: 18, catalogRecord: { family: 'charger' } },
    { id: 'splatling', kind: 'splatling', behaviorKind: 'splatling', range: 18, inkCost: 22.5, catalogRecord: { family: 'splatling' } },
    { id: 's3-brush-normal', kind: 'catalog', behaviorKind: 'roller', range: 7, inkCost: 3.2, brush: true, catalogRecord: { family: 'brush' } },
    { id: 's3-shelter-normal', kind: 'catalog', behaviorKind: 'shooter', range: 11, inkCost: 6.3, catalogRecord: { family: 'brella' } },
  ];

  for (const w of weapons) {
    const { actor, brain, G } = makeFixture({ weapon: w, groundTeam: 0, fwdOwn: 0.0, ink: 90 });
    const move = makeMove(0, 1);
    const res = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, { pos: [0, 0, 20], action: 'ride' }, { mode: 'tower' }, {}, G, {
      action: 'ride', horizontal: 20, weaponRange: w.range,
    });
    assert.equal(res.handled, true, `${w.id} should be handled`);
    assert.equal(actor.intent.fire, true, `${w.id} should initiate legal transit fire on dry ground`);
    assert.equal(actor.intent.squid, false, `${w.id} must not simultaneously squid`);

    // Charge weapons must release at transit cap instead of holding forever
    if (w.kind === 'charger' || w.kind === 'splatling') {
      actor.weaponRunner.charging = true;
      actor.weaponRunner.charge = 0.40;
      brain.t += 0.1;
      applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 19 }, { pos: [0, 0, 19], action: 'ride' }, { mode: 'tower' }, {}, G, {
        action: 'ride', horizontal: 19, weaponRange: w.range,
      });
      assert.equal(actor.intent.fire, false, `${w.id} must release charge at transit cap`);
    }

    // Brella must respect tap-fire rising edge (never hold continuously to lock canopy)
    if (w.catalogRecord.family === 'brella') {
      actor._prevIntent.fire = true;
      brain.t += 1 / 60;
      applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 19 }, { pos: [0, 0, 19], action: 'ride' }, { mode: 'tower' }, {}, G, {
        action: 'ride', horizontal: 19, weaponRange: w.range,
      });
      assert.equal(actor.intent.fire, false, 'brella must release trigger between tap shots');
    }
  }
});

test('Forward probe cache throttles regionStats calls and clearRankedTransitLatches resets cleanly', () => {
  const { actor, brain, G, getProbeCalls, getEntryProbeCalls } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
  const move = makeMove(0, 1);
  const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };
  const goal = { pos: [0, 0, 20], action: 'ride' };

  // 4 consecutive frames without moving >1.2m or crossing 0.10s -> only 1 regionStats call
  for (let i = 0; i < 4; i++) {
    brain.t = 1.0 + i * (1 / 60);
    applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  }
  assert.equal(getProbeCalls(), 1);
  // The swim-entry probe is throttled the same way.
  assert.equal(getEntryProbeCalls(), 1);

  // Moving > 1.2m triggers resample
  actor.pos.z = 1.5;
  brain.t += 1 / 60;
  applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  assert.equal(getProbeCalls(), 2);

  // Clear latches forces fresh probe on next call
  clearRankedTransitLatches(brain);
  assert.equal(brain._rkNavPaintLatch, false);
  assert.equal(brain._rkNavRefillLatch, false);
  assert.equal(brain._rkNavPrevState, 'none');
  applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  assert.equal(getProbeCalls(), 3);
});

test('Coordinates with stabilizeBotForm: immediate paint->swim after >=0.28s paint without flicker', () => {
  const { actor, brain, G, setPaintState } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
  const move = makeMove(0, 1);
  const goal = { pos: [0, 0, 20], action: 'ride' };
  const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };

  // Start in squid form so switching to kid arms stabilizeBotForm's 0.30s hold timer.
  applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  stabilizeBotForm(actor, 1 / 60, false, G);
  assert.equal(actor.intent.squid, true);

  // Hit unpainted ground -> paint for 18 ticks (0.30s >= 0.28s minimum paint dwell).
  actor.groundTeam = 0;
  setPaintState(0.0, 0);
  for (let i = 0; i < 18; i++) {
    brain.t += 1 / 60;
    applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
    stabilizeBotForm(actor, 1 / 60, false, G);
    assert.equal(actor.intent.squid, false);
  }

  // Own ink appears after >=0.30s paint -> smoothly transitions to squid via BOT_FORM_HOLD without bypass spam.
  actor.groundTeam = 1;
  setPaintState(0.9, 0);
  brain.t += 1 / 60;
  applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 19 }, goal, { mode: 'tower' }, {}, G, ctx);
  assert.equal(actor._s3BotFormIntentBypass, false);
  stabilizeBotForm(actor, 1 / 60, false, G);
  assert.equal(actor.intent.squid, true);
  assert.equal(actor.intent.fire, false);
});

test('Airborne swim jump preserves squid momentum and roller on enemy ink with 3-10% ink still fires or delegates', () => {
  const { actor, brain, G } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
  const move = makeMove(0, 1);
  const goal = { pos: [0, 0, 20], action: 'ride' };
  const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };

  // Grounded swim with jump takeoff + stabilizeBotForm must stay squid (preserves swimJumpVel 9.4)
  for (let i = 0; i < 20; i++) {
    brain.t += 1 / 60;
    applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
    stabilizeBotForm(actor, 1 / 60, false, G);
  }
  actor.intent.jump = true;
  brain.t += 1 / 60;
  const r1 = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  stabilizeBotForm(actor, 1 / 60, false, G);
  assert.equal(r1.handled, true);
  assert.equal(actor.intent.squid, true);

  // Airborne frame after takeoff (grounded = false, groundTeam = 0) -> stays squid through stabilizeBotForm
  actor.intent.jump = false;
  actor.grounded = false;
  actor.groundTeam = 0;
  brain.t += 1 / 60;
  const r2 = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 19 }, goal, { mode: 'tower' }, {}, G, ctx);
  stabilizeBotForm(actor, 1 / 60, false, G);
  assert.equal(r2.handled, true);
  assert.equal(actor.intent.fire, false);
  assert.equal(actor.intent.squid, true);

  // Roller on enemy ink with 8% ink must fire or yield UNHANDLED (never silent no-fire walk)
  const fR = makeFixture({
    groundTeam: 2,
    fwdOwn: 0.0,
    fwdEnemy: 0.8,
    ink: 8,
    weapon: { id: 'roller', kind: 'roller', behaviorKind: 'roller', range: 9, inkCost: 8.5, catalogRecord: { family: 'roller' } },
  });
  const rR = applyRankedNavMovementPaint(fR.brain, 1 / 60, makeMove(0, 1), { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, fR.G, ctx);
  assert.ok(!rR.handled || fR.actor.intent.fire === true, 'roller on enemy ink with 8% ink must fire or delegate');
});

test('Roller paints unpainted ground (gt=0), reachable Clams throw yields UNHANDLED, and Clams collect SAFE_REFILL keeps moving', () => {
  // 1. Roller on unpainted ground (gt=0) must fire (prevents Zones nonOwnInkNoFireWalk)
  const fR = makeFixture({
    groundTeam: 0,
    fwdOwn: 0.0,
    fwdEnemy: 0.0,
    ink: 80,
    weapon: { id: 'roller', kind: 'roller', behaviorKind: 'roller', range: 9, inkCost: 8.5, catalogRecord: { family: 'roller' } },
  });
  const rR = applyRankedNavMovementPaint(fR.brain, 1 / 60, makeMove(0, 1), { x: 0, y: 0, z: 20 }, { pos: [0, 0, 20], action: 'paint' }, { mode: 'zones' }, {}, fR.G, {
    action: 'paint', horizontal: 20, weaponRange: 9,
  });
  assert.equal(rR.handled, true);
  assert.equal(fR.actor.intent.fire, true, 'roller must paint unpainted ground in transit');
  assert.equal(fR.actor.intent.squid, false, 'must never submerge on unpainted ground');

  // 2. Clams throw at 17.5m (within 18m throw reach) yields UNHANDLED without corrupting aim pitch
  const fT = makeFixture({ groundTeam: 0, fwdOwn: 0.0 });
  const rT = applyRankedNavMovementPaint(fT.brain, 1 / 60, makeMove(0, 1), { x: 0, y: 0, z: 17.5 }, { pos: [0, 0, 17.5], action: 'throw' }, { mode: 'clams' }, {}, fT.G, {
    action: 'throw', horizontal: 17.5, clamThrow: { reachable: true }, weaponRange: 12,
  });
  assert.equal(rT.handled, false, 'Reachable Clams throw must delegate cleanly to ballistic throw aim');

  // 3. Clams collect SAFE_REFILL must not freeze movement to (0,0,0)
  const fC = makeFixture({ groundTeam: 1, fwdOwn: 0.1, fwdEnemy: 0.2, ink: 10 });
  const cMove = makeMove(0, 1);
  const rC = applyRankedNavMovementPaint(fC.brain, 1 / 60, cMove, { x: 0, y: 0, z: 12 }, { pos: [0, 0, 12], action: 'collect' }, { mode: 'clams' }, {}, fC.G, {
    action: 'collect', horizontal: 12, weaponRange: 12,
  });
  assert.equal(rC.handled, true);
  assert.equal(fC.actor.intent.squid, true);
  assert.ok(Math.hypot(cMove.x, cMove.z) > 0.5, 'Clams collect refill must not zero out movement vector');
});

test('R1-regressions: catalog dualies jump-suppress returns handled=true and clams refill stops on enemy ink', () => {
  // 1. Catalog dualies (kind: 'catalog', behaviorKind: 'dualies') near jump must return handled=true with fire=false
  const catDualies = {
    id: 's3-maneuver-short',
    kind: 'catalog',
    behaviorKind: 'dualies',
    range: 10,
    inkCost: 1.0,
    catalogRecord: { family: 'dualies' },
  };
  const f1 = makeFixture({ weapon: catDualies, groundTeam: 0, fwdOwn: 0.0, ink: 80 });
  f1.brain._needJump = true;
  const mv1 = makeMove(0, 1);
  const res1 = applyRankedNavMovementPaint(f1.brain, 1 / 60, mv1, { x: 0, y: 0, z: 20 }, { pos: [0, 0, 20], action: 'ride' }, { mode: 'tower' }, {}, f1.G, {
    action: 'ride', horizontal: 20, weaponRange: 10,
  });
  assert.equal(res1.handled, true, 'must return handled=true to block Layer 2 / nativeFootPaint fallback');
  assert.equal(f1.actor.intent.fire, false);
  assert.equal(f1.actor.intent.squid, false);

  // 2. Clams SAFE_REFILL stops movement when enemy ink is ahead (prevents dry-ink stall)
  const f2 = makeFixture({ groundTeam: 1, fwdOwn: 0.2, fwdEnemy: 0.4, ink: 10 });
  const mv2 = makeMove(0, 1);
  const res2 = applyRankedNavMovementPaint(f2.brain, 1 / 60, mv2, { x: 0, y: 0, z: 20 }, { pos: [0, 0, 20], action: 'carry' }, { mode: 'clams' }, {}, f2.G, {
    action: 'carry', horizontal: 20, weaponRange: 12,
  });
  assert.equal(res2.handled, true);
  assert.equal(f2.actor.intent.squid, true);
  assert.equal(mv2.x, 0);
  assert.equal(mv2.z, 0);
});

test('R2-regression: airborne dualiesJumpSuppress still returns handled=true even when needTransitPaint=false', () => {
  const catDualies = {
    id: 's3-maneuver-short',
    kind: 'catalog',
    behaviorKind: 'dualies',
    range: 10,
    inkCost: 1.0,
    catalogRecord: { family: 'dualies' },
  };
  const f = makeFixture({ weapon: catDualies, groundTeam: 0, fwdOwn: 1.0, fwdEnemy: 0.0, ink: 80 });
  f.actor.grounded = false;
  f.actor.intent.jump = true;
  f.brain._rkNavPrevState = 'jump_suppress';
  const res = applyRankedNavMovementPaint(f.brain, 1 / 60, makeMove(0, 1), { x: 0, y: 0, z: 20 }, { pos: [0, 0, 20], action: 'paint' }, { mode: 'zones' }, {}, f.G, {
    action: 'paint', horizontal: 20, weaponRange: 10,
  });
  assert.equal(res.handled, true, 'must block Layer 2 / nativeFootPaint fallback while airborne jumping');
  assert.equal(f.actor.intent.fire, false);
  assert.equal(f.actor.intent.squid, false);
});

test('PR2098-regression (#4, #16): dualies jump-edge guard reads real NavGraph e.type and edgeType before _needJump', () => {
  for (const weapon of [
    { id: 'dualies', kind: 'dualies', range: 10, inkCost: 1.0 },
    { id: 's3-maneuver-short', kind: 'catalog', behaviorKind: 'dualies', range: 10, inkCost: 1.0, catalogRecord: { family: 'dualies' } },
  ]) {
    const f = makeFixture({ weapon, groundTeam: 0, fwdOwn: 0.0, fwdEnemy: 0.0, ink: 80 });
    f.actor.pos = { x: 0, y: 0, z: 0 };
    f.actor.intent.jump = false;
    f.brain._needJump = false;
    f.brain.path = [0, 1];
    f.brain.pi = 1;
    // Real NavGraph stores edge kind in `type` (nav.js:93) and exposes `edgeType(a, b)` (nav.js:247)
    f.G.nav = {
      nodes: [
        { id: 0, x: 0, y: 0, z: 0, nb: [{ to: 1, cost: 3.5, type: 'jump' }] },
        { id: 1, x: 0, y: 1.1, z: 1.9, nb: [] },
      ],
      edgeType(a, b) {
        return this.nodes[a]?.nb?.find(e => e.to === b)?.type || 'walk';
      },
    };
    const res = applyRankedNavMovementPaint(f.brain, 1 / 60, makeMove(0, 1), { x: 0, y: 1.1, z: 20 }, { pos: [0, 1.1, 20], action: 'ride' }, { mode: 'tower' }, {}, f.G, {
      action: 'ride', horizontal: 20, weaponRange: 10,
    });
    assert.equal(res.handled, true, `${weapon.id}: nearJumpEdge (< 2.2m) must be handled to block fallback fire`);
    assert.equal(f.actor.intent.fire, false, `${weapon.id}: must suppress transit fire on real NavGraph jump edge`);
  }
});

test('Water ahead on own ink: keeps swimming at the old surfaced walking speed instead of walking on own ink', () => {
  // Swim branch: water 1.6 m ahead. The bot used to surface and walk at 0.35 input
  // (0.35 x 6 m/s = 2.1 m/s); it now stays submerged with the input scaled so the
  // swim (11.8 m/s at full input) runs at that same 2.1 m/s.
  const f = makeFixture({ groundTeam: 1, fwdOwn: 0.85, initSquid: true, weaponRunner: { moveSpeed: () => 6 } });
  f.brain._wet = (x, z) => z > 1.5;
  const move = makeMove(0, 1);
  const r = applyRankedNavMovementPaint(f.brain, 1 / 60, move, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, f.G, {
    action: 'paint', horizontal: 22, weaponRange: 12,
  });
  assert.equal(r.handled, true);
  assert.equal(f.actor.intent.squid, true, 'stays submerged near water');
  assert.equal(f.actor.intent.jump, false);
  assert.ok(Math.abs(Math.hypot(move.x, move.z) * 11.8 - 2.1) < 1e-9, 'swim speed matches the old 0.35 walk');
  assert.ok(Math.hypot(move.x, move.z) * 11.8 < 2.2, 'stays under guardWaterEdgeVelocity\'s 2.2 m/s brake');

  // Latch after the water leaves the probes: swim held to the full walking speed.
  f.brain._wet = () => false;
  f.brain.t = 1.2; f.G.time = 1.2;
  const move2 = makeMove(0, 1);
  applyRankedNavMovementPaint(f.brain, 1 / 60, move2, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, f.G, {
    action: 'paint', horizontal: 22, weaponRange: 12,
  });
  assert.equal(f.actor.intent.squid, true);
  assert.ok(Math.abs(Math.hypot(move2.x, move2.z) - 6 / 11.8) < 1e-9);

  // Latch expired: full swim input again.
  f.brain.t = 2.0; f.G.time = 2.0;
  const move3 = makeMove(0, 1);
  applyRankedNavMovementPaint(f.brain, 1 / 60, move3, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, f.G, {
    action: 'paint', horizontal: 22, weaponRange: 12,
  });
  assert.equal(Math.hypot(move3.x, move3.z), 1);
});

test('Water ahead while refilling: stays submerged (refill needs the swim) and slows to the old walking speed', () => {
  const f = makeFixture({ groundTeam: 1, fwdOwn: 0.85, ink: 10, weaponRunner: { moveSpeed: () => 6 } });
  f.brain._wet = (x, z) => z > 1.5;
  const move = makeMove(0, 1);
  const r = applyRankedNavMovementPaint(f.brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, { pos: [0, 0, 20], action: 'paint' }, { mode: 'zones' }, {}, f.G, {
    action: 'paint', horizontal: 20, weaponRange: 12,
  });
  assert.equal(r.handled, true);
  assert.equal(f.actor.intent.squid, true);
  assert.equal(f.actor.intent.fire, false);
  assert.ok(Math.abs(Math.hypot(move.x, move.z) * 11.8 - 2.1) < 1e-9);
});

test('Water ahead next to an objective handoff (tower ride, clam collect/carry, barrier): still surfaces and walks at 0.35 input', () => {
  // 6 m itself still counts as next to the handoff.
  for (const horizontal of [5, 5.9, 6]) for (const [action, mode] of [['ride', 'tower'], ['collect', 'clams'], ['carry', 'clams'], ['barrier', 'rainmaker']]) {
    const f = makeFixture({ groundTeam: 1, fwdOwn: 0.85, initSquid: true, weaponRunner: { moveSpeed: () => 6 } });
    f.brain._wet = (x, z) => z > 1.5;
    const move = makeMove(0, 1);
    const r = applyRankedNavMovementPaint(f.brain, 1 / 60, move, { x: 0, y: 0, z: horizontal }, { pos: [0, 0, horizontal], action }, { mode }, {}, f.G, {
      action, horizontal, weaponRange: 12,
    });
    const label = `${action} at ${horizontal} m`;
    assert.equal(r.handled, true, label);
    assert.equal(f.actor.intent.squid, false, label);
    assert.ok(Math.abs(Math.hypot(move.x, move.z) - 0.35) < 1e-9, label);
  }
});

test('Water ahead on the way to a distant objective handoff: swims like ordinary travel', () => {
  for (const horizontal of [6.1, 30]) for (const [action, mode] of [['ride', 'tower'], ['collect', 'clams'], ['carry', 'clams'], ['throw', 'clams'], ['barrier', 'rainmaker']]) {
    const f = makeFixture({ groundTeam: 1, fwdOwn: 0.85, initSquid: true, weaponRunner: { moveSpeed: () => 6 } });
    f.brain._wet = (x, z) => z > 1.5;
    const move = makeMove(0, 1);
    const r = applyRankedNavMovementPaint(f.brain, 1 / 60, move, { x: 0, y: 0, z: horizontal }, { pos: [0, 0, horizontal], action }, { mode }, {}, f.G, {
      action, horizontal, weaponRange: 12, swimTopSpeed: 11.52,
    });
    const label = `${action} at ${horizontal} m`;
    assert.equal(r.handled, true, label);
    assert.equal(f.actor.intent.squid, true, label);
    assert.ok(Math.abs(Math.hypot(move.x, move.z) * 11.52 - 2.1) < 1e-9, label);
  }
});

test('Water ahead with a light weapon and a faster swim: swim speed uses the actor\'s own top speed and stays under 2.2 m/s', () => {
  // Light weapon: walk 6.24 m/s (0.35 x = 2.184), swim 12.096 m/s. Capped at 2.1 m/s.
  const f = makeFixture({ groundTeam: 1, fwdOwn: 0.85, initSquid: true, weaponRunner: { moveSpeed: () => 6.24 } });
  f.brain._wet = (x, z) => z > 1.5;
  const move = makeMove(0, 1);
  applyRankedNavMovementPaint(f.brain, 1 / 60, move, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, f.G, {
    action: 'paint', horizontal: 22, weaponRange: 12, swimTopSpeed: 12.096,
  });
  assert.equal(f.actor.intent.squid, true);
  const k = Math.hypot(move.x, move.z);
  assert.ok(Math.abs(k * 12.096 - 2.1) < 1e-9, `swim speed ${k * 12.096}`);
  // The walking input the guard restores on surfacing is the old 0.35.
  assert.ok(Math.abs(k * f.brain._rkNavWaterSwimRescale.r - 0.35) < 1e-12);
});

// Squid/human flicker (2026-12-12): the far probe alone decided the dive, so a
// scrap of own ink underfoot with a dry gap just ahead made bots dive for a
// tick or two, and a swimming bot surfaced as soon as the far probe saw enemy ink.
test('A surfaced bot does not dive onto own ink when the ground just ahead is dry', () => {
  for (const hz of [30, 60, 120, 144]) {
    const { actor, brain, G, setEntryPaintState } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
    setEntryPaintState(0.1, 0);
    const move = makeMove(0, 1);
    const goal = { pos: [0, 0, 20], action: 'ride' };
    const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };
    for (let i = 0; i < 6; i++) {
      brain.t = 1 + i / hz;
      applyRankedNavMovementPaint(brain, 1 / hz, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
      assert.equal(actor.intent.squid, false, `${hz} Hz tick ${i}`);
    }
    assert.equal(brain._rkNavPrevState, 'paint', `${hz} Hz`);
    // Own ink just ahead as well: it dives.
    setEntryPaintState(0.9, 0);
    actor.pos.z += 0.5;
    brain.t += 0.2;
    clearRankedTransitLatches(brain);
    applyRankedNavMovementPaint(brain, 1 / hz, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
    assert.equal(actor.intent.squid, true, `${hz} Hz after the gap is inked`);
  }
});

test('A swimming bot keeps swimming to the edge of own ink when the far probe sees enemy ink', () => {
  const { actor, brain, G, setPaintState, setEntryPaintState } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
  const move = makeMove(0, 1);
  const goal = { pos: [0, 0, 20], action: 'ride' };
  const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };
  applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  assert.equal(actor.intent.squid, true);
  actor.form = 'squid';
  actor._s3BotForm = { squid: true, t: 1 };
  setPaintState(0.3, 0.5);
  setEntryPaintState(0.9, 0);
  for (let i = 1; i <= 6; i++) {
    brain.t = 1 + i * 0.05;
    actor.pos.z = i * 0.2;
    applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
    assert.equal(actor.intent.squid, true, `tick ${i}`);
    assert.equal(actor.intent.fire, false, `tick ${i}`);
  }
  // The edge is right ahead: surface and paint.
  setEntryPaintState(0.1, 0.5);
  actor.pos.z += 0.5;
  brain.t += 0.2;
  applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  assert.equal(actor.intent.squid, false);
});

test('A dive that has just started is finished before surfacing to paint dry ground', () => {
  for (const hz of [30, 60, 120, 144]) {
    const { actor, brain, G } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
    const move = makeMove(0, 1);
    const goal = { pos: [0, 0, 20], action: 'ride' };
    const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };
    applyRankedNavMovementPaint(brain, 1 / hz, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
    assert.equal(actor.intent.squid, true);
    actor.form = 'squid';
    actor._s3BotForm = { squid: true, t: 0 };
    actor.groundTeam = 0;
    let surfacedAt = NaN;
    for (let i = 1; i <= Math.ceil(0.6 * hz); i++) {
      brain.t = 1 + i / hz;
      actor._s3BotForm.t = i / hz;
      applyRankedNavMovementPaint(brain, 1 / hz, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
      if (!actor.intent.squid) { surfacedAt = i / hz; break; }
      assert.equal(actor.intent.fire, false, `${hz} Hz tick ${i}`);
    }
    assert.ok(surfacedAt >= 0.3 - 1e-9 && surfacedAt < 0.3 + 2 / hz, `${hz} Hz surfaced at ${surfacedAt}`);
  }
});

test('A just-started dive still surfaces at once on enemy ink', () => {
  const { actor, brain, G } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
  const move = makeMove(0, 1);
  const goal = { pos: [0, 0, 20], action: 'ride' };
  const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };
  applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  actor.form = 'squid';
  actor._s3BotForm = { squid: true, t: 0.05 };
  actor.groundTeam = 2;
  brain.t += 1 / 60;
  applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  assert.equal(actor.intent.squid, false);
});

test('Surfaced by the water-edge guard: walks near water for a moment instead of diving again', () => {
  const f = makeFixture({ groundTeam: 1, fwdOwn: 0.85, initSquid: true, weaponRunner: { moveSpeed: () => 6 } });
  f.brain._wet = (x, z) => z > 1.5;
  // guardWaterEdgeVelocity surfaced the bot at t = 1.0.
  f.brain._rkNavWaterSurfaceUntil = 1.0 + WATER_GUARD_SURFACE_SEC;
  const move = makeMove(0, 1);
  applyRankedNavMovementPaint(f.brain, 1 / 60, move, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, f.G, {
    action: 'paint', horizontal: 22, weaponRange: 12,
  });
  assert.equal(f.actor.intent.squid, false);
  assert.ok(Math.abs(Math.hypot(move.x, move.z) - 0.35) < 1e-9, 'walks at the old 0.35 input');
  // Once the latch has run out the bot swims near water again.
  f.brain.t = 1.0 + WATER_GUARD_SURFACE_SEC + 0.01; f.G.time = f.brain.t;
  const move2 = makeMove(0, 1);
  applyRankedNavMovementPaint(f.brain, 1 / 60, move2, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, f.G, {
    action: 'paint', horizontal: 22, weaponRange: 12,
  });
  assert.equal(f.actor.intent.squid, true);
});

test('A swimming bot surfaces before a dry band even when the far probe is already past it', () => {
  for (const hz of [30, 60, 120, 144]) {
    const { actor, brain, G, setEntryPaintState } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
    const move = makeMove(0, 1);
    const goal = { pos: [0, 0, 20], action: 'ride' };
    const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };
    applyRankedNavMovementPaint(brain, 1 / hz, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
    assert.equal(actor.intent.squid, true);
    actor.form = 'squid';
    actor._s3BotForm = { squid: true, t: 1 };
    // Far probe sees own ink beyond the band; the band is just ahead.
    // Past the 0.4 s swim hold window that follows the dive.
    setEntryPaintState(0.1, 0);
    actor.pos.z = 0.5;
    brain.t += 0.5;
    applyRankedNavMovementPaint(brain, 1 / hz, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
    assert.equal(actor.intent.squid, false, `${hz} Hz`);
    assert.equal(brain._rkNavPrevState, 'paint', `${hz} Hz`);
  }
});

test('Refilling bot surfaced by the water-edge guard walks at 0.35 input with water ahead', () => {
  const f = makeFixture({ groundTeam: 1, fwdOwn: 0.85, ink: 10, weaponRunner: { moveSpeed: () => 6 } });
  f.brain._wet = (x, z) => z > 1.5;
  f.brain._rkNavWaterSurfaceUntil = 1.0 + WATER_GUARD_SURFACE_SEC;
  const move = makeMove(0, 1);
  applyRankedNavMovementPaint(f.brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, { pos: [0, 0, 20], action: 'paint' }, { mode: 'zones' }, {}, f.G, {
    action: 'paint', horizontal: 20, weaponRange: 12,
  });
  assert.equal(f.actor.intent.squid, false);
  assert.equal(f.actor.intent.fire, false);
  assert.ok(Math.abs(Math.hypot(move.x, move.z) - 0.35) < 1e-9, `move ${Math.hypot(move.x, move.z)}`);
});

test('No turf just ahead (water, grate, uninkable floor): a surfaced bot walks across instead of diving', () => {
  for (const hz of [30, 60, 120, 144]) {
    const { actor, brain, G, setEntryPaintState } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
    setEntryPaintState(0, 0, 0);
    const move = makeMove(0, 1);
    const goal = { pos: [0, 0, 20], action: 'ride' };
    const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };
    for (let i = 0; i < 4; i++) {
      brain.t = 1 + i / hz;
      const r = applyRankedNavMovementPaint(brain, 1 / hz, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
      assert.equal(r.handled, true, `${hz} Hz`);
      assert.equal(actor.intent.squid, false, `${hz} Hz tick ${i}`);
      assert.equal(actor.intent.fire, false, `${hz} Hz tick ${i}`);
    }
  }
});

test('No turf just ahead while swimming: the far probe still decides', () => {
  const { actor, brain, G, setEntryPaintState } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
  const move = makeMove(0, 1);
  const goal = { pos: [0, 0, 20], action: 'ride' };
  const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };
  applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  actor.form = 'squid';
  actor._s3BotForm = { squid: true, t: 1 };
  setEntryPaintState(0, 0, 0);
  actor.pos.z = 0.5;
  brain.t += 0.5;
  actor.intent.squid = false;
  const r = applyRankedNavMovementPaint(brain, 1 / 60, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
  assert.equal(r.handled, true);
  assert.equal(actor.intent.squid, true);
});

test('Walking across no-turf ground with water ahead slows to 0.35 without a jump', () => {
  const f = makeFixture({ groundTeam: 1, fwdOwn: 0.85, weaponRunner: { moveSpeed: () => 6 } });
  f.setEntryPaintState(0, 0, 0);
  f.brain._wet = (x, z) => z > 1.5;
  const move = makeMove(0, 1);
  const r = applyRankedNavMovementPaint(f.brain, 1 / 60, move, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, f.G, {
    action: 'paint', horizontal: 22, weaponRange: 12,
  });
  assert.equal(r.handled, true);
  assert.equal(f.actor.intent.squid, false);
  assert.equal(f.actor.intent.jump, false);
  assert.ok(Math.abs(Math.hypot(move.x, move.z) - 0.35) < 1e-9);
});

test('A queued ledge hop by water keeps the walking speed and the hop instead of the surfaced 0.35 walk', () => {
  // A nav jump edge queued a hop (brain._needJump); the base brain jumps after this
  // transit. At the 0.35 input the hop falls short of the ledge.
  for (const hz of [30, 60, 120, 144]) {
    // No turf just ahead, water ahead: walks on at the full input.
    const w = makeFixture({ groundTeam: 1, fwdOwn: 0.85, weaponRunner: { moveSpeed: () => 6 } });
    w.setEntryPaintState(0, 0, 0);
    w.brain._wet = (x, z) => z > 1.5;
    w.brain._needJump = true;
    const mw = makeMove(0, 1);
    const rw = applyRankedNavMovementPaint(w.brain, 1 / hz, mw, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, w.G, {
      action: 'paint', horizontal: 22, weaponRange: 12,
    });
    assert.equal(rw.handled, true, `${hz} Hz`);
    assert.equal(w.actor.intent.squid, false, `${hz} Hz`);
    assert.equal(w.brain._needJump, true, `${hz} Hz: hop kept`);
    assert.ok(Math.abs(Math.hypot(mw.x, mw.z) - 1) < 1e-9, `${hz} Hz: full input`);

    // Surfaced by the water-edge guard moments ago: the latch does not hold the bot at 0.35.
    const g = makeFixture({ groundTeam: 1, fwdOwn: 0.85, initSquid: true, weaponRunner: { moveSpeed: () => 6 } });
    g.brain._wet = (x, z) => z > 1.5;
    g.brain._rkNavWaterSurfaceUntil = 1.0 + WATER_GUARD_SURFACE_SEC;
    g.brain._needJump = true;
    const mg = makeMove(0, 1);
    applyRankedNavMovementPaint(g.brain, 1 / hz, mg, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, g.G, {
      action: 'paint', horizontal: 22, weaponRange: 12,
    });
    assert.equal(g.actor.intent.squid, true, `${hz} Hz: moves on as before the latch`);
    assert.equal(g.brain._needJump, true, `${hz} Hz: hop kept`);
  }
});

test('A jump steerRanked already asked for (ledge-stall recovery) by water is kept at the walking speed', () => {
  for (const hz of [30, 60, 120, 144]) {
    // No turf just ahead, water ahead.
    const w = makeFixture({ groundTeam: 1, fwdOwn: 0.85, weaponRunner: { moveSpeed: () => 6 } });
    w.setEntryPaintState(0, 0, 0);
    w.brain._wet = (x, z) => z > 1.5;
    w.actor.intent.jump = true;
    const mw = makeMove(0, 1);
    applyRankedNavMovementPaint(w.brain, 1 / hz, mw, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, w.G, {
      action: 'paint', horizontal: 22, weaponRange: 12,
    });
    assert.equal(w.actor.intent.jump, true, `${hz} Hz walk: jump kept`);
    assert.ok(Math.abs(Math.hypot(mw.x, mw.z) - 1) < 1e-9, `${hz} Hz walk: full input`);

    // Refilling, surfaced by the water-edge guard moments ago.
    const r = makeFixture({ groundTeam: 1, fwdOwn: 0.85, ink: 10, weaponRunner: { moveSpeed: () => 6 } });
    r.brain._wet = (x, z) => z > 1.5;
    r.brain._rkNavWaterSurfaceUntil = 1.0 + WATER_GUARD_SURFACE_SEC;
    r.actor.intent.jump = true;
    const mr = makeMove(0, 1);
    applyRankedNavMovementPaint(r.brain, 1 / hz, mr, { x: 0, y: 0, z: 20 }, { pos: [0, 0, 20], action: 'paint' }, { mode: 'zones' }, {}, r.G, {
      action: 'paint', horizontal: 20, weaponRange: 12,
    });
    assert.equal(r.actor.intent.jump, true, `${hz} Hz refill: jump kept`);
    assert.ok(Math.abs(Math.hypot(mr.x, mr.z) - 1) < 1e-9, `${hz} Hz refill: full input, not the slowed swim`);

    // Ordinary travel: own ink underfoot and just ahead, ink to spare, water ahead.
    const t = makeFixture({ groundTeam: 1, fwdOwn: 0.85, initSquid: true, weaponRunner: { moveSpeed: () => 6 } });
    t.brain._wet = (x, z) => z > 1.5;
    t.actor.intent.jump = true;
    const mt = makeMove(0, 1);
    const rt = applyRankedNavMovementPaint(t.brain, 1 / hz, mt, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, t.G, {
      action: 'paint', horizontal: 22, weaponRange: 12,
    });
    assert.equal(rt.handled, true, `${hz} Hz swim`);
    assert.equal(t.brain._rkNavPrevState, 'swim', `${hz} Hz swim branch`);
    assert.equal(t.actor.intent.jump, true, `${hz} Hz swim: jump kept`);
    assert.ok(Math.abs(Math.hypot(mt.x, mt.z) - 1) < 1e-9, `${hz} Hz swim: full input`);
  }
});

test('Without a jump on its way, the swim branch still drops the jump input and slows near water', () => {
  const t = makeFixture({ groundTeam: 1, fwdOwn: 0.85, initSquid: true, weaponRunner: { moveSpeed: () => 6 } });
  t.brain._wet = (x, z) => z > 1.5;
  const mt = makeMove(0, 1);
  applyRankedNavMovementPaint(t.brain, 1 / 60, mt, { x: 0, y: 0, z: 22 }, { pos: [0, 0, 22], action: 'paint' }, { mode: 'zones' }, {}, t.G, {
    action: 'paint', horizontal: 22, weaponRange: 12,
  });
  assert.equal(t.brain._rkNavPrevState, 'swim');
  assert.equal(t.actor.intent.jump, false);
  assert.ok(Math.hypot(mt.x, mt.z) < 1 - 1e-6, `slowed: ${Math.hypot(mt.x, mt.z)}`);
});

test('Dry ground just ahead surfaces a swimming bot inside the 0.4 s swim hold once the dive hold is over', () => {
  for (const hz of [30, 60, 120, 144]) {
    const { actor, brain, G, setEntryPaintState } = makeFixture({ groundTeam: 1, fwdOwn: 0.9 });
    const move = makeMove(0, 1);
    const goal = { pos: [0, 0, 20], action: 'ride' };
    const ctx = { action: 'ride', horizontal: 20, weaponRange: 12 };
    applyRankedNavMovementPaint(brain, 1 / hz, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
    actor.form = 'squid';
    // 0.35 s after the dive: past BOT_FORM_HOLD, inside the 0.4 s swim hold.
    actor._s3BotForm = { squid: true, t: 0.35 };
    setEntryPaintState(0.1, 0);
    actor.pos.z = 0.5;
    brain.t += 0.35;
    applyRankedNavMovementPaint(brain, 1 / hz, move, { x: 0, y: 0, z: 20 }, goal, { mode: 'tower' }, {}, G, ctx);
    assert.equal(actor.intent.squid, false, `${hz} Hz`);
  }
});

test('loaded R-PEN keeps refill and evacuation swims, but does not dive into a gap', () => {
  for (const [evacuating, ink, near, swim] of [[true, 85, 1, true], [true, 4, 1, true], [true, 85, 0, false]]) {
    const { actor, brain, G, setEntryPaintState } = makeFixture({
      groundTeam: 1, fwdOwn: 1, ink,
      weapon: { kind: 'charger', sourceMainActor: 'WeaponChargerPencil', range: 26, catalogRecord: { family: 'charger' } },
      weaponRunner: { catalogState: { rounds: 4, pressed: false } },
    });
    setEntryPaintState(near);
    const result = applyRankedNavMovementPaint(brain, 1 / 60, makeMove(), { x: 0, y: 0, z: 19 },
      { action: 'defend', pos: [0, 0, 19], aim: [0, 0, -2] }, { mode: 'rainmaker' }, {}, G,
      { horizontal: 19, weaponRange: 26, evacuating });
    assert.ok(result.handled);
    assert.equal(actor.intent.squid, swim);
    assert.equal(actor.intent.fire, !swim);
  }
});


test('Wellstring transit only advances the paint sweep on the actual 0.20 release edge', () => {
  for (const hz of [30, 60, 120]) {
    const { actor, brain, G } = makeFixture({
      weapon: { id: 's3-stringer-explosion', kind: 'stringer', behaviorKind: 'stringer',
        sourceMainActor: 'WeaponStringerExplosion', range: 18, inkMin: 7, inkFull: 9,
        catalogRecord: { family: 'stringer' } },
      ink: 85, groundTeam: 0,
      weaponRunner: { charging: true, charge: 0, catalogState: { paid: 7, pending: null } },
    });
    const dt = 1 / hz, wr = actor.weaponRunner;
    Object.assign(brain, { _stringerPaintShotIdx: 0, _stringerLowPaintRun: 0,
      _stringerTileT: .5, _stringerTileDir: 1, _stringerFullCommit: false,
      _stringerPaintShort: true, sweep: 0,
      _turfMultiCache: { multiActive: true, shapeActiveCount: 3, shapeLeftOff: -.6,
        shapeRightOff: .6, shapeCenterOff: 0, shapeSpan: 1.2, effOwn: 0, effEnemy: 0 } });
    const goal = { action: 'paint', pos: [0, 0, 20] };
    const tick = charge => {
      brain.t += dt; G.time += dt; wr.charge = charge;
      const r = applyRankedNavMovementPaint(brain, dt, makeMove(), { x: 0, y: 0, z: 20 },
        goal, { mode: 'zones' }, {}, G, { action: 'paint', horizontal: 20, weaponRange: 18 });
      assert.equal(r.handled, true);
      assert.equal(r.stringerPaintOwnsInput, true);
    };
    const step = 60 / hz;
    for (let frame = step; frame < 16; frame += step) {
      tick(frame / 80);
      assert.equal(actor.intent.fire, true, hz + ': keep charging until transit cap');
      assert.equal(brain._stringerPaintShotIdx, 0, hz + ': no speculative shot count');
      assert.equal(brain._stringerLowPaintRun, 0);
      assert.equal(brain._stringerTileT, .5);
      assert.equal(brain._stringerTileDir, 1);
    }
    tick(.20);
    assert.equal(actor.intent.fire, false, hz + ': actual release request');
    assert.equal(brain._stringerPaintShotIdx, 1);
    assert.equal(brain._stringerLowPaintRun, 1);
    assert.ok(brain._stringerTileT > .5 && brain._stringerTileT <= 1);
    const tile = brain._stringerTileT, dir = brain._stringerTileDir;
    wr.catalogState.pending = {};
    tick(.20);
    assert.equal(actor.intent.fire, false);
    assert.equal(brain._stringerPaintShotIdx, 1, hz + ': no duplicate count during pending');
    assert.equal(brain._stringerLowPaintRun, 1);
    assert.equal(brain._stringerTileT, tile);
    assert.equal(brain._stringerTileDir, dir);
  }
});
