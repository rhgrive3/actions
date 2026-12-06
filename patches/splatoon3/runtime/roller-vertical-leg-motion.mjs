// Splatoon 3 Roller vertical flick asymmetric leg & pelvis presentation.
// Presentation only — never mutates gameplay physics, clocks, or native foot-plant weights (WPL/WPR).
//
// Calibrated from 60fps Splatoon 3 testing-range vertical flick footage
// (Splat Roller: s8qQYdENoak 2:12-2:19; Dynamo Roller: 8za-WF32czg 1:30-1:37)
// on INKWAVE's local kid-space rig (+X left, +Y up, +Z forward, meters / radians, YXZ Euler).

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
const ease = t => { const x = clamp(t); return x * x * (3 - 2 * x); };
const smooth = (a, b, x) => ease((x - a) / (b - a));

export const VERTICAL_ROLLER_LEG_CALIBRATION = Object.freeze({
  source: Object.freeze([
    'https://www.youtube.com/watch?v=s8qQYdENoak (2:12-2:19 Splat Roller vertical flick)',
    'https://www.youtube.com/watch?v=8za-WF32czg (1:30-1:37 Dynamo Roller vertical flick)',
  ]),
  calibrationSource: 'local-inkwave-kid-rig',
  referenceCurveVerified: false,
  ankleHeight: 0.085,
  neutralFootL: Object.freeze([0.104, 0.085, 0.014]),
  neutralFootR: Object.freeze([-0.100, 0.085, -0.010]),
  neutralRotL: Object.freeze([0.0, 0.19, 0.0]),
  neutralRotR: Object.freeze([0.0, -0.20, 0.0]),
  // Hard safety clamps guaranteeing leg IK stays below 95.5% legReach,
  // zero knee-pole singularity flip (right pitch <= 1.15 rad), and natural pelvis height.
  limits: Object.freeze({
    footLXMax: 0.155,
    footRXMin: -0.155,
    footLYMax: 0.380,
    footRYMax: 0.355,
    footLZMax: 0.235,
    footRZMin: -0.240,
    footLPitchMin: -0.14,
    footLPitchMax: 0.55,
    footRPitchMin: -0.10,
    footRPitchMax: 1.15,
    hipsYMin: -0.125,
    hipsYMax: -0.010,
    hipsPitchMin: -0.14,
    hipsPitchMax: 0.18,
    hipsYawMin: -0.26,
    hipsYawMax: 0.06,
  }),
});

// Baseline Splat Roller (31F = 0.517s windup) phase targets in kid space:
//   0: start/neutral, 1: coil, 2: apex hold, 3: whip/release, 4: settle/brace
const KEYS = Object.freeze([
  // 0: neutral
  Object.freeze({
    hipsP: Object.freeze([0.000, -0.015, 0.000]),
    hipsR: Object.freeze([0.00, 0.00, 0.00]),
    footL: Object.freeze([0.104, 0.085, 0.014]),
    rotL: Object.freeze([0.00, 0.19, 0.00]),
    kneeL: Object.freeze([0.02, 0.00, 0.02]),
    footR: Object.freeze([-0.100, 0.085, -0.010]),
    rotR: Object.freeze([0.00, -0.20, 0.00]),
    kneeR: Object.freeze([-0.02, 0.00, 0.02]),
    groundHipsY: -0.015,
    groundHipsP: 0.00,
    groundHipsYRot: 0.00,
    groundKneeZ: 0.02,
  }),
  // 1: coil (asymmetric takeoff/rise — left knee rises forward-high, right folds behind)
  Object.freeze({
    hipsP: Object.freeze([0.010, -0.020, -0.022]),
    hipsR: Object.freeze([-0.07, -0.16, 0.04]),
    footL: Object.freeze([0.115, 0.340, 0.145]),
    rotL: Object.freeze([0.36, 0.18, -0.02]),
    kneeL: Object.freeze([0.05, 0.04, 0.18]),
    footR: Object.freeze([-0.110, 0.275, -0.175]),
    rotR: Object.freeze([1.02, -0.16, 0.02]),
    kneeR: Object.freeze([-0.01, 0.00, 0.40]),
    groundHipsY: -0.030,
    groundHipsP: -0.04,
    groundHipsYRot: -0.10,
    groundKneeZ: 0.06,
  }),
  // 2: apex hold (peak overhead windup — left thigh near horizontal, right deeply folded, sole rear-facing)
  Object.freeze({
    hipsP: Object.freeze([0.012, -0.015, -0.028]),
    hipsR: Object.freeze([-0.10, -0.20, 0.05]),
    footL: Object.freeze([0.120, 0.365, 0.170]),
    rotL: Object.freeze([0.32, 0.20, -0.03]),
    kneeL: Object.freeze([0.06, 0.05, 0.22]),
    footR: Object.freeze([-0.115, 0.305, -0.205]),
    rotR: Object.freeze([1.12, -0.18, 0.03]),
    kneeR: Object.freeze([-0.01, 0.00, 0.48]),
    groundHipsY: -0.035,
    groundHipsP: -0.05,
    groundHipsYRot: -0.12,
    groundKneeZ: 0.08,
  }),
  // 3: whip / release (forward snap — left lead foot reaches down first, right trails behind)
  Object.freeze({
    hipsP: Object.freeze([0.005, -0.045, 0.018]),
    hipsR: Object.freeze([0.10, -0.06, -0.02]),
    footL: Object.freeze([0.125, 0.195, 0.205]),
    rotL: Object.freeze([-0.10, 0.16, 0.00]),
    kneeL: Object.freeze([0.05, 0.02, 0.16]),
    footR: Object.freeze([-0.125, 0.245, -0.185]),
    rotR: Object.freeze([0.96, -0.20, 0.02]),
    kneeR: Object.freeze([-0.02, 0.00, 0.40]),
    groundHipsY: -0.058,
    groundHipsP: 0.08,
    groundHipsYRot: -0.05,
    groundKneeZ: 0.12,
  }),
  // 4: settle / brace (lead foot absorbs landing, trailing foot plants wide behind)
  Object.freeze({
    hipsP: Object.freeze([0.000, -0.075, 0.008]),
    hipsR: Object.freeze([0.12, -0.08, 0.00]),
    footL: Object.freeze([0.132, 0.085, 0.155]),
    rotL: Object.freeze([-0.02, 0.18, 0.00]),
    kneeL: Object.freeze([0.05, 0.00, 0.10]),
    footR: Object.freeze([-0.132, 0.125, -0.140]),
    rotR: Object.freeze([0.32, -0.22, 0.00]),
    kneeR: Object.freeze([-0.03, 0.00, 0.18]),
    groundHipsY: -0.078,
    groundHipsP: 0.10,
    groundHipsYRot: -0.07,
    groundKneeZ: 0.14,
  }),
]);

