// ボットありの試合を実時間で動かし、描画・更新段・ボットの姿勢計算の回数を数える。
// 遅い端末で起きる「遅れの取り戻し」（platform-simulation-debt.mjs）と、ボットの
// 見た目更新のまとめ（intermediate-tick-budget.mjs）の前後比較に使う。
//
// node scripts/measure-inkwave-bot-catchup.mjs --site _site --stage inkblot --weapon slosher
//   [--quality high] [--device android|ipad] [--warm 3] [--seconds 20] [--label run]
//   [--out .ci-scratch/bot-catchup] [--bots off] [--keys d] [--fire]
// 既定では操作する自分は動かさず（入力なし）、ボット7体は通常どおり戦う。
// --keys / --fire で自分を動かし撃たせ、--bots off でボットを止める（自分の見た目更新の計測用）。
// ヘッドレス Chromium（SwiftShader）の結果は端末の値ではない。前後の差を見るためのもの。
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const root = path.resolve(option('--site', '_site'));
const stage = option('--stage', 'inkblot');
const weapon = option('--weapon', 'slosher');
const quality = option('--quality', 'high');
const device = option('--device', 'android');
const warm = Number(option('--warm', '3'));
const seconds = Number(option('--seconds', '20'));
const label = option('--label', 'run');
const out = path.resolve(option('--out', '.ci-scratch/bot-catchup'));
const botsOn = option('--bots', 'on') !== 'off';
const keys = option('--keys', '').split('').filter(Boolean);
const fire = argv.includes('--fire');
fs.mkdirSync(out, { recursive: true });

const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const profiles = {
  ipad: { viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  android: { viewport: { width: 967, height: 351 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36' },
};
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const report = { site: root, stage, weapon, quality, device, warm, seconds, bots: botsOn, keys, fire, contentHash: null, errors: [] };
try {
  const context = await browser.newContext(profiles[device]);
  const page = await context.newPage(); page.setDefaultTimeout(1800000);
  page.on('pageerror', (e) => report.errors.push(String(e.message).slice(0, 300)));
  await page.addInitScript(({ quality }) => {
    Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
    localStorage.setItem('inkwave.settings', JSON.stringify({ quality, shadows: true, bloom: true, minimap: true, master: 0, music: 0, sfx: 0, frameRate: 60 }));
    let seed = 20261221; Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  }, { quality });
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__G?.game?.menus && __G.mode !== 'boot', null, { timeout: 900000 });
  report.contentHash = await page.evaluate(() => fetch('inkwave-build.json').then((r) => r.json()).then((j) => j.contentHash).catch(() => null));
  // remote-test/match.mjs と同じ開始手順：開始演出は描画なしで進め、試合中から実時間で動かす。
  await page.evaluate(async ({ stage, weapon, botsOn }) => {
    const G = __G, g = G.game;
    g.api.setLoadout({ weapon }); g.menus?.wipe?.cancel?.(); g.R?.setDynamicScale?.(1);
    g.debug.freeze();
    await g.startMatch({ mapId: stage, mode: 'turf', difficulty: 'normal', duration: 180 });
    const match = g.match, skip = g._skipRender; g._skipRender = true;
    for (let i = 0; i < 1800 && g.match === match && match.state === 'intro'; i++) { if (i % 30 === 0) await new Promise((r) => setTimeout(r, 0)); g._frame(1 / 60); }
    g._skipRender = skip;
    if (match.state !== 'playing') throw Error('match did not start: ' + match.state);
    if (!botsOn) g.debug.freezeBots();
    g.debug.unfreeze();
  }, { stage, weapon, botsOn });
  await page.evaluate(({ keys, fire }) => { for (const k of keys) __G.game.debug.key(k, true); __G.game.debug.fire(fire); }, { keys, fire });
  await page.waitForTimeout(warm * 1000);
  const result = await page.evaluate(async (seconds) => {
    const G = __G, g = G.game, clock = g.s3Clock;
    const bots = G.match.actors.filter((a) => a !== G.match.local && a.character);
    let poses = 0, localPoses = 0, localMs = 0, matchMs = 0, matchCalls = 0;
    for (const a of bots) { const ch = a.character, build = ch._buildPose; ch._buildPose = function (...x) { poses++; return build.apply(this, x); }; }
    const lch = G.match.local?.character;
    if (lch) {
      const build = lch._buildPose; lch._buildPose = function (...x) { localPoses++; return build.apply(this, x); };
      const upd = lch.update; lch.update = function (...x) { const t = performance.now(); try { return upd.apply(this, x); } finally { localMs += performance.now() - t; } };
    }
    const mu = G.match.update; G.match.update = function (...x) { const t = performance.now(); try { return mu.apply(this, x); } finally { matchMs += performance.now() - t; matchCalls++; } };
    const flushes0 = lch?._itbFlushes || 0;
    const dropped0 = bots.reduce((s, a) => s + (a.character._itbDroppedDt || 0), 0);
    const frame = g._frame; let frames = 0; const times = [];
    g._frame = function (...x) { frames++; times.push(performance.now()); return frame.apply(this, x); };
    const ticks0 = clock.ticks, t0 = performance.now();
    await new Promise((r) => setTimeout(r, seconds * 1000));
    const wall = (performance.now() - t0) / 1000;
    g._frame = frame;
    const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
    const q = (p) => gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))] : null;
    return {
      wall, bots: bots.length, state: G.match.state,
      framesPerSecond: frames / wall, ticksPerSecond: (clock.ticks - ticks0) / wall,
      botPosesPerSecond: poses / wall, botPosesPerFrame: frames ? poses / frames : null,
      localPosesPerSecond: localPoses / wall, localFlushesPerSecond: ((lch?._itbFlushes || 0) - flushes0) / wall,
      localUpdateMsPerSecond: localMs / wall, matchMsPerTick: matchCalls ? matchMs / matchCalls : null, matchCallsPerSecond: matchCalls / wall,
      shotsInFlight: G.projectiles?.list?.length ?? null, localInk: G.match.local?.ink ?? null,
      droppedBotVisualSeconds: bots.reduce((s, a) => s + (a.character._itbDroppedDt || 0), 0) - dropped0,
      frameGapMs: { p50: q(0.5), p95: q(0.95), max: gaps.at(-1) ?? null },
    };
  }, seconds);
  Object.assign(report, result);
} finally {
  await browser.close(); server.close();
}
const file = path.join(out, `${label}-${stage}-${weapon}-${quality}${botsOn ? '' : '-nobots'}${keys.length || fire ? '-input' : ''}.json`);
fs.writeFileSync(file, JSON.stringify(report, null, 1));
console.log(JSON.stringify({ file, ...report, site: undefined }));
