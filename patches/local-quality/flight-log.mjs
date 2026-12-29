// The last 90 seconds before the graphics connection is lost, one row a second.
// The short ring also keeps bursts that disappear between one-second samples.
// No GL queries, object allocation or scene traversal on the frame path.
// Where the picture was drawn from, so a heavy view can be drawn again elsewhere.
// Position in metres, angles in degrees. form: 1 squid, 2 submerged, 4 climbing.
const VIEW_COLUMNS = ['camX', 'camY', 'camZ', 'yaw', 'pitch', 'form'];
function writeView(G, out, i) {
  const m = G?.camera?.matrixWorld?.elements, a = G?.local;
  out[i++] = m ? Math.round(m[12] * 100) / 100 : NaN;
  out[i++] = m ? Math.round(m[13] * 100) / 100 : NaN;
  out[i++] = m ? Math.round(m[14] * 100) / 100 : NaN;
  out[i++] = m ? Math.round(Math.atan2(-m[8], -m[10]) * 1800 / Math.PI) / 10 : NaN;
  out[i++] = m ? Math.round(Math.asin(Math.max(-1, Math.min(1, -m[9]))) * 1800 / Math.PI) / 10 : NaN;
  out[i] = a ? (a.form === 'squid' ? 1 : 0) + (a.submerged ? 2 : 0) + (a.climbing ? 4 : 0) : NaN;
}
const FRAME_COLUMNS = ['atMs', 'gapMs', 'calls', 'triangles', 'textures', 'geometries', 'programs', 'shots', 'inkInstances', 'inkShapeBytesTotal', 'scalePct', ...VIEW_COLUMNS];
const FRAME_COUNT = 120;
export const FLIGHT_COLUMNS = Object.freeze(['s', 'frames', 'longestMs', 'jsMs', 'calls', 'ktris', 'textures', 'geometries', 'programs', 'workerLag', 'shots', 'scale', 'hidden', ...VIEW_COLUMNS]);
const KEEP = 90;
// Three's cache misses and disposals are sparse. Store only numeric IDs,
// byte counts and known codes. Weak keys must never keep a scene alive.
function createLossTrace(now, env) {
  const resources = [], events = [], lifetimes = new WeakMap();
  let serial = 0, frame = 0, lastDrawMs = null, lastFrameMs = null, lastRender = null;
  const columns = ['frame','rafMs','bufferData','bufferSubData','bufferBytes','texSubImage2D','texBytes','unknownTexSizes','timedCalls','cpuMs','maxMs','slowestGL','slowestTexture','slowestBytes','slowestAtMs'];
  const width = columns.length, frames = new Float64Array(width * (FRAME_COUNT + 1));
  let offset = 0, used = 0;
  const forceTiming = /[?&]traceUploads=1(?:&|$)/.test(env.location?.search || '');
  function resource(key, kind, id, owner, bytes, disposed) {
    const at = Math.round(now()), previous = lifetimes.get(key);
    const action = disposed ? 'dispose' : previous ? 'register-again' : 'register';
    if (!disposed) lifetimes.set(key, { at, owner, bytes, id });
    resources.push([at, frame + 1, kind, action, disposed ? previous?.id ?? id : id,
      disposed ? previous?.owner ?? null : owner, disposed ? previous?.bytes ?? null : bytes,
      disposed && previous ? at - previous.at : null]);
    if (resources.length > 64) resources.shift();
  }
  function upload(kind, bytes, started, texture = -1) {
    frames[offset + (kind === 'bufferData' ? 2 : kind === 'bufferSubData' ? 3 : 5)]++;
    if (bytes < 0) frames[offset + 7]++;
    else frames[offset + (texture === -1 ? 4 : 6)] += bytes;
    if (started === null) return;
    const elapsed = Math.max(0, now() - started);
    frames[offset + 8]++;
    frames[offset + 9] += elapsed;
    if (elapsed > frames[offset + 10]) {
      frames[offset + 10] = elapsed;
      frames[offset + 11] = kind === 'bufferData' ? 1 : kind === 'bufferSubData' ? 2 : 3;
      frames[offset + 12] = texture;
      frames[offset + 13] = bytes;
      frames[offset + 14] = started;
    }
  }
  function row(start) {
    const out = Array.from(frames.subarray(start, start + width));
    out[11] = [null, 'bufferData', 'bufferSubData', 'texSubImage2D'][out[11]];
    if (!out[8]) out[9] = out[10] = null;
    if (!out[11]) out[12] = out[13] = out[14] = null;
    if (out[12] === -1) out[12] = null;
    return out;
  }
  return {
    timing: forceTiming, now, upload,
    get frameNumber() { return frame; },
    textureUpload(id, w, h, format, type, start) {
      // Source payload for ordinary unpacked formats, excluding row padding.
      // Don't guess for packed, compressed or implementation-specific formats.
      const channels = format === 6408 ? 4 : format === 6407 ? 3 : format === 33319 ? 2 : format === 6403 ? 1 : 0;
      const bytes = type === 5121 ? 1 : type === 5126 ? 4 : type === 5131 ? 2 : 0;
      upload('texSubImage2D', channels && bytes && w && h ? w*h*channels*bytes : -1, start, id);
    },
    geometry(g, owner) {
      if (!owner) return resource(g, 'geometry', g.id, null, null, true);
      // Logical vertex/index bytes. Shared attributes between geometries count
      // in each owner, but interleaved positions/normals/UVs count only once.
      const seen = new Set();
      let bytes = 0;
      const add = a => {
        const data = a?.isInterleavedBufferAttribute ? a.data : a;
        if (!data || seen.has(data)) return;
        seen.add(data);
        bytes += data.array?.byteLength ?? data.releasedBytes ?? 0;
      };
      for (const k in g.attributes) add(g.attributes[k]);
      add(g.index);
      resource(g, 'geometry', g.id, owner, bytes, false);
    },
    texture(key, id, action) {
      if (!key) return;
      if (action === 'reuse') {
        resources.push([Math.round(now()), frame + 1, 'texture', 'reuse', id, lifetimes.get(key)?.id ?? null, null, null]);
        if (resources.length > 64) resources.shift();
      } else resource(key, 'texture', id, null, null, action === 'dispose');
    },
    event(code, actor, other, match) {
      const actors = match?.actors;
      events.push([Math.round(now()), frame + 1, ++serial, code,
        actor && actors ? actors.indexOf(actor) : -1, other && actors ? actors.indexOf(other) : -1]);
      if (events.length > 32) events.shift();
    },
    frame(time, render, measuring) {
      this.timing = forceTiming || measuring;
      lastFrameMs = Math.round(time);
      if (render?.calls > 0 && (render.frame == null || render.frame !== lastRender)) lastDrawMs = lastFrameMs;
      lastRender = render?.frame;
      frames[offset] = ++frame;
      frames[offset + 1] = lastFrameMs;
      offset = (offset + width) % frames.length;
      used = Math.min(used + 1, FRAME_COUNT);
      frames.fill(0, offset, offset + width);
    },
    snapshot() {
      const rows = [];
      for (let i = used; i > 0; i--) rows.push(row((offset + frames.length - i*width) % frames.length));
      // Loss may arrive while the final interval has no new completed frame.
      const pending = row(offset); pending[0] = frame + 1; pending[1] = null;
      return {
        lastFrameMs, lastDrawMs,
        events: { columns: ['atMs','frame','seq','event','actorSlot','otherSlot'], rows: events.slice() },
        resources: { columns: ['atMs','frame','kind','action','id','ownerOrSharedTexture','logicalGeometryBytes','lifetimeMs'], rows: resources.slice() },
        uploads: { columns, rows, pending, scope: 'Three WebGLAttributes and 2D texSubImage2D. CPU timing during breakdown or traceUploads=1.' },
      };
    },
  };
}

