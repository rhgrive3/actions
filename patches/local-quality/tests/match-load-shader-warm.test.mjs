import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import {
  collectFirstDraws,
  warmFirstDraws,
  warmFirstUseMatchPrograms,
  warmGtaoNormalVariants,
  warmProgramLinks,
} from '../match-load-shader-warm.mjs';

function makeRenderer({
  initialRT = { name: 'prevRT' },
  initialFace = 2,
  initialMip = 1,
  contextLost = false,
  compileAsync,
  compile,
  programs,
} = {}) {
  let currentRT = initialRT;
  let currentFace = initialFace;
  let currentMip = initialMip;
  let lost = contextLost;
  const setTargetCalls = [];
  const compileAsyncCalls = [];
  const compileCalls = [];

  const renderer = {
    info: programs !== undefined ? { programs } : {},
    getContext() {
      return {
        isContextLost() {
          return lost;
        },
      };
    },
    setContextLost(v) {
      lost = v;
    },
    getRenderTarget() {
      return currentRT;
    },
    getActiveCubeFace() {
      return currentFace;
    },
    getActiveMipmapLevel() {
      return currentMip;
    },
    setRenderTarget(rt, face = 0, mip = 0) {
      currentRT = rt;
      currentFace = face;
      currentMip = mip;
      setTargetCalls.push({ rt, face, mip });
    },
    compileAsync(obj, cam, scene) {
      const entry = { obj, cam, scene, rt: currentRT };
      compileAsyncCalls.push(entry);
      if (compileAsync) return compileAsync(obj, cam, scene, entry);
      return Promise.resolve(obj);
    },
    compile(obj, cam, scene) {
      const entry = {
        obj,
        cam,
        scene,
        rt: currentRT,
        material: obj?.material,
        childCount: Array.isArray(obj?.children) ? obj.children.length : 0,
      };
      compileCalls.push(entry);
      if (compile) return compile(obj, cam, scene, entry);
    },
    setTargetCalls,
    compileAsyncCalls,
    compileCalls,
  };
  return renderer;
}

function makeScene(nodes) {
  function walk(node, fn) {
    if (!node) return;
    fn(node);
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child, fn);
    }
  }
  return {
    traverse(fn) {
      for (const n of nodes) walk(n, fn);
    },
  };
}

function makeMesh(overrides = {}) {
  const mesh = {
    isMesh: true,
    name: overrides.name || 'mesh',
    geometry: { attributes: { position: {}, normal: {} } },
    material: { name: 'origMat' },
    children: [],
    traverse(fn) {
      fn(this);
      if (Array.isArray(this.children)) {
        for (const c of this.children) {
          if (typeof c?.traverse === 'function') c.traverse(fn);
          else fn(c);
        }
      }
    },
    ...overrides,
  };
  return mesh;
}

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeFakeThree() {
  const created = [];
  class WebGLRenderTarget {
    constructor(width, height, opts) {
      this.width = width;
      this.height = height;
      this.opts = opts;
      this.disposeCount = 0;
      created.push(this);
    }
    dispose() {
      this.disposeCount++;
    }
  }
  return {
    HalfFloatType: 1016,
    RGBAFormat: 1023,
    WebGLRenderTarget,
    created,
  };
}

// ---------------------------------------------------------------------------
// 1. warmFirstUseMatchPrograms
// ---------------------------------------------------------------------------

test('warmFirstUseMatchPrograms: normal path compiles paint + dryMesh visible + sceneRT + warmS3Shapes + beamPool reuse', async () => {
  const prevRT = { name: 'initialRT' };
  const paintRT = { name: 'paintRT' };
  const sceneRT = { name: 'sceneRT' };
  const dryMesh = { visible: false };
  const paintScene = { name: 'paintScene' };
  const paintCam = { name: 'paintCam' };
  const mainCam = { name: 'mainCam' };
  const mainScene = { name: 'mainScene' };
  const shapeA = { name: 'shapeA' };
  const shapeB = { name: 'shapeB' };
  const beam = { name: 'beam', visible: true };

  let dryVisibleDuringPaintCompile = null;
  const renderer = makeRenderer({
    initialRT: prevRT,
    initialFace: 3,
    initialMip: 2,
    compileAsync(obj) {
      if (obj === paintScene) dryVisibleDuringPaintCompile = dryMesh.visible;
      return Promise.resolve(obj);
    },
  });

  const beamPool = [beam];
  const P = {
    beamPool,
    warmS3Shapes() {
      return [shapeA, null, shapeB];
    },
    _beamMesh() {
      return beamPool.pop();
    },
  };

  const m = { attract: false };
  const game = { match: m, R: { composer: { readBuffer: sceneRT } } };
  const flow = { current: () => true };
  const G = {
    renderer,
    camera: mainCam,
    scene: mainScene,
    paint: { rt: paintRT, scene: paintScene, cam: paintCam, dryMesh },
    projectiles: P,
  };

  await warmFirstUseMatchPrograms(game, m, flow, G);

  assert.equal(dryVisibleDuringPaintCompile, true, 'dryMesh.visible must be true during paint compile');
  assert.equal(dryMesh.visible, false, 'dryMesh.visible must be restored');
  assert.equal(beam.visible, false, 'returned beam must be hidden');
  assert.deepEqual(beamPool, [beam], 'beamPool must contain the returned beam without growth');

  assert.equal(renderer.compileAsyncCalls.length, 4);
  assert.equal(renderer.compileAsyncCalls[0].obj, paintScene);
  assert.equal(renderer.compileAsyncCalls[0].cam, paintCam);
  assert.equal(renderer.compileAsyncCalls[0].rt, paintRT);

  assert.deepEqual(
    renderer.compileAsyncCalls.slice(1).map((c) => [c.obj, c.cam, c.scene, c.rt]),
    [
      [shapeA, mainCam, mainScene, sceneRT],
      [shapeB, mainCam, mainScene, sceneRT],
      [beam, mainCam, mainScene, sceneRT],
    ],
  );

  assert.equal(renderer.getRenderTarget(), prevRT);
  assert.equal(renderer.getActiveCubeFace(), 3);
  assert.equal(renderer.getActiveMipmapLevel(), 2);

  // Rematch call must not grow beamPool
  await warmFirstUseMatchPrograms(game, m, flow, G);
  assert.equal(beamPool.length, 1);
  assert.equal(beamPool[0], beam);
});

test('warmFirstUseMatchPrograms: warms native paint variants and the disabled screen-effect output', async () => {
  const camera = {}, scene = {}, comp = { readBuffer: { name: 'scene' }, renderToScreen: true, passes: [] };
  const own = { name: 'linear' }, fused = [{ name: 'gradeExtra' }, { name: 'extra' }];
  const quad = { material: own }, seen = [];
  const renderer = makeRenderer({
    compile: obj => { if (obj === quad) seen.push([obj.material, renderer.getRenderTarget()]); },
  });
  const m = {};
  const game = { match: m, R: { composer: comp, extraPass: { enabled: false, _fsQuad: { _mesh: quad } }, _extraOutputWarmMaterials: () => fused } };
  const transfer = { name: 'transfer' }, fine = {}, fineDry = {}, target = { name: 'fine' };
  const paint = { rt: { name: 'paint' }, scene: {}, cam: {}, dryMesh: { visible: false },
    [Symbol.for('inkwave.native-paint-transfer.state.v1')]: { warmMesh: transfer },
    nativeDetail: { target, scene: fine, _dryScene: fineDry, camera: {} } };
  await warmFirstUseMatchPrograms(game, m, { current: () => true }, { renderer, paint, camera, scene, projectiles: {} });
  const targetOf = obj => renderer.compileAsyncCalls.find(c => c.obj === obj)?.rt;
  assert.equal(targetOf(transfer), paint.rt);
  assert.equal(targetOf(fine), target);
  assert.equal(targetOf(fineDry), target);
  assert.deepEqual(seen, [[fused[0], null], [fused[1], null]]);
  assert.equal(quad.material, own, 'the pass keeps its own material');
  assert.equal(renderer.getRenderTarget().name, 'prevRT');

  // FXAA follows the screen effect: that one is drawn into the composer's target.
  const extra = game.R.extraPass;
  comp.renderTarget1 = { name: 'post' };
  comp.passes = [extra, { enabled: true }];
  seen.length = 0;
  await warmFirstUseMatchPrograms(game, m, { current: () => true }, { renderer, paint, camera, scene, projectiles: {} });
  assert.deepEqual(seen, [[fused[0], comp.renderTarget1], [fused[1], comp.renderTarget1]]);
  comp.passes[1].enabled = false;
  seen.length = 0;
  await warmFirstUseMatchPrograms(game, m, { current: () => true }, { renderer, paint, camera, scene, projectiles: {} });
  assert.deepEqual(seen, [[fused[0], null], [fused[1], null]]);
});

