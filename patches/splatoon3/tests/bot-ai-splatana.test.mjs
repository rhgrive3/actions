import test from 'node:test';
import { LOCK_NO_ANTIJITTER, hasCombatLock } from '../runtime/bot-combat-locks.mjs';
import assert from 'node:assert/strict';
import {
  SPLATANA_PROFILES,
  isSplatanaWeapon,
  resolveSplatanaProfile,
  applySplatanaTurfPaint,
  applySplatanaCombat,
} from '../runtime/bot-ai-splatana.mjs';
import { botCoverPreTailClearance } from '../runtime/bot-cover-combat.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeSplatanaActor(id = 's3-saber-normal', sourceMainActor = 'WeaponSaberNormal', overrides = {}) {
  return {
    id: 1,
    team: 0,
    hp: 100,
    grounded: true,
    groundTeam: 1,
    aimYaw: 0,
    aimPitch: 0,
    pos: { x: 0, y: 0, z: 0 },
    weapon: {
      id,
      sourceMainActor,
      range: id === 's3-saber-normal' ? 16.5 : id === 's3-saber-lite' ? 13.0 : 14.5,
      sub: id === 's3-saber-normal' ? 'burst' : id === 's3-saber-lite' ? 'torpedo' : 'suction',
      catalogRecord: { family: 'splatana', sourceActor: sourceMainActor },
    },
    intent: { fire: false, squid: false, sub: false, special: false, jump: false },
    _prevIntent: { fire: false },
    weaponRunner: {
      cooldown: 0,
      charging: false,
      charge: 0,
      catalogState: { pending: false, melee: false, saberReserve: null },
    },
    ...overrides,
  };
}

function makeCombatCtx(overrides = {}) {
  return {
    family: 'splatana',
    dist: 11.0,
    range: 16.5,
    dx: 0,
    dz: 11.0,
    enemyVisible: true,
    aimed: true,
    off: 0.02,
    inkFrac: 0.85,
    idealYaw: 0,
    idealPitch: 0,
    wantYaw: 0.03,
    wantPitch: -0.01,
    ...overrides,
  };
}

test('resolves exact archetype profiles for Stamper, Wiper, and Decavitator and ignores non-splatanas', () => {
  assert.equal(isSplatanaWeapon({ catalogRecord: { family: 'shooter' }, id: 's3-shooter-normal' }), false);
  assert.equal(isSplatanaWeapon({ catalogRecord: { family: 'splatana' }, id: 's3-saber-normal' }), true);

  assert.equal(resolveSplatanaProfile({ id: 's3-saber-normal', sourceMainActor: 'WeaponSaberNormal' }).archetype, 'normal');
  assert.equal(resolveSplatanaProfile({ id: 's3-saber-lite', sourceMainActor: 'WeaponSaberLite' }).archetype, 'lite');
  assert.equal(resolveSplatanaProfile({ id: 's3-saber-heavy', sourceMainActor: 'WeaponSaberHeavy' }).archetype, 'heavy');
  assert.ok(SPLATANA_PROFILES.heavy.stepMax > SPLATANA_PROFILES.normal.stepMax);

  const shooter = { weapon: { kind: 'shooter', id: 'shooter' }, intent: { fire: true }, weaponRunner: { cooldown: 0 } };
  assert.equal(applySplatanaTurfPaint({}, {}, shooter, 1 / 60, makeMove(), true, 0, 0.8, {}), null);
  assert.equal(applySplatanaCombat({}, {}, shooter, 1 / 60, makeMove(), makeCombatCtx({ family: 'shooter' })), null);
});

test('turf paint drives fast horizontal tap-slashes with lateral crab-walk and respects reserve window', () => {
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
  const brain = { t: 1.0, paintPause: 0.35, _turfPaintLatch: true, _turfPaintValidated: true };
  const move = makeMove(0, 1);

  // Frame 1: idle & ready -> presses fire to start horizontal slash, clears paintPause, adds lateral crab-walk
  applySplatanaTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.8, { needPaint: true, pitchReady: true });
  assert.equal(actor.intent.fire, true, 'starts horizontal slash press');
  assert.equal(brain.paintPause, 0, 'clears legacy paintPause stall');
  assert.ok(Math.abs(move.x) > 0.15, 'applies lateral crab-walk strafe during paint');

  // Frame 2: charging at minimal charge (0.05) -> immediately releases to emit horizontal wave
  actor._prevIntent.fire = true;
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.05;
  applySplatanaTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.8, { needPaint: true, pitchReady: true });
  assert.equal(actor.intent.fire, false, 'releases immediately for fast horizontal turf slash');

  // Frame 3: inside ReserveAcceptFrame (11F = 0.183s) with fresh rising edge -> reserves next horizontal slash
  actor._prevIntent.fire = false;
  actor.weaponRunner.charging = false;
  actor.weaponRunner.charge = 0;
  actor.weaponRunner.cooldown = 0.12;
  applySplatanaTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.8, { needPaint: true, pitchReady: true });
  assert.equal(actor.intent.fire, true, 'uses saberReserve window for zero-gap turf slashing');
});

test('ranked paint retains its target through native prepass and advances a saber lane once after emission', () => {
  for (const hz of [30, 60, 120]) {
    const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
    const brain = { t: 1, aimYaw: .23, aimPitch: -.035, _turfPaintLatch: true, _turfPaintValidated: true };
    const dt = 1 / hz, wr = actor.weaponRunner;
    const ctx = { rankedMode: true, rankedLayer: 2, needPaint: true, pitchReady: true };
    wr.catalogState = { saberSwing: { serial: 4 } };
    const prior = applySplatanaTurfPaint(brain, {}, actor, dt, makeMove(), true, -1.3, .8, ctx);
    const yaw = prior.wantYaw, pitch = prior.wantPitch;
    const st = brain._splatanaRankedPaintAI, count = st.turfSwingCount, lane = st.laneIdx;
    assert.equal(count, 0, 'a pre-existing swing does not advance the ranked lane');
    assert.equal(st.lastSwingSerial, 4);
    assert.notEqual(yaw, brain.aimYaw, 'desired angle differs from smoothed aim');
    // A buffered press can admit a swing without the ranked controller ever
    // seeing charging=true. This tests the serial completion path itself.
    st.wasCharging = false;
    wr.charging = false; wr.charge = 0; wr.cooldown = .3;
    wr.catalogState = { pending: { remaining: .1 }, saberSwing: { serial: 5 } };
    for (let i = 0; i < Math.ceil(.1 * hz); i++) {
      brain.t += dt;
      // Model only the native prepass's competing aim/intent writes, not a second weapon decision.
      brain.aimYaw += .02; brain.aimPitch = -.8;
      actor.intent.fire = true; actor.intent.squid = true;
      brain._splatanaAI = { laneIdx: -1, aimOut: { wantYaw: 2.4, wantPitch: -.8 } };
      const out = applySplatanaTurfPaint(brain, {}, actor, dt, makeMove(), true, 1.5, .1, ctx);
      assert.equal(out.wantYaw, yaw);
      assert.equal(out.wantPitch, pitch);
      assert.equal(st.turfSwingCount, count);
      assert.equal(st.laneIdx, lane);
      assert.equal(st.lastSwingSerial, 4);
      assert.equal(actor.intent.fire, false);
      assert.equal(actor.intent.squid, false);
      brain.aimYaw += (yaw - brain.aimYaw) * Math.min(1, dt * 8);
    }
    assert.ok(Math.abs(brain.aimYaw - yaw) < Math.abs(.23 - yaw), 'aim continues settling toward the selected lane');
    wr.catalogState.pending = null;
    brain.t += dt;
    applySplatanaTurfPaint(brain, {}, actor, dt, makeMove(), true, 1.5, .8, ctx);
    assert.equal(st.turfSwingCount, count + 1);
    assert.notEqual(st.laneIdx, lane);
    assert.equal(st.lastSwingSerial, 5);
    applySplatanaTurfPaint(brain, {}, actor, dt, makeMove(), true, 1.5, .8, ctx);
    assert.equal(st.turfSwingCount, count + 1);
  }
});

