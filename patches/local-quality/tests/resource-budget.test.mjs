import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { resourceFixture } from './resource-fixture.mjs';
import { cachePortrait, clearPortraitCache, portraitPixels, PORTRAIT_PIXELS, reflectionDue } from '../resource-budget.mjs';
import { adaptQualitySource, qualityIdentity } from '../adapter.mjs';
const ROOT = new URL('../../../', import.meta.url);
const canvas = (size = 224) => ({ width: size, height: size, getContext: () => ({ drawImage(src) { this.copied = [src.width, src.height]; } }) });
let api;
test.before(async () => { api = await resourceFixture({ globals: { document: { createElement: () => canvas() } } }); });

test('10000 attract splats retain zero history; normal match timestamps/references survive until disposal', () => {
  const { Match, G } = api;
  const attract = new Match({ attract: true, duration: 99999 }), normal = new Match({ duration: 90 });
  const victim = {}, attacker = {}, event = { victim, attacker, cause: 'main' };
  for (let i = 0; i < 10000; i++) { attract.time--; attract._onSplatted(event); }
  assert.equal(attract.events.length, 0);
  normal.time = 85; normal._onSplatted(event);
  assert.equal(normal.events.length, 1); assert.equal(normal.events[0].t, 5);
  assert.equal(normal.events[0].victim, victim); assert.equal(normal.events[0].attacker, attacker);
  normal.dispose(); assert.equal(normal.events.length, 0); assert.equal(G.local, null);
});

test('mixed portrait sizes obey pixel and entry ceilings; eviction releases only cached source storage', () => {
  for (const touch of [true, false]) {
    const owner = { _pcache: new Map(), mode: 'locker' }, first = canvas();
    cachePortrait(owner, 'first', first, touch, 0);
    for (let i = 0; i < 1000; i++) {
      cachePortrait(owner, 'style-' + i, canvas(i % 2 ? 224 : 176), touch, 0);
      assert.ok(portraitPixels(owner._pcache) <= PORTRAIT_PIXELS[touch ? 'touch' : 'desktop']);
      assert.ok(owner._pcache.size <= 96);
    }
    assert.equal(first.width, 0); assert.equal(first.height, 0);
    const huge = canvas(4096);
    assert.equal(cachePortrait(owner, 'oversize', huge, touch, 0), false);
    assert.equal(huge.width, 4096, 'caller still needs the uncached source for UI copies');
    clearPortraitCache(owner); assert.equal(portraitPixels(owner._pcache), 0);
    assert.equal(cachePortrait(owner, 'old-epoch', canvas(), touch, 0), false);
  }
});

test('native portrait request/cache hit/cancel and late readbacks retain independent current-style copies', async () => {
  const { Showcase, G, THREE } = api; G.game = { mobile: { touch: true } };
  const sc = Object.create(Showcase.prototype);
  Object.assign(sc, { mode: 'locker', _warmState: 'done', _pq: [], _pcache: new Map(), _c2: new THREE.Color(), color: new THREE.Color('orange'), chars: [] });
  let renders = 0, resolve, delivered;
  sc._renderPortrait = () => { renders++; return new Promise(r => { resolve = r; }); };
  const req = { style: { hair: 1 }, size: 224 };
  const canceled = sc.portrait(req, () => assert.fail('canceled callback')); canceled.cancel(); sc._portraitStep(); assert.equal(renders, 0);
  sc.portrait(req, cv => { delivered = cv; }); sc._portraitStep(); const source = canvas(); resolve(source); await Promise.resolve();
  assert.notEqual(delivered, source); assert.equal(delivered.width, 224); assert.equal(sc._pcache.size, 1);
  let hit; sc.portrait(req, cv => { hit = cv; }); assert.equal(renders, 1); assert.notEqual(hit, source);
  sc.portrait({ ...req, style: { hair: 2 } }, cv => { delivered = cv; }); sc._portraitStep();
  sc.hide(); assert.equal(source.width, 0); assert.equal(hit.width, 224, 'visible copy is not invalidated');
  sc.mode = 'locker'; const late = canvas(); resolve(late); await Promise.resolve();
  assert.equal(sc._pcache.size, 0, 'old session cannot repopulate after hide/reopen');
  assert.equal(late.width, 0); assert.equal(delivered.width, 224);
});

