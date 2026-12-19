#!/usr/bin/env node
// Paired real-time A/B of render-first frame pipelining in one page.
//
// A live match runs with the real requestAnimationFrame loop and the real clock.
// The local player keeps moving and firing. Blocks alternate game.renderFirst =
// false / true (ABAB...), and the first 0.5 s of each block is discarded. For each
// mode the script reports:
//   - callback gap (ms between requestAnimationFrame callbacks that simulate),
//     callback work (main-thread ms) and the resulting frame rate;
//   - game speed: game time advanced per wall-clock second, and simulation steps;
//   - JS latency proxies: from a key event between frames to the end of the
//     first matching, non-skipped presentation callback ("issued"), then to the
//     next frame callback ("next"). These do not prove that a simulation tick
//     consumed the input, or measure physical display time.
// Dynamic resolution is held at 1 so both modes draw the same pixels.
// Results are headless Chromium on SwiftShader: a software GPU on the same CPU
// cores, so they show the order of work, not a phone's absolute frame times.
//
//   node scripts/ab-inkwave-render-first.mjs --site _site-native-rf --stages mincemeat,robo \
//     --device user --quality high --blocks 8 --block-ms 3000 --out .ci-scratch/render-first
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { resolveGpuEvidenceAsset } from './lib/inkwave-gpu-evidence.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const site = option('--site', '_site-native-rf');
const device = option('--device', 'user');
const quality = option('--quality', 'high');
const stages = option('--stages', 'mincemeat').split(',').filter(Boolean);
const blocks = Number(option('--blocks', '8'));
const blockMs = Number(option('--block-ms', '3000'));
const out = option('--out', '.ci-scratch/render-first');
const tag = option('--tag', '');
// --viewport WxH overrides the profile's CSS size (same for both modes). On
// SwiftShader this sets the GPU:CPU balance; it does not model a phone GPU.
const viewport = option('--viewport', '');
// --b on: B blocks force render-first (game.renderFirst = true).
// --b auto: B blocks explicitly select the experimental automatic policy
// (game.renderFirst = 'auto'); A blocks and warmup are always classic.
// --b flush: render-first stays off; B blocks set game.earlyFlush = true
// (early-flush-adapter.mjs), A blocks false.
const bMode = option('--b', 'on');
if (/^\/(tmp|var\/tmp|dev\/shm)(\/|$)/.test(path.resolve(out))) throw new Error('evidence must not live in a temporary directory');
fs.mkdirSync(out, { recursive: true });

