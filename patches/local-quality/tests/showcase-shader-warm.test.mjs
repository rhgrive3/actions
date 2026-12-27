import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { HOLD_MAX_MS, compileForTarget, holdResultsUntilLinked, installResultsWarmHold, resultsHeld } from '../showcase-shader-warm.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

function fakeShowcase() {
  class Showcase {
    constructor() { this.mode = 'results'; this.chars = [{ id: 1 }, { id: 2 }]; this.updates = []; this.renders = []; }
    update(dt) { this.updates.push(dt); }
    render(...args) { this.renders.push({ chars: this.chars.length, args }); return 'drawn'; }
  }
  installResultsWarmHold(Showcase);
  return new Showcase();
}

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test('while the results programs link, the podium keeps its first frame; it starts when they are ready', async () => {
  const sc = fakeShowcase(), d = deferred();
  holdResultsUntilLinked(sc, d.promise);
  assert.equal(resultsHeld(sc), true);
  sc.update(1 / 60);
  assert.deepEqual(sc.updates, [0], 'podium clock does not advance');
  assert.equal(sc.render('a'), 'drawn');
  assert.deepEqual(sc.renders, [{ chars: 0, args: ['a'] }], 'no podium overlay (it is transparent at fadeIn 0)');
  assert.equal(sc.chars.length, 2, 'characters restored after the render');
  d.resolve();
  await d.promise; await Promise.resolve();
  assert.equal(resultsHeld(sc), false);
  sc.update(1 / 60); sc.render();
  assert.deepEqual(sc.updates, [0, 1 / 60]);
  assert.equal(sc.renders[1].chars, 2);
});

test('a fast shader link cannot reveal procedural faces while a podium look is mounting', async () => {
  const sc = fakeShowcase(), a = deferred(), b = deferred();
  sc.chars[0]._localOctolingHeadReady = a.promise;
  sc.chars[1]._localOctolingHeadReady = b.promise;
  holdResultsUntilLinked(sc, Promise.resolve());
  a.reject(new Error('optional model unavailable'));
  await Promise.resolve(); await Promise.resolve();
  sc.update(1 / 60); sc.render();
  assert.equal(sc.updates[0], 0);
  assert.equal(sc.renders[0].chars, 0);
  b.resolve({ slot: '006' });
  await b.promise; await Promise.resolve();
  assert.equal(resultsHeld(sc), false);
  sc.render();
  assert.equal(sc.renders[1].chars, 2);
});

test('mounted heads are compiled while the podium is still held, and only for the podium that waited', async () => {
  const settle = () => new Promise(done => setTimeout(done, 0));
  for (const left of [false, true]) {
    const sc = fakeShowcase(), head = deferred(), link = deferred(), calls = [];
    sc.r = { compileAsync(...args) { calls.push(args); return link.promise; } };
    sc.scene = { name: 'podium' }; sc.camera = { name: 'camera' };
    sc.chars = [{ model: { visible: true }, _localOctolingHeadReady: head.promise }];
    holdResultsUntilLinked(sc, Promise.resolve());
    await settle();
    assert.deepEqual(calls, []);
    if (left) sc.mode = 'lobby';
    head.resolve({ slot: '001' });
    await settle();
    assert.deepEqual(calls, left ? [] : [[sc.scene, sc.camera]]);
    assert.equal(resultsHeld(sc), !left);
    link.resolve();
    await settle();
    assert.equal(resultsHeld(sc), false);
  }
});

test('late podium models appear individually, failed selections never flash and retired models stay detached', async () => {
  const sc = fakeShowcase(), late = deferred(), failure = deferred(), retired = deferred();
  const actor = ready => ({ model: { visible: true }, root: { visible: true }, _localOctolingHeadReady: ready });
  const waiting = actor(late.promise), failed = actor(failure.promise), disposed = actor(retired.promise);
  const missing = { ...actor(null), style: { referenceHair: '006' } };
  const native = actor(null), decoded = actor(Promise.resolve(null)), loaded = actor(Promise.resolve({ slot: '001' }));
  sc.chars = [waiting, failed, disposed, missing, native, decoded, loaded];
  holdResultsUntilLinked(sc, Promise.resolve());
  failure.reject(new Error('unavailable'));
  await Promise.resolve();
  sc._iwWarmHold.until -= HOLD_MAX_MS + 1;
  sc.update(1 / 60); sc.render();
  assert.deepEqual(sc.updates, [1 / 60]);
  assert.equal(sc.chars.every(c => c.root.visible), true, 'actor movement is independent of model readiness');
  assert.deepEqual(sc.chars.map(c => c.model.visible), [false, false, false, false, true, false, true]);
  disposed._sourceMotionDisposed = true;
  retired.resolve({ slot: '005' }); late.resolve({ slot: '007' });
  await Promise.resolve();
  assert.deepEqual(sc.chars.map(c => c.model.visible), [true, false, false, false, true, false, true]);
  assert.equal(resultsHeld(sc), false);
});

test('head loading alone has the same bounded deadline without asynchronous compilation', () => {
  const sc = fakeShowcase();
  sc.chars[1]._localOctolingHeadReady = new Promise(() => {});
  holdResultsUntilLinked(sc);
  assert.equal(resultsHeld(sc), true);
  sc._iwWarmHold.until -= HOLD_MAX_MS + 1;
  assert.equal(resultsHeld(sc), false);
});

