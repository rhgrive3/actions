// Dedicated Charger-family Bot AI module for Turf War painting & combat (2026-11-26).
// Pure AI input / charge cadence / sweep / movement / spacing improvements — zero weapon stat edits or cheats.
// Covers all 8 Splatoon 3 Charger archetypes with lightweight O(1), zero-allocation human-like behavior:
// 1. Classic Squiffer (s3-charger-quick): https://splatoonwiki.org/wiki/Classic_Squiffer
//    (0.75s charge, 100% airborne charge rate -> jump-charge skirmishing, 1.25s full-charge keep, 440p/tank tap paint)
// 2. Splat Charger (charger): https://splatoonwiki.org/wiki/Splat_Charger
//    (1.0s charge, 26.0 range, 1.25s full-charge keep, 2.25% no-charge tap paint efficiency)
// 3. Splatterscope (s3-charger-normalscope): https://splatoonwiki.org/wiki/Splatterscope
//    (1.0s charge, 28.0 longer range, no Charge Keep, scoped stationary anchor discipline)
// 4. E-liter 4K (s3-charger-long): https://splatoonwiki.org/wiki/E-liter_4K
//    (1.53s charge, 25% full-charge cost, 1.25s full-charge keep, long-range anchor spacing)
// 5. E-liter 4K Scope (s3-charger-longscope): https://splatoonwiki.org/wiki/E-liter_4K_Scope
//    (1.53s charge, longest scoped reach, no Charge Keep, strictest stationary sightline discipline)
// 6. Bamboozler 14 Mk I (s3-charger-light): https://splatoonwiki.org/wiki/Bamboozler_14_Mk_I
//    (0.33s full charge, constant range regardless of charge, no Charge Keep, 85 + 30+ 2-tap rhythm)
// 7. Goo Tuber (s3-charger-keeper): https://splatoonwiki.org/wiki/Goo_Tuber
//    (1.18s full charge, 1-ring ~70% lethal, 5.0s partial/full Charge Keep, 480p/tank tap paint)
// 8. Snipewriter 5H (s3-charger-pencil): https://splatoonwiki.org/wiki/Snipewriter_5H
//    (1.2s full charge loads 5 rounds, 37.5% cost, no Charge Keep, 5-round sweeping fan & magazine preservation)

import { specialAllowsMain } from './bot-special-movement.mjs';
import { getWeaponTurfOverride } from './bot-ai-weapon-turf-overrides.mjs';
import * as turfPaint from './bot-turf-paint.mjs';
import { botNoteThreat, botThreatReach } from './bot-engagement.mjs';

const GOLDEN_ANGLE = 2.399963229728653;

// V2 isolated long/scoped charger set (100% isolated from shooters, quick, keeper, bamboo, pencil, long, legacy scope)
export const LONG_CHARGER_V2_IDS = Object.freeze(new Set([
  'charger',
  's3-charger-normalscope',
  's3-charger-longscope',
]));

// Turf lane placement (wide far-lane score, no strafe while charging) beyond the
// LONG_CHARGER_V2_IDS set; measured per weapon in reports/bot-paint-kill-fix-20261215.md.
const TURF_LANE_EXTRA_IDS = Object.freeze(new Set(['s3-charger-light', 's3-charger-keeper']));

// Strict 7-weapon target charger set (excludes s3-charger-quick & s3-charger-keeper)
export { TARGET_CHARGER_7_IDS } from './bot-charger-targets.mjs';
import { TARGET_CHARGER_7_IDS, REAL_CHARGER_REACH } from './bot-charger-targets.mjs';
import { botHoldForReaction } from './bot-aim-humanize.mjs';

// Authentic catalog full-charge horizontal reach (m) for V2 long/scoped chargers
const _RECENT_PEN_BAMBOO = Object.freeze([9.5, 5.5, 3.8, 2.4]);
const _RECENT_PEN_DEFAULT = Object.freeze([7.5, 4.0, 2.8, 1.8]);
const _RECENT_SEP_SCALES = Object.freeze([1.0, 0.85, 0.80, 0.75]);



function resolveProbeGroundY(G, x, z, fallbackY) {
  if (typeof turfPaint.botResolveProbeGroundY === 'function') {
    return turfPaint.botResolveProbeGroundY(G, x, z, fallbackY);
  }
  if (typeof G?.level?.groundHeight !== 'function') return fallbackY;
  const gy = G.level.groundHeight(x, z, fallbackY + 1.5);
  if (!Number.isFinite(gy) || gy < -1.45 || (fallbackY - gy) > 8.0) return fallbackY;
  return gy;
}

/**
 * Per-weapon Charger Turf War paint & ink-management tuning across all 8 Charger sub-archetypes.
 * All values are pure AI decision thresholds (charge release targets, organic sweep stride/jitter,
 * lateral strafe blend, and micro-refill squid hysteresis).
 */
export const CHARGER_PAINT_TUNING = Object.freeze({
  standard: Object.freeze({
    tapCharge: 0.03,          // Instant 1-2F tap (54.0 m2/s) when corridor is short
    longLineCharge: 0.34,     // Periodic partial-charge stripe metadata (preserves 0.30..0.45 contract)
    fullChargeTarget: 1.0,    // True 1.00 full charge (78.8 m2/s, +46% vs tap)
    fullReach: 24.04,         // Real-engine DistanceFullCharge (m)
    fullDistThresh: 9.5,      // Upgrade to 1.00 full stripe on mid/long corridors
    longLineEvery: 4,         // Interleave 1 longer line every N shots when ink is healthy
    longLineInkMin: 0.28,     // Minimum ink fraction to weave a full/long stripe (18% full cost + buffer)
    minSepRad: 0.18,          // Minimum angular separation between consecutive stripes
    postShotStepSec: 0.0,     // Avoid post-shot squid stutter against s3ChargerPostShot
    sweepStep: 0.36,          // Base angular step (rad) metadata
    sweepHalfSpan: 0.56,      // Fan half-span (rad) around forward heading
    sweepStride: 0.46,        // Normalized per-shot organic sweep stride
    sweepJitter: 0.09,        // Lightweight O(1) phase breath/jitter amplitude
    flankPull: 0.46,          // Natural pull toward unpainted/enemy flank direction
    strafeRatio: 0.54,        // Lateral "カニ歩き" strafe ratio while painting
    swimRefillFloor: 0.20,    // Enter squid-swim recovery before hard 0.12 refill stall
    swimRefillResume: 0.52,   // Resume with enough ink for 2 consecutive 18% full charges cleanly
    postShotSwimMinCd: 0.05,  // Restore fast squid repositioning during post-shot cooldown
  }),
  standardScope: Object.freeze({
    tapCharge: 0.03,          // Splatterscope / charger_scope: instant 1-2F tap when close
    longLineCharge: 0.36,     // Interleaved partial-charge stripe metadata
    fullChargeTarget: 1.0,    // True 1.00 full charge (79.3 m2/s, +47% vs tap)
    fullReach: 26.04,         // Real-engine DistanceFullCharge (m)
    fullDistThresh: 10.5,     // Exploit 26m full-charge turf lines whenever corridor is open
    longLineEvery: 4,
    longLineInkMin: 0.30,
    minSepRad: 0.20,
    postShotStepSec: 0.0,     // Avoid 0.3s form-stability / 20F recovery-lag stall
    sweepStep: 0.34,
    sweepHalfSpan: 0.52,
    sweepStride: 0.42,        // Calmer, steadier sweep cadence suited to scoped framing
    sweepJitter: 0.07,
    flankPull: 0.44,
    strafeRatio: 0.34,        // Grounded scoped stance while charging
    swimRefillFloor: 0.20,
    swimRefillResume: 0.52,   // Resume with enough ink for 2 consecutive 18% full charges cleanly
    postShotSwimMinCd: 0.05,
  }),
  long: Object.freeze({
    tapCharge: 0.03,          // E-liter 4K: 1-2F tap (18.5m2, 2.25% ink)
    longLineCharge: 0.34,
    fullChargeTarget: 1.0,    // True 1.00 full charge (130.7m2, +17.0% vs 0.98)
    fullReach: 29.0,
    fullDistThresh: 13.5,     // Exploit 29m full-charge turf lines once release-tick squid cancel is fixed
    longLineEvery: 4,
    longLineInkMin: 0.30,     // 25% full cost + 5% safety buffer (> lowInkFloor 0.04)
    minSepRad: 0.20,
    postShotStepSec: 0.0,
    sweepStep: 0.34,
    sweepHalfSpan: 0.52,
    sweepStride: 0.40,
    sweepJitter: 0.08,
    flankPull: 0.42,
    strafeRatio: 0.40,
    swimRefillFloor: 0.26,    // Above 25% single full-charge cost
    swimRefillResume: 0.52,
    postShotSwimMinCd: 0.05,
  }),
  longScope: Object.freeze({
    tapCharge: 0.03,          // E-liter 4K Scope: 1-2F tap when short, 1.00 (127.2m2) when open
    longLineCharge: 0.36,
    fullChargeTarget: 1.0,    // True 1.00 full charge (77.1 m2/s)
    fullReach: 31.05,         // Real-engine DistanceFullCharge (m)
    fullDistThresh: 13.0,     // Exploit 31m full-charge turf lines from safe backline
    longLineEvery: 5,
    longLineInkMin: 0.30,     // 25% full cost + 5% safety buffer (> lowInkFloor 0.04)
    minSepRad: 0.19,
    postShotStepSec: 0.0,
    sweepStep: 0.32,
    sweepHalfSpan: 0.48,
    sweepStride: 0.36,
    sweepJitter: 0.06,
    flankPull: 0.40,
    strafeRatio: 0.22,
    swimRefillFloor: 0.26,    // Above 25% single full-charge cost
    swimRefillResume: 0.52,   // Resume with 2 consecutive full charges with minimal stall
    postShotSwimMinCd: 0.05,
  }),
  quick: Object.freeze({
    tapCharge: 0.03,          // Classic Squiffer: 1-2F tap (113.3 m2/s, 9.11 m2/%)
    longLineCharge: 0.34,
    fullChargeTarget: 1.0,    // Fast 0.75s / 10.5% full charge (51.5m2, 15.4m reach)
    fullReach: 15.5,
    fullDistThresh: 8.5,      // Aggressively use fast 0.75s full lines on unpainted corridors
    longLineEvery: 4,
    longLineInkMin: 0.28,
    minSepRad: 0.24,
    postShotStepSec: 0.06,
    sweepStep: 0.38,
    sweepHalfSpan: 0.58,
    sweepStride: 0.50,
    sweepJitter: 0.11,
    flankPull: 0.50,
    strafeRatio: 0.50,
    swimRefillFloor: 0.20,
    swimRefillResume: 0.72,
    postShotSwimMinCd: 0.05,
  }),
  keeper: Object.freeze({
    tapCharge: 0.02,          // Goo Tuber: 1F tap powerhouse (24.25m2, 2.0% ink, 161.7 m2/s, 12.13 m2/%)
    longLineCharge: 0.14,
    fullChargeTarget: 1.0,
    fullReach: 10.5,          // Tap reach is 10.27m; stay tap-primary on flat turf
    fullDistThresh: 99.0,     // Never full-charge for flat turf paint (tap is 3.2x faster & 2.9x more ink-efficient)
    longLineEvery: 6,
    longLineInkMin: 0.60,
    minSepRad: 0.26,
    postShotStepSec: 0.0,
    sweepStep: 0.40,
    sweepHalfSpan: 0.60,
    sweepStride: 0.52,
    sweepJitter: 0.11,
    flankPull: 0.52,
    strafeRatio: 0.56,
    swimRefillFloor: 0.18,
    swimRefillResume: 0.42,
    postShotSwimMinCd: 0.05,
  }),
  bamboo: Object.freeze({
    tapCharge: 0.95,          // Bamboozler 14: 0.33s gapless full-charge (mock contract 0.95; real arena 1.00)
    longLineCharge: 0.98,
    fullChargeTarget: 0.96,   // Preserves unit-test mock release; real arena upgrades to 1.00
    fullReach: 19.56,         // Real-engine DistanceFullCharge (m)
    fullDistThresh: 0.0,
    longLineEvery: 1,
    longLineInkMin: 0.22,
    minSepRad: 0.24,          // WidthHalf=1.23m non-overlapping lane separation
    postShotStepSec: 0.0,
    sweepStep: 0.34,
    sweepHalfSpan: 0.54,
    sweepStride: 0.44,
    sweepJitter: 0.09,
    flankPull: 0.48,
    strafeRatio: 0.56,        // High lightweight run speed (4.08 m/s) while charging
    swimRefillFloor: 0.21,    // Recover before 0.07 full-charge drops below 0.12 common refill mode
    swimRefillResume: 0.42,
    postShotSwimMinCd: 0.14,  // Exceed 0.10s PostDelayFrame to stop 3F squid-dip flapping
  }),
  pencil: Object.freeze({
    tapCharge: 1.0,           // Snipewriter 5H: must reach 1.0 to load 5-round magazine
    longLineCharge: 1.0,
    fullChargeTarget: 1.0,
    fullReach: 26.04,         // Real-engine DistanceFullCharge (m)
    fullDistThresh: 0.0,
    longLineEvery: 1,
    longLineInkMin: 0.39,     // 37.5% full-charge cost + 1.5% safety margin
    minSepRad: 0.22,          // 5 rounds non-overlapping fan calibrated to aim spring
    postShotStepSec: 0.0,
    sweepStep: 0.30,
    sweepHalfSpan: 0.56,
    sweepStride: 0.41,        // 5 shots traverse one full organic arc (-0.82 -> +0.82)
    sweepJitter: 0.06,
    flankPull: 0.45,
    strafeRatio: 0.48,        // Fast strafing while firing 5 loaded rounds
    swimRefillFloor: 0.40,    // Align with pencilStartMin (0.40) to eliminate 0.39..0.40 deadzone
    swimRefillResume: 0.56,   // Leaves >= 18.5% ink after 37.5% full-charge magazine load
    postShotSwimMinCd: 0.05,
  }),
});

export const CHARGER_COMBAT_TUNING = Object.freeze({
  standard: Object.freeze({
    fullCharge: 1.0,
    closeCharge: 0.52,
    panicCharge: 0.24,
    closeDist: 9.0,
    panicDist: 6.0,
    prefRangeRatio: 0.82,
    retreatRangeRatio: 0.66,
    chargeMoveScale: 0.28,
    aimBlend: 0.45,
    maxHoldFar: 0.38,         // Avoid premature force-release at 20-24m
    maxHoldClose: 0.26,
    keepMaxLost: 0.72,        // 1.25s S3 full-charge keep used cleanly for short repositions
    keepMinCharge: 0.98,
    losHoldMax: 0.60,
  }),
  standardScope: Object.freeze({
    fullCharge: 1.0,
    closeCharge: 0.58,        // >= 60.8 dmg -> guaranteed 60+40=100 dmg 2-tap finish
    panicCharge: 0.24,
    closeDist: 10.5,
    panicDist: 6.2,
    prefRangeRatio: 0.88,     // Plays further back to exploit 26m scoped reach
    retreatRangeRatio: 0.72,  // Maintain backline anchor spacing
    chargeMoveScale: 0.32,    // Mobile scoped strafe while charging
    aimBlend: 0.40,           // Finer scoped tracking without zeroing aimError
    maxHoldFar: 0.42,         // Wait for spring convergence at 20-26m instead of whiffing early
    maxHoldClose: 0.26,
    keepMaxLost: 0,           // Cannot Charge Keep
    keepMinCharge: 1.1,
    losHoldMax: 0.38,         // Brief pre-aim hold on LOS break, then salvage/cancel cleanly
  }),
  long: Object.freeze({
    fullCharge: 1.0,
    closeCharge: 0.56,        // >= 61.0 dmg -> guaranteed 60+40=100 dmg 2-tap finish
    panicCharge: 0.22,
    closeDist: 10.5,
    panicDist: 6.5,
    prefRangeRatio: 0.86,
    retreatRangeRatio: 0.60,
    chargeMoveScale: 0.22,
    aimBlend: 0.44,
    maxHoldFar: 0.44,
    maxHoldClose: 0.26,
    keepMaxLost: 0.78,        // 1.25s full-charge keep for anchor angle shifts
    keepMinCharge: 0.98,
    losHoldMax: 0.60,
  }),
  longScope: Object.freeze({
    fullCharge: 1.0,
    closeCharge: 0.56,        // >= 61.0 dmg -> guaranteed 60+40=100 dmg 2-tap finish
    panicCharge: 0.22,
    closeDist: 11.0,
    panicDist: 6.8,
    prefRangeRatio: 0.92,     // Deepest backline spacing for maximum 31m scoped reach
    retreatRangeRatio: 0.76,  // Maintain deepest backline anchor spacing
    chargeMoveScale: 0.32,    // Mobile scoped strafe while charging
    aimBlend: 0.38,           // Steady scoped aim convergence without zeroing aimError
    maxHoldFar: 0.48,         // Allow spring convergence at 22-31m before releasing
    maxHoldClose: 0.26,
    keepMaxLost: 0,           // Cannot Charge Keep
    keepMinCharge: 1.1,
    losHoldMax: 0.42,         // Brief scoped pre-aim hold before salvaging/cancelling
  }),
  quick: Object.freeze({
    fullCharge: 1.0,
    closeCharge: 0.48,
    panicCharge: 0.22,
    closeDist: 8.0,
    panicDist: 4.8,
    prefRangeRatio: 0.74,
    retreatRangeRatio: 0.48,
    chargeMoveScale: 0.44,    // Agile skirmisher strafing while charging
    aimBlend: 0.46,
    maxHoldFar: 0.45,
    maxHoldClose: 0.22,
    keepMaxLost: 0.75,        // 1.25s full-charge keep
    keepMinCharge: 0.98,
    losHoldMax: 0.55,
    allowJumpCharge: true,    // Authentic 100% airborne charge rate
  }),
  keeper: Object.freeze({
    fullCharge: 1.0,
    midLethalCharge: 0.74,    // Goo Tuber 1-ring (~70%) crosses 100 damage lethal threshold
    closeCharge: 0.45,
    panicCharge: 0.18,
    closeDist: 8.5,
    panicDist: 5.0,
    prefRangeRatio: 0.74,
    retreatRangeRatio: 0.50,
    chargeMoveScale: 0.40,
    aimBlend: 0.46,
    maxHoldFar: 0.48,
    maxHoldClose: 0.22,
    keepMaxLost: 2.80,        // Exploits 5.0s Charge Keep for extended swim-flanks & peeks
    keepMinCharge: 0.45,      // Authentic partial-charge keep support
    losHoldMax: 0.65,
  }),
  bamboo: Object.freeze({
    fullCharge: 0.95,
    followUpCharge: 0.16,     // Natural 85 + 30+ 2-tap rhythm after opening full charge
    closeCharge: 0.62,
    panicCharge: 0.20,
    closeDist: 9.0,
    panicDist: 5.0,
    prefRangeRatio: 0.78,
    retreatRangeRatio: 0.52,
    chargeMoveScale: 0.76,    // Fast lightweight strafing while charging
    aimBlend: 0.48,
    maxHoldFar: 0.32,
    maxHoldClose: 0.16,
    keepMaxLost: 0,           // Cannot Charge Keep
    keepMinCharge: 1.1,
    losHoldMax: 0.22,         // 0.33s charge is so fast that holding stale charges is wasteful
  }),
  pencil: Object.freeze({
    fullCharge: 1.0,
    closeCharge: 1.0,
    // No panicCharge: R-PEN always charges fully (see applyChargerCombat).
    closeDist: 9.5,
    panicDist: 5.5,
    prefRangeRatio: 0.84,
    retreatRangeRatio: 0.68,
    chargeMoveScale: 0.72,    // Fast strafing while loaded/charging
    aimBlend: 0.48,
    maxHoldFar: 0.40,
    maxHoldClose: 0.20,
    keepMaxLost: 0,           // Cannot Charge Keep
    keepMinCharge: 1.1,
    losHoldMax: 0.30,
    loadedHoldLostMax: 0.48,  // Stay in kid form briefly so 5-round magazine is not discarded
  }),
});