test('warmFirstUseMatchPrograms: the composer is rebuilt for the stage before its programs are compiled', async () => {
  const quad = { material: {} }, fused = { name: 'gradeExtra' }, camera = {}, scene = {}, order = [];
  const renderer = makeRenderer({ compile: obj => { if (obj === quad) order.push(obj.material); } });
  const m = {}, R = { composer: { readBuffer: { name: 'old' }, passes: [] },
    extraPass: { enabled: false, _fsQuad: { _mesh: quad } }, _extraOutputWarmMaterials: () => [fused],
    _buildComposer() { order.push('build'); this.composer = { readBuffer: { name: 'new' }, renderToScreen: true, passes: [] }; } };
  const G = { renderer, camera, scene, level: { native: {} }, projectiles: { warmS3Shapes: () => [scene] } };
  await warmFirstUseMatchPrograms({ match: m, R }, m, { current: () => true }, G);
  assert.deepEqual(order, ['build', fused]);
  assert.equal(renderer.compileAsyncCalls.at(-1).rt.name, 'new');
  await warmFirstUseMatchPrograms({ match: m, R }, m, { current: () => true }, G);
  assert.deepEqual(order, ['build', fused, fused], 'the same stage keeps its composer');
});

test('late heads and both eyelid programs are compiled for the composer target before the links are awaited', async () => {
  const { warmMountedHeads } = await import('../match-load-shader-warm.mjs');
  const target = { name: 'scene' }, seen = [];
  let faded = false;
  const kid = (name, isLocal) => {
    const lids = { name: name + ' lids', material: { alphaMap: { name: 'cut' }, map: null } };
    const head = { name, getObjectByName: part => part === 'Eyelids_Model__M_Eyelids' ? lids : undefined };
    return { character: { isLocal, _localOctolingHeadReady: Promise.resolve(), bones: { head },
      withAimFade(draw) { if (!isLocal) return; faded = true; try { draw(); } finally { faded = false; } } }, lids };
  };
  const renderer = makeRenderer({ compile: o => {
    assert.equal(renderer.getRenderTarget(), target);
    seen.push([o.name, o.material ? !!o.material.map : null, faded]);
  } });
  const bot = kid('bot'), local = kid('local', true), m = { actors: [bot, local, { character: { bones: { head: {} } } }, { character: null }] };
  const G = { renderer, camera: {}, scene: {} };
  warmMountedHeads({ R: { composer: { renderTarget2: target } } }, m, G);
  assert.deepEqual(seen, [
    ['bot lids', true, false], ['bot', null, false],
    ['local lids', true, true], ['local lids', false, true], ['local', null, false],
  ]);
  assert.equal(bot.lids.material.map, null);
  assert.equal(renderer.getRenderTarget().name, 'prevRT');
  warmMountedHeads({ R: {} }, m, G);
  assert.equal(seen.length, 5, 'nothing is compiled for the canvas');
  const main = adaptBuildSource('src/main.js', fs.readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8'));
  assert.match(main, /warmMountedHeads\(this, m, G\);[^\n]*\s+try \{\s+await warmProgramLinks\(/);
});

test('warmFirstUseMatchPrograms: Splatana waves are prepared only for a roster that swings one', async () => {
  for (const [family, expected] of [['splatana', 1], ['shooter', 0]]) {
    const wave = { name: 'wave' }, m = { actors: [{ weapon: { id: 'w', catalogRecord: { family } } }] };
    const renderer = makeRenderer();
    let made = 0;
    const projectiles = { warmS3Shapes: () => Array.from({ length: 8 }, (_, i) => ({ i })), warmSplatanaWaves: () => { made++; return wave; } };
    await warmFirstUseMatchPrograms({ match: m, R: { composer: { readBuffer: {} } } }, m, { current: () => true },
      { renderer, camera: {}, scene: {}, projectiles });
    assert.equal(made, expected, family);
    assert.equal(renderer.compileAsyncCalls.some(c => c.obj === wave), !!expected, family);
  }
});

test('warmFirstUseMatchPrograms: resolves sceneRT from G.post.composer writeBuffer / renderTarget1 fallback', async () => {
  const writeRT = { name: 'writeRT' };
  const rt1 = { name: 'rt1' };
  const shape = { name: 'shape' };
  const m = { attract: false };

  for (const composer of [{ writeBuffer: writeRT }, { renderTarget1: rt1 }]) {
    const renderer = makeRenderer();
    const expectedRT = composer.writeBuffer || composer.renderTarget1;
    const game = { match: m };
    const G = {
      renderer,
      camera: {},
      scene: {},
      post: { composer },
      projectiles: { warmS3Shapes: () => [shape] },
    };
    await warmFirstUseMatchPrograms(game, m, { current: () => true }, G);
    assert.equal(renderer.compileAsyncCalls.length, 1);
    assert.equal(renderer.compileAsyncCalls[0].rt, expectedRT);
  }
});

test('warmFirstUseMatchPrograms: LazyComposer sceneRT === null allocates 4x4 HalfFloat tempRT and disposes after completion', async () => {
  const prevRT = { name: 'prevRT' };
  const deferred = makeDeferred();
  const renderer = makeRenderer({
    initialRT: prevRT,
    initialFace: 1,
    initialMip: 0,
    compileAsync() {
      return deferred.promise;
    },
  });
  const THREE = makeFakeThree();
  const shape = { name: 'shape' };
  const m = { attract: false };
  const game = {
    match: m,
    mobile: { touch: false },
    R: {
      composer: { readBuffer: null, writeBuffer: null, renderTarget1: null },
      q: { msaa: 4 },
    },
  };
  const G = {
    renderer,
    camera: {},
    scene: {},
    projectiles: { warmS3Shapes: () => [shape] },
  };

  const pending = warmFirstUseMatchPrograms(game, m, { current: () => true }, G, THREE);

  assert.equal(THREE.created.length, 1);
  const tempRT = THREE.created[0];
  assert.equal(tempRT.width, 4);
  assert.equal(tempRT.height, 4);
  assert.deepEqual(tempRT.opts, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    samples: 4,
    depthBuffer: true,
  });
  assert.equal(renderer.compileAsyncCalls[0].rt, tempRT);
  assert.equal(tempRT.disposeCount, 0, 'tempRT must stay alive while compileAsync is pending');
  assert.equal(renderer.getRenderTarget(), prevRT, 'prevRT must be restored synchronously in finally');

  deferred.resolve('ok');
  await pending;
  assert.equal(tempRT.disposeCount, 1, 'tempRT must be disposed once after all compileAsync settle');

  // Touch device uses samples: 0
  const touchGame = {
    match: m,
    mobile: { touch: true },
    R: { composer: {}, q: { msaa: 4 } },
  };
  const renderer2 = makeRenderer();
  await warmFirstUseMatchPrograms(
    touchGame,
    m,
    { current: () => true },
    { renderer: renderer2, camera: {}, scene: {}, projectiles: { warmS3Shapes: () => [shape] } },
    THREE,
  );
  assert.equal(THREE.created.length, 2);
  assert.equal(THREE.created[1].opts.samples, 0);
  assert.equal(THREE.created[1].disposeCount, 1);
});

test('warmFirstUseMatchPrograms: partial reject waits for remaining pending work before disposing tempRT', async () => {
  const d1 = makeDeferred();
  const d2 = makeDeferred();
  let callIndex = 0;
  const renderer = makeRenderer({
    compileAsync() {
      return callIndex++ === 0 ? d1.promise : d2.promise;
    },
  });
  const THREE = makeFakeThree();
  const m = { attract: false };
  const game = { match: m, R: { composer: {} } };
  const G = {
    renderer,
    camera: {},
    scene: {},
    projectiles: { warmS3Shapes: () => [{ name: 's1' }, { name: 's2' }] },
  };

  const pending = warmFirstUseMatchPrograms(game, m, { current: () => true }, G, THREE);
  const tempRT = THREE.created[0];
  assert.equal(tempRT.disposeCount, 0);

  const boom = new Error('compile failed');
  d1.reject(boom);

  // Flush microtasks while d2 is still pending
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(tempRT.disposeCount, 0, 'tempRT must NOT be disposed early while d2 is still pending');

  d2.resolve('done');
  await assert.rejects(pending, (err) => err === boom);
  assert.equal(tempRT.disposeCount, 1, 'tempRT must be disposed once allSettled finishes');
});

test('warmFirstUseMatchPrograms: synchronous throw disposes tempRT and restores dryMesh.visible and prevRT', () => {
  const prevRT = { name: 'prevRT' };
  const paintRT = { name: 'paintRT' };
  const dryMesh = { visible: false };
  const syncErr = new Error('sync boom');
  const renderer = makeRenderer({
    initialRT: prevRT,
    initialFace: 4,
    initialMip: 3,
    compileAsync(obj) {
      if (obj.name === 'badShape') throw syncErr;
      return Promise.resolve();
    },
  });
  const THREE = makeFakeThree();
  const m = { attract: false };
  const game = { match: m, R: { composer: {} } };
  const G = {
    renderer,
    camera: {},
    scene: {},
    paint: { rt: paintRT, scene: { name: 'paintScene' }, cam: {}, dryMesh },
    projectiles: { warmS3Shapes: () => [{ name: 'badShape' }] },
  };

  assert.throws(() => warmFirstUseMatchPrograms(game, m, { current: () => true }, G, THREE), (e) => e === syncErr);
  assert.equal(THREE.created.length, 1);
  assert.equal(THREE.created[0].disposeCount, 1, 'tempRT must be disposed on synchronous throw');
  assert.equal(dryMesh.visible, false, 'dryMesh.visible must be restored on synchronous throw');
  assert.equal(renderer.getRenderTarget(), prevRT);
  assert.equal(renderer.getActiveCubeFace(), 4);
  assert.equal(renderer.getActiveMipmapLevel(), 3);
});

test('warmFirstUseMatchPrograms: falsy _beamMesh() does not pollute beamPool', async () => {
  for (const falsyValue of [null, undefined, false]) {
    const renderer = makeRenderer();
    const beamPool = [];
    const m = { attract: false };
    const game = { match: m, R: { composer: { readBuffer: { name: 'rt' } } } };
    const G = {
      renderer,
      camera: {},
      scene: {},
      projectiles: {
        beamPool,
        warmS3Shapes: () => [{ name: 'shape' }],
        _beamMesh: () => falsyValue,
      },
    };
    await warmFirstUseMatchPrograms(game, m, { current: () => true }, G);
    assert.deepEqual(beamPool, [], `beamPool must not be polluted by ${String(falsyValue)}`);
    assert.equal(renderer.compileAsyncCalls.length, 1);
  }
});

test('warmFirstUseMatchPrograms: no-op on attract, stale flow, wrong match, context-lost, or missing mocks', async () => {
  const prevRT = { name: 'prevRT' };
  const m = { attract: false };
  const makeValidG = (renderer) => ({
    renderer,
    camera: {},
    scene: {},
    paint: { rt: {}, scene: {}, cam: {}, dryMesh: { visible: false } },
    projectiles: { warmS3Shapes: () => [{ name: 'shape' }] },
  });

  // attract
  {
    const r = makeRenderer({ initialRT: prevRT });
    const attractM = { attract: true };
    await warmFirstUseMatchPrograms({ match: attractM, R: { composer: { readBuffer: {} } } }, attractM, { current: () => true }, makeValidG(r));
    assert.equal(r.compileAsyncCalls.length, 0);
    assert.equal(r.setTargetCalls.length, 0);
    assert.equal(r.getRenderTarget(), prevRT);
  }

  // stale flow
  {
    const r = makeRenderer({ initialRT: prevRT });
    await warmFirstUseMatchPrograms({ match: m, R: { composer: { readBuffer: {} } } }, m, { current: () => false }, makeValidG(r));
    assert.equal(r.compileAsyncCalls.length, 0);
    assert.equal(r.setTargetCalls.length, 0);
  }

  // game.match !== m
  {
    const r = makeRenderer({ initialRT: prevRT });
    await warmFirstUseMatchPrograms({ match: {}, R: { composer: { readBuffer: {} } } }, m, { current: () => true }, makeValidG(r));
    assert.equal(r.compileAsyncCalls.length, 0);
  }

  // null m
  {
    const r = makeRenderer({ initialRT: prevRT });
    await warmFirstUseMatchPrograms({ match: null }, null, { current: () => true }, makeValidG(r));
    assert.equal(r.compileAsyncCalls.length, 0);
  }

  // context lost
  {
    const r = makeRenderer({ initialRT: prevRT, contextLost: true });
    await warmFirstUseMatchPrograms({ match: m, R: { composer: { readBuffer: {} } } }, m, { current: () => true }, makeValidG(r));
    assert.equal(r.compileAsyncCalls.length, 0);
    assert.equal(r.setTargetCalls.length, 0);
  }

  // missing renderer / compileAsync / setRenderTarget
  await warmFirstUseMatchPrograms({ match: m }, m, { current: () => true }, {});
  await warmFirstUseMatchPrograms({ match: m }, m, { current: () => true }, { renderer: { setRenderTarget() {} } });
  await warmFirstUseMatchPrograms({ match: m }, m, { current: () => true }, { renderer: { compileAsync() {} } });

  // missing paint / projectiles / composer still restores prevRT cleanly
  {
    const r = makeRenderer({ initialRT: prevRT, initialFace: 5, initialMip: 2 });
    await warmFirstUseMatchPrograms({ match: m }, m, { current: () => true }, { renderer: r });
    assert.equal(r.compileAsyncCalls.length, 0);
    assert.equal(r.getRenderTarget(), prevRT);
    assert.equal(r.getActiveCubeFace(), 5);
    assert.equal(r.getActiveMipmapLevel(), 2);
  }
});

// ---------------------------------------------------------------------------
// 2. warmGtaoNormalVariants
// ---------------------------------------------------------------------------

test('warmGtaoNormalVariants: collects one representative per attribute signature and restores material and prevRT', () => {
  const prevRT = { name: 'prevRT' };
  const normalRT = { name: 'normalRT' };
  const normalMat = { name: 'normalMat' };
  const renderer = makeRenderer({ initialRT: prevRT, initialFace: 1, initialMip: 2 });

  const base1 = makeMesh({ name: 'base1' });
  const base2Dup = makeMesh({ name: 'base2Dup' }); // identical signature to base1
  const noNormalAttr = makeMesh({ name: 'noNormalAttr', geometry: { attributes: { position: {} } } });
  const recvShadow = makeMesh({ name: 'recvShadow', receiveShadow: true });
  const instanced = makeMesh({ name: 'instanced', isInstancedMesh: true });
  const instancedColor = makeMesh({ name: 'instancedColor', isInstancedMesh: true, instanceColor: {} });
  const instancingMorph = makeMesh({ name: 'instancingMorph', isInstancedMesh: true, morphTexture: {} });
  const morphInfluences = makeMesh({ name: 'morphInfluences', morphTargetInfluences: [0.25] });
  const skinned = makeMesh({ name: 'skinned', isSkinnedMesh: true });
  const batchedNoColor = makeMesh({ name: 'batchedNoColor', isBatchedMesh: true, _colorsTexture: null });
  const batchedWithColor = makeMesh({ name: 'batchedWithColor', isBatchedMesh: true, _colorsTexture: {} });
  const morphAttrA = makeMesh({
    name: 'morphAttrA',
    geometry: {
      attributes: { position: {}, normal: {} },
      morphAttributes: { position: [{}], normal: [], color: [] },
    },
  });
  const morphAttrB = makeMesh({
    name: 'morphAttrB',
    geometry: {
      attributes: { position: {}, normal: {} },
      morphAttributes: { position: [{}], normal: [{}], color: [{}] },
    },
  });
  // Ignored nodes
  const alreadyNormal = makeMesh({ name: 'alreadyNormal', material: normalMat });
  const noGeom = makeMesh({ name: 'noGeom', geometry: null });
  const noMat = makeMesh({ name: 'noMat', material: null });
  const nonMesh = { isMesh: false, name: 'group', geometry: { attributes: { position: {} } }, material: {} };

  const allNodes = [
    base1,
    base2Dup,
    noNormalAttr,
    recvShadow,
    instanced,
    instancedColor,
    instancingMorph,
    morphInfluences,
    skinned,
    batchedNoColor,
    batchedWithColor,
    morphAttrA,
    morphAttrB,
    alreadyNormal,
    noGeom,
    noMat,
    nonMesh,
  ];
  const origMaterials = new Map(allNodes.map((n) => [n, n.material]));

  const m = { attract: false };
  const game = { match: m, R: { gtao: { enabled: true, normalMaterial: normalMat, normalRenderTarget: normalRT } } };
  const G = { renderer, camera: { name: 'cam' }, scene: makeScene(allNodes) };

  warmGtaoNormalVariants(game, m, { current: () => true }, G);

  const expectedReps = [
    base1,
    noNormalAttr,
    recvShadow,
    instanced,
    instancedColor,
    instancingMorph,
    morphInfluences,
    skinned,
    batchedNoColor,
    batchedWithColor,
    morphAttrA,
    morphAttrB,
  ];
  assert.deepEqual(
    renderer.compileCalls.map((c) => c.obj),
    expectedReps,
    'must compile exactly one representative per distinct attribute signature',
  );
  for (const call of renderer.compileCalls) {
    assert.equal(call.rt, normalRT);
    assert.equal(call.material, normalMat);
    assert.equal(call.cam, G.camera);
    assert.equal(call.scene, G.scene);
  }
  for (const n of allNodes) {
    assert.equal(n.material, origMaterials.get(n), `material must be restored for ${n.name}`);
  }
  assert.equal(renderer.getRenderTarget(), prevRT);
  assert.equal(renderer.getActiveCubeFace(), 1);
  assert.equal(renderer.getActiveMipmapLevel(), 2);
});

test('warmGtaoNormalVariants: detaches children during compile so child meshes are not miscompiled on normalRT, then restores them', () => {
  const normalRT = { name: 'normalRT' };
  const normalMat = { name: 'normalMat' };
  const childA = makeMesh({ name: 'childA', isSkinnedMesh: true });
  const childB = makeMesh({ name: 'childB', receiveShadow: true });
  const parent = makeMesh({ name: 'parent', children: [childA, childB] });

  const traversedDuringCompile = new Map();
  const renderer = makeRenderer({
    compile(obj) {
      const seen = [];
      obj.traverse((node) => seen.push(node));
      traversedDuringCompile.set(obj, seen);
    },
  });

  const m = { attract: false };
  const game = { match: m, R: { gtao: { enabled: true, normalMaterial: normalMat, normalRenderTarget: normalRT } } };
  const G = { renderer, camera: {}, scene: makeScene([parent]) };

  warmGtaoNormalVariants(game, m, { current: () => true }, G);

  assert.deepEqual(
    traversedDuringCompile.get(parent),
    [parent],
    'compiling parent must not traverse child meshes',
  );
  assert.deepEqual(parent.children, [childA, childB], 'parent.children must be restored in original order');
  assert.equal(childA.material.name, 'origMat');
  assert.equal(childB.material.name, 'origMat');
});

test('warmGtaoNormalVariants: isolates per-mesh exceptions, restores material and children, and supports function warn shorthand', () => {
  const prevRT = { name: 'prevRT' };
  const normalRT = { name: 'normalRT' };
  const normalMat = { name: 'normalMat' };

  const childOfBad1 = makeMesh({ name: 'childOfBad1' });
  const badCompileMesh = makeMesh({
    name: 'badCompileMesh',
    children: [childOfBad1],
  });

  const childOfBad2 = makeMesh({ name: 'childOfBad2' });
  const origMat2 = { name: 'origMat2' };
  let mat2Storage = origMat2;
  const badSetterMesh = makeMesh({
    name: 'badSetterMesh',
    receiveShadow: true,
    children: [childOfBad2],
  });
  Object.defineProperty(badSetterMesh, 'material', {
    get() {
      return mat2Storage;
    },
    set(v) {
      if (v === normalMat) throw new Error('readonly material');
      mat2Storage = v;
    },
    enumerable: true,
    configurable: true,
  });

  const childOfGetterOnly = makeMesh({ name: 'childOfGetterOnly' });
  const getterOnlyMat = { name: 'getterOnlyMat' };
  const getterOnlyMesh = makeMesh({
    name: 'getterOnlyMesh',
    isInstancedMesh: true,
    children: [childOfGetterOnly],
  });
  Object.defineProperty(getterOnlyMesh, 'material', {
    get() {
      return getterOnlyMat;
    },
    enumerable: true,
    configurable: true,
  });

  const goodMesh = makeMesh({ name: 'goodMesh', isSkinnedMesh: true });
  const compileErr = new Error('shader compile error');

  const renderer = makeRenderer({
    initialRT: prevRT,
    initialFace: 2,
    initialMip: 1,
    compile(obj) {
      if (obj === badCompileMesh) throw compileErr;
    },
  });

  const warnings = [];
  const warn = (...args) => warnings.push(args);

  const m = { attract: false };
  const game = { match: m, R: { gtao: { enabled: true, normalMaterial: normalMat, normalRenderTarget: normalRT } } };
  const G = { renderer, camera: {}, scene: makeScene([badCompileMesh, badSetterMesh, getterOnlyMesh, goodMesh]) };

  // Test function shorthand for opts
  warmGtaoNormalVariants(game, m, { current: () => true }, G, warn);

  assert.equal(warnings.length, 3);
  assert.equal(warnings[0][0], '[inkwave] GTAO variant warm');
  assert.equal(warnings[0][1], compileErr);
  assert.equal(warnings[1][0], '[inkwave] GTAO variant warm');
  assert.match(warnings[1][1].message, /readonly material/);
  assert.equal(warnings[2][0], '[inkwave] GTAO variant warm');
  assert.equal(warnings[2][1] instanceof TypeError, true);

  assert.equal(renderer.compileCalls.some((c) => c.obj === goodMesh), true, 'must continue to remaining representatives');
  assert.equal(badCompileMesh.material.name, 'origMat');
  assert.deepEqual(badCompileMesh.children, [childOfBad1]);
  assert.equal(badSetterMesh.material, origMat2);
  assert.deepEqual(badSetterMesh.children, [childOfBad2]);
  assert.equal(getterOnlyMesh.material, getterOnlyMat);
  assert.deepEqual(getterOnlyMesh.children, [childOfGetterOnly]);
  assert.equal(goodMesh.material.name, 'origMat');
  assert.equal(renderer.getRenderTarget(), prevRT);
  assert.equal(renderer.getActiveCubeFace(), 2);
  assert.equal(renderer.getActiveMipmapLevel(), 1);
});

test('warmGtaoNormalVariants: guards gtao.enabled === false, missing camera/geometry, attract, stale, and context-lost', () => {
  const normalRT = { name: 'normalRT' };
  const normalMat = { name: 'normalMat' };
  const m = { attract: false };
  const mesh = makeMesh();

  // gtao.enabled === false
  {
    const r = makeRenderer();
    warmGtaoNormalVariants(
      { match: m, R: { gtao: { enabled: false, normalMaterial: normalMat, normalRenderTarget: normalRT } } },
      m,
      { current: () => true },
      { renderer: r, camera: {}, scene: makeScene([mesh]) },
    );
    assert.equal(r.compileCalls.length, 0);
    assert.equal(r.setTargetCalls.length, 0);
  }

  // !G.camera
  {
    const r = makeRenderer();
    warmGtaoNormalVariants(
      { match: m, R: { gtao: { enabled: true, normalMaterial: normalMat, normalRenderTarget: normalRT } } },
      m,
      { current: () => true },
      { renderer: r, camera: null, scene: makeScene([mesh]) },
    );
    assert.equal(r.compileCalls.length, 0);
  }

  // !o.geometry only
  {
    const prevRT = { name: 'prevRT' };
    const r = makeRenderer({ initialRT: prevRT });
    const geomless = makeMesh({ geometry: null });
    warmGtaoNormalVariants(
      { match: m, R: { gtao: { enabled: true, normalMaterial: normalMat, normalRenderTarget: normalRT } } },
      m,
      { current: () => true },
      { renderer: r, camera: {}, scene: makeScene([geomless]) },
    );
    assert.equal(r.compileCalls.length, 0);
    assert.equal(r.getRenderTarget(), prevRT);
  }

  // attract / stale / context-lost
  for (const [gameOverride, matchOverride, flowOverride, lost] of [
    [{}, { attract: true }, { current: () => true }, false],
    [{ match: {} }, m, { current: () => true }, false],
    [{}, m, { current: () => false }, false],
    [{}, m, { current: () => true }, true],
  ]) {
    const r = makeRenderer({ contextLost: lost });
    const game = {
      match: matchOverride,
      R: { gtao: { enabled: true, normalMaterial: normalMat, normalRenderTarget: normalRT } },
      ...gameOverride,
    };
    warmGtaoNormalVariants(game, matchOverride, flowOverride, { renderer: r, camera: {}, scene: makeScene([mesh]) });
    assert.equal(r.compileCalls.length, 0);
    assert.equal(r.setTargetCalls.length, 0);
  }
});

test('warmGtaoNormalVariants: stops on time budget, mid-loop context loss, or stale flow and restores prevRT', () => {
  const prevRT = { name: 'prevRT' };
  const normalRT = { name: 'normalRT' };
  const normalMat = { name: 'normalMat' };
  const m = { attract: false };

  const makeThreeMeshes = () => [
    makeMesh({ name: 'm1' }),
    makeMesh({ name: 'm2', receiveShadow: true }),
    makeMesh({ name: 'm3', isSkinnedMesh: true }),
  ];

  // Time budget cutoff
  {
    let t = 100;
    const r = makeRenderer({
      initialRT: prevRT,
      compile() {
        t += 60;
      },
    });
    const game = { match: m, R: { gtao: { enabled: true, normalMaterial: normalMat, normalRenderTarget: normalRT } } };
    warmGtaoNormalVariants(
      game,
      m,
      { current: () => true },
      { renderer: r, camera: {}, scene: makeScene(makeThreeMeshes()) },
      { budgetMs: 50, now: () => t },
    );
    assert.equal(r.compileCalls.length, 1);
    assert.equal(r.getRenderTarget(), prevRT);
  }

  // Mid-loop context loss
  {
    const r = makeRenderer({
      initialRT: prevRT,
      compile() {
        r.setContextLost(true);
      },
    });
    const game = { match: m, R: { gtao: { enabled: true, normalMaterial: normalMat, normalRenderTarget: normalRT } } };
    warmGtaoNormalVariants(
      game,
      m,
      { current: () => true },
      { renderer: r, camera: {}, scene: makeScene(makeThreeMeshes()) },
    );
    assert.equal(r.compileCalls.length, 1);
    assert.equal(r.getRenderTarget(), prevRT);
  }

  // Mid-loop stale flow
  {
    let active = true;
    const r = makeRenderer({
      initialRT: prevRT,
      compile() {
        active = false;
      },
    });
    const game = { match: m, R: { gtao: { enabled: true, normalMaterial: normalMat, normalRenderTarget: normalRT } } };
    warmGtaoNormalVariants(
      game,
      m,
      { current: () => active },
      { renderer: r, camera: {}, scene: makeScene(makeThreeMeshes()) },
    );
    assert.equal(r.compileCalls.length, 1);
    assert.equal(r.getRenderTarget(), prevRT);
  }
});

// ---------------------------------------------------------------------------
// 3. warmProgramLinks
// ---------------------------------------------------------------------------

test('warmProgramLinks: warms ready programs, skips isReady() === false and invalid entries, returns done', () => {
  const calls = [];
  const programs = [
    { isReady: () => true, getUniforms: () => calls.push('p0') },
    { isReady: () => false, getUniforms: () => calls.push('p1-should-skip') },
    { getUniforms: () => calls.push('p2-no-isReady') },
    null,
    {},
    { isReady: () => true, getUniforms: () => calls.push('p5') },
  ];
  const renderer = makeRenderer({ programs });

  const result = warmProgramLinks(renderer);
  assert.deepEqual(result, { warmed: 3, skipped: 3, stoppedReason: 'done' });
  assert.deepEqual(calls, ['p0', 'p2-no-isReady', 'p5']);
});

test('warmProgramLinks: stops on budget exhaustion with exact warmed/skipped counts', () => {
  let t = 1000;
  const calls = [];
  const programs = [
    { isReady: () => false, getUniforms: () => calls.push('skip') },
    { isReady: () => true, getUniforms: () => { calls.push('p1'); t += 30; } },
    { isReady: () => true, getUniforms: () => { calls.push('p2'); t += 30; } },
    { isReady: () => true, getUniforms: () => calls.push('p3-after-budget') },
    { isReady: () => true, getUniforms: () => calls.push('p4-after-budget') },
  ];
  const renderer = makeRenderer({ programs });

  const result = warmProgramLinks(renderer, { budgetMs: 50, now: () => t });
  assert.deepEqual(result, { warmed: 2, skipped: 3, stoppedReason: 'budget' });
  assert.deepEqual(calls, ['p1', 'p2']);
});

test('warmProgramLinks: stops on context-lost (initial and mid-loop)', () => {
  // Already lost
  {
    let called = 0;
    const programs = [
      { isReady: () => true, getUniforms: () => called++ },
      { isReady: () => true, getUniforms: () => called++ },
    ];
    const renderer = makeRenderer({ programs, contextLost: true });
    assert.deepEqual(warmProgramLinks(renderer), { warmed: 0, skipped: 2, stoppedReason: 'context-lost' });
    assert.equal(called, 0);
  }

  // Lost mid-loop
  {
    const calls = [];
    const renderer = makeRenderer({
      programs: [
        { isReady: () => true, getUniforms: () => { calls.push('p0'); renderer.setContextLost(true); } },
        { isReady: () => true, getUniforms: () => calls.push('p1') },
        { isReady: () => true, getUniforms: () => calls.push('p2') },
      ],
    });
    assert.deepEqual(warmProgramLinks(renderer), { warmed: 1, skipped: 2, stoppedReason: 'context-lost' });
    assert.deepEqual(calls, ['p0']);
  }
});

test('warmProgramLinks: stops on stale flow (initial and mid-loop)', () => {
  // Initially stale
  {
    let called = 0;
    const renderer = makeRenderer({
      programs: [
        { isReady: () => true, getUniforms: () => called++ },
        { isReady: () => true, getUniforms: () => called++ },
      ],
    });
    assert.deepEqual(
      warmProgramLinks(renderer, { isCurrent: () => false }),
      { warmed: 0, skipped: 2, stoppedReason: 'stale' },
    );
    assert.equal(called, 0);
  }

  // Stale mid-loop
  {
    let current = true;
    const calls = [];
    const renderer = makeRenderer({
      programs: [
        { isReady: () => true, getUniforms: () => { calls.push('p0'); current = false; } },
        { isReady: () => true, getUniforms: () => calls.push('p1') },
        { isReady: () => true, getUniforms: () => calls.push('p2') },
      ],
    });
    assert.deepEqual(
      warmProgramLinks(renderer, { isCurrent: () => current }),
      { warmed: 1, skipped: 2, stoppedReason: 'stale' },
    );
    assert.deepEqual(calls, ['p0']);
  }
});

test('warmProgramLinks: returns unavailable when info.programs is missing or not an array', () => {
  for (const renderer of [null, undefined, {}, { info: null }, { info: {} }, { info: { programs: null } }, { info: { programs: {} } }]) {
    assert.deepEqual(warmProgramLinks(renderer), { warmed: 0, skipped: 0, stoppedReason: 'unavailable' });
  }
});

test('warmProgramLinks: isolates individual getUniforms() exceptions and continues warming', () => {
  const err = new Error('link failed');
  const calls = [];
  const warnings = [];
  const renderer = makeRenderer({
    programs: [
      { isReady: () => true, getUniforms: () => calls.push('p0') },
      { isReady: () => true, getUniforms: () => { throw err; } },
      { isReady: () => true, getUniforms: () => calls.push('p2') },
    ],
  });

  const result = warmProgramLinks(renderer, { warn: (...args) => warnings.push(args) });
  assert.deepEqual(result, { warmed: 2, skipped: 1, stoppedReason: 'done' });
  assert.deepEqual(calls, ['p0', 'p2']);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], '[inkwave] program link warm');
  assert.equal(warnings[0][1], err);
});