test('effective quality preserves desktop and explicitly reduces touch reflection size/cadence/actors', () => {
  const { effectiveQuality } = api;
  for (const [quality, scale] of [['low', 0], ['medium', .28], ['high', .4], ['ultra', .5]]) {
    const desktop = effectiveQuality({ quality }, {}), mobile = effectiveQuality({ quality }, { touch: true, ios: true });
    assert.equal(desktop.reflectionScale, scale); assert.equal(desktop.reflectionInterval, 1);
    assert.equal(desktop.reflectionActors, quality === 'ultra');
    assert.equal(mobile.reflectionScale, Math.min(scale, .2)); assert.equal(mobile.reflectionInterval, 2); assert.equal(mobile.reflectionActors, false);
    assert.equal(mobile, effectiveQuality({ quality }, { touch: true, ios: true }));
  }
});

test('reflection cadence forces quality/resize/re-enable/clock-reset updates without stale matrix edits', () => {
  const p = { reflectionInterval: 2, reflectionActors: false }, e = { _frameId: 0, U: { uReflOn: { value: 0 } } };
  assert.ok(reflectionDue(e, p, 200, 100, .2));
  e._reflRT = { width: 200, height: 100 }; e._reflPolicy = e._reflPendingPolicy; e._reflRenderedFrame = 0; e.U.uReflOn.value = 1;
  e._frameId = 1; assert.equal(reflectionDue(e, p, 200, 100, .2), false);
  e._frameId = 2; assert.ok(reflectionDue(e, p, 200, 100, .2));
  e._frameId = 1; assert.ok(reflectionDue(e, p, 202, 100, .2)); assert.ok(reflectionDue(e, p, 200, 100, .28));
  e.U.uReflOn.value = 0; assert.ok(reflectionDue(e, p, 200, 100, .2));
  e.U.uReflOn.value = 1; e._frameId = -1; assert.ok(reflectionDue(e, p, 200, 100, .2));
});

test('native water reflection consumes renderer limits while ordinary stages retain their preset', () => {
  const { Environment, G, THREE } = api;
  const saved = { game: G.game, level: G.level, settings: G.settings };
  const stop = new Error('reflection became due');
  const renderer = { getDrawingBufferSize(out) { out.set(1000, 500); } };
  const camera = new THREE.PerspectiveCamera(); camera.position.y = 12; camera.updateMatrixWorld();
  function environment(width, height, policy) {
    const env = Object.create(Environment.prototype);
    Object.assign(env, { _marina: true, reflections: true, _frameId: 1,
      U: { uReflOn: { value: 1 } }, _reflRT: { width, height },
      _reflRenderedFrame: 0, _reflPolicy: policy });
    Object.defineProperty(env, '_reflCam', { get() { throw stop; } });
    return env;
  }
  try {
    G.settings = { quality: 'high' };
    G.game = { mobile: { touch: true, ios: true }, R: { q: {
      reflectionScale: .1, reflectionInterval: 4, reflectionActors: false,
    } } };
    G.level = { native: true };
    const native = environment(100, 64, '0.1:4:false');
    native._renderReflection(renderer, {}, camera);
    native._frameId = 4;
    assert.throws(() => native._renderReflection(renderer, {}, camera), e => e === stop);
    assert.equal(native._reflPendingPolicy, '0.1:4:false');
    G.level = { native: false };
    const ordinary = environment(200, 100, '0.2:2:false');
    ordinary._renderReflection(renderer, {}, camera);
    ordinary._frameId = 2;
    assert.throws(() => ordinary._renderReflection(renderer, {}, camera), e => e === stop);
    assert.equal(ordinary._reflPendingPolicy, '0.2:2:false');
  } finally {
    Object.assign(G, saved);
  }
});

test('all five native resource connections compose strictly and new runtime files enter build identity', () => {
  for (const file of ['src/game/match.js', 'src/game/showcase.js', 'src/config.js', 'src/world/environment.js', 'src/core/shadowcache.js']) {
    const native = fs.readFileSync(new URL('inkwave-public/' + file, ROOT), 'utf8');
    const out = adaptQualitySource(file, native); assert.notEqual(out, native);
    assert.throws(() => adaptQualitySource(file, out), /quality patch conflict/);
  }
  const identity = qualityIdentity();
  for (const file of ['resource-adapter.mjs', 'resource-budget.mjs', 'depth-cache.mjs']) assert.match(identity[file], /^[a-f0-9]{64}$/);
});