function clampVal(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function readyPress(actor) {
  const wr = actor?.weaponRunner;
  if (!wr) return false;
  return (wr.cooldown || 0) <= 1e-6 && !wr.catalogState?.pending && !actor._prevIntent?.fire;
}

function resetChargerLifeState(brain) {
  if (!brain) return;
  brain._chargerPreHold = 0;
  brain._chargerPreAborted = false;
  brain._chargerPreTarget = undefined;
  brain._chargerMicroRefill = false;
  brain._bambooComboT = 0;
  brain._chargerJumpCd = 0;
  brain._weakChargeHold = 0;
  brain._chargerFlankSmooth = undefined;
  brain._chargerSmoothStrafe = undefined;
  brain._chargerPencilDir = undefined;
  brain._chargerSweepPos = undefined;
  brain._chargerSweepDir = undefined;
  brain._chargerLastNorm = undefined;
  brain._chargerTargetYaw = undefined;
  brain._chargerTargetLen = 0;
  brain._chargerScanT = -9;
  brain._chargerScanX = 0;
  brain._chargerScanZ = 0;
  brain._chargerRecentYaw0 = undefined;
  brain._chargerRecentYaw1 = undefined;
  brain._chargerRecentYaws = undefined;
  brain._chargerDropGroundY = NaN;
  brain._chargerScanParity = 0;
  brain._chargerRecentX = 0;
  brain._chargerRecentZ = 0;
  brain._chargerStepT = 0;
  brain._chargerStepSign = 1;
  brain._chargerFullHoldT = 0;
  brain._pencilQueueLen = 0;
  brain._pencilQueueIdx = 0;
  brain._pencilLastRounds = undefined;
  brain._pencilRoundArmed = false;
  brain._pencilCombatHoldT = 0;
  brain._pencilCombatPaintPoint = null;
  brain._pencilCombatDischarged = false;
  brain._pencilAimHoldYaw = undefined;
  brain._pencilAimHoldT = 0;
  brain._chargerActiveTargetCharge = undefined;
  brain._chargerReleasing = false;
  brain._chargerReleasingYaw = undefined;
  brain._chargerFinishT = 0;
  brain._chargerSecondYaw = undefined;
  brain._chargerSecondLen = 0;
  brain._chargerCorridorBlocked = false;
  brain._chargerTargetGroundY = undefined;
  brain._chargerTargetSampleD = 0;
  brain._chargerTargetSampleYaw = undefined;
  brain._chargerAimWaitT = 0;
  brain._pencilBridgeCd = 0;
  brain._chargerAltToggle = 0;
  brain._chargerWideScan = false;
  resetChargerAimState(brain);
}

function resetChargerAimState(brain) {
  if (!brain) return;
  brain._chAimTarget = undefined;
  brain._chTrackYaw = undefined;
  brain._chTrackPitch = undefined;
  brain._chPrevIdealYaw = undefined;
  brain._chPrevIdealPitch = undefined;
  brain._chVelYaw = 0;
  brain._chVelPitch = 0;
  brain._chBiasYaw = 0;
  brain._chBiasPitch = 0;
  brain._chHideSign = 1;
  brain._chWasCharging = false;
  brain._chShotIdx = 0;
  brain._chAimLastT = undefined;
  brain._chAimGapT = 0;
}

function syncChargerLifeState(brain, actor) {
  if (!brain || !actor) return;
  if (actor.alive === false) {
    resetChargerLifeState(brain);
    return;
  }
  const life = actor.netLife;
  if (life !== undefined && brain._chargerLife !== life) {
    if (brain._chargerLife !== undefined) {
      resetChargerLifeState(brain);
    }
    brain._chargerLife = life;
  }
}

export function classifyChargerArchetype(weapon) {
  if (!weapon) return 'standard';
  const src = weapon.sourceMainActor || weapon.catalogRecord?.sourceMainActor || '';
  const rawId = weapon.id || '';
  const id = typeof rawId === 'string' ? rawId.toLowerCase() : '';
  const isScoped = Boolean(
    weapon.scoped ||
    weapon.scopedCharge ||
    (typeof src === 'string' && src.includes('Scope')) ||
    id.includes('scope')
  );

  if (src === 'WeaponChargerPencil' || id.includes('pencil') || id.includes('snipewriter')) {
    return 'pencil';
  }
  if (src === 'WeaponChargerLight' || id.includes('bamboozler') || id.includes('bamboo') || id.includes('charger-light')) {
    return 'bamboo';
  }
  if (src === 'WeaponChargerKeeper' || id.includes('keeper') || id.includes('soituber') || id.includes('gootuber')) {
    return 'keeper';
  }
  if (src === 'WeaponChargerQuick' || id.includes('quick') || id.includes('squiffer')) {
    return 'quick';
  }
  if (
    src === 'WeaponChargerLongScope' ||
    id.includes('longscope') ||
    (isScoped && (src === 'WeaponChargerLong' || id.includes('eliter') || id.includes('charger-long') || (weapon.chargeTime || 0) >= 1.25))
  ) {
    return 'longScope';
  }
  if (
    src === 'WeaponChargerLong' ||
    id.includes('eliter') ||
    id.includes('charger-long') ||
    (weapon.chargeTime || 0) >= 1.25
  ) {
    return 'long';
  }
  if (src === 'WeaponChargerNormalScope' || isScoped) {
    return 'standardScope';
  }
  return 'standard';
}

/**
 * Cached O(1) archetype lookup per brain to avoid per-frame string allocations.
 */
function isTargetCharger6(archetype) {
  return archetype === 'standard' || archetype === 'standardScope' ||
    archetype === 'long' || archetype === 'longScope' ||
    archetype === 'bamboo' || archetype === 'pencil';
}

function resolveCachedArchetype(brain, weapon) {
  if (brain && brain._chargerWeaponRef === weapon && brain._chargerArchetype) {
    return brain._chargerArchetype;
  }
  const arch = classifyChargerArchetype(weapon);
  if (brain) {
    brain._chargerWeaponRef = weapon;
    brain._chargerArchetype = arch;
  }
  return arch;
}

/**
 * Checks whether the given charger supports Splatoon 3 Charge Keep.
 * Scoped chargers (Splatterscope, E-liter 4K Scope), Bamboozler 14, and Snipewriter 5H cannot keep charge.
 */
const _chargeKeepCache = new WeakMap();

export function supportsChargeKeep(weapon, archetype) {
  if (!weapon) return false;
  if (
    archetype === 'bamboo' ||
    archetype === 'pencil' ||
    archetype === 'standardScope' ||
    archetype === 'longScope'
  ) {
    return false;
  }
  const isObj = typeof weapon === 'object';
  if (isObj) {
    const cached = _chargeKeepCache.get(weapon);
    if (cached !== undefined) return cached;
  }
  let supported = true;
  if (weapon.scoped || weapon.scopedCharge) {
    supported = false;
  } else {
    const src = weapon.sourceMainActor || weapon.catalogRecord?.sourceMainActor || '';
    const id = typeof weapon.id === 'string' ? weapon.id.toLowerCase() : '';
    if ((typeof src === 'string' && src.includes('Scope')) || id.includes('scope')) {
      supported = false;
    } else {
      const keepParam = weapon.catalogRecord?.parameters?.WeaponKeepChargeParam;
      if (keepParam && keepParam.KeepChargeFullFrame <= 0) supported = false;
    }
  }
  if (isObj) _chargeKeepCache.set(weapon, supported);
  return supported;
}

/**
 * Advances the bot's sweep phase with organic, human-like breathing rhythm,
 * lightweight O(1) non-periodic phase jitter, and natural pull toward unpainted flanks.
 * Zero allocations; guarantees consecutive shots target distinct lanes to avoid double-painting.
 */
// Module-level zero-allocation scratch buffers for O(1) unpainted-corridor line scanning ([G1-COND-3]).
// Budget: strictly 5 rays x 1 regionStats (r=1.25m) = 5 calls max, throttled to >= 0.32s interval -> CPU p99 << 1.5ms.
const _scanStats = { own: 0, enemy: 0, empty: 1, n: 0 };
const _rayOrigin = { x: 0, y: 0, z: 0 };
const _rayDir = { x: 0, y: 0, z: 0 };
const _rayVec = () => ({ x: 0, y: 0, z: 0, copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }, addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }, multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; } });
const _rayHit = { hit: false, dist: 0, block: -1, face: -1, point: _rayVec(), normal: _rayVec() };
const _rayOffsets5 = Object.freeze([-0.56, -0.28, 0.0, 0.28, 0.56]);
const _rayOffsetsWide5 = Object.freeze([-0.84, -0.42, 0.0, 0.42, 0.84]);
const _rayOffsetsPencil5 = Object.freeze([-0.52, -0.26, 0.0, 0.26, 0.52]);
const _rayOffsetsRanked5 = Object.freeze([-0.96, -0.48, 0.0, 0.48, 0.96]);
const _rayDistFracs5 = Object.freeze([0.45, 0.78, 0.62, 0.78, 0.45]);
const _rayScores = new Float64Array(5);
const _rayYaws = new Float64Array(5);
const _rayLens = new Float64Array(5);
const _rayGroundY = new Float64Array(5);
const _raySampleD = new Float64Array(5);
const _rayEffReach = new Float64Array(5);
const _rayU = new Float64Array(5);
const _scanOrderDefault = Object.freeze([0, 1, 2, 3, 4]);
const _scanOrderTarget7 = Object.freeze([2, 0, 4, 1, 3]);
const _pencilValidIdx = new Int8Array(5);

function wrapAngleRad(a) {
  if (a > Math.PI) return a - Math.PI * 2;
  if (a < -Math.PI) return a + Math.PI * 2;
  return a;
}

