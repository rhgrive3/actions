import test from 'node:test';
import assert from 'node:assert/strict';
import { botClimbSlopePitch, botStabilizeTurfAim, resolvePathStrafeScale } from '../runtime/bot-turf-paint.mjs';
import { FixedClock } from '../runtime/clock.mjs';
import { sourceLoadedActorFixture } from './source-loaded-actor-fixture.mjs';

class SlopeLevel {
  native = true;
  triangleWorld = { hasCanonicalRay: () => true };
  calls = 0;
  groundHeight(x, z) { this.calls++; return z * .25; }
}

// Original two-pass height comparison, including the first invalid sample.
function reference(heights) {
  const ys = [0];
  for (const h of heights) {
    if (!Number.isFinite(h)) break;
    ys.push(h);
  }
  let best = 0, start = -1;
  for (let i = 1; i < ys.length; i++) {
    const dy = ys[i] - ys[i - 1];
    if (dy > .06 && dy < .78) {
      if (start < 0) start = i - 1;
      if (i - start >= 2) best = Math.max(best, Math.atan2(ys[i] - ys[start], (i - start) * .8));
    } else start = -1;
  }
  return best > .10 ? Math.max(.08, Math.min(.65, best * .92)) : -.2;
}

test('上り坂の連続判定は段差の境界、途中の穴、再上昇を含めて旧式と一致する', () => {
  const steps = [-.1, 0, .06, .061, .2, .779, .78, Infinity, NaN];
  class NativeSteps extends SlopeLevel {
    groundHeight() { return this.heights[this.calls++]; }
  }
  const native = new NativeSteps(), clock = new FixedClock();
  const G = { level: native, game: { s3Clock: clock } }, brain = {}, actor = { pos:{x:0,y:0,z:0} };
  for (let n = 0; n < steps.length ** 4; n++) {
    let y = 0, calls = 0;
    const heights = Array.from({length: 4}, (_, i) => y += steps[Math.floor(n / steps.length ** i) % steps.length]);
    const level = { groundHeight(x, z, max) {
      assert.equal(max, (calls ? heights[calls - 1] : 0) + .9);
      return heights[calls++];
    }};
    const pitch = reference(heights);
    assert.equal(botClimbSlopePitch({}, {level}, actor, 0, -.2), pitch);
    const firstMiss = heights.findIndex(y => !Number.isFinite(y));
    assert.equal(calls, firstMiss < 0 ? 4 : firstMiss + 1);
    native.heights = heights;
    native.calls = 0;
    clock.advance(1/60, () => assert.equal(botClimbSlopePitch(brain, G, actor, 0, -.2), pitch));
    const thirdRise = heights[2] - heights[1];
    assert.equal(native.calls, calls === 4 && !(thirdRise > .06 && thirdRise < .78) ? 3 : calls);
  }
});

test('到着直前と段差では水辺の照会を省き、横移動できる場合は毎段確認する', () => {
  const level = new SlopeLevel();
  level.faces = Array(7);
  const G = { level, nav: { nodes: [{ y: 0 }, { y: .36 }, {}, {}, {}] } };
  const a = { pos: { x: 0, y: 0, z: 0 } };
  let remaining = 2, water = false, pathCalls = 0, waterCalls = 0;
  const brain = {
    path: [0, 1], pi: 0,
    _pathRemaining() { pathCalls++; return remaining; },
    _nearWater(actor, radius) {
      assert.equal(actor, a); assert.equal(radius, 2);
      waterCalls++; return water;
    },
  };
  const scale = () => resolvePathStrafeScale(brain, G, a, {}, 'shooter', { cache: { multiActive: true } });
  assert.equal(scale(), 0);
  remaining = 6; brain.pi = 1;
  assert.equal(scale(), 0);
  assert.equal(waterCalls, 0);
  brain.pi = 0;
  assert.ok(scale() > 0);
  water = true;
  assert.equal(scale(), 0);
  assert.equal(waterCalls, 2);
  assert.equal(pathCalls, 4);
});

test('同一段の同一条件だけを共有し、座標・向き・地形の変更と独自判定では再計算する', () => {
  const level = new SlopeLevel(), clock = new FixedClock(), brain = {};
  const G = { level, game: { s3Clock: clock } }, actor = { pos: {x:0,y:0,z:0} };
  function probe(yaw = 0) { return botClimbSlopePitch(brain, G, actor, yaw, -.2); }
  clock.advance(1/30, () => {
    const first = level.calls;
    botStabilizeTurfAim(brain, G, actor, 'shooter', 0, 0, -.2);
    assert.equal(probe(), Math.atan2(.2, .8) * .92);
    assert.equal(level.calls - first, 4);
    probe(1e-14);
    actor.pos.x += 1e-14; probe(1e-14);
    level.collisionRevision = clock.ticks; probe(1e-14);
    level.triangleWorld = { hasCanonicalRay: () => true }; probe(1e-14);
    assert.equal(level.calls - first, 20);
    actor.pos.x = 0; probe();
  });
  const first = level.calls;
  probe(); probe();
  level.groundHeight = level.groundHeight.bind(level);
  clock.advance(1/60, () => { probe(); probe(); });
  assert.equal(level.calls - first, 16);
});

test('描画間隔ごとに坂の再照会あり・なしで移動と弾の発生を全段比較する', async () => {
  const f = await sourceLoadedActorFixture({sourceOnly:true, random:()=>.41});
  async function replay(hz, reuse) {
    f.reset();
    const a = await f.make(), clock = new FixedClock(), brain = {mode:'paint', sweep:0};
    const level = new SlopeLevel();
    if (!reuse) level.groundHeight = level.groundHeight.bind(level);
    const G = { level, game: { s3Clock: clock } };
    f.G.game = G.game; f.G.match.local = a; f.G.time = 0;
    const frames = [], shots = [], seen = new Set();
    for (let frame = 0; frame < hz; frame++) clock.advance(1/hz, dt => {
      const t = clock.ticks, yaw = t < 30 ? 0 : Math.PI / 2;
      brain.t = t * dt;
      const aim = botStabilizeTurfAim(brain, G, a, 'shooter', yaw, yaw, -.2);
      a.intent.move.set(Math.sin(yaw), 0, Math.cos(yaw));
      a.intent.fire = t >= 8;
      a.aimYaw = aim.yaw;
      a.aimPitch = botClimbSlopePitch(brain, G, a, yaw, aim.pitch, a.intent.move);
      a.aimPoint.set(a.pos.x + Math.sin(a.aimYaw)*30, a.pos.y + 1.1 + Math.tan(a.aimPitch)*30, a.pos.z + Math.cos(a.aimYaw)*30);
      f.tick(a, dt);
      frames.push([t, a.aimPitch, a.pos.toArray(), a.vel.toArray(), a.ink, a.hp]);
      for (const p of f.G.projectiles.list) if (p.owner === a && !seen.has(p)) {
        seen.add(p); shots.push([t,p.start.toArray(),p.vel.toArray(),p.damage]);
      }
    });
    assert.equal(frames.length,60);
    assert.ok(shots.length && a.pos.length() > 0);
    return {frames,shots,calls:level.calls};
  }
  for (const hz of [60,30,20]) {
    const before = await replay(hz,false), after = await replay(hz,true);
    assert.deepEqual(after.frames,before.frames);
    assert.deepEqual(after.shots,before.shots);
    assert.ok(after.calls < before.calls);
  }
});