test('turf paint path-charge: Stamper hold/release cycle and Decavitator heavy wave gate (effOwn<0.45)', () => {
  const stamper = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal', { groundTeam: 2 });
  const brain = {
    t: 2.0, paintPause: 0, _turfPaintLatch: true, _turfPaintValidated: true,
    _pathRemaining: () => 14,
  };
  brain._splatanaAI = { plan: 'idle', comboFollowupT: 0, chargeHoldT: 0, wasCharging: false, lastCharge: 0, turfPathCharge: false, turfSwingCount: 3, aimOut: { wantYaw: 0, wantPitch: 0 } };
  const move = makeMove(0, 1);
  applySplatanaTurfPaint(brain, {}, stamper, 1 / 60, move, true, 0, 0.75, { needPaint: true, pitchReady: true });
  assert.equal(stamper.intent.fire, true);
  assert.equal(brain._splatanaAI.turfPathCharge, false, 'Stamper stays on rapid horizontal slashes for maximum turf rate');

  // When a path charge is active, holds until full charge and suppresses forward step on release
  brain._splatanaAI.turfPathCharge = true;
  stamper.weaponRunner.charging = true;
  stamper.weaponRunner.charge = 0.5;
  applySplatanaTurfPaint(brain, {}, stamper, 1 / 60, move, true, 0, 0.70, { needPaint: true, pitchReady: true });
  assert.equal(stamper.intent.fire, true, 'holds path-carving charge until full');

  // At 100% charge, releases and suppresses forward step so post-swing lag stays minimal
  stamper.weaponRunner.charge = 1.0;
  move.set(0, 0, 1);
  applySplatanaTurfPaint(brain, {}, stamper, 1 / 60, move, true, 0, 0.65, { needPaint: true, pitchReady: true });
  assert.equal(stamper.intent.fire, false, 'releases full vertical path slash');
  assert.ok(move.z < 0.85, 'suppresses accidental step-lunge on turf path slash');

  // Decavitator (heavy) DOES use the path-charge wave, but only through its
  // relaxed gates (inkFrac>0.36, effOwn<0.45, no long-path requirement). The
  // cache-less call below uses the effOwn=0.5 default, so the gate stays closed
  // and it band-paints horizontally; with a low-effOwn cache the wave starts.
  const heavy = makeSplatanaActor('s3-saber-heavy', 'WeaponSaberHeavy', { groundTeam: 2 });
  const heavyBrain = {
    t: 2.0, paintPause: 0, _turfPaintLatch: true, _turfPaintValidated: true,
    _pathRemaining: () => 14,
    _splatanaAI: { plan: 'idle', comboFollowupT: 0, chargeHoldT: 0, wasCharging: false, lastCharge: 0, turfPathCharge: false, turfSwingCount: 3, aimOut: { wantYaw: 0, wantPitch: 0 } },
  };
  applySplatanaTurfPaint(heavyBrain, {}, heavy, 1 / 60, makeMove(0, 1), true, 0, 0.75, { needPaint: true, pitchReady: true });
  assert.equal(heavyBrain._splatanaAI.turfPathCharge, false, 'Decavitator gate closed at default effOwn=0.5: stays on horizontal turf slashes');

  const heavyOpen = makeSplatanaActor('s3-saber-heavy', 'WeaponSaberHeavy', { groundTeam: 2 });
  const heavyOpenBrain = {
    t: 2.0, paintPause: 0, _turfPaintLatch: true, _turfPaintValidated: true,
    _pathRemaining: () => 14,
    _splatanaAI: { plan: 'idle', comboFollowupT: 0, chargeHoldT: 0, wasCharging: false, lastCharge: 0, turfPathCharge: false, turfSwingCount: 3, aimOut: { wantYaw: 0, wantPitch: 0 } },
  };
  applySplatanaTurfPaint(heavyOpenBrain, {}, heavyOpen, 1 / 60, makeMove(0, 1), true, 0, 0.75, { needPaint: true, pitchReady: true, cache: { multiActive: true, effOwn: 0.3 } });
  assert.equal(heavyOpenBrain._splatanaAI.turfPathCharge, true, 'Decavitator starts path-charge wave when inkFrac>0.36 and effOwn<0.45');
  assert.equal(heavyOpen.intent.fire, true, 'Decavitator path-charge press is held');
});

test('combat Stamper executes full-charge vertical slash -> horizontal cross-slash combo without cancelling mid-charge', () => {
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
  const brain = { react: 0, strafeS: 0.7, seeTimer: 1.2, bombCd: 5 };
  const move = makeMove(0, 1);

  // Mid range (10m): starts charging vertical slash (70 dmg)
  applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({ dist: 10.0, dz: 10.0 }));
  assert.equal(actor.intent.fire, true, 'starts charging vertical slash at 10m');

  // Enemy steps closer to 7m while at 55% charge -> MUST commit to full charge (no Round 1 cancel bug!)
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 0.55;
  applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({ dist: 7.0, dz: 7.0 }));
  assert.equal(actor.intent.fire, true, 'commits to vertical charge instead of cancelling into weak horizontal');

  // Full charge reached (1.0) at 8m -> releases non-stepped vertical slash (dot(move, aim) < 0.85)
  actor.weaponRunner.charge = 1.0;
  move.set(0, 0, 1);
  applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({ dist: 8.0, dz: 8.0 }));
  assert.equal(actor.intent.fire, false, 'releases full-charge vertical slash');
  assert.ok(move.z < 0.85, 'suppresses accidental step-lunge at mid range');

  // Next tick: vertical slash released -> transitions into cross-slash horizontal follow-up (35 dmg -> 105 total!)
  actor.weaponRunner.charging = false;
  actor.weaponRunner.charge = 0;
  actor.weaponRunner.cooldown = 0;
  actor._prevIntent.fire = false;
  applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({ dist: 8.0, dz: 8.0 }));
  assert.equal(brain._splatanaAI.plan, 'combo_followup', 'enters horizontal cross-slash follow-up window');
  assert.equal(actor.intent.fire, true, 'immediately presses horizontal follow-up slash');
});

test('combat Stamper chains Burst Bomb quick-combo after vertical slash when ink and cooldown allow', () => {
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
  const brain = { react: 0, strafeS: 0.5, seeTimer: 1.2, bombCd: 0 };
  const move = makeMove(0, 1);

  // Simulate full charge release on previous tick
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 1.0;
  applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({ dist: 9.0, dz: 9.0 }));
  assert.equal(actor.intent.fire, false);

  // Next tick after release: Burst Bomb (sub === 'burst') throws for 70 + 35..60 lethal quick-combo
  actor.weaponRunner.charging = false;
  actor.weaponRunner.charge = 0;
  applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({ dist: 9.0, dz: 9.0, inkFrac: 0.72 }));
  assert.equal(actor.intent.sub, true, 'throws Burst Bomb for vertical + quick-bomb lethal combo');
  assert.equal(actor.intent.fire, false);
});

test('combat prevents full-charge deadlock when aimed stays false beyond hold cap', () => {
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 1.0;
  const brain = { react: 0, strafeS: 0.6, seeTimer: 1.2 };
  const move = makeMove(0, 1);

  let released = false;
  for (let i = 0; i < 25; i++) {
    applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({
      dist: 12.0, dz: 12.0, aimed: false, off: 0.35,
    }));
    if (!actor.intent.fire) {
      released = true;
      break;
    }
  }
  assert.equal(released, true, 'force-releases full charge within bounded hold time instead of deadlocking');
});

test('combat deliberately triggers forward-step 1-shot in lunge band and suppresses pass-through at point-blank', () => {
  // Stamper at 3.2m (inside stepMin=1.6..stepMax=4.5): pushes move straight forward (dot >= 0.9) on release
  const stamper = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
  stamper.weaponRunner.charging = true;
  stamper.weaponRunner.charge = 0.90;
  const brain = { react: 0, strafeS: 0.8, seeTimer: 1.2 };
  const move = makeMove(1, 0);
  applySplatanaCombat(brain, {}, stamper, 1 / 60, move, makeCombatCtx({ dist: 3.2, dx: 0, dz: 3.2 }));
  assert.equal(brain._splatanaAI.plan, 'step_slash');
  assert.ok(move.z >= 0.95, 'steers move straight toward target to trigger saberStepRequested (threshold 0.9)');

  // Decavitator at 1.2m (< stepMin=2.2): must NOT step-lunge past the enemy
  const heavy = makeSplatanaActor('s3-saber-heavy', 'WeaponSaberHeavy');
  heavy.weaponRunner.charging = true;
  heavy.weaponRunner.charge = 0.95;
  const heavyBrain = { react: 0, strafeS: 0.8, seeTimer: 1.2 };
  const heavyMove = makeMove(0, 1);
  applySplatanaCombat(heavyBrain, {}, heavy, 1 / 60, heavyMove, makeCombatCtx({ dist: 1.2, dx: 0, dz: 1.2 }));
  assert.equal(heavyBrain._splatanaAI.plan, 'charge_slash', 'uses stationary vertical slash at point-blank');
  assert.ok(heavyMove.z < 0.85, 'suppresses step-lunge at point-blank to prevent passing through enemy');
});