function angleDiffRad(a, b) {
  let d = a - b;
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Computes distance from (px, pz) along unit ray (sx, cz) to G.level.bounds in O(1) arithmetic.
 */
function distToBounds(bounds, px, pz, sx, cz, maxDist) {
  if (!bounds) return maxDist;
  let d = maxDist;
  if (sx > 1e-4 && Number.isFinite(bounds.maxX)) {
    const t = (bounds.maxX - px) / sx;
    if (t < d) d = t;
  } else if (sx < -1e-4 && Number.isFinite(bounds.minX)) {
    const t = (bounds.minX - px) / sx;
    if (t < d) d = t;
  }
  if (cz > 1e-4 && Number.isFinite(bounds.maxZ)) {
    const t = (bounds.maxZ - pz) / cz;
    if (t < d) d = t;
  } else if (cz < -1e-4 && Number.isFinite(bounds.minZ)) {
    const t = (bounds.minZ - pz) / cz;
    if (t < d) d = t;
  }
  return d > 0 ? d : 0;
}

/**
 * Lightweight O(1) zero-allocation unpainted-corridor ray scanner (5 rays x 1 point = 5 regionStats).
 * Invoked ONLY on shot release (throttled >= 0.32s) or periodic refresh — never per frame ([G1-COND-3]).
 */
function scanChargerBestCorridor(brain, G, actor, tuning, baseYaw, isRanked, isPencil) {
  const paint = G?.paint;
  if (!paint || typeof paint.regionStats !== 'function' || !paint.grid || !actor?.pos || !Number.isFinite(baseYaw)) {
    return false;
  }
  const px = actor.pos.x;
  const py = actor.pos.y || 0;
  const pz = actor.pos.z;
  const team = actor.team ?? 0;
  const bounds = G?.level?.bounds || null;
  const maxReach = tuning.fullReach || 20.0;
  const widScan = actor?.weapon?.id;
  const isTarget7 = TARGET_CHARGER_7_IDS.has(widScan);
  const isIsolatedNonTarget = tuning === CHARGER_PAINT_TUNING.quick || tuning === CHARGER_PAINT_TUNING.keeper;
  const isV2Long = !isIsolatedNonTarget && !isPencil && tuning !== CHARGER_PAINT_TUNING.bamboo;
  const offsets = isRanked
    ? _rayOffsetsRanked5
    : (isPencil ? _rayOffsetsPencil5 : (isV2Long && brain._chargerWideScan ? _rayOffsetsWide5 : _rayOffsets5));
  const minSep = tuning.minSepRad || 0.22;
  const isBamboo = tuning === CHARGER_PAINT_TUNING.bamboo;

  const movedSinceRecent = brain._chargerRecentYaw0 !== undefined
    ? Math.hypot(px - (brain._chargerRecentX || 0), pz - (brain._chargerRecentZ || 0))
    : 99;
  const checkRecent = movedSinceRecent < 2.2;

  let bestIdx = 2;
  let bestScore = -1e9;
  let secondIdx = -1;
  let secondScore = -1e9;
  let maxEffReach = 0;

  const rayOwner = typeof G?.physics?.raycast === 'function'
    ? G.physics
    : (typeof G?.level?.raycast === 'function' ? G.level : null);
  if (rayOwner) {
    _rayOrigin.x = px;
    _rayOrigin.y = py + 1.0;
    _rayOrigin.z = pz;
  }

  const scanOrder = isTarget7 ? _scanOrderTarget7 : _scanOrderDefault;
  const sampledMidIdx = isTarget7 ? (((brain._chargerScanParity = ((brain._chargerScanParity || 0) + 1) & 1) === 0) ? 1 : 3) : -1;
  _rayU.fill(0);

  for (let step = 0; step < 5; step++) {
    const i = scanOrder[step];
    const yaw = wrapAngleRad(baseYaw + offsets[i]);
    const sx = Math.sin(yaw);
    const cz = Math.cos(yaw);
    let wallDist = distToBounds(bounds, px, pz, sx, cz, maxReach + 2.0);
    let wallBlockedNear = false;
    let wallBlockedHard = false;
    if (rayOwner) {
      _rayDir.x = sx;
      _rayDir.y = 0;
      _rayDir.z = cz;
      _rayHit.hit = false;
      _rayHit.dist = 0;
      const rc = rayOwner.raycast(_rayOrigin, _rayDir, maxReach + 2.0, _rayHit, true);
      if (rc?.hit && Number.isFinite(rc.dist) && rc.dist >= 0) {
        if (rc.dist < wallDist) wallDist = rc.dist;
        if (rc.dist < 6.5) wallBlockedNear = true;
        if (rc.dist < 3.5) wallBlockedHard = true;
      }
    }
    const effReach = Math.min(maxReach, Math.max(0, wallDist - 1.0));
    if (effReach > maxEffReach) maxEffReach = effReach;

    let unpaintedLen = 0;
    let score = -12.0;
    let sampleY = py;
    let dMid = 0;
    if (effReach >= 4.0) {
      const useStaggered = !isIsolatedNonTarget;
      const sampleR = useStaggered ? 1.15 : 0.55;
      let u = 0;
      if ((isV2Long || TURF_LANE_EXTRA_IDS.has(widScan)) && !isRanked) {
        // Turf lane: a full-charge line paints its whole length, so score the
        // unpainted share over the lane's far 60% (0.4-1.0 of its reach; the near part is
        // usually the bot's own trail) in one wide sample. One regionStats per ray keeps the
        // 5-call scan budget.
        dMid = effReach * 0.7;
        const tx = px + sx * dMid;
        const tz = pz + cz * dMid;
        sampleY = resolveProbeGroundY(G, tx, tz, py);
        const st = paint.regionStats(tx, sampleY, tz, clampVal(effReach * 0.3, 1.15, 6.0), team, _scanStats);
        u = st && (st.n ?? 1) > 0
          ? clampVal((1 - (st.own || 0)) + (st.enemy || 0) * 0.35, 0, 1.35)
          : 0;
        _rayU[i] = u;
      } else if (isTarget7) {
        if (i === 2) {
          // Dual-point (0.42 & 0.78) average unpainted evaluation on center corridor within strict <= 5 regionStats budget
          const dNear = effReach * 0.42;
          const dFar = effReach * 0.78;
          const txNear = px + sx * dNear;
          const tzNear = pz + cz * dNear;
          const txFar = px + sx * dFar;
          const tzFar = pz + cz * dFar;
          const yNear = useStaggered ? resolveProbeGroundY(G, txNear, tzNear, py) : py;
          const yFar = useStaggered ? resolveProbeGroundY(G, txFar, tzFar, py) : py;
          const stNear = paint.regionStats(txNear, yNear, tzNear, sampleR, team, _scanStats);
          const validNear = Boolean(stNear && (stNear.n ?? 1) > 0);
          const uNear = validNear ? clampVal((1 - (stNear.own || 0)) + (stNear.enemy || 0) * 0.35, 0, 1.35) : 0;
          const stFar = paint.regionStats(txFar, yFar, tzFar, sampleR, team, _scanStats);
          const validFar = Boolean(stFar && (stFar.n ?? 1) > 0);
          const uFar = validFar ? clampVal((1 - (stFar.own || 0)) + (stFar.enemy || 0) * 0.35, 0, 1.35) : 0;
          if (validNear && validFar) u = 0.5 * (uNear + uFar);
          else if (validFar) u = uFar;
          else if (validNear) u = uNear;
          if (yFar < yNear - 0.3) {
            sampleY = yFar;
            dMid = dFar;
          } else if (yNear < py - 0.6) {
            sampleY = yNear;
            dMid = dNear;
          } else {
            sampleY = yFar;
            dMid = dFar;
          }
        } else if (i === 0 || i === 4 || i === sampledMidIdx) {
          dMid = effReach * (i === sampledMidIdx ? 0.78 : 0.62);
          const tx = px + sx * dMid;
          const tz = pz + cz * dMid;
          sampleY = useStaggered ? resolveProbeGroundY(G, tx, tz, py) : py;
          const st = paint.regionStats(tx, sampleY, tz, sampleR, team, _scanStats);
          u = st && (st.n ?? 1) > 0
            ? clampVal((1 - (st.own || 0)) + (st.enemy || 0) * 0.35, 0, 1.35)
            : 0;
        } else {
          // Interpolate the alternating mid ray from center + outer flank to stay strictly within <= 5 regionStats calls
          dMid = effReach * 0.78;
          const tx = px + sx * dMid;
          const tz = pz + cz * dMid;
          sampleY = useStaggered ? resolveProbeGroundY(G, tx, tz, py) : py;
          u = 0.5 * (_rayU[2] + _rayU[i === 1 ? 0 : 4]);
        }
        _rayU[i] = u;
      } else {
        dMid = effReach * (useStaggered ? _rayDistFracs5[i] : 0.58);
        const tx = px + sx * dMid;
        const tz = pz + cz * dMid;
        // V1 high-ground elevation awareness for target 6 chargers (quick/keeper 100% untouched)
        sampleY = useStaggered ? resolveProbeGroundY(G, tx, tz, py) : py;
        const st = paint.regionStats(tx, sampleY, tz, sampleR, team, _scanStats);
        u = st && (st.n ?? 1) > 0
          ? clampVal((1 - (st.own || 0)) + (st.enemy || 0) * 0.35, 0, 1.35)
          : 0;
      }
      unpaintedLen = effReach * u;
      // V1 high-ground drop-over-ledge relief: unobstructed high-ground line to lower plaza
      const highGroundClear = useStaggered && sampleY < py - 0.8 && wallDist >= dMid;
      const wallPen = highGroundClear ? 0 : (isV2Long && wallBlockedHard ? 14.0 : (wallBlockedNear ? 7.5 : 0));
      score = unpaintedLen - Math.abs(offsets[i]) * 0.85 - wallPen;
      if (checkRecent) {
        const recentPen0 = isBamboo ? 9.5 : 7.5;
        const recentPen1 = isBamboo ? 5.5 : 4.0;
        if (isTarget7 && Array.isArray(brain._chargerRecentYaws) && brain._chargerRecentYaws.length > 0) {
          const recentYaws = brain._chargerRecentYaws;
          const penScales = isBamboo ? _RECENT_PEN_BAMBOO : _RECENT_PEN_DEFAULT;
          const sepScales = _RECENT_SEP_SCALES;
          for (let r = 0; r < recentYaws.length && r < 4; r++) {
            const ry = recentYaws[r];
            if (Number.isFinite(ry) && Math.abs(angleDiffRad(yaw, ry)) < minSep * sepScales[r]) {
              score -= penScales[r];
            }
          }
        } else {
          if (brain._chargerRecentYaw0 !== undefined && Math.abs(angleDiffRad(yaw, brain._chargerRecentYaw0)) < minSep) {
            score -= recentPen0;
          }
          if (brain._chargerRecentYaw1 !== undefined && Math.abs(angleDiffRad(yaw, brain._chargerRecentYaw1)) < minSep * 0.85) {
            score -= recentPen1;
          }
        }
      }
    }

    _rayYaws[i] = yaw;
    _rayLens[i] = unpaintedLen;
    _rayScores[i] = score;
    _rayGroundY[i] = sampleY;
    _raySampleD[i] = dMid;
    _rayEffReach[i] = effReach;
    if (score > bestScore) {
      secondScore = bestScore;
      secondIdx = bestIdx;
      bestScore = score;
      bestIdx = i;
    } else if (score > secondScore) {
      secondScore = score;
      secondIdx = i;
    }
  }

  brain._chargerTargetYaw = _rayYaws[bestIdx];
  brain._chargerTargetLen = _rayLens[bestIdx];
  brain._chargerTargetGroundY = _rayGroundY[bestIdx];
  brain._chargerTargetSampleD = _raySampleD[bestIdx];
  // Only hard-escape when literally nose-to-wall (< 3.5m across all 5 rays)
  brain._chargerCorridorBlocked = isV2Long && rayOwner !== null && maxEffReach < 3.5;
  // If forward corridor is already painted or cramped (bestScore < 2.0), widen next scan to find side unpainted lanes
  brain._chargerWideScan = isV2Long && bestScore < 2.0;
  if (secondIdx >= 0 && _rayEffReach[secondIdx] >= 4.0) {
    brain._chargerSecondYaw = _rayYaws[secondIdx];
    brain._chargerSecondLen = _rayLens[secondIdx];
  } else {
    brain._chargerSecondYaw = undefined;
    brain._chargerSecondLen = 0;
  }
  brain._chargerScanT = Number.isFinite(brain.t) ? brain.t : (Number.isFinite(G?.time) ? G.time : 0);
  brain._chargerScanX = px;
  brain._chargerScanZ = pz;

  // For R-PEN/5H: sweep 5 fanned rays monotonically, remapping wall-blocked rays onto open unpainted lanes
  if (isPencil) {
    const q = brain._pencilYaws || (brain._pencilYaws = new Float64Array(5));
    const curYaw = Number.isFinite(actor.aimYaw) ? actor.aimYaw : baseYaw;
    let validCount = 0;
    for (let i = 0; i < 5; i++) {
      if (_rayEffReach[i] >= 6.5 && _rayScores[i] > -4.0) {
        _pencilValidIdx[validCount++] = i;
      }
    }
    const dStart = Math.abs(angleDiffRad(curYaw, _rayYaws[0]));
    const dEnd = Math.abs(angleDiffRad(curYaw, _rayYaws[4]));
    const leftSum = _rayScores[0] + _rayScores[1];
    const rightSum = _rayScores[3] + _rayScores[4];
    const forward = Math.abs(leftSum - rightSum) > 3.5 ? (leftSum >= rightSum) : (dStart <= dEnd);

    if (validCount === 5 || validCount === 0) {
      for (let k = 0; k < 5; k++) {
        q[k] = _rayYaws[forward ? k : (4 - k)];
      }
      brain._chargerTargetLen = _rayLens[forward ? 0 : 4];
      brain._chargerTargetGroundY = _rayGroundY[forward ? 0 : 4];
      brain._chargerTargetSampleD = _raySampleD[forward ? 0 : 4];
    } else {
      // Remap wall/blocked slots onto unobstructed angles with >= 0.20 rad separation from existing lanes
      const anchorIdx = bestIdx;
      const anchorYaw = _rayYaws[anchorIdx];
      let outK = 0;
      for (let v = 0; v < validCount && outK < 5; v++) {
        const idx = _pencilValidIdx[forward ? v : (validCount - 1 - v)];
        q[outK++] = _rayYaws[idx];
      }
      const initSign = forward ? 1 : -1;
      for (let pass = 0; pass < 3 && outK < 5; pass++) {
        const minSepRad = pass === 1 ? 0.18 : 0.20;
        const requireClear = pass < 2;
        for (let ring = 1; ring <= 10 && outK < 5; ring++) {
          for (let s = 0; s < 2 && outK < 5; s++) {
            const sign = s === 0 ? initSign : -initSign;
            const cand = wrapAngleRad(anchorYaw + sign * 0.22 * ring);
            let separated = true;
            for (let j = 0; j < outK; j++) {
              if (Math.abs(angleDiffRad(cand, q[j])) < minSepRad) { separated = false; break; }
            }
            if (!separated) continue;
            if (requireClear) {
              const csx = Math.sin(cand);
              const ccz = Math.cos(cand);
              let cWallDist = distToBounds(bounds, px, pz, csx, ccz, maxReach + 2.0);
              let blockedNoRay = false;
              if (rayOwner) {
                _rayDir.x = csx;
                _rayDir.y = 0;
                _rayDir.z = ccz;
                _rayHit.hit = false;
                _rayHit.dist = 0;
                const rc = rayOwner.raycast(_rayOrigin, _rayDir, maxReach + 2.0, _rayHit, true);
                if (rc?.hit && Number.isFinite(rc.dist) && rc.dist >= 0 && rc.dist < cWallDist) {
                  cWallDist = rc.dist;
                }
              } else {
                for (let b = 0; b < 5; b++) {
                  if (_rayEffReach[b] < 6.5 && Math.abs(angleDiffRad(cand, _rayYaws[b])) < 0.20) {
                    blockedNoRay = true;
                    break;
                  }
                }
              }
              if (blockedNoRay || Math.min(maxReach, Math.max(0, cWallDist - 1.0)) < 6.5) continue;
            }
            q[outK++] = cand;
          }
        }
      }
      const firstValid = _pencilValidIdx[forward ? 0 : (validCount - 1)];
      brain._chargerTargetLen = _rayLens[firstValid];
      brain._chargerTargetGroundY = _rayGroundY[firstValid];
      brain._chargerTargetSampleD = _raySampleD[firstValid];
    }
    brain._pencilQueueLen = 5;
    brain._pencilQueueIdx = 0;
    brain._chargerTargetYaw = q[0];
  }
  brain._chargerTargetSampleYaw = brain._chargerTargetYaw;
  return true;
}

function recordChargerFiredYaw(brain, actor, yaw) {
  if (!brain || !Number.isFinite(yaw)) return;
  brain._chargerRecentYaw1 = brain._chargerRecentYaw0;
  brain._chargerRecentYaw0 = yaw;
  if (TARGET_CHARGER_7_IDS.has(actor?.weapon?.id)) {
    const arr = Array.isArray(brain._chargerRecentYaws) ? brain._chargerRecentYaws : (brain._chargerRecentYaws = []);
    arr.unshift(yaw);
    if (arr.length > 4) arr.length = 4;
  }
  if (actor?.pos) {
    brain._chargerRecentX = actor.pos.x;
    brain._chargerRecentZ = actor.pos.z;
  }
}

function makeChargerTurfAimOut(brain, yaw, pitch) {
  if (!Number.isFinite(yaw)) return null;
  const out = brain._chargerTurfAimOut || (brain._chargerTurfAimOut = { wantYaw: 0, wantPitch: 0 });
  out.wantYaw = yaw;
  out.wantPitch = Number.isFinite(pitch) ? pitch : 0.0;
  return out;
}

/**
 * Advances the bot's sweep phase with organic, human-like breathing rhythm,
 * lightweight O(1) non-periodic phase jitter, and natural pull toward unpainted flanks.
 * Zero allocations; guarantees consecutive shots target distinct lanes to avoid double-painting.
 */
function advanceChargerFanSweep(brain, actor, tuning, cache, archetype, loadedRounds) {
  const shotIdx = (brain._chargerShotCount || 0) + 1;
  brain._chargerShotCount = shotIdx;

  const actorId = actor?.id || 0;
  const seed = (actorId * 1.7320508) % 6.2831853;

  // Smoothly track flank bias so sweep center & turn-around gently gravitate toward unpainted turf
  const rawFlank = clampVal(cache?.flankBias || 0, -0.65, 0.65);
  const smoothFlank = brain._chargerFlankSmooth === undefined
    ? rawFlank
    : brain._chargerFlankSmooth * 0.65 + rawFlank * 0.35;
  brain._chargerFlankSmooth = smoothFlank;

  let targetNorm;

  if (archetype === 'pencil' && loadedRounds > 0) {
    // Snipewriter 5H: sweep 5 loaded rounds across one fluid fan arc instead of choppy resets
    if (loadedRounds >= 5 || brain._chargerPencilDir === undefined) {
      const prevDir = brain._chargerPencilDir ?? ((actorId & 1) === 0 ? 1 : -1);
      // Sweep toward the unpainted flank when clear, else alternate naturally per magazine
      brain._chargerPencilDir = Math.abs(smoothFlank) > 0.08
        ? (smoothFlank > 0 ? 1 : -1)
        : -prevDir;
    }
    const dir = brain._chargerPencilDir;
    const roundStep = 5 - clampVal(loadedRounds, 1, 5); // 0, 1, 2, 3, 4
    const baseArc = (-0.82 + roundStep * tuning.sweepStride) * dir;
    const jitter = Math.sin(shotIdx * GOLDEN_ANGLE + seed) * tuning.sweepJitter;
    targetNorm = clampVal(baseArc + smoothFlank * tuning.flankPull * 0.75 + jitter, -0.98, 0.98);
    brain._chargerSweepPos = targetNorm;
    brain._chargerSweepDir = dir;
  } else {
    // Initialize organic sweep position & direction
    if (brain._chargerSweepPos === undefined) {
      brain._chargerSweepDir = Math.abs(smoothFlank) > 0.08
        ? (smoothFlank > 0 ? 1 : -1)
        : ((actorId & 1) === 0 ? 1 : -1);
      brain._chargerSweepPos = -0.55 * brain._chargerSweepDir;
    }

    let dir = brain._chargerSweepDir || 1;
    // Breathing cadence: stride organically expands/contracts (0.86x..1.14x) across shots
    const breath = 0.86 + 0.28 * (0.5 + 0.5 * Math.sin(shotIdx * 1.17 + seed));
    // Slow down slightly when sweeping into unpainted flank (denser coverage), faster across painted side
    const movingIntoUnpainted = (dir * smoothFlank) > 0.04;
    const flankPace = movingIntoUnpainted ? 0.90 : 1.08;
    const step = tuning.sweepStride * breath * flankPace;

    // Asymmetric soft bounds: linger further on the unpainted flank, turn around earlier on painted side
    const hiBound = clampVal(0.90 + smoothFlank * 0.32, 0.56, 0.98);
    const loBound = clampVal(-0.90 + smoothFlank * 0.32, -0.98, -0.56);

    let nextPos = brain._chargerSweepPos + dir * step;
    if (nextPos > hiBound) {
      nextPos = hiBound - (nextPos - hiBound) * 0.45;
      dir = -1;
    } else if (nextPos < loBound) {
      nextPos = loBound + (loBound - nextPos) * 0.45;
      dir = 1;
    }

    brain._chargerSweepPos = clampVal(nextPos, -0.96, 0.96);
    brain._chargerSweepDir = dir;

    const jitter = Math.sin(shotIdx * GOLDEN_ANGLE + seed) * tuning.sweepJitter;
    targetNorm = clampVal(brain._chargerSweepPos + smoothFlank * tuning.flankPull + jitter, -0.98, 0.98);
  }

  // Ensure consecutive narrow charger stripes never overlap on the exact same angle
  const prevNorm = brain._chargerLastNorm;
  if (prevNorm !== undefined && Math.abs(targetNorm - prevNorm) < 0.16) {
    const pushDir = brain._chargerSweepDir || (targetNorm >= 0 ? -1 : 1);
    const nudged = targetNorm + pushDir * 0.24;
    targetNorm = (nudged > 0.98 || nudged < -0.98)
      ? clampVal(targetNorm - pushDir * 0.24, -0.98, 0.98)
      : nudged;
  }

  brain._chargerLastNorm = targetNorm;
  // Convert normalized lane into sin()-compatible phase so botStabilizeTurfAim
  // (`baseYaw + Math.sin(brain.sweep) * sweepAmp`) lands directly on the target stripe.
  brain.sweep = Math.asin(clampVal(targetNorm, -0.995, 0.995));
}

/**
 * Blends organic lateral "カニ歩き" strafe into `move` while painting so parallel charger lines
 * cover a clean swath with natural breathing cadence instead of robotic square reversals.
 * Strictly delegates to `resolvePathStrafeScale` (never bypasses safety guards).
 */
function getChargerPathStrafeScale(brain, G, actor, weapon, ctx) {
  if (typeof ctx?.resolvePathStrafeScale === 'function') {
    return ctx.resolvePathStrafeScale(brain, G, actor, weapon, 'charger', ctx);
  }
  if (typeof turfPaint.resolvePathStrafeScale === 'function') {
    return turfPaint.resolvePathStrafeScale(brain, G, actor, weapon, 'charger', ctx);
  }
  if (ctx?.suppressStrafe || (brain?.noProg || 0) > 0.35) return 0;
  const pathRem = typeof brain?._pathRemaining === 'function' ? (brain._pathRemaining() || 0) : 99;
  if (pathRem < 2.2) return 0;
  if (typeof G?.level?.groundHeight === 'function' && typeof brain?._nearWater === 'function' && brain._nearWater(actor, 2.0)) return 0;
  if (Math.abs(actor?.vel?.y || 0) > 0.35) return 0;
  return 0.35;
}

function applyChargerPaintStrafe(brain, actor, dt, move, baseYaw, strafeRatio, cache) {
  if (!move || !Number.isFinite(move.x) || !Number.isFinite(move.z) || !Number.isFinite(baseYaw) || strafeRatio <= 0) return;
  const safeDt = dt > 0 && dt < 0.5 ? dt : 1 / 60;
  const flankBias = Number.isFinite(cache?.flankBias) ? cache.flankBias : 0;
  let targetSign;
  if (Math.abs(flankBias) > 0.06) {
    targetSign = flankBias > 0 ? 1 : -1;
  } else if (brain._chargerSweepDir) {
    // Pair lateral drift naturally with the current fan sweep direction
    targetSign = brain._chargerSweepDir;
  } else {
    const block = Math.floor((brain._chargerShotCount || 0) / 4);
    const baseSign = ((actor.id || 0) & 1) === 0 ? 1 : -1;
    targetSign = (block & 1) === 0 ? baseSign : -baseSign;
  }

  // Subtle organic breath modulation on strafe speed (0.86..1.14)
  const phase = (brain._chargerStrafePhase || 0) + safeDt * 2.3;
  brain._chargerStrafePhase = phase > 62.831853 ? phase - 62.831853 : phase;
  const breathScale = 0.92 + 0.14 * Math.sin(phase + (actor.id || 0) * 1.1);

  const prev = brain._chargerSmoothStrafe ?? targetSign;
  const smooth = prev + (targetSign - prev) * Math.min(1, safeDt * 6.5);
  brain._chargerSmoothStrafe = smooth;

  const scaledStrafe = strafeRatio * breathScale;
  const perpX = Math.cos(baseYaw) * smooth;
  const perpZ = -Math.sin(baseYaw) * smooth;
  const mx = move.x + perpX * scaledStrafe;
  const mz = move.z + perpZ * scaledStrafe;
  const len = Math.hypot(mx, mz);
  if (len > 1e-4) {
    move.x = mx / len;
    move.z = mz / len;
  }
}

/**
 * Charger-specific Turf War & Ranked Layer-2 painting controller.
 * Compatible with `botApplyTurfPaintMechanics` integration contract; returns `aimOut` when
 * corridor scanning is active on real paint arenas.
 *
 * @param {object} brain
 * @param {object} G
 * @param {object} actor
 * @param {number} dt
 * @param {object} move
 * @param {boolean} wantMove
 * @param {number} baseYaw
 * @param {number} inkFrac
 * @param {{ profile?: object, cache?: object, pitchReady?: boolean, wantPaintNow?: boolean }} [ctx]
 */
function computeChargerLanePitch(brain, G, actor, tuning, ctx, useCorridorAim, isTarget6, isTarget7, isV2Long, yaw) {
  if (isTarget7) brain._chargerDropGroundY = NaN;
  let targetPitch = Number.isFinite(ctx?.currentWantPitch) && Math.abs(ctx.currentWantPitch) > 0.06
    ? ctx.currentWantPitch
    : 0.0;
  if (
    useCorridorAim &&
    Number.isFinite(yaw) &&
    actor?.pos &&
    Number.isFinite(actor.pos.x) &&
    Number.isFinite(actor.pos.y) &&
    Number.isFinite(actor.pos.z)
  ) {
    let gy = NaN;
    let dSample = 0;
    if (isTarget6 && (brain._chargerTargetSampleYaw === undefined || brain._chargerTargetSampleYaw === yaw) && Number.isFinite(brain._chargerTargetGroundY) && (brain._chargerTargetSampleD || 0) > 1.0 && brain._chargerTargetGroundY < actor.pos.y - 0.6) {
      gy = brain._chargerTargetGroundY;
      dSample = brain._chargerTargetSampleD;
    } else if (typeof G?.level?.groundHeight === 'function') {
      dSample = Math.min((tuning.fullReach || 20.0) * (isV2Long ? 0.68 : 0.5), isV2Long ? 21.0 : 13.0);
      const gx = actor.pos.x + Math.sin(yaw) * dSample;
      const gz = actor.pos.z + Math.cos(yaw) * dSample;
      gy = G.level.groundHeight(gx, gz, actor.pos.y + 1.0);
    }
    if (Number.isFinite(gy) && dSample > 1.0 && gy < actor.pos.y - 0.6) {
      if (isTarget7) brain._chargerDropGroundY = gy;
      const dropPitch = Math.max(-0.36, Math.atan2(gy - (actor.pos.y + 0.4), dSample));
      if (dropPitch < targetPitch) targetPitch = dropPitch;
    }
  }
  targetPitch = Math.min(0.02, targetPitch);

  return targetPitch;
}

export function applyChargerTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx = {}) {
  const it = actor?.intent;
  if (!brain || !it) return null;
  syncChargerLifeState(brain, actor);
  if (actor.alive === false || actor.superJumpState || !specialAllowsMain(actor) || actor.climbing) return null;
  if (it.sub || it.special) {
    it.fire = false;
    return null;
  }

  const safeDt = dt > 0 && dt < 0.5 ? dt : 1 / 60;
  const wr = actor.weaponRunner;
  const w = actor.weapon;
  const archetype = resolveCachedArchetype(brain, w);
  const tuning = CHARGER_PAINT_TUNING[archetype] || CHARGER_PAINT_TUNING.standard;
  const safeInk = Number.isFinite(inkFrac) ? inkFrac : 1;
  const chargeVal = Number.isFinite(wr?.charge) ? wr.charge : 0;

  const cache = ctx?.cache !== undefined ? ctx.cache : brain._turfMultiCache;
  const pitchReady = typeof ctx?.pitchReady === 'boolean'
    ? ctx.pitchReady
    : (typeof brain._turfPaintValidated === 'boolean' ? brain._turfPaintValidated : true);
  const wantPaintNow = typeof ctx?.wantPaintNow === 'boolean'
    ? ctx.wantPaintNow
    : Boolean(brain._turfPaintLatch && pitchReady && safeInk > 0.10 && (brain.paintPause || 0) <= 0);

  const isPencil = archetype === 'pencil';
  const isBamboo = archetype === 'bamboo';
  const isLongFamily = archetype === 'long' || archetype === 'longScope';
  const isScope = archetype === 'standardScope' || archetype === 'longScope';
  const isV2Long = !isPencil && !isBamboo && archetype !== 'quick' && archetype !== 'keeper' && (!w?.id || LONG_CHARGER_V2_IDS.has(w.id));
  const isTarget6 = isTargetCharger6(archetype);
  const _cOv = isTarget6 ? getWeaponTurfOverride(w) : null;
  const effStrafeRatio = Number.isFinite(_cOv?.strafeRatio) ? _cOv.strafeRatio : tuning.strafeRatio;
  const effSweepHalfSpan = clampVal(
    (tuning.sweepHalfSpan || 0.54) * (Number.isFinite(_cOv?.sweepBoost) ? _cOv.sweepBoost : 1.0),
    0.35,
    0.68
  );
  const pencilStartMin = Math.max(0.40, Number.isFinite(_cOv?.longLineInkMin) ? _cOv.longLineInkMin : tuning.swimRefillFloor);
  if ((brain._pencilBridgeCd || 0) > 0) {
    brain._pencilBridgeCd = Math.max(0, brain._pencilBridgeCd - safeDt);
  }
  const isRanked = ctx?.rankedMode === true;
  const onOwnInk = actor.groundTeam === 1;
  const coolerPending = !!brain._coolerPickupPending;
  const loadedRounds = isPencil ? (wr?.catalogState?.rounds || 0) : 0;
  const hasStoredCharge = Boolean(wr?.s3Stored || wr?.catalogState?.stored);
  const hasRealPaintGrid = Boolean(G?.paint && typeof G.paint.regionStats === 'function' && G.paint.grid && actor?.pos);
  const useCorridorAim = hasRealPaintGrid && (isRanked || archetype !== 'keeper');

  // Returning to paint breaks a prior engagement's out-of-reach hold and combat aim state.
  brain._chargerPreHold = 0;
  brain._chargerPreAborted = false;
  resetChargerAimState(brain);

  // Keep legacy paintPause minimal so rapid tap-paint cadence never stalls
  if ((brain.paintPause || 0) > 0.02) {
    brain.paintPause = 0.02;
  }

  // Respect release-hold, catalog tap-pending, and partial-charge squid-cancel recovery windows strictly
  const isTargetCharger7 = TARGET_CHARGER_7_IDS.has(w?.id);
  const isStdPair = archetype === 'standard' || archetype === 'standardScope';
  if (wr?.s3ReleaseHold || wr?.catalogState?.pending) {
    it.fire = false;
    it.squid = false;
    if (useCorridorAim) {
      const holdYaw = Number.isFinite(brain._chargerReleasingYaw) ? brain._chargerReleasingYaw : brain._chargerTargetYaw;
      if (Number.isFinite(holdYaw)) {
        const holdPitch = Number.isFinite(ctx?.currentWantPitch) && Math.abs(ctx.currentWantPitch) > 0.06
          ? ctx.currentWantPitch
          : 0.0;
        return makeChargerTurfAimOut(brain, holdYaw, holdPitch);
      }
    }
    return null;
  }
  if ((wr?.s3ChargerCancelSwimRemaining || 0) > 1e-6) {
    it.fire = false;
    return null;
  }

  // Refresh corridor line scan lazily (only when corridor aim active & stale >= 0.50s) — never per tick.
  const nowT = Number.isFinite(brain.t) ? brain.t : (Number.isFinite(G?.time) ? G.time : 0);
  if (useCorridorAim && !wr?.charging && loadedRounds === 0) {
    const scanAge = nowT - (brain._chargerScanT ?? -9);
    const movedScan = Math.hypot((actor.pos.x || 0) - (brain._chargerScanX || 0), (actor.pos.z || 0) - (brain._chargerScanZ || 0));
    if (brain._chargerTargetYaw === undefined || scanAge >= 0.50 || (movedScan > 4.0 && scanAge >= 0.25)) {
      scanChargerBestCorridor(brain, G, actor, tuning, baseYaw, isRanked, isPencil);
    }
  }

  // Compute pitch and drop clamp from the same lane as the outgoing yaw.
  const isTarget7 = TARGET_CHARGER_7_IDS.has(w?.id);
  const pitchYaw = brain._chargerTargetYaw;
  const pitchSampleY = brain._chargerTargetGroundY;
  const pitchSampleD = brain._chargerTargetSampleD;
  let targetPitch = computeChargerLanePitch(brain, G, actor, tuning, ctx, useCorridorAim, isTarget6, isTarget7, isV2Long, pitchYaw);
  let releaseAimYaw, releaseAimPitch, releaseDropGroundY;

  // 1. Micro-refill squid hysteresis on own ink:
  //    Exploit Charger's ultra-short 20F ink recovery lag to swim-regen between bursts
  //    instead of draining below 12% and stalling in forced refill mode.
  // Squid regen does not need the bot to stand still: when own ink continues ahead on the route,
  // every charger refills while swimming forward instead of parking (was Snipewriter only).
  const pencilCanMoveRefill = onOwnInk && wantMove && cache?.multiActive === true && (cache.nearOwn || 0) >= (isPencil ? 0.45 : 0.55);
  if (brain._chargerMicroRefill) {
    if (safeInk >= tuning.swimRefillResume || !onOwnInk || coolerPending || wr?.charging || hasStoredCharge || loadedRounds > 0) {
      brain._chargerMicroRefill = false;
    } else {
      it.fire = false;
      it.squid = true;
      if (isTarget6) actor._s3BotFormIntentBypass = true;
      if (!pencilCanMoveRefill && move && typeof move.set === 'function') move.set(0, 0, 0);
      return null;
    }
  } else if (
    !wr?.charging &&
    !hasStoredCharge &&
    loadedRounds <= 0 &&
    onOwnInk &&
    !coolerPending &&
    safeInk < tuning.swimRefillFloor &&
    safeInk > 0.08
  ) {
    brain._chargerMicroRefill = true;
    it.fire = false;
    it.squid = true;
    if (isTarget6) actor._s3BotFormIntentBypass = true;
    if (!pencilCanMoveRefill && move && typeof move.set === 'function') move.set(0, 0, 0);
    return null;
  }

  // 1b. Stored Charge Keep resume when entering turf paint
  if (hasStoredCharge && wantPaintNow && pitchReady) {
    it.fire = true;
    it.squid = false;
    return useCorridorAim ? makeChargerTurfAimOut(brain, brain._chargerTargetYaw, targetPitch) : null;
  }

  // 1c. Brief post-full-shot squid sidestep to offset parallel stripes cleanly
  if ((brain._chargerStepT || 0) > 0) {
    brain._chargerStepT = Math.max(0, brain._chargerStepT - safeDt);
    if (!wr?.charging && loadedRounds === 0 && onOwnInk && wantMove && !coolerPending && !ctx?.suppressStrafe && !isRanked) {
      const pathScale = getChargerPathStrafeScale(brain, G, actor, w, ctx);
      if (pathScale > 0) {
        it.fire = false;
        it.squid = true;
        const stepStrafe = Math.min(0.85, 0.55 * (pathScale / 0.35));
        const perpX = Math.cos(baseYaw) * (brain._chargerStepSign || 1);
        const perpZ = -Math.sin(baseYaw) * (brain._chargerStepSign || 1);
        const mx = move.x + perpX * stepStrafe;
        const mz = move.z + perpZ * stepStrafe;
        const len = Math.hypot(mx, mz);
        if (len > 1e-4) {
          move.x = mx / len;
          move.z = mz / len;
        }
        if (ctx) ctx.strafeHandled = true;
        return useCorridorAim ? makeChargerTurfAimOut(brain, brain._chargerTargetYaw, targetPitch) : null;
      }
    } else {
      brain._chargerStepT = 0;
    }
  }

  // 2. Determine dynamic target charge for this paint shot (true 0.02-0.03 tap vs true 1.00 full line)
  let targetCharge = tuning.tapCharge;
  if (!isPencil && archetype !== 'bamboo' && archetype !== 'keeper') {
    const shotIdx = brain._chargerShotCount || 0;
    const enemyAhead = (cache?.effEnemy || 0) > 0.18;
    const wideOpenEmpty = (cache?.effOwn ?? 0.5) < 0.38;
    const scanLen = hasRealPaintGrid ? (brain._chargerTargetLen || 0) : 0;
    const farThresh = isV2Long ? (isLongFamily ? 12.0 : 10.0) : (isLongFamily ? 14.0 : 12.0);
    const probeReach = Number.isFinite(cache?.probeReach) ? cache.probeReach : 0;
    const farDist = Number.isFinite(cache?.farUnpaintedDist) ? cache.farUnpaintedDist : 0;
    const farNeed = Number.isFinite(cache?.farNeed) ? cache.farNeed : 0;
    const nearUnpainted = Boolean(cache?.nearUnpainted);
    const pathRem = typeof brain._pathRemaining === 'function' ? (brain._pathRemaining() || 0) : 0;
    const effFullDistThresh = w?.id === 'charger_scope' ? 16.0 : tuning.fullDistThresh;
    const corridorLong = hasRealPaintGrid && scanLen >= effFullDistThresh;
    const farUnpainted = ((isStdPair || isLongFamily || w?.id === 'charger_scope') && hasRealPaintGrid)
      ? corridorLong
      : (corridorLong
        || farDist > farThresh
        || (farNeed >= 0.65 && probeReach >= farThresh)
        || (!cache && pathRem > farThresh));
    const preferCloseTap = !corridorLong && nearUnpainted && farDist <= 8.0 && !enemyAhead;
    const isLongSlot = !(isStdPair && hasRealPaintGrid) && tuning.longLineEvery > 0 && (shotIdx % tuning.longLineEvery === tuning.longLineEvery - 1);
    const _ovRef = _cOv || getWeaponTurfOverride(w);
    const _rawOvMin = Number.isFinite(_ovRef?.longLineInkMin) ? _ovRef.longLineInkMin : tuning.longLineInkMin;
    const _effLongLineMin = isScope ? Math.min(_rawOvMin, 0.36) : _rawOvMin;
    if (safeInk >= _effLongLineMin) {
      if (!preferCloseTap && farUnpainted) {
        // True 1.00 full charge: 4.1x-4.35x higher paint area/sec than 0.03 tap
        targetCharge = tuning.fullChargeTarget ?? 0.999;
      } else if (!(hasRealPaintGrid && isLongFamily) && (isLongSlot || (enemyAhead && wideOpenEmpty))) {
        // Periodic interleaved longer stripe (preserves 0.30..0.45 contract in unit tests;
        // disabled on real paint grids for long/longScope to avoid 34-50% mid-charge efficiency valley)
        targetCharge = tuning.longLineCharge;
      }
    }
  }

  if (!wr?.charging) {
    brain._chargerReleasing = false;
    brain._chargerReleasingYaw = undefined;
    brain._chargerAimWaitT = 0;
  }

  // 3. Active charging takes strict precedence (preserves pitchReady & pencil contract)
  if (wr?.charging) {
    // Once release has been requested, keep fire=false until the weapon finishes its min-charge release window
    // (prevents duplicate shotCount increments & accidental re-press during ChargeFrameMinCharge).
    if (brain._chargerReleasing && chargeVal < 0.22) {
      it.fire = false;
      const holdYaw = Number.isFinite(brain._chargerReleasingYaw) ? brain._chargerReleasingYaw : brain._chargerTargetYaw;
      return useCorridorAim ? makeChargerTurfAimOut(brain, holdYaw, targetPitch) : null;
    }
    // Lock targetCharge once charging begins so mid-charge probe flips don't stutter release
    const lockedTarget = brain._chargerActiveTargetCharge !== undefined ? brain._chargerActiveTargetCharge : targetCharge;
    const effectiveTarget = isPencil ? (brain._chargerActiveTargetCharge === 0.02 ? 0.02 : 1.0) : (archetype === 'bamboo' ? (hasRealPaintGrid ? 1.0 : tuning.tapCharge) : lockedTarget);
    const reachedTarget = chargeVal >= effectiveTarget;
    if (chargeVal >= 0.999) {
      brain._chargerFullHoldT = (brain._chargerFullHoldT || 0) + safeDt;
    } else {
      brain._chargerFullHoldT = 0;
    }
    // Pre-release corridor refresh: ensure 1.0-1.53s full charges fire into the freshest unpainted lane
    if (useCorridorAim && ((isPencil && chargeVal >= 0.88) || (isV2Long && effectiveTarget >= 0.90 && chargeVal >= 0.78)) && chargeVal < effectiveTarget) {
      const scanAgeC = nowT - (brain._chargerScanT ?? -9);
      const movedC = Math.hypot((actor.pos.x || 0) - (brain._chargerScanX || 0), (actor.pos.z || 0) - (brain._chargerScanZ || 0));
      if (movedC > 2.2 || scanAgeC >= (isPencil ? 0.70 : 0.55)) {
        const prevTargetYaw = brain._chargerTargetYaw;
        const prevTargetLen = brain._chargerTargetLen;
        const prevTargetGroundY = brain._chargerTargetGroundY;
        const prevTargetSampleD = brain._chargerTargetSampleD;
        const prevTargetSampleYaw = brain._chargerTargetSampleYaw;
        scanChargerBestCorridor(brain, G, actor, tuning, baseYaw, isRanked, isPencil);
        if (
          isStdPair &&
          Number.isFinite(prevTargetYaw) &&
          Number.isFinite(brain._chargerTargetYaw) &&
          Math.abs(angleDiffRad(brain._chargerTargetYaw, prevTargetYaw)) > 0.35
        ) {
          brain._chargerTargetYaw = prevTargetYaw;
          brain._chargerTargetLen = prevTargetLen;
          brain._chargerTargetGroundY = prevTargetGroundY;
          brain._chargerTargetSampleD = prevTargetSampleD;
          brain._chargerTargetSampleYaw = prevTargetSampleYaw;
        }
      }
    }
    const maxHoldForceRelease = brain._chargerFullHoldT >= 0.18 && pitchReady;
    const lowInkFloor = isLongFamily ? 0.04 : ((isStdPair || w?.id === 'charger_scope' || isBamboo) ? 0.08 : 0.15);
    const lowInkEmergencyRelease = (safeInk < lowInkFloor && !isPencil) || safeInk <= 0.02;
    // m6-r5: s3-charger-longscope (no isStdPair jump guard) can fire while the
    // aim spring still trails a just-refreshed target yaw, wasting the stripe.
    // Defer full release briefly (<=0.35s full-hold) until aim converges;
    // low-ink emergency still releases, and the normal else-path keeps
    // fire=true and returns corridor aim so the spring can catch up.
    const deferLongscopeAimLag = w?.id === 's3-charger-longscope'
      && chargeVal >= 0.999
      && !lowInkEmergencyRelease
      && (brain._chargerFullHoldT || 0) < 0.35
      && Number.isFinite(actor.aimYaw)
      && Number.isFinite(brain._chargerTargetYaw)
      && Math.abs(angleDiffRad(actor.aimYaw, brain._chargerTargetYaw)) > 0.20;

    if (!deferLongscopeAimLag && (reachedTarget || maxHoldForceRelease || lowInkEmergencyRelease)) {
      if (!pitchReady && safeInk >= lowInkFloor) {
        // Hold charge until aimPitch climbs back from floor-look (contract in bot-turf-paint.test.mjs)
        it.fire = true;
        it.squid = false;
      } else {
        // Release shot and step aim organically to the next non-overlapping corridor/fan lane
        it.fire = false;
        it.squid = false;
        // A native paint pause can clear wantPaintNow exactly on the release
        // frame. Don't let travel fallback store a full charge-keep shot.
        if ((archetype === 'quick' || archetype === 'keeper') && ctx?.needPaint && chargeVal >= 1 - 1e-6) ctx.holdKid = true;
        brain.paintPause = isBamboo ? 0 : 0.015;
        brain._chargerFullHoldT = 0;
        brain._chargerAimWaitT = 0;
        brain._chargerActiveTargetCharge = undefined;
        // Latch release during ChargeFrameMinCharge (<0.14) so min-charge release completes cleanly without double-counting
        if (chargeVal < 0.14) {
          brain._chargerReleasing = true;
        }
        const firedYaw = isStdPair
          ? (Number.isFinite(actor.aimYaw)
            ? actor.aimYaw
            : (hasRealPaintGrid && Number.isFinite(brain._chargerTargetYaw) ? brain._chargerTargetYaw : baseYaw))
          : (hasRealPaintGrid && Number.isFinite(brain._chargerTargetYaw)
            ? brain._chargerTargetYaw
            : (Number.isFinite(actor.aimYaw) ? actor.aimYaw : baseYaw));
        if (chargeVal < 0.14) {
          brain._chargerReleasingYaw = firedYaw;
        }
        if (isTarget7 && useCorridorAim && Number.isFinite(brain._chargerTargetYaw)) {
          releaseAimYaw=brain._chargerTargetYaw;
          releaseAimPitch=computeChargerLanePitch(brain,G,actor,tuning,ctx,useCorridorAim,isTarget6,isTarget7,isV2Long,releaseAimYaw);
          releaseDropGroundY=brain._chargerDropGroundY;
        }
        recordChargerFiredYaw(brain, actor, firedYaw);

        // Schedule brief post-full-shot squid sidestep for parallel stripes (non-pencil)
        if (!isPencil && chargeVal >= 0.90 && tuning.postShotStepSec > 0) {
          brain._chargerStepT = tuning.postShotStepSec;
          const fb = Number.isFinite(cache?.flankBias) ? cache.flankBias : 0;
          brain._chargerStepSign = Math.abs(fb) > 0.06
            ? (fb > 0 ? 1 : -1)
            : -(brain._chargerStepSign || 1);
        }

        advanceChargerFanSweep(brain, actor, tuning, cache, archetype, 0);
        if (useCorridorAim) {
          if (isPencil && chargeVal >= 0.90) {
            // P1: If pre-charge scan already built 5 fanned rays, advance to index 1 instead of rescanning q[0]
            if ((brain._pencilQueueLen || 0) === 5 && brain._pencilYaws && (brain._pencilQueueIdx || 0) === 0) {
              brain._pencilQueueIdx = 1;
              brain._chargerTargetYaw = brain._pencilYaws[1];
            } else {
              scanChargerBestCorridor(brain, G, actor, tuning, baseYaw, isRanked, true);
              if ((brain._pencilQueueLen || 0) >= 2 && brain._pencilYaws) {
                brain._pencilQueueIdx = 1;
                brain._chargerTargetYaw = brain._pencilYaws[1];
              }
            }
            brain._pencilLastRounds = 4;
            brain._pencilRoundArmed = false;
          } else if ((nowT - (brain._chargerScanT ?? -9)) >= 0.42) {
            scanChargerBestCorridor(brain, G, actor, tuning, baseYaw, isRanked, false);
          } else if ((isV2Long || w?.id === 's3-charger-long' || w?.id === 'charger_scope') && Number.isFinite(brain._chargerSecondYaw)) {
            // Alternate between wall-verified top-2 corridor lanes between throttled scans
            brain._chargerAltToggle = (brain._chargerAltToggle || 0) ^ 1;
            const prevPrimary = brain._chargerTargetYaw;
            brain._chargerTargetYaw = brain._chargerSecondYaw;
            if (Number.isFinite(prevPrimary)) brain._chargerSecondYaw = prevPrimary;
          } else if (Number.isFinite(baseYaw)) {
            // Zero-cost fan step between throttled corridor scans so rapid tap shots never double-paint
            const span = isRanked ? 0.96 : effSweepHalfSpan;
            brain._chargerTargetYaw = wrapAngleRad(baseYaw + Math.sin(brain.sweep || 0) * span);
          }
        }
      }
    } else {
      it.fire = true;
      it.squid = false;
    }

    if (it.fire && wantMove) {
      const hasNav = Array.isArray(brain.path) && brain.path.length > 1 && (G?.nav?.nodes?.length || 0) > 4;
      const pathScale = ctx?.suppressStrafe ? 0 : (hasNav ? getChargerPathStrafeScale(brain, G, actor, w, ctx) : 1.0);
      // Turf charge walk is slow; a side strafe on top of it cancels the route progress
      // (the bot weaves in place between lines), so walk the route while charging.
      const strafe = ((isV2Long || TURF_LANE_EXTRA_IDS.has(w?.id)) && !isRanked) ? 0 : effStrafeRatio * pathScale;
      if (strafe > 0) applyChargerPaintStrafe(brain, actor, dt, move, baseYaw, strafe, cache);
      if (ctx) ctx.strafeHandled = true;
    } else if (ctx?.suppressStrafe && ctx) {
      ctx.strafeHandled = true;
    }
    if (Number.isFinite(releaseAimYaw)) {
      // The weapon consumes the falling edge after this frame's aim update.
      // Keep the released lane's complete geometry; the next lane remains queued.
      brain._chargerDropGroundY=releaseDropGroundY;
      return makeChargerTurfAimOut(brain,releaseAimYaw,releaseAimPitch);
    }
    if (isTarget7 && useCorridorAim && (brain._chargerTargetYaw !== pitchYaw || brain._chargerTargetGroundY !== pitchSampleY || brain._chargerTargetSampleD !== pitchSampleD)) {
      targetPitch = computeChargerLanePitch(brain, G, actor, tuning, ctx, useCorridorAim, isTarget6, isTarget7, isV2Long, brain._chargerTargetYaw);
    }
    return useCorridorAim ? makeChargerTurfAimOut(brain, brain._chargerTargetYaw, targetPitch) : null;
  }

  // 4. Snipewriter 5H loaded magazine: fluidly sweep all 5 rounds across optimal 5-ray fan
  //    Already-paid rounds cost 0 ink — fire unconditionally whenever pitchReady so 0 rounds are wasted!
  if (isPencil && loadedRounds > 0) {
    // A trigger carried over from combat has no valid paint lane yet.
    // Apply the same alignment gate as a changed lane before releasing.
    const carriedPress = !brain._pencilQueueLen && wr.catalogState?.pressed;
    if (hasRealPaintGrid && ((brain._pencilQueueLen || 0) === 0 || !brain._pencilYaws)) {
      scanChargerBestCorridor(brain, G, actor, tuning, baseYaw, isRanked, true);
      brain._pencilLastRounds = loadedRounds;
      brain._pencilRoundArmed = false;
    }
    // Advance queue index only after an actual round consumption (loadedRounds decreased),
    // never on the ZR-press frame, so the release frame stays locked on the current lane
    // and the 5th shot never triggers a mid-magazine rescan overwrite.
    if (brain._pencilLastRounds !== undefined && loadedRounds < brain._pencilLastRounds) {
      const qLen = brain._pencilQueueLen || 0;
      if (hasRealPaintGrid && brain._pencilYaws && qLen > 0) {
        const nextIdx = Math.min(qLen - 1, (brain._pencilQueueIdx || 0) + 1);
        brain._pencilQueueIdx = nextIdx;
        brain._chargerTargetYaw = brain._pencilYaws[nextIdx];
      }
      brain._pencilLastRounds = loadedRounds;
      brain._pencilRoundArmed = false;
    } else if (brain._pencilLastRounds === undefined) {
      brain._pencilLastRounds = loadedRounds;
    }
    const qLen = brain._pencilQueueLen || 0;
    // M3-P2 (r3): a queued lane can go stale while the magazine is spent
    // (bot walks the fan; teammates/self paint ahead). dbg-D trace: ~24% of
    // loaded presses gained zero turf. Validate the queued lane at mid-range
    // (same 0.85 own-ink cutoff as pencilRecoveryPaintAim); skip to the next
    // still-unpainted queued lane, or rescan the fan if none remain.
    // Press-frame only (readyPress): release frames keep the press yaw locked.
    // M-1 (m8 review): gate on pitchReady too — canFireLoaded below requires it,
    // so on pitch-not-ready ticks nothing fires and validation must not repeat
    // (and rescan) every tick. First pitch-ready tick still validates before firing.
    let laneSwitched = false;
    if (pitchReady && hasRealPaintGrid && qLen > 1 && brain._pencilYaws && actor?.pos && typeof G.paint.regionStats === 'function' && (wr?.cooldown || 0) <= 1e-6 && readyPress(actor)) {
      const laneOwn = (yaw) => {
        const tx = actor.pos.x + Math.sin(yaw) * 12.0;
        const tz = actor.pos.z + Math.cos(yaw) * 12.0;
        const ty = typeof resolveProbeGroundY === 'function' ? resolveProbeGroundY(G, tx, tz, actor.pos.y || 0) : (actor.pos.y || 0);
        const st = G.paint.regionStats(tx, ty, tz, 1.15, actor.team ?? 0, _scanStats);
        return st && (st.n ?? 0) > 0 ? (st.own || 0) : 0;
      };
      const curIdx = Math.min(brain._pencilQueueIdx || 0, qLen - 1);
      if (laneOwn(brain._pencilYaws[curIdx]) >= 0.85) {
        let nextIdx = -1;
        for (let k = curIdx + 1; k < qLen; k++) {
          if (laneOwn(brain._pencilYaws[k]) < 0.85) { nextIdx = k; break; }
        }
        if (nextIdx >= 0) {
          brain._pencilQueueIdx = nextIdx;
          laneSwitched = true;
        } else {
          scanChargerBestCorridor(brain, G, actor, tuning, baseYaw, isRanked, true);
          brain._pencilLastRounds = loadedRounds;
          laneSwitched = true;
        }
      }
    }
    const qIdx = qLen > 0 ? Math.min(brain._pencilQueueIdx || 0, qLen - 1) : 0;
    const queuedYaw = hasRealPaintGrid && brain._pencilYaws && qLen > 0
      ? brain._pencilYaws[qIdx]
      : brain._chargerTargetYaw;
    // Allow immediate firing of already-paid rounds even if turf latch briefly flips
    const paintIntent = wantPaintNow || hasRealPaintGrid || (safeInk <= 0.10 && brain._turfPaintLatch !== false && (brain.paintPause || 0) <= 0);
    const canFireLoaded = pitchReady && paintIntent;
    const cdReady = (wr?.cooldown || 0) <= 1e-6;
    // G1 (PR #2099 external review): after a lane skip, the aim spring has not yet
    // turned to the new lane when this same tick presses fire, so the 5-shell fan
    // paints the OLD (already own-ink) lane. Hold the press (bounded 0.35 s) until
    // aimYaw aligns with the switched lane, then fire through the normal pulse path.
    if ((laneSwitched || (hasRealPaintGrid && carriedPress)) && Number.isFinite(queuedYaw)) {
      brain._pencilAimHoldYaw = queuedYaw;
      brain._pencilAimHoldT = 0;
    }
    const _curAimYaw = brain.aimYaw; // production BotBrain always provides it; absent/non-finite => aligned, no hold
    const holdActive = Number.isFinite(brain._pencilAimHoldYaw) && Number.isFinite(_curAimYaw);
    const holdErr = holdActive ? Math.abs(angleDiffRad(_curAimYaw, brain._pencilAimHoldYaw)) : 0;
    if (holdActive) brain._pencilAimHoldT = (brain._pencilAimHoldT || 0) + safeDt;
    const holdWait = holdActive && holdErr > 0.05 && (brain._pencilAimHoldT || 0) <= 0.35;
    const holdRelease = holdActive && !holdWait && canFireLoaded && cdReady && actor._prevIntent?.fire;
    // HeyDeer 4858843991: once the trigger is latched for the switched lane, a
    // pitchReady flicker must NOT release it (the runner fires the loaded rounds
    // on release, mid-turn). Keep holding while paint intent lasts (bounded by
    // the same 0.35 s), independent of pitchReady; only the pulse path above
    // (which requires pitchReady) actually discharges.
    const holdLatch = holdActive && (brain._pencilAimHoldT || 0) <= 0.35 && cdReady && paintIntent;
    const pulseReady = canFireLoaded && cdReady && readyPress(actor);
    if ((pulseReady && !holdWait) || holdRelease) {
      it.fire = true;
      it.squid = false;
      brain._pencilRoundArmed = true;
      if (hasRealPaintGrid && Number.isFinite(queuedYaw)) {
        recordChargerFiredYaw(brain, actor, queuedYaw);
        brain._chargerTargetYaw = queuedYaw;
      }
      advanceChargerFanSweep(brain, actor, tuning, cache, archetype, loadedRounds);
      brain._pencilAimHoldYaw = undefined; brain._pencilAimHoldT = 0;
      if (wantMove) {
        const hasNav = Array.isArray(brain.path) && brain.path.length > 1 && (G?.nav?.nodes?.length || 0) > 4;
        const pathScale = ctx?.suppressStrafe ? 0 : (hasNav ? getChargerPathStrafeScale(brain, G, actor, w, ctx) : 1.0);
        const strafe = effStrafeRatio * pathScale;
        if (strafe > 0) applyChargerPaintStrafe(brain, actor, dt, move, baseYaw, strafe, cache);
        if (ctx) ctx.strafeHandled = true;
      } else if (ctx?.suppressStrafe && ctx) {
        ctx.strafeHandled = true;
      }
    } else if (holdLatch) {
      // Aim still turning toward the switched lane (or pitch not yet ready):
      // keep the trigger held (no fire yet — release happens on the holdRelease
      // tick above through the pulse path).
      it.fire = true;
      it.squid = false;
    } else {
      const holdExpired = holdActive && (brain._pencilAimHoldT || 0) > 0.35;
      it.fire = false;
      // HeyDeer 4860854268: timeout with pitch still not ready must clear the
      // hold WITHOUT firing — dive this tick so the runner swallows the
      // release edge in squid form (loaded rounds are preserved, not fired
      // mid-aim). Preserve loaded magazine in kid form otherwise.
      it.squid = holdExpired && !pitchReady;
      if (holdExpired) { brain._pencilAimHoldYaw = undefined; brain._pencilAimHoldT = 0; }
    }
    if (useCorridorAim && (queuedYaw !== pitchYaw || brain._chargerTargetGroundY !== pitchSampleY || brain._chargerTargetSampleD !== pitchSampleD)) {
      targetPitch = computeChargerLanePitch(brain, G, actor, tuning, ctx, useCorridorAim, isTarget6, isTarget7, isV2Long, queuedYaw);
    }
    return useCorridorAim ? makeChargerTurfAimOut(brain, queuedYaw, targetPitch) : null;
  }
  if (isPencil && loadedRounds === 0) {
    if (brain._pencilLastRounds !== undefined && !wr?.charging) {
      brain._pencilQueueLen = 0;
      brain._pencilQueueIdx = 0;
    }
    brain._pencilLastRounds = undefined;
    brain._pencilRoundArmed = false;
    brain._pencilAimHoldYaw = undefined; brain._pencilAimHoldT = 0;
  }

  // 5. Post-shot cooldown on own ink: brief squid dip speeds repositioning & starts ink regen
  const cd = wr?.cooldown || 0;
  if (cd > 1e-6) {
    it.fire = false;
    const legacyPostShotLock = isStdPair && !w?.catalogRecord && (wr?.s3ChargerPostShot || 0) > 1e-6;
    // Keeper taps have a six-frame recovery: diving on an active paint
    // lane only pays the emerge delay for the next tap. A real refill
    // was already handled above; leave transit and existing dives alone.
    const keeperTap = archetype === 'keeper' && wantPaintNow && pitchReady &&
      actor.form === 'kid' && safeInk >= tuning.swimRefillFloor && cd <= 6 / 60 + 1e-6;
    if (!legacyPostShotLock && !keeperTap && cd >= tuning.postShotSwimMinCd && onOwnInk && wantMove && !coolerPending) {
      it.squid = true;
    }
    return useCorridorAim ? makeChargerTurfAimOut(brain, brain._chargerTargetYaw, targetPitch) : null;
  }

  // 5b. Snipewriter off-ink recovery bridge: if ink is below 48% on unpainted ground (real arena),
  //     fire 1 instant 0.02 tap (2.1% ink) to create own ink underfoot and immediately dive-recover
  //     instead of walking idle in kid form waiting for passive regen.
  if (isPencil && hasRealPaintGrid && !onOwnInk && loadedRounds === 0 && pitchReady && (brain._pencilBridgeCd || 0) <= 1e-6 && safeInk < pencilStartMin && safeInk > 0.14) {
    it.fire = true;
    it.squid = false;
    brain._chargerActiveTargetCharge = 0.02;
    brain._chargerFullHoldT = 0;
    brain._pencilBridgeCd = 0.95;
    return useCorridorAim ? makeChargerTurfAimOut(brain, brain._chargerTargetYaw, targetPitch) : null;
  }

  // 5c. V2 wall-blocked escape: only if all 5 corridor rays are nose-to-wall (<3.5m),
  //     swim out to an open sightline instead of wasting shots into walls.
  if (isV2Long && brain._chargerCorridorBlocked && onOwnInk && wantMove && !coolerPending) {
    it.fire = false;
    it.squid = true;
    return null;
  }

  // 5d. Lane advance (塗り進み): when the floor ahead on the route is already own ink, swim
  //     through it to the paint frontier instead of starting the next charge in place, where
  //     the charge walk keeps the bot in the territory its earlier lines already covered.
  //     Capped so a fully painted route still gets a shot every ~1.6 s.
  if ((brain._chargerAdvanceLockT || 0) > 0) brain._chargerAdvanceLockT = Math.max(0, brain._chargerAdvanceLockT - safeDt);
  const aheadOwn = cache && Number.isFinite(cache.nearOwn) && cache.nearOwn >= 0.72;
  if (!isPencil && !isRanked && !(G?.match?.time > 0 && G.match.time <= 6.5) && onOwnInk && wantMove && !coolerPending && loadedRounds === 0 &&
      aheadOwn && (brain._chargerAdvanceLockT || 0) <= 0) {
    brain._chargerAdvanceT = (brain._chargerAdvanceT || 0) + safeDt;
    if (brain._chargerAdvanceT < 1.1) {
      it.fire = false;
      it.squid = true;
      return useCorridorAim ? makeChargerTurfAimOut(brain, brain._chargerTargetYaw, targetPitch) : null;
    }
    brain._chargerAdvanceT = 0;
    brain._chargerAdvanceLockT = 0.5;
  } else if (!aheadOwn || !onOwnInk) {
    brain._chargerAdvanceT = 0;
  }

  // 6. Start next paint charge cycle when pitch is validated and turf needs paint
  //    Snipewriter full charge costs 37.5% ink; require >= pencilStartMin (0.40..0.42) so charge never drops below 12% hard refill.
  const canStartPencil = !isPencil || safeInk >= pencilStartMin;
  const longMoveFallback = isLongFamily && wantMove && safeInk > 0.28 && (cache ? (cache.effOwn < 0.62 || cache.effEnemy > 0.08) : false);
  if (pitchReady && canStartPencil && (wantPaintNow || longMoveFallback)) {
    it.fire = true;
    it.squid = false;
    brain._chargerActiveTargetCharge = targetCharge;
    brain._chargerFullHoldT = 0;
    if (wantMove) {
      const hasNav = Array.isArray(brain.path) && brain.path.length > 1 && (G?.nav?.nodes?.length || 0) > 4;
      const pathScale = ctx?.suppressStrafe ? 0 : (hasNav ? getChargerPathStrafeScale(brain, G, actor, w, ctx) : 1.0);
      const strafe = effStrafeRatio * pathScale;
      if (strafe > 0) applyChargerPaintStrafe(brain, actor, dt, move, baseYaw, strafe, cache);
      if (ctx) ctx.strafeHandled = true;
    } else if (ctx?.suppressStrafe && ctx) {
      ctx.strafeHandled = true;
    }
    return useCorridorAim ? makeChargerTurfAimOut(brain, brain._chargerTargetYaw, targetPitch) : null;
  } else if (!wantPaintNow && onOwnInk && wantMove && !coolerPending) {
    // Already painted sector: swim quickly to the next unpainted zone
    it.fire = false;
    it.squid = true;
  }
  return null;
}