test('portrait callback navigation cannot invalidate the source before remaining UI copies', async () => {
  const { Showcase, G, THREE } = api; G.game = { mobile: { touch: true } };
  const sc = Object.create(Showcase.prototype);
  Object.assign(sc, { mode: 'locker', _warmState: 'done', _pq: [], _pcache: new Map(), _c2: new THREE.Color(), color: new THREE.Color(), chars: [] });
  sc._renderPortrait = () => Promise.resolve(canvas());
  const sizes = [], req = { style: { hair: 0 } };
  sc.portrait(req, cv => { sizes.push(cv.width); sc.hide(); }); sc.portrait(req, cv => sizes.push(cv.width));
  sc._portraitStep(); await Promise.resolve(); assert.deepEqual(sizes, [224, 224]); assert.equal(sc._pcache.size, 0);
});

test('diagnostics distinguish first registration, shared draws and disposal without retaining objects', async () => {
  const { estimateGpuMemory } = await import('../gpu-memory-estimate.mjs');
  const rel = 'vendor/three/build/three.module.js';
  const code = adaptQualitySource(rel, fs.readFileSync(new URL('inkwave-public/' + rel, ROOT), 'utf8'));
  const native = code.slice(code.indexOf('function WebGLGeometries('), code.indexOf('function WebGLIndexedBufferRenderer('));
  const info = { memory: { geometries: 0 } };
  const cache = new Function(native + ';return WebGLGeometries')()({}, { remove() {} }, info, { releaseStatesOfGeometry() {} });
  const snapshot = () => estimateGpuMemory({}, { renderer: { info } }).geometryRegistrations;
  const volumes = new api.THREE.BufferGeometry(), gear = new api.THREE.BufferGeometry();
  gear.userData.s3Shared = true;
  cache.get({ name: 'InkVolume:roller:0:0' }, volumes);
  cache.get({ name: 'InkVolume:roller:0:0:fringe' }, volumes);
  cache.get({}, gear);
  const before = snapshot();
  gear.dispose();
  assert.equal(info.memory.geometries, 1);
  assert.deepEqual(before, { roller: 1, sharedModel: 1, swim: 0, character: 0, other: 0, disposed: 0 });
  assert.equal(snapshot().disposed, 1);
  volumes.dispose();
  assert.equal(snapshot().disposed, 2);
});

test('a linked program lets go of its shaders, after their logs were read', async () => {
  const rel = 'vendor/three/build/three.module.js', base = new URL('inkwave-public/vendor/three/build/', ROOT);
  const code = adaptQualitySource(rel, fs.readFileSync(new URL('three.module.js', base), 'utf8')).replaceAll("'./three.core.js'", `'${new URL('three.core.js', base).href}'`);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'iw-three-')), 'three.mjs');
  fs.writeFileSync(file, code + '\nexport { WebGLProgram as TestProgram };');
  const { TestProgram } = await import(url.pathToFileURL(file).href), calls = [];
  let serial = 0;
  const gl = new Proxy({ createProgram: () => 'program', createShader: () => 'shader' + serial++, getProgramParameter: () => 0,
    getProgramInfoLog: () => '', getShaderInfoLog: s => (calls.push(['log', s]), '') }, { get: (o, k) => /^[A-Z_]+$/.test(k) ? k : (...a) => {
      if (/^(attach|detach|delete|link)/.test(k)) calls.push([k, ...a]);
      return o[k]?.(...a);
    } });
  const program = new TestProgram({ getContext: () => gl, debug: { checkShaderErrors: true } }, 'key', { isRawShaderMaterial: true, defines: {}, glslVersion: null,
    vertexShader: 'void main(){}', fragmentShader: 'void main(){}', shaderType: 'Test' }, {});
  assert.deepEqual(calls.splice(0), [['attachShader', 'program', 'shader0'], ['attachShader', 'program', 'shader1'], ['linkProgram', 'program']]);
  assert.equal(program.vertexShader, 'shader0');
  program.getUniforms(); program.getUniforms();
  assert.deepEqual([program.vertexShader, program.fragmentShader], [null, null]);
  assert.deepEqual(calls, [['log', 'shader0'], ['log', 'shader1'], ['detachShader', 'program', 'shader0'], ['detachShader', 'program', 'shader1'],
    ['deleteShader', 'shader0'], ['deleteShader', 'shader1']]);
});

