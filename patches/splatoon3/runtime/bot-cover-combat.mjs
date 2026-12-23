// Track B Unified Cover, High-Ground & Tactical Combat Orchestrator.
// Coordinates Role 1 (perception/LOS), Role 2 (cover/peek-shoot-hide),
// Role 3 (weapon ballistics/lob/cover-bomb/anti-jitter), and Role 4 (high-ground/retreat/wall-clearance).
// Zero per-tick heap allocations; zero live hidden-target reads; zero edits to inkwave-public/.

import { botRefillPuddleMinInkFrac } from './bot-turf-paint.mjs';
import { specialAllowsMain } from './bot-special-movement.mjs';
import { LOCK_NO_ANTIJITTER, takeCombatLock } from './bot-combat-locks.mjs';
import {
  isTargetStrictlyHidden,
  updatePerceptionSnapshot,
  buildTrackedGhost,
  checkLiveMuzzleWallClip,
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
  botCoverReapplySubCancel,
  keepForcedCoverBombRelease,
  evaluateCoverBombTactic,
  applyAntiJitterDamping,
  computeRankedDuelMaxDist,
} from './bot-cover-ballistics.mjs';
import {
  evaluateElevationPosture,
  isSafeRetreatCover,
  selectTacticalRetreatCandidates,
  clampCombatMoveClearance,
  steerCombatAvoidHazards,
} from './bot-cover-terrain.mjs';

const _aimOut = { wantYaw: 0, wantPitch: 0 };
const _retreatCandidates = [
  { x: 0, y: 0, z: 0, score: -Infinity },
  { x: 0, y: 0, z: 0, score: -Infinity },
  { x: 0, y: 0, z: 0, score: -Infinity },
  { x: 0, y: 0, z: 0, score: -Infinity },
];
const _peekOpts = {
  isRanked: false,
  turfPeekOnly: false,
  isTowerRider: false,
  isObjectiveCarrier: false,
  holdHighGround: false,
  brellaCanopyOpen: false,
};
const _duelOut = {
  duelMaxDist: 16,
  anchorHoldOnly: false,
  holdDuelLock: false,
};
const _duelSnap = { visible: false, muzzleClear: true, dist: 0 };

function trackBFlags() {
  const f = globalThis.__INKWAVE_TRACKB_FLAGS;
  return f && typeof f === 'object' ? f : null;
}

function isEnabled(name, flags = trackBFlags()) {
  if (!flags || flags[name] === undefined) return true;
  return Boolean(flags[name]);
}

export function botCoverResetSteerState(brain, preserveCooldowns = true) {
  if (!brain) return;
  if (preserveCooldowns) {
    const st = brain._coverState;
    if (
      (!st || (
        st.state === 'OPEN' && !st.hasHide && !st.hasPeek && !st.holdDuelLock &&
        st.lockT === 0 && st.occluderBlock === -1 && st.stateT === 0 &&
        !st.prevCharging && st.damagedEdgeSide === 0 && st.damagedEdgeT === 0 &&
        !st.flankTried && !st.suppressFire && !st.forceSquid && !st.justTransitioned
      )) &&
      !brain._terrainHoldHighGround &&
      !brain._terrainLipClipT &&
      !brain._ledgeSafeValid &&
      !brain._coverBomb &&
      !brain._lobAimWaitT &&
      !brain._combatHazardActive &&
      !(brain._combatHazardCd > 0) &&
      Number.isNaN(brain._terrainAnchorY)
    ) {
      return;
    }
  }
  resetCoverPeekState(brain, preserveCooldowns);
  brain._terrainHoldHighGround = false;
  brain._terrainLipClipT = 0;
  brain._terrainAnchorY = NaN;
  brain._ledgeSafeValid = false;
  cancelCoverBombHold(brain, brain.a, brain.a?.intent);
  brain._lobAimWaitT = 0;
  brain._combatHazardCd = 0;
  brain._combatHazardActive = false;
  brain._combatHazardDx = 0;
  brain._combatHazardDz = 0;
  brain._combatHazardInX = 0;
  brain._combatHazardInZ = 0;
}