test('combat Wiper (lite) uses rapid horizontal slashes up close and full-charge slashes at range', () => {
  const wiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite');
  const brain = { react: 0, strafeS: 0.8, seeTimer: 1.2 };
  const move = makeMove(0, 1);

  // Close-mid (6.0m <= 8.8m): fast horizontal slash pressure
  applySplatanaCombat(brain, {}, wiper, 1 / 60, move, makeCombatCtx({ dist: 6.0, dz: 6.0, range: 13.0 }));
  assert.equal(brain._splatanaAI.plan, 'horiz_spam');
  assert.equal(wiper.intent.fire, true);

  // Long range (13.5m > 8.8m): full-charge vertical slash
  wiper._prevIntent.fire = false;
  applySplatanaCombat(brain, {}, wiper, 1 / 60, move, makeCombatCtx({ dist: 13.5, dz: 13.5, range: 13.0 }));
  assert.equal(brain._splatanaAI.plan, 'charge_slash');
  assert.equal(wiper.intent.fire, true);
});

test('fair-play invariants: preserves human aimError verbatim and never wallhacks hidden enemy velocity', () => {
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
  const move = makeMove(0, 1);
  const humanErrYaw = 0.075;
  const humanErrPitch = -0.025;

  // Visible moving enemy (seeTimer > 1): adds physical lead while keeping exact humanErrYaw/Pitch
  const brain = {
    react: 0, strafeS: 0.5, seeTimer: 1.2,
    target: { vel: { x: 6.0, y: 0, z: 0 } },
  };
  const res = applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({
    dist: 14.0, dx: 0, dz: 14.0,
    idealYaw: 0, idealPitch: 0,
    wantYaw: humanErrYaw, wantPitch: humanErrPitch,
  }));
  assert.ok(res, 'returns lead-adjusted aim for slow vertical wave');
  const withErrYaw = res.wantYaw;
  const withErrPitch = res.wantPitch;
  assert.ok(withErrYaw > humanErrYaw, 'leads positively in direction of enemy +X motion');
  assert.equal(withErrPitch, humanErrPitch, 'preserves human aimPitch error');

  // Verify exact error preservation: compare against zero-error input (copying scalar because aimOut is reused zero-GC)
  const resZeroErr = applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({
    dist: 14.0, dx: 0, dz: 14.0,
    idealYaw: 0, idealPitch: 0,
    wantYaw: 0, wantPitch: 0,
  }));
  assert.ok(Math.abs((withErrYaw - resZeroErr.wantYaw) - humanErrYaw) < 1e-6, 'human aimError offset is 100% preserved');

  // Hidden enemy (seeTimer <= 1): must NOT read target.vel
  brain.seeTimer = 0.8;
  const resHidden = applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({
    dist: 14.0, dx: 0, dz: 14.0,
    idealYaw: 0, idealPitch: 0,
    wantYaw: humanErrYaw, wantPitch: humanErrPitch,
  }));
  assert.equal(resHidden, null, 'does not read live enemy velocity when LOS is not active');
});

test('multi-frame simulation verifies Stamper lands repeated Charge -> Horizontal cross-slash combos', () => {
  // Simulates catalogue main-weapon-catalog.mjs charge/release timing for s3-saber-normal (20F full charge, 22F/26F cooldown)
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
  const brain = { react: 0, strafeS: 0.7, seeTimer: 1.2, bombCd: 99 };
  const move = makeMove(0, 1);

  let chargeF = 0;
  let verticalEmits = 0;
  let horizontalEmits = 0;
  let crossSlashPairs = 0;
  let lastEmit = '';
  const dt = 1 / 60;

  for (let frame = 0; frame < 180; frame++) {
    const wr = actor.weaponRunner;
    wr.cooldown = Math.max(0, wr.cooldown - dt);

    applySplatanaCombat(brain, {}, actor, dt, move, makeCombatCtx({ dist: 10.5, dz: 10.5 }));

    const fire = actor.intent.fire;
    if (fire && wr.cooldown <= 1e-6) {
      chargeF = Math.min(20, chargeF + 1);
      wr.charging = true;
      wr.charge = chargeF / 20;
    } else if (chargeF > 0 && !fire) {
      const isVertical = chargeF >= 20;
      if (isVertical) {
        verticalEmits++;
        wr.cooldown = 22 / 60;
        lastEmit = 'V';
      } else {
        horizontalEmits++;
        wr.cooldown = 26 / 60;
        if (lastEmit === 'V') crossSlashPairs++;
        lastEmit = 'H';
      }
      chargeF = 0;
      wr.charging = false;
      wr.charge = 0;
    }
    actor._prevIntent.fire = fire;
  }

  assert.ok(verticalEmits >= 2, `expected >=2 vertical slashes in 3s, got ${verticalEmits}`);
  assert.ok(horizontalEmits >= 2, `expected >=2 horizontal follow-up slashes in 3s, got ${horizontalEmits}`);
  assert.ok(crossSlashPairs >= 2, `expected >=2 Charge->Horizontal cross-slash combos in 3s, got ${crossSlashPairs}`);
});

test('hysteresis prevents mechanical plan thrashing across Wiper horiz and Decavitator lunge boundaries', () => {
  // Wiper: enters horiz_spam at 8.5m (<= 8.8m) and stays in horiz_spam at 9.3m (<= 8.8 + 0.9 = 9.7m)
  const wiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite');
  const wBrain = { react: 0, strafeS: 0.5, seeTimer: 1.2 };
  const move = makeMove(0, 1);

  applySplatanaCombat(wBrain, {}, wiper, 1 / 60, move, makeCombatCtx({ dist: 8.5, dz: 8.5, range: 13.0 }));
  assert.equal(wBrain._splatanaAI.plan, 'horiz_spam', 'enters horiz_spam inside 8.8m');

  applySplatanaCombat(wBrain, {}, wiper, 1 / 60, move, makeCombatCtx({ dist: 9.3, dz: 9.3, range: 13.0 }));
  assert.equal(wBrain._splatanaAI.plan, 'horiz_spam', 'hysteresis holds horiz_spam at 9.3m without thrashing');

  applySplatanaCombat(wBrain, {}, wiper, 1 / 60, move, makeCombatCtx({ dist: 10.2, dz: 10.2, range: 13.0 }));
  assert.equal(wBrain._splatanaAI.plan, 'charge_slash', 'exits horiz_spam cleanly past 9.7m');

  // Decavitator: enters step_slash at 5.4m (<= 5.6m) and holds through 5.95m (<= 5.6 + 0.50 = 6.10m)
  const heavy = makeSplatanaActor('s3-saber-heavy', 'WeaponSaberHeavy');
  const hBrain = { react: 0, strafeS: 0.4, seeTimer: 1.2 };
  applySplatanaCombat(hBrain, {}, heavy, 1 / 60, move, makeCombatCtx({ dist: 5.4, dz: 5.4, range: 14.5 }));
  assert.equal(hBrain._splatanaAI.plan, 'step_slash', 'enters Decavitator lunge band at 5.4m');

  applySplatanaCombat(hBrain, {}, heavy, 1 / 60, move, makeCombatCtx({ dist: 5.95, dz: 5.95, range: 14.5 }));
  assert.equal(hBrain._splatanaAI.plan, 'step_slash', 'hysteresis holds lunge band at 5.95m');

  applySplatanaCombat(hBrain, {}, heavy, 1 / 60, move, makeCombatCtx({ dist: 6.3, dz: 6.3, range: 14.5 }));
  assert.equal(hBrain._splatanaAI.plan, 'charge_slash', 'exits lunge band cleanly past 6.10m');
});

test('Stamper kites backward diagonally while charging at mid-close range ("中距離引きタメ斬り")', () => {
  const stamper = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
  stamper.weaponRunner.charging = true;
  stamper.weaponRunner.charge = 0.68;
  const brain = { react: 0, strafeS: 0.6, seeTimer: 1.2 };
  const move = makeMove(0, 1);

  applySplatanaCombat(brain, {}, stamper, 1 / 60, move, makeCombatCtx({ dist: 7.0, dx: 0, dz: 7.0 }));
  assert.equal(brain._splatanaAI.plan, 'charge_slash');
  assert.ok(move.z < 0, `expected Stamper to kite backward while charging at 7m, got move.z=${move.z}`);
  assert.ok(Math.abs(move.x) > 0.3, `expected diagonal lateral strafe during kiting, got move.x=${move.x}`);
});

