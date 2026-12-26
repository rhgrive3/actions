import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as three from '../../../inkwave-public/vendor/three/build/three.module.js';

const art = readFileSync(new URL('../menu-weapon-art.mjs', import.meta.url), 'utf8');

async function harness() {
  const frames = new Map(), timers = new Map(), reads = [], encodes = [], releases = [];
  let handle = 0, lost = false, target = null, clearAlpha = 1, paints = 0, urls = 0;
  class Target extends three.WebGLRenderTarget {
    dispose() { releases.push(this); super.dispose(); }
  }
  const geometry = new three.BoxGeometry(1, .5, .25);
  const material = new three.MeshStandardMaterial();
  const sourceColor = new three.Color(0xff8a14);
  const context = vm.createContext({
    console: { warn() {}, error() {} },
    URL: { createObjectURL: blob => { assert.ok(blob.size); return 'blob:test-' + ++urls; } },
    requestAnimationFrame(fn) { frames.set(++handle, fn); return handle; },
    setTimeout(fn, ms) { timers.set(++handle, { fn, ms }); return handle; },
    clearTimeout(id) { timers.delete(id); },
    document: { createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        getContext: () => ({
          createImageData: (w, h) => ({ data: new Uint8Array(w * h * 4) }),
          putImageData() {},
        }),
        toBlob(fn) { encodes.push(fn); },
      };
    } },
  });
  const gl = { isContextLost: () => lost };
  const renderer = {
    autoClear: true, toneMappingExposure: 1,
    getContext: () => gl,
    getRenderTarget: () => target, setRenderTarget: value => { target = value; },
    getClearColor: value => value.setHex(0), getClearAlpha: () => clearAlpha,
    setClearColor: (_color, alpha) => { clearAlpha = alpha; },
    clear() {}, render() { paints++; },
    readRenderTargetPixelsAsync(_rt, _x, _y, _w, _h, buf) {
      return new Promise((resolve, reject) => { reads.push({ resolve, reject, buf }); });
    },
  };
  const deps = {
    three: { ...three, WebGLRenderTarget: Target },
    '../../src/core/ctx.js': { G: { renderer, teamColors: [sourceColor] }, on() {} },
    '../../src/i18n.js': { LANG: 'en' },
    '../../src/game/octoling-local-model.js': { hasLocalReferenceHeadInstaller: () => false },
    '../../src/game/character-weapons.js': { getWeaponDef: () => ({ body: geometry, ink: geometry }) },
    './weapon-sort.mjs': { installWeaponSort() {} },
    './weapon-board.mjs': { installClassPictures() {}, installWeaponBoard() {} },
    '../splatoon3/runtime/alternate-weapon-kits-data.mjs': { ALTERNATE_WEAPON_KITS: [] },
    '../splatoon3/runtime/weapon-appearance.mjs': { selectedWeaponAppearance: id => id },
    '../splatoon3/runtime/weapon-models/registry.mjs': { weaponBaseModelId: id => id, weaponDefaultAppearance: id => id },
    '../../src/game/character-mats.js': { getPlasticMaterial: () => material, getInkMaterial: () => material },
  };
  const module = new vm.SourceTextModule(art, { context });
  await module.link(name => new vm.SyntheticModule(Object.keys(deps[name]), function () {
    for (const [k, v] of Object.entries(deps[name])) this.setExport(k, v);
  }, { context }));
  await module.evaluate();
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const outcomes = [];
  return {
    frames, timers, reads, encodes, releases, outcomes,
    get paints() { return paints; },
    get urls() { return urls; },
    lose() { lost = true; }, restore() { lost = false; },
    ask(id, tag = id) {
      return module.namespace.requestWeaponThumb(id, result => {
        outcomes.push([tag, result?.url ?? result]); result?.release?.();
      });
    },
    async tick() { const jobs = [...frames.values()]; frames.clear(); for (const fn of jobs) fn(); await settle(); },
    async complete(i) {
      reads[i].buf[3] = 255; reads[i].resolve(reads[i].buf);
      await settle();
      encodes.shift()(new Blob(['pixels'])); await settle();
    },
    async fail(i) { reads[i].reject(new Error('readback interrupted')); await settle(); },
    async empty(i) { reads[i].resolve(undefined); await settle(); },
  };
}

test('one asynchronous read sleeps through display callbacks, coalesces the same key, and draws newest first on the next frame', async () => {
  const h = await harness();
  h.ask('one', 'first'); await h.tick();
  assert.equal(h.reads.length, 1);
  h.ask('one', 'second'); h.ask('two'); h.ask('three');
  let unnecessaryFrames = 0;
  for (let i = 0; i < 60; i++) { unnecessaryFrames += h.frames.size; await h.tick(); }
  assert.equal(unnecessaryFrames, 0);
  assert.equal(h.paints, 2);
  await h.complete(0);
  assert.deepEqual(h.outcomes, [['first', 'blob:test-1'], ['second', 'blob:test-1']]);
  assert.equal(h.frames.size, 1);
  await h.tick(); await h.complete(1);
  assert.equal(h.outcomes[2][0], 'three');
  await h.tick(); await h.complete(2);
  assert.equal(h.outcomes[3][0], 'two');
  assert.equal(h.frames.size, 0);
  assert.equal(h.timers.size, 1);
  const [{ fn, ms }] = h.timers.values();
  assert.equal(ms, 4000);
  fn();
  assert.equal(h.releases.length, 2);
});

test('interrupted GPU read does not poison its pin: reopening starts on the first eligible frame and warm reuse is synchronous', async () => {
  const h = await harness();
  h.ask('one'); await h.tick(); await h.fail(0);
  assert.deepEqual(h.outcomes, [['one', null]]);
  for (let i = 0; i < 20; i++) await h.tick();
  assert.equal(h.reads.length, 1);
  h.ask('one', 'reopen');
  assert.equal(h.frames.size, 1);
  await h.tick();
  assert.equal(h.reads.length, 2);
  await h.complete(1);
  assert.deepEqual(h.outcomes[1], ['reopen', 'blob:test-1']);
  h.ask('one', 'warm');
  assert.deepEqual(h.outcomes[2], ['warm', 'blob:test-1']);
  assert.equal(h.frames.size, 0);
});

test('lost context and missing vendor framebuffer retain the glyph without rendering or pushing PNGs', async () => {
  const h = await harness();
  h.lose(); h.ask('one'); await h.tick();
  assert.deepEqual(h.outcomes, [['one', null]]);
  assert.equal(h.paints, 0);
  for (let i = 0; i < 20; i++) await h.tick();
  assert.equal(h.frames.size, 0);
  h.restore(); h.ask('one', 'no-buffer'); await h.tick(); await h.empty(0);
  assert.deepEqual(h.outcomes[1], ['no-buffer', null]);
  assert.equal(h.encodes.length, 0);
  h.ask('one', 'after-restore'); await h.tick(); await h.complete(1);
  assert.deepEqual(h.outcomes[2], ['after-restore', 'blob:test-1']);
});

test('canceled queued and active subscriptions never create an unused URL or add a draw', async () => {
  const h = await harness();
  const first = h.ask('one'); await h.tick();
  h.ask('two')(); first();
  await h.complete(0); await h.tick();
  assert.deepEqual(h.outcomes, []);
  assert.equal(h.paints, 2);
  assert.equal(h.urls, 0);
  h.ask('one'); await h.tick(); await h.complete(1);
  assert.deepEqual(h.outcomes, [['one', 'blob:test-1']]);
});
