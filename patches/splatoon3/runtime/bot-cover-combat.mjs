// Track B Unified Cover, High-Ground & Tactical Combat Orchestrator.
// Coordinates Role 1 (perception/LOS), Role 2 (cover/peek-shoot-hide),
// Role 3 (weapon ballistics/lob/cover-bomb/anti-jitter), and Role 4 (high-ground/retreat/wall-clearance).
// Zero per-tick heap allocations; zero live hidden-target reads; zero edits to inkwave-public/.

import { specialAllowsMain, specialAllowsSub } from './bot-special-movement.mjs';
import {
  isTargetStrictlyHidden,
  updatePerceptionSnapshot,
  resetPerceptionSnapshot,
  buildTrackedGhost,
  checkLiveMuzzleWallClip,
  resolveTowerRider,
  isTowerPoleBlock,
} from './bot-cover-perception.mjs';
import {
  evaluateCoverPeek,
  resetCoverPeekState,
} from './bot-cover-peek.mjs';
import {
  deriveCombatBallistics,
  evaluateLobClearance,
  canStringerFullChargeLob,
  canCatalogLobAtPitch,
  cancelCoverBombHold,
  evaluateCoverBombTactic,
  applyAntiJitterDamping,
  resetAntiJitterState,
  computeRankedDuelMaxDist,
} from './bot-cover-ballistics.mjs';
import {
  evaluateElevationPosture,
  selectTacticalRetreatGoal,
  clampCombatMoveClearance,
  isHighGroundMoveDrop,
} from './bot-cover-terrain.mjs';

const _aimOut = { wantYaw: 0, wantPitch: 0 };
const _retreatGoal = { x: 0, y: 0, z: 0 };
const _peekOpts = {
  isRanked: false,
  isTowerRider: false,
  isObjectiveCarrier: false,
  holdHighGround: false,
  brain: null,
};
const _duelOut = {
  duelMaxDist: 16,
  anchorHoldOnly: false,
  holdDuelLock: false,
};

function trackBFlags() {
  const f = globalThis.__INKWAVE_TRACKB_FLAGS;
  return f && typeof f === 'object' ? f : null;
}

function isEnabled(name, flags = trackBFlags()) {
  if (!flags || flags[name] === undefined) return true;
  return Boolean(flags[name]);
}

export function botCoverResetSteerState(brain) {
  if (!brain) return;
  resetCoverPeekState(brain);
  brain._terrainHoldHighGround = false;
  brain._terrainLipClipT = 0;
  brain._terrainAnchorY = NaN;
  cancelCoverBombHold(brain, brain.a, brain.a?.intent);
  brain._lobAimWaitT = 0;
}

export function botCoverIsTargetHidden(brain) {
  return isTargetStrictlyHidden(brain);
}

export function botCoverUpdatePerception(brain, G, actor, dt) {
  if (!brain || !actor) return null;
  brain._coverTick = ((brain._coverTick | 0) + 1) | 0;
  brain._combatPaintIntent = false;
  brain._coverShotReservation = null;
  brain._pendingCoverShotReservation = null;
  brain._liveClipTick = -1;
  const safeUpdDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if ((brain._terrainHoldReleaseCd || 0) > 0 && safeUpdDt > 0) {
    brain._terrainHoldReleaseCd = Math.max(0, brain._terrainHoldReleaseCd - safeUpdDt);
    brain._terrainHoldReleaseTick = brain._coverTick;
  }
  if (!brain._bombAim && !brain._releaseBomb) {
    brain._coverBombPitch = null;
    brain._coverBombYaw = null;
    brain._coverBombHoldT = 0;
  }
  // Native perception and tail own the difficulty-dependent reaction timer.
  if (brain._coverTargetRef !== brain.target) {
    resetCoverPeekState(brain);
    resetAntiJitterState(brain);
    cancelCoverBombHold(brain, actor, actor?.intent);
    brain._terrainHoldHighGround = false;
    brain._terrainHoldReleaseCd = 0;
    brain._terrainLowBiasSide = 0;
    brain._terrainLowProbeT = -9;
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    brain._coverTargetRef = brain.target;
  }
  if (!isEnabled('perception')) {
    brain._perception = null;
    return null;
  }
  return updatePerceptionSnapshot(brain, G, actor, dt, actor.weapon);
}

export function botCoverTrackedTarget(brain, fallback) {
  if (!brain || !isTargetStrictlyHidden(brain)) return fallback;
  if (!isEnabled('perception')) {
    if (fallback && brain.lastSeenPos && Number.isFinite(brain.lastSeenPos.x) && Number.isFinite(brain.lastSeenPos.y) && Number.isFinite(brain.lastSeenPos.z)) {
      if (typeof fallback.pos?.copy === 'function') fallback.pos.copy(brain.lastSeenPos);
      else if (fallback.pos) { fallback.pos.x = brain.lastSeenPos.x; fallback.pos.y = brain.lastSeenPos.y; fallback.pos.z = brain.lastSeenPos.z; }
      if (typeof fallback.vel?.set === 'function') fallback.vel.set(0, 0, 0);
      else if (fallback.vel) { fallback.vel.x = 0; fallback.vel.y = 0; fallback.vel.z = 0; }
      fallback.form = 'human';
    }
    return fallback;
  }
  return buildTrackedGhost(brain, brain._lastSeenGhost) || fallback;
}

function canSquidCancelCharge(G, actor, brain) {
  return Boolean(actor && !actor.ground?.grate && actor.groundTeam !== 2 && !resolveTowerRider(G, actor, brain, false));
}

