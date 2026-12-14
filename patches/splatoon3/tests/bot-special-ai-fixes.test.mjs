import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { createBotSpecialContext } from '../runtime/bot-special-context.mjs';
import { captureNav, followNav, specialAllowsMain, specialAllowsSub } from '../runtime/bot-special-movement.mjs';
import { installRankedBots } from '../runtime/ranked/bots.mjs';
import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';
import { botApplyTurfPaintMechanics, botApplyTurfCombatPaint } from '../runtime/bot-turf-paint.mjs';
import { botCoverBomb, BOT_COMBAT } from '../runtime/bot-combat-quality.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';

const EXTRA = `
export { driveCanonicalBotSpecial } from './patches/splatoon3/runtime/canonical-kits.mjs';
export { driveRangedSpecial } from './patches/splatoon3/runtime/bot-special-ranged.mjs';
export { driveSupportSpecial } from './patches/splatoon3/runtime/bot-special-support.mjs';
export { driveMeleeSpecial } from './patches/splatoon3/runtime/bot-special-melee.mjs';
export { resetBotSpecialMemory } from './patches/splatoon3/runtime/bot-special-context.mjs';
`;

let _fxPromise = null;
function getFx() {
  return (_fxPromise ||= fixture({ fullRuntime: true, productionComposition: true, extraExports: EXTRA }));
}

const vec = (x = 0, y = 0, z = 0) => ({
  x, y, z,
  set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
  clone() { return vec(this.x, this.y, this.z); },
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; },
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; },
  length() { return Math.hypot(this.x, this.y, this.z); },
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  normalize() { const l = this.length() || 1; this.x /= l; this.y /= l; this.z /= l; return this; },
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); },
});

function makeHarness(special, { distance = 18, enemyY = 0, active = true, stateExtra = {} } = {}) {
  const actor = {
    alive: true, isBot: true, remote: false, isLocal: false, team: 0, slot: 0, nid: 1, netLife: 1,
    grounded: true, climbing: false, hp: 100, lastDamage: 10,
    pos: vec(0, 0, 0), vel: vec(0, 0, 0), aimYaw: 0, aimPitch: 0, yaw: 0,
    aimPoint: vec(0, 1.1, distance),
    weapon: { special, range: 14, projSpeed: 30 },
    weaponId: 'shooter',
    specialReady: () => !active,
    specialActive: active ? { id: special, t: 1, duration: 8, phase: 'active', ...stateExtra } : null,
    _s3AllSpecialState: active ? { id: special, t: 1, duration: 8, phase: 'active', held: {}, ...stateExtra } : null,
  };
  const enemy = { alive: true, team: 1, pos: vec(0, enemyY, distance), vel: vec(0, 0, 0), form: 'kid', hp: 100 };
  const intent = { move: vec(0, 0, 1), fire: true, sub: false, jump: false, squid: false, special: false, booyah: false };
  const brain = {
    target: enemy, seeTimer: 1.2, aimYaw: 0, aimPitch: 0, mode: 'fight', goal: 0,
    _range: () => 14, _nearWater: () => false, _wet: () => false,
  };
  const world = {
    time: 10,
    actors: [actor, enemy],
    nav: { nodes: [vec(0, 0, 20)] },
    level: { groundHeight: () => 0, spawnPads: [vec(-30, 0, 0), vec(30, 0, 0)] },
    physics: {
      los: () => true,
      segment: () => ({ hit: false }),
      raycast: (o, _d, _len, out) => {
        const y = world.level.groundHeight(o.x, o.z, o.y);
        if (Number.isFinite(y) && y <= o.y) {
          out.hit = true; out.point.set(o.x, y, o.z); out.normal.set(0, 1, 0);
        } else {
          out.hit = false;
        }
        return out;
      },
    },
    projectiles: { bombs: [], clouds: [], _s3SupportCoolers: [], _s3AllSpecialObjects: [] },
    paint: { regionStats: () => ({ n: 1, own: 0, enemy: 1, empty: 0 }) },
  };
  function makeCtx({ dt = 1 / 60, navMove = [0, 0, 1], target = enemy, see = true } = {}) {
    intent.move.set(navMove[0], navMove[1], navMove[2]);
    brain.target = target;
    brain.seeTimer = see && target ? 1.2 : 0;
    const ctx = createBotSpecialContext(actor, intent, dt, target, {
      world, brain, move: intent.move, wantYaw: brain.aimYaw, wantPitch: brain.aimPitch, aimDistance: distance,
    });
    return ctx;
  }
  return { actor, enemy, intent, brain, world, makeCtx };
}

test('systemic: LOS height aligns with bots.js (1.3 -> 1.0) and safePath handles gentle ramps while rejecting cliffs', () => {
  const h = makeHarness('trizooka', { distance: 15 });
  // Low cover at y = 0.95 blocks 1.1 -> 0.85 but allows 1.3 -> 1.0.
  h.world.physics.los = (a, b) => a.y >= 1.25 && b.y >= 0.95;
  const ctx = h.makeCtx();
  assert.equal(ctx.visible, true, 'aligned LOS height sees over low cover');
  assert.equal(ctx.enemy, h.enemy);

  // Gentle ramp (+0.70 per step) is accepted by relaxed safePath; steep cliff (-2.0) is rejected.
  h.world.physics.los = () => true;
  h.world.level.groundHeight = (_x, z) => Math.min(1.4, Math.max(0, z * 0.35));
  assert.equal(h.makeCtx().safePath(vec(0, 0.7, 2.0)), true, 'gentle ramp accepted');
  h.world.level.groundHeight = (_x, z) => (z > 1 ? -2 : 0);
  assert.equal(h.makeCtx().safePath(vec(0, 0, 3.0)), false, 'steep cliff still rejected');
});

test('systemic: followNav steers look-ahead when !enemy and uses short-step fallback', () => {
  const h = makeHarness('trizooka', { distance: 18 });
  h.brain.aimYaw = 0; h.brain.aimPitch = -0.3;
  // Block 1.5m probe, allow 0.75m fallback.
  h.world.level.groundHeight = (x) => (x > 1.1 ? -5 : 0);
  const ctx = h.makeCtx({ navMove: [1, 0, 0], target: null, see: false });
  captureNav(ctx);
  assert.equal(followNav(ctx, 0.8), true, 'short-step fallback moves along nav');
  assert.ok(ctx.move.x > 0.5, 'moves in nav +X direction');
  assert.ok(Math.abs(ctx.wantYaw - Math.PI / 2) < 0.05, 'steers wantYaw toward movement direction instead of freezing via holdLook');
});

