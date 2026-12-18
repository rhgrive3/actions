// Weak-weapon Bot combat AI improvements (2026-11-25).
// Strictly leaves non-target weapons untouched (TARGET_18_COMBAT_IDS + SWARM2_EXTRA_COMBAT_IDS
// isolation for combat/nav overrides; strong families 'shooter', 'dualies' untouched
// except existing isolated s3-shooter-heavy).
// Delegates each of the 9 weapon families to its dedicated O(1) zero-allocation
// module grounded in Splatoon 3 mechanics.
import { botRawWeaponFamily } from './bot-turf-paint.mjs';
import { specialAllowsMain } from './bot-special-movement.mjs';
import { applyChargerCombat, chargerAnchorHoldWanted } from './bot-ai-charger.mjs';
import { applyBlasterCombat } from './bot-ai-blaster.mjs';
import { applyRollerCombat } from './bot-ai-roller.mjs';
import { applyStringerCombat, triStringerDirectLane, triStringerLaneWatchWanted } from './bot-ai-stringer.mjs';
import { applySplatanaCombat, suppressForwardStepPreserveDir } from './bot-ai-splatana.mjs';
import { applyBrushCombat } from './bot-ai-brush.mjs';
import { applySplatlingCombat } from './bot-ai-splatling.mjs';
import { applyBrellaCombat } from './bot-ai-brella.mjs';
import { applySlosherCombat } from './bot-ai-slosher.mjs';
import { bigBubblerDomes, bigBubblerRemoteDomes } from './kit-big-bubbler.mjs';
import { botLowHpRetreatWorthwhile } from './bot-engagement.mjs';

export const TARGET_18_COMBAT_IDS = Object.freeze(new Set([
  's3-charger-longscope',
  's3-stringer-explosion',
  's3-shooter-heavy',
  's3-charger-normalscope',
  's3-brush-mini',
  'roller',
  's3-charger-pencil',
  's3-brush-heavy',
  'charger',
  's3-charger-long',
  's3-stringer-short',
  's3-charger-light',
  's3-shelter-wide',
  's3-spinner-quick',
  's3-slosher-launcher',
  's3-blaster-short',
  's3-saber-lite',
  's3-brush-normal',
]));

// Additional non-shooter/non-dualies weak weapons managed in Swarm 2 without mutating
// the frozen 18-weapon TARGET_18_COMBAT_IDS contract.
export const SWARM2_EXTRA_COMBAT_IDS = Object.freeze(new Set([
  's3-saber-heavy',
  's3-saber-normal',
  's3-slosher-washtub',
  's3-spinner-hypershort',
  's3-spinner-hyper',
]));

// The rest of the slosher, spinner and brella catalogue runs the same family
// combat AI as the managed members above, so it keeps that AI's movement and
// spacing while visibly engaged in range. Movement ownership only: the retreat
// gate (shouldAllowCommonRetreat) keeps reading the two sets above, so these
// weapons' retreat behaviour is unchanged. s3-charger-quick / s3-charger-keeper
// stay out on purpose (see REAL_CHARGER_REACH below) and Tri-Stringer has its
// own lane clauses.
// The original Slosher stays out: with it in, 1v1 (seeds 310001..317001)
// went 16->10 wins of 16 and K/D 2.29->1.21; without it 15/16.
export const FAMILY_MOVE_COMBAT_IDS = Object.freeze(new Set([
  's3-slosher-diffusion',
  's3-slosher-bathtub',
  's3-slosher-double',
  's3-spinner-downpour',
  's3-spinner-serein',
  's3-shelter-normal',
  's3-shelter-compact',
  's3-shelter-focus',
  'blaster',
  's3-blaster-long',
  's3-blaster-lightshort',
  's3-blaster-light',
  's3-blaster-lightlong',
  's3-blaster-precision',
]));

// Real full-charge reach (m) for target chargers (compensates bots.js rangeMax * 0.9 truncation).
// Excludes s3-charger-quick and s3-charger-keeper to keep them 100% untouched.
import { REAL_CHARGER_REACH as TARGET_CHARGER_REAL_REACH } from './bot-charger-targets.mjs';

