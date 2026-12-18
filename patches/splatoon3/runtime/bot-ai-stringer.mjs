// Dedicated Splatoon 3 Stringer Bot AI module (2026-11-26).
// Purely controls bot inputs (fire/charge release, jump vertical shot, squid/kiting,
// ballistic arc pitch offset) without modifying weapon stats, aim error, or line-of-sight rules.
// Designed for O(1) zero-allocation execution per tick with organic, human-like pacing.
//
// Grounded in Splatoon 3 Wiki / Inkipedia & catalog 11.3.0 physics:
// - Tri-Stringer (WeaponStringerNormal): 3 arrows, mid=30/72 (0.417) unlocks explosive bolts
//   at SpawnSpeedMid=2.1 (~14.2m flat reach) & ArrowAngleMid=8 deg; 2nd ring scales speed 2.1->3.85
//   (~25.8m flat, ~28.5m arched) and converges spread 8->0 deg. Airborne charge is penalized.
//   Ref: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%88%E3%83%A9%E3%82%A4%E3%82%B9%E3%83%88%E3%83%AA%E3%83%B3%E3%82%AC%E3%83%BC
//   Ref: https://splatoonwiki.org/wiki/Tri-Stringer
// - REEF-LUX 450 / LACT-450 (WeaponStringerShort): 3 arrows, NO explosive bolts, fast full charge
//   (34F = 0.567s, mid=12/34 = 0.353), NO airborne charge penalty (can jump-charge smoothly into
//   full-charge 0.5 deg 135-dmg vertical snipe), top-tier uncharged horizontal paint
//   (strictly preserves WeaponStringerShort stringerChargeCap = 0.14 test contract).
//   Ref: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/LACT-450
//   Ref: https://splatoonwiki.org/wiki/REEF-LUX_450
// - Wellstring V (WeaponStringerExplosion): 5 arrows, converges through 1st ring (12->-4 deg at
//   mid=40/80=0.50, ~14.0m flat reach with 5 tight explosive bolts for close-mid intercept), then
//   fans out to -12 deg at full charge (80F, ~21.4m flat, ~25.9m arched) for wide-area horizontal
//   5-arrow bombardment and turf carpet coverage.
//   Ref: https://wikiwiki.jp/splatoon3mix/%E3%83%96%E3%82%AD/%E3%83%95%E3%83%AB%E3%82%A4%E3%83%89V
//   Ref: https://splatoonwiki.org/wiki/Wellstring_V

import { specialAllowsMain } from './bot-special-movement.mjs';
import { getWeaponTurfOverride } from './bot-ai-weapon-turf-overrides.mjs';

const EMPTY_CTX = Object.freeze({});
const FALLBACK_AIM_OUT = { wantYaw: 0, wantPitch: 0 };
const FALLBACK_TURF_OUT = { archetype: 'normal', cap: 0.09, fullSweep: false, wantYaw: NaN, wantPitch: NaN };
const TWO_PI_10 = Math.PI * 20;
const TWO_PI = Math.PI * 2;

function finite(v, fallback) {
  return Number.isFinite(v) ? v : fallback;
}

function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrapAngle(a) {
  if (!Number.isFinite(a)) return 0;
  let r = (a + Math.PI) % TWO_PI;
  if (r < 0) r += TWO_PI;
  return r - Math.PI;
}

function resetStringerTransientState(brain) {
  if (!brain) return;
  brain._stringerHoldT = 0;
  brain._stringerPitchHoldT = 0;
  brain._stringerJumpCd = 0;
  brain._stringerLowPaintRun = 0;
  brain._stringerFullCommit = null;
  brain._stringerPaintShort = null;
  brain._stringerTileT = 0.5;
  brain._stringerTileDir = 1;
  brain._stringerTurfPitchBias = 0;
}

function syncStringerLife(brain, actor) {
  const life = typeof actor?.netLife === 'number' && Number.isFinite(actor.netLife)
    ? actor.netLife
    : null;
  if (actor?.alive === false) {
    resetStringerTransientState(brain);
    if (brain) brain._stringerLife = life;
    return false;
  }
  if (brain && life !== null) {
    if (brain._stringerLife != null && brain._stringerLife !== life) {
      resetStringerTransientState(brain);
    }
    brain._stringerLife = life;
  }
  return true;
}

/**
 * Derives a stable 32-bit integer seed per bot once (cached on brain) for O(1) human-like variation.
 */
function resolveStringerSeed(brain, actor) {
  if (brain && typeof brain._stringerSeed === 'number') {
    return brain._stringerSeed;
  }
  let s = 2166136261 | 0;
  const rawId = actor?.id ?? brain?.id ?? 1;
  if (typeof rawId === 'number') {
    s ^= (rawId | 0);
  } else if (typeof rawId === 'string') {
    for (let i = 0; i < rawId.length; i++) {
      s = Math.imul(s ^ rawId.charCodeAt(i), 16777619);
    }
  }
  s = Math.imul(s ^ ((actor?.team || 1) * 31), 0x85ebca6b) | 0;
  if (brain) brain._stringerSeed = s;
  return s;
}

/**
 * O(1) zero-allocation deterministic pseudo-random noise in [-1, 1] for subtle,
 * non-periodic human micro-variation across shots and bots.
 */
