// One-tap, on-device cost breakdown. Imported ONLY when the user presses its
// button in the opt-in Debug profiler toolbar. Nothing is sent or stored.
//
// Two parts, both on the battle that is already on screen:
//  live   : the running game, with the HUD or the 3D draw removed in turn.
//  frozen : the simulation stops and the same picture is drawn repeatedly while
//           one thing at a time is removed, so every arm sees identical content.
// Arms are interleaved with baselines, and each delta uses only the baselines
// next to it, so heating up during the run does not look like a feature's cost.
// Removing an object also reveals what was behind it: deltas are not additive.
//
// A second set ('deep') asks two follow-up questions on a frozen scene: which
// step of the ink shader costs time, and whether the next frame's CPU work can
// overlap this frame's GPU work at all.
//
// A third set ('pace') compares, while the user keeps playing, the current frame
// order of PlatformFrameDriver with one that does not wait for a late display callback.
//
// A fourth set ('stall') splits the time between two frames while the user plays:
// game JS, waiting for the display callback, the display update itself, and the
// match Worker. Its plain arm sends no GPU timer query, because every query read
// is a synchronous call that makes Safari wait for its GPU process.
const round = x => Number.isFinite(x) ? Math.round(x * 100) / 100 : null;
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const sorted = a => [...a].sort((x, y) => x - y);
const median = a => {
  if (!a.length) return null;
  const s = sorted(a), m = s.length >> 1;
  return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const p95 = a => a.length ? sorted(a)[Math.ceil(a.length * .95) - 1] : null;
export const BREAKDOWN_LABELS = Object.freeze({
  live: '通常のプレイ', liveAhead: '画面の合図を待たずに次のコマを始める', liveTimed: 'GPUの時間も測る', liveNoHud: 'HUDなし', liveNoDraw: '3D描画なし',
  base: '基準(停止した場面)', noDraw: '何も描かない', sceneOff: '3Dの物を全部消す', flat: '陰影計算なし',
  ink: 'インク', inkCore: '「インク下の床の省略」を切る', chars: 'キャラとブキ', level: 'ステージ', bg: '空・海・遠景', fx: '弾・飛沫・エフェクト',
  inkPlain: 'インク: 単色で塗るだけ', inkColor: 'インク: 色の計算まで', inkRelief: 'インク: 凹凸の計算まで',
  inkNoReflect: 'インク: 映り込みと環境の光なし', inkNoShadow: 'インク: 影を受けない', shadowPass: '影の描き直しなし',
  beat: '待ち時間の中身を調べる', after: '画面更新の直後に次を描く', free: 'GPUの完了を待たずに次を描く',
  fxaa: '輪郭のなめらか処理', hud: 'HUD・操作ボタン', res60: '解像度0.6倍', res125: '解像度1.25倍', twice: '2回描く',
});
export const LIVE_ARMS = Object.freeze(['live', 'liveNoHud', 'liveNoDraw']);
const PACE_ARMS = Object.freeze(['live', 'liveAhead']);
const STALL_ARMS = Object.freeze(['live', 'liveTimed']);
export const STALL_MS = 50;
export const FROZEN_ARMS = Object.freeze(['noDraw', 'sceneOff', 'flat', 'ink', 'inkCore', 'chars', 'level', 'bg', 'fx', 'fxaa', 'hud', 'res60', 'res125', 'twice']);

export const DEEP_ARMS = Object.freeze(['ink', 'inkPlain', 'inkColor', 'inkRelief', 'inkNoReflect', 'inkNoShadow', 'shadowPass', 'beat', 'after', 'free']);

// Rewrites of the finished ink fragment shader. The first three stop after a
// step and write what they have, so consecutive arms differ by one step.
const INK_VARIANTS = {
  inkPlain: ['void main() {', (code, detail) => code + (detail ? '\n iwPrepareNativePaint(); vec4 iwBd = iwPaintSample(iwPaintUv);' : '\n vec4 iwBd = texture2D(uPaint, vPaintUv);') +
    '\n gl_FragColor = vec4(mix(uTeamA, uTeamB, step(0.5, iwBd.r / max(iwBd.a, 0.02))) * 0.5, smoothstep(0.4, 0.6, iwBd.a)); return;\n'],
  inkColor: ['  vec2 slope = gInkD;', code => '  gl_FragColor = vec4(gInkCol * 0.5, gInk); return;\n' + code],
  inkRelief: ['clearcoatNormal = normal;', code => code + '\n gl_FragColor = vec4(gInkCol * (0.4 + 0.2 * normal.y), gInk); return;\n'],
  inkNoReflect: ['#include <envmap_physical_pars_fragment>', code => code + '\n#define getIBLRadiance(a,b,c) vec3(0.25)\n#define getIBLIrradiance(a) vec3(0.25)\n'],
};
export function inkVariant(fragment, name) {
  const [anchor, rewrite] = INK_VARIANTS[name];
  if (fragment.split(anchor).length !== 2) throw new Error('shader text not found: ' + name);
  return fragment.replace(anchor, () => rewrite(anchor, fragment.includes('void iwPrepareNativePaint()')));
}

// Odd rounds run backwards, so an arm is not always measured on a hotter GPU.
export function planRound(arms, index, every = 3, base = 'base') {
  const order = index & 1 ? [...arms].reverse() : arms, out = [base];
  order.forEach((arm, i) => { out.push(arm); if ((i + 1) % every === 0 || i === order.length - 1) out.push(base); });
  return out;
}

const spread = a => a.length ? { p50: round(median(a)), p95: round(p95(a)), max: round(Math.max(...a)) } : null;
const PARTS = ['js', 'wait', 'show', 'worker'];
// One row per frame start. js: the previous frame's own work. wait: from its end
// to the display callback. show: from that callback to the frame, which holds the
// browser's display update. worker: applying match Worker answers, taken out of
// the last two, so the four add up. draw: the part of js spent in the 3D draw.
export function summarizeStalls(rows) {
  const stalls = rows.filter(r => r.total >= STALL_MS), most = {};
  for (const r of stalls) { const key = PARTS.reduce((a, b) => r[b] > r[a] ? b : a); most[key] = (most[key] || 0) + 1; }
  const parts = list => Object.fromEntries([...PARTS, 'draw'].map(k => [k, round(mean(list.map(r => r[k])))]));
  return { frames: rows.length, each: Object.fromEntries(['total', ...PARTS, 'draw'].map(k => [k, spread(rows.map(r => r[k]))])),
    stalls: stalls.length, stallMs: round(mean(stalls.map(r => r.total))), stallParts: stalls.length ? parts(stalls) : null, largestPart: most,
    worst: [...stalls].sort((a, b) => b.total - a.total).slice(0, 8).map(r => [r.total, r.js, r.wait, r.show, r.worker, r.draw].map(round)) };
}
// The same arithmetic every time: it slows down only when the processor does.
function fixedWork(now) {
  const a = new Float64Array(1024), times = [];
  for (let k = 0; k < 5; k++) {
    const t = now();
    for (let i = 0; i < 1500000; i++) { const j = i & 1023; a[j] = a[(j + 7) & 1023] * .5 + Math.sqrt(i + j); }
    times.push(now() - t);
  }
  return median(times);
}

export function summarizeBlocks(blocks, base = 'base') {
  const fields = ['gap', 'gpu', 'cpu'], arms = {};
  const value = (block, field) => field === 'gap' ? mean(block.gap) : median(block[field]);
  blocks.forEach((block, i) => {
    const arm = arms[block.arm] ||= { blocks: 0, frames: 0, gap: [], gpu: [], cpu: [], calls: block.calls ?? null, tris: block.tris ?? null, d: { gap: [], gpu: [], cpu: [] } };
    arm.blocks++; arm.frames += block.gap.length;
    for (const f of fields) arm[f].push(...block[f]);
    if (block.arm === base) return;
    let before = null, after = null;
    for (let k = i - 1; k >= 0 && !before; k--) if (blocks[k].arm === base) before = blocks[k];
    for (let k = i + 1; k < blocks.length && !after; k++) if (blocks[k].arm === base) after = blocks[k];
    for (const f of fields) {
      const near = [before, after].filter(Boolean).map(b => value(b, f)).filter(Number.isFinite), own = value(block, f);
      if (near.length && Number.isFinite(own)) arm.d[f].push(own - mean(near));
    }
  });
  const out = {};
  for (const [name, a] of Object.entries(arms)) {
    const row = out[name] = { blocks: a.blocks, frames: a.frames, calls: a.calls, tris: a.tris };
    for (const f of fields) {
      row[f] = a[f].length ? { mean: round(mean(a[f])), p50: round(median(a[f])), p95: round(p95(a[f])), n: a[f].length } : null;
      // Median of the per-block deltas, and each delta, so noise stays visible.
      if (name !== base) row['d' + f] = a.d[f].length ? { median: round(median(a.d[f])), each: a.d[f].map(round) } : null;
    }
  }
  return out;
}

function gpuTimer(gl) {
  let ext = null;
  try { ext = gl?.getExtension?.('EXT_disjoint_timer_query_webgl2') || null; } catch { /* unsupported */ }
  const pending = [], stats = { supported: !!ext, submitted: 0, skipped: 0, settled: 0, disjoint: 0, busy: 0 };
  return {
    stats,
    time(sink, draw) {
      if (!ext || !sink) return draw();
      if (pending.length >= 8) { stats.skipped++; return draw(); }
      if (gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) { stats.busy++; return draw(); }
      const query = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      try { draw(); } finally { gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push({ query, sink }); stats.submitted++; }
    },
    poll() {
      if (!ext || !pending.length) return 0;
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        stats.disjoint += pending.length;
        for (const p of pending.splice(0)) gl.deleteQuery(p.query);
      }
      while (pending.length && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
        const p = pending.shift();
        p.sink.push(gl.getQueryParameter(p.query, gl.QUERY_RESULT) / 1e6); stats.settled++;
        gl.deleteQuery(p.query);
      }
      return pending.length;
    },
    dispose() { for (const p of pending.splice(0)) try { gl.deleteQuery(p.query); } catch { /* lost context */ } },
  };
}

