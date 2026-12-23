import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { reflectionDue } from '../resource-budget.mjs';

const rawEnv = fs.readFileSync(
  new URL('../../../inkwave-public/src/world/environment.js', import.meta.url),
  'utf8',
);
const composedEnv = adaptBuildSource('src/world/environment.js', rawEnv);

function extractMethod(source, name, indent = '  ') {
  const start = source.indexOf(indent + name + '(');
  assert.ok(start >= 0, `method ${name} not found`);
  const end = source.indexOf('\n' + indent + '}', start);
  assert.ok(end > start, `method end for ${name} not found`);
  return source.slice(start, end + indent.length + 2).trim();
}

test('prepareReflection updates world matrices before invoking _renderReflection and respects all guards', () => {
  const prepareReflection = new Function(
    'return function ' + extractMethod(composedEnv, 'prepareReflection'),
  )();

  const order = [];
  const renderer = { id: 'renderer' };
  const scene = { updateMatrixWorld() { order.push('scene.updateMatrixWorld'); } };
  const camera = { updateMatrixWorld() { order.push('camera.updateMatrixWorld'); } };

  const env = {
    _marina: true,
    sea: { visible: true },
    _renderReflection(r, s, c) {
      order.push('renderReflection');
      assert.equal(r, renderer);
      assert.equal(s, scene);
      assert.equal(c, camera);
    },
  };

  prepareReflection.call(env, renderer, scene, camera);
  assert.deepEqual(order, [
    'camera.updateMatrixWorld',
    'scene.updateMatrixWorld',
    'renderReflection',
  ]);

  const blockedCases = [
    [{ _marina: false, sea: { visible: true } }, renderer, scene, camera],
    [{ _marina: true, sea: null }, renderer, scene, camera],
    [{ _marina: true, sea: { visible: false } }, renderer, scene, camera],
    [{ _marina: true, sea: { visible: true } }, null, scene, camera],
    [{ _marina: true, sea: { visible: true } }, renderer, null, camera],
    [{ _marina: true, sea: { visible: true } }, renderer, scene, null],
  ];

  for (const [partialEnv, r, s, c] of blockedCases) {
    let called = 0;
    const guardedCamera = c ? { updateMatrixWorld() { called++; } } : c;
    const guardedScene = s ? { updateMatrixWorld() { called++; } } : s;
    const target = {
      ...partialEnv,
      _renderReflection() { called++; },
    };
    prepareReflection.call(target, r, guardedScene, guardedCamera);
    assert.equal(called, 0);
  }
});

test('prepareReflection deduplicates same-frame sea.onBeforeRender via _reflFrame and re-renders next frame', () => {
  const prepareSrc = extractMethod(composedEnv, 'prepareReflection');
  const outsideSrc = extractMethod(composedEnv, '_iwSeaOutsideView');
  const reflPrefix =
    extractMethod(composedEnv, '_renderReflection').split('    if (!this._reflRT) {')[0] +
    '    this._renderCount++;\n  }';

  const EnvStub = new Function(
    'THREE',
    'G',
    'WATER_Y',
    '_rv',
    '_rv2',
    'effectiveQuality',
    'reflectionDue',
    `return class {\n  ${prepareSrc}\n  ${outsideSrc}\n  ${reflPrefix}\n};`,
  )(
    THREE,
    { settings: { quality: 'high' }, level: null, game: null },
    -1.6,
    [new THREE.Vector3()],
    new THREE.Vector2(),
    () => ({ reflectionScale: 0.4 }),
    () => true,
  );

  const env = new EnvStub();
  env._marina = true;
  env.reflections = true;
  env._frameId = 1;
  env._renderCount = 0;
  env.U = { uReflOn: { value: 0 } };
  env.sea = new THREE.Mesh();
  env.sea.position.y = -1.6;
  env.sea.visible = true;
  env.sea.updateMatrixWorld(true);

  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
  camera.position.set(0, 4, 10);
  camera.lookAt(0, -1.6, 0);

  const scene = new THREE.Scene();
  const renderer = {
    getDrawingBufferSize(out) { return out.set(1280, 720); },
  };

  // Pre-RenderPass call updates matrices and renders reflection for frame 1.
  env.prepareReflection(renderer, scene, camera);
  assert.equal(env._renderCount, 1);
  assert.equal(env._reflFrame, 1);

  // Subsequent sea.onBeforeRender in the same frame is skipped automatically.
  env._renderReflection(renderer, scene, camera);
  assert.equal(env._renderCount, 1);

  // Next frame renders again.
  env._frameId = 2;
  env.prepareReflection(renderer, scene, camera);
  assert.equal(env._renderCount, 2);
  assert.equal(env._reflFrame, 2);
});