export function stringerMicroNoise(seed, step, salt = 0) {
  let h = (seed | 0) ^ Math.imul((step | 0) + 1, 0x9e3779b1) ^ Math.imul((salt | 0) + 17, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  return (h / 2147483647.5) - 1.0;
}

function getAimOut(brain, wantYaw, wantPitch) {
  let out;
  if (brain) {
    out = brain._stringerAimOut;
    if (!out) {
      out = { wantYaw: 0, wantPitch: 0 };
      brain._stringerAimOut = out;
    }
  } else {
    out = FALLBACK_AIM_OUT;
  }
  out.wantYaw = wantYaw;
  out.wantPitch = wantPitch;
  return out;
}

function getTurfOut(brain, archetype, cap, fullSweep, wantYaw = NaN, wantPitch = NaN) {
  let out;
  if (brain) {
    out = brain._stringerTurfOut;
    if (!out) {
      out = { archetype: 'normal', cap: 0.09, fullSweep: false, wantYaw: NaN, wantPitch: NaN };
      brain._stringerTurfOut = out;
    }
  } else {
    out = FALLBACK_TURF_OUT;
  }
  out.archetype = archetype;
  out.cap = cap;
  out.fullSweep = fullSweep;
  out.wantYaw = wantYaw;
  out.wantPitch = wantPitch;
  return out;
}

/**
 * Classifies a Stringer weapon into its Splatoon 3 sub-archetype (zero-alloc fast path):
 * - 'short'     : REEF-LUX 450 (LACT-450)
 * - 'explosion' : Wellstring V (フルイドV)
 * - 'normal'    : Tri-Stringer (トライストリンガー) & generic fallback
 */
export function classifyStringerArchetype(weapon) {
  const actorName = weapon?.sourceMainActor || weapon?.catalogRecord?.sourceMainActor || '';
  if (actorName === 'WeaponStringerShort') return 'short';
  if (actorName === 'WeaponStringerExplosion') return 'explosion';
  if (actorName === 'WeaponStringerNormal') return 'normal';

  const rawId = weapon?.id || '';
  if (rawId === 's3-stringer-short') return 'short';
  if (rawId === 's3-stringer-explosion') return 'explosion';
  if (rawId === 's3-stringer-normal') return 'normal';

  if (rawId) {
    const id = rawId.toLowerCase();
    if (id.includes('stringer-short') || id.includes('lact') || id.includes('reef')) return 'short';
    if (id.includes('stringer-explosion') || id.includes('wellstring') || id.includes('fluid')) return 'explosion';
  }
  return 'normal';
}

/**
 * Resolves the first-ring charge fraction (ChargeFrameMidCharge / ChargeFrameFullCharge)
 * directly from the weapon definition or catalog parameters.
 */
export function resolveStringerFirstChargeFrac(weapon, archetype = classifyStringerArchetype(weapon)) {
  if (weapon?.firstChargeTime > 0 && weapon?.chargeTime > 0) {
    return clamp(weapon.firstChargeTime / weapon.chargeTime, 0.20, 0.85);
  }
  const cp = weapon?.catalogRecord?.parameters?.spl__WeaponStringerParam?.ChargeParam;
  if (cp?.ChargeFrameMidCharge > 0 && cp?.ChargeFrameFullCharge > cp.ChargeFrameMidCharge) {
    return clamp(cp.ChargeFrameMidCharge / cp.ChargeFrameFullCharge, 0.20, 0.85);
  }
  if (archetype === 'short') return 12 / 34;      // 0.353
  if (archetype === 'explosion') return 40 / 80;  // 0.500
  return 30 / 72;                                 // 0.417
}


/**
 * DUEL-20261211-FLUIDV-CLUSTER: zero-spacing ("parallel cluster") charge fraction
 * for Wellstring V, derived from the pinned catalog ballistics (not the
 * 1st-ring floor). The catalog runtime (main-weapon-catalog.mjs
 * stringerArrowDegrees/emitArrow; logic-only probe at 12..80F) interpolates the
 * per-arrow spacing from ArrowAngleMax at ChargeFrameMinCharge to
 * ArrowAngleMid at ChargeFrameMidCharge, placing arrows at (i-2)*spacing with a
 * 0.2m spawn step. For WeaponStringerExplosion (Min/Mid/Full 12/40/80F,
 * ArrowAngleMax/Mid +12/-4deg) spacing crosses zero at
 * 12 + (12/(12-(-4)))*(40-12) = 33F -> charge 33/80 = 0.4125, where all five
 * arrows fly parallel. At the old 0.525 floor (42F) spacing is -4.4deg, i.e.
 * ~0.97m lateral steps at 10m, so only ~2 arrows intersect a kid-sized target.
 * Returns null when the catalog angles do not straddle zero (siblings keep
 * their existing charge curves; the caller then keeps the explosive floor).
 */
/** Wellstring V direct-volley cluster band (computeStringerCombatCharge uses the cluster draw below it). */
export const STRINGER_CLUSTER_MAX_DIST = 13.5;

export function resolveStringerClusterChargeFrac(weapon, archetype = classifyStringerArchetype(weapon)) {
  if (archetype !== 'explosion') return null;
  const params = weapon?.catalogRecord?.parameters?.spl__WeaponStringerParam;
  const cp = params?.ChargeParam;
  const sp = params?.ShotParam;
  const fullF = finite(cp?.ChargeFrameFullCharge, finite(weapon?.chargeTime, 0) * 60) || 80;
  const midF = finite(cp?.ChargeFrameMidCharge, finite(weapon?.firstChargeTime, 0) * 60) || 40;
  const minF = finite(cp?.ChargeFrameMinCharge, 12);
  const aMax = finite(sp?.ArrowAngleMax, 12);
  const aMid = finite(sp?.ArrowAngleMid, -4);
  if (!(aMax > 0 && aMid < 0 && midF > minF && fullF > midF)) return null;
  const zeroFrames = minF + (aMax / (aMax - aMid)) * (midF - minF);
  return clamp(zeroFrames / fullF, 0.20, 0.85);
}

export function triStringerDirectLane(brain, actor, dist) {
  const s = brain?._perception;
  return actor?.weapon?.id === 's3-stringer-normal' && s?.visible === true &&
    s.muzzleClear === true && s.pos && actor.pos && Number.isFinite(dist) &&
    dist >= 1 && dist <= 25 && s.pos.y - actor.pos.y < 0.9;
}

// Watch the last confirmed lane for a bounded period instead of pursuing a
// swimming or occluded opponent at walking speed. Never query live hidden
// actor state. On expiry the existing remembered-position explosive zoning
// may release the held volley; that is not a shot at a hidden live actor.
export function triStringerLaneWatchWanted(brain, actor, ctx) {
  const snap = brain?._perception;
  const wr = actor?.weaponRunner;
  return actor?.weapon?.id === 's3-stringer-normal' && Boolean(brain.target) &&
    brain.hasLastSeen === true && snap?.visible === false && snap.pos &&
    Number.isFinite(brain.lostTimer) && brain.lostTimer > 0 &&
    brain.lostTimer <= 1.5 && ctx.dist >= 6.5 && ctx.dist <= 25 &&
    (actor.hp ?? 100) >= 60 && actor.groundTeam !== 2 && ctx.inkFrac >= 0.18 &&
    wr && !wr.catalogState?.pending && !wr.aimingSub;
}

// With a visible, clear lane, reserve a converged volley before a short-range
// opponent enters its damage envelope. Close pressure retains the fast first
// ring instead of forcing a fresh 72-frame charge in a losing brawl.
export function triStringerLaneCharge(brain, actor, dist, nominal) {
  if (!triStringerDirectLane(brain, actor, dist)) return nominal;
  // A first-ring shot still spreads 8 degrees and has the same muzzle speed
  // as a minimum draw. Within 8.5m, prioritize the legal 9F tap cycle instead
  // of spending another 21F for just 5 extra direct damage per arrow. A
  // charge already beyond the first ring can still be released immediately.
  if (dist <= 8.5) {
    const cp = actor.weapon.catalogRecord?.parameters?.spl__WeaponStringerParam?.ChargeParam;
    const minF = finite(cp?.ChargeFrameMinCharge, 9);
    const fullF = finite(cp?.ChargeFrameFullCharge, 72);
    if (minF > 0 && fullF >= minF) return minF / fullF;
  }
  if (dist >= 13.5) return 1;
  return Math.min(nominal, 0.46);
}

/**
 * The charge applyStringerCombat section 2 releases a visible target's volley at, from the same inputs:
 * distance, the confirmed-sighting closing/lateral speed (zero without seeTimer > 1) and this shot's
 * charge noise. Used by the low-HP readiness gate (bot-engagement.mjs botNextHitReady) so that "ready"
 * never comes before the combat code would actually release (PR #2110 review).
 */
export function stringerCombatReleaseCharge(brain, actor, dist, archetype = classifyStringerArchetype(actor?.weapon)) {
  const w = actor?.weapon;
  let closingSpeed = 0;
  let latSpeed = 0;
  const t = brain?.target;
  const losConfirmed = (brain?.seeTimer === undefined || brain.seeTimer > 1 + 1e-9) && !(typeof brain?._targetHidden === 'function' && brain._targetHidden());
  if (losConfirmed && t?.vel && t.pos && actor?.pos) {
    const dx = t.pos.x - actor.pos.x;
    const dz = t.pos.z - actor.pos.z;
    const len = Math.hypot(dx, dz);
    const nx = len > 1e-4 ? dx / len : 0;
    const nz = len > 1e-4 ? dz / len : 0;
    const tvx = t.vel.x;
    const tvz = t.vel.z;
    if (Number.isFinite(tvx) && Number.isFinite(tvz)) {
      closingSpeed = -(tvx * nx + tvz * nz);
      latSpeed = Math.abs(tvx * nz - tvz * nx);
    }
  }
  const noise = stringerMicroNoise(resolveStringerSeed(brain, actor), brain?._stringerCombatShotIdx || 0, 23);
  return triStringerLaneCharge(brain, actor, dist, computeStringerCombatCharge(w, dist, NaN, archetype, closingSpeed, latSpeed, noise));
}

/**
 * Computes the target combat charge fraction for a Stringer based on its archetype,
 * real catalog ballistics, distance to target, enemy motion (when visible), and subtle
 * human micro-variation.
 *
 * Extra scalar parameters (closingSpeed, latSpeed, noise) default to 0 for backward
 * compatibility and zero-allocation hot-path invocation.
 */
export function computeStringerCombatCharge(
  weapon,
  dist,
  range,
  archetype = classifyStringerArchetype(weapon),
  closingSpeed = 0,
  latSpeed = 0,
  noise = 0,
) {
  dist = finite(dist, 0);
  closingSpeed = finite(closingSpeed, 0);
  latSpeed = finite(latSpeed, 0);
  noise = finite(noise, 0);
  const firstFrac = resolveStringerFirstChargeFrac(weapon, archetype);
  // Small safety margin above ChargeFrameMidCharge so frame rounding never drops explosive bolts.
  const explosiveFloor = Math.min(0.95, firstFrac + 0.025);

  if (archetype === 'short') {
    // LACT-450 has NO explosive bolts and charges to full in 0.567s (34F).
    // 1st-ring flat reach is ~8.85m (spread 5 deg); full charge reaches ~15.6m (spread 0.5 deg, 135 dmg).
    const shortFloor = Math.max(0.36, firstFrac + 0.01);
    let base;
    if (dist < 7.5) {
      base = Math.max(0.38, firstFrac + 0.03);
    } else if (dist < 10.5) {
      base = lerp(0.50, 0.94, clamp((dist - 7.5) / 3.0, 0, 1));
    } else {
      base = 0.96;
    }
    // Punish close rushers with a snappy 1st-ring 135-dmg release; soften slightly vs fast strafers
    if (closingSpeed > 1.5 && dist < 8.8) {
      base -= clamp((closingSpeed - 1.5) * 0.032, 0, 0.10);
    } else if (latSpeed > 2.5 && dist < 10.5) {
      base -= clamp((latSpeed - 2.5) * 0.022, 0, 0.05);
    }
    return clamp(base + noise * 0.024, shortFloor, 0.99);
  }

  if (archetype === 'explosion') {
    // Wellstring V:
    // - Close (<13.5m): DUEL-20261211-FLUIDV-CLUSTER zero-spacing parallel cluster
    //   (33F, all 5 arrows parallel; see resolveStringerClusterChargeFrac). This
    //   replaces the 0.525 1st-ring floor as the direct-fire release point: the
    //   draw is 9F shorter and a centred volley lands 3-5 arrows instead of ~2.
    //   Explosive-bolt lodge/blast still starts at Mid (40F), so cover-lob fire
    //   (section 5, unchanged) keeps the explosive floor for hidden targets.
    // - 13.5..15.8m ramp / Mid-far (>=15.8m): unchanged 1st-ring convergence,
    //   then 2nd-ring wide 5-arrow bombardment (-12 deg, ~23.8m reach).
    let base;
    let floor = explosiveFloor;
    let cluster = false;
    if (dist < STRINGER_CLUSTER_MAX_DIST) {
      const clusterFrac = resolveStringerClusterChargeFrac(weapon, archetype);
      if (clusterFrac !== null) {
        base = clusterFrac;
        // 2F below the zero crossing (2/80 of the 80F full draw): per-shot noise
        // may dip toward here, which keeps spacing within ~+-1.3deg of parallel.
        floor = Math.max(0.15, clusterFrac - 2 / 80);
        cluster = true;
      } else {
        base = explosiveFloor;
      }
    } else if (dist < 15.8) {
      base = lerp(0.54, 0.60, clamp((dist - 13.5) / 2.3, 0, 1));
    } else if (dist < 18.0) {
      base = lerp(0.68, 0.94, clamp((dist - 15.8) / 2.2, 0, 1));
    } else {
      base = 0.96;
    }
    // If enemy rushes into 1st-ring intercept envelope (< 15.8m), snap to tight 5-arrow 1st-ring cluster.
    // Skipped in the cluster band: releasing earlier than the zero crossing widens
    // the fan again (spacing slope 16deg/28F away from 33F), defeating the cluster.
    if (!cluster && closingSpeed > 1.4 && dist < 15.8) {
      base -= clamp((closingSpeed - 1.4) * 0.045, 0, 0.14);
    } else if (dist >= 15.8 && (closingSpeed < -1.2 || latSpeed > 2.4)) {
      // Enemy backing off or strafing at range: commit fuller to wide -12 deg 5-arrow bombardment
      base += 0.035;
    }
    return clamp(base + noise * 0.020, floor, 0.99);
  }

  // Tri-Stringer (normal):
  // 1st ring (0.417) has SpawnSpeedMid=2.1 (~14.2m flat reach) and ArrowAngleMid=8 deg.
  // Use quick 1st-ring explosive bolts inside < 10.5m; scale through the 2nd ring
  // across 10.5m..17.5m so arrows actually reach and converge (8->0 deg); full charge beyond 17.5m.
  let base;
  if (dist < 10.5) {
    base = explosiveFloor;
  } else if (dist < 17.5) {
    base = lerp(0.56, 0.94, clamp((dist - 10.5) / 7.0, 0, 1));
  } else {
    base = 0.96;
  }
  // Against an aggressive rusher in mid-close, release slightly earlier (still >= explosiveFloor);
  // against a retreating enemy in mid-range, draw slightly deeper into 2nd-ring speed.
  if (closingSpeed > 1.6 && dist < 14.5) {
    base -= clamp((closingSpeed - 1.6) * 0.030, 0, 0.08);
  } else if (closingSpeed < -1.5 && dist >= 10.5 && dist < 18.0) {
    base += clamp((-closingSpeed - 1.5) * 0.018, 0, 0.04);
  }
  return clamp(base + noise * 0.022, explosiveFloor, 0.99);
}

/**
 * Computes a purely physical ballistic arc pitch offset (radians) to compensate for
 * Stringer arrow gravity drop over medium/long distances without touching human aimError.
 */
export function computeStringerArcPitch(dist, charge, archetype) {
  if (!Number.isFinite(dist) || !Number.isFinite(charge)) return 0;
  // Approximate flat-fire body-height reach at the current charge level (from catalog physics)
  let flatReach;
  if (archetype === 'short') {
    flatReach = lerp(8.85, 15.56, clamp((charge - 0.35) / 0.65, 0, 1));
  } else if (archetype === 'explosion') {
    flatReach = charge <= 0.5
      ? lerp(8.85, 14.0, clamp(charge / 0.5, 0, 1))
      : lerp(14.0, 21.36, clamp((charge - 0.5) / 0.5, 0, 1));
  } else {
    // Measured flat-ground floor reach from catalog physics: 14.20m at 30F (1st ring) -> 25.79m at 72F (full).
    flatReach = lerp(14.20, 25.79, clamp((charge - 30 / 72) / (42 / 72), 0, 1));
  }

  if (dist <= 6.5 || flatReach <= 1) return 0;
  const ratio = dist / flatReach;
  if (archetype === 'normal') {
    if (ratio <= 0.84) return 0;
    // Keep arc gentle inside flatReach so ~24m full-charge arrows do not sail over humanoid heads,
    // then ramp compensation beyond flatReach (ratio > 1.0) so 25-28m shots—including ~96% partial
    // charges outside the <=25m direct lane—still clear the floor and land center direct hits.
    if (ratio <= 1.0) {
      return clamp((ratio - 0.84) * 0.20, 0, 0.032);
    }
    return clamp(0.032 + (ratio - 1.0) * 0.55, 0, 0.105);
  }
  if (ratio <= 0.72) return 0;
  // Gentle upward lob (capped at 0.032 rad on Wellstring V 2nd-ring to prevent overshooting humanoid heads)
  const maxArc = (archetype === 'explosion' && charge > 0.65) ? 0.032 : 0.075;
  return clamp((ratio - 0.72) * 0.22, 0, maxArc);
}

/**
 * Decides whether Wellstring V should latch a full-charge 5-arrow horizontal carpet sweep
 * (0.95 charge, 133.25 m2, 14.97 m2/%, 11.76m span) at charge start instead of uncharged 0.15
 * (51.0 m2, 7.29 m2/%). Latched per volley to prevent mid-charge abort into worst 1st-ring band (0.40-0.50).
 */
function shouldLatchWellstringFullSweep(brain, cache, inkFrac, seed, shotIdx, ctx) {
  if (!cache?.multiActive || inkFrac <= 0.24) return false;
  const effOwn = finite(cache.effOwn, 1);
  const effEnemy = finite(cache.effEnemy, 0);
  const nearOwn = finite(cache.nearOwn, effOwn);
  const farNeed = finite(cache.farNeed, 0);
  const shapeCount = ctx?.shapeActive ? (ctx.shapeActiveCount || 0) : 0;
  const shapeSpan = ctx?.shapeActive ? finite(ctx.shapeSpan, 0) : 0;

  // Close-range enemy ink pressure or mostly-painted turf: stay nimble with 0.15 uncharged fan
  if (nearOwn < 0.30 && effEnemy > 0.18 && farNeed < 0.55) return false;
  const wideUnpainted = effOwn < 0.56 || farNeed > 0.42 || (shapeCount >= 2 && shapeSpan >= 0.45);
  if (!wideUnpainted) return false;

  const lowRun = typeof brain?._stringerLowPaintRun === 'number'
    ? brain._stringerLowPaintRun
    : shotIdx;
  const cadenceNoise = stringerMicroNoise(seed, shotIdx, 17);

  // Favor fast uncharged horizontal fans (127.5 m2/s) with 3 uncharged shots per full-charge carpet;
  // reserve 1:1 full sweeps for wide, far unpainted vistas (effOwn < 0.30 && farNeed > 0.60).
  let runThreshold = (effOwn < 0.30 && farNeed > 0.60)
    ? 1
    : (effOwn <= 0.25 && farNeed === 0 ? 2 : 3);
  if (inkFrac < 0.34 && cadenceNoise > 0.20) {
    runThreshold = Math.max(runThreshold, 3);
  }
  return lowRun >= runThreshold;
}

/**
 * Applies Splatoon 3 Stringer Turf War painting behavior (Phase 4C Layer 3):
 * - Strictly separates ctx.pitchReady from ctx.needPaint so transitSkip releases charge cleanly
 *   into squid transit (eliminating Tri-Stringer chgNotPR / full-charge hold deadlocks).
 * - Tri-Stringer (normal): rapid 0.09 uncharged horizontal fan (61.0 m2, 406.7 m2/s, pitch 0.0 rad,
 *   strictly honoring NG-C4) with per-shot 5-sector shape-driven non-overlapping tiling.
 * - LACT-450 (short): nimble 0.14 horizontal tap-shot (preserving stringerChargeCap = 0.14 contract)
 *   with crisp 5F cadence paired with Layer 1's smooth flank-biased 5-sector shape sweep.
 * - Wellstring V (explosion): latches full-charge 0.95 carpet sweep (133.25 m2, 14.97 m2/%,
 *   +0.04 rad pitch) at charge start to prevent mid-charge 0.40-0.50 convergence aborts,
 *   pairing with 0.15 uncharged horizontal fans and shape-driven tiling for fast close-range fill.
 * - Non-competing with Layer 2 unified refill thresholds.
 */
export function applyStringerTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx = EMPTY_CTX) {
  const it = actor?.intent;
  const wr = actor?.weaponRunner;
  if (!it || !wr) return null;
  if (!syncStringerLife(brain, actor)) return null;
  if (actor.superJumpState || actor.climbing || !specialAllowsMain(actor) || it.special) {
    if (brain) {
      brain._stringerHoldT = 0;
      brain._stringerPitchHoldT = 0;
      brain._stringerFullCommit = null;
      brain._stringerPaintShort = null;
      brain._stringerTurfPitchBias = 0;
    }
    return null;
  }
  if (it.sub || brain?._bombAim || wr.aimingSub) {
    it.fire = false;
    it.squid = false;
    if (brain) {
      brain._stringerHoldT = 0;
      brain._stringerPitchHoldT = 0;
      brain._stringerFullCommit = null;
      brain._stringerPaintShort = null;
      brain._stringerTurfPitchBias = 0;
    }
    return null;
  }

  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  inkFrac = finite(inkFrac, 0);
  const curCharge = finite(wr.charge, 0);
  const w = actor.weapon;
  const archetype = classifyStringerArchetype(w);
  if (brain && !wr.charging && !wr.catalogState?.pending) brain._stringerPaintShort = null;
  const cache = ctx.cache ?? brain?._turfMultiCache;
  const seed = resolveStringerSeed(brain, actor);
  const shotIdx = brain?._stringerPaintShotIdx || 0;
  const sweepNoise = stringerMicroNoise(seed, shotIdx, 11);

  // Suppress legacy long paintPause stalls so Stringers paint continuously
  if (brain && (brain.paintPause || 0) > 0.02) {
    brain.paintPause = 0.02;
  }

  // Resolve charge cap while strictly honoring existing WeaponStringerShort = 0.14 contract
  const hasExplicitCap = typeof ctx?.profile?.stringerChargeCap === 'number';
  let cap;
  if (archetype === 'short') {
    cap = hasExplicitCap ? ctx.profile.stringerChargeCap : 0.14;
  } else if (archetype === 'explosion') {
    // STRG-R2-2: 12F uncharged 5-arrow 48 deg horizontal fan (0.15) with subtle organic variance
    const baseCap = hasExplicitCap ? Math.min(ctx.profile.stringerChargeCap, 0.16) : 0.15;
    cap = clamp(baseCap + stringerMicroNoise(seed, shotIdx, 13) * 0.012, 0.138, 0.165);
  } else {
    cap = hasExplicitCap ? ctx.profile.stringerChargeCap : 0.09;
  }

  // Phase 4 unified contract: strictly separate pitchReady from needPaint
  // while preserving backward compatibility for legacy unit tests that omit ctx.pitchReady/ctx.needPaint.
  const pitchReady = typeof ctx.pitchReady === 'boolean'
    ? ctx.pitchReady
    : (typeof brain?._turfPaintPitchReady === 'boolean'
        ? brain._turfPaintPitchReady
        : (typeof brain?._turfPaintValidated === 'boolean' ? brain._turfPaintValidated : true));
  const needPaint = typeof ctx.needPaint === 'boolean'
    ? ctx.needPaint
    : (typeof brain?._turfPaintNeedPaint === 'boolean'
        ? brain._turfPaintNeedPaint
        : (typeof brain?._turfPaintLatch === 'boolean' ? brain._turfPaintLatch : true));
  const wantPaintNow = typeof ctx.wantPaintNow === 'boolean'
    ? ctx.wantPaintNow
    : Boolean(needPaint && pitchReady && inkFrac > 0.10 && (brain?.paintPause || 0) <= 0);

  // Transit painting owns a fixed short release threshold. Do not let
  // the turf cadence advance its shot/tile counters before that edge.
  const transitCap = needPaint && Number.isFinite(ctx.stringerTransitCap)
    ? ctx.stringerTransitCap : null;

  // Wellstring V: latch full-charge decision at charge start (or first charging tick if unset)
  // so mid-charge walking drift in effOwn/farNeed NEVER aborts into the worst 0.40-0.50 band.
  let useWellstringFullSweep = false;
  if (archetype === 'explosion' && transitCap !== null) {
    if (brain) brain._stringerFullCommit = false;
  } else if (archetype === 'explosion') {
    if (wr.charging) {
      if (brain && typeof brain._stringerFullCommit === 'boolean') {
        useWellstringFullSweep = brain._stringerFullCommit;
      } else {
        useWellstringFullSweep = shouldLatchWellstringFullSweep(brain, cache, inkFrac, seed, shotIdx, ctx);
        if (brain) brain._stringerFullCommit = useWellstringFullSweep;
      }
    } else {
      useWellstringFullSweep = shouldLatchWellstringFullSweep(brain, cache, inkFrac, seed, shotIdx, ctx);
      if (brain) {
        brain._stringerFullCommit = wantPaintNow ? useWellstringFullSweep : null;
      }
    }
  } else if (brain) {
    brain._stringerFullCommit = null;
  }

  const _strOv = getWeaponTurfOverride(w);
  const _ovCap = (!useWellstringFullSweep && Number.isFinite(_strOv?.rapidTapCap) && (cache?.multiActive && (cache.effOwn ?? 0) < 0.80))
    ? _strOv.rapidTapCap
    : cap;
  const effectiveCap = transitCap ?? (useWellstringFullSweep
    ? clamp(0.955 + sweepNoise * 0.012, 0.94, 0.975)
    : _ovCap);

  if (!needPaint && !wr.charging) {
    it.fire = false;
  }

  // Grounded horizontal fan ("ヨコ射ち") is strictly superior for turf coverage on all Stringers;
  // avoid jumping while drawing a paint volley so bowTilt stays at 0 deg.
  if (wr.charging && actor.grounded) {
    it.jump = false;
  }

  let releasedThisTick = false;
  if (wr.catalogState?.pending) {
    it.fire = false;
    if (brain) brain._stringerPitchHoldT = 0;
  } else if (wr.charging) {
    const abortForTransit = !needPaint && !ctx?.forcePaintLatch;
    if (abortForTransit) {
      // Layer 1 separated needPaint === false: release immediately so bot enters squid transit cleanly
      it.fire = false;
      releasedThisTick = true;
      if (brain) {
        brain._stringerPitchHoldT = 0;
        brain._stringerFullCommit = null;
      }
    } else if (transitCap === null && archetype === 'explosion' && !wantPaintNow && pitchReady && curCharge >= 0.14) {
      // Wellstring V: release already-funded charge into a paint volley instead of dropping it
      it.fire = false;
      it.squid = false;
      releasedThisTick = true;
      if (brain) {
        brain._stringerPitchHoldT = 0;
        brain._stringerFullCommit = null;
        brain.paintPause = 0.02;
        brain._stringerPaintShotIdx = shotIdx + 1;
        brain._stringerLowPaintRun = curCharge >= 0.70
          ? 0
          : ((typeof brain._stringerLowPaintRun === 'number' ? brain._stringerLowPaintRun : shotIdx) + 1);
      }
    } else if (curCharge >= effectiveCap || (transitCap === null && inkFrac < 0.15)) {
      const pitchHoldT = finite(brain?._stringerPitchHoldT, 0);
      if (!pitchReady && inkFrac >= 0.15 && pitchHoldT < 0.35) {
        // Hold charge briefly while aim pitch climbs back from downward foot-paint (capped at 0.35s failsafe)
        it.fire = true;
        if (brain) brain._stringerPitchHoldT = pitchHoldT + stepDt;
      } else {
        it.fire = false;
        releasedThisTick = true;
        if (brain) {
          brain._stringerPitchHoldT = 0;
          brain._stringerFullCommit = null;
          // LACT-450 fires on theoretical 14F cycle with zero extra pause; keep Tri-Stringer & Wellstring at <= 0.02
          brain.paintPause = archetype === 'short' ? 0 : 0.02;
          brain._stringerPaintShotIdx = shotIdx + 1;
          if (archetype === 'explosion') {
            brain._stringerLowPaintRun = (useWellstringFullSweep || curCharge >= 0.70)
              ? 0
              : ((typeof brain._stringerLowPaintRun === 'number' ? brain._stringerLowPaintRun : shotIdx) + 1);
          }
          // Advance fallback sweep so non-shape contexts tile organically
          if (typeof brain.sweep === 'number') {
            let sweepStep;
            if (archetype === 'short') {
              sweepStep = 0.42 + sweepNoise * 0.07;
            } else if (archetype === 'explosion') {
              sweepStep = useWellstringFullSweep
                ? (0.66 + sweepNoise * 0.08)
                : (0.56 + sweepNoise * 0.08);
            } else {
              sweepStep = 0.55 + sweepNoise * 0.07;
            }
            brain.sweep += sweepStep;
          }
        }
      }
    } else {
      it.fire = true;
      if (brain) brain._stringerPitchHoldT = 0;
    }
  } else if (wantPaintNow && (wr.cooldown || 0) <= 1e-6) {
    it.fire = true;
    it.squid = false;
    if (brain) {
      brain._stringerPitchHoldT = 0;
      brain._stringerPaintShort = !useWellstringFullSweep;
    }
  } else if (brain) {
    brain._stringerPitchHoldT = 0;
  }
  // Preserve deliberate funded releases from #2128 and the pending paid
  // minimum-frame draw from #2126; neither owns an unfunded transit abort.
  const paidDraw = wr.charging && wr.catalogState?.paid > 0;
  if ((releasedThisTick && (archetype === 'explosion' || paidDraw ||
      (needPaint && pitchReady && curCharge >= effectiveCap && inkFrac >= 0.15))) ||
      (paidDraw && wr.catalogState.pending)) {
    it.squid = false;
    if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
  }

  // 5-sector shape-driven aim steering tailored per Stringer archetype:
  // - Tri-Stringer (normal, 4.07m fan) & Wellstring V (explosion, 11.76m full / 7.83m uncharged):
  //   per-shot discrete tiling across [shapeLeftYaw, shapeRightYaw] (or centroid when narrow/full)
  //   eliminates mid-draw overlap and keeps angular velocity smooth.
  // - LACT-450 (short, 5F rapid 3.52m fan): preserves Layer 1's smooth flank-biased continuous
  //   5-sector sweep (targetYaw = NaN), which matches its rapid tap-shot cadence with minimal overlap.
  let targetYaw = NaN;
  const shapeActive = Boolean(
    ctx?.shapeActive &&
    (ctx.shapeActiveCount || 0) > 0 &&
    Number.isFinite(baseYaw) &&
    Number.isFinite(ctx.shapeLeftYaw) &&
    Number.isFinite(ctx.shapeRightYaw) &&
    Number.isFinite(ctx.shapeCenterYaw)
  );
  if (shapeActive && !ctx?.preserveAim && pitchReady && needPaint) {
    const activeCount = ctx.shapeActiveCount || 0;
    const spanDelta = wrapAngle(ctx.shapeRightYaw - ctx.shapeLeftYaw);
    const span = Math.abs(spanDelta);
    let tileT = Number.isFinite(brain?._stringerTileT) ? brain._stringerTileT : 0.5;
    let tileDir = (brain?._stringerTileDir === -1) ? -1 : 1;

    if (releasedThisTick && brain) {
      let stepT;
      if (archetype === 'short') {
        // LACT-450 (21 deg fan + 2.8m paint radius): discrete 3-lane 0.45 rad stride updated on release edge
        stepT = clamp(0.45 / Math.max(span, 0.40), 0.38, 0.56);
      } else if (archetype === 'explosion') {
        stepT = useWellstringFullSweep
          ? clamp(0.65 / Math.max(span, 0.55), 0.55, 0.85)
          : clamp(0.45 / Math.max(span, 0.42), 0.42, 0.65);
      } else {
        // Tri-Stringer (4.07m fan): 2-3 clean non-overlapping strides across unpainted span
        stepT = clamp(0.38 / Math.max(span, 0.36), 0.38, 0.62);
      }
      tileT += tileDir * stepT;
      if (tileT >= 1.0) { tileT = 1.0; tileDir = -1; }
      else if (tileT <= 0.0) { tileT = 0.0; tileDir = 1; }
      brain._stringerTileT = tileT;
      brain._stringerTileDir = tileDir;
    }

    if (
      activeCount <= 1 ||
      span < 0.24 ||
      (archetype === 'explosion' && useWellstringFullSweep && span < 0.72)
    ) {
      targetYaw = ctx.shapeCenterYaw;
    } else {
      const sampleT = lerp(0.10, 0.90, clamp(tileT, 0, 1));
      targetYaw = wrapAngle(ctx.shapeLeftYaw + spanDelta * sampleT);
    }
  }

  // STRG-R2-3 & NG-C4: Horizontal 0.0 rad for all 3 Stringers on flat ground, plus Wellstring V
  // full-charge +0.04 rad (suppressed on high-ground downward fallback / preserveAim;
  // NEVER high-elevation on Tri-Stringer per NG-C4).
  const baseProfilePitch = finite(ctx?.profile?.pitch, -0.08);
  const downwardFallback =
    Boolean(ctx?.highGroundFallback || ctx?.highGroundDrop || brain?._turfHighGroundFallback || brain?._turfHighGroundDrop) ||
    (Number.isFinite(ctx?.currentWantPitch) && ctx.currentWantPitch < baseProfilePitch - 0.08);
  let targetPitch = NaN;
  if (pitchReady && !ctx?.preserveAim && !downwardFallback) {
    const wellstringFullPitch =
      archetype === 'explosion' && (useWellstringFullSweep || curCharge >= 0.55);
    targetPitch = wellstringFullPitch ? 0.04 : 0.0;
  }
  if (brain) {
    brain._stringerTurfPitchBias = Number.isFinite(targetPitch) ? targetPitch : 0;
  }

  return getTurfOut(brain, archetype, effectiveCap, useWellstringFullSweep, targetYaw, targetPitch);
}

