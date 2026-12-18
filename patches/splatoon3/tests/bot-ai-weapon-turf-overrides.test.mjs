import test from 'node:test';
import assert from 'node:assert/strict';
import { getWeaponTurfOverride, UNTOUCHED_PARITY_WEAPON_IDS } from '../runtime/bot-ai-weapon-turf-overrides.mjs';

test('Isolation contract: all 22 untouched (> -5% parity) weapons return null override', () => {
  assert.equal(UNTOUCHED_PARITY_WEAPON_IDS.length, 22);
  for (const id of UNTOUCHED_PARITY_WEAPON_IDS) {
    assert.equal(
      getWeaponTurfOverride({ id }),
      null,
      `Untouched parity weapon ${id} must NOT receive any turf override`
    );
  }
});

test('Target weapons (<= -5% parity) return frozen pure-AI override objects with zero weapon stat keys', () => {
  const sampleTargets = [
    's3-shooter-heavy', 's3-shooter-first', 's3-stringer-short', 's3-charger-normalscope',
    's3-charger-longscope', 's3-charger-pencil', 's3-saber-normal',
    's3-slosher-launcher', 's3-roller-heavy', 's3-maneuver-stepper',
    's3-spinner-downpour', 's3-shelter-compact', 's3-blaster-light',
  ];
  const forbiddenStatKeys = new Set([
    'damage', 'range', 'rangeMax', 'fireRate', 'inkCost', 'chargeTime', 'projectileSpeed', 'blastRadius',
  ]);
  for (const id of sampleTargets) {
    const ov = getWeaponTurfOverride({ id });
    assert.ok(ov && Object.isFrozen(ov), `Target weapon ${id} must have a frozen override`);
    for (const k of Object.keys(ov)) {
      assert.equal(forbiddenStatKeys.has(k), false, `Override for ${id} must not contain stat key ${k}`);
    }
  }
});

test('Swarm 2 overrides: kept target chargers have frozen pure-AI values while quick/keeper/reverted weapons stay at baseline', () => {
  assert.equal(getWeaponTurfOverride({ id: 's3-charger-long' }), null);
  assert.equal(getWeaponTurfOverride({ id: 's3-roller-wide' }), null);

  const pencil = getWeaponTurfOverride({ id: 's3-charger-pencil' });
  assert.equal(pencil.longLineInkMin, 0.39);
  assert.equal(pencil.earlyAdvanceOwn, 0.64);

  const bamboo = getWeaponTurfOverride({ id: 's3-charger-light' });
  assert.equal(bamboo.strafeRatio, 0.64);
  assert.equal(bamboo.earlyAdvanceOwn, 0.66);

  // s3-charger-quick and s3-charger-keeper remain untouched
  assert.deepEqual(getWeaponTurfOverride({ id: 's3-charger-quick' }), { longLineInkMin: 0.58, strafeRatio: 0.54 });
  assert.deepEqual(getWeaponTurfOverride({ id: 's3-charger-keeper' }), { longLineInkMin: 0.66, strafeRatio: 0.58 });

  const normalBrella = getWeaponTurfOverride({ id: 's3-shelter-normal' });
  assert.deepEqual(normalBrella, { sweepAmp: 0.62, strafe: 0.46 });
});

test('WS1: Track 10b registers all 7 target blasters including s3-blaster-precision', () => {
  const track10b = [
    's3-blaster-light', 's3-blaster-long', 'blaster', 's3-blaster-short',
    's3-blaster-lightshort', 's3-blaster-lightlong', 's3-blaster-precision',
  ];
  for (const id of track10b) {
    const ov = getWeaponTurfOverride({ id });
    assert.ok(ov && Object.isFrozen(ov), `${id} must have a frozen Track 10b override`);
  }
  assert.deepEqual(getWeaponTurfOverride({ id: 's3-blaster-precision' }), {
    flatAirburstPitch: 0.005,
    tileHalfSpan: 0.52,
    paintStrafe: 0.36,
  });
});
