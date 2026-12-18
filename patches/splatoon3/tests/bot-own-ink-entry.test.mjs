import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBotSpecialFixture, STEP } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';

test('real BotBrain and Actor: regain ink as soon as clear ground returns after the dry edge', async () => {
  const f = await makeBotSpecialFixture();
  const { G, THREE } = f;
  for (let x = -4; x <= 4; x++) for (let z = 1; z <= 27; z++) {
    G.paint.splat(new THREE.Vector3(x, 0, z + .5), 1, 0, { seed: .5 });
  }
  for (let i = 0; i < 20; ++i) G.paint.advanceSimulation(STEP);
  for (const mode of ['refill', 'paint']) {
    for (const id of ['shooter', 's3-saber-lite', 's3-brush-normal', 's3-slosher-diffusion']) {
      G.actors.length = 0;
      G.projectiles.clear();
      const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
      const b = f.brain(a);
      const start = mode === 'refill' ? 5 : 50;
      a.ink = start; a.special = 0; a.lastFire = 10;
      a._probeGround();
      assert.equal(a.groundTeam, 0);
      // The bot just swam off its ink and must surface on the dry strip.
      a.form = 'squid'; a.intent.squid = true;
      stabilizeBotForm(a, STEP, false, G);
      b.mode = mode; b.refillUntil = mode === 'refill' ? .84 : 0;
      assert.ok(b._pathTo(new THREE.Vector3(0, 0, 14), .6));
      let own, dive;
      for (let frame = 1; frame <= 36; ++frame) {
        G.time = frame * STEP;
        b.update(STEP);
        if (a.groundTeam === 1 && a.intent.squid) own ??= frame;
        stabilizeBotForm(a, STEP, !!b._nativeTraversalHandled, G);
        a.update(STEP);
        G.projectiles.update(STEP); G.paint.advanceSimulation(STEP);
        if (a.submerged) dive ??= frame;
        if (dive) assert.ok(a.submerged, 'no flicker on the own lane');
        assert.equal(a.intent.fire, false);
      }
      assert.ok(own >= 6 && own <= 12);
      assert.equal(dive, own, mode + ' ' + id + ': actual dive frame, ink=' + a.ink);
      assert.ok(a.ink > start + 15, 'swim recovery, not just idle kid recovery');
      if (mode === 'paint') assert.ok(a.pos.z > 4.8, 'native swim speed');
    }
  }
});

test('no shortened hold for contested paint, a pending action or an unsupported surface', () => {
  const actor = () => ({
    alive: true, grounded: true, groundTeam: 1, intent: { squid: true },
    _s3BotForm: { squid: false, t: .15 }, bot: { mode: 'refill', refillUntil: .8 },
    weaponRunner: {}, lastFire: 10,
  });
  for (const extra of [
    { groundTeam: 0 }, { groundTeam: -1 }, { grounded: false }, { ground: { grate: true } },
    { lastFire: .05, weapon: { inkRecoverStop: .2 } }, { fireBuffer: .01 },
    { s3: { recoverStopRemaining: .1 } }, { s3: { chargerKeepRecover: .1 } },
    { s3: { chargerInterruptRecover: .1 } }, { weaponRunner: { s3DodgeInkRemaining: .1 } },
    { bot: { mode: 'fight' } }, { bot: { mode: 'paint', _turfPaintNeedPaint: true } },
    { intent: { squid: true, jump: true } }, { intent: { squid: true, fire: true } },
    ...[{ cooldown: .01 }, { charging: true }, { streaming: true }, { s3Stored: true },
      { s3ReleaseHold: true }, { catalogState: { pending: {} } }, { catalogState: { rounds: 1 } },
      { s3InkRecoverRemaining: .1 }, { catalogState: { stored: {} } },
      { catalogState: { swingBuffer: .01 } }, { catalogState: { saberReserve: {} } },
      { catalogState: { canopy: { open: true } } }, { busy: () => true }].map(weaponRunner => ({ weaponRunner })),
  ]) {
    const a = { ...actor(), ...extra };
    stabilizeBotForm(a, STEP);
    assert.equal(a.intent.squid, false, JSON.stringify(extra));
  }
  const a = actor();
  a._s3BotForm.t = 0;
  stabilizeBotForm(a, STEP);
  assert.equal(a.intent.squid, false, 'no one-frame re-dive');
});

test('native spawner flight owns form intent instead of the own-ink entry hold', () => {
  for (const squid of [false, true]) {
    const intent = { squid };
    const squidSpawn = { phase: 'flight' };
    const actor = {
      alive: true, grounded: true, groundTeam: 1, intent, s3: { squidSpawn },
      _s3BotForm: { squid: !squid, t: .15 }, bot: { mode: 'refill', refillUntil: .8 },
      weaponRunner: {}, lastFire: 10,
    };
    stabilizeBotForm(actor, STEP);
    assert.strictEqual(actor.intent, intent);
    assert.equal(intent.squid, squid, 'stabilizer does not rewrite the launch-owned request');
    assert.strictEqual(actor.s3.squidSpawn, squidSpawn);
    assert.deepEqual(squidSpawn, { phase: 'flight' });
    assert.deepEqual(actor._s3BotForm, { squid, t: Infinity }, 'no travel cooldown is taken during native flight');
  }
});

test('H3: returning to owned ink must not pause a resumed burst at the 80 ms boundary', async () => {
  const f = await makeBotSpecialFixture();
  const { G, THREE } = f, dt = 1 / 50;
  G.paint.splat(new THREE.Vector3(0, 0, 0), 2, 0, { seed: .5 });
  for (let i = 0; i < 20; i++) G.paint.advanceSimulation(dt);
  const id = 's3-shooter-triplemiddle';
  const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
  const b = f.brain(a);
  a._probeGround();
  assert.equal(a.groundTeam, 1);
  a.ink = 10; a.special = 0; a.lastFire = 10;
  b.mode = 'refill'; b.refillUntil = .84;
  // First round, an interrupted burst, then four kid ticks. 80 ms is
  // shorter than H3's 5/60 s between rounds even though recovery expired.
  for (let frame = 0; frame <= 34; frame++) {
    G.time = frame * dt;
    a.intent.fire = frame === 0;
    a.intent.squid = frame > 0 && (frame < 25 || frame >= 29);
    stabilizeBotForm(a, dt, false, G);
    a.update(dt);
    if (frame === 28) {
      assert.equal(a.weaponRunner.catalogState.burst, 2);
      assert.equal(a.s3.recoverStopRemaining, 0);
      assert.equal(a.weaponRunner.busy(), false);
    }
    if (frame === 29) assert.equal(f.rounds.length, 2);
  }
  assert.equal(f.rounds.length, 3);
  assert.equal(a.weaponRunner.catalogState.burst, 0);
});