function isBombLifecycleActive(brain, actor, it) {
  const wr = actor?.weaponRunner;
  return Boolean(
    it?.sub ||
    brain?._bombAim ||
    brain?._releaseBomb ||
    (!it?.sub && (actor?._prevIntent?.sub || wr?.aimingSub))
  );
}

function finalizeCoverShotReservation(brain, it) {
  const reservation = brain._coverShotReservation;
  if (reservation) {
    if (!it?.fire) {
      reservation.coverShots = Math.max(0, reservation.coverShots - 1);
      brain._pendingCoverShotReservation = null;
    } else {
      brain._pendingCoverShotReservation = reservation;
    }
  } else {
    brain._pendingCoverShotReservation = null;
  }
  brain._coverShotReservation = null;
}

export function botCoverResetState(brain, preserveTailTimers = false, resetPerception = false) {
  if (!brain) return;
  resetCoverPeekState(brain, preserveTailTimers);
  resetAntiJitterState(brain);
  brain._terrainHoldHighGround = false;
  brain._terrainLedgeClamped = false;
  brain._terrainLipClipT = 0;
  brain._terrainAnchorY = NaN;
  brain._coverChargeCancelledTick = -1;
  brain._liveClipTick = -1;
  brain._pendingCoverShotReservation = null;
  brain._coverBombPitch = null;
  brain._coverBombYaw = null;
  brain._coverBombHoldT = 0;
  if (!preserveTailTimers) {
    brain._coverRetreatFailUntil = 0;
    brain._coverBombEvalTick = -999;
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    brain._terrainHoldReleaseCd = 0;
    brain._wallHoldT = 0;
    brain._lipStallCount = 0;
    brain._terrainStrafeFlipCd = 0;
    brain._terrainLowBiasSide = 0;
    brain._terrainLowProbeT = -9;
    brain._coverLastX = NaN;
    brain._coverLastZ = NaN;
    if (resetPerception) {
      brain._coverTargetRef = null;
      resetPerceptionSnapshot(brain);
    }
  }
}

export function botCoverSelectRetreat(brain, G, actor) {
  if (!brain) return false;
  resetCoverPeekState(brain);
  brain._terrainHoldHighGround = false;
  if (brain._rankedCarrier || brain._rankedRetreatBypass) return true;
  if (!isEnabled('terrain') || !G || !actor) return false;
  const nowT = Number.isFinite(brain.t) ? brain.t : 0;
  const failUntil = brain._coverRetreatFailUntil || 0;
  if (nowT < failUntil && nowT >= failUntil - 1.0) return false;
  const snap = brain._perception;
  const found = selectTacticalRetreatGoal(brain, G, actor, snap, _retreatGoal);
  if (!found || typeof brain._pathTo !== 'function') {
    brain._coverRetreatFailUntil = nowT + 0.35;
    return false;
  }
  if (!brain._pathTo(_retreatGoal, 0.5)) {
    brain._coverRetreatFailUntil = nowT + 0.35;
    return false;
  }
  brain._coverRetreatFailUntil = 0;
  brain.repath = 1.0;
  return true;
}

function isSplatlingRechargeable(weapon) {
  const param = weapon?.catalogRecord?.parameters?.WeaponParam;
  if (param && typeof param.EnableRecharge === 'boolean') return param.EnableRecharge;
  const id = String(weapon?.id || '');
  const src = String(weapon?.sourceMainActor || weapon?.sourceActor || '');
  return id === 's3-spinner-downpour' || id === 's3-spinner-serein' ||
    src === 'WeaponSpinnerDownpour' || src === 'WeaponSpinnerSerein';
}

