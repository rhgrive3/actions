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
//
// The 'full' set is all of the above in one run, plus time by function on the page
// and in the Worker, every WebGL call, and an estimate of GPU memory. If the match
// ends or the picture is lost on the way, it reports what it has.
import { createScopes, wrapPresentation, watchGl, fixedWork, watchFrameActivity, watchLongFrames } from './debug-scopes.mjs';
import { measureWorker, workerBlocked, workerSummary } from './debug-worker-breakdown.mjs';
import { estimateGpuMemory } from './gpu-memory-estimate.mjs';
import { FLIGHT_COLUMNS, lastPracticeContextLoss } from './flight-log.mjs';
import { SMALL_LAYERS_OFF } from './hud-live-cost-adapter.mjs';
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
  live: '通常のプレイ', liveAhead: '画面の合図を待たずに次のコマを始める', liveTimed: 'GPUの時間も測る', liveNoHud: 'HUDなし(操作は有効)', liveOldHud: 'HUD: 画面サイズの層に戻す', liveNoMarks: 'HUD: 味方の目印なし', liveNoPads: '操作ボタンの絵なし(操作は有効)', liveNoDraw: '3D描画なし', liveCalls: '処理と描画命令ごとの時間', liveBeat: 'コマの間に画面側が動けるか',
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
export const FULL_LIVE_ARMS = Object.freeze(['live', 'liveCalls', 'liveOldHud', 'liveNoMarks', 'liveNoPads', 'liveNoHud']);
// Settled by earlier full runs on a device; the time goes to the parts of the HUD.
const FULL_SKIPS = new Set(['twice', 'res125', 'beat', 'inkNoShadow', 'fxaa']);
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

// Counts garbage collections of this page. A throwaway object is registered on
// every frame; the callbacks of one collection arrive together, shortly after it.
export function watchGc(env, now) {
  if (typeof env.FinalizationRegistry !== 'function') return null;
  let count = 0, last = -Infinity;
  const registry = new env.FinalizationRegistry(() => { const at = now(); if (at - last > 5) count++; last = at; });
  return { frame() { registry.register({}, 0); }, take() { const n = count; count = 0; return n; } };
}

const spread = a => {
  if (!a.length) return null;
  const s = sorted(a), n = s.length;
  return { p50: round((s[(n-1)>>1] + s[n>>1]) / 2), p95: round(s[Math.ceil(n*.95)-1]),
    p99: round(s[Math.ceil(n*.99)-1]), max: round(s[n-1]) };
};
const longIntervals = a => ({ ge100ms: a.filter(x => x >= 100).length,
  ge250ms: a.filter(x => x >= 250).length, ge1000ms: a.filter(x => x >= 1000).length });
const PARTS = ['js', 'wait', 'show', 'worker'];
// One row per frame start. js: the previous frame's own work. wait: from its end
// to the display callback. show: from that callback to the frame, which holds the
// browser's display update. worker: applying match Worker answers, taken out of
// the last two, so the four add up. draw: the part of js spent in the 3D draw.
// ends: the last row of each measured stretch; the row after it is another time.
export function summarizeStalls(rows, ends = []) {
  const stalls = rows.filter(r => r.total >= STALL_MS), most = {};
  for (const r of stalls) { const key = PARTS.reduce((a, b) => r[b] > r[a] ? b : a); most[key] = (most[key] || 0) + 1; }
  const parts = list => Object.fromEntries([...PARTS, 'draw'].map(k => [k, round(mean(list.map(r => r[k])))]));
  const beat = rows.some(r => Number.isFinite(r.stuck)) ? { stuck: spread(rows.map(r => r.stuck)), stuckInStalls: round(mean(stalls.map(r => r.stuck))) } : {};
  const collected = rows.filter(r => Number.isFinite(r.gc));
  // collections: all, and those reported in a stall. An answer can come one frame late.
  const gc = collected.length ? { gc: collected.reduce((n, r) => n + r.gc, 0), gcStalls: rows.filter((r, i) => r.total >= STALL_MS && (r.gc || !ends.includes(r) && rows[i + 1]?.gc)).length } : {};
  const worst = [...stalls].sort((a,b) => b.total - a.total).slice(0,8);
  return { frames: rows.length, ...gc, ...longIntervals(rows.map(r => r.total)), each: Object.fromEntries(['total', ...PARTS, 'draw'].map(k => [k, spread(rows.map(r => r[k]))])), ...beat,
    stalls: stalls.length, stallMs: round(mean(stalls.map(r => r.total))), stallParts: stalls.length ? parts(stalls) : null, largestPart: most,
    worstAtMs: worst.map(r => round(r.atMs)),
    worst: worst.map(r => [r.total, r.js, r.wait, r.show, r.worker, r.draw].map(round)) };
}
// Per match step: [own ms, ms with everything inside, calls, longest single call].
export function summarizeScopes(rows, per) {
  const sum = {}, count = rows.reduce((n, r) => n + per(r), 0);
  for (const r of rows) for (const [label, v] of Object.entries(r.scopes)) { const to = sum[label] ||= [0, 0, 0, 0]; for (let i = 0; i < 3; i++) to[i] += v[i]; to[3] = Math.max(to[3], v[3]); }
  return count ? Object.fromEntries(Object.entries(sum).sort((a, b) => b[1][0] - a[1][0]).map(([label, v]) => [label, [round(v[0] / count), round(v[1] / count), round(v[2] / count), round(v[3])]])) : null;
}
const topScopes = scopes => Object.entries(scopes).sort((a, b) => b[1][0] - a[1][0]).slice(0, 6).map(([label, v]) => [label, round(v[0]), v[2]]);
// The last callback may have no following interval. Export a bounded sample.
export function summarizePage(rows) {
  const describe = r => ({ atMs: r.atMs, traceFrame: r.traceFrame ?? null, ms: round(r.ms), unscopedMs: round(r.unscopedMs),
    ticks: r.ticks, input: r.input, mutations: r.mutations, styleOrClass: r.styleOrClass,
    interval: r.interval ? ['total', ...PARTS, 'draw'].map(k => round(r.interval[k])) : null,
    top: topScopes(r.scopes) });
  return { frames: rows.length, scopes: summarizeScopes(rows, () => 1),
    unscopedMs: spread(rows.map(r => r.unscopedMs)),
    worst: [...rows].sort((a,b) => b.ms - a.ms).slice(0,6).map(describe),
    longestIntervals: rows.filter(r => r.interval).sort((a,b) => b.interval.total - a.interval.total).slice(0,6).map(describe),
    recent: rows.slice(-8).map(describe),
    scopeColumns: ['selfMsPerFrame','inclusiveMsPerFrame','callsPerFrame','longestInclusiveMs'],
    intervalColumns: ['totalMs','jsMs','waitMs','showMs','workerMs','drawMs'],
    note: 'liveCalls only. atMs is page monotonic time. traceFrame joins telemetry.uploads, events and resources. Self excludes nesting. unscopedMs includes instrumentation. Input and its mutations precede callback start. Frame mutations cover observed HUD/pads DOM, not forced layout. Pointer latency ends at callback start, not display.' };
}
export function summarizeWorker(rows) {
  if (!rows.length) return null;
  const perStep = r => r.ms / r.steps, slowest = [...rows].sort((a, b) => perStep(b) - perStep(a)), few = slowest.slice(0, Math.max(1, Math.ceil(rows.length * .05)));
  return { messages: rows.length, steps: rows.reduce((n, r) => n + r.steps, 0), msPerStep: spread(rows.map(perStep)), scopes: summarizeScopes(rows, r => r.steps),
    slowest5pct: { msPerStep: round(mean(few.map(perStep))), scopes: summarizeScopes(few, r => r.steps) },
    worst: slowest.slice(0, 5).map(r => ({ ms: round(r.ms), steps: r.steps, top: topScopes(r.scopes) })) };
}