/**
 * A cover bomb whose throw is already committed (release sent, sub-ready
 * pending) keeps the aim it was validated with until the bomb leaves the hand,
 * even when ranked objective steering takes over (review 4899729621 /
 * 4901422697). Returns true when it pinned the aim this tick.
 */
export { botCoverReapplySubCancel };

export function botCoverHoldCommittedBombAim(brain, actor) {
  const cb = brain?._coverBomb;
  if (!cb || cb.phase !== 'release' || !actor) return false;
  // A forced grate release keeps its aim from the update that sends it, before
  // the weapon has booked it.
  if (!actor.weaponRunner?.s3SubReady?.pending) return keepForcedCoverBombRelease(brain, actor, actor.intent);
  cb.forcedRelease = false;
  if (!Number.isFinite(cb.yaw) || !Number.isFinite(cb.pitch)) return false;
  brain.aimYaw = cb.yaw; brain.aimPitch = cb.pitch;
  actor.aimYaw = cb.yaw; actor.aimPitch = cb.pitch;
  const it = actor.intent;
  if (it) { it.sub = false; it.fire = false; it.squid = false; }
  return true;
}

export function botCoverReset(brain) {
  if (!brain) return;
  botCoverResetSteerState(brain, false);
  brain._perception = null;
  brain._coverTick = 0;
  brain._coverPerceiveSeq = 0;
  brain._coverLastSyncedPerceiveSeq = -1;
  brain._coverPerceivedThisTick = false;
  brain._coverBombFailCd = 0;
  brain._coverBombFailTarget = null;
  brain._terrainHoldReleaseCd = 0;
  brain._terrainStrafeFlipCd = 0;
  brain._terrainFlipDecayTick = -1;
  brain._terrainLowProbeT = -9;
  brain._retreatHoldingCover = false;
  brain._terrainLowBiasSide = 0;
  brain._wallHoldT = 0;
  brain._wallMissCd = 0;
  brain._chargeHoldWallT = 0;
  brain._streamWallClipT = 0;
  brain._lobChargeHoldT = 0;
  brain._coverTargetRef = null;
  brain._coverClearanceTick = -1;
  brain._combatHazardCd = 0;
  brain._combatHazardActive = false;
  brain._combatHazardDx = 0;
  brain._combatHazardDz = 0;
  brain._combatHazardInX = 0;
  brain._combatHazardInZ = 0;
  brain._coverLastX = NaN;
  brain._coverLastZ = NaN;
  brain._coverStepDist = 0;
  if (brain.a) {
    brain.a._coverMuzzleCache0 = null;
    brain.a._coverMuzzleCache1 = null;
    brain.a._strFullLobCache = null;
    brain.a._catLobAtPitchCache = null;
    brain.a._liveClipCache = null;
  }
  brain._jitterState = null;
  brain._coverShotReservation = null;
  brain._rankedAction = null;
  brain._rankedCarrier = false;
  brain._rankedObjectiveCarry = false;
  brain._rankedBlockNativeRetreat = false;
  brain._duelMuzzleGraceT = 0;
  brain._rankedDuelDwellT = 0;
  brain._rankedNoGoalGraceT = 0;
  brain._rankedDuelTargetRef = null;
}

function resolveTowerRider(G, actor, brain, explicit) {
  if (explicit === true || actor?._rankedOnTower || brain?._rankedTowerRider) return true;
  if (G?.match?.mode !== 'tower' && !G?.match?.rankedWorld) return false;
  const world = G?.match?.rankedWorld;
  const towerBlockId = world?.towerBlockId;
  if (!Number.isInteger(towerBlockId) || actor?.ground?.hit !== true) return false;
  return typeof world?.isTowerSurfaceBlock === 'function'
    ? world.isTowerSurfaceBlock(actor.ground.block)
    : actor.ground.block === towerBlockId;
}

