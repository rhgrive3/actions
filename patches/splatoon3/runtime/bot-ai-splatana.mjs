import { getWeaponTurfOverride } from './bot-ai-weapon-turf-overrides.mjs';
// Dedicated Splatoon 3 Splatana (ワイパー系) Bot AI module.
// Grounded in authentic Splatoon 3 gameplay mechanics and weapon wiki data:
// - Inkipedia Splatana Stamper (ジムワイパー / s3-saber-normal): https://splatoonwiki.org/wiki/Splatana_Stamper
// - Inkipedia Splatana Wiper (ドライブワイパー / s3-saber-lite): https://splatoonwiki.org/wiki/Splatana_Wiper
// - Inkipedia Mint Decavitator (デンタルワイパーミント / s3-saber-heavy): https://splatoonwiki.org/wiki/Mint_Decavitator
// - Splatoon 3 Wiki* ブキ/ワイパー属: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%AF%E3%82%A4%E3%83%91%E3%83%BC%E5%B1%9E
//
// Fair-play invariants:
// - Never mutates weapon stats, damage, range, ink cost, or aimError.
// - Never reads live enemy position/velocity when enemy is hidden (no wallhack).
// - Controls only standard player inputs (fire, squid, sub, move, yaw/pitch lead).
// - O(1) time and zero per-tick heap allocations on the steady-state hot path.

import { specialAllowsMain, specialAllowsSub } from './bot-special-movement.mjs';
import { resolvePathStrafeScale } from './bot-turf-paint.mjs';
import { LOCK_NO_ANTIJITTER, LOCK_NO_MOVE_SMOOTHING, setCombatLock } from './bot-combat-locks.mjs';

const HZ = 60;
const EPS = 1e-6;
const FULL_CHARGE = 1.0 - 1e-5;
const INV_UINT32 = 2.3283064365386963e-10; // 1 / 2^32

function finite(v, fallback) {
  return Number.isFinite(v) ? v : fallback;
}