// Written by native-gpu-budget.mjs when this device last ended the WebGL context.
function lastLoss(env) {
  try { return JSON.parse(env.localStorage?.getItem('inkwave.nativeGpuLoss') || 'null'); } catch { return null; }
}

// Layers hide one object without hiding its children, and never touch lights:
// a changed light count would recompile every material in the middle of a run.
export function groupScene(world) {
  const groups = { ink: [], inkCore: [], chars: [], level: [], bg: [], fx: [], all: [] };
  const actors = new Set((world.match?.actors || []).map(a => a?.character?.root).filter(Boolean));
  // Shots, bombs and aim markers sit directly in the scene, beside the stage.
  const shots = new Set(), projectiles = world.projectiles;
  const collect = (value, depth) => {
    if (!value || typeof value !== 'object' || ArrayBuffer.isView(value)) return;
    if (value.isObject3D) { if (value.parent === world.scene) shots.add(value); return; }
    if (depth > 0) for (const item of value instanceof Map || value instanceof Set ? value.values() : Object.values(value)) collect(item, depth - 1);
  };
  collect(projectiles, 3); // e.g. blobs, projectileVisuals.mesh, bombs[i].mesh, sights.get(actor)
  const kind = object => {
    if (/^native-(game-ink|ink-)/.test(object.name || '')) return 'ink';
    for (let cur = object; cur; cur = cur.parent) {
      if (actors.has(cur)) return 'chars';
      if (cur === world.fx?.root || shots.has(cur) || /^(FX|InkVolume)/i.test(cur.name || '')) return 'fx';
      if (cur === world.env?.root || cur === world.env?.group || cur === world.env?.sky || cur === world.env?.sea || /^(Environment|SkyDome|Sea)$/.test(cur.name || '')) return 'bg';
    }
    return object.isSkinnedMesh ? 'chars' : 'level';
  };
  world.scene.traverseVisible(object => {
    if (!(object.isMesh || object.isPoints || object.isLine || object.isSprite)) return;
    groups.all.push(object); groups[kind(object)].push(object);
    if (object.name === 'native-ink-core') groups.inkCore.push(object);
  });
  return groups;
}

