#!/usr/bin/env node
// Equivalence check for render-first frame pipelining.
//
// Each mode runs in its own page with the same seeded Math.random, a virtual
// performance.now and the same scripted input (move, turn, fire, swim, jump).
// Every step uses dt = 1/60:
//   classic : game._frame(dt)                       (simulate, then present)
//   split   : pending presentation first, then the simulation half only,
//             as the source requestAnimationFrame loop does in render-first.
//   prod    : the production path (PlatformFrameDriver): the step's input
//             first, then one _frame call that presents the previous step
//             (inside _frame, flushed) and simulates this one.
// After every step (simulation and its presentation: paint.flush advances splat
// growth and turf ownership) the gameplay state is hashed (actors,
// projectiles, paint, clocks, score). Every --image-every steps the presented image of that
// step is read back: classic right after _frame, split right after the next
// step's pending presentation (the same frame, presented one callback later).
// A second classic page is the determinism control.
//
//   node scripts/check-inkwave-render-first.mjs --site _site-native-cand --stages robo,tidewater \
//     --device android --quality high --steps 900 --out .ci-scratch/render-first
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const site = option('--site', '_site-native-cand');
const device = option('--device', 'android');
const quality = option('--quality', 'high');
const stages = option('--stages', 'robo').split(',').filter(Boolean);
const steps = Number(option('--steps', '900'));
const imageEvery = Number(option('--image-every', '75'));
const modes = option('--modes', 'classic,split,classic').split(',');
const out = option('--out', '.ci-scratch/render-first');
const dumpSteps = option('--dump-steps', '').split(',').filter(Boolean).map(Number);
const firstImage = Number(option('--first-image', '0'));
if (/^\/(tmp|var\/tmp|dev\/shm)(\/|$)/.test(path.resolve(out))) throw new Error('evidence must not live in a temporary directory');
fs.mkdirSync(out, { recursive: true });