/**
 * Reusable zero-allocation aim output helper.
 */
function writeAimOut(brain, idealYaw, idealPitch, wantYaw, wantPitch, blend) {
  if (!Number.isFinite(idealYaw) || !Number.isFinite(idealPitch) || !Number.isFinite(wantYaw) || !Number.isFinite(wantPitch)) {
    return null;
  }
  const out = brain._chargerAimOut || (brain._chargerAimOut = { wantYaw: 0, wantPitch: 0 });
  let dy = wantYaw - idealYaw;
  if (dy > Math.PI) dy -= Math.PI * 2;
  else if (dy < -Math.PI) dy += Math.PI * 2;
  out.wantYaw = idealYaw + dy * blend;
  out.wantPitch = idealPitch + (wantPitch - idealPitch) * blend;
  return out;
}

// Archetype laser-hide (pre-aim offset) and drag-flick onset during charge build-up.
// Zero on quick/keeper/bamboo (close-mid/fast/keep chargers); early flickStart on
// standard/long/scoped/pencil so the aim spring settles cleanly before bodyGate.
const CHARGER_LASER_HIDE = Object.freeze({
  standard:      Object.freeze({ yaw: 0.06, pitch: -0.01,  flickStart: 0.50 }),
  standardScope: Object.freeze({ yaw: 0.07, pitch: -0.015, flickStart: 0.58 }),
  long:          Object.freeze({ yaw: 0.12, pitch: -0.02,  flickStart: 0.65 }),
  longScope:     Object.freeze({ yaw: 0.07, pitch: -0.015, flickStart: 0.62 }),
  quick:         Object.freeze({ yaw: 0,    pitch: 0,      flickStart: 1.0  }),
  keeper:        Object.freeze({ yaw: 0,    pitch: 0,      flickStart: 1.0  }),
  bamboo:        Object.freeze({ yaw: 0,    pitch: 0,      flickStart: 1.0  }),
  pencil:        Object.freeze({ yaw: 0.06, pitch: -0.01,  flickStart: 0.55 }),
});

