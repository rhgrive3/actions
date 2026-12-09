import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChargerTurfPaint } from '../runtime/bot-ai-charger.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

function angDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Scene where the grid reports own ink only toward +0.26 rad (the stale queued lane).
function makeScene() {
  return {
    time: 20,
    level: { bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } },
    paint: {
      grid: {},
      regionStats(x, y, z, r, team, out) {
        const ang = Math.atan2(x, z);
        const stale = Math.abs(angDiff(ang, 0.26)) < 0.12;
        out.own = stale ? 1.0 : 0.0; out.enemy = 0.0; out.empty = stale ? 0.0 : 1.0; out.n = 1;
        return out;
      },
    },
    match: { mode: 'turf', time: 110 },
  };
}

function makePencil(rounds) {
  return {
    id: 301, team: 0, groundTeam: 0,
    pos: { x: 0, y: 0, z: 0 }, aimYaw: 0,
    weapon: { sourceMainActor: 'WeaponChargerPencil', id: 's3-charger-pencil', chargeTime: 1.2 },
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: { rounds, pending: false } },
    intent: { fire: false, squid: false },
    _prevIntent: { fire: false },
  };
}

function makeBrain() {
  return {
    t: 20, sweep: 0, paintPause: 0,
    _turfPaintLatch: true, _turfPaintValidated: true,
    _pencilYaws: new Float64Array([0.26, -0.26, 0.52, 0.0, -0.52]),
    _pencilQueueLen: 5, _pencilQueueIdx: 0, _pencilLastRounds: 3,
    _chargerScanT: 20, _chargerScanX: 0, _chargerScanZ: 0, _chargerTargetYaw: 0.26,
  };
}

// M3-P2 (r3): a queued R-PEN lane that has become own-ink (teammate/self painted
// it after the scan, or the bot walked the fan stale) must be skipped in favor
// of the next still-unpainted queued lane instead of spending a loaded round
// repainting own ink. dbg-D trace: 24% of loaded presses had zero turf gain.
test('M3-P2: loaded R-PEN skips queued lane that is now own ink', () => {
  const G = makeScene();
  const pencil = makePencil(3);
  const brain = makeBrain();
  const ctx = { pitchReady: true, wantPaintNow: true, cache: { effOwn: 0.2, effEnemy: 0, flankBias: 0 } };
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85, ctx);
  assert.equal(pencil.intent.fire, true, 'a still-unpainted queued lane must be fired');
  assert.ok(Math.abs(angDiff(brain._chargerTargetYaw, -0.26)) < 1e-9,
    `expected skip to next valid lane (-0.26), got ${brain._chargerTargetYaw}`);
});

test('M3-P2b: all queued lanes own ink -> rescan still fires a round (no hold)', () => {
  const G = makeScene();
  G.paint.regionStats = (x, y, z, r, team, out) => { out.own = 1.0; out.enemy = 0.0; out.empty = 0.0; out.n = 1; return out; };
  const pencil = makePencil(3);
  const brain = makeBrain();
  const ctx = { pitchReady: true, wantPaintNow: true, cache: { effOwn: 0.2, effEnemy: 0, flankBias: 0 } };
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85, ctx);
  assert.equal(pencil.intent.fire, true, 'loaded round must not be held when every lane is own ink');
});

test('M3-P2c: without a paint grid, queued lane behavior is unchanged', () => {
  const G = makeScene();
  delete G.paint;
  const pencil = makePencil(3);
  const brain = makeBrain();
  const ctx = { pitchReady: true, wantPaintNow: true, cache: { effOwn: 0.2, effEnemy: 0, flankBias: 0 } };
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85, ctx);
  assert.equal(pencil.intent.fire, true);
  assert.ok(Math.abs(angDiff(brain._chargerTargetYaw, 0.26)) < 1e-9,
    `expected unchanged queued lane (0.26), got ${brain._chargerTargetYaw}`);
});

// M3-P2d (m8 review M-1): while pitch is not ready nothing can fire, so the
// lane-validation block must not probe/rescan every tick. The first
// pitch-ready tick must still validate (skip stale lane) before firing.
test('M3-P2d: no lane validation probes while pitchReady is false; validates on first ready tick', () => {
  const G = makeScene();
  let regionCalls = 0;
  const origRegionStats = G.paint.regionStats;
  G.paint.regionStats = (x, y, z, r, team, out) => { regionCalls++; return origRegionStats(x, y, z, r, team, out); };
  const pencil = makePencil(3);
  const brain = makeBrain();
  const cache = { effOwn: 0.2, effEnemy: 0, flankBias: 0 };

  for (let i = 0; i < 3; i++) {
    pencil.intent.fire = false;
    pencil._prevIntent.fire = false;
    applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85, {
      pitchReady: false, wantPaintNow: true, cache,
    });
    assert.equal(pencil.intent.fire, false, 'must not fire while pitchReady is false');
  }
  assert.equal(regionCalls, 0, `no regionStats probes while pitchReady is false, got ${regionCalls}`);

  pencil.intent.fire = false;
  pencil._prevIntent.fire = false;
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85, {
    pitchReady: true, wantPaintNow: true, cache,
  });
  assert.ok(regionCalls > 0, 'first pitch-ready tick must run lane validation');
  assert.equal(pencil.intent.fire, true, 'loaded round fires on first pitch-ready tick');
  assert.ok(Math.abs(angDiff(brain._chargerTargetYaw, -0.26)) < 1e-9,
    `stale lane still skipped on ready tick, got ${brain._chargerTargetYaw}`);
});
