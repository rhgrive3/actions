import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BREAKDOWN_LABELS, planRound, summarizeBlocks, groupScene, breakdownBlockedReason, runBreakdown, breakdownRows, inkVariant, FROZEN_ARMS, DEEP_ARMS } from '../debug-breakdown.mjs';

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('every arm has a baseline on both sides, and odd rounds run in reverse', () => {
  const even = planRound(['a', 'b', 'c', 'd'], 0, 3), odd = planRound(['a', 'b', 'c', 'd'], 1, 3);
  assert.deepEqual(even, ['base', 'a', 'b', 'c', 'base', 'd', 'base']);
  assert.deepEqual(odd, ['base', 'd', 'c', 'b', 'base', 'a', 'base']);
  assert.equal(planRound(FROZEN_ARMS, 0).at(-1), 'base');
});

test('a steady warm-up of the device does not become the cost of an arm', () => {
  const block = (arm, ms) => ({ arm, gap: [ms, ms], gpu: [ms], cpu: [1] });
  const out = summarizeBlocks([block('base', 10), block('ink', 9), block('base', 14), block('chars', 15), block('base', 18)]);
  assert.equal(out.ink.dgpu.median, -3);
  assert.equal(out.chars.dgpu.median, -1);
  assert.equal(out.base.dgpu, undefined);
  assert.equal(summarizeBlocks([block('base', 10), { arm: 'ink', gap: [5], gpu: [], cpu: [] }]).ink.dgpu, null, 'no GPU sample is not 0 ms');
});

