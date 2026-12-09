import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChargerCombat, applyChargerTurfPaint } from '../runtime/bot-ai-charger.mjs';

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

// G1 (m3-ext, PR #2099 external review): after the lane skip switches the
// queued lane on the press tick, the aim spring has not yet turned to the new
// lane. Firing on that same tick paints the OLD (already own-ink) lane. The
// press must be held (bounded) until aimYaw aligns with the switched lane,
// then released through the normal pulse path.
test('G1-1: press is held after lane skip until aim aligns with the new lane', () => {
  const G = makeScene();
  const pencil = makePencil(3);
  const brain = makeBrain();
  brain.aimYaw = 0.26; // aim still on the stale lane when the skip happens
  const cache = { effOwn: 0.2, effEnemy: 0, flankBias: 0 };
  const tick = () => {
    applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85,
      { pitchReady: true, wantPaintNow: true, cache });
    pencil._prevIntent.fire = pencil.intent.fire;
  };
  tick(); // tick 1: lane skip to -0.26 happens; press held (fire latched, no shot yet)
  assert.equal(pencil.intent.fire, true, 'tick1: press begins (held)');
  assert.equal(brain._pencilAimHoldYaw, -0.26, 'tick1: hold armed at the switched lane');
  tick(); // tick 2: aim still on old lane -> still holding, no release yet
  assert.equal(pencil.intent.fire, true, 'tick2: still holding while aim is misaligned');
  assert.ok(Math.abs(angDiff(brain._chargerTargetYaw, 0.26)) < 1e-9,
    `tick2: no shot recorded toward the new lane yet, got ${brain._chargerTargetYaw}`);
  brain.aimYaw = -0.26; // aim spring reaches the new lane
  tick(); // tick 3: holdRelease runs the pulse body (fire stays true this tick)
  assert.equal(pencil.intent.fire, true, 'tick3: release pulse tick keeps fire true');
  assert.ok(Math.abs(angDiff(brain._chargerTargetYaw, -0.26)) < 1e-9,
    `tick3: shot recorded toward the aligned lane (-0.26), got ${brain._chargerTargetYaw}`);
  tick(); // tick 4: actual release toward the aligned lane
  assert.equal(pencil.intent.fire, false, 'tick4: trigger released after alignment');
});

test('G1-2: no hold delay when aim is already aligned with the switched lane', () => {
  const G = makeScene();
  const pencil = makePencil(3);
  const brain = makeBrain();
  brain.aimYaw = -0.26; // already facing the next valid lane
  const cache = { effOwn: 0.2, effEnemy: 0, flankBias: 0 };
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85,
    { pitchReady: true, wantPaintNow: true, cache });
  assert.equal(pencil.intent.fire, true, 'aligned aim: fires on the press tick as before');
  assert.ok(Math.abs(angDiff(brain._chargerTargetYaw, -0.26)) < 1e-9,
    `aligned aim: shot recorded same tick, got ${brain._chargerTargetYaw}`);
});

// R3fix (m7 R3 M-1): the G1 lane hold is per-life turf state. It must not
// survive death/respawn, and entering combat must abandon it (a stale hold
// whose timer only advances inside the turf block would otherwise delay the
// first paint shot after combat for its remaining hold window).
test('R3fix M-1: lane hold does not survive death or respawn', () => {
  const G = makeScene();
  const pencil = makePencil(3);
  pencil.alive = true;
  pencil.netLife = 1;
  const brain = makeBrain();
  brain.aimYaw = 0.26;
  const cache = { effOwn: 0.2, effEnemy: 0, flankBias: 0 };
  const tick = () => {
    applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85,
      { pitchReady: true, wantPaintNow: true, cache });
    pencil._prevIntent.fire = pencil.intent.fire;
  };
  tick(); // lane skip arms the hold, as in G1-1
  assert.equal(brain._pencilAimHoldYaw, -0.26, 'hold armed after lane skip');
  assert.ok(brain._pencilAimHoldT > 0, 'hold timer running');

  pencil.alive = false; // death: syncChargerLifeState resets per-life state at entry
  tick();
  assert.equal(brain._pencilAimHoldYaw, undefined, 'death clears the lane hold yaw');
  assert.equal(brain._pencilAimHoldT, 0, 'death clears the lane hold timer');

  // Respawn aligned with the valid lane: no fresh skip, so no fresh hold may appear.
  pencil.alive = true;
  pencil.netLife = 2;
  brain.aimYaw = -0.26;
  pencil.intent.fire = false;
  pencil._prevIntent.fire = false;
  tick();
  assert.equal(brain._pencilAimHoldYaw, undefined, 'no stale hold after respawn');
  assert.equal(brain._pencilAimHoldT, 0, 'no stale hold timer after respawn');
});

test('R3fix M-1: entering combat clears an armed turf lane hold', () => {
  const G = makeScene();
  const pencil = makePencil(3);
  pencil.alive = true;
  pencil.netLife = 1;
  const brain = makeBrain();
  brain.aimYaw = 0.26;
  const cache = { effOwn: 0.2, effEnemy: 0, flankBias: 0 };
  applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85,
    { pitchReady: true, wantPaintNow: true, cache });
  assert.equal(brain._pencilAimHoldYaw, -0.26, 'hold armed in turf before combat');

  applyChargerCombat(brain, { match: { mode: 'turf', time: 110 } }, pencil, 1 / 60, makeMove(), {
    dist: 10, range: 24, dx: 0, dz: 10, enemyVisible: true, aimed: true, off: 0.01, inkFrac: 0.8,
    idealYaw: 0.26, idealPitch: 0, wantYaw: 0.26, wantPitch: 0,
  });
  assert.equal(brain._pencilAimHoldYaw, undefined, 'combat entry clears the turf lane hold yaw');
  assert.equal(brain._pencilAimHoldT, 0, 'combat entry clears the turf lane hold timer');
});

