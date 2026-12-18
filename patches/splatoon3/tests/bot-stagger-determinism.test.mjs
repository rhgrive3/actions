import test from 'node:test';
import assert from 'node:assert/strict';
import { botEvaluateTurfPaint } from '../runtime/bot-turf-paint.mjs';

function makeMultiSampleWorld(statsProvider) {
  let calls = 0;
  const G = {
    level: { faces: new Array(12).fill({}) },
    paint: {
      grid: new Uint8Array(64),
      regionStats(x, y, z, r, team, out) {
        calls++;
        const st = statsProvider ? statsProvider(calls, x, y, z, r, team) : null;
        out.own = st?.own ?? 0.50;
        out.enemy = st?.enemy ?? 0.05;
        out.empty = st?.empty ?? 0.45;
        out.n = st?.n ?? 20;
        return out;
      },
    },
  };
  return { G, getCalls: () => calls, resetCalls: () => { calls = 0; } };
}

test('4-slot deterministic staggering spreads 7-bot multi-sample probes across ticks and holds cache.epoch on non-slot ticks', () => {
  const { G, getCalls, resetCalls } = makeMultiSampleWorld();
  const move = { x: 0, z: 1 };
  const ahead = { own: 0.60, enemy: 0.05, empty: 0.35, n: 20 };

  // 7 bots across team 0 (slots 1..3) and team 1 (slots 0..3)
  const bots = [
    { team: 0, slot: 1 },
    { team: 0, slot: 2 },
    { team: 0, slot: 3 },
    { team: 1, slot: 0 },
    { team: 1, slot: 1 },
    { team: 1, slot: 2 },
    { team: 1, slot: 3 },
  ].map(({ team, slot }, idx) => ({
    actor: {
      id: idx + 1,
      team,
      slot,
      hp: 100,
      alive: true,
      respawnTimer: 0,
      pos: { x: idx * 2, y: 0, z: 0 },
      weapon: { range: 12 },
    },
    brain: { _paintObservationEpoch: 1, _turfPaintLatch: false, target: null },
  }));

  // Tick 1: initial hardInvalidate (!cache.multiActive) samples all 7 bots (21 calls)
  for (const b of bots) {
    botEvaluateTurfPaint(b.brain, G, b.actor, move, true, 0, ahead, 0.8);
  }
  assert.equal(getCalls(), 7 * 3, 'tick 1 performs initial 3-probe warmup for all 7 bots');

  // Ticks 2..9: every bot increments _paintObservationEpoch each tick; only slot-matched bots resample
  const perTickCalls = [];
  for (let tick = 2; tick <= 9; tick++) {
    resetCalls();
    const smallAhead = { own: 0.60 + (tick % 2) * 0.02, enemy: 0.05, empty: 0.35, n: 20 };
    for (const b of bots) {
      b.brain._paintObservationEpoch = tick;
      botEvaluateTurfPaint(b.brain, G, b.actor, move, true, 0, smallAhead, 0.8);
    }
    const tickCalls = getCalls();
    perTickCalls.push(tickCalls);
    // At most 2 bots match any given slot mod 4 -> max 6 regionStats calls per tick (never 21)
    assert.ok(tickCalls <= 6, `tick ${tick} exceeded staggered cap: got ${tickCalls} calls`);
    assert.ok(tickCalls >= 3, `tick ${tick} should sample at least 1 bot: got ${tickCalls} calls`);

    // Verify non-slot bots kept their previous cache.epoch while still refreshing midOwn
    for (const b of bots) {
      const expectedSlot = ((b.actor.team | 0) * 4 + (b.actor.slot | 0)) & 3;
      const matched = (b.brain._iwTurfPerfTick & 3) === expectedSlot;
      assert.equal(b.brain._turfMultiCache.midOwn, smallAhead.own);
      if (matched) {
        assert.equal(b.brain._turfMultiCache.epoch, tick, 'slot-matched bot updates cache.epoch');
      } else {
        assert.notEqual(b.brain._turfMultiCache.epoch, tick, 'non-slot bot holds cache.epoch until its slot');
      }
    }
  }

  // Over 4 consecutive ticks (ticks 2..5), every bot resamples exactly once (7 * 3 = 21 calls total)
  const windowTotal = perTickCalls[0] + perTickCalls[1] + perTickCalls[2] + perTickCalls[3];
  assert.equal(windowTotal, 7 * 3, 'all 7 bots resample exactly once over a 4-tick cycle');
});

