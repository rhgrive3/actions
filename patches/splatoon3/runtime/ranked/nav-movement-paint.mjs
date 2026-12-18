// Ranked navigation movement painting, squid swimming, and safe ink recovery.
// Pure runtime module (no THREE, DOM, or node:* dependencies).
// Uses only legal weapon-family controls and never mutates weapon parameters or brain.diff.
import { specialAllowsMain } from '../bot-special-movement.mjs';
import { BOT_FORM_HOLD } from '../bot-form-stability.mjs';
import {
  botApplyTurfPaintMechanics,
  botHasLoadedPencilRounds,
  botRawWeaponFamily,
  botRefillThresholds,
  botResolveProbeGroundY,
  botWeaponPaintProfile,
} from '../bot-turf-paint.mjs';

const UNHANDLED = Object.freeze({ handled: false });
// Fallback squid swim top speed when the caller does not pass the actor's effective
// one (ctx.swimTopSpeed: PLAYER.swimSpeed x weight/gear/flow multiplier).
const SWIM_SPEED = 11.8;
// guardWaterEdgeVelocity brakes (surfaces and reverses) at 2.2 m/s; a swim with water
// ahead is held below it whatever the weapon weight or gear.
const WATER_AHEAD_SWIM_CAP = 2.1;
// Farther than this from an objective handoff the approach is ordinary travel.
const OBJECTIVE_HANDOFF_SWIM_MIN = 6;
// Near water the bot used to surface and walk at walkFrac input (0.35 with water
// ahead, 1 during the latch). It now swims at that same speed: returns the swim input
// scale, and records the walking input on the brain so guardWaterEdgeVelocity can
// restore it when it surfaces the bot without replacing the move.
function applyWaterSwimScale(brain, a, move, walkFrac, swimTop, nowT, cap) {
  const walk = finite(a.weaponRunner?.moveSpeed?.(), 6);
  const top = finite(swimTop, SWIM_SPEED) > 0.5 ? finite(swimTop, SWIM_SPEED) : SWIM_SPEED;
  const k = clamp(Math.min(walkFrac * walk, cap) / top, 0.05, walkFrac);
  move.set?.(move.x * k, 0, move.z * k);
  brain._rkNavWaterSwimRescale = { t: nowT, r: walkFrac / k };
}
const _probeScratch = { own: 0, enemy: 0, empty: 1, n: 0 };
const STRINGER_TRANSIT_CAP = 0.20;
const _transitPaintOpts = {
  currentWantYaw: 0,
  currentWantPitch: -0.14,
  rankedMode: true,
  rankedLayer: 2,
  suppressStrafe: true,
  preserveAim: false,
  forcePaintLatch: false,
  stringerTransitCap: STRINGER_TRANSIT_CAP,
};

const PROBE_TICK_INTERVAL = 6;
const PROBE_TIME_INTERVAL = 0.10;
const PROBE_MOVE_SQ = 1.2 * 1.2;
const PROBE_YAW_DIFF = 0.35;
const PROBE_RADIUS = 1.0;

const finite = (n, fallback = 0) => (Number.isFinite(n) ? n : fallback);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// A surfaced bot dives only if own ink also covers the ground just ahead. The
// forward probe looks 3.2-5.2 m out, so a scrap of own ink underfoot with a dry
// gap before the inked area ahead made the bot dive for a tick or two and
// surface again to paint the gap (squid/human flicker, 2026-12-12).
export const SWIM_ENTRY_PROBE_DIST = 1.2;
export const SWIM_ENTRY_PROBE_RADIUS = 0.6;
export const SWIM_ENTRY_MIN_OWN = 0.6;
const _entryScratch = { own: 0, enemy: 0, empty: 1, n: 0 };
const ENTRY_PROBE_MOVE_SQ = 0.3 * 0.3;
// Returns 'own', 'dry' (dry or enemy ink) or 'none' (no turf cells). Cached like the
// forward probe, but re-sampled after 0.3 m (the forward probe: 1.2 m), a turn,
// PROBE_TIME_INTERVAL or a change of the ground underfoot.
export function ownInkJustAhead(brain, actor, G, moveYaw) {
  const paint = G?.paint;
  if (!paint || typeof paint.regionStats !== 'function' || !actor?.pos) return 'own';
  const c = brain._rkNavEntryProbe || (brain._rkNavEntryProbe = { paint: null, team: -1, x: NaN, z: NaN, yaw: NaN, t: -9, g: -1, ok: 'own' });
  const nowT = Number.isFinite(brain.t) ? brain.t : (Number.isFinite(G?.time) ? G.time : 0);
  const dx = actor.pos.x - c.x, dz = actor.pos.z - c.z;
  const fresh = c.paint === paint && c.team === actor.team && c.g === actor.groundTeam
    && dx * dx + dz * dz <= ENTRY_PROBE_MOVE_SQ && Math.abs(angleDiff(c.yaw, moveYaw)) <= PROBE_YAW_DIFF
    && nowT >= c.t && nowT - c.t < PROBE_TIME_INTERVAL;
  if (fresh) return c.ok;
  const nx = actor.pos.x + Math.sin(moveYaw) * SWIM_ENTRY_PROBE_DIST;
  const nz = actor.pos.z + Math.cos(moveYaw) * SWIM_ENTRY_PROBE_DIST;
  const ny = botResolveProbeGroundY(G, nx, nz, actor.pos.y);
  const st = paint.regionStats(nx, ny, nz, SWIM_ENTRY_PROBE_RADIUS, actor.team, _entryScratch) || _entryScratch;
  c.paint = paint; c.team = actor.team; c.g = actor.groundTeam;
  c.x = actor.pos.x; c.z = actor.pos.z; c.yaw = moveYaw; c.t = nowT;
  // 'none': no turf cells there (water, a grate, uninkable floor), nothing to swim in.
  c.ok = !(finite(st.n, 0) > 0) ? 'none'
    : (finite(st.own, 0) >= SWIM_ENTRY_MIN_OWN && finite(st.enemy, 0) < 0.08) ? 'own' : 'dry';
  return c.ok;
}

function angleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function readyPress(actor) {
  const wr = actor?.weaponRunner;
  return (wr?.cooldown || 0) <= 1e-6 && !wr?.catalogState?.pending && !actor?._prevIntent?.fire;
}

function sampleForwardPaint(brain, actor, G, moveYaw, weaponRange) {
  let cache = brain._rkNavCache;
  if (!cache) {
    cache = brain._rkNavCache = {
      paint: null,
      team: -1,
      x: NaN,
      y: NaN,
      z: NaN,
      yaw: NaN,
      lastT: -9,
      ticks: PROBE_TICK_INTERVAL,
      prevGroundTeam: -1,
      fwdOwn: 0,
      fwdEnemy: 0,
      fwdN: 0,
    };
  }
  cache.ticks = (cache.ticks || 0) + 1;

  const paint = G?.paint;
  const hasRegionStats = Boolean(paint && typeof paint.regionStats === 'function' && actor?.pos);
  const onOwnInk = actor.grounded !== false && actor.groundTeam === 1 && !actor.ground?.grate;
  const onEnemyInk = actor.grounded !== false && actor.groundTeam === 2;

  if (!hasRegionStats) {
    cache.paint = paint || null;
    cache.team = actor.team;
    cache.prevGroundTeam = actor.groundTeam;
    cache.fwdOwn = onOwnInk ? 1 : 0;
    cache.fwdEnemy = onEnemyInk ? 1 : 0;
    cache.fwdN = 1;
    return cache;
  }

  const nowT = Number.isFinite(brain.t) ? brain.t : (Number.isFinite(G?.time) ? G.time : 0);
  const dx = actor.pos.x - cache.x;
  const dz = actor.pos.z - cache.z;
  const moved = !Number.isFinite(dx) || !Number.isFinite(dz) || (dx * dx + dz * dz > PROBE_MOVE_SQ);
  const turned = !Number.isFinite(cache.yaw) || Math.abs(angleDiff(cache.yaw, moveYaw)) > PROBE_YAW_DIFF;
  const timeDue = nowT < cache.lastT || (nowT - cache.lastT) >= PROBE_TIME_INTERVAL;
  const groundChanged = cache.prevGroundTeam !== actor.groundTeam;
  const invalidated = cache.paint !== paint || cache.team !== actor.team;

  if (invalidated || groundChanged || moved || turned || cache.ticks >= PROBE_TICK_INTERVAL || timeDue) {
    let probeDist = clamp(weaponRange * 0.42, 3.2, 5.2);
    const navNode = G?.nav?.nodes?.[brain.path?.[brain.pi]];
    if (navNode && Number.isFinite(navNode.x) && Number.isFinite(navNode.z)) {
      const wpDist = Math.hypot(navNode.x - actor.pos.x, navNode.z - actor.pos.z);
      if (wpDist > 0.5 && wpDist < probeDist) probeDist = Math.max(1.0, wpDist);
    }
    const nx = actor.pos.x + Math.sin(moveYaw) * probeDist;
    const nz = actor.pos.z + Math.cos(moveYaw) * probeDist;
    const ny = botResolveProbeGroundY(G, nx, nz, actor.pos.y);
    const st = paint.regionStats(nx, ny, nz, PROBE_RADIUS, actor.team, _probeScratch) || _probeScratch;

    cache.paint = paint;
    cache.team = actor.team;
    cache.x = actor.pos.x;
    cache.y = actor.pos.y;
    cache.z = actor.pos.z;
    cache.yaw = moveYaw;
    cache.lastT = nowT;
    cache.ticks = 0;
    cache.prevGroundTeam = actor.groundTeam;
    cache.fwdOwn = finite(st.own, 0);
    cache.fwdEnemy = finite(st.enemy, 0);
    cache.fwdN = finite(st.n, 0);
  }
  return cache;
}