export function botCoverPostCombat(brain, G, actor, dt, move, it, wantYaw, wantPitch, dist, range, isRanked) {
  if (!brain || !G || !actor || !move || !it) return null;
  if (!specialAllowsMain(actor)) {
    if (brain._coverShotReservation) {
      brain._coverShotReservation.coverShots = Math.max(0, brain._coverShotReservation.coverShots - 1);
      brain._coverShotReservation = null;
    }
    if (brain._pendingCoverShotReservation) {
      brain._pendingCoverShotReservation.coverShots = Math.max(0, brain._pendingCoverShotReservation.coverShots - 1);
      brain._pendingCoverShotReservation = null;
    }
    botCoverResetState(brain);
    return null;
  }
  const snap = brain._perception;
  if (!snap || !snap.hasTarget || !snap.pos) {
    finalizeCoverShotReservation(brain, it);
    brain._coverBombPitch = null;
    brain._coverBombYaw = null;
    brain._coverBombHoldT = 0;
    brain._terrainHoldHighGround = false;
    resetCoverPeekState(brain);
    cancelCoverBombHold(brain, actor, it);
    return null;
  }

  const flags = trackBFlags();
  const enPerception = isEnabled('perception', flags);
  const enBallistics = isEnabled('ballistics', flags);
  const enCoverPeek = isEnabled('coverPeek', flags);
  const enTerrain = isEnabled('terrain', flags);

  const profile = enBallistics ? deriveCombatBallistics(actor.weapon) : null;
  const effRange = profile?.effectiveRange || range || 12;
  const isTowerRider = resolveTowerRider(G, actor, brain, false);
  const isObjectiveCarrier = Boolean(brain._rankedCarrier || brain._rankedObjectiveCarry);
  const canopy = actor.weaponRunner?.catalogState?.canopy;
  const isBrellaContinuous0 = Boolean(canopy?.continuous || actor.weapon?.catalogRecord?.sourceActor === 'WeaponShelterCompact' || actor.weapon?.sourceMainActor === 'WeaponShelterCompact' || actor.weapon?.catalogRecord?.parameters?.WeaponParam?.CanopyContinuous);
  const isBrellaCanopy = Boolean(profile?.family === 'brella' && canopy?.open && !canopy.launched && !isBrellaContinuous0);

  let outYaw = wantYaw;
  let outPitch = wantPitch;
  let aimModified = false;

  // 1. Gated 4-segment parabolic lob clearance (Role 3, 15Hz when !muzzleClear on lob weapons)
  // Acts purely as a permission flag so native lob/blaster aim & ink cadence are preserved.
  const stepDtCombat = Number.isFinite(dt) && dt > 0 ? dt : (1 / 60);
  if (profile && enBallistics) {
    const lobRes = evaluateLobClearance(G, actor, snap.pos, profile, snap, Number.isFinite(brain._coverTick) ? (brain._coverTick | 0) : NaN, outPitch);
    snap.canLobOverCover = Boolean(lobRes?.canLob);
    if (lobRes?.canLob && snap.muzzleClear === false && Number.isFinite(lobRes.lobPitch) && brain.mode === 'fight' && !brain._footPaint) {
      if (Math.abs(lobRes.lobPitch - outPitch) > 1e-4) {
        outPitch = lobRes.lobPitch;
        aimModified = true;
      }
      const curPitch = Number.isFinite(brain.aimPitch) ? brain.aimPitch : (Number.isFinite(actor.aimPitch) ? actor.aimPitch : outPitch);
      if (Math.abs(curPitch - lobRes.lobPitch) > 0.06 && (brain._lobAimWaitT ?? 0) < 0.25) {
        brain._lobAimWaitT = (brain._lobAimWaitT || 0) + stepDtCombat;
        if (actor.weaponRunner?.charging) it.fire = true;
        else it.fire = false;
      } else {
        brain._lobAimWaitT = 0;
      }
    } else {
      brain._lobAimWaitT = 0;
    }
  } else {
    snap.canLobOverCover = false;
    brain._lobAimWaitT = 0;
  }

  // 1b. Exact firing-tick muzzle wall-clip gate for direct-fire weapons (shooter/dualies/splatling-streaming)
  const wr = actor.weaponRunner;
  const isDirectNonLob = Boolean(profile && !profile.isLobCapable && profile.ballisticKind !== 'lob' && profile.ballisticKind !== 'airburst');
  const isBrellaContinuous = Boolean(wr?.catalogState?.canopy?.continuous || actor.weapon?.catalogRecord?.sourceActor === 'WeaponShelterCompact' || actor.weapon?.sourceMainActor === 'WeaponShelterCompact' || actor.weapon?.catalogRecord?.parameters?.WeaponParam?.CanopyContinuous);
  const isBrellaShield = Boolean(profile?.family === 'brella' && !isBrellaContinuous && !wr?.catalogState?.canopy?.launched && (wr?.catalogState?.canopy?.open || wr?.catalogState?.canopy?.preparing || wr?.catalogState?.canopyOpen || wr?.catalogState?.pending));
  const isSplatanaCharge = Boolean(profile?.family === 'splatana' && wr?.charging);
  const isMagLoaded = Boolean((wr?.catalogState?.rounds ?? 0) > 0 && !wr?.charging && !wr?.streaming);
  const isMagPressed = Boolean(isMagLoaded && (wr?.catalogState?.pressed || actor._prevIntent?.fire));
  const hasStoredCharge = Boolean(profile?.isChargeWeapon && (wr?.catalogState?.stored || wr?.s3Stored));
  const isSplatlingRecharge = Boolean(profile?.family === 'splatling' && wr?.streaming && it.fire && isSplatlingRechargeable(actor.weapon));
  const isChargingHold = Boolean((profile?.isChargeWeapon && wr?.charging) || hasStoredCharge || isSplatlingRecharge || isSplatanaCharge || isBrellaShield || isMagPressed);
  let liveClipChecked = false;
  if (enPerception && isDirectNonLob && !isChargingHold && !isBrellaCanopy && it.fire) {
    if (!snap.visible) {
      snap.muzzleClear = false;
      it.fire = false;
    } else {
      liveClipChecked = true;
      const liveClipped = checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, dist, snap, false);
      if (Number.isFinite(brain._coverTick) && Number.isFinite(brain.aimYaw) && Number.isFinite(brain.aimPitch) && Number.isFinite(dist)) {
        brain._liveClipTick = brain._coverTick | 0;
        brain._liveClipYaw = brain.aimYaw;
        brain._liveClipPitch = brain.aimPitch;
        brain._liveClipDist = dist;
        brain._liveClipResult = liveClipped;
      }
      if (liveClipped) {
        it.fire = false;
      }
    }
  }

  // 2. Unified 4-state Cover & Peek-Shoot-Hide controller (Role 2 + Role 3 charge-peek)
  if (enCoverPeek) {
    _peekOpts.isRanked = Boolean(isRanked);
    _peekOpts.isTowerRider = isTowerRider;
    _peekOpts.isObjectiveCarrier = isObjectiveCarrier;
    _peekOpts.holdHighGround = Boolean(brain._terrainHoldHighGround);
    _peekOpts.brain = brain;
    _peekOpts.brellaCanopyOpen = isBrellaCanopy;
    evaluateCoverPeek(brain, G, actor, dt, move, it, snap, profile, _peekOpts);
    _peekOpts.brain = null;
  }

  // 3. Event-driven 2-pitch x 4-seg cover bomb (Role 3, lostTimer 0.15..1.25s); aim-hold/release state machine lives in ballistics
  if (enBallistics && (brain._coverBomb || (!it.fire && !actor.weaponRunner?.charging && !brain._bombAim && !brain._releaseBomb))) {
    const bombPitch = evaluateCoverBombTactic(brain, G, actor, snap, it, dt);
    if (Number.isFinite(bombPitch)) {
      outPitch = bombPitch;
      if (brain._coverBomb && Number.isFinite(brain._coverBomb.yaw)) {
        outYaw = brain._coverBomb.yaw;
      } else if (Number.isFinite(brain._coverBombYaw)) {
        outYaw = brain._coverBombYaw;
      }
      aimModified = true;
    }
  }
  const bombActive = isBombLifecycleActive(brain, actor, it);
  if (bombActive) {
    it.squid = false;
  }

  // 4. Elevation posture & high-ground anchorY ledge-drop clamp (Role 4)
  if (enTerrain) {
    evaluateElevationPosture(brain, G, actor, snap, move, dist, effRange, dt, isTowerRider, Boolean(isRanked), brain._rankedAction || null);
  } else {
    brain._terrainHoldHighGround = false;
  }

  // Reject a blocked lob only when the ballistic check cannot find a legal arc.
  const isPreChargeHide = Boolean(
    ((profile?.isChargeWeapon || profile?.family === 'splatana' || profile?.family === 'stringer') && brain._coverState?.state === 'HIDE') ||
    ((profile?.isChargeWeapon || profile?.family === 'splatana') && !((wr?.catalogState?.rounds ?? 0) > 0) && brain._coverState?.preChargePeek)
  );
  const isCloseMeleeBrawl = Boolean((profile?.family === 'roller' || profile?.family === 'brush') && snap.visible === true && dist <= 6.5);
  // Allow close-range roller/brush flicks only when target is actually visible (never blind wall-slams),
  // and preserve Stringer HIDE pre-charge behind cover (matching isPreChargeHide below).
  let stringerHoldSynced = false;
  if (enBallistics && profile?.isLobCapable && profile?.family === 'stringer' && !isCloseMeleeBrawl && !isPreChargeHide && snap.muzzleClear === false && !snap.canLobOverCover && brain.mode === 'fight' && !brain._footPaint) {
    stringerHoldSynced = true;
    brain._lobChargeHoldT = Math.max(brain._lobChargeHoldT || 0, brain._chargeHoldWallT || 0);
    const wr = actor.weaponRunner;
    const stepDt = Number.isFinite(dt) && dt > 0 ? dt : (1 / 60);
    const fullChargeHoldCap = profile?.lobPhysics?.isStringer
      ? Math.max(0.45, ((profile.lobPhysics.chargeFullF || 60) / 60) + 0.15)
      : 0.45;
    const stringerRamping = Boolean(
      wr?.charging &&
      profile?.lobPhysics?.isStringer &&
      (wr.charge ?? 0) < 1 &&
      (brain._lobChargeHoldT ?? 0) >= 0.45 &&
      (brain._lobChargeHoldT ?? 0) < fullChargeHoldCap &&
      canStringerFullChargeLob(G, actor, snap.pos, profile, outPitch)
    );
    if (wr?.charging && ((brain._lobChargeHoldT ?? 0) < 0.45 || stringerRamping)) {
      it.fire = true;
      brain._lobChargeHoldT = (brain._lobChargeHoldT || 0) + stepDt;
    } else if (wr?.charging) {
      const canSquidCancel = !(actor.grounded && actor.groundTeam === 2 && !actor.climbing)
        && !actor.ground?.grate && !isTowerRider;
      if (canSquidCancel) {
        it.fire = false;
        it.squid = true;
        if (!bombActive) brain._coverChargeCancelledTick = Number.isFinite(brain._coverTick) ? (brain._coverTick | 0) : -2;
      } else if (actor.ground?.grate && actor.groundTeam === 2) {
        it.fire = false;
      } else if ((brain._lobChargeHoldT ?? 0) < 0.75) {
        it.fire = true;
        brain._lobChargeHoldT = (brain._lobChargeHoldT || 0) + stepDt;
        if (actor.grounded && actor.groundTeam === 2 && brain._lobChargeHoldT >= 0.55) {
          outPitch = Math.min(outPitch, -0.45);
          aimModified = true;
        }
      } else if (actor.grounded && actor.groundTeam === 2) {
        outPitch = Math.min(outPitch, -0.45);
        aimModified = true;
        const curPitch = Number.isFinite(brain.aimPitch) ? brain.aimPitch : (Number.isFinite(actor.aimPitch) ? actor.aimPitch : outPitch);
        if (curPitch > -0.35 && (brain._lobChargeHoldT ?? 0) < 1.05) {
          it.fire = true;
          brain._lobChargeHoldT = (brain._lobChargeHoldT || 0) + stepDt;
        } else {
          it.fire = false;
        }
      } else {
        it.fire = false;
      }
    } else {
      it.fire = false;
    }
  } else if (
    enBallistics &&
    profile?.lobPhysics?.isStringer &&
    !isPreChargeHide &&
    snap.muzzleClear === false &&
    snap.canLobOverCover &&
    brain.mode === 'fight' &&
    !brain._footPaint &&
    actor.weaponRunner?.charging &&
    it.fire
  ) {
    const lp = profile.lobPhysics;
    const wr = actor.weaponRunner;
    const curFrames = Number.isFinite(wr.charge) ? Math.max(0, Math.min(1, wr.charge)) * lp.chargeFullF : 0;
    if (lp.spawnSpeedMid !== null && lp.chargeMidF < lp.chargeFullF && curFrames >= lp.chargeMidF - 1e-6 && curFrames < lp.chargeFullF - 1e-4) {
      const curPitch = Number.isFinite(brain.aimPitch) ? brain.aimPitch : (Number.isFinite(actor.aimPitch) ? actor.aimPitch : outPitch);
      const curYaw = Number.isFinite(brain.aimYaw) ? brain.aimYaw : (Number.isFinite(actor.aimYaw) ? actor.aimYaw : outYaw);
      let dYaw = outYaw - curYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      if (
        Math.abs(curPitch - outPitch) <= 0.06 &&
        Math.abs(dYaw) <= 0.14 &&
        !canStringerFullChargeLob(G, actor, snap.pos, profile, outPitch) &&
        canCatalogLobAtPitch(G, actor, snap.pos, profile, curPitch)
      ) {
        it.fire = false;
        it.squid = false;
        brain._lobChargeHoldT = 0;
        brain._lobAimWaitT = 0;
      }
    }
  } else if (!actor.weaponRunner?.charging || isPreChargeHide) {
    brain._lobChargeHoldT = 0;
  }
  if (stringerHoldSynced) brain._chargeHoldWallT = brain._lobChargeHoldT || 0;

  // Retain the existing pressed state for release-triggered charges rather than
  // accidentally discharging them into the obstruction.
  const isRollingPaint = Boolean((profile?.family === 'roller' || profile?.family === 'brush') && wr?.rolling);
  const blockedByTowerPole = isTowerRider && snap.visible && isTowerPoleBlock(G, snap.occluderBlock);
  if (!bombActive && isEnabled('ballistics') && profile?.isLobCapable && profile?.family !== 'stringer' && !isRollingPaint && !isCloseMeleeBrawl && snap.muzzleClear === false && !snap.canLobOverCover && !blockedByTowerPole && brain.mode === 'fight') {
    if (wr?.charging && (brain._chargeHoldWallT || 0) < 0.45) {
      it.fire = true;
      it.squid = false;
      brain._chargeHoldWallT = (brain._chargeHoldWallT || 0) + (Number.isFinite(dt) && dt > 0 ? dt : (1 / 60));
    } else {
      if (wr?.charging) {
        if (canSquidCancelCharge(G, actor, brain)) it.squid = true;
        brain._coverChargeCancelledTick = Number.isFinite(brain._coverTick) ? (brain._coverTick | 0) : -2;
      }
      it.fire = false;
      brain._chargeHoldWallT = 0;
    }
  } else if (
    (brain._chargeHoldWallT || 0) > 0 &&
    profile?.isLobCapable &&
    (
      bombActive ||
      !wr?.charging ||
      snap.canLobOverCover ||
      brain.mode !== 'fight' ||
      (snap.muzzleClear !== false && snap.visible && !checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, dist, snap, false))
    )
  ) {
    brain._chargeHoldWallT = 0;
  }

  // 6. Post-cover final direct-fire wall-clip guard (exact live check when visible; preserve pre-charge behind cover)
  if (isEnabled('perception') && isDirectNonLob && !isChargingHold && !isPreChargeHide && !isBrellaCanopy && it.fire && (!snap.visible || (!liveClipChecked && checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, dist, snap, false)))) {
    it.fire = false;
  }

  finalizeCoverShotReservation(brain, it);
  if (!aimModified) return null;
  _aimOut.wantYaw = outYaw;
  _aimOut.wantPitch = outPitch;
  return _aimOut;
}