const profiles = {
  // The reporting phone's canvas: 1133x658 CSS px at pixel ratio 1.
  user: { viewport: { width: 1133, height: 658 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' },
  desktop: { viewport: { width: 960, height: 540 } },
  ipad: { viewport: { width: 1024, height: 768 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' },
  android: { viewport: { width: 915, height: 412 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' },
};
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png' };
const root = fs.realpathSync(site);
const server = http.createServer((req, res) => {
  try {
    const rel = decodeURIComponent(new URL(req.url, 'http://l').pathname);
    const file = path.resolve(root, '.' + (rel === '/' ? '/index.html' : rel));
    if (!file.startsWith(root) || !fs.statSync(file).isFile()) throw new Error('missing');
    res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

async function runMode(stage, mode) {
  const context = await browser.newContext(profiles[device]);
  const page = await context.newPage(); page.setDefaultTimeout(1800000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 300)));
  try {
    await page.addInitScript(({ quality, device }) => {
      if (device !== 'desktop') Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
      localStorage.setItem('inkwave.settings', JSON.stringify({ quality, shadows: true, bloom: true, minimap: true, master: 0, music: 0, sfx: 0, frameRate: 60 }));
      let virtualNow = 0; performance.now = () => (virtualNow += 0.05); window.rfResetClock = () => { virtualNow = 1e6; };
      let seed = 24680; window.rfSeed = (step) => { seed = (24680 + Math.imul(step, 2654435761)) >>> 0; };
      window.rfGetSeed = () => seed; window.rfSetSeed = (v) => { seed = v; };
      Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    }, { quality, device });
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__G?.game?.menus && __G.mode !== 'boot', null, { timeout: 900000 });
    return await page.evaluate(async ({ stage, mode, steps, imageEvery, dumpSteps, firstImage }) => {
      const G = __G, g = G.game, gl = G.renderer.getContext();
      g.debug.freeze(); g.menus.wipe?.cancel?.();
      const proto = Object.getPrototypeOf(G.match || {});
      if (proto?.setup && !proto._rfSeeded) { const s = proto.setup; proto.setup = function (...a) { rfSeed(0); return s.apply(this, a); }; proto._rfSeeded = true; }
      if (G.audio) { let s = 12345; G.audio.rng = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
      if (stage === 'range') await g.startRange(); else await g.startMatch({ mapId: stage, mode: 'turf', difficulty: 'normal', duration: 180 });
      G.time = 0; if (g.rig) { g.rig.time = 0; g.rig.shakeSeed = 37.5; } if (G.paint) G.paint.clock = 0; g.s3Clock?.reset();
      g.R.setDynamicScale?.(1);
      // Asynchronous resources (texture decode/upload, lightmaps, parallel shader
      // compiles) finish only between tasks. Let them settle before the synchronous
      // step loop, so every run starts from the same presentation state.
      let lastCount = -1, stable = 0;
      for (let i = 0; i < 90 && stable < 4; i++) {
        g.R.render?.();
        await new Promise((r) => setTimeout(r, 1000));
        const count = performance.getEntriesByType('resource').length;
        stable = count === lastCount ? stable + 1 : 0; lastCount = count;
      }
      rfResetClock();
      const intro = G.match.turfIntroFrames ?? 253;
      const px = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      const image = () => {
        const pr = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, pr);
        let h = 2166136261 >>> 0; for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i], 16777619) >>> 0; return h.toString(16);
      };
      const dumps = {};
      const dump = (i) => { if (!dumpSteps.includes(i)) return; let s = ''; for (let k = 0; k < px.length; k += 0x8000) s += String.fromCharCode.apply(null, px.subarray(k, k + 0x8000)); dumps[i] = { w: gl.drawingBufferWidth, h: gl.drawingBufferHeight, b64: btoa(s) }; };
      const want = (i) => i >= firstImage && ((i - firstImage) % imageEvery === 0 || dumpSteps.includes(i));
      const r4 = (v) => typeof v === 'number' ? Math.round(v * 1e4) : v;
      const state = () => JSON.stringify({
        t: r4(G.time), clock: r4(G.paint?.clock), timer: r4(G.match?.timer ?? G.match?.time), st: G.match?.state,
        actors: (G.actors || []).map((a) => [a.pos?.x, a.pos?.y, a.pos?.z, a.vel?.x, a.vel?.y, a.vel?.z, a.yaw, a.hp, a.ink, a.alive, a.form, a.special].map(r4)),
        proj: (G.projectiles?.list || []).map((q) => [q.pos?.x ?? q.p?.x, q.pos?.y ?? q.p?.y, q.pos?.z ?? q.p?.z].map(r4)),
        bombs: (G.projectiles?.bombs || []).length,
        paint: G.paint?.counts ? Object.values(G.paint.counts) : null,
        score: G.match?.score ? JSON.stringify(G.match.score) : null,
      });
      // Scripted input: walk, turn, fire, swim, jump; repeated.
      const input = (i) => {
        const k = i - intro - 30; if (k < 0) return;
        const c = k % 360;
        if (c === 0) { g.debug.key('KeyW', true); g.debug.fire(true); }
        if (c === 90) g.debug.key('KeyA', true);
        if (c === 130) { g.debug.key('KeyA', false); g.debug.fire(false); g.debug.key('ShiftLeft', true); }
        if (c === 200) g.debug.key('Space', true);
        if (c === 204) g.debug.key('Space', false);
        if (c === 260) { g.debug.key('ShiftLeft', false); g.debug.key('KeyD', true); g.debug.fire(true); }
        if (c === 330) { g.debug.key('KeyD', false); g.debug.key('KeyW', false); g.debug.fire(false); }
      };
      const states = [], images = {};
      // prod: the production path. Input of step i arrives, then one _frame call
      // presents step i-1 (inside _frame, flushed) and simulates step i. The
      // harness RNG is handed to the presentation in the state it had after the
      // simulation of i-1 (as in classic), and back to rfSeed(i) for step i.
      let presenting = -1, afterSim = null, nextSeed = null;
      if (mode === 'prod') {
        const present = g._iwPresent;
        g._iwPresent = function (...args) {
          if (afterSim !== null) rfSetSeed(afterSim);
          const r = present.apply(this, args);
          states.push(state()); if (want(presenting)) { images[presenting] = image(); dump(presenting); }
          if (nextSeed !== null) rfSetSeed(nextSeed);
          return r;
        };
      }
      for (let i = 0; i < steps; i++) {
        if (mode === 'prod') {
          input(i); rfSeed(i); nextSeed = rfGetSeed(); presenting = i - 1;
          g._iwSplitCall = true; try { g._frame(1 / 60); } finally { g._iwSplitCall = false; }
          afterSim = rfGetSeed(); continue;
        }
        if (mode === 'split' && g._iwPendingPresent) {
          g._iwRunPendingPresent();
          states.push(state()); // the state of step i-1 after its presentation, as in classic
          if (want(i - 1)) { images[i - 1] = image(); dump(i - 1); }
        }
        input(i); rfSeed(i);
        if (mode === 'split') { g._iwSplitCall = true; try { g._frame(1 / 60); } finally { g._iwSplitCall = false; } }
        else { g._frame(1 / 60); states.push(state()); if (want(i)) { images[i] = image(); dump(i); } }
      }
      if (mode === 'split' && g._iwPendingPresent) { g._iwRunPendingPresent(); states.push(state()); if (want(steps - 1)) { images[steps - 1] = image(); dump(steps - 1); } }
      if (mode === 'prod' && g._iwPendingPresent) { presenting = steps - 1; nextSeed = null; g._iwRunPendingPresent(); }
      return { states, images, dumps, actors: (G.actors || []).length, native: !!G.level?.native };
    }, { stage, mode, steps, imageEvery, dumpSteps, firstImage }).then((r) => ({ ...r, errors }));
  } finally { await context.close(); }
}

// Minimal RGBA PNG writer (rows flipped: GL reads bottom-up).
function writePng(file, rgba, w, h) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, (h - 1 - y) * w * 4, (h - y) * w * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const report = { site, device, quality, steps, imageEvery, modes, stages: {} };
try {
  for (const stage of stages) {
    const runs = [];
    for (const mode of modes) runs.push({ mode, ...(await runMode(stage, mode)) });
    const ref = runs[0], rows = [];
    for (let r = 1; r < runs.length; r++) {
      const x = runs[r];
      let firstStateDiff = -1; for (let i = 0; i < steps; i++) if (x.states[i] !== ref.states[i]) { firstStateDiff = i; break; }
      const imgKeys = Object.keys(ref.images); const imgDiff = imgKeys.filter((k) => x.images[k] !== ref.images[k]);
      const pixelDiffs = {};
      for (const k of Object.keys(ref.dumps || {})) {
        const A = Buffer.from(ref.dumps[k].b64, 'base64'), B = Buffer.from(x.dumps?.[k]?.b64 || '', 'base64');
        if (A.length !== B.length) { pixelDiffs[k] = 'size'; continue; }
        let n = 0, max = 0, minX = 1e9, minY = 1e9, maxX = -1, maxY = -1; const w = ref.dumps[k].w;
        for (let p = 0; p < A.length; p += 4) { const d = Math.max(Math.abs(A[p] - B[p]), Math.abs(A[p + 1] - B[p + 1]), Math.abs(A[p + 2] - B[p + 2])); if (d) { n++; if (d > max) max = d; const px = (p / 4) % w, py = Math.floor(p / 4 / w); minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py); } }
        pixelDiffs[k] = { differingPixels: n, maxChannelDiff: max, bbox: n ? [minX, minY, maxX, maxY] : null };
        if (n) { writePng(path.join(out, `rf-${stage}-${k}-${ref.mode}.png`), A, w, ref.dumps[k].h); writePng(path.join(out, `rf-${stage}-${k}-${x.mode}${r}.png`), B, w, ref.dumps[k].h); }
      }
      let stateDiff = null;
      if (firstStateDiff >= 0) {
        const a = JSON.parse(ref.states[firstStateDiff]), b = JSON.parse(x.states[firstStateDiff]);
        stateDiff = {};
        for (const key of Object.keys(a)) if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
          if (Array.isArray(a[key])) stateDiff[key] = a[key].map((v, i) => JSON.stringify(v) !== JSON.stringify(b[key]?.[i]) ? { i, ref: v, x: b[key]?.[i] } : null).filter(Boolean).slice(0, 4);
          else stateDiff[key] = { ref: a[key], x: b[key] };
        }
        let last = -1; for (let i = steps - 1; i >= 0; i--) if (x.states[i] !== ref.states[i]) { last = i; break; }
        stateDiff.lastDiffStep = last; stateDiff.differingSteps = x.states.filter((v, i) => v !== ref.states[i]).length;
      }
      rows.push({ stateDiff, pixelDiffs, vs: `${ref.mode} vs ${x.mode}#${r}`, statesCompared: steps, firstStateDiff, imagesCompared: imgKeys.length, imagesDiffering: imgDiff.length, imageDiffSteps: imgDiff.slice(0, 10),
        finalState: [sha(ref.states.at(-1)), sha(x.states.at(-1))], errors: x.errors });
    }
    const distinctStates = new Set(ref.states).size, distinctImages = new Set(Object.values(ref.images)).size;
    report.stages[stage] = { actors: ref.actors, native: ref.native, distinctStates, distinctImages, errors: ref.errors, rows };
    console.log(JSON.stringify({ stage, actors: ref.actors, native: ref.native, distinctStates, distinctImages, rows }));
    fs.writeFileSync(path.join(out, `equivalence-${device}-${quality}.json`), JSON.stringify(report, null, 1));
  }
} finally { await browser.close(); server.close(); }
