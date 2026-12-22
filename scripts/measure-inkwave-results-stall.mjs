// Measures the main-thread cost of the frames around the battle results
// screen: a short offline Turf match is played to its end with fixed 1/60 s
// steps (bots active, deterministic Math.random), and every _frame call from
// the last battle seconds through the first results seconds is timed with
// its draw calls, triangles and shader program count.
//
// node scripts/measure-inkwave-results-stall.mjs --site _site --stage inkblot
//   [--device ipad|android] [--quality high] [--duration 12] [--after 240]
//   [--out .ci-scratch/results-stall] [--label base] [--gl-time] [--no-hold]
// The game's own requestAnimationFrame loop is frozen (debug.freeze) so only
// the timed _frame calls run. --no-hold disables the results warm hold of
// showcase-shader-warm.mjs, to separate its effect from the compile target.
// Headless Chromium with SwiftShader: timings show where the stall is and
// how it changes between builds, not device milliseconds.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
// The preinstalled Playwright and Chromium, as scripts/ab-inkwave-gpu-waste.mjs.
const { chromium } = createRequire(import.meta.url)('playwright');

const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const root = path.resolve(option('--site', '_site'));
const stage = option('--stage', 'inkblot');
const device = option('--device', 'ipad');
const quality = option('--quality', 'high');
const duration = Number(option('--duration', '12'));
const after = Number(option('--after', '240'));
const out = path.resolve(option('--out', '.ci-scratch/results-stall'));
const label = option('--label', 'run');
const query = option('--query', '');
const profile = argv.includes('--profile'); // CPU profile of the first results frame
const glTime = argv.includes('--gl-time'); // time spent in each WebGL call per frame
const noHold = argv.includes('--no-hold');
fs.mkdirSync(out, { recursive: true });

