import test from 'node:test';
import assert from 'node:assert/strict';
import { createScopes, wrapPresentation, wrapSimulation, watchGl } from '../debug-scopes.mjs';
import { estimateGpuMemory, textureBytes } from '../gpu-memory-estimate.mjs';
import { createFlightLog, FLIGHT_COLUMNS } from '../flight-log.mjs';
import { summarizeWorker } from '../debug-breakdown.mjs';

test('own times add up to the whole, across instances and nested calls', () => {
  let clock = 0; const tick = ms => { clock += ms; };
  class Bot { constructor(a) { this.a = a; } update() { tick(2); this._perceive(); return this.a; } _perceive() { tick(3); } }
  class Actor { constructor(i) { this.bot = new Bot(i); } update() { tick(1); } }
  const actors = [new Actor(1), new Actor(2)], update = Bot.prototype.update, scopes = createScopes(() => clock);
  wrapSimulation(scopes, { match: { actors } });
  assert.deepEqual(actors.map(a => a.bot.update()), [1, 2]); actors[0].update();
  const rows = scopes.take();
  assert.deepEqual(rows.bot, [4, 10, 2, 5]); assert.deepEqual(rows['bot.see'], [6, 6, 2, 3]); assert.deepEqual(rows.actor, [1, 1, 1, 1]);
  assert.equal(Object.values(rows).reduce((n, r) => n + r[0], 0), clock);
  assert.deepEqual(scopes.take(), {}); assert.ok(scopes.missing.includes('ray'), 'what could not be timed is named');
  scopes.restore(); assert.equal(Bot.prototype.update, update);
});

test('a throwing or recursive function keeps the scopes correct', () => {
  let clock = 0; const scopes = createScopes(() => clock), o = { f(n) { clock++; if (n) this.f(n - 1); else throw new Error('x'); } };
  scopes.wrap(o, 'f', 'f'); assert.throws(() => o.f(2), /x/);
  assert.equal(scopes.current, null); assert.deepEqual(scopes.take().f, [3, 3, 3, 3], 'the total counts the outermost call once');
  scopes.restore();
});

test('WebGL calls are timed on this context only, and a slow one is named', () => {
  let clock = 0;
  class GL { bufferSubData() { clock += 9; return 7; } clear() { clock += 1; } }
  const gl = new GL(), other = new GL(), watch = watchGl(gl, () => clock, () => 'paint');
  assert.equal(gl.bufferSubData(1, 4, new Uint16Array(3)), 7); gl.clear(); other.clear();
  assert.deepEqual(watch.calls.bufferSubData, [1, 9, 9]); assert.deepEqual(watch.calls.clear, [1, 1, 1]);
  assert.deepEqual(watch.slow, [[9, 'bufferSubData', 'paint', '1,4,6B']]);
  watch.restore(); assert.deepEqual(Object.keys(gl), []);
});

test('the slowest Worker messages are reported apart from the usual ones', () => {
  const row = (ms, steps, bot) => ({ ms, steps, scopes: { bot: [bot, bot, steps, bot], ray: [ms - bot, ms - bot, 10, 1] } });
  const s = summarizeWorker([...Array.from({ length: 39 }, () => row(6, 2, 2)), row(80, 1, 70)]);
  assert.deepEqual([s.messages, s.steps, s.msPerStep.p50, s.msPerStep.max], [40, 79, 3, 80]);
  assert.equal(s.slowest5pct.scopes.bot[0], 24, '(70+2)/3 steps'); assert.deepEqual(s.worst[0].top[0], ['bot', 70, 1]);
  assert.equal(summarizeWorker([]), null);
});

test('GPU memory is counted once per object', () => {
  const t = (width, height, extra) => ({ isTexture: true, format: 1023, type: 1009, image: { width, height }, source: {}, ...extra });
  assert.equal(textureBytes(t(8, 8)), 256); assert.equal(textureBytes(t(8, 8, { type: 1016 })), 512);
  assert.equal(textureBytes(t(8, 8, { isCompressedTexture: true, format: 37808, mipmaps: [1] })), 64);
  const map = t(1024, 1024), geometry = { attributes: { position: { array: new Float32Array(262144) } }, index: null };
  const mesh = { material: { map, uniforms: { a: { value: map } } }, geometry }, rt = { isRenderTarget: true, width: 512, height: 512, texture: t(512, 512), depthBuffer: true, samples: 0 };
  const m = estimateGpuMemory({ scene: { traverse: fn => { fn(mesh); fn(mesh); } }, paint: { rt } }, {});
  assert.deepEqual([m.textures, m.geometry, m.targets, m.totalMb], [{ n: 1, mb: 4 }, { n: 1, mb: 1 }, { n: 2, mb: 2 }, 7]);
  geometry.attributes.position = { array: null, count: 87381, releasedBytes: 1048576 };
  assert.equal(estimateGpuMemory({ scene: { traverse: fn => fn(mesh) } }, {}).geometry.mb, 1, 'a shape whose CPU copy is gone is still on the GPU');
});

test('the flight log keeps 90 seconds and reads only counters', () => {
  let at = 0; const driver = { metrics: { frames: 0 } }, game = { platform: { driver }, _iwWorkAcc: 0, _iwWorkN: 0 };
  const G = { game, renderer: { info: { render: { calls: 1, triangles: 2000 }, memory: {}, programs: [] } } }, log = createFlightLog({ world: () => G, env: {}, now: () => at });
  for (let i = 0; i < 120; i++) { at += 1000; driver.metrics.frames += 50; driver.metrics.longest = .1; game._iwWorkN += 50; game._iwWorkAcc += .4; log.sample(); }
  const rows = log.rows(), row = Object.fromEntries(FLIGHT_COLUMNS.map((c, i) => [c, rows.at(-1)[i]]));
  assert.equal(rows.length, 90); assert.deepEqual([row.s, row.frames, row.longestMs, row.jsMs, row.ktris], [120, 50, 100, 8, 2]);
  assert.equal(driver.metrics.longest, 0);
});