const androidUA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const profiles = {
  // The reporting phone's canvas: 1133x658 CSS px at pixel ratio 1.
  user: { viewport: { width: 1133, height: 658 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: androidUA },
  android: { viewport: { width: 915, height: 412 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: androidUA },
  ipad: { viewport: { width: 1024, height: 768 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' },
};
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png' };
const root = fs.realpathSync(site);
const server = http.createServer((req, res) => {
  try {
    const file = resolveGpuEvidenceAsset(root, req.url);
    res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

const q = (arr, p) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))].toFixed(2); };
const mean = (arr) => arr.length ? +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2) : null;

async function runStage(stage) {
  const profile = { ...profiles[device] };
  if (viewport) { const [width, height] = viewport.split('x').map(Number); profile.viewport = { width, height }; }
  const context = await browser.newContext(profile);
  const page = await context.newPage(); page.setDefaultTimeout(1800000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 300)));
  try {
    await page.addInitScript(({ quality, device }) => {
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
      localStorage.setItem('inkwave.settings', JSON.stringify({ quality, shadows: true, bloom: true, minimap: true, master: 0, music: 0, sfx: 0, frameRate: 60 }));
    }, { quality, device });
    await page.goto(`http://127.0.0.1:${server.address().port}/?renderFirst=0`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__G?.game?.menus && __G.mode !== 'boot', null, { timeout: 900000 });
    await page.evaluate(async ({ stage }) => {
      const G = __G, g = G.game; g.menus.wipe?.cancel?.();
      if (stage === 'range') await g.startRange(); else await g.startMatch({ mapId: stage, mode: 'turf', difficulty: 'normal', duration: 600 });
      g._dynRes = () => {}; g.R.setDynamicScale?.(1);
    }, { stage });
    await page.waitForFunction(() => __G.match?.state === 'playing' || __G.match?.range || __G.match?.opts?.range, null, { timeout: 600000 });
    await page.waitForTimeout(1500);
    const result = await page.evaluate(async ({ blocks, blockMs, bMode }) => {
      const G = __G, g = G.game;
      // Keep the local player busy: move, turn and fire for the whole run.
      g.debug.key('KeyW', true); g.debug.fire(true);
      const turn = setInterval(() => { const k = Math.random() < 0.5 ? 'KeyA' : 'KeyD'; g.debug.key(k, true); setTimeout(() => g.debug.key(k, false), 300); }, 1100);
      const now = () => performance.now();
      let mode = false, rec = null;
      const log = { false: { cb: [], work: [], gt: 0, wall: 0, sims: 0, issued: [], next: [] }, true: { cb: [], work: [], gt: 0, wall: 0, sims: 0, issued: [], next: [] } };
      // Production frames come from the platform driver (platform-game.mjs);
      // the source Game._loop only starts it. Wrap whichever owns the callback.
      const loopHost = g.platform?.driver || g, loopKey = g.platform?.driver ? 'frame' : '_loop';
      const loop = loopHost[loopKey], frame = g._frame, present = g._iwPresent;
      let lastSimCb = 0, simSeq = 0, presentSeq = 0, waitSim = [], waitNext = [];
      const diag = { loops: 0, frames: 0, presents: 0, t0: now(), time0: G.time, frozen: !!g.frozen, visibility: document.visibilityState, state: G.match?.state ?? null };
      loopHost[loopKey] = function (...args) {
        diag.loops++;
        const t0 = now(); const s0 = simSeq;
        for (let i = waitNext.length - 1; i >= 0; i--) { const w = waitNext[i]; if (rec) log[w.mode].next.push(t0 - w.tIn); waitNext.splice(i, 1); }
        loop.apply(this, args);
        const t1 = now();
        if (rec && simSeq > s0) {
          if (lastSimCb) log[mode].cb.push(t0 - lastSimCb);
          log[mode].work.push(t1 - t0);
        }
        if (simSeq > s0) lastSimCb = t0;
      };
      g._frame = function (dt) {
        if (rec && mode) { log[mode].splitN = (log[mode].splitN || 0) + 1; if (this._iwSplitCall) log[mode].split = (log[mode].split || 0) + 1; }
        const t = now(); const before = G.time;
        for (const w of waitSim) if (w.sim == null && t > w.tIn) w.sim = simSeq;
        simSeq++; diag.frames++;
        const r = frame.call(this, dt);
        if (rec) log[mode].sims++;
        return r;
      };
      g._iwPresent = function (...args) {
        const r = present.apply(this, args);
        const t = now(), seq = presentSeq++; diag.presents++;
        for (let i = waitSim.length - 1; i >= 0; i--) {
          const w = waitSim[i];
          if (!this._skipRender && w.sim != null && w.sim <= seq) {
            if (rec) log[w.mode].issued.push(t - w.tIn);
            waitSim.splice(i, 1); waitNext.push(w);
          }
        }
        return r;
      };
      // Inputs land from a task between frames, at a random phase.
      let inputOn = true, keyDown = false;
      const poke = () => {
        if (!inputOn) return;
        keyDown = !keyDown;
        const tIn = now();
        window.dispatchEvent(new KeyboardEvent(keyDown ? 'keydown' : 'keyup', { code: 'KeyE', key: 'e' }));
        if (rec) waitSim.push({ tIn, mode, sim: null });
        setTimeout(poke, 180 + Math.random() * 240);
      };
      setTimeout(poke, 50);
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const order = [], autoBlocks = [];
      let lastAutoState = null;
      for (let b = 0; b < blocks * 2; b++) {
        mode = b % 2 === 1; rec = null;
        // --b flush: both blocks classic; B blocks add the early GPU submission.
        if (bMode === 'flush') { g.renderFirst = false; g.earlyFlush = mode; }
        else g.renderFirst = mode ? (bMode === 'auto' ? 'auto' : true) : false;
        // A normally clears this in RAF. If no RAF ran in A, do not count
        // the previous B's decisions again when the same state survives.
        const autoBlock = mode && bMode === 'auto';
        const priorAuto = autoBlock ? g._iwRenderFirstAuto : null;
        const priorKept = priorAuto?.kept ?? 0, priorRejected = priorAuto?.rejected ?? 0;
        waitSim.length = waitNext.length = 0;
        await sleep(500);
        lastSimCb = 0;
        const w0 = now(), gt0 = G.time; rec = true; order.push(mode);
        await sleep(blockMs);
        // Game time advanced over the block, wherever the ticks ran (frame or debt slices).
        log[mode].gt += G.time - gt0; log[mode].wall += (now() - w0) / 1000; rec = null;
        // Snapshot before the next A can clear the policy. Include the
        // block's warmup decisions, even though frame metrics discard warmup.
        if (autoBlock) {
          const state = g._iwRenderFirstAuto, same = !!state && state === priorAuto;
          autoBlocks.push({ block: (b + 1) / 2,
            kept: (state?.kept ?? 0) - (same ? priorKept : 0),
            rejected: (state?.rejected ?? 0) - (same ? priorRejected : 0) });
          lastAutoState = state ? (({ on, base, trial, age, cool, retry, kept, rejected }) => ({ on, base, trial, age, cool, retry, kept, rejected }))(state) : null;
        }
      }
      inputOn = false; clearInterval(turn);
      loopHost[loopKey] = loop; g._frame = frame; g._iwPresent = present; g.renderFirst = null; g.earlyFlush = null;
      g.debug.key('KeyW', false); g.debug.fire(false);
      const autoState = bMode === 'auto' ? {
        scope: 'all-b-blocks-including-warmup', blocks: autoBlocks,
        kept: autoBlocks.reduce((n, block) => n + block.kept, 0),
        rejected: autoBlocks.reduce((n, block) => n + block.rejected, 0),
        lastBlockState: lastAutoState,
      } : null;
      Object.assign(diag, { autoState, driver: loopKey, platform: g.platform?.snapshot?.() ?? null, wall: now() - diag.t0, time1: G.time, frozenEnd: !!g.frozen, stateEnd: G.match?.state ?? null, paused: !!(g.paused || G.paused) });
      return { diag, log, order, actors: (G.actors || []).length, native: !!G.level?.native, scale: g.R?.dynScale ?? 1,
        dpr: G.renderer.getPixelRatio(), buffer: [G.renderer.getContext().drawingBufferWidth, G.renderer.getContext().drawingBufferHeight] };
    }, { blocks, blockMs, bMode });
    const summary = {};
    for (const key of ['false', 'true']) {
      const l = result.log[key];
      summary[key === 'true' ? 'renderFirst' : 'classic'] = {
        callbacks: l.cb.length, gapP50: q(l.cb, 0.5), gapP95: q(l.cb, 0.95), gapMean: mean(l.cb), fps: l.cb.length ? +(1000 / mean(l.cb)).toFixed(2) : null,
        workP50: q(l.work, 0.5), workMean: mean(l.work),
        gameSpeed: l.wall ? +(l.gt / l.wall).toFixed(4) : null, simsPerSec: l.wall ? +(l.sims / l.wall).toFixed(2) : null,
        splitShare: l.splitN ? +((l.split || 0) / l.splitN).toFixed(3) : null,
        latencyIssuedP50: q(l.issued, 0.5), latencyIssuedMean: mean(l.issued), latencyNextP50: q(l.next, 0.5), latencyNextMean: mean(l.next), inputs: l.issued.length,
      };
    }
    const c = summary.classic, r = summary.renderFirst;
    summary.delta = { gapMeanPct: c.gapMean && r.gapMean ? +((r.gapMean / c.gapMean - 1) * 100).toFixed(1) : null,
      fpsPct: c.fps && r.fps ? +((r.fps / c.fps - 1) * 100).toFixed(1) : null,
      latencyNextMeanMs: c.latencyNextMean != null && r.latencyNextMean != null ? +(r.latencyNextMean - c.latencyNextMean).toFixed(2) : null };
    return { stage, diag: result.diag, actors: result.actors, native: result.native, dpr: result.dpr, buffer: result.buffer, order: result.order.map(Number).join(''), summary, errors };
  } finally { await context.close(); }
}

const report = { site, device, viewport: viewport || null, bMode, quality, blocks, blockMs,
  latencyMetric: 'JS callback/presentation proxies; neither input consumption nor physical display is measured',
  date: new Date().toISOString(), stages: [] };
const file = path.join(out, `ab-${device}${viewport ? '-' + viewport : ''}-${quality}-${bMode}${tag ? '-' + tag : ''}.json`);
try {
  for (const stage of stages) {
    const row = await runStage(stage);
    report.stages.push(row);
    console.log(JSON.stringify(row));
    fs.writeFileSync(file, JSON.stringify(report, null, 1));
  }
} finally { await browser.close(); server.close(); }