export function botCoverDetectCombatPaintIntent(brain, G, actor, it, preFire, prePitch, wantPitch, dist, range, inkFrac) {
  if (!preFire && Boolean(it?.fire)) return true;
  const wr = actor?.weaponRunner;
  if (!Boolean(wr?.charging) || Boolean(it?.fire)) return false;
  if (wantPitch < prePitch - 1e-4) return true;
  if (it?.sub || brain?._bombAim || wr?.aimingSub) return false;
  const tLeft = typeof G?.match?.time === 'number' ? G.match.time : (typeof G?.timeLeft === 'number' ? G.timeLeft : 120);
  if (tLeft > 6.5) return false;
  const activeLosDuel = Boolean(brain?.target && Number.isFinite(brain.seeTimer) && brain.seeTimer > 1 + 1e-9 && dist <= Math.max(range * 1.25, 14));
  if (activeLosDuel || !(inkFrac > 0.14)) return false;
  const w = actor?.weapon;
  const rawFamily = w?.catalogRecord?.family || w?.family || w?.behaviorKind || (w?.kind === 'catalog' ? w?.modelKind : w?.kind) || '';
  const srcActor = w?.sourceMainActor || '';
  if (rawFamily === 'charger' || srcActor === 'WeaponChargerLong') {
    return (wr.charge || 0) >= 0.45 && wantPitch <= -0.06 + 1e-4;
  }
  if (rawFamily === 'splatana') {
    return (wr.charge || 0) >= 0.06 && Math.abs(wantPitch - (-0.14)) < 1e-4;
  }
  return false;
}

