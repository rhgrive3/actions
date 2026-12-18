#!/usr/bin/env node
// Paired pixel comparison of two INKWAVE builds under an identical seeded
// match: same stage, device profile, quality, simulation frames and camera.
// Reads the final presented frame (default framebuffer, same task as the
// render) and reports how many pixels differ and by how much, plus a hash of
// the gameplay state so a renderer change cannot hide a simulation change.
//
//   node scripts/compare-inkwave-gpu-pixels.mjs --base _site-base --cand _site-cand \
//     --device ipad --quality high --stages tidewater,range --setup-frames 1500 --out .ci-scratch/pixels
//
// SwiftShader output only: this proves the shading is unchanged in this
// renderer, not on a specific mobile GPU driver.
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
const base = option('--base'), cand = option('--cand');
const device = option('--device', 'ipad');
const quality = option('--quality', 'high');
const stages = option('--stages', 'tidewater').split(',').filter(Boolean);
const setupFrames = Number(option('--setup-frames', '1500'));
const views = option('--views', 'spawn,mid').split(',').filter(Boolean);
const out = option('--out', '.ci-scratch/gpu-pixels');
const png = argv.includes('--png');
if (!base || !cand) throw new Error('--base and --cand are required');
if (/^\/(tmp|var\/tmp|dev\/shm)(\/|$)/.test(path.resolve(out))) throw new Error('evidence must not live in a temporary directory');
fs.mkdirSync(out, { recursive: true });