// A 60 Hz display whose draw time depends on what is visible and on resolution.
function fixture({ timer = true } = {}) {
  let clock = 1000, ratio = 1, frozen = false, disposed = 0, synced = 0;
  const raf = [], queries = [];
  const node = (name, extra = {}) => ({ name, visible: true, layers: { mask: 1 }, children: [], parent: null, ...extra });
  const add = (parent, child) => { child.parent = parent; parent.children.push(child); return child; };
  const scene = node('scene'), root = add(scene, node('actor')), env = add(scene, node('Environment')), fx = add(scene, node('FX'));
  const cost = new Map(), mesh = (parent, name, ms, extra) => { const m = add(parent, node(name, { isMesh: true, ...extra })); cost.set(m, ms); return m; };
  mesh(root, 'body', 4); mesh(env, 'SkyDome', 1); mesh(fx, 'FX_Droplets', 2); mesh(scene, 'floor', 5);
  const ink = mesh(scene, 'native-game-ink', 3); mesh(ink, 'native-ink-core', -1);
  add(root, node('lamp', { isLight: true }));
  scene.overrideMaterial = null;
  scene.traverseVisible = fn => { const walk = o => { if (!o.visible) return; fn(o); o.children.forEach(walk); }; walk(scene); };
  scene.traverse = scene.traverseVisible;
  const EXT = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
  let active = null;
  const gl = { CURRENT_QUERY: 3, QUERY_RESULT_AVAILABLE: 4, QUERY_RESULT: 5,
    getExtension: name => timer && name === 'EXT_disjoint_timer_query_webgl2' ? EXT : null,
    getQuery: () => active, createQuery: () => ({ ns: 0 }), beginQuery: (_, q) => { active = q; queries.push(q); }, endQuery: () => { active = null; },
    getParameter: () => false, getQueryParameter: (q, what) => what === 4 ? true : q.ns, deleteQuery() {} };
  const canvas = { width: 100, height: 50 };
  const body = { children: [] };
  const element = tagName => ({ tagName, contains: x => x === canvas && tagName === 'APP', style: { values: {}, getPropertyValue(k) { return this.values[k] || ''; },
    getPropertyPriority: () => '', setProperty(k, v) { this.values[k] = v; }, removeProperty(k) { delete this.values[k]; } } });
  const app = element('APP'), hud = element('DIV'); body.children.push(app, hud);
  const R = { _w: 100, _h: 50, fxaa: { enabled: true }, composer: { setPixelRatioAndSize() {} }, _fxaaTexel() {},
    renderer: { domElement: canvas, getContext: () => gl, getPixelRatio: () => ratio, setPixelRatio: v => { ratio = v; }, info: { reset() {}, render: { calls: 6, triangles: 60 } }, shadowMap: { enabled: false } } };
  class Renderer { render() {
    let ms = 2 + (R.fxaa.enabled ? 1 : 0);
    for (const [m, value] of cost) if (m.layers.mask) ms += value * (scene.overrideMaterial ? .5 : 1);
    ms *= ratio * ratio; clock += 1; pendingGpu += ms; if (active) active.ns += ms * 1e6;
  } }
  let pendingGpu = 0;
  R.render = Renderer.prototype.render; Object.setPrototypeOf(R, Renderer.prototype); delete R.render;
  const match = { state: 'playing', attract: false, paused: false, time: 90, actors: [{ character: { root } }], local: { weaponId: 'shooter' } };
  const world = { match, scene, env: { root: env }, fx: { root: fx }, level: { layout: { id: 'inkblot' } } };
  const game = { R, settings: { quality: 'high' }, s3Clock: { ticks: 0 }, matchWorkerStats: { state: 'running', sentTicks: 5, ticks: 2 }, _iwWorkAcc: 0, _iwWorkN: 0,
    _dynRes() { if (game._iwBreakdown) throw new Error('dynamic resolution must be held'); },
    debug: { freeze: () => { frozen = game.frozen = true; }, unfreeze: () => { frozen = game.frozen = false; } },
    platform: { syncProfiler() { synced++; if (this.profilerSuspended) disposed++; } } };
  const envObject = { document: { hidden: false, body, baseURI: 'https://x/_versions/' + 'a'.repeat(64) + '/' }, devicePixelRatio: 2, navigator: { hardwareConcurrency: 6 },
    requestAnimationFrame: fn => { if (raf.push(fn) > 1) return; setImmediate(() => { // one display frame runs every waiting callback
      clock = (Math.floor((clock + pendingGpu) / 16) + 1) * 16; pendingGpu = 0;
      if (!frozen) { game.s3Clock.ticks++; game._iwWorkAcc += .005; game._iwWorkN++; game._dynRes(); R.render(); }
      raf.splice(0).forEach(cb => cb(clock)); }); } };
  const state = () => ({ masks: [...cost.keys()].map(m => m.layers.mask), ratio, frozen, fxaa: R.fxaa.enabled, own: Object.hasOwn(R, 'render'), over: scene.overrideMaterial,
    hud: hud.style.values.display, suspended: game.platform.profilerSuspended, breakdown: game._iwBreakdown });
  return { tick: ms => { clock += ms; }, game, world, env: envObject, now: () => clock, state, match, counts: () => ({ disposed, synced }), scene, cost };
}
const clean = { masks: [1, 1, 1, 1, 1, 1], ratio: 1, frozen: false, fxaa: true, own: false, over: null, hud: undefined, suspended: false, breakdown: undefined };
const options = { liveRounds: 1, frozenRounds: 2, liveMs: 200, liveSkipMs: 40, frames: 6, skipFrames: 2 };

