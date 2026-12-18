// Physics-driven Turf War painting module for Track B weapons:
// Shooters (14), Dualies (6), and Sloshers (6) — 26 catalog weapons total.
//
// Derives optimal flat-ground pitch, sweep amplitude/rate, lateral strafe ratio,
// and ink hysteresis directly from main-weapon-catalog-data.mjs physical parameters
// (SpawnSpeed, GoStraightToBrakeStateFrame, Stand_DegSwerve, RepeatFrame, MoveSpeed,
// InkConsume, VariableMoveParam/VariableWeaponParam, FrameOffsetMaxDegree/Rate, liveUnitAim).
//
// Strictly honors Track A single-authority contracts:
// - 9-arg signature: (brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx)
// - Zero-allocation hot loop via WeakMap memoization & scratch aimOut
// - Leaves lateral strafe execution to Track A resolvePathStrafeScale unless ctx.strafeHandled = true
// - Respects ctx.rankedMode / ctx.suppressStrafe / ctx.preserveAim / ctx.forcePaintLatch

import { getWeaponTurfOverride } from './bot-ai-weapon-turf-overrides.mjs';
import { catalogDualiesTurret, dualiesRollAvailable } from './catalog-dualies-motion.mjs';

const _trackBProfileCache = new WeakMap();

// Paint-mode swing widening per weapon id. The turf sweep scales both its swing
// limits and its per-frame step by this factor, so the swing period is unchanged
// and only the painted fan gets wider (Splattershot Jr., Aerospray MG).
const PAINT_SWEEP_WIDEN_BY_ID = Object.freeze({
  's3-shooter-first': 1.3,
  's3-shooter-blaze': 1.3,
});