const hideMeshes = list => {
  const saved = list.map(o => o.layers.mask);
  for (const o of list) o.layers.mask = 0;
  return () => list.forEach((o, i) => { o.layers.mask = saved[i]; });
};
function hideOverlays(env, canvas, keep) {
  const saved = [];
  for (const el of env.document.body.children) {
    if (el === keep || el.contains(canvas) || /^(SCRIPT|STYLE|LINK)$/.test(el.tagName)) continue;
    saved.push([el, el.style.getPropertyValue('display'), el.style.getPropertyPriority('display')]);
    el.style.setProperty('display', 'none', 'important');
  }
  return () => { for (const [el, value, priority] of saved) value ? el.style.setProperty('display', value, priority) : el.style.removeProperty('display'); };
}
function setPixelRatio(R, pr) {
  R.renderer.setPixelRatio(pr);
  if (typeof R.composer.setPixelRatioAndSize === 'function') R.composer.setPixelRatioAndSize(pr, R._w, R._h);
  else { R.composer.setPixelRatio(pr); R.composer.setSize(R._w, R._h); }
  R._fxaaTexel(R._w, R._h, pr);
}

export function breakdownBlockedReason(game, world, env = globalThis) {
  const m = world?.match;
  if (world?.netm || m?.net || (world?.net && world.net.state !== 'offline')) return 'オンラインでは使えません';
  if (!m || m.attract || m.state !== 'playing') return '試合が始まってから押してください';
  if (m.paused) return '一時停止を解除してから押してください';
  if (game.frozen || game._iwBreakdown) return '別の計測中です';
  if (env.document?.hidden || game.R?._contextLost) return '画面を表示してから押してください';
  return null;
}

