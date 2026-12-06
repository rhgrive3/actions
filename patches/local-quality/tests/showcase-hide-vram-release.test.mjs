import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { retireHiddenStudio, syncStudioShadow } from '../showcase-shadow.mjs';

const read = rel => fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8');
const studioSource = adaptBuildSource('src/game/showcase.js', read('src/game/showcase.js'));
const classNode = parse(studioSource, { ecmaVersion: 'latest', sourceType: 'module' }).body
  .find(node => node.type === 'ExportNamedDeclaration' && node.declaration?.id?.name === 'Showcase').declaration;

const methodNames = ['retireHiddenStudio', 'render'];
const methodSources = methodNames.map(name => {
  const node = classNode.body.body.find(m => m.key.name === name);
  assert.ok(node, 'production Showcase method ' + name);
  return studioSource.slice(node.start, node.end);
}).join('\n');

const OVERLAY = new Set(['loadout', 'locker', 'results']);
const PEDESTAL = new Set(['loadout', 'locker']);
const ShowcaseHarness = new Function(
  'THREE', 'retireHiddenStudio', 'syncStudioShadow', 'effectiveQuality',
  'OVERLAY', 'PEDESTAL', 'G', 'innerWidth', 'innerHeight',
  'eInOut', 'eOut3', 'c01', 'MOODS', 'lobbyShadowDue',
  'return class Showcase {\n' + methodSources + '\n};',
)(
  THREE, retireHiddenStudio, syncStudioShadow, () => ({ shadowSize: 1024 }),
  OVERLAY, PEDESTAL, { settings: { quality: 'high' }, mobile: { touch: false, ios: false } },
  1280, 720,
  x => x, x => x, x => x, { loadout: { env: 0.6 } }, () => false,
);

function createMockShowcase(overrides = {}) {
  const calls = { rtDisposed: 0, shadowDisposed: 0, updates: 0, renders: 0 };
  const rt = new THREE.WebGLRenderTarget(1280, 720, { type: THREE.HalfFloatType });
  rt.addEventListener('dispose', () => calls.rtDisposed++);
  const map = new THREE.WebGLRenderTarget(1024, 1024);
  const mapPass = new THREE.WebGLRenderTarget(1024, 1024);
  map.addEventListener('dispose', () => calls.shadowDisposed++);
  mapPass.addEventListener('dispose', () => calls.shadowDisposed++);

  const renderer = {
    shadowMap: { needsUpdate: false },
    autoClear: true,
    getRenderTarget: () => null,
    setRenderTarget() {},
    getClearAlpha: () => 1,
    getClearColor(c) { return c; },
    setClearColor() {},
    clear() {},
    render() { calls.renders++; },
  };

  const showcase = Object.assign(Object.create(ShowcaseHarness.prototype), {
    r: renderer,
    mode: null,
    _lastMode: 'locker',
    _out: 0,
    _outDur: 0.2,
    _warmState: 'done',
    _pq: [],
    _pflight: 0,
    chars: [],
    lob: null,
    _rt: rt,
    _clr: new THREE.Color(),
    key: { shadow: { map, mapPass, mapSize: new THREE.Vector2(1024, 1024), needsUpdate: false } },
    compMat: { uniforms: { tMap: { value: null }, uOpacity: { value: 1 } } },
    compScene: {},
    compCam: {},
    _target() { return this._rt; },
    _lobCamera() {},
    _lobEnv() {},
    _portraitStep() {},
    update(dt) {
      calls.updates++;
      this._out = Math.max(0, this._out - dt);
    },
  }, overrides);

  return { showcase, calls, rt, map, mapPass };
}

test('retireHiddenStudio disposes Showcase._rt and shadow maps when hidden and lobby dissolve is inactive', () => {
  for (const lob of [null, undefined, { ready: false, set: {}, k: 0.5 }, { ready: true, set: null, k: 0.5 }, { ready: true, set: {}, k: 0 }]) {
    const { showcase, calls } = createMockShowcase({ lob });
    retireHiddenStudio(showcase, 0);
    assert.equal(calls.rtDisposed, 1, 'disposes _rt for lob=' + JSON.stringify(lob));
    assert.equal(showcase._rt, null);
    assert.equal(calls.shadowDisposed, 2);
    assert.equal(showcase.key.shadow.map, null);
    assert.equal(showcase.key.shadow.mapPass, null);

    // Idempotent on repeat calls
    retireHiddenStudio(showcase, 0);
    assert.equal(calls.rtDisposed, 1);
    assert.equal(calls.shadowDisposed, 2);
  }
});