test('Wiper uses lively crab-walk strafing, agile closing-in, and early 14F step-suppression', () => {
  const wiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite');
  const brain = { react: 0, seeTimer: 1.2 };
  const move = makeMove(0, 1);

  // Agile closing-in at 11.0m (between 8.8m and 12.8m) while not charging
  applySplatanaCombat(brain, {}, wiper, 1 / 60, move, makeCombatCtx({ dist: 11.0, dx: 0, dz: 11.0, range: 13.0 }));
  assert.ok(move.z > 0.15, `expected Wiper to weave forward at 11m, got move.z=${move.z}`);
  assert.ok(Math.abs(move.x) > 0.3, `expected lateral crab-walk while closing in, got move.x=${move.x}`);

  // Fast 14F charge step-suppression kicks in by charge 0.58 (clears full 5F stick ring buffer)
  wiper.weaponRunner.charging = true;
  wiper.weaponRunner.charge = 0.58;
  move.set(0, 0, 1);
  applySplatanaCombat(brain, {}, wiper, 1 / 60, move, makeCombatCtx({ dist: 11.0, dx: 0, dz: 11.0, range: 13.0 }));
  assert.ok(move.z < 0.80, `expected early step-suppression for 14F Wiper charge, got move.z=${move.z}`);

  // Over 2.5 seconds of close skirmish, Wiper naturally switches lateral strafe direction
  wiper.weaponRunner.charging = false;
  wiper.weaponRunner.charge = 0;
  let seenPosX = false;
  let seenNegX = false;
  for (let i = 0; i < 150; i++) {
    applySplatanaCombat(brain, {}, wiper, 1 / 60, move, makeCombatCtx({ dist: 6.5, dx: 0, dz: 6.5, range: 13.0 }));
    if (move.x > 0.25) seenPosX = true;
    if (move.x < -0.25) seenNegX = true;
  }
  assert.ok(seenPosX && seenNegX, 'expected natural left/right crab-walk direction switches over 2.5s');
});

test('Decavitator executes 80+40 combo, long 5.5m lunge ambush, and ink-economy squid recovery', () => {
  // 1. Long 5.5m lunge ambush at 5.2m commits straight forward on late charge
  const heavy = makeSplatanaActor('s3-saber-heavy', 'WeaponSaberHeavy');
  const brain = { react: 0, strafeS: 0.3, seeTimer: 1.2 };
  const move = makeMove(1, 0);
  heavy.weaponRunner.charging = true;
  heavy.weaponRunner.charge = 0.80;
  applySplatanaCombat(brain, {}, heavy, 1 / 60, move, makeCombatCtx({ dist: 5.2, dx: 0, dz: 5.2, range: 14.5 }));
  assert.equal(brain._splatanaAI.plan, 'step_slash');
  assert.ok(move.z >= 0.95, 'Decavitator commits straight forward for 5.5m lunge ambush');

  // 2. Just outside lunge reach (6.5m) with healthy ink -> closes in to threaten lunge
  heavy.weaponRunner.charging = false;
  heavy.weaponRunner.charge = 0;
  brain._splatanaAI.inStepBand = false;
  applySplatanaCombat(brain, {}, heavy, 1 / 60, move, makeCombatCtx({ dist: 6.5, dx: 0, dz: 6.5, range: 14.5, inkFrac: 0.70 }));
  assert.ok(move.z > 0.20, `expected Decavitator to close in from 6.5m toward lunge band, got move.z=${move.z}`);

  // 3. Low ink (0.20 < 0.24) on own ink at safe mid-range (9.5m) -> brief squid ink recovery with hysteresis
  applySplatanaCombat(brain, {}, heavy, 1 / 60, move, makeCombatCtx({ dist: 9.5, dx: 0, dz: 9.5, range: 14.5, inkFrac: 0.20 }));
  assert.equal(brain._splatanaAI.plan, 'ink_recover', 'enters squid ink recovery on low ink');
  assert.equal(heavy.intent.squid, true);
  assert.equal(heavy.intent.fire, false);

  // Stays recovering at 0.34 (< 0.44 exit threshold), then resumes combat at 0.48
  applySplatanaCombat(brain, {}, heavy, 1 / 60, move, makeCombatCtx({ dist: 9.5, dx: 0, dz: 9.5, range: 14.5, inkFrac: 0.34 }));
  assert.equal(brain._splatanaAI.plan, 'ink_recover', 'hysteresis holds ink recovery until 44% ink');
  applySplatanaCombat(brain, {}, heavy, 1 / 60, move, makeCombatCtx({ dist: 9.5, dx: 0, dz: 9.5, range: 14.5, inkFrac: 0.48 }));
  assert.equal(brain._splatanaAI.plan, 'charge_slash', 'resumes charged slash once ink recovered');

  // 4. Multi-frame 80+40 combo simulation (20F charge, 32F charge cooldown, 30F horiz cooldown)
  const simActor = makeSplatanaActor('s3-saber-heavy', 'WeaponSaberHeavy');
  const simBrain = { react: 0, strafeS: 0.4, seeTimer: 1.2, bombCd: 99 };
  const simMove = makeMove(0, 1);
  let chargeF = 0;
  let chargedEmits = 0;
  let horizEmits = 0;
  let comboPairs = 0;
  let lastEmit = '';
  const dt = 1 / 60;

  for (let frame = 0; frame < 240; frame++) {
    const wr = simActor.weaponRunner;
    wr.cooldown = Math.max(0, wr.cooldown - dt);
    applySplatanaCombat(simBrain, {}, simActor, dt, simMove, makeCombatCtx({ dist: 10.5, dz: 10.5, range: 14.5 }));
    const fire = simActor.intent.fire;
    if (fire && wr.cooldown <= 1e-6) {
      chargeF = Math.min(20, chargeF + 1);
      wr.charging = true;
      wr.charge = chargeF / 20;
    } else if (chargeF > 0 && !fire) {
      if (chargeF >= 20) {
        chargedEmits++;
        wr.cooldown = 32 / 60;
        lastEmit = 'C';
      } else {
        horizEmits++;
        wr.cooldown = 30 / 60;
        if (lastEmit === 'C') comboPairs++;
        lastEmit = 'H';
      }
      chargeF = 0;
      wr.charging = false;
      wr.charge = 0;
    }
    simActor._prevIntent.fire = fire;
  }

  assert.ok(chargedEmits >= 2, `expected >=2 Decavitator 80-dmg charged slashes in 4s, got ${chargedEmits}`);
  assert.ok(horizEmits >= 2, `expected >=2 Decavitator 40-dmg horizontal follow-ups in 4s, got ${horizEmits}`);
  assert.ok(comboPairs >= 2, `expected >=2 Decavitator 80+40 combo pairs in 4s, got ${comboPairs}`);
});

test('resolveSplatanaProfile caches custom catalogue profiles O(1) without per-tick allocation', () => {
  const customWeapon = {
    id: 's3-saber-normal',
    sourceMainActor: 'WeaponSaberNormal',
    catalogRecord: {
      family: 'splatana',
      parameters: {
        spl__WeaponSaberParam: { SwingParam: { ReserveAcceptFrame: 12, ChargeSwingShotBulletFrame: 7 } },
        BulletSaberVerticalParam: { MoveParam: { SpawnSpeed: 0.85 } },
        BulletSaberHorizontalParam: { MoveParam: { SpawnSpeed: 2.9 } },
      },
    },
  };
  const p1 = resolveSplatanaProfile(customWeapon);
  const p2 = resolveSplatanaProfile(customWeapon);
  assert.strictEqual(p1, p2, 'returns cached profile instance with zero per-tick allocation');
  assert.equal(p1.vertSpeed, 0.85 * 60);
});

test('Splatana guards against dead, superJumpState, climbing, specialActive/it.special and avoids post-special ghost combo', () => {
  for (const stateOverride of [
    { alive: false },
    { superJumpState: { phase: 'charge' } },
    { climbing: true },
    { specialActive: { id: 'zipcaster' } },
  ]) {
    const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal', stateOverride);
    const move = makeMove(0, 1);
    const brain = { react: 0, strafeS: 0.5, seeTimer: 1.2, _turfPaintLatch: true, _turfPaintValidated: true };
    assert.equal(applySplatanaCombat(brain, {}, actor, 1 / 60, move, makeCombatCtx({ dist: 10, dz: 10 })), null);
    assert.equal(actor.intent.fire, false);
    assert.equal(applySplatanaTurfPaint(brain, {}, actor, 1 / 60, move, true, 0, 0.8, { needPaint: true, pitchReady: true }), null);
    assert.equal(actor.intent.fire, false);
  }

  // Pre-special full charge cancelled by special must NOT trigger ghost combo_followup after special ends
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
  const brain = { react: 0, strafeS: 0.5, seeTimer: 1.2, bombCd: 0 };
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 1.0;
  applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(), makeCombatCtx({ dist: 9.0, dz: 9.0 }));
  // Special activates and cancels charge
  actor.specialActive = { id: 'zipcaster' };
  actor.weaponRunner.charging = false;
  actor.weaponRunner.charge = 0;
  applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(), makeCombatCtx({ dist: 9.0, dz: 9.0 }));
  // Special ends
  actor.specialActive = null;
  applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(), makeCombatCtx({ dist: 9.0, dz: 9.0 }));
  assert.equal(actor.intent.sub, false, 'does not fire ghost Burst Bomb from pre-special charge');
  assert.notEqual(brain._splatanaAI.plan, 'combo_followup');
});