function clampVal(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Derives a physics-based Turf War paint profile for Shooters (14), Dualies (6),
 * and Sloshers (6) from catalogRecord.parameters, memoized O(1) in a WeakMap.
 * Returns null for synthetic/legacy weapons without catalogRecord.parameters so
 * existing fallback tests and mocks remain 100% compatible.
 */
export function deriveTrackBPaintProfile(weapon, rawFamily) {
  if (!weapon || typeof weapon !== 'object') return null;
  if (rawFamily !== 'shooter' && rawFamily !== 'dualies' && rawFamily !== 'slosher') return null;
  const actorName = weapon.sourceMainActor || weapon.catalogRecord?.sourceActor || weapon.catalogRecord?.sourceMainActor || '';
  const hasCatalogParams = !!(weapon.catalogRecord?.parameters && typeof weapon.catalogRecord.parameters === 'object');
  const isLegacySlosher = !hasCatalogParams && rawFamily === 'slosher' && (actorName === 'WeaponSlosherStrong' || weapon.id === 'slosher') && Number.isFinite(weapon.range) && Number.isFinite(weapon.fireInterval);
  if (!hasCatalogParams && !isLegacySlosher) return null;
  const p = hasCatalogParams ? weapon.catalogRecord.parameters : {
    MoveParam: { SpawnSpeed: Number.isFinite(weapon.projSpeed) ? weapon.projSpeed / 60 : 2.0, GoStraightToBrakeStateFrame: 3 },
    WeaponParam: {
      RepeatFrame: Math.round(weapon.fireInterval * 60),
      MoveSpeed: Number.isFinite(weapon.moveSpeedFiring) ? weapon.moveSpeedFiring / 60 : 0.04,
      InkConsume: Number.isFinite(weapon.inkPerShot) ? weapon.inkPerShot / 100 : 0.076,
    },
  };
  let cached = _trackBProfileCache.get(weapon);
  if (cached && cached.rawFamily === rawFamily && cached.actorName === actorName) {
    return cached.profile;
  }

  // Bottle Geyser (WeaponShooterFlash): paint mode uses hold-auto (VariableMoveParam / VariableWeaponParam),
  // structurally excluding it from long-range horizontalization & far probe expansion (C3LB-5).
  const isBottleHold = rawFamily === 'shooter' && (actorName === 'WeaponShooterFlash' || !!p.VariableMoveParam);
  const mp = (isBottleHold && p.VariableMoveParam) ? p.VariableMoveParam : (p.MoveParam || {});
  const wp = (isBottleHold && p.VariableWeaponParam) ? p.VariableWeaponParam : (p.WeaponParam || {});
  const baseWp = p.WeaponParam || wp;

  const ss = Number.isFinite(mp.SpawnSpeed) ? mp.SpawnSpeed : 2.3;
  const sf = Number.isFinite(mp.GoStraightToBrakeStateFrame) ? mp.GoStraightToBrakeStateFrame : 3;
  const xStraight = ss * sf;

  const mmRange = Number.isFinite(weapon.catalogRecord?.matchmakingRange)
    ? weapon.catalogRecord.matchmakingRange
    : (Number.isFinite(weapon.range) ? weapon.range : 12);
  const effRange = isBottleHold ? 11.18 : mmRange;

  const degSwerve = Number.isFinite(wp.Stand_DegSwerve)
    ? wp.Stand_DegSwerve
    : (Number.isFinite(baseWp.Stand_DegSwerve) ? baseWp.Stand_DegSwerve : 4.5);
  const repeatFrame = Number.isFinite(wp.RepeatFrame)
    ? wp.RepeatFrame
    : (Number.isFinite(baseWp.RepeatFrame) ? baseWp.RepeatFrame : 6);
  const rawMoveSpeed = Number.isFinite(baseWp.MoveSpeed)
    ? baseWp.MoveSpeed
    : (Number.isFinite(wp.MoveSpeed) ? wp.MoveSpeed : 0.06);
  const moveSpeed = clampVal(rawMoveSpeed * 60, 1.5, 6.0);
  const inkConsume = Number.isFinite(baseWp.InkConsume)
    ? baseWp.InkConsume
    : (Number.isFinite(wp.InkConsume) ? wp.InkConsume : 0.01);

  const burstNum = baseWp.BurstNum ?? p.BurstParam?.BurstNum ?? 1;
  const isBurstShooter = rawFamily === 'shooter' && (
    actorName === 'WeaponShooterTripleQuick' ||
    actorName === 'WeaponShooterTripleMiddle' ||
    burstNum > 1
  );
  const isGaen = rawFamily === 'dualies' && actorName === 'WeaponManeuverLong';
  const isMoprin = rawFamily === 'slosher' && actorName === 'WeaponSlosherDouble';
  const isBucketStrong = rawFamily === 'slosher' && actorName === 'WeaponSlosherStrong';

  // Sloshers whose real engine supports mid-swing aim sweep (FrameOffsetMaxDegree/Rate or liveUnitAim)
  const allowMidSwingSweep = rawFamily === 'slosher' && (
    (Number.isFinite(baseWp.FrameOffsetMaxDegree) && baseWp.FrameOffsetMaxDegree > 0) ||
    (Number.isFinite(baseWp.FrameOffsetRate) && baseWp.FrameOffsetRate > 0) ||
    actorName === 'WeaponSlosherDiffusion' ||
    actorName === 'WeaponSlosherBathtub' ||
    actorName === 'WeaponSlosherDouble'
  );

  // 1. Pitch derivation
  let pitch;
  let pitchWaveAmp = 0.035;
  let isLongHorizontal = false;

  if (rawFamily === 'slosher') {
    // All 6 sloshers use flat-ground level-to-slightly-upward arc (+0.015..+0.05 rad)
    // to recover 18.5%-29.3% range lost under -0.14 rad; Track A G-2 high-ground guard
    // clamps this downward whenever firing from high ground to a lower tier.
    // Standard Slosher (WeaponSlosherStrong) uses +0.015 to keep near-mid coverage dense
    // while avoiding wall/prop overshoots.
    pitch = isBucketStrong
      ? 0.015
      : clampVal(0.015 + 0.035 * clamp01((effRange - 11.0) / 10.0), 0.015, 0.05);
    pitchWaveAmp = 0;
  } else {
    // Shooters & Dualies: long-range weapons (effRange >= 15.0 or xStraight >= 10.5m, excluding Bottle hold)
    // horizontalize to [-0.02, 0.00] to eliminate the 10.465m -0.10 rad straight-phase ground slam.
    isLongHorizontal = !isBottleHold && (effRange >= 15.0 || xStraight >= 10.5);
    if (isLongHorizontal) {
      pitch = clampVal(-0.02 * (14.0 / Math.max(effRange, 14.0)), -0.02, 0.0);
      pitchWaveAmp = 0.015;
    } else {
      pitch = clampVal(-0.10 + 0.04 * clamp01((effRange - 10.5) / 3.5), -0.10, -0.05);
      pitchWaveAmp = 0.035;
    }
  }

  // 2. Sweep amplitude & rate (inversely scaled by Stand_DegSwerve; R2 floor sweepRate >= 1.85)
  let sweepAmp;
  if (rawFamily === 'slosher') {
    sweepAmp = allowMidSwingSweep
      ? (isMoprin ? 0.52 : 0.48)
      : (effRange >= 18.0 ? 0.38 : (actorName === 'WeaponSlosherLauncher' ? 0.36 : 0.40));
  } else {
    sweepAmp = clampVal(0.56 - 0.14 * clamp01(degSwerve / 12.0), 0.40, 0.58);
  }
  let sweepRate = clampVal(2.35 - 0.045 * Math.max(repeatFrame - 5, 0), 1.85, 2.40);

  // 3. Lateral strafe ratio monotonically derived from firing MoveSpeed (m/s)
  let strafe = isBucketStrong
    ? 0.32
    : clampVal(0.18 + 0.30 * clamp01((moveSpeed - 2.40) / 2.90), 0.18, 0.48);

  // 4. Ink hysteresis floor (Bottle unified at 0.12 to eliminate s.frame reset; high-cost sloshers up to 0.24)
  let minPaintInk = isBottleHold
    ? 0.12
    : clampVal(Math.max(0.10, 2.0 * inkConsume), 0.10, 0.25);

  const _ov = getWeaponTurfOverride(weapon);
  if (_ov) {
    if (Number.isFinite(_ov.pitch)) pitch = _ov.pitch;
    if (Number.isFinite(_ov.sweepAmp)) sweepAmp = _ov.sweepAmp;
    if (Number.isFinite(_ov.sweepRate)) sweepRate = _ov.sweepRate;
    if (Number.isFinite(_ov.strafe)) strafe = _ov.strafe;
    if (Number.isFinite(_ov.minPaintInk)) minPaintInk = _ov.minPaintInk;
  }
  // Wider paint swing with the same swing period: the sweep loop scales both the
  // swing limits and the per-frame step by this factor.
  const sweepWiden = PAINT_SWEEP_WIDEN_BY_ID[weapon.id] || 1;

  const profile = Object.freeze({
    pitch,
    sweepAmp,
    sweepRate,
    sweepWiden,
    strafe,
    rollHold: 0.26,
    stringerChargeCap: 0.22,
    pitchWaveAmp,
    minPaintInk,
    continuousHold: Boolean(_ov?.continuousHold),
    effRange,
    isLongHorizontal,
    isBottleHold,
    isBurstShooter,
    isGaen,
    isMoprin,
    isBucketStrong,
    allowMidSwingSweep,
    isTrackBCatalog: true,
  });

  if (cached) {
    cached.rawFamily = rawFamily;
    cached.actorName = actorName;
    cached.profile = profile;
  } else {
    _trackBProfileCache.set(weapon, { rawFamily, actorName, profile });
  }
  return profile;
}

/**
 * Track B Shooter paint handler (14 weapons), 9-arg Track A contract.
 * - Bottle Geyser (WeaponShooterFlash): continuous hold-auto latch down to inkFrac > 0.12 (C3LB-4)
 * - L3 / H3 Nozzlenose: burst-synchronized rising-edge cadence
 * - All others: physics-derived minPaintInk firing with Track A strafe & sprinkler hooks
 */
export function applyShooterTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx) {
  const it = actor.intent;
  const wr = actor.weaponRunner;
  const profile = ctx?.profile;
  const forceLatch = ctx?.forcePaintLatch === true;
  const validated = forceLatch || brain._turfPaintValidated === true;
  const minInk = Number.isFinite(profile?.minPaintInk) ? profile.minPaintInk : 0.10;

  if (!profile?.isTrackBCatalog) {
    if (validated && ctx?.wantPaintNow) {
      if ((wr?.cooldown || 0) <= 1e-6) {
        it.fire = true;
        it.squid = false;
      } else if (inkFrac > minInk) {
        it.squid = false;
        if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
      }
    }
    return null;
  }

  if (profile.isBottleHold) {
    // Keep continuous fire hold (no 1-frame gap) down to inkFrac > 0.12 so s.frame never resets
    // into expensive 2.40% single-shot mode while painting (C3LB-4).
    const wantBottle = Boolean(
      (forceLatch || brain._turfPaintLatch) &&
      (ctx?.pitchReady !== false) &&
      (brain.paintPause || 0) <= 0 &&
      inkFrac > minInk
    );
    if (wantBottle) {
      brain._bottleHoldLatch = true;
      it.fire = true;
      it.squid = false;
    } else {
      brain._bottleHoldLatch = false;
      it.fire = false;
    }
    return null;
  }

  if (profile.isBurstShooter) {
    // L3 / H3: trigger clean rising edge immediately when ready between 3-round bursts
    const wantBurst = Boolean(validated && ctx?.wantPaintNow && inkFrac > minInk);
    // Only a committed burst or a fresh trigger owns kid form. A completed
    // burst's cooldown is available for swimming, even with a paint lane.
    const inBurst = (wr?.catalogState?.burst || 0) > 0;
    // After swimming, Actor buffers the first press through its emerge delay.
    // Do not pulse a second trigger or dive again before the runner sees it.
    const pending = !!wr?.catalogState?.pending || (wantBurst && actor.fireBuffer > 0);
    const cd = wr?.cooldown || 0;
    const prevFire = !!actor._prevIntent?.fire;
    const trigger = wantBurst && !inBurst && !pending && cd <= 1e-6 && !prevFire;
    it.fire = trigger;
    if (inBurst || pending || trigger) {
      it.squid = false;
      if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
    }
    return null;
  }

  if (validated && ctx?.wantPaintNow && inkFrac > minInk) {
    if (profile?.continuousHold || (wr?.cooldown || 0) <= 1e-6) {
      it.fire = true;
      it.squid = false;
    } else {
      it.squid = false;
      if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
    }
  }
  return null;
}