test('retireHiddenStudio preserves Showcase._rt during active lobby cross-dissolve and disposes once k reaches 0', () => {
  const lob = { ready: true, set: {}, k: 0.45 };
  const { showcase, calls, rt } = createMockShowcase({ lob });

  retireHiddenStudio(showcase, 0);
  assert.equal(calls.rtDisposed, 0, '_rt must stay alive while lobby dissolve is active');
  assert.equal(showcase._rt, rt);
  assert.equal(calls.shadowDisposed, 2, 'studio shadow maps still retire when idle');

  lob.k = 0;
  retireHiddenStudio(showcase, 0);
  assert.equal(calls.rtDisposed, 1, '_rt disposes once lobby dissolve finishes');
  assert.equal(showcase._rt, null);
});

test('retireHiddenStudio protects shadow maps during portrait work while still releasing idle _rt', () => {
  const blockers = [
    ['_portraitJob', { cbs: [() => {}] }],
    ['_portraitTask', { id: 1 }],
    ['_pflight', 1],
    ['_portraitActiveCharacter', {}],
    ['_portraitPreparedCharacter', {}],
    ['_pq', [{ cbs: [() => {}] }]],
  ];
  for (const [prop, val] of blockers) {
    const { showcase, calls } = createMockShowcase({ [prop]: val });
    retireHiddenStudio(showcase, 0);
    assert.equal(calls.rtDisposed, 1, '_rt is not used by portraits and releases when hidden');
    assert.equal(showcase._rt, null);
    assert.equal(calls.shadowDisposed, 0, prop + ' must protect shared studio shadow maps');

    showcase[prop] = prop === '_pq' ? [] : prop === '_pflight' ? 0 : null;
    retireHiddenStudio(showcase, 0);
    assert.equal(calls.shadowDisposed, 2, 'shadow maps release once ' + prop + ' clears');
  }
});

test('retireHiddenStudio keeps _rt and shadow maps when active, warming up, or still fading out', () => {
  for (const state of [
    { mode: 'locker', _out: 0 },
    { mode: 'results', _out: 0 },
    { mode: 'lobby', _out: 0 },
    { mode: null, _out: 0, _warmState: 'busy' },
    { mode: null, _out: 0.2 },
  ]) {
    const { showcase, calls, rt } = createMockShowcase(state);
    retireHiddenStudio(showcase, 0);
    assert.equal(calls.rtDisposed, 0, 'preserves _rt for ' + JSON.stringify(state));
    assert.equal(showcase._rt, rt);
    assert.equal(calls.shadowDisposed, 0, 'preserves shadow maps for ' + JSON.stringify(state));
  }
});

test('composed Showcase.render retires _rt and shadow maps on hidden early-return path without underscore typo', () => {
  assert.match(
    studioSource,
    /if \(setA <= 0 && !ov\) \{ if \(this\.mode === null && this\._out <= 0\) this\.retireHiddenStudio\?\.\(0\); return; \}/,
    'render() hidden path must call this.retireHiddenStudio?.(0)',
  );

  // Hidden, fade complete, lobby inactive -> releases both _rt and shadow maps
  const hidden = createMockShowcase({ mode: null, _out: 0, lob: null });
  hidden.showcase.render();
  assert.equal(hidden.calls.renders, 0);
  assert.equal(hidden.calls.rtDisposed, 1);
  assert.equal(hidden.showcase._rt, null);
  assert.equal(hidden.calls.shadowDisposed, 2);
  assert.equal(hidden.showcase.key.shadow.map, null);
  assert.equal(hidden.showcase.key.shadow.mapPass, null);

  // Hidden early-return with _out > 0 (e.g. chars already empty mid-fade) -> does NOT retire yet
  const fading = createMockShowcase({ mode: null, _out: 0.1, chars: [], lob: null });
  fading.showcase.render();
  assert.equal(fading.calls.renders, 0);
  assert.equal(fading.calls.rtDisposed, 0);
  assert.equal(fading.calls.shadowDisposed, 0);

  // Active mode with setA <= 0 && !ov (e.g. hub before lobby ready) -> does NOT retire
  const activeHub = createMockShowcase({ mode: 'hub', _out: 0, chars: [], lob: { ready: false, set: null, k: 0 } });
  activeHub.showcase.render();
  assert.equal(activeHub.calls.renders, 0);
  assert.equal(activeHub.calls.rtDisposed, 0);
  assert.equal(activeHub.calls.shadowDisposed, 0);

  // Active lobby dissolve (setA > 0) -> renders normally and keeps _rt
  const lobbyDissolve = createMockShowcase({
    mode: null,
    _out: 0,
    lob: { ready: true, set: {}, k: 0.3, bg: new THREE.Color(0x0a0f1c), scene: {}, cam: {} },
  });
  lobbyDissolve.showcase.render();
  assert.ok(lobbyDissolve.calls.renders > 0);
  assert.equal(lobbyDissolve.calls.rtDisposed, 0);
  assert.notEqual(lobbyDissolve.showcase._rt, null);
});