test('aheadDelta compares against sampledMidOwn/sampledMidEnemy with > 0.10 threshold (catching cumulative drift)', () => {
  const { G, getCalls, resetCalls } = makeMultiSampleWorld();
  const move = { x: 0, z: 1 };
  // slot = 0 -> slotMatch occurs at _iwTurfPerfTick = 4, 8, ...
  const actor = { team: 0, slot: 0, hp: 100, alive: true, pos: { x: 0, y: 0, z: 0 }, weapon: { range: 12 } };
  const brain = { _paintObservationEpoch: 1, _turfPaintLatch: false, target: null };

  // Tick 1: initial warmup -> sampledMidOwn = 0.50, sampledMidEnemy = 0.05
  botEvaluateTurfPaint(brain, G, actor, move, true, 0, { own: 0.50, enemy: 0.05, empty: 0.45, n: 20 }, 0.8);
  assert.equal(getCalls(), 3);
  assert.equal(brain._turfMultiCache.sampledMidOwn, 0.50);
  assert.equal(brain._turfMultiCache.sampledMidEnemy, 0.05);

  // Tick 2 (non-slot): own shifts by +0.06 (<= 0.10) -> skips resample, midOwn updates to 0.56, sampledMidOwn stays 0.50
  resetCalls();
  brain._paintObservationEpoch = 2;
  botEvaluateTurfPaint(brain, G, actor, move, true, 0, { own: 0.56, enemy: 0.05, empty: 0.39, n: 20 }, 0.8);
  assert.equal(getCalls(), 0, 'sub-threshold +0.06 drift on non-slot tick skips resample');
  assert.equal(brain._turfMultiCache.midOwn, 0.56);
  assert.equal(brain._turfMultiCache.sampledMidOwn, 0.50);
  assert.equal(brain._turfMultiCache.epoch, 1, 'cache.epoch remains held on skipped tick');

  // Tick 3 (still non-slot): own shifts another +0.06 to 0.62 -> cumulative |0.62 - 0.50| = 0.12 > 0.10 -> immediate resample!
  resetCalls();
  brain._paintObservationEpoch = 3;
  botEvaluateTurfPaint(brain, G, actor, move, true, 0, { own: 0.62, enemy: 0.05, empty: 0.33, n: 20 }, 0.8);
  assert.equal(getCalls(), 3, 'cumulative drift > 0.10 from sampledMidOwn triggers immediate resample off-slot');
  assert.equal(brain._turfMultiCache.sampledMidOwn, 0.62);
  assert.equal(brain._turfMultiCache.epoch, 3);

  // Advance to tick 5 (tick 4 is slot 0 match, so test enemy delta on tick 5 non-slot)
  brain._paintObservationEpoch = 4;
  botEvaluateTurfPaint(brain, G, actor, move, true, 0, { own: 0.62, enemy: 0.05, empty: 0.33, n: 20 }, 0.8);
  resetCalls();

  // Tick 5 (non-slot): enemy jumps 0.05 -> 0.17 (diff 0.12 > 0.10) -> immediate resample!
  brain._paintObservationEpoch = 5;
  botEvaluateTurfPaint(brain, G, actor, move, true, 0, { own: 0.62, enemy: 0.17, empty: 0.21, n: 20 }, 0.8);
  assert.equal(getCalls(), 3, 'enemy delta > 0.10 triggers immediate resample off-slot');
  assert.equal(brain._turfMultiCache.sampledMidEnemy, 0.17);
});

test('emergency triggers immediately on brain.target change, finite HP delta > 15, respawn recovery, and movement > 1.5m', () => {
  const { G, getCalls, resetCalls } = makeMultiSampleWorld();
  const move = { x: 0, z: 1 };
  const ahead = { own: 0.50, enemy: 0.05, empty: 0.45, n: 20 };

  // Helper to create a warmed-up bot at tick 1 with slot=0 (so tick 2, 3 are non-slot)
  function makeBot() {
    const actor = { team: 0, slot: 0, hp: 100, alive: true, respawnTimer: 0, pos: { x: 0, y: 0, z: 0 }, weapon: { range: 12 } };
    const brain = { _paintObservationEpoch: 1, _turfPaintLatch: false, target: null };
    resetCalls();
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 3);
    resetCalls();
    return { actor, brain };
  }

  // 1. Target acquisition & switch (brain.target !== cache.prevTarget)
  {
    const { actor, brain } = makeBot();
    const enemyA = { id: 99 };
    const enemyB = { id: 100 };

    brain.target = enemyA;
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 3, 'acquiring enemy target triggers immediate resample');

    resetCalls();
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 0, 'holding same target does not retrigger');

    brain.target = enemyB;
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 3, 'switching enemy target triggers immediate resample');
  }

  // 2. Finite HP change (> 15) and NaN/undefined guard
  {
    const { actor, brain } = makeBot();

    // Exactly 15 HP drop does not trigger (> 15 required)
    actor.hp = 85;
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 0, 'HP delta === 15 does not trigger emergency');

    // 16 HP drop triggers immediately
    actor.hp = 69;
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 3, 'HP delta > 15 triggers emergency');

    // Non-finite HP (NaN / undefined) must not trigger
    resetCalls();
    actor.hp = NaN;
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 0, 'NaN hp is safely guarded');

    actor.hp = 100; // prevHp was NaN -> Number.isFinite(cache.prevHp) is false -> no spurious trigger
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 0, 'recovering from NaN prevHp is safely guarded');
  }

  // 3. Respawn recovery via respawnTimer (>0 -> 0) and via alive (false -> true)
  {
    const { actor, brain } = makeBot();
    actor.respawnTimer = 2.5;
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 0, 'entering respawnTimer > 0 does not trigger recovery');

    actor.respawnTimer = 0;
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 3, 'respawnTimer returning to 0 triggers emergency resample');

    resetCalls();
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 0, 'subsequent tick after respawn recovery does not retrigger');
  }

  {
    const { actor, brain } = makeBot();
    actor.alive = false;
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 0, 'alive=false transition does not trigger recovery');

    actor.alive = true;
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 3, 'alive false -> true triggers emergency resample');
  }

  // 4. Movement threshold relaxed to 1.5m (dx^2+dy^2+dz^2 > 2.25) and yaw > 0.28
  {
    const { actor, brain } = makeBot();
    actor.pos.x = 1.0; // 1.0m <= 1.5m -> no resample
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 0, '1.0m move stays within 1.5m threshold');

    actor.pos.x = 1.6; // 1.6m > 1.5m -> resample
    botEvaluateTurfPaint(brain, G, actor, move, true, 0, ahead, 0.8);
    assert.equal(getCalls(), 3, '1.6m move exceeds 1.5m threshold and resamples');

    resetCalls();
    botEvaluateTurfPaint(brain, G, actor, move, true, 0.30, ahead, 0.8);
    assert.equal(getCalls(), 3, 'yaw change > 0.28 rad triggers immediate resample');
  }
});

