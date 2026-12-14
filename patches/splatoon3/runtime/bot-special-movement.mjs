// INKWAVE bot movement helpers for active specials. They only write the
// admitted move vector through the context's own safe-path probe; they never
// start an effect. Kept outside bot-special-context.mjs so the context's
// observable shape and memory stay identical to its pinned parity baseline.
const navigation = new WeakMap();
const turfCommitments = new WeakMap();

// The activation context is rebuilt when a special begins. Carry only the
// already-admitted public paint coordinate across that boundary.
export function clearTurfSpecialPoint(actor) { turfCommitments.delete(actor); }
export function rememberTurfSpecialPoint(ctx, point) {
  const a = ctx.actor;
  turfCommitments.set(a, { point: {x:point.x,y:point.y,z:point.z}, special:ctx.special, weapon:a.weapon, weaponId:a.weaponId, life:a.netLife, state:null });
}
export function committedTurfSpecialPoint(ctx) {
  const a = ctx.actor, c = turfCommitments.get(a);
  if (!c) return null;
  if (!a.alive || !ctx.state || c.special!==ctx.special || c.weapon!==a.weapon || c.weaponId!==a.weaponId || c.life!==a.netLife || (c.state && c.state!==ctx.state)) {
    turfCommitments.delete(a); return null;
  }
  c.state = ctx.state;
  return c.point;
}
const moveCache = new WeakMap();
const _probe = { x: 0, y: 0, z: 0 };
const _look = { x: 0, y: 0, z: 0 };
const _lookOpts = { height: 0.7 };
const finite = (n, fallback = 0) => Number.isFinite(n) ? n : fallback;
const finitePoint = p => !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);

// Walk retries may run in the same tick as swim probes. Key both positive
// and negative movement results by the actual support policy used by safePath.
export function skipsSpecialGrates({ special, intent, actor, state }) {
  // These admissions immediately force kid form; probe the actual
  // post-activation support policy, not the preceding swim intent.
  if (!state && (special === 'reefslider' || special === 'ultraStamp' || special === 'bubbler')) return false;
  return special === 'krakenRoyale' || (special !== 'crabTank' && !!intent?.squid) || actor.form === 'squid';
}

// A turf hint is only actionable at a known, useful paint objective. It is
// never an opponent lookup and never substitutes for the category's safety
// checks. The caller supplies its own minimum action time and range.
const _turfSpecialStats = { n: 0, own: 0, enemy: 0, empty: 0 };
export function turfSpecialPaintPoint(ctx, minTime, minDistance, maxDistance, radius, local = false) {
  const { actor, brain, world } = ctx;
  const time = world?.match?.time ?? world?.timeLeft;
  if (!actor?.grounded || actor.climbing || brain?.target || ctx.enemy ||
      !Number.isFinite(time) || time < minTime || time > 30 || !finitePoint(actor.pos)) return null;
  const spawn = world?.level?.spawnPads?.[actor.team];
  if (finitePoint(spawn) && Math.hypot(spawn.x - actor.pos.x, spawn.z - actor.pos.z) < 9) return null;
  const point = local ? actor.pos : world?.nav?.nodes?.[brain?.goal];
  if (!finitePoint(point)) return null;
  const distance = Math.hypot(point.x - actor.pos.x, point.z - actor.pos.z);
  if (distance < minDistance || distance > maxDistance || Math.abs(point.y - actor.pos.y) > 2) return null;
  const ground = world?.level?.groundHeight?.(point.x, point.z, point.y + .6);
  if (!Number.isFinite(ground) || Math.abs(ground - point.y) > .5) return null;
  _turfSpecialStats.n = _turfSpecialStats.own = _turfSpecialStats.enemy = _turfSpecialStats.empty = 0;
  const stats = world?.paint?.regionStats?.(point.x, point.y, point.z, radius, actor.team, _turfSpecialStats);
  return stats?.n > 0 && Number.isFinite(stats.own) && stats.own < .72 ? point : null;
}

/** Returns true when no special blocks normal main-weapon usage (either no
 * special is active, Killer Wail 5.1 is past its 40F startup, or Zipcaster is
 * in its 'ready' ground/wall combat phase). */
export function specialAllowsMain(actor) {
  const sa = actor?.specialActive;
  if (!sa) return true;
  const id = sa.id;
  const st = actor._s3AllSpecialState?.id === id ? actor._s3AllSpecialState : sa;
  if (id === 'killerWail') {
    const t = Number.isFinite(st?.t) ? st.t : (Number.isFinite(sa.t) ? sa.t : 0);
    return t + 1e-8 >= 40 / 60;
  }
  if (id === 'zipcaster') {
    return (st?.phase ?? sa.phase) === 'ready';
  }
  return false;
}

/** Returns true when normal sub-weapon usage is allowed (no active special, or
 * Killer Wail 5.1 post-40F; Zipcaster uses sub for its grapple hook). */