function captureDrawCounts(block, render) {
  // Diagnostic-only counters. No retained per-render objects or new GL queries.
  if (Number.isFinite(render?.calls)) { block.callsSum += render.calls; block.callsN++; }
  if (Number.isFinite(render?.triangles)) { block.trisSum += render.triangles; block.trisN++; }
}
const newBlock = (arm, from) => ({ arm, gap: [], gpu: [], cpu: [], from, callsSum: 0, callsN: 0, trisSum: 0, trisN: 0 });

export function summarizeBlocks(blocks, base = 'base') {
  const fields = ['gap', 'gpu', 'cpu'], arms = {};
  const value = (block, field) => field === 'gap' ? mean(block.gap) : median(block[field]);
  blocks.forEach((block, i) => {
    const arm = arms[block.arm] ||= { blocks: 0, frames: 0, gap: [], gpu: [], cpu: [], callsSum: 0, callsN: 0, trisSum: 0, trisN: 0, d: { gap: [], gpu: [], cpu: [] } };
    arm.blocks++; arm.frames += block.gap.length;
    if (block.callsN > 0) { arm.callsSum += block.callsSum; arm.callsN += block.callsN; }
    if (block.trisN > 0) { arm.trisSum += block.trisSum; arm.trisN += block.trisN; }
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
    // Average the finite readings weighted by their sample counts, not by blocks.
    const row = out[name] = { blocks: a.blocks, frames: a.frames,
      calls: a.callsN ? round(a.callsSum / a.callsN) : null,
      tris: a.trisN ? round(a.trisSum / a.trisN) : null,
      callsN: a.callsN, trisN: a.trisN };
    for (const f of fields) {
      row[f] = a[f].length ? { mean: round(mean(a[f])), ...spread(a[f]), n: a[f].length,
        ...(f === 'gap' ? longIntervals(a[f]) : {}) } : null;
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
      if (query == null) { stats.skipped++; return draw(); }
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

// Use an untimed frozen baseline warm-up for per-pass queries so that
// these never nest inside a whole-draw query or require additional draws.
export function profilePasses(R, timer, samples, now) {
  const undo = [], renderer = R.renderer;
  try {
    for (const [index, pass] of (R.composer?.passes ?? []).entries()) {
      if (!pass?.enabled || typeof pass.render !== 'function') continue;
      const original = pass.render, own = Object.hasOwn(pass, 'render');
      const row = samples[index] ??= { index, name: pass.constructor?.name, cpu: [], gpu: [], calls: [], tris: [] };
      function capture(...args) {
        const stats = renderer.info.render, calls = stats.calls, tris = stats.triangles;
        let result;
        timer.time(row.gpu, () => {
          const at = now();
          result = original.apply(this, args);
          row.cpu.push(now() - at);
        });
        if (stats.calls >= calls && stats.triangles >= tris) {
          row.calls.push(stats.calls - calls); row.tris.push(stats.triangles - tris);
        }
        return result;
      }
      try { pass.render = capture; } catch { continue; }
      undo.push(() => { if (pass.render === capture) { if (own) pass.render = original; else delete pass.render; } });
    }
    R.render();
  } finally { for (const restore of undo.reverse()) restore(); }
}

// Written by context-loss.mjs when this device last ended the WebGL context.
function lastLoss(env, match) {
  if (match?.opts?.range) return lastPracticeContextLoss(env);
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
function restyle(list, key, to) {
  const saved = list.map(el => [el, el.style.getPropertyValue(key), el.style.getPropertyPriority(key)]);
  for (const el of list) el.style.setProperty(key, to, 'important');
  return () => { for (const [el, value, priority] of saved) value ? el.style.setProperty(key, value, priority) : el.style.removeProperty(key); };
}
// `pads`: the touch controls while the user plays. Without a box they take no touch, so the
// player would stand still and the frame would look cheaper than hiding the HUD makes it.
function hideOverlays(env, canvas, keep, pads = null) {
  const list = [...env.document.body.children].filter(el => el !== keep && !el.contains(canvas) && !/^(SCRIPT|STYLE|LINK)$/.test(el.tagName));
  const back = [restyle(list.filter(el => el !== pads), 'display', 'none'), restyle(list.filter(el => el === pads), 'opacity', '0')];
  return () => { for (const fn of back) fn(); };
}
const LIVE_CHANGES = {
  liveNoHud: hideOverlays,
  liveNoPads: (env, canvas, keep, pads) => pads ? restyle([pads], 'opacity', '0') : null,
  liveNoMarks: env => { const list = [...env.document.querySelectorAll('.iw-mks')]; return list.length ? restyle(list, 'display', 'none') : null; },
  liveOldHud: env => { const list = env.document.documentElement.classList; if (list.contains(SMALL_LAYERS_OFF)) return null; list.add(SMALL_LAYERS_OFF); return () => list.remove(SMALL_LAYERS_OFF); },
};
function setPixelRatio(R, pr) {
  R.renderer.setPixelRatio(pr);
  if (typeof R.composer.setPixelRatioAndSize === 'function') R.composer.setPixelRatioAndSize(pr, R._w, R._h);
  else { R.composer.setPixelRatio(pr); R.composer.setSize(R._w, R._h); }
  R._fxaaTexel(R._w, R._h, pr);
}

const liveCounters = (game, at) => ({
  dropped: game.matchWorkerStats?.droppedSeconds,
  at, ticks: game.s3Clock?.ticks, work: game._iwWorkAcc, workN: game._iwWorkN,
  posted: game.platform?.driver?.metrics?.posted, early: game.platform?.driver?.metrics?.ahead,
});
const liveCounterDelta = (after, before) => Number.isFinite(after) && Number.isFinite(before) && after >= before ? after - before : null;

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
  frames = 18, skipFrames = 6, blockMs = 900, budgetMs = 80000, fullLiveMs = 2000 } = {}) {
  const blocked = breakdownBlockedReason(game, world, env) || (set === 'worker' && workerBlocked(game));
  if (blocked) throw new Error(blocked);
  if (set === 'worker') return measureWorker({ game, world, env, now, signal, onProgress });
  let paceCheck = null, paceBaseline = null, paceChanged = null, paceInvalid = null;
  const checkPace = () => {
    if (paceCheck && paceInvalid === null) paceInvalid = paceCheck();
  };
  const deep = set === 'deep', full = set === 'full';
  const stallSet = set === 'stall' || full, paceSet = set === 'pace', liveOnly = paceSet || set === 'stall';
  const liveArms = full ? FULL_LIVE_ARMS : paceSet ? PACE_ARMS : stallSet ? STALL_ARMS : LIVE_ARMS;
  if (deep) { liveRounds = 0; frozenRounds = 6; }
  if (liveOnly) { liveRounds = 6; frozenRounds = 0; liveMs = Math.max(liveMs, 2000); }
  if (full) { liveMs = Math.max(liveMs, fullLiveMs); frozenRounds = Math.min(frozenRounds, 3); budgetMs = 200000; }
  const afterPaint = game.platform?.driver?.afterPaint?.() ?? null;
  const R = game.R, renderer = R.renderer, gl = renderer.getContext(), canvas = renderer.domElement, match = world.match, platform = game.platform;
  const flightRows = () => match?.opts?.range
    ? (world.match === match ? game.practiceGraphics?.rows() ?? null : null)
    : game.flightLog?.rows() ?? null;
  const timer = gpuTimer(gl), undo = [], live = [], frozen = [], skipped = {}, startedAt = now();
  // Wake only the currently pending waits. A persistent Promise.race against
  // one abort promise would accumulate a reaction for every diagnostic frame.
  const pending = new Set();
  let interruption = null;
  const interrupt = message => {
    if (interruption) return;
    interruption = new Error(message);
    for (const stop of pending) stop(interruption);
  };
  const waitFor = enqueue => {
    let stop, remove;
    const promise = new Promise((resolve, reject) => {
      if (interruption) { reject(interruption); return; }
      stop = reason => {
        if (!pending.delete(stop)) return;
        try { remove?.(); } catch { /* an already-retired browser callback does not block cleanup */ }
        if (reason) reject(reason); else resolve();
      };
      pending.add(stop);
      try {
        remove = enqueue(value => { if (pending.delete(stop)) resolve(value); });
      } catch (error) { stop(error); }
    });
    return { promise, cancel: () => stop?.() };
  };
  const frameTicket = () => waitFor(resolve => {
    const frame = env.requestAnimationFrame(resolve);
    return () => env.cancelAnimationFrame?.(frame);
  });
  const next = () => frameTicket().promise;
  // A task of its own: it can run after the browser has finished this frame.
  const channel = env.MessageChannel ? new env.MessageChannel() : null;
  const tasks = new Map();
  let taskId = 0;
  if (channel) {
    channel.port1.onmessage = event => {
      const callback = tasks.get(event.data);
      tasks.delete(event.data);
      callback?.();
    };
    undo.push(() => { channel.port1.onmessage = null; channel.port1.close(); channel.port2.close(); });
  }
  const taskTicket = () => waitFor(resolve => {
    const id = ++taskId;
    tasks.set(id, resolve);
    try { channel.port2.postMessage(id); }
    catch (error) { tasks.delete(id); throw error; }
    return () => tasks.delete(id);
  });
  const task = () => taskTicket().promise;
  // A hidden page may not get another rAF at all. Do not wait for it to restore
  // the renderer/profiler, including when the capture froze the simulation.
  const onVisibility = () => { if (env.document.hidden) interrupt('画面が隠れたため中止しました'); };
  const onAbort = () => interrupt('中止しました');
  const onContextLost = () => interrupt('描画が中断されたため中止しました');
  env.document.addEventListener?.('visibilitychange', onVisibility);
  signal?.addEventListener?.('abort', onAbort, { once: true });
  canvas?.addEventListener?.('webglcontextlost', onContextLost);
  undo.push(() => {
    env.document.removeEventListener?.('visibilitychange', onVisibility);
    signal?.removeEventListener?.('abort', onAbort);
    canvas?.removeEventListener?.('webglcontextlost', onContextLost);
  });
  const check = () => {
    if (interruption) throw interruption;
    if (signal?.aborted) throw new Error('中止しました');
    if (env.document.hidden) throw new Error('画面が隠れたため中止しました');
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
    if (paceSet) {
      // The live experiment changes presentation order, not render conditions.
      // Check actual backing pixels as well as CSS size (a DPR change can
      // leave the viewport unchanged). These are plain reads, not GL queries.
      const w = R._w, h = R._h, width = canvas.width, height = canvas.height, dpr = env.devicePixelRatio;
      const level = world.level, weapon = match.local?.weaponId || match.local?.weapon?.id;
      const worker = game.matchWorkerStats?.state, quality = game.settings?.quality, fps = game.settings?.frameRate;
      const shadows = renderer.shadowMap?.enabled, bloom = R.bloom?.enabled, fxaa = R.fxaa?.enabled;
      const actors = match.actors?.length;
      const readConditions = () => {
        const activeRenderer = R.renderer, activeCanvas = activeRenderer?.domElement;
        return { viewport: [R._w, R._h], drawingBuffer: [activeCanvas?.width ?? null, activeCanvas?.height ?? null],
          pixelRatio: round(activeRenderer?.getPixelRatio?.()), dpr: env.devicePixelRatio ?? null,
          stage: world.level?.layout?.id || world.level?.manifest?.id || game.mapDef?.id || null,
          weapon: match.local?.weaponId || match.local?.weapon?.id || null, actors: match.actors?.length ?? null,
          worker: game.matchWorkerStats?.state ?? null, quality: game.settings?.quality ?? null,
          frameRate: game.settings?.frameRate ?? null, shadows: activeRenderer?.shadowMap?.enabled ?? null,
          bloom: R.bloom?.enabled ?? null, fxaa: R.fxaa?.enabled ?? null };
      };
      paceBaseline = readConditions();
      paceCheck = () => {
        let reason = null;
        if (R.renderer !== renderer || renderer.domElement !== canvas) reason = '描画器';
        else if (R._w !== w || R._h !== h || canvas.width !== width || canvas.height !== height ||
            renderer.getPixelRatio() !== ratio || env.devicePixelRatio !== dpr) reason = '表示領域 / 描画解像度';
        else if (world.level !== level || (match.local?.weaponId || match.local?.weapon?.id) !== weapon ||
            match.actors?.length !== actors) reason = 'ステージ / ブキ / 人数';
        else if (game.settings?.quality !== quality || game.settings?.frameRate !== fps ||
            renderer.shadowMap?.enabled !== shadows || R.bloom?.enabled !== bloom || R.fxaa?.enabled !== fxaa) reason = '画質 / FPS設定';
        else if (game.matchWorkerStats?.state !== worker) reason = 'Workerの状態';
        if (reason !== null) paceChanged = readConditions();
        return reason;
      };
    }
    own(game, '_dynRes', () => {});
    const draw = R.render;
    let block = null, last = null, drawNothing = false, drawTwice = false, drawMs = 0;
    own(R, 'render', function (...args) {
      // A frame drawn at a transient size invalidates the experiment even if
      // the viewport changes back before the next diagnostic rAF callback.
      if (paceCheck && block) {
        checkPace();
        if (paceInvalid !== null) return draw.apply(this, args);
      }
      const at = now();
      if (block && at >= block.from) {
        if (last !== null) block.gap.push(at - last); // the first measured draw has no gap
        last = at;
      }
      if (drawNothing) return undefined;
      const sink = block && at >= block.from ? block : null;
      // Reading a query can hold up the page, so while playing only one arm asks.
      timer.time(sink?.rows && sink.arm !== 'liveTimed' ? null : sink?.gpu, () => { draw.apply(this, args); if (drawTwice) draw.apply(this, args); });
      drawMs += now() - at;
      const elapsed = sink ? now() - at : null;
      // The native renderer can resize from inside render() itself.
      if (paceCheck && block) checkPace();
      if (sink && paceInvalid === null) { sink.cpu.push(elapsed); captureDrawCounts(sink, renderer.info.render); }
      return undefined;
    });
    if (paceSet) { const old = game.frameAhead; undo.push(() => { game.frameAhead = old; }); }
    const total = liveRounds + frozenRounds;
    const speed = [], tick = { sim: [], pack: [], trip: [], steps: [], queue: [], outsideService: [] }, driver = platform?.driver;
    const work = [], frameScopes = [], workerSpeed = [], decode = [], missing = {};
    const longFrames = full ? watchLongFrames(env) : null;
    if (longFrames) undo.push(() => longFrames.restore());
    let scopes = null, glCalls = null, activity = null, busy = 0, stuck = 0, askSpeed = false;
    const glTotal = {}, glSlow = [], memory = [], passSamples = [];
    const detailed = () => full && ['liveCalls', 'liveNoHud'].includes(block?.arm);
    const sampleMemory = () => { if (full) try { memory.push(estimateGpuMemory(world, R)); } catch (error) { memory.push({ error: String(error).slice(0, 80) }); } };
    sampleMemory();
    if (stallSet) {
      const applied = () => game.matchWorkerStats?.presentMs || 0;
      let previous = null, called = 0, ended = null, js = 0, draw = 0, workerAt = 0, workerCalled = 0;
      const collector = watchGc(env, now);
      if (driver?._callback && driver._deliver) {
        const deliver = driver._deliver, callback = driver._callback;
        own(driver, '_deliver', function (...args) { called = now(); workerCalled = applied(); return deliver.apply(this, args); });
        own(driver, '_callback', function (...args) {
          const start = now(), worker = applied(), gc = collector?.take(); // every frame, so that a row holds its own only
          collector?.frame();
          if (block?.rows && ended !== null && ended - js >= block.from) {
            // An early frame (third argument) starts without a display callback, even
            // when one came and was passed over: all of it is waiting.
            const delivered = !args[2] && called >= ended;
            const at = delivered ? called : start, workerAtCall = delivered ? workerCalled : worker;
            const interval = { atMs: ended - js, total: start - ended + js, js, wait: Math.max(0, at - ended - (workerAtCall - workerAt)),
              show: Math.max(0, start - at - (worker - workerAtCall)), worker: worker - workerAt, draw, ...(collector ? { gc } : {}), ...(block.arm === 'liveBeat' ? { stuck } : {}) };
            block.rows.push(interval);
            // The new callback ends the preceding start-to-start interval.
            if (previous) previous.interval = interval;
          }
          previous = null;
          const outside = scopes?.take(), input = activity?.take(start);
          const tick = game.s3Clock?.ticks;
          const trace = scopes && game.flightLog?.trace, beforeFrame = trace?.frameNumber;
          drawMs = 0; stuck = 0;
          try { return callback.apply(this, args); }
          finally { ended = now(); js = ended - start; busy += js; draw = drawMs; workerAt = applied();
            if (scopes) {
              const row = scopes.take(), dom = activity.take(ended);
              if (block && start >= block.from) {
                const self = Object.values(row).reduce((n, v) => n + v[0], 0);
                previous = { atMs: round(start), traceFrame: trace?.frameNumber > beforeFrame ? trace.frameNumber : null,
                  ms: js, scopes: row, unscopedMs: Math.max(0, js - self),
                  ticks: Number.isFinite(tick) ? game.s3Clock.ticks - tick : null,
                  input: { ...input, lastInputToStartMs: round(input.lastInputToStartMs), handlerMs: round(outside.pointer?.[1] ?? 0) },
                  mutations: dom.mutations, styleOrClass: dom.styleOrClass };
                frameScopes.push(previous);
              }
            }
          }
        });
      }
      // The match Worker times its own steps when a message carries a tag.
      const sent = new Map(); let tag = 0;
      own(game, '_iwDebugPhases', { awaiting: true, now, stampSend(message, queuedAt) {
          message.profilerTag = ++tag;
          if (sent.size > 64) sent.clear();
          sent.set(tag, { at: now(), queuedAt });
          if (full && (detailed() || askSpeed)) { message.profilerDetail = { scopes: detailed(), speed: askSpeed }; askSpeed = false; } },
        receive(data, arrival, read) {
          const v = data?.profilerTimes, entry = v && sent.get(v.tag);
          if (!entry) return false;
          const { at, queuedAt } = entry;
          sent.delete(v.tag);
          if (Number.isFinite(v.speed)) workerSpeed.push(v.speed);
          if (Number.isFinite(read)) decode.push(read - arrival);
          if (v.missing) missing.worker = v.missing;
          if (v.scopes) { if (block && at >= block.from && data.count > 0) work.push({ ms: v.sim, steps: data.count, scopes: v.scopes }); return false; }
          if (block && at >= block.from && data.count > 0) {
            tick.sim.push(v.sim / data.count);
            tick.pack.push(v.pack);
            tick.trip.push(arrival - at);
            tick.steps.push(data.count);
            if (Number.isFinite(queuedAt) && queuedAt >= block.from && queuedAt <= at) tick.queue.push(at - queuedAt);
            // Pair each reply before computing percentiles. The residual includes
            // scheduling on both threads and any earlier work still in flight.
            const outside = arrival - at - v.sim - v.pack;
            if (Number.isFinite(outside)) tick.outsideService.push(Math.max(0, outside));
          }
          return false;
        } });
    }
    // How long the page thread cannot run anything, apart from the game's own work.
    let beating = null;
    const beat = async () => {
      if (!channel) return;
      const owner = beating = block;
      const applied = () => game.matchWorkerStats?.presentMs || 0;
      for (let at = now(), js = busy, w = applied(); beating === owner;) {
        await task();
        if (beating !== owner) return;
        const t = now(), v = applied();
        stuck = Math.max(stuck, t - at - (busy - js) - (v - w)); at = t; js = busy; w = v;
      }
    };
    const detail = () => {
      scopes = createScopes(now); wrapPresentation(scopes, world, game);
      const mobile = game.input?.mobile;
      if (mobile) for (const method of ['_down','_move','_up']) scopes.wrap(mobile, method, 'pointer', true);
      activity = watchFrameActivity(env, game);
      glCalls = watchGl(gl, now, () => scopes?.current ?? null);
      return () => {
        missing.page = [...new Set(scopes.missing)]; activity.restore(); activity = null; glCalls.restore(); scopes.restore();
        for (const [name, v] of Object.entries(glCalls.calls)) if (v[0]) { const to = glTotal[name] ||= [0, 0, 0]; to[0] += v[0]; to[1] += v[1]; to[2] = Math.max(to[2], v[2]); }
        glSlow.push(...glCalls.slow); scopes = glCalls = null;
      };
    };
    let glFrames = 0, groups = null, usable = [], stopped = null, played = null;
    try {
    check();
    for (let r = 0; r < liveRounds; r++) {
      if (stallSet) { speed.push(fixedWork(now)); askSpeed = full; }
      onProgress(r / total, 'プレイ中の測定');
      for (const arm of planRound(liveArms.slice(1), r, full ? 2 : 1, 'live')) {
        checkPace(); check();
        if (paceInvalid !== null) break;
        const pads = game.input?.mobile?.root ?? null, change = LIVE_CHANGES[arm], restore = change?.(env, canvas, keep, pads) ?? null;
        // Nothing to change here: a plain block under this name would read as "no effect".
        if (change && !restore) { skipped[arm] = '対象なし'; continue; }
        drawNothing = arm === 'liveNoDraw';
        if (paceSet) game.frameAhead = arm === 'liveAhead';
        const t0 = now(), windowAt = t0 + liveSkipMs, stopAt = windowAt + liveMs;
        let first = liveSkipMs <= 0 ? liveCounters(game, t0) : null, lastSample = null;
        let end = t0;
        block = newBlock(arm, first ? t0 : Infinity);
        if (stallSet) block.rows = [];
        last = null;
        const lag = [], held = [], undetail = arm === 'liveCalls' ? detail() : null, framesAt = driver?.metrics?.frames || 0;
        if (arm === 'liveBeat') beat().catch(error => interrupt(error.message));
        try {
          while (now() < stopAt) {
            await next(); check(); checkPace();
            if (paceInvalid !== null) break;
            const at = end = now();
            // A callback crossing the warm-up boundary can already have drawn,
            // simulated or queued a message. Admit only work after this snapshot.
            if (!first && at >= windowAt && at < stopAt) {
              first = liveCounters(game, at);
              block.from = at;
            } else if (first) {
              // Was the user playing? Blocks without a finger on the screen are not comparable.
              if (pads) held.push(game.input.mobile._ptr?.size > 0 ? 1 : 0);
              // Fixed ticks sent to the match Worker but not acknowledged yet,
              // not the age of the state actually displayed.
              const w = game.matchWorkerStats;
              if (w?.state === 'running' && Number.isFinite(w.sentTicks - w.ticks)) lag.push(w.sentTicks - w.ticks);
            }
            timer.poll();
          }
          if (first) lastSample = liveCounters(game, end);
        } finally { restore?.(); undetail?.(); beating = null; drawNothing = false; if (undetail) glFrames += (driver?.metrics?.frames || 0) - framesAt; }
        if (paceInvalid !== null) { block = null; break; }
        const span = lastSample ? lastSample.at - first.at : 0;
        const n = span > 0 ? liveCounterDelta(lastSample.workN, first.workN) : null;
        const work = span > 0 ? liveCounterDelta(lastSample.work, first.work) : null;
        const ticks = span > 0 ? liveCounterDelta(lastSample.ticks, first.ticks) : null;
        block.dropped = span > 0 ? liveCounterDelta(lastSample.dropped, first.dropped) : null;
        block.jsMs = n > 0 && work !== null ? round(work * 1000 / n) : null;
        block.ticksPerSecond = ticks !== null ? round(ticks * 1000 / span) : null;
        block.posted = span > 0 ? liveCounterDelta(lastSample.posted, first.posted) : null;
        block.early = span > 0 ? liveCounterDelta(lastSample.early, first.early) : null;
        block.observedMs = span > 0 ? span : null;
        block.lag = lag; block.held = held; live.push(block); block = null;
      }
      if (paceInvalid !== null) break;
      onProgress((r + 1) / total, 'プレイ中の測定');
    }
    played = flightRows(); // the frozen part would push the play out of it
    // Resizing after the last capture cannot invalidate data already acquired.
    paceCheck = null;
    if (paceInvalid !== null) timer.dispose();
    // Same picture from here on. The platform driver skips every frozen frame.
    if (!liveOnly) { game.debug.freeze(); undo.push(() => game.debug.unfreeze()); }
    groups = groupScene(world); const scene = world.scene;
    // The pace arms never set pixel ratio. A real resize belongs to the game,
    // not to this diagnostic, and must not be rolled back on cancellation.
    if (!paceSet) undo.push(() => { if (renderer.getPixelRatio() !== ratio) setPixelRatio(R, ratio); });
    const material = flatMaterial ? flatMaterial() : null;
    if (material) undo.push(() => material.dispose());
    const hide = key => groups[key].length ? hideMeshes(groups[key]) : null;
    const inkMesh = groups.ink.find(o => /^native-game-ink/.test(o.name)), inkMaterial = inkMesh?.material;
    let variant = null, pace = null;
    if ((deep || full) && inkMaterial?.onBeforeCompile) {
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
    for (const arm of liveOnly ? [] : full ? new Set([...FROZEN_ARMS, ...DEEP_ARMS].filter(arm => !FULL_SKIPS.has(arm))) : deep ? DEEP_ARMS : FROZEN_ARMS) {
      check(); await next(); check();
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
      const start = now(), frame = frameTicket(), advance = frame.promise.then(() => true);
      let at = start, longest = 0, beats = 0, beat = null;
      try {
        for (;;) {
          beat = taskTicket();
          if (await Promise.race([advance, beat.promise.then(() => false)])) break;
          check();
          const t = now(); longest = Math.max(longest, t - at); at = t; beats++;
        }
        if (current.from === 0) (current.beat ||= []).push([now() - start, Math.max(longest, now() - at), beats]);
      } finally { beat?.cancel(); frame.cancel(); }
    };
    // Draw as soon as at most one earlier frame is unfinished on the GPU.
    const fences = [];
    const roomForFrame = async current => {
      const t0 = now(); let frames = 0, waiting = true, handle;
      const count = () => { if (waiting) { frames++; handle = env.requestAnimationFrame(count); } };
      handle = env.requestAnimationFrame(count);
      try {
        do {
          await task(); check();
          while (fences.length && gl.getSyncParameter(fences[0], gl.SYNC_STATUS) === gl.SIGNALED) gl.deleteSync(fences.shift());
        } while (fences.length > 1 && now() - t0 < 200);
      } finally { waiting = false; env.cancelAnimationFrame?.(handle); }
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
        const current = newBlock(arm, Infinity);
        block = current; last = null;
        try {
          for (let n = 0, t0 = 0; ; n++) {
            if (pace === 'beat' && n) await beatUntilFrame(current);
            else if (pace === 'free' && n) {
              try { await roomForFrame(current); }
              catch (error) { check(); skipped.free = error.message; current.gap = []; current.gpu = []; current.cpu = []; current.shown = []; break; }
            }
            else { await next(); if (pace === 'after') await task(); }
            check(); timer.poll();
            if (n === skipFrames) { current.from = 0; t0 = now(); }
            if (n > skipFrames && (current.gap.length >= frames || (now() - t0 > blockMs && current.gap.length >= 4))) break;
            renderer.info.reset();
            if (full && arm === 'base' && n === skipFrames - 1) profilePasses(R, timer, passSamples, now);
            else R.render();
            if (pace === 'after' || pace === 'free') gl.flush();
            if (pace === 'free') fences.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0));
          }
        } finally { block = null; restore?.(); for (const f of fences.splice(0)) gl.deleteSync(f); }
        if (!skipped[arm]) frozen.push(current);
      }
    }
    for (let i = 0; i < 30 && timer.poll(); i++) { await next(); check(); }
    check();
    } catch (error) {
      // A long run keeps what it has when the match ends or the picture is lost.
      if (!full || !live.length) throw error;
      stopped = String(error?.message || error).slice(0, 160);
    }
    groups ||= groupScene(world);
    sampleMemory();
    const revision = /_versions\/([a-f\d]{12})/.exec(env.document.baseURI || '')?.[1] ?? null;
    let gpuName = null;
    try { const info = gl.getExtension('WEBGL_debug_renderer_info'); gpuName = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)).slice(0, 80) : null; } catch { /* masked */ }
    const liveSummary = summarizeBlocks(live, 'live');
    for (const arm of liveArms) if (liveSummary[arm]) {
      const own = live.filter(b => b.arm === arm);
      const sumComplete = key => own.every(b => Number.isFinite(b[key])) ? own.reduce((n, b) => n + b[key], 0) : null;
      liveSummary[arm].postedFrames = sumComplete('posted');
      liveSummary[arm].earlyFrames = sumComplete('early');
      if (stallSet) liveSummary[arm].workerDroppedSeconds = round(sumComplete('dropped'));
      liveSummary[arm].observedMs = round(sumComplete('observedMs'));
      liveSummary[arm].jsMs = round(median(own.map(b => b.jsMs).filter(Number.isFinite)));
      const lag = own.flatMap(b => b.lag), held = own.flatMap(b => b.held);
      if (held.length) liveSummary[arm].touchedShare = round(mean(held));
      liveSummary[arm].workerLagTicks = lag.length ? { mean: round(mean(lag)), p95: round(p95(lag)), n: lag.length } : null;
      if (stallSet) liveSummary[arm].between = summarizeStalls(own.flatMap(b => b.rows), own.map(b => b.rows.at(-1)));
      liveSummary[arm].ticksPerSecond = round(median(own.map(b => b.ticksPerSecond).filter(Number.isFinite)));
    }
    if (stallSet) {
      speed.push(fixedWork(now));
      Object.assign(report, { fixedWorkMs: speed.map(round), workerStep: Object.fromEntries(Object.entries(tick).map(([k, v]) => [k, spread(v)])) });
    }
    if (stallSet) report.workerStepNote = 'sim is ms per tick. pack and trip are ms per batch. queue ms from oldest queued input to dispatch. outsideService ms from dispatch to receipt excluding batch simulation and packing, including scheduling. workerDroppedSeconds sums discarded clock time in observed windows.';
    if (full) {
      const per = Math.max(1, glFrames), list = Object.entries(glTotal).map(([name, v]) => [name, round(v[0] / per), round(v[1] / per), round(v[2])]);
      const timedMost = [...list].sort((a, b) => b[2] - a[2]).slice(0, 20), calledMost = [...list].sort((a, b) => b[1] - a[1]).slice(0, 12);
      Object.assign(report, { stopped, workerDetail: summarizeWorker(work), workerFixedWorkMs: workerSpeed.map(round), workerReadMs: spread(decode),
        pageDetail: summarizePage(frameScopes),
        browserLongFrames: longFrames?.take() ?? null,
        frozenPasses: passSamples.filter(r => r?.cpu.length).map(r => ({ index:r.index, name:r.name, frames:r.cpu.length,
          calls:round(mean(r.calls)), triangles:round(mean(r.tris)), cpuMs:spread(r.cpu), gpuMs:spread(r.gpu), gpuSamples:r.gpu.length })),
        inkSource: groups.ink.length ? 'native-overlay' : game.levelMat?.userData?.uniforms?.uPaint ? 'level-material' : 'no-visible-native-overlay',
        glCalls: { frames: glFrames, perFrame: Object.fromEntries([...new Map([...timedMost, ...calledMost].map(v => [v[0], v.slice(1)]))]), slow: glSlow.length, slowest: glSlow.sort((a, b) => b[0] - a[0]).slice(0, 16).map(v => [round(v[0]), ...v.slice(1)]) },
        gpuMemory: memory, notWrapped: missing, logColumns: FLIGHT_COLUMNS, log: played ?? flightRows() });
    }
    // Keep completed raw summaries for troubleshooting but never publish a
    // subtraction or sensitivity conclusion for an invalid comparison.
    if (paceInvalid !== null) for (const [arm, row] of Object.entries(liveSummary)) {
      if (arm !== 'live') row.dgap = row.dgpu = row.dcpu = null;
    }
    const frozenSummary = summarizeBlocks(frozen.filter(b => !skipped[b.arm]));
    const beats = frozen.flatMap(b => b.beat || []), shown = skipped.free ? [] : frozen.flatMap(b => b.shown || []);
    // Per frame: ms from the end of the draw to the next frame, the longest
    // stretch in it without a task, and how many tasks ran.
    if (beats.length) frozenSummary.beat.wait = { ms: round(median(beats.map(b => b[0]))), stuck: round(median(beats.map(b => b[1]))), stuckP95: round(p95(beats.map(b => b[1]))), tasks: median(beats.map(b => b[2])) };
    if (shown.length) frozenSummary.free.framesPerDraw = round(mean(shown));
    Object.assign(report, {
      complete: !stopped && paceInvalid === null, seconds: round((now() - startedAt) / 1000), revision,
      ...(paceSet ? { comparison: { status: paceInvalid === null ? 'compared' : 'conditions-differ',
        ...(paceInvalid !== null ? { reason: paceInvalid, before: paceBaseline, after: paceChanged } : {}) } } : {}),
      where: { ...(paceBaseline ? {stage: paceBaseline.stage, weapon: paceBaseline.weapon, actors: paceBaseline.actors,
        quality: paceBaseline.quality, shadows: paceBaseline.shadows, worker: paceBaseline.worker} :
        {stage: world.level?.layout?.id || world.level?.manifest?.id || game.mapDef?.id || null, weapon: match.local?.weaponId || match.local?.weapon?.id || null,
          actors: match.actors?.length ?? null, quality: game.settings?.quality ?? null, shadows: renderer.shadowMap?.enabled ?? null,
          worker: game.matchWorkerStats?.state ?? null}), timeLeft: round(match.time), workerAdmission: game.matchWorkerAdmission ?? null,
          workerAdmissionReason: game.matchWorkerAdmissionReason ?? null, workerFailure: game.matchWorkerStats?.failureReason ?? null },
      device: { gpu: gpuName, dpr: paceBaseline ? paceBaseline.dpr : env.devicePixelRatio ?? null,
        viewport: paceBaseline?.viewport ?? [R._w, R._h], pixelRatio: round(ratio), drawingBuffer: paceBaseline?.drawingBuffer ?? [canvas.width, canvas.height],
        afterPaint, cores: env.navigator?.hardwareConcurrency ?? null, touch: !!game.mobile?.touch },
      drawCounterSample: 'mean of available renderer.info readings after measured render calls, not total GPU commands',
      gpuTimer: timer.stats, lastContextLoss: lastLoss(env, match), ...(match?.opts?.range ? { lastRecordedLoss: lastLoss(env) } : {}), live: liveSummary, frozen: frozenSummary, skipped,
      baseByTime: frozen.filter(b => b.arm === 'base').map(b => [round(mean(b.gap)), round(median(b.gpu))]),
      objects: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])),
      note: 'ms. gap=interval between draws, gpu=EXT_disjoint_timer_query elapsed around the draw, cpu=JS time inside the draw. d*=arm minus neighbouring baselines. Deltas are not additive. Live counters start from the first whole observation after warm-up; workerLagTicks is a sent-minus-acknowledged backlog, not displayed-state age. frozenPasses sample baseline warm-ups only. free counts draws, not presented frames.',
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
  const doc = env.document, blocked = breakdownBlockedReason(game, world, env) || (set === 'worker' && workerBlocked(game));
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
  const guide = set === 'worker' ? '試合Workerを約45秒計測します。いつもどおり遊び続けてください。' : set === 'full' ? '約2分。前半はいつもどおり遊び続けてください。\n後半は画面が止まって点滅しますが正常です。触らずに待ってください。' : set === 'pace' || set === 'stall' ? '約45秒。いつもどおり遊び続けてください。' : '約1分。画面が点滅しますが正常です。触らずに待ってください。';
  text.textContent = '内訳を測定中 0%\n' + guide;
  let report = null, percent = -1;
  try {
    let flatMaterial = null;
    if (set !== 'worker') try { const { MeshBasicMaterial } = await import('three'); flatMaterial = () => new MeshBasicMaterial({ color: 0x808080 }); } catch { /* arm is reported as skipped */ }
    report = await run({ set, game, world, env, keep: panel, signal: abort.signal, flatMaterial, onProgress: value => {
      const p = Math.floor(value * 20) * 5; if (p === percent) return; percent = p;
      text.textContent = '内訳を測定中 ' + p + '%\n' + guide;
    } });
  } catch (error) { text.textContent = '測定できませんでした: ' + String(error?.message || error); }
  bar.replaceChildren();
  // The reload notice covers the page, and a reload would drop this report.
  if (game.R?._contextLost) panel.style.zIndex = '2147483641';
  if (report) {
    if (set === 'worker') {
      text.textContent = (report.stopped ? '途中まで計測（' + report.stopped + '）' : '測定完了') +
        '。「結果をコピー」を押して送ってください。\n\n' + workerSummary(report);
    } else {
      const rows = breakdownRows(report), n = (v, plus) => v == null ? '–' : (plus && v > 0 ? '+' : '') + v.toFixed(1), base = report.frozen.base, live = report.live.live;
      const after = report.live.liveAhead, between = live?.between;
      text.textContent = report.comparison?.status === 'conditions-differ'
        ? '比較できません: ' + report.comparison.reason + 'が途中で変わりました。\n途中までのログはコピーできます。'
        : (report.stopped ? '途中で止まりました(' + report.stopped + ')。そこまでの' : '測定完了。') + '「結果をコピー」を押して送ってください。\n\n' + (after ?
        '今の動き: 1コマ ' + (live?.gap?.mean ?? '–') + 'ms\n合図を待たない: 1コマ ' + (after.gap?.mean ?? '–') + 'ms' : between && set === 'stall' ?
        '1コマ ' + (live.gap?.mean ?? '–') + 'ms\n' + STALL_MS + 'ms以上の停止: ' + between.stalls + '回 / ' + between.frames + 'コマ' :
        (live ? '通常のプレイ: 1コマ ' + (live?.gap?.mean ?? '–') + 'ms / GPU ' + (live?.gpu?.p50 ?? '–') + 'ms\n' : '') +
        '停止した場面: 1コマ ' + (base?.gap?.mean ?? '–') + 'ms / GPU ' + (base?.gpu?.p50 ?? '–') + 'ms\n\n' +
        '消すと減る時間(GPU / 1コマ、ms)\n' + rows.filter(r => !r.changed).map(r => r.label + ': ' + n(r.gpu) + ' / ' + n(r.gap)).join('\n') +
        '\n\n変えたときの増減(GPU / 1コマ、ms)\n' + rows.filter(r => r.changed).map(r => r.label + ': ' + n(r.gpu, true) + ' / ' + n(r.gap, true)).join('\n'));
    }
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
  return { status: report ? (report.comparison?.status === 'conditions-differ' ? 'incomparable' : 'complete') : 'failed', report, panel };
}
