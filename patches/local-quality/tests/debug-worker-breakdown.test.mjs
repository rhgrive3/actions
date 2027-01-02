import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerSteps } from '../debug-worker-steps.mjs';
import { runBreakdown } from '../debug-breakdown.mjs';
import { workerSummary } from '../debug-worker-breakdown.mjs';

function fixture() {
  let time = 0, atlas = 0;
  class Clock {
    ticks = 0;
    advance(elapsed, tick, budget, canAdvance) {
      let count = 0;
      while (count < budget && canAdvance()) {
        this.finalTick = count + 1 === budget;
        tick(1 / 60);
        this.ticks++;
        count++;
      }
      return count;
    }
  }
  const physics = { raycast() { time += 2; } };
  const bot = { update() { time++; this._perceive(); }, _perceive() { physics.raycast(); time++; } };
  const actor = { weaponId:'slosher', update() { time++; }, secret:'omit' };
  const match = { state:'playing', actors:[actor, { bot }], local:actor };
  const stats = { state:'running', ticks:0, sentTicks:0, droppedSeconds:0 };
  const game = { s3Clock:new Clock(), matchWorkerStats:stats, platform:{}, R:{ renderer:{
    getContext() { assert.fail('no renderer probes'); }
  } } };
  const world = { game, physics, match, projectiles:{list:[{}], bombs:[]}, paint:{growing:[{}]} };
  const env = { document: new EventTarget(), clearTimeout() {} };
  function tick(dt) {
    assert.equal(dt, 1/60);
    bot.update(); actor.update(); atlas += 144;
    if (game.s3Clock.finalTick) time += 22;
  }
  const capture = deep => createWorkerSteps(world, deep, () => time, () => atlas);
  return { game, world, stats, env, now:()=>time, advance(ms) { time += ms; }, capture, tick };
}

test('individual fixed ticks, shared physics, parent scopes, active slot and restore', () => {
  const f = fixture(), clock = f.game.s3Clock, ray = f.world.physics.raycast;
  const m = f.capture(true), b = m.begin();
  assert.equal(f.world.physics.raycast[Symbol.for('inkwave.profilerWrappedOriginal')], ray);
  assert.equal(clock.advance(.05, f.tick, 3, () => true), 3);
  assert.deepEqual(b.ticks.map(t => [t.tick,t.ms,t.atlasBytes]), [[1,5,144],[2,5,144],[3,27,144]]);
  assert.deepEqual(b.ticks[0].scopes['bot.see'],[1,3,1,3]);
  assert.deepEqual(b.ticks[0].slots,[0,1,0,0,4,0,0,0]);
  assert.deepEqual(b.callers['bot.see > ray'],[6,3]);
  m.packing(f.now()); f.advance(3); m.mark('cells'); f.advance(1); m.mark('atlas');
  assert.deepEqual(b.pack,{cells:3,atlas:1});
  m.posted(7,2);
  assert.deepEqual(m.begin().previous,{id:7,ms:2});
  m.restore();
  assert.equal(Object.hasOwn(clock,'advance'),false);
  assert.equal(f.world.physics.raycast,ray);
  const plain = f.capture(false), light = plain.begin();
  clock.advance(.02, f.tick, 1, () => true);
  assert.equal(light.ticks[0].scopes,undefined);
  assert.equal(light.ticks[0].ms,27);
  plain.restore();
});

