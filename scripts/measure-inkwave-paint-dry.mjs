#!/usr/bin/env node
// Paint-atlas drying cost of one build: a seeded 8-player turf match is stepped
// deterministically (dt = 1/60, virtual clock, seeded Math.random, world draw
// skipped; paint flush still runs) and the sparse-drying tracker is observed.
// Reports per stage: dry passes (sparse/full), dried pixels vs the full atlas,
// the wet pixels actually present at the end (atlas readback), the CPU ms
// spent in the tracker (mark/expire/rebuild, measured with the real clock),
// and a 32-bit checksum of the final atlas for a smoke comparison, not byte parity.
//
//   node scripts/measure-inkwave-paint-dry.mjs --site _site-native-rf --stages mincemeat,robo \
//     --frames 3600 --out .ci-scratch/render-first --fine --label fine
//   --mode tower --snapshot-every 300   raw atlas SHA-256 series, to compare the two trackers byte for byte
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
const stages = option('--stages', 'mincemeat').split(',').filter(Boolean);
const frames = Number(option('--frames', '3600'));
const quality = option('--quality', 'high');
const label = option('--label', path.basename(site));
const out = option('--out', '.ci-scratch/render-first');
const traceFile = option('--trace', '');
// --fine / --coarse force one tracker; the build's own default otherwise.
const fineRequested = argv.includes('--fine'), coarseRequested = argv.includes('--coarse');
const mode = option('--mode', 'turf');
// SHA-256 of the raw RGBA8 atlas every N frames: equal digests mean byte-equal atlases.
const snapshotEvery = Number(option('--snapshot-every', '0'));
if (/^\/(tmp|var\/tmp|dev\/shm)(\/|$)/.test(path.resolve(out))) throw new Error('evidence must not live in a temporary directory');
fs.mkdirSync(out, { recursive: true });
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' };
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
const report = { site, label, frames, mode, quality, requestedDryMode: fineRequested ? 'fine' : coarseRequested ? 'coarse' : 'default', date: new Date().toISOString(), stages: {} };
try {
  for (const stage of stages) {
    const context = await browser.newContext({ viewport: { width: 1133, height: 658 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' });
    const page = await context.newPage(); page.setDefaultTimeout(3600000);
    const errors = []; page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 300)));
    await page.addInitScript(({ quality }) => {
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
      localStorage.setItem('inkwave.settings', JSON.stringify({ quality, shadows: true, bloom: true, minimap: true, master: 0, music: 0, sfx: 0, frameRate: 60 }));
      const realNow = performance.now.bind(performance); window.__realNow = realNow;
      let virtualNow = 0; performance.now = () => (virtualNow += 0.05);
      let seed = 13579; window.pdSeed = (step) => { seed = (13579 + Math.imul(step, 2654435761)) >>> 0; };
      Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    }, { quality });
    // Turf normally runs its match clock in a worker, which synchronous stepping never advances.
    await page.goto(`http://127.0.0.1:${server.address().port}/?matchWorker=0${fineRequested ? '&iwPaintDryFine=1' : coarseRequested ? '&iwPaintDryFine=0' : ''}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__G?.game?.menus && __G.mode !== 'boot', null, { timeout: 900000 });
    const row = await page.evaluate(async ({ stage, frames, trace, mode, snapshotEvery }) => {
      const G = __G, g = G.game; g.debug.freeze(); g._skipRender = true; g.menus.wipe?.cancel?.();
      const proto = Object.getPrototypeOf(G.match || {});
      if (proto?.setup && !proto._pdSeeded) { const s = proto.setup; proto.setup = function (...a) { pdSeed(0); return s.apply(this, a); }; proto._pdSeeded = true; }
      if (G.audio) { let s = 12345; G.audio.rng = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
      if (stage === 'range') await g.startRange(); else await g.startMatch({ mapId: stage, mode, difficulty: 'normal', duration: 180 });
      G.time = 0; if (g.rig) g.rig.time = 0; if (G.paint) G.paint.clock = 0; g.s3Clock?.reset();
      const p = G.paint, s = p._iwPaintDryRegions, t = s?.tracker;
      const cpu = { mark: 0, expire: 0, rebuild: 0 };
      const ops = trace ? [] : null;
      if (t) for (const name of ['markPositions', 'markPixelRects', 'expire', 'rebuild']) {
        const f = t[name].bind(t), key = name.startsWith('mark') ? 'mark' : name;
        t[name] = (...a) => {
          if (ops) {
            const credit = t.credit;
            if (name === 'markPositions') ops.push([0, credit, a[2], a[1], Array.from(a[0].subarray(0, a[1] * 8))]);
            else if (name === 'markPixelRects') ops.push([1, credit, a[2], a[1], Array.from(a[0].subarray(0, a[1] * 4))]);
            else ops.push([name === 'expire' ? 2 : 3, credit]);
          }
          const t0 = __realNow(); try { return f(...a); } finally { cpu[key] += __realNow() - t0; }
        };
      }
      const intro = G.match.turfIntroFrames ?? 253;
      const snapshots = [], raw = snapshotEvery > 0 ? new Uint8Array(p.size * p.size * 4) : null;
      for (let i = 0; i < frames; i++) {
        if (i === intro + 30) { g.debug.key('KeyW', true); g.debug.fire(true); }
        if (i > intro + 30 && i % 240 === 0) { const k = (i / 240) & 1 ? 'KeyA' : 'KeyD'; g.debug.key(k, true); }
        if (i > intro + 30 && i % 240 === 60) { g.debug.key('KeyA', false); g.debug.key('KeyD', false); }
        pdSeed(i); g._frame(1 / 60);
        if (raw && (i + 1) % snapshotEvery === 0) {
          G.renderer.readRenderTargetPixels(p.rt, 0, 0, p.size, p.size, raw);
          let wet = 0; for (let k = 1; k < raw.length; k += 4) if (raw[k]) wet++;
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
          snapshots.push({ frame: i + 1, wet, top: t?.top, live: t?.live, sha256: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') });
        }
      }
      const N = p.size, buf = new Uint8Array(N * N * 4);
      G.renderer.readRenderTargetPixels(p.rt, 0, 0, N, N, buf);
      const rows = t ? Math.min(N, Math.ceil((t.top + 1) * 0.5 * N)) : N;
      let wet = 0, inked = 0, h = 2166136261 >>> 0;
      for (let i = 0; i < buf.length; i++) h = Math.imul(h ^ buf[i], 16777619) >>> 0;
      for (let y = 0; y < rows; y++) for (let x = 0; x < N; x++) { const i = (y * N + x) * 4; if (buf[i + 1]) wet++; if (buf[i] || buf[i + 2] || buf[i + 3]) inked++; }
      const c = s?.counters || {};
      return { native: !!G.level?.native, atlas: N, time: +G.time.toFixed(3), atlasHash: h.toString(16), paintCounts: Array.from(p.counts || []),
        wetPct: +(wet / (N * rows) * 100).toFixed(3), inkedPct: +(inked / (N * rows) * 100).toFixed(3),
        dryPasses: c.dryPasses, sparsePasses: c.sparsePasses, fullPasses: c.fullPasses,
        driedPctOfFull: c.baselinePixels ? +(c.coveredPixels / c.baselinePixels * 100).toFixed(2) : null,
        driedMpix: c.coveredPixels ? +(c.coveredPixels / 1e6).toFixed(1) : null,
        trackerCpuMs: Object.fromEntries(Object.entries(cpu).map(([k, v]) => [k, +v.toFixed(2)])),
        trackerCpuMsPerSecond: +((cpu.mark + cpu.expire + cpu.rebuild) / (frames / 60)).toFixed(3),
        trackerInstalled: !!t, fineMode: !!t?.fine, maxRects: t?.maxRects ?? 256, top: t?.top, snapshots, ops };
    }, { stage, frames, trace: !!traceFile, mode, snapshotEvery });
    if (!(row.time > 0)) throw new Error(`${stage}: the match clock never advanced`);
    if (fineRequested && !row.fineMode) throw new Error(`${stage}: fine dry tracker was requested but not installed`);
    if (coarseRequested && (!row.trackerInstalled || row.fineMode)) throw new Error(`${stage}: coarse dry tracker was requested but not installed`);
    if (traceFile) fs.writeFileSync(traceFile.replace('{stage}', stage), JSON.stringify({ stage, size: row.atlas, top: row.top, ops: row.ops }));
    delete row.ops;
    report.stages[stage] = { ...row, errors };
    console.log(JSON.stringify({ stage, ...row, errors }));
    fs.writeFileSync(path.join(out, `paint-dry-${label}.json`), JSON.stringify(report, null, 1));
    await context.close();
  }
} finally { await browser.close(); server.close(); }
