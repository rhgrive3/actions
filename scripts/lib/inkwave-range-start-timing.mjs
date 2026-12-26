// QA only. Use the existing owner awaits and synchronous match-state event.
// All times below are elapsed on the page's monotonic clock, not CPU,
// Playwright's controller clock, or a measurement of first visible pixels.
export async function installRangeStartupTiming(fixture = null) {
  const env = globalThis;
  const G = env.__G, game = G?.game;
  if (!game || game !== env.__inkwave || env.__rangeStartupTiming) return false;
  const bus = fixture ?? await import(new URL('src/core/ctx.js', env.document.baseURI).href);
  if (env.__G !== G || G !== bus.G || G.game !== game || typeof bus.on !== 'function' || env.__rangeStartupTiming) return false;

  const key = '_iwGameCpu', prefix = '[context-range-phase]';
  const elapsed = value => Number.isFinite(value) && value >= 0 && value <= 1e9
    ? Math.round(value * 100) / 100 : null;
  const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 1e9 ? n : null;
  const rows = [];
  let tapAt = null, polled = false, done = false, released = false;
  let ownerMatch = null, ownerFlow = null, original, installed, unsub;

  function add(phase, extra = {}) {
    const ms = elapsed(env.performance.now() - tapAt);
    if (tapAt === null || ms === null || rows.length >= 7) return;
    const row = { phase, ms, ...extra };
    rows.push(row);
    try { env.console.debug(prefix + JSON.stringify(row)); } catch { /* optional evidence */ }
  }

  function release() {
    if (released) return;
    released = true;
    try { unsub?.(); } catch { /* optional evidence */ }
    try {
      // Never displace a real profiler attached after this small QA observer.
      if (installed && game[key] === installed) {
        if (original) Object.defineProperty(game, key, original);
        else delete game[key];
      }
    } catch { /* optional evidence */ }
  }

  function arm(e) {
    if (tapAt !== null || released || e?.type !== 'click' || !e.isTrusted ||
        env.__G !== G || G.game !== game) return;
    tapAt = env.performance.now();
    const previousMatch = G.match;
    try {
      unsub = bus.on('match:state', ({state, match}) => {
        try {
          if (done || released || state !== 'playing' || !match?.range || match.attract ||
              env.__G !== G || G.game !== game || match === previousMatch || G.match !== match ||
              (ownerMatch && ownerMatch !== match) || (ownerFlow && ownerFlow !== game._matchFlow)) return;
          done = true;
          add('range-playing-event');
          release();
        } catch { /* optional evidence cannot affect the event bus */ }
      });
      if (typeof unsub !== 'function') return;
      if (game[key] != null) {
        add('range-tap', { awaits: 'existing-profiler' });
        return;
      }
      original = Object.getOwnPropertyDescriptor(game, key);
      const seen = new Set();
      const hook = {
        // The other production consumers of this optional capture owner are
        // allocation hints. QA observes async ownership only.
        notePadCopies() {},
        noteHudObjects() {},
        beginAsync(kind) {
          try {
            if (done || released || env.__G !== G || G.game !== game || seen.has(kind)) return null;
            const phase = kind === 'game.readiness.world' ? 'world' : kind === 'game.readiness.characters' ? 'warm' : null;
            if (!phase) return null;
            const flow = game._matchFlow;
            if (ownerFlow && ownerFlow !== flow) return null;
            ownerFlow = flow;
            if (phase === 'warm') {
              if (!G.match?.range || game.match !== G.match || G.match === previousMatch) return null;
              ownerMatch = G.match;
            }
            seen.add(kind);
            const priorDraw = game._firstDrawWarm;
            add(phase + '-enter');
            let settled = false;
            return { finish(returned) {
              try {
                if (settled || released || env.__G !== G || G.game !== game || flow !== game._matchFlow ||
                    (ownerMatch && G.match !== ownerMatch)) return;
                settled = true;
                const row = { returned: returned === true };
                const r = game._firstDrawWarm;
                if (phase === 'warm' && r && r !== priorDraw) row.firstDrawWarm = {
                  drawn: count(r.drawn), paint: count(r.paint), skipped: count(r.skipped), ms: elapsed(r.ms),
                };
                add(phase + '-finish', row);
              } catch { /* optional evidence */ }
            } };
          } catch { return null; }
        },
      };
      if (original && (!('value' in original) || !original.writable)) {
        add('range-tap', { awaits: 'unavailable' });
        return;
      }
      if (original) Object.defineProperty(game, key, { ...original, value: hook });
      else Object.defineProperty(game, key, { value: hook, writable: true, configurable: true });
      installed = hook;
      add('range-tap', { awaits: 'attached' });
    } catch {
      try { add('range-tap', { awaits: 'unavailable' }); } catch { /* optional evidence */ }
    }
  }

  const timing = {
    arm,
    poll() {
      if (tapAt === null || polled) return;
      polled = true;
      add('range-gate-first-poll');
    },
    read() { return rows.slice(); },
    close() {
      release();
      if (env.__rangeStartupTiming === timing) delete env.__rangeStartupTiming;
    },
  };
  env.__rangeStartupTiming = timing;
  return true;
}

export function appendRangeStartupTiming(rows, type, message) {
  const prefix = '[context-range-phase]';
  if (type !== 'debug' || !message.startsWith(prefix)) return false;
  if (rows.length < 7 && message.length <= 384) {
    try {
      const row = publicRangeStartupTiming([JSON.parse(message.slice(prefix.length))])[0];
      if (row) rows.push(row);
    } catch { /* optional evidence */ }
  }
  return true;
}


// Never export arbitrary browser/console fields from the timing channel.
export function publicRangeStartupTiming(rows) {
  if (!Array.isArray(rows)) return [];
  const value = n => Number.isFinite(n) && n >= 0 && n <= 1e9 ? n : null;
  const count = n => Number.isSafeInteger(n) ? value(n) : null;
  const allowed = new Set(['range-tap','range-gate-first-poll','range-playing-event','world-enter','world-finish','warm-enter','warm-finish']);
  const awaits = new Set(['attached','existing-profiler','unavailable']);
  const out = [];
  for (const r of rows.slice(0,7)) {
    if (!r || !allowed.has(r.phase) || value(r.ms) === null) continue;
    const row = { phase:r.phase, ms:r.ms };
    if (r.phase === 'range-tap' && awaits.has(r.awaits)) row.awaits = r.awaits;
    if (r.phase === 'world-finish' || r.phase === 'warm-finish') row.returned = r.returned === true;
    if (r.phase === 'warm-finish' && r.firstDrawWarm) {
      const w = r.firstDrawWarm;
      row.firstDrawWarm = {drawn:count(w.drawn),paint:count(w.paint),skipped:count(w.skipped),ms:value(w.ms)};
    }
    out.push(row);
  }
  return out;
}