export function botCoverPreTailClearance(brain, G, actor, dt, move, it, explicitTowerRider = false) {
  if (!brain || !G || !actor || !move || !it) return;
  if (!specialAllowsMain(actor)) {
    if (brain._pendingCoverShotReservation) {
      brain._pendingCoverShotReservation.coverShots = Math.max(0, brain._pendingCoverShotReservation.coverShots - 1);
      brain._pendingCoverShotReservation = null;
    }
    botCoverResetState(brain);
    return;
  }
  if (brain._footPaint && (brain._bombAim || brain._releaseBomb)) {
    brain._bombAim = false;
    brain._releaseBomb = false;
    brain._coverBombPitch = null;
    brain._coverBombYaw = null;
    brain._coverBombHoldT = 0;
    it.sub = false;
  } else if (isBombLifecycleActive(brain, actor, it)) {
    it.squid = false;
  }
  if (brain._pendingCoverShotReservation && (!it.fire || brain._footPaint)) {
    brain._pendingCoverShotReservation.coverShots = Math.max(0, brain._pendingCoverShotReservation.coverShots - 1);
    brain._pendingCoverShotReservation = null;
  }
  if (brain.mode === 'retreat' || brain.mode === 'refill' || brain.mode === 'paint') {
    resetCoverPeekState(brain);
    resetAntiJitterState(brain);
    brain._terrainHoldHighGround = false;
    brain._coverBombPitch = null;
    brain._coverBombYaw = null;
    brain._coverBombHoldT = 0;
  } else if (brain.mode !== 'fight') {
    resetAntiJitterState(brain);
    brain._coverBombPitch = null;
    brain._coverBombYaw = null;
    brain._coverBombHoldT = 0;
  }
  if (brain._coverBomb && brain._coverBomb.phase !== 'release' && !it.sub) {
    cancelCoverBombHold(brain, actor, it);
  }
  const isTowerRider = resolveTowerRider(G, actor, brain, explicitTowerRider);
  if (isEnabled('terrain')) {
    const hasTick = Number.isFinite(brain._coverTick);
    const tick = hasTick ? (brain._coverTick | 0) : -1;
    const sameTick = hasTick && brain._coverClearanceTick === tick;
    let stepDist = brain._coverStepDist;
    if (!sameTick) {
      const lx = brain._coverLastX;
      const lz = brain._coverLastZ;
      stepDist = Number.isFinite(lx) && Number.isFinite(lz)
        ? Math.hypot(actor.pos.x - lx, actor.pos.z - lz)
        : 1.0;
      brain._coverLastX = actor.pos.x;
      brain._coverLastZ = actor.pos.z;
      brain._coverStepDist = stepDist;
      if (hasTick) brain._coverClearanceTick = tick;
    }
    const hadJumpBefore = Boolean(it.jump);
    var wallAdjusted = clampCombatMoveClearance(brain, G, actor, move, it, stepDist, sameTick ? 0 : dt, isTowerRider);
    if (!hadJumpBefore && it.jump && hasTick) brain._coverClearanceJumpedTick = tick;
  }
  // Final anti-jitter strafe damper right before _tail(); preserves wall/corner escapes, dodge rolls, and path following
  const isPathFollowing = Boolean(brain.path && brain.pi < brain.path.length && brain._combatDirectTarget !== brain.target);
  if (isEnabled('ballistics') && !isTowerRider && !isPathFollowing && brain.mode === 'fight' && brain._perception?.hasTarget && !it.jump && !actor.weaponRunner?.rolling) {
    const preMx = move.x;
    const preMz = move.z;
    const damped = applyAntiJitterDamping(brain, dt, move, brain._perception, actor, Boolean(wallAdjusted || brain._terrainLedgeClamped || brain._terrainHoldHighGround));
    if (damped && brain._terrainHoldHighGround && Number.isFinite(brain._terrainAnchorY) &&
        isHighGroundMoveDrop(G, actor, brain._terrainAnchorY, move.x, move.z) &&
        !isHighGroundMoveDrop(G, actor, brain._terrainAnchorY, preMx, preMz)) {
      move.x = preMx;
      move.z = preMz;
      applyAntiJitterDamping(brain, dt, move, brain._perception, actor, true);
    }
  }
}