export function botCoverIsTargetHidden(brain) {
  return isTargetStrictlyHidden(brain);
}

export function botCoverUpdatePerception(brain, G, actor, dt) {
  if (!brain || !actor) return null;
  brain._coverTick = ((brain._coverTick | 0) + 1) | 0;
  // Native perception and tail own the difficulty-dependent reaction timer.
  if (brain._coverTargetRef !== brain.target) {
    resetCoverPeekState(brain);
    cancelCoverBombHold(brain, actor, actor?.intent, dt);
    brain._terrainHoldHighGround = false;
    brain._duelMuzzleGraceT = 0;
    brain._rankedDuelDwellT = 0;
    brain._coverTargetRef = brain.target;
  }
  if (!isEnabled('perception')) return null;
  return updatePerceptionSnapshot(brain, G, actor, dt, actor.weapon);
}

export function botCoverTrackedTarget(brain, fallback) {
  if (!brain || !isTargetStrictlyHidden(brain)) return fallback;
  if (!isEnabled('perception')) return fallback;
  return buildTrackedGhost(brain, brain._lastSeenGhost) || fallback;
}

export function botCoverHoldingSafeRetreat(brain, G, actor) {
  if (!brain?._retreatHoldingCover) return false;
  if (isSafeRetreatCover(brain, G, actor, brain._perception)) return true;
  brain._retreatHoldingCover = false;
  return false;
}

export function botCoverSelectRetreat(brain, G, actor) {
  if (!isEnabled('terrain') || !brain || !G || !actor) return false;
  const snap = brain._perception;
  // Already in safe own-ink cover and undisturbed: hold position to preserve fast squid healing
  // instead of forcing a 3.5-9.5m repath every 1.0s.
  if (isSafeRetreatCover(brain, G, actor, snap)) {
    brain.path = null;
    brain.repath = 0.25;
    brain._retreatHoldingCover = true;
    return true;
  }
  brain._retreatHoldingCover = false;
  if (typeof brain._pathTo !== 'function') return false;
  const primaryCount = selectTacticalRetreatCandidates(brain, G, actor, snap, _retreatCandidates, 4, false);
  for (let i = 0; i < primaryCount; i++) {
    if (brain._pathTo(_retreatCandidates[i], 0.5)) {
      brain.repath = 1.0;
      return true;
    }
  }
  // Cornered fallback (e.g. trapped on enemy ink with rear/lateral sectors unnavigable):
  // deterministically try forward-diagonal escape sectors.
  const fallbackCount = selectTacticalRetreatCandidates(brain, G, actor, snap, _retreatCandidates, 3, true);
  for (let i = 0; i < fallbackCount; i++) {
    if (brain._pathTo(_retreatCandidates[i], 0.5)) {
      brain.repath = 1.0;
      return true;
    }
  }
  return false;
}