const LONG_CHARGER_V2_IDS = Object.freeze(new Set([
  'charger',
  's3-charger-normalscope',
  's3-charger-longscope',
]));

const STRONG_FAMILIES = new Set(['shooter', 'dualies']);

/**
 * Suppress random hit-hop while actively firing a shooter whose airborne spread
 * (Jump_DegSwerve) is materially worse than its grounded spread (Stand_DegSwerve).
 * Preserves hit-hop when not firing (evasion/approach/reload), for zero/low
 * jump-bloom shooters (Splash-o-matic, H-3, Squeezer tap, Jr, Aerospray), and
 * for all non-shooter families.
 */
export function botShooterHitHopBlocked(w, it, enemyVisible) {
  if (!w || !it?.fire || !enemyVisible || it.sub || it.special) return false;
  const rec = w.catalogRecord;
  const isShooter = rec ? rec.family === 'shooter' : (w.behaviorKind || w.kind) === 'shooter';
  if (!isShooter) return false;
  const wp = rec?.parameters?.WeaponParam;
  if (!wp) return true;
  const stand = Number.isFinite(wp.Stand_DegSwerve) ? wp.Stand_DegSwerve : 0;
  const jump = Number.isFinite(wp.Jump_DegSwerve) ? wp.Jump_DegSwerve : stand;
  return jump - stand >= 3.0;
}

/**
 * Isolated common-retreat guard for Target-18 and Swarm-2 weak weapons:
 * Prevents bots.js hpFrac < 0.34 from aborting lethal finishes, ready charges,
 * loaded R-PEN magazines, active splatling streams, or Tenta Brella purge pushes
 * into a 2.2-3.6s retreat. Non-target weapons always return true (100% untouched).
 */
// The production low-HP caller cannot reach all high-HP clauses below.
// Preserve this exported predicate's independently tested behavior rather than
// widening the retreat trigger merely to make those clauses reachable.
export function shouldAllowCommonRetreat(brain, actor) {
  if (!brain || !actor) return true;
  // Escape feasibility first (bot-engagement.mjs): inside the visible enemy's reach a
  // retreat only hands over free hits, so a non-shooter/dualies Bot whose next hit is
  // ready (botNextHitReady) fights on.
  if (!botLowHpRetreatWorthwhile(brain, actor)) return false;
  const wId = actor.weapon?.id;
  if (!TARGET_18_COMBAT_IDS.has(wId) && !SWARM2_EXTRA_COMBAT_IDS.has(wId) && wId !== 'charger_scope') return true;

  const wr = actor.weaponRunner;
  const hp = actor.hp ?? 100;
  const hasLosDist = (brain.seeTimer || 0) > 1 + 1e-9 && !(typeof brain._targetHidden === 'function' && brain._targetHidden()) && brain.target?.pos && actor.pos;
  const losDist = hasLosDist
    ? Math.hypot(brain.target.pos.x - actor.pos.x, brain.target.pos.z - actor.pos.z)
    : Infinity;

  if ((wr?.catalogState?.rounds || 0) > 0) {
    const pinchDist = hasLosDist ? losDist : 0;
    if (wId === 's3-charger-pencil' && hp < 50 && hasLosDist && losDist < 14) return true;
    if (hp >= 35) return false;
    if (pinchDist < 14) return true;
    return false;
  }
  if ((wId === 's3-spinner-hyper' || wId === 's3-spinner-hypershort') && wr?.streaming) {
    return false;
  }
  if (wr?.charging && (wr.charge || 0) >= 0.45) {
    // V2 safety valve: long/scoped anchor rushed close at critical HP (< 35) before near-full charge
    if ((LONG_CHARGER_V2_IDS.has(wId) || wId === 's3-charger-long' || wId === 'charger_scope') && hp < 35 && (wr.charge || 0) < 0.70 && hasLosDist && losDist < 11.5) {
      return true;
    }
    // W5 safety valve: Hydra Splatling rushed inside 11m before streaming may still disengage
    if (wId === 's3-spinner-hyper' && hasLosDist && losDist <= 11.0) {
      return true;
    }
    // Non-charger safety valve: Heavy Edit close-range low-HP disengagement
    if (wId === 's3-spinner-hypershort' && hp < 45 && (wr.charge || 0) < 0.85 && hasLosDist && losDist <= 11.5) {
      return true;
    }
    return false;
  }
  if ((brain._brellaAiState?.combatFollowT || 0) > 0) return false;

  // W5 Splatana Decavitator combo follow-up protection
  if (wId === 's3-saber-heavy' && (brain._splatanaAI?.comboFollowupT || 0) > 0) return false;

  // Latest perception tick confirmed LOS (seeTimer > 1) -> safe to check lethal finish range
  if (hasLosDist) {
    const dist = losDist;
    if (wId === 's3-blaster-short' && dist < 8.5 && hp >= 48) return false;
    if (wId === 'roller' && dist < 5.2 && hp >= 35) return false;
    if (wId === 's3-brush-mini' && dist < 4.6 && hp >= 35) return false;
    if (wId === 's3-brush-normal' && dist < 5.2 && hp >= 35) return false;
    if (wId === 's3-brush-heavy' && dist < 8.8 && hp >= 35) return false;
    if (wId === 's3-saber-lite' && dist < 6.0 && hp >= 35) return false;
    if (wId === 's3-saber-heavy' && dist < 7.5 && hp >= 38) return false;
    if (wId === 's3-shooter-heavy' && dist < 10.5 && hp >= 55) return false;
  }
  return true;
}