const profiles = {
  desktop: { viewport: { width: 960, height: 540 } },
  ipad: { viewport: { width: 1024, height: 768 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' },
  android: { viewport: { width: 915, height: 412 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' },
};
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png' };
function serve(dir) {
  const root = fs.realpathSync(dir);
  const server = http.createServer((req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, 'http://l').pathname);
      const file = path.resolve(root, '.' + (rel === '/' ? '/index.html' : rel));
      if (!file.startsWith(root) || !fs.statSync(file).isFile()) throw new Error('missing');
      res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    } catch { res.writeHead(404); res.end(); }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function capture(browser, site, stage) {
  const server = await serve(site);
  const context = await browser.newContext(profiles[device]);
  const page = await context.newPage();
  page.setDefaultTimeout(900000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error' && /WebGLProgram|GL_INVALID|VALIDATE_STATUS|shader error/i.test(m.text())) errors.push(m.text().slice(0, 300)); });
  try {
    await page.addInitScript(({ quality, device }) => {
      if (device !== 'desktop') Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
      if (device === 'ipad') Object.defineProperty(navigator, 'deviceMemory', { get: () => undefined });
      localStorage.setItem('inkwave.settings', JSON.stringify({ quality, shadows: true, bloom: true, minimap: true, master: 0, music: 0, sfx: 0, frameRate: 60 }));
      // Wall-clock budgets (paint flush, staged work) must not decide what a
      // captured frame contains: a virtual monotonic clock replaces them.
      let virtualNow = 0; performance.now = () => (virtualNow += 0.05);
      let seed = 24680; window.gwSeed = (step) => { seed = (24680 + Math.imul(step, 2654435761)) >>> 0; };
      Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    }, { quality, device });
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__G?.game?.menus && __G.mode !== 'boot', null, { timeout: 900000 });
    const setup = await page.evaluate(async ({ stage, setupFrames }) => {
      const G = __G, g = G.game; g.debug.freeze(); g._skipRender = true; g.menus.wipe?.cancel?.();
      const proto = Object.getPrototypeOf(G.match || {});
      if (proto?.setup && !proto._gwSeeded) { const s = proto.setup; proto.setup = function (...a) { gwSeed(0); return s.apply(this, a); }; proto._gwSeeded = true; }
      if (G.audio) { let s = 12345; G.audio.rng = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
      if (stage === 'range') await g.startRange(); else await g.startMatch({ mapId: stage, mode: 'turf', difficulty: 'normal', duration: 180 });
      G.time = 0; if (g.rig) { g.rig.time = 0; g.rig.shakeSeed = 37.5; } if (G.paint) G.paint.clock = 0; g.s3Clock?.reset();
      const pads = G.level?.spawnPads || [];
      if (pads.length >= 2) { g.rig.yaw = Math.atan2(pads[1].x - pads[0].x, pads[1].z - pads[0].z); g.rig.pitch = .2; }
      const intro = G.match.turfIntroFrames ?? 253, fireAt = intro + 40, total = Math.max(setupFrames, fireAt + 220);
      for (let i = 0; i < total; i++) {
        if (i === fireAt) { g.debug.key('KeyW', true); g.debug.fire(true); }
        if (i === fireAt + 150) g.debug.key('KeyW', false);
        gwSeed(i); g._frame(1 / 60);
      }
      g.debug.freezeBots(); g._skipRender = false; g.R.setDynamicScale?.(1); window.gwStep = total;
      const mats = new Set(); G.scene.traverse((o) => { const m = o.material; for (const x of Array.isArray(m) ? m : m ? [m] : []) mats.add(x); });
      const skip = [...mats].filter((m) => m.userData?.iwCoveredInkSkip !== undefined).map((m) => m.userData.iwCoveredInkSkip);
      return { state: G.match.state, native: !!G.level?.native, coveredInkSkip: skip };
    }, { stage, setupFrames });
    // Let asynchronous resources (texture decode/upload, lightmaps, parallel shader
    // compiles) settle before any captured frame, without advancing the simulation.
    let lastCount = -1;
    for (let i = 0; i < 40; i++) {
      const count = await page.evaluate(() => { __G.game.R.render?.(); return performance.getEntriesByType('resource').length; });
      if (count === lastCount && i >= 4) break;
      lastCount = count; await page.waitForTimeout(1000);
    }
    const rows = [];
    for (const view of views) {
      const row = await page.evaluate(async (view) => {
        const G = __G, g = G.game, gl = G.renderer.getContext();
        if (view === 'mid' && g.rig) g.rig.yaw += Math.PI / 2;
        g._skipRender = true; for (let i = 0; i < 2; i++) { gwSeed(gwStep++); g._frame(1 / 60); } g._skipRender = false;
        gwSeed(gwStep++); G.renderer.shadowMap.needsUpdate = true; g._frame(1 / 60);
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
        const pr = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, pr);
        let s = ''; for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode.apply(null, px.subarray(i, i + 0x8000));
        const actors = (G.actors || []).map((a) => [a.pos?.x, a.pos?.y, a.pos?.z, a.hp, a.ink].map((v) => typeof v === 'number' ? Math.round(v * 1e4) : v));
        const p = G.paint; const cover = p?.counts ? Object.values(p.counts) : null;
        return { w, h, pixels: btoa(s), state: JSON.stringify({ actors, cover, time: Math.round((G.time || 0) * 1e4) }) };
      }, view);
      rows.push({ view, ...row });
    }
    return { setup, rows, errors };
  } finally { await context.close(); server.close(); }
}

// Minimal RGBA PNG writer (rows flipped: GL reads bottom-up).
function writePng(file, rgba, w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, (h - 1 - y) * w * 4, (h - y) * w * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

function diff(a, b, w, h) {
  const A = Buffer.from(a, 'base64'), B = Buffer.from(b, 'base64');
  let differing = 0, max = 0; const hist = new Array(256).fill(0);
  for (let i = 0; i < A.length; i += 4) {
    let m = 0; for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(A[i + c] - B[i + c]));
    if (m) { differing++; hist[m]++; if (m > max) max = m; }
  }
  const histogram = Object.fromEntries(hist.map((n, i) => [i, n]).filter(([i, n]) => i && n));
  return { pixels: w * h, differing, share: differing / (w * h), max, histogram };
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const report = { base, cand, device, quality, setupFrames, views, results: [] };
try {
  for (const stage of stages) {
    const b = await capture(browser, base, stage), c = await capture(browser, cand, stage);
    const views = b.rows.map((row, i) => {
      const other = c.rows[i];
      const d = diff(row.pixels, other.pixels, row.w, row.h);
      if (png && d.differing) {
        const A = Buffer.from(row.pixels, 'base64'), B = Buffer.from(other.pixels, 'base64'), D = Buffer.alloc(A.length);
        for (let k = 0; k < A.length; k += 4) { const m = Math.max(Math.abs(A[k] - B[k]), Math.abs(A[k + 1] - B[k + 1]), Math.abs(A[k + 2] - B[k + 2])); D[k] = m ? 255 : A[k] >> 2; D[k + 1] = m ? Math.min(255, m * 8) : A[k + 1] >> 2; D[k + 2] = A[k + 2] >> 2; D[k + 3] = 255; }
        for (const [tag, buf] of [['base', A], ['cand', B], ['diff', D]]) writePng(path.join(out, `${stage}-${row.view}-${device}-${quality}-${tag}.png`), buf, row.w, row.h);
      }
      const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
      return { view: row.view, size: [row.w, row.h], ...d, stateEqual: row.state === other.state, baseState: sha(row.state), candState: sha(other.state) };
    });
    const result = { stage, baseSetup: b.setup, candSetup: c.setup, errors: { base: b.errors, cand: c.errors }, views };
    report.results.push(result);
    console.log(JSON.stringify({ stage, views: views.map((v) => ({ view: v.view, differing: v.differing, share: +v.share.toFixed(6), max: v.max, stateEqual: v.stateEqual })), candSkip: c.setup.coveredInkSkip, errors: result.errors }));
  }
} finally { await browser.close(); }
fs.writeFileSync(path.join(out, `pixels-${device}-${quality}.json`), JSON.stringify(report, null, 1));