test('each arm recovers the known cost of what it removes, and everything is restored', async () => {
  const f = fixture();
  const report = await runBreakdown({ ...f, ...options, flatMaterial: () => ({ dispose() {} }) });
  const d = report.frozen;
  assert.equal(report.complete, true);
  assert.deepEqual(['ink', 'inkCore', 'chars', 'level', 'bg', 'fx', 'fxaa'].map(k => d[k].dgpu.median), [-2, 1, -4, -5, -1, -2, -1]);
  assert.equal(d.base.gpu.p50, 17);
  assert.equal(d.twice.dgpu.median, 17);
  assert.equal(d.sceneOff.gpu.p50, 3);
  assert.equal(d.noDraw.gpu, null, 'nothing drawn is unmeasured, not 0');
  assert.equal(d.noDraw.gap.mean, 16);
  assert.ok(d.res125.dgpu.median > 0 && d.res60.dgpu.median < 0);
  assert.ok(d.base.frames >= 6);
  assert.ok(report.live.live.gap.n > 0 && report.live.live.jsMs === 5 && report.live.liveNoDraw.gpu === null);
  assert.equal(breakdownRows(report).find(r => r.arm === 'chars').gpu, 4);
  assert.equal(breakdownRows(report).find(r => r.arm === 'inkCore').gpu, 1, 'switching the saving off costs time');
  assert.deepEqual(report.live.live.workerLagTicks, { mean: 3, p95: 3, n: report.live.live.workerLagTicks.n });
  assert.deepEqual(f.state(), clean);
  assert.deepEqual(f.counts(), { disposed: 1, synced: 2 }, 'the ordinary profiler is removed once and returned once');
  assert.doesNotMatch(JSON.stringify(report), /userAgent|https?:/);
});

test('without a GPU timer the frame intervals still come back', async () => {
  const report = await runBreakdown({ ...fixture({ timer: false }), ...options });
  assert.equal(report.gpuTimer.supported, false);
  assert.equal(report.frozen.base.gpu, null);
  assert.ok(report.frozen.base.gap.mean > 0);
  assert.ok(report.skipped.flat);
});

// The same display with tasks, fences and an ink material that three.js rebuilds.
function deepFixture() {
  const f = fixture(), ink = [...f.cost.keys()].find(m => m.name === 'native-game-ink'), gl = f.game.R.renderer.getContext();
  const source = 'void main() {\n#include <envmap_physical_pars_fragment>\n  vec2 slope = gInkD;\nclearcoatNormal = normal;\n}', compiled = [];
  ink.receiveShadow = true;
  ink.material = { compiles: 0, onBeforeCompile(shader) { shader.fragmentShader += '//base'; }, customProgramCacheKey: () => 'ink', set needsUpdate(_) { this.compiles++; } };
  const { onBeforeCompile, customProgramCacheKey } = ink.material, programs = new Map();
  f.game.R.renderer.shadowMap = { enabled: true, render() {} };
  const shadow = f.game.R.renderer.shadowMap.render, render = Object.getPrototypeOf(f.game.R).render;
  Object.getPrototypeOf(f.game.R).render = function () {
    const key = ink.material.customProgramCacheKey();
    if (!programs.has(key)) { const shader = { fragmentShader: source }; ink.material.onBeforeCompile(shader); programs.set(key, shader.fragmentShader); compiled.push(key); }
    render.call(this);
  };
  Object.assign(gl, { SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, SIGNALED: 3, open: 0, flush() {}, fenceSync() { this.open++; return { polls: 0 }; }, deleteSync() { this.open--; }, getSyncParameter: s => ++s.polls > 2 ? 3 : 0 });
  let task = 0;
  // Alternate which queue can win a frame/task race, without treating a late
  // event from the previous frame as a task completed in the current one.
  f.env.MessageChannel = class {
    constructor() {
      this.port1 = { close() {} };
      this.port2 = { postMessage: data => (++task & 1 ? queueMicrotask : setImmediate)(() => {
        f.tick(.25); this.port1.onmessage?.({ data });
      }), close() {} };
    }
  };
  f.restored = () => ink.material.onBeforeCompile === onBeforeCompile && ink.material.customProgramCacheKey === customProgramCacheKey && ink.receiveShadow && f.game.R.renderer.shadowMap.render === shadow && gl.open === 0;
  return Object.assign(f, { ink, programs, compiled });
}