/**
 * Isolated combat AI for .96 Gal (s3-shooter-heavy):
 * - Suppresses involuntary dodge-hop (11.35 deg jump spread, 70F recovery) via brain.dodgeCd.
 * - Suppresses mid-duel Sprinkler throws (60% ink drain).
 * - Maintains 18m range advantage (~15.1m preferred, backpedals inside 12.2m) with grounded strafe.
 * - Zero aimError / weapon stat mutation (returns null).
 */
function applyHeavyGalCombat(brain, actor, move, ctx) {
  const it = actor.intent;
  if (!it) return null;

  // 1. Suppress mid-duel Sprinkler throws (60% ink drain)
  if (actor.weapon?.sub === 'sprinkler' && (it.sub || brain._bombAim)) {
    it.sub = false;
    brain._bombAim = false;
    brain.bombCd = Math.max(brain.bombCd || 0, 1.5);
  }

  // 2. Suppress bots.js post-hook dodge-hop (11.35 deg jump spread) during active engagement
  if (ctx.enemyVisible && ctx.dist < ctx.range * 1.15) {
    brain.dodgeCd = Math.max(brain.dodgeCd || 0, 0.25);
    it.jump = false;
  }

  // 3. Mid-long range spacing & grounded strafe
  if (!ctx.preserveMove && ctx.enemyVisible && move && typeof move.set === 'function') {
    const safeRange = Math.max(8, Number.isFinite(ctx.range) && ctx.range > 0 ? ctx.range : 18);
    const safeDist = ctx.dist;
    const invDist = 1 / Math.max(safeDist, 0.01);
    const nx = ctx.dx * invDist;
    const nz = ctx.dz * invDist;
    const side = Number.isFinite(brain.strafeS) && brain.strafeS !== 0
      ? brain.strafeS
      : (Number.isFinite(brain.strafe) && brain.strafe !== 0 ? brain.strafe : 1) * 0.65;

    if (safeDist < safeRange * 0.68) {
      const mvx = -nx * 0.72 - nz * side * 0.68;
      const mvz = -nz * 0.72 + nx * side * 0.68;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
    } else if (safeDist <= safeRange * 1.02) {
      const pref = safeRange * 0.84;
      const radial = Math.max(-0.32, Math.min(0.32, (safeDist - pref) / 4.0));
      const mvx = nx * radial - nz * side * 0.82;
      const mvz = nz * radial + nx * side * 0.82;
      const ml = Math.hypot(mvx, mvz);
      if (ml > 1e-4) move.set(mvx / ml, 0, mvz / ml);
    }
  }

  return null;
}