test('visible match prewarms against the exact lazy scene target, without drawing or double allocation', async () => {
  const {createLazyComposerTarget} = await import('../composer-target-adapter.mjs');
  const sceneRT = {name:'actual HDR'};
  const postRT = {name:'swapped packed post buffer'};
  let hidden = true, setups = 0;
  const doc = {get visibilityState(){return hidden?'hidden':'visible';},addEventListener(){},removeEventListener(){}};
  const composer = createLazyComposerTarget(() => {
    setups++;
    return {readBuffer:postRT,renderTarget2:sceneRT,addPass(){},render(){assert.fail('shader preparation must not issue another scene frame');},reset(){assert.fail('must not reset a live target');}};
  }, {ownerDocument:doc});
  assert.equal(composer.readBuffer, null);
  assert.equal(composer.prepareMatchTarget(), null);
  assert.equal(setups, 0);
  hidden = false;
  const m = {state:'init', actors:[{weapon:{catalogRecord:{family:'roller'}}}]};
  const game = {match:m,R:{composer}};
  const blobs = makeMesh({name:'main droplets',visible:false});
  const blobsLow = makeMesh({name:'low droplets share material',material:blobs.material,visible:false});
  const fx = makeMesh({name:'ordinary puff',visible:false});
  const seen = [];
  const props = new Map();
  const oldProgram = {isReady:()=>true,getUniforms:()=>assert.fail('never reflect a historical variant')};
  const back = {isReady:()=>true,getUniforms:()=>seen.push('puffBack')};
  const p = makeRenderer({compileAsync(obj) {
    const row = props.get(obj.material);
    if (obj === fx) row.programs.set('back',back);
    return Promise.resolve();
  }});
  const compiled = [
    {isReady:()=>true,getUniforms:()=>seen.push('droplet')},
    {isReady:()=>true,getUniforms:()=>seen.push('puff')},
  ];
  props.set(blobs.material,{currentProgram:compiled[0],programs:new Map([['old',oldProgram],['front',compiled[0]]])});
  props.set(fx.material,{currentProgram:compiled[1],programs:new Map([['old',oldProgram],['front',compiled[1]]])});
  p.properties = {get:material=>props.get(material)};
  p.domElement = {ownerDocument:doc};
  const flowAlways = {current:()=>true};
  const G = {renderer:p,camera:{},scene:{},fx:{puffs:{mesh:fx}},projectiles:{blobs,blobsLow,warmS3Shapes:()=>[]}};
  await warmFirstUseMatchPrograms(game,m,{current:()=>true},G);
  assert.equal(setups,1);
  assert.equal(composer.readBuffer,postRT);
  assert.equal(composer.prepareMatchTarget(),sceneRT);
  assert.equal(setups,1,'same active composer is reused');
  assert.deepEqual(p.compileAsyncCalls.map(x=>[x.obj,x.rt]),[[blobs,sceneRT],[fx,sceneRT]]);
  assert.deepEqual(seen,['droplet','puff','puffBack']);
  assert.equal(blobs.visible,false);
  assert.equal(blobsLow.visible,false);
  assert.equal(fx.visible,false);
  assert.equal(p.getRenderTarget()?.name,'prevRT');

  const late = makeDeferred();
  const p2 = makeRenderer({compileAsync:()=>late.promise});
  p2.properties = p.properties;
  const tooLate = warmFirstUseMatchPrograms(game,m,{current:()=>true},{...G,renderer:p2});
  m.state = 'playing';
  late.resolve();
  await tooLate;
  assert.deepEqual(seen,['droplet','puff','puffBack'],'reflection must not run after GO');

  m.state = 'init';
  hidden = true;
  await warmFirstUseMatchPrograms(game,m,flowAlways,G);
  assert.equal(p.compileAsyncCalls.length,2,'hidden document should not warm ready targets');
  hidden = false;
  const hideDeferred = makeDeferred();
  const p3 = makeRenderer({compileAsync:()=>hideDeferred.promise});
  p3.properties = p.properties;
  p3.domElement = {ownerDocument:doc};
  const abandoned = warmFirstUseMatchPrograms(game,m,flowAlways,{...G,renderer:p3});
  hidden = true;
  hideDeferred.resolve();
  await abandoned;
  assert.deepEqual(seen,['droplet','puff','puffBack'],'do not reflect after hiding the document');
});