export function verticalRollerWeightScale(windup, swingShape) {
  if (swingShape === 'heavy') return { air: 1.18, brace: 1.24 };
  const w = Number.isFinite(windup) ? windup : 31 / 60;
  // Carbon (12F=0.20s) -> 0.65, Big Swig (20F=0.33s) -> 0.82, Splat (31F=0.52s) -> 1.00, Flingza (42F=0.70s) -> 1.12
  const air = w <= 31 / 60
    ? mix(0.65, 1.00, clamp((w - 12 / 60) / (19 / 60)))
    : mix(1.00, 1.14, clamp((w - 31 / 60) / (16 / 60)));
  const brace = w <= 31 / 60
    ? mix(0.65, 1.00, clamp((w - 12 / 60) / (19 / 60)))
    : mix(1.00, 1.16, clamp((w - 31 / 60) / (16 / 60)));
  return { air, brace };
}

export function createVerticalRollerLegScratch() {
  return {
    weight: 0,
    airScale: 1,
    braceScale: 1,
    hipsP: [0, 0, 0],
    hipsR: [0, 0, 0],
    footL: [0.104, 0.085, 0.014],
    rotL: [0, 0.19, 0],
    kneeL: [0, 0, 0],
    footR: [-0.100, 0.085, -0.010],
    rotR: [0, -0.20, 0],
    kneeR: [0, 0, 0],
    groundHipsY: 0,
    groundHipsP: 0,
    groundHipsYRot: 0,
    groundKneeZ: 0,
  };
}

function blendVec3(out, a, b, t) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
}