test('Splatana yields on sub-weapon input conflicts (it.sub / _bombAim / aimingSub) and active cs.melee', () => {
  for (const [intentSub, bombAim, aimingSub] of [[true, false, false], [false, true, false], [false, false, true]]) {
    const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
    actor.intent.sub = intentSub;
    actor.intent.fire = true;
    actor.intent.squid = true;
    actor.weaponRunner.aimingSub = aimingSub;
    const brain = { react: 0, _bombAim: bombAim, _turfPaintLatch: true, _turfPaintValidated: true };
    assert.equal(applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(), makeCombatCtx({ dist: 9, dz: 9 })), null);
    assert.equal(actor.intent.fire, false);
    assert.equal(actor.intent.squid, false);
    actor.intent.fire = true;
    actor.intent.squid = true;
    assert.equal(applySplatanaTurfPaint(brain, {}, actor, 1 / 60, makeMove(), true, 0, 0.8, { needPaint: true, pitchReady: true }), null);
    assert.equal(actor.intent.fire, false);
    assert.equal(actor.intent.squid, false);
  }

  // Active melee swing hitbox blocks Burst Bomb quick-combo so melee slash is not interrupted
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
  const brain = { react: 0, strafeS: 0.5, seeTimer: 1.2, bombCd: 0 };
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 1.0;
  applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(), makeCombatCtx({ dist: 9.0, dz: 9.0 }));
  actor.weaponRunner.charging = false;
  actor.weaponRunner.charge = 0;
  actor.weaponRunner.catalogState.melee = true;
  applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(), makeCombatCtx({ dist: 9.0, dz: 9.0, inkFrac: 0.75 }));
  assert.equal(actor.intent.sub, false, 'does not throw Burst Bomb while melee hitbox is active');
});

test('Splatana resets stale per-bot state across deaths and netLife respawns', () => {
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal', { alive: true, netLife: 1 });
  const brain = { react: 0, strafeS: 0.5, seeTimer: 1.2, bombCd: 0 };

  // Life 1: reaches full charge
  actor.weaponRunner.charging = true;
  actor.weaponRunner.charge = 1.0;
  applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(), makeCombatCtx({ dist: 9.0, dz: 9.0 }));
  assert.equal(brain._splatanaAI.wasCharging, true);

  // Dies and respawns on life 2 with fresh weaponRunner
  actor.netLife = 2;
  actor.weaponRunner.charging = false;
  actor.weaponRunner.charge = 0;
  applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(), makeCombatCtx({ dist: 9.0, dz: 9.0, inkFrac: 0.8 }));
  assert.equal(actor.intent.sub, false, 'respawned Splatana does not throw ghost Burst Bomb from prior life');
  assert.equal(brain._splatanaAI.comboFollowupT, 0);
  assert.equal(brain._splatanaAI.plan, 'charge_slash');
});

test('Splatana NaN/Infinity guards prevent wrapAngle infinite loop and non-finite aim/move outputs', () => {
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal', { aimYaw: NaN });
  const move = makeMove(0, 1);
  const brain = { react: 0, strafeS: NaN, seeTimer: 1.2, target: { vel: { x: Infinity, z: NaN } } };

  const res = applySplatanaCombat(brain, {}, actor, Infinity, move, makeCombatCtx({
    dist: NaN, range: NaN, dx: Infinity, dz: NaN, off: NaN,
    inkFrac: 0.8, idealYaw: Infinity, idealPitch: NaN, wantYaw: Infinity, wantPitch: NaN,
  }));
  assert.equal(res, null, 'skips lead override when yaw/vel inputs are non-finite');
  assert.ok(Number.isFinite(move.x) && Number.isFinite(move.z), 'move stays finite');

  const turfRes = applySplatanaTurfPaint(brain, {}, actor, NaN, move, true, NaN, NaN, {
    needPaint: true, pitchReady: true, wantYaw: NaN,
  });
  assert.equal(turfRes, null, 'skips turf aim override when wantYaw is NaN');
  assert.ok(Number.isFinite(move.x) && Number.isFinite(move.z), 'turf move stays finite');
});

test('Phase 4C Layer 3: RC-1 no dry-ground stall on Decavitator & RC-2 immediate release when needPaint=false and pitchReady=true', () => {
  // RC-1: Decavitator on dry ground (groundTeam=0) at low ink (0.14) must NOT lock into kid-form inkRecovering
  const heavy = makeSplatanaActor('s3-saber-heavy', 'WeaponSaberHeavy', { groundTeam: 0 });
  const heavyBrain = { t: 5.0, paintPause: 0, _turfPaintLatch: true, _turfPaintValidated: true };
  applySplatanaTurfPaint(heavyBrain, {}, heavy, 1 / 60, makeMove(0, 1), true, 0, 0.14, { needPaint: true, pitchReady: true });
  assert.equal(heavyBrain._splatanaAI.inkRecovering, false, 'Decavitator does not enter kid-form inkRecovering stall on dry ground');
  assert.equal(heavy.intent.fire, true, 'Decavitator still fires horizontal slash on dry ground at 14% ink');

  // RC-2: When needPaint flips false while wr.charging=true and pure pitchReady=true, release immediately (no full-charge lock)
  for (const [id, srcActor] of [
    ['s3-saber-normal', 'WeaponSaberNormal'],
    ['s3-saber-heavy', 'WeaponSaberHeavy'],
    ['s3-saber-lite', 'WeaponSaberLite'],
  ]) {
    const actor = makeSplatanaActor(id, srcActor, { groundTeam: 1 });
    actor.weaponRunner.charging = true;
    actor.weaponRunner.charge = 0.08;
    const brain = { t: 5.0, paintPause: 0, _turfPaintLatch: false, _turfPaintValidated: false };
    brain._pathRemaining = () => 10;
    actor.intent.squid = true;
    const ctx = { needPaint: false, pitchReady: true };
    applySplatanaTurfPaint(brain, {}, actor, 1 / 60, makeMove(0, 1), true, 0, 0.8, ctx);
    assert.equal(actor.intent.fire, false, `${id} releases tap-slash immediately when needPaint=false and pitchReady=true`);
    if (id === 's3-saber-heavy') {
      assert.equal(actor.intent.squid, false, `${id} remains in kid form through paid release`);
      assert.equal(ctx.holdKid, true, `${id} protects release from long own-ink path transit`);
    } else {
      // m5-leak: the holdKid protection was a heavy-targeted #2092 change; keeping it
      // for lite/normal made s3-saber-normal diverge from A (central ident check).
      // Non-heavy splatanas keep pre-#2092 squid-transit behavior here.
      assert.equal(actor.intent.squid, true, `${id} keeps pre-#2092 squid transit (heavy-only holdKid)`);
      assert.notEqual(ctx.holdKid, true, `${id} does not set holdKid (heavy-only)`);
    }
  }
});

test('Phase 4C Layer 3: per-swing parallel-lane fan steps cleanly on swing serial and respects suppressStrafe ([G1-BLK-6])', () => {
  const actor = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal', { groundTeam: 1 });
  const brain = { t: 2.0, paintPause: 0, _turfPaintLatch: true, _turfPaintValidated: true };
  const ctx = {
    needPaint: true,
    pitchReady: true,
    shapeActive: true,
    shapeActiveCount: 3,
    shapeCenterYaw: 0,
    shapeLeftYaw: -0.45,
    shapeRightYaw: 0.45,
    shapeSpan: 0.90,
  };

  // Simulate 3 completed horizontal swings advancing saberSwing.serial
  const yaws = [];
  for (let s = 1; s <= 3; s++) {
    actor.weaponRunner.catalogState.saberSwing = { serial: s, key: 'saber-horizontal' };
    let out = null;
    for (let f = 0; f < 10; f++) {
      out = applySplatanaTurfPaint(brain, {}, actor, 1 / 60, makeMove(0, 1), true, 0, 0.8, ctx);
    }
    yaws.push(out.wantYaw);
  }
  assert.ok(Math.abs(yaws[0] - yaws[1]) > 0.15 || Math.abs(yaws[1] - yaws[2]) > 0.15, 'steps aim across distinct parallel lanes per completed swing');

  // [G1-BLK-6] suppressStrafe must zero lateral crab-walk
  const moveSuppressed = makeMove(0, 1);
  applySplatanaTurfPaint(brain, {}, actor, 1 / 60, moveSuppressed, true, 0, 0.8, { ...ctx, suppressStrafe: true });
  assert.equal(moveSuppressed.x, 0, 'respects suppressStrafe via resolvePathStrafeScale');
});