function findShieldingAlliedDome(list, actor, targetX, targetZ, hasTarget) {
  if (!list || !list.length) return null;
  const ax = actor.pos.x;
  const az = actor.pos.z;
  for (let i = 0; i < list.length; i++) {
    const d = list[i];
    if (!d || d.dead || d.team !== actor.team || !d.pos || !(d.radius > 1.5)) continue;
    const rx = ax - d.pos.x;
    const rz = az - d.pos.z;
    if (rx * rx + rz * rz >= d.radius * d.radius) continue;
    if (hasTarget) {
      const tx = targetX - d.pos.x;
      const tz = targetZ - d.pos.z;
      if (tx * tx + tz * tz <= (d.radius + 0.5) * (d.radius + 0.5)) continue;
    }
    return d;
  }
  return null;
}

function clampMoveInsideAlliedBubbler(actor, move, ctx) {
  if (!actor?.pos || !move || !Number.isFinite(actor.pos.x) || !Number.isFinite(actor.pos.z)) return;
  const hasTarget = Number.isFinite(ctx?.dx) && Number.isFinite(ctx?.dz);
  const targetX = hasTarget ? actor.pos.x + ctx.dx : 0;
  const targetZ = hasTarget ? actor.pos.z + ctx.dz : 0;
  const dome =
    findShieldingAlliedDome(bigBubblerDomes(), actor, targetX, targetZ, hasTarget) ||
    findShieldingAlliedDome(bigBubblerRemoteDomes(), actor, targetX, targetZ, hasTarget);
  if (!dome) return;

  let mx = Number.isFinite(move.x) ? move.x : 0;
  let mz = Number.isFinite(move.z) ? move.z : 0;

  // Strip forward movement toward an enemy outside our own Big Bubbler so bots
  // (especially Splatana lunge / Roller rush) do not launch themselves out of the shield.
  if (hasTarget && ctx.dist > 1e-4) {
    const ex = ctx.dx / ctx.dist;
    const ez = ctx.dz / ctx.dist;
    const fwd = mx * ex + mz * ez;
    if (fwd > 0) {
      mx -= fwd * ex;
      mz -= fwd * ez;
    }
  }

  const rx = actor.pos.x - dome.pos.x;
  const rz = actor.pos.z - dome.pos.z;
  const r = Math.hypot(rx, rz);
  const safeR = Math.max(0.5, dome.radius - 1.15);
  if (r > 1e-4) {
    const nx = rx / r;
    const nz = rz / r;
    const outward = mx * nx + mz * nz;
    if (r >= safeR) {
      mx = (mx - outward * nx) - nx * 0.45;
      mz = (mz - outward * nz) - nz * 0.45;
    } else if (outward > 0 && r >= safeR * 0.55) {
      mx -= outward * nx;
      mz -= outward * nz;
    }
  }

  move.x = mx;
  move.z = mz;
}

const _scratchMove = {
  x: 0, y: 0, z: 0,
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
};

