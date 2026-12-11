import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStringerCombat,
  computeStringerCombatCharge,
} from '../runtime/bot-ai-stringer.mjs';

// DUEL-20261211-FLUIDV-CLUSTER regression tests.
// Failing input (base 8f1c018 behaviour): Wellstring V combat charge at 11m is the
// 1st-ring floor 0.525 (42F). Expected after fix: the zero-spacing cluster charge
// 33/80 = 0.4125 (33F), derived below from the pinned catalog ballistics.
// Derivation (WeaponStringerExplosion, 11.3.0 catalog fixture):
//   ChargeFrameMin/Mid/Full = 12/40/80F; ArrowAngleMax/Mid/Min = 12/-4/-12 deg.
//   The catalog runtime (main-weapon-catalog.mjs stringerArrowDegrees + emitArrow,
//   probe-verified in logic-only runs) interpolates per-arrow spacing from
//   ArrowAngleMax at Min frames to ArrowAngleMid at Mid frames, with arrow offsets
//   (i-2)*spacing and a 0.2m spawn step. Spacing crosses zero at
//   12 + (12/(12-(-4)))*(40-12) = 33F -> all five arrows fly parallel.
//   At 42F (0.525) spacing is -4.4deg, i.e. lateral steps of ~0.97m at 10m, so only
//   about two arrows can intersect a kid-sized target (baseline events: ~51 dmg per
//   hit volley at 9-12m). Reason: win the first-volley TTK race (median LOS->first
//   hit taken 0.50s, first-hit->death 0.567s under N-ZAP85/no-sub-special) with a
//   shorter draw (33F vs 42F) and a parallel 5-arrow cluster, without touching any
//   weapon statistic. Siblings and the >=13.5m bands are controls.

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function makeWellstringWeapon(withShotParam = false) {
  const param = {
    ChargeParam: { ChargeFrameMinCharge: 12, ChargeFrameMidCharge: 40, ChargeFrameFullCharge: 80 },
  };
  if (withShotParam) param.ShotParam = { ArrowAngleMax: 12.0, ArrowAngleMid: -4, ArrowAngleMin: -12.0 };
  return {
    id: 's3-stringer-explosion',
    sourceMainActor: 'WeaponStringerExplosion',
    catalogRecord: {
      family: 'stringer',
      parameters: { spl__WeaponStringerParam: param },
    },
    range: 23,
    chargeTime: 80 / 60,
    firstChargeTime: 40 / 60,
  };
}

function makeTriStringerWeapon() {
  return {
    id: 's3-stringer-normal',
    sourceMainActor: 'WeaponStringerNormal',
    catalogRecord: {
      family: 'stringer',
      parameters: {
        spl__WeaponStringerParam: {
          ChargeParam: { ChargeFrameMinCharge: 9, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 72 },
        },
      },
    },
    range: 25,
    chargeTime: 72 / 60,
    firstChargeTime: 30 / 60,
  };
}

function makeLactWeapon() {
  return {
    id: 's3-stringer-short',
    sourceMainActor: 'WeaponStringerShort',
    catalogRecord: {
      family: 'stringer',
      parameters: {
        spl__WeaponStringerParam: {
          ChargeParam: { ChargeFrameMinCharge: 6, ChargeFrameMidCharge: 12, ChargeFrameFullCharge: 34 },
        },
      },
    },
    range: 15,
    chargeTime: 34 / 60,
    firstChargeTime: 12 / 60,
  };
}

test('DUEL-20261211-FLUIDV-CLUSTER: close-mid Wellstring targets zero-spacing charge, with catalog angles and with catalog fallback', () => {
  for (const withShotParam of [false, true]) {
    const w = makeWellstringWeapon(withShotParam);
    // 11m and 4m sit in the <13.5m band where baseline used the 0.525 floor.
    // Cluster band 0.39-0.445 == 31.2F-35.6F: spacing within about +-1.3deg of zero
    // (slope 16deg/28F), so arrows stay parallel-clustered at engagement distances.
    for (const dist of [4.0, 9.0, 11.0, 13.0]) {
      const c = computeStringerCombatCharge(w, dist, 23, 'explosion', 0, 0, 0);
      assert.ok(c >= 0.39 && c <= 0.445,
        `dist ${dist}m (shotParam=${withShotParam}): expected cluster charge ~0.4125, got ${c}`);
    }
    // Rushed by a closing enemy: must not speed-release below the cluster window
    // (releasing earlier widens the fan again, away from zero spacing).
    const rushed = computeStringerCombatCharge(w, 11.0, 23, 'explosion', 4.0, 0, 0);
    assert.ok(rushed >= 0.3875 && rushed <= 0.445,
      `rushed at 11m: expected charge held in cluster window >=0.3875 (31F), got ${rushed}`);
  }
});

