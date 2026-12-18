import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = process.cwd();
const { fixture } = await import(pathToFileURL(path.join(REPO, 'patches/splatoon3/tests/source-fixture.mjs')).href);
const { adaptBuildSource } = await import(pathToFileURL(path.join(REPO, 'scripts/inkwave-source-composition.mjs')).href);
const { stabilizeBotForm } = await import(pathToFileURL(path.join(REPO, 'patches/splatoon3/runtime/bot-form-stability.mjs')).href);
const { applyShooterTurfPaint, applyDualiesTurfPaint, deriveTrackBPaintProfile } = await import(pathToFileURL(path.join(REPO, 'patches/splatoon3/runtime/bot-ai-ballistic-paint.mjs')).href);
const { botApplyTurfTransit, botApplyRefillPuddle } = await import(pathToFileURL(path.join(REPO, 'patches/splatoon3/runtime/bot-turf-paint.mjs')).href);
const { MAIN_WEAPON_CATALOG } = await import(pathToFileURL(path.join(REPO, 'patches/splatoon3/runtime/main-weapon-catalog-data.mjs')).href);

const HZ = [30, 60, 120];

test('low-ink full-auto shooters and dualies hold kid form across cooldown without squid oscillation at 30/60/120 Hz', () => {
  const fullAutoIds = ['s3-shooter-long', 's3-shooter-gravity', 's3-shooter-precision', 's3-maneuver-dual', 's3-maneuver-gallon', 's3-maneuver-long'];
  for (const hz of HZ) {
    const dt = 1 / hz;
    for (const id of fullAutoIds) {
      const rec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === id);
      assert.ok(rec, id);
      const weapon = { id, sourceMainActor: rec.sourceActor, catalogRecord: rec, range: rec.matchmakingRange };
      const profile = deriveTrackBPaintProfile(weapon, rec.family);
      assert.equal(profile.continuousHold, false, `${id} is non-continuousHold baseline`);
      assert.equal(profile.isBottleHold, false);
      assert.equal(profile.isBurstShooter, false);

      // Simulate sustained firing past BOT_FORM_HOLD (0.3s) in the low-ink band (minPaintInk < inkFrac <= 0.18)
      const actor = {
        alive: true, grounded: true, groundTeam: 1, form: 'kid', lastFire: 0.02,
        weapon,
        weaponRunner: { cooldown: 0 },
        intent: { fire: false, squid: false, sub: false, special: false, jump: false },
        _s3BotForm: { squid: false, t: 0.5 }, // already past BOT_FORM_HOLD=0.3s
      };
      const brain = {
        mode: 'paint', _turfPaintValidated: true, _turfHoldKid: false, _coolerPickupPending: false,
        _pathRemaining: () => 12.0,
      };
      actor.bot = brain;

      let squidTransitions = 0;
      const cdDur = (rec.parameters?.WeaponParam?.RepeatFrame || 8) / 60;
      for (let tick = 0; tick < Math.round(hz * 0.6); tick++) {
        actor.intent.fire = false;
        actor.intent.squid = false;
        const ctx = { profile, wantPaintNow: true, forcePaintLatch: true, holdKid: false };
        if (rec.family === 'shooter') applyShooterTurfPaint(brain, {}, actor, dt, {}, true, 0, 0.15, ctx);
        else applyDualiesTurfPaint(brain, {}, actor, dt, {}, true, 0, 0.15, ctx);
        brain._turfHoldKid = Boolean(ctx.holdKid && !actor.intent.squid);
        botApplyTurfTransit(brain, actor, rec.family);
        stabilizeBotForm(actor, dt, false, null);
        if (actor.intent.squid) squidTransitions++;
        if (actor.intent.fire) {
          actor.weaponRunner.cooldown = cdDur;
          actor.lastFire = 0;
        } else {
          actor.weaponRunner.cooldown = Math.max(0, actor.weaponRunner.cooldown - dt);
          actor.lastFire += dt;
        }
      }
      assert.equal(squidTransitions, 0, `${id} @ ${hz} Hz must not oscillate into squid during low-ink cooldown`);
    }
  }
});