/**
 * Human-like charger combat aim: replaces bots.js's slow periodic sine-wave
 * metronome with perceptual tracking lag, velocity-change lag (natural overshoot
 * on squid/strafe jukes), damped flick settling, physiological micro-tremor, and
 * optional charge-phase laser-hiding -> drag-flick. Strictly scales with brain.diff
 * and falls back to legacy writeAimOut on bare unit-test mocks without brain.diff.
 */
function writeChargerHumanAim(brain, actor, dt, idealYaw, idealPitch, wantYaw, wantPitch, blend, archetype, allowHide, chargeVal) {
  if (!Number.isFinite(idealYaw) || !Number.isFinite(idealPitch) || !Number.isFinite(wantYaw) || !Number.isFinite(wantPitch)) {
    return null;
  }
  const diff = brain?.diff;
  if (!diff || !Number.isFinite(diff.aimError)) {
    return writeAimOut(brain, idealYaw, idealPitch, wantYaw, wantPitch, blend);
  }
  const safeDt = dt > 0 && dt < 0.5 ? dt : 1 / 60;
  const nowT = Number.isFinite(brain.t) ? brain.t : NaN;
  const elapsed = Number.isFinite(nowT) && Number.isFinite(brain._chAimLastT) ? nowT - brain._chAimLastT : NaN;
  const gapDt = Number.isFinite(brain._chAimGapT) && brain._chAimGapT > safeDt ? brain._chAimGapT : safeDt;
  const obsDt = Number.isFinite(elapsed) && elapsed > gapDt ? elapsed : gapDt;
  const obsGap = (Number.isFinite(elapsed) && elapsed < -1e-6) || obsDt > Math.max(safeDt * 2.5, 0.12);
  brain._chAimGapT = 0;
  if (Number.isFinite(nowT)) brain._chAimLastT = nowT;

  const e = Math.max(0.01, Math.min(0.25, diff.aimError));
  const r = Math.max(0.08, Math.min(1.0, Number.isFinite(diff.reaction) ? diff.reaction : 0.32));
  const om = Math.max(4, Math.min(30, Number.isFinite(diff.aimOmega) ? diff.aimOmega : 13));
  const curTarget = brain.target;
  const bigJump = Number.isFinite(brain._chPrevIdealYaw) && Math.abs(angleDiffRad(idealYaw, brain._chPrevIdealYaw)) > 0.8;

  if (brain._chAimTarget !== curTarget || !Number.isFinite(brain._chTrackYaw) || !Number.isFinite(brain._chTrackPitch) || bigJump || obsGap) {
    brain._chAimTarget = curTarget;
    brain._chTrackYaw = idealYaw;
    brain._chTrackPitch = idealPitch;
    brain._chPrevIdealYaw = idealYaw;
    brain._chPrevIdealPitch = idealPitch;
    brain._chVelYaw = 0;
    brain._chVelPitch = 0;
  }

  // 1. Perceptual target tracking (dt-invariant exponential lag)
  const stepDt = obsGap ? safeDt : obsDt;
  const tauTrack = 0.10 * r;
  const aTrack = 1 - Math.exp(-stepDt / Math.max(0.008, tauTrack));
  brain._chTrackYaw = wrapAngleRad(brain._chTrackYaw + aTrack * angleDiffRad(idealYaw, brain._chTrackYaw));
  brain._chTrackPitch = brain._chTrackPitch + aTrack * (idealPitch - brain._chTrackPitch);

  // 2. Lagged angular-velocity estimation & partial lead (creates human juke overshoot
  // while keeping spring-lag compensation intact; suppresses pitch over-lead on jump-charge hops)
  const rawVy = Math.max(-1.8, Math.min(1.8, angleDiffRad(idealYaw, brain._chPrevIdealYaw) / stepDt));
  const rawVp = Math.max(-1.4, Math.min(1.4, (idealPitch - brain._chPrevIdealPitch) / stepDt));
  const tauVel = Math.max(0.06, 0.28 * r);
  const aVel = 1 - Math.exp(-stepDt / tauVel);
  brain._chVelYaw = (Number.isFinite(brain._chVelYaw) ? brain._chVelYaw : 0) + aVel * (rawVy - (Number.isFinite(brain._chVelYaw) ? brain._chVelYaw : 0));
  brain._chVelPitch = (Number.isFinite(brain._chVelPitch) ? brain._chVelPitch : 0) + aVel * (rawVp - (Number.isFinite(brain._chVelPitch) ? brain._chVelPitch : 0));
  brain._chPrevIdealYaw = idealYaw;
  brain._chPrevIdealPitch = idealPitch;

  const kLead = Math.max(0.15, Math.min(0.75, 0.85 - 5.0 * e));
  const tLead = kLead * (tauTrack + 2.0 / om);

  // 3. Damped flick / acquisition settling (reuses bots.js acqT/acqSign)
  const tauAcq = Math.max(0.12, 0.90 * r);
  const acq = Math.exp(-(Number.isFinite(brain.acqT) ? brain.acqT : 9) / tauAcq);
  const acqY = 2.4 * e * blend * acq * (Number.isFinite(brain.acqSignY) ? brain.acqSignY : 0);
  const acqP = 1.6 * 0.6 * e * blend * acq * (Number.isFinite(brain.acqSignP) ? brain.acqSignP : 0);

  // 4. Deterministic per-charge hold bias + subtle physiological micro-tremor
  const chargingNow = Boolean(actor?.weaponRunner?.charging);
  if (chargingNow && !brain._chWasCharging) {
    const idx = ((brain._chShotIdx || 0) + 1) | 0;
    brain._chShotIdx = idx;
    const aid = Number.isFinite(actor?.id) ? actor.id : 1;
    const uy = Math.sin(aid * 12.9898 + idx * 78.233);
    const up = Math.cos(aid * 39.346 + idx * 11.135);
    brain._chBiasYaw = 0.18 * e * blend * uy;
    brain._chBiasPitch = 0.12 * e * blend * up;
    // Tuck laser toward strafe side or behind target motion so flick drags smoothly with motion
    const velSign = Math.abs(brain._chVelYaw) > 0.08 ? -Math.sign(brain._chVelYaw) : (brain.strafeS >= 0 ? 1 : -1);
    brain._chHideSign = velSign || 1;
  }
  brain._chWasCharging = chargingNow;

  const t = Number.isFinite(brain.t) ? brain.t : 0;
  const ph1 = Number.isFinite(brain.ph1) ? brain.ph1 : 0;
  const ph2 = Number.isFinite(brain.ph2) ? brain.ph2 : 0;
  const wy = 0.6 * Math.sin(4.3 * t + ph1) + 0.4 * Math.sin(7.1 * t + ph2);
  const wp = 0.6 * Math.sin(5.1 * t + ph2) + 0.4 * Math.sin(8.3 * t + ph1);
  const tremY = 0.22 * e * blend * wy;
  const tremP = 0.14 * e * blend * wp;

  // 5. Subtle laser-hide only when pre-aiming at long range (disabled in close/mid fights)
  let hideY = 0;
  let hideP = 0;
  if (allowHide && chargingNow) {
    const cfg = CHARGER_LASER_HIDE[archetype];
    if (cfg && cfg.yaw > 0 && chargeVal < cfg.flickStart) {
      const remain = Math.max(0, Math.min(1, (cfg.flickStart - chargeVal) / Math.max(0.15, cfg.flickStart * 0.35)));
      hideY = cfg.yaw * 0.5 * remain * (brain._chHideSign || 1);
      hideP = cfg.pitch * 0.5 * remain;
    }
  }

  const out = brain._chargerAimOut || (brain._chargerAimOut = { wantYaw: 0, wantPitch: 0 });
  const finalYaw = wrapAngleRad(
    brain._chTrackYaw + tLead * brain._chVelYaw + acqY + (brain._chBiasYaw || 0) + tremY + hideY
  );
  const pitchLeadScale = actor?.grounded === false ? 0.0 : 0.7;
  const finalPitch = Math.max(-1.1, Math.min(1.0,
    brain._chTrackPitch + pitchLeadScale * tLead * brain._chVelPitch + acqP + (brain._chBiasPitch || 0) + tremP + hideP
  ));
  if (!Number.isFinite(finalYaw) || !Number.isFinite(finalPitch)) {
    return writeAimOut(brain, idealYaw, idealPitch, wantYaw, wantPitch, blend);
  }
  out.wantYaw = finalYaw;
  out.wantPitch = finalPitch;
  return out;
}

