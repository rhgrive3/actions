// Named wall-clock scopes for the full on-device measurement. Nothing here runs
// until that measurement asks for it, and restore() puts every function back.
// self = time in a scope without the scopes inside it, so self times add up.
const holder = (object, name) => { let o = object; while (o && !Object.hasOwn(o, name)) o = Object.getPrototypeOf(o); return o; };

export function createScopes(now) {
  const undo = [], missing = [], wrapped = new Set();
  let rows = {}, top = null;
  function run(label, fn, self, args) {
    const up = top, at = now(), node = top = { label, inner: 0, up };
    try { return fn.apply(self, args); }
    finally {
      const ms = now() - at, row = rows[label] ||= [0, 0, 0, 0];
      top = up; if (up) up.inner += ms;
      let nested = false;
      for (let n = up; n; n = n.up) if (n.label === label) { nested = true; break; }
      row[0] += ms - node.inner; row[2]++;
      if (!nested) { row[1] += ms; if (ms > row[3]) row[3] = ms; }
    }
  }
  return {
    missing, run,
    get current() { return top?.label ?? null; },
    /** Wrap `name` where it is defined, so one wrap covers every instance; `each` wraps every object by itself. */
    wrap(objects, name, label, each = false) {
      let found = false;
      for (const object of [objects].flat()) {
        const owner = object && (each ? object : holder(object, name));
        if (typeof owner?.[name] !== 'function') continue;
        found = true;
        const old = owner[name], own = Object.hasOwn(owner, name);
        if (!each && wrapped.has(old)) continue;
        const timed = Object.assign(function () { return run(label, old, this, arguments); }, old);
        try { owner[name] = timed; } catch { /* frozen */ }
        if (owner[name] !== timed) { found = false; continue; }
        wrapped.add(timed); undo.push(() => { if (owner[name] !== timed) return; if (own) owner[name] = old; else delete owner[name]; });
      }
      if (!found) missing.push(label);
    },
    /** { label: [self, total, calls, longest] } since the last take. */
    take() { const out = rows; rows = {}; return out; },
    restore() { while (undo.length) undo.pop()(); },
  };
}

/** What the match Worker spends a step on. Run inside the Worker. */
export function wrapSimulation(scopes, world) {
  const actors = world.match?.actors || [], bots = actors.map(a => a.bot).filter(Boolean);
  const of = key => actors.map(a => a[key]).filter(Boolean);
  for (const [objects, names] of [
    [bots, { update: 'bot', _perceive: 'bot.see', _steer: 'bot.steer', _pickPaintGoal: 'bot.goal', _pathTo: 'bot.pathTo', _edgeGuard: 'bot.edge' }],
    [world.nav, { path: 'nav.path', nearest: 'nav.nearest' }],
    [actors, { update: 'actor', _resolve: 'actor.collide', _probeGround: 'actor.ground', _surface: 'actor.surface', _updateClimb: 'actor.climb', _updateSpecial: 'actor.special' }],
    [of('weaponRunner'), { update: 'weapon' }], [of('character'), { update: 'pose' }],
    [world.projectiles, { update: 'shots', _step: 'shots.step', _impact: 'shots.impact', _updateBombs: 'shots.bombs', _updateClouds: 'shots.clouds', _updateBeams: 'shots.beams', _draw: 'shots.draw' }],
    [world.paint, { splat: 'paint.splat', advanceSimulation: 'paint.sim', flush: 'paint.flush', regionStats: 'paint.region', coverage: 'paint.coverage' }],
    [world.physics, { raycast: 'ray', los: 'ray.los', collideBody: 'collide.body', collideCapsule: 'collide.capsule', groundProbe: 'collide.ground' }],
    [world.level, { groundHeight: 'level.ground' }],
  ]) for (const [name, label] of Object.entries(names)) scopes.wrap(objects, name, label);
}

/** What one drawn frame spends the page thread on. */
export function wrapPresentation(scopes, world, game) {
  const actors = world.match?.actors || [], R = game.R;
  for (const [objects, names] of [
    [game, { _updateLocalLoops: 'audio.loops', _updateAmbience: 'audio.ambience' }],
    [world.match, { updateController: 'controls' }], [world.match?._simulationOwner, { advance: 'worker.send' }],
    [world.fx, { update: 'fx' }], [game.fxHooks, { update: 'fx.hooks' }], [game.screenfx, { update: 'fx.screen' }],
    [world.env, { update: 'env' }], [game.decor, { update: 'decor' }], [game.props, { update: 'props' }], [game.rig, { update: 'camera' }],
    [actors.map(a => a.character).filter(Boolean), { update: 'pose' }],
    [world.projectiles, { updateArc: 'shots.arc', _draw: 'shots.draw' }], [world.paint, { flush: 'paint.flush' }],
    [game.hud, { update: 'hud' }], [game.minimap, { update: 'minimap' }], [game.mobile, { update: 'buttons' }], [game.showcase, { update: 'showcase' }],
    [R, { render: 'draw' }], [R?.renderer?.shadowMap, { render: 'draw.shadow' }], [R?.renderer, { render: 'draw.scene' }],
    [world.audio, { update: 'audio' }],
  ]) for (const [name, label] of Object.entries(names)) scopes.wrap(objects, name, label);
  (R?.composer?.passes || []).forEach((pass, i) => scopes.wrap(pass, 'render', 'draw.pass' + i, true));
}

/** Every WebGL call by name, and each single call that took SLOW_CALL_MS or more. */
export const SLOW_CALL_MS = 4;
export function watchGl(gl, now, scope = () => null) {
  const calls = {}, slow = [], undo = [];
  const text = v => typeof v === 'number' ? String(v) : ArrayBuffer.isView(v) ? v.byteLength + 'B' : v == null ? '-' : typeof v === 'object' ? '{}' : String(v);
  const names = new Set();
  for (let o = gl; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const n of Object.getOwnPropertyNames(o)) names.add(n);
  for (const name of names) {
    if (name === 'constructor' || typeof gl[name] !== 'function') continue;
    const old = gl[name], own = Object.hasOwn(gl, name), row = calls[name] = [0, 0, 0];
    const timed = function () {
      const at = now();
      try { return old.apply(gl, arguments); }
      finally {
        const ms = now() - at;
        row[0]++; row[1] += ms; if (ms > row[2]) row[2] = ms;
        if (ms >= SLOW_CALL_MS && slow.length < 400) slow.push([ms, name, scope(), [...arguments].slice(0, 9).map(text).join(',').slice(0, 80)]);
      }
    };
    gl[name] = timed;
    undo.push(() => { if (gl[name] === timed) { if (own) gl[name] = old; else delete gl[name]; } });
  }
  return { calls, slow, restore() { while (undo.length) undo.pop()(); } };
}

/** The same arithmetic every time: it slows down only when the processor does. */
export function fixedWork(now, runs = 5) {
  const a = new Float64Array(1024), times = [];
  for (let k = 0; k < runs; k++) {
    const t = now();
    for (let i = 0; i < 1500000; i++) { const j = i & 1023; a[j] = a[(j + 7) & 1023] * .5 + Math.sqrt(i + j); }
    times.push(now() - t);
  }
  return times.sort((x, y) => x - y)[runs >> 1];
}