export function sampleVerticalRollerLegPose(elapsed, windup, interval, swingShape, releaseFade = 1, out = createVerticalRollerLegScratch()) {
  const t = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
  const w = Number.isFinite(windup) && windup > 1e-4 ? windup : 31 / 60;
  const end = Number.isFinite(interval) && interval > w ? interval : Math.max(w + 15 / 60, 56 / 60);
  const fade = Number.isFinite(releaseFade) ? clamp(releaseFade) : 1;

  // Phase anchors aligned to verticalRollerPose() timeline.
  const tCoil = swingShape === 'heavy' ? Math.min(w * 0.42, 22 / 60) : w * 0.36;
  const tApex = Math.max(tCoil + 1 / 60, w - (swingShape === 'heavy' ? 5 / 60 : 4 / 60));
  const tRelease = w;
  const tSettle = Math.min(end - 6 / 60, w + (swingShape === 'heavy' ? 6 / 60 : 5 / 60));
  const tBack = Math.max(tSettle + 2 / 60, end - (swingShape === 'heavy' ? 12 / 60 : 10 / 60));

  let ka, kb, u;
  if (t <= tCoil) {
    ka = KEYS[0]; kb = KEYS[1]; u = ease(t / Math.max(1 / 60, tCoil));
  } else if (t <= tApex) {
    ka = KEYS[1]; kb = KEYS[2]; u = ease((t - tCoil) / Math.max(1 / 60, tApex - tCoil));
  } else if (t <= tRelease) {
    ka = KEYS[2]; kb = KEYS[3]; u = ease((t - tApex) / Math.max(1 / 60, tRelease - tApex));
  } else if (t <= tSettle) {
    ka = KEYS[3]; kb = KEYS[4]; u = ease((t - tRelease) / Math.max(1 / 60, tSettle - tRelease));
  } else if (t <= tBack) {
    ka = KEYS[4]; kb = KEYS[4]; u = 0;
  } else {
    ka = KEYS[4]; kb = KEYS[0]; u = ease((t - tBack) / Math.max(1 / 60, end - tBack));
  }

  // Always ramp in over 4F (prevents #1056 5F cancel snap) and ALWAYS fade to 0 by `end`
  // even when `holdRoll === true` so rolling transition (roller.mjs:1504) & high-ledge falls never pop.
  const rampIn = ease(t / (4 / 60));
  const rampOut = t <= tBack ? 1 : 1 - ease((t - tBack) / Math.max(1 / 60, end - tBack));
  const weight = t >= end ? 0 : rampIn * rampOut * fade;

  const scale = verticalRollerWeightScale(w, swingShape);
  const sAir = scale.air;
  const sBrace = scale.brace;
  const L = VERTICAL_ROLLER_LEG_CALIBRATION.limits;
  const nL = VERTICAL_ROLLER_LEG_CALIBRATION.neutralFootL;
  const nR = VERTICAL_ROLLER_LEG_CALIBRATION.neutralFootR;
  const nrL = VERTICAL_ROLLER_LEG_CALIBRATION.neutralRotL;
  const nrR = VERTICAL_ROLLER_LEG_CALIBRATION.neutralRotR;

  blendVec3(out.hipsP, ka.hipsP, kb.hipsP, u);
  blendVec3(out.hipsR, ka.hipsR, kb.hipsR, u);
  blendVec3(out.footL, ka.footL, kb.footL, u);
  blendVec3(out.rotL, ka.rotL, kb.rotL, u);
  blendVec3(out.kneeL, ka.kneeL, kb.kneeL, u);
  blendVec3(out.footR, ka.footR, kb.footR, u);
  blendVec3(out.rotR, ka.rotR, kb.rotR, u);
  blendVec3(out.kneeR, ka.kneeR, kb.kneeR, u);

  const groundHipsY = mix(ka.groundHipsY, kb.groundHipsY, u);
  const groundHipsP = mix(ka.groundHipsP, kb.groundHipsP, u);
  const groundHipsYRot = mix(ka.groundHipsYRot, kb.groundHipsYRot, u);
  const groundKneeZ = mix(ka.groundKneeZ, kb.groundKneeZ, u);

  // Scale deltas from neutral stance by weapon weight class, then enforce IK safety clamps.
  for (let i = 0; i < 3; i++) {
    out.footL[i] = nL[i] + (out.footL[i] - nL[i]) * sAir;
    out.footR[i] = nR[i] + (out.footR[i] - nR[i]) * sAir;
    out.rotL[i] = nrL[i] + (out.rotL[i] - nrL[i]) * sAir;
    out.rotR[i] = nrR[i] + (out.rotR[i] - nrR[i]) * sAir;
    out.hipsP[i] *= i === 1 ? sBrace : sAir;
    out.hipsR[i] *= sAir;
  }

  out.footL[0] = clamp(out.footL[0], nL[0] - 0.02, L.footLXMax);
  out.footL[1] = clamp(out.footL[1], VERTICAL_ROLLER_LEG_CALIBRATION.ankleHeight, L.footLYMax);
  out.footL[2] = clamp(out.footL[2], -0.05, L.footLZMax);
  out.footR[0] = clamp(out.footR[0], L.footRXMin, nR[0] + 0.02);
  out.footR[1] = clamp(out.footR[1], VERTICAL_ROLLER_LEG_CALIBRATION.ankleHeight, L.footRYMax);
  out.footR[2] = clamp(out.footR[2], L.footRZMin, 0.05);

  out.rotL[0] = clamp(out.rotL[0], L.footLPitchMin, L.footLPitchMax);
  out.rotR[0] = clamp(out.rotR[0], L.footRPitchMin, L.footRPitchMax);

  out.hipsP[1] = clamp(out.hipsP[1], L.hipsYMin, L.hipsYMax);
  out.hipsR[0] = clamp(out.hipsR[0], L.hipsPitchMin, L.hipsPitchMax);
  out.hipsR[1] = clamp(out.hipsR[1], L.hipsYawMin, L.hipsYawMax);

  out.weight = weight;
  out.airScale = sAir;
  out.braceScale = sBrace;
  out.groundHipsY = clamp(groundHipsY * sBrace, L.hipsYMin, L.hipsYMax);
  out.groundHipsP = clamp(groundHipsP * sBrace, L.hipsPitchMin, L.hipsPitchMax);
  out.groundHipsYRot = clamp(groundHipsYRot * sBrace, L.hipsYawMin, L.hipsYawMax);
  out.groundKneeZ = groundKneeZ * sBrace;
  return out;
}