test('_bakeClouds flushes GL context after each strip on touch mobile and skips flush on desktop or missing G', () => {
  const bakeSrc = extractMethod(composedEnv, '_bakeClouds');
  const makeBakeWithG = (G) =>
    new Function('THREE', 'G', 'lin', 'return function ' + bakeSrc)(
      THREE,
      G,
      () => new THREE.Color(),
    );
  const makeBakeWithoutG = () =>
    new Function('THREE', 'lin', 'return function ' + bakeSrc)(
      THREE,
      () => new THREE.Color(),
    );

  const runBake = (bakeFn, { hasContext = true, hasFlush = true, failStrip = -1 } = {}) => {
    const events = [];
    const originalRT = { id: 'orig' };
    const clearColor = new THREE.Color(0.25, 0.5, 0.75);
    const rt = {
      width: 512,
      height: 160,
      scissorTest: false,
      scissor: new THREE.Vector4(0, 0, 512, 160),
    };
    let currentRT = originalRT;
    let currentAlpha = 0.6;
    let stripIdx = 0;
    const currentColor = clearColor.clone();

    const gl = hasFlush ? { flush() { events.push('flush'); } } : {};
    const renderer = {
      autoClear: true,
      xr: { enabled: true },
      getRenderTarget: () => currentRT,
      setRenderTarget: (t) => { currentRT = t; },
      getClearColor: (out) => out.copy(currentColor),
      getClearAlpha: () => currentAlpha,
      setClearColor: (c, a) => { currentColor.set(c); currentAlpha = a; },
      clear() {},
      render() {
        if (stripIdx++ === failStrip) throw new Error('strip-fail');
        events.push('render');
      },
      ...(hasContext ? { getContext: () => gl } : {}),
    };

    const env = {
      renderer,
      _cloudRT: rt,
      _cloudMat: { uniforms: { uSunCol: { value: new THREE.Color() }, uCov: {}, uSeed: {} } },
    };

    if (failStrip >= 0) {
      assert.throws(() => bakeFn.call(env, {}), /strip-fail/);
    } else {
      bakeFn.call(env, {});
    }

    assert.equal(currentRT, originalRT);
    assert.equal(renderer.autoClear, true);
    assert.equal(renderer.xr.enabled, true);
    assert.deepEqual(currentColor, clearColor);
    assert.equal(currentAlpha, 0.6);
    assert.equal(rt.scissorTest, false);
    assert.deepEqual(rt.scissor, new THREE.Vector4(0, 0, 512, 160));
    return events;
  };

  // Touch mobile: 10 interleaved render -> flush pairs.
  const touchEvents = runBake(makeBakeWithG({ mobile: { touch: true } }));
  assert.equal(touchEvents.length, 20);
  for (let i = 0; i < 20; i += 2) {
    assert.equal(touchEvents[i], 'render');
    assert.equal(touchEvents[i + 1], 'flush');
  }

  // Touch mobile with missing getContext / missing flush: safe no-op.
  assert.equal(
    runBake(makeBakeWithG({ mobile: { touch: true } }), { hasContext: false }).filter((e) => e === 'render').length,
    10,
  );
  assert.equal(
    runBake(makeBakeWithG({ mobile: { touch: true } }), { hasFlush: false }).filter((e) => e === 'render').length,
    10,
  );

  // Non-touch desktop: 10 renders, 0 flushes.
  const desktopEvents = runBake(makeBakeWithG({ mobile: { touch: false } }));
  assert.equal(desktopEvents.filter((e) => e === 'render').length, 10);
  assert.equal(desktopEvents.filter((e) => e === 'flush').length, 0);

  // Undefined G (isolated test harness compatibility): 10 renders, 0 flushes.
  const noGEvents = runBake(makeBakeWithoutG());
  assert.equal(noGEvents.filter((e) => e === 'render').length, 10);
  assert.equal(noGEvents.filter((e) => e === 'flush').length, 0);

  // Strip failure on touch mobile still restores renderer state cleanly.
  const failEvents = runBake(makeBakeWithG({ mobile: { touch: true } }), { failStrip: 4 });
  assert.equal(failEvents.filter((e) => e === 'render').length, 4);
  assert.equal(failEvents.filter((e) => e === 'flush').length, 4);
});