function applyTransitChargeCap(actor, rawFamily) {
  const it = actor.intent;
  const wr = actor.weaponRunner;
  if (!wr) return;

  const actorName = actor.weapon?.sourceMainActor || actor.weapon?.catalogRecord?.sourceActor || '';
  if (rawFamily === 'charger') {
    if (actorName === 'WeaponChargerPencil' && (wr.catalogState?.rounds || 0) > 0) {
      it.fire = readyPress(actor);
      return;
    }
    if (wr.charging && (wr.charge || 0) >= 0.35) {
      it.fire = false;
    }
  } else if (rawFamily === 'splatling') {
    if (wr.streaming) {
      it.fire = false;
    } else if (wr.charging && (wr.charge || 0) >= 0.32) {
      it.fire = false;
    }
  } else if (rawFamily === 'stringer') {
    if (wr.charging && (wr.charge || 0) >= STRINGER_TRANSIT_CAP) {
      it.fire = false;
    }
  } else if (rawFamily === 'splatana') {
    if (wr.charging && (wr.charge || 0) >= 0.25) {
      it.fire = false;
    }
  }
}

function ensureLegalTransitFire(brain, actor, rawFamily, onEnemyInk, offOwnGround = false) {
  const it = actor.intent;
  const wr = actor.weaponRunner;
  const actorName = actor.weapon?.sourceMainActor || actor.weapon?.catalogRecord?.sourceActor || '';
  // Undercover's continuous trigger keeps its shield open through pellet
  // startup. A held input is not a new press; never synthesize a hold here.
  const keepShield = rawFamily === 'brella' && actorName === 'WeaponShelterCompact'
    && it.fire && actor._prevIntent?.fire && wr?.catalogState?.canopy;
  if (wr?.s3ReleaseHold || wr?.streaming || (wr?.catalogState?.pending && !keepShield)) {
    it.fire = false;
    return;
  }
  if (rawFamily === 'brella' && actorName !== 'WeaponShelterCompact') {
    it.fire = readyPress(actor);
    return;
  }
  if (rawFamily === 'brush') {
    // Brush-run (hold) across enemy ink; rapid flick taps on dry/unpainted ground.
    it.fire = onEnemyInk ? true : readyPress(actor);
    return;
  }
  if (rawFamily === 'charger') {
    if (actorName === 'WeaponChargerPencil' && (wr?.catalogState?.rounds || 0) > 0) {
      it.fire = readyPress(actor);
    } else if (wr?.charging) {
      it.fire = (wr.charge || 0) < 0.35;
    } else {
      it.fire = (wr?.cooldown || 0) <= 1e-6;
    }
    return;
  }
  if (rawFamily === 'splatling') {
    if (wr?.charging) {
      it.fire = (wr.charge || 0) < 0.32;
    } else {
      it.fire = (wr?.cooldown || 0) <= 1e-6;
    }
    return;
  }
  if (rawFamily === 'stringer' || rawFamily === 'splatana') {
    const cap = rawFamily === 'stringer' ? STRINGER_TRANSIT_CAP : 0.25;
    if (wr?.charging) {
      it.fire = (wr.charge || 0) < cap;
    } else {
      it.fire = readyPress(actor);
    }
    return;
  }
  if (rawFamily === 'roller') {
    if ((onEnemyInk || offOwnGround) && (wr?.rolling || readyPress(actor))) it.fire = true;
    return;
  }
  if (!it.fire && (wr?.cooldown || 0) <= 1e-6) {
    it.fire = true;
  }
}

/**
 * Resets ranked transit movement-paint latches and forward paint probe cache.
 * Call on death, duel handoff, or wall-climb takeover.
 */
