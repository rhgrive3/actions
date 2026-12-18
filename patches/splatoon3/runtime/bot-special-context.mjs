// INKWAVE policy helpers. Recognition, terrain and the admitted Actor inputs
// stay authoritative; this module never starts an effect or spends/refills ink.
import { resetBotSpecialMovement, skipsSpecialGrates } from './bot-special-movement.mjs';

const memories = new WeakMap();
const finitePoint = p => !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
const angleDifference = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const finite = (n, fallback = 0) => Number.isFinite(n) ? n : fallback;

export function resetBotSpecialMemory(actor) {
  if (!actor) return;
  memories.delete(actor);
  _moveTowardCache.delete(actor);
  if (typeof resetBotSpecialMovement === 'function') resetBotSpecialMovement(actor);
}

function bossEnemy(actor, target, brain, world) {
  const boss = world?.boss;
  if (!boss || boss.dead || target !== brain?.bTgt || target?.los !== true) return null;
  let pos;
  if (target.crab) {
    // A recycled perception record must not keep a dead/removed crablet alive.
    if (target.crab.dead || !boss.crabs?.values) return null;
    const crabs=boss.crabs, crab=target.crab, id=Object.getOwnPropertyDescriptor(crab,'id');
    // A native Map hit proves identity membership. A mismatched key or custom
    // collection still takes the original values path; never trust ID alone.
    const found=crabs instanceof Map && crabs.get===Map.prototype.get && id && Object.hasOwn(id,'value') && crabs.get(id.value)===crab;
    if(!found&&!Array.from(crabs.values()).includes(crab))return null;
    pos = { x: target.crab.x, y: target.crab.y + 0.35, z: target.crab.z };
  } else {
    if (!boss.visible || !target.shape?.active || !boss.model?.hitShapes?.includes(target.shape)) return null;
    pos = target.shape.pos;
  }
  return finitePoint(pos) ? { alive: true, team: 1 - actor.team, pos, vel: { x: 0, y: 0, z: 0 }, botBossTarget: target } : null;
}

// The internal inactive path needs validation and memory lifecycle only. Reuse
// the existing entry so an uncharged tick does not allocate a context snapshot.
export function prepareBotSpecialFrame(actor, intent, dt) {
  if (!actor?.alive || actor.remote || actor.isLocal || actor.isBot === false || !finitePoint(actor.pos)
    || !intent || !Number.isFinite(dt) || dt <= 0) {
    if (actor && !actor.alive) resetBotSpecialMemory(actor);
    return null;
  }
  const state = actor.specialActive || null;
  const special = actor.weapon?.special;
  let entry = memories.get(actor);
  if (!entry || entry.state !== state || entry.weapon !== actor.weapon || entry.weaponId !== actor.weaponId
    || entry.special !== special || entry.life !== actor.netLife) {
    entry = { state, weapon: actor.weapon, weaponId: actor.weaponId, special, life: actor.netLife,
      memory: { time: 0 } };
    memories.set(actor, entry);
  }
  const memory = entry.memory;
  if (state) memory.time += dt;
  else memory.time = 0;
  return entry;
}

function beginBotSpecialContext(actor, intent, dt, options, prepared) {
  const entry = prepared || prepareBotSpecialFrame(actor, intent, dt);
  if (!entry) return null;
  const { brain, world, move = intent.move } = options;
  const { special, state, memory } = entry;
  return { actor, intent, dt, special, state, memory, enemy: null, distance: Infinity, height: Infinity, visible: false,
    world, brain, move, handled: false, aimChanged: false,
    normalIntent: { fire: !!intent.fire, sub: !!intent.sub, jump: !!intent.jump, squid: !!intent.squid, booyah: !!intent.booyah },
    wantYaw: 0, wantPitch: 0, aimDistance: 0 };
}

