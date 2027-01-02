import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BREAKDOWN_LABELS, openBreakdown, planRound, summarizeBlocks, groupScene, breakdownBlockedReason, runBreakdown, summarizeStalls, watchGc, breakdownRows, inkVariant, FROZEN_ARMS, DEEP_ARMS } from '../debug-breakdown.mjs';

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

test('draw counter averages are weighted by finite samples and invariant to block order', () => {
  const block = (callsSum,callsN,trisSum,trisN) => ({arm:'base',gap:[16,16],gpu:[],cpu:[],callsSum,callsN,trisSum,trisN});
  const small=block(10,1,0,1), large=block(90,3,300,2), empty=block(0,0,0,0);
  for (const blocks of [[small,large,empty],[empty,large,small]]) {
    const {calls,tris,callsN,trisN,frames}=summarizeBlocks(blocks).base;
    assert.deepEqual({calls,tris,callsN,trisN,frames},{calls:25,tris:100,callsN:4,trisN:3,frames:6});
  }
  const {calls,tris,callsN,trisN}=summarizeBlocks([empty]).base;
  assert.deepEqual({calls,tris,callsN,trisN},{calls:null,tris:null,callsN:0,trisN:0});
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
  const app = element('APP'), hud = element('DIV'), pads = element('DIV'), marks = element('DIV'), rootClasses = new Set();
  body.children.push(app, hud, pads); let marksExist = true;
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
  const game = { R, input: { mobile: { root: pads, _ptr: new Map([[1, {}]]) } }, settings: { quality: 'high' }, s3Clock: { ticks: 0 }, matchWorkerStats: { state: 'running', sentTicks: 5, ticks: 2 }, _iwWorkAcc: 0, _iwWorkN: 0,
    _dynRes() { if (game._iwBreakdown) throw new Error('dynamic resolution must be held'); },
    debug: { freeze: () => { frozen = game.frozen = true; }, unfreeze: () => { frozen = game.frozen = false; } },
    platform: { syncProfiler() { synced++; if (this.profilerSuspended) disposed++; } } };
  const envObject = { document: { hidden: false, body, querySelectorAll: q => q === '.iw-mks' && marksExist ? [marks] : [],
    documentElement: { classList: { contains: c => rootClasses.has(c), add: c => rootClasses.add(c), remove: c => rootClasses.delete(c) } }, baseURI: 'https://x/_versions/' + 'a'.repeat(64) + '/' }, devicePixelRatio: 2, navigator: { hardwareConcurrency: 6 },
    requestAnimationFrame: fn => { if (raf.push(fn) > 1) return; setImmediate(() => { // one display frame runs every waiting callback
      clock = (Math.floor((clock + pendingGpu) / 16) + 1) * 16; pendingGpu = 0;
      if (!frozen) { game.s3Clock.ticks++; game._iwWorkAcc += .005; game._iwWorkN++; game._dynRes(); R.render(); }
      raf.splice(0).forEach(cb => cb(clock)); }); } };
  const state = () => ({ masks: [...cost.keys()].map(m => m.layers.mask), ratio, frozen, fxaa: R.fxaa.enabled, own: Object.hasOwn(R, 'render'), over: scene.overrideMaterial,
    hud: [hud, pads, marks].flatMap(e => Object.values(e.style.values)).concat([...rootClasses]).join() || undefined, suspended: game.platform.profilerSuspended, breakdown: game._iwBreakdown });
  const look = () => ({ hud: hud.style.values.display, pads: [pads.style.values.display, pads.style.values.opacity], marks: marks.style.values.display, old: rootClasses.has('iw-hud-small-layers-off') });
  return { look, noMarks: () => { marksExist = false; }, tick: ms => { clock += ms; }, game, world, env: envObject, now: () => clock, state, match, counts: () => ({ disposed, synced }), scene, cost };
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
  assert.equal(d.base.calls,6);assert.equal(d.base.tris,60);
  assert.equal(d.base.callsN,d.base.cpu.n);assert.equal(d.base.trisN,d.base.cpu.n);
  assert.equal(report.live.live.callsN,report.live.live.cpu.n);
  assert.equal(report.live.liveNoDraw.calls,null);assert.equal(report.live.liveNoDraw.callsN,0);
  assert.match(report.drawCounterSample,/not total GPU commands/);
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

test('a stall is charged to the part that held it', () => {
  const row = (js, wait, show, worker = 0, draw = 0) => ({ total: js + wait + show + worker, js, wait, show, worker, draw });
  const s = summarizeStalls([row(8, 6, 3), row(10, 5, 2), row(12, 20, 8, 60, 6), row(9, 1, 90)]);
  assert.equal(s.frames, 4); assert.equal(s.stalls, 2); assert.deepEqual(s.largestPart, { worker: 1, show: 1 });
  assert.deepEqual(s.worst[0], [100, 12, 20, 8, 60, 6]); assert.equal(s.stallParts.worker, 30);
  assert.deepEqual([summarizeStalls([]).stalls, summarizeStalls([]).stallParts, summarizeStalls([]).each.js], [0, null, null]);
});

test('garbage collections are counted once each, and next to the stalls they fall in', () => {
  let answer, time = 0, registered = 0;
  class FinalizationRegistry { constructor(f) { answer = f; } register(o, held) { assert.equal(typeof o, 'object'); assert.notEqual(o, held); registered++; } }
  const watch = watchGc({ FinalizationRegistry }, () => time);
  watch.frame(); watch.frame(); assert.equal(registered, 2);
  time = 100; answer(); time = 101; answer(); // two objects, one collection
  time = 140; answer();
  assert.equal(watch.take(), 2); assert.equal(watch.take(), 0);
  assert.equal(watchGc({}, () => 0), null, 'an older browser is measured without it');
  const row = (total, gc) => ({ total, js: total, wait: 0, show: 0, worker: 0, draw: 0, gc });
  const sum = summarizeStalls([row(16, 0), row(80, 1), row(16, 0), row(90, 0), row(16, 1), row(70, 0), row(16, 0)]);
  assert.deepEqual([sum.gc, sum.stalls, sum.gcStalls], [2, 3, 2]);
  const last = row(80, 0);
  assert.deepEqual([[], [last]].map(ends => summarizeStalls([row(16, 0), last, row(16, 1)], ends).gcStalls), [1, 0], 'not the first answer of a later stretch');
  assert.ok(!('gc' in summarizeStalls([{ ...row(80), gc: undefined }])));
});

test('the fourth set splits the frame while playing, and its plain arm asks the GPU for nothing', async () => {
  const f = fixture(), { game, tick } = f, gl = game.R.renderer.getContext(), asked = { live: 0, liveTimed: 0 };
  let froze = 0, arm = null, playing = true;
  game.debug.freeze = () => { froze++; };
  for (const name of ['getParameter', 'getQueryParameter', 'getQuery']) { const old = gl[name]; gl[name] = (...a) => {
    if (name === 'getQuery') arm = 'liveTimed'; // the first call of a timed draw
    if (arm) asked[arm]++;
    return old(...a);
  }; }
  // The game's own order: display callback, 2 ms of display update, 3 ms frame.
  // One Worker answer of two steps arrives in it after 4 ms.
  game.matchWorkerStats.droppedSeconds = 0;
  class Driver {
    metrics = { posted: 0, ahead: 0 };
    afterPaint() { return true; }
    _deliver(at) { tick(1); game.matchWorkerStats.presentMs = (game.matchWorkerStats.presentMs || 0) + 1; tick(2); this._callback(at); }
    _callback() {
      tick(3);
      const phases = game._iwDebugPhases, message = {};
      if (!phases) return;
      phases.stampSend(message, f.now() - 2); tick(4);
      game.matchWorkerStats.droppedSeconds += .05;
      assert.equal(phases.receive({ count: 2, profilerTimes: { tag: message.profilerTag, sim: 2, pack: 1 } }, f.now()), false);
    }
  }
  const driver = game.platform.driver = new Driver();
  const frame = () => f.env.requestAnimationFrame(at => { if (!playing) return; driver._deliver(at); frame(); });
  frame();
  // Queries left over from the timed block may still be read in the next one.
  const report = await runBreakdown({ ...f, ...options, set: 'stall', onProgress: value => { if (!value) arm = 'live'; } });
  playing = false;
  assert.equal(report.complete, true); assert.equal(froze, 0); assert.deepEqual(report.frozen, {});
  assert.deepEqual(Object.keys(report.live).sort(), ['live', 'liveTimed']);
  assert.equal(asked.live, 0, 'until the first timed block'); assert.ok(asked.liveTimed > 0);
  assert.equal(report.live.live.gpu, null); assert.ok(report.live.liveTimed.gpu.n > 0);
  const { frames, each } = report.live.live.between;
  assert.ok(frames > 0); assert.equal(each.js.p50, 7); assert.equal(each.show.p50, 2); assert.equal(each.worker.p50, 1);
  assert.equal(report.workerStep.sim.p50, 1); assert.equal(report.workerStep.trip.p50, 4);
  assert.equal(report.workerStep.queue.p50, 2);
  assert.equal(report.workerStep.outsideService.p50, 1);
  assert.ok(report.live.live.workerDroppedSeconds > 0);
  assert.equal(report.fixedWorkMs.length, 7);
  assert.equal(game._iwDebugPhases, undefined); assert.equal(Object.hasOwn(driver, '_callback') || Object.hasOwn(driver, '_deliver'), false);
});

test('an early frame counts as waiting even when a display callback was passed over', async () => {
  const f = fixture(), { game, tick } = f;
  let playing = true;
  class Driver {
    metrics = { posted: 0, ahead: 0 };
    afterPaint() { return true; }
    _deliver() { /* too soon after the last frame: passed over */ }
    _callback() { tick(3); }
  }
  const driver = game.platform.driver = new Driver();
  const frame = () => f.env.requestAnimationFrame(at => { if (!playing) return; tick(3); driver._deliver(at); tick(9); driver._callback(at, 1, true); frame(); });
  frame();
  const report = await runBreakdown({ ...f, ...options, set: 'stall' });
  playing = false;
  const { frames, each } = report.live.live.between;
  assert.ok(frames > 0); assert.equal(each.show.max, 0); assert.ok(each.wait.p50 >= 12);
});

test('the full set measures everything in one run and puts it all back', async t => {
  const f = fixture(), { game, tick, world } = f, phases = [];
  let playing = true; t.after(() => { playing = false; });
  class Driver {
    metrics = { posted: 0, ahead: 0, frames: 0 };
    afterPaint() { return true; }
    _deliver(at) { tick(2); this._callback(at); }
    _callback() { this.metrics.frames++; game.hud.update(); const p = game._iwDebugPhases, message = {};
      if (!p) return;
      p.stampSend(message, 0); const d = message.profilerDetail; phases.push(d);
      p.receive({ count: 2, profilerTimes: { tag: message.profilerTag, sim: 6, pack: 1, ...(d?.scopes && { scopes: { bot: [6, 6, 2, 3] }, missing: ['x'] }), ...(d?.speed && { speed: 4 }) } }, f.now(), f.now()); }
  }
  game.matchWorkerAdmissionReason = 'non-native-stage';
  game.hud = { update() { tick(3); } }; const { update } = game.hud;
  const driver = game.platform.driver = new Driver(), frame = () => f.env.requestAnimationFrame(at => { if (!playing) return; driver._deliver(at); frame(); });
  frame();
  world.scene.traverse = world.scene.traverseVisible;
  const report = await runBreakdown({ ...f, ...options, fullLiveMs: 200, set: 'full' });
  assert.equal(report.complete, true); assert.equal(report.stopped, null);
  assert.deepEqual(Object.keys(report.live).sort(), ['live', 'liveCalls', 'liveNoHud', 'liveNoMarks', 'liveNoPads', 'liveOldHud']);
  assert.equal(report.live.live.touchedShare, 1, 'whether a finger was on the screen is recorded');
  assert.ok(report.frozen.noDraw && report.frozen.shadowPass === undefined && report.skipped.shadowPass, 'both frozen sets run');
  assert.ok(report.frozen.base.gpu.n > 0 && report.frozen.ink.gpu.n > 0, 'the frozen scenes have GPU times');
  assert.ok(Object.values(report.live).every(arm => !arm.gpu), 'while playing no arm asks for them');
  for (const arm of ['twice', 'res125', 'beat', 'inkNoShadow', 'fxaa']) assert.equal(report.frozen[arm], undefined);
  assert.ok(phases.some(d => !d) && phases.some(d => d?.scopes), 'the plain arm asks the Worker for nothing');
  assert.equal(report.workerDetail.scopes.bot[0], 3); assert.deepEqual(report.workerFixedWorkMs, [4]);
  assert.equal(report.where.workerAdmissionReason, 'non-native-stage');
  assert.ok(report.pageDetail.longestIntervals.length);
  for (const row of report.pageDetail.longestIntervals) {
    assert.equal(row.interval[1],row.ms);
    assert.equal(row.unscopedMs, row.ms - 3);
  }
  assert.ok(report.pageDetail.recent.length<=8);
  assert.equal(report.pageDetail.scopes.hud[0], 3); assert.ok(report.glCalls.frames > 0);
  assert.deepEqual([report.gpuMemory.length, report.notWrapped.worker], [2, ['x']]);
  assert.deepEqual([game.hud.update, game._iwDebugPhases, Object.hasOwn(driver, '_callback')], [update, undefined, false]);
  // The match ends in the middle: what was measured so far is still reported.
  const cut = await runBreakdown({ ...f, ...options, fullLiveMs: 200, set: 'full', onProgress: value => { if (value > 0) f.match.state = 'finish'; } });
  assert.deepEqual([cut.complete, cut.stopped], [false, '試合の状態が変わったため中止しました']); assert.equal(game._iwBreakdown, undefined);
});

test('while playing, each HUD arm changes only its own part and the touch controls keep their box', async () => {
  const f = fixture(), seen = {}, clean = f.look();
  const seenBy = arm => (seen[JSON.stringify(f.look())] ||= 0, seen[JSON.stringify(f.look())]++);
  let playing = true; const watch = () => f.env.requestAnimationFrame(() => { if (playing) { seenBy(); watch(); } }); watch();
  const report = await runBreakdown({ ...f, ...options, frozenRounds: 0, fullLiveMs: 200, set: 'full' });
  playing = false;
  const with_ = change => JSON.stringify({ ...clean, ...change });
  for (const change of [{}, { old: true }, { marks: 'none' }, { pads: [undefined, '0'] }, { hud: 'none', pads: [undefined, '0'] }]) assert.ok(seen[with_(change)] > 0, with_(change));
  assert.deepEqual(f.look(), clean); assert.ok(report.live.liveNoMarks);
  // Without markers there is nothing to compare, so the arm is left out and named.
  const g = fixture(); g.noMarks();
  const without = await runBreakdown({ ...g, ...options, frozenRounds: 0, fullLiveMs: 200, set: 'full' });
  assert.equal(without.live.liveNoMarks, undefined); assert.equal(without.skipped.liveNoMarks, '対象なし');
});

test('a report cut short by a lost picture can be copied above the reload notice', async () => {
  const nodes = [], element = () => ({ style: {}, children: [], setAttribute() {}, addEventListener() {}, remove() {},
    append(...x) { this.children.push(...x); }, appendChild(x) { this.children.push(x); }, replaceChildren(...x) { this.children = x; } });
  const f = fixture(), { game } = f;
  const document = { ...f.env.document, body: { appendChild: x => nodes.push(x) }, createElement: element, getElementById: () => null };
  const report = { stopped: '画面が切れました', frozen: {}, live: {}, skipped: {} };
  await openBreakdown({ set: 'full', game, world: f.world, env: { ...f.env, document }, run: async () => { game.R._contextLost = true; return report; } });
  const [text, bar] = nodes[0].children;
  assert.match(text.textContent, /途中で止まりました/);
  assert.equal(bar.children[0].textContent, '結果をコピー');
  assert.ok(Number(nodes[0].style.zIndex) > 2147483640);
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

test('tail samples use the nearest rank and include exact stall thresholds', () => {
  const a = [...Array(97).fill(16), 100, 250, 1000];
  const row = summarizeStalls(a.map(js => ({ total:js, js, show:0, worker:0, wait:0, draw:0 })));
  const { gap } = summarizeBlocks([{arm:'base',gap:a,cpu:[],gpu:[]}]).base;
  for (const r of [row,gap]) assert.deepEqual([r.ge100ms,r.ge250ms,r.ge1000ms],[3,2,1]);
  assert.equal(gap.p99,250); assert.equal(row.each.js.p99,250);
  assert.equal(row.each.js.max,1000);
});

test('each frozen pass owns only its own query and draw statistics, even on failure', async () => {
  const {profilePasses} = await import('../debug-breakdown.mjs');
  const stats = {calls:50,triangles:200}, samples = [];
  let active = false, t = 0;
  class Pass {
    enabled = true;
    render(n) { assert.equal(active,true); stats.calls+=n; stats.triangles+=2*n; t+=n; return n; }
  }
  const passes = [new Pass(),new Pass()];
  const R = {renderer:{info:{render:stats}},composer:{passes},render(){
    for(const [i,p] of passes.entries()) assert.equal(p.render(i+1),i+1);
  }};
  const timer = {time(sink,fn) { assert.equal(active,false); active=true;try{fn();sink.push(t);}finally{active=false;} }};
  profilePasses(R,timer,samples,()=>t);
  assert.deepEqual(samples.map(x=>[x.cpu,x.gpu,x.calls,x.tris]),[[[1],[1],[1],[2]],[[2],[3],[2],[4]]]);
  R.render=()=>{throw Error('lost')};
  assert.throws(()=>profilePasses(R,timer,samples,()=>t),/lost/);
  assert.ok(passes.every(p=>!Object.hasOwn(p,'render')));
});
