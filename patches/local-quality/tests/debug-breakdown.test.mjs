import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planRound, summarizeBlocks, groupScene, breakdownBlockedReason, runBreakdown, breakdownRows, inkVariant, FROZEN_ARMS, DEEP_ARMS } from '../debug-breakdown.mjs';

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
  f.env.MessageChannel = class { constructor() { this.port1 = { close() {} }; this.port2 = { postMessage: () => setImmediate(() => { f.tick(.25); this.port1.onmessage?.(); }), close() {} }; } };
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

test('live frame-order comparison retains completed arms without presenting a mixed-size delta', async () => {
  const f=fixture(), {R}=f.game, canvas=R.renderer.domElement;
  f.game.frameAhead=true;
  const ordinaryDraw=R.render, schedule=f.env.requestAnimationFrame;
  let afterSeen=0, prior=false, changed=false;
  f.env.requestAnimationFrame=cb=>schedule(stamp=>{
    const after=f.game.frameAhead===true;
    if (after && !prior) afterSeen++;
    prior=after;
    if (afterSeen===2 && !changed) {
      changed=true;
      R._w=180;canvas.width=360;R.renderer.setPixelRatio(2);
    }
    cb(stamp);
  });
  const report=await runBreakdown({...f,set:'pace',liveSkipMs:40});
  assert.equal(report.complete,false);
  assert.equal(report.comparison.status,'conditions-differ');
  assert.equal(report.comparison.reason,'表示領域 / 描画解像度');
  assert.deepEqual(report.comparison.before.drawingBuffer,[100,50]);
  assert.deepEqual(report.comparison.after.drawingBuffer,[360,50]);
  assert.deepEqual(report.device.drawingBuffer,[100,50]);
  assert.equal(report.device.pixelRatio,1);
  assert.ok(report.live.live.blocks>0);
  assert.equal(report.live.liveAhead.blocks,1,'keep the completed after arm, not the mixed arm');
  assert.equal(report.live.liveAhead.dgap,null);
  assert.equal(report.live.liveAhead.dgpu,null);
  assert.equal(report.live.liveAhead.dcpu,null);
  assert.equal(R.renderer.getPixelRatio(),2,'do not undo an external display change');
  assert.equal(R._w,180);
  assert.equal(f.game.frameAhead,true);
  assert.equal(R.render,ordinaryDraw);
  assert.equal(f.game._iwBreakdown,undefined);
});

test('live frame-order comparison catches transient size, DPR, settings and Worker changes', async () => {
  for (const [change,reason] of [
    [f=>{
      const {R}=f.game, canvas=R.renderer.domElement;
      // Pixels changed during a draw, but went back before the measurement RAF.
      canvas.width=180;R.render();canvas.width=100;
    },'表示領域 / 描画解像度'],
    [f=>{f.env.devicePixelRatio=3;},'表示領域 / 描画解像度'],
    [f=>{f.game.settings.frameRate='off';},'画質 / FPS設定'],
    [f=>{f.game.matchWorkerStats.state='closed';},'Workerの状態'],
  ]) {
    const f=fixture(), schedule=f.env.requestAnimationFrame;
    let changed=false;
    f.env.requestAnimationFrame=cb=>schedule(stamp=>{
      if (!changed && f.game.frameAhead===true) {changed=true;change(f);}
      cb(stamp);
    });
    const report=await runBreakdown({...f,set:'pace',liveSkipMs:40});
    assert.equal(report.complete,false);
    assert.equal(report.comparison.reason,reason);
    assert.ok(report.live.live.blocks>0);
    assert.equal(report.live.liveAhead,undefined,'no completed after arm when the first one changed');
    assert.equal(f.game._iwBreakdown,undefined);
  }
});



test('a resize owned by the native render call cannot hide before the next diagnostic callback', async () => {
  const f=fixture(), {R}=f.game, canvas=R.renderer.domElement;
  const draw=R.render, schedule=f.env.requestAnimationFrame;
  let changed=false;
  R.render=function(...args){
    if (!changed && f.game.frameAhead===true) {changed=true;R._w=180;canvas.width=180;}
    return draw.apply(this,args);
  };
  f.env.requestAnimationFrame=cb=>schedule(stamp=>{R._w=100;canvas.width=100;cb(stamp);});
  const report=await runBreakdown({...f,set:'pace',liveSkipMs:40});
  assert.equal(report.complete,false);
  assert.deepEqual(report.comparison.after.viewport,[180,50]);
  assert.equal(R._w,100,'the page owns the second resize');
});