export function applyVerticalRollerLegPose(P, C, ch, sample) {
  if (!P || !C || !sample || !(sample.weight > 1e-6)) return 0;
  const wLeg = clamp(sample.weight);
  const wAir = clamp(Number.isFinite(ch?.wAir) ? ch.wAir : 0);
  const vy = Number.isFinite(ch?.vyS) ? ch.vyS : 0;
  const gnd = Number.isFinite(ch?.gnd) ? ch.gnd : 1;
  // Match native _poseAir ground-approach reach so feet descend smoothly under hips before f.disp locks.
  const reach = (1 - smooth(-1.5, 4, vy)) * smooth(0.95, 0.15, gnd);
  const wFootAir = wLeg * wAir * (1 - reach);

  // 1. Airborne asymmetric foot targets & orientations (NEVER overwrite WPL/WPR).
  if (wFootAir > 1e-6) {
    if (Number.isInteger(C.FOOTL) && C.FOOTL + 2 < P.length) {
      for (let i = 0; i < 3; i++) P[C.FOOTL + i] = mix(P[C.FOOTL + i], sample.footL[i], wFootAir);
    }
    if (Number.isInteger(C.FOOTR) && C.FOOTR + 2 < P.length) {
      for (let i = 0; i < 3; i++) P[C.FOOTR + i] = mix(P[C.FOOTR + i], sample.footR[i], wFootAir);
    }
    if (Number.isInteger(C.FOOTLR) && C.FOOTLR + 2 < P.length) {
      for (let i = 0; i < 3; i++) P[C.FOOTLR + i] = mix(P[C.FOOTLR + i], sample.rotL[i], wFootAir);
    }
    if (Number.isInteger(C.FOOTRR) && C.FOOTRR + 2 < P.length) {
      for (let i = 0; i < 3; i++) P[C.FOOTRR + i] = mix(P[C.FOOTRR + i], sample.rotR[i], wFootAir);
    }
  }

  // 2. Knee pole reinforcement (prevents knee flip during high right-foot plantarflexion & guides landing bend).
  if (Number.isInteger(C.KNEEL) && C.KNEEL + 2 < P.length) {
    P[C.KNEEL] += mix(0.03, sample.kneeL[0], wAir) * wLeg;
    P[C.KNEEL + 1] += sample.kneeL[1] * wFootAir;
    P[C.KNEEL + 2] += mix(sample.groundKneeZ, sample.kneeL[2], wAir) * wLeg;
  }
  if (Number.isInteger(C.KNEER) && C.KNEER + 2 < P.length) {
    P[C.KNEER] += mix(-0.03, sample.kneeR[0], wAir) * wLeg;
    P[C.KNEER + 1] += sample.kneeR[1] * wFootAir;
    P[C.KNEER + 2] += mix(sample.groundKneeZ, sample.kneeR[2], wAir) * wLeg;
  }

  // 3. Continuous air<->ground pelvis position & rotation (zero binary grounded snap).
  const L = VERTICAL_ROLLER_LEG_CALIBRATION.limits;
  if (Number.isInteger(C.HIPS_P) && C.HIPS_P + 2 < P.length) {
    P[C.HIPS_P] += sample.hipsP[0] * wAir * wLeg;
    const dy = mix(sample.groundHipsY, sample.hipsP[1], wAir) * wLeg;
    P[C.HIPS_P + 1] = Math.max(L.hipsYMin, P[C.HIPS_P + 1] + dy);
    P[C.HIPS_P + 2] += sample.hipsP[2] * wAir * wLeg;
  }
  if (Number.isInteger(C.HIPS) && C.HIPS + 2 < P.length) {
    const dp = mix(sample.groundHipsP, sample.hipsR[0], wAir) * wLeg;
    const dyaw = mix(sample.groundHipsYRot, sample.hipsR[1], wAir) * wLeg;
    const droll = sample.hipsR[2] * wAir * wLeg;
    P[C.HIPS] += dp;
    P[C.HIPS + 1] += dyaw;
    P[C.HIPS + 2] += droll;
    // Counter-pitch spine so chest orientation, two-hand grip reach & drum floor clearance stay intact.
    if (Number.isInteger(C.SPINE) && C.SPINE < P.length) P[C.SPINE] -= dp * 0.7;
  }

  return wFootAir;
}