// ---------------------------------------------------------------------------
// warmProgramLinks waiting mode (opts.wait): finish every link inside the load
// ---------------------------------------------------------------------------

test('warmProgramLinks (wait): links every program, yields after each slice, and picks up programs added meanwhile', async () => {
  let t = 0;
  const calls = [];
  const programs = [];
  const mk = (name, cost) => ({ isReady: () => true, getUniforms: () => { calls.push(name); t += cost; } });
  programs.push(mk('a', 10), mk('b', 10), mk('c', 1));
  let waits = 0;
  const renderer = { info: { programs }, getContext: () => ({ isContextLost: () => false }) };
  const result = await warmProgramLinks(renderer, {
    now: () => t, sliceMs: 12, budgetMs: 1000,
    wait: async () => { waits++; if (waits === 1) programs.push(mk('late', 1)); },
  });
  assert.deepEqual(result, { warmed: 4, skipped: 0, stoppedReason: 'done' });
  assert.deepEqual(calls.sort(), ['a', 'b', 'c', 'late']);
  assert.ok(waits >= 1, 'yields to the page between slow programs');
});

test('warmProgramLinks (wait): waits for programs still compiling (parallel compile) instead of stalling on them', async () => {
  let t = 0, readyAfter = 3, waits = 0;
  const calls = [];
  const programs = [
    { isReady: () => waits >= readyAfter, getUniforms: () => calls.push('slow') },
    { isReady: () => true, getUniforms: () => calls.push('fast') },
  ];
  const renderer = { info: { programs }, getContext: () => ({ isContextLost: () => false }) };
  const result = await warmProgramLinks(renderer, { now: () => t, wait: async () => { waits++; t += 16; } });
  assert.deepEqual(result, { warmed: 2, skipped: 0, stoppedReason: 'done' });
  assert.deepEqual(calls, ['fast', 'slow'], 'never calls getUniforms on an unfinished program');
});