test('incomparable pace report explains the mismatch and copies the retained samples, never a speed verdict', async () => {
  const f=fixture();
  let clipboard;
  f.env.navigator.clipboard={writeText(value){clipboard=JSON.parse(value);}};
  const element=()=>({children:[],events:{},style:{},setAttribute(){},remove(){},
    addEventListener(k,v){this.events[k]=v;},append(...args){this.children.push(...args);},
    appendChild(v){this.children.push(v);},replaceChildren(){this.children=[];}});
  f.env.document.createElement=element;
  f.env.document.getElementById=()=>null;
  f.env.document.body=element();
  const report={set:'pace',complete:false,
    comparison:{status:'conditions-differ',reason:'表示領域 / 描画解像度'},
    live:{live:{gap:{mean:32}},liveAhead:{gap:{mean:80},dgap:null}},frozen:{}};
  const {openBreakdown}=await import('../debug-breakdown.mjs');
  const {panel,status}=await openBreakdown({...f,set:'pace',run:async()=>report});
  assert.equal(status,'incomparable');
  const [message,bar]=panel.children;
  assert.match(message.textContent,/比較できません.*表示領域/);
  assert.doesNotMatch(message.textContent,/今の動き|80ms/);
  await bar.children[0].events.click();
  assert.deepEqual(clipboard,report);
});


test('a resize after the last complete pace arm does not invalidate previous measurements', async () => {
  const f=fixture(), {R}=f.game;
  const report=await runBreakdown({...f,set:'pace',liveSkipMs:40,onProgress(fraction){
    if (fraction!==1) return;
    R._w=180;R.renderer.domElement.width=360;R.renderer.setPixelRatio(2);
  }});
  assert.equal(report.complete,true);
  assert.equal(report.comparison.status,'compared');
  assert.equal(report.live.liveAhead.blocks,6);
  assert.deepEqual(report.device.drawingBuffer,[100,50]);
  assert.equal(R.renderer.getPixelRatio(),2);
});

test('the third set alternates the two frame orders while playing, never freezes and restores the choice', async () => {
  const f = fixture(), seen = new Set(); let froze = 0;
  f.game.debug.freeze = () => { froze++; };
  f.game.platform.driver = { metrics: { posted: 0, ahead: 0 }, afterPaint: () => true };
  const render = Object.getPrototypeOf(f.game.R).render;
  Object.getPrototypeOf(f.game.R).render = function () { seen.add(f.game.frameAhead); if (f.game.frameAhead) f.game.platform.driver.metrics.ahead++; render.call(this); };
  const report = await runBreakdown({ ...f, ...options, set: 'pace' });
  assert.equal(froze, 0); assert.equal(report.complete, true); assert.deepEqual(report.frozen, {});
  assert.equal(report.comparison.status,'compared');
  assert.deepEqual([...seen], [false, true]);
  assert.equal(report.live.liveAhead.blocks, 6); assert.equal(report.live.liveAhead.dgap.each.length, 6);
  assert.equal(report.live.live.earlyFrames, 0); assert.ok(report.live.liveAhead.earlyFrames > 0);
  assert.equal(report.device.afterPaint, true, 'the setting outside the run');
  assert.equal(f.game.frameAhead, undefined); assert.deepEqual(f.state(), clean);
});

test('the observation boundary checks the actual drawing backing even if no draw happened yet', async () => {
  const f=fixture(), schedule=f.env.requestAnimationFrame, canvas=f.game.R.renderer.domElement;
  let changed=false;
  f.env.requestAnimationFrame=cb=>schedule(stamp=>{
    if (!changed && f.game.frameAhead===true) { changed=true; canvas.width=200; }
    cb(stamp);
  });
  const report=await runBreakdown({...f,set:'pace'});
  assert.equal(report.comparison.status,'conditions-differ');
  assert.deepEqual(report.comparison.after.drawingBuffer,[200,50]);
  assert.equal(report.live.liveAhead,undefined);
});