/**
 * Applies Splatoon 3 Stringer combat AI (O(1), zero-allocation steady state):
 * - Archetype-specific distance-aware & enemy-motion-responsive charge selection:
 *   - Tri-Stringer: 2nd-ring convergence (8->0 deg) & arched explosive bolts.
 *   - LACT-450: nimble close 1st-ring punish + no-air-deceleration early jump full-charge snipes.
 *   - Wellstring V: tight 1st-ring 5-arrow convergence intercept (<13.5m) & grounded long-range
 *     5-arrow horizontal bombardment (>=17.5m).
 * - Ballistic gravity-arc pitch compensation (preserves natural aimError).
 * - Natural jump vertical-shot ("ジャンプ縦撃ち") timing adapted to weapon air-charge physics
 *   and enemy movement (suppresses jump vs swimming squids or fast lateral strafers).
 * - Organic kiting & strafe weave ("間合い管理・引き撃ち") when rushed inside close range.
 * - Cover-lob explosive zoning ("置き矢・曲射牽制") at lastSeenPos right after LOS breaks
 *   (strictly never reads live enemy velocity when hidden).
 *
 * Returns reused { wantYaw, wantPitch } override when pitch compensation is active, or null.
 */
export function applyStringerCombat(brain, G, actor, dt, move, ctx = EMPTY_CTX) {
  const it = actor?.intent;
  const wr = actor?.weaponRunner;
  if (!it || !wr) return null;
  if (!syncStringerLife(brain, actor)) return null;
  if (actor.superJumpState || actor.climbing || !specialAllowsMain(actor) || it.special) {
    if (brain) brain._stringerHoldT = 0;
    return null;
  }
  if (it.sub || brain?._bombAim || wr.aimingSub) {
    it.fire = false;
    it.squid = false;
    if (brain) brain._stringerHoldT = 0;
    return null;
  }

  if (brain && !wr.charging) brain._stringerPaintShort = null;
  const w = actor.weapon;
  const archetype = classifyStringerArchetype(w);
  const defaultRange = archetype === 'short' ? 15 : archetype === 'explosion' ? 23 : 25;
  const range = Number.isFinite(ctx.range) && ctx.range > 0
    ? ctx.range
    : (Number.isFinite(w?.range) && w.range > 0 ? w.range : defaultRange);
  const dist = finite(ctx.dist, 0);
  const dx = finite(ctx.dx, 0);
  const dz = finite(ctx.dz, 0);
  const enemyVisible = Boolean(ctx.enemyVisible);
  const aimed = Boolean(ctx.aimed);
  const off = finite(ctx.off, 0);
  const inkFrac = finite(ctx.inkFrac, 1);
  const wantYaw = finite(ctx.wantYaw, finite(actor.yaw, 0));
  const wantPitch = finite(ctx.wantPitch, 0);
  const curCharge = finite(wr.charge, 0);
  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 0;

  const hasExplosiveBolts = archetype !== 'short';
  const firstFrac = resolveStringerFirstChargeFrac(w, archetype);
  const explosiveFloor = Math.min(0.95, firstFrac + 0.025);

  const seed = resolveStringerSeed(brain, actor);
  const combatShotIdx = brain?._stringerCombatShotIdx || 0;
  const chargeNoise = stringerMicroNoise(seed, combatShotIdx, 23);
  const jumpNoise = stringerMicroNoise(seed, combatShotIdx, 29);
  const holdNoise = stringerMicroNoise(seed, combatShotIdx, 31);

  if (brain) {
    const prevJumpCd = finite(brain._stringerJumpCd, 0);
    const prevPhase = finite(brain._stringerPhase, 0);
    brain._stringerJumpCd = Math.max(0, prevJumpCd - stepDt);
    brain._stringerPhase = (prevPhase + stepDt) % TWO_PI_10;
    // Suppress common bots.js:314 forced hit-jump on Stringers (prevents air charge penalty & forced vertical tilt)
    if (archetype === 'short' || archetype === 'explosion' || archetype === 'normal') {
      brain.dodgeCd = Math.max(finite(brain.dodgeCd, 0), 0.25);
    }
  }

  // Unit vector toward target (or lastSeenPos)
  const dirLen = Math.hypot(dx, dz);
  const nx = dirLen > 1e-4 ? dx / dirLen : 0;
  const nz = dirLen > 1e-4 ? dz / dirLen : 0;

  // Fair-play enemy velocity projection: STRICTLY gated on enemyVisible === true (and seeTimer > 1 when present)
  const losConfirmed = enemyVisible && (brain?.seeTimer === undefined || brain.seeTimer > 1 + 1e-9);
  let closingSpeed = 0;
  let latVel = 0;
  let latSpeed = 0;
  if (losConfirmed && brain?.target?.vel) {
    const tvx = brain.target.vel.x;
    const tvz = brain.target.vel.z;
    if (Number.isFinite(tvx) && Number.isFinite(tvz)) {
      closingSpeed = -(tvx * nx + tvz * nz);
      latVel = tvx * nz - tvz * nx;
      latSpeed = Math.abs(latVel);
    }
  }

  const nearWater = w?.id === 's3-stringer-normal' && typeof ctx.triNearWater === 'boolean'
    ? ctx.triNearWater : typeof brain?._nearWater === 'function' && brain._nearWater(actor, 1.6);
  // Section 5's over-cover lob window (target just ducked behind cover).
  const lostT = brain?.lostTimer || 0;
  const coverWindow = archetype === 'explosion' ? 1.15 : 0.85;
  const coverLobWindow = !enemyVisible &&
    hasExplosiveBolts &&
    Boolean(brain?.target) &&
    lostT > 0 &&
    lostT < coverWindow &&
    dist < range * 1.08 &&
    inkFrac > (archetype === 'explosion' ? 0.18 : 0.12);
  if (triStringerLaneWatchWanted(brain, actor, ctx)) {
    // Do not follow the hidden actor. Stay on the last visible lane; retreat
    // from its remembered position when it was already too close.
    if (move && typeof move.set === 'function') {
      const back = dist < 12 && !nearWater ? 0.55 : 0;
      const side = (brain.strafeS || 0.5) * 0.30;
      move.set(-nx * back - nz * side, 0, -nz * back + nx * side);
    }
    it.squid = false;
    // A draw in progress inside the cover window is section 5's lob; the lane
    // watch owns the trigger only outside it (or before a draw has started).
    if (!(coverLobWindow && wr.charging)) {
      it.fire = true;
      if (brain) brain._stringerHoldT = 0;
      return getAimOut(brain, wantYaw, clamp(wantPitch + computeStringerArcPitch(dist, 1, 'normal'), -1.05, 0.95));
    }
  }

  // 1. Distance management & organic kiting ("間合い管理・引き撃ち")
  const rushBuffer = closingSpeed > 1.8 ? 0.8 : 0;
  const minSafeDist = (archetype === 'short' ? 9.5 : archetype === 'explosion' ? 11.5 : 14.8) + rushBuffer;
  const prefDist = archetype === 'short' ? range * 0.72 : archetype === 'explosion' ? range * 0.76 : range * 0.74;

  if (move && typeof move.set === 'function') {
    if (enemyVisible && dist < minSafeDist) {
      // Kite backward + organic strafe weave (LACT-450 uses wider lateral weave to evade around cargo/cover)
      const baseSide = brain?.strafeS || 0.60;
      const weave = 0.82 + 0.24 * Math.sin((brain?._stringerPhase || 0) * 2.1 + (seed & 63));
      const side = baseSide * weave;
      const backWeight = archetype === 'short' ? 0.78 : 0.92;
      const sideWeight = archetype === 'short' ? 0.72 : 0.50;
      const mvx = -nx * backWeight - nz * side * sideWeight;
      const mvz = -nz * backWeight + nx * side * sideWeight;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) move.set(mvx / ml, 0, mvz / ml);
      // If very close, not currently drawing, and on own ink, briefly squid-kite to reopen range
      const kiteSquidDist = archetype === 'explosion' ? 9.5 : 7.4;
      if (!wr.charging && dist < kiteSquidDist && actor.groundTeam === 1 && !it.fire) {
        it.squid = true;
      }
    } else if (enemyVisible && triStringerDirectLane(brain, actor, dist) && dist < 24 && !nearWater) {
      // Do not advance into the short-range opponent while a clear firing
      // lane is available. Navigation/edge clearance still own unsafe routes.
      const side = brain?.strafeS || 0.55;
      const back = dist < 17.5 ? 0.78 : 0;
      const mvx = -nx * back - nz * side;
      const mvz = -nz * back + nx * side;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) move.set(mvx / ml, 0, mvz / ml);
    } else if (enemyVisible && archetype === 'explosion' && dist < prefDist - 1.8) {
      // Wellstring V: gently backpedal & strafe inside 15.7m to stay outside shooter lethal range
      const baseSide = brain?.strafeS || 0.55;
      const mvx = -nx * 0.45 - nz * baseSide * 0.85;
      const mvz = -nz * 0.45 + nx * baseSide * 0.85;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 0.01) move.set(mvx / ml, 0, mvz / ml);
    } else if (dist > prefDist + 2.5 && !wr.charging && !it.fire && actor.groundTeam === 1) {
      it.squid = true;
    }
  }

  // 2. Visible enemy in engagement envelope
  if (enemyVisible && dist < range * 1.12 && inkFrac > 0.05) {
    const wantCharge = triStringerLaneCharge(brain, actor, dist, computeStringerCombatCharge(
      w, dist, range, archetype, closingSpeed, latSpeed, chargeNoise,
    ));
    // Compute ballistic arc pitch & physical lead up front so release gating compares
    // actual aim against the compensated aim line rather than penalizing valid long-range arc.
    // For Tri-Stringer, keep wantCharge on long draws (>0.75) so ~24m shots do not pre-aim into
    // the steep ratio>1.0 ramp, while preserving the 0.85 preview ramp on short draws (<=0.75)
    // so mid-range draws (e.g. ~13m vs squid) converge onto the arc angle before release.
    const previewCharge = archetype === 'normal'
      ? (wantCharge > 0.75 ? wantCharge : wantCharge * 0.85)
      : wantCharge * 0.85;
    const activeCharge = wr.charging ? Math.max(curCharge, previewCharge) : wantCharge;
    const arcPitch = computeStringerArcPitch(dist, activeCharge, archetype);
    let leadYawOff = 0;
    if ((archetype === 'explosion' || archetype === 'normal') && losConfirmed && Math.abs(latVel) > 0.2 && dist > 2.0) {
      const baseProjSpeed = Number.isFinite(w?.projSpeed) && w.projSpeed > 0 ? w.projSpeed : 210;
      const effSpeed = archetype === 'explosion'
        ? (activeCharge < 0.35 ? 87 : activeCharge < 0.75 ? 115 : 165)
        : (activeCharge < 0.42 ? 95 : activeCharge < 0.78 ? 135 : 185);
      const extraLead = clamp(dist / effSpeed - dist / baseProjSpeed, 0, 0.14);
      leadYawOff = clamp((latVel * extraLead) / dist, -0.14, 0.14);
    }

    const strafeTolBoost = latSpeed > 2.5 ? 1.18 : 1.0;
    const explTolBoost = archetype === 'explosion' ? 1.15 : 1.0;
    const releaseTol = Math.max(0.055, Math.atan2(0.55, Math.max(dist, 2.0))) * 1.65 * strafeTolBoost * explTolBoost;
    const useCompAimOff = archetype === 'normal' &&
      (arcPitch > 1e-4 || Math.abs(leadYawOff) > 1e-4) &&
      Number.isFinite(brain?.aimYaw) && Number.isFinite(brain?.aimPitch) &&
      Number.isFinite(ctx.idealYaw) && Number.isFinite(ctx.idealPitch);
    const releaseOff = useCompAimOff
      ? Math.hypot(wrapAngle(brain.aimYaw - (ctx.idealYaw + leadYawOff)), brain.aimPitch - (ctx.idealPitch + arcPitch))
      : off;
    const aimTol = Number.isFinite(ctx.aimTol) && ctx.aimTol > 0 ? ctx.aimTol : releaseTol;
    const releaseAimed = useCompAimOff ? (releaseOff < aimTol) : aimed;
    const pressureTrim = (closingSpeed > 1.8 || latSpeed > 2.6) ? 0.11 : 0;
    const maxHoldT = archetype === 'explosion'
      ? clamp(0.22 + holdNoise * 0.025 - pressureTrim * 0.35, 0.16, 0.25)
      : archetype === 'normal'
        ? clamp(0.20 + holdNoise * 0.025 - pressureTrim * 0.35, 0.14, 0.24)
        : clamp(0.41 + holdNoise * 0.05 - pressureTrim, 0.24, 0.48);

    if (wr.catalogState?.pending) {
      it.fire = false;
    } else if (!wr.charging) {
      const needReopen = actor.groundTeam === 1 && closingSpeed > 1.0 && (
        (archetype === 'explosion' && dist < 8.5) ||
        (archetype === 'short' && dist < 7.0)
      );
      if (!needReopen && (wr.cooldown || 0) <= 1e-6 && (brain?.react || 0) <= 0.12) {
        it.fire = true;
        it.squid = false;
        if (brain) brain._stringerHoldT = 0;
      }
    } else {
      if (curCharge < wantCharge) {
        it.fire = true;
        if (brain) brain._stringerHoldT = 0;
      } else {
        const holdT = finite(brain?._stringerHoldT, 0) + stepDt;
        if (brain) brain._stringerHoldT = holdT;
        // DUEL-20261211-FLUIDV-REACT: Wellstring V never releases a held draw inside the
        // reaction window; the release uses the same react <= 0.12 gate as the charge start
        // above (a release before the modelled reaction delay would shorten reaction time).
        const reactPending = (archetype === 'explosion' || triStringerDirectLane(brain, actor, dist)) && (brain?.react || 0) > 0.12;
        if (!reactPending && (releaseAimed || releaseOff <= releaseTol || holdT >= maxHoldT)) {
          it.fire = false;
          if (brain) {
            brain._stringerHoldT = 0;
            brain._stringerCombatShotIdx = combatShotIdx + 1;
          }
        } else {
          it.fire = true;
        }
      }
    }

    // 3. Natural tactical jump vertical-shot ("ジャンプ縦撃ち") adapted per Stringer:
    // - Tri-Stringer: penalized air charge -> hop late right before 2nd-ring release.
    // - LACT-450: NO air charge penalty -> hop earlier during draw to finish full-charge snipe midair.
    // - Wellstring V: hop on tight 1st-ring 5-arrow intercept (9.5..15.0m); stay grounded at long
    //   range (>15.5m) so the wide -12 deg 5-arrow bombardment carpets horizontally!
    // Suppress vertical jump against swimming squids or fast lateral strafers (horizontal fan hits better).
    const trackedTarget = typeof brain?._trackedTarget === 'function' ? brain._trackedTarget() : brain?.target;
    const targetHumanoid = trackedTarget?.form !== 'squid';
    const fastStrafer = latSpeed > (archetype === 'short' ? 3.0 : archetype === 'explosion' ? 2.5 : 2.8);
    const verticalMinDist = archetype === 'short' ? 9.8 : archetype === 'explosion' ? 11.5 : 10.0;
    const verticalMaxDist = archetype === 'explosion' ? 15.5 : range * 1.08;
    const jumpLeadWindow = archetype === 'short'
      ? (0.36 + jumpNoise * 0.07)     // 0.29..0.43: early midair full-charge without slowdown
      : archetype === 'explosion'
        ? (0.06 + jumpNoise * 0.012)  // 0.048..0.072: ultra-late hop right before 1st-ring release
        : (0.095 + jumpNoise * 0.015); // 0.08..0.11: crisp late hop right before 2nd-ring release
    const minJumpCharge = archetype === 'short'
      ? Math.max(firstFrac * 0.78, wantCharge - jumpLeadWindow)
      : Math.max(firstFrac * 0.85, wantCharge - jumpLeadWindow);
    // Wellstring V stays grounded: reviving its jump shot (2026-12-16, 1v1 vs the
    // default s3-shooter-quickmiddle bot, seeds 310001..317001, both sides) cut wins 4->1/16 and
    // kills 45->31; with this guard the result is identical to before.
    if (
      archetype !== 'explosion' &&
      wr.charging &&
      it.fire &&
      actor.grounded &&
      targetHumanoid &&
      !fastStrafer &&
      dist >= verticalMinDist &&
      dist <= verticalMaxDist &&
      curCharge >= minJumpCharge &&
      (brain?._stringerJumpCd || 0) <= 0 &&
      !nearWater
    ) {
      it.jump = true;
      if (brain) {
        const baseCd = archetype === 'short' ? 0.78 : archetype === 'explosion' ? 1.20 : 1.15;
        const cdJitter = archetype === 'short' ? 0.16 : 0.22;
        brain._stringerJumpCd = baseCd + stringerMicroNoise(seed, combatShotIdx, 37) * cdJitter;
      }
    }

    // Stabilize movement while drawing (undo upstream bots.js:205 0.3x double-slowdown on short & explosion)
    if (wr.charging && move && typeof move.multiplyScalar === 'function') {
      const kiting = dist < minSafeDist;
      const targetScale = archetype === 'short'
        ? (kiting ? 0.98 : 0.84)
        : archetype === 'explosion'
          ? (kiting ? 0.88 : 0.72)
          : (kiting ? 0.92 : 0.74);
      const mx = finite(move.x, 0);
      const mz = finite(move.z, 0);
      const mLen = Math.hypot(mx, mz);
      if (mLen > 1e-4 && mLen < 0.35 && typeof move.set === 'function') {
        move.set((mx / mLen) * targetScale, 0, (mz / mLen) * targetScale);
      } else {
        move.multiplyScalar(targetScale);
      }
    }

    // 4. Apply ballistic arc pitch & physical lead compensation computed above (leaves human aimError intact)
    if (arcPitch > 1e-4 || Math.abs(leadYawOff) > 1e-4) {
      const outYaw = Math.abs(leadYawOff) > 1e-4 ? wrapAngle(wantYaw + leadYawOff) : wantYaw;
      return getAimOut(brain, outYaw, clamp(wantPitch + arcPitch, -1.05, 0.95));
    }
    return null;
  }

  // 5. Target just ducked behind cover: lob an explosive bolt ("置き矢・曲射牽制") at lastSeenPos
  if (coverLobWindow) {
    const coverCharge = archetype === 'explosion'
      ? (dist < 15.5 ? explosiveFloor : 0.92)
      : Math.max(
          explosiveFloor,
          computeStringerCombatCharge(w, dist, range, archetype, 0, 0, chargeNoise) * 0.92,
        );
    if (wr.catalogState?.pending) {
      it.fire = false;
    } else if (wr.charging) {
      if (curCharge >= coverCharge) {
        it.fire = false;
        if (brain) {
          brain._stringerHoldT = 0;
          brain._stringerCombatShotIdx = combatShotIdx + 1;
        }
      } else {
        it.fire = true;
      }
      const extraLob = (archetype === 'explosion' ? 0.048 : 0.042) + holdNoise * 0.008;
      const arcPitch = computeStringerArcPitch(dist, Math.max(curCharge, coverCharge), archetype) + extraLob;
      return getAimOut(brain, wantYaw, clamp(wantPitch + arcPitch, -1.05, 0.95));
    } else if (archetype === 'explosion' && lostT < 0.55 && dist >= 10.0 && dist <= 16.5 && (wr.cooldown || 0) <= 1e-6) {
      // Wellstring V: proactively start a quick 1st-ring cover-lob toward lastSeenPos (zero wallhack)
      it.fire = true;
      it.squid = false;
      if (brain) brain._stringerHoldT = 0;
      const extraLob = 0.048 + holdNoise * 0.008;
      const arcPitch = computeStringerArcPitch(dist, explosiveFloor, archetype) + extraLob;
      return getAimOut(brain, wantYaw, clamp(wantPitch + arcPitch, -1.05, 0.95));
    }
  } else if (wr.charging && (!enemyVisible || dist > range * 1.12 || inkFrac <= 0.05)) {
    // Release/cancel wasted charge when ink is exhausted, target is lost, or out of range
    if (inkFrac <= 0.05) {
      it.fire = false;
      if (brain) brain._stringerHoldT = 0;
    } else if (!enemyVisible && lostT >= coverWindow) {
      it.fire = false;
      if (brain) brain._stringerHoldT = 0;
    } else if (dist > range * 1.12 && curCharge >= 0.15) {
      it.fire = false;
      if (brain) brain._stringerHoldT = 0;
    }
  }

  // 6. Enemy-ink underfoot clearing when out of range and not charging
  if (
    !it.fire &&
    !wr.charging &&
    actor.groundTeam === 2 &&
    dist > range * 1.05 &&
    inkFrac > 0.14 &&
    (wr.cooldown || 0) <= 1e-6 &&
    !wr.catalogState?.pending &&
    !actor._prevIntent?.fire
  ) {
    it.fire = true;
    it.squid = false;
    return getAimOut(brain, wantYaw, Math.min(wantPitch, -0.32));
  }

  return null;
}