test('warmProgramLinks (wait): stops at the budget, on a stale match, and on context loss', async () => {
  const never = { isReady: () => false, getUniforms: () => assert.fail('must not link an unfinished program') };
  {
    let t = 0;
    const renderer = { info: { programs: [never] }, getContext: () => ({ isContextLost: () => false }) };
    const r = await warmProgramLinks(renderer, { now: () => t, budgetMs: 100, wait: async () => { t += 30; } });
    assert.equal(r.stoppedReason, 'budget');
    assert.equal(r.warmed, 0);
  }
  {
    let current = true;
    const renderer = { info: { programs: [never] }, getContext: () => ({ isContextLost: () => false }) };
    const r = await warmProgramLinks(renderer, { isCurrent: () => current, wait: async () => { current = false; } });
    assert.equal(r.stoppedReason, 'stale');
  }
  {
    let lost = false;
    const renderer = { info: { programs: [never] }, getContext: () => ({ isContextLost: () => lost }) };
    const r = await warmProgramLinks(renderer, { wait: async () => { lost = true; } });
    assert.equal(r.stoppedReason, 'context-lost');
  }
  assert.deepEqual(await warmProgramLinks({}, { wait: async () => {} }), { warmed: 0, skipped: 0, stoppedReason: 'unavailable' });
});