test('passes of one class are timed apart, and restored to the shared method', () => {
  let clock = 0;
  class Pass { constructor(ms) { this.ms = ms; } render() { clock += this.ms; } }
  const passes = [new Pass(2), new Pass(5)], scopes = createScopes(() => clock);
  wrapPresentation(scopes, {}, { R: { composer: { passes } } });
  for (const pass of passes) pass.render();
  const rows = scopes.take();
  assert.deepEqual([rows['draw.pass0'][0], rows['draw.pass1'][0]], [2, 5]);
  scopes.restore(); assert.deepEqual(passes.map(pass => Object.hasOwn(pass, 'render')), [false, false]);
});

test('a label is missing only when none of its owners could be timed', () => {
  let clock = 0; const scopes = createScopes(() => clock), open = { f() { clock++; } }, fixed = Object.freeze({ f() {} });
  scopes.wrap([open, fixed], 'f', 'some'); scopes.wrap([fixed], 'f', 'none'); open.f();
  assert.deepEqual(scopes.missing, ['none']); assert.deepEqual(scopes.take().some, [1, 1, 1, 1]);
  scopes.restore();
});

test('stage texture memory distinguishes delayed uploads and closed CPU bitmaps', () => {
  const size = { width:1024, height:1024 };
  const map = { isTexture:true, _iwNativeSize:size, image:{ width:0, height:0 }, format:1023, type:1009 };
  const alphaMap = { isTexture:true, _iwNativeSize:size, image:size, isCompressedTexture:true, format:37808, _iwUploadPending:true };
  const world = { scene: { traverse: fn => fn({ material:{ map, alphaMap } }) }, game:{ nativeWorld:{ textureProfile:{ quality:'balanced' } } } };
  const first = estimateGpuMemory(world, {});
  assert.equal(first.totalMb, 4);
  assert.deepEqual(first.nativeTextures, { quality:'balanced', compressedMb:0, otherMb:4, pendingMb:1 });
  alphaMap._iwUploadPending = false;
  const next = estimateGpuMemory(world, {});
  assert.equal(next.totalMb, 5);
  assert.equal(next.nativeTextures.compressedMb, 1);
  assert.equal(next.nativeTextures.pendingMb, 0);
});

test('legacy simulation, mobile HUD and listener methods cover the actual page owners', () => {
  let t=0;
  const actor={update(){t+=2;}}, game={
    input:{mobile:{setHud(){t+=3;}}}, s3Clock:{advance(){t++;actor.update();}},
  }, world={match:{actors:[actor]},audio:{setListener(){t+=4;}}};
  const scopes=createScopes(()=>t);
  wrapPresentation(scopes,world,game);
  game.s3Clock.advance(); game.input.mobile.setHud(); world.audio.setListener();
  const row=scopes.take();scopes.restore();
  assert.deepEqual(row.fixed,[1,3,1,3]);
  assert.deepEqual(row.actor,[2,2,1,2]);
  assert.deepEqual(row.buttons,[3,3,1,3]);
  assert.deepEqual(row.audio,[4,4,1,4]);
  world.match._simulationOwner={advance(){}};
  const remote=createScopes(()=>t);
  wrapPresentation(remote,world,game);
  game.s3Clock.advance(); assert.deepEqual(remote.take(),{});remote.restore();
});

test('DOM and pointer counters distinguish unavailable data, drain records and release observers', async () => {
  const {watchFrameActivity}=await import('../debug-scopes.mjs');
  const events = new Map(), root = {nodeType:1,addEventListener(k,f){events.set(k,f);},removeEventListener(k){events.delete(k);}};
  let drain=[], deliver, closed=false;
  class Observer {
    constructor(f){deliver=f;} observe(target){assert.equal(target,root);}
    takeRecords(){return drain.splice(0);} disconnect(){closed=true;}
  }
  const a=watchFrameActivity({MutationObserver:Observer},{input:{mobile:{root}}});
  events.get('pointermove')({timeStamp:55});
  deliver([{attributeName:'style'},{}]);drain.push({attributeName:'class'});
  assert.deepEqual(a.take(65),{pointerEvents:1,lastInputToStartMs:10,mutations:3,styleOrClass:2});
  assert.equal(a.take(66).mutations,0);
  a.restore();assert.equal(events.size,0);assert.equal(closed,true);
  const absent=watchFrameActivity({},{});
  assert.equal(absent.take(0).mutations,null);absent.restore();
});

test('browser layout evidence is optional, bounded and kept separate from JS wall times', async () => {
  const {watchLongFrames}=await import('../debug-scopes.mjs');
  assert.equal(watchLongFrames({}),null);
  let closed=false;
  class Observer {
    static supportedEntryTypes=['long-animation-frame'];
    observe({type}){ assert.equal(type,'long-animation-frame'); }
    takeRecords(){return Array.from({length:14},(_,i)=>({startTime:i*100,duration:51+i,
      scripts: i===13 ? [] : [{forcedStyleAndLayoutDuration:3},{forcedStyleAndLayoutDuration:2}]}));}
    disconnect(){closed=true;}
  }
  const obs=watchLongFrames({PerformanceObserver:Observer}),list=obs.take();
  obs.restore();assert.ok(closed);assert.equal(list.length,12);
  assert.deepEqual(list[0],{atMs:200,durationMs:53,forcedStyleAndLayoutMs:5});
  assert.equal(list.at(-1).forcedStyleAndLayoutMs,null);
});