test('the second set measures shader steps and pacing, compiles each variant once and restores the ink', async () => {
  const f = deepFixture(), report = await runBreakdown({ ...f, ...options, set: 'deep' }), d = report.frozen;
  assert.equal(report.complete, true); assert.equal(report.set, 'deep'); assert.deepEqual(report.live, {});
  assert.deepEqual(report.skipped, {}); assert.deepEqual(Object.keys(d).sort(), ['base', ...DEEP_ARMS].sort());
  assert.deepEqual(f.compiled, ['ink', ...['inkPlain', 'inkColor', 'inkRelief', 'inkNoReflect'].map(n => 'ink-breakdown-' + n)]);
  assert.ok(d.beat.wait.tasks > 0 && d.beat.wait.stuck >= 0 && d.beat.wait.ms > 0);
  assert.ok(d.free.framesPerDraw >= 0 && d.free.gap.n > 0 && d.after.gap.n > 0);
  assert.equal(breakdownRows(report).find(r => r.arm === 'after').changed, true);
  assert.ok(f.restored()); assert.deepEqual(f.state(), clean);
});

test('a GPU that never reports a finished frame leaves the free arm out', async () => {
  const f = deepFixture(); f.game.R.renderer.getContext().getSyncParameter = () => 0;
  const report = await runBreakdown({ ...f, ...options, set: 'deep' });
  assert.equal(report.complete, true); assert.equal(report.frozen.free, undefined); assert.match(report.skipped.free, /完了を確認できません/);
  assert.ok(report.frozen.after.gap.n > 0); assert.ok(f.restored()); assert.deepEqual(f.state(), clean);
});

test('cancelling the second set also restores the ink, the shadow map and the fences', async () => {
  for (let stopAt = 12; stopAt < 34; stopAt++) {
    const f = deepFixture(), controller = new AbortController(); let armed = 0;
    await assert.rejects(runBreakdown({ ...f, ...options, set: 'deep', signal: controller.signal, onProgress: () => { if (++armed === stopAt - 11) controller.abort(); } }), /中止/);
    assert.ok(f.restored(), 'stopped at arm ' + (stopAt - 11)); assert.deepEqual(f.state(), clean);
  }
});

test('an ink shader without the expected text is reported, not measured', async () => {
  const source = 'void main() {\n  vec2 slope = gInkD;\n}';
  assert.match(inkVariant(source, 'inkColor'), /gl_FragColor = vec4\(gInkCol \* 0\.5, gInk\); return;\n  vec2 slope/);
  assert.match(inkVariant('void iwPrepareNativePaint(){}\n' + source, 'inkPlain'), /iwPrepareNativePaint\(\); vec4 iwBd = iwPaintSample/);
  assert.throws(() => inkVariant(source, 'inkRelief'), /not found/);
});

test('cancelling, hiding the page or leaving the match restores the game', async () => {
  for (const stop of [f => f.controller.abort(), f => { f.env.document.hidden = true; }, f => { f.world.match = null; }]) {
    const f = fixture(); f.controller = new AbortController();
    let armed = 0;
    await assert.rejects(runBreakdown({ ...f, ...options, signal: f.controller.signal, onProgress: () => { if (++armed === 9) stop(f); } }), /中止/);
    assert.ok(armed >= 9);
    assert.deepEqual(f.state(), clean);
  }
});

test('a page hidden and shown again between two frames cancels the run', async () => {
  const f = fixture(), listeners = new Set();
  f.env.document.addEventListener = (type, fn) => { assert.equal(type, 'visibilitychange'); listeners.add(fn); };
  f.env.document.removeEventListener = (type, fn) => listeners.delete(fn);
  let armed = 0;
  await assert.rejects(runBreakdown({ ...f, ...options, onProgress: () => {
    if (++armed !== 9) return;
    f.env.document.hidden = true; listeners.forEach(fn => fn()); f.env.document.hidden = false;
  } }), /隠れた/);
  assert.equal(listeners.size, 0);
  assert.deepEqual(f.state(), clean);
});