test('yielding link stats include programs not visited after every interruption', async () => {
  for (const stop of ['budget', 'stale', 'context-lost']) {
    let t = 0;
    const programs = Array.from({ length: 6 }, () => ({ getUniforms() { t += 10; } }));
    const renderer = { info: { programs }, getContext: () => ({ isContextLost: () => stop === 'context-lost' && t > 0 }) };
    const result = await warmProgramLinks(renderer, {
      now: () => t, wait: async () => {}, budgetMs: stop === 'budget' ? 5 : 100,
      isCurrent: () => stop !== 'stale' || t === 0,
    });
    assert.deepEqual(result, { warmed: 1, skipped: 5, stoppedReason: stop });
  }
});

test('読み込み中は詳細塗りと有効な後処理だけを実際の出力先で準備し、描画状態を戻す', async () => {
  const renderer = makeRenderer(), prev = renderer.getRenderTarget();
  const m = { state: 'init' };
  const pass = () => {
    const mesh = makeMesh();
    return { enabled: true, material: mesh.material, _fsQuad: { _mesh: mesh }, render: assert.fail };
  };
  const grade = pass(), fxaa = pass(), extraPass = pass();
  extraPass.enabled = false;
  const composer = { passes: [pass(), grade, extraPass, fxaa], renderToScreen: true, renderTarget1: {}, renderTarget2: {} };
  const game = { match: m, R: { composer, grade, extraPass, fxaa } };
  const detail = { target: {}, scene: {}, _dryScene: {}, camera: {}, flush: assert.fail };
  const G = { renderer, camera: {}, paint: { nativeDetail: detail, flush: assert.fail } };
  const before = JSON.stringify({ game, detail });
  await warmFirstUseMatchPrograms(game, m, null, G);
  assert.deepEqual(renderer.compileCalls.map(c => [c.obj,c.cam,c.rt]), [
    [detail.scene,detail.camera,detail.target], [detail._dryScene,detail.camera,detail.target],
    [grade._fsQuad._mesh,G.camera,composer.renderTarget1], [fxaa._fsQuad._mesh,G.camera,null],
  ]);
  assert.equal(JSON.stringify({ game, detail }),before);
  assert.equal(renderer.getRenderTarget(),prev);
  assert.equal(renderer.getActiveCubeFace(),2);
  assert.equal(renderer.getActiveMipmapLevel(),1);
  m.state = 'playing';
  await warmFirstUseMatchPrograms(game, m, null, G);
  assert.equal(renderer.compileCalls.length,4);
});

