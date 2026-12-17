import { captureNav, followNav, strafe, noteSighting, recentSighting, registerBotSpecialReset, skipsSpecialGrates, turfSpecialPaintPoint, clearTurfSpecialPoint, rememberTurfSpecialPoint, committedTurfSpecialPoint } from './bot-special-movement.mjs';
import { KRAKEN_MOVEMENT, reefsliderRawSpeed } from './all-specials.mjs';

// INKWAVE AI heuristics in world units. These decision ranges are not retail
// weapon statistics; the admitted Actor inputs retain all attack/physics owners.
const IDS = new Set(['krakenRoyale', 'ultraStamp', 'reefslider', 'tripleSplashdown', 'slam']);
const EPS = 1e-8;
const LOG_097 = Math.log(.97);
const CACHE_TTL = 0.08;
const CACHE_POS_SQ = 0.35 * 0.35;
const _rushEnd = { x: 0, y: 0, z: 0 };
const _facing = { x: 0, y: 0, z: 0 };
const _safeDir = { x: 0, y: 0, z: 0 };
const _safePt = { x: 0, y: 0, z: 0 };
const KRAKEN_ESCAPE_ANGLES = Object.freeze([Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, 3 * Math.PI / 4, -3 * Math.PI / 4, Math.PI]);
function findSafeKrakenPoint(ctx, length = 11) {
  const baseYaw = Number.isFinite(ctx.actor.aimYaw) ? ctx.actor.aimYaw : (Number.isFinite(ctx.actor.yaw) ? ctx.actor.yaw : 0);
  for (let i = 0; i < KRAKEN_ESCAPE_ANGLES.length; i++) {
    const yaw = baseYaw + KRAKEN_ESCAPE_ANGLES[i];
    _safeDir.x = Math.sin(yaw); _safeDir.y = 0; _safeDir.z = Math.cos(yaw);
    if (safeRush(ctx, _safeDir, length)) {
      _safePt.x = ctx.actor.pos.x + _safeDir.x * 8;
      _safePt.y = ctx.actor.pos.y;
      _safePt.z = ctx.actor.pos.z + _safeDir.z * 8;
      return _safePt;
    }
  }
  return null;
}
const stop = ctx => ctx.move?.set?.(0, 0, 0);
const seen = ctx => !!(ctx.enemy?.alive && ctx.enemy.team !== ctx.actor.team && ctx.visible);
const finiteDir = d => !!d && Number.isFinite(d.x) && Number.isFinite(d.z);
const remaining = (ctx, st) => Number.isFinite(st?.duration) && Number.isFinite(st?.t) ? st.duration - st.t : Infinity;
function quiet(ctx) {
  const it = ctx.intent;
  it.fire = it.sub = it.jump = it.squid = it.special = false;
}
function aimEnemy(ctx, tolerance = .16) {
  if (!ctx.enemy?.pos) return false;
  ctx.aimAt(ctx.enemy.pos, { height: .7 });
  return ctx.isAimed(tolerance);
}
function rushPoint(ctx, direction, length) {
  const pos = ctx.actor.pos;
  const dy = Number.isFinite(direction.y) ? direction.y : 0;
  _rushEnd.x = pos.x + direction.x * length;
  _rushEnd.y = pos.y + dy * length;
  _rushEnd.z = pos.z + direction.z * length;
  return _rushEnd;
}
const _rushCache = new WeakMap();
registerBotSpecialReset(actor => { if (actor) _rushCache.delete(actor); });
function safeRush(ctx, direction, length, stepSize = 0.6, halfWidth = .65) {
  if (!finiteDir(direction) || !Number.isFinite(length) || length <= 0) return false;
  const magnitude = Math.hypot(direction.x, direction.z);
  if (!Number.isFinite(magnitude) || magnitude < .5 || ctx.actor.climbing) return false;
  if (!ctx.actor.grounded) {
    // During a committed Reefslider dash, descending a step can briefly
    // break contact. Recheck the floor under the rider AND the full rail,
    // never reuse a grounded verdict or relax admission for a new rush.
    if (ctx.special !== 'reefslider' || ctx.actor._s3AllSpecialState?.phase !== 'dash') return false;
    const p = ctx.actor.pos;
    const y = ctx.world?.level?.groundHeight?.(p.x, p.z, p.y + .1);
    if (!Number.isFinite(y) || y < -1.45 || y < p.y - .55) return false;
    return ctx.safePath(rushPoint(ctx, direction, length / magnitude), Infinity, halfWidth, stepSize);
  }
  const ux = direction.x / magnitude, uz = direction.z / magnitude;
  const now = ctx.world?.time ?? ctx.world?.match?.time;
  const ap = ctx.actor.pos;
  const skipGrates = skipsSpecialGrates(ctx);
  let rc = _rushCache.get(ctx.actor);
  if (rc && rc.skipGrates === skipGrates && Number.isFinite(now) && now >= rc.t && now - rc.t < 0.08 &&
      rc.level === ctx.world?.level && rc.physics === ctx.world?.physics &&
      rc.len === length && rc.hw === halfWidth && rc.step === stepSize &&
      (ap.x - rc.ax) ** 2 + (ap.z - rc.az) ** 2 <= 0.0625 && Math.abs(ap.y - rc.ay) <= 0.2 &&
      ux * rc.ux + uz * rc.uz >= 0.985) {
    return rc.ok;
  }
  const end = rushPoint(ctx, direction, length / magnitude);
  const ok = ctx.safePath(end, Infinity, halfWidth, stepSize);
  if (Number.isFinite(now)) {
    if (!rc) { rc = {}; _rushCache.set(ctx.actor, rc); }
    rc.t = now; rc.level = ctx.world?.level; rc.physics = ctx.world?.physics; rc.skipGrates = skipGrates;
    rc.len = length; rc.hw = halfWidth; rc.step = stepSize;
    rc.ax = ap.x; rc.ay = ap.y; rc.az = ap.z; rc.ux = ux; rc.uz = uz; rc.ok = ok;
  }
  return ok;
}
function facing(ctx) {
  const yaw = Number.isFinite(ctx.actor.aimYaw) ? ctx.actor.aimYaw : (Number.isFinite(ctx.actor.yaw) ? ctx.actor.yaw : 0);
  _facing.x = Math.sin(yaw);
  _facing.y = 0;
  _facing.z = Math.cos(yaw);
  return _facing;
}
// No visible target: chase the last-seen point briefly, then keep moving on
// the brain's own navigation (objective / ink) instead of idling in place.
function roam(ctx, scale = 1, keepAim = false) {
  const point = recentSighting(ctx, 2.5);
  if (point && Math.hypot(point.x - ctx.actor.pos.x, point.z - ctx.actor.pos.z) > 1.5 &&
      Math.abs(point.y - ctx.actor.pos.y) <= 2 && ctx.moveToward(point, scale)) {
    if (!keepAim) ctx.aimAt(point, { height: .7 });
    return true;
  }
  return !!followNav(ctx, scale, { steerLook: !keepAim });
}
function activate(ctx) {
  quiet(ctx); stop(ctx); ctx.intent.special = true;
}
function hop(ctx, cooldown) {
  if (!ctx.actor.grounded || ctx.actor.climbing || ctx.memory.meleeHop > 0) return false;
  if (ctx.brain?._nearWater?.(ctx.actor, 1.2)) return false;
  ctx.intent.jump = true;
  ctx.memory.meleeHop = cooldown;
  return true;
}
function kraken(ctx) {
  const { actor, intent, memory } = ctx;
  const st = actor._s3AllSpecialState;
  const target = seen(ctx);
  if (!ctx.state) {
    if (!target || ctx.distance > 13 || Math.abs(ctx.height) > 2 || !actor.grounded) return;
    if (!aimEnemy(ctx) || !actor.specialReady?.()) return;
    if (ctx.distance > 2.8 && (Math.abs(ctx.height) > .8 || !safeRush(ctx, facing(ctx), 12))) return;
    if (ctx.distance <= 2.8 && ctx.brain?._nearWater?.(actor, 1.2)) return;
    activate(ctx); return;
  }
  stop(ctx);
  if (!st || st.phase === 'startup' || st.phase === 'finish' || !Number.isFinite(st.t) || st.t < 1 - EPS) return;
  if (st.phase === 'dash') { memory.krakenHoldLost = 0; return; } // The native released dash owns its heading.
  const near = target && ctx.distance <= 2.8 && Math.abs(ctx.height) <= 1.5;
  const chargeMin = st.phase === 'charge' ? 2.2 : 2.8;
  const chargeTarget = target && ctx.distance > chargeMin && ctx.distance <= 13 && Math.abs(ctx.height) <= .8;
  const enoughTime = remaining(ctx, st) > KRAKEN_MOVEMENT.chargeTime + KRAKEN_MOVEMENT.dashTime + .15;
  if (target) aimEnemy(ctx, .12);
  if (st.phase === 'charge') {
    const ready = Number.isFinite(st.chargeT) && st.chargeT + EPS >= KRAKEN_MOVEMENT.chargeTime;
    const rushSafe = ready ? safeRush(ctx, facing(ctx), 11) : safeRush(ctx, facing(ctx), 10.5);
    const clear = chargeTarget && ctx.isAimed(.12) && rushSafe;
    if (!ready) {
      memory.krakenHoldLost = 0;
      intent.fire = clear && enoughTime;
      if (!intent.fire) roam(ctx, .9);
      return;
    }
    if (clear && remaining(ctx, st) > KRAKEN_MOVEMENT.dashTime + .15) {
      memory.krakenHoldLost = 0;
      intent.fire = false;
      return;
    }
    memory.krakenHoldLost = (Number.isFinite(memory.krakenHoldLost) ? memory.krakenHoldLost : 0) + ctx.dt;
    if (memory.krakenHoldLost < .65 && !(near && !rushSafe)) {
      intent.fire = true;
      if (target && !ctx.moveToward(ctx.enemy.pos, .8)) strafe(ctx, ctx.enemy.pos, .8);
      return;
    }
    if (rushSafe && remaining(ctx, st) > KRAKEN_MOVEMENT.dashTime + .15) {
      memory.krakenHoldLost = 0;
      intent.fire = false;
    } else if (remaining(ctx, st) > KRAKEN_MOVEMENT.dashTime + .15) {
      // Never force-dash into an unsafe heading; turn toward a verified safe direction first.
      const escapePt = findSafeKrakenPoint(ctx, 11);
      if (escapePt) {
        ctx.aimAt(escapePt, { height: .7 });
        if (ctx.isAimed(.18) && safeRush(ctx, facing(ctx), 11)) {
          memory.krakenHoldLost = 0;
          intent.fire = false;
          return;
        }
      }
      intent.fire = true;
      if (target) { if (!ctx.moveToward(ctx.enemy.pos, .7)) strafe(ctx, ctx.enemy.pos, .7); }
      else roam(ctx, .9, Boolean(escapePt));
    } else {
      intent.fire = true;
      if (target) { if (!ctx.moveToward(ctx.enemy.pos, .7)) strafe(ctx, ctx.enemy.pos, .7); }
      else roam(ctx, .9);
    }
    return;
  }
  memory.krakenHoldLost = 0;
  if (near && remaining(ctx, st) > .2) {
    hop(ctx, .28);
    if (ctx.distance > .6 && !ctx.moveToward(ctx.enemy.pos, .85)) strafe(ctx, ctx.enemy.pos, .75);
  } else if (chargeTarget && enoughTime && ctx.isAimed(.12) && safeRush(ctx, facing(ctx), 12)) {
    intent.fire = true;
  } else if (target && ctx.distance > 2.8) {
    if (!ctx.moveToward(ctx.enemy.pos) && !strafe(ctx, ctx.enemy.pos)) roam(ctx);
  } else if (!target) {
    // A Kraken that sits motionless for its whole duration is the most
    // unnatural possible use; keep swimming toward the fight.
    roam(ctx);
  }
  memory.meleeMode = near ? 'jump' : intent.fire ? 'charge' : target ? 'approach' : 'roam';
}
// Match the existing UltraStamp source flight (51WU/s, +10.2Y, gravity
// 46.8WU/s², .97 horizontal retention per source frame). The low arc aims
// at the body after the native throw windup; it grants no projectile effects.
function aimStampThrow(ctx, state) {
  const { actor, enemy, memory, world } = ctx;
  if (!enemy?.pos) return false;
  const hasThrowAt = Number.isFinite(state?.throwAt) && Number.isFinite(state?.t);
  const delay = hasThrowAt ? Math.max(0, state.throwAt - state.t) : .7;
  const vx = Number.isFinite(enemy.vel?.x) ? enemy.vel.x : 0;
  const vz = Number.isFinite(enemy.vel?.z) ? enemy.vel.z : 0;
  const point = memory.stampThrowPoint ||= { x: 0, y: 0, z: 0 };
  const clock = Number.isFinite(ctx.time) ? 'ctx' : Number.isFinite(world?.time) ? 'world' : 'match';
  const now = clock === 'ctx' ? ctx.time : clock === 'world' ? world.time : world?.match?.time;
  // An explicit context clock belongs to the per-special memory, not a transient world wrapper.
  const clockOwner = clock === 'ctx' ? memory : clock === 'match' ? world?.match : world;
  const level = world?.level || null;
  const physics = world?.physics || null;
  const ap = actor.pos, ep = enemy.pos;
  let cache = memory._stampThrowCache;
  const age = clock === 'match' ? cache?.t - now : now - cache?.t;
  const step = clock === 'match' ? cache?.lastTime - now : now - cache?.lastTime;
  if (
    cache &&
    Number.isFinite(now) &&
    cache.clock === clock && cache.clockOwner === clockOwner &&
    age >= 0 && age < CACHE_TTL && step >= 0 &&
    cache.enemy === enemy &&
    cache.level === level &&
    cache.physics === physics &&
    cache.hasThrowAt === hasThrowAt &&
    Math.abs(delay - cache.delay) <= 0.04 &&
    Math.abs(vx - cache.vx) <= 0.35 &&
    Math.abs(vz - cache.vz) <= 0.35
  ) {
    const adx = ap.x - cache.ax, ady = ap.y - cache.ay, adz = ap.z - cache.az;
    const edx = ep.x - cache.ex, edy = ep.y - cache.ey, edz = ep.z - cache.ez;
    if (adx * adx + ady * ady + adz * adz <= CACHE_POS_SQ && edx * edx + edy * edy + edz * edz <= CACHE_POS_SQ) {
      cache.lastTime = now;
      point.x = cache.x;
      point.y = cache.y;
      point.z = cache.z;
      ctx.aimAt(point);
      return cache.valid && ctx.isAimed(.065);
    }
  }
  let lead = delay + (Number.isFinite(ctx.distance) ? ctx.distance : 0) / 40, pitch = 0, valid = false;
  for (let pass = 0; pass < 2; pass++) {
    point.x = ep.x + vx * lead;
    point.y = ep.y;
    point.z = ep.z + vz * lead;
    const distance = Math.hypot(point.x - ap.x, point.z - ap.z);
    let best = Infinity, flight = 0;
    for (let angle = -.8; angle <= .80001; angle += .015) {
      const factor = 1 - distance * .03 / (.85 * Math.cos(angle) * .97);
      if (!(factor > 0 && factor < 1)) continue;
      const frames = Math.log(factor) / LOG_097;
      if (frames > 108) continue;
      const y = ap.y + 1.1 + (51 * Math.sin(angle) + 10.2) * frames / 60 - .013 * frames * (frames + 1) / 2;
      const error = Math.abs(y - (ep.y + .7));
      if (error < best) { best = error; pitch = angle; flight = frames / 60; }
    }
    valid = best < .7; lead = delay + flight;
    point.y = ap.y + Math.tan(pitch) * distance;
  }
  if (Number.isFinite(now)) {
    if (!cache) cache = memory._stampThrowCache = {};
    cache.t = now; cache.lastTime = now; cache.clock = clock; cache.clockOwner = clockOwner; cache.level = level; cache.physics = physics; cache.enemy = enemy;
    cache.ax = ap.x; cache.ay = ap.y; cache.az = ap.z;
    cache.ex = ep.x; cache.ey = ep.y; cache.ez = ep.z;
    cache.vx = vx; cache.vz = vz; cache.hasThrowAt = hasThrowAt; cache.delay = delay;
    cache.valid = valid; cache.x = point.x; cache.y = point.y; cache.z = point.z;
  }
  // Native aimDirection subtracts the feet, while BotBrain constructs its
  // aimPoint from the eye. Request the actual emitter-basis point unchanged.
  ctx.aimAt(point);
  return valid && ctx.isAimed(.065);
}
const _detourPt = { x: 0, y: 0, z: 0 };
function stampDetour(ctx, scale = 1) {
  const { actor, move, memory, enemy } = ctx;
  if (!move?.set || !enemy?.pos || typeof ctx.safePath !== 'function') return strafe(ctx, enemy?.pos, scale);
  const dx = enemy.pos.x - actor.pos.x, dz = enemy.pos.z - actor.pos.z;
  const len = Math.hypot(dx, dz);
  if (!(len > 1e-4)) return strafe(ctx, enemy.pos, scale);
  const ux = dx / len, uz = dz / len;
  const pref = memory.stampDetourSide || memory.strafeSide || ((actor.slot & 1) ? -1 : 1);
  // Try pure tangent first, then slightly backed-off tangent so moving laterally around a wide wall does not curve back into the wall.
  for (const side of [pref, -pref]) {
    for (const back of [0, 0.45]) {
      const rx = -uz * side - ux * back, rz = ux * side - uz * back;
      const rl = Math.hypot(rx, rz);
      if (!(rl > 1e-4)) continue;
      const nx = rx / rl, nz = rz / rl;
      _detourPt.x = actor.pos.x + nx * 2.2; _detourPt.y = actor.pos.y; _detourPt.z = actor.pos.z + nz * 2.2;
      if (ctx.safePath(_detourPt, 1.5, .45, .85)) {
        memory.stampDetourSide = side;
        move.set(nx * scale, 0, nz * scale);
        return true;
      }
    }
  }
  return strafe(ctx, enemy.pos, scale);
}
function stamp(ctx, turfHint) {
  const { actor, intent, memory } = ctx;
  const st = actor._s3AllSpecialState;
  const target = seen(ctx) && Math.abs(ctx.height) <= 3;
  if (!ctx.state) {
    memory.stampDetourT = 0; memory.stampDetourSide = 0;
    // Ultra Stamp is a close-range push: activate when the hammer can reach
    // the target on foot, not at throwing range (the bot then only threw).
    if (target && ctx.distance <= 11 && Math.abs(ctx.height) <= 1.2 && actor.grounded &&
        actor.specialReady?.() && aimEnemy(ctx, .2) && safeRush(ctx, facing(ctx), Math.min(ctx.distance, 2.5))) activate(ctx);
    else if(turfHint&&!target&&actor.specialReady?.()&&!ctx.brain?._nearWater?.(actor,1.5)) {
      const point=turfSpecialPaintPoint(ctx,3,5,12,4);
      if(point){ctx.aimAt(point,{height:1.1});if(ctx.isAimed(.2)&&safeRush(ctx,facing(ctx),5))activate(ctx);}
    }
    return;
  }
  stop(ctx);
  if (!st || !Number.isFinite(st.t) || st.t + EPS < 17 / 60) return;
  if (st.throwAt !== undefined) { if (target) aimStampThrow(ctx, st); return; }
  // Once the sub release has queued a throw the action owner keeps its 42F
  // startup. A second timer-driven pulse would only corrupt its held input.
  if (st.phase === 'throw') return;
  if (memory.stampReleased && st.t > (memory.stampReleasedAt ?? -Infinity) + EPS) {
    memory.stampReleased = false;
  }
  if (!target) {
    // Releasing a previously held throw would launch blindly. Keep holding
    // while roaming until a visible target returns or the hold timeout expires.
    if (memory.stampAimThrow) {
      memory.stampAimHoldT = (Number.isFinite(memory.stampAimHoldT) ? memory.stampAimHoldT : 0) + ctx.dt;
      if (memory.stampAimHoldT >= 1.5) {
        intent.sub = false; memory.stampAimThrow = false; memory.stampAimHoldT = 0;
        memory.stampReleased = true; memory.stampReleasedAt = st.t;
        return;
      }
      intent.sub = true; roam(ctx, .6); return;
    }
    // Keep stamping forward on the way back to the fight when clear ahead,
    // without driving into an immediate wall.
    if (roam(ctx) && !ctx.brain?._nearWater?.(actor, 1.5) && safeRush(ctx, facing(ctx), 2.0, .5, .45)) intent.fire = true;
    return;
  }
  const throwRange = ctx.distance >= 3 && ctx.distance <= 24 && Math.abs(ctx.height) <= 3;
  const timeLow = remaining(ctx, st) < 1.35;
  if (throwRange && !timeLow && ctx.distance > 4) {
    if (Math.abs(ctx.height) > 1.2) {
      memory.stampReachable = false;
    } else if (actor.grounded && !actor.climbing) {
      const nextProbe = memory.stampReachAt ?? -Infinity;
      if (st.t >= nextProbe) {
        memory.stampReachAt = st.t + .15;
        memory.stampReachable = ctx.safePath(ctx.enemy.pos, Math.min(ctx.distance, 2.5), .45, .85);
      }
    }
    memory.stampUnreachT = memory.stampReachable === false ? (memory.stampUnreachT || 0) + ctx.dt : 0;
  } else {
    memory.stampReachable = true;
    memory.stampUnreachT = 0;
  }
  const shouldThrow = throwRange && (timeLow || (ctx.distance > 4 && (memory.stampUnreachT || 0) >= .35));
  const aimed = shouldThrow || memory.stampAimThrow || memory.stampReleased
    ? aimStampThrow(ctx, st)
    : (aimEnemy(ctx, .2) || (st.stampHolding && ctx.isAimed(.6)));
  if (memory.stampAimThrow) {
    memory.stampAimHoldT = (Number.isFinite(memory.stampAimHoldT) ? memory.stampAimHoldT : 0) + ctx.dt;
    if ((aimed && throwRange) || memory.stampAimHoldT >= 1.2) {
      intent.sub = false; memory.stampAimThrow = false; memory.stampAimHoldT = 0; memory.stampReleased = true;
      memory.stampReleasedAt = st.t;
    } else {
      intent.sub = true;
      if (ctx.distance > 24) ctx.moveToward(ctx.enemy.pos, .6);
      else if (ctx.distance < 3 && !ctx.moveToward(ctx.enemy.pos, -.6)) strafe(ctx, ctx.enemy.pos, .6);
      else if (!strafe(ctx, ctx.enemy.pos, .55)) roam(ctx, .5);
    }
    return;
  }
  memory.stampAimHoldT = 0;
  if (memory.stampReleased) return;
  if (shouldThrow && aimed) {
    intent.sub = true; memory.stampAimThrow = true; memory.stampAimHoldT = 0;
    if (!strafe(ctx, ctx.enemy.pos, .55)) roam(ctx, .5);
    return;
  }
  if (!aimed) {
    const canFwd = ctx.moveToward(ctx.enemy.pos, .8);
    if (canFwd && st.stampHolding && !shouldThrow && !ctx.brain?._nearWater?.(actor, 1.5)) intent.fire = true;
    else if (!canFwd) {
      intent.fire = false;
      if (!stampDetour(ctx, .9)) roam(ctx, .8);
    }
    return;
  }
  const stampSafe = !ctx.brain?._nearWater?.(actor, 1.5);
  if (!stampSafe) {
    intent.fire = false;
    if (!strafe(ctx, ctx.enemy.pos, .8)) roam(ctx, .8);
    return;
  }
  if (memory.stampDetourT > 0) {
    memory.stampDetourT = Math.max(0, memory.stampDetourT - ctx.dt);
    if (ctx.safePath(ctx.enemy.pos, Math.min(ctx.distance, 3.2), .45, .85)) memory.stampDetourT = 0;
  }
  if (ctx.distance <= 2.4 && Math.abs(ctx.height) <= 2.5) {
    memory.stampDetourT = 0;
    intent.fire = true; hop(ctx, .6);
  } else if (!(memory.stampDetourT > 0) && ctx.moveToward(ctx.enemy.pos)) {
    intent.fire = true;
  } else {
    intent.fire = false;
    if (!(memory.stampDetourT > 0)) memory.stampDetourT = .75;
    if (!stampDetour(ctx, 1)) roam(ctx, .8);
  }
}
function reefBrakeDistance(raw) {
  let distance = 0;
  for (let i = 0; i < 16 && raw > 0; i++) { raw = reefsliderRawSpeed(raw, true); distance += raw; }
  return distance;
}
function reef(ctx, turfHint) {
  const { actor, intent } = ctx;
  const st = actor._s3AllSpecialState;
  const target = seen(ctx) && Math.abs(ctx.height) <= 2;
  if (!ctx.state) {
    clearTurfSpecialPoint(actor);
    if (!target && turfHint && actor.specialReady?.() && !ctx.brain?._nearWater?.(actor,1.5)) {
      const point=turfSpecialPaintPoint(ctx,3,6,16,5);
      if(point){ctx.aimAt(point,{height:1.1});if(ctx.isAimed(.1)&&safeRush(ctx,facing(ctx),16,.6,.85)){rememberTurfSpecialPoint(ctx,point);activate(ctx);}}
      return;
    }
    if (!target || ctx.distance < 4.5 || ctx.distance > 22 || !actor.grounded || !actor.specialReady?.()) return;
    if (!aimEnemy(ctx, .1)) return;
    if (safeRush(ctx, facing(ctx), Math.max(12.5, Math.min(16, ctx.distance + 1)), 0.6, 0.85)) activate(ctx);
    return;
  }
  stop(ctx);
  if (!st || st.phase === 'recovery' || st.phase === 'brake') return;
  if (st.phase === 'startup') {
    // Startup aim remains controllable; keep the committed safe rail rather
    // than inheriting the main weapon's paint sweep or last-seen enemy aim.
    if (finiteDir(st.direction)) ctx.aimAt(rushPoint(ctx, st.direction, 10), { height: 1.1 });
    return;
  }
  if (st.phase !== 'dash' || !Number.isFinite(st.dashT) || st.dashT + EPS < 15 / 60) return;
  if (!finiteDir(st.direction)) { intent.fire = true; return; }
  const brake = reefBrakeDistance(Number.isFinite(st.reefSpeedRaw) ? st.reefSpeedRaw : 0);
  const goal = committedTurfSpecialPoint(ctx) || (target ? ctx.enemy.pos : null);
  const dx = goal ? goal.x - actor.pos.x : 0;
  const dz = goal ? goal.z - actor.pos.z : 0;
  const ahead = dx * st.direction.x + dz * st.direction.z;
  const across = Math.abs(dx * st.direction.z - dz * st.direction.x);
  // Release was false throughout startup, so this is a real fire-down edge.
  // Stop early when the target is lost, passed, leaving the rail, or the
  // remaining braking route approaches an edge/wall. Native 15F gate applies.
  if (!goal || across > 7 || ahead <= brake + 4 || ctx.brain?._nearWater?.(actor, 2.0) || !safeRush(ctx, st.direction, brake + 3.5, 0.6)) intent.fire = true;
}
function splashdown(ctx, turfHint) {
  if (ctx.state) { stop(ctx); return; }
  const legacy = ctx.special === 'slam';
  if (!legacy && turfHint && !seen(ctx) && ctx.actor.specialReady?.() &&
      !ctx.brain?._nearWater?.(ctx.actor,1.5) && turfSpecialPaintPoint(ctx,2,0,0,5,true)) {
    activate(ctx); return;
  }
  const maxDist = legacy ? 4.5 : 7.5;
  if (!seen(ctx) || ctx.distance > maxDist || Math.abs(ctx.height) > (legacy ? 2 : 3)) return;
  if (!ctx.actor.grounded || !ctx.actor.specialReady?.()) return;
  if (ctx.brain?._nearWater?.(ctx.actor, 1.5)) return;
  const hp = Number.isFinite(ctx.actor.hp) ? ctx.actor.hp : 100;
  if (!legacy && hp < 45 && ctx.distance > 4.5) return;
  if (!legacy && typeof ctx.world?.physics?.los === 'function') {
    const p = ctx.actor.pos, e = ctx.enemy.pos;
    if (!ctx.world.physics.los({ x: p.x, y: p.y + 1.5, z: p.z }, { x: e.x, y: e.y + .7, z: e.z })) return;
  }
  if (aimEnemy(ctx, .16)) activate(ctx);
}
export function driveMeleeSpecial(ctx, turfHint = false) {
  if (!IDS.has(ctx.special)) return false;
  ctx.memory.meleeHop = Math.max(0, (Number.isFinite(ctx.memory.meleeHop) ? ctx.memory.meleeHop : 0) - ctx.dt);
  captureNav(ctx);
  if (ctx.state) quiet(ctx);
  noteSighting(ctx);
  if (ctx.special === 'krakenRoyale') kraken(ctx);
  else if (ctx.special === 'ultraStamp') stamp(ctx,turfHint);
  else if (ctx.special === 'reefslider') reef(ctx,turfHint);
  else splashdown(ctx,turfHint);
  return true;
}