export async function runBreakdown({ set = 'parts', game, world = game && globalThis.__G, env = globalThis, now = () => performance.now(),
  keep = null, onProgress = () => {}, signal = null, flatMaterial = null, liveRounds = 4, frozenRounds = 4, liveMs = 1200, liveSkipMs = 350,
  frames = 18, skipFrames = 6, blockMs = 900, budgetMs = 80000 } = {}) {
  const blocked = breakdownBlockedReason(game, world, env);
  if (blocked) throw new Error(blocked);
  const deep = set === 'deep';
  const stallSet = set === 'stall', paceSet = set === 'pace', liveOnly = paceSet || stallSet;
  const liveArms = paceSet ? PACE_ARMS : stallSet ? STALL_ARMS : LIVE_ARMS;
  if (deep) { liveRounds = 0; frozenRounds = 6; }
  if (liveOnly) { liveRounds = 6; frozenRounds = 0; liveMs = Math.max(liveMs, 2000); }
  const afterPaint = game.platform?.driver?.afterPaint?.() ?? null;
  const R = game.R, renderer = R.renderer, gl = renderer.getContext(), canvas = renderer.domElement, match = world.match, platform = game.platform;
  const timer = gpuTimer(gl), undo = [], live = [], frozen = [], skipped = {}, startedAt = now();
  const next = () => new Promise(resolve => env.requestAnimationFrame(resolve));
  // A task of its own: it runs after the browser has finished the current frame.
  const channel = env.MessageChannel ? new env.MessageChannel() : null;
  const task = () => new Promise(resolve => { channel.port1.onmessage = resolve; channel.port2.postMessage(0); });
  if (channel) undo.push(() => { channel.port1.close(); channel.port2.close(); });
  // rAF stops while the page is hidden, so the return would look like one long frame.
  let wasHidden = false;
  const onVisibility = () => { if (env.document.hidden) wasHidden = true; };
  env.document.addEventListener?.('visibilitychange', onVisibility);
  undo.push(() => env.document.removeEventListener?.('visibilitychange', onVisibility));
  const check = () => {
    if (signal?.aborted) throw new Error('中止しました');
    if (wasHidden || env.document.hidden) throw new Error('画面が隠れたため中止しました');
    if (world.match !== match || match.state !== 'playing' || match.paused) throw new Error('試合の状態が変わったため中止しました');
    if (R._contextLost || game.R !== R) throw new Error('描画が中断されたため中止しました');
  };
  const own = (object, key, value) => {
    const had = Object.prototype.hasOwnProperty.call(object, key), old = object[key];
    object[key] = value;
    undo.push(() => { if (object[key] === value) { if (had) object[key] = old; else delete object[key]; } });
  };
  const report = { v: 1, schema: 'inkwave-breakdown-v1', set, complete: false };
  try {
    game._iwBreakdown = true; undo.push(() => { delete game._iwBreakdown; });
    // The ordinary profiler wraps hot functions and owns the GPU timer. Remove
    // it for the run so that this measures the game and not the profiler.
    if (platform) { platform.profilerSuspended = true; platform.syncProfiler?.(); undo.push(() => { platform.profilerSuspended = false; platform.syncProfiler?.(); }); }
    // Read after detaching: that also releases a fixed diagnostic resolution.
    const ratio = renderer.getPixelRatio();
    own(game, '_dynRes', () => {});
    const draw = R.render;
    let block = null, last = null, drawNothing = false, drawTwice = false, drawMs = 0;
    own(R, 'render', function (...args) {
      const at = now();
      if (block && at >= block.from) {
        if (last !== null) block.gap.push(at - last); // the first measured draw has no gap
        last = at;
      }
      if (drawNothing) return undefined;
      const sink = block && at >= block.from ? block : null;
      timer.time(stallSet && sink?.arm !== 'liveTimed' ? null : sink?.gpu, () => { draw.apply(this, args); if (drawTwice) draw.apply(this, args); });
      drawMs += now() - at;
      if (sink) { sink.cpu.push(now() - at); sink.calls = renderer.info.render.calls; sink.tris = renderer.info.render.triangles; }
      return undefined;
    });
    if (paceSet) { const old = game.frameAhead; undo.push(() => { game.frameAhead = old; }); }
    const total = liveRounds + frozenRounds;
    const speed = [], tick = { sim: [], pack: [], trip: [], steps: [] }, driver = platform?.driver;
    if (stallSet) {
      const applied = () => game.matchWorkerStats?.presentMs || 0;
      let called = 0, ended = null, js = 0, draw = 0, workerAt = 0, workerCalled = 0;
      if (driver?._callback && driver._deliver) {
        const deliver = driver._deliver, callback = driver._callback;
        own(driver, '_deliver', function (...args) { called = now(); workerCalled = applied(); return deliver.apply(this, args); });
        own(driver, '_callback', function (...args) {
          const start = now(), worker = applied();
          if (block?.rows && ended !== null && ended - js >= block.from) {
            // An early frame (third argument) starts without a display callback, even
            // when one came and was passed over: all of it is waiting.
            const delivered = !args[2] && called >= ended;
            const at = delivered ? called : start, workerAtCall = delivered ? workerCalled : worker;
            block.rows.push({ total: start - ended + js, js, wait: Math.max(0, at - ended - (workerAtCall - workerAt)),
              show: Math.max(0, start - at - (worker - workerAtCall)), worker: worker - workerAt, draw });
          }
          drawMs = 0;
          try { return callback.apply(this, args); }
          finally { ended = now(); js = ended - start; draw = drawMs; workerAt = applied(); }
        });
      }
      // The match Worker times its own steps when a message carries a tag.
      const sent = new Map(); let tag = 0;
      own(game, '_iwDebugPhases', { awaiting: true, now, stampSend(message) { message.profilerTag = ++tag; if (sent.size > 64) sent.clear(); sent.set(tag, now()); },
        receive(data, arrival) {
          const v = data?.profilerTimes, at = v && sent.get(v.tag);
          if (at === undefined) return false;
          sent.delete(v.tag);
          if (block && at >= block.from && data.count > 0) { tick.sim.push(v.sim / data.count); tick.pack.push(v.pack); tick.trip.push(arrival - at); tick.steps.push(data.count); }
          return false;
        } });
    }
    for (let r = 0; r < liveRounds; r++) {
      if (stallSet) speed.push(fixedWork(now));
      onProgress(r / total, 'プレイ中の測定');
      for (const arm of planRound(liveArms.slice(1), r, 1, 'live')) {
        check();
        const restore = arm === 'liveNoHud' ? hideOverlays(env, canvas, keep) : null;
        drawNothing = arm === 'liveNoDraw';
        if (paceSet) game.frameAhead = arm === 'liveAhead';
        const posted = platform?.driver?.metrics?.posted || 0, early = platform?.driver?.metrics?.ahead || 0;
        const ticks = game.s3Clock?.ticks, work = game._iwWorkAcc || 0, workN = game._iwWorkN || 0, t0 = now();
        block = { arm, gap: [], gpu: [], cpu: [], from: t0 + liveSkipMs, ...(stallSet ? { rows: [] } : {}) }; last = null;
        const lag = [];
        try { while (now() - t0 < liveSkipMs + liveMs) {
          await next(); check(); timer.poll();
          // Fixed ticks handed to the match Worker and not answered yet.
          const w = game.matchWorkerStats;
          if (w?.state === 'running' && now() >= block.from && Number.isFinite(w.sentTicks - w.ticks)) lag.push(w.sentTicks - w.ticks);
        } }
        finally { restore?.(); drawNothing = false; }
        const n = (game._iwWorkN || 0) - workN;
        block.jsMs = n > 0 ? round(((game._iwWorkAcc || 0) - work) * 1000 / n) : null;
        block.ticksPerSecond = Number.isFinite(ticks) ? round((game.s3Clock.ticks - ticks) * 1000 / (now() - t0)) : null;
        block.posted = (platform?.driver?.metrics?.posted || 0) - posted;
        block.early = (platform?.driver?.metrics?.ahead || 0) - early;
        block.lag = lag; live.push(block); block = null;
      }
      onProgress((r + 1) / total, 'プレイ中の測定');
    }
    // Same picture from here on. The platform driver skips every frozen frame.
    if (!liveOnly) { game.debug.freeze(); undo.push(() => game.debug.unfreeze()); }
    const groups = groupScene(world), scene = world.scene;
    undo.push(() => { if (renderer.getPixelRatio() !== ratio) setPixelRatio(R, ratio); });
    const material = flatMaterial ? flatMaterial() : null;
    if (material) undo.push(() => material.dispose());
    const hide = key => groups[key].length ? hideMeshes(groups[key]) : null;
    const inkMesh = groups.ink.find(o => /^native-game-ink/.test(o.name)), inkMaterial = inkMesh?.material;
    let variant = null, pace = null;
    if (deep && inkMaterial?.onBeforeCompile) {
      const compile = inkMaterial.onBeforeCompile, key = inkMaterial.customProgramCacheKey;
      // three.js keeps every program of a material, so each variant compiles once.
      undo.push(() => { inkMaterial.needsUpdate = true; });
      own(inkMaterial, 'onBeforeCompile', function (shader, ...rest) { compile.call(this, shader, ...rest); if (variant) shader.fragmentShader = inkVariant(shader.fragmentShader, variant); });
      own(inkMaterial, 'customProgramCacheKey', function () { return key.call(this) + (variant ? '-breakdown-' + variant : ''); });
    }
    const shade = name => () => {
      if (!inkMaterial?.onBeforeCompile) return null;
      variant = name; inkMaterial.needsUpdate = true;
      return () => { variant = null; inkMaterial.needsUpdate = true; };
    };
    const paced = (name, usable) => () => { if (!usable) return null; pace = name; return () => { pace = null; }; };
    const arms = {
      noDraw: () => { drawNothing = true; return () => { drawNothing = false; }; },
      sceneOff: () => hide('all'),
      flat: () => { if (!material) return null; const old = scene.overrideMaterial; scene.overrideMaterial = material; return () => { scene.overrideMaterial = old; }; },
      fxaa: () => { if (!R.fxaa?.enabled) return null; R.fxaa.enabled = false; return () => { R.fxaa.enabled = true; }; },
      hud: () => hideOverlays(env, canvas, keep),
      res60: () => { setPixelRatio(R, ratio * .6); return () => setPixelRatio(R, ratio); },
      res125: () => { setPixelRatio(R, ratio * 1.25); return () => setPixelRatio(R, ratio); },
      inkPlain: shade('inkPlain'), inkColor: shade('inkColor'), inkRelief: shade('inkRelief'), inkNoReflect: shade('inkNoReflect'),
      inkNoShadow: () => { if (!inkMesh?.receiveShadow) return null; inkMesh.receiveShadow = false; return () => { inkMesh.receiveShadow = true; }; },
      shadowPass: () => { const s = renderer.shadowMap; if (!s?.enabled || !s.render) return null; const old = s.render; s.render = () => {}; return () => { s.render = old; }; },
      beat: paced('beat', channel), after: paced('after', channel), free: paced('free', channel && gl.fenceSync),
      twice: () => { drawTwice = true; return () => { drawTwice = false; }; },
    };
    for (const key of ['ink', 'inkCore', 'chars', 'level', 'bg', 'fx']) arms[key] = () => hide(key);
    // Compile and allocate every variant before anything is timed.
    const usable = [];
    for (const arm of liveOnly ? [] : deep ? DEEP_ARMS : FROZEN_ARMS) {
      check(); await next();
      let restore = null;
      try { restore = arms[arm](); if (restore) {
        R.render();
        const program = variant && renderer.properties?.get(inkMaterial)?.currentProgram?.program;
        if (program && !gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('シェーダーを作れませんでした');
        usable.push(arm);
      } else skipped[arm] = '対象なし'; }
      catch (error) { skipped[arm] = String(error?.message || error).slice(0, 120); }
      finally { restore?.(); }
    }
    // Between two frames, does the page thread run tasks or is it stuck?
    const beatUntilFrame = async current => {
      const start = now(), frame = next().then(() => true);
      let at = start, longest = 0, beats = 0;
      while (!await Promise.race([frame, task().then(() => false)])) { const t = now(); longest = Math.max(longest, t - at); at = t; beats++; }
      if (current.from === 0) (current.beat ||= []).push([now() - start, Math.max(longest, now() - at), beats]);
    };
    // Draw as soon as at most one earlier frame is unfinished on the GPU.
    const fences = [];
    const roomForFrame = async current => {
      const t0 = now(); let frames = 0, waiting = true;
      const count = () => { if (waiting) { frames++; env.requestAnimationFrame(count); } };
      env.requestAnimationFrame(count);
      do {
        await task();
        while (fences.length && gl.getSyncParameter(fences[0], gl.SYNC_STATUS) === gl.SIGNALED) gl.deleteSync(fences.shift());
      } while (fences.length > 1 && now() - t0 < 200);
      waiting = false;
      // Two frames are still unfinished: this browser did not keep up, so this is not the paced case.
      if (fences.length > 1) throw new Error('GPUの完了を確認できませんでした');
      if (current.from === 0) (current.shown ||= []).push(frames);
    };
    for (let r = 0; r < frozenRounds; r++) {
      if (r >= 2 && now() - startedAt > budgetMs) break;
      const plan = planRound(usable, r);
      for (let i = 0; i < plan.length; i++) {
        const arm = plan[i], restore = arm === 'base' ? null : arms[arm]();
        onProgress((liveRounds + r + i / plan.length) / total, BREAKDOWN_LABELS[arm]);
        if (skipped[arm]) { restore?.(); continue; }
        const current = { arm, gap: [], gpu: [], cpu: [], from: Infinity };
        block = current; last = null;
        try {
          for (let n = 0, t0 = 0; ; n++) {
            if (pace === 'beat' && n) await beatUntilFrame(current);
            else if (pace === 'free' && n) {
              try { await roomForFrame(current); }
              catch (error) { skipped.free = error.message; current.gap = []; current.gpu = []; current.cpu = []; current.shown = []; break; }
            }
            else { await next(); if (pace === 'after') await task(); }
            check(); timer.poll();
            if (n === skipFrames) { current.from = 0; t0 = now(); }
            if (n > skipFrames && (current.gap.length >= frames || (now() - t0 > blockMs && current.gap.length >= 4))) break;
            renderer.info.reset();
            R.render();
            if (pace === 'after' || pace === 'free') gl.flush();
            if (pace === 'free') fences.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0));
          }
        } finally { block = null; restore?.(); for (const f of fences.splice(0)) gl.deleteSync(f); }
        if (!skipped[arm]) frozen.push(current);
      }
    }
    for (let i = 0; i < 30 && timer.poll(); i++) await next();
    const revision = /_versions\/([a-f\d]{12})/.exec(env.document.baseURI || '')?.[1] ?? null;
    let gpuName = null;
    try { const info = gl.getExtension('WEBGL_debug_renderer_info'); gpuName = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)).slice(0, 80) : null; } catch { /* masked */ }
    const liveSummary = summarizeBlocks(live, 'live');
    for (const arm of liveArms) if (liveSummary[arm]) {
      const own = live.filter(b => b.arm === arm);
      liveSummary[arm].postedFrames = own.reduce((n, b) => n + b.posted, 0);
      liveSummary[arm].earlyFrames = own.reduce((n, b) => n + b.early, 0);
      liveSummary[arm].jsMs = round(median(own.map(b => b.jsMs).filter(Number.isFinite)));
      const lag = own.flatMap(b => b.lag);
      liveSummary[arm].workerLagTicks = lag.length ? { mean: round(mean(lag)), p95: round(p95(lag)), n: lag.length } : null;
      if (stallSet) liveSummary[arm].between = summarizeStalls(own.flatMap(b => b.rows));
      liveSummary[arm].ticksPerSecond = round(median(own.map(b => b.ticksPerSecond).filter(Number.isFinite)));
    }
    if (stallSet) {
      speed.push(fixedWork(now));
      Object.assign(report, { fixedWorkMs: speed.map(round), workerStep: Object.fromEntries(Object.entries(tick).map(([k, v]) => [k, spread(v)])) });
    }
    const frozenSummary = summarizeBlocks(frozen.filter(b => !skipped[b.arm]));
    const beats = frozen.flatMap(b => b.beat || []), shown = skipped.free ? [] : frozen.flatMap(b => b.shown || []);
    // Per frame: ms from the end of the draw to the next frame, the longest
    // stretch in it without a task, and how many tasks ran.
    if (beats.length) frozenSummary.beat.wait = { ms: round(median(beats.map(b => b[0]))), stuck: round(median(beats.map(b => b[1]))), stuckP95: round(p95(beats.map(b => b[1]))), tasks: median(beats.map(b => b[2])) };
    if (shown.length) frozenSummary.free.framesPerDraw = round(mean(shown));
    Object.assign(report, {
      complete: true, seconds: round((now() - startedAt) / 1000), revision,
      where: { stage: world.level?.layout?.id || world.level?.manifest?.id || game.mapDef?.id || null, weapon: match.local?.weaponId || match.local?.weapon?.id || null,
        actors: match.actors?.length ?? null, quality: game.settings?.quality ?? null, shadows: renderer.shadowMap?.enabled ?? null, timeLeft: round(match.time),
        worker: game.matchWorkerStats?.state ?? null },
      device: { gpu: gpuName, dpr: env.devicePixelRatio ?? null, viewport: [R._w, R._h], pixelRatio: round(ratio), drawingBuffer: [canvas.width, canvas.height],
        afterPaint, cores: env.navigator?.hardwareConcurrency ?? null, touch: !!game.mobile?.touch },
      gpuTimer: timer.stats, lastContextLoss: lastLoss(env), live: liveSummary, frozen: frozenSummary, skipped,
      baseByTime: frozen.filter(b => b.arm === 'base').map(b => [round(mean(b.gap)), round(median(b.gpu))]),
      objects: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])),
      note: 'ms. gap=interval between draws, gpu=EXT_disjoint_timer_query elapsed around the draw, cpu=JS time inside the draw. d*=arm minus neighbouring baselines. Deltas are not additive.',
    });
    return report;
  } finally {
    timer.dispose();
    for (const fn of undo.reverse()) try { fn(); } catch (error) { env.console?.warn?.('[breakdown] restore', error); }
  }
}

