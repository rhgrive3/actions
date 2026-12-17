import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveTrackBPaintProfile } from '../runtime/bot-ai-ballistic-paint.mjs';
import { botStabilizeTurfAim } from '../runtime/bot-turf-paint.mjs';

const weapon = id => ({ id, catalogRecord: { parameters: { WeaponParam: {}, MoveParam: {} } } });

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
