// Usage: node patches/splatoon3/tests/match-worker-browser.mjs <built-site> [default|0|1|verify|blocked] [full|sim] [full|delta]
// Chromium + SwiftShader checks the real module Worker, not phone performance.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';
import { resolveGpuEvidenceAsset } from '../../../scripts/lib/inkwave-gpu-evidence.mjs';

const root = fs.realpathSync(process.argv[2]),
  scenario = process.argv[3] || 'default';
assert(['default', '0', '1', 'verify', 'blocked'].includes(scenario));
const pose = process.argv[4] || 'full';
assert(['full', 'sim'].includes(pose));
const snapshot = process.argv[5] || 'full';
assert(['full', 'delta'].includes(snapshot));
const implicit = scenario === 'default' || scenario === 'blocked';
const mode = implicit ? '1' : scenario;
const mime = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.html': 'text/html',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
const server = http.createServer((req, res) => {
  try {
    const file = resolveGpuEvidenceAsset(root, req.url);
    res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage({
    viewport: { width: 384, height: 216 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  });
  page.setDefaultTimeout(360000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.text().includes('[INKWAVE match thread]')) console.error(m.text());
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
    localStorage.setItem(
      'inkwave.settings',
      JSON.stringify({ quality: 'low', master: 0, music: 0, sfx: 0, frameRate: 60 })
    );
  });
  // Leave stage conversion workers alone. Only the match worker is denied.
  if (scenario === 'blocked') await page.addInitScript(() => {
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        if (args[1]?.name === 'inkwave-match') throw new DOMException('QA blocked worker', 'SecurityError');
        return Reflect.construct(target, args);
      },
    });
  });
  const query = new URLSearchParams();
  if (!implicit) query.set('matchWorker', mode);
  if (pose === 'sim') query.set('matchWorkerPose', 'sim');
  if (snapshot === 'delta') query.set('matchWorkerSnapshot', 'delta');
  await page.goto('http://127.0.0.1:' + server.address().port + '/?' + query, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForFunction(() => window.__G?.game?.menus && __G.mode !== 'boot');
  console.error('メニューの起動を確認');
  const result = await page.evaluate(async ({mode, scenario, pose, snapshot}) => {
    const G = window.__G,
      g = G.game;
    let seed = 1321;
    Math.random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
    g.menus.wipe?.cancel?.();
    g.profile.weapon = 'slosher';
    g._skipRender = true;
    await g.startMatch({ mapId: 'inkblot', mode: 'turf', difficulty: 'normal', duration: 10 });
    g.frozen = true;
    const m = G.match,
      stats = g.matchWorkerStats;
    if (mode === '0' || scenario === 'blocked') {
      if (m._simulationOwner || m.paused) throw Error('Main thread did not take over');
      if (scenario === 'blocked' ? stats?.state !== 'fallback' || !stats.error.includes('QA blocked worker') : stats != null)
        throw Error('Unexpected startup state: ' + JSON.stringify(stats));
      for (let i = 0; m.state === 'intro' && i < 210; i++) g._frame(1 / 20);
      if (m.state !== 'playing') throw Error('Failed to start on main thread');
      const before = m.time;
      for (let i = 0; i < 30; i++) g._frame(1 / 30);
      if (Math.abs(before - m.time - 1) > 1e-6) throw Error('Wrong main thread clock');
      return { scenario, state: stats?.state ?? 'main', elapsed: before - m.time };
    }
    if (!stats || stats.error || !m._simulationOwner) throw Error(JSON.stringify(stats));
    if (stats.actorSnapshotDelta !== (snapshot === 'delta' && mode !== 'verify')) throw Error('Wrong Worker snapshot mode');
    if (stats.simulationPoseOnly !== (pose === 'sim')) throw Error('Wrong Worker pose mode');
    if (m.actors.some((a) => a.character._iwSimulationPoseOnly)) throw Error('Presentation was disabled on the page');
    const wait = async () => {
      const until = performance.now() + 180000;
      while (
        stats.received !== stats.sent &&
        !stats.error &&
        stats.state !== 'closed' &&
        performance.now() < until
      )
        await new Promise((r) => setTimeout(r, 5));
      if (stats.error || (stats.state !== 'closed' && stats.received !== stats.sent))
        throw Error(JSON.stringify(stats).slice(0, 1900));
    };
    await wait();
    let mainUpdates = 0,
      jumpSounds = 0;
    if (mode === '1') {
      const play = G.audio.play;
      G.audio.play = function (name, ...args) {
        if (name === 'super_jump') jumpSounds++;
        return play.call(this, name, ...args);
      };
    }
    const original = m.update;
    m.update = function (...args) {
      mainUpdates++;
      return original.apply(this, args);
    };
    const frames = async (n, hz) => {
      for (let frame = 0; frame < n; frame++) {
        g._frame(1 / hz);
        if (frame % 10 === 9) await wait();
      }
      await wait();
    };
    for (let i = 0; m.state === 'intro' && i < 21; i++) await frames(10, 20);
    if (m.state !== 'playing' || m.actors.length !== 8) throw Error('No 4v4 battle');
    const start = m.local.pos.clone(),
      before = m.time;
    m.paused = true;
    await frames(3, 30);
    if (m.time !== before) throw Error('Paused match advanced');
    m.paused = false;
    const phases = [];
    for (const hz of [60, 30, 20]) {
      const tick = stats.ticks;
      g.debug.key('KeyW', hz === 60);
      g.debug.key('KeyD', hz === 30);
      g.debug.fire(true);
      await frames(2 * hz, hz);
      if (stats.ticks - tick !== 120) throw Error('Lost tick at ' + hz);
      phases.push({ hz, ink: m.local.ink, turf: m.local.stats.turf, counts: [...G.paint.counts] });
    }
    if (start.distanceTo(m.local.pos) < 0.01 || !phases.some((p) => p.ink < 100) || !G.paint.counts.some(Boolean))
      throw Error('Missing movement, shot or ink');
    if ((mode === '1' && mainUpdates) || (mode === 'verify' && !stats.verified)) throw Error('Wrong owner');
    g._skipRender = false;
    g._frame(1 / 30);
    await wait();
    g._skipRender = true;
    const sample = { ...stats };
    {
      const c = m.controller,
        team = m.local.team;
      const home = G.level.homeSuperJumpPoints?.[team] || G.level.spawnPads[team];
      g.debug.fire(false);
      jumpSounds = 0;
      m.local._signalUpPending = true;
      await frames(1, 60);
      if (!G.teamSignals.list.some((rec) => rec.actor === m.local && rec.kind === 'thisWay'))
        throw Error('Missing touch signal');
      sample.signalClock = G.teamSignals.clock;
      c.setTurfMap(true, 'touch');
      await frames(1, 60);
      if (!c.mapHeld || !c.requestMapJump(home.clone()) || (mode === '1' && m.local.superJumpState))
        throw Error('Map command ran locally or was rejected');
      c.setTurfMap(false, 'touch');
      await frames(1, 60);
      if (c.mapHeld || m.local.superJumpState?.phase !== 'charge') throw Error('Worker missed map jump');
      sample.homeJump = m.local.superJumpState.phase;
      if (mode === '1' && !jumpSounds) throw Error('Missing jump sound');
    }
    // Each alternate display interval has no tick and must still turn the camera.
    const beforeFlight = stats.ticks;
    await frames(240, 120);
    sample.flightTicks = stats.ticks - beforeFlight;
    if (sample.flightTicks !== 120) throw Error('Lost tick during high refresh jump');
    for (let i = 0; i < 20 && m.state !== 'judge'; i++) await frames(10, 20);
    if (!m.result || !m.s3FinishCoverage || m._simulationOwner) throw Error('Result handoff failed');
    if (m.result.coverage.some((x, i) => x !== m.s3FinishCoverage[i])) throw Error('Incorrect turf deadline');
    return { mainUpdates, sample, phases, result: m.result, final: stats };
  }, { mode, scenario, pose, snapshot });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(result, null, 2));
  if (mode === '1' && scenario !== 'blocked') assert.equal(result.mainUpdates, 0);
  if (mode === 'verify') {
    assert.equal(result.final.mismatches, 0, 'Simulation divergence');
    assert.equal(result.final.verified, result.final.ticks);
    assert.equal(result.final.sent, result.final.received);
  }
} finally {
  await browser?.close();
  server.close();
}