// Anchor chargers (2026-12-11, weak-weapon combat follow-up): lane watch.
// When the target breaks line of sight, bots.js walks to its last seen spot (path to
// lastSeenPos) and the charger meets the enemy at the corner uncharged: in the 1v1
// duel baseline (scripts/benchmarks/bot-duel-1v1.mjs, depot, main 7a502bf) these
// weapons took a median 1.0-1.6 s from contact to their first shot (Splattershot
// 0.1-0.3 s) and the opponent struck first in 27-28 of 30 deaths each. A charger
// player instead keeps a charge on the lane and lets the enemy come into the line.
// Component ablation (8 seeds x both sides, every other change kept): removing this
// lane watch cost Splat Charger -0.17 and Splatterscope -0.13 K/D. The other anchor
// ideas tried with it (forced full charges, reach-based break-off, scope-rush and
// reaction-dive gating) did not help or hurt and were dropped; see
// reports/inkwave-bot-weapon-duel-20261211.md.
export const ANCHOR_CHARGER_IDS = Object.freeze(new Set([
  'charger',
  'charger_scope',
  's3-charger-normalscope',
  's3-charger-long',
  's3-charger-longscope',
  's3-charger-pencil',
]));
// The target stays assigned for 2.5 s after LOS breaks (bots.js _perceive).
const ANCHOR_HOLD_MAX_LOST = 2.4;
// Enough ink to finish a full charge (E-liter full charge costs 25%).
const ANCHOR_HOLD_MIN_INK = 0.3;

/**
 * Lane watch: the target broke line of sight a moment ago. Hold (or build) a full
 * charge aimed at the last seen spot instead of walking into the corner. Uses only
 * lastSeenPos (ctx.dist/dx/dz come from the ghost), timers and own state.
 */
export function chargerAnchorHoldWanted(brain, actor, ctx) {
  if (!brain || !actor || !ctx || !ANCHOR_CHARGER_IDS.has(actor.weapon?.id)) return false;
  if (!brain.target || !brain.hasLastSeen) return false;
  if ((brain.seeTimer || 0) > 1 + 1e-9) return false;
  if ((brain.lostTimer || 0) > ANCHOR_HOLD_MAX_LOST) return false;
  const wr = actor.weaponRunner;
  if (!wr || actor.climbing || actor.alive === false) return false;
  if ((wr.catalogState?.rounds || 0) > 0) return false;
  const inkFrac = Number.isFinite(ctx.inkFrac) ? ctx.inkFrac : 0;
  if (!wr.charging && inkFrac < ANCHOR_HOLD_MIN_INK) return false;
  if (wr.charging && inkFrac <= 0.06) return false;
  const dist = Number.isFinite(ctx.dist) ? ctx.dist : 0;
  const reach = REAL_CHARGER_REACH[actor.weapon.id] || actor.weapon.rangeMax || 24;
  return dist > 2.5 && dist <= reach * 1.05;
}

function applyChargerAnchorHold(brain, actor, dt, move, ctx, tuning) {
  const it = actor.intent;
  const wr = actor.weaponRunner;
  it.squid = false;
  it.fire = true;               // build the charge, then keep holding it
  brain._weakChargeHold = 0;
  const dist = Number.isFinite(ctx.dist) ? ctx.dist : 0;
  const safeDist = Math.max(dist, 0.01);
  const nx = (Number.isFinite(ctx.dx) ? ctx.dx : 0) / safeDist;
  const nz = (Number.isFinite(ctx.dz) ? ctx.dz : 0) / safeDist;
  if (move && typeof move.set === 'function') {
    // Watch from outside the remembered weapon's reach; never step toward the corner.
    const holdDist = Math.max(botThreatReach(brain) + 1.5, 8.0);
    const nearWater = typeof brain._nearWater === 'function' && brain._nearWater(actor, 2.0);
    const side = brain.strafeS || (((actor.id || 0) & 1) === 0 ? 0.4 : -0.4);
    if (dist < holdDist && !nearWater) {
      const mvx = -nx * 0.92 - nz * side * 0.3;
      const mvz = -nz * 0.92 + nx * side * 0.3;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
    } else {
      move.set(-nz * side * 0.35, 0, nx * side * 0.35);
    }
    if (wr.charging && typeof move.multiplyScalar === 'function') move.multiplyScalar(Math.max(tuning.chargeMoveScale, 0.5));
  }
  return writeAimOut(brain, ctx.idealYaw, ctx.idealPitch, ctx.wantYaw, ctx.wantPitch, tuning.aimBlend);
}