export function specialAllowsSub(actor) {
  const sa = actor?.specialActive;
  if (!sa) return true;
  if (sa.id === 'killerWail') {
    const st = actor._s3AllSpecialState?.id === 'killerWail' ? actor._s3AllSpecialState : sa;
    const t = Number.isFinite(st?.t) ? st.t : (Number.isFinite(sa.t) ? sa.t : 0);
    return t + 1e-8 >= 40 / 60;
  }
  return false;
}

/** Record the brain's own navigation move (objective / last-seen pursuit)
 * for this tick, before a special policy clears it. */
export function captureNav(ctx) {
  const actor = ctx?.actor;
  if (!actor) return;
  let nav = navigation.get(actor);
  if (!nav) { nav = { ctx: null, x: 0, z: 0 }; navigation.set(actor, nav); }
  if (nav.ctx !== ctx) { nav.ctx = ctx; nav.x = finite(ctx.move?.x); nav.z = finite(ctx.move?.z); }
}

/** Follow that navigation instead of idling in place. */
export function followNav(ctx, scale = 1, { steerLook = true } = {}) {
  const { actor, move } = ctx || {};
  const nav = actor ? navigation.get(actor) : null;
  const length = nav && nav.ctx === ctx ? Math.hypot(nav.x, nav.z) : 0;
  if (!move?.set || !finitePoint(actor?.pos) || length < 0.1 || !Number.isFinite(scale) || !(scale > 0) || typeof ctx.safePath !== 'function') return false;
  const ux = nav.x / length, uz = nav.z / length;
  const now = ctx.world?.time ?? ctx.world?.match?.time;
  const skipGrates = skipsSpecialGrates(ctx);
  let mc = moveCache.get(actor);
  let canFollow = false;
  if (mc?.follow && Number.isFinite(now) && now >= mc.follow.t && now - mc.follow.t < 0.08 &&
      mc.follow.skipGrates === skipGrates && mc.follow.level === ctx.world?.level && mc.follow.physics === ctx.world?.physics &&
      (actor.pos.x - mc.follow.ax) ** 2 + (actor.pos.z - mc.follow.az) ** 2 <= 0.0625 &&
      Math.abs(actor.pos.y - mc.follow.ay) <= 0.2 && ux * mc.follow.ux + uz * mc.follow.uz >= 0.985) {
    canFollow = mc.follow.ok;
  } else {
    _probe.x = actor.pos.x + ux * 1.5; _probe.y = actor.pos.y; _probe.z = actor.pos.z + uz * 1.5;
    canFollow = ctx.safePath(_probe, 1.5);
    if (!canFollow) {
      _probe.x = actor.pos.x + ux * 0.75; _probe.y = actor.pos.y; _probe.z = actor.pos.z + uz * 0.75;
      canFollow = ctx.safePath(_probe, 0.75);
    }
    if (Number.isFinite(now)) {
      if (!mc) { mc = {}; moveCache.set(actor, mc); }
      const f = mc.follow || (mc.follow = {});
      f.t = now; f.skipGrates = skipGrates; f.level = ctx.world?.level; f.physics = ctx.world?.physics;
      f.ax = actor.pos.x; f.ay = actor.pos.y; f.az = actor.pos.z;
      f.ux = ux; f.uz = uz; f.ok = canFollow;
    }
  }
  if (!canFollow) return false;
  const amount = Math.max(0, Math.min(1, scale)) * Math.min(1, length);
  move.set(ux * amount, 0, uz * amount);
  // Steer look toward navigation direction when no enemy is visible so holdLook
  // does not freeze the bot's gaze while actively roaming.
  if (!ctx.enemy && !ctx.aimChanged && steerLook && typeof ctx.aimAt === 'function') {
    _look.x = actor.pos.x + ux * 6; _look.y = actor.pos.y; _look.z = actor.pos.z + uz * 6;
    ctx.aimAt(_look, _lookOpts);
  }
  return true;
}

/** Write a 4-unit ahead navigation target into `out` for flight specials. */
export function navDirection(ctx, out) {
  const { actor } = ctx || {};
  const nav = actor ? navigation.get(actor) : null;
  const length = nav && nav.ctx === ctx ? Math.hypot(nav.x, nav.z) : 0;
  if (!out || !finitePoint(actor?.pos) || length < 0.1) return false;
  out.set(actor.pos.x + nav.x / length * 4, actor.pos.y, actor.pos.z + nav.z / length * 4);
  return true;
}

/** Sidestep when the straight approach or retreat is blocked (wall, ledge or
 * water behind the bot) instead of standing still. Deterministic side. */