test('a rejected compile, a missing promise, a mode change or the time cap end the hold', async () => {
  const a = fakeShowcase(), d = deferred();
  holdResultsUntilLinked(a, d.promise);
  d.reject(new Error('link failed'));
  await d.promise.catch(() => {}); await Promise.resolve();
  assert.equal(resultsHeld(a), false, 'released on rejection');

  const b = fakeShowcase();
  holdResultsUntilLinked(b, undefined);
  assert.equal(resultsHeld(b), false, 'no promise, no hold (three without KHR_parallel_shader_compile resolves at once anyway)');

  const c = fakeShowcase();
  holdResultsUntilLinked(c, new Promise(() => {}));
  c.mode = 'locker';
  assert.equal(resultsHeld(c), false, 'only the results podium is held');

  const e = fakeShowcase();
  holdResultsUntilLinked(e, new Promise(() => {}));
  e._iwWarmHold.until -= HOLD_MAX_MS + 1;
  assert.equal(resultsHeld(e), false, 'never longer than HOLD_MAX_MS');
  e.update(0.5);
  assert.deepEqual(e.updates, [0.5]);
});

test('a newer showResults owns the hold; the older compile cannot release it', async () => {
  const sc = fakeShowcase(), first = deferred(), second = deferred();
  holdResultsUntilLinked(sc, first.promise);
  holdResultsUntilLinked(sc, second.promise);
  first.resolve(); await first.promise; await Promise.resolve();
  assert.equal(resultsHeld(sc), true);
  second.resolve(); await second.promise; await Promise.resolve();
  assert.equal(resultsHeld(sc), false);
});

test('install is idempotent and the composed showcase installs it and passes the compile promise', () => {
  class Showcase { update() {} render() {} }
  installResultsWarmHold(Showcase);
  const update = Showcase.prototype.update;
  installResultsWarmHold(Showcase);
  assert.equal(Showcase.prototype.update, update);
  const code = adaptBuildSource('src/game/showcase.js', fs.readFileSync(new URL('../../../inkwave-public/src/game/showcase.js', import.meta.url), 'utf8'));
  assert.match(code, /import \{ compileForTarget, holdResultsUntilLinked, installResultsWarmHold \} from '\.\.\/\.\.\/patches\/local-quality\/showcase-shader-warm\.mjs';/);
  assert.match(code, /const p = compileForTarget\(this\.r, this\.scene, this\.camera, THREE\);\n\s*p\?\.catch\?\.\(\(\) => \{\}\);\n\s*holdResultsUntilLinked\(this, p\);/);
  assert.match(code, /for \(const c of this\.chars\) c\?\._updateLod\?\.\(0\);/);
  assert.match(code, /\ninstallResultsWarmHold\(Showcase\);\n/);
});

test('compileForTarget compiles with an off-screen target current and restores the caller target', async () => {
  let current = null; const seen = [];
  const r = {
    getRenderTarget: () => current, setRenderTarget: (t) => { current = t; },
    compileAsync: (scene, camera, target) => { seen.push({ target: current, scene, camera, targetScene: target }); return Promise.resolve('ok'); },
  };
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  assert.equal(await compileForTarget(r, scene, camera, THREE), 'ok');
  assert.ok(seen[0].target?.isWebGLRenderTarget && seen[0].target.texture.type === THREE.HalfFloatType);
  assert.equal(current, null, 'screen restored');
  const own = new THREE.WebGLRenderTarget(8, 8);
  current = own;
  await compileForTarget(r, scene, camera, THREE, scene);
  assert.equal(seen[1].targetScene, scene);
  assert.equal(current, own, 'a caller target is restored too');
  // A throwing compile still restores the target.
  r.compileAsync = () => { throw new Error('compile failed'); };
  assert.throws(() => compileForTarget(r, scene, camera, THREE), /compile failed/);
  assert.equal(current, own);
  // Renderers without compileAsync use compile.
  let compiled = 0; delete r.compileAsync; r.compile = () => { compiled++; return 'sync'; };
  assert.equal(await compileForTarget(r, scene, camera, THREE), 'sync');
  assert.equal(compiled, 1);
});

test('composed showcase: the boot and lobby warm-ups compile for the target', () => {
  const code = adaptBuildSource('src/game/showcase.js', fs.readFileSync(new URL('../../../inkwave-public/src/game/showcase.js', import.meta.url), 'utf8'));
  assert.equal((code.match(/^import [^\n]*\bcompileForTarget\b[^\n]*showcase-shader-warm\.mjs';$/gm) || []).length, 1, 'imported once');
  assert.match(code, /const p1 = compileForTarget\(r, this\.scene, this\.camera, THREE\);/);
  assert.match(code, /const p2 = compileForTarget\(r, this\._presScene, this\.compCam, THREE\);/);
  assert.match(code, /try \{ await compileForTarget\(this\.r, L\.scene, L\.cam, THREE\); \}/);
  // Every showcase compile goes through the target helper.
  assert.equal((code.match(/\.compileAsync\(/g) || []).length, 0);
  const off = adaptBuildSource('src/game/showcase.js', fs.readFileSync(new URL('../../../inkwave-public/src/game/showcase.js', import.meta.url), 'utf8'), { showcaseShaderWarm: false });
  assert.equal(off.includes('compileForTarget(r, this.scene'), false);
});
