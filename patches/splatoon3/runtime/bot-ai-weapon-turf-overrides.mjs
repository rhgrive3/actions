// Per-weapon isolated Turf War AI overrides for weapons underperforming Splatoon 3 stat.ink
// relative turf parity by <= -5.0% (anchored to Splattershot = 1.00x).
//
// STRICT ISOLATION CONTRACT:
// - Returns null for ALL 22 weapons already within > -5.0% of real Splatoon 3 parity so their
//   existing AI logic & profiles remain 100% untouched.
// - Pure AI input/aim/cadence/strafe tuning ONLY — zero weapon stat, physics, or aimError edits.
// - O(1) lookup, frozen records, zero per-tick heap allocations.

export const UNTOUCHED_PARITY_WEAPON_IDS = Object.freeze([
  'dualies',
  'roller',
  's3-maneuver-dual',
  's3-maneuver-gallon',
  's3-maneuver-long',
  's3-roller-compact',
  's3-roller-hunter',
  's3-shelter-wide',
  's3-shooter-blaze',
  's3-shooter-flash',
  's3-shooter-gravity',
  's3-shooter-long',
  's3-shooter-precision',
  's3-shooter-quicklong',
  's3-shooter-quickmiddle',
  's3-shooter-triplemiddle',
  's3-slosher-bathtub',
  's3-slosher-diffusion',
  's3-slosher-washtub',
  's3-spinner-quick',
  's3-stringer-normal',
  'shooter',
]);

