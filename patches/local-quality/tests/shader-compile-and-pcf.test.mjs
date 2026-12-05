import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { resolveEffectiveQuality, updateFXQuality } from '../world-quality.mjs';
import { warmScreenFX } from '../../splatoon3/runtime/ui.mjs';

const ROOT = new URL('../../../', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, ROOT), 'utf8');
const composed = (rel) => adaptBuildSource(rel, read('inkwave-public/' + rel));

const between = (src, startMarker, endMarker) => {
  const start = src.indexOf(startMarker);
  const end = src.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `markers not found: ${startMarker} -> ${endMarker}`);
  return src.slice(start, end);
};

test('world-quality updateFXQuality reuses all 5 FX ShaderMaterials, disposes throwaway materials, and rebinds uniforms across consecutive switches', () => {
  let matSeq = 0;
  const makeMat = (kind, uniforms = null) => ({
    id: `${kind}#${++matSeq}`,
    uniforms,
    disposed: 0,
    dispose() { this.disposed++; },
  });
  const makeColor = (r, g, b) => ({
    r, g, b,
    clone() { return makeColor(this.r, this.g, this.b); },
    copy(other) { this.r = other.r; this.g = other.g; this.b = other.b; return this; },
  });

  const throwawayMats = [];
  const root = { removed: [], remove(m) { this.removed.push(m); } };
  const fx = {
    q: 1.0,
    maxChecks: 1100,
    root,
    _dropU: { uSunCol: { value: { r: 1, g: 1, b: 1 } } },
    _ringU: { uTime: { value: 3.5 } },
    _moteU: { uTime: { value: 2.0 }, uCol: { value: makeColor(0.25, 0.5, 0.75) } },
    dCap: 2600,
    dGeo: { disposed: 0, dispose() { this.disposed++; } },
    dMesh: null,
    puffs: null,
    glows: null,
    rings: null,
    motes: null,
    _initDrops(cap) {
      this.dCap = cap;
      this._dropU = { uSunCol: { value: { r: 0, g: 0, b: 0 } } };
      const m = makeMat('drop', this._dropU);
      throwawayMats.push(m);
      this.dGeo = { disposed: 0, dispose() { this.disposed++; } };
      this.dMesh = { material: m };
    },
    _initSprites(capPuff, capGlow) {
      const mp = makeMat('puff');
      const mg = makeMat('glow');
      throwawayMats.push(mp, mg);
      this.puffs = { cap: capPuff, geo: { disposed: 0, dispose() { this.disposed++; } }, mesh: { material: mp } };
      this.glows = { cap: capGlow, geo: { disposed: 0, dispose() { this.disposed++; } }, mesh: { material: mg } };
    },
    _initRings(cap) {
      this._ringU = { uTime: { value: 0 } };
      const mr = makeMat('ring', this._ringU);
      throwawayMats.push(mr);
      this.rings = { cap, geo: { disposed: 0, dispose() { this.disposed++; } }, mesh: { material: mr } };
    },
    _initMotes(count) {
      this._moteU = { uTime: { value: 0 }, uCol: { value: makeColor(1, 1, 1) } };
      const mm = makeMat('mote', this._moteU);
      throwawayMats.push(mm);
      this.motes = { geometry: { instanceCount: count, disposed: 0, dispose() { this.disposed++; } }, material: mm };
    },
  };

  const origDropMat = makeMat('drop-orig', fx._dropU);
  const origPuffMat = makeMat('puff-orig');
  const origGlowMat = makeMat('glow-orig');
  const origRingMat = makeMat('ring-orig', fx._ringU);
  const origMoteMat = makeMat('mote-orig', fx._moteU);
  fx.dMesh = { material: origDropMat };
  fx.puffs = { cap: 520, geo: { disposed: 0, dispose() { this.disposed++; } }, mesh: { material: origPuffMat } };
  fx.glows = { cap: 300, geo: { disposed: 0, dispose() { this.disposed++; } }, mesh: { material: origGlowMat } };
  fx.rings = { cap: 300, geo: { disposed: 0, dispose() { this.disposed++; } }, mesh: { material: origRingMat } };
  fx.motes = { geometry: { instanceCount: 300, disposed: 0, dispose() { this.disposed++; } }, material: origMoteMat };

  // Consecutive quality transitions: 1.0 -> 0.4 -> 0.7 -> 1.0
  for (const mult of [0.4, 0.7, 1.0]) {
    assert.equal(updateFXQuality(fx, mult), true);
    assert.equal(fx.dMesh.material, origDropMat);
    assert.equal(fx.puffs.mesh.material, origPuffMat);
    assert.equal(fx.glows.mesh.material, origGlowMat);
    assert.equal(fx.rings.mesh.material, origRingMat);
    assert.equal(fx.motes.material, origMoteMat);

    // Uniforms stay bound to the surviving reused materials
    assert.equal(fx._dropU, origDropMat.uniforms);
    assert.equal(fx._ringU, origRingMat.uniforms);
    assert.equal(fx._moteU, origMoteMat.uniforms);
    assert.deepEqual(
      { r: fx._moteU.uCol.value.r, g: fx._moteU.uCol.value.g, b: fx._moteU.uCol.value.b },
      { r: 0.25, g: 0.5, b: 0.75 },
      'prevMoteCol restored onto reused mote uniforms',
    );
  }

  for (const orig of [origDropMat, origPuffMat, origGlowMat, origRingMat, origMoteMat]) {
    assert.equal(orig.disposed, 0, `${orig.id} must never be disposed during quality switches`);
  }
  assert.equal(throwawayMats.length, 15, '5 throwaway materials per switch × 3 switches');
  for (const tmp of throwawayMats) {
    assert.equal(tmp.disposed, 1, `throwaway material ${tmp.id} must be disposed exactly once`);
  }
});

