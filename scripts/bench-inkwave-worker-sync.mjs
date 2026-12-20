#!/usr/bin/env node
// Synchronisation cost of moving INKWAVE simulation work to Web Workers.
//
// Measured in headless Chromium on the host CPU, with and without cross-origin
// isolation (COOP same-origin + COEP require-corp), for 1, 2 and 3 workers:
//   - postMessage round trip (empty, and with a per-tick snapshot payload,
//     structured clone vs transferred ArrayBuffer);
//   - SharedArrayBuffer + Atomics round trip, main thread spin-waiting (the main
//     thread may not call Atomics.wait), workers blocking in Atomics.wait;
//   - fan-out of a fixed CPU job (ray-like arithmetic) to N workers and back,
//     against the same job on the main thread;
//   - JS heap and per-worker memory overhead (performance.measureUserAgentSpecificMemory
//     when isolated, otherwise not available).
// Snapshot payloads model one simulation tick for the renderer: 8 actors x 70
// bones x 12 floats (skinned pose), 300 projectiles x 8 floats, 64 paint stamps x
// 12 floats and 128 event slots x 4 floats.
//
//   node scripts/bench-inkwave-worker-sync.mjs --out .ci-scratch/render-first
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const out = option('--out', '.ci-scratch/render-first');
if (/^\/(tmp|var\/tmp|dev\/shm)(\/|$)/.test(path.resolve(out))) throw new Error('evidence must not live in a temporary directory');
fs.mkdirSync(out, { recursive: true });

const WORKER = String.raw`
let ctrl = null, data = null;
function job(seed, n) { // ray-like arithmetic: n AABB slab tests
  let s = seed | 0, hits = 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    const ox = (s & 1023) / 1023, oy = ((s >> 10) & 1023) / 1023, dx = ox - .5 + 1e-3, dy = oy - .5 + 1e-3;
    const t1 = (0.2 - ox) / dx, t2 = (0.8 - ox) / dx, t3 = (0.2 - oy) / dy, t4 = (0.8 - oy) / dy;
    const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4)), tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4));
    if (tmax >= Math.max(0, tmin)) hits++;
  }
  return hits;
}
onmessage = (e) => {
  const m = e.data;
  if (m.type === 'ping') postMessage({ type: 'pong', payload: m.payload }, m.transfer && m.payload ? [m.payload.buffer] : []);
  else if (m.type === 'job') postMessage({ type: 'done', hits: job(m.seed, m.n) });
  else if (m.type === 'sab') {
    ctrl = new Int32Array(m.ctrl); data = new Float32Array(m.data); const slot = m.slot;
    postMessage({ type: 'ready' });
    for (;;) {
      Atomics.wait(ctrl, slot * 4, 0);
      const cmd = Atomics.load(ctrl, slot * 4);
      if (cmd === -1) break;
      const n = ctrl[slot * 4 + 1], seed = ctrl[slot * 4 + 2];
      ctrl[slot * 4 + 3] = n ? job(seed, n) : 0;
      if (cmd === 2) for (let i = 0; i < 4096; i++) data[i] = data[i] + 1;
      Atomics.store(ctrl, slot * 4, 0);
      Atomics.notify(ctrl, slot * 4);
    }
  }
};`;