test('canMultiSample === false minimal mock path is unaffected by staggering and does not touch _iwTurfPerfTick', () => {
  let calls = 0;
  const G = {
    level: { faces: [1, 2] }, // <= 6 faces -> canMultiSample === false
    paint: {
      grid: new Uint8Array(16),
      regionStats() {
        calls++;
        return { own: 0.5, enemy: 0.1, empty: 0.4, n: 10 };
      },
    },
  };
  const actor = { team: 0, slot: 2, pos: { x: 0, y: 0, z: 0 }, weapon: { range: 12 } };
  const brain = { _paintObservationEpoch: 1, _turfPaintLatch: false };
  const move = { x: 0, z: 1 };

  const need1 = botEvaluateTurfPaint(brain, G, actor, move, true, 0, { own: 0.5, enemy: 0.1, empty: 0.4, n: 10 }, 0.8);
  const need2 = botEvaluateTurfPaint(brain, G, actor, move, true, 0, { own: 0.9, enemy: 0.0, empty: 0.1, n: 10 }, 0.8);

  assert.equal(need1, true);
  assert.equal(need2, false);
  assert.equal(calls, 0, 'minimal mock must not invoke extra regionStats');
  assert.equal(brain._iwTurfPerfTick, undefined, '_iwTurfPerfTick is not incremented when canMultiSample is false');
  assert.equal(brain._turfMultiCache.multiActive, false);
});

test('60Hz determinism: identical multi-bot simulation produces bit-identical probe counts, cache state, and paint decisions', () => {
  function runSimulation() {
    const { G, getCalls } = makeMultiSampleWorld((callIdx, x, _y, z, _r, team) => {
      const own = ((Math.abs(Math.floor(x * 7 + z * 3 + team * 5)) % 10) / 10) * 0.9;
      return { own, enemy: 0.05, empty: Math.max(0, 0.95 - own), n: 24 };
    });
    const move = { x: 0, z: 1 };
    const enemies = [{ id: 101 }, { id: 102 }];
    const bots = Array.from({ length: 7 }, (_, i) => ({
      actor: {
        id: i + 1,
        team: i < 3 ? 0 : 1,
        slot: i < 3 ? i + 1 : i - 3,
        hp: 100,
        alive: true,
        respawnTimer: 0,
        pos: { x: i * 1.5, y: 0, z: 0 },
        weapon: { range: 12 },
      },
      brain: { _paintObservationEpoch: 0, _turfPaintLatch: false, target: null },
    }));

    const trace = [];
    for (let tick = 1; tick <= 40; tick++) {
      for (let i = 0; i < bots.length; i++) {
        const { actor, brain } = bots[i];
        brain._paintObservationEpoch = tick;
        if (tick === 10 && i === 2) brain.target = enemies[0];
        if (tick === 18 && i === 2) brain.target = enemies[1];
        if (tick === 15 && i === 4) actor.hp = 60;
        if (tick === 22 && i === 5) actor.alive = false;
        if (tick === 25 && i === 5) actor.alive = true;
        if (tick % 7 === 0 && i === 1) actor.pos.x += 0.9;
        const ahead = {
          own: 0.40 + ((tick + i) % 8) * 0.07,
          enemy: 0.04 + ((tick * 3 + i) % 4) * 0.03,
          empty: 0.30,
          n: 20,
        };
        const decision = botEvaluateTurfPaint(brain, G, actor, move, true, (tick % 5) * 0.05, ahead, 0.85);
        trace.push({
          tick,
          i,
          decision,
          calls: getCalls(),
          epoch: brain._turfMultiCache.epoch,
          effOwn: brain._turfMultiCache.effOwn,
          effEnemy: brain._turfMultiCache.effEnemy,
          flankBias: brain._turfMultiCache.flankBias,
        });
      }
    }
    return trace;
  }

  const runA = runSimulation();
  const runB = runSimulation();
  assert.deepEqual(runA, runB, 'two identical runs must produce bit-identical results');
});