test('one pass over the light counts gives the text of the thirteen passes', () => {
  const rel = 'vendor/three/build/three.module.js', source = fs.readFileSync(new URL('inkwave-public/' + rel, ROOT), 'utf8');
  const build = code => Function(code.slice(code.indexOf('function replaceLightNums('), code.indexOf('function replaceClippingPlaneNums(')) + 'return replaceLightNums;')();
  const before = build(source), after = build(adaptQualitySource(rel, source));
  const names = ['Sun', 'Dir', 'Spot', 'RectArea', 'Point', 'Hemi'].map(n => `num${n}Lights`)
    .concat(['Sun', 'Dir', 'Spot', 'Point'].map(n => `num${n}LightShadows`), 'numSpotLightMaps', 'numSpotLightShadowsWithMaps');
  const all = source.match(/\bNUM_\w+/g).join(' ') + ' xNUM_SPOT_LIGHT_SHADOWS_WITH_MAPSx NUM_SPOT_LIGHT_SHADOWS2 ';
  for (const parameters of [{}, Object.fromEntries(names.map((n, i) => [n, i + 1])), { numDirLights: 1, numHemiLights: 1 }])
    for (const text of [all, source]) assert.equal(after(text, parameters), before(text, parameters));
  assert.ok(!/NUM_\w+_LIGHT/.test(after(all, {})));
});

test('merging vertices by numbers gives the geometry of the string keys', async () => {
  const rel = 'vendor/three/jsm/utils/BufferGeometryUtils.js', source = fs.readFileSync(new URL('inkwave-public/' + rel, ROOT), 'utf8');
  const three = new URL('inkwave-public/vendor/three/build/three.module.js', ROOT).href, T = await import(three);
  const load = code => import('data:text/javascript,' + encodeURIComponent(code.replace("from 'three'", `from '${three}'`)));
  const before = await load(source), after = await load(adaptQualitySource(rel, source));
  let seed = 7; const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const read = g => ({ name: g.name, type: g.type, userData: g.userData, groups: g.groups, drawRange: g.drawRange, sphere: g.boundingSphere, box: g.boundingBox,
    parameters: g.parameters, index: g.index && [g.index.constructor.name, [...g.index.array]],
    attributes: Object.entries(g.attributes).map(([name, a]) => [name, a.constructor.name, a.itemSize, a.normalized, a.array.constructor.name, a.count, Buffer.from(a.array.buffer).toString('hex')]) });
  const cases = [new T.TorusKnotGeometry(1, .3, 40, 8), new T.SphereGeometry(1, 9, 7), new T.BoxGeometry(1, 2, 3).toNonIndexed(), new T.BoxGeometry(1, 2, 3)];
  for (let n = 0; n < 12; n++) {
    const g = new T.BufferGeometry(), count = 300;
    const near = Float32Array.from({ length: count * 3 }, () => Math.round(random() * 4 - 2) + (random() - .5) * 2e-4);
    [NaN, Infinity, -Infinity, -0, 1e30, -1e30, 5e9].forEach((v, i) => { near[i * 7] = near[i * 7 + 90] = v; });
    g.setAttribute('position', new T.Float32BufferAttribute(near, 3));
    g.setAttribute('skinIndex', new T.BufferAttribute(Uint16Array.from({ length: count * 4 }, (_, i) => i % 4 ? 0 : random() * 3), 4));
    if (n % 4 === 3) g.setAttribute('color', new T.BufferAttribute(Uint8Array.from({ length: count * 3 }, () => random() * 2), 3, true));
    if (n % 2) g.setIndex(Array.from({ length: 900 }, () => Math.floor(random() * count)));
    if (n % 3) { g.addGroup(0, 30, 1); g.setDrawRange(3, 60); g.computeBoundingBox(); }
    g.name = 'case' + n; g.userData = { n };
    cases.push(g);
  }
  for (const g of cases) for (const tolerance of [undefined, 1e-3, .5, 0])
    assert.deepEqual(read(after.mergeVertices(g, tolerance)), read(before.mergeVertices(g, tolerance)), g.name + tolerance);
});