export function createFlightLog({ world, env = globalThis, now = () => env.performance?.now?.() ?? 0 }) {
  const trace = createLossTrace(now, env);
  const width = FRAME_COLUMNS.length, recent = new Float64Array(width * FRAME_COUNT);
  let cursor = 0, used = 0;
  function frame(time, elapsed) {
    const G = world(), info = G?.renderer?.info, ink = G?.fx?.inkVolumes;
    if (!info) return;
    trace.frame(time, info.render, !!G.game?._iwBreakdown);
    let i = cursor * width;
    recent[i++] = Math.round(time);
    recent[i++] = Math.round(elapsed * 1000);
    recent[i++] = info.render?.calls ?? -1;
    recent[i++] = info.render?.triangles ?? -1;
    recent[i++] = info.memory?.textures ?? -1;
    recent[i++] = info.memory?.geometries ?? -1;
    recent[i++] = info.programs?.length ?? -1;
    recent[i++] = G.projectiles?.list?.length ?? -1;
    recent[i++] = ink?.metrics?.active ?? -1;
    recent[i++] = ink?.uploadedShapeBytes ?? -1;
    recent[i++] = Math.round((G.game?.R?.dynScale ?? 1) * 100);
    writeView(G, recent, i);
    cursor = (cursor + 1) % FRAME_COUNT;
    used = Math.min(used + 1, FRAME_COUNT);
  }
  function recentFrames() {
    const rows = [];
    for (let i = 0; i < used; i++) {
      const start = ((cursor + FRAME_COUNT - used + i) % FRAME_COUNT) * width;
      rows.push(Array.from(recent.subarray(start, start + width)));
    }
    return { columns: FRAME_COLUMNS.slice(), rows };
  }
  const rows = []; let last = null, timer = null, sampledAt = null;
  const view = VIEW_COLUMNS.map(() => NaN);
  const sample = () => {
    const G = world(), game = G?.game, driver = game?.platform?.driver, info = G?.renderer?.info;
    if (!driver || !info) return;
    const at = sampledAt = now(), here = { frames: driver.metrics.frames, work: game._iwWorkAcc || 0, n: game._iwWorkN || 0 };
    const w = game.matchWorkerStats, n = last ? here.n - last.n : 0;
    if (last) writeView(G, view, 0);
    if (last) rows.push([Math.round(at / 1000), here.frames - last.frames, Math.round((driver.metrics.longest || 0) * 1000), n > 0 && here.work >= last.work ? Math.round((here.work - last.work) * 10000 / n) / 10 : null,
      info.render?.calls ?? null, Math.round((info.render?.triangles || 0) / 1000), info.memory?.textures ?? null, info.memory?.geometries ?? null, info.programs?.length ?? null,
      w?.state === 'running' ? w.sentTicks - w.ticks : null, G.projectiles?.list?.length ?? null, Math.round((game.R?.dynScale ?? 1) * 100) / 100, env.document?.hidden ? 1 : 0, ...view.map(v => Number.isNaN(v) ? null : v)]);
    if (rows.length > KEEP) rows.shift();
    driver.metrics.longest = 0; last = here;
  };
  return {
    frame, recentFrames, trace, telemetry: trace.snapshot, sample, rows: () => rows.slice(), lastAt: () => sampledAt,
    start() { if (timer === null) { timer = env.setInterval?.(sample, 1000) ?? null; timer?.unref?.(); } return this; },
    stop() { if (timer !== null) env.clearInterval?.(timer); timer = null; },
  };
}