// Internal dispatcher phase: validate and advance memory every tick, even when
// no special can be planned. Ordinary combat only consumes the control fields.
export function createBotSpecialFrame(actor, intent, dt, options = {}, prepared) {
  const ctx = beginBotSpecialContext(actor, intent, dt, options, prepared);
  if (!ctx) return null;
  const { brain } = ctx;
  const actualYaw = finite(brain?.aimYaw, finite(actor.aimYaw, finite(actor.yaw)));
  const actualPitch = finite(brain?.aimPitch, finite(actor.aimPitch));
  ctx.wantYaw = finite(options.wantYaw, actualYaw);
  ctx.wantPitch = finite(options.wantPitch, actualPitch);
  ctx.aimDistance = Math.max(0.1, finite(options.aimDistance, 6));
  return ctx;
}

// Only the internal dispatcher defers this phase. The public constructor below
// still returns the complete, current-tick perception and action helpers.
const _eye = { x: 0, y: 0, z: 0 };
const _losEye = { x: 0, y: 0, z: 0 };
const _targetEye = { x: 0, y: 0, z: 0 };
const _safeStart = { x: 0, y: 0, z: 0 };
const _safeEnd = { x: 0, y: 0, z: 0 };
const _retreatTarget = { x: 0, y: 0, z: 0 };
const _moveTowardCache = new WeakMap();
let _safeOrigin = null, _safeDown = null, _safeProbe = null, _safeSegHit = null;