test('a fixed diagnostic resolution released with the profiler is not brought back', async () => {
  const f = fixture(), sync = f.game.platform.syncProfiler;
  f.game.R.renderer.setPixelRatio(.6);
  f.game.platform.syncProfiler = function () { if (this.profilerSuspended) f.game.R.renderer.setPixelRatio(1); sync.call(this); };
  const report = await runBreakdown({ ...f, ...options });
  assert.equal(report.device.pixelRatio, 1);
  assert.equal(report.frozen.base.gpu.p50, report.live.live.gpu.p50, 'both parts use one resolution');
  assert.deepEqual(f.state(), clean);
});

test('shots placed directly in the scene are effects, not stage', () => {
  const f = fixture(), scene = f.world.scene, put = name => { const o = { name, isObject3D: true, isMesh: true, visible: true, layers: { mask: 1 }, children: [], parent: scene }; scene.children.push(o); return o; };
  const blobs = put(''), trail = put(''), bomb = put(''), beam = put(''), cloud = put(''), sight = put('');
  f.world.projectiles = { scene, blobs, projectileVisuals: { mesh: trail }, list: [{ pos: {} }],
    bombs: [{ mesh: bomb }], beams: [{ mesh: beam }], clouds: [{ group: cloud }], sights: new Map([[f.match.actors[0], sight]]) };
  const g = groupScene(f.world);
  assert.deepEqual([blobs, trail, bomb, beam, cloud, sight].filter(o => !g.fx.includes(o) || g.level.includes(o)), []);
  assert.equal(g.level.length, 1);
});

test('it never starts online, in a menu, paused or twice', () => {
  const f = fixture(), blocked = (world = {}, match = {}, game = {}) => breakdownBlockedReason({ ...f.game, ...game }, { ...f.world, ...world, match: { ...f.match, ...match } }, f.env);
  assert.equal(blocked(), null);
  assert.ok(blocked({ netm: {} })); assert.ok(blocked({ net: { state: 'live' } })); assert.ok(blocked({}, { net: {} }));
  assert.ok(blocked({}, { attract: true })); assert.ok(blocked({}, { state: 'intro' })); assert.ok(blocked({}, { paused: true }));
  assert.ok(blocked({}, {}, { frozen: true })); assert.ok(blocked({}, {}, { _iwBreakdown: true }));
});

test('grouping leaves lights alone and counts every drawable once', () => {
  const f = fixture(), g = groupScene(f.world);
  assert.equal(g.all.length, 6);
  assert.equal(g.ink.length + g.chars.length + g.level.length + g.bg.length + g.fx.length, g.all.length);
  assert.ok(!g.all.some(o => o.isLight));
});