const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(root, p);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const profiles = {
  ipad: { viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  android: { viewport: { width: 915, height: 412 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36' },
};
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const report = { site: root, stage, device, quality, duration, after, query, noHold, contentHash: null, rows: [], errors: [] };
try {
  const context = await browser.newContext(profiles[device]);
  const page = await context.newPage(); page.setDefaultTimeout(1800000);
  page.on('pageerror', (e) => report.errors.push(String(e.message).slice(0, 300)));
  await page.addInitScript(({ quality, device }) => {
    if (device !== 'desktop') Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
    localStorage.setItem('inkwave.settings', JSON.stringify({ quality, shadows: true, bloom: true, minimap: true, master: 0, music: 0, sfx: 0, frameRate: 60 }));
    let seed = 13579; Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  }, { quality, device });
  await page.goto(`http://127.0.0.1:${server.address().port}/${query ? '?' + query : ''}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__G?.game?.menus && __G.mode !== 'boot', null, { timeout: 900000 });
  report.contentHash = await page.evaluate(() => fetch('inkwave-build.json').then((r) => r.json()).then((j) => j.contentHash).catch(() => null));
  await page.evaluate(async ({ stage, duration, noHold }) => {
    const G = __G, g = G.game; g.menus.wipe?.cancel?.(); g._skipRender = true;
    await g.startMatch({ mapId: stage, mode: 'turf', difficulty: 'normal', duration });
    // Stop the rAF loop: its frames would interleave with the timed ones and
    // their link waits would be lost.
    if (typeof g.debug?.freeze !== 'function') throw Error('debug.freeze unavailable');
    g.debug.freeze();
    if (!g.showcase) throw Error('showcase unavailable');
    if (noHold) Object.defineProperty(g.showcase, '_iwWarmHold', { configurable: true, get: () => null, set: () => {} });
    // Count the results draws that the warm hold actually skips: the hold is
    // decided when render() is called, not at the end of the frame.
    const sc = g.showcase, render = sc.render; window.__heldDraws = 0;
    sc.render = function (...a) { if (this.mode === 'results' && this._iwWarmHold && performance.now() < this._iwWarmHold.until) window.__heldDraws++; return render.apply(this, a); };
  }, { stage, duration, noHold });
  // Play the match without drawing until shortly before its end.
  await page.evaluate(async () => {
    const G = __G, g = G.game;
    for (let i = 0; i < 100000 && G.match?.state !== 'result' && !(G.match?.state === 'playing' && G.match.time <= 1.5); i++) {
      g._frame(1 / 60);
      if (i % 600 === 599) await new Promise((r) => setTimeout(r, 0));
    }
    g._skipRender = false;
  });
  // Time every frame from here on, including the results transition.
  if (glTime) await page.evaluate(() => {
    const gl = __G.renderer.getContext(), proto = Object.getPrototypeOf(gl);
    window.__glT = {};
    for (const k of Object.getOwnPropertyNames(proto)) {
      const f = Object.getOwnPropertyDescriptor(proto, k)?.value; if (typeof f !== 'function' || k === 'constructor') continue;
      gl[k] = function (...a) { const t = performance.now(); try { return f.apply(this, a); } finally { const e = performance.now() - t; const o = __glT[k] || (__glT[k] = [0, 0]); o[0] += e; o[1]++; if (k === 'getProgramParameter' && e >= 5) (window.__glP || (window.__glP = [])).push([a[0], e, a[1]]); } };
    }
    const r = __G.renderer, render = r.render, compile = r.compileAsync;
    r.render = function (...a) { const t = performance.now(); try { return render.apply(this, a); } finally { const o = __glT['<renderer.render>'] || (__glT['<renderer.render>'] = [0, 0]); o[0] += performance.now() - t; o[1]++; } };
    r.compileAsync = function (...a) { const t = performance.now(); try { return compile.apply(this, a); } finally { const o = __glT['<renderer.compileAsync sync part>'] || (__glT['<renderer.compileAsync sync part>'] = [0, 0]); o[0] += performance.now() - t; o[1]++; } };
  });
  report.frozen = await page.evaluate(() => __G.game.frozen === true);
  const cdp = profile ? await context.newCDPSession(page) : null;
  if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); }
  // One profile from the last battle frames through the first results
  // frames: started once, so it adds no pause between the frames.
  if (cdp) await cdp.send('Profiler.start');
  let profiling = !!cdp;
  for (let n = 0, sinceResults = -1; n < 20000 && sinceResults < after; n++) {
    const row = await page.evaluate(async () => {
      const G = __G, g = G.game, info = G.renderer.info;
      if (window.__glT) { window.__glT = {}; window.__glP = []; }
      window.__heldDraws = 0;
      const t0 = performance.now();
      g._frame(1 / 60);
      const ms = performance.now() - t0;
      // Work queued by the frame (promise continuations such as the results
      // entry) runs before the next task: count it with the frame.
      await new Promise((r) => setTimeout(r, 0));
      const wall = performance.now() - t0;
      const names = new Map((G.renderer.info.programs || []).map((p) => [p.program, p.name + ':' + String(p.cacheKey).length + ':' + (p.cacheKey.match(/(?:^|,)(true|false),/)?.[1] ?? '')]));
      const waits = (window.__glP || []).map(([p, e, pname]) => [names.get(p) || '?', Math.round(e), pname]);
      const gt = window.__glT ? Object.entries(window.__glT).filter(([, v]) => v[0] >= 5).sort((a, b) => b[1][0] - a[1][0]).slice(0, 8).map(([k, v]) => [k, Math.round(v[0]), v[1]]) : undefined;
      return { ms, wall, gt, waits, heldDraws: window.__heldDraws, screen: g.menus?.current ?? null, state: G.match?.state ?? null, mode: G.mode, calls: info.render.calls, tris: info.render.triangles,
        programs: info.programs?.length ?? null, geometries: info.memory.geometries, textures: info.memory.textures };
    });
    if (profiling && sinceResults >= 8) {
      const { profile: prof } = await cdp.send('Profiler.stop'); profiling = false;
      fs.writeFileSync(path.join(out, `${label}-${stage}-${device}-${quality}.cpuprofile`), JSON.stringify(prof));
    }
    if (sinceResults >= 0 || row.screen === 'results') sinceResults++;
    row.i = n; row.sinceResults = sinceResults;
    report.rows.push(row);
  }
} finally {
  await browser.close(); server.close();
}
const rs = report.rows.filter((r) => r.sinceResults >= 0);
const battle = report.rows.filter((r) => r.sinceResults < 0 && r.state === 'playing');
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
report.summary = {
  battleMedianMs: med(battle.map((r) => r.ms)),
  resultsFrames: rs.length,
  resultsTotalMs: rs.reduce((a, r) => a + r.ms, 0),
  transitionWallMs: report.rows.filter((r) => r.sinceResults < 30).reduce((a, r) => a + r.wall, 0),
  maxWallMs: Math.max(0, ...report.rows.map((r) => r.wall)),
  resultsMaxMs: Math.max(0, ...rs.map((r) => r.ms)),
  resultsFramesOver100ms: rs.filter((r) => r.ms > 100).length,
  transitionTop: [...report.rows].sort((a, b) => b.ms - a.ms).slice(0, 8).map((r) => ({ i: r.i, sinceResults: r.sinceResults, ms: Math.round(r.ms), wall: Math.round(r.wall), screen: r.screen, state: r.state, programs: r.programs, calls: r.calls })),
  programs: { start: report.rows[0]?.programs, end: report.rows.at(-1)?.programs },
  frozen: report.frozen,
  heldDraws: report.rows.reduce((a, r) => a + r.heldDraws, 0),
  // Link waits from the results entry on; the first drawn battle frame
  // compiles the battle programs and is reported separately.
  resultsLinkWaitMs: glTime ? rs.reduce((a, r) => a + r.waits.reduce((b, w) => b + w[1], 0), 0) : null,
  resultsLinkWaitMaxMs: glTime ? Math.max(0, ...rs.flatMap((r) => r.waits.map((w) => w[1]))) : null,
  allLinkWaitMs: glTime ? report.rows.reduce((a, r) => a + r.waits.reduce((b, w) => b + w[1], 0), 0) : null,
};
const file = path.join(out, `${label}-${stage}-${device}-${quality}.json`);
fs.writeFileSync(file, JSON.stringify(report, null, 1));
console.log(JSON.stringify({ file, errors: report.errors.length, ...report.summary }, null, 1));