test('burst shooters (L-3/H-3) and Bottle Geyser remain separated from full-auto holdKid behavior', () => {
  for (const hz of HZ) {
    const dt = 1 / hz;
    // L-3 / H-3: between bursts (burst=0, pending=false, cooldown>0), must still allow squid transit
    for (const id of ['s3-shooter-triplequick', 's3-shooter-triplemiddle']) {
      const rec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === id);
      const weapon = { id, sourceMainActor: rec.sourceActor, catalogRecord: rec, range: rec.matchmakingRange };
      const profile = deriveTrackBPaintProfile(weapon, 'shooter');
      const actor = {
        alive: true, grounded: true, groundTeam: 1, form: 'kid',
        weapon,
        weaponRunner: { cooldown: 0.25, catalogState: { burst: 0, pending: false } },
        _prevIntent: { fire: false },
        intent: { fire: false, squid: false, sub: false, special: false, jump: false },
      };
      const brain = { mode: 'paint', _turfPaintValidated: true, _turfHoldKid: false, _coolerPickupPending: false, _pathRemaining: () => 12.0 };
      const ctx = { profile, wantPaintNow: true, forcePaintLatch: true, holdKid: false };
      applyShooterTurfPaint(brain, {}, actor, dt, {}, true, 0, 0.15, ctx);
      assert.equal(ctx.holdKid, false, `${id} @ ${hz} Hz must not holdKid between bursts`);
      assert.equal(actor.intent.fire, false);
      brain._turfHoldKid = Boolean(ctx.holdKid && !actor.intent.squid);
      botApplyTurfTransit(brain, actor, 'shooter');
      assert.equal(actor.intent.squid, true, `${id} @ ${hz} Hz still swims between bursts`);
    }

    // Bottle Geyser: continuous hold-auto down to minPaintInk (0.12) remains intact
    const bottleRec = MAIN_WEAPON_CATALOG.records.find((r) => r.id === 's3-shooter-flash');
    const bottleW = { id: 's3-shooter-flash', sourceMainActor: bottleRec.sourceActor, catalogRecord: bottleRec, range: 11.18 };
    const bottleProf = deriveTrackBPaintProfile(bottleW, 'shooter');
    const bActor = {
      weapon: bottleW, weaponRunner: { cooldown: 0.10 },
      intent: { fire: false, squid: true },
    };
    const bBrain = { _turfPaintLatch: true, paintPause: 0 };
    applyShooterTurfPaint(bBrain, {}, bActor, dt, {}, true, 0, 0.15, { profile: bottleProf, pitchReady: true, wantPaintNow: true });
    assert.equal(bActor.intent.fire, true, `Bottle @ ${hz} Hz keeps continuous hold-auto`);
    assert.equal(bActor.intent.squid, false);
  }
});

test('botApplyRefillPuddle never fires or spends puddle attempts while standing on a grate at 30/60/120 Hz', () => {
  for (const hz of HZ) {
    const dt = 1 / hz;
    const weapon = { id: 's3-brush-mini', kind: 'roller', brush: true, flickInk: 2.0 };
    const actor = {
      alive: true, grounded: true, groundTeam: 0, ground: { grate: true },
      weapon, weaponRunner: { cooldown: 0 }, _prevIntent: { fire: false },
      intent: { fire: false, squid: false, sub: false, special: false },
    };
    const brain = {
      mode: 'refill', t: 10.0, aimPitch: -0.9, _puddleLastShotT: -9, _puddleAttempts: 0,
      _refillElapsed: 0, _pathRemaining: () => 0.4,
    };
    for (let i = 0; i < Math.round(hz * 0.5); i++) {
      brain.t += dt;
      const pitch = botApplyRefillPuddle(brain, {}, actor, dt, 'brush', 0.11, -0.1);
      assert.equal(actor.intent.fire, false, `must not fire puddle shot on grate @ ${hz} Hz`);
      assert.equal(actor.intent.squid, false, `must not submerge on grate @ ${hz} Hz`);
      assert.equal(pitch, -0.1, `must not lock pitch downward on grate @ ${hz} Hz`);
    }
    assert.equal(brain._puddleAttempts, 0, `must not consume _puddleAttempts on grate @ ${hz} Hz`);
  }
});