test('standard marina traverses the scene only on due draws and preserves reflection state', () => {
  const G = { settings: {}, level: null, game: null, actors: [] };
  const policy = { reflectionScale: 0, reflectionInterval: 4, reflectionActors: true };
  const methods = ['prepareReflection', '_iwSeaOutsideView', '_renderReflection']
    .map(name => extractMethod(composedEnv, name)).join('\n');
  const Env = new Function('THREE','G','WATER_Y','_rv','_rv2','_rPlane','_rv4','_rCol','effectiveQuality','reflectionDue',
    'return class {\n' + methods + '\n};')(THREE,G,-1.6,
    Array.from({ length: 4 }, () => new THREE.Vector3()),new THREE.Vector2(),
    new THREE.Plane(),[new THREE.Vector4(),new THREE.Vector4()],new THREE.Color(),() => policy,reflectionDue);
  const scene = new THREE.Scene(), root = new THREE.Group(), sea = new THREE.Mesh(), prop = new THREE.Group();
  scene.add(root, prop); root.add(sea); sea.position.y = -1.6;
  const env = new Env();
  Object.assign(env, { _marina: true, reflections: true, sea, U: {
    uReflOn: { value: 0 }, uReflTex: { value: null }, uReflMat: { value: new THREE.Matrix4() },
  } });
  let visits = 0, draws = 0, width = 800, target = null, alpha = .5, stockUpdatesWorld = false;
  const clear = new THREE.Color(0x123456), originalUpdate = prop.updateMatrixWorld;
  prop.updateMatrixWorld = function (...args) { visits++; return originalUpdate.apply(this,args); };
  const cam = new THREE.PerspectiveCamera(60,1,.1,500);
  cam.position.set(0,4,10); cam.lookAt(0,-1.6,0);
  const renderer = {
    xr: { enabled: true }, shadowMap: { autoUpdate: true, needsUpdate: true },
    getDrawingBufferSize(out) { return out.set(width,600); },
    getRenderTarget() { return target; }, setRenderTarget(next) { target=next; },
    getClearColor(out) { return out.copy(clear); }, getClearAlpha() { return alpha; },
    setClearColor(color, a) { clear.set(color); alpha=a; }, clear() {},
    render(s, reflectionCamera) {
      draws++;
      assert.equal(s,scene); assert.equal(sea.visible,false);
      if (stockUpdatesWorld && s.matrixWorldAutoUpdate) s.updateMatrixWorld();
      assert.ok(reflectionCamera.projectionMatrix.elements.every(Number.isFinite));
      assert.equal(prop.matrixWorld.elements[13],prop.position.y,'due render sees refreshed props');
    },
  };
  const frame = (id, want) => {
    env._frameId=id; visits=draws=0; env.prepareReflection(renderer,scene,cam);
    assert.deepEqual([visits,draws],want,'matrix traversal and draw counts at frame '+id);
    assert.equal(target,null); assert.equal(sea.visible,true);
    assert.equal(renderer.xr.enabled,true); assert.equal(renderer.shadowMap.autoUpdate,true); assert.equal(alpha,.5);
  };
  frame(1,[0,0]);
  policy.reflectionScale=.4; frame(2,[1,1]);
  const oldMat=env.U.uReflMat.value.clone(), oldTex=env.U.uReflTex.value;
  prop.position.y=4; frame(3,[0,0]);
  assert.deepEqual(env.U.uReflMat.value.elements,oldMat.elements);
  assert.equal(env.U.uReflTex.value,oldTex);
  width=1000; frame(4,[1,1]); assert.equal(env._reflRT.width,400);
  cam.position.y=-2; frame(5,[0,0]); assert.equal(env.U.uReflOn.value,0);
  cam.position.y=4; cam.rotation.x=Math.PI/2; frame(6,[0,0]);
  scene.matrixAutoUpdate=false; frame(7,[1,0]);

  // The stock WebGL path, unlike the preceding custom renderer, refreshes the
  // exact same scene before its draw hooks. It must not walk the scene twice.
  cam.rotation.x = -.3;
  scene.matrixAutoUpdate = true;
  Object.assign(env, { renderer, scene });
  stockUpdatesWorld = true;
  renderer._iwUpdatesPlanarReflectionWorld = () => true;
  prop.position.y = 7;
  width = 1050; frame(8,[2,1]); // even a stock renderer keeps the original path by default
  env._iwNativeReflectionMatrix = true;
  width = 1100; frame(9,[1,1]);
  frame(10,[0,0]); // cadence still suppresses both the render and the update

  renderer._iwUpdatesPlanarReflectionWorld = () => false;
  prop.position.y = 8;
  width = 1200; frame(11,[2,1]); // a wrapper needs fresh matrices before render
  renderer._iwUpdatesPlanarReflectionWorld = () => true;
  scene.matrixWorldAutoUpdate = false;
  prop.position.y = 9;
  width = 1300; frame(12,[1,1]); // manual world still receives its explicit update
  scene.matrixWorldAutoUpdate = true;
  env.scene = new THREE.Scene();
  width = 1400; frame(13,[2,1]); // the guarantee is only for the owned scene
  env.scene = scene;
  env.renderer = {};
  width = 1500; frame(14,[2,1]);
  env.renderer = renderer;
  scene._iwComposerPass = true;
  width = 1600; frame(15,[2,1]); // composer may suppress its own update
  scene._iwComposerPass = false;
  scene.updateMatrixWorld = function (...args) { return THREE.Scene.prototype.updateMatrixWorld.apply(this,args); };
  width = 1700; frame(16,[2,1]); // preserve a custom scene updater

  env._reflRT.dispose();
});