export function botCoverRankedDuelParams(brain, baseDist, action, actor, dist) {
  _duelOut.duelMaxDist = baseDist;
  _duelOut.anchorHoldOnly = false;
  _duelOut.holdDuelLock = false;
  if (!brain || !actor) return _duelOut;
  if (!specialAllowsMain(actor)) {
    brain._rankedAnchorHoldOnly = false;
    return _duelOut;
  }
  const snap = brain._perception;
  if (isEnabled('ballistics') && snap) {
    const profile = deriveCombatBallistics(actor.weapon);
    const res = computeRankedDuelMaxDist(baseDist, profile, snap, action, dist);
    if (res) {
      _duelOut.duelMaxDist = res.maxDist ?? baseDist;
      _duelOut.anchorHoldOnly = Boolean(res.anchorHoldOnly);
    }
  }
  if (isEnabled('coverPeek') && brain._coverState?.holdDuelLock) {
    if (action !== 'carry' && action !== 'ride' && action !== 'throw' && action !== 'barrier' && action !== 'paint' && action !== 'collect') {
      _duelOut.holdDuelLock = true;
    }
  }
  brain._rankedAnchorHoldOnly = _duelOut.anchorHoldOnly;
  return _duelOut;
}

export function botCoverTailFireGuard(brain, G, actor, it, aimDist, dt = 1 / 60) {
  if (brain?._pendingCoverShotReservation) {
    if (!it?.fire || it?.special || !specialAllowsMain(actor)) {
      brain._pendingCoverShotReservation.coverShots = Math.max(0, brain._pendingCoverShotReservation.coverShots - 1);
    }
    brain._pendingCoverShotReservation = null;
  }
  if (!isEnabled('perception') || !brain || !G || !actor || !it) return;
  if (!specialAllowsMain(actor)) {
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    return;
  }
  const wr = actor.weaponRunner;
  const isMagLoadedTail = Boolean((wr?.catalogState?.rounds ?? 0) > 0 && !wr?.charging && !wr?.streaming);
  const isMagPressedTail = Boolean(isMagLoadedTail && (wr?.catalogState?.pressed || actor._prevIntent?.fire));
  const bombActive = isBombLifecycleActive(brain, actor, it);
  if (brain.mode === 'ranked' && brain._rankedAction === 'throw') {
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    return;
  }
  const _cancelledThisTick = brain._coverChargeCancelledTick === -2 || (Number.isFinite(brain._coverTick) && brain._coverChargeCancelledTick === (brain._coverTick | 0));
  if (brain._coverChargeCancelledTick === -2) brain._coverChargeCancelledTick = -1;
  if (_cancelledThisTick) {
    it.fire = false;
    if (!bombActive && canSquidCancelCharge(G, actor, brain)) it.squid = true;
    brain._chargeHoldWallT = 0;
    return;
  }
  if (!it.fire && !wr?.charging && !wr?.streaming && !isMagPressedTail) {
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    return;
  }
  const snap = brain._perception;
  if (!snap || !snap.hasTarget || !snap.pos) {
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    return;
  }
  const profile = isEnabled('ballistics') ? deriveCombatBallistics(actor.weapon) : null;
  if (!profile) return;
  const isDirectNonLob = !profile.isLobCapable && profile.ballisticKind !== 'lob' && profile.ballisticKind !== 'airburst';
  const isStringerCharge = Boolean(profile.family === 'stringer' && wr?.charging);
  if (!isDirectNonLob && !isStringerCharge) {
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    return;
  }

  // Never interfere with foot-paint, Rainmaker carrier charge, refill puddle painting, pure turf paint, or open Brella canopy
  if (brain._footPaint || brain._rankedCarrier || brain.mode === 'refill' || brain.mode === 'paint') {
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    return;
  }
  // Preserve emergency downward enemy-ink foot clearing (strict steep downward pitch only)
  if (actor.groundTeam === 2 && (brain.aimPitch || 0) <= -0.55) return;

  if (!Number.isFinite(actor.pos?.x) || !Number.isFinite(actor.pos?.y) || !Number.isFinite(actor.pos?.z) ||
      !Number.isFinite(snap.pos.x) || !Number.isFinite(snap.pos.z)) {
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    return;
  }
  const dx = snap.pos.x - actor.pos.x;
  const dz = snap.pos.z - actor.pos.z;
  const dist = Math.hypot(dx, dz);
  if (!Number.isFinite(dist) || dist < 1.0) {
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    return;
  }
  // Out-of-range downward pathing paint should not be blocked by a distant enemy in the cone
  if (dist > profile.effectiveRange * 1.12 && (brain.aimPitch || 0) <= -0.10) return;

  // Only guard shots roughly aimed toward the target (within ~40 deg horizontal cone)
  const coneYaw = Number.isFinite(brain.aimYaw) ? brain.aimYaw
    : (Number.isFinite(actor.aimYaw) ? actor.aimYaw
      : (Number.isFinite(actor.yaw) ? actor.yaw : 0));
  const conePitch = Number.isFinite(brain.aimPitch) ? brain.aimPitch
    : (Number.isFinite(actor.aimPitch) ? actor.aimPitch : 0);
  const cp = Math.cos(conePitch);
  const fx = Math.sin(coneYaw) * cp;
  const fz = Math.cos(coneYaw) * cp;
  const fl = Math.hypot(fx, fz);
  if (fl > 1e-4 && ((fx * dx + fz * dz) / (fl * dist)) < 0.766) {
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    return;
  }

  // Protect active Brella canopy shield deployment
  const isBrellaContinuousTail = Boolean(wr?.catalogState?.canopy?.continuous || actor.weapon?.catalogRecord?.sourceActor === 'WeaponShelterCompact' || actor.weapon?.sourceMainActor === 'WeaponShelterCompact' || actor.weapon?.catalogRecord?.parameters?.WeaponParam?.CanopyContinuous);
  if (profile.family === 'brella' && !isBrellaContinuousTail && (wr?.catalogState?.canopy?.open || wr?.catalogState?.canopy?.preparing || wr?.catalogState?.canopyOpen || wr?.catalogState?.pending)) return;

  // Combat paint intent (path-making / enemy-ink foot-paint / buzzer-beater from botApplyTurfCombatPaint):
  // allow floor painting even when target is occluded, blocking only close vertical wall slams (<1.35m).
  if (brain._combatPaintIntent && brain.mode === 'fight') {
    brain._chargeHoldWallT = 0;
    brain._splatlingWallClipT = 0;
    if (it.fire && checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, 1.35, null, false, true)) {
      it.fire = false;
    }
    return;
  }

  // In Ranked objective mode, allow clear objective fire (barrier/zone/clam) even if an enemy
  // is occluded behind it, but still block live muzzle rays that slam into a solid wall.
  // For floor-painting objective modes ('paint' / 'collect'), only block close vertical wall slams (<1.35m).
  const isRankedMode = brain.mode === 'ranked';
  if (profile.isLobCapable && brain.mode === 'fight' && !brain._footPaint && snap.canLobOverCover) {
    brain._chargeHoldWallT = 0;
    return;
  }
  const isRankedObjFire = isRankedMode && Boolean(brain._rankedAction);
  const isRankedFloorPaint = isRankedMode && (
    brain._rankedAction === 'paint' ||
    brain._rankedAction === 'collect' ||
    brain._rankedAction === 'carry' ||
    Boolean(brain._rankedFloorPaint) ||
    (brain.aimPitch ?? 0) <= -0.35
  );
  const guardDist = isRankedFloorPaint
    ? 1.35
    : (isRankedMode && Number.isFinite(aimDist) && aimDist > 0.5 ? aimDist : dist);
  const wallClipSnap = isRankedMode ? null : snap;

  const isCharge = Boolean(profile.isChargeWeapon || (profile.family === 'splatana' && wr?.charging) || isStringerCharge);
  const zipWallCling = actor.specialActive?.id === 'zipcaster' && Boolean(
    (actor._s3AllSpecialState?.id === 'zipcaster' ? actor._s3AllSpecialState : actor.specialActive)?.wallCling
  );
  const specialCancelInput = Boolean(
    actor.specialActive && !it.fire && (it.squid || it.sub || (zipWallCling && it.jump))
  );
  const intentionalSquidCancel = Boolean(
    it.squid && (
      brain.mode === 'retreat' ||
      isRankedMode ||
      (!it.fire && canSquidCancelCharge(G, actor, brain))
    )
  );
  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : (1 / 60);

  // For loaded magazine-charger rounds (R-PEN/5H): firing triggers on release edge (!input.fire && pressed).
  // Hold it.fire = true when wall-clipped until clear or 0.45s timeout -> squid cancel.
  if (isMagLoadedTail) {
    brain._splatlingWallClipT = 0;
    if (isMagPressedTail) {
      if (intentionalSquidCancel || specialCancelInput || bombActive) {
        brain._chargeHoldWallT = 0;
        return;
      }
      if ((!isRankedMode && !snap.visible) || checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, guardDist, wallClipSnap, false, isRankedObjFire)) {
        if (brain.mode !== 'retreat' && !(isRankedMode && brain._rankedAction === 'ride') && (brain._chargeHoldWallT ?? 0) < 0.45) {
          it.fire = true;
          it.squid = false;
          brain._chargeHoldWallT = (brain._chargeHoldWallT || 0) + stepDt;
        } else {
          if (canSquidCancelCharge(G, actor, brain)) it.squid = true;
          it.fire = false;
          brain._chargeHoldWallT = 0;
        }
      } else {
        brain._chargeHoldWallT = 0;
      }
      return;
    }
    brain._chargeHoldWallT = 0;
    if (!it.fire) return;
    if ((!isRankedMode && !snap.visible) || checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, guardDist, wallClipSnap, false, isRankedObjFire)) {
      it.fire = false;
    }
    return;
  }

  // For charge-release weapons (charger/splatling/splatana/stringer): if releasing a charge while aimed into a wall,
  // hold charge briefly while peeking out. For Splatling streaming into a wall, apply 0.25s hysteresis
  // before cancelling the full stream so transient 1-tick cover clips never waste a full charge.
  if (isCharge) {
    if (wr?.streaming) {
      if (bombActive || (it.fire && isSplatlingRechargeable(actor.weapon))) {
        brain._splatlingWallClipT = 0;
        return;
      }
      const clipped = (!isRankedMode && !snap.visible) || checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, guardDist, wallClipSnap, false, isRankedObjFire);
      if (clipped) {
        brain._splatlingWallClipT = (brain._splatlingWallClipT || 0) + stepDt;
        if (brain._splatlingWallClipT >= 0.25 || (!isRankedMode && !snap.visible && brain._splatlingWallClipT >= 0.12)) {
          if (canSquidCancelCharge(G, actor, brain)) {
            it.squid = true;
          }
          it.fire = false;
        }
      } else {
        brain._splatlingWallClipT = 0;
      }
      return;
    }
    brain._splatlingWallClipT = 0;
    const lobStep5OwnsHold = Boolean(profile.isLobCapable && brain.mode === 'fight' && !brain._footPaint && snap.muzzleClear === false && !snap.canLobOverCover);
    if (intentionalSquidCancel || specialCancelInput || bombActive) {
      brain._chargeHoldWallT = 0;
      return;
    }
    if (!it.fire && wr?.charging && (wr.charge ?? 0) > 0) {
      if ((!isRankedMode && !snap.visible) || checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, guardDist, wallClipSnap, false, isRankedObjFire)) {
        if (brain.mode !== 'retreat' && !(isRankedMode && brain._rankedAction === 'ride') && (brain._chargeHoldWallT ?? 0) < 0.45) {
          it.fire = true; // hold charge instead of firing into wall
          it.squid = false;
          brain._chargeHoldWallT = (brain._chargeHoldWallT || 0) + stepDt;
        } else {
          if (canSquidCancelCharge(G, actor, brain)) it.squid = true; // cancel held charge into squid form on safe ground (legal input only)
          it.fire = false;
          brain._chargeHoldWallT = 0;
        }
      } else {
        brain._chargeHoldWallT = 0;
      }
    } else if (!wr?.charging || (!lobStep5OwnsHold && (brain._chargeHoldWallT || 0) > 0 && (isRankedMode || snap.visible) && !checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, guardDist, wallClipSnap, false, isRankedObjFire))) {
      brain._chargeHoldWallT = 0;
    }
    return;
  }

  // Non-charge direct-fire (shooter / dualies): exact 1-ray check along final (aimYaw, aimPitch)
  if (!it.fire) return;
  if (profile.family === 'splatana' && wr?.charging) return;
  if (!isRankedMode && !snap.visible) {
    it.fire = false;
    return;
  }
  const yawDelta = Number.isFinite(brain.aimYaw) && Number.isFinite(brain._liveClipYaw)
    ? Math.abs(Math.atan2(Math.sin(brain.aimYaw - brain._liveClipYaw), Math.cos(brain.aimYaw - brain._liveClipYaw)))
    : Infinity;
  const canReuseLiveClip =
    !isRankedObjFire &&
    Number.isFinite(brain._coverTick) &&
    brain._liveClipTick === (brain._coverTick | 0) &&
    yawDelta < 0.01 &&
    Number.isFinite(brain.aimPitch) && Number.isFinite(brain._liveClipPitch) &&
    Math.abs(brain.aimPitch - brain._liveClipPitch) < 0.01 &&
    Number.isFinite(guardDist) && Number.isFinite(brain._liveClipDist) &&
    Math.abs(guardDist - brain._liveClipDist) < 0.05;
  const tailClipped = canReuseLiveClip
    ? Boolean(brain._liveClipResult)
    : checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, guardDist, wallClipSnap, false, isRankedObjFire);
  if (tailClipped) {
    it.fire = false;
  }
}