const CHANGED = new Set(['inkCore', 'res60', 'res125', 'twice', 'beat', 'after', 'free']);
// Removed things: time saved by removing them. Changed settings: time added.
export function breakdownRows(report) {
  const rows = [], f = report.frozen;
  for (const arm of new Set([...FROZEN_ARMS, ...DEEP_ARMS])) {
    const row = f[arm]; if (!row) continue;
    const changed = CHANGED.has(arm), sign = changed ? 1 : -1;
    const value = d => d ? round(d.median * sign) : null;
    rows.push({ arm, changed, label: BREAKDOWN_LABELS[arm], gpu: value(row.dgpu), gap: value(row.dgap) });
  }
  return rows;
}

// The panel lives outside the profiler toolbar, which is removed for the run.
export async function openBreakdown({ set = 'parts', game, env = globalThis, world = env.__G, run = runBreakdown } = {}) {
  const doc = env.document, blocked = breakdownBlockedReason(game, world, env);
  if (blocked) return { status: 'blocked', reason: blocked };
  doc.getElementById('inkwave-breakdown')?.remove();
  const panel = doc.createElement('div'), text = doc.createElement('pre'), bar = doc.createElement('div'), abort = new AbortController();
  panel.id = 'inkwave-breakdown';
  panel.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:10003;max-width:min(440px,calc(100vw - 16px));max-height:86vh;overflow:auto;padding:10px;border-radius:6px;background:#15181cf2;color:#fff;pointer-events:auto;touch-action:pan-y';
  text.style.cssText = 'margin:0 0 8px;white-space:pre-wrap;font:12px/1.5 sans-serif;color:#fff';
  text.setAttribute('role', 'status');
  bar.style.cssText = 'display:flex;gap:8px';
  const button = (label, onClick) => {
    const b = doc.createElement('button'); b.type = 'button'; b.textContent = label;
    b.style.cssText = 'font:14px sans-serif;padding:9px 12px;background:#2b323a;color:#fff;border:1px solid #bbc1c8;border-radius:5px;touch-action:manipulation';
    b.addEventListener('click', onClick); bar.appendChild(b); return b;
  };
  for (const type of ['pointerdown', 'touchstart', 'mousedown', 'click']) panel.addEventListener(type, e => e.stopPropagation());
  button('中止', () => abort.abort());
  panel.append(text, bar); doc.body.appendChild(panel);
  const guide = set === 'pace' || set === 'stall' ? '約45秒。いつもどおり遊び続けてください。' : '約1分。画面が点滅しますが正常です。触らずに待ってください。';
  text.textContent = '内訳を測定中 0%\n' + guide;
  let report = null, percent = -1;
  try {
    let flatMaterial = null;
    try { const { MeshBasicMaterial } = await import('three'); flatMaterial = () => new MeshBasicMaterial({ color: 0x808080 }); } catch { /* arm is reported as skipped */ }
    report = await run({ set, game, world, env, keep: panel, signal: abort.signal, flatMaterial, onProgress: value => {
      const p = Math.floor(value * 20) * 5; if (p === percent) return; percent = p;
      text.textContent = '内訳を測定中 ' + p + '%\n' + guide;
    } });
  } catch (error) { text.textContent = '測定できませんでした: ' + String(error?.message || error); }
  bar.replaceChildren();
  if (report) {
    const rows = breakdownRows(report), n = (v, plus) => v == null ? '–' : (plus && v > 0 ? '+' : '') + v.toFixed(1), base = report.frozen.base, live = report.live.live;
    const after = report.live.liveAhead, between = live?.between;
    text.textContent = '測定完了。「結果をコピー」を押して送ってください。\n\n' + (after ?
      '今の動き: 1コマ ' + (live?.gap?.mean ?? '–') + 'ms\n合図を待たない: 1コマ ' + (after.gap?.mean ?? '–') + 'ms' : between ?
      '1コマ ' + (live.gap?.mean ?? '–') + 'ms\n' + STALL_MS + 'ms以上の停止: ' + between.stalls + '回 / ' + between.frames + 'コマ' :
      (live ? '通常のプレイ: 1コマ ' + (live?.gap?.mean ?? '–') + 'ms / GPU ' + (live?.gpu?.p50 ?? '–') + 'ms\n' : '') +
      '停止した場面: 1コマ ' + (base?.gap?.mean ?? '–') + 'ms / GPU ' + (base?.gpu?.p50 ?? '–') + 'ms\n\n' +
      '消すと減る時間(GPU / 1コマ、ms)\n' + rows.filter(r => !r.changed).map(r => r.label + ': ' + n(r.gpu) + ' / ' + n(r.gap)).join('\n') +
      '\n\n変えたときの増減(GPU / 1コマ、ms)\n' + rows.filter(r => r.changed).map(r => r.label + ': ' + n(r.gpu, true) + ' / ' + n(r.gap, true)).join('\n'));
    const copy = button('結果をコピー', async () => {
      const json = JSON.stringify(report);
      try { await env.navigator.clipboard.writeText(json); copy.textContent = 'コピーしました'; }
      catch {
        const area = doc.createElement('textarea'); area.value = json; area.readOnly = true;
        area.style.cssText = 'width:100%;height:30vh;margin-top:8px'; panel.appendChild(area); area.focus(); area.select();
        copy.textContent = '下の文字を選択してコピー';
      }
    });
  }
  button('閉じる', () => panel.remove());
  return { status: report ? 'complete' : 'failed', report, panel };
}