/**
 * Track B Dualies paint handler (6 weapons), 9-arg Track A contract.
 * - Default (all 6): standing high-mobility strafe painting, 0% dodge-roll in paint mode.
 * - Gaen FF (WeaponManeuverLong): optional strictly-guarded 1-slide turret burst (GA-4)
 *   requiring open area (!hasActiveNavPath || clearance), noProg === 0, !nearWater(3.2),
 *   no enemy/alert, inkFrac >= 0.55, dense unpainted patch, max 2.0s -> instant squid refill.
 */
export function applyDualiesTurfPaint(brain, G, actor, dt, move, wantMove, baseYaw, inkFrac, ctx) {
  const it = actor.intent;
  const wr = actor.weaponRunner;
  const profile = ctx?.profile;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const forceLatch = ctx?.forcePaintLatch === true;
  const validated = forceLatch || brain._turfPaintValidated === true;
  const minInk = Number.isFinite(profile?.minPaintInk) ? profile.minPaintInk : 0.10;

  if ((brain._gaenTurretCd || 0) > 0) {
    brain._gaenTurretCd = Math.max(0, brain._gaenTurretCd - safeDt);
  }

  if (!profile?.isTrackBCatalog) {
    if (validated && ctx?.wantPaintNow) {
      if ((wr?.cooldown || 0) <= 1e-6) {
        it.fire = true;
        it.squid = false;
      } else if (inkFrac > minInk) {
        it.squid = false;
        if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
      }
    }
    return null;
  }

  // A moving bot can leave turret stance well before its 2 s budget.
  // Return it to ordinary paint control instead of overriding travel/fire.
  if (profile.isGaen && brain._gaenTurretT > 0 &&
      !wr?.catalogState?.roll && !catalogDualiesTurret(wr?.catalogState) && inkFrac > .20) {
    brain._gaenTurretT = 0;
  }

  // Gaen FF GA-4 active turret maintenance / exit
  if (profile.isGaen && (brain._gaenTurretT || 0) > 0) {
    brain._gaenTurretT = Math.max(0, brain._gaenTurretT - safeDt);
    const abortTurret =
      brain._gaenTurretT <= 0 ||
      inkFrac <= 0.20 ||
      !!brain.target ||
      (brain._s3Alert || 0) > 0 ||
      ctx?.suppressStrafe === true ||
      actor.grounded === false;
    if (abortTurret) {
      brain._gaenTurretT = 0;
      it.fire = false;
      if (actor.groundTeam === 1 && !brain._coolerPickupPending) {
        it.squid = true;
      }
      return null;
    }
    // The lane may have been covered by allies during the slide.
    if (!validated || !ctx?.wantPaintNow) {
      brain._gaenTurretT = 0;
      it.fire = false;
      return null;
    }
    it.fire = true;
    it.squid = false;
    it.jump = false;
    if (ctx) ctx.strafeHandled = true;
    return null;
  }

  // Gaen FF GA-4 strict entry guard (all 6 conditions must hold)
  if (profile.isGaen && brain._disableGaenTurret !== true) {
    const navNodes = G?.nav?.nodes;
    const hasActiveNavPath = Array.isArray(brain.path) && brain.path.length > 1 && (navNodes?.length || 0) > 4;
    const clearCorridor = !hasActiveNavPath || brain._gaenClearanceOk === true;
    const safeFromWater = typeof brain._nearWater !== 'function' || !brain._nearWater(actor, 3.2);
    const cache = ctx?.cache;
    const denseUnpainted = Boolean(cache?.multiActive && cache.totalN > 0 && cache.effOwn < 0.45);
    const canSlideTurret =
      ctx?.suppressStrafe !== true &&
      !brain.target &&
      (brain._s3Alert || 0) <= 0 &&
      actor.grounded === true &&
      safeFromWater &&
      clearCorridor &&
      (brain.noProg || 0) === 0 &&
      inkFrac >= 0.55 &&
      denseUnpainted &&
      dualiesRollAvailable(actor) &&
      (brain._gaenTurretCd || 0) <= 0 &&
      validated &&
      ctx?.wantPaintNow;

    if (canSlideTurret) {
      it.fire = true;
      it.jump = true;
      it.squid = false;
      brain._gaenTurretT = 2.0;
      brain._gaenTurretCd = 8.0;
      if (ctx) ctx.strafeHandled = true;
      return null;
    }
  }

  // Standing dual-stream paint (0% slide in paint mode). Like the shooter
  // handler, continuousHold weapons keep ZR held between shots instead of
  // pulsing it off whenever the runner's cooldown is non-zero.
  it.jump = false;
  if (validated && ctx?.wantPaintNow && inkFrac > minInk) {
    if (profile?.continuousHold || (wr?.cooldown || 0) <= 1e-6) {
      it.fire = true;
      it.squid = false;
    } else {
      it.squid = false;
      if (ctx && !Object.isFrozen(ctx)) ctx.holdKid = true;
    }
  }
  return null;
}