export function clearRankedTransitLatches(brain) {
  if (!brain) return;
  brain._rkNavPaintLatch = false;
  brain._rkNavRefillLatch = false;
  brain._rkNavPrevState = 'none';
  brain._rkNavStateHoldUntil = 0;
  brain._rkNavBypassUntil = 0;
  brain._rkNavPaintStartT = 0;
  brain._rkNavWaterSlowUntil = 0;
  brain._rkNavWaterSurfaceUntil = 0;
  if (brain._rkNavEntryProbe) brain._rkNavEntryProbe.paint = null;
  if (brain._rkNavCache) {
    brain._rkNavCache.paint = null;
    brain._rkNavCache.team = -1;
    brain._rkNavCache.ticks = PROBE_TICK_INTERVAL;
    brain._rkNavCache.lastT = -9;
    brain._rkNavCache.prevGroundTeam = -1;
  }
}

/**
 * Evaluates and applies Ranked Transit locomotion (path painting, own-ink squid swimming,
 * and safe own-ink refill) when the bot is traveling toward a ranked objective.
 * Returns { handled: false } when Objective Active or protected states own control.
 */
export function applyRankedNavMovementPaint(brain, dt, move, target, goal, engine, frame, G, ctx = {}) {
  const a = brain?.a;
  const it = a?.intent;
  if (!brain || !a || !it || a.alive === false) return UNHANDLED;

  const action = typeof ctx.action === 'string' ? ctx.action : (typeof goal?.action === 'string' ? goal.action : 'paint');
  const horizontal = finite(ctx.horizontal, Infinity);
  const alreadyRiding = ctx.alreadyRiding === true;
  const rainmakerCarrier = ctx.rainmakerCarrier === true;
  const clamThrow = ctx.clamThrow || null;
  const towerHalfSize = finite(ctx.towerHalfSize, 1.4);
  const barrierLosClear = ctx.barrierLosClear === true;
  const weaponRange = Math.max(4, finite(ctx.weaponRange, finite(a.weapon?.range, 10)));

  // 1. Objective Active & Protected-State Guards (delegate untouched to Layer 0 / 1 / Zone Layer 2)
  if (
    rainmakerCarrier ||
    // The solver owns both clam types, elevation and pass obstructions.
    // An unreachable throw is still transit, even near the basket.
    (action === 'throw' && Boolean(clamThrow?.reachable)) ||
    a.climbing ||
    brain._rankedWallClimbActive ||
    a.superJumpState ||
    it.special ||
    !specialAllowsMain(a) ||
    alreadyRiding
  ) {
    if (a.climbing || brain._rankedWallClimbActive) clearRankedTransitLatches(brain);
    else brain._rkNavPrevState = 'none';
    return UNHANDLED;
  }

  // Tower Hop Guard: preserve full-speed approach & jump boarding near the tower deck.
  if (engine?.mode === 'tower' && action === 'ride' && horizontal <= towerHalfSize + 2.2) {
    brain._rkNavPrevState = 'none';
    return UNHANDLED;
  }

  if (action === 'barrier' && horizontal <= weaponRange * 0.92 && barrierLosClear) {
    brain._rkNavPrevState = 'none';
    return UNHANDLED;
  }

  // Splat Zones: keep existing 4-quadrant zone scan near/inside the zone (with 1.0m hysteresis band).
  const zoneCutoff = (brain._rkNavPrevState === 'swim' || brain._rkNavPrevState === 'paint') ? 6.5 : 7.5;
  if (action === 'paint' && horizontal <= zoneCutoff) {
    brain._rkNavPrevState = 'none';
    return UNHANDLED;
  }

  const preOnOwnInk = a.grounded !== false && a.groundTeam === 1 && !a.ground?.grate;
  const preOnEnemyInk = a.grounded !== false && a.groundTeam === 2;

  if (action === 'defend' && !ctx.evacuating && !preOnEnemyInk && horizontal <= Math.max(5.5, weaponRange * 0.75) && Boolean(goal?.aim)) {
    brain._rkNavPrevState = 'none';
    return UNHANDLED;
  }

  if (action === 'collect' && horizontal <= 3.2) {
    brain._rkNavPrevState = 'none';
    return UNHANDLED;
  }

  if (!move || !Number.isFinite(move.x) || !Number.isFinite(move.z)) return UNHANDLED;
  const moveHorizSq = move.x * move.x + move.z * move.z;
  if (moveHorizSq < 0.05 * 0.05) return UNHANDLED;

  // 2. Ranked Transit: sample underfoot (O(1)) + throttled single-point forward G.paint
  const moveYaw = Math.atan2(move.x, move.z);
  const inkFrac = clamp(finite(a.ink, 0) / 100, 0, 1);
  const onOwnInk = a.grounded !== false && a.groundTeam === 1 && !a.ground?.grate;
  const onEnemyInk = a.grounded !== false && a.groundTeam === 2;
  const cache = sampleForwardPaint(brain, a, G, moveYaw, weaponRange);

  const rawFamily = botRawWeaponFamily(a.weapon, a.weapon?.behaviorKind || a.weapon?.kind || 'shooter');
  const profile = botWeaponPaintProfile(a.weapon, rawFamily);
  const wr = a.weaponRunner || null;
  const refTh = botRefillThresholds(a.weapon, rawFamily);
  const refillEnter = Math.max(0.16, finite(refTh?.enterFrac, 0.16));
  const refillExit = clamp(Math.max(0.48, refillEnter + 0.30), 0.48, 0.62);

  const nowT = Number.isFinite(brain.t) ? brain.t : (Number.isFinite(G?.time) ? G.time : 0);
  const climbCdActive = finite(brain._accidentalClimbCd, 0) > 0;

  // Water-edge proximity check (both desired moveYaw and actual actor.vel inertia).
  let waterAhead = false;
  let airborneOverWater = false;
  if (typeof brain._wet === 'function' && typeof G?.level?.groundHeight === 'function' && a.pos) {
    const sx = Math.sin(moveYaw), sz = Math.cos(moveYaw);
    if (a.grounded === false) {
      airborneOverWater = brain._wet(a.pos.x, a.pos.z, a.pos.y)
        || brain._wet(a.pos.x + sx * 1.1, a.pos.z + sz * 1.1, a.pos.y);
    } else {
      waterAhead = brain._wet(a.pos.x + sx * 1.6, a.pos.z + sz * 1.6, a.pos.y)
        || brain._wet(a.pos.x + sx * 2.6, a.pos.z + sz * 2.6, a.pos.y);
      if (!waterAhead && a.vel) {
        const vx = finite(a.vel.x, 0), vz = finite(a.vel.z, 0);
        const spd = Math.hypot(vx, vz);
        if (spd >= 2.0) {
          const ux = vx / spd, uz = vz / spd;
          const vLook = clamp(spd * 0.28, 1.4, 3.2);
          waterAhead = brain._wet(a.pos.x + ux * (vLook * 0.6), a.pos.z + uz * (vLook * 0.6), a.pos.y)
            || brain._wet(a.pos.x + ux * vLook, a.pos.z + uz * vLook, a.pos.y);
        }
      }
    }
  }
  if (waterAhead) {
    brain._rkNavWaterSlowUntil = Math.max(finite(brain._rkNavWaterSlowUntil, 0), nowT + 0.50);
  }
  const waterSlowActive = waterAhead || nowT < finite(brain._rkNavWaterSlowUntil, 0);

  // Plain travel (painting, defending) stays submerged near water at the old surfaced
  // walking speed. Within OBJECTIVE_HANDOFF_SWIM_MIN of an objective handoff (tower boarding, clam pickup/throw/carry, barrier
  // shots) keep surfacing there: their native follow-ups expect the kid form.
  const objectiveHandoff = action === 'ride' || action === 'collect' || action === 'throw' || action === 'carry' || action === 'barrier';
  // Surfaced by the water-edge velocity guard (nav-reachability.mjs) moments ago:
  // walk near water as before, rather than diving and being surfaced again.
  // Not while a hop is on its way: one steerRanked already asked for (ledge-stall
  // recovery, tower boarding; safety-checked there) or one a nav jump edge queued
  // (brain._needJump, turned into a jump by the base brain after this transit).
  // At the 0.35 walking input the hop falls short of the ledge and lands back on
  // the same floor, and dropping it leaves the bot pushing into the ledge. Such a
  // bot moves on as before the latch.
  // A jump steerRanked asked for itself (ledge-stall recovery, tower boarding) is
  // also kept, with the move input that reaches the ledge, by the refill and swim
  // branches below; the water-edge velocity guard still checks it afterwards.
  const presetHop = Boolean(it.jump);
  const hopPending = presetHop || Boolean(brain._needJump);
  const guardSurfaced = !hopPending && nowT < finite(brain._rkNavWaterSurfaceUntil, 0);
  const swimNearWater = (!objectiveHandoff || horizontal > OBJECTIVE_HANDOFF_SWIM_MIN) && !guardSurfaced;

  // 3. SAFE_REFILL: low ink on own ink -> submerge safely and recover (strict fire/squid exclusion).
  const isClamTempoAction = engine?.mode === 'clams' && (action === 'collect' || action === 'throw' || action === 'carry');
  if (onOwnInk && !climbCdActive && (inkFrac < refillEnter || (brain._rkNavRefillLatch && inkFrac < refillExit))) {
    brain._rkNavRefillLatch = true;
    brain._rkNavPaintLatch = false;
    it.fire = false;
    // Refilling needs the swim; near water the bot slows down instead of surfacing.
    it.squid = swimNearWater || !waterSlowActive;
    if (presetHop) {
      // Keep the hop and its move input (see presetHop).
    } else if (swimNearWater && waterSlowActive) {
      applyWaterSwimScale(brain, a, move, waterAhead ? 0.35 : 1, ctx.swimTopSpeed, nowT, waterAhead ? WATER_AHEAD_SWIM_CAP : Infinity);
    } else if (waterAhead && !hopPending) {
      // Surfaced (objective handoff, or just surfaced by the water-edge guard): walk slowly, as in the swim branch.
      move.set?.(move.x * 0.35, 0, move.z * 0.35);
    }
    const enemyStopThresh = action === 'collect' ? 0.35 : 0.15;
    if (cache.fwdN > 0 && (cache.fwdEnemy >= enemyStopThresh || (!isClamTempoAction && cache.fwdOwn < 0.45) || (isClamTempoAction && cache.fwdOwn < 0.45 && inkFrac <= 0.04))) {
      move.set?.(0, 0, 0);
    }

    brain._rkNavPrevState = 'refill';
    brain._rkNavStateHoldUntil = nowT + 0.35;
    return { handled: true, wantYaw: moveYaw, wantPitch: -0.05 };
  }
  if (!onOwnInk || inkFrac >= refillExit) {
    brain._rkNavRefillLatch = false;
  }

  // 4. Evaluate transit paint need (zero-waste own-ink skip + airborne preservation + wide Schmitt + dwell-time).
  const airborne = a.grounded === false;
  const offOwnGround = !airborne && !onOwnInk;
  const alreadyOwnCorridor = onOwnInk && (cache.fwdN === 0 || (cache.fwdOwn >= 0.58 && cache.fwdEnemy < 0.08));
  const enterPaint = offOwnGround || (cache.fwdN > 0 && ((airborne ? false : cache.fwdOwn < 0.18) || cache.fwdEnemy >= (airborne ? 0.25 : 0.18)));
  const stayPaint = Boolean(brain._rkNavPaintLatch) && (offOwnGround || (cache.fwdN > 0 && ((airborne ? false : cache.fwdOwn < 0.58) || cache.fwdEnemy >= (airborne ? 0.25 : 0.08))));
  let needTransitPaint = alreadyOwnCorridor ? false : (enterPaint || stayPaint);
  // Diving from the surface onto a scrap of own ink: paint the gap ahead instead.
  // Already swimming: keep swimming up to the edge of own ink, and surface there,
  // not as soon as the far probe first sees dry or enemy ink.
  // While swimming on own ink the ground just ahead decides alone: the far probe
  // can already be past a dry band that the bot has yet to reach.
  // Nothing to swim in just ahead (water, a grate, uninkable floor): a surfaced bot
  // does not dive there, and a swimming bot leaves it to the far probe.
  const swimming = a.form === 'squid' && brain._rkNavPrevState === 'swim';
  let blockSwimEntry = false;
  let dryJustAhead = false;
  if (onOwnInk && swimming) {
    const near = ownInkJustAhead(brain, a, G, moveYaw);
    if (near !== 'none') needTransitPaint = dryJustAhead = near === 'dry';
  } else if (!needTransitPaint && onOwnInk && a.form !== 'squid') {
    const near = ownInkJustAhead(brain, a, G, moveYaw);
    if (near === 'none') blockSwimEntry = true;
    else if (near === 'dry' && inkFrac > 0.08) needTransitPaint = true;
    else if (near === 'dry') blockSwimEntry = true;
  }

  // R-PEN's paid rounds fire on release and are discarded on a dive. An
  // already inked lane doesn't warrant either, even during the paint dwell.
  // An evacuation still needs the fast swim more than the remaining rounds.
  const loadedTransit = onOwnInk && !needTransitPaint && (wr?.catalogState?.rounds || 0) > 0
    && botHasLoadedPencilRounds(a);
  const minShotInkFrac = Math.min(0.25, Math.max(0.02, finite(refTh?.shotCost, 0.03) + 0.01));
  const minPaintInk = Math.max(onEnemyInk ? 0.03 : 0.08, minShotInkFrac);
  const inHoldWindow = nowT < finite(brain._rkNavStateHoldUntil, 0);
  const paintElapsed = nowT - finite(brain._rkNavPaintStartT, 0);
  if (inHoldWindow && !loadedTransit) {
    if (brain._rkNavPrevState === 'paint' && (!alreadyOwnCorridor || paintElapsed < 0.28) && !airborne && inkFrac > minPaintInk) {
      needTransitPaint = true;
    } else if (brain._rkNavPrevState === 'swim' && (onOwnInk || airborne) && !onEnemyInk && !dryJustAhead && !(cache.fwdN > 0 && cache.fwdEnemy >= 0.25)) {
      needTransitPaint = false;
    }
  }
  brain._rkNavPaintLatch = needTransitPaint;

  const holdingCharge = Boolean(
    wr && (wr.charging || wr.streaming || wr.s3ReleaseHold || wr.catalogState?.pending
      || ((wr.catalogState?.rounds || 0) > 0 && !(loadedTransit && ctx.evacuating)))
  );

  // Dualies jump-edge guard: suppress transit fire right before/during a jump so tryDodge never fires off cliffs.
  let nearJumpEdge = false;
  if (rawFamily === 'dualies' && G?.nav?.nodes && Array.isArray(brain.path) && brain.pi > 0 && brain.pi < brain.path.length) {
    const prevId = brain.path[brain.pi - 1];
    const nextId = brain.path[brain.pi];
    const prevNode = G.nav.nodes[prevId];
    const nextNode = G.nav.nodes[nextId];
    if (nextNode) {
      const isJumpEdge = typeof G.nav.edgeType === 'function'
        ? G.nav.edgeType(prevId, nextId) === 'jump'
        : prevNode?.nb?.find(nb => nb.to === nextId)?.type === 'jump';
      if (isJumpEdge && Math.hypot(nextNode.x - a.pos.x, nextNode.z - a.pos.z) < 2.2) {
        nearJumpEdge = true;
      }
    }
  }
  const dualiesJumpSuppress = rawFamily === 'dualies' && (it.jump || brain._needJump || nearJumpEdge);

  // A dive that has just started is finished before the bot surfaces to paint
  // (the form hold of bot-form-stability.mjs, which a fire intent bypasses), so
  // a travel decision flipping back within a few ticks does not pop it out.
  // Not on enemy ink, near water, while charging or after an accidental climb.
  const formAge = finite(a._s3BotForm?.t, Infinity);
  if (swimming && formAge < BOT_FORM_HOLD && (needTransitPaint || !onOwnInk) && !airborne
    && !onEnemyInk && !holdingCharge && !waterSlowActive && !climbCdActive && !brain._coolerPickupPending) {
    it.fire = false;
    it.squid = true;
    return { handled: true, wantYaw: moveYaw, wantPitch: -0.05 };
  }

  // 5. TRANSIT_SWIM: own ink underfoot & ahead (or airborne from swim), no active charge -> swim cleanly.
  if ((onOwnInk || (airborne && !airborneOverWater && brain._rkNavPrevState === 'swim'))
    && !needTransitPaint && !blockSwimEntry && !holdingCharge && !brain._coolerPickupPending && !climbCdActive) {
    it.fire = false;
    // Water ahead: keep swimming at the speed the surfaced bot used to walk there
    // (0.35 input) instead of walking on own ink; during the 0.5 s latch after the
    // water leaves the probes, at the full walking speed.
    it.squid = swimNearWater || !waterSlowActive;
    if (presetHop) {
      // Keep the hop and its move input (see presetHop).
    } else if (waterAhead) {
      it.jump = false;
      if (swimNearWater) applyWaterSwimScale(brain, a, move, 0.35, ctx.swimTopSpeed, nowT, WATER_AHEAD_SWIM_CAP);
      else move.set?.(move.x * 0.35, 0, move.z * 0.35);
    } else if (swimNearWater && waterSlowActive) {
      applyWaterSwimScale(brain, a, move, 1, ctx.swimTopSpeed, nowT, Infinity);
    }
    if (brain._rkNavPrevState !== 'swim' || a.form !== 'squid') {
      brain._rkNavStateHoldUntil = Math.max(finite(brain._rkNavStateHoldUntil, 0), nowT + 0.40);
    }
    brain._rkNavPrevState = 'swim';
    return { handled: true, wantYaw: moveYaw, wantPitch: -0.05 };
  }

  // 5b. Own ink underfoot but nothing to swim in just ahead (see blockSwimEntry):
  // walk across, slowly with water ahead, as the surfaced swim branch does.
  // Preserve loaded R-PEN rounds in transit: neither start a new press nor
  // release an existing one into an already-painted lane. Actual target
  // and required paint branches own firing edges.
  if (loadedTransit || (blockSwimEntry && !needTransitPaint && !holdingCharge)) {
    it.fire = loadedTransit && Boolean(wr.catalogState.pressed ?? a._prevIntent?.fire);
    it.squid = false;
    // A hop on its way keeps the walking speed and the jump (see hopPending).
    if (waterAhead && !hopPending) move.set?.(move.x * 0.35, 0, move.z * 0.35);
    brain._rkNavPrevState = 'walk';
    return { handled: true, wantYaw: moveYaw, wantPitch: -0.05 };
  }

  if (dualiesJumpSuppress) {
    it.fire = false;
    it.squid = false;
    brain._rkNavPrevState = 'jump_suppress';
    return { handled: true, wantYaw: moveYaw, wantPitch: -0.05 };
  }

  // 6. TRANSIT_PAINT: unpainted/enemy underfoot or ahead with ink available -> weapon-legal path painting.
  if ((needTransitPaint || holdingCharge) && inkFrac > minPaintInk) {
    let targetYaw = moveYaw;
    let targetPitch = Number.isFinite(profile?.pitch) ? profile.pitch : -0.14;
    if (onEnemyInk) targetPitch = Math.min(targetPitch, -0.28);

    it.squid = false;
    brain._turfPaintLatch = needTransitPaint;
    brain._turfPaintNeedPaint = needTransitPaint;
    brain._turfPaintPitchReady = true;
    brain._turfPaintValidated = needTransitPaint;

    _transitPaintOpts.currentWantYaw = targetYaw;
    _transitPaintOpts.currentWantPitch = targetPitch;
    _transitPaintOpts.rankedMode = true;
    _transitPaintOpts.rankedLayer = 2;
    _transitPaintOpts.suppressStrafe = true;
    _transitPaintOpts.preserveAim = false;
    _transitPaintOpts.forcePaintLatch = false;
    // The weapon controller and the final legal-fire edge must agree on
    // the release threshold. Otherwise a speculative release counts a
    // volley that the transit controller keeps charging.
    _transitPaintOpts.stringerTransitCap = needTransitPaint ? STRINGER_TRANSIT_CAP : null;

    // Like objective painting, transit replaces the speculative native paint pass.
    if (rawFamily === 'stringer') ctx.restoreStringerPaint?.(brain, a, ctx.savedStringerPaint);
    const mechAim = botApplyTurfPaintMechanics(brain, G, a, dt, move, true, moveYaw, inkFrac, _transitPaintOpts);
    // Prevent sub-module per-shot bypass spam during transit painting.
    a._s3BotFormIntentBypass = false;
    if (mechAim) {
      if (Number.isFinite(mechAim.wantYaw)) targetYaw = mechAim.wantYaw;
      if (Number.isFinite(mechAim.wantPitch)) targetPitch = mechAim.wantPitch;
    }
    // During minimum paint hold window, finish laying the runway instead of micro-diving between shots.
    if (brain._rkNavPrevState === 'paint' && inHoldWindow && it.squid && !alreadyOwnCorridor) {
      it.squid = false;
    }

    // Cap heavy charge weapons during transit so they paint a fast lane instead of stalling.
    applyTransitChargeCap(a, rawFamily);

    // If still needing paint and not actively swimming/refilling from mechanics, ensure legal fire edge.
    if (needTransitPaint && !it.squid) {
      ensureLegalTransitFire(brain, a, rawFamily, onEnemyInk, offOwnGround);
    }

    if (rawFamily === 'roller' && onEnemyInk && !it.fire && !it.squid) {
      return UNHANDLED;
    }

    // Strict mutual exclusion + require onOwnInk before allowing sub-module squid takeover.
    if (it.squid && onOwnInk && !needTransitPaint && !climbCdActive && !it.jump && !waterSlowActive) {
      it.fire = false;
      if (brain._rkNavPrevState !== 'swim') {
        brain._rkNavStateHoldUntil = nowT + 0.40;
      }
      brain._rkNavPrevState = 'swim';
    } else {
      it.squid = false;
      if (brain._rkNavPrevState !== 'paint') {
        brain._rkNavPaintStartT = nowT;
        brain._rkNavStateHoldUntil = nowT + 0.45;
      }
      brain._rkNavPrevState = 'paint';
    }

    const stringerPaintOwnsInput = rawFamily === 'stringer' && !it.squid &&
      !it.special && !it.sub && !wr?.aimingSub;
    if (stringerPaintOwnsInput && !wr?.charging && !wr?.catalogState?.pending && it.fire) {
      // Transit caps all Stringer draws at a short volley, including the
      // legal-fire fallback when the ordinary paint start gate declined.
      brain._stringerPaintShort = true;
      if (a.weapon?.sourceMainActor === 'WeaponStringerExplosion' || a.weapon?.id === 's3-stringer-explosion') {
        brain._stringerFullCommit = false;
      }
    }
    return { handled: true, wantYaw: targetYaw, wantPitch: targetPitch, stringerPaintOwnsInput };
  }

  // 7. Off own ink with very low ink (<= minPaintInk): never dry-ground squid; delegate to native fallback.
  it.fire = false;
  it.squid = false;
  brain._rkNavPrevState = 'low_ink';
  return UNHANDLED;
}