test('touch medium shadowSize is capped to 1024 in both world-quality.mjs and composed src/config.js', () => {
  const cfgSource = composed('src/config.js');
  const qBlock = between(cfgSource, 'export const QUALITY = {', 'export function effectiveQuality(');
  const effFn = cfgSource.slice(cfgSource.indexOf('export function effectiveQuality('));
  const evalCfg = vm.runInNewContext(
    qBlock.replace('export const QUALITY', 'const QUALITY') + '\n' +
    effFn.replace('export function effectiveQuality', 'function effectiveQuality') + '\n({ QUALITY, effectiveQuality })',
    {},
  );

  const expectations = [
    ['low',    { touch: false }, 1024],
    ['medium', { touch: false }, 2048],
    ['high',   { touch: false }, 4096],
    ['ultra',  { touch: false }, 4096],
    ['low',    { touch: true, ios: false }, 1024],
    ['medium', { touch: true, ios: false }, 1024],
    ['high',   { touch: true, ios: false }, 2048],
    ['ultra',  { touch: true, ios: false }, 2048],
    ['low',    { touch: true, ios: true },  1024],
    ['medium', { touch: true, ios: true },  1024],
    ['high',   { touch: true, ios: true },  2048],
    ['ultra',  { touch: true, ios: true },  2048],
  ];

  for (const [quality, mobile, expectedShadow] of expectations) {
    const wq = resolveEffectiveQuality({ quality }, mobile);
    const cq = evalCfg.effectiveQuality({ quality }, mobile);
    assert.equal(wq.shadowSize, expectedShadow, `world-quality ${quality} touch=${mobile.touch} ios=${!!mobile.ios}`);
    assert.equal(cq.shadowSize, expectedShadow, `config.js ${quality} touch=${mobile.touch} ios=${!!mobile.ios}`);
    assert.equal(wq.shadowSize, cq.shadowSize, 'world-quality and config.js shadowSize must stay synchronized');
  }
});

