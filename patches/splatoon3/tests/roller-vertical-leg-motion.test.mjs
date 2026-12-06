import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VERTICAL_ROLLER_LEG_CALIBRATION,
  verticalRollerWeightScale,
  createVerticalRollerLegScratch,
  sampleVerticalRollerLegPose,
  applyVerticalRollerLegPose,
} from '../runtime/roller-vertical-leg-motion.mjs';

const CLASSES = [
  { id: 'carbon', windup: 12 / 60, interval: 33 / 60, shape: 'standard' },
  { id: 'big-swig', windup: 20 / 60, interval: 41 / 60, shape: 'standard' },
  { id: 'splat', windup: 31 / 60, interval: 56 / 60, shape: 'standard' },
  { id: 'flingza', windup: 42 / 60, interval: 63 / 60, shape: 'standard' },
  { id: 'dynamo', windup: 55 / 60, interval: 86 / 60, shape: 'heavy' },
];

test('calibration metadata and weight scaling across all 5 roller classes stay monotonic and bounded', () => {
  assert.equal(VERTICAL_ROLLER_LEG_CALIBRATION.calibrationSource, 'local-inkwave-kid-rig');
  assert.equal(VERTICAL_ROLLER_LEG_CALIBRATION.referenceCurveVerified, false);
  assert.ok(VERTICAL_ROLLER_LEG_CALIBRATION.source.length >= 2);
  let prevAir = 0, prevBrace = 0;
  for (const c of CLASSES) {
    const s = verticalRollerWeightScale(c.windup, c.shape);
    assert.ok(s.air >= prevAir && s.brace >= prevBrace, `${c.id} weight scale must be monotonic`);
    prevAir = s.air; prevBrace = s.brace;
  }
});

test('240Hz dense sampling across all 5 rollers has zero start/end pop, smooth velocity, and strict IK safety bounds', () => {
  const L = VERTICAL_ROLLER_LEG_CALIBRATION.limits;
  const scratch = createVerticalRollerLegScratch();
  for (const c of CLASSES) {
    // Start (elapsed = 0) and end (elapsed >= interval) must be strictly zero weight (no snap)
    sampleVerticalRollerLegPose(0, c.windup, c.interval, c.shape, 1, scratch);
    assert.equal(scratch.weight, 0, `${c.id} start weight must be 0`);
    sampleVerticalRollerLegPose(c.interval, c.windup, c.interval, c.shape, 1, scratch);
    assert.equal(scratch.weight, 0, `${c.id} end weight must be 0`);

    const dt = 1 / 240;
    let prevL = null, prevR = null, prevW = 0;
    for (let t = 0; t <= c.interval + 1e-6; t += dt) {
      const s = sampleVerticalRollerLegPose(t, c.windup, c.interval, c.shape, 1, scratch);
      assert.ok(Number.isFinite(s.weight) && s.weight >= 0 && s.weight <= 1);
      // Hard IK safety limits (no knee flip, no over-extension, no torso clipping)
      assert.ok(s.footL[0] <= L.footLXMax + 1e-9 && s.footL[1] >= 0.085 - 1e-9 && s.footL[1] <= L.footLYMax + 1e-9 && s.footL[2] <= L.footLZMax + 1e-9);
      assert.ok(s.footR[0] >= L.footRXMin - 1e-9 && s.footR[1] >= 0.085 - 1e-9 && s.footR[1] <= L.footRYMax + 1e-9 && s.footR[2] >= L.footRZMin - 1e-9);
      assert.ok(s.rotL[0] >= L.footLPitchMin - 1e-9 && s.rotL[0] <= L.footLPitchMax + 1e-9);
      assert.ok(s.rotR[0] >= L.footRPitchMin - 1e-9 && s.rotR[0] <= L.footRPitchMax + 1e-9, `${c.id} right pitch must stay <= 1.15 rad to prevent knee flip`);
      assert.ok(s.hipsP[1] >= L.hipsYMin - 1e-9 && s.hipsP[1] <= L.hipsYMax + 1e-9);
      assert.ok(s.groundHipsY >= L.hipsYMin - 1e-9 && s.groundHipsY <= L.hipsYMax + 1e-9);

      if (prevL) {
        const dL = Math.hypot(s.footL[0] - prevL[0], s.footL[1] - prevL[1], s.footL[2] - prevL[2]);
        const dR = Math.hypot(s.footR[0] - prevR[0], s.footR[1] - prevR[1], s.footR[2] - prevR[2]);
        const dW = Math.abs(s.weight - prevW);
        assert.ok(dL < 0.035, `${c.id} left foot step jump ${dL} at t=${t.toFixed(3)}`);
        assert.ok(dR < 0.035, `${c.id} right foot step jump ${dR} at t=${t.toFixed(3)}`);
        assert.ok(dW < 0.12, `${c.id} weight jump ${dW} at t=${t.toFixed(3)}`);
      }
      prevL = s.footL.slice();
      prevR = s.footR.slice();
      prevW = s.weight;
    }
  }
});

