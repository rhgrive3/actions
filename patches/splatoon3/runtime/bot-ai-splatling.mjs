// Dedicated Splatoon 3 Splatling-family Bot AI module (Turf War painting & combat).
// Pure AI input, charge cadence, sweep, strafe, recharge, and charge-keep control:
// - Zero weapon stat mutations, zero aimError cheats, zero wall-hack peeking.
// - O(1) computation and zero per-frame object allocations on hot paths.
// - Strictly preserves existing standard splatling full spin-up paint contract (>= 0.88)
//   and Ballpoint Splatling short-range paint contract (~0.24).
//
// Grounded in Splatoon 3 Wiki & catalog 11.3.0 physics:
// - スピナー属: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%82%B9%E3%83%94%E3%83%8A%E3%83%BC%E5%B1%9E
// - スプラスピナー (s3-spinner-quick / WeaponSpinnerQuick):
//   Fastest charge (18F/27F), top mobility (0.086/0.072), 15% ink cost; mobile partial-charge
//   skirmishing at close range and brisk full-spin lane sweeps.
//   Ref: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%82%B9%E3%83%97%E3%83%A9%E3%82%B9%E3%83%94%E3%83%8A%E3%83%BC
// - バレルスピナー (splatling / WeaponSpinnerStandard):
//   Balanced mid-long splatling (48F/72F charge, 80F/160F stream, 30 dmg, 22.5% ink);
//   full spin-up lane painting and disciplined mid/long spacing with close partial-spin defense.
//   Ref: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%90%E3%83%AC%E3%83%AB%E3%82%B9%E3%83%94%E3%83%8A%E3%83%BC
// - ハイドラント (s3-spinner-hyper / WeaponSpinnerHyper):
//   Heavy anchor (120F/150F charge, 130F/260F stream, 35% ink); full-charge damage bonus
//   (32.0 -> 40.0, 3-shot splat!) rewards committing to full spin at mid/long range, with
//   proactive ink-refill discipline and kiting when rushed.
//   Ref: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%8F%E3%82%A4%E3%83%89%E3%83%A9%E3%83%B3%E3%83%88
// - クーゲルシュライバー (s3-spinner-downpour / WeaponSpinnerDownpour):
//   Dual-mode with recharge (EnableRecharge: true): first 30F (0.50s) is fast-fire (3F),
//   high-mobility (0.086) short-range paint/duel mode; transitions after 30F into pinpoint
//   (1.5 deg, 5F) long-range mode. Preserves ~0.24 short-range paint contract.
//   Ref: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%82%AF%E3%83%BC%E3%82%B2%E3%83%AB%E3%82%B7%E3%83%A5%E3%83%A9%E3%82%A4%E3%83%90%E3%83%BC
// - ノーチラス47 (s3-spinner-serein / WeaponSpinnerSerein):
//   Anytime Charge Keep (200F = 3.33s) & Recharge, fast shot velocity, 15% ink cost, slow
//   charging walk (0.04); uses squid charge-keep to reposition/ambush on own ink and mid-stream
//   recharge when pressure needs extension.
//   Ref: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%8E%E3%83%BC%E3%83%81%E3%83%A9%E3%82%B947
// - イグザミナー (s3-spinner-hypershort / WeaponSpinnerHyperShort):
//   High mobility (0.086/0.072), 20% ink cost, no recharge/keep; full charge (120F) unlocks
//   3F ultra-rapid fire (20 shots/s, 180F stream) that melts foes and carpets turf.
//   Ref: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%82%A4%E3%82%B0%E3%82%B6%E3%83%9F%E3%83%8A%E3%83%BC

import { specialAllowsMain, specialAllowsSub } from './bot-special-movement.mjs';
import { getWeaponTurfOverride } from './bot-ai-weapon-turf-overrides.mjs';
import * as turfPaint from './bot-turf-paint.mjs';

