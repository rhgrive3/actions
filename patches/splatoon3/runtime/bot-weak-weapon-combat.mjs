// Weak-weapon Bot combat AI improvements (2026-11-25).
// Strictly leaves strong families ('shooter', 'dualies') untouched.
// Delegates each of the 9 weapon families (45 individual weapons) to its
// dedicated O(1) zero-allocation module grounded in Splatoon 3 mechanics.
import { botRawWeaponFamily } from './bot-turf-paint.mjs';
import { specialAllowsMain } from './bot-special-movement.mjs';
import { applyChargerCombat } from './bot-ai-charger.mjs';
import { applyBlasterCombat } from './bot-ai-blaster.mjs';
import { applyRollerCombat } from './bot-ai-roller.mjs';
import { applyStringerCombat } from './bot-ai-stringer.mjs';
import { applySplatanaCombat } from './bot-ai-splatana.mjs';
import { applyBrushCombat } from './bot-ai-brush.mjs';
import { applySplatlingCombat } from './bot-ai-splatling.mjs';
import { applyBrellaCombat } from './bot-ai-brella.mjs';
import { applySlosherCombat } from './bot-ai-slosher.mjs';
import { bigBubblerDomes, bigBubblerRemoteDomes } from './kit-big-bubbler.mjs';

const STRONG_FAMILIES = new Set(['shooter', 'dualies']);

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
  if (actor.alive === false || !specialAllowsMain(actor) || actor.superJumpState || actor.climbing) return null;
  const w = actor.weapon;
  const rawFamily = botRawWeaponFamily(w, ctx.family);
  if (STRONG_FAMILIES.has(rawFamily)) {
    clampMoveInsideAlliedBubbler(actor, move, ctx);
    return null;
  }

  const it = actor.intent;
  const wr = actor.weaponRunner;
  if (!it || !wr) return null;
  if (brain._bombAim || it.sub || wr.aimingSub) return null;
  if (!Number.isFinite(dt) || dt < 0 || !Number.isFinite(ctx.dist) || !Number.isFinite(ctx.range) || !Number.isFinite(ctx.inkFrac)) return null;

  // The navigation owner has already checked floor, clearance and LOS.
  // Keep navigation's route in `move` when off-direct or elevated, while still
  // letting the weapon's dedicated AI own firing, charge timing, canopy, and pitch.
  const navOwnsMove =
    Boolean(brain.path && brain.pi < brain.path.length && brain._combatDirectTarget !== brain.target) ||
    Boolean(brain.target?.pos && Math.abs(brain.target.pos.y - actor.pos.y) >= 0.9);
  ctx.preserveMove = navOwnsMove;
  ctx.retreatRequested = false;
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
  if (ctx.retreatRequested && ctx.enemyVisible && brain.mode === 'fight') {
    // The next tick's normal retreat navigation selects a safe own-ink route instead of chasing the target.
    brain.mode = 'retreat';
    brain.retreatT = 2.2;
    brain.repath = 0;
  }
  if (navOwnsMove && move && (rawFamily === 'charger' || rawFamily === 'splatling' || rawFamily === 'stringer') &&
      ctx.enemyVisible && (wr.charging || wr.streaming) && ctx.dist <= ctx.range * 1.15) {
    move.multiplyScalar(0.35);
  }
  clampMoveInsideAlliedBubbler(actor, move, ctx);
  return res;
}
