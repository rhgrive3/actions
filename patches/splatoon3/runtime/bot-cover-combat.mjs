// Track B Unified Cover, High-Ground & Tactical Combat Orchestrator.
// Coordinates Role 1 (perception/LOS), Role 2 (cover/peek-shoot-hide),
// Role 3 (weapon ballistics/lob/cover-bomb/anti-jitter), and Role 4 (high-ground/retreat/wall-clearance).
// Zero per-tick heap allocations; zero live hidden-target reads; zero edits to inkwave-public/.

import {
  isTargetStrictlyHidden,
  updatePerceptionSnapshot,
  buildTrackedGhost,
  checkLiveMuzzleWallClip,
} from './bot-cover-perception.mjs';
import {
  evaluateCoverPeek,
} from './bot-cover-peek.mjs';
import {
  deriveCombatBallistics,
  evaluateLobClearance,
  evaluateCoverBombTactic,
  applyAntiJitterDamping,
  computeRankedDuelMaxDist,
} from './bot-cover-ballistics.mjs';
import {
  evaluateElevationPosture,
  selectTacticalRetreatGoal,
  clampCombatMoveClearance,
} from './bot-cover-terrain.mjs';

const _aimOut = { wantYaw: 0, wantPitch: 0 };
const _retreatGoal = { x: 0, y: 0, z: 0 };
const _peekOpts = {
  isRanked: false,
  isTowerRider: false,
  isObjectiveCarrier: false,
  holdHighGround: false,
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

function isEnabled(name) {
  const f = trackBFlags();
  if (!f || f[name] === undefined) return true;
  return Boolean(f[name]);
}

export function botCoverIsTargetHidden(brain) {
  return isTargetStrictlyHidden(brain);
}

export function botCoverUpdatePerception(brain, G, actor, dt) {
  if (!brain || !actor) return null;
  brain._coverTick = ((brain._coverTick | 0) + 1) | 0;
  // Per-frame reaction decay (replaces 200ms step quantization in _perceive)
  if (Number.isFinite(dt) && dt > 0 && brain.react > 0) {
    brain.react = Math.max(0, brain.react - dt * 0.35);
  }
  if (!isEnabled('perception')) return null;
  return updatePerceptionSnapshot(brain, G, actor, dt, actor.weapon);
}

export function botCoverTrackedTarget(brain, fallback) {
  if (!brain || !isTargetStrictlyHidden(brain)) return fallback;
  if (!isEnabled('perception')) return fallback;
  return buildTrackedGhost(brain, brain._lastSeenGhost) || fallback;
}

export function botCoverSelectRetreat(brain, G, actor) {
  if (!isEnabled('terrain') || !brain || !G || !actor) return false;
  const snap = brain._perception;
  const found = selectTacticalRetreatGoal(brain, G, actor, snap, _retreatGoal);
  if (found && typeof brain._pathTo === 'function') {
    const ok = brain._pathTo(_retreatGoal, 0.5);
    if (!ok) brain.path = null;
  } else if (!found) {
    brain.path = null;
  }
  brain.repath = 1.0;
  return true;
}

export function botCoverPostCombat(brain, G, actor, dt, move, it, wantYaw, wantPitch, dist, range, isRanked) {
  if (!brain || !G || !actor || !move || !it) return null;
  const snap = brain._perception;
  if (!snap || !snap.hasTarget || !snap.pos) {
    brain._terrainHoldHighGround = false;
    return null;
  }

  const profile = isEnabled('ballistics') ? deriveCombatBallistics(actor.weapon) : null;
  const effRange = profile?.effectiveRange || range || 12;
  const isTowerRider = Boolean(actor._rankedOnTower || brain._rankedTowerRider);
  const isObjectiveCarrier = Boolean(brain._rankedCarrier);

  let outYaw = wantYaw;
  let outPitch = wantPitch;
  let aimModified = false;

  // 1. Gated 4-segment parabolic lob clearance (Role 3, 15Hz when !muzzleClear on lob weapons)
  if (profile && isEnabled('ballistics')) {
    const lobRes = evaluateLobClearance(G, actor, snap.pos, profile, snap, brain._coverTick | 0);
    snap.canLobOverCover = Boolean(lobRes?.canLob);
    if (snap.canLobOverCover && !snap.muzzleClear && snap.lastSeenAge >= 0.12 && snap.lastSeenAge <= 1.35) {
      // Legal over-cover lob: ensure fire is allowed and aim uses solved parabolic pitch
      if (actor.ink > 6 && !it.squid) {
        it.fire = true;
        if (Number.isFinite(lobRes.lobPitch)) {
          outPitch = lobRes.lobPitch;
          aimModified = true;
        }
      }
    }
  } else {
    snap.canLobOverCover = false;
  }

  // 1b. Exact firing-tick muzzle wall-clip gate for direct-fire weapons (shooter/dualies/splatling-streaming)
  const isDirectNonLob = Boolean(profile && !profile.isLobCapable && profile.ballisticKind !== 'lob' && profile.ballisticKind !== 'airburst');
  const isChargingHold = Boolean(profile?.isChargeWeapon && actor.weaponRunner?.charging && (actor.weaponRunner.charge ?? 0) < 0.82);
  if (isEnabled('perception') && isDirectNonLob && !isChargingHold && it.fire) {
    if (!snap.visible) {
      snap.muzzleClear = false;
      it.fire = false;
    } else if (checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, dist, snap)) {
      it.fire = false;
    }
  }

  // 2. Unified 4-state Cover & Peek-Shoot-Hide controller (Role 2 + Role 3 charge-peek)
  if (isEnabled('coverPeek')) {
    _peekOpts.isRanked = Boolean(isRanked);
    _peekOpts.isTowerRider = isTowerRider;
    _peekOpts.isObjectiveCarrier = isObjectiveCarrier;
    _peekOpts.holdHighGround = Boolean(brain._terrainHoldHighGround);
    evaluateCoverPeek(brain, G, actor, dt, move, it, snap, profile, _peekOpts);
  }

  // 3. Event-driven 2-pitch x 4-seg cover bomb (Role 3, lostTimer 0.15..1.25s)
  if (isEnabled('ballistics') && !it.fire && !actor.weaponRunner?.charging && !brain._bombAim) {
    const bombPitch = evaluateCoverBombTactic(brain, G, actor, snap, it, dt);
    if (Number.isFinite(bombPitch) && it.sub) {
      outPitch = bombPitch;
      aimModified = true;
    }
  }

  // 4. Anti-jitter combat strafe damping (Role 3, >= 0.70s flip dwell)
  if (isEnabled('ballistics')) {
    applyAntiJitterDamping(brain, dt, move, snap);
  }

  // 5. Elevation posture & high-ground anchorY ledge-drop clamp (Role 4)
  if (isEnabled('terrain')) {
    evaluateElevationPosture(brain, G, actor, snap, move, dist, effRange, dt);
  } else {
    brain._terrainHoldHighGround = false;
  }

  // 6. Post-cover final direct-fire wall-clip guard (ensures no direct-fire shot fires through a wall)
  if (isEnabled('perception') && isDirectNonLob && !isChargingHold && it.fire && (!snap.visible || !snap.muzzleClear || snap.aimRayClipsWall)) {
    it.fire = false;
  }

  if (!aimModified) return null;
  _aimOut.wantYaw = outYaw;
  _aimOut.wantPitch = outPitch;
  return _aimOut;
}