const EPS = 1e-6;
const STANDARD_PAINT_MIN_SPIN = 0.88;
const DOWNPOUR_SHORT_MODE_SEC = 0.50; // 30F short-range phase before variable long-range transition
const DOWNPOUR_LONG_PROJ_SPEED = 2.21915 * 60; // VariableMoveParam.SpawnSpeed * 60
const DOWNPOUR_VAR_INTERP_FRAMES = 10; // VariableShotParam.VariableInterpolatedFrame
const _splatlingAimOut = { wantYaw: NaN, wantPitch: NaN };
const _splatlingCombatAimOut = { wantYaw: NaN, wantPitch: NaN };
function wrapAngle(a) {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export const SPLATLING_ARCHETYPES = Object.freeze({
  quick: Object.freeze({
    key: 'quick',
    id: 's3-spinner-quick',
    sourceMainActor: 'WeaponSpinnerQuick',
    // Turf paint
    paintTargetSpin: 0.90,
    paintSpinJitter: 0.02, // 0.88..0.92 (strictly >= 0.88)
    paintSweepSpeed: 2.35,
    monoSweepRate: 1.85,
    monoHalfArc: 0.92,
    paintPitchFlat: -0.01,
    paintStrafe: 0.52,
    paintPauseOnRelease: 0.02,
    swimRefillFloor: 0.22,
    swimRefillResume: 0.50,
    // Capabilities
    canRecharge: false,
    canChargeKeep: false,
    fullChargeDamageBonus: false,
    fullChargeFireRateBonus: false,
    dualMode: false,
    // Combat
    combatFullSpin: 0.92,
    combatMidSpin: 0.68,
    combatCloseSpin: 0.42,
    combatCloseDistRatio: 0.42,
    combatMidDistRatio: 0.76,
    prefRangeRatio: 0.78,
    retreatRangeRatio: 0.40,
    chargeMoveScale: 0.92,
    streamStrafeRatio: 0.72,
    maxHoldFar: 0.24,
    maxHoldClose: 0.12,
    rechargeStreamMinFrac: 0,
    rechargeInkFloor: 1,
    keepMaxSec: 0,
    keepInkFloor: 1,
  }),

  standard: Object.freeze({
    key: 'standard',
    id: 'splatling',
    sourceMainActor: 'WeaponSpinnerStandard',
    // Turf paint (preserves strong Heavy Splatling baseline & >= 0.88 test contract)
    paintTargetSpin: 0.92,
    paintSpinJitter: 0.02, // 0.90..0.94
    paintSweepSpeed: 2.05,
    monoSweepRate: 1.38,
    monoHalfArc: 0.88,
    paintPitchFlat: -0.01,
    paintStrafe: 0.34,
    paintPauseOnRelease: 0.02,
    swimRefillFloor: 0.30,
    swimRefillResume: 0.60,
    // Capabilities
    canRecharge: false,
    canChargeKeep: false,
    fullChargeDamageBonus: false,
    fullChargeFireRateBonus: false,
    dualMode: false,
    // Combat (preserves Heavy Splatling 0.38 / 0.65 / 0.88 combat rhythm)
    combatFullSpin: 0.88,
    combatMidSpin: 0.66,
    combatCloseSpin: 0.39,
    combatCloseDistRatio: 0.50,
    combatMidDistRatio: 0.80,
    prefRangeRatio: 0.84,
    retreatRangeRatio: 0.50,
    chargeMoveScale: 0.52,
    streamStrafeRatio: 0.38,
    maxHoldFar: 0.42,
    maxHoldClose: 0.20,
    rechargeStreamMinFrac: 0,
    rechargeInkFloor: 1,
    keepMaxSec: 0,
    keepInkFloor: 1,
  }),

  hyper: Object.freeze({
    key: 'hyper',
    id: 's3-spinner-hyper',
    sourceMainActor: 'WeaponSpinnerHyper',
    // Turf paint (full 4.33s stream carpets wide lanes; 35% ink demands clean refill discipline)
    paintTargetSpin: 0.99,
    paintSpinJitter: 0.01, // 0.98..1.00
    paintSweepSpeed: 1.75,
    monoSweepRate: 0.95,
    monoHalfArc: 0.88,
    paintPitchFlat: 0.0,
    paintStrafe: 0.26,
    paintPauseOnRelease: 0.02,
    swimRefillFloor: 0.39,    // Preserves respawn-at-0.40 & resume-at-0.68 test contracts
    swimRefillResume: 0.66,
    // Capabilities
    canRecharge: false,
    canChargeKeep: false,
    fullChargeDamageBonus: true, // 32.0 -> 40.0 (3-shot splat) at full charge
    fullChargeFireRateBonus: false,
    dualMode: false,
    // Combat (commit to full charge for 40 dmg bonus except point-blank emergencies)
    combatFullSpin: 1.0,
    combatMidSpin: 1.0,
    combatCloseSpin: 0.30,
    combatCloseDistRatio: 0.36,
    combatMidDistRatio: 0.72,
    prefRangeRatio: 0.90,
    retreatRangeRatio: 0.58,
    chargeMoveScale: 0.58,
    streamStrafeRatio: 0.26,
    maxHoldFar: 0.48,
    maxHoldClose: 0.18,
    rechargeStreamMinFrac: 0,
    rechargeInkFloor: 1,
    keepMaxSec: 0,
    keepInkFloor: 1,
  }),

  downpour: Object.freeze({
    key: 'downpour',
    id: 's3-spinner-downpour',
    sourceMainActor: 'WeaponSpinnerDownpour',
    // Turf paint (strictly preserves ~0.24 short-range mode contract; far-wide hybrid gated via cache.multiActive)
    paintTargetSpin: 0.24,
    paintSpinJitter: 0.015, // 0.225..0.255
    paintSweepSpeed: 2.30,
    monoSweepRate: 1.35,
    monoHalfArc: 0.78,
    paintPitchFlat: -0.01,
    paintStrafe: 0.38,
    paintPauseOnRelease: 0.02,
    swimRefillFloor: 0.32,
    swimRefillResume: 0.64,
    turfRechargeInkFloor: 0.48,
    // Capabilities
    canRecharge: true,
    canChargeKeep: false,
    fullChargeDamageBonus: false,
    fullChargeFireRateBonus: false,
    dualMode: true,
    // Combat (short-range 3F high-mobility close duels; long-range pinpoint beam at distance)
    combatFullSpin: 0.90,
    combatMidSpin: 0.68,
    combatCloseSpin: 0.26,
    combatCloseDistRatio: 0.42,
    combatMidDistRatio: 0.64,
    prefRangeRatio: 0.86,
    retreatRangeRatio: 0.52,
    chargeMoveScale: 0.66,
    streamStrafeRatio: 0.46,
    maxHoldFar: 0.40,
    maxHoldClose: 0.16,
    rechargeStreamMinFrac: 0.20,
    rechargeInkFloor: 0.32,
    keepMaxSec: 0,
    keepInkFloor: 1,
  }),

  serein: Object.freeze({
    key: 'serein',
    id: 's3-spinner-serein',
    sourceMainActor: 'WeaponSpinnerSerein',
    // Turf paint (full spin-up >= 0.88 with brisk 15% ink efficiency)
    paintTargetSpin: 0.90,
    paintSpinJitter: 0.02, // 0.88..0.92
    paintSweepSpeed: 2.10,
    monoSweepRate: 0.95,
    monoHalfArc: 0.76,
    paintPitchFlat: -0.01,
    paintStrafe: 0.32,
    paintPauseOnRelease: 0.02,
    swimRefillFloor: 0.24,
    swimRefillResume: 0.52,
    // Capabilities
    canRecharge: true,
    canChargeKeep: true, // Anytime Charge Keep (200F = 3.33s)
    fullChargeDamageBonus: false,
    fullChargeFireRateBonus: false,
    dualMode: false,
    // Combat (charge-keep ambush/reposition + mid-stream recharge)
    combatFullSpin: 0.90,
    combatMidSpin: 0.72,
    combatCloseSpin: 0.50,
    combatCloseDistRatio: 0.45,
    combatMidDistRatio: 0.76,
    prefRangeRatio: 0.80,
    retreatRangeRatio: 0.46,
    chargeMoveScale: 0.42,
    streamStrafeRatio: 0.42,
    maxHoldFar: 0.42,
    maxHoldClose: 0.18,
    rechargeStreamMinFrac: 0.18,
    rechargeInkFloor: 0.26,
    keepMaxSec: 1.15,
    keepInkFloor: 0.18,
  }),

  hypershort: Object.freeze({
    key: 'hypershort',
    id: 's3-spinner-hypershort',
    sourceMainActor: 'WeaponSpinnerHyperShort',
    // Turf paint (strict 1.00 full-charge triggers WeaponFullChargeParam 3F / 180F stream)
    paintTargetSpin: 1.0,
    paintSpinJitter: 0.0, // Strict 1.00 for 3F rapid-fire
    paintSweepSpeed: 2.40,
    monoSweepRate: 1.40,
    monoHalfArc: 0.90,
    paintPitchFlat: -0.01,
    paintStrafe: 0.40,
    paintPauseOnRelease: 0.02,
    swimRefillFloor: 0.24,
    swimRefillResume: 0.50,
    // Capabilities
    canRecharge: false,
    canChargeKeep: false,
    fullChargeDamageBonus: false,
    fullChargeFireRateBonus: true, // RepeatFrame 4F -> 3F at full charge
    dualMode: false,
    // Combat (commit to strict 1.00 full charge for 3F shredder except point-blank rush; aggressive strafe)
    combatFullSpin: 1.0,
    combatMidSpin: 1.0,
    combatCloseSpin: 0.34,
    combatCloseDistRatio: 0.50,
    combatMidDistRatio: 0.72,
    prefRangeRatio: 0.76,
    retreatRangeRatio: 0.44,
    chargeMoveScale: 0.66,
    streamStrafeRatio: 0.58,
    maxHoldFar: 0.36,
    maxHoldClose: 0.16,
    rechargeStreamMinFrac: 0,
    rechargeInkFloor: 1,
    keepMaxSec: 0,
    keepInkFloor: 1,
  }),
});

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function resetSplatlingLifeState(brain) {
  if (!brain) return;
  brain._splatlingMicroRefill = 0;
  brain._splatlingRechargeCd = 0;
  brain._splatlingKeepT = 0;
  brain._splatlingHold = 0;
  brain._splatlingPaintKeepCount = 0;
  brain._splatlingSmoothStrafe = undefined;
  brain._splatlingSweepActive = false;
  brain._splatlingSweepYaw = NaN;
  brain._splatlingSweepEnd = NaN;
  brain._splatlingSweepDir = 1;
  brain._splatlingRechargeChain = 0;
  brain._splatlingDownpourLong = false;
  brain._splatlingWasStreaming = false;
  brain._splatlingBurstWindow = 0;
  // DUEL-20261211-SPLATLING-HOP (review finding): bots.js returns early while dead,
  // before its per-tick dodgeCd decrement, so a hop-suppression floor (<=0.25s,
  // set in applySplatlingCombat below) would otherwise freeze across death and
  // decay over the first <=0.25s of the next life. This reset runs from
  // syncSplatlingLifeState at the top of the combat/turf hooks on the respawn
  // tick, before the upstream hop check, so clear our own floor residual here.
  // Guarded to <=0.25: an upstream dodgeCd (bots.js sets 2..4.5s on a hop,
  // constructor 1..3s) must survive a life change untouched.
  if (brain._splatlingHopSuppressed) {
    if (Number.isFinite(brain.dodgeCd) && brain.dodgeCd > 0 && brain.dodgeCd <= 0.25) {
      brain.dodgeCd = 0;
    }
    brain._splatlingHopSuppressed = false;
  }
}

function getSplatlingPathStrafeScale(brain, G, actor, weapon, ctx) {
  if (typeof ctx?.resolvePathStrafeScale === 'function') {
    return ctx.resolvePathStrafeScale(brain, G, actor, weapon, 'splatling', ctx);
  }
  if (typeof turfPaint.resolvePathStrafeScale === 'function') {
    return turfPaint.resolvePathStrafeScale(brain, G, actor, weapon, 'splatling', ctx);
  }
  if (ctx?.suppressStrafe || (brain?.noProg || 0) > 0.35) return 0;
  const pathRem = typeof brain?._pathRemaining === 'function' ? (brain._pathRemaining() || 0) : 99;
  if (pathRem < 2.2) return 0;
  if (typeof G?.level?.groundHeight === 'function' && typeof brain?._nearWater === 'function' && brain._nearWater(actor, 2.0)) return 0;
  if (Math.abs(actor?.vel?.y || 0) > 0.35) return 0;
  return 0.35;
}

function syncSplatlingLifeState(brain, actor) {
  if (!brain || !actor) return;
  if (actor.alive === false) {
    resetSplatlingLifeState(brain);
    return;
  }
  const life = actor.netLife;
  if (life !== undefined && brain._splatlingLife !== life) {
    if (brain._splatlingLife !== undefined) {
      resetSplatlingLifeState(brain);
    }
    brain._splatlingLife = life;
  }
}

/**
 * Deterministic O(1) human-like micro-variation in [-1, +1] derived from shot index & actor id.
 * Avoids robotic fixed frame-exact thresholds while staying 100% deterministic & allocation-free.
 */
function humanCadenceWave(brain, actor) {
  const shotIdx = brain?._splatlingShotCount || 0;
  const actorId = typeof actor?.id === 'number' ? actor.id : 0;
  return Math.sin(shotIdx * 2.17 + actorId * 1.31);
}

/**
 * Resolves the remaining stream fraction [0, 1] from either legacy splatling or catalog runner state.
 */
function resolveStreamRemainingFrac(wr) {
  const cs = wr?.catalogState;
  if (cs && cs.stream > 0 && cs.streamTime > EPS) {
    return clamp(1 - (cs.streamElapsed || 0) / cs.streamTime, 0, 1);
  }
  if (typeof wr?.burstFrac === 'number' && Number.isFinite(wr.burstFrac)) {
    return clamp(wr.burstFrac, 0, 1);
  }
  if (typeof wr?.charge === 'number' && Number.isFinite(wr.charge)) {
    return clamp(wr.charge, 0, 1);
  }
  return 0.5;
}

/**
 * Resolves elapsed stream time in seconds (used for Ballpoint's 0.50s short-range window).
 */
function resolveStreamElapsedSec(wr) {
  const cs = wr?.catalogState;
  if (cs && typeof cs.streamElapsed === 'number' && Number.isFinite(cs.streamElapsed)) {
    return cs.streamElapsed;
  }
  if (wr?.s3Spin && typeof wr.s3Spin.elapsed === 'number') {
    return wr.s3Spin.elapsed;
  }
  return 0;
}

/**
 * Checks whether the weapon supports Recharge from archetype or live catalog parameters.
 */
function canWeaponRecharge(weapon, arch) {
  const param = weapon?.catalogRecord?.parameters?.WeaponParam;
  if (param && typeof param.EnableRecharge === 'boolean') {
    return param.EnableRecharge;
  }
  return arch.canRecharge;
}

/**
 * Checks whether the weapon supports Charge Keep from archetype or live catalog parameters.
 */
function canWeaponChargeKeep(weapon, arch) {
  const kp = weapon?.catalogRecord?.parameters?.WeaponKeepChargeParam;
  if (kp) {
    return (kp.KeepChargeFullFrame || 0) > 0;
  }
  return arch.canChargeKeep;
}

/**
 * Applies smooth lateral strafe ("カニ歩き") to `move` in place with zero allocations.
 */
function applyLateralStrafeInPlace(brain, actor, dt, move, refYaw, ratio, flankBias) {
  if (!move || !Number.isFinite(move.x) || !Number.isFinite(move.z) || !Number.isFinite(refYaw) || ratio <= 0) return;
  const actorId = typeof actor?.id === 'number' && Number.isFinite(actor.id) ? actor.id : 0;
  const t = Number.isFinite(brain?.t) ? brain.t : 0;
  const safeFlank = Number.isFinite(flankBias) ? flankBias : 0;
  const targetSign = Math.abs(safeFlank) > 0.05
    ? (safeFlank > 0 ? 1 : -1)
    : (Math.sin(t * 2.1 + actorId * 1.7) >= 0 ? 1 : -1);
  const prev = Number.isFinite(brain?._splatlingSmoothStrafe) ? brain._splatlingSmoothStrafe : targetSign;
  const smooth = prev + (targetSign - prev) * Math.min(1, dt * 7.0);
  if (brain) brain._splatlingSmoothStrafe = smooth;

  const perpX = Math.cos(refYaw) * smooth;
  const perpZ = -Math.sin(refYaw) * smooth;
  const mx = move.x + perpX * ratio;
  const mz = move.z + perpZ * ratio;
  const len = Math.hypot(mx, mz);
  if (len > 1e-4) {
    move.x = mx / len;
    move.z = mz / len;
  }
}

/**
 * Classifies any Splatoon 3 Splatling weapon into one of the 6 archetypes in O(1) time
 * with zero string allocations on the common fast path.
 *
 * @param {object} weapon
 * @returns {object} Frozen archetype entry from `SPLATLING_ARCHETYPES`
 */
export function resolveSplatlingArchetype(weapon) {
  if (!weapon) return SPLATLING_ARCHETYPES.standard;

  const src = weapon.sourceMainActor || weapon.catalogRecord?.sourceMainActor || '';
  if (src === 'WeaponSpinnerQuick') return SPLATLING_ARCHETYPES.quick;
  if (src === 'WeaponSpinnerStandard') return SPLATLING_ARCHETYPES.standard;
  if (src === 'WeaponSpinnerHyper') return SPLATLING_ARCHETYPES.hyper;
  if (src === 'WeaponSpinnerDownpour') return SPLATLING_ARCHETYPES.downpour;
  if (src === 'WeaponSpinnerSerein') return SPLATLING_ARCHETYPES.serein;
  if (src === 'WeaponSpinnerHyperShort') return SPLATLING_ARCHETYPES.hypershort;

  const id = weapon.id || '';
  if (id === 's3-spinner-quick') return SPLATLING_ARCHETYPES.quick;
  if (id === 'splatling' || id === 's3-spinner-standard') return SPLATLING_ARCHETYPES.standard;
  if (id === 's3-spinner-hyper') return SPLATLING_ARCHETYPES.hyper;
  if (id === 's3-spinner-downpour') return SPLATLING_ARCHETYPES.downpour;
  if (id === 's3-spinner-serein') return SPLATLING_ARCHETYPES.serein;
  if (id === 's3-spinner-hypershort') return SPLATLING_ARCHETYPES.hypershort;

  if (id) {
    const low = String(id).toLowerCase();
    if (low.includes('hypershort') || low.includes('edit') || low.includes('examiner')) {
      return SPLATLING_ARCHETYPES.hypershort;
    }
    if (low.includes('downpour') || low.includes('ballpoint') || low.includes('kugel')) {
      return SPLATLING_ARCHETYPES.downpour;
    }
    if (low.includes('serein') || low.includes('nautilus')) {
      return SPLATLING_ARCHETYPES.serein;
    }
    if (low.includes('hyper') || low.includes('hydra')) {
      return SPLATLING_ARCHETYPES.hyper;
    }
    if (low.includes('quick') || low.includes('mini')) {
      return SPLATLING_ARCHETYPES.quick;
    }
  }

  return SPLATLING_ARCHETYPES.standard;
}

/**
 * Applies Splatoon 3 Splatling Turf War painting AI.
 *
 * Guarantees:
 * - Standard splatlings (Heavy, Mini, Hydra, Nautilus, Heavy Edit) always spin up to >= 0.88
 *   before releasing (preserving `bot-splatling-charge.test.mjs` and `bot-turf-paint.test.mjs`).
 * - Ballpoint Splatling (`s3-spinner-downpour`) paints in its authentic ~0.24 short-range mode
 *   and may weave bounded short-mode recharges before the 0.50s long-range switch.
 * - Holds spin while `pitchReady === false` (preventing downward floor-paint releases).
 * - Adds natural human cadence variation, stream-phase sweep/strafe rhythm, and micro-refill
 *   squid hysteresis on own ink with zero per-frame allocations.
 */
function computeDownpourLongRangeLeadAim(brain, actor, ctx, elapsed) {
  if (!ctx?.enemyVisible || typeof brain?._trackedTarget !== 'function') return null;
  if (
    !Number.isFinite(ctx.wantYaw) ||
    !Number.isFinite(ctx.idealYaw) ||
    !Number.isFinite(ctx.wantPitch) ||
    !Number.isFinite(ctx.dx) ||
    !Number.isFinite(ctx.dz) ||
    !Number.isFinite(ctx.dist) ||
    ctx.dist <= 0.5
  ) {
    return null;
  }
  const tgt = brain._trackedTarget();
  const vx = tgt?.vel?.x;
  const vz = tgt?.vel?.z;
  if (!Number.isFinite(vx) || !Number.isFinite(vz)) return null;
  if (vx * vx + vz * vz < 0.0025) return null;

  const w = actor?.weapon;
  const params = w?.catalogRecord?.parameters;
  const shortSpeed = (Number.isFinite(w?.projSpeed) && w.projSpeed > 1) ? w.projSpeed : 66;
  const varSpawn = params?.VariableMoveParam?.SpawnSpeed;
  const longSpeed = (Number.isFinite(varSpawn) && varSpawn > 0) ? varSpawn * 60 : DOWNPOUR_LONG_PROJ_SPEED;
  const rawInterp = params?.VariableShotParam?.VariableInterpolatedFrame;
  const interpFrames = (Number.isFinite(rawInterp) && rawInterp > 0) ? rawInterp : DOWNPOUR_VAR_INTERP_FRAMES;
  const transition = clamp((elapsed * 60 - 30) / interpFrames, 0, 1);
  const curSpeed = shortSpeed + (longSpeed - shortSpeed) * transition;
  if (!(curSpeed > shortSpeed + 1)) return null;

  const lead = ctx.dist / curSpeed;
  const correctedIdealYaw = Math.atan2(ctx.dx + vx * lead, ctx.dz + vz * lead);
  const aimErrOffset = wrapAngle(ctx.wantYaw - ctx.idealYaw);
  _splatlingCombatAimOut.wantYaw = wrapAngle(correctedIdealYaw + aimErrOffset);
  _splatlingCombatAimOut.wantPitch = ctx.wantPitch;
  return _splatlingCombatAimOut;
}

export function applySplatlingTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx) {
  const it = actor?.intent;
  const wr = actor?.weaponRunner;
  if (!it || !wr) return;
  syncSplatlingLifeState(brain, actor);
  if (actor.alive === false || actor.superJumpState || !specialAllowsMain(actor) || actor.climbing) return;
  if (it.sub || it.special) {
    it.fire = false;
    return;
  }

  const safeDt = dt > 0 && dt < 0.5 ? dt : 1 / 60;
  const safeInk = Number.isFinite(inkFrac) ? inkFrac : 1;
  const chargeVal = Number.isFinite(wr.charge) ? wr.charge : 0;
  const w = actor.weapon;
  const arch = resolveSplatlingArchetype(w);
  const cache = ctx?.cache ?? brain?._turfMultiCache;
  const onOwnInk = actor.groundTeam === 1;
  const coolerPending = Boolean(brain?._coolerPickupPending);
  const rechargeAllowed = canWeaponRecharge(w, arch);
  const hasStored = Boolean(wr.catalogState?.stored);
  const abortInk = cache?.multiActive ? (arch.dualMode ? 0.14 : 0.20) : 0.16;

  if (brain && (brain._splatlingRechargeCd || 0) > 0) {
    brain._splatlingRechargeCd = Math.max(0, brain._splatlingRechargeCd - safeDt);
  }

  // Keep paintPause short so splatlings don't stall idly between spin-up cycles
  if (brain && (brain.paintPause || 0) > 0.03) {
    brain.paintPause = 0.03;
  }

  const pitchReady = typeof ctx?.pitchReady === 'boolean'
    ? ctx.pitchReady
    : (typeof brain?._turfPaintValidated === 'boolean' ? brain._turfPaintValidated : true);

  const wantPaintNow = typeof ctx?.wantPaintNow === 'boolean'
    ? ctx.wantPaintNow
    : Boolean(brain?._turfPaintLatch && pitchReady && safeInk > 0.10 && (brain?.paintPause || 0) <= 0);

  if (brain && brain._turfPaintValidated === false && !wr.charging) {
    it.fire = false;
  }

  // Clear monotonic stream sweep state once stream finishes & transition smoothly to squid if needed
  if (!wr.streaming && brain?._splatlingSweepActive) {
    brain._splatlingSweepActive = false;
    brain._splatlingRechargeChain = 0;
    brain._splatlingDownpourLong = false;
  }

  // 1. Micro-refill squid hysteresis on own ink when idle (crucial for Hydra's 35% tank cost)
  // In live multiActive turf games, top up proactively before starting heavy charges so bots.js
  // never interrupts a charge mid-spin by switching into mode='refill'.
  const liveFloor = (cache?.multiActive && arch.key === 'hyper') ? 0.57 : arch.swimRefillFloor;
  const liveResume = (cache?.multiActive && arch.key === 'hyper') ? 0.88 : arch.swimRefillResume;
  if (!wr.streaming && !wr.charging) {
    if (brain?._splatlingMicroRefill) {
      if (safeInk >= liveResume || !onOwnInk || coolerPending || hasStored) {
        brain._splatlingMicroRefill = 0;
        if (!hasStored) brain._splatlingPaintKeepCount = 0;
      } else {
        it.fire = false;
        it.squid = true;
        return null;
      }
    } else if (!hasStored && onOwnInk && !coolerPending && safeInk < liveFloor && safeInk > 0.06) {
      if (brain) brain._splatlingMicroRefill = 1;
      it.fire = false;
      it.squid = true;
      return;
    }
  }

  // 2. Stored charge-keep resume (Nautilus entering paint with a stored charge; C10-NT1 4-guard)
  const pathRem = typeof brain?._pathRemaining === 'function' ? (brain._pathRemaining() || 0) : 0;
  if (hasStored) {
    if (wantPaintNow && pitchReady) {
      it.fire = true;
      it.squid = false;
      if (brain) brain._splatlingKeepT = 0;
      if (ctx) ctx.strafeHandled = true;
      return;
    }
    if (!wantPaintNow && onOwnInk && wantMove && !coolerPending) {
      // Guard 4: force release & pure squid recovery when ink drops below 0.30
      if (safeInk < 0.30) {
        it.fire = false;
        it.squid = true;
        if (brain) {
          brain._splatlingKeepT = 0;
          brain._splatlingPaintKeepCount = 0;
        }
        return;
      }
      // Preserve stored charge while swimming to next unpainted sector, bounded by keepMaxSec (1.15s)
      const keepT = (brain?._splatlingKeepT || 0) + safeDt;
      if (brain) brain._splatlingKeepT = keepT;
      if (keepT < (arch.keepMaxSec || 1.15) && (pathRem <= 0 || pathRem > 8.0) && (brain?._splatlingPaintKeepCount || 0) <= 2) {
        it.fire = true;
        it.squid = true;
        return null;
      }
      if (brain) brain._splatlingKeepT = 0;
      it.fire = true;
      it.squid = false;
      if (brain) brain._splatlingPaintKeepCount = 0;
      return null;
    }
  }

  // 3. Active firing stream: human-like monotonic edge-to-edge sweep & lateral strafe
  if (wr.streaming) {
    it.squid = false;
    // The stream owns humanoid form, not the unrelated support-drink latch.
    if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
    const elapsed = resolveStreamElapsedSec(wr);
    const remFrac = resolveStreamRemainingFrac(wr);

    // Ballpoint Splatling: bounded short-range recharge before the 0.50s mode switch
    // Only when NOT in far-hybrid long-range sweep, ink is healthy (>= 0.48), and chain <= 1
    const downpourRechargeMinInk = arch.turfRechargeInkFloor || arch.rechargeInkFloor;
    const downpourChainOk = !cache?.multiActive || ((brain?._splatlingRechargeChain || 0) < 1 && onOwnInk);
    if (
      arch.dualMode &&
      !brain?._splatlingDownpourLong &&
      rechargeAllowed &&
      wantPaintNow &&
      pitchReady &&
      safeInk >= downpourRechargeMinInk &&
      downpourChainOk &&
      elapsed >= DOWNPOUR_SHORT_MODE_SEC - 0.06 &&
      elapsed < DOWNPOUR_SHORT_MODE_SEC - 0.01 &&
      (brain?._splatlingRechargeCd || 0) <= 0
    ) {
      it.fire = true;
      if (brain) {
        brain._splatlingRechargeCd = 0.38;
        brain._splatlingRechargeChain = (brain._splatlingRechargeChain || 0) + 1;
        brain._splatlingShotCount = (brain._splatlingShotCount || 0) + 1;
      }
      if (ctx) ctx.strafeHandled = true;
      return null;
    }

    it.fire = false;

    // Monotonic edge-to-edge stream sweep (eliminates robotic 2-3x sine oscillation reversals)
    let aimOut = null;
    if (brain && ctx?.preserveAim !== true && Number.isFinite(baseYaw)) {
      const _spOv = getWeaponTurfOverride(actor.weapon);
      const halfArc = Number.isFinite(_spOv?.monoHalfArc) ? _spOv.monoHalfArc : (arch.monoHalfArc || 0.76);
      if (!brain._splatlingSweepActive) {
        let leftOff = -halfArc;
        let rightOff = halfArc;
        if (ctx?.shapeActive && (ctx.shapeActiveCount || 0) > 0) {
          const sL = wrapAngle((ctx.shapeLeftYaw ?? baseYaw) - baseYaw);
          const sR = wrapAngle((ctx.shapeRightYaw ?? baseYaw) - baseYaw);
          const lo = Math.min(sL, sR);
          const hi = Math.max(sL, sR);
          leftOff = clamp(Math.min(lo, -halfArc * 0.55), -halfArc, 0.0);
          rightOff = clamp(Math.max(hi, halfArc * 0.55), 0.0, halfArc);
        }
        const lNeed = cache?.leftNeed || 0;
        const rNeed = cache?.rightNeed || 0;
        // Start on the more unpainted flank and sweep monotonically across to the opposite edge
        const startRight = Math.abs(lNeed - rNeed) > 0.12
          ? (rNeed > lNeed)
          : (brain._splatlingSweepDir !== 1);
        const dir = startRight ? 1 : -1;
        brain._splatlingSweepDir = dir;
        brain._splatlingSweepYaw = wrapAngle(baseYaw + (startRight ? leftOff : rightOff));
        brain._splatlingSweepEnd = wrapAngle(baseYaw + (startRight ? rightOff : leftOff));
        brain._splatlingSweepActive = true;
      } else {
        const dir = brain._splatlingSweepDir === -1 ? -1 : 1;
        // Speed up across already-painted gaps (sampledMidOwn > 0.72 or low local sectorNeed), steady over unpainted
        const midOwn = Number.isFinite(cache?.sampledMidOwn) ? cache.sampledMidOwn : 0.4;
        const sn = cache?.sectorNeed;
        let localNeed = 1 - midOwn;
        if (sn && halfArc > 1e-4) {
          const rel = wrapAngle(brain._splatlingSweepYaw - baseYaw);
          const idx = clamp(Math.round((rel / halfArc) * 2 + 2), 0, 4);
          if (Number.isFinite(sn[idx])) localNeed = sn[idx];
        }
        const skipBoost = localNeed < 0.25 ? 1.60 : (localNeed < 0.45 ? 1.22 : 1.0);
        const remToEnd = wrapAngle(brain._splatlingSweepEnd - brain._splatlingSweepYaw) * dir;
        const isLongStream = arch.key === 'hyper' || arch.key === 'hypershort';
        const baseRate = (isLongStream && Number.isFinite(_spOv?.monoSweepRate))
          ? _spOv.monoSweepRate
          : (arch.monoSweepRate || 1.05);
        if (isLongStream && remToEnd <= 0) {
          // Hydra (4.33s) & Heavy Edit (3.0s) streams: bounce cleanly inside forward [-halfArc, +halfArc] instead of over-spinning behind
          const newDir = -dir;
          const clampedRel = clamp(wrapAngle(brain._splatlingSweepEnd - baseYaw), -halfArc, halfArc);
          brain._splatlingSweepDir = newDir;
          brain._splatlingSweepYaw = wrapAngle(baseYaw + clampedRel);
          brain._splatlingSweepEnd = wrapAngle(baseYaw + (newDir > 0 ? halfArc : -halfArc));
        } else {
          const tailMod = remToEnd <= 0 ? 0.65 : (0.92 + 0.16 * remFrac);
          const rate = baseRate * skipBoost * tailMod;
          brain._splatlingSweepYaw = wrapAngle(brain._splatlingSweepYaw + dir * rate * safeDt);
        }
      }
      _splatlingAimOut.wantYaw = brain._splatlingSweepYaw;
      _splatlingAimOut.wantPitch = Number.isFinite(ctx?.currentWantPitch) ? ctx.currentWantPitch : (arch.paintPitchFlat ?? 0);
      aimOut = _splatlingAimOut;
    }

    // Active lateral strafe ("カニ歩き塗り") during stream emission via Track A resolvePathStrafeScale
    if (wantMove && move) {
      const _spOvStrafe = (arch.key === 'hyper' || arch.key === 'hypershort') ? getWeaponTurfOverride(actor.weapon) : null;
      let baseStrafe = Number.isFinite(_spOvStrafe?.paintStrafe) ? _spOvStrafe.paintStrafe : arch.paintStrafe;
      if (arch.key === 'hypershort') {
        baseStrafe = Math.min(baseStrafe, 0.34);
      } else if (arch.key === 'hyper' && remFrac < 0.45 && (cache?.sampledMidOwn ?? 0) >= 0.72) {
        baseStrafe *= 0.45;
      }
      const stuckCut = (arch.key === 'hyper' || arch.key === 'hypershort') &&
        ((brain?._trueStuckT || 0) > 0.08 || (brain?.noProg || 0) > 0.08);
      // A stuck bot never strafes. Avoid the route lookup and eight water
      // checks when their result would be discarded.
      const hasNav = Array.isArray(brain?.path) && brain.path.length > 1 && (G?.nav?.nodes?.length || 0) > 4;
      const pathScale = stuckCut || ctx?.suppressStrafe ? 0 : (hasNav ? getSplatlingPathStrafeScale(brain, G, actor, w, ctx) : 1.0);
      const strafe = baseStrafe * pathScale;
      if (strafe > 0) {
        applyLateralStrafeInPlace(brain, actor, safeDt, move, baseYaw, strafe, cache?.flankBias || 0);
      }
      if (ctx) ctx.strafeHandled = true;
    } else if (ctx?.suppressStrafe && ctx) {
      ctx.strafeHandled = true;
    }
    return aimOut;
  }

  // 4. Active spin-up charging: respect archetype spin target & floor-pitch safety contract
  if (wr.charging) {
    // Nautilus 47 (C10-NT1): conditional Charge Keep in turf paint under strict 4-guard
    if (
      canWeaponChargeKeep(w, arch) &&
      !wantPaintNow &&
      onOwnInk &&
      wantMove &&
      !coolerPending &&
      chargeVal >= 0.45 &&
      pathRem > 8.0 &&
      safeInk >= 0.35 &&
      (brain?._splatlingPaintKeepCount || 0) < 2
    ) {
      it.fire = true;
      it.squid = true;
      if (brain) brain._splatlingPaintKeepCount = (brain._splatlingPaintKeepCount || 0) + 1;
      if (ctx) ctx.strafeHandled = true;
      return;
    }
    const wave = humanCadenceWave(brain, actor);
    let targetSpin = arch.paintTargetSpin + wave * arch.paintSpinJitter;
    if (arch.dualMode) {
      // Ballpoint short-range paint contract (~0.24; [G1-COND-2] ablation proved +244.5 m² over far-hybrid)
      targetSpin = clamp(targetSpin, 0.22, 0.26);
      if (brain) brain._splatlingDownpourLong = false;
    } else {
      // Standard splatling full spin-up contract (>= 0.88)
      targetSpin = clamp(targetSpin, STANDARD_PAINT_MIN_SPIN, 1.0);
    }

    // Prevent 1-frame charge-release chatter when ink is near abortInk off own ink:
    // only trigger early low-ink release once chargeVal >= 0.25 (meaningful burst) or true empty (< 0.08).
    const lowInkAbort = arch.dualMode ? (safeInk < 0.08 || (safeInk < abortInk && chargeVal >= 0.20)) : (safeInk < abortInk);
    const quickEarlyCommit = arch.key === 'quick' && chargeVal >= 0.25 && pitchReady && (!wantPaintNow || safeInk < 0.18);
    if (chargeVal >= targetSpin || lowInkAbort || quickEarlyCommit) {
      if (!pitchReady && !lowInkAbort) {
        // Hold spin while aimPitch recovers from floor-look (bot-turf-paint.test.mjs contract)
        it.fire = true;
        it.squid = false;
      } else {
        it.fire = false;
        it.squid = false;
        // A Fire-off edge releases a paid spin. Diving on that same frame
        // cancels the charge before the catalogue runner can start its stream.
        if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
        if (brain) {
          brain._splatlingHold = 0;
          brain._splatlingPaintKeepCount = 0;
          brain.paintPause = arch.paintPauseOnRelease;
          brain._splatlingShotCount = (brain._splatlingShotCount || 0) + 1;
        }
      }
    } else {
      it.fire = true;
      it.squid = false;
    }
    if (ctx) ctx.strafeHandled = true;
    if (brain && ctx?.preserveAim !== true && Number.isFinite(baseYaw) && chargeVal >= targetSpin - 0.22) {
      const _spOv = getWeaponTurfOverride(actor.weapon);
      const halfArc = Number.isFinite(_spOv?.monoHalfArc) ? _spOv.monoHalfArc : (arch.monoHalfArc || 0.76);
      const lNeed = cache?.leftNeed || 0;
      const rNeed = cache?.rightNeed || 0;
      const nextStartRight = Math.abs(lNeed - rNeed) > 0.12 ? (rNeed > lNeed) : (brain._splatlingSweepDir !== 1);
      _splatlingAimOut.wantYaw = wrapAngle(baseYaw + (nextStartRight ? -halfArc * 0.75 : halfArc * 0.75));
      _splatlingAimOut.wantPitch = Number.isFinite(ctx?.currentWantPitch) ? ctx.currentWantPitch : (arch.paintPitchFlat ?? 0);
      return _splatlingAimOut;
    }
    return null;
  }

  // 5. Idle / ready to spin up next paint burst
  // Never start a charge in multiActive when ink is below abortInk + margin (prevents 1-frame abort chatter off own ink)
  const minStartInk = Math.max(0.10, abortInk + 0.02);
  if (wantPaintNow && safeInk >= minStartInk && (wr.cooldown || 0) <= EPS) {
    it.fire = true;
    it.squid = false;
  } else if (wantPaintNow && safeInk < minStartInk) {
    // Clear the caller's paint intent as well as declining a new spin.
    it.fire = false;
  } else if (!wantPaintNow && onOwnInk && wantMove && !coolerPending) {
    // Reposition quickly via squid-swim when current sector is already painted
    it.fire = false;
    it.squid = true;
  }
}