test('screenfx.js uses uniform uTaps instead of defines.TAPS + needsUpdate, guards zero-division, and works with warmScreenFX', () => {
  const raw = read('inkwave-public/src/fx/screenfx.js');
  const comp = composed('src/fx/screenfx.js');

  for (const [label, src] of [['raw', raw], ['composed', comp]]) {
    assert.ok(src.includes('uniform int uTaps;'), `${label}: declares uniform int uTaps`);
    assert.ok(src.includes('for (int i = 0; i < 8; i++)'), `${label}: fixed upper-bound loop`);
    assert.ok(src.includes('if (i >= uTaps) break;'), `${label}: dynamic break on uTaps`);
    assert.ok(src.includes('float(max(uTaps - 1, 1))'), `${label}: guards (uTaps - 1) division by zero`);
    assert.ok(src.includes('col /= float(max(uTaps, 1));'), `${label}: guards uTaps division by zero`);
    assert.ok(!src.includes('defines: { TAPS'), `${label}: no TAPS define in ShaderMaterial`);
    assert.ok(!src.includes('this.mat.defines.TAPS'), `${label}: never mutates mat.defines.TAPS`);
    assert.ok(!src.includes('this.mat.needsUpdate = true'), `${label}: never triggers synchronous recompile via mat.needsUpdate`);
    assert.ok(src.includes('uTaps: { value: 8 }'), `${label}: initializes uTaps uniform to 8`);
    assert.ok(src.includes('U.uTaps.value = taps;'), `${label}: updates U.uTaps.value`);

    // Compatibility with queue-visual-continuation-webgl.mjs (#define TAPS 8 prepended)
    const fragStart = src.indexOf('const FRAG = /* glsl */`');
    const fragEnd = src.indexOf('`;', fragStart);
    assert.ok(fragStart > 0 && fragEnd > fragStart);
    const fragBody = src.slice(fragStart + 'const FRAG = /* glsl */`'.length, fragEnd);
    assert.ok(!/\bTAPS\b/.test(fragBody), `${label}: FRAG does not reference TAPS macro so prepended #define TAPS 8 cannot conflict`);
  }

  // Simulate update() tap transitions & warmScreenFX without ShaderMaterial recompile
  const updBody = between(comp, '    const taps = q.particles', 'U.uTaps.value = taps; }') + 'U.uTaps.value = taps; }';
  const stepTaps = new Function('q', 'U', updBody);
  let needsUpdateWrites = 0;
  const fxMock = {
    taps: 8,
    pass: { enabled: false },
    s: { flash: 0 },
    debugHold: 0,
    force: null,
    lens: { droplet() {} },
    mat: {
      set needsUpdate(v) { if (v) needsUpdateWrites++; },
      uniforms: { uTaps: { value: 8 } },
    },
  };
  assert.equal(warmScreenFX(fxMock), true);
  assert.ok(fxMock.debugHold > 0 && fxMock.force.flash > 0);

  for (const [particles, expectedTaps] of [[1.0, 8], [0.7, 6], [0.4, 5], [1.0, 8]]) {
    stepTaps.call(fxMock, { particles }, fxMock.mat.uniforms);
    assert.equal(fxMock.taps, expectedTaps);
    assert.equal(fxMock.mat.uniforms.uTaps.value, expectedTaps);
  }
  assert.equal(needsUpdateWrites, 0, 'quality tap transitions never set mat.needsUpdate = true');
});

test('composed renderer.js reuses composer for whitelisted non-pipeline quality keys and rebuilds on pipeline/unknown/size changes', () => {
  const renderSource = composed('src/core/renderer.js');
  const applySrc = between(renderSource, '  applySettings(settings) {', '  // Dynamic resolution');
  const env = { window: { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 2 }, effectiveQuality: (s) => s.q };
  const applySettings = vm.runInNewContext('({' + applySrc + '}).applySettings', env);

  const baseQ = {
    pixelRatio: 1.0,
    shadowSize: 2048,
    particles: 0.7,
    paintAtlas: 2048,
    reflectionScale: 0.28,
    reflectionInterval: 1,
    reflectionActors: false,
    msaa: 0,
    bloom: false,
    ao: false,
  };

  function makeOwner(initialQ, { withSetSize = true } = {}) {
    const counts = { build: 0, ratio: 0, compRatio: 0, compSize: 0, traverse: 0 };
    const composer = {
      setPixelRatio(v) { counts.compRatio++; owner.compPR = v; },
      ...(withSetSize ? { setSize(w, h) { counts.compSize++; owner.compSize = [w, h]; } } : {}),
    };
    const owner = {
      q: initialQ,
      mobile: { touch: true, ios: false },
      dynScale: 0.8,
      _w: 1280,
      _h: 720,
      _contextLost: false,
      renderer: {
        shadowMap: { enabled: true },
        setPixelRatio(v) { counts.ratio++; owner.pr = v; },
      },
      composer,
      bloom: null,
      scene: { traverse() { counts.traverse++; } },
      _fxaaTexel(w, h, pr) { owner.texel = [w, h, pr]; },
      _buildComposer() { counts.build++; },
    };
    return { owner, counts };
  }

  // Touch medium -> high (differs only in whitelisted keys: pixelRatio, shadowSize, particles, reflectionScale, etc.)
  const touchMedium = { ...baseQ, pixelRatio: 1.0, shadowSize: 1024, particles: 0.7, reflectionScale: 0.2 };
  const touchHigh = { ...baseQ, pixelRatio: 1.35, shadowSize: 2048, particles: 0.7, reflectionScale: 0.2 };
  const touchLow = { ...baseQ, pixelRatio: 0.75, shadowSize: 1024, particles: 0.4, paintAtlas: 2048, reflectionScale: 0, reflectionInterval: 2, reflectionActors: false };

  for (const next of [touchHigh, touchLow]) {
    const { owner, counts } = makeOwner(touchMedium, { withSetSize: true });
    applySettings.call(owner, { q: next, shadows: true, bloom: false });
    assert.equal(counts.build, 0, 'whitelisted keys reuse composer without _buildComposer');
    assert.equal(counts.ratio, 1);
    assert.equal(counts.compRatio, 1);
    assert.equal(counts.compSize, 1);
    assert.deepEqual(owner.compSize, [1280, 720]);
    assert.equal(counts.traverse, 0);
  }

  // Optional chaining compatibility when mock composer lacks setSize
  {
    const { owner, counts } = makeOwner(touchMedium, { withSetSize: false });
    applySettings.call(owner, { q: touchHigh, shadows: true, bloom: false });
    assert.equal(counts.build, 0);
    assert.equal(counts.compSize, 0);
  }

  // Non-whitelisted pipeline changes, unknown key, size mismatch, context lost, shadow change must rebuild
  const mustRebuild = [
    { next: { ...touchMedium, ao: true }, patch: {} },
    { next: { ...touchMedium, msaa: 2 }, patch: {} },
    { next: { ...touchMedium, bloom: true }, patch: {} },
    { next: { ...touchMedium, unknownKey: 1 }, patch: {} },
    { next: touchHigh, patch: { _w: 800 } },
    { next: touchHigh, patch: { _contextLost: true } },
    { next: touchHigh, patch: { composer: null } },
  ];
  for (const { next, patch } of mustRebuild) {
    const { owner, counts } = makeOwner(touchMedium);
    Object.assign(owner, patch);
    applySettings.call(owner, { q: next, shadows: true, bloom: false });
    assert.equal(counts.build, 1, `expected rebuild for ${JSON.stringify(Object.keys(patch).length ? patch : next)}`);
  }
});