test('systemic: ranked/bots.mjs does not skip driveCanonicalBotSpecial when _nativeTowerBoarding is active with specialActive', () => {
  let baseUpdateCalls = 0;
  let boardingCalls = 0;
  function BotBrain(actor) { this.a = actor; }
  BotBrain.prototype._tail = () => {};
  BotBrain.prototype.update = function () { baseUpdateCalls++; };

  const G = {
    match: {
      playing: () => true,
      ranked: {
        mode: 'tower',
        frame: { actors: [], inputs: {} },
        rule: { botGoal: () => ({ action: 'ride', pos: [0, 0, 5] }) },
      },
    },
  };
  installRankedBots({
    G, BotBrain,
    nativeTower: { update: () => { boardingCalls++; return true; } },
  });

  const actor = { alive: true, pos: vec(0, 0, 0), intent: { move: vec() }, specialActive: { id: 'trizooka' } };
  const brain = new BotBrain(actor);
  brain._nativeTowerBoarding = { active: true };
  brain.update(1 / 60);

  assert.equal(boardingCalls, 0, 'nativeTower boarding yields while specialActive is set');
  assert.equal(baseUpdateCalls, 1, 'base BotBrain.update (and driveCanonicalBotSpecial) runs');
  assert.equal(brain._nativeTowerBoarding, null);
});

test('Trizooka: strafes in [12, 28], roams with look-ahead when !enemy, and stops firing after 3 shots', async () => {
  const { driveRangedSpecial } = await getFx();
  const h = makeHarness('trizooka', { distance: 20 });
  h.actor.s3Trizooka = { id: 'trizooka', shots: 1, t: 1, phase: 'active' };
  const ctxMid = h.makeCtx();
  driveRangedSpecial(ctxMid);
  assert.ok(Math.abs(ctxMid.move.x) > 0.2, 'strafes laterally in [12, 28] instead of dead-stopping');
  assert.equal(h.intent.fire, true, 'fires when aligned with shots < 3');

  // After 3 shots (post-shot end-delay), must release fire cleanly while still moving.
  h.actor.s3Trizooka.shots = 3;
  const ctxDone = h.makeCtx();
  driveRangedSpecial(ctxDone);
  assert.equal(h.intent.fire, false, 'stops holding fire after 3 shots during post-shot end-delay');
  assert.ok(ctxDone.move.lengthSq() > 0, 'keeps moving cleanly during end-delay');

  // When !enemy (and sighting expired), roams along nav and steers look-ahead.
  h.world.time += 5;
  const ctxRoam = h.makeCtx({ navMove: [1, 0, 0], target: null, see: false });
  driveRangedSpecial(ctxRoam);
  assert.ok(ctxRoam.move.x > 0.5, 'roams smoothly when !enemy');
  assert.ok(Math.abs(ctxRoam.wantYaw - Math.PI / 2) < 0.05, 'steers look-ahead while roaming');
});

test('Ink Vac: never freezes when !enemy, strafes in band, and holds suction across brief LOS flicker', async () => {
  const { driveRangedSpecial } = await getFx();
  const h = makeHarness('inkVac', { distance: 12, stateExtra: { phase: 'inhale', t: 0.5, fireHeld: true } });
  const c1 = h.makeCtx({ dt: 1 / 60 });
  driveRangedSpecial(c1);
  assert.equal(h.intent.fire, true, 'inhales when enemy visible');
  assert.ok(Math.abs(c1.move.x) > 0.2, 'strafes in [7, 18] during inhale');

  // Brief LOS flicker (~0.2s <= 0.45s): keeps suction active instead of resetting intakeWarmup.
  const cFlicker = h.makeCtx({ dt: 0.2, see: false });
  driveRangedSpecial(cFlicker);
  assert.equal(h.intent.fire, true, 'maintains inhale suction across brief LOS flicker');
  assert.ok(cFlicker.move.lengthSq() > 0, 'keeps moving during LOS flicker');

  // Extended loss (> 0.45s): roams instead of freezing.
  const cLost = h.makeCtx({ dt: 0.4, navMove: [1, 0, 0], target: null, see: false });
  driveRangedSpecial(cLost);
  assert.equal(h.intent.fire, false);
  assert.ok(cLost.move.lengthSq() > 0, 'roams instead of freezing when !enemy in inhale');

  // Exhale phase with !enemy: preserves held fireHeld and roams instead of freezing.
  h.actor.specialActive.phase = 'exhale';
  h.actor._s3AllSpecialState.phase = 'exhale';
  h.actor._s3AllSpecialState.fireHeld = true;
  const cExhaleLost = h.makeCtx({ dt: 1 / 60, navMove: [0, 0, 1], target: null, see: false });
  driveRangedSpecial(cExhaleLost);
  assert.equal(h.intent.fire, true, 'exhale preserves held countershot when !enemy');
  assert.ok(cExhaleLost.move.lengthSq() > 0, 'exhale roams instead of freezing when !enemy');
});

test('Tenta Missiles: roams when LOS breaks and strafes while locking instead of freezing', async () => {
  const { driveRangedSpecial } = await getFx();
  const h = makeHarness('tentaMissiles', { distance: 20, stateExtra: { phase: 'aim', t: 1 } });
  const cLost = h.makeCtx({ navMove: [1, 0, 0], target: null, see: false });
  driveRangedSpecial(cLost);
  assert.ok(cLost.move.x > 0.5, 'roams to reposition when !enemy instead of freezing');

  const cLock = h.makeCtx();
  driveRangedSpecial(cLock);
  assert.ok(Math.abs(cLock.move.x) > 0.2, 'strafes gently while locking in [14, 30]');
});

test('Tenta Missiles: remembered actors alone cannot substitute for the real lock preview', async () => {
  const { driveRangedSpecial } = await getFx();
  const run = (alive) => {
    const h = makeHarness('tentaMissiles', { distance: 20, stateExtra: { phase: 'aim', t: 1 } });
    // This isolated harness has no registered real projectile lock preview.
    driveRangedSpecial(h.makeCtx());
    h.enemy.alive = alive;
    let fired = false;
    for (let i = 0; i < 30; i++) {
      const c = h.makeCtx({ target: h.enemy, see: false });
      h.intent.fire = false;
      driveRangedSpecial(c);
      if (h.intent.fire) fired = true;
    }
    return fired;
  };
  assert.equal(run(true), false, 'a live memory without an actual preview must not pulse fire');
  assert.equal(run(false), false, 'a splatted remembered target never gets a lock-fire input');
});