function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a) {
  if (!Number.isFinite(a)) return 0;
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export const SPLATANA_PROFILES = Object.freeze({
  normal: Object.freeze({
    archetype: 'normal', // ジムワイパー (Splatana Stamper)
    horizRange: 16.5,
    vertRange: 20.5,
    horizSpeed: 169.2,   // 2.82 * 60
    vertSpeed: 48.0,     // 0.80 * 60
    chargeBulletDelay: 6 / HZ,
    stepMin: 1.6,        // Closer than this risks stepping past the enemy
    stepMax: 4.5,        // Step (3.0m) + vertical slash reach (~1.5m)
    stepHyst: 0.45,      // Schmitt-trigger hysteresis around lunge band
    stepCommitCharge: 0.48,   // Commit forward stick smoothly before release
    stepSuppressCharge: 0.64, // Last ~7F suppresses accidental forward step
    prefDistRatio: 0.78, // Mid-long spacing: outrange short shooters
    prefDistMax: 13.8,
    kiteChargeDist: 9.2, // Backpedal-kite while charging vertical wave at mid-close
    kiteBackBias: -0.58,
    preferHorizCloseDist: 0, // Stamper relies on Charge -> Horiz cross-slash even at mid-close
    horizHyst: 0,
    agileCloseDist: 0,
    agileFwdBias: 0,
    ambushCloseMin: 0,
    ambushCloseMax: 0,
    ambushFwdBias: 0,
    lowInkChargeFrac: 0.14,  // 11.7% charge ink cost
    inkRecoverFrac: 0.18,
    inkRecoverExitFrac: 0.36,
    paintPitch: -0.035,
    paintSweepAmp: 0.22,
    paintStrafe: 0.92,
    bandHoldMin: 1.6,
    bandHoldMax: 2.4,
    bandLeadYaw: 0.08,
    laneStepYaw: 0.36,
    maxFollowYaw: 0.44,
    usePathChargeInTurf: true,
    reserveWindow: 11 / HZ,
    chargeHoldMax: 0.26,
    stepHoldMax: 0.16,
    holdJitter: 0.032,
    comboWindow: 0.90,
    comboMaxSlashes: 1,  // Crisp 70 + 35 = 105 cross-slash combo
    strafeMinT: 0.62,
    strafeMaxT: 1.12,
    strafeSmooth: 7.5,
    latWeight: 0.90,
  }),
  lite: Object.freeze({
    archetype: 'lite', // ドライブワイパー (Splatana Wiper)
    horizRange: 13.0,
    vertRange: 16.5,
    horizSpeed: 198.0,   // 3.30 * 60
    vertSpeed: 72.0,     // 1.20 * 60
    chargeBulletDelay: 6 / HZ,
    stepMin: 1.2,
    stepMax: 4.3,        // Step (2.0m) + vertical slash reach (~2.6m safe margin)
    stepHyst: 0.35,
    stepCommitCharge: 0.20,   // Start forward turn-in early so 11 rad/s slew reaches dot >= 0.90
    stepSuppressCharge: 0.42, // Clears full 5F stepStick ring buffer cleanly
    prefDistRatio: 0.66, // Agile strafe-skirmish distance
    prefDistMax: 10.2,
    kiteChargeDist: 5.4,
    kiteBackBias: -0.25,
    preferHorizCloseDist: 8.8, // Fast 16F horiz slashes (112.5 DPS) + 0.0945 u/f walk speed
    horizHyst: 0.90,     // Hysteresis: enter <= 8.8m, exit > 9.7m
    agileCloseDist: 12.8,// Weave diagonally forward from mid range into skirmish band
    agileFwdBias: 0.42,
    ambushCloseMin: 0,
    ambushCloseMax: 0,
    ambushFwdBias: 0,
    lowInkChargeFrac: 0.09,  // Only 6% charge / 3% horiz ink cost
    inkRecoverFrac: 0.12,
    inkRecoverExitFrac: 0.28,
    paintPitch: -0.035,
    paintSweepAmp: 0.18,
    paintStrafe: 1.05,
    bandHoldMin: 1.35,
    bandHoldMax: 2.05,
    bandLeadYaw: 0.07,
    laneStepYaw: 0.34,
    maxFollowYaw: 0.42,
    usePathChargeInTurf: false,
    reserveWindow: 14 / HZ,
    chargeHoldMax: 0.13,
    stepHoldMax: 0.10,
    holdJitter: 0.020,
    comboWindow: 0.78,
    comboMaxSlashes: 2,  // 60 + 30 (+ 30) fast skirmish follow-up
    strafeMinT: 0.38,    // Brisk human crab-walk feints
    strafeMaxT: 0.74,
    strafeSmooth: 10.5,
    latWeight: 1.12,
  }),
  heavy: Object.freeze({
    archetype: 'heavy', // デンタルワイパーミント / スミ (Decavitator)
    horizRange: 13.5,
    vertRange: 15.0,
    horizSpeed: 138.0,   // 2.30 * 60
    vertSpeed: 42.0,     // 0.70 * 60
    chargeBulletDelay: 23 / HZ,
    stepMin: 2.2,        // Long 5.5m lunge passes through enemies closer than ~2.2m
    stepMax: 5.6,        // Tighter lunge ceiling prevents over-committing into shooter crossfire
    stepHyst: 0.50,      // Stay committed to lunge band up to 6.10m, exit below 2.0m
    stepCommitCharge: 0.48,
    stepSuppressCharge: 0.64,
    prefDistRatio: 0.74,
    prefDistMax: 11.8,
    kiteChargeDist: 9.5,
    kiteBackBias: -0.46,
    preferHorizCloseDist: 0, // Heavy horiz is slow (30F); rely on 80+40 combo & step 1-shot
    horizHyst: 0,
    agileCloseDist: 0,
    agileFwdBias: 0,
    ambushCloseMin: 5.8, // Just outside tighter lunge band
    ambushCloseMax: 7.4,
    ambushFwdBias: 0.30,
    lowInkChargeFrac: 0.22,  // Heavy 13% charge cost + 50F ink recovery lag
    inkRecoverFrac: 0.24,    // Brief squid-recover on own ink when outside immediate danger
    inkRecoverExitFrac: 0.44,
    paintPitch: -0.020,
    paintSweepAmp: 0.14,
    paintStrafe: 0.45,
    bandHoldMin: 1.8,
    bandHoldMax: 2.6,
    bandLeadYaw: 0.06,
    laneStepYaw: 0.40,
    maxFollowYaw: 0.48,
    usePathChargeInTurf: true, // Non-stepped charged slash emits a 4.8m-wide 7-lobe paint wave
    reserveWindow: 14 / HZ,
    chargeHoldMax: 0.26,
    stepHoldMax: 0.16,
    holdJitter: 0.035,
    comboWindow: 1.15,   // Generous window for 23F bullet delay + 32F cycle -> 80+40=120 combo
    comboMaxSlashes: 1,
    strafeMinT: 0.72,
    strafeMaxT: 1.28,
    strafeSmooth: 6.5,
    latWeight: 0.84,
  }),
});

const PROFILE_CACHE = new WeakMap();

/**
 * Checks whether the given weapon belongs to the Splatana (ワイパー) family.
 */
export function isSplatanaWeapon(weapon) {
  if (!weapon) return false;
  const catFam = weapon.catalogRecord?.family || weapon.family;
  if (catFam === 'splatana') return true;
  if (weapon.behaviorKind === 'splatana' || weapon.kind === 'splatana') return true;
  const src = weapon.sourceMainActor || weapon.catalogRecord?.sourceActor || weapon.catalogRecord?.sourceMainActor || '';
  const id = (weapon.id || '').toLowerCase();
  return src.includes('Saber') || src.includes('Splatana') || id.includes('saber') || id.includes('splatana') || id.includes('wiper');
}

/**
 * Resolves the exact Splatana archetype profile (Stamper / Wiper / Decavitator)
 * from catalogue metadata or weapon id, reading live catalogue speeds when present.
 * Uses a WeakMap cache to remain O(1) and zero-allocation on hot ticks.
 */
export function resolveSplatanaProfile(weapon) {
  if (weapon && typeof weapon === 'object') {
    const cached = PROFILE_CACHE.get(weapon);
    if (cached) return cached;
  }

  const src = weapon?.sourceMainActor || weapon?.catalogRecord?.sourceActor || weapon?.catalogRecord?.sourceMainActor || '';
  const id = (weapon?.id || '').toLowerCase();

  let base = SPLATANA_PROFILES.normal;
  if (src === 'WeaponSaberLite' || id.includes('saber-lite') || id.includes('wiper')) {
    base = SPLATANA_PROFILES.lite;
  } else if (src === 'WeaponSaberHeavy' || id.includes('saber-heavy') || id.includes('decavitator') || id.includes('dental')) {
    base = SPLATANA_PROFILES.heavy;
  } else if (src === 'WeaponSaberNormal' || id.includes('saber-normal') || id.includes('stamper') || id.includes('gym')) {
    base = SPLATANA_PROFILES.normal;
  }

  // Respect live catalogue parameters if present on the weapon record without mutating anything.
  const params = weapon?.catalogRecord?.parameters;
  let resolved = base;
  if (params) {
    const swing = params.spl__WeaponSaberParam?.SwingParam;
    const bv = params.BulletSaberVerticalParam;
    const bh = params.BulletSaberHorizontalParam;
    const reserveFrames = swing?.ReserveAcceptFrame;
    const vSpeed = bv?.MoveParam?.SpawnSpeed ? bv.MoveParam.SpawnSpeed * HZ : base.vertSpeed;
    const hSpeed = bh?.MoveParam?.SpawnSpeed ? bh.MoveParam.SpawnSpeed * HZ : base.horizSpeed;
    const vDelay = finite(swing?.ChargeSwingShotBulletFrame, base.chargeBulletDelay * HZ) / HZ;
    const resWin = Number.isFinite(reserveFrames) ? reserveFrames / HZ : base.reserveWindow;

    if (
      vSpeed !== base.vertSpeed ||
      hSpeed !== base.horizSpeed ||
      vDelay !== base.chargeBulletDelay ||
      resWin !== base.reserveWindow
    ) {
      resolved = Object.freeze({
        ...base,
        vertSpeed: vSpeed,
        horizSpeed: hSpeed,
        chargeBulletDelay: vDelay,
        reserveWindow: resWin,
      });
    }
  }

  if (weapon && typeof weapon === 'object') {
    PROFILE_CACHE.set(weapon, resolved);
  }
  return resolved;
}

function nextRand01(st) {
  st.rng = (Math.imul(st.rng, 1664525) + 1013904223) >>> 0;
  return st.rng * INV_UINT32;
}

function nextRandSigned(st) {
  return nextRand01(st) * 2 - 1;
}

function initRuntimeFields(st, actorId) {
  const seed = (Math.imul((actorId | 0) + 1, 2654435761) ^ 0x9e3779b9) >>> 0;
  st.rng = seed || 0x13579bdf;
  st.inStepBand = false;
  st.inHorizBand = false;
  st.inkRecovering = false;
  st.comboSlashesLeft = 0;
  st.strafeDir = (st.rng & 1) ? 1 : -1;
  st.strafeTimer = 0.45 + nextRand01(st) * 0.45;
  st.smoothSide = st.strafeDir * 0.75;
  st.turfStrafeDir = st.strafeDir;
  st.turfStrafeTimer = 1.6 + nextRand01(st) * 0.8;
  st.smoothYawOff = 0;
  st.laneIdx = 0;
  st.laneDir = st.strafeDir;
  st.pathChargeCd = 0;
  st.postPathSwimT = 0;
  st.torpedoPushT = 0;
  st.swingJitter = nextRandSigned(st);
  st.spacingBreath = nextRandSigned(st) * 0.45;
  st.life = null;
}

function resetSplatanaTransientState(st) {
  st.driveChargeReservePending = false;
  st.driveChargeReserveBefore = null;
  st.driveChargeReserveOwned = null;
  st.driveChargeReserveFallback = null;
  st.plan = 'idle';
  st.comboFollowupT = 0;
  st.comboSlashesLeft = 0;
  st.lastCombatSwingSerial = undefined;
  st.chargeHoldT = 0;
  st.wasCharging = false;
  st.lastCharge = 0;
  st.turfPathCharge = false;
  st.turfSwingCount = 0;
  st.smoothYawOff = 0;
  st.laneIdx = 0;
  st.laneDir = 1;
  st.pathChargeCd = 0;
  st.postPathSwimT = 0;
  st.torpedoPushT = 0;
  st.inStepBand = false;
  st.inHorizBand = false;
  st.inkRecovering = false;
  st.lastSwingSerial = undefined;
  st.rankedAimReady = false;
  st.rankedAimT = NaN;
}

function syncSplatanaLife(st, actor) {
  const life = typeof actor.netLife === 'number' && Number.isFinite(actor.netLife)
    ? actor.netLife
    : null;
  if (actor.alive === false) {
    resetSplatanaTransientState(st);
    st.life = life;
    return false;
  }
  if (life !== null) {
    if (st.life != null && st.life !== life) {
      resetSplatanaTransientState(st);
    }
    st.life = life;
  }
  return true;
}

function getSplatanaState(brain, actorId, rankedPaint = false) {
  // Ranked first runs native BotBrain and then overrides its steering.
  // Keep the ranked paint lane/target independent of that native prepass.
  const key = rankedPaint ? '_splatanaRankedPaintAI' : '_splatanaAI';
  let st = brain[key];
  if (!st) {
    st = brain[key] = {
      plan: 'idle',
      comboFollowupT: 0,
      chargeHoldT: 0,
      wasCharging: false,
      lastCharge: 0,
      turfPathCharge: false,
      turfSwingCount: 0,
      aimOut: { wantYaw: 0, wantPitch: 0 },
    };
  }
  if (st.rng === undefined) {
    initRuntimeFields(st, actorId);
  }
  return st;
}

// Only cancel a reservation object the native runner actually created for this
// bot's previous vertical request. Don't erase a horizontal tap that was already
// buffered, a paid charge, or a pending swing. The runner is unchanged.
function settleDriveChargeReserve(st, cs, keep) {
  const reserve = cs?.saberReserve;
  if (st.driveChargeReservePending && reserve?.held && reserve !== st.driveChargeReserveBefore) {
    const before = st.driveChargeReserveBefore;
    // The runner replaces the object when it accepts a new edge. Retain
    // an independently accepted horizontal tap until the replacement is used.
    if (before !== st.driveChargeReserveOwned) {
      st.driveChargeReserveFallback = before?.held === false ? before : null;
    }
    st.driveChargeReserveOwned = reserve;
  }
  st.driveChargeReservePending = false;
  st.driveChargeReserveBefore = null;
  if (reserve !== st.driveChargeReserveOwned) {
    st.driveChargeReserveOwned = null;
    st.driveChargeReserveFallback = null;
  }
  if (!keep && reserve && reserve === st.driveChargeReserveOwned) {
    cs.saberReserve = st.driveChargeReserveFallback ?? null;
    st.driveChargeReserveOwned = null;
    st.driveChargeReserveFallback = null;
  }
}

function setMove2D(move, x, z) {
  if (!move) return;
  const len = Math.hypot(x, z);
  if (Number.isFinite(len) && len > 1e-4) {
    if (typeof move.set === 'function') move.set(x / len, 0, z / len);
    else { move.x = x / len; move.y = 0; move.z = z / len; }
  } else {
    if (typeof move.set === 'function') move.set(0, 0, 0);
    else { move.x = 0; move.y = 0; move.z = 0; }
  }
}

/**
 * Prevents accidental forward-step lunge (saberStepRequested triggers when dot(move, aimDir) >= 0.9)
 * when we intentionally want a fast stationary/strafing vertical slash.
 */
export function suppressForwardStep(move, aimYaw, strafeSign) {
  if (!move || typeof move.x !== 'number') return;
  const fx = Math.sin(aimYaw);
  const fz = Math.cos(aimYaw);
  const dot = move.x * fx + move.z * fz;
  if (dot >= 0.78) {
    const sign = strafeSign >= 0 ? 1 : -1;
    const rx = Math.cos(aimYaw) * sign;
    const rz = -Math.sin(aimYaw) * sign;
    // Redirect to mostly lateral crab-walk (dot with aimDir ~ 0.35 << 0.90)
    setMove2D(move, fx * 0.35 + rx * 0.94, fz * 0.35 + rz * 0.94);
  }
}

/**
 * Direction-preserving forward-step suppressor for navOwnsMove paths.
 * saber-step.mjs evaluates raw dot(move, aimDir) without normalizing move, so
 * scaling move down in place keeps raw < 0.90 without deflecting off ledges/ramps.
 */
export function suppressForwardStepPreserveDir(move, aimYaw) {
  if (!move || typeof move.x !== 'number') return;
  const fx = Math.sin(aimYaw);
  const fz = Math.cos(aimYaw);
  const dot = move.x * fx + move.z * fz;
  if (dot >= 0.78) {
    const scale = 0.75 / dot;
    const nx = move.x * scale;
    const nz = move.z * scale;
    if (typeof move.set === 'function') move.set(nx, 0, nz);
    else { move.x = nx; move.y = 0; move.z = nz; }
  }
}

function requestSuppressForwardStep(move, aimYaw, strafeSign, ctx) {
  suppressForwardStep(move, aimYaw, strafeSign);
  if (ctx && !Object.isFrozen(ctx)) {
    ctx.suppressSplatanaForwardStep = true;
    ctx.suppressSplatanaAimYaw = aimYaw;
    ctx.suppressSplatanaStrafeSign = strafeSign;
  }
}

/**
 * Updates human-like irregular lateral strafing with smooth stick interpolation
 * and occasional same-direction feints (O(1), zero allocation).
 */
function updateHumanStrafe(st, profile, brain, safeDt) {
  st.strafeTimer -= safeDt;
  if (st.strafeTimer <= 0) {
    // 82% direction switch, 18% short same-direction feint to break metronomic feel
    if (nextRand01(st) < 0.82) {
      st.strafeDir = -st.strafeDir;
      st.strafeTimer = profile.strafeMinT + nextRand01(st) * (profile.strafeMaxT - profile.strafeMinT);
    } else {
      st.strafeTimer = (profile.strafeMinT * 0.55) + nextRand01(st) * (profile.strafeMinT * 0.45);
    }
    st.spacingBreath = nextRandSigned(st) * 0.55;
  }

  const rawTarget = st.strafeDir * (0.82 + 0.18 * Math.abs(st.swingJitter));
  const brainHint = typeof brain.strafeS === 'number' && Number.isFinite(brain.strafeS)
    ? clamp(brain.strafeS, -1, 1)
    : null;
  const blendedTarget = brainHint !== null
    ? (rawTarget * 0.65 + brainHint * 0.35)
    : rawTarget;

  const alpha = Math.min(1, safeDt * profile.strafeSmooth);
  st.smoothSide += (blendedTarget - st.smoothSide) * alpha;
  return st.smoothSide;
}

/**
 * Drives a clean Splatana horizontal tap-slash cycle compatible with main-weapon-catalog.mjs:
 * - Frame A (ready or inside ReserveAcceptFrame): fire = true (starts chargeF > 0 or registers saberReserve)
 * - Frame B (charging with charge > 0): fire = false (emits saber-horizontal immediately)
 */
function driveHorizontalTap(actor, wr, it, reserveWindow) {
  const cs = wr.catalogState;
  const prevFire = !!actor._prevIntent?.fire;
  const cd = wr.cooldown || 0;

  if (wr.charging) {
    // Release immediately on the frame after press so weak horizontal slash emits cleanly.
    it.fire = false;
    return;
  }
  if (cs?.pending || cs?.melee) {
    // Allow early input reservation only inside ReserveAcceptFrame on a fresh rising edge.
    if (reserveWindow > 0 && cd > EPS && cd <= reserveWindow + EPS && !prevFire && !cs?.saberReserve) {
      it.fire = true;
    } else {
      it.fire = false;
    }
    return;
  }
  if (cd <= EPS) {
    // Let an already-released saberReserve replay in 0F on !fire;
    // otherwise press immediately without a 1F !prevFire skip.
    it.fire = !(cs?.saberReserve && !cs.saberReserve.held);
    return;
  }
  if (reserveWindow > 0 && cd <= reserveWindow + EPS && !prevFire && !cs?.saberReserve) {
    it.fire = true;
    return;
  }
  it.fire = false;
}

/**
 * Turf War painting AI dedicated to Splatana weapons:
 * - Fast horizontal tap-slashing with smooth, natural lateral crab-walking ("カニ歩き塗り")
 *   for dense, ink-efficient turfing (preserves Stamper high turf rate).
 * - Occasional full-charge path-carving ("道作りタメ斬り") if enabled by profile,
 *   while suppressing accidental forward-step lunges that add post-swing lag.
 * - Decavitator stays on high-density horizontal slashes (higher ink & area efficiency than its charged slash).
 */
export function applySplatanaTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx) {
  if (!brain || !actor || !isSplatanaWeapon(actor.weapon)) return null;
  const it = actor.intent;
  const wr = actor.weaponRunner;
  if (!it || !wr) return null;

  const profile = resolveSplatanaProfile(actor.weapon);
  const rankedPaint = ctx?.rankedMode === true && ctx.rankedLayer === 2;
  const st = getSplatanaState(brain, actor.id, rankedPaint);
  if (!syncSplatanaLife(st, actor)) return null;
  // The combat reservation belongs to native state even when ranked paint
  // uses its own lane state. Clear only the bot-owned reservation on handoff.
  const nativeState = rankedPaint ? brain._splatanaAI : st;
  if (nativeState) {
    nativeState.lastCombatSwingSerial = undefined;
    if (actor.isBot === true && actor.weapon.id === 's3-saber-lite' &&
        (nativeState.driveChargeReservePending || nativeState.driveChargeReserveOwned)) {
      settleDriveChargeReserve(nativeState, wr.catalogState, false);
    }
  }
  if (rankedPaint && st.lastSwingSerial === undefined) st.lastSwingSerial = wr.catalogState?.saberSwing?.serial || 0;
  if (actor.superJumpState || actor.climbing || !specialAllowsMain(actor) || it.special) {
    st.chargeHoldT = 0;
    st.turfPathCharge = false;
    st.wasCharging = false;
    st.lastCharge = 0;
    st.inStepBand = false;
    st.inHorizBand = false;
    st.inkRecovering = false;
    st.postPathSwimT = 0;
    st.rankedAimReady = false;
    return null;
  }
  if (it.sub || brain._bombAim || wr.aimingSub) {
    it.fire = false;
    it.squid = false;
    st.chargeHoldT = 0;
    st.turfPathCharge = false;
    st.wasCharging = false;
    st.lastCharge = 0;
    st.postPathSwimT = 0;
    return null;
  }

  const safeDt = Number.isFinite(dt) && dt >= 0 ? dt : (1 / HZ);
  const rawBaseYaw = baseYaw;
  inkFrac = finite(inkFrac, 0);
  baseYaw = finite(baseYaw, 0);
  const curCharge = finite(wr.charge, 0);

  // Decay turf-only timers
  if ((st.pathChargeCd || 0) > 0) st.pathChargeCd = Math.max(0, st.pathChargeCd - safeDt);
  if ((st.postPathSwimT || 0) > 0) st.postPathSwimT = Math.max(0, st.postPathSwimT - safeDt);
  st.torpedoPushT = 0;

  // Reset combat-only timers when in turf paint mode
  st.comboFollowupT = 0;
  st.comboSlashesLeft = 0;
  st.chargeHoldT = 0;
  st.inStepBand = false;
  st.inHorizBand = false;
  if (profile.archetype !== 'heavy') {
    st.inkRecovering = false;
  }

  // Clear legacy charger-style paintPause stalls; Splatana cadence is governed by weapon cooldown & reserve
  if ((brain.paintPause || 0) > 0) {
    brain.paintPause = 0;
  }

  const cache = ctx?.cache || brain._turfMultiCache || null;
  const onOwnInk = actor.groundTeam === 1;
  const onEnemyInk = actor.groundTeam === 2;
  const timeLeft = Number.isFinite(ctx?.timeLeft)
    ? ctx.timeLeft
    : (Number.isFinite(G?.match?.time) ? G.match.time : (Number.isFinite(G?.timeLeft) ? G.timeLeft : 120));
  const suppressStrafe = Boolean(ctx?.suppressStrafe);
  const preserveAim = Boolean(ctx?.preserveAim);

  // RC-1 Fix: Clear combat-only heavy inkRecovering in turf paint so Decavitator never stalls on dry ground
  // or fragments into double-refills; Layer 2 handles clean refill & band-end squid transit handles ink recovery.
  st.inkRecovering = false;

  // RC-2 Fix: Strictly separate ctx.pitchReady (pure pitch gate) from ctx.needPaint (coverage latch).
  const pitchReady = typeof ctx?.pitchReady === 'boolean' ? ctx.pitchReady : true;
  const needPaint = typeof ctx?.needPaint === 'boolean'
    ? ctx.needPaint
    : Boolean(brain._turfPaintLatch ?? true);
  const minPaintInk = profile.archetype === 'lite' ? 0.06 : 0.10;
  const wantPaintNow = Boolean(needPaint && pitchReady && inkFrac > minPaintInk);

  // A serial is assigned on admission, before the delayed projectile exists.
  // In ranked Layer 2 keep the previous paint aim through that wind-up;
  // defer lane progression until the runner has actually released the shot.
  const rankedPending = rankedPaint && !!wr.catalogState?.pending;
  if (rankedPending) {
    it.fire = false;
    it.squid = false;
    if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
    if (preserveAim) return null;
    const out = st.aimOut;
    // Keep the desired angle (not the actual smoothed angle) so the normal
    // aim spring can finish turning. A pending shot inherited from another
    // mode has no ranked target; use the current ranked steering once.
    const recent = st.rankedAimReady && (!Number.isFinite(brain.t) ||
      !Number.isFinite(st.rankedAimT) || Math.abs(brain.t - st.rankedAimT) <= Math.max(.1, safeDt * 2));
    if (!recent) {
      out.wantYaw = finite(ctx?.currentWantYaw, finite(brain.aimYaw, baseYaw));
      out.wantPitch = finite(ctx?.currentWantPitch, finite(brain.aimPitch, profile.paintPitch));
    }
    st.rankedAimReady = true;
    st.rankedAimT = brain.t;
    return out;
  }
  // Track completed swings (including saberReserve replays via catalogState.saberSwing.serial)
  const swingSerial = wr.catalogState?.saberSwing?.serial || 0;
  const serialAdvanced = swingSerial > (st.lastSwingSerial || 0);
  if (serialAdvanced) {
    st.lastSwingSerial = swingSerial;
  }
  if (serialAdvanced || (st.wasCharging && !wr.charging)) {
    st.turfSwingCount++;
    st.turfPathCharge = false;
    // Step to next adjacent parallel lane (-1 -> 0 -> +1 -> 0 -> -1) once per completed swing
    let nextIdx = (st.laneIdx || 0) + (st.laneDir || 1);
    if (nextIdx > 1) { nextIdx = 0; st.laneDir = -1; }
    else if (nextIdx < -1) { nextIdx = 0; st.laneDir = 1; }
    st.laneIdx = nextIdx;
  }

  // Brief squid-swim dash along a freshly carved Stamper vertical runway when on own ink
  if ((st.postPathSwimT || 0) > 0 && onOwnInk && !wr.charging && !brain._coolerPickupPending && wantMove) {
    it.fire = false;
    it.squid = true;
    st.wasCharging = false;
    st.lastCharge = curCharge;
    return null;
  }

  // Decide whether to carve a long unpainted/enemy corridor with one full-charge non-stepped vertical slash.
  // Stamper (normal): gates inkFrac>0.55, effOwn<0.25, and longPathAhead (_pathRemaining>14).
  // Decavitator (heavy): path-charge wave (usePathChargeInTurf) with relaxed gates inkFrac>0.36,
  // effOwn<0.45 and no long-path requirement (release CD 1.1s vs normal 3.5s; see release branch).
  // Wiper (lite): usePathChargeInTurf=false, always horizontal band-painting.
  const longPathAhead = typeof brain._pathRemaining === 'function' ? brain._pathRemaining() > 14.0 : false;
  const effOwn = cache?.multiActive && Number.isFinite(cache.effOwn) ? cache.effOwn : 0.5;
  const _spNoChg = Boolean(actor.weapon?.catalogRecord?.parameters && getWeaponTurfOverride(actor.weapon)?.noTurfCharge);
  const isHeavyWave = profile.archetype === 'heavy';
  const wantPathCharge = !_spNoChg && Boolean(
    profile.usePathChargeInTurf &&
    !brain.target &&
    wantMove &&
    wantPaintNow &&
    inkFrac > (isHeavyWave ? 0.36 : 0.55) &&
    (isHeavyWave || longPathAhead) &&
    effOwn < (isHeavyWave ? 0.45 : 0.25) &&
    (st.pathChargeCd || 0) <= 0
  );

  if (wr.charging) {
    if (st.turfPathCharge) {
      if (inkFrac < 0.14 || !pitchReady || !needPaint) {
        // Safe immediate release without charge-lock stall
        it.fire = false;
        st.turfPathCharge = false;
        suppressForwardStep(move, baseYaw, brain._smoothStrafe ?? st.turfStrafeDir);
      } else if (curCharge >= FULL_CHARGE) {
        // Release full-charge vertical path slash without accidental step-lunge lag
        it.fire = false;
        st.turfPathCharge = false;
        st.pathChargeCd = profile.archetype === 'heavy' ? 1.1 : 3.5;
        st.postPathSwimT = profile.archetype === 'heavy' ? 0.28 : 0.42;
        suppressForwardStep(move, baseYaw, brain._smoothStrafe ?? st.turfStrafeDir);
      } else {
        it.fire = true;
        if (curCharge >= profile.stepSuppressCharge) {
          suppressForwardStep(move, baseYaw, brain._smoothStrafe ?? st.turfStrafeDir);
        }
      }
    } else {
      // RC-2 Fix: Hold only when pure ctx.pitchReady is false (brief post-footPaint pitch recovery)
      // and strictly below full charge (< 0.85); release immediately whenever pitchReady is true (even if needPaint=false).
      it.fire = (!pitchReady && inkFrac >= 0.15 && curCharge < 0.85);
    }
  } else if (wantPaintNow) {
    if (wantPathCharge && (wr.cooldown || 0) <= EPS && !wr.catalogState?.pending && !wr.catalogState?.melee) {
      st.turfPathCharge = true;
      it.fire = true;
      it.squid = false;
    } else {
      st.turfPathCharge = false;
      driveHorizontalTap(actor, wr, it, profile.reserveWindow);
      if (it.fire) it.squid = false;
    }
  } else {
    st.turfPathCharge = false;
    it.fire = false;
    // Smooth squid transit between painted bands (absorbs 40F/50F ink recovery lock naturally)
    if (onOwnInk && wantMove && !brain._coolerPickupPending && !wr.catalogState?.pending && !wr.catalogState?.melee) {
      it.squid = true;
    }
  }

  // A paid charge must reach the weapon's falling-edge handler before transit.
  // Preserve Heavy's existing hold policy. A dry charge animation alone
  // must not block Lite/Normal transit: require actual reserved ink.
  if (wr.charging && !it.fire && (profile.archetype === 'heavy' || wr.catalogState?.paid > 0)) {
    it.squid = false;
    if (ctx) ctx.holdKid = true;
  }

  // Parallel Band Crab-Walk ("平行帯カニ歩き塗り") routed through resolvePathStrafeScale ([G1-BLK-6])
  const activelyPainting = it.fire || wr.charging || ((wr.cooldown || 0) > EPS && needPaint);
  const pathScale = (st.turfPathCharge || suppressStrafe)
    ? 0
    : (typeof resolvePathStrafeScale === 'function'
        ? resolvePathStrafeScale(brain, G, actor, actor.weapon, 'splatana', ctx)
        : 0.18);
  const strafeRatio = clamp(profile.paintStrafe * pathScale, 0, 0.85);

  if (ctx && (activelyPainting || st.turfPathCharge)) {
    ctx.strafeHandled = true;
  }

  let smoothSign = Number.isFinite(brain._smoothStrafe) ? brain._smoothStrafe : st.turfStrafeDir;
  if (activelyPainting && wantMove && strafeRatio > 0 && move && typeof move.x === 'number') {
    st.turfStrafeTimer -= safeDt;
    const holdMin = profile.bandHoldMin || 1.5;
    const holdMax = profile.bandHoldMax || 2.3;

    // Early band reversal when approaching arena wall or losing forward progress
    let nearBandWall = (brain.noProg || 0) > 0.22;
    const bounds = G?.level?.bounds;
    if (!nearBandWall && bounds && actor.pos) {
      const probeX = actor.pos.x + Math.cos(baseYaw) * st.turfStrafeDir * 3.5;
      const probeZ = actor.pos.z - Math.sin(baseYaw) * st.turfStrafeDir * 3.5;
      if (
        (Number.isFinite(bounds.minX) && probeX < bounds.minX + 2.5) ||
        (Number.isFinite(bounds.maxX) && probeX > bounds.maxX - 2.5) ||
        (Number.isFinite(bounds.minZ) && probeZ < bounds.minZ + 2.5) ||
        (Number.isFinite(bounds.maxZ) && probeZ > bounds.maxZ - 2.5)
      ) {
        nearBandWall = true;
      }
    }

    if (nearBandWall || st.turfStrafeTimer <= 0) {
      st.turfStrafeDir = -st.turfStrafeDir;
      st.turfStrafeTimer = holdMin + nextRand01(st) * (holdMax - holdMin);
    }

    // Prefer unpainted 5-sector shape flank when clearly biased; otherwise sustain parallel band direction
    const shapeOff = (ctx?.shapeActive && ctx.shapeActiveCount > 0 && Number.isFinite(ctx.shapeCenterYaw))
      ? wrapAngle(ctx.shapeCenterYaw - baseYaw)
      : 0;
    const flankBias = cache?.flankBias || 0;
    let targetSign = st.turfStrafeDir;
    if (!nearBandWall) {
      if (Math.abs(shapeOff) > 0.14) targetSign = shapeOff > 0 ? 1 : -1;
      else if (Math.abs(flankBias) > 0.12) targetSign = flankBias > 0 ? 1 : -1;
    }

    const prevStrafe = Number.isFinite(brain._smoothStrafe) ? brain._smoothStrafe : targetSign;
    smoothSign = prevStrafe + (targetSign - prevStrafe) * Math.min(1, safeDt * 5.5);
    brain._smoothStrafe = smoothSign;

    const perpX = Math.cos(baseYaw) * smoothSign;
    const perpZ = -Math.sin(baseYaw) * smoothSign;
    setMove2D(move, move.x + perpX * strafeRatio, move.z + perpZ * strafeRatio);
  }

  st.wasCharging = !!wr.charging;
  st.lastCharge = curCharge;

  if (preserveAim) return null;
  if (st.turfPathCharge) {
    if (!Number.isFinite(rawBaseYaw)) return null;
    const out = st.aimOut;
    out.wantYaw = baseYaw;
    out.wantPitch = -0.05;
    if (rankedPaint) { st.rankedAimReady = true; st.rankedAimT = brain.t; }
    return out;
  }

  // Smooth human band-edge tracking (replaces high-frequency sinusoidal oscillation)
  const hasValidYaw = Number.isFinite(rawBaseYaw) || Number.isFinite(ctx?.currentWantYaw) || Number.isFinite(ctx?.wantYaw);
  if (!hasValidYaw) return null;

  const anchorYaw = Number.isFinite(rawBaseYaw)
    ? rawBaseYaw
    : (Number.isFinite(ctx?.currentWantYaw) ? ctx.currentWantYaw : ctx.wantYaw);
  const maxFollow = profile.maxFollowYaw || 0.42;
  const laneStep = profile.laneStepYaw || 0.36;
  const laneIdx = st.laneIdx || 0;

  let desiredOff = 0;
  if (activelyPainting) {
    if (ctx?.shapeActive && ctx.shapeActiveCount > 0 && Number.isFinite(ctx.shapeCenterYaw)) {
      const centerOff = wrapAngle(ctx.shapeCenterYaw - anchorYaw);
      const leftOff = Number.isFinite(ctx.shapeLeftYaw) ? wrapAngle(ctx.shapeLeftYaw - anchorYaw) : (centerOff - laneStep);
      const rightOff = Number.isFinite(ctx.shapeRightYaw) ? wrapAngle(ctx.shapeRightYaw - anchorYaw) : (centerOff + laneStep);
      const lo = Math.min(leftOff, rightOff);
      const hi = Math.max(leftOff, rightOff);
      // Step across unpainted lanes (-1, 0, +1) clamped inside the live unpainted sector span
      const stepped = centerOff + laneIdx * laneStep;
      const span = hi - lo;
      desiredOff = span >= 0.22
        ? clamp(stepped, Math.max(-maxFollow, lo - 0.08), Math.min(maxFollow, hi + 0.08))
        : clamp(centerOff + laneIdx * (laneStep * 0.55), -maxFollow, maxFollow);
    } else {
      desiredOff = clamp(laneIdx * laneStep, -maxFollow, maxFollow);
    }
  }

  // Smooth human transition between lanes (fast enough to settle before next swing, zero mid-swing jitter)
  const prevOff = Number.isFinite(st.smoothYawOff) ? st.smoothYawOff : 0;
  st.smoothYawOff = prevOff + (desiredOff - prevOff) * Math.min(1, safeDt * 9.0);

  const out = st.aimOut;
  out.wantYaw = wrapAngle(anchorYaw + st.smoothYawOff);
  out.wantPitch = profile.paintPitch;
  if (rankedPaint) { st.rankedAimReady = true; st.rankedAimT = brain.t; }
  return out;
}

