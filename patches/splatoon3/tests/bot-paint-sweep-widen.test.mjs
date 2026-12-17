import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveTrackBPaintProfile } from '../runtime/bot-ai-ballistic-paint.mjs';
import { botStabilizeTurfAim } from '../runtime/bot-turf-paint.mjs';
import { MAIN_WEAPON_CATALOG } from '../runtime/main-weapon-catalog-data.mjs';

const weapon = id => ({ id, catalogRecord: { parameters: { WeaponParam: {}, MoveParam: {} } } });
const catalogWeapon = id => {
  const catalogRecord = MAIN_WEAPON_CATALOG.records.find(r => r.id === id);
  assert.ok(catalogRecord, `catalog record for ${id} should exist`);
  return { id, catalogRecord };
};

test('Splattershot Jr. and Aerospray MG widen their paint swing; other shooters do not', () => {
  assert.equal(deriveTrackBPaintProfile(weapon('s3-shooter-first'), 'shooter').sweepWiden, 1.3);
  assert.equal(deriveTrackBPaintProfile(weapon('s3-shooter-blaze'), 'shooter').sweepWiden, 1.3);
  assert.equal(deriveTrackBPaintProfile(weapon('s3-shooter-short'), 'shooter').sweepWiden, 1);
  assert.equal(deriveTrackBPaintProfile(weapon('shooter'), 'shooter').sweepWiden, 1);
});

function sweepSpan(id, brainExtra = {}) {
  const actor = { weapon: weapon(id), pos: { x: 0, y: 0, z: 0 }, weaponRunner: { cooldown: 0 } };
  const cache = { multiActive: true, nearOwn: 1, flankBias: 0, shapeActiveCount: 5, sectorNeed: new Float32Array([0.5, 0.5, 0.5, 0.5, 0.5]) };
  const brain = { mode: 'paint', t: 0, _turfMultiCache: cache, ...brainExtra };
  let lo = Infinity, hi = -Infinity, turns = 0, prevDir = 1;
  for (let i = 0; i < 600; i++) {
    const out = botStabilizeTurfAim(brain, null, actor, 'shooter', 0, 0, -0.1);
    lo = Math.min(lo, out.yaw); hi = Math.max(hi, out.yaw);
    if (brain._shapeSweepDir !== prevDir) { turns++; prevDir = brain._shapeSweepDir; }
  }
  return { span: hi - lo, turns };
}

test('wider paint swing keeps the swing period', () => {
  const base = sweepSpan('s3-shooter-short');
  const wide = sweepSpan('s3-shooter-first');
  const baseAmp = deriveTrackBPaintProfile(weapon('s3-shooter-short'), 'shooter').sweepAmp;
  const wideAmp = deriveTrackBPaintProfile(weapon('s3-shooter-first'), 'shooter').sweepAmp;
  assert.ok(Math.abs(base.span - 2 * baseAmp) < 0.02);
  assert.ok(Math.abs(wide.span - 2 * wideAmp * 1.3) < 0.02);
  // The swing period stays sweepAmp*2 / sweepRate (half swing) whatever the widening:
  // count direction changes over 600 frames against the unwidened half-period.
  const p = deriveTrackBPaintProfile(weapon('s3-shooter-first'), 'shooter');
  const halfSwingFrames = (2 * p.sweepAmp * 60) / (p.sweepRate * (1.35 - 0.65 * 0.5));
  assert.ok(Math.abs(wide.turns - 600 / halfSwingFrames) <= 1.5, `turns ${wide.turns} vs ${600 / halfSwingFrames}`);
});

test('no widening while an enemy is targeted or recently seen', () => {
  const wideAmp = deriveTrackBPaintProfile(weapon('s3-shooter-first'), 'shooter').sweepAmp;
  assert.ok(Math.abs(sweepSpan('s3-shooter-first', { _s3Alert: 5 }).span - 2 * wideAmp) < 0.02);
  assert.ok(Math.abs(sweepSpan('s3-shooter-first', { target: {} }).span - 2 * wideAmp) < 0.02);
});

function runNarrowFlankSweep(id, brainExtra = {}) {
  const actor = { weapon: catalogWeapon(id), pos: { x: 0, y: 0, z: 0 }, weaponRunner: { cooldown: 0 } };
  // One-sided 40% unpainted flank at +0.54 rad: botEvaluateTurfPaint clamps the single active sector to [0.40, 0.54].
  const cache = {
    multiActive: true,
    nearOwn: 1,
    flankBias: 0.40 * 0.42,
    shapeActiveCount: 1,
    shapeCenterOff: 0.54,
    shapeLeftOff: 0.40,
    shapeRightOff: 0.54,
    sectorNeed: new Float32Array([0, 0, 0, 0.18, 0.40]),
  };
  const brain = { mode: 'paint', t: 0, _turfMultiCache: cache, ...brainExtra };
  let lo = Infinity, hi = -Infinity, prevDir = 1;
  const turnFrames = [];
  for (let i = 0; i < 360; i++) {
    const out = botStabilizeTurfAim(brain, null, actor, 'shooter', 0, 0, -0.1);
    if (i >= 60) {
      lo = Math.min(lo, out.yaw);
      hi = Math.max(hi, out.yaw);
      if (brain._shapeSweepDir !== prevDir) {
        turnFrames.push(i);
      }
    }
    prevDir = brain._shapeSweepDir;
  }
  return { lo, hi, mid: (lo + hi) * 0.5, span: hi - lo, turnFrames };
}

test('off-center narrow sector widens around sector midpoint and keeps detected flank inside aim range', () => {
  for (const id of ['s3-shooter-first', 's3-shooter-blaze']) {
    const base = runNarrowFlankSweep(id, { _s3Alert: 5 });
    const wide = runNarrowFlankSweep(id);
    assert.ok(Math.abs(wide.mid - base.mid) < 1e-6, `${id}: midpoint shifted from ${base.mid} to ${wide.mid}`);
    assert.ok(wide.lo < base.lo && wide.hi > base.hi, `${id}: widened [${wide.lo}, ${wide.hi}] must enclose base [${base.lo}, ${base.hi}]`);
    assert.ok(Math.abs(wide.span - base.span * 1.3) < 1e-6, `${id}: span ${wide.span} vs expected ${base.span * 1.3}`);
    if (id === 's3-shooter-first') {
      assert.ok(wide.lo <= 0.54 && 0.54 <= wide.hi, `${id}: detected flank 0.54 outside [${wide.lo}, ${wide.hi}]`);
      assert.ok(Math.abs(wide.span - 0.16 * 1.3) < 1e-6, `${id}: min-width floor not scaled (${wide.span})`);
    }
  }
});

test('narrow single-sector sweep preserves exact turn cadence under widening', () => {
  for (const id of ['s3-shooter-first', 's3-shooter-blaze']) {
    const base = runNarrowFlankSweep(id, { _s3Alert: 5 });
    const wide = runNarrowFlankSweep(id);
    assert.ok(base.turnFrames.length >= 20, `${id}: expected repeated turns, got ${base.turnFrames.length}`);
    assert.deepEqual(wide.turnFrames, base.turnFrames, `${id}: turn cadence diverged under widening`);
  }
});