test('Wiper (s3-saber-lite) uses 4.3m stepMax, point-blank 1-shot, early 0.20 step commit, safe torpedo, and close horizTol', () => {
  assert.equal(SPLATANA_PROFILES.lite.stepMax, 4.3);
  assert.equal(SPLATANA_PROFILES.lite.stepCommitCharge, 0.20);
  assert.equal(SPLATANA_PROFILES.lite.stepSuppressCharge, 0.42);

  // 1. Point-blank (< 1.2m) prioritizes fast horiz_spam on lite instead of a vulnerable point-blank charge
  const pbWiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite');
  const pbBrain = { react: 0, seeTimer: 1.2, dodgeCd: 0, bombCd: 5 };
  applySplatanaCombat(pbBrain, {}, pbWiper, 1 / 60, makeMove(0, 1), makeCombatCtx({ dist: 0.9, dz: 0.9, range: 13.0 }));
  assert.equal(pbBrain._splatanaAI.plan, 'horiz_spam');
  assert.equal(pbWiper.intent.fire, true);

  // 2. 4.0m step_slash commits straight forward by charge = 0.25 (>= 0.20) & suppresses random jump
  const stepWiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite');
  stepWiper.weaponRunner.charging = true;
  stepWiper.weaponRunner.charge = 0.25;
  const stepMove = makeMove(1, 0);
  const stepBrain = { react: 0, seeTimer: 1.2, dodgeCd: 0, bombCd: 5 };
  applySplatanaCombat(stepBrain, {}, stepWiper, 1 / 60, stepMove, makeCombatCtx({ dist: 4.0, dx: 0, dz: 4.0, range: 13.0 }));
  assert.equal(stepBrain._splatanaAI.plan, 'step_slash');
  assert.ok(stepBrain.dodgeCd >= 0.25, 'holds dodgeCd during step_slash so hit-hop cannot fire mid-charge');
  assert.ok(stepMove.z >= 0.95, 'early 0.20 commit turns move straight forward for 14F lunge');

  // 3. Torpedo throw at 11.5m requires >= 82% ink so Wiper keeps ink for follow-up slashes
  const torpWiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite', { groundTeam: 1 });
  const torpBrain = { react: 0, seeTimer: 1.2, bombCd: 0 };
  applySplatanaCombat(torpBrain, {}, torpWiper, 1 / 60, makeMove(0, 1), makeCombatCtx({ dist: 11.5, dz: 11.5, range: 13.0, inkFrac: 0.72 }));
  assert.equal(torpWiper.intent.sub, false, 'does not drain 65% ink on torpedo below 82% ink');
  applySplatanaCombat(torpBrain, {}, torpWiper, 1 / 60, makeMove(0, 1), makeCombatCtx({ dist: 11.5, dz: 11.5, range: 13.0, inkFrac: 0.85 }));
  assert.equal(torpWiper.intent.sub, true, 'throws torpedo at mid-range with >= 82% ink');

  // 4. Close-range wide horizTol (dist=2.5, off=0.32) still fires horizontal slash
  const closeWiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite');
  applySplatanaCombat({ react: 0, seeTimer: 1.2, bombCd: 5 }, {}, closeWiper, 1 / 60, makeMove(0, 1), makeCombatCtx({
    dist: 2.5, dz: 2.5, range: 13.0, aimed: false, off: 0.32,
  }));
  assert.equal(closeWiper.intent.fire, true, 'close-range horizTol allows firing wide horizontal wave at off=0.32');

  // 5. combo_followup capped at 10.8m (11.5m uses charge_slash) & waits for cooldown <= EPS (no saberReserve trap)
  const farComboWiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite');
  farComboWiper.weaponRunner.cooldown = 0.10;
  const farComboBrain = {
    react: 0, seeTimer: 1.2, bombCd: 5,
    _splatanaAI: { plan: 'charge_slash', comboFollowupT: 0.6, comboSlashesLeft: 2, chargeHoldT: 0, wasCharging: false, lastCharge: 0, torpedoPushT: 0, aimOut: { wantYaw: 0, wantPitch: 0 } },
  };
  applySplatanaCombat(farComboBrain, {}, farComboWiper, 1 / 60, makeMove(0, 1), makeCombatCtx({ dist: 11.5, dz: 11.5, range: 13.0 }));
  assert.equal(farComboBrain._splatanaAI.plan, 'charge_slash', 'caps combo_followup at 10.8m and uses charge_slash at 11.5m');
  assert.equal(farComboWiper.intent.fire, false, 'does not trigger saberReserve weak-slash trap during charge_slash cooldown');

  // 6. Turf paint keeps firing down to 8% ink (> 6% threshold for 3% Wiper tap-slash)
  const lowInkWiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite', { groundTeam: 1 });
  applySplatanaTurfPaint({ t: 2.0, paintPause: 0, _turfPaintLatch: true }, {}, lowInkWiper, 1 / 60, makeMove(0, 1), true, 0, 0.08, { needPaint: true, pitchReady: true });
  assert.equal(lowInkWiper.intent.fire, true, 'Wiper keeps painting down to 6% ink');
});

test('Decavitator (s3-saber-heavy) prioritizes 80+40 combo_followup inside lunge band, guards unsafe step_slash, and caps step lead', () => {
  // 1. After releasing a full-charge slash at 5.5m (inside step band), prioritize 12F combo_followup over 54F step_slash
  const heavy = makeSplatanaActor('s3-saber-heavy', 'WeaponSaberHeavy');
  const brain = { react: 0, strafeS: 0.4, seeTimer: 1.2 };
  const move = makeMove(0, 1);
  heavy.weaponRunner.charging = true;
  heavy.weaponRunner.charge = 1.0;
  applySplatanaCombat(brain, {}, heavy, 1 / 60, move, makeCombatCtx({ dist: 5.5, dx: 0, dz: 5.5, range: 15.0 }));
  heavy.weaponRunner.charging = false;
  heavy.weaponRunner.charge = 0;
  applySplatanaCombat(brain, {}, heavy, 1 / 60, move, makeCombatCtx({ dist: 5.5, dx: 0, dz: 5.5, range: 15.0 }));
  assert.equal(brain._splatanaAI.plan, 'combo_followup', 'Decavitator finishes 80+40 combo even inside lunge band');

  // 2. Low-HP (hp=48 < 55) or off-axis (off=0.35) does not enter a fresh suicidal step_slash
  const lowHpHeavy = makeSplatanaActor('s3-saber-heavy', 'WeaponSaberHeavy');
  lowHpHeavy.hp = 48;
  const lowBrain = { react: 0, strafeS: 0.3, seeTimer: 1.2 };
  applySplatanaCombat(lowBrain, {}, lowHpHeavy, 1 / 60, makeMove(0, 1), makeCombatCtx({ dist: 5.5, dx: 0, dz: 5.5, range: 15.0 }));
  assert.equal(lowBrain._splatanaAI.plan, 'horiz_spam', 'Low-HP Decavitator uses fast horizontal slash instead of suicidal lunge');

  // 3. step_slash caps melee lead yawShift to <= 0.14 rad so fast-strafing enemy does not cause 20-deg whiff
  const stepHeavy = makeSplatanaActor('s3-saber-heavy', 'WeaponSaberHeavy');
  stepHeavy.weaponRunner.charging = true;
  stepHeavy.weaponRunner.charge = 0.85;
  const stepBrain = {
    react: 0, strafeS: 0.2, seeTimer: 1.2,
    target: { vel: { x: 8.0, z: 0 } },
  };
  const aim = applySplatanaCombat(stepBrain, {}, stepHeavy, 1 / 60, makeMove(0, 1), makeCombatCtx({
    dist: 5.5, dx: 0, dz: 5.5, range: 15.0, idealYaw: 0, wantYaw: 0, wantPitch: 0,
  }));
  assert.equal(stepBrain._splatanaAI.plan, 'step_slash');
  assert.ok(aim && Math.abs(aim.wantYaw) <= 0.14 + 1e-6, `step_slash yawShift must be capped <= 0.14 rad, got ${aim?.wantYaw}`);
});

test('m5-leak: #2092 turf falling-edge holdKid block is heavy-only (no leak to lite/normal splatanas)', () => {
  // Central ident check: s3-saber-normal (Drive Wiper, catalogued archetype 'lite')
  // diverged A vs D although #2092 targeted s3-saber-heavy. The unguarded block
  // `if (wr.charging && !it.fire) { it.squid = false; ctx.holdKid = true; }` in
  // applySplatanaTurfPaint fired for every splatana archetype, forcing kid form
  // (ctx.holdKid -> brain._turfHoldKid in bot-turf-paint) on ticks where pre-#2092
  // code allowed squid transit. Guarding to 'heavy' restores A behavior for
  // lite/normal while keeping the #2092 heavy behavior intact.
  const runChargingReleaseTick = (id, src) => {
    const actor = makeSplatanaActor(id, src, { groundTeam: 1 });
    actor.weaponRunner.charging = true;
    actor.weaponRunner.charge = 0.5;
    const brain = {
      t: 2.0, paintPause: 0, _turfPaintLatch: true, _turfPaintValidated: true,
      _pathRemaining: () => 14,
      _splatanaAI: { plan: 'idle', comboFollowupT: 0, chargeHoldT: 0, wasCharging: true, lastCharge: 0.5, turfPathCharge: false, turfSwingCount: 3, aimOut: { wantYaw: 0, wantPitch: 0 } },
    };
    const ctx = { needPaint: true, pitchReady: true };
    applySplatanaTurfPaint(brain, {}, actor, 1 / 60, makeMove(0, 1), true, 0, 0.8, ctx);
    assert.equal(actor.weaponRunner.charging, true);
    assert.equal(actor.intent.fire, false, 'fixture must reach the falling-edge tick (charging && !fire)');
    return ctx;
  };

  // Drive Wiper as catalogued: id s3-saber-normal with WeaponSaberLite source -> 'lite'.
  const liteCtx = runChargingReleaseTick('s3-saber-normal', 'WeaponSaberLite');
  assert.notEqual(liteCtx.holdKid, true, 'lite splatana must not set holdKid (#2092 leak)');

  // Stamper ('normal') likewise untouched by the heavy-targeted block.
  const normalCtx = runChargingReleaseTick('s3-saber-normal', 'WeaponSaberNormal');
  assert.notEqual(normalCtx.holdKid, true, 'normal splatana must not set holdKid (#2092 leak)');

  // Heavy (Decavitator) keeps the #2092 behavior.
  const heavyCtx = runChargingReleaseTick('s3-saber-heavy', 'WeaponSaberHeavy');
  assert.equal(heavyCtx.holdKid, true, 'heavy splatana keeps #2092 falling-edge holdKid');
});