test('DUEL-20261211-FLUIDV-CLUSTER controls: ramp/long bands and siblings unchanged', () => {
  const w = makeWellstringWeapon(true);
  // 13.5-15.8m ramp and >=17m full barrage keep baseline contract (paired controls).
  const ramp = computeStringerCombatCharge(w, 14.8, 23, 'explosion', 0, 0, 0);
  assert.ok(ramp >= 0.54 && ramp <= 0.61, `14.8m ramp unchanged, got ${ramp}`);
  const far = computeStringerCombatCharge(w, 19.0, 23, 'explosion', 0, 0, 0);
  assert.ok(far >= 0.94, `19m full barrage unchanged, got ${far}`);

  // Siblings byte-identical behaviour: Tri-Stringer floor 30/72+0.025, LACT close band.
  const tri = makeTriStringerWeapon();
  const triClose = computeStringerCombatCharge(tri, 8.0, 25, 'normal', 0, 0, 0);
  assert.ok(Math.abs(triClose - (30 / 72 + 0.025)) < 1e-9, `Tri close floor unchanged, got ${triClose}`);
  const lact = makeLactWeapon();
  const lactClose = computeStringerCombatCharge(lact, 5.0, 15, 'short', 0, 0, 0);
  assert.ok(lactClose <= 0.45, `LACT close band unchanged, got ${lactClose}`);
});

test('DUEL-20261211-FLUIDV-CLUSTER: combat releases at cluster charge when aimed, holds below it', () => {
  const w = makeWellstringWeapon(true);
  const mkActor = (charge) => ({
    id: 91, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge, cooldown: 0 },
  });
  const ctx = {
    family: 'stringer', dist: 11.0, range: 23, dx: 0, dz: 11.0,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  };
  // 0.43 >= cluster target (~0.4125 + per-shot noise): must release now.
  // On base the 0.525 floor makes this hold fire instead (the regression).
  const ready = mkActor(0.43);
  applyStringerCombat({ react: 0, seeTimer: 1.2, target: { form: 'human' } }, {}, ready, 1 / 60, makeMove(), ctx);
  assert.equal(ready.intent.fire, false, 'releases cluster volley at 0.43 charge when aimed');

  // 0.35 < cluster target: must keep holding the draw.
  const early = mkActor(0.35);
  applyStringerCombat({ react: 0, seeTimer: 1.2, target: { form: 'human' } }, {}, early, 1 / 60, makeMove(), ctx);
  assert.equal(early.intent.fire, true, 'holds draw below cluster charge');
});

// DUEL-20261211-FLUIDV-REACT: a held draw must not be released inside the Bot's reaction window.
// Final-review repro (20e537dfe): charge 0.43, aimed, brain.react 0.30 -> intent.fire false (released
// before the modelled reaction delay elapsed). Charge start was already gated at react <= 0.12; the
// release now uses the same gate. Measured with the gate (N-ZAP85, no subs/specials, both sides):
// vs 8f1c018 +0.31 [0.169, 0.47] (13101..13808), +0.15 (101..808); vs the ungated cluster build +0.044.
test('DUEL-20261211-FLUIDV-REACT: no release of a held draw during the reaction window', () => {
  const w = makeWellstringWeapon(true);
  const mkActor = (charge) => ({
    id: 92, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: true, squid: false, jump: false },
    weaponRunner: { charging: true, charge, cooldown: 0 },
  });
  const ctx = {
    family: 'stringer', dist: 11.0, range: 23, dx: 0, dz: 11.0,
    enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  };
  const reacting = mkActor(0.43);
  applyStringerCombat({ react: 0.30, seeTimer: 1.2, target: { form: 'human' } }, {}, reacting, 1 / 60, makeMove(), ctx);
  assert.equal(reacting.intent.fire, true, 'keeps holding the draw while react > 0.12');
  // Control: once the reaction delay has elapsed the same draw is released.
  const ready = mkActor(0.43);
  applyStringerCombat({ react: 0.10, seeTimer: 1.2, target: { form: 'human' } }, {}, ready, 1 / 60, makeMove(), ctx);
  assert.equal(ready.intent.fire, false, 'releases at the same react threshold that gates the charge start');
});

test('DUEL-20261211-FLUIDV-CLUSTER: hidden-target ghost handling never reads live enemy state (Proxy)', () => {
  const w = makeWellstringWeapon(true);
  // Proxy target: any read of live pos/vel/form-like hidden state throws.
  // seeTimer <= 1 means the target is the remembered ghost at lastSeenPos;
  // combat must use only ctx (ghost geometry), brain timers and own state.
  const hidden = new Proxy({ form: 'human' }, {
    get(target, prop) {
      if (prop === 'vel' || prop === 'pos') {
        throw new Error(`hidden target ${String(prop)} read (ghost tick)`);
      }
      return target[prop];
    },
  });
  const actor = {
    id: 92, weapon: w, grounded: true, groundTeam: 1,
    intent: { fire: false, squid: false, jump: false },
    weaponRunner: { charging: true, charge: 0.43, cooldown: 0 },
  };
  // Cover-lob window (lostTimer 0.3 < 1.15): cover charge for explosion stays at the
  // explosive floor (0.525), so a 0.43 draw must keep holding toward the ghost lane
  // rather than releasing a non-explosive cluster into cover.
  applyStringerCombat(
    { react: 0, seeTimer: 0.5, lostTimer: 0.3, target: hidden },
    {}, actor, 1 / 60, makeMove(),
    {
      family: 'stringer', dist: 12.0, range: 23, dx: 0, dz: 12.0,
      enemyVisible: false, aimed: false, off: 0.05, inkFrac: 0.8,
      idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
    },
  );
  assert.equal(actor.intent.fire, true, 'ghost cover-lob still holds to explosive floor, no hidden reads');
});
