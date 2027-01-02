// Named wall-clock scopes for the full on-device measurement. Nothing here runs
// until that measurement asks for it, and restore() puts every function back.
// self = time in a scope without the scopes inside it, so self times add up.
const holder = (object, name) => { let o = object; while (o && !Object.hasOwn(o, name)) o = Object.getPrototypeOf(o); return o; };

export function createScopes(now, onCall = null) {
  const undo = [], missing = [], wrapped = new Set();
  // A step can call raycast thousands of times. Reuse stack slots by
  // depth so timing a hot loop does not allocate one object per call.
  const stack = [];
  let depth = 0, rows = {}, top = null;
  function run(label, fn, self, args) {
    const up = top, at = now(), node = stack[depth++] ??= {};
    node.label = label; node.inner = 0; node.up = up; top = node;
    try { return fn.apply(self, args); }
    finally {
      const ms = now() - at, row = rows[label] ||= [0, 0, 0, 0];
      depth--; top = up; if (up) up.inner += ms;
      let nested = false;
      for (let n = up; n; n = n.up) if (n.label === label) { nested = true; break; }
      row[0] += ms - node.inner; row[2]++;
      if (!nested) { onCall?.(label, self, ms, up?.label); row[1] += ms; if (ms > row[3]) row[3] = ms; }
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
        const old = owner[name], own = Object.hasOwn(owner, name);
        if (!each && wrapped.has(old)) { found = true; continue; }
        const timed = Object.assign(function () { return run(label, old, this, arguments); }, old);
        // Native physics checks this marker to retain its fast LOS and ground paths.
        Object.defineProperty(timed, Symbol.for('inkwave.profilerWrappedOriginal'), { value: old });
        try { owner[name] = timed; } catch { /* frozen */ }
        if (owner[name] !== timed) continue;
        found = true; wrapped.add(timed); undo.push(() => { if (owner[name] !== timed) return; if (own) owner[name] = old; else delete owner[name]; });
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
  // Legacy stages simulate on the page. Leaving these out attributed whole
  // fixed steps to unmeasured JS. Never charge Worker CPU to this thread.
  if (!world.match?._simulationOwner?.advance) {
    wrapSimulation(scopes, world);
    scopes.wrap(game.s3Clock, 'advance', 'fixed');
    scopes.wrap(world.match, 'update', 'match');
  } else scopes.wrap(world.match._simulationOwner, 'advance', 'worker.send');
  for (const [objects, names] of [
    [game.input, { pollPad: 'input.poll', endFrame: 'input.end' }],
    [game, { _updateHud: 'hud.prepare', _updateLocalLoops: 'audio.loops', _updateAmbience: 'audio.ambience' }],
    [world.match, { updateController: 'controls' }],
    [world.fx, { update: 'fx' }], [game.fxHooks, { update: 'fx.hooks' }], [game.screenfx, { update: 'fx.screen' }],
    [world.env, { update: 'env' }], [game.decor, { update: 'decor' }], [game.props, { update: 'props' }], [game.rig, { update: 'camera' }],
    [actors.map(a => a.character).filter(Boolean), { update: 'pose' }],
    [world.projectiles, { updateArc: 'shots.arc', _draw: 'shots.draw' }], [world.paint, { flush: 'paint.flush' }],
    [game.hud, { update: 'hud' }], [game.minimap, { update: 'minimap' }], [game.input?.mobile, { setHud: 'buttons' }], [game.showcase, { update: 'showcase' }],
    [R, { render: 'draw' }], [R?.renderer?.shadowMap, { render: 'draw.shadow' }], [R?.renderer, { render: 'draw.scene' }],
    [world.audio, { setListener: 'audio' }],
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

// Used exclusively in liveCalls. Count mutations without forcing style or
// layout. Capture pointer timestamps without retaining events or coordinates.
export function watchFrameActivity(env, game) {
  const pads = game.input?.mobile?.root, hud = game.hud?.el;
  let inputs = 0, lastInput = null, writes = 0, styles = 0;
  const events = ['pointerdown','pointermove','pointerup','pointercancel'];
  const input = e => { inputs++; lastInput = e.timeStamp; };
  const count = records => {
    writes += records.length;
    for (const r of records) if (r.attributeName === 'style' || r.attributeName === 'class') styles++;
  };
  let observer = null;
  const roots = [hud, pads].filter(o => o?.nodeType === 1);
  if (roots.length && env.MutationObserver) {
    observer = new env.MutationObserver(count);
    for (const root of roots) observer.observe(root, { attributes:true, childList:true, characterData:true, subtree:true });
  }
  const target = pads?.addEventListener ? pads : null;
  for (const event of events) target?.addEventListener(event, input, {capture:true, passive:true});
  return {
    take(at) {
      if (observer) count(observer.takeRecords());
      const sample = { pointerEvents: target ? inputs : null, lastInputToStartMs:
        Number.isFinite(lastInput) && at >= lastInput ? at - lastInput : null,
        mutations: observer ? writes : null, styleOrClass: observer ? styles : null };
      inputs = writes = styles = 0; lastInput = null;
      return sample;
    },
    restore() {
      observer?.disconnect();
      for (const event of events) target?.removeEventListener(event, input, true);
    },
  };
}

// Long Animation Frame entries can overlap the timer scopes. Keep browser
// evidence separate; absent support or script timing is not a zero cost.
export function watchLongFrames(env) {
  const rows = [], Observer = env.PerformanceObserver;
  if (!Observer?.supportedEntryTypes?.includes('long-animation-frame')) return null;
  function collect(entries) {
    for (const e of entries) {
      const scripts = e.scripts;
      const forced = scripts?.length && scripts.every(s => Number.isFinite(s.forcedStyleAndLayoutDuration))
        ? scripts.reduce((n,s) => n + s.forcedStyleAndLayoutDuration, 0) : null;
      rows.push({ atMs:e.startTime, durationMs:e.duration, forcedStyleAndLayoutMs:forced });
      if (rows.length > 12) {
        let shortest = 0;
        for (let i=1; i<rows.length; i++) if (rows[i].durationMs < rows[shortest].durationMs) shortest=i;
        rows.splice(shortest,1);
      }
    }
  }
  let observer;
  try {
    observer = new Observer(list => collect(list.getEntries()));
    observer.observe({ type:'long-animation-frame' });
  } catch { observer?.disconnect(); return null; }
  return {
    take() { collect(observer.takeRecords()); return rows.slice().sort((a,b) => a.atMs-b.atMs); },
    restore() { observer.disconnect(); },
  };
}