/**
 * Charger-specific combat AI controller.
 * Drop-in compatible with `botWeakWeaponCombat` signature & contract.
 * Zero per-frame heap allocations; differentiates all 8 Splatoon 3 Charger archetypes authentically.
 *
 * @param {object} brain
 * @param {object} G
 * @param {object} actor
 * @param {number} dt
 * @param {object} move
 * @param {{
 *   family?: string,
 *   dist: number,
 *   range: number,
 *   dx: number,
 *   dz: number,
 *   enemyVisible: boolean,
 *   aimed: boolean,
 *   off: number,
 *   inkFrac: number,
 *   idealYaw: number,
 *   idealPitch: number,
 *   wantYaw: number,
 *   wantPitch: number
 * }} ctx
 * @returns {{ wantYaw: number, wantPitch: number } | null}
 */
// If a moving opponent cannot be tracked, use an already-paid round on a
// verified paintable floor point instead of holding ZR indefinitely or firing blind.
// A fixed world point lets the ordinary aim spring settle without changing its rate.
// Scratch state for pencilRecoveryPaintAim (hot path: no per-call closures or objects).
const _pencilPaintDeltas = Object.freeze([0, -0.55, 0.55]);
const _pencilPaintAim = { x: 0, z: 0, yaw: 0, pitch: 0 };
function samplePencilPaintPoint(level, paint, rayOwner, team, px, py, pz, x, z, out) {
  const gy = level.groundHeight(x,z,py+1.0);
  if (!Number.isFinite(gy) || gy < py-1.5 || gy > py+0.5) return null;
  const dx=x-px, dz=z-pz, dy=gy+0.10-(py+1.1);
  const flat=Math.hypot(dx,dz), len=Math.hypot(flat,dy);
  if (flat<4 || flat>15 || !Number.isFinite(len)) return null;
  const st=paint.regionStats(x,gy,z,1.1,team,_scanStats);
  if (!st || !(st.n>0) || (st.own??1)>=0.85) return null;
  _rayOrigin.x=px; _rayOrigin.y=py+1.1; _rayOrigin.z=pz;
  _rayDir.x=dx/len; _rayDir.y=dy/len; _rayDir.z=dz/len;
  _rayHit.hit=false; _rayHit.dist=0;
  const hit=rayOwner.raycast(_rayOrigin,_rayDir,len,_rayHit,true);
  if (hit?.hit && (!Number.isFinite(hit.dist) || hit.dist < len-0.35)) return null;
  out.x=x; out.z=z; out.yaw=Math.atan2(dx,dz); out.pitch=Math.atan2(dy,flat);
  return out;
}
function pencilRecoveryPaintAim(brain, G, actor, cdReady) {
  const level = G?.level;
  const paint = G?.paint;
  const rayOwner = typeof G?.physics?.raycast === 'function' ? G.physics :
    (typeof level?.raycast === 'function' ? level : null);
  const yawNow = Number.isFinite(brain.aimYaw) ? brain.aimYaw : actor.aimYaw;
  const pitchNow = Number.isFinite(brain.aimPitch) ? brain.aimPitch : actor.aimPitch;
  if (!actor.grounded || !actor.pos || !Number.isFinite(yawNow) || !Number.isFinite(pitchNow) ||
      typeof level?.groundHeight !== 'function' || typeof paint?.regionStats !== 'function' || !rayOwner) return null;
  const {x:px, y:py, z:pz} = actor.pos;
  const team = actor.team ?? 0;
  let lane=brain._pencilCombatPaintPoint;
  let aim=lane ? samplePencilPaintPoint(level,paint,rayOwner,team,px,py,pz,lane.x,lane.z,_pencilPaintAim) : null;
  if (!aim) {
    brain._pencilCombatPaintPoint=null;
    for (let i = 0; i < _pencilPaintDeltas.length; i++) {
      const yaw=yawNow+_pencilPaintDeltas[i];
      aim=samplePencilPaintPoint(level,paint,rayOwner,team,px,py,pz,px+Math.sin(yaw)*9,pz+Math.cos(yaw)*9,_pencilPaintAim);
      if (aim) {
        // Per-brain buffer: the remembered lane outlives this call, so it cannot be shared scratch.
        const point = brain._pencilCombatPaintPointBuf || (brain._pencilCombatPaintPointBuf = { x: 0, z: 0 });
        point.x = aim.x; point.z = aim.z;
        brain._pencilCombatPaintPoint = point;
        break;
      }
    }
  }
  if (!aim) return null;
  actor.intent.squid=false;
  const settled=Math.abs(angleDiffRad(yawNow,aim.yaw))<=0.035 && Math.abs(pitchNow-aim.pitch)<=0.025;
  actor.intent.fire=!(settled && cdReady);
  if (!actor.intent.fire) {
    brain._pencilCombatHoldT=0;
    brain._pencilCombatPaintPoint=null;
    // Latch the discharge in brain-owned state: the falling-edge hold below
    // must not re-hold the next loaded round on a stale _prevIntent edge.
    // (Engine _prevIntent clears next tick; this latch makes the brain's own
    // discharge edge explicit and is cleared when aim settles or rounds end.)
    brain._pencilCombatDischarged=true;
  }
  return makeChargerTurfAimOut(brain,aim.yaw,aim.pitch);
}


// Body-fit release gate for lethal charges (2026-12-15).
// A charger shot hits only when the line passes within the target's hurt radius
// plus the shot's own player radius (player-hurtbox.mjs; ~0.35 + 0.11..0.24 m for a
// standing target). The generic angular tolerance below has a 0.032 rad floor
// (0.64 m at 20 m) and a timed 2.2x fallback, so a lethal charge was often spent
// on a near miss. In Splatoon 3 a charger player holds the finished charge until
// the reticle sits on the body; a full charge does not decay while held.
// Same idea as the Tri-Stringer experiment of 2026-12-15 (hit 37%->49%).
export const CHARGER_BODY_GATE_MIN_CHARGE = 0.7;
export const CHARGER_BODY_GATE_MAX_WAIT = 0.9;
const CHARGER_BODY_GATE_LATERAL_SCALE = 0.85;

// Hurt shapes measured from the target's feet (profile.json): kid capsule r .35,
// height 1.65; squid sphere r .675 (centre .675). bots.js aims at feet+.85 (kid)
// and feet+.30 (squid), so the aim point is not the squid sphere's centre.
const CHARGER_BODY_GATE_KID = { r: 0.35, h: 1.65, aimH: 0.85 };
const CHARGER_BODY_GATE_SQUID = { r: 0.675, h: 1.35, aimH: 0.30 };

export function chargerShotFitsBody(brain, actor, ctx, dist) {
  const yawNow = Number.isFinite(brain?.aimYaw) ? brain.aimYaw : actor?.aimYaw;
  const pitchNow = Number.isFinite(brain?.aimPitch) ? brain.aimPitch : actor?.aimPitch;
  const idealYaw = ctx?.idealYaw, idealPitch = ctx?.idealPitch;
  const tgt = typeof brain._trackedTarget === 'function' ? brain._trackedTarget() : brain.target;
  const body = tgt?.form === 'squid' ? CHARGER_BODY_GATE_SQUID : CHARGER_BODY_GATE_KID;
  const shotR = actor?.weapon?.catalogRecord?.parameters?.CollisionParam?.InitRadiusForPlayer;
  const hitR = (body.r + (Number.isFinite(shotR) ? shotR : 0.125)) * CHARGER_BODY_GATE_LATERAL_SCALE;
  // dist is the horizontal distance to the target.
  const flat = Math.max(Number.isFinite(dist) ? dist : 0, 1.0);
  if (!Number.isFinite(yawNow) || !Number.isFinite(pitchNow) || !Number.isFinite(idealYaw) || !Number.isFinite(idealPitch)) {
    // No live aim on the brain (stand-alone callers): judge the combined aim offset instead.
    const range3d = flat / Math.max(0.3, Math.cos(Number.isFinite(idealPitch) ? idealPitch : 0));
    return Number.isFinite(ctx?.off) && ctx.off * range3d <= hitR;
  }
  // Where the aim ray crosses the target's position: yaw error is horizontal, so it
  // scales with the horizontal distance; the pitch error moves the ray's height.
  const lateral = Math.abs(angleDiffRad(yawNow, idealYaw)) * flat;
  const clampP = (v) => Math.max(-1.4, Math.min(1.4, v));
  const rayH = body.aimH + (Math.tan(clampP(pitchNow)) - Math.tan(clampP(idealPitch))) * flat;
  // Nearest point of the hurt shape's axis (feet+r .. feet+h-r) to the ray.
  const axisLo = body.r, axisHi = Math.max(body.r, body.h - body.r);
  const vertical = rayH - Math.max(axisLo, Math.min(axisHi, rayH));
  return Math.hypot(lateral, vertical) <= hitR;
}

