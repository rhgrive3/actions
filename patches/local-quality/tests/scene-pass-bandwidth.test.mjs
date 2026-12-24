// Tile GPUs load and store a whole target each time it is bound. These tests
// read the order of GL calls made by the composed Three build and passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { replayPaint } from '../../splatoon3/runtime/match-bridge.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SRC = path.join(ROOT, 'inkwave-public');
const composed = rel => adaptBuildSource(rel, fs.readFileSync(path.join(SRC, rel), 'utf8'));
const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');

// The real composed background step, driven with a recording renderer.
async function background() {
  const code = composed('vendor/three/build/three.module.js');
  const start = code.indexOf('function WebGLBackground('), end = code.indexOf('\nfunction WebGLBindingStates(', start);
  assert.ok(start > 0 && end > start);
  return (await import(dataUrl(
    `class Color { getRGB(rgb) { return rgb; } }
const getUnlitUniformColorSpace = () => {}, _rgb = { r: 0, g: 0, b: 0 };
${code.slice(start, end)}
export { WebGLBackground };`))).WebGLBackground;
}
async function renderPass() {
  const code = composed('vendor/three/jsm/postprocessing/RenderPass.js')
    .replace(/import \{[\s\S]*?\} from 'three';/, 'class Color {}')
    .replace(/import \{[\s\S]*?\} from '\.\/Pass\.js';/, 'class Pass { constructor() { this.enabled = true; this.clear = false; this.renderToScreen = false; } }');
  return (await import(dataUrl(code))).RenderPass;
}
async function fusion() {
  const url = new URL('../../../inkwave-public/vendor/three/build/three.module.js', import.meta.url).href;
  const code = fs.readFileSync(path.join(ROOT, 'patches/local-quality/grade-output-fusion.mjs'), 'utf8')
    .replace("from 'three';", `from ${JSON.stringify(url)};`);
  return { ...(await import(dataUrl(code))), THREE: await import(url) };
}

function recorder(log) {
  let target = null;
  const noop = () => {};
  return {
    autoClear: true, autoClearColor: true, autoClearDepth: true, autoClearStencil: true,
    xr: { getEnvironmentBlendMode: () => 'opaque' },
    state: { buffers: { color: { setClear: noop, setMask: noop }, depth: { setTest: noop, setMask: noop } } },
    getRenderTarget: () => target,
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    setRenderTarget(t) { if (t !== target) { target = t; log.push('bind ' + (t?.name ?? 'canvas')); } },
    clear(...a) { log.push('clear ' + (target?.name ?? 'canvas') + ' ' + a.map(Number).join('')); },
  };
}

async function sceneFrame({ slot = true, nested = false } = {}) {
  const log = [], r = recorder(log), Background = await background(), RenderPass = await renderPass();
  const { setupGradeOutputFusion, THREE } = await fusion();
  Object.assign(r, { outputColorSpace: THREE.SRGBColorSpace, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1 });
  const bg = new Background(r, null, r.state, {}, true, false);
  if (!slot) delete r._iwDeferredClearTarget;
  const scene = { isScene: true, background: null }, colour = { name: 'scene' }, shadow = { name: 'shadow' }, other = { name: 'other' };
  r.render = s => {
    const own = r.getRenderTarget();
    r.setRenderTarget(shadow); log.push('draw shadow'); r.setRenderTarget(own);
    if (nested) { r.setRenderTarget(other); r.clear(); bg.render(s); r.setRenderTarget(own); }
    bg.render(s); log.push('draw scene');
  };
  const pass = new RenderPass(scene, {});
  const mat = new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null } }, vertexShader: 'void main(){}',
    fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = c; }' });
  setupGradeOutputFusion({ renderer: r, renderPass: pass, composer: {}, outputPass: { enabled: true },
    grade: { enabled: true, material: mat, uniforms: mat.uniforms, _fsQuad: { material: mat } } });
  assert.ok(pass._iwOrigRender, 'the scene pass is wrapped');
  pass.render(r, null, colour, 0, false);
  assert.equal(pass.clear, true);
  assert.equal(r.autoClear, true);
  if (slot) assert.equal(r._iwDeferredClearTarget, null);
  return log.filter((x, i) => !(x.startsWith('bind') && log[i + 1]?.startsWith('bind')));
}