/**
 * Applies Splatoon 3 Splatling combat AI.
 *
 * Archetype highlights:
 * - Mini Splatling (`quick`): brisk partial-charge close duels + high-mobility strafing.
 * - Heavy Splatling (`standard`): preserves proven 0.39 / 0.66 / 0.88 distance spin curve + kiting.
 * - Hydra Splatling (`hyper`): commits to full charge (40 dmg 3-shot bonus) at mid/long range;
 *   emergency partial spin only when point-blank rushed, with strong spacing discipline.
 * - Ballpoint Splatling (`downpour`): short-range 3F high-mobility close duels (~0.26) with
 *   short-mode recharge vs. long-range pinpoint beam (~0.90) with bounded tail recharge.
 * - Nautilus 47 (`serein`): authentic squid Charge Keep when LOS breaks or closing on own ink,
 *   plus bounded mid-stream recharge to extend pressure.
 * - Heavy Edit Splatling (`hypershort`): commits to full charge for 3F ultra-rapid fire at
 *   mid/long range while aggressively strafing with 0.086 run speed during stream.
 *
 * Returns `null` so the engine's natural aim & human `aimError` pipeline remains completely untouched.
 */
export function applySplatlingCombat(brain, G, actor, dt, move, ctx) {
  const it = actor?.intent;
  const wr = actor?.weaponRunner;
  if (!it || !wr || !ctx) return null;
  syncSplatlingLifeState(brain, actor);
  if (actor.alive === false || actor.superJumpState || !specialAllowsMain(actor) || actor.climbing) return null;
  const safeDt = dt > 0 && dt < 0.5 ? dt : 1 / 60;
  const w = actor.weapon;
  const arch = resolveSplatlingArchetype(w);
  const subInkFrac = Number.isFinite(ctx.inkFrac) ? ctx.inkFrac : 1;
  const suppressSub =
    (arch.key === 'hyper' && (wr.charging || wr.streaming || (w?.sub === 'autobomb' && subInkFrac < 0.85))) ||
    (arch.key === 'hypershort' && (wr.charging || wr.streaming));
  const subPending = Boolean(it.sub || brain?._bombAim || brain?._releaseBomb);
  // #2092 broadened the sub gate below for hyper/hypershort only. Non-target
  // splatlings (barrel/quick/downpour/serein) must keep the baseline gate
  // exactly (`it.sub || it.special`): identity verification showed the
  // broadened gate leaking into them (fire/movement changes vs main).
  const isTargetSplatling = arch.key === 'hyper' || arch.key === 'hypershort';
  if (!wr.aimingSub && !it.special && suppressSub && subPending) {
    it.sub = false;
    if (brain) {
      brain._bombAim = false;
      brain._releaseBomb = false;
    }
  } else if (it.special || (isTargetSplatling ? (subPending || wr.aimingSub) : it.sub)) {
    it.fire = false;
    return null;
  }
  const rechargeAllowed = canWeaponRecharge(w, arch);
  const keepAllowed = canWeaponChargeKeep(w, arch);

  const dist = Number.isFinite(ctx.dist) ? ctx.dist : 0;
  const range = Number.isFinite(ctx.range) && ctx.range > 0 ? ctx.range : (w?.range || 18);
  const dx = Number.isFinite(ctx.dx) ? ctx.dx : 0;
  const dz = Number.isFinite(ctx.dz) ? ctx.dz : 0;
  const enemyVisible = Boolean(ctx.enemyVisible);
  const aimed = Boolean(ctx.aimed);
  const off = Number.isFinite(ctx.off) ? ctx.off : 0;
  const inkFrac = Number.isFinite(ctx.inkFrac) ? ctx.inkFrac : 1;
  const chargeVal = Number.isFinite(wr.charge) ? wr.charge : 0;

  const safeDist = dist > 0.01 ? dist : 0.01;
  const nx = dx / safeDist;
  const nz = dz / safeDist;
  const onOwnInk = actor.groundTeam === 1;
  const inThreatRange = dist < range * 1.12;
  const isQuick = arch.key === 'quick';
  if (isQuick && brain) {
    if (wr.streaming) {
      brain._splatlingWasStreaming = true;
      brain._splatlingBurstWindow = 0.45;
    } else if (brain._splatlingWasStreaming) {
      brain._splatlingWasStreaming = false;
      brain._splatlingBurstWindow = 0.45;
    } else if ((brain._splatlingBurstWindow || 0) > 0) {
      brain._splatlingBurstWindow = Math.max(0, brain._splatlingBurstWindow - safeDt);
    }
  }
  if (isQuick && (wr.charging || wr.streaming)) {
    if (brain) brain.dodgeCd = Math.max(brain.dodgeCd || 0, 0.25);
    it.jump = false;
  }
  // DUEL-20261211-EXAM-HOP / DUEL-20261211-SPLATLING-HOP: splatlings must not
  // dodge-hop while charging. Catalog 11.3.0 charge frames / InkEmptyChargeTimes
  // (airborne charge rate = 1/times in the catalog runner, default 3):
  //   hyper 120F/150F x3 (1/3, full-charge 40dmg), downpour 1F/100F x6 (1/6),
  //   hypershort 60F/120F x3 (1/3, full-charge 3F fire rate).
  // Standard (48F/72F x3) and serein (38F/76F x5) share the airborne penalty but
  // measured negative under the same rule (standard: all three sets; serein:
  // 101..808 NZAP set), so they are not suppressed -- see reports/inkwave-bot-weapon-duel-20261211.md.
  // Upstream bots.js hops on lastDamage<0.25 (the under-fire window) after this
  // hook position, so floor dodgeCd (refreshed every tick) and clear jump,
  // mirroring the quick branch above. Failing input: charging at 10m, charge
  // 0.30, jump preset true, dodgeCd 0 -> base kept the hop and charge crawled
  // at the airborne rate under fire; expected jump=false, dodgeCd>=0.25, fire
  // decision unchanged. Regression tests: bot-examiner-charge-hop-20261211.test.mjs
  // (hypershort) and bot-splatling-charge-hop-20261211.test.mjs (the rest).
  // Own state only (arch.key from own weapon, wr.charging).
  // Scoped to charging: a streaming hop does not slow the timer-based stream
  // cadence, and the charging+streaming variant measured direction-negative
  // vs s3-shooter-long on 101..808 (-0.118, see reports/inkwave-bot-weapon-duel-20261211.md), so streaming
  // keeps the upstream hop for dodging.
  if (
    wr.charging &&
    (arch.key === 'hyper' || arch.key === 'downpour' || arch.key === 'hypershort')
  ) {
    if (brain) {
      brain.dodgeCd = Math.max(brain.dodgeCd || 0, 0.25);
      brain._splatlingHopSuppressed = true;
    }
    it.jump = false;
  }

  if (brain && (brain._splatlingRechargeCd || 0) > 0) {
    brain._splatlingRechargeCd = Math.max(0, brain._splatlingRechargeCd - safeDt);
  }

  // 1. Nautilus active Charge Keep management (stored charge in squid form)
  if (keepAllowed && wr.catalogState?.stored) {
    const keepT = (brain?._splatlingKeepT || 0) + safeDt;
    if (brain) brain._splatlingKeepT = keepT;

    const readyPop = enemyVisible && dist < range * 1.06 && (aimed || off < 0.26 || keepT >= 0.22 || dist < range * 0.55);
    const keepExpired = keepT >= arch.keepMaxSec || !onOwnInk || inkFrac < arch.keepInkFloor;

    if (readyPop) {
      // Pop out of squid form to unleash the stored charge
      it.squid = false;
      it.fire = true;
      if (brain) brain._splatlingKeepT = 0;
      return null;
    }
    if (keepExpired) {
      // Surface with fire=true so catalogState.stored is consumed instead of stalling uncleared
      it.squid = false;
      it.fire = true;
      if (brain) brain._splatlingKeepT = 0;
      return null;
    }
    // Maintain squid charge-keep while repositioning on own ink
    it.fire = true;
    it.squid = true;
    return null;
  } else if (brain && brain._splatlingKeepT) {
    brain._splatlingKeepT = 0;
  }

  // 2. Active firing stream: track, kite/strafe, and handle authentic Recharge / Charge Keep
  if (wr.streaming) {
    const elapsed = resolveStreamElapsedSec(wr);
    const remFrac = resolveStreamRemainingFrac(wr);

    // Nautilus: if LOS breaks mid-stream with ample charge left on own ink, dive into Charge Keep
    if (
      keepAllowed &&
      !enemyVisible &&
      onOwnInk &&
      remFrac > 0.25 &&
      inkFrac > arch.keepInkFloor &&
      (brain?.lostTimer || 0) > 0.06 &&
      (brain?.lostTimer || 0) <= arch.keepMaxSec
    ) {
      it.fire = true;
      it.squid = true;
      if (brain) brain._splatlingKeepT = safeDt;
      return null;
    }

    // Ballpoint & Nautilus: bounded tactical recharge while target stays visible in range
    if (rechargeAllowed && enemyVisible && inThreatRange && (brain?._splatlingRechargeCd || 0) <= 0) {
      // Ballpoint close duel: recharge right before 0.50s to stay in fast 3F short-range mode
      if (
        arch.dualMode &&
        dist < range * arch.combatCloseDistRatio &&
        inkFrac >= arch.rechargeInkFloor &&
        elapsed >= DOWNPOUR_SHORT_MODE_SEC - 0.06 &&
        elapsed < DOWNPOUR_SHORT_MODE_SEC + 0.04
      ) {
        it.fire = true;
        it.squid = false;
        if (brain) brain._splatlingRechargeCd = 0.70;
        return null;
      }

      // Nautilus tail recharge to finish a visible foe.
      // Ballpoint (arch.dualMode) is excluded because current runtime resets streamElapsed on recharge
      // back into short-range mode; re-enable if runtime later preserves long-range mode on recharge.
      if (!arch.dualMode && remFrac > 0.02 && remFrac <= arch.rechargeStreamMinFrac && inkFrac >= arch.rechargeInkFloor) {
        it.fire = true;
        it.squid = false;
        if (brain) brain._splatlingRechargeCd = 0.85;
        return null;
      }
    }

    // Default: keep Fire released so the stream completes cleanly
    it.fire = false;
    it.squid = false;

    // Spacing & human-like lateral strafe while streaming
    if (enemyVisible && move && typeof move.set === 'function') {
      const side = (brain?.strafeS || 0.6) * (Math.sin((brain?.t || 0) * 2.4 + (actor.id || 0) * 1.1) >= 0 ? 1 : -1);
      if (dist < range * arch.retreatRangeRatio) {
        // Kite backward + strafe when rushed inside preferred range
        const mvx = -nx * 0.78 - nz * side * arch.streamStrafeRatio;
        const mvz = -nz * 0.78 + nx * side * arch.streamStrafeRatio;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      } else if (dist < range * 1.05) {
        // Lateral strafe duel (especially strong on Mini, Heavy Edit, and Ballpoint short mode)
        const strafeBoost = (arch.dualMode && elapsed < DOWNPOUR_SHORT_MODE_SEC) ? 0.58 : arch.streamStrafeRatio;
        const fwdWeight = (isQuick && dist >= range * 0.72) ? 0.75 : 0.45;
        const mvx = move.x * fwdWeight - nz * side * strafeBoost;
        const mvz = move.z * fwdWeight + nx * side * strafeBoost;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      }
    }
    const leadElapsed = elapsed + safeDt;
    if (arch.dualMode && enemyVisible && leadElapsed >= DOWNPOUR_SHORT_MODE_SEC) {
      return computeDownpourLongRangeLeadAim(brain, actor, ctx, leadElapsed);
    }
    return null;
  }

  // 3. Active combat engagement: visible enemy within threat range
  if (enemyVisible && inThreatRange && inkFrac > 0.06) {
    const wave = humanCadenceWave(brain, actor);
    let wantSpin;
    let maxHold;

    const editUnderFire =
      arch.key === 'hypershort' &&
      dist < range * 0.74 &&
      ((Number.isFinite(actor.lastDamage) && actor.lastDamage < 0.6) ||
       (Number.isFinite(actor.hp) && actor.hp < 65));
    if (dist < range * arch.combatCloseDistRatio) {
      wantSpin = clamp(arch.combatCloseSpin + wave * 0.03, 0.22, 0.62);
      maxHold = arch.maxHoldClose;
    } else if (editUnderFire) {
      wantSpin = clamp(0.62 + wave * 0.02, 0.58, 0.66);
      maxHold = arch.maxHoldClose;
    } else if (dist < range * arch.combatMidDistRatio) {
      if (arch.fullChargeDamageBonus || arch.fullChargeFireRateBonus) {
        // Hydra (40 dmg 3-shot) and Heavy Edit (3F fire rate) strictly require charge >= 1.0
        wantSpin = 1.0;
      } else {
        wantSpin = clamp(arch.combatMidSpin + wave * 0.03, 0.55, 0.85);
      }
      maxHold = arch.maxHoldFar;
    } else {
      if (arch.fullChargeDamageBonus || arch.fullChargeFireRateBonus) {
        wantSpin = 1.0;
      } else {
        wantSpin = clamp(arch.combatFullSpin + wave * 0.025, 0.84, 0.98);
      }
      maxHold = arch.maxHoldFar;
    }

    if (
      isQuick &&
      !wr.charging &&
      actor.weapon?.sub === 'burst' &&
      (brain?._splatlingBurstWindow || 0) > 0 &&
      specialAllowsSub(actor) &&
      aimed &&
      dist >= 4.5 &&
      dist <= 14.5 &&
      inkFrac >= 0.55 &&
      (brain?.bombCd || 0) <= 0
    ) {
      it.sub = true;
      it.fire = false;
      it.squid = false;
      if (brain) {
        brain.bombCd = 3.5;
        brain._splatlingBurstWindow = 0;
      }
      return null;
    }

    if (!wr.charging) {
      if ((wr.cooldown || 0) <= EPS && (brain?.react || 0) <= 0.15) {
        it.fire = true;
        it.squid = false;
        if (brain) brain._splatlingHold = 0;
        // DUEL-20261211-SPLATLING-HOP (PR #2110 review): the runner only reports `charging` from the
        // next tick, so the press tick would still allow the under-fire hop and start the charge
        // airborne. Apply the same suppression on the press tick for the same archetypes.
        if (arch.key === 'hyper' || arch.key === 'downpour' || arch.key === 'hypershort') {
          if (brain) {
            brain.dodgeCd = Math.max(brain.dodgeCd || 0, 0.25);
            brain._splatlingHopSuppressed = true;
          }
          it.jump = false;
        }
      } else if (dist < range * arch.retreatRangeRatio && onOwnInk) {
        // Brief post-stream squid dip to restore range advantage when rushed
        if (move && typeof move.set === 'function') {
          const side = brain?.strafeS || 0.5;
          const mvx = -nx * 0.84 - nz * side * 0.42;
          const mvz = -nz * 0.84 + nx * side * 0.42;
          const ml = Math.hypot(mvx, mvz);
          if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
        }
        it.fire = false;
        it.squid = true;
      }
    } else {
      // Currently charging
      if (chargeVal < wantSpin) {
        it.fire = true;
        it.squid = false;
        if (brain) brain._splatlingHold = 0;
      } else {
        const hold = (brain?._splatlingHold || 0) + safeDt;
        if (brain) brain._splatlingHold = hold;
        if (aimed || off < 0.22 || hold >= maxHold) {
          it.fire = false;
          it.squid = false;
          if (brain) {
            brain._splatlingHold = 0;
            brain._splatlingShotCount = (brain._splatlingShotCount || 0) + 1;
          }
        } else {
          it.fire = true;
          it.squid = false;
        }
      }

      // Movement & spacing discipline while charging
      if (move && typeof move.set === 'function' && dist < range * arch.retreatRangeRatio) {
        const side = brain?.strafeS || 0.45;
        const mvx = -nx * 0.80 - nz * side * 0.45;
        const mvz = -nz * 0.80 + nx * side * 0.45;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      } else if (isQuick && move && typeof move.set === 'function') {
        const side = (brain?.strafeS || 0.6) * (Math.sin((brain?.t || 0) * 2.4 + (actor.id || 0) * 1.1) >= 0 ? 1 : -1);
        const curLen = Math.hypot(move.x || 0, move.z || 0);
        const baseX = curLen > 1e-4 ? (move.x / curLen) : 0;
        const baseZ = curLen > 1e-4 ? (move.z / curLen) : 0;
        const mvx = baseX * 0.35 - nz * side * 0.72;
        const mvz = baseZ * 0.35 + nx * side * 0.72;
        const ml = Math.hypot(mvx, mvz);
        if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
      }
      if (move && typeof move.multiplyScalar === 'function') {
        if (isQuick || arch.key === 'hyper' || arch.key === 'hypershort') {
          // Undo upstream bots.js (0.45x) double-slowdown before applying chargeMoveScale
          const curLen = Math.hypot(move.x || 0, move.z || 0);
          if (curLen > 1e-4 && typeof move.set === 'function') {
            move.set(move.x / curLen, 0, move.z / curLen);
          }
        }
        move.multiplyScalar(arch.chargeMoveScale);
      }
    }

    return null;
  }

  // 3b. Ink exhausted mid-spin: release immediately instead of holding Fire forever
  if (wr.charging && inkFrac <= 0.06) {
    it.fire = false;
    it.squid = false;
    if (brain) brain._splatlingHold = 0;
    return null;
  }

  // 4. Charging while enemy broke LOS or moved out of range
  if (wr.charging) {
    const lost = brain?.lostTimer || 0;

    // Nautilus: use Charge Keep on own ink to close distance or flank after LOS break
    if (
      keepAllowed &&
      onOwnInk &&
      chargeVal >= 0.45 &&
      inkFrac > arch.keepInkFloor &&
      ((!enemyVisible && lost > 0.05 && lost <= arch.keepMaxSec) || (enemyVisible && !inThreatRange))
    ) {
      it.fire = true;
      it.squid = true;
      if (brain) brain._splatlingKeepT = safeDt;
      return null;
    }

    // Cancel stale charge when target stays hidden (longer grace for Hydra high charge)
    const cancelLostGrace = (arch.key === 'hyper' && chargeVal >= 0.70) ? 1.15 : 0.65;
    if (!enemyVisible && lost > cancelLostGrace) {
      it.fire = false;
      it.squid = false;
      if (brain) brain._splatlingHold = 0;
    }
  }

  return null;
}