export function botCoverPreTailClearance(brain, G, actor, dt, move, it) {
  if (!isEnabled('terrain') || !brain || !G || !actor || !move || !it) return;
  const isTowerRider = Boolean(actor._rankedOnTower || brain._rankedTowerRider);
  const lx = brain._coverLastX;
  const lz = brain._coverLastZ;
  const stepDist = Number.isFinite(lx) && Number.isFinite(lz)
    ? Math.hypot(actor.pos.x - lx, actor.pos.z - lz)
    : 1.0;
  brain._coverLastX = actor.pos.x;
  brain._coverLastZ = actor.pos.z;
  clampCombatMoveClearance(brain, G, actor, move, it, stepDist, dt, isTowerRider);
}

export function botCoverRankedDuelParams(brain, baseDist, action, actor, dist) {
  _duelOut.duelMaxDist = baseDist;
  _duelOut.anchorHoldOnly = false;
  _duelOut.holdDuelLock = false;
  if (!brain || !actor) return _duelOut;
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
    if (action !== 'carry' && action !== 'ride' && action !== 'throw' && action !== 'barrier') {
      _duelOut.holdDuelLock = true;
    }
  }
  brain._rankedAnchorHoldOnly = _duelOut.anchorHoldOnly;
  return _duelOut;
}