test('the scene target is cleared once, after the shadow maps, with nothing stored in between', async () => {
  assert.deepEqual(await sceneFrame(), ['bind shadow', 'draw shadow', 'bind scene', 'clear scene 111', 'draw scene']);
});

test('a nested render into another target cannot consume the scene clear', async () => {
  const log = await sceneFrame({ nested: true });
  assert.equal(log.filter(x => x.startsWith('clear scene')).length, 1);
  assert.deepEqual(log.slice(-3), ['bind scene', 'clear scene 111', 'draw scene']);
  assert.equal(log.filter(x => x.startsWith('clear other')).length, 1);
});

test('a Three build without the slot keeps the explicit clear', async () => {
  const log = await sceneFrame({ slot: false });
  assert.deepEqual(log.filter(x => x.startsWith('clear')), ['clear scene 111']);
  assert.ok(log.indexOf('clear scene 111') < log.indexOf('draw shadow'));
});

test('the composed renderer drops canvas depth after its composer', () => {
  assert.match(composed('src/core/renderer.js'), /this\.composer\.render\(\); discardCanvasDepth\(this\.renderer, this\.composer\);/);
});

function paintFixture({ fail = false } = {}) {
  const log = [], r = recorder(log), rt = { name: 'atlas' };
  const paint = {
    renderer: r, rt, quads: 0, level: { faces: [{}] }, dryMesh: { visible: false }, _dryU: { uDry: { value: 0 } },
    _pushQuad() { this.quads++; },
    _drawQuads() {
      if (!this.quads && !this.dryMesh.visible) return;
      const prev = r.getRenderTarget();
      r.setRenderTarget(this.rt);
      log.push(`draw ${this.quads} ${this.dryMesh.visible ? this._dryU.uDry.value : 0}`);
      this.quads = 0;
      r.setRenderTarget(prev);
      if (fail) throw Error('draw failed');
    },
  };
  return { log, r, paint };
}
const quad = [0, ...Array(17).fill(0)];
const ticks = Float64Array.from([...quad, -1, 0, ...quad, ...quad, -1, 0.5, ...quad, -1, 0]);

test('all ticks of one Worker packet are drawn, in order, in one atlas pass', () => {
  const { log, paint } = paintFixture();
  replayPaint(paint, ticks);
  assert.deepEqual(log, ['bind atlas', 'draw 1 0', 'draw 2 0.5', 'draw 1 0', 'bind canvas']);
});

test('the caller target returns after an empty packet or a failed draw', () => {
  const empty = paintFixture();
  replayPaint(empty.paint, new Float64Array(0));
  assert.deepEqual(empty.log, []);
  const bad = paintFixture({ fail: true });
  assert.throws(() => replayPaint(bad.paint, ticks), /draw failed/);
  assert.equal(bad.r.getRenderTarget(), null);
  assert.equal(bad.paint.dryMesh.visible, false);
});

test('the environment frees its PMREM scratch after a bake but keeps the generator usable', () => {
  const code = composed('src/world/environment.js'), at = code.indexOf('  _rebuildEnvMap() {');
  const body = code.slice(code.indexOf('{', at) + 1, code.indexOf('\n  }\n', at));
  let scratch = 0, results = 0;
  const env = { _envRT: null, envMap: null, scene: { environment: null }, _envScene: {}, _pmrem: {
    _pingPongRenderTarget: null,
    fromScene() { this._pingPongRenderTarget ||= { dispose: () => scratch++ }; return { texture: {}, dispose: () => results++ }; },
  } };
  const rebuild = Function(body);
  rebuild.call(env); rebuild.call(env);
  assert.deepEqual([scratch, results], [2, 1]);
  assert.equal(env.scene.environment, env._envRT.texture);
  assert.ok(env._pmrem._pingPongRenderTarget);
});
