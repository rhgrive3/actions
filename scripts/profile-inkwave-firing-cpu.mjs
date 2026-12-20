#!/usr/bin/env node
// CPU profile of a live match while the local player keeps firing.
//
// The reporting phone showed main-thread work of ~95 ms per frame while firing
// (paint-stamp, ray queries, catch-up ticks). This script reproduces the same
// load in headless Chromium and samples the main thread with the DevTools
// profiler, then aggregates self time per function (and the source line).
// The viewport is kept tiny so the software GPU (SwiftShader) competes less for
// the CPU cores; JS self times are what this measures, not GPU time.
//
//   node scripts/profile-inkwave-firing-cpu.mjs --site _site-native-rf5 --stage mincemeat \
//     --weapon slosher --seconds 15 --out .ci-scratch/firing-cpu --tag base
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { resolveGpuEvidenceAsset } from './lib/inkwave-gpu-evidence.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const site = option('--site', '_site-native-rf5');
const stage = option('--stage', 'mincemeat');
const weapon = option('--weapon', 'slosher');
const quality = option('--quality', 'high');
const seconds = Number(option('--seconds', '15'));
const out = option('--out', '.ci-scratch/firing-cpu');
const tag = option('--tag', 'run');
const query = option('--query', '');
// --fire 0 keeps the same walk/turn pattern without firing (the control).
const fire = option('--fire', '1') !== '0';
// --trace 1 also records a Chrome trace of the same window and sums main-thread
// top-level event time by name (style, layout, paint, GPU tasks, JS).
const trace = option('--trace', '0') === '1';
// --chrome-args 'a,b' appends browser flags (e.g. to try GPU compositing).
const extraArgs = option('--chrome-args', '').split(',').filter(Boolean);
const [vw, vh] = option('--viewport', '160x93').split('x').map(Number);
if (/^\/(tmp|var\/tmp|dev\/shm)(\/|$)/.test(path.resolve(out))) throw new Error('evidence must not live in a temporary directory');
fs.mkdirSync(out, { recursive: true });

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
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', ...extraArgs] });
const androidUA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const context = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: androidUA });
const page = await context.newPage(); page.setDefaultTimeout(1800000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 300)));
await page.addInitScript(({ quality }) => {
  Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
  localStorage.setItem('inkwave.settings', JSON.stringify({ quality, shadows: true, bloom: true, minimap: true, master: 0, music: 0, sfx: 0, frameRate: 60 }));
}, { quality });
await page.goto(`http://127.0.0.1:${server.address().port}/?renderFirst=0${query ? '&' + query : ''}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__G?.game?.menus && __G.mode !== 'boot', null, { timeout: 900000 });
await page.evaluate(async ({ stage, weapon }) => {
  const G = __G, g = G.game; g.menus.wipe?.cancel?.();
  if (g.profile) g.profile.weapon = weapon;
  await g.startMatch({ mapId: stage, mode: 'turf', difficulty: 'normal', duration: 600 });
  g._dynRes = () => {}; g.R.setDynamicScale?.(1);
}, { stage, weapon });
await page.waitForFunction(() => __G.match?.state === 'playing', null, { timeout: 600000 });
await page.waitForTimeout(2000);
// Steady firing load: walk, turn and fire like the reporting session.
await page.evaluate(({ fire }) => {
  const g = __G.game; g.debug.key('KeyW', true); g.debug.fire(fire);
  setInterval(() => { const k = Math.random() < 0.5 ? 'KeyA' : 'KeyD'; g.debug.key(k, true); setTimeout(() => g.debug.key(k, false), 300); }, 1100);
  // Frame work per driver callback, recorded alongside the profile.
  const host = g.platform?.driver || g, key = g.platform?.driver ? 'frame' : '_loop', loop = host[key];
  window.__fw = []; window.__gt0 = __G.time; window.__w0 = performance.now();
  host[key] = function (...a) { const t = performance.now(); const r = loop.apply(this, a); window.__fw.push(performance.now() - t); return r; };
}, { fire });
await page.waitForTimeout(1500);
const cdp = await context.newCDPSession(page);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
await page.evaluate(() => { window.__fw.length = 0; window.__gt0 = __G.time; window.__w0 = performance.now(); });
if (trace) await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink', 'gpu', 'cc', 'toplevel', 'v8'] });
await cdp.send('Profiler.start');
await page.waitForTimeout(seconds * 1000);
const { profile } = await cdp.send('Profiler.stop');
let traceSummary = null;
if (trace) {
  const buf = await browser.stopTracing();
  const events = JSON.parse(buf.toString()).traceEvents || [];
  const mainTid = events.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain')?.tid;
  const mainPid = events.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain')?.pid;
  const byName = new Map();
  // Self time of complete events on the main thread (child time subtracted).
  const xs = events.filter((e) => e.ph === 'X' && e.tid === mainTid && e.pid === mainPid && e.dur > 0).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const stack = [];
  for (const e of xs) {
    while (stack.length && stack[stack.length - 1].end <= e.ts) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) parent.child += Math.min(e.dur, parent.end - e.ts);
    const node = { e, end: e.ts + e.dur, child: 0 }; stack.push(node); e._node = node;
  }
  for (const e of xs) { const k = e.name; byName.set(k, (byName.get(k) || 0) + (e.dur - e._node.child) / 1000); }
  traceSummary = [...byName].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([name, ms]) => ({ name, ms: +ms.toFixed(1) }));
  // Where the main thread waits for the GPU process: the enclosing event chain.
  const waits = new Map();
  const open = [];
  for (const e of xs) {
    while (open.length && open[open.length - 1].ts + open[open.length - 1].dur <= e.ts) open.pop();
    if (e.name === 'CommandBufferProxyImpl::WaitForGetOffset') {
      const k = open.slice(-7).map((p) => p.name + (p.args?.data?.functionName ? '(' + p.args.data.functionName + ')' : '')).join(' > ') || '(top)';
      waits.set(k, (waits.get(k) || 0) + e.dur / 1000);
    }
    open.push(e);
  }
  traceSummary.waitParents = [...waits].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, ms]) => ({ chain: k, ms: +ms.toFixed(1) }));
}
const frames = await page.evaluate(() => ({ work: window.__fw.slice(), gameSeconds: __G.time - window.__gt0, wallSeconds: (performance.now() - window.__w0) / 1000, weapon: __G.game.profile?.weapon, local: __G.match?.local?.weaponId }));
await browser.close(); server.close();

// Self time per node, then per function and per (function, line).
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map();
const dts = profile.timeDeltas; let total = 0;
for (let i = 0; i < profile.samples.length; i++) { const dt = (dts[i + 1] ?? 0) / 1000; self.set(profile.samples[i], (self.get(profile.samples[i]) || 0) + dt); total += dt; }
// Inclusive time via parent links.
const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
const fnKey = (n) => `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.replace(/^.*\/\/[^/]+\//, '')}:${n.callFrame.lineNumber + 1}`;
const selfFn = new Map(), inclFn = new Map();
for (const [id, t] of self) {
  const n = byId.get(id); const k = fnKey(n); selfFn.set(k, (selfFn.get(k) || 0) + t);
  const seen = new Set(); let p = id;
  while (p != null) { const pk = fnKey(byId.get(p)); if (!seen.has(pk)) { seen.add(pk); inclFn.set(pk, (inclFn.get(pk) || 0) + t); } p = parent.get(p); }
}
const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, t]) => ({ fn: k, ms: +t.toFixed(1), pct: +(100 * t / total).toFixed(2) }));
const sorted = [...frames.work].sort((a, b) => a - b), pick = (p) => +sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))]?.toFixed(2);
const report = { site, stage, weapon, fire, quality, viewport: [vw, vh], seconds, query, date: new Date().toISOString(),
  frames: { n: sorted.length, workP50: pick(0.5), workP95: pick(0.95), workMean: +(sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length)).toFixed(2), gameSeconds: +frames.gameSeconds.toFixed(2), wallSeconds: +frames.wallSeconds.toFixed(2), localWeapon: frames.local },
  sampledMs: +total.toFixed(1), traceSelf: traceSummary, gpuWaitParents: traceSummary?.waitParents, selfTop: top(selfFn, 60), inclusiveTop: top(inclFn, 80), errors };
const file = path.join(out, `firing-cpu-${stage}-${weapon}${fire ? '' : '-nofire'}-${tag}.json`);
fs.writeFileSync(file, JSON.stringify(report, null, 1));
fs.writeFileSync(file.replace(/\.json$/, '.cpuprofile'), JSON.stringify(profile));
console.log(file);
console.log(JSON.stringify(report.frames));
if (traceSummary) { for (const r of traceSummary.slice(0, 25)) console.log('trace', r.ms.toFixed(0).padStart(7), r.name); for (const r of traceSummary.waitParents) console.log('wait', r.ms.toFixed(0).padStart(7), r.chain); }
for (const r of report.selfTop.slice(0, 30)) console.log('self', r.pct.toFixed(2).padStart(6), r.ms.toFixed(0).padStart(7), r.fn);