test('the tool is loaded only from its button', () => {
  const source = read('../debug-ab-runtime.mjs');
  assert.match(source, /addEventListener\('click',async e=>\{[^]*?await import\('\.\/debug-breakdown\.mjs'\)/);
  assert.doesNotMatch(source, /^import .*debug-breakdown/m);
  assert.match(read('../platform-game.mjs'), /!r\.profilerSuspended &&/);
});

test('the third set alternates the two frame orders while playing, never freezes and restores the choice', async () => {
  const f = fixture(), seen = new Set(); let froze = 0;
  f.game.debug.freeze = () => { froze++; };
  f.game.platform.driver = { metrics: { posted: 0 }, afterPaint: () => true };
  const render = Object.getPrototypeOf(f.game.R).render;
  Object.getPrototypeOf(f.game.R).render = function () { seen.add(f.game.afterPaint); if (f.game.afterPaint) f.game.platform.driver.metrics.posted++; render.call(this); };
  const report = await runBreakdown({ ...f, ...options, set: 'pace' });
  assert.equal(froze, 0); assert.equal(report.complete, true); assert.deepEqual(report.frozen, {});
  assert.deepEqual([...seen], [false, true]);
  assert.equal(report.live.liveAfter.blocks, 6); assert.equal(report.live.liveAfter.dgap.each.length, 6);
  assert.equal(report.live.live.postedFrames, 0); assert.ok(report.live.liveAfter.postedFrames > 0);
  assert.equal(report.device.afterPaint, true, 'the setting outside the run');
  assert.equal(f.game.afterPaint, undefined); assert.deepEqual(f.state(), clean);
});


test('abort, hidden and context loss restore live and frozen diagnostics without another RAF', async () => {
  for (const frozen of [false,true]) for (const source of ['abort','hidden','context']) {
    const f=fixture(), ac=new AbortController(), raf=new Map(), cancel=[], listeners=new Map();
    let id=0;
    f.env.requestAnimationFrame=callback=>{raf.set(++id,callback);return id;};
    f.env.cancelAnimationFrame=handle=>{cancel.push(handle);raf.delete(handle);};
    const listen=target=>Object.assign(target,{
      addEventListener(type,fn){listeners.set(type,fn);},
      removeEventListener(type,fn){assert.equal(listeners.get(type),fn);listeners.delete(type);}
    });
    listen(f.env.document);listen(f.game.R.renderer.domElement);
    const run=runBreakdown({...f, ...options,liveRounds:frozen?0:1,signal:ac.signal}).then(
      ()=>'complete',
      error=>error.message
    );
    assert.equal(f.state().suspended,true);
    assert.equal(f.state().frozen,frozen);
    const stale=[...raf.values()];
    assert.equal(stale.length,1);
    if (source==='abort') ac.abort();
    if (source==='hidden') {f.env.document.hidden=true;listeners.get('visibilitychange')();}
    if (source==='context') listeners.get('webglcontextlost')?.();
    const receipt=await Promise.race([run,new Promise(resolve=>setImmediate(()=>resolve('pending')))]);
    try {
      assert.match(receipt,{abort:/^中止しました$/,hidden:/画面が隠れた/,context:/描画が中断/}[source]);
      assert.deepEqual(f.state(),clean);
      assert.deepEqual(cancel,[1]);
      assert.equal(listeners.size,0);
      // Cancellation still protects a callback that was already queued for delivery.
      stale.forEach(callback=>callback(f.now()));
      await Promise.resolve();
      assert.deepEqual(f.state(),clean);
    } finally {
      if (receipt==='pending') {
        ac.abort();
        stale.forEach(callback=>callback(f.now()));
        await run;
      }
    }
  }
});


test('interrupting pacing task waits does not leave stale tasks, fences or frames', async()=>{
  for(const target of ['beat','after','free']){
    const f=deepFixture(), ac=new AbortController();
    const PortClass=f.env.MessageChannel;
    const held=[];
    let hold=false, arriving;
    const firstTaskHeld=new Promise(resolve=>{arriving=resolve;});
    f.env.MessageChannel=class extends PortClass{
      constructor(){
        super();
        const post=this.port2.postMessage;
        this.port2.postMessage=data=>{
          if(!hold){post(data);return;}
          // Native message already queued when the UI is cancelled.
          held.push(()=>this.port1.onmessage?.({data}));arriving();
        };
      }
    };
    const run=runBreakdown({...f, ...options,skipFrames:0,set:'deep',signal:ac.signal,
      onProgress(_,label){hold=label===BREAKDOWN_LABELS[target];}});
    const settled=run.then(()=>null,error=>error.message);
    await Promise.race([firstTaskHeld,settled]);
    assert.equal(held.length,1,target);
    ac.abort();
    const receipt=await Promise.race([settled,new Promise(resolve=>setImmediate(()=>resolve('pending')))]);
    hold=false;
    held.forEach(fn=>fn());
    if(receipt==='pending') await settled; // clean up the unpatched control
    assert.equal(receipt,'中止しました');
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(f.state(),clean);
    assert.ok(f.restored(),target);
  }
});