const PAGE = String.raw`<!doctype html><meta charset=utf-8><script type=module>
const blobUrl = '/worker.js';
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.floor(p * (s.length - 1))].toFixed(4); };
const now = () => performance.now();
async function rtt(w, payload, transfer, reps) {
  const t = [];
  for (let i = 0; i < reps; i++) {
    const p = payload ? payload.slice() : null;
    const t0 = now();
    await new Promise((r) => { w.onmessage = () => r(); w.postMessage({ type: 'ping', payload: p, transfer }, transfer && p ? [p.buffer] : []); });
    t.push(now() - t0);
  }
  return { p50: q(t, .5), p95: q(t, .95) };
}
function mainJob(seed, n) { let s = seed | 0, hits = 0; for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; const ox = (s & 1023) / 1023, oy = ((s >> 10) & 1023) / 1023, dx = ox - .5 + 1e-3, dy = oy - .5 + 1e-3; const t1 = (0.2 - ox) / dx, t2 = (0.8 - ox) / dx, t3 = (0.2 - oy) / dy, t4 = (0.8 - oy) / dy; const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4)), tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4)); if (tmax >= Math.max(0, tmin)) hits++; } return hits; }
window.run = async () => {
  const res = { isolated: crossOriginIsolated, sab: typeof SharedArrayBuffer === 'function', cores: navigator.hardwareConcurrency };
  const snapshotFloats = 8 * 70 * 12 + 300 * 8 + 64 * 12 + 128 * 4;
  res.snapshotBytes = snapshotFloats * 4;
  const payload = new Float32Array(snapshotFloats).map((_, i) => i * 0.5);
  const heap0 = performance.memory?.usedJSHeapSize || 0;
  // A job sized like ~2 ms of main-thread simulation work on this host.
  let n = 20000; for (;;) { const t0 = now(); mainJob(1, n); const dt = now() - t0; if (dt > 2) break; n *= 2; }
  const t0 = now(); for (let i = 0; i < 20; i++) mainJob(i, n); res.mainJobMs = +((now() - t0) / 20).toFixed(3); res.jobN = n;
  for (const workers of [1, 2, 3]) {
    const ws = Array.from({ length: workers }, () => new Worker(blobUrl));
    const row = { workers };
    row.rttEmpty = await rtt(ws[0], null, false, 400);
    row.rttCloneSnapshot = await rtt(ws[0], payload, false, 300);
    row.rttTransferSnapshot = await rtt(ws[0], payload, true, 300);
    // postMessage fan-out of the job split in N parts.
    const fan = [];
    for (let r = 0; r < 40; r++) {
      const t1 = now();
      await Promise.all(ws.map((w, k) => new Promise((ok) => { w.onmessage = () => ok(); w.postMessage({ type: 'job', seed: r * 7 + k, n: Math.ceil(n / workers) }); })));
      fan.push(now() - t1);
    }
    row.fanoutPostMessageMs = { p50: q(fan, .5), p95: q(fan, .95) };
    if (res.sab && res.isolated) {
      const ctrl = new SharedArrayBuffer(16 * workers), data = new SharedArrayBuffer(4096 * 4);
      const c = new Int32Array(ctrl);
      await Promise.all(ws.map((w, k) => new Promise((ok) => { w.onmessage = () => ok(); w.postMessage({ type: 'sab', ctrl, data, slot: k }); })));
      const call = (jobN, cmd) => {
        for (let k = 0; k < workers; k++) { c[k * 4 + 1] = jobN; c[k * 4 + 2] = k; Atomics.store(c, k * 4, cmd); Atomics.notify(c, k * 4); }
        for (let k = 0; k < workers; k++) while (Atomics.load(c, k * 4) !== 0) {} // main thread may not Atomics.wait
      };
      const empty = [], fanS = [];
      for (let r = 0; r < 2000; r++) { const t1 = now(); call(0, 1); empty.push(now() - t1); }
      for (let r = 0; r < 60; r++) { const t1 = now(); call(Math.ceil(n / workers), 1); fanS.push(now() - t1); }
      row.sabRoundTripMs = { p50: q(empty, .5), p95: q(empty, .95) };
      row.fanoutSabMs = { p50: q(fanS, .5), p95: q(fanS, .95) };
      for (let k = 0; k < workers; k++) { Atomics.store(c, k * 4, -1); Atomics.notify(c, k * 4); }
    }
    if (performance.measureUserAgentSpecificMemory) {
      try { const m = await performance.measureUserAgentSpecificMemory(); row.uaMemoryBytes = m.bytes; row.workerBytes = m.breakdown.filter((b) => b.types.includes('DedicatedWorker') || b.attribution.some((a) => a.scope === 'DedicatedWorkerGlobalScope')).reduce((s, b) => s + b.bytes, 0); } catch (e) { row.uaMemoryError = String(e).slice(0, 120); }
    }
    ws.forEach((w) => w.terminate());
    res['w' + workers] = row;
  }
  res.heapDeltaBytes = (performance.memory?.usedJSHeapSize || 0) - heap0;
  return res;
};
window.ready = true;
</script>`;

function serve(isolated) {
  const headers = isolated ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } : {};
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/worker.js')) { res.writeHead(200, { 'content-type': 'text/javascript', ...headers }); res.end(WORKER); return; }
    res.writeHead(200, { 'content-type': 'text/html', ...headers }); res.end(PAGE);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--enable-precise-memory-info'] });
const report = { date: new Date().toISOString(), host: 'headless Chromium, container CPU', runs: {} };
try {
  for (const isolated of [false, true]) {
    const server = await serve(isolated);
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready);
    report.runs[isolated ? 'isolated' : 'notIsolated'] = await page.evaluate(() => window.run());
    await page.close(); server.close();
    console.log(JSON.stringify(report.runs[isolated ? 'isolated' : 'notIsolated']));
  }
} finally { await browser.close(); }
fs.writeFileSync(path.join(out, 'worker-sync-bench.json'), JSON.stringify(report, null, 1));