const OVERRIDES_BY_ID = Object.freeze({
  // === Track 1: Shooters (5 targets; all other shooters untouched) ===
  's3-shooter-heavy': Object.freeze({
    pitch: -0.014, sweepAmp: 0.68, sweepRate: 1.98, strafe: 0.40, minPaintInk: 0.10, earlyAdvanceOwn: 0.60, continuousHold: true,
  }),
  's3-shooter-first': Object.freeze({
    pitch: -0.02, sweepAmp: 0.68, sweepRate: 2.40, strafe: 0.48, minPaintInk: 0.08, continuousHold: true,
  }),
  's3-shooter-triplequick': Object.freeze({
    pitch: -0.015, sweepAmp: 0.62, sweepRate: 2.25, strafe: 0.38, minPaintInk: 0.10,
  }),
  's3-shooter-expert': Object.freeze({
    pitch: -0.015, sweepAmp: 0.60, sweepRate: 2.20, minPaintInk: 0.10, continuousHold: true,
  }),
  's3-shooter-short': Object.freeze({
    continuousHold: true,
  }),

  // === Track 2: Dualies (2 targets; dualies/dual/gallon/long untouched) ===
  's3-maneuver-stepper': Object.freeze({
    pitch: -0.015, sweepAmp: 0.68, sweepRate: 2.40, strafe: 0.48, minPaintInk: 0.08, continuousHold: true,
  }),
  's3-maneuver-short': Object.freeze({
    pitch: -0.02, sweepAmp: 0.66, sweepRate: 2.40, strafe: 0.48, minPaintInk: 0.09, continuousHold: true,
  }),

  // === Track 3: Sloshers (3 targets; bathtub/diffusion/washtub untouched) ===
  's3-slosher-launcher': Object.freeze({
    pitch: 0.04, sweepAmp: 0.56, sweepRate: 2.15, strafe: 0.34, minPaintInk: 0.16,
  }),
  'slosher': Object.freeze({
    pitch: 0.025, sweepAmp: 0.54, sweepRate: 2.20, strafe: 0.38, minPaintInk: 0.12,
  }),

  // === Track 4: Chargers (target chargers + existing non-untouched chargers; quick/keeper unchanged) ===
  'charger': Object.freeze({
    longLineInkMin: 0.22, strafeRatio: 0.54, earlyAdvanceOwn: 0.70,
  }),
  's3-charger-normalscope': Object.freeze({
    longLineInkMin: 0.24, strafeRatio: 0.56, earlyAdvanceOwn: 0.62,
  }),
  's3-charger-long': Object.freeze({
    longLineInkMin: 0.28, strafeRatio: 0.44, earlyAdvanceOwn: 0.58,
  }),
  's3-charger-longscope': Object.freeze({
    longLineInkMin: 0.28, strafeRatio: 0.52, earlyAdvanceOwn: 0.58,
  }),
  's3-charger-pencil': Object.freeze({
    longLineInkMin: 0.39, strafeRatio: 0.56, earlyAdvanceOwn: 0.64,
  }),
  's3-charger-light': Object.freeze({
    longLineInkMin: 0.20, strafeRatio: 0.64, earlyAdvanceOwn: 0.66,
  }),
  's3-charger-quick': Object.freeze({
    longLineInkMin: 0.58, strafeRatio: 0.54,
  }),
  's3-charger-keeper': Object.freeze({
    longLineInkMin: 0.66, strafeRatio: 0.58,
  }),

  // === Track 5: Stringers (2 targets; s3-stringer-normal untouched) ===
  's3-stringer-short': Object.freeze({
    strafeBoost: 0.58, sweepAmp: 0.72, earlyAdvanceOwn: 0.58, refillExitMin: 0.62, stayInkMin: 0.12,
  }),
  's3-stringer-explosion': Object.freeze({
    strafeBoost: 0.50, earlyAdvanceOwn: 0.72, refillExitMin: 0.64,
  }),

  // === Track 6: Brushes (3 targets) ===
  's3-brush-mini': Object.freeze({
    earlyAdvanceOwn: 0.74,
  }),
  's3-brush-normal': Object.freeze({
    earlyAdvanceOwn: 0.74,
  }),
  's3-brush-heavy': Object.freeze({
    earlyAdvanceOwn: 0.74,
  }),

  // === Track 7: Splatanas (3 targets) ===
  's3-saber-normal': Object.freeze({
    paintPitch: -0.02, paintSweepAmp: 0.62, paintStrafe: 0.46, preferUnchargedPaint: true, noTurfCharge: true,
  }),
  's3-saber-heavy': Object.freeze({
    paintPitch: -0.02, paintSweepAmp: 0.58, paintStrafe: 0.38, preferUnchargedPaint: true,
  }),

  // === Track 8: Splatlings (5 targets; s3-spinner-quick untouched) ===
  's3-spinner-downpour': Object.freeze({
    monoSweepRate: 1.55, monoHalfArc: 0.96, paintStrafe: 0.46,
  }),
  's3-spinner-hypershort': Object.freeze({
    monoSweepRate: 1.85, monoHalfArc: 0.98, paintStrafe: 0.50,
  }),
  'splatling': Object.freeze({
    monoSweepRate: 1.80, monoHalfArc: 0.98, paintStrafe: 0.46,
  }),
  's3-spinner-hyper': Object.freeze({
    monoSweepRate: 1.85, monoHalfArc: 0.98, paintStrafe: 0.42,
  }),
  's3-spinner-serein': Object.freeze({
    monoSweepRate: 1.55, monoHalfArc: 0.92, paintStrafe: 0.40,
  }),

  // === Track 9: Rollers (2 targets; roller/compact/hunter untouched) ===
  's3-roller-heavy': Object.freeze({
    fanMax: 0.62,
  }),
  's3-roller-wide': Object.freeze({
    sweepStep: 0.56,
  }),

  // === Track 10a: Brellas (3 targets; s3-shelter-wide untouched) ===
  's3-shelter-compact': Object.freeze({
    sweepAmp: 0.62, strafe: 0.46,
  }),
  's3-shelter-normal': Object.freeze({
    sweepAmp: 0.62, strafe: 0.46,
  }),

  // === Track 10b: Blasters (7 targets) ===
  's3-blaster-light': Object.freeze({
    flatAirburstPitch: 0.0, tileHalfSpan: 0.56, paintStrafe: 0.40,
  }),
  's3-blaster-long': Object.freeze({
    flatAirburstPitch: 0.0, tileHalfSpan: 0.50, paintStrafe: 0.34,
  }),
  'blaster': Object.freeze({
    flatAirburstPitch: -0.01, tileHalfSpan: 0.56, paintStrafe: 0.38,
  }),
  's3-blaster-short': Object.freeze({
    flatAirburstPitch: -0.01, tileHalfSpan: 0.58, paintStrafe: 0.40,
  }),
  's3-blaster-lightshort': Object.freeze({
    flatAirburstPitch: -0.01, tileHalfSpan: 0.58, paintStrafe: 0.42,
  }),
  's3-blaster-lightlong': Object.freeze({
    flatAirburstPitch: 0.005, tileHalfSpan: 0.48, paintStrafe: 0.34,
  }),
});

/**
 * Returns the per-weapon isolated Turf AI override for target weapons (<= -5.0% vs stat.ink),
 * or null for untouched weapons (> -5.0% parity) so their logic stays 100% unchanged.
 */
export function getWeaponTurfOverride(weapon) {
  if (!weapon || typeof weapon !== 'object') return null;
  const id = weapon.id;
  if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(OVERRIDES_BY_ID, id)) {
    return OVERRIDES_BY_ID[id];
  }
  return null;
}