export function botCoverPostCombat(brain, G, actor, dt, move, it, wantYaw, wantPitch, dist, range, isRanked) {
  if (!brain || !G || !actor || !move || !it) return null;
  const snap = brain._perception;
  if (!snap || !snap.hasTarget || !snap.pos) {
    brain._terrainHoldHighGround = false;
    resetCoverPeekState(brain);
    cancelCoverBombHold(brain, actor, it, dt);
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
  const isBrellaCanopy = Boolean(profile?.family === 'brella' && canopy?.open && !canopy.launched);

  let outYaw = wantYaw;
  let outPitch = wantPitch;
  let aimModified = false;

  // 1. Gated 4-segment parabolic lob clearance (Role 3, 15Hz when !muzzleClear on lob weapons)
  // Acts purely as a permission flag so native lob/blaster aim & ink cadence are preserved.
  const stepDtCombat = Number.isFinite(dt) && dt > 0 ? dt : (1 / 60);
  if (profile && enBallistics && profile.family !== 'brush') {
    const lobRes = evaluateLobClearance(G, actor, snap.pos, profile, snap, brain._coverTick | 0, outPitch);
    snap.canLobOverCover = Boolean(lobRes?.canLob);
    if (lobRes?.canLob && snap.muzzleClear === false && Number.isFinite(lobRes.lobPitch) && brain.mode === 'fight' && !brain._footPaint) {
      if (Math.abs(lobRes.lobPitch - outPitch) > 1e-4) {
        outPitch = lobRes.lobPitch;
        aimModified = true;
      }
      const curPitch = Number.isFinite(brain.aimPitch) ? brain.aimPitch : (Number.isFinite(actor.aimPitch) ? actor.aimPitch : outPitch);
      if (Math.abs(curPitch - lobRes.lobPitch) > 0.06 && (brain._lobAimWaitT ?? 0) < 0.16) {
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

  // 1b. Exact firing-tick muzzle wall-clip gate for direct-fire weapons (shooter/dualies)
  const isDirectNonLob = Boolean(profile && !profile.isLobCapable && profile.ballisticKind !== 'lob' && profile.ballisticKind !== 'airburst' && profile.family !== 'splatana');
  const hasInkSpinStart = !Number.isFinite(actor.ink) || actor.ink >= 2;
  const isChargeSpinStart = Boolean(
    hasInkSpinStart &&
    ((profile?.family === 'charger' || profile?.family === 'splatling') && !actor.weaponRunner?.charging && !actor.weaponRunner?.streaming && dist <= effRange * 1.12)
  );
  const isChargingHold = Boolean(
    isChargeSpinStart ||
    actor.weaponRunner?.streaming ||
    (actor.weaponRunner?.catalogState?.rounds || 0) > 0 ||
    ((profile?.isChargeWeapon || profile?.family === 'stringer') && actor.weaponRunner?.charging)
  );
  let liveClipChecked = false;
  let liveClipBlocked = false;
  if (enPerception && isDirectNonLob && !isChargingHold && !isBrellaCanopy && !brain._footPaint && it.fire) {
    liveClipChecked = true;
    if ((!profile.isShortStringer && !snap.visible) || checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, dist, snap, false)) {
      liveClipBlocked = true;
      it.fire = false;
    }
  }

  // 2. Unified 4-state Cover & Peek-Shoot-Hide controller (Role 2 + Role 3 charge-peek)
  if (enCoverPeek) {
    _peekOpts.isRanked = Boolean(isRanked);
    _peekOpts.turfPeekOnly = !isRanked;
    _peekOpts.isTowerRider = isTowerRider;
    _peekOpts.isObjectiveCarrier = isObjectiveCarrier;
    _peekOpts.holdHighGround = Boolean(brain._terrainHoldHighGround);
    _peekOpts.brellaCanopyOpen = isBrellaCanopy;
    evaluateCoverPeek(brain, G, actor, dt, move, it, snap, profile, _peekOpts);
  }

  // 3. Event-driven 2-pitch x 4-seg cover bomb (Role 3, lostTimer 0.15..1.25s)
  if (enBallistics && (brain._coverBomb || (!it.fire && !actor.weaponRunner?.charging && !brain._bombAim))) {
    const bombPitch = evaluateCoverBombTactic(brain, G, actor, snap, it, dt, profile);
    if (Number.isFinite(bombPitch)) {
      outPitch = bombPitch;
      if (brain._coverBomb && Number.isFinite(brain._coverBomb.yaw)) {
        outYaw = brain._coverBomb.yaw;
      }
      aimModified = true;
    }
  }

  // 4. Elevation posture & high-ground anchorY ledge-drop clamp (Role 4)
  // Turf Splatlings skip elevation posture entirely: holding or clamping to high
  // ground left them firing short floor bursts from enemy ink instead of painting
  // lanes (bot-splatling-charge.test.mjs). Gating only the hold inside
  // evaluateElevationPosture is not enough, and its direct callers keep the
  // Splatling ledge behaviour.
  if (enTerrain && (isRanked || profile?.family !== 'splatling')) {
    evaluateElevationPosture(brain, G, actor, snap, move, dist, effRange, dt, isTowerRider, Boolean(isRanked), brain._rankedAction || null, profile?.family);
  } else {
    brain._terrainHoldHighGround = false;
  }
  if (enTerrain && brain.mode === 'fight' && !isTowerRider && !brain._terrainHoldHighGround && !isObjectiveCarrier) {
    steerCombatAvoidHazards(brain, G, actor, snap, move, dt, isTowerRider, profile?.family);
  }

  // Reject a blocked lob only when the ballistic check cannot find a legal arc.
  // Allow close-range roller/brush flicks only when target is actually visible (never blind wall-slams),
  // and preserve Stringer HIDE pre-charge behind cover (matching isPreChargeHide below).
  const isPreChargeHide = Boolean((profile?.isChargeWeapon || profile?.family === 'stringer') && brain._coverState?.state === 'HIDE');
  const isCloseMeleeBrawl = Boolean(
    profile?.family === 'brush' ||
    (profile?.family === 'roller' && snap.visible === true && dist <= 6.5)
  );
  if (enBallistics && profile?.isLobCapable && !isCloseMeleeBrawl && !isPreChargeHide && snap.muzzleClear === false && !snap.canLobOverCover && brain.mode === 'fight' && !brain._footPaint) {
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
    const minLobInk = Math.max(8, botRefillPuddleMinInkFrac(actor.weapon, profile.family) * (G?.PLAYER?.inkMax || 100));
    const lobLowInk = Number.isFinite(actor.ink) && actor.ink < minLobInk;
    const lobDanger = (actor.hp ?? 100) < 45 && (actor.lastDamage ?? 99) < 0.35;
    if (wr?.charging && !lobLowInk && !lobDanger && ((brain._lobChargeHoldT ?? 0) < 0.45 || stringerRamping)) {
      it.fire = true;
      brain._lobChargeHoldT = (brain._lobChargeHoldT || 0) + stepDt;
    } else if (wr?.charging) {
      const canSquidCancel = actor.groundTeam === 1
        && !actor.ground?.grate && !isTowerRider;
      if (canSquidCancel) {
        it.fire = false;
        it.squid = true;
        actor._s3BotChargeCancel = true;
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
        canCatalogLobAtPitch(G, actor, snap.pos, profile, curPitch, curYaw)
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

  // 6. Post-cover final direct-fire wall-clip guard (reuse step 1b pass result when unchanged)
  if (enPerception && isDirectNonLob && !isChargingHold && !isPreChargeHide && !isBrellaCanopy && !brain._footPaint && it.fire) {
    if (!liveClipChecked) {
      if ((!profile.isShortStringer && !snap.visible) || checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, dist, snap, false)) {
        it.fire = false;
      }
    } else if (liveClipBlocked) {
      it.fire = false;
    }
  }

  const reservation = brain._coverShotReservation;
  if (reservation && !it.fire) reservation.coverShots = Math.max(0, reservation.coverShots - 1);
  brain._coverShotReservation = null;
  if (!aimModified) return null;
  _aimOut.wantYaw = outYaw;
  _aimOut.wantPitch = outPitch;
  return _aimOut;
}

export function botCoverPreTailClearance(brain, G, actor, dt, move, it, explicitTowerRider = false) {
  if (!brain || !G || !actor || !move || !it) return;
  // One-tick request from the weapon AI (Splatana step-lunge snap) to keep its move.
  const lockNoAntiJitter = takeCombatLock(brain, LOCK_NO_ANTIJITTER);
  if (brain._coverBomb && brain._coverBomb.phase !== 'release' && !it.sub) {
    cancelCoverBombHold(brain, actor, it, dt);
  }
  // A Splatoon 3 shooter retires its stream on a squid/sub/release edge and
  // fires again only on a fresh press. A bot that keeps fire held through
  // that edge never shoots again, so let go for this tick: the next tick is a
  // new press, as a player would re-press ZR.
  const wrCancel = actor.weaponRunner;
  if (it.fire && wrCancel?.s3ShooterCancelMain && !wrCancel.s3ShooterInterruptJustArmed &&
      actor.weapon?.kind === 'shooter') {
    it.fire = false;
  }
  const mode = brain.mode;
  if (mode === 'paint' || mode === 'refill') return;
  const flags = trackBFlags();
  const isTowerRider = resolveTowerRider(G, actor, brain, explicitTowerRider);
  let wallAdjusted = false;
  if (isEnabled('terrain', flags)) {
    const tick = brain._coverTick | 0;
    let stepDist = brain._coverStepDist;
    if (brain._coverClearanceTick !== tick) {
      const lx = brain._coverLastX;
      const lz = brain._coverLastZ;
      stepDist = Number.isFinite(lx) && Number.isFinite(lz)
        ? Math.hypot(actor.pos.x - lx, actor.pos.z - lz)
        : 1.0;
      brain._coverLastX = actor.pos.x;
      brain._coverLastZ = actor.pos.z;
      brain._coverStepDist = stepDist;
      brain._coverClearanceTick = tick;
    }
    wallAdjusted = clampCombatMoveClearance(brain, G, actor, move, it, stepDist, dt, isTowerRider);
  }
  // Final anti-jitter strafe damper right before _tail(); preserves active wall/corner escapes & dodge rolls.
  if (mode === 'fight' && !isTowerRider && brain._perception?.hasTarget && !it.jump && !actor.weaponRunner?.rolling) {
    const isPathFollowing = Boolean(brain.path && brain.pi < brain.path.length && brain._combatDirectTarget !== brain.target);
    if (lockNoAntiJitter) {
      // Re-seed after the lunge instead of comparing against the pre-lunge heading.
      if (brain._jitterState) brain._jitterState.hasPrev = false;
    } else if (!isPathFollowing && isEnabled('ballistics', flags)) {
      applyAntiJitterDamping(brain, dt, move, brain._perception, actor, Boolean(wallAdjusted || brain._terrainHoldHighGround));
    }
  }
}

export function botCoverRankedDuelParams(brain, baseDist, action, actor, dist, dt = 1 / 60) {
  _duelOut.duelMaxDist = baseDist;
  _duelOut.anchorHoldOnly = false;
  _duelOut.holdDuelLock = false;
  if (!brain || !actor) return _duelOut;
  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : (1 / 60);
  const snap = brain._perception;
  if (snap && snap.visible && (snap.muzzleClear === true || snap.canLobOverCover)) {
    brain._duelMuzzleGraceT = 0.15;
  } else if ((brain._duelMuzzleGraceT || 0) > 0) {
    brain._duelMuzzleGraceT = Math.max(0, brain._duelMuzzleGraceT - stepDt);
  }
  const effectiveMuzzleClear = Boolean(snap && snap.visible && (snap.muzzleClear !== false || snap.canLobOverCover || (brain._duelMuzzleGraceT || 0) > 0));
  const needHoldLock = Boolean(brain._coverState?.holdDuelLock);
  if (!effectiveMuzzleClear && !needHoldLock) {
    return _duelOut;
  }
  const flags = trackBFlags();
  if (effectiveMuzzleClear && isEnabled('ballistics', flags)) {
    const profile = deriveCombatBallistics(actor.weapon);
    let duelSnap = snap;
    if (snap.muzzleClear !== true) {
      _duelSnap.visible = Boolean(snap.visible);
      _duelSnap.muzzleClear = true;
      _duelSnap.dist = snap.dist;
      duelSnap = _duelSnap;
    }
    const res = computeRankedDuelMaxDist(baseDist, profile, duelSnap, action, dist);
    if (res) {
      _duelOut.duelMaxDist = res.maxDist ?? baseDist;
      _duelOut.anchorHoldOnly = Boolean(res.anchorHoldOnly);
    }
  }
  if (needHoldLock && isEnabled('coverPeek', flags)) {
    if (action !== 'carry' && action !== 'ride' && action !== 'throw' && action !== 'barrier' && action !== 'paint' && action !== 'collect') {
      _duelOut.holdDuelLock = true;
    }
  }
  return _duelOut;
}

export function botCoverTailFireGuard(brain, G, actor, it, aimDist, dt = 1 / 60) {
  if (!brain || !G || !actor || !it) return;
  if (!specialAllowsMain(actor)) return;
  const wrFast = actor.weaponRunner;
  if (!brain._rankedCarrier && it.fire && actor.specialActive?.id !== 'zipcaster'
      && !wrFast?.charging && !wrFast?.streaming
      && !((wrFast?.catalogState?.rounds || 0) > 0)
      && !(wrFast?.catalogState?.canopy?.open && !wrFast.catalogState.canopy.launched)
      && Number.isFinite(actor.ink)) {
    if (wrFast?.rolling) {
      if (actor.ink <= 0.5) {
        it.fire = false;
        return;
      }
    } else {
      const inkMaxFast = G?.PLAYER?.inkMax || 100;
      const minShotInkFast = botRefillPuddleMinInkFrac(actor.weapon);
      if ((actor.ink / inkMaxFast) < minShotInkFast) {
        it.fire = false;
        return;
      }
    }
  }
  // Fast early exits before flags/ballistics/trig
  if (brain._footPaint || brain._rankedCarrier || brain._rankedAction === 'barrier' || (brain._rankedAction === 'paint' && brain.mode === 'ranked') || brain.mode === 'refill' || brain.mode === 'paint') return;
  // R-PEN loaded rounds discharge on the trigger's falling edge (catalog runner:
  // `!input.fire && s.pressed`), so a release frame still needs the wall-clip check.
  const pencilRoundsHeld = (wrFast?.catalogState?.rounds || 0) > 0 && wrFast.catalogState.pressed === true;
  if (!it.fire && !wrFast?.charging && !wrFast?.streaming && !pencilRoundsHeld) return;
  const snap = brain._perception;
  if (!snap || !snap.hasTarget || !snap.pos) return;
  const flags = trackBFlags();
  if (!isEnabled('perception', flags)) return;
  const profile = isEnabled('ballistics', flags) ? deriveCombatBallistics(actor.weapon) : null;
  if (!profile) return;
  const isDirectNonLob = !profile.isLobCapable && profile.ballisticKind !== 'lob' && profile.ballisticKind !== 'airburst';
  if (!isDirectNonLob) return;

  const canopy = wrFast?.catalogState?.canopy;
  if (profile.family === 'brella' && canopy?.open && !canopy.launched) return;
  // Preserve emergency downward enemy-ink foot clearing (strict steep downward pitch only)
  if (actor.groundTeam === 2 && (brain.aimPitch || 0) <= -0.55) return;

  const dx = snap.pos.x - actor.pos.x;
  const dz = snap.pos.z - actor.pos.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 1.0) return;
  // Out-of-range downward pathing paint should not be blocked by a distant enemy in the cone
  if (dist > profile.effectiveRange * 1.12 && (brain.aimPitch || 0) <= -0.10) return;

  // Only guard shots roughly aimed toward the target (within ~40 deg horizontal cone)
  const ayaw = brain.aimYaw || 0;
  if (((Math.sin(ayaw) * dx + Math.cos(ayaw) * dz) / dist) < 0.766) return;

  // In Ranked objective mode, allow clear objective fire (barrier/zone/clam) even if an enemy
  // is occluded behind it, but still block live muzzle rays that slam into a solid wall.
  const isRankedMode = brain.mode === 'ranked';
  const guardDist = isRankedMode && Number.isFinite(aimDist) && aimDist > 0.5 ? Math.min(dist, aimDist) : dist;
  const wallClipSnap = isRankedMode ? null : snap;

  const wr = actor.weaponRunner;
  const isCharge = Boolean(profile.isChargeWeapon);
  const stepDt = Number.isFinite(dt) && dt > 0 ? dt : (1 / 60);

  // For charge-release weapons (charger/splatling): if releasing a charge while aimed into a wall,
  // hold charge briefly while peeking out. For Splatling streaming into a wall, cancel safely.
  if (isCharge) {
    if (wr?.streaming) {
      // Pass null for snap and verticalWallOnly=true so only true vertical walls (not floor/lip grazes) cancel a paid stream.
      const hardWallClip = checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, Math.min(guardDist, 2.85), null, true, true);
      if (hardWallClip) {
        brain._streamWallClipT = (brain._streamWallClipT || 0) + stepDt;
        if (brain._streamWallClipT >= 0.20) {
          if (actor.groundTeam === 1 && !actor.ground?.grate && !resolveTowerRider(G, actor, brain, false)) {
            it.squid = true;
            actor._s3BotChargeCancel = true;
          }
          it.fire = false;
        }
      } else {
        brain._streamWallClipT = 0;
      }
      return;
    }
    brain._streamWallClipT = 0;
    const inkMaxG = G?.PLAYER?.inkMax || 100;
    const inkFracG = (Number.isFinite(actor.ink) ? actor.ink : inkMaxG) / inkMaxG;
    const isSplatling = profile.family === 'splatling';
    const isCharger = profile.family === 'charger';
    const minShotInkFrac = Math.max(0.08, botRefillPuddleMinInkFrac(actor.weapon, profile.family));
    const holdCap = isSplatling ? 0.15 : (isCharger ? 0.20 : 0.35);
    const allowHoldOverride = inkFracG > minShotInkFrac
      && !((actor.hp ?? 100) < 50 && dist < 12)
      && !(isCharger && ((actor.hp ?? 100) < 60 || (actor.lastDamage ?? 99) < 0.35))
      && !(isSplatling && (dist < profile.effectiveRange * 0.65 || (actor.hp ?? 100) < 70 || (actor.lastDamage ?? 99) < 0.45 || ((wr?.charge ?? 0) >= 0.98 && snap.visible)))
      && !(!snap.visible && (brain.lostTimer || 0) > 0.38);
    if (allowHoldOverride && !it.fire && wr?.charging && (wr.charge ?? 0) >= 0.45 && (brain._chargeHoldWallT ?? 0) < holdCap) {
      if ((!isRankedMode && !snap.visible && (brain.lostTimer || 0) >= 0.15) || checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, guardDist, wallClipSnap)) {
        it.fire = true; // hold charge instead of firing into wall
        brain._chargeHoldWallT = (brain._chargeHoldWallT || 0) + stepDt;
      } else {
        brain._chargeHoldWallT = 0;
      }
    } else if (!wr?.charging) {
      brain._chargeHoldWallT = 0;
      if ((wr?.catalogState?.rounds || 0) > 0) {
        // Loaded rounds fire on release, not on press. Into a wall: block a new press
        // and keep an existing press held. Dropping fire while pressed is the release.
        // A squid dive already swallows the release edge without a shot; leave it alone.
        const pressed = wr.catalogState.pressed === true;
        if (it.fire !== pressed && !(pressed && it.squid) && checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, guardDist, wallClipSnap)) {
          it.fire = pressed;
        }
      }
    }
    return;
  }

  // Non-charge direct-fire (shooter / dualies): exact 1-ray check along final (aimYaw, aimPitch)
  if (!it.fire) return;
  if (profile.family === 'splatana') return;
  if (profile.family === 'stringer' && wr?.charging) return;
  if (profile.isShortStringer) {
    if (checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, guardDist, wallClipSnap)) {
      it.fire = false;
    }
    return;
  }
  if (!isRankedMode && !snap.visible) {
    it.fire = false;
    return;
  }
  if (checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, guardDist, wallClipSnap)) {
    it.fire = false;
  }
}