test('Drive Wiper strafes through charge and follow-up instead of pushing into return fire', () => {
  for (const dt of [1 / 30, 1 / 60, 1 / 120]) {
    const run = ({ dist = 10, id = 's3-saber-lite', sourceMainActor = 'WeaponSaberLite',
      groundTeam = 1, charging = false, lastDamage = 1, combo = false, inkFrac = 0.8 } = {}) => {
      const actor = makeSplatanaActor(id, sourceMainActor, { groundTeam, lastDamage });
      Object.assign(actor.weaponRunner, { charging, charge: charging ? 0.6 : 0 });
      const brain = { t: 1, react: 0, bombCd: 10, seeTimer: 1.2 };
      if (combo) {
        applySplatanaCombat(brain, {}, actor, dt, makeMove(), makeCombatCtx({ dist, dz: dist, range: actor.weapon.range, inkFrac }));
        Object.assign(brain._splatanaAI, { plan: 'charge_slash', comboFollowupT: 0.6,
          comboSlashesLeft: 2, chargeHoldT: 0, wasCharging: false, lastCharge: 0 });
      }
      const move = makeMove();
      applySplatanaCombat(brain, {}, actor, dt, move, makeCombatCtx({ dist, dz: dist, range: actor.weapon.range, inkFrac }));
      return { actor, move, plan: brain._splatanaAI.plan };
    };

    const charging = run({ charging: true });
    assert.equal(charging.plan, 'charge_slash');
    assert.equal(charging.actor.intent.fire, true, 'protect the underway charge');
    assert.ok(charging.move.z <= 0, 'do not advance toward the threat during charge');
    assert.ok(Math.abs(charging.move.x) > 0.05, 'still dodge laterally');

    const follow = run({ combo: true });
    assert.equal(follow.plan, 'combo_followup');
    assert.equal(follow.actor.intent.fire, true);
    assert.ok(follow.move.z <= 0, 'follow-up need not turn into an automatic push');
    assert.ok(Math.abs(follow.move.x) > 0.05, 'follow-up retains lateral dodge');

    const hit = run({ lastDamage: 0.2, groundTeam: 2 });
    assert.ok(hit.move.z <= 0, 'do not force a push when already taking damage');
    assert.ok(Math.abs(hit.move.x) > 0.05, 'under fire retains lateral dodge');
    assert.equal(hit.actor.intent.fire, true, 'keep the attack instead of forcing retreat');

    for (const options of [{dist:12,charging:true},{dist:12,lastDamage:0.2},{dist:10.2,combo:true}]) {
      assert.ok(run({...options,inkFrac:0.2}).move.z <= 0, 'low ink does not bypass forward suppression');
    }
    assert.ok(run({ dist: 9 }).move.z >= 0.4, 'safe friendly-ink entry unchanged');
    const stamper = run({ id: 's3-saber-normal', sourceMainActor: 'WeaponSaberNormal', dist: 14.5, charging: true });
    assert.equal(stamper.plan, 'charge_slash');
    assert.ok(stamper.move.z > 0, 'Stamper keeps its authored forward spacing during charge');
    assert.ok(run({ dist: 4, charging: true }).move.z > 0.95,
      'a deliberate lethal step at close range is unchanged');
  }
});

test('Drive Wiper preserves a held vertical reservation instead of replaying a stale horizontal tap', () => {
  const actor=makeSplatanaActor('s3-saber-lite','WeaponSaberLite');
  actor.weaponRunner.cooldown=10/60;
  actor.weaponRunner.catalogState.pending=true;
  actor.weaponRunner.catalogState.saberReserve={held:false};
  const brain={react:0,seeTimer:1.2,_perception:{visible:true},bombCd:10,target:{vel:{x:0,z:0}}};
  const ctx=makeCombatCtx({dist:13,range:13,dz:13});
  applySplatanaCombat(brain,{},actor,1/60,makeMove(),ctx);
  assert.equal(brain._splatanaAI.plan,'charge_slash');
  assert.equal(actor.intent.fire,true,'hold the reservation for a charge');
  assert.equal(actor.weaponRunner.cooldown,10/60,'must not skip native cooldown');
  assert.equal(actor.weaponRunner.catalogState.saberReserve.held,false,'do not mutate native state');
  actor.weaponRunner.cooldown=15/60;
  applySplatanaCombat(brain,{},actor,1/60,makeMove(),ctx);
  assert.equal(actor.intent.fire,false,'outside native 14F window');
  actor.weaponRunner.cooldown=10/60; brain._perception.visible=false;
  applySplatanaCombat(brain,{},actor,1/60,makeMove(),ctx);
  assert.equal(actor.intent.fire,false,'no new reservation for unseen target');
  brain._perception.visible=true; brain.seeTimer=0.9;
  applySplatanaCombat(brain,{},actor,1/60,makeMove(),ctx);
  assert.equal(actor.intent.fire,false,'expired perception does not reserve');
  brain.seeTimer=1.2;actor.weapon.id='s3-saber-normal';actor.weapon.sourceMainActor='WeaponSaberNormal';
  applySplatanaCombat(brain,{},actor,1/60,makeMove(),ctx);
  assert.equal(actor.intent.fire,false,'other weapon retains existing behavior');
});

test('Drive retains ownership of a queued vertical through a horizontal plan until sight is lost', () => {
  for (const dt of [1 / 30, 1 / 60, 1 / 120]) {
    for (const prior of [null, { held: false }]) {
      const actor = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite', { isBot: true });
      const wr = actor.weaponRunner;
      const cs = wr.catalogState;
      wr.cooldown = 10 / 60;
      cs.pending = true;
      cs.saberReserve = prior;
      const brain = { react: 0, seeTimer: 1.2, _perception: { visible: true },
        bombCd: 10, target: { vel: { x: 0, z: 0 } } };
      const tick = dist => applySplatanaCombat(brain, {}, actor, dt, makeMove(),
        makeCombatCtx({ dist, dz: dist, range: 13 }));
      tick(13);
      assert.equal(actor.intent.fire, true, 'request a vertical reservation');
      // Emulate the native runner accepting the held edge during cooldown.
      const owned = { held: true };
      cs.saberReserve = owned;
      tick(8);
      assert.equal(brain._splatanaAI.plan, 'horiz_spam');
      assert.equal(cs.saberReserve, owned, 'visible horizontal plan leaves the accepted reserve intact');
      brain._perception.visible = false;
      brain.seeTimer = 0.9;
      tick(8);
      assert.equal(cs.saberReserve, prior, 'cancel only the bot-owned reserve, preserving a prior tap');
      assert.equal(actor.intent.fire, false, 'no new attack at remembered location');
    }
  }
});


test('ranked pending Splatana accepts an immutable paint context', () => {
  const a = makeSplatanaActor();
  a.weaponRunner.catalogState.pending = {};
  const ctx = Object.freeze({ rankedMode: true, rankedLayer: 2, currentWantYaw: .2, currentWantPitch: -.1 });
  const out = applySplatanaTurfPaint({ t: 1 }, {}, a, 1 / 60, makeMove(), true, 0, .8, ctx);
  assert.equal(a.intent.fire, false);
  assert.equal(a.intent.squid, false);
  assert.equal(out.wantYaw, .2);
  assert.equal(out.wantPitch, -.1);
});