// The build that was running: its files are served from a folder named after it.
export const buildRevision = doc => /\/_versions\/([0-9a-f]{12})/.exec(doc?.baseURI || '')?.[1] ?? null;

// Practice uses the shared gameplay canvas but is not a native arena. Keep
// this incident separate from the native safety tier and its last-loss record.
const RANGE_LOSS_KEY = 'inkwave.practiceGpuLoss';
const KEEP_EVENTS = 24;
const KEEP_EVENTS_MS = 12000;
const SAME_LOSS_MS = 50;
const EVENTS = ['', 'target-lethal-hit', 'local-lethal-hit', 'other-lethal-hit',
  'target-splat', 'local-splat', 'other-splat'];
export function lastPracticeContextLoss(env = globalThis) {
  try {
    const x = JSON.parse(env.localStorage?.getItem(RANGE_LOSS_KEY) || 'null');
    return x?.v === 1 && x.mode === 'practice' && x.stage === 'range' && typeof x.lossId === 'string' ? x : null;
  } catch { return null; }
}
export function isPracticeMatch(G) {
  return !!(G.match && !G.match.attract && G.match.opts?.range);
}
export function createPracticeGraphicsDiagnostics({ game, G, env = globalThis, on }) {
  // Emit only numbers/known codes, never actor names, positions or messages.
  const times = new Float64Array(KEEP_EVENTS), codes = new Uint8Array(KEEP_EVENTS);
  const now = () => env.performance?.now?.() ?? 0;
  let cursor = 0, length = 0, match = null, flight = null, borrowed = null, priorRows = null, last = null, seq = 0;
  const stop = () => { flight?.stop(); flight = borrowed = priorRows = null; match = null; cursor = length = 0; };
  const begin = ({ match: started, state } = {}) => {
    if (state !== 'playing' || !isPracticeMatch(G) || started !== G.match || started === match) return;
    stop(); match = started;
    // A previously visited native arena already owns a 1 Hz sampler.
    borrowed = game.flightLog || null;
    if (borrowed) priorRows = new WeakSet(borrowed.rows());
    else {
      flight = createFlightLog({ world: () => G, env, now }).start();
      flight.sample(); // Baseline for a loss before the first timer tick.
    }
  };
  // Some owners attach after the match state was already delivered.
  if (G.match?.state === 'playing') begin({ match: G.match, state: 'playing' });
  function tag(victim, splat) {
    if (!victim || match !== G.match || !isPracticeMatch(G)) return;
    codes[cursor] = (victim.rangeTarget ? 1 : victim.isLocal ? 2 : 3) + (splat ? 3 : 0);
    times[cursor] = now(); cursor = (cursor + 1) % KEEP_EVENTS;
    length = Math.min(length + 1, KEEP_EVENTS);
  }
  const off = [
    on('match:state', begin),
    on('match:dispose', (e) => { if (e?.match === match) stop(); }),
    on('hit', (e) => { if (e?.killed === true) tag(e.victim, false); }),
    on('splatted', (e) => tag(e?.victim, true)),
  ];
  const persist = value => { try { env.localStorage?.setItem(RANGE_LOSS_KEY, JSON.stringify(value)); return !!env.localStorage; } catch { return false; } };
  function rows() {
    if (match !== G.match || !isPracticeMatch(G)) return null;
    // Rows are rounded to whole seconds; timestamps alone can confuse a
    // pre-entry row with a practice row. Row references are stable in the
    // native ring. Omit pre-existing rows and the first new (possibly mixed)
    // interval. When ≥90 s elapse this conservatively omits one old row.
    return borrowed ? borrowed.rows().filter(row => !priorRows.has(row)).slice(1) : flight?.rows() ?? null;
  }
  /** [time, code] of the last seconds, or null outside a practice match. */
  function events(at = now()) {
    if (!match || match !== G.match || !isPracticeMatch(G)) return null;
    const list = [];
    // Negative elapsed values are never admitted. Keep old UI records read-only.
    for (let i = 0; i < length; i++) {
      const atSlot = (cursor - length + i + KEEP_EVENTS) % KEEP_EVENTS, age = at - times[atSlot];
      if (age >= 0 && age <= KEEP_EVENTS_MS) list.push([Math.round(times[atSlot]), EVENTS[codes[atSlot]]]);
    }
    return list;
  }
  function lost() {
    if (last || match !== G.match || !isPracticeMatch(G) || G.level?.native) return;
    const wall = env.Date?.now?.() ?? Date.now(), at = now();
    const source = borrowed || flight;
    // context-loss.mjs hears the same loss first and has just closed the shared
    // log's last interval. A second row would hold no frame and hide the stall.
    if (!borrowed || source.lastAt?.() == null || at - source.lastAt() >= SAME_LOSS_MS) source?.sample();
    const value = last = {
      v: 1, lossId: (env.performance?.timeOrigin || wall) + ':' + Math.round(at) + ':' + (++seq),
      at: wall, revision: buildRevision(env.document), atMs: Math.round(at), mode: 'practice', stage: 'range', hidden: !!env.document?.hidden,
      columns: FLIGHT_COLUMNS, log: rows() ?? [], events: events(at) ?? [],
    };
    const saved = persist(value);
    if (game.R?._contextLostInMatch) flight?.stop();
    const doc = env.document, overlay = doc?.querySelector?.('.iw-webgl-recovery');
    if (!overlay) return;
    // The record of every scene (context-loss.mjs) has its button here already, and
    // holds these events too.
    const sharedCopy = overlay.querySelector('button.iw-native-gpu-note');
    if (sharedCopy) {
      // Its click handler runs later and needs the time of any restoration.
      sharedCopy._iwPracticeLoss = value;
      return;
    }
    overlay.querySelector('.iw-practice-loss-copy')?.remove?.();
    const ja = doc.documentElement?.lang?.startsWith('ja');
    const button = doc.createElement('button');
    button.type = 'button'; button.className = 'iw-practice-loss-copy';
    button.textContent = ja ? '切れる直前の記録をコピー' : 'Copy pre-loss log';
    button.style.cssText = 'font:14px sans-serif;padding:9px 14px;background:#2b323a;color:#fff;border:1px solid #bbc1c8;border-radius:6px';
    button.addEventListener('click', async () => {
      try { await env.navigator.clipboard.writeText(JSON.stringify(value)); button.textContent = ja ? 'コピーしました' : 'Copied'; }
      catch { button.textContent = saved
        ? (ja ? 'コピーできませんでした。次回の練習場の計測結果に入ります' : 'Copy unavailable. Saved for practice diagnostics.')
        : (ja ? '記録をコピー・保存できませんでした' : 'The log could not be copied or saved.'); }
    });
    overlay.insertBefore(button, overlay.querySelector('button'));
  }
  return {
    lost,
    events,
    restored() {
      if (!last || last.restoredMs != null) return;
      // The copy button owns this incident even if storage is unavailable
      // or another tab has since saved a different incident.
      last.restoredMs = Math.round(now());
      if (lastPracticeContextLoss(env)?.lossId === last.lossId) persist(last);
      // A live match's renderer stays terminal even if its context restored.
      // A subsequent browser notification cannot create a second incident.
      if (!game.R?._contextLost) last = null;
    },
    rows,
    dispose() { for (const unsub of off) unsub(); stop(); last = null; },
  };
}