/**
 * Combat AI dedicated to Splatana weapons (Stamper / Wiper / Decavitator):
 * - Hysteresis on lunge & close-skirmish bands eliminates mechanical distance-boundary flickering.
 * - Lightweight O(1) human strafe rhythm & subtle per-swing timing jitter replace metronomic movement.
 * - Weapon-authentic playstyles:
 *   1. Stamper (normal): Charge vertical (70) -> Horizontal (35) / Burst Bomb cross-slash combo + mid-range kiting charge.
 *   2. Wiper (lite): High-speed irregular crab-walk horizontal pressure (16F / 0.0945 u/f) inside 8.8m + agile closing-in.
 *   3. Decavitator (heavy): 80+40 lethal combo + 5.5m lunge ambush closing + 13%/50F ink-lag recovery management.
 * - Fair lead compensation for slow vertical waves while preserving full human aimError verbatim.
 */
export function applySplatanaCombat(brain, G, actor, dt, move, ctx) {
  if (!brain || !actor || !ctx || !isSplatanaWeapon(actor.weapon)) return null;
  const it = actor.intent;
  const wr = actor.weaponRunner;
  if (!it || !wr) return null;
  if (ctx && !Object.isFrozen(ctx)) {
    ctx.suppressSplatanaForwardStep = false;
  }

  const profile = resolveSplatanaProfile(actor.weapon);
  const st = getSplatanaState(brain, actor.id);
  if (!syncSplatanaLife(st, actor)) return null;
  // The real catalog also replays buffered horizontal swings without an
  // observable charging tick. Only count releases the runner actually accepted.
  const trackSwing = actor.weapon.id === 's3-saber-lite';
  const trackDriveReserve = trackSwing && actor.isBot === true;
  if (trackDriveReserve && (st.driveChargeReservePending || st.driveChargeReserveOwned)) {
    settleDriveChargeReserve(st, wr.catalogState, ctx.enemyVisible &&
      brain._perception?.visible === true && (brain.seeTimer || 0) > 1 + EPS);
  }
  const swing = trackSwing ? wr.catalogState?.saberSwing : null;
  const swingSerial = swing?.serial ?? 0;
  const newSwing = trackSwing && st.lastCombatSwingSerial !== undefined &&
    swingSerial > st.lastCombatSwingSerial;
  if (trackSwing) st.lastCombatSwingSerial = swingSerial;
  if (actor.superJumpState || actor.climbing || !specialAllowsMain(actor) || it.special) {
    st.chargeHoldT = 0;
    st.turfPathCharge = false;
    st.wasCharging = false;
    st.lastCharge = 0;
    st.inStepBand = false;
    st.inHorizBand = false;
    st.inkRecovering = false;
    return null;
  }
  if (
    profile.archetype === 'heavy' &&
    actor.weapon?.sub === 'suction' &&
    !wr.aimingSub &&
    (it.sub || brain._bombAim) &&
    ((Number.isFinite(ctx?.inkFrac) && ctx.inkFrac < 0.80) || (Number.isFinite(ctx?.dist) && ctx.dist < 9.5))
  ) {
    it.sub = false;
    brain._bombAim = false;
    brain.bombCd = Math.max(brain.bombCd || 0, 1.5);
  }
  if (it.sub || brain._bombAim || wr.aimingSub) {
    it.fire = false;
    it.squid = false;
    st.chargeHoldT = 0;
    st.wasCharging = false;
    st.lastCharge = 0;
    return null;
  }

  const safeDt = Number.isFinite(dt) && dt >= 0 ? dt : (1 / HZ);
  const dist = finite(ctx.dist, 0);
  const range = Number.isFinite(ctx.range) && ctx.range > 0 ? ctx.range : 12;
  const dx = finite(ctx.dx, 0);
  const dz = finite(ctx.dz, 0);
  const enemyVisible = Boolean(ctx.enemyVisible);
  const aimed = Boolean(ctx.aimed);
  const off = finite(ctx.off, 0);
  const inkFrac = finite(ctx.inkFrac, 0);
  const idealYaw = ctx.idealYaw;
  const wantYaw = ctx.wantYaw;
  const wantPitch = ctx.wantPitch;
  const curCharge = finite(wr.charge, 0);

  const safeDist = Math.max(dist, 0.01);
  const dirLen = Math.hypot(dx, dz);
  const nx = dirLen > 1e-4 ? dx / dirLen : 0;
  const nz = dirLen > 1e-4 ? dz / dirLen : 0;
  const effHorizRange = Math.max(profile.horizRange, range * 0.95);
  const effVertRange = Math.max(profile.vertRange, range * 1.15);

  // Decay follow-up combo window
  if (st.comboFollowupT > 0) {
    st.comboFollowupT = Math.max(0, st.comboFollowupT - safeDt);
    if (st.comboFollowupT <= 0) st.comboSlashesLeft = 0;
  }
  if (st.torpedoPushT > 0) {
    st.torpedoPushT = Math.max(0, st.torpedoPushT - safeDt);
  }

  const endedCharge = st.wasCharging && !wr.charging;
  const releasedVertical = trackSwing
    ? newSwing && swing.key === 'saber-vertical'
    : endedCharge && st.lastCharge >= FULL_CHARGE - 0.05;
  const releasedFollowup = trackSwing
    ? newSwing && swing.key === 'saber-horizontal'
    : endedCharge && st.plan === 'combo_followup';
  if (releasedVertical) {
    st.comboFollowupT = profile.comboWindow;
    st.comboSlashesLeft = profile.comboMaxSlashes;
    st.chargeHoldT = 0;
  } else if (releasedFollowup && st.comboSlashesLeft > 0) {
    st.comboSlashesLeft--;
    if (st.comboSlashesLeft === 0) st.comboFollowupT = 0;
  }
  // Preserve the strafe RNG sequence; replays count toward the combo without
  // consuming additional random numbers.
  if (endedCharge) st.swingJitter = nextRandSigned(st);

  const cs = wr.catalogState;
  // The native sight timer also covers remembered enemies. Its dedicated
  // Drive handler was starting fresh attack swings at the memory point even
  // after the common direct-shot check had already rejected the target.
  const blindDriveFight = Boolean(trackSwing && enemyVisible && brain.target &&
    brain.seeTimer <= 1 + EPS && dist <= effVertRange * 1.06);
  const canFight = Boolean(enemyVisible && !blindDriveFight &&
    (brain.react || 0) <= 0.08 && inkFrac > 0.04 && dist <= effVertRange * 1.06);
  const isCommittedCharge = Boolean(
    wr.charging &&
    curCharge >= 0.35 &&
    st.plan !== 'horiz_spam' &&
    st.plan !== 'combo_followup'
  );

  // Out-of-combat / target-lost handling
  if (!canFight) {
    st.inStepBand = false;
    st.inHorizBand = false;
    st.inkRecovering = false;
    if (wr.charging) {
      if (!enemyVisible && (brain.lostTimer || 0) > 0.55) {
        it.fire = false;
        st.chargeHoldT = 0;
      } else if (dist > effVertRange * 1.15 || inkFrac < 0.05) {
        it.fire = false;
        st.chargeHoldT = 0;
      } else {
        // Keep brief pre-charge while closing in or reacquiring
        it.fire = curCharge < FULL_CHARGE;
      }
      if (curCharge >= profile.stepSuppressCharge) {
        const outAimYaw = Number.isFinite(actor.aimYaw) ? actor.aimYaw : finite(idealYaw, 0);
        const outStrafeSign = (st.smoothSide ?? st.strafeDir ?? 1) >= 0 ? 1 : -1;
        requestSuppressForwardStep(move, outAimYaw, outStrafeSign, ctx);
        setCombatLock(brain, LOCK_NO_ANTIJITTER);
        setCombatLock(brain, LOCK_NO_MOVE_SMOOTHING);
      }
    } else if (blindDriveFight) {
      it.fire = false;
      // Intentionally swim even in nominal combat range after losing direct sight:
      // there is no visible enemy to fight, and own-ink transit can reopen a lane.
      // Preserve accepted swings and cooler pickup; do not path-paint toward the
      // memory point. Covered by the 30/60/120Hz blind-contact regression.
      // Don't enter squid over a shot already accepted by the runner.
      it.squid = actor.groundTeam === 1 && !cs?.pending && !cs?.melee &&
        !cs?.saberReserve && !brain._coolerPickupPending;
    } else {
      it.fire = false;
      // Out of range: squid-swim on own ink, or path-paint on enemy/dry ink
      if (dist > effVertRange * 1.02) {
        if (actor.groundTeam === 1) {
          it.squid = true;
        } else if (inkFrac > 0.20 && specialAllowsMain(actor)) {
          driveHorizontalTap(actor, wr, it, profile.reserveWindow);
          if (it.fire) it.squid = false;
        }
      }
    }
    st.plan = 'idle';
    st.wasCharging = !!wr.charging;
    st.lastCharge = curCharge;
    return null;
  }

  // --- Hysteresis Band Evaluation (prevents mechanical threshold flipping) ---
  const nearWater = typeof brain._nearWater === 'function' && brain._nearWater(actor, 2.2);
  const lowInkForCharge = inkFrac < profile.lowInkChargeFrac;
  const stepEnterMin = profile.stepMin;
  const stepEnterMax = profile.stepMax;
  const stepExitMin = Math.max(0.8, profile.stepMin - profile.stepHyst * 0.35);
  const stepExitMax = profile.stepMax + profile.stepHyst;

  const heavyUnsafeStepEntry = Boolean(
    profile.archetype === 'heavy' &&
    !wr.charging &&
    !st.inStepBand &&
    ((typeof actor.hp === 'number' && actor.hp < 55) || off >= 0.30)
  );
  const liteUnderFire = typeof actor.lastDamage === 'number' && actor.lastDamage < 0.65;
  const liteUnsafeStepEntry = Boolean(
    profile.archetype === 'lite' &&
    !wr.charging &&
    (
      liteUnderFire ||
      (typeof actor.hp === 'number' && actor.hp < 75) ||
      (!aimed && off >= 0.20) ||
      (wr.cooldown || 0) > profile.reserveWindow + EPS
    )
  );
  if (!actor.grounded || nearWater || lowInkForCharge || heavyUnsafeStepEntry || liteUnsafeStepEntry) {
    st.inStepBand = false;
  } else if (st.inStepBand) {
    st.inStepBand = dist >= stepExitMin && dist <= stepExitMax;
  } else {
    st.inStepBand = dist >= stepEnterMin && dist <= stepEnterMax;
  }
  const canStepHere = st.inStepBand;

  if (profile.preferHorizCloseDist > 0) {
    if (st.inHorizBand) {
      st.inHorizBand = dist <= profile.preferHorizCloseDist + profile.horizHyst;
    } else {
      st.inHorizBand = dist <= profile.preferHorizCloseDist;
    }
  } else {
    st.inHorizBand = false;
  }

  // Emergency low-HP close fight: fast horizontal slashes rather than dying mid-charge
  const emergencyClose =
    (dist < 5.5 && typeof actor.hp === 'number' && actor.hp < 45) ||
    (profile.archetype === 'heavy' && dist < 9.0 && typeof actor.hp === 'number' && actor.hp < 60) ||
    (profile.archetype === 'heavy' && !wr.charging && dist < 5.2 && typeof actor.hp === 'number' && actor.hp < 80);

  // Decavitator ink-economy recovery hysteresis (13% charge + 50F ink recovery lag)
  const canSafeInkRecover = Boolean(
    profile.archetype === 'heavy' &&
    actor.groundTeam === 1 &&
    !wr.charging &&
    !cs?.pending &&
    !cs?.melee &&
    specialAllowsMain(actor) &&
    !emergencyClose &&
    st.comboFollowupT <= 0 &&
    dist > profile.stepMax + 1.0
  );
  if (st.inkRecovering) {
    if (!canSafeInkRecover || inkFrac >= profile.inkRecoverExitFrac) {
      st.inkRecovering = false;
    }
  } else if (canSafeInkRecover && inkFrac < profile.inkRecoverFrac) {
    st.inkRecovering = true;
  }

  // --- Determine Tactical Plan ---
  let plan = 'charge_slash';
  if (isCommittedCharge) {
    // Commitment guard: never throw away a 35%+ charge into a weak horizontal slash on distance jitter
    plan = canStepHere ? 'step_slash' : 'charge_slash';
  } else if (st.inkRecovering) {
    plan = 'ink_recover';
  } else if (
    st.comboFollowupT > 0 &&
    st.comboSlashesLeft > 0 &&
    dist <= (profile.archetype === 'lite' ? Math.min(effHorizRange * 0.82, 10.8) : effHorizRange * 1.02) &&
    (profile.archetype === 'heavy' || !canStepHere)
  ) {
    // Cross-slash follow-up (Stamper 70+35=105 / Decavitator 80+40=120 / Wiper 60+30)
    plan = 'combo_followup';
  } else if (lowInkForCharge || emergencyClose) {
    plan = 'horiz_spam';
  } else if (canStepHere) {
    // Deliberate forward-step 1-shot lethal vertical/charged slash (180-240 dmg)
    plan = 'step_slash';
  } else if (dist < profile.stepMin) {
    // Point-blank (< stepMin): lite prioritizes fast horizontal slashes;
    // normal/heavy use stationary non-stepped charged slash (180-dmg 1-shot, avoids stepping past enemy)
    plan = profile.archetype === 'lite' ? 'horiz_spam' : 'charge_slash';
  } else if (st.inHorizBand) {
    // Splatana Wiper excels at high-speed crab-walk horizontal skirmishing inside 8.8m (exit 9.7m)
    plan = 'horiz_spam';
  } else {
    // Standard mid/long range: charge vertical/charged slash to open the lethal combo
    plan = 'charge_slash';
  }

  st.plan = plan;

  // A bots.js hit-hop leaves the release airborne, and the catalog only steps
  // (lunges) a grounded charged release; this holds for every archetype.
  if (wr.charging || plan === 'step_slash' || plan === 'charge_slash') {
    brain.dodgeCd = Math.max(Number.isFinite(brain.dodgeCd) ? brain.dodgeCd : 0, 0.25);
  }

  // Brief squid ink recovery for Decavitator on own ink at safe distance
  if (plan === 'ink_recover') {
    it.fire = false;
    it.squid = true;
    const side = updateHumanStrafe(st, profile, brain, safeDt);
    const mvx = nx * -0.35 - nz * side * 0.92;
    const mvz = nz * -0.35 + nx * side * 0.92;
    setMove2D(move, mvx, mvz);
    st.wasCharging = !!wr.charging;
    st.lastCharge = curCharge;
    return null;
  }

  it.squid = false;

  // --- Wiper Torpedo mid-range pressure + post-torpedo squid push ---
  const subId = actor.weapon?.sub;
  if (
    profile.archetype === 'lite' &&
    subId === 'torpedo' &&
    !wr.charging &&
    !cs?.pending &&
    !cs?.melee &&
    specialAllowsSub(actor) &&
    dist >= 9.8 &&
    dist <= 16.0 &&
    inkFrac >= 0.82 &&
    Number.isFinite(brain.bombCd) &&
    brain.bombCd <= 0
  ) {
    it.sub = true;
    it.fire = false;
    brain.bombCd = 5.5;
    st.wasCharging = !!wr.charging;
    st.lastCharge = curCharge;
    return null;
  }

  // --- Sub-weapon quick-combo (e.g., Stamper Burst Bomb after vertical slash) ---
  if (
    plan === 'combo_followup' &&
    subId === 'burst' &&
    !wr.charging &&
    !cs?.pending &&
    !cs?.melee &&
    specialAllowsSub(actor) &&
    aimed &&
    dist >= 4.5 &&
    dist <= 13.5 &&
    inkFrac >= 0.52 &&
    (brain.bombCd || 0) <= 0
  ) {
    it.sub = true;
    it.fire = false;
    brain.bombCd = 3.2;
    st.comboFollowupT = 0;
    st.comboSlashesLeft = 0;
    st.wasCharging = !!wr.charging;
    st.lastCharge = curCharge;
    return null;
  }

  // --- Fire & Charge Execution ---
  const aimYawRef = Number.isFinite(actor.aimYaw) ? actor.aimYaw : finite(idealYaw, 0);
  const side = updateHumanStrafe(st, profile, brain, safeDt);
  const strafeSign = side >= 0 ? 1 : -1;

  if (plan === 'combo_followup' || plan === 'horiz_spam') {
    st.chargeHoldT = 0;
    const horizTol = profile.archetype === 'lite'
      ? Math.max(0.38, Math.atan2(1.5, safeDist))
      : Math.max(0.28, Math.atan2(1.1, safeDist));
    if (aimed || (off || 0) < horizTol) {
      // A horizontal plan does not consume an already accepted vertical
      // reservation. Keep its ownership until the runner consumes/replaces it.
      if (trackDriveReserve && !cs?.saberReserve) {
        st.driveChargeReserveOwned = null;
        st.driveChargeReserveFallback = null;
      }
      driveHorizontalTap(actor, wr, it, profile.reserveWindow);
    } else {
      it.fire = false;
    }
  } else if (plan === 'charge_slash' || plan === 'step_slash') {
    const baseHoldMax = plan === 'step_slash' ? profile.stepHoldMax : profile.chargeHoldMax;
    const holdMax = Math.max(0.08, baseHoldMax + st.swingJitter * profile.holdJitter);
    const tightReleaseTol = plan === 'step_slash'
      ? (profile.archetype === 'lite' ? 0.26 : 0.22)
      : (profile.archetype === 'lite'
          ? Math.max(0.14, Math.atan2(1.0, safeDist))
          : Math.max(0.10, Math.atan2(0.85, safeDist)));

    // A held reservation is interpreted by the native saber runner as the
    // next charge, whereas a released reservation replays a weak swing.
    // When a confirmed target calls for a vertical or step slash, keep the
    // existing reservation held (or reserve inside the native window).
    // Never touch cooldown, pending melee, paid ink, or player inputs.
    const reserveCharge = actor.weapon?.id === 's3-saber-lite' &&
      !wr.charging &&
      (plan === 'step_slash' || (plan === 'charge_slash' && dist > profile.preferHorizCloseDist + profile.horizHyst)) &&
      brain._perception?.visible === true && (brain.seeTimer || 0) > 1 + EPS &&
      (wr.cooldown || 0) > EPS && (wr.cooldown || 0) <= profile.reserveWindow + EPS;
    if (reserveCharge && trackDriveReserve) {
      st.driveChargeReservePending = true;
      st.driveChargeReserveBefore = cs?.saberReserve;
    }
    if (cs?.pending || cs?.melee) {
      it.fire = reserveCharge;
    } else if (!wr.charging) {
      if ((wr.cooldown || 0) <= EPS) {
        // Pre-charge immediately even while finishing turn-in so charge finishes as aim settles
        it.fire = true;
        st.chargeHoldT = 0;
      } else {
        it.fire = reserveCharge;
      }
    } else {
      if (curCharge < FULL_CHARGE) {
        it.fire = true;
        st.chargeHoldT = 0;
      } else {
        // Full charge reached! Release as soon as aimed, or force-release after bounded holdMax
        st.chargeHoldT += safeDt;
        if (aimed || (off || 0) <= tightReleaseTol || st.chargeHoldT >= holdMax) {
          it.fire = false;
          st.chargeHoldT = 0;
        } else {
          it.fire = true;
        }
      }
    }
  }

  // --- Human-like Combat Movement, Weapon-Specific Spacing & Step-Lunge Control ---
  const prefDist = Math.min(effHorizRange * profile.prefDistRatio, profile.prefDistMax) + st.spacingBreath;

  if (plan === 'step_slash' && wr.charging && curCharge >= profile.stepCommitCharge) {
    // Disguise the lunge during early charge, then snap straight into aim direction (dot >= 0.95)
    // for the final ~5 frames so saberStepRequested() reliably triggers the 1-shot lunge!
    setMove2D(move, Math.sin(aimYawRef), Math.cos(aimYawRef));
    // Consumed by botCoverPreTailClearance (anti-jitter) and _tail() (move smoothing):
    // grounded step-lunge must reach dot >= 0.90 on the commit tick without slew lag.
    setCombatLock(brain, LOCK_NO_ANTIJITTER);
    setCombatLock(brain, LOCK_NO_MOVE_SMOOTHING);
  } else {
    // Smooth proportional spacing instead of a hard mechanical staircase
    let fwd = clamp((dist - prefDist) / 2.6, -0.78, 0.70);

    if (plan === 'step_slash') {
      // Early charge inside lunge band: subtle diagonal approach while disguising the lunge
      fwd = clamp((dist - (profile.stepMin + profile.stepMax) * 0.48) / 2.0, -0.15, 0.38);
    } else if (profile.archetype === 'normal' && plan === 'charge_slash' && dist < profile.kiteChargeDist) {
      // Stamper mid-range kiting charge slash ("中距離引きタメ斬り")
      const kiteT = clamp((profile.kiteChargeDist - dist) / 4.0, 0, 1);
      fwd = Math.min(fwd, profile.kiteBackBias * (0.45 + 0.55 * kiteT));
    } else if (profile.archetype === 'lite' && dist > profile.preferHorizCloseDist && dist <= profile.agileCloseDist) {
      // The base Wiper needs time for a third ranged hit. Keep strafing
      // during charge/follow-up instead of feeding the opponent a forward
      // push. Favor a quick entry when we have friendly ink to fall back into.
      if (actor.weapon.id !== 's3-saber-lite') {
        if (inkFrac >= 0.25) fwd = Math.max(fwd, profile.agileFwdBias);
      } else {
        const underFire = actor.lastDamage < 0.5;
        if (inkFrac >= 0.25 && actor.grounded && !nearWater && actor.groundTeam === 1 &&
            !wr.charging && !cs?.pending && !cs?.melee && plan !== 'combo_followup' && !underFire) {
          fwd = Math.max(fwd, profile.agileFwdBias);
        } else if (wr.charging || plan === 'combo_followup' || underFire) {
          fwd = Math.min(fwd, 0);
        }
      }
    } else if (
      profile.archetype === 'heavy' &&
      dist >= profile.ambushCloseMin &&
      dist <= profile.ambushCloseMax &&
      inkFrac >= 0.34 &&
      !wr.charging
    ) {
      // Decavitator aggressive ambush closing ("長い踏み込み距離を活かした奇襲")
      fwd = Math.max(fwd, profile.ambushFwdBias);
    } else if (plan === 'charge_slash' && dist < profile.kiteChargeDist) {
      fwd = Math.min(fwd, profile.kiteBackBias);
    }

    const mvx = nx * fwd - nz * side * profile.latWeight;
    const mvz = nz * fwd + nx * side * profile.latWeight;
    setMove2D(move, mvx, mvz);

    // If about to release a non-stepped charged slash, keep dot(move, aimDir) < 0.80 across the
    // full 5-frame stick window so saberStepRequested() never misfires and adds 10-23F lunge lag.
    if (plan === 'charge_slash' && wr.charging && curCharge >= profile.stepSuppressCharge) {
      requestSuppressForwardStep(move, aimYawRef, strafeSign, ctx);
      setCombatLock(brain, LOCK_NO_ANTIJITTER);
      setCombatLock(brain, LOCK_NO_MOVE_SMOOTHING);
    }
  }

  st.wasCharging = !!wr.charging;
  st.lastCharge = curCharge;

  // --- Fair Projectile-Speed Lead Compensation for Slow Vertical Waves ---
  // Only uses target velocity when enemy is actively visible in the latest perception tick
  // (seeTimer > 1, never wallhacks). Preserves bots.js human aimError verbatim.
  if (
    (plan === 'charge_slash' || plan === 'step_slash') &&
    enemyVisible &&
    (brain.seeTimer || 0) > 1 + EPS &&
    brain.target?.vel &&
    Number.isFinite(wantYaw) &&
    Number.isFinite(idealYaw) &&
    Number.isFinite(wantPitch)
  ) {
    const tvx = brain.target.vel.x;
    const tvz = brain.target.vel.z;
    if (Number.isFinite(tvx) && Number.isFinite(tvz) && tvx * tvx + tvz * tvz > 0.04) {
      const horizLead = safeDist / Math.max(profile.horizSpeed, 30);
      const isHeavyStep = profile.archetype === 'heavy' && plan === 'step_slash';
      const maxLead = isHeavyStep ? 0.12 : 0.55;
      const vertLead = clamp(profile.chargeBulletDelay + safeDist / Math.max(profile.vertSpeed, 20), 0, maxLead);
      const extraLead = Math.max(0, vertLead - horizLead);
      if (extraLead > 0.01) {
        const predDx = dx + tvx * extraLead;
        const predDz = dz + tvz * extraLead;
        const predYaw = Math.atan2(predDx, predDz);
        if (Number.isFinite(predYaw)) {
          const maxShift = isHeavyStep ? 0.14 : 0.35;
          const yawShift = clamp(wrapAngle(predYaw - idealYaw), -maxShift, maxShift);
          // Preserve exact human aimError offset from bots.js: wantYaw = idealYaw + errYaw
          const out = st.aimOut;
          out.wantYaw = wrapAngle(wantYaw + yawShift);
          out.wantPitch = wantPitch;
          return out;
        }
      }
    }
  }

  return null;
}