/** Brake only the final movement intent of a grounded, actively charging Turf bot.
 * Applies to splatlings, long chargers and the full-draw Wellstring V.
 * Ordinary short-charge variants and already-loaded shots retain their movement.
 */
export function brakeTurfPaintChargeAtEnemyInk(brain, G, actor, dt, physics) {
  const wr = actor?.weaponRunner, it = actor?.intent;
  if (brain?.mode !== 'paint' || G?.match?.mode !== 'turf' || !wr?.charging ||
      wr.streaming || wr.catalogState?.pending || (wr.catalogState?.rounds || 0) > 0 ||
      !it?.fire || it.squid || it.jump || it.sub || it.special ||
      actor.form !== 'kid' || !actor.grounded || actor.climbing || actor.specialActive ||
      actor.ground?.grate || (actor.groundTeam !== 0 && actor.groundTeam !== 1)) return false;
  const w = actor.weapon;
  const family = w?.catalogRecord?.family ?? w?.behaviorKind ?? w?.kind;
  const id = w?.catalogRecord?.id ?? w?.id;
  const protectedCharge = family === 'splatling' ||
    (family === 'charger' && (id === 's3-charger-long' || id === 's3-charger-longscope' || id === 's3-charger-pencil')) ||
    (family === 'stringer' && id === 's3-stringer-explosion');
  if (!protectedCharge || typeof G.paint?.sample !== 'function' || typeof G.physics?.groundProbe !== 'function') return false;

  const move = it.move, pos = actor.pos, vel = actor.vel;
  if (!move || !vel) return false;
  const mag = Math.hypot(move.x, move.z);
  if (!(mag > 0.01)) return false;
  const vx = vel.x, vz = vel.z;
  const speed = Math.hypot(vx, vz);
  const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 1 / 20) : 1 / 60;
  const minBrake = physics.runDecel * physics.runDecelMin;
  const reach = Math.min(0.95, 0.13 + speed * step + speed * speed / (2 * minBrake));
  const mx = move.x / mag, mz = move.z / mag;
  // Predict the same foot support as the grounded kid, including curbs that
  // the footprint meets before the centre. Native support also carries paint
  // ownership through thin trims. Do not overwrite the actor's current ground.
  const ground = brain._paintChargeGroundProbe ??= { normal: pos.clone() };
  const ahead = (dx, dz) => {
    const samples = Math.ceil(reach / 0.13);
    for (let i = 1; i <= samples; i++) {
      const d = reach * i / samples;
      G.physics.groundProbe(pos.x + dx * d, pos.y, pos.z + dz * d,
        physics.stepUp, physics.stepDown, physics.footRadius, ground, false);
      if (!ground.hit || ground.grate || ground.face < 0) break;
      const t = G.paint.sample(ground.face, ground.u, ground.v);
      if (t === 2 - actor.team) return true;
    }
    return false;
  };
  const hasMomentum = speed > 0.35;
  const ux = hasMomentum ? vx / speed : mx, uz = hasMomentum ? vz / speed : mz;
  if (!ahead(ux, uz) && (!hasMomentum || ux * mx + uz * mz > 0.94 || !ahead(mx, mz))) return false;
  move.set(0, 0, 0);
  // Holding at the ink edge is deliberate, not a stuck route. Without this the
  // next tail may hop (interrupting the charge) or skip the paint waypoint.
  brain.noProg = 0;
  brain._trueStuckT = 0;
  brain.stuck = 0;
  return true;
}