test('詳細塗りの準備失敗でも元の描画先を保持する', () => {
  const renderer = makeRenderer({
    compileAsync() { return Promise.reject(Error('earlier paint job')); },
    compile() { throw Error('detail'); },
  });
  const prev = renderer.getRenderTarget(), m = {state:'init'};
  const paint = { rt: {}, scene: {}, cam: {}, nativeDetail: { target: {}, scene: {}, camera: {} } };
  assert.throws(() => warmFirstUseMatchPrograms({ match:m }, m, null, { renderer, paint }), /detail/);
  assert.equal(renderer.getRenderTarget(),prev);
  assert.equal(renderer.getActiveCubeFace(),2);
  assert.equal(renderer.getActiveMipmapLevel(),1);
});

// ---- first draws ----
function firstDrawFixture() {
  const programs = new Map(), object = (name, extra = {}) => {
    const material = extra.material ?? { name };
    if (extra.program !== null) programs.set(material, { currentProgram: { id: extra.program ?? name } });
    const o = {
      name, isMesh: true, visible: true, frustumCulled: true, parent: null, children: [], userData: {},
      material,
      geometry: {
        attributes: { position: { itemSize: 3, array: new Float32Array(9) } },
        drawRange: { start: 0, count: Infinity },
        setDrawRange(start, count) { this.drawRange = { start, count }; },
      },
      traverse(fn) { fn(this); for (const c of this.children) c.traverse(fn); },
      ...extra, material,
    };
    delete o.program;
    return o;
  };
  const add = (parent, child) => { child.parent = parent; parent.children.push(child); return child; };
  const scene = object('scene', { isMesh: false, program: null });
  const drawn = [], frames = [];
  const renderer = {
    properties: { get: (m) => programs.get(m) || {} },
    getContext: () => ({ isContextLost: () => false, readPixels() { frames.push('wait'); } }),
    getRenderTarget: () => null, setRenderTarget() {},
    info: { render: { triangles: 0, lines: 0, points: 0 } },
    renderBufferDirect() { this.info.render.triangles++; },
  };
  const m = { state: 'init', actors: [] };
  const render = () => scene.traverse((o) => {
    for (let p = o; p; p = p.parent) if (!p.visible) return;
    if (!o.isMesh || (o.isInstancedMesh && !o.count)) return;
    o.selectVisible?.();
    if (o.geometry.drawRange.count === 3) {
      renderer.renderBufferDirect(null, scene, o.geometry, o.material, o, null);
      drawn.push(renderer.properties.get(o.material).currentProgram.id);
    }
  });
  return { object, add, scene, drawn, programs, renderer, m, game: { R: { render } }, G: { renderer, scene } };
}

test('first draws reach hidden, empty, unpainted and faded materials, then restore everything', async () => {
  const f = firstDrawFixture(), { object, add, scene } = f;
  const ink = add(scene, object('ink', { _painted: new Uint8Array(1) }));
  Object.setPrototypeOf(ink, { selectVisible() { this.geometry.setDrawRange(0, 0); } });
  const blobs = add(scene, object('blobs', { isInstancedMesh: true, count: 0 }));
  add(scene, object('unused', { program: null }));
  add(scene, object('drawn', { frustumCulled: false }));
  const root = add(scene, object('root', { isMesh: false, program: null, visible: false }));
  const plain = { name: 'plain' }, faded = { name: 'faded' }, twin = { name: 'twin' };
  for (const x of [plain, faded, twin]) f.programs.set(x, { currentProgram: { id: x.name } });
  let fade = false, own = plain;
  const body = add(root, object('body', { material: plain, program: 'plain', visible: false, userData: { iwMat: 'skin' } }));
  Object.defineProperty(body, 'material', { get: () => (fade && own === plain ? faded : own), 
    // self-occlusion.mjs maps a faded clone back to its source.
    set: (v) => { own = v === faded ? plain : v; } });
  f.m.actors = [{ character: {
    root, lodSets: [{ list: [body] }], _ditherMat: () => twin,
    withAimFade(fn) { fade = true; try { return fn(); } finally { fade = false; } },
  } }];
  const result = await warmFirstDraws(f.game, f.m, f.G, { wait: async () => {} });
  assert.equal(result.skipped, 0);
  assert.deepEqual([...new Set(f.drawn)].sort(), ['blobs', 'faded', 'ink', 'plain', 'twin']);
  assert.equal(f.drawn[0], 'ink');
  assert.equal(blobs.count, 0);
  assert.equal(own, plain);
  assert.ok(!root.visible && !body.visible && body.frustumCulled && !Object.hasOwn(ink, 'selectVisible'));
  assert.equal(body.geometry.drawRange.count, Infinity);
});

test('first draws stop with the match, stay inside the budget and restore after a failed frame', async () => {
  const f = firstDrawFixture();
  const hidden = Array.from({ length: 4 }, (_, i) => f.add(f.scene, f.object('m' + i, { visible: false })));
  let clock = 0;
  const wait = async () => { clock += 10; };
  const budget = await warmFirstDraws(f.game, f.m, f.G, { wait, now: () => clock, budgetMs: 15, perFrame: 1 });
  assert.deepEqual([budget.drawn, budget.skipped], [2, 2]);
  const warned = [];
  f.game.R.render = () => { f.m.state = 'intro'; throw new Error('draw'); };
  const failed = await warmFirstDraws(f.game, f.m, f.G, { wait, perFrame: 1, warn: (...a) => warned.push(a) });
  assert.deepEqual([failed.drawn, failed.skipped], [0, 4]);
  assert.equal(warned.length, 1);
  assert.ok(hidden.every((o) => !o.visible && o.geometry.drawRange.count === Infinity));
});

test('a running match is never prepared, except while its lost context is made again', async () => {
  const f = firstDrawFixture(), wait = async () => {};
  f.add(f.scene, f.object('hidden', { visible: false }));
  f.m.state = 'playing';
  assert.equal((await warmFirstDraws(f.game, f.m, f.G, { wait })).drawn, 0);
  f.m._contextRebuilding = true;
  assert.equal((await warmFirstDraws(f.game, f.m, f.G, { wait })).drawn, 1);

  const compiled = async change => {
    const r = makeRenderer(), m = { attract: false, state: 'playing', ...change };
    await warmFirstUseMatchPrograms({ match: m, R: { composer: { readBuffer: {} } } }, m, { current: () => true },
      { renderer: r, camera: {}, scene: {}, paint: { rt: {}, scene: {}, cam: {}, dryMesh: {} }, projectiles: { warmS3Shapes: () => [{ name: 'shape' }] } });
    return r.compileAsyncCalls.length;
  };
  assert.equal(await compiled({}), 0);
  assert.ok(await compiled({ _contextRebuilding: true }) > 0);
});