export function botWeakWeaponCombat(brain, G, actor, dt, move, ctx) {
  if (!brain || !actor || !ctx) return null;
  if (brain._brushHoldKid) brain._brushHoldKid = false;
  if (actor.alive === false || !specialAllowsMain(actor) || actor.superJumpState || actor.climbing) return null;
  const w = actor.weapon;
  const rawFamily = botRawWeaponFamily(w, ctx.family);
  const isHeavyGal = w?.id === 's3-shooter-heavy' || w?.sourceMainActor === 'WeaponShooterHeavy';

  const it = actor.intent;
  const wr = actor.weaponRunner;
  if (isHeavyGal) {
    if (!it || !wr) return null;
    if (!Number.isFinite(dt) || dt < 0 || !Number.isFinite(ctx.dist) || !Number.isFinite(ctx.range) || !Number.isFinite(ctx.inkFrac)) return null;
    if (wr.aimingSub) return null;
    ctx.preserveMove = Boolean(brain.path && brain.pi < brain.path.length && brain._combatDirectTarget !== brain.target) ||
      Math.abs(Number.isFinite(ctx.dy) ? ctx.dy : ((typeof brain._trackedTarget === 'function' ? brain._trackedTarget()?.pos?.y : brain.target?.pos?.y) ?? actor.pos.y) - actor.pos.y) >= 0.9;
    const res = applyHeavyGalCombat(brain, actor, ctx.preserveMove ? _scratchMove : move, ctx);
    clampMoveInsideAlliedBubbler(actor, move, ctx);
    return res;
  }

  if (STRONG_FAMILIES.has(rawFamily)) {
    clampMoveInsideAlliedBubbler(actor, move, ctx);
    return null;
  }

  if (!it || !wr) return null;
  // Suppress mid-duel Sprinkler throws for R-PEN/5H while magazine rounds are loaded or charging
  // (sub throw triggers cancel(this), wiping all loaded rounds and draining 60% ink).
  if (
    w?.id === 's3-charger-pencil' &&
    (!w.sub || w.sub === 'sprinkler') &&
    ((wr.catalogState?.rounds || 0) > 0 || wr.charging) &&
    (it.sub || brain._bombAim)
  ) {
    it.sub = false;
    brain._bombAim = false;
    brain.bombCd = Math.max(brain.bombCd || 0, 1.5);
  }
  // Don't let an opportunistic Torpedo steal a funded Wiper charge or
  // either paid swing before projectile emission. The catalog charges ink
  // before beginPending() and sub cancel() clears pending without a refund.
  // Leave already-aiming Torpedoes and uncommitted openers alone.
  if (w?.id === 's3-saber-lite' && w.sub === 'torpedo' && ctx.enemyVisible &&
      !wr.aimingSub && !brain._releaseBomb && (it.sub || brain._bombAim) &&
      ((wr.charging && wr.charge >= 0.35) || wr.catalogState?.pending)) {
    it.sub = false;
    brain._bombAim = false;
  }
  const _allowSubSuppress =
    (w?.id === 's3-slosher-washtub' && w?.sub === 'pointSensor' && !wr.aimingSub && ctx.enemyVisible && ctx.dist < 17.0) ||
    (!wr.aimingSub && (
      (w?.id === 's3-spinner-hyper' && (wr.charging || wr.streaming || (w?.sub === 'autobomb' && Number.isFinite(ctx.inkFrac) && ctx.inkFrac < 0.85))) ||
      (w?.id === 's3-spinner-hypershort' && (wr.charging || wr.streaming)) ||
      (w?.id === 's3-saber-heavy' && w?.sub === 'suction' && (ctx.inkFrac < 0.80 || ctx.dist < 9.5))
    ));
  if ((brain._bombAim || it.sub || wr.aimingSub) && !_allowSubSuppress) return null;
  if (!Number.isFinite(dt) || dt < 0 || !Number.isFinite(ctx.dist) || !Number.isFinite(ctx.range) || !Number.isFinite(ctx.inkFrac)) return null;

  // Managed weak weapons retain their dedicated movement/spacing/kiting control while
  // visibly engaged within effective range on the same floor or while holding high ground
  // (never overrides nav route when enemy is on an upper floor, dy >= 0.9).
  const isTarget18 = TARGET_18_COMBAT_IDS.has(w?.id);
  const isManagedCombat = isTarget18 || SWARM2_EXTRA_COMBAT_IDS.has(w?.id) || FAMILY_MOVE_COMBAT_IDS.has(w?.id);
  const realChargerReach = rawFamily === 'charger' && w?.id ? TARGET_CHARGER_REAL_REACH[w.id] : 0;
  const effNavRange = w?.id === 's3-blaster-short'
    ? 8.0
    : (rawFamily === 'brush' || rawFamily === 'roller')
          ? (Number.isFinite(w?.range) && w.range > 0 ? w.range : (rawFamily === 'brush' ? 8.6 : 9.5))
          : (realChargerReach > 0 ? Math.max(ctx.range, realChargerReach) : ctx.range);
  const dyVal = Number.isFinite(ctx.dy)
    ? ctx.dy
    : (actor?.pos && Number.isFinite(typeof brain._trackedTarget === 'function' ? brain._trackedTarget()?.pos?.y : brain.target?.pos?.y)
        ? (typeof brain._trackedTarget === 'function' ? brain._trackedTarget()?.pos?.y : brain.target?.pos?.y) - actor.pos.y
        : 0);
  const canHoldHighGround =
    dyVal <= -0.9 &&
    (rawFamily === 'charger' || rawFamily === 'splatling' || rawFamily === 'stringer' || rawFamily === 'blaster' ||
     w?.id === 's3-slosher-washtub' || w?.id === 's3-shooter-heavy');
  const allowElevationOverride = Math.abs(dyVal) < 0.9 || canHoldHighGround;
  // Anchor chargers watching a lane (target just broke LOS) own their movement so
  // navigation does not walk them toward the last seen spot (see bot-ai-charger.mjs).
  // Cache the edge check once for the Tri controller and movement ownership.
  ctx.triNearWater = w?.id === 's3-stringer-normal'
    ? Boolean(typeof brain._nearWater === 'function' && brain._nearWater(actor, 1.6)) : undefined;
  const managedInCombat = (isManagedCombat && allowElevationOverride && ctx.enemyVisible && ctx.dist <= effNavRange * 1.05) ||
    (ctx.triNearWater === false && allowElevationOverride && ctx.enemyVisible && triStringerDirectLane(brain, actor, ctx.dist) && ctx.dist < 24) ||
    (ctx.triNearWater === false && allowElevationOverride && triStringerLaneWatchWanted(brain, actor, ctx)) ||
    (rawFamily === 'charger' && chargerAnchorHoldWanted(brain, actor, ctx));

  // The navigation owner has already checked floor, clearance and LOS.
  // Keep navigation's route in `move` when off-direct or elevated (always when enemy dy >= 0.9),
  // while still letting the weapon's dedicated AI own firing, charge timing, canopy, and pitch.
  const navOwnsMove =
    !managedInCombat && (
      Boolean(brain.path && brain.pi < brain.path.length && brain._combatDirectTarget !== brain.target) ||
      Math.abs(dyVal) >= 0.9
    );
  ctx.preserveMove = navOwnsMove;
  let dispatchMove = move;
  if (navOwnsMove && move) {
    _scratchMove.x = move.x; _scratchMove.y = move.y; _scratchMove.z = move.z;
    dispatchMove = _scratchMove;
  }
  let res = null;
  switch (rawFamily) {
    case 'charger':   res = applyChargerCombat(brain, G, actor, dt, dispatchMove, ctx); break;
    case 'blaster':   res = applyBlasterCombat(brain, G, actor, dt, dispatchMove, ctx); break;
    case 'roller':    res = applyRollerCombat(brain, G, actor, dt, dispatchMove, ctx); break;
    case 'stringer':  res = applyStringerCombat(brain, G, actor, dt, dispatchMove, ctx); break;
    case 'splatana':  res = applySplatanaCombat(brain, G, actor, dt, dispatchMove, ctx); break;
    case 'brush':     res = applyBrushCombat(brain, G, actor, dt, dispatchMove, ctx); break;
    case 'splatling': res = applySplatlingCombat(brain, G, actor, dt, dispatchMove, ctx); break;
    case 'brella':    res = applyBrellaCombat(brain, G, actor, dt, dispatchMove, ctx); break;
    case 'slosher':   res = applySlosherCombat(brain, G, actor, dt, dispatchMove, ctx); break;
    default:          clampMoveInsideAlliedBubbler(actor, move, ctx); return null;
  }
  if (navOwnsMove && move && rawFamily === 'splatana' && ctx.suppressSplatanaForwardStep) {
    suppressForwardStepPreserveDir(move, ctx.suppressSplatanaAimYaw);
  }
  if (navOwnsMove && !isManagedCombat && move && (rawFamily === 'charger' || rawFamily === 'splatling' || rawFamily === 'stringer') &&
      ctx.enemyVisible && (wr.charging || wr.streaming) && ctx.dist <= ctx.range * 1.15) {
    move.multiplyScalar(0.35);
  }
  clampMoveInsideAlliedBubbler(actor, move, ctx);
  return res;
}