test('composed renderer.js replaces 9-tap PCF loop with noise-free 5-tap star PCF (weights 0.28 + 4 * 0.18 = 1.0)', () => {
  const renderSource = composed('src/core/renderer.js');
  const patchFnSrc = between(renderSource, '(function patchShadowFilter() {', 'export class Renderer {');

  const stockChunk = `
    #if defined( SHADOWMAP_TYPE_PCF )
      shadow = (
        texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 0, 5, phi ) * radius, shadowCoord.z ) ) +
        texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 1, 5, phi ) * radius, shadowCoord.z ) ) +
        texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 2, 5, phi ) * radius, shadowCoord.z ) ) +
        texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 3, 5, phi ) * radius, shadowCoord.z ) ) +
        texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 4, 5, phi ) * radius, shadowCoord.z ) )
      ) * 0.2;
    #endif
  `;

  const THREE = { ShaderChunk: { shadowmap_pars_fragment: stockChunk } };
  const warnings = [];
  vm.runInNewContext(patchFnSrc, { THREE, console: { warn: (m) => warnings.push(m) } });

  assert.equal(warnings.length, 0, 'patchShadowFilter matched stock PCF chunk without warnings');
  const patched = THREE.ShaderChunk.shadowmap_pars_fragment;
  assert.ok(!patched.includes('vogelDiskSample'), 'stock noisy Vogel disk removed');
  assert.ok(!patched.includes('for ( int sx = -1'), 'legacy 9-tap loop removed');
  assert.ok(!patched.includes('1.0 / 9.0'), 'legacy 1/9 normalization removed');

  const fetches = patched.match(/texture\(\s*shadowMap\s*,/g) || [];
  assert.equal(fetches.length, 5, 'exactly 5 shadowMap bilinear fetches');
  assert.ok(patched.includes('vec3( shadowCoord.xy, shadowCoord.z ) ) * 0.28'));
  assert.ok(patched.includes('vec2( -ts.x, -ts.y )'));
  assert.ok(patched.includes('vec2(  ts.x, -ts.y )'));
  assert.ok(patched.includes('vec2( -ts.x,  ts.y )'));
  assert.ok(patched.includes('vec2(  ts.x,  ts.y )'));

  const shadowExpr = patched.slice(patched.indexOf('shadow ='));
  const weights = [...shadowExpr.matchAll(/\*\s*(0\.\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(weights, [0.28, 0.18, 0.18, 0.18, 0.18]);
  const sum = weights.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1.0) < 1e-9, `PCF weights must sum to 1.0, got ${sum}`);
});