// G1-3 (HeyDeer 4858843991): while the post-lane-skip hold is latched, a
// pitchReady flicker must not release ZR — the runner would fire the loaded
// rounds mid-turn. The hold survives pitchReady=false ticks and discharges
// only through the normal pulse path once pitch is ready and aim aligned.
test('G1-3: pitchReady flicker during lane-skip hold does not release loaded rounds', () => {
  const G = makeScene();
  const pencil = makePencil(3);
  const brain = makeBrain();
  brain.aimYaw = 0.26; // aim still on the stale lane when the skip happens
  const cache = { effOwn: 0.2, effEnemy: 0, flankBias: 0 };
  const tick = (pitchReady) => {
    applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85,
      { pitchReady, wantPaintNow: true, cache });
    pencil._prevIntent.fire = pencil.intent.fire;
  };
  tick(true); // tick 1: lane skip to -0.26, press latched (hold begins)
  assert.equal(pencil.intent.fire, true, 'tick1: press latched for the switched lane');
  tick(false); // tick 2: pitchReady flickers false while aim is still turning
  assert.equal(pencil.intent.fire, true,
    'tick2: pitchReady=false must not release ZR mid-turn (loaded rounds would fire)');
  assert.ok(Math.abs(angDiff(brain._chargerTargetYaw, 0.26)) < 1e-9,
    `tick2: no shot recorded yet, got ${brain._chargerTargetYaw}`);
  brain.aimYaw = -0.26; // aim aligned, but pitch still not ready
  tick(false); // tick 3
  assert.equal(pencil.intent.fire, true, 'tick3: aligned but pitch-not-ready still holds');
  assert.equal(brain._pencilAimHoldYaw, -0.26, 'tick3: hold must not be cleared by the pitch flicker');
  tick(true); // tick 4: pitch ready + aligned -> pulse discharge through normal path
  assert.equal(pencil.intent.fire, true, 'tick4: release pulse tick keeps fire true');
  assert.ok(Math.abs(angDiff(brain._chargerTargetYaw, -0.26)) < 1e-9,
    `tick4: shot recorded toward the aligned lane (-0.26), got ${brain._chargerTargetYaw}`);
  tick(true); // tick 5: actual release
  assert.equal(pencil.intent.fire, false, 'tick5: trigger released after discharge');
});

// G1-4 (HeyDeer 4860854268): if pitchReady stays false past the 0.35 s
// lane-hold timeout, expiring the hold must NOT release ZR in kid form —
// the weapon runner fires the loaded rounds on a release edge, mid-aim.
// Timeout clears the hold without firing: dive that tick so the release
// edge is swallowed in squid form and the loaded rounds are preserved.
test('G1-4: hold timeout with pitch not ready cancels without firing (dive swallows release)', () => {
  const G = makeScene();
  const pencil = makePencil(3);
  const brain = makeBrain();
  brain.aimYaw = 0.26; // aim still on the stale lane when the skip happens
  const cache = { effOwn: 0.2, effEnemy: 0, flankBias: 0 };
  const tick = (pitchReady) => {
    applyChargerTurfPaint(brain, G, pencil, 1 / 60, makeMove(), true, 0, 0.85,
      { pitchReady, wantPaintNow: true, cache });
    pencil._prevIntent.fire = pencil.intent.fire;
  };
  tick(true); // tick 1: lane skip to -0.26, press latched (hold begins)
  assert.equal(pencil.intent.fire, true, 'tick1: press latched for the switched lane');
  assert.equal(brain._pencilAimHoldYaw, -0.26, 'tick1: hold armed for the switched lane');

  let expiryTick = 0;
  for (let i = 2; i <= 40; i++) {
    const hadHold = brain._pencilAimHoldYaw !== undefined;
    tick(false); // pitchReady stays false; aim never turns
    if (hadHold && brain._pencilAimHoldYaw === undefined) { expiryTick = i; break; }
    assert.equal(pencil.intent.fire, true, `tick${i}: before timeout, press must stay latched`);
    assert.equal(pencil.intent.squid, false, `tick${i}: no cancel-dive before timeout`);
  }
  assert.ok(expiryTick > 1, 'hold must expire within the bounded window');
  assert.equal(pencil.intent.fire, false, 'timeout tick: no kid-form release edge (runner would fire loaded rounds)');
  assert.equal(pencil.intent.squid, true,
    'timeout tick must dive so the runner swallows the release edge in squid form (loaded rounds preserved)');
  assert.equal(brain._pencilAimHoldT, 0, 'timeout clears the hold timer');

  brain.aimYaw = -0.26; // aim aligned with the valid lane, pitch ready again
  tick(true);
  assert.equal(pencil.intent.fire, true, 'after cancel: normal pulse path is available again');
  assert.ok(Math.abs(angDiff(brain._chargerTargetYaw, -0.26)) < 1e-9,
    `after cancel: shot recorded toward the valid lane (-0.26), got ${brain._chargerTargetYaw}`);
});