test('Killer Wail 5.1: post-40F allows turf painting/roaming and simultaneous-main modules', async () => {
  const { driveRangedSpecial } = await getFx();
  const h = makeHarness('killerWail', { distance: 20, stateExtra: { t: 1.0, beams: 3 } });
  h.brain.mode = 'paint';
  h.intent.fire = true;
  const ctx = h.makeCtx({ navMove: [1, 0, 0], target: null, see: false });
  driveRangedSpecial(ctx);
  assert.equal(h.intent.fire, true, 'post-40F Killer Wail preserves main-weapon turf painting when !enemy');
  assert.ok(ctx.move.x > 0.5, 'post-40F Killer Wail continues navigating');

  // Simultaneous-main helper contract:
  assert.equal(specialAllowsMain({ specialActive: { id: 'killerWail', t: 0.2 } }), false, 'pre-40F blocks main');
  assert.equal(specialAllowsMain({ specialActive: { id: 'killerWail', t: 1.0 } }), true, 'post-40F allows main');
  assert.equal(specialAllowsSub({ specialActive: { id: 'killerWail', t: 1.0 } }), true, 'post-40F allows sub');

  // botCoverBomb allows Killer Wail post-40F:
  const cbActor = {
    alive: true, grounded: true, specialActive: { id: 'killerWail', t: 1.0 },
    intent: { special: false }, weapon: { sub: 'splatBomb' }, weaponRunner: {},
  };
  const cbBrain = { bombCd: 0, seeTimer: 0, lostTimer: 0.5, target: h.enemy };
  assert.equal(botCoverBomb(cbBrain, cbActor, 8, 100, 60, 0.1, () => 0), BOT_COMBAT.coverBombLift);

  // botApplyTurfPaintMechanics runs during Killer Wail post-40F:
  const tpActor = {
    alive: true, team: 0, pos: vec(0, 0, 0), groundTeam: 2,
    specialActive: { id: 'killerWail', t: 1.0 },
    weapon: { id: 'shooter', family: 'shooter', sub: 'splatBomb' },
    weaponRunner: { cooldown: 0, charging: false },
    intent: { fire: false, sub: false, squid: false, special: false },
  };
  const tpBrain = { t: 1, _turfPaintLatch: true, _turfPaintValidated: true, paintPause: 0, aimPitch: -0.1 };
  botApplyTurfPaintMechanics(tpBrain, { match: { mode: 'turf', time: 60 } }, tpActor, 1 / 60, vec(0, 0, 1), true, 0, 0.8);
  assert.equal(tpActor.intent.fire, true, 'turf paint mechanics fire during post-40F Killer Wail');

  // botApplyTurfCombatPaint clears enemy ink underfoot during post-40F Killer Wail:
  tpActor.intent.fire = false;
  botApplyTurfCombatPaint(tpBrain, { match: { mode: 'turf', time: 60 } }, tpActor, 1 / 60, vec(0, 0, 1), true, 0, 0, 10, 12, 0.8);
  assert.equal(tpActor.intent.fire, true, 'combat foot-clearing runs during post-40F Killer Wail');

  // stabilizeBotForm holds form during post-40F Killer Wail:
  const fsActor = { alive: true, specialActive: { id: 'killerWail', t: 1.0 }, intent: { squid: false, fire: false } };
  stabilizeBotForm(fsActor, 1);
  fsActor.intent.squid = true; stabilizeBotForm(fsActor, 1 / 60);
  assert.equal(fsActor.intent.squid, true);
  fsActor.intent.squid = false; stabilizeBotForm(fsActor, 1 / 60);
  assert.equal(fsActor.intent.squid, true, 'form stability holds squid form during post-40F Killer Wail');

  // botWeakWeaponCombat passes specialActive gate during post-40F Killer Wail:
  const wwActor = {
    alive: true, team: 0, pos: vec(0, 0, 0), grounded: true,
    specialActive: { id: 'killerWail', t: 1.0 },
    weapon: { id: 's3-charger-normal', family: 'charger' },
    weaponRunner: { cooldown: 0, charging: true, charge: 0.5 },
    intent: { fire: false, squid: false, sub: false },
  };
  const wwRes = botWeakWeaponCombat({ _chargerState: null }, {}, wwActor, 1 / 60, vec(0, 0, 1), {
    family: 'charger', dist: 16, range: 22, dx: 0, dz: 16,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.notEqual(wwRes, null, 'botWeakWeaponCombat passes specialActive gate during post-40F Killer Wail');

  // Negative control: pre-40F Killer Wail (10/60) is blocked and returns null.
  wwActor.specialActive = { id: 'killerWail', t: 10 / 60 };
  const wwPreRes = botWeakWeaponCombat({ _chargerState: null }, {}, wwActor, 1 / 60, vec(0, 0, 1), {
    family: 'charger', dist: 16, range: 22, dx: 0, dz: 16,
    enemyVisible: true, aimed: true, off: 0.02, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(wwPreRes, null, 'botWeakWeaponCombat returns null during pre-40F Killer Wail');
});

test('Zipcaster: moves/strafes during ready phase combat, roams if origin path blocked, and allows main (not sub)', async () => {
  const { driveRangedSpecial } = await getFx();
  const h = makeHarness('zipcaster', { distance: 10, stateExtra: { phase: 'ready', origin: vec(0, 0, -10), inkFuel: 100 } });
  const cFight = h.makeCtx();
  driveRangedSpecial(cFight);
  assert.ok(Math.abs(cFight.move.x) > 0.2, 'strafes while shooting main weapon in ready phase');
  assert.equal(h.intent.fire, true);

  // When !enemy (sighting expired) and safePath(s.origin) fails (cliff toward -Z), falls back to roaming along +X nav.
  h.world.time += 5;
  h.world.level.groundHeight = (_x, z) => (z < -0.5 ? -5 : 0);
  const cRoam = h.makeCtx({ navMove: [1, 0, 0], target: null, see: false });
  driveRangedSpecial(cRoam);
  assert.ok(cRoam.move.x > 0.3, 'falls back to roaming when origin path is blocked');

  assert.equal(specialAllowsMain({ specialActive: { id: 'zipcaster', phase: 'ready' } }), true);
  assert.equal(specialAllowsMain({ specialActive: { id: 'zipcaster', phase: 'zip' } }), false);
  assert.equal(specialAllowsSub({ specialActive: { id: 'zipcaster', phase: 'ready' } }), false);
});

test('Crab Tank and Inkjet: strafe inside engagement band instead of dead-stopping', async () => {
  const { driveRangedSpecial } = await getFx();
  const crab = makeHarness('crabTank', { distance: 20 });
  const cCrab = crab.makeCtx();
  driveRangedSpecial(cCrab);
  assert.ok(Math.abs(cCrab.move.x) > 0.2, 'Crab Tank strafes in [16, 26]');

  const jet = makeHarness('inkjet', { distance: 20 });
  jet.actor.pos.y = 5;
  const cJet = jet.makeCtx();
  driveRangedSpecial(cJet);
  assert.ok(Math.abs(cJet.move.x) > 0.2, 'Inkjet hover-strafes in [16, 24]');
});

test('Booyah Bomb: throws toward last-seen or nav goal when fully charged and !enemy', async () => {
  const { driveRangedSpecial } = await getFx();
  const h = makeHarness('booyahBomb', { distance: 15, stateExtra: { phase: 'ready', charge: 1, held: { sub: false } } });
  // First observe enemy, then lose enemy.
  driveRangedSpecial(h.makeCtx());
  h.brain.aimYaw = 0; h.brain.aimPitch = 0;
  let held = false, released = false;
  for (let i = 0; i < 10; i++) {
    const c = h.makeCtx({ target: null, see: false });
    driveRangedSpecial(c);
    h.brain.aimYaw = c.wantYaw; h.brain.aimPitch = c.wantPitch;
    if (h.intent.sub) { held = true; h.actor._s3AllSpecialState.held.sub = true; }
    else if (held) { released = true; break; }
  }
  assert.equal(held, true, 'presses R to throw at last-seen/nav target when !enemy');
  assert.equal(released, true, 'releases R to throw instead of holding until 10s timeout');
});

test('Support hold specials: move when blocked and release via bounded 1.5s fallback timeout', async () => {
  const { driveSupportSpecial } = await getFx();
  for (const special of ['storm', 'tacticooler', 'waveBreaker', 'splattercolorScreen', 'tripleInkstrike', 'superChump']) {
    const h = makeHarness(special, { distance: 20, stateExtra: { phase: 'active', t: 1, shots: 0, nextMarkerStart: 0 } });
    // Keep local floor valid for real safePath while forcing distant choosePoint targets to -Infinity.
    h.world.level.groundHeight = (x, z) => (Math.hypot(x, z) < 2.5 ? 0 : -Infinity);
    let moved = false, threw = false, held = false;
    for (let i = 0; i < 130; i++) {
      const c = h.makeCtx({ dt: 1 / 60, navMove: [1, 0, 0], target: null, see: false });
      driveSupportSpecial(c);
      if (c.move.lengthSq() > 0.01) moved = true;
      if (special === 'superChump') {
        if (h.intent.fire) { threw = true; break; }
      } else {
        if (h.intent.sub) held = true;
        else if (held) { threw = true; break; }
      }
    }
    assert.equal(moved, true, `${special}: moves while blocked instead of freezing`);
    assert.equal(threw, true, `${special}: releases via bounded ~1.5s fallback timeout`);
  }
});

test('Kraken Royale: breaks out of charge-hold freeze after >0.65s and chases when remaining<=1.3 or |height|>2', async () => {
  const { driveMeleeSpecial } = await getFx();
  const h = makeHarness('krakenRoyale', {
    distance: 8,
    stateExtra: { phase: 'charge', t: 2, duration: 8, chargeT: 1.0 },
  });
  // First 0.5s after target loss stays in charge (existing contract).
  for (let i = 0; i < 25; i++) {
    driveMeleeSpecial(h.makeCtx({ dt: 1 / 60, target: null, see: false }));
  }
  assert.equal(h.intent.fire, true, 'briefly holds charge right after target loss');

  // After >0.65s, releases safe dash (or roams if blocked) instead of freezing forever.
  let released = false;
  for (let i = 0; i < 25; i++) {
    driveMeleeSpecial(h.makeCtx({ dt: 1 / 60, target: null, see: false }));
    if (!h.intent.fire) { released = true; break; }
  }
  assert.equal(released, true, 'releases charge-hold freeze after timeout');

  // Active swim phase with remaining <= 1.3 and |height| > 2 still moves instead of freezing.
  h.actor._s3AllSpecialState.phase = 'swim';
  h.actor._s3AllSpecialState.t = 7.2; // remaining = 0.8 <= 1.3
  h.enemy.pos.set(0, 3.5, 10); // |height| = 3.5 > 2
  const cLate = h.makeCtx();
  driveMeleeSpecial(cLate);
  assert.ok(cLate.move.lengthSq() > 0.1, 'chases/roams when remaining <= 1.3 and |height| > 2');
});

test('Ultra Stamp: strafes and times out cleanly when stampAimThrow is stuck on !valid/!isAimed', async () => {
  const { driveMeleeSpecial } = await getFx();
  const h = makeHarness('ultraStamp', {
    distance: 10, enemyY: 1.6,
    stateExtra: { phase: 'active', t: 2, duration: 8 },
  });
  // Put bot into stampAimThrow state, then make aim never converge (isAimed = false).
  const c0 = h.makeCtx();
  c0.memory.stampAimThrow = true;
  c0.memory.stampAimHoldT = 0;
  let moved = false, released = false;
  for (let i = 0; i < 90; i++) {
    const c = h.makeCtx({ dt: 1 / 60 });
    c.isAimed = () => false;
    driveMeleeSpecial(c);
    if (c.move.lengthSq() > 0.05) moved = true;
    if (!h.intent.sub && !c.memory.stampAimThrow) { released = true; break; }
  }
  assert.equal(moved, true, 'strafes instead of freezing while stampAimThrow waits on !isAimed');
  assert.equal(released, true, 'times out stampAimThrow cleanly after ~1.2s');
});

test('followNav: does not clobber explicit aimChanged or when steerLook=false, and rejects non-positive scale', () => {
  const h = makeHarness('tentaMissiles', { distance: 18 });
  const ctx = h.makeCtx({ navMove: [1, 0, 0], target: null, see: false });
  captureNav(ctx);
  assert.equal(followNav(ctx, 0), false, 'scale <= 0 returns false');
  assert.equal(followNav(ctx, -0.5), false, 'negative scale returns false');

  // Explicit aim target sets ctx.aimChanged = true; followNav must preserve wantYaw/wantPitch.
  ctx.aimAt(vec(0, 2, 10));
  const savedYaw = ctx.wantYaw, savedPitch = ctx.wantPitch;
  assert.equal(followNav(ctx, 0.8), true, 'still moves along nav when aimChanged is true');
  assert.equal(ctx.wantYaw, savedYaw, 'does not clobber explicit wantYaw');
  assert.equal(ctx.wantPitch, savedPitch, 'does not clobber explicit wantPitch');

  // Even when aimChanged is false, steerLook: false preserves wantYaw/wantPitch.
  const ctx2 = h.makeCtx({ navMove: [1, 0, 0], target: null, see: false });
  ctx2.wantYaw = 0.1; ctx2.wantPitch = -0.35;
  captureNav(ctx2);
  assert.equal(followNav(ctx2, 0.8, { steerLook: false }), true);
  assert.equal(ctx2.wantYaw, 0.1, 'steerLook: false preserves wantYaw');
  assert.equal(ctx2.wantPitch, -0.35, 'steerLook: false preserves wantPitch');
});

test('Killer Wail 5.1: post-40F preserves ranked nonCombat fire and does not clobber firing pitch', async () => {
  const { driveRangedSpecial } = await getFx();
  const h = makeHarness('killerWail', { distance: 20, stateExtra: { t: 40 / 60, beams: 3 } });
  h.brain.mode = 'ranked';
  h.brain.aimYaw = 0; h.brain.aimPitch = -0.35;
  h.intent.fire = true;
  const ctx = h.makeCtx({ navMove: [1, 0, 0], target: null, see: false });
  driveRangedSpecial(ctx);
  assert.equal(h.intent.fire, true, 'post-40F Killer Wail preserves ranked objective fire');
  assert.ok(ctx.move.x > 0.5, 'post-40F Killer Wail navigates in ranked mode');
  assert.equal(ctx.wantPitch, -0.35, 'does not clobber firing pitch with look-ahead steering');
});

test('Super Chump: fallbackThrow waits until grounded and pulse-gates on !native.held.fire', async () => {
  const { driveSupportSpecial } = await getFx();
  const h = makeHarness('superChump', { distance: 20, stateExtra: { phase: 'active', t: 1, held: { fire: false } } });
  h.world.level.groundHeight = (x, z) => (Math.hypot(x, z) < 2.5 ? 0 : -Infinity);
  h.actor.grounded = false;
  // Advance past 1.5s timeout while airborne: must NOT fire and must NOT reset activeHoldElapsed.
  let c;
  for (let i = 0; i < 100; i++) {
    c = h.makeCtx({ dt: 1 / 60, navMove: [1, 0, 0], target: null, see: false });
    h.intent.fire = false;
    driveSupportSpecial(c);
    assert.equal(h.intent.fire, false, 'does not fire Super Chump fallbackThrow while airborne');
  }
  assert.ok(c.memory.activeHoldElapsed >= 1.5, 'preserves activeHoldElapsed while waiting to land');

  // Land with native.held.fire = true -> pulse gate blocks fire on held tick.
  h.actor.grounded = true;
  h.actor._s3AllSpecialState.held.fire = true;
  const cHeld = h.makeCtx({ dt: 1 / 60, navMove: [1, 0, 0], target: null, see: false });
  h.intent.fire = false;
  driveSupportSpecial(cHeld);
  assert.equal(h.intent.fire, false, 'pulse-gates Super Chump fallbackThrow on !native.held.fire');

  // Release native.held.fire -> fires immediately on grounded tick.
  h.actor._s3AllSpecialState.held.fire = false;
  const cFire = h.makeCtx({ dt: 1 / 60, navMove: [1, 0, 0], target: null, see: false });
  h.intent.fire = false;
  driveSupportSpecial(cFire);
  assert.equal(h.intent.fire, true, 'fires Super Chump fallbackThrow once grounded and unheld');
});

test('stabilizeBotForm: cancelCharge is scoped to Zipcaster and clears _s3BotForm when match not playing', () => {
  // Non-Zipcaster charging must NOT bypass BOT_FORM_HOLD when requesting squid.
  const a = {
    alive: true,
    specialActive: null,
    weaponRunner: { charging: true },
    intent: { squid: false, fire: false, sub: false, special: false },
  };
  stabilizeBotForm(a, 1);
  // Flip to human via fire so hold timer resets to 0.
  a.intent.squid = true; stabilizeBotForm(a, 1);
  a.intent.squid = false; a.intent.fire = true; stabilizeBotForm(a, 1 / 60);
  assert.equal(a.intent.squid, false);
  // Immediately request squid while charging (non-Zipcaster): must be held back.
  a.intent.fire = false; a.intent.squid = true; stabilizeBotForm(a, 1 / 60);
  assert.equal(a.intent.squid, false, 'non-Zipcaster charging respects BOT_FORM_HOLD');

  // Zipcaster charging DOES bypass BOT_FORM_HOLD immediately to cancel charge.
  a.specialActive = { id: 'zipcaster', phase: 'ready' };
  a.intent.fire = false; a.intent.squid = true; stabilizeBotForm(a, 1 / 60);
  assert.equal(a.intent.squid, true, 'Zipcaster charging cancels immediately into squid');

  // Match not playing clears actor._s3BotForm.
  stabilizeBotForm(a, 1 / 60, false, { match: { playing: () => false } });
  assert.equal(a._s3BotForm, undefined, 'clears _s3BotForm when match is not playing');
});

test('Killer Wail post-40F beamsDone preserves paint/ranked aim, retreat follows nav, rangedSeen resets & ages via world.time/dt, and safePath accepts cross-slope shoulders', async () => {
  const f = await getFx();

  // 1. Unlocked Killer Wail in both 'paint' and 'ranked' modes does not freeze wantYaw/wantPitch to brain.aimYaw/aimPitch
  for (const mode of ['paint', 'ranked']) {
    const h = makeHarness('killerWail', { distance: 12, stateExtra: { t: 0.9, beams: 3 } });
    h.brain.mode = mode;
    h.brain.aimYaw = 0;
    h.brain.aimPitch = 0;
    const ctx = createBotSpecialContext(h.actor, h.intent, 1 / 60, null, {
      world: h.world,
      brain: h.brain,
      move: h.intent.move,
      wantYaw: 1.2,
      wantPitch: -0.35,
      aimDistance: 12,
    });
    assert.ok(Math.abs(ctx.wantYaw - 1.2) < 1e-6, `unlocked ${mode} Killer Wail preserves options.wantYaw`);
    assert.ok(Math.abs(ctx.wantPitch - (-0.35)) < 1e-6, `unlocked ${mode} Killer Wail preserves options.wantPitch`);
  }

  // 2. Retreat mode during post-40F Killer Wail follows nav (-Z) instead of charging +Z sighting
  {
    const h = makeHarness('killerWail', { distance: 12, stateExtra: { t: 0.9, beams: 3 } });
    h.brain.mode = 'retreat';
    // Prime sighting toward +Z
    let ctx = h.makeCtx({ navMove: [0, 0, -1], target: h.enemy, see: true });
    f.driveRangedSpecial(ctx);
    // Hide enemy -> retreat must follow nav (-Z) instead of charging +Z sighting
    ctx = h.makeCtx({ navMove: [0, 0, -1], target: null, see: false });
    f.driveRangedSpecial(ctx);
    assert.ok(ctx.move.z < -0.5, `retreat follows nav (-Z) instead of charging +Z sighting (move.z=${ctx.move.z})`);
  }

  // 3. rangedSeen resets on resetBotSpecialMemory, expires on world.time jump, and ages via c.dt when world.time is fixed
  {
    const h = makeHarness('inkVac', { distance: 10, stateExtra: { phase: 'inhale', t: 0.2 } });
    h.world.time = 10;
    // Prime sighting toward +Z enemy
    let ctx = h.makeCtx({ navMove: [0, 0, -1], target: h.enemy, see: true });
    f.driveRangedSpecial(ctx);

    // 3a. Super-jump / resetBotSpecialMemory clears rangedSeen immediately (cannot chase +Z sighting)
    f.resetBotSpecialMemory(h.actor);
    h.world.time = 10.05;
    ctx = h.makeCtx({ navMove: [0, 0, -1], target: null, see: false });
    f.driveRangedSpecial(ctx);
    assert.ok(ctx.move.z < 0, `resetBotSpecialMemory clears rangedSeen so bot follows nav (-Z) instead of +Z sighting (move.z=${ctx.move.z})`);

    // 3b. world.time jump across uncharged gap expires rangedSeen
    ctx = h.makeCtx({ navMove: [0, 0, -1], target: h.enemy, see: true });
    f.driveRangedSpecial(ctx);
    h.world.time = 30.0;
    ctx = h.makeCtx({ navMove: [0, 0, -1], target: null, see: false });
    f.driveRangedSpecial(ctx);
    assert.ok(ctx.move.z < 0, `world.time jump expires rangedSeen so bot follows nav (-Z) (move.z=${ctx.move.z})`);

    // 3c. Fixed world.time environment ages rangedSeen via c.dt accumulation
    h.world.time = 40.0;
    ctx = h.makeCtx({ navMove: [0, 0, -1], target: h.enemy, see: true });
    f.driveRangedSpecial(ctx);
    // Advance 3.0s of dt with fixed world.time = 40.0 (past 2.2s sighting window)
    for (let i = 0; i < 60; i++) {
      ctx = h.makeCtx({ dt: 0.05, navMove: [0, 0, -1], target: null, see: false });
      f.driveRangedSpecial(ctx);
    }
    assert.ok(ctx.move.z < 0, `fixed world.time still expires rangedSeen via dt accumulation (move.z=${ctx.move.z})`);
  }

  // 4. safePath accepts gentle 15° cross-slope on short probe
  {
    const h = makeHarness('trizooka', { distance: 15 });
    const slope = Math.tan((15 * Math.PI) / 180);
    h.world.level.groundHeight = (x) => x * slope;
    const ctx = h.makeCtx({ target: null, see: false });
    assert.equal(ctx.safePath(vec(0, 0, 0.1), 1.2), true, 'short probe on 15° cross-slope passes');
  }
});

test('Cycle 1: trizooka swims on own ink when !enemy (respecting grounded/grates), inkVac exhale fires bounded fallback after 1.0s, zipcaster roams and swims safely when out of range, tripleInkstrike falls back to center point and uses 0.65s blocked timeout', async () => {
  const f = await getFx();

  // 1. Trizooka: swims on own grounded ink when !enemy, stays kid off own ink / airborne / climbing
  {
    const h = makeHarness('trizooka', { distance: 15 });
    h.actor.grounded = true;
    h.actor.groundTeam = 1;
    h.actor.climbing = false;
    let ctx = h.makeCtx({ navMove: [0, 0, 1], target: null, see: false });
    f.driveRangedSpecial(ctx);
    assert.equal(h.intent.squid, true, 'trizooka swims on own grounded ink while roaming without enemy');

    h.actor.groundTeam = 0;
    ctx = h.makeCtx({ navMove: [0, 0, 1], target: null, see: false });
    f.driveRangedSpecial(ctx);
    assert.equal(h.intent.squid, false, 'trizooka does not swim on uninked floor');

    h.actor.groundTeam = 1;
    h.actor.grounded = false;
    ctx = h.makeCtx({ navMove: [0, 0, 1], target: null, see: false });
    f.driveRangedSpecial(ctx);
    assert.equal(h.intent.squid, false, 'trizooka does not swim while airborne');
  }

  // 2. Ink Vac exhale: holds for < 1.0s (protecting 0.5s contract), fires bounded fallback across all 3 tiers (recentSighting -> non-combat navGoal -> forward 12WU) and enforces anti-cheat guard on hidden combat navGoal
  {
    const h = makeHarness('inkVac', { distance: 12, stateExtra: { phase: 'exhale', t: 0.6, fireHeld: false } });
    // Tier (a): Prime recent sighting toward +Z
    let ctx = h.makeCtx({ dt: 1 / 60, navMove: [0, 0, 1], target: h.enemy, see: true });
    f.driveRangedSpecial(ctx);
    // Lose target for 0.5s (30 frames) -> must NOT fire
    for (let i = 0; i < 30; i++) {
      ctx = h.makeCtx({ dt: 1 / 60, navMove: [1, 0, 0], target: null, see: false });
      f.driveRangedSpecial(ctx);
      assert.equal(h.intent.fire, false, `inkVac exhale must hold countershot during first 0.5s (frame ${i})`);
    }
    // Continue losing target past 1.0s -> must aim at recentSighting (+Z) and fire
    let fired = false;
    for (let i = 0; i < 60; i++) {
      ctx = h.makeCtx({ dt: 1 / 60, navMove: [1, 0, 0], target: null, see: false });
      f.driveRangedSpecial(ctx);
      h.brain.aimYaw = h.actor.aimYaw = ctx.wantYaw;
      h.brain.aimPitch = h.actor.aimPitch = ctx.wantPitch;
      if (h.intent.fire) { fired = true; break; }
    }
    assert.equal(fired, true, 'inkVac exhale tier (a) fires bounded fallback toward recentSighting after >= 1.0s');

    // Tier (b): Without recentSighting and with non-combat navGoal at +X (brain.target === null), aims toward +X navGoal and fires
    const hNav = makeHarness('inkVac', { distance: 12, stateExtra: { phase: 'exhale', t: 0.6, fireHeld: false } });
    hNav.world.nav.nodes = [vec(15, 0, 0)];
    hNav.brain.goal = 0;
    hNav.actor.aimYaw = 0;
    let navFiredYaw = NaN;
    for (let i = 0; i < 90; i++) {
      const c = hNav.makeCtx({ dt: 1 / 60, navMove: [0, 0, 1], target: null, see: false });
      f.driveRangedSpecial(c);
      hNav.brain.aimYaw = hNav.actor.aimYaw = c.wantYaw;
      hNav.brain.aimPitch = hNav.actor.aimPitch = c.wantPitch;
      if (hNav.intent.fire) { navFiredYaw = c.wantYaw; break; }
    }
    assert.ok(Math.abs(navFiredYaw - Math.PI / 2) < 0.25, `inkVac exhale tier (b) aims at non-combat navGoal (+X) (yaw=${navFiredYaw})`);

    // Tier (c) + anti-cheat guard: When brain.target is set but !visible, must NOT read enemy-derived navGoal (+X) and must fall back to forward 12WU (yaw=0 -> +Z)
    const hFwd = makeHarness('inkVac', { distance: 12, stateExtra: { phase: 'exhale', t: 0.6, fireHeld: false } });
    hFwd.world.nav.nodes = [vec(15, 0, 0)];
    hFwd.brain.goal = 0;
    hFwd.actor.aimYaw = 0;
    hFwd.brain.aimYaw = 0;
    let fwdFiredYaw = NaN;
    for (let i = 0; i < 90; i++) {
      const c = hFwd.makeCtx({ dt: 1 / 60, navMove: [0, 0, 1], target: hFwd.enemy, see: false });
      f.driveRangedSpecial(c);
      hFwd.brain.aimYaw = hFwd.actor.aimYaw = c.wantYaw;
      hFwd.brain.aimPitch = hFwd.actor.aimPitch = c.wantPitch;
      if (hFwd.intent.fire) { fwdFiredYaw = c.wantYaw; break; }
    }
    assert.ok(Math.abs(fwdFiredYaw) < 0.25, `inkVac exhale tier (c) ignores hidden combat navGoal and fires forward 12WU (+Z) (yaw=${fwdFiredYaw})`);
  }

  // 3. Zipcaster: !enemy with finite origin roams in squid form; NaN origin still stops; out-of-range unhookable swims only when grounded own ink & not charging
  {
    const h = makeHarness('zipcaster', { distance: 20, stateExtra: { phase: 'ready', origin: vec(0, 0, -10), inkFuel: 5 } });
    h.actor.grounded = true;
    h.actor.groundTeam = 1;
    let ctx = h.makeCtx({ navMove: [0, 0, 1], target: null, see: false });
    f.driveRangedSpecial(ctx);
    assert.equal(h.intent.squid, true, 'zipcaster !enemy swims');
    assert.ok(ctx.move.z > 0.5, `zipcaster !enemy roams along nav (+Z) instead of returning to origin (-Z) (move.z=${ctx.move.z})`);

    // Non-finite origin must still stop
    h.actor._s3AllSpecialState.origin = vec(NaN, 0, 0);
    ctx = h.makeCtx({ navMove: [0, 0, 1], target: null, see: false });
    f.driveRangedSpecial(ctx);
    assert.equal(ctx.move.lengthSq(), 0, 'zipcaster stops when origin is non-finite');

    // Out-of-range enemy with low inkFuel (cannot hook): swims on own ink when not charging, stays kid when charging
    h.actor._s3AllSpecialState.origin = vec(0, 0, -10);
    h.actor.weapon = { special: 'zipcaster', range: 10, projSpeed: 30 };
    h.actor.weaponRunner = { charging: false, streaming: false };
    ctx = h.makeCtx({ navMove: [0, 0, 1], target: h.enemy, see: true });
    f.driveRangedSpecial(ctx);
    assert.equal(h.intent.squid, true, 'zipcaster swims to close gap when out of range and unable to hook');

    h.actor.weaponRunner.charging = true;
    ctx = h.makeCtx({ navMove: [0, 0, 1], target: h.enemy, see: true });
    f.driveRangedSpecial(ctx);
    assert.equal(h.intent.squid, false, 'zipcaster does not cancel charge when closing gap');
  }

  // 4. Triple Inkstrike: !waitingMarker guard prevents premature center fallback while waiting; after waitingMarker ends, shot > 0 falls back to center point, survives 0.25s replan with synced aimCache, and uses 0.65s blocked timeout when fully blocked
  {
    const h = makeHarness('tripleInkstrike', { distance: 16, stateExtra: { shots: 1, t: 0.5, nextMarkerStart: 0.9, held: { sub: false } } });
    // Block only the +4m X offset flight segment (shot 1 offsets +4m along +X when enemy is at +Z), leave center X=0 clear
    h.world.physics.segment = (a, b, out) => {
      if (a.x > 1.5 || b.x > 1.5) {
        if (out) { out.hit = true; out.point.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); out.normal.set(0, 0, -1); }
        return out || { hit: true };
      }
      return { hit: false };
    };
    // While waitingMarker === true (t < nextMarkerStart), must NOT collapse point to center
    const waitCtx = h.makeCtx({ dt: 1 / 60, navMove: [0, 0, 1], target: h.enemy, see: true });
    f.driveSupportSpecial(waitCtx);
    assert.equal(waitCtx.memory.centerFallbackTried, false, 'waitingMarker suppresses premature center fallback');
    assert.ok(waitCtx.memory.point.x > 2.5, `keeps +4m offset point while waitingMarker (x=${waitCtx.memory.point.x})`);

    // End waitingMarker and hold aim off-target for 20 frames (~0.33s > 0.25s replanAt) so periodic replan is guaranteed to execute
    h.actor._s3AllSpecialState.t = 2.0;
    h.actor.specialActive.t = 2.0;
    let postReplanCtx = null;
    for (let i = 0; i < 20; i++) {
      h.brain.aimYaw = h.actor.aimYaw = Math.PI; // deliberately off-target so throw waits past 0.25s replan
      postReplanCtx = h.makeCtx({ dt: 1 / 60, navMove: [0, 0, 1], target: h.enemy, see: true });
      f.driveSupportSpecial(postReplanCtx);
    }
    assert.ok(postReplanCtx.memory.supportClock > 0.3, 'crossed 0.25s periodic replan');
    assert.ok(Math.abs(postReplanCtx.memory.point.x) < 1.0, `center fallback survives 0.25s periodic replan (x=${postReplanCtx.memory.point.x})`);
    assert.equal(postReplanCtx.memory.aimCache.ok, true, 'aimCache.ok stays true after center fallback');
    assert.equal(postReplanCtx.memory.aimCache.px, postReplanCtx.memory.point.x, 'aimCache.px synced with center fallback point');
    assert.equal(postReplanCtx.memory.aimCache.py, postReplanCtx.memory.point.y, 'aimCache.py synced with center fallback point');
    assert.equal(postReplanCtx.memory.aimCache.pz, postReplanCtx.memory.point.z, 'aimCache.pz synced with center fallback point');

    // Now converge aim and verify clean release
    let released = false;
    for (let i = 0; i < 15; i++) {
      const ctx = h.makeCtx({ dt: 1 / 60, navMove: [0, 0, 1], target: h.enemy, see: true });
      f.driveSupportSpecial(ctx);
      h.brain.aimYaw = h.actor.aimYaw = ctx.wantYaw;
      h.brain.aimPitch = h.actor.aimPitch = ctx.wantPitch;
      if (h.intent.sub === false && ctx.memory.releasedShot === 1) {
        released = true;
        break;
      }
    }
    assert.equal(released, true, 'tripleInkstrike shot 1 throws cleanly from center fallback after crossing 0.25s replan');
  }

  {
    // Fully blocked tripleInkstrike triggers fallback throw around 0.65s (well before 1.5s)
    const h = makeHarness('tripleInkstrike', { distance: 16, stateExtra: { shots: 1, t: 2.0, nextMarkerStart: 0, held: { sub: false } } });
    h.world.physics.segment = (a, b, out) => {
      if (out) { out.hit = true; out.point.set(0, 1, 2); out.normal.set(0, 0, -1); }
      return out || { hit: true };
    };
    let fallbackStartedAt = -1;
    for (let i = 0; i < 60; i++) {
      const ctx = h.makeCtx({ dt: 1 / 60, navMove: [0, 0, 1], target: h.enemy, see: true });
      f.driveSupportSpecial(ctx);
      if (ctx.memory.fallbackStarted) { fallbackStartedAt = (i + 1) / 60; break; }
    }
    assert.ok(fallbackStartedAt > 0.5 && fallbackStartedAt <= 0.85, `fully blocked tripleInkstrike triggers fallback around 0.65s (actual=${fallbackStartedAt.toFixed(3)}s)`);
  }
});


test('safePath checks the flat prefix before a later ramp, including strict segment flags', () => {
  const h = makeHarness('trizooka');
  h.world.level.groundHeight = (_x, z) => z >= 1.5 ? 0.25 : 0;
  const point = vec(0, 0.25, 2.5);
  const ctx = h.makeCtx({ target: null, see: false });
  assert.equal(ctx.safePath(point), true, 'unobstructed mixed-height route');
  const crosses = (a, b) => a.z < 0.6 && b.z >= 0.6;
  h.world.physics.los = (a, b) => !crosses(a, b);
  assert.equal(ctx.safePath(point), false, 'LOS obstruction on flat prefix');
  h.world.physics.los = () => true;
  h.world.physics.segment = (a, b, _out, skip, strict) => {
    assert.equal(skip, false);
    assert.equal(strict, true);
    return { hit: crosses(a, b) };
  };
  assert.equal(ctx.safePath(point), false, 'solid obstruction on flat prefix');
  h.world.level.groundHeight = () => 0;
  assert.equal(ctx.safePath(vec(0, 0, 2.5)), false, 'all-flat route retains strict segment checks');
});

test('Booyah aims and checks obstruction at the same hovering emitter, including alternate arcs', async () => {
  const { driveRangedSpecial } = await getFx();
  for (const obstacle of ['ceiling', 'lip']) {
    const h = makeHarness('booyahBomb', { distance: 15, stateExtra: { phase: 'ready', charge: 1 } });
    h.actor.pos.y = 3.75;
    h.actor.grounded = false;
    const c = h.makeCtx();
    const starts = [];
    h.world.physics.los = (from, to) => {
      if (from.z === 0) starts.push(from.y);
      return obstacle === 'ceiling' ? Math.max(from.y, to.y) < 7.5 : from.y > 5.1;
    };
    c.isAimed = () => true;
    driveRangedSpecial(c);
    assert.ok(starts.length >= (obstacle === 'lip' ? 2 : 1));
    assert.ok(starts.every(y => Math.abs(y - 4.95) < 1e-8), JSON.stringify(starts));
    assert.equal(h.intent.sub, obstacle === 'ceiling');
  }
});

test('Bubbler holds a level aim on cache hits and keeps the actual forward direction at short range', async () => {
  const { driveSupportSpecial } = await getFx();
  for (const distance of [15, 7]) {
    const h = makeHarness('bubbler', { distance, active: false });
    const yaw = distance < 10 ? 1.6 : 0;
    h.brain.aimYaw = h.actor.aimYaw = yaw;
    let checks = 0;
    for (let frame = 0; frame < 12; frame++) {
      const c = h.makeCtx();
      const path = c.safePath;
      c.safePath = (...args) => { checks++; return path(...args); };
      h.intent.special = false;
      driveSupportSpecial(c);
      assert.ok(Math.abs(c.wantYaw - yaw) < 1e-8, 'no snap to north on a close placement');
      assert.ok(Math.abs(c.wantPitch) < 1e-8, 'cache hits must use the same aim height as a fresh plan');
      assert.equal(h.intent.special, true);
    }
    assert.equal(checks, 2, 'both cache hits and plan refresh exercised');
  }
});

test('canonical support driver clears ordinary fire when the active Super Chump plan is blocked', async () => {
  const { driveCanonicalBotSpecial } = await getFx();
  for (const blocked of ['floor', 'wall']) {
    const h = makeHarness('superChump', { distance: 20 });
    if (blocked === 'floor') h.world.level.groundHeight = () => -Infinity;
    else h.world.physics.segment = () => ({ hit: true });
    Object.assign(h.intent, { fire: true, squid: true, sub: true, jump: true });
    const ctx = driveCanonicalBotSpecial(h.actor, h.intent, 1/60, h.enemy,
      { brain: h.brain, world: h.world, move: h.intent.move }, true);
    assert.equal(ctx.handled, true);
    assert.equal(ctx.normalIntent.fire, true);
    if (blocked === 'floor') assert.equal(ctx.memory.point, null);
    else assert.equal(ctx.memory.aimCache.ok, false);
    assert.deepEqual([h.intent.fire, h.intent.squid, h.intent.sub, h.intent.jump], [false, false, false, false]);
  }
});


test('late turf request reaches the appropriate special owner without forcing unsafe or useless activation',async()=>{
  const {driveCanonicalBotSpecial}=await getFx();
  for(const special of ['reefslider','ultraStamp','tripleSplashdown','booyahBomb']) {
    for(const hz of [30,60,120]) for(const scene of ['paint','owned','unsafe','too-late']) {
      const h=makeHarness(special,{active:false});
      h.brain.mode='paint'; h.brain.target=null;h.brain.seeTimer=0;
      h.world.match={mode:'turf',time:scene==='too-late'?.2:20};
      h.world.nav.nodes[0]=vec(0,0,10);
      if(scene==='owned')h.world.paint.regionStats=()=>({n:1,own:1,enemy:0,empty:0});
      if(scene==='unsafe'){h.world.level.groundHeight=()=>-Infinity;h.brain._nearWater=()=>true;}
      let activated=false;
      for(let i=0;i<hz&&!activated;i++){
        h.intent.special=true;h.intent.move.set(0,0,1);
        const c=driveCanonicalBotSpecial(h.actor,h.intent,1/hz,null,{world:h.world,brain:h.brain,move:h.intent.move,wantYaw:h.brain.aimYaw,wantPitch:h.brain.aimPitch,aimDistance:10});
        activated=h.intent.special;
        h.actor.aimYaw=h.brain.aimYaw=c.wantYaw;h.actor.aimPitch=h.brain.aimPitch=c.wantPitch;
      }
      assert.equal(activated,scene==='paint',special+' '+hz+'Hz '+scene);
    }
  }
});


test('paint specials retain the admitted goal across activation and use the future hover emitter',async()=>{
  const {driveRangedSpecial,driveMeleeSpecial}=await getFx();
  for(const special of ['booyahBomb','reefslider']){
    const h=makeHarness(special,{active:false});
    h.brain.mode='paint';h.world.match={mode:'turf',time:20};h.world.nav.nodes[0]=vec(0,0,special==='booyahBomb'?18:16);
    const drive=special==='booyahBomb'?driveRangedSpecial:driveMeleeSpecial;
    const ctx=()=>{const c=h.makeCtx({target:null,see:false});c.isAimed=()=>true;return c;};
    if(special==='booyahBomb'){
      h.world.physics.los=(a,b)=>!(Math.abs(a.y-4.95)<1e-8&&Math.hypot(a.x-b.x,a.z-b.z)>1);
      drive(ctx(),true);assert.equal(h.intent.special,false,'blocked future launch prevents activation');
      h.world.physics.los=()=>true;
    }
    drive(ctx(),true);assert.equal(h.intent.special,true,special+' admission');
    h.actor.specialActive={id:special,t:1,duration:8,phase:special==='booyahBomb'?'ready':'dash'};
    h.actor._s3AllSpecialState={...h.actor.specialActive,charge:1,held:{},dashT:.3,reefSpeedRaw:0,direction:vec(0,0,1)};
    h.world.nav.nodes[0]=vec(18,0,0);h.intent.special=false;h.intent.fire=false;
    if(special==='booyahBomb'){
      h.actor.pos.y=3.75;h.actor.grounded=false;const c=ctx();drive(c);assert.ok(Math.abs(c.wantYaw)<1e-6,'aim retains original paint direction');
      assert.equal(h.intent.sub,true);
    }else{
      drive(ctx());assert.equal(h.intent.fire,false,'do not brake immediately merely because no enemy is visible');
      h.actor.pos.z=14;drive(ctx());assert.equal(h.intent.fire,true,'brake near committed paint target');
    }
  }
});