test('asymmetric leg structure matches observed Splatoon 3 vertical flick phases (left lead high -> first reach, right rear folded)', () => {
  const scratch = createVerticalRollerLegScratch();
  const w = 31 / 60, end = 56 / 60;

  // Apex windup (~26F): left foot higher & forward, right foot rear & deeply plantarflexed (sole rear-facing)
  const apex = sampleVerticalRollerLegPose(26 / 60, w, end, 'standard', 1, scratch);
  assert.ok(apex.weight > 0.95);
  assert.ok(apex.footL[2] > 0.12, 'left lead foot is forward in apex');
  assert.ok(apex.footR[2] < -0.15, 'right trailing foot is folded behind in apex');
  assert.ok(apex.footL[1] > apex.footR[1] + 0.04, 'left lead foot is tucked higher than right foot in apex');
  assert.ok(apex.rotR[0] > 0.95 && apex.rotR[0] <= 1.15, 'right sole faces rearward safely below knee-flip limit');
  assert.ok(apex.kneeR[2] >= 0.40, 'right knee pole reinforced forward during high plantarflexion');

  // Release (31F): left lead foot reaches down ahead of right trailing foot for landing prep
  const rel = sampleVerticalRollerLegPose(w, w, end, 'standard', 1, scratch);
  assert.ok(rel.footL[1] < rel.footR[1] - 0.03, 'left lead foot descends below right foot at release');
  assert.ok(rel.rotL[0] < 0, 'left ankle mildly dorsiflexes for landing contact');
  assert.ok(rel.hipsR[0] > 0.05, 'pelvis pitches forward with downward slam');
});

test('applyVerticalRollerLegPose blends smoothly air->ground, never touches WPL/WPR, counter-pitches spine, and tolerates sparse mocks', () => {
  const C = { FOOTL: 0, FOOTR: 3, FOOTLR: 6, FOOTRR: 9, KNEEL: 12, KNEER: 15, HIPS_P: 18, HIPS: 21, SPINE: 24, WPL: 27, WPR: 28 };
  const s = sampleVerticalRollerLegPose(26 / 60, 31 / 60, 56 / 60, 'standard', 1, createVerticalRollerLegScratch());

  // Airborne mid-height (wAir = 1, gnd = 1.2, vyS = 1.0 -> reach = 0 -> full foot blend)
  const P_air = new Float32Array(30);
  P_air[C.WPL] = 0.0; P_air[C.WPR] = 0.0;
  const wFootAir = applyVerticalRollerLegPose(P_air, C, { wAir: 1, vyS: 1.0, gnd: 1.2 }, s);
  assert.ok(wFootAir > 0.95);
  assert.equal(P_air[C.WPL], 0.0, 'WPL must never be mutated');
  assert.equal(P_air[C.WPR], 0.0, 'WPR must never be mutated');
  assert.ok(P_air[C.FOOTL + 2] > 0.12 && P_air[C.FOOTR + 2] < -0.15);
  assert.ok(Math.abs(P_air[C.SPINE] + P_air[C.HIPS] * 0.7) < 1e-6, 'spine counter-pitches hips');

  // Grounded brace (wAir = 0 -> foot targets untouched so world foot-plant wins, pelvis & knees still brace)
  const P_gnd = new Float32Array(30);
  P_gnd[C.FOOTL + 1] = 0.085; P_gnd[C.FOOTR + 1] = 0.085; P_gnd[C.WPL] = 1.0; P_gnd[C.WPR] = 1.0;
  const wFootGnd = applyVerticalRollerLegPose(P_gnd, C, { wAir: 0, vyS: 0, gnd: 0 }, s);
  assert.equal(wFootGnd, 0);
  assert.equal(P_gnd[C.FOOTL + 1], Math.fround(0.085));
  assert.equal(P_gnd[C.WPL], 1.0);
  assert.ok(P_gnd[C.HIPS_P + 1] < -0.02, 'grounded pelvis still braces');

  // Sparse mock character (undefined wAir/vyS/gnd) must produce strictly finite channels
  const P_mock = new Float32Array(30);
  applyVerticalRollerLegPose(P_mock, C, {}, s);
  for (let i = 0; i < P_mock.length; i++) assert.ok(Number.isFinite(P_mock[i]), `channel ${i} must be finite`);
});