export function strafe(ctx, point = ctx?.enemy?.pos, scale = 1, probe = null) {
  const { actor, move, memory } = ctx || {};
  // Optional probe override (e.g. a stricter safePath+water policy): its
  // results are cached under a separate slot so a policy-specific verdict
  // can neither reuse nor poison the standard cache (ext G4). The override
  // is supplied explicitly instead of swapping ctx.safePath, whose identity
  // the cache does not key on.
  const probeSafePath = probe?.safePath || ctx?.safePath;
  const cacheSlot = probe?.key === 'dry' ? 'strafeDry' : 'strafe';
  if (!move?.set || !finitePoint(actor?.pos) || !finitePoint(point) || !Number.isFinite(scale) || typeof probeSafePath !== 'function') return false;
  const dx = point.x - actor.pos.x, dz = point.z - actor.pos.z, length = Math.hypot(dx, dz);
  if (!Number.isFinite(length) || length < 1e-5) return false;
  const preferred = memory?.strafeSide || ((finite(actor.slot, finite(actor.nid)) & 1) ? -1 : 1);
  const ux = dx / length, uz = dz / length;
  const now = ctx.world?.time ?? ctx.world?.match?.time;
  const skipGrates = skipsSpecialGrates(ctx);
  let mc = moveCache.get(actor);
  const cst = mc?.[cacheSlot];
  if (cst && Number.isFinite(now) && now >= cst.t && now - cst.t < 0.08 &&
      cst.skipGrates === skipGrates && cst.level === ctx.world?.level && cst.physics === ctx.world?.physics &&
      (actor.pos.x - cst.ax) ** 2 + (actor.pos.z - cst.az) ** 2 <= 0.0625 &&
      Math.abs(actor.pos.y - cst.ay) <= 0.2 && ux * cst.ux + uz * cst.uz >= 0.985 &&
      cst.pref === preferred) {
    if (!cst.ok) { move.set(0, 0, 0); return false; }
    const side = cst.side;
    const sx = -uz * side, sz = ux * side;
    if (memory) memory.strafeSide = side;
    const amount = Math.max(0, Math.min(1, scale));
    move.set(sx * amount, 0, sz * amount);
    return true;
  }
  for (let d = 0; d < 2; d++) {
    const dist = d === 0 ? 1.5 : 0.75;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? preferred : -preferred;
      const sx = -uz * side, sz = ux * side;
      _probe.x = actor.pos.x + sx * dist; _probe.y = actor.pos.y; _probe.z = actor.pos.z + sz * dist;
      if (!probeSafePath(_probe, dist)) continue;
      if (memory) memory.strafeSide = side;
      if (Number.isFinite(now)) {
        if (!mc) { mc = {}; moveCache.set(actor, mc); }
        const st = mc[cacheSlot] || (mc[cacheSlot] = {});
        st.t = now; st.skipGrates = skipGrates; st.level = ctx.world?.level; st.physics = ctx.world?.physics;
        st.ax = actor.pos.x; st.ay = actor.pos.y; st.az = actor.pos.z;
        st.ux = ux; st.uz = uz; st.pref = preferred; st.side = side; st.ok = true;
      }
      const amount = Math.max(0, Math.min(1, scale));
      move.set(sx * amount, 0, sz * amount);
      return true;
    }
  }
  if (Number.isFinite(now)) {
    if (!mc) { mc = {}; moveCache.set(actor, mc); }
    const st = mc[cacheSlot] || (mc[cacheSlot] = {});
    st.t = now; st.skipGrates = skipGrates; st.level = ctx.world?.level; st.physics = ctx.world?.physics;
    st.ax = actor.pos.x; st.ay = actor.pos.y; st.az = actor.pos.z;
    st.ux = ux; st.uz = uz; st.pref = preferred; st.side = 0; st.ok = false;
  }
  move.set(0, 0, 0);
  return false;
}

// Last confirmed sighting per bot. Special memory is replaced when the special
// activates, so a target seen on the activation tick would otherwise be
// forgotten immediately. Age advances on the bot's own special ticks and across
// uncharged gaps via world.time when available.
const sightings = new WeakMap();
export function noteSighting(ctx) {
  const actor = ctx?.actor;
  if (!actor) return;
  let s = sightings.get(actor);
  if (!s) { s = { x: 0, y: 0, z: 0, age: Infinity, life: actor.netLife, lastTime: NaN }; sightings.set(actor, s); }
  if (s.life !== actor.netLife) { s.age = Infinity; s.life = actor.netLife; s.lastTime = NaN; }
  const dt = Math.max(0, finite(ctx.dt));
  const now = ctx.world?.time;
  if (Number.isFinite(now)) {
    if (Number.isFinite(s.lastTime) && now < s.lastTime) s.age = Infinity;
    else if (Number.isFinite(s.lastTime) && now - s.lastTime > dt) s.age += now - s.lastTime;
    else s.age += dt;
    s.lastTime = now;
  } else {
    s.age += dt;
  }
  const e = ctx.visible === true ? ctx.enemy : null;
  if (e?.alive && e.team !== actor.team && finitePoint(e.pos)) {
    s.x = e.pos.x; s.y = e.pos.y; s.z = e.pos.z; s.age = 0;
  }
}
export function recentSighting(ctx, maxAge) {
  const s = ctx?.actor && sightings.get(ctx.actor);
  return s && s.age <= maxAge && s.life === ctx.actor.netLife ? s : null;
}

const resetHooks = new Set();
export function registerBotSpecialReset(fn) {
  if (typeof fn === 'function') resetHooks.add(fn);
}
export function resetBotSpecialMovement(actor) {
  if (!actor) return;
  navigation.delete(actor);
  turfCommitments.delete(actor);
  moveCache.delete(actor);
  sightings.delete(actor);
  for (const fn of resetHooks) fn(actor);
}