test('composed WebGL reflection update capability rejects wrapped hooks, nodes and lost contexts', () => {
  const path = 'vendor/three/build/three.module.js';
  const source = adaptBuildSource(path, fs.readFileSync(new URL('../../../inkwave-public/' + path, import.meta.url), 'utf8'));
  const start = source.indexOf('const {\n\t\t\trender: iwPlanarRender');
  const end = source.indexOf('\n\t\t};', source.indexOf('this._iwUpdatesPlanarReflectionWorld = function ()', start));
  assert.ok(start >= 0 && end > start, 'capability must ship in the WebGL constructor');
  const make = new Function('state', `
    const _this = this;
    let _isContextLost = false, _nodesHandler = null;
    ${source.slice(start, end + '\n\t\t};'.length)}
    return (lost, nodes) => { _isContextLost = lost; _nodesHandler = nodes; };
  `);
  const hooks = ['render', 'getRenderTarget', 'setRenderTarget', 'clear', 'getClearColor', 'getClearAlpha', 'setClearColor'];
  const renderer = Object.fromEntries(hooks.map(key => [key, () => {}]));
  const change = make.call(renderer);
  assert.equal(renderer._iwUpdatesPlanarReflectionWorld(), true);
  for (const key of hooks) {
    const original = renderer[key];
    renderer[key] = () => {};
    assert.equal(renderer._iwUpdatesPlanarReflectionWorld(), false, key);
    renderer[key] = original;
  }
  change(true, null);
  assert.equal(renderer._iwUpdatesPlanarReflectionWorld(), false);
  change(false, {});
  assert.equal(renderer._iwUpdatesPlanarReflectionWorld(), false);
  change(false, null);
  assert.equal(renderer._iwUpdatesPlanarReflectionWorld(), true);
  assert.equal(renderer._iwUpdatesPlanarReflectionWorld.call({ ...renderer }), false);
});

test('planar matrix experiment requires exactly one nativeReflectionMatrix=1', () => {
  const start = composedEnv.indexOf('function iwNativeReflectionMatrixEnabled() {');
  const end = composedEnv.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  const evaluate = new Function('location', 'URLSearchParams',
    composedEnv.slice(start, end + 2) + '\nreturn iwNativeReflectionMatrixEnabled();');
  assert.equal(evaluate({ search: '?nativeReflectionMatrix=1' }, URLSearchParams), true);
  assert.equal(evaluate({ search: '?foo=1&nativeReflectionMatrix=1&bar=2' }, URLSearchParams), true);
  for (const search of ['', '?nativeReflectionMatrix', '?nativeReflectionMatrix=0', '?nativeReflectionMatrix=true',
      '?nativeReflectionMatrix=1&nativeReflectionMatrix=0', '?nativeReflectionMatrix=1&nativeReflectionMatrix=1']) {
    assert.equal(evaluate({ search }, URLSearchParams), false, search);
  }
  assert.equal(evaluate(undefined, URLSearchParams), false);
  assert.equal(evaluate({ search: '?nativeReflectionMatrix=1' }, undefined), false);
});