test('first draws count neither a no-op frame nor unrelated post/shadow submissions', async () => {
  const f = firstDrawFixture();
  const candidate = f.add(f.scene, f.object('candidate', { visible: false }));
  const unrelated = f.add(f.scene, f.object('irrelevant', { frustumCulled: false }));
  f.game.R.render = () => {
    f.renderer.renderBufferDirect(null, {}, candidate.geometry, candidate.material, candidate);
    f.renderer.renderBufferDirect(null, f.scene, unrelated.geometry, unrelated.material, unrelated);
  };
  const result = await warmFirstDraws(f.game, f.m, f.G, { wait: async () => {} });
  assert.equal(f.renderer.info.render.triangles, 2);
  assert.deepEqual([result.drawn, result.skipped], [0, 1]);
});

test('first draws build the ink stamp pipelines on a small target without touching the atlases', async () => {
  const f = firstDrawFixture(), log = [];
  const atlas = (name) => ({ name, clone: () => ({
    name: name + ':copy', texture: { generateMipmaps: true }, setSize(w, h) { this.size = [w, h]; }, dispose() { log.push('dispose ' + name); },
  }) });
  let target = 'previous';
  f.renderer.getRenderTarget = () => target;
  f.renderer.setRenderTarget = (t) => { target = t; };
  f.renderer.render = (o) => {
    f.renderer.renderBufferDirect(null, o, o.geometry, o.material, o, null);
    log.push([target.name, ...target.size, target.texture.generateMipmaps, o.name, o.visible,
      o.geometry.drawRange.count, o.geometry.instanceCount].join(' '));
  };
  const stamp = f.object('stamp');
  stamp.geometry.isInstancedBufferGeometry = true;
  stamp.geometry.instanceCount = 0;
  const dry = f.object('dry', { visible: false }), fine = f.object('fine'), unused = f.object('unused', { program: null });
  f.G.paint = {
    rt: atlas('ink'), cam: {}, mesh: f.object('slow path'), dryMesh: dry,
    [Symbol.for('inkwave.native-paint-transfer.state.v1')]: { warmMesh: stamp },
    nativeDetail: { target: atlas('fine ink'), camera: {}, mesh: fine, _dryMesh: unused },
  };
  const result = await warmFirstDraws(f.game, f.m, f.G, { wait: async () => {} });
  assert.equal(result.paint, 3);
  assert.deepEqual(log, [
    'ink:copy 4 4 false stamp true 3 1', 'ink:copy 4 4 false dry true 3 ', 'dispose ink',
    'fine ink:copy 4 4 false fine true 3 ', 'dispose fine ink',
  ]);
  assert.equal(target, 'previous');
  assert.equal(stamp.geometry.instanceCount, 0);
  assert.ok(!dry.visible && dry.geometry.drawRange.count === Infinity);
  // A failing ink draw must not lose the other first draws.
  f.add(f.scene, f.object('shot', { visible: false }));
  f.renderer.render = () => { throw new Error('ink'); };
  const warned = [];
  const after = await warmFirstDraws(f.game, f.m, f.G, { wait: async () => {}, warn: (...a) => warned.push(a) });
  assert.deepEqual([after.paint, after.drawn, warned.length], [0, 1, 1]);
  assert.equal(target, 'previous');
});

test('first draws show special keepers only during their own frame and prepare their shadows', async () => {
  const f = firstDrawFixture(), { object, add, scene } = f;
  Object.assign(scene, {
    add(o) { add(scene, o); }, remove(o) { scene.children.splice(scene.children.indexOf(o), 1); o.parent = null; },
  });
  f.renderer.shadowMap = { needsUpdate: false };
  const shadows = [], render = f.game.R.render;
  f.game.R.render = () => { shadows.push(f.renderer.shadowMap.needsUpdate); f.renderer.shadowMap.needsUpdate = false;
    reached.push([]); scene.traverse((o) => { if (o.layers?.mask) reached.at(-1).push(o.name); }); render(); };
  add(scene, object('shot', { visible: false }));
  const group = object('keepers', { isMesh: false, program: null });
  const vac = add(group, object('vac', { castShadow: true, layers: { mask: 1 } }));
  add(vac, object('pack', { layers: { mask: 1 } }));
  add(group, object('never compiled', { program: null, layers: { mask: 1 } }));
  const reached = [];
  let open = 0;
  f.G.withSpecialKeepers = (use) => { open++; try { return use(group); } finally { open--; } };
  const result = await warmFirstDraws(f.game, f.m, f.G, { wait: async () => assert.equal(open, 0), perFrame: 1 });
  assert.deepEqual([result.drawn, result.skipped], [3, 0]);
  assert.deepEqual(f.drawn, ['shot', 'vac', 'pack']);
  assert.deepEqual(reached, [[], ['vac'], ['pack']]);
  group.traverse((o) => assert.ok(!o.layers || o.layers.mask === 1));
  assert.deepEqual(shadows, [false, true, false]);
  assert.equal(scene.children.includes(group), false);
  assert.equal(f.renderer.shadowMap.needsUpdate, true);
});

test('first draws take what cannot have been shown yet before culled scenery and tier twins', () => {
  const f = firstDrawFixture(), { object, add, scene } = f;
  add(scene, object('stage'));
  const root = add(scene, object('root', { isMesh: false, program: null }));
  const body = add(root, object('body', { userData: { iwMat: 'skin' } })), twin = { name: 'twin' };
  f.programs.set(twin, { currentProgram: { id: 'twin' } });
  add(scene, object('splash', { visible: false }));
  const cold = add(scene, object('roller', { visible: false }));
  cold._iwDeferredInk = true;
  cold.geometry.index = { array: new Uint16Array(3) };
  add(scene, object('drops', { isInstancedMesh: true, count: 0 }));
  const actors = [{ character: { root, lodSets: [{ list: [body] }], _ditherMat: () => twin } }];
  const order = collectFirstDraws(f.renderer, scene, actors, object('special')).map((j) => (j.material || j.o.material).name);
  assert.deepEqual(order, ['splash', 'drops', 'special', 'body', 'stage', 'twin']);
});

test('the boot scene is compiled for the target it is drawn into, and no state outlasts the call', async () => {
  const { arenaCompiler } = await import('../match-load-shader-warm.mjs');
  const canvas = { name: 'before' }, target = { name: 'paint' }, calls = [];
  let bound = [canvas, 3, 1], finish;
  const renderer = {
    getRenderTarget: () => bound[0], getActiveCubeFace: () => bound[1], getActiveMipmapLevel: () => bound[2],
    setRenderTarget(t, face = 0, mip = 0) { bound = [t, face, mip]; },
    compileAsync(...args) { calls.push(['async', bound[0], ...args]); return new Promise(done => { finish = done; }); },
    compile(...args) { calls.push(['sync', bound[0], ...args]); throw Error('lost'); },
  };
  const arena = arenaCompiler(renderer, target);
  const pending = arena.compileAsync('scene', 'camera');
  assert.deepEqual(bound, [canvas, 3, 1], 'restored while the programs still link');
  finish(); await pending;
  assert.throws(() => arena.compile('scene', 'camera'), /lost/);
  assert.deepEqual(bound, [canvas, 3, 1], 'restored after a failure');
  assert.deepEqual(calls, [['async', target, 'scene', 'camera'], ['sync', target, 'scene', 'camera']]);
  assert.equal(arenaCompiler(renderer, undefined), renderer, 'without a target the renderer compiles as before');

  const main = adaptBuildSource('src/main.js', fs.readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8'));
  assert.match(main, /const arena = arenaCompiler\(G\.renderer, G\.paint\?\.rt\);\s+try \{ await arena\.compileAsync\(scene, camera\); \} catch \{ arena\.compile\(scene, camera\); \}/);
  assert.doesNotMatch(main, /G\.renderer\.compile(?:Async)?\(scene, camera\)/);
});