test('Stamper and Decavitator charges suppress the bots.js hit-hop like Wiper (airborne release cannot lunge)', () => {
  for (const [id, actorName, dist] of [['s3-saber-normal', 'WeaponSaberNormal', 3.2], ['s3-saber-heavy', 'WeaponSaberHeavy', 4.5]]) {
    const actor = makeSplatanaActor(id, actorName);
    actor.weaponRunner.charging = true;
    actor.weaponRunner.charge = 0.6;
    const brain = { react: 0, strafeS: 0.8, seeTimer: 1.2, dodgeCd: 0, bombCd: 5 };
    applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(1, 0), makeCombatCtx({ dist, dx: 0, dz: dist }));
    assert.equal(brain._splatanaAI.plan, 'step_slash', id + ' is in its lunge band');
    assert.ok(brain.dodgeCd >= 0.25, id + ' holds dodgeCd so the hit-hop cannot fire mid-charge');
  }
});

test('step-lunge snap is not replaced by the anti-jitter damper in botCoverPreTailClearance', () => {
  const run = (useAi) => {
    const stamper = makeSplatanaActor('s3-saber-normal', 'WeaponSaberNormal');
    stamper.weaponRunner.charging = true;
    stamper.weaponRunner.charge = 0.9;
    const brain = {
      react: 0, strafeS: 0.8, seeTimer: 1.2, bombCd: 5, mode: 'fight', _coverTick: 3,
      _perception: { hasTarget: true, pos: { x: 0, y: 0, z: 4.2 } },
      // Previous tick: backing off diagonally while charging (sharp reversal vs. the forward lunge).
      _jitterState: { hasPrev: true, dirX: 0.8, dirZ: -0.6, latSign: 1, dwellT: 0.1 },
    };
    const move = makeMove(0.8, -0.6);
    if (useAi) {
      applySplatanaCombat(brain, {}, stamper, 1 / 60, move, makeCombatCtx({ dist: 4.2, dx: 0, dz: 4.2 }));
      assert.equal(brain._splatanaAI.plan, 'step_slash');
    } else {
      move.set(0, 0, 1);
    }
    botCoverPreTailClearance(brain, { physics: {}, level: {} }, stamper, 1 / 60, move, stamper.intent);
    return { move, brain };
  };
  const plain = run(false);
  assert.ok(plain.move.z < 0.5, 'control: an unflagged forward snap is held back by the damper');
  const lunge = run(true);
  assert.ok(lunge.move.z >= 0.95, `lunge move stays straight at the target (z=${lunge.move.z})`);
  assert.equal(hasCombatLock(lunge.brain, LOCK_NO_ANTIJITTER), false, 'one-tick request is consumed');
  assert.equal(lunge.brain._jitterState.hasPrev, false, 'damper re-seeds from the lunge heading');
});

test('all splatanas suppress accidental forward step during !canFight charge hold/release', () => {
  for (const [id, src, charge] of [
    ['s3-saber-normal', 'WeaponSaberNormal', 0.75],
    ['s3-saber-lite', 'WeaponSaberLite', 0.55],
    ['s3-saber-heavy', 'WeaponSaberHeavy', 0.75],
  ]) {
    const actor = makeSplatanaActor(id, src);
    actor.weaponRunner.charging = true;
    actor.weaponRunner.charge = charge;
    const brain = { react: 0.25, seeTimer: 1.2, lostTimer: 0.1 }; // react > 0.08 -> !canFight
    const move = makeMove(0, 1);
    const ctx = makeCombatCtx({ dist: 10, dz: 10, enemyVisible: true });
    applySplatanaCombat(brain, {}, actor, 1 / 60, move, ctx);
    assert.ok(move.z < 0.78, `${id} suppresses forward step on !canFight charge hold (z=${move.z})`);
    assert.equal(ctx.suppressSplatanaForwardStep, true, `${id} signals ctx forward-step suppression`);
    assert.equal(hasCombatLock(brain, LOCK_NO_ANTIJITTER), true, `${id} locks anti-jitter on !canFight suppression`);
  }
});

test('Wiper (lite) relaxed horizTol prevents ready-state idle and driveHorizontalTap avoids 1F !prevFire skip', () => {
  // 1. Mid-close (6.5m) with off=0.35 (< 0.38) still fires horizontal slash
  const wiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite');
  const brain = { react: 0, seeTimer: 1.2, bombCd: 5 };
  applySplatanaCombat(brain, {}, wiper, 1 / 60, makeMove(0, 1), makeCombatCtx({
    dist: 6.5, dz: 6.5, range: 13.0, aimed: false, off: 0.35,
  }));
  assert.equal(brain._splatanaAI.plan, 'horiz_spam');
  assert.equal(wiper.intent.fire, true, 'lite horizTol >= 0.38 fires at off=0.35');

  // 2. Ready (cd <= EPS) with prevFire=true and no released saberReserve fires immediately without 1F skip
  wiper._prevIntent.fire = true;
  wiper.weaponRunner.cooldown = 0;
  wiper.weaponRunner.charging = false;
  wiper.weaponRunner.catalogState.saberReserve = null;
  applySplatanaCombat(brain, {}, wiper, 1 / 60, makeMove(0, 1), makeCombatCtx({
    dist: 6.5, dz: 6.5, range: 13.0, aimed: true, off: 0.02,
  }));
  assert.equal(wiper.intent.fire, true, 'no 1F !prevFire skip when ready');

  // 3. When a released saberReserve ({ held: false }) is pending at cd <= EPS, release fire for 0F replay
  wiper.weaponRunner.catalogState.saberReserve = { held: false };
  applySplatanaCombat(brain, {}, wiper, 1 / 60, makeMove(0, 1), makeCombatCtx({
    dist: 6.5, dz: 6.5, range: 13.0, aimed: true, off: 0.02,
  }));
  assert.equal(wiper.intent.fire, false, 'allows 0F saberReserve replay when held=false');
});

test('Wiper (lite) restricts close step_slash to advantageous conditions, permits step reserveCharge, and tightens full-charge hold', () => {
  const checkPlan = (actorOverrides, ctxOverrides, wrOverrides = {}) => {
    const actor = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite', actorOverrides);
    Object.assign(actor.weaponRunner, wrOverrides);
    const brain = { react: 0, seeTimer: 1.2, bombCd: 5, _perception: { visible: true } };
    applySplatanaCombat(brain, {}, actor, 1 / 60, makeMove(0, 1), makeCombatCtx({
      dist: 3.2, dz: 3.2, range: 13.0, ...ctxOverrides,
    }));
    return { plan: brain._splatanaAI.plan, fire: actor.intent.fire };
  };

  assert.equal(checkPlan({ lastDamage: 0.2 }, {}).plan, 'horiz_spam', 'under fire prioritizes horiz_spam over step_slash');
  assert.equal(checkPlan({ hp: 68 }, {}).plan, 'horiz_spam', 'low HP (< 75) prioritizes horiz_spam over step_slash');
  assert.equal(checkPlan({}, { aimed: false, off: 0.25 }).plan, 'horiz_spam', 'off-axis aim prioritizes horiz_spam over step_slash');
  assert.equal(checkPlan({}, {}, { cooldown: 0.30 }).plan, 'horiz_spam', 'long cooldown prioritizes horiz_spam over step_slash');

  // Advantageous ambush with cooldown inside reserveWindow enters step_slash AND reserves charge (no 16F wait)
  const ambush = checkPlan({ lastDamage: 2.0, hp: 100 }, { aimed: true, off: 0.02 }, { cooldown: 10 / 60 });
  assert.equal(ambush.plan, 'step_slash', 'enters step_slash under clean ambush conditions');
  assert.equal(ambush.fire, true, 'permits reserveCharge inside step_slash during reserveWindow');

  // Full-charge release on lite: tightReleaseTol >= 0.14 releases immediately at off=0.13, and holdMax caps <= 10F
  const relWiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite');
  relWiper.weaponRunner.charging = true;
  relWiper.weaponRunner.charge = 1.0;
  applySplatanaCombat({ react: 0, seeTimer: 1.2, bombCd: 5 }, {}, relWiper, 1 / 60, makeMove(0, 1), makeCombatCtx({
    dist: 11.0, dz: 11.0, range: 13.0, aimed: false, off: 0.13,
  }));
  assert.equal(relWiper.intent.fire, false, 'lite releases full charge promptly at off=0.13');

  const capWiper = makeSplatanaActor('s3-saber-lite', 'WeaponSaberLite');
  capWiper.weaponRunner.charging = true;
  capWiper.weaponRunner.charge = 1.0;
  const capBrain = { react: 0, seeTimer: 1.2, bombCd: 5 };
  let releasedAt = -1;
  for (let i = 1; i <= 12; i++) {
    applySplatanaCombat(capBrain, {}, capWiper, 1 / 60, makeMove(0, 1), makeCombatCtx({
      dist: 11.0, dz: 11.0, range: 13.0, aimed: false, off: 0.45,
    }));
    if (!capWiper.intent.fire) { releasedAt = i; break; }
  }
  assert.ok(releasedAt > 0 && releasedAt <= 10, `lite force-releases full charge within 10F, got ${releasedAt}F`);
});