export function botCoverTailFireGuard(brain, G, actor, it, aimDist) {
  if (!isEnabled('perception') || !brain || !G || !actor || !it) return;
  const snap = brain._perception;
  if (!snap || !snap.hasTarget || !snap.pos) return;
  const profile = isEnabled('ballistics') ? deriveCombatBallistics(actor.weapon) : null;
  if (!profile) return;
  const isDirectNonLob = !profile.isLobCapable && profile.ballisticKind !== 'lob' && profile.ballisticKind !== 'airburst';
  if (!isDirectNonLob) return;

  // Never interfere with foot-paint or refill puddle painting
  if (brain._footPaint || brain.mode === 'refill' || brain.mode === 'paint') return;

  const wr = actor.weaponRunner;
  const isCharge = Boolean(profile.isChargeWeapon);

  // For charge-release weapons (charger/splatling): never abort charging < 0.82;
  // if releasing a charge while aimed into a wall, hold charge briefly while peeking out!
  // For Splatling while streaming into a wall (wr.streaming), cancel wasted wall-dump via squid dip if on own ink.
  if (isCharge) {
    const dist = Math.hypot(snap.pos.x - actor.pos.x, snap.pos.z - actor.pos.z);
    if (wr?.streaming && dist >= 1.0) {
      if (!snap.visible || checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, dist, snap)) {
        if (actor.groundTeam === 1) {
          it.squid = true;
          it.fire = false;
        }
      }
      return;
    }
    if (!it.fire && wr?.charging && (wr.charge ?? 0) >= 0.45 && (brain._chargeHoldWallT ?? 0) < 0.45) {
      if (!snap.visible || checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, dist, snap)) {
        it.fire = true; // hold charge instead of firing into wall
        brain._chargeHoldWallT = (brain._chargeHoldWallT || 0) + (1 / 60);
      } else {
        brain._chargeHoldWallT = 0;
      }
    } else if (!wr?.charging) {
      brain._chargeHoldWallT = 0;
    }
    return;
  }

  // Non-charge direct-fire (shooter / dualies): exact 1-ray check along final (aimYaw, aimPitch)
  if (!it.fire) return;
  const dx = snap.pos.x - actor.pos.x;
  const dz = snap.pos.z - actor.pos.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 1.0) return;

  // Only guard shots roughly aimed toward the target (within ~40 deg horizontal cone)
  const cp = Math.cos(brain.aimPitch || 0);
  const fx = Math.sin(brain.aimYaw || 0) * cp;
  const fz = Math.cos(brain.aimYaw || 0) * cp;
  const fl = Math.hypot(fx, fz);
  if (fl > 1e-4 && ((fx * dx + fz * dz) / (fl * dist)) < 0.766) return;

  if (!snap.visible || checkLiveMuzzleWallClip(G, actor, brain, actor.weapon, dist, snap)) {
    it.fire = false;
  }
}