export function completeBotSpecialContext(ctx, target, options = {}) {
  const { actor, state, world, brain, move, special } = ctx;

  // Recognition is the brain's own confirmed sighting (seeTimer > 1: the latest perception tick saw
  // the target, as for lastSeenPos), checked before any read of the live position. seeTimer in (0, 1]
  // is only the memory after perception lost the target (submerged squid, out of awareness, behind
  // cover); the LOS ray below is not perception and must not revive a hidden target (anti-cheat;
  // trace audit blindTargetPosReadTicks).
  const confirmed = !!brain && brain.target === target && brain.seeTimer > 1 + 1e-9;
  let enemy = confirmed && target?.alive && target.team !== actor.team && finitePoint(target.pos)
    ? target : bossEnemy(actor, target, brain, world);
  const recognized = enemy?.botBossTarget ? true : confirmed;
  const eye = _eye;
  eye.x = actor.pos.x; eye.y = actor.pos.y + 1.1; eye.z = actor.pos.z;
  const losEye = _losEye;
  losEye.x = actor.pos.x; losEye.y = actor.pos.y + 1.3; losEye.z = actor.pos.z;
  let visible = false;
  if (enemy && recognized && typeof world?.physics?.los === 'function') {
    const ep = enemy.pos;
    _targetEye.x = ep.x;
    _targetEye.y = ep.y + (enemy.botBossTarget ? 0 : enemy.form === 'squid' ? 0.3 : 1.0);
    _targetEye.z = ep.z;
    visible = world.physics.los(losEye, _targetEye) === true;
  }
  // Do not expose a live position after recognition or line of sight is lost.
  if (!visible) enemy = null;
  const distance = enemy ? Math.hypot(enemy.pos.x - actor.pos.x, enemy.pos.z - actor.pos.z) : Infinity;
  const height = enemy ? enemy.pos.y - actor.pos.y : Infinity;
  // Native combat computes its desired look from the remembered Actor even
  // after LOS is lost. An active special must not inherit that live position;
  // hold the actual look unless its policy chooses a last-seen or world point.
  const kwState = actor._s3AllSpecialState?.id === 'killerWail' ? actor._s3AllSpecialState : state;
  const kwT = Number.isFinite(kwState?.t) ? kwState.t : (Number.isFinite(state?.t) ? state.t : 0);
  const kwUnlocked = special === 'killerWail' && state?.id === 'killerWail' && kwT + 1e-8 >= 40 / 60 && (kwState?.beams || 0) >= 3;
  const nonCombatMode = brain?.mode === 'paint' || brain?.mode === 'refill' || brain?.mode === 'ranked';
  const zipReady = special === 'zipcaster' && state?.id === 'zipcaster'
    && (actor._s3AllSpecialState?.id === 'zipcaster' ? actor._s3AllSpecialState.phase : state.phase) === 'ready';
  const holdLook = !!state && !visible && !((kwUnlocked || zipReady) && nonCombatMode);
  const actualYaw = finite(brain?.aimYaw, finite(actor.aimYaw, finite(actor.yaw)));
  const actualPitch = finite(brain?.aimPitch, finite(actor.aimPitch));
  const previousDistance = finitePoint(actor.aimPoint) ? Math.hypot(actor.aimPoint.x - eye.x,
    actor.aimPoint.y - eye.y, actor.aimPoint.z - eye.z) : 6;
  ctx.enemy = enemy; ctx.distance = distance; ctx.height = height; ctx.visible = visible;
  ctx.wantYaw = holdLook ? actualYaw : finite(options.wantYaw, actualYaw);
  ctx.wantPitch = holdLook ? actualPitch : finite(options.wantPitch, actualPitch);
  ctx.aimDistance = Math.max(0.1, holdLook ? previousDistance : finite(options.aimDistance, 6));

  ctx.aimAt = (point, { height: lift = 0, lead = 0 } = {}) => {
    if (!finitePoint(point)) return false;
    const velocity = point === enemy?.pos ? enemy.vel : null;
    const ahead = Math.max(0, Math.min(2, finite(lead)));
    const dx = point.x + finite(velocity?.x) * ahead - eye.x;
    const dy = point.y + finite(lift) + finite(velocity?.y) * ahead - eye.y;
    const dz = point.z + finite(velocity?.z) * ahead - eye.z;
    ctx.wantYaw = Math.atan2(dx, dz);
    ctx.wantPitch = Math.max(-1.1, Math.min(1, Math.atan2(dy, Math.hypot(dx, dz))));
    ctx.aimDistance = Math.max(0.1, Math.hypot(dx, dy, dz));
    ctx.aimChanged = true;
    return true;
  };
  ctx.isAimed = (tolerance = 0.13) => {
    const yaw = finite(brain?.aimYaw, finite(actor.aimYaw, finite(actor.yaw)));
    const pitch = finite(brain?.aimPitch, finite(actor.aimPitch));
    return Math.hypot(angleDifference(yaw, ctx.wantYaw), pitch - ctx.wantPitch) <= tolerance;
  };
  if (enemy) {
    const sy = ctx.wantYaw, sp = ctx.wantPitch, sd = ctx.aimDistance;
    ctx.aimAt(enemy.pos, { height: enemy.botBossTarget ? 0 : 0.85 });
    ctx.aligned = ctx.isAimed();
    ctx.wantYaw = sy; ctx.wantPitch = sp; ctx.aimDistance = sd;
    ctx.aimChanged = false;
  } else ctx.aligned = false;

  ctx.safePath = (point, maxDistance = Infinity, halfWidth = 0.34, stepSize = 0.45) => {
    if (!finitePoint(point) || typeof world?.level?.groundHeight !== 'function'
      || typeof world?.physics?.los !== 'function' || !(maxDistance > 0)) return false;
    const dx = point.x - actor.pos.x, dz = point.z - actor.pos.z, length = Math.hypot(dx, dz);
    const reach = Math.min(length, maxDistance);
    if (reach < 1e-5) return true;
    const step = Math.max(0.45, finite(stepSize, 0.45));
    const ux = dx / length, uz = dz / length, samples = Math.max(1, Math.ceil(reach / step));
    const stepDist = reach / samples;
    const maxDrop = Math.min(0.75, stepDist * 1.15);
    const maxRise = Math.min(0.55, stepDist * 0.85);
    const width = Math.max(0, Math.min(1, finite(halfWidth, 0.34)));
    let ground = actor.pos.y;
    const start = _safeStart, end = _safeEnd;
    const skipGrates = skipsSpecialGrates(ctx);
    let origin = null, down = null, probe = null;
    if (skipGrates && typeof actor.pos.clone === 'function') {
      if (!_safeOrigin || _safeOrigin.constructor !== actor.pos.constructor) {
        _safeOrigin = actor.pos.clone();
        _safeDown = _safeOrigin.clone().set(0, -1, 0);
        _safeProbe = { point: _safeOrigin.clone(), normal: _safeOrigin.clone(), hit: false };
      }
      origin = _safeOrigin; down = _safeDown; probe = _safeProbe;
    }
    const hasSegment = typeof world.physics.segment === 'function';
    const nativeSegCoversLos = hasSegment && world.physics.los?.name === 'los';
    if (hasSegment && (!_safeSegHit || (typeof actor.pos.clone === 'function' && _safeSegHit.point.constructor !== actor.pos.constructor))) {
      const mkVec = () => typeof actor.pos.clone === 'function' ? actor.pos.clone() : { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }, copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; } };
      _safeSegHit = { hit: false, dist: Infinity, point: mkVec(), normal: mkVec(), face: -1, block: -1, u: 0, v: 0 };
    }
    let prevTravel = 0, flatGround = true;
    const flatHeights = [];
    for (let i = 1; i <= samples; i++) {
      const travel = reach * i / samples;
      const prevGround = ground;
      const wasFlat = flatGround;
      for (let s = 0; s < 3; s++) {
        const side = s === 0 ? 0 : s === 1 ? -width : width;
        const x = actor.pos.x + ux * travel - uz * side;
        const z = actor.pos.z + uz * travel + ux * side;
        let y;
        if (skipGrates) {
          if (!probe || typeof world.physics.raycast !== 'function') return false;
          origin.set(x, ground + 0.85, z);
          probe.hit = false;
          world.physics.raycast(origin, down, 1.65, probe, true);
          y = probe.hit && probe.normal.y >= 0.68 ? probe.point.y : -Infinity;
        } else y = world.level.groundHeight(x, z, ground + 0.85);
        const dropLim = side === 0 ? maxDrop : Math.max(maxDrop, Math.min(0.55, width * 1.15));
        const riseLim = side === 0 ? maxRise : Math.max(maxRise, Math.min(0.35, width * 0.85));
        if (!Number.isFinite(y) || y < -1.45 || y < ground - dropLim || y > ground + riseLim) return false;
        if (side === 0) {
          if (Math.abs(y - actor.pos.y) > 0.15) flatGround = false;
          ground = y;
        }
      }
      if (wasFlat && !flatGround && prevTravel > 0) {
        // Replay the deferred flat prefix before the first sloped segment.
        let prefixY = actor.pos.y;
        for (let j = 0; j < flatHeights.length; j++) {
          const a = reach * j / samples, b = reach * (j + 1) / samples;
          const nextY = flatHeights[j];
          for (let s = 0; s < 3; s++) {
            const side = s === 0 ? 0 : s === 1 ? -width : width;
            start.x = actor.pos.x + ux * a - uz * side; start.y = prefixY + 0.38; start.z = actor.pos.z + uz * a + ux * side;
            end.x = actor.pos.x + ux * b - uz * side; end.y = nextY + 0.38; end.z = actor.pos.z + uz * b + ux * side;
            if (!nativeSegCoversLos && !world.physics.los(start, end)) return false;
            if (hasSegment) { _safeSegHit.hit = false; _safeSegHit.dist = Infinity; if (world.physics.segment(start, end, _safeSegHit, false, true)?.hit) return false; }
          }
          prefixY = nextY;
        }
      }
      if (flatGround) flatHeights.push(ground);
      if (!flatGround) {
        for (let s = 0; s < 3; s++) {
          const side = s === 0 ? 0 : s === 1 ? -width : width;
          start.x = actor.pos.x + ux * prevTravel - uz * side; start.y = prevGround + 0.38; start.z = actor.pos.z + uz * prevTravel + ux * side;
          end.x = actor.pos.x + ux * travel - uz * side; end.y = ground + 0.38; end.z = actor.pos.z + uz * travel + ux * side;
          if (!nativeSegCoversLos && !world.physics.los(start, end)) return false;
          if (hasSegment) { _safeSegHit.hit = false; _safeSegHit.dist = Infinity; if (world.physics.segment(start, end, _safeSegHit, false, true)?.hit) return false; }
        }
      }
      prevTravel = travel;
    }
    if (flatGround) {
      for (let s = 0; s < 3; s++) {
        const side = s === 0 ? 0 : s === 1 ? -width : width;
        start.x = actor.pos.x - uz * side; start.y = actor.pos.y + 0.38; start.z = actor.pos.z + ux * side;
        end.x = actor.pos.x + ux * reach - uz * side; end.y = ground + 0.38; end.z = actor.pos.z + uz * reach + ux * side;
        if (!nativeSegCoversLos && !world.physics.los(start, end)) return false;
        if (hasSegment) { _safeSegHit.hit = false; _safeSegHit.dist = Infinity; if (world.physics.segment(start, end, _safeSegHit, false, true)?.hit) return false; }
      }
    }
    return true;
  };
  ctx.moveToward = (point = enemy?.pos, scale = 1) => {
    if (!move?.set || !finitePoint(point) || !Number.isFinite(scale)) return false;
    const dx = point.x - actor.pos.x, dz = point.z - actor.pos.z, length = Math.hypot(dx, dz);
    let direction = point;
    if (scale < 0) {
      _retreatTarget.x = actor.pos.x - dx; _retreatTarget.y = actor.pos.y; _retreatTarget.z = actor.pos.z - dz;
      direction = _retreatTarget;
    }
    if (length < 1e-5) { move.set(0, 0, 0); return false; }
    const ux = (direction.x - actor.pos.x) / length, uz = (direction.z - actor.pos.z) / length;
    const now = world?.time ?? world?.match?.time;
    const skipGrates = skipsSpecialGrates(ctx);
    let mc = _moveTowardCache.get(actor);
    let ok = false;
    if (mc && Number.isFinite(now) && now >= mc.t && now - mc.t < 0.08 &&
        mc.level === world?.level && mc.physics === world?.physics && mc.sp === special && mc.skipGrates === skipGrates &&
        (actor.pos.x - mc.ax) ** 2 + (actor.pos.z - mc.az) ** 2 <= 0.0625 &&
        Math.abs(actor.pos.y - mc.ay) <= 0.2 && ux * mc.ux + uz * mc.uz >= 0.985) {
      ok = mc.ok;
    } else {
      ok = ctx.safePath(direction, 1.2) || ctx.safePath(direction, 0.65);
      if (Number.isFinite(now)) {
        if (!mc) { mc = {}; _moveTowardCache.set(actor, mc); }
        mc.t = now; mc.level = world?.level; mc.physics = world?.physics; mc.sp = special; mc.skipGrates = skipGrates;
        mc.ax = actor.pos.x; mc.ay = actor.pos.y; mc.az = actor.pos.z;
        mc.ux = ux; mc.uz = uz; mc.ok = ok;
      }
    }
    if (!ok) { move.set(0, 0, 0); return false; }
    const amount = Math.max(-1, Math.min(1, scale));
    move.set(dx / length * amount, 0, dz / length * amount);
    return true;
  };
  return ctx;
}

export function createBotSpecialContext(actor, intent, dt, target, options = {}) {
  const ctx = beginBotSpecialContext(actor, intent, dt, options);
  return ctx ? completeBotSpecialContext(ctx, target, options) : null;
}