export function applyChargerCombat(brain, G, actor, dt, move, ctx) {
  const it = actor?.intent;
  const wr = actor?.weaponRunner;
  if (!brain || !it || !wr || !ctx) return null;
  syncChargerLifeState(brain, actor);
  // R3 M-1: the G1 lane hold is turf-aim state whose timer only advances inside
  // the turf block. Entering combat abandons it so a stale hold cannot delay
  // the first paint shot after combat (death/life resets clear it as well).
  brain._pencilAimHoldYaw = undefined;
  brain._pencilAimHoldT = 0;
  if (actor.alive === false) return null;
  const safeDt = dt > 0 && dt < 0.5 ? dt : 1 / 60;
  if (!wr.charging) brain._chWasCharging = false;
  brain._chAimGapT = Math.min(1.0, (brain._chAimGapT || 0) + safeDt);
  if (actor.superJumpState || !specialAllowsMain(actor) || actor.climbing) return null;
  if (it.sub || it.special) {
    it.fire = false;
    return null;
  }

  const w = actor.weapon;
  const archetype = resolveCachedArchetype(brain, w);
  const tuning = CHARGER_COMBAT_TUNING[archetype] || CHARGER_COMBAT_TUNING.standard;
  const canKeep = supportsChargeKeep(w, archetype);

  const dist = Number.isFinite(ctx.dist) ? ctx.dist : 0;
  const range = Number.isFinite(ctx.range) && ctx.range > 0 ? ctx.range : (w?.rangeMax || w?.range || 22);
  const dx = Number.isFinite(ctx.dx) ? ctx.dx : 0;
  const dz = Number.isFinite(ctx.dz) ? ctx.dz : 0;
  const enemyVisible = Boolean(ctx.enemyVisible);
  const aimed = Boolean(ctx.aimed);
  const off = Number.isFinite(ctx.off) ? ctx.off : 0;
  const inkFrac = Number.isFinite(ctx.inkFrac) ? ctx.inkFrac : 1;
  const idealYaw = ctx.idealYaw;
  const idealPitch = ctx.idealPitch;
  const wantYaw = ctx.wantYaw;
  const wantPitch = ctx.wantPitch;
  const chargeVal = Number.isFinite(wr.charge) ? wr.charge : 0;

  const safeDist = Math.max(dist, 0.01);
  const nx = dx / safeDist;
  const nz = dz / safeDist;
  const onOwnInk = actor.groundTeam === 1;
  const isPencil = archetype === 'pencil';
  if (isPencil) {
    // Combat may consume or reload the entire magazine between turf updates.
    // Invalidate the old paint fan even when the new magazine has equal rounds.
    brain._pencilQueueLen = 0;
    brain._pencilQueueIdx = 0;
    brain._pencilLastRounds = undefined;
    brain._pencilRoundArmed = false;
  }
  const isW1Target = archetype === 'standardScope' || archetype === 'long' || archetype === 'longScope';
  const isV2Long = (isW1Target || archetype === 'standard') && (!w?.id || LONG_CHARGER_V2_IDS.has(w.id));
  const isLongPair = archetype === 'long' || archetype === 'longScope';
  const effRange = (isV2Long || w?.id === 's3-charger-long' || isPencil) && w?.id && REAL_CHARGER_REACH[w.id]
    ? Math.max(range, REAL_CHARGER_REACH[w.id])
    : range;
  const inThreatRange = isLongPair ? dist <= effRange : dist < effRange * 1.12;
  const isTarget6 = isW1Target || archetype === 'standard' || archetype === 'bamboo' || isPencil;
  const loadedRounds = isPencil ? (wr.catalogState?.rounds || 0) : 0;
  const hasStoredCharge = Boolean(wr.s3Stored || wr.catalogState?.stored);

  // Decay archetype timers (Bamboozler 2-tap window, W1 2-tap finish window & Squiffer jump-charge cadence)
  if ((brain._bambooComboT || 0) > 0) {
    brain._bambooComboT = Math.max(0, brain._bambooComboT - safeDt);
  }
  if ((brain._chargerFinishT || 0) > 0) {
    brain._chargerFinishT = Math.max(0, brain._chargerFinishT - safeDt);
  }
  if ((brain._chargerJumpCd || 0) > 0) {
    brain._chargerJumpCd = Math.max(0, brain._chargerJumpCd - safeDt);
  }

  // Respect release-hold / catalog tap-pending / cancel-swim recovery locks
  if (wr.s3ReleaseHold || (Boolean(w?.id && REAL_CHARGER_REACH[w.id]) && wr.catalogState?.pending)) {
    it.fire = false;
    it.squid = false;
    return null;
  }
  if ((wr.s3ChargerCancelSwimRemaining || 0) > 1e-6) {
    it.fire = false;
    return null;
  }

  // 0. Active Charge Keep continuation (wr.charging becomes false once stored in s3Stored / catalogState.stored)
  if (hasStoredCharge && canKeep) {
    const lost = brain.lostTimer || 0;
    if (enemyVisible && inThreatRange) {
      // Pop out of squid to surface and unleash the stored charge
      it.squid = false;
      it.fire = true;
      return writeChargerHumanAim(brain, actor, safeDt, idealYaw, idealPitch, wantYaw, wantPitch, tuning.aimBlend, archetype, false, chargeVal);
    }
    if (onOwnInk && inkFrac > 0.12 && ((!enemyVisible && lost <= tuning.keepMaxLost) || (enemyVisible && !inThreatRange))) {
      it.fire = true;
      it.squid = true;
      if (archetype === 'keeper' && !enemyVisible && move && typeof move.set === 'function') {
        const side = brain.strafeS || (((actor.id || 0) & 1) === 0 ? 0.8 : -0.8);
        const mvx = nx * 0.35 - nz * side * 0.90;
        const mvz = nz * 0.35 + nx * side * 0.90;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      }
      return null;
    }
    // Keep expired or off own ink: surface with fire=true for catalog stored consumption (or cancel s3Stored)
    it.squid = false;
    it.fire = Boolean(wr.catalogState?.stored);
    brain._weakChargeHold = 0;
    return null;
  }

  // 1. Snipewriter 5H loaded magazine: fire buffered 68-dmg rounds (0 ink cost) with steady kiting & magazine preservation
  if (isPencil && loadedRounds > 0) {
    const pencilVisible=enemyVisible && (brain.seeTimer===undefined || brain.seeTimer>1+1e-9) && !(typeof brain._targetHidden==='function' && brain._targetHidden());
    if (pencilVisible && inThreatRange) {
      const tightTol = Math.max(0.045, Math.atan2(0.55, Math.max(dist, 2.0)));
      const cdReady = (wr.cooldown || 0) <= 1e-6;
      // Normal difficulty: a loaded round also waits out the reaction to a (re)sighted target; a press
      // already held is kept held so its falling edge does not fire the round early (bot-aim-humanize.mjs).
      const reactHold = botHoldForReaction(brain);
      if (reactHold && actor._prevIntent?.fire && !brain._pencilCombatDischarged) {
        it.fire = true;
        it.squid = false;
      } else if (cdReady && (aimed || off <= tightTol * 1.8) && !reactHold && readyPress(actor)) {
        it.fire = true;
        it.squid = false;
        brain._pencilCombatHoldT = 0;
        brain._pencilCombatDischarged = false;
      } else if (actor._prevIntent?.fire && off > tightTol * 1.8 && !brain._pencilCombatDischarged) {
        // A falling edge consumes a loaded round. Do not release merely
        // because a timer expired while the aim is still off target.
        brain._pencilCombatHoldT = Math.min(0.65,(brain._pencilCombatHoldT || 0) + safeDt);
        it.fire = true;
        it.squid = false;
      } else {
        brain._pencilCombatHoldT = 0;
        it.fire = false;
        it.squid = false;
      }
      // If tracking cannot settle, recover distance instead of wasting a paid
      // round or continuing to circle at point-blank range. Keep the native
      // route owner when it has the move, and do not back into water.
      if (brain._pencilCombatHoldT >= 0.65 && actor._prevIntent?.fire && off > tightTol * 1.8) {
        const paintAim = pencilRecoveryPaintAim(brain,G,actor,cdReady);
        if (paintAim) return paintAim;
      } else {
        brain._pencilCombatPaintPoint = null;
      }
      const reacquire = brain._pencilCombatHoldT >= 0.18 && off > tightTol * 1.8;
      const preserveNav = ctx.preserveMove || (Array.isArray(brain.path) && brain.pi < brain.path.length && brain._combatDirectTarget !== brain.target);
      if (reacquire && move && typeof move.set === 'function' && !preserveNav &&
          dist < effRange * 0.86 && !(typeof brain._nearWater === 'function' && brain._nearWater(actor,2.0))) {
        move.set(-nx,0,-nz);
      } else if (!reacquire && move && typeof move.set === 'function' && dist < effRange * tuning.retreatRangeRatio) {
        const side = brain.strafeS || 0.6;
        const mvx = -nx * 0.78 - nz * side * 0.62;
        const mvz = -nz * 0.78 + nx * side * 0.62;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      }
      return writeChargerHumanAim(brain, actor, safeDt, idealYaw, idealPitch, wantYaw, wantPitch, tuning.aimBlend, archetype, false, 1);
    }
    brain._pencilCombatHoldT = 0;
    brain._pencilCombatPaintPoint = null;
    // A loaded R-PEN fires on release. Expiring the short stance hold is
    // not permission to shoot at a remembered point. Keep the trigger
    // unchanged until reacquisition or a new action owner. While a Normal Bot still reacts to a
    // (re)sighted target out of threat range, a held press stays held too (bot-aim-humanize.mjs).
    if (!pencilVisible || botHoldForReaction(brain)) {
      it.fire = Boolean(actor._prevIntent?.fire || wr.catalogState?.pressed);
      if ((brain.lostTimer || 0) <= tuning.loadedHoldLostMax) it.squid = false;
    }
    return null;
  }
  if (isPencil) { brain._pencilCombatHoldT = 0; brain._pencilCombatPaintPoint = null; brain._pencilCombatDischarged = false; }

  const clearLos = enemyVisible && (brain.seeTimer === undefined || brain.seeTimer > 1 + 1e-9);
  const preMax = isLongPair ? 1.05 : 1.16;
  const preBand = (isV2Long || isLongPair) && clearLos && !inThreatRange &&
    dist <= effRange * preMax && inkFrac > 0.20;
  if (!preBand || brain._chargerPreTarget !== brain.target) {
    brain._chargerPreHold = 0;
    brain._chargerPreAborted = false;
    brain._chargerPreTarget = preBand ? brain.target : undefined;
  }
  const anchor = ANCHOR_CHARGER_IDS.has(w?.id);
  // Remember the visible enemy weapon's reach for the lane watch (botThreatReach).
  if (anchor) botNoteThreat(brain);
  if (anchor && !clearLos && chargerAnchorHoldWanted(brain, actor, ctx)) {
    return applyChargerAnchorHold(brain, actor, safeDt, move, ctx, tuning);
  }

  // The catalog pays for a divided charge while it builds, not when it
  // fires. A low remaining balance is not an empty magazine: include the
  // already-paid cost before deciding to abort at the common 6% floor.
  // Retain the emergency release while rushed or just hit; completing
  // the magazine is worthwhile only if there is time to use it.
  const canFinishPencil = isPencil && wr.charging && inkFrac <= 0.06 &&
    dist > Math.max(tuning.closeDist, botThreatReach(brain)) && (actor.lastDamage ?? Infinity) >= 0.25 &&
    Number.isFinite(w.inkFull) &&
    (wr.catalogState?.paid || 0) + actor.ink + 1e-6 >=
      w.inkFull * (w.catalogRecord ? 1 : actor.s3?.modifiers?.inkSaverMain ?? 1) / (w.inkTankScale || 1);

  // 2. Active engagement inside threat range
  if (clearLos && inThreatRange && (inkFrac > 0.06 || canFinishPencil)) {
    // Select authentic Splatoon 3 target charge by weapon archetype & distance band
    let targetCharge = tuning.fullCharge;
    let maxHold = tuning.maxHoldFar;

    // R-PEN loads a five-round magazine only at full charge. A close target
    // changes aim hold timing, never the magazine's charge requirement.
    if (isPencil) {
      targetCharge = 1;
      if (dist < tuning.closeDist) maxHold = tuning.maxHoldClose;
    } else if (dist < tuning.panicDist) {
      targetCharge = tuning.panicCharge;
      maxHold = tuning.maxHoldClose;
    } else if (archetype === 'bamboo' && (brain._bambooComboT || 0) > 0) {
      // Bamboozler 14: range is constant regardless of charge -> fire immediate 30+ follow-up after 85-dmg opener
      targetCharge = tuning.followUpCharge;
      maxHold = tuning.maxHoldClose;
    } else if (isW1Target && (brain._chargerFinishT || 0) > 0 && dist < tuning.closeDist) {
      // Follow-up tap after >= 60 dmg opener completes 60+40=100 dmg 2-tap within <= 0.50s
      targetCharge = 0.03;
      maxHold = tuning.maxHoldClose;
    } else if (dist < tuning.closeDist) {
      if (isW1Target && wr.charging && chargeVal >= 0.62) {
        targetCharge = tuning.fullCharge;
        maxHold = tuning.maxHoldClose;
      } else {
        targetCharge = tuning.closeCharge;
        maxHold = tuning.maxHoldClose;
      }
    } else if (archetype === 'keeper' && dist < range * 0.88) {
      // Goo Tuber 1-ring (~70%) crosses 100-damage lethal threshold
      targetCharge = tuning.midLethalCharge;
      maxHold = tuning.maxHoldFar;
    }

    const tightTol = Math.max(0.032, Math.atan2(0.45, Math.max(dist, 2.0)));

    // Long-scope critical close-rush disengage even off own ink (stops zoomed-in deaths on enemy/unpainted turf)
    if (
      archetype === 'longScope' &&
      !onOwnInk &&
      (!wr.charging || chargeVal < 0.70) &&
      Number.isFinite(actor.hp) && actor.hp < 45 &&
      dist < 11.0
    ) {
      it.fire = false;
      it.squid = false;
      brain._weakChargeHold = 0;
      // Do not overwrite the move vector into water or across a nav-owned route
      // (m7 F2; same idiom as the pencil reacquire branch above).
      const preserveNavDisengage = ctx.preserveMove ||
        (Array.isArray(brain.path) && brain.pi < brain.path.length && brain._combatDirectTarget !== brain.target);
      const nearWaterDisengage = typeof brain._nearWater === 'function' && brain._nearWater(actor, 2.0);
      if (move && typeof move.set === 'function' && !preserveNavDisengage && !nearWaterDisengage) {
        const side = brain.strafeS || 0.5;
        const mvx = -nx * 0.88 - nz * side * 0.48;
        const mvz = -nz * 0.88 + nx * side * 0.48;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      }
      return null;
    }

    if (!wr.charging) {
      // Scoped close-rush emergency disengage BEFORE committing a new charge (never aborts >= 0.55 charge)
      // Trigger proactively when rushed inside close danger zone (or low HP within mid range)
      const scopeDangerDist = archetype === 'longScope' ? 15.5 : 13.0;
      const scopeProactiveRush = isV2Long && dist < scopeDangerDist && Number.isFinite(actor.hp) && actor.hp < 85;
      if (
        (archetype === 'standardScope' || archetype === 'longScope') &&
        onOwnInk &&
        (scopeProactiveRush || (Number.isFinite(actor.hp) && actor.hp < 50 && dist < effRange * 0.50))
      ) {
        it.fire = false;
        it.squid = true;
        actor._s3BotFormIntentBypass = true;
        brain._weakChargeHold = 0;
        if (move && typeof move.set === 'function') {
          const side = brain.strafeS || 0.5;
          const mvx = -nx * 0.88 - nz * side * 0.48;
          const mvz = -nz * 0.88 + nx * side * 0.48;
          const ml = Math.hypot(mvx, mvz);
          if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
        }
        return null;
      }
      if ((wr.cooldown || 0) <= 1e-6 && (brain.react || 0) <= 0.14) {
        it.fire = true;
        it.squid = false;
        brain._weakChargeHold = 0;
      } else if (dist < range * tuning.retreatRangeRatio && onOwnInk && !it.fire) {
        // Post-shot cooldown while rushed: quick squid swim backwards to restore range advantage
        if (move && typeof move.set === 'function') {
          const side = brain.strafeS || 0.5;
          const mvx = -nx * 0.85 - nz * side * 0.45;
          const mvz = -nz * 0.85 + nx * side * 0.45;
          const ml = Math.hypot(mvx, mvz);
          if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
        }
        it.squid = true;
      }
    } else {
      // Currently charging
      if (chargeVal < targetCharge) {
        it.fire = true;
        it.squid = false;
        brain._weakChargeHold = 0;

        // Classic Squiffer: authentic 100% airborne charge rate -> periodic jump-charge evasive hop in mid-range duels
        if (
          tuning.allowJumpCharge &&
          actor.grounded !== false &&
          !actor.climbing &&
          (brain._chargerJumpCd || 0) <= 1e-6 &&
          chargeVal >= 0.10 &&
          chargeVal <= 0.72 &&
          dist >= tuning.panicDist * 0.85 &&
          dist <= range * 0.94
        ) {
          it.jump = true;
          const jitterCd = 0.35 * (0.5 + 0.5 * Math.sin((brain._chargerShotCount || 0) * 1.9 + (actor.id || 0)));
          brain._chargerJumpCd = 1.15 + jitterCd;
        }
      } else {
        // Hold briefly until aim ray converges cleanly onto target, then release
        brain._weakChargeHold = (brain._weakChargeHold || 0) + safeDt;
        const bodyGate = targetCharge >= CHARGER_BODY_GATE_MIN_CHARGE;
        let releaseNow;
        if (bodyGate) {
          // Lethal charge: release on the body, else after the wait cap fall back.
          const waitCap = CHARGER_BODY_GATE_MAX_WAIT;
          const capped = brain._weakChargeHold >= waitCap;
          const forceBodyRelease = (isTarget6 || archetype === 'keeper') && brain._weakChargeHold >= waitCap + 0.3;
          releaseNow = chargerShotFitsBody(brain, actor, ctx, dist) ||
            (capped && off <= tightTol * 2.2) ||
            forceBodyRelease;
        } else {
          const forceHoldRelease = isTarget6 && brain._weakChargeHold >= maxHold * 1.35;
          releaseNow = off <= tightTol || (brain._weakChargeHold >= maxHold && off <= tightTol * 2.2) || forceHoldRelease;
        }
        // Normal difficulty: a held charge waits out the Bot's reaction to a (re)sighted target, so a
        // peek from cover is not answered in the same instant (bot-aim-humanize.mjs).
        if (releaseNow && botHoldForReaction(brain)) releaseNow = false;
        if (releaseNow) {
          it.fire = false;
          it.squid = false;
          brain._weakChargeHold = 0;
          if (archetype === 'bamboo') {
            if (targetCharge >= 0.85) {
              // Arm quick follow-up window for authentic 2-tap finish
              brain._bambooComboT = 0.75;
            } else {
              // Reset after follow-up shot so next cycle starts with full charge again
              brain._bambooComboT = 0;
            }
          } else if (isW1Target) {
            if (targetCharge >= 0.54 && targetCharge < 0.85 && off <= tightTol) {
              brain._chargerFinishT = 0.50;
            } else {
              brain._chargerFinishT = 0;
            }
          }
        } else {
          it.fire = true;
          it.squid = false;
        }
      }
    }

    if (isW1Target && !wr.charging && dist < effRange * 0.78 && move && typeof move.set === 'function') {
      if (dist < effRange * tuning.retreatRangeRatio) {
        const side = brain.strafeS || 0.5;
        const mvx = -nx * 0.75 - nz * side * 0.45;
        const mvz = -nz * 0.75 + nx * side * 0.45;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      } else if (isV2Long || archetype === 'long') {
        // Keep gentle lateral micro-step instead of standing completely still between charges
        const side = brain.strafeS || (((actor.id || 0) & 1) === 0 ? 0.5 : -0.5);
        const mvx = -nz * side * 0.45;
        const mvz = nx * side * 0.45;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      } else {
        move.set(0, 0, 0);
      }
    }

    // Cut bots.js:188 forward walk-off component for long/longScope while already inside effective reach
    if (
      isLongPair &&
      dist <= effRange &&
      dist >= effRange * tuning.retreatRangeRatio &&
      move && Number.isFinite(move.x) && Number.isFinite(move.z)
    ) {
      const fwdDot = move.x * nx + move.z * nz;
      if (fwdDot > 0) {
        move.x -= nx * fwdDot;
        move.z -= nz * fwdDot;
      }
    }

    // Spacing & movement discipline while charging or being rushed
    if (wr.charging) {
      const retreating = dist < effRange * tuning.retreatRangeRatio;
      if (move && typeof move.set === 'function' && retreating) {
        // Kite backward + slight strafe when an opponent closes inside preferred sniper distance
        const side = brain.strafeS || 0.4;
        const mvx = -nx * 0.82 - nz * side * 0.42;
        const mvz = -nz * 0.82 + nx * side * 0.42;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      }
      if (!retreating && move && typeof move.multiplyScalar === 'function') {
        move.multiplyScalar(tuning.chargeMoveScale);
      }
      const allowHide = dist >= range * 0.78 && !hasStoredCharge && actor.grounded !== false;
      return writeChargerHumanAim(brain, actor, safeDt, idealYaw, idealPitch, wantYaw, wantPitch, tuning.aimBlend, archetype, allowHide, chargeVal);
    }

    return null;
  }

  // 2-pre. V1 long-vision pre-charge: start charging just outside threat range (1.05x longPair, 1.16x stdPair)
  if (preBand) {
    // A target can pace us just outside reach. Allow the original
    // pre-charge, but never spend another tank on the same stale lane.
    // Preserve the existing navigation vector and return the paid charge
    // to native Charge Keep where possible (scopes cannot store).
    if (wr.charging && chargeVal >= 1 - 1e-6) {
      brain._chargerPreHold = (brain._chargerPreHold || 0) + safeDt;
      if (brain._chargerPreHold >= tuning.maxHoldFar) brain._chargerPreAborted = true;
    } else {
      brain._chargerPreHold = 0;
    }
    if (brain._chargerPreAborted) {
      const dive = onOwnInk && actor.grounded && !actor.ground?.grate && !it.jump;
      it.squid = Boolean(dive);
      it.fire = Boolean(dive && canKeep && wr.charging && chargeVal >= 1 - 1e-6);
      return null;
    }
    // Preserve the safe incoming navigation direction until within actual reach.
    // Suppressing approach here strands a fully charged scoped bot outside range.
    if (!wr.charging && (wr.cooldown || 0) <= 1e-6 && (brain.react || 0) <= 0.14) {
      it.fire = true;
      it.squid = false;
      brain._weakChargeHold = 0;
    } else if (wr.charging) {
      it.fire = true;
      it.squid = false;
      if (move && typeof move.multiplyScalar === 'function') {
        move.multiplyScalar(tuning.chargeMoveScale);
      }
      return writeChargerHumanAim(brain, actor, safeDt, idealYaw, idealPitch, wantYaw, wantPitch, tuning.aimBlend, archetype, actor.grounded !== false, chargeVal);
    }
    return null;
  }

  // 2a. Scoped anchor emergency disengage when low HP & rushed inside close-mid range (stops zoomed-in deaths)
  // The longScope exclusion mirrors the site1 guard (clearLos && inThreatRange && inkFrac > 0.06):
  // inside that envelope site1 owns the disengage; at inkFrac<=0.06 or without clear LOS this fallback fires.
  if (
    (archetype === 'standardScope' || archetype === 'longScope') &&
    enemyVisible &&
    Number.isFinite(actor.hp) &&
    ((onOwnInk && actor.hp < 55 && dist < range * 0.62) ||
     (archetype === 'longScope' && !onOwnInk && (!wr.charging || chargeVal < 0.70) && actor.hp < 45 && dist < 11.0 && !(clearLos && inThreatRange && inkFrac > 0.06)))
  ) {
    it.fire = false;
    it.squid = onOwnInk;
    if (onOwnInk) actor._s3BotFormIntentBypass = true;
    brain._weakChargeHold = 0;
    const preserveNavFallback = ctx.preserveMove ||
      (Array.isArray(brain.path) && brain.pi < brain.path.length && brain._combatDirectTarget !== brain.target);
    const nearWaterFallback = typeof brain._nearWater === 'function' && brain._nearWater(actor, 2.0);
    if (move && typeof move.set === 'function' && !preserveNavFallback && !nearWaterFallback) {
      const side = brain.strafeS || 0.5;
      const mvx = -nx * 0.88 - nz * side * 0.48;
      const mvz = -nz * 0.88 + nx * side * 0.48;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
    }
    return null;
  }

  // 2b. Ink exhausted mid-charge: release immediately instead of deadlocking with Fire held forever
  if (wr.charging && inkFrac <= 0.06) {
    it.fire = false;
    it.squid = false;
    brain._weakChargeHold = 0;
    return null;
  }

  // 3. Target temporarily broke line-of-sight while charging:
  //    - Charge-Keep weapons (Squiffer / Splat Charger / E-liter 4K / Goo Tuber): swim-keep on own ink
  //      (Goo Tuber uniquely holds partial charges up to 5.0s -> 2.8s tactical reposition window).
  //    - Scoped & non-keep weapons (Splatterscope / 4K Scope / Bamboo / R-PEN): brief stationary pre-aim,
  //      never attempt invalid squid-keep, then cancel cleanly.
  if (wr.charging && !clearLos) {
    const lost = brain.lostTimer || 0;
    const canKeepNow = canKeep && onOwnInk && tuning.keepMaxLost > 0 && chargeVal >= tuning.keepMinCharge;

    if (canKeepNow && lost > 0.04 && lost <= tuning.keepMaxLost && inkFrac > 0.12) {
      it.fire = true;
      // The legacy Splat Charger drops its paid charge and applies a
      // swim lock if we dive even one tick early. The 98% approach
      // window is for finishing the charge, not for storing it. The
      // Goo Tuber still admits partial charge and can dive immediately.
      it.squid = archetype === 'keeper' || chargeVal >= 1 - 1e-6;
      // Goo Tuber extended keep: gently curve laterally around cover to re-open the sightline
      if (archetype === 'keeper' && move && typeof move.set === 'function') {
        const side = brain.strafeS || (((actor.id || 0) & 1) === 0 ? 0.8 : -0.8);
        const mvx = nx * 0.35 - nz * side * 0.90;
        const mvz = nz * 0.35 + nx * side * 0.90;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      }
    } else if (!canKeep && lost <= tuning.losHoldMax && chargeVal >= 0.25 && inkFrac > 0.15) {
      // Scoped anchor / non-keep pre-aim hold for a brief re-peek before cancelling
      it.fire = true;
      it.squid = false;
      if (move && typeof move.multiplyScalar === 'function') {
        move.multiplyScalar(tuning.chargeMoveScale);
      }
    } else if (
      (archetype === 'long' && canKeep && !canKeepNow && (lost > 0.35 || inkFrac <= 0.12)) ||
      lost > (canKeep ? tuning.keepMaxLost : tuning.losHoldMax) ||
      inkFrac <= (canKeep ? 0.12 : 0.15)
    ) {
      // V2 Charge-to-Paint Salvage: release high charge horizontally to paint turf instead of wasting it
      it.fire = false;
      it.squid = false;
      brain._weakChargeHold = 0;
      if ((isV2Long || TARGET_CHARGER_7_IDS.has(actor?.weapon?.id)) && chargeVal >= 0.65 && inkFrac > 0.15 && Number.isFinite(actor.aimYaw)) {
        return makeChargerTurfAimOut(brain, actor.aimYaw, 0.0);
      }
    }
  }

  return null;
}