test('worker-only capture separates modes, preserves spikes and counts only transferred buffers', async () => {
  const f = fixture(), {game,env,stats} = f;
  const old = game._iwDebugPhases = {};
  let id = 0;
  env.setTimeout = fn => {
    f.advance(3000);
    if (++id < 15) {
      const p = game._iwDebugPhases, msg = { frames:[{id}] };
      stats.sentTicks += 3;
      p.stampSend(msg,f.now()-4);
      f.advance(1); p.sent(id);
      const m = f.capture(msg.profilerDetail.worker === 'deep'), worker = m.begin();
      game.s3Clock.advance(.05, f.tick, 3, () => true);
      m.packing(f.now()); f.advance(3); m.mark('cells');
      m.restore();
      assert.equal(p.receive({id,count:3,events:[['pose',{secret:'omit'}]], cells:new Uint32Array(10),
        atlas:new Float64Array(54),rows:{num:new Float64Array(2)},
        profilerTimes:{worker,tag:id,sim:37,pack:3,service:40}}, f.now(), f.now()+1), false);
      stats.ticks += 3;
    }
    queueMicrotask(fn);
  };
  const r = await runBreakdown({...f,set:'worker'});
  assert.equal(r.complete,true);
  assert.equal(r.plain.tickMs.n,21);
  assert.equal(r.deep.tickMs.p95,27);
  assert.equal(r.deep.overBudget,7);
  assert.equal(r.deep.batch.transferBytes.mean,488);
  assert.equal(r.deep.batch.queueMs.mean,4);
  assert.equal(r.deep.batch.sendMs.mean,1);
  assert.equal(r.deep.batch.outsideServiceMs.mean,1);
  assert.equal(r.deep.batch.postMs,null);
  assert.equal(r.deep.slotMs[1][1],4);
  assert.equal(r.deep.worstTicks[0].ms,27);
  assert.equal(r.deep.scopes.find(row=>row[0]==='ray')[1],2);
  assert.deepEqual(r.deep.callers,[['bot.see > ray',2,21]]);
  assert.equal(r.deep.unscopedMs.max,22);
  assert.equal(r.windows.length,15);
  assert.equal(JSON.stringify(r).includes('omit'),false);
  assert.match(workerSummary(r),/16.67 ms/);
  assert.equal(game._iwDebugPhases,old);
  assert.equal(game._iwBreakdown,undefined);
});

test('worker capture rejects offline fallback, online and aborts without waiting for another frame', async () => {
  const f = fixture();
  f.stats.state = 'fallback';
  await assert.rejects(runBreakdown({...f,set:'worker'}), /Worker/);
  f.stats.state = 'running';
  f.world.netm = {};
  await assert.rejects(runBreakdown({...f,set:'worker'}), /オンライン/);
  delete f.world.netm;
  f.env.setTimeout = () => 4;
  f.env.clearTimeout = id => assert.equal(id,4);
  const abort = new AbortController();
  const attempt = runBreakdown({...f,set:'worker',signal:abort.signal});
  assert.equal(f.game.platform.profilerSuspended,true);
  abort.abort();
  await assert.rejects(attempt,/中止/);
  assert.equal(f.game._iwDebugPhases,undefined);
  assert.equal(f.game.platform.profilerSuspended,undefined);
  assert.equal(f.game._iwBreakdown,undefined);
});

test('a hidden page keeps a partial sample and never reinstalls a detached tracer', async () => {
  const f = fixture(), { env, game } = f;
  game._iwDebugPhases = { old:true };
  game.platform.syncProfiler = () => {
    if (game.platform.profilerSuspended) delete game._iwDebugPhases;
    else assert.equal(game._iwDebugPhases,undefined);
  };
  env.setTimeout = () => {
    const p = game._iwDebugPhases;
    p.stampSend({frames:[{id:8}]},0);
    const m = f.capture(false), worker = m.begin();
    game.s3Clock.advance(.02, f.tick, 1, () => true);
    m.restore();
    p.receive({id:8,count:1,events:[],cells:new Uint32Array(),
      profilerTimes:{worker,tag:8,sim:27,pack:0,service:27}},f.now(),f.now());
    p.stampSend({frames:[{id:9}]},f.now());
    env.document.hidden = true;
    env.document.dispatchEvent(new Event('visibilitychange'));
  };
  const r = await runBreakdown({...f,set:'worker'});
  assert.equal(r.complete,false);
  assert.equal(r.plain.tickMs.n,1);
  assert.equal(r.deep.tickMs,null);
  assert.equal(r.pending,1);
  assert.match(r.stopped,/画面/);
  assert.equal(game._iwDebugPhases,undefined);
});
