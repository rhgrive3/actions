import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

if (!vm.SourceTextModule) {
  test('native env profile regression subprocess', () => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(
      process.execPath,
      ['--experimental-vm-modules', '--test', fileURLToPath(import.meta.url)],
      { env, stdio: 'pipe' },
    );
  });
} else {
  async function loadNativeWorldModule(search = '') {
    const context = vm.createContext({
      console,
      URLSearchParams,
      location: { search },
      performance,
      Map,
      Set,
      Promise,
      DOMException,
    });
    const make = (values) =>
      new vm.SyntheticModule(
        Object.keys(values),
        function () {
          for (const [k, v] of Object.entries(values)) this.setExport(k, v);
        },
        { context },
      );

    const noop = () => {};
    const deps = {
      three: make(THREE),
      '../../../src/core/ctx.js': make({ G: {} }),
      '../../../src/world/paint.js': make({ PaintSystem: class {} }),
      '../../../src/game/nav.js': make({ NavGraph: class {} }),
      '../../../src/game/minimap.js': make({ Minimap: class {} }),
      '../../../src/fx/swimWake.js': make({ SwimWake: class {} }),
      './native-load.mjs': make({ releaseNativeTextureWorkers: noop }),
      './native-level.mjs': make({ NativeLevel: class {} }),
      './native-physics.mjs': make({ NativePhysics: class {} }),
      './native-render.mjs': make({
        nativeDisplay: noop,
        nativeInkGeometry: noop,
        nativeInkMaterial: noop,
      }),
      './native-env-cull.mjs': make({
        collectEeltailOccluderTriangles: () => null,
        installEeltailEnvCull: () => null,
        clearEeltailEnvCull: noop,
      }),
      './native-ink-chunks.mjs': make({ NativeInkMesh: class {} }),
      './native-texture-budget.mjs': make({ nativeStageTextureCaps: noop }),
      './native-gpu-budget.mjs': make({
        nativeGpuTier: noop,
        nativeRenderCaps: noop,
        nativeTextureProfile: noop,
        nativeCompressedTextureSupport: noop,
        applyNativeGpuBudget: noop,
        watchNativeContextLoss: noop,
      }),
      './source-menu.mjs': make({
        sourceLoadingStatus: noop,
        showNativeWorldRecovery: noop,
      }),
    };

    const src = fs.readFileSync(
      new URL('../runtime/native-world.mjs', import.meta.url),
      'utf8',
    );
    const mod = new vm.SourceTextModule(src, { context });
    await mod.link((spec) => {
      if (!deps[spec]) throw new Error(`unexpected import: ${spec}`);
      return deps[spec];
    });
    await mod.evaluate();
    return mod.namespace;
  }

  function makeMockEnv() {
    const root = new THREE.Group();
    root.name = 'Environment';

    const byName = new Map();
    const addNode = (name, parent = root) => {
      const o = new THREE.Object3D();
      o.name = name;
      o.visible = true;
      parent.add(o);
      byName.set(name, o);
      return o;
    };

    addNode('SkyDome');
    addNode('Sun');
    addNode('SkyFill');
    addNode('Sea');
    addNode('CitySkyline');
    const terrain = addNode('Terrain');
    addNode('Terrain:q1', terrain);
    addNode('Terrain:q2', terrain);
    addNode('Terrain:q3', terrain);
    const far = addNode('FarScenery');
    addNode('FarScenery:containers', far);
    const trees = addNode('Trees');
    for (let i = 0; i < 5; i++) addNode(`Trees:${i}`, trees);
    addNode('Sailboats');
    addNode('Buoys');
    addNode('Gulls');
    addNode('FerrisWheel');
    addNode('LighthouseBeam');

    return { root, byName };
  }

  test('NATIVE_STAGE_ENV_PROFILE invariants preserve SkyDome/lights and §8.2 sightlines', async () => {
    const { NATIVE_STAGE_ENV_PROFILE } = await loadNativeWorldModule('');
    const forbidden = new Set(['SkyDome', 'Sun', 'SkyFill', 'Environment']);
    for (const [stage, names] of Object.entries(NATIVE_STAGE_ENV_PROFILE)) {
      for (const n of names) {
        assert.ok(!forbidden.has(n), `${stage} must never hide ${n}`);
      }
    }

    // eeltail must preserve Sea, Terrain (q0), Terrain:q1, Terrain:q2, Trees:0, Trees:2, FarScenery
    const eeltail = new Set(NATIVE_STAGE_ENV_PROFILE.eeltail);
    for (const keep of ['Sea', 'Terrain', 'Terrain:q1', 'Terrain:q2', 'Trees', 'Trees:0', 'Trees:2', 'FarScenery']) {
      assert.ok(!eeltail.has(keep), `eeltail must preserve ${keep}`);
    }
    for (const hide of ['CitySkyline', 'Terrain:q3', 'Trees:1', 'Trees:3', 'Trees:4']) {
      assert.ok(eeltail.has(hide), `eeltail should hide ${hide}`);
    }

    // umami hides all harbor-bay meshes
    const umami = new Set(NATIVE_STAGE_ENV_PROFILE.umami);
    for (const hide of ['CitySkyline', 'Terrain', 'Terrain:q1', 'Terrain:q2', 'Terrain:q3', 'Trees', 'Sea', 'FarScenery', 'Sailboats', 'Buoys', 'Gulls', 'FerrisWheel', 'LighthouseBeam']) {
      assert.ok(umami.has(hide), `umami should hide ${hide}`);
    }
  });

  test('applyNativeEnvProfile / clearNativeEnvProfile round-trips cleanly across umami -> custom -> eeltail -> brinewater -> undertow -> umami', async () => {
    const { applyNativeEnvProfile, clearNativeEnvProfile } = await loadNativeWorldModule('?nativePerfExperiment=env-profile');
    const env = makeMockEnv();
    const allVisible = () => [...env.byName.values()].every((o) => o.visible === true);

    assert.ok(allVisible());

    // 1. umami
    const uRes = applyNativeEnvProfile(env, 'umami');
    assert.ok(uRes && uRes.stageId === 'umami');
    assert.equal(env.byName.get('SkyDome').visible, true);
    assert.equal(env.byName.get('Sun').visible, true);
    assert.equal(env.byName.get('SkyFill').visible, true);
    assert.equal(env.byName.get('CitySkyline').visible, false);
    assert.equal(env.byName.get('Sea').visible, false);
    assert.equal(env.byName.get('Terrain').visible, false);
    assert.equal(env.byName.get('Trees').visible, false);
    assert.equal(env.byName.get('Sailboats').visible, false);
    assert.equal(env.byName.get('Buoys').visible, false);
    assert.equal(env.byName.get('Gulls').visible, false);
    assert.equal(env.byName.get('FerrisWheel').visible, false);
    assert.equal(env.byName.get('LighthouseBeam').visible, false);

    // 2. custom stage (clear)
    clearNativeEnvProfile(env);
    assert.ok(allVisible(), 'all Environment meshes restored on custom stage');
    assert.equal(env._nativeEnvProfileState, null);
    assert.equal(env._clearNativeEnvProfile, null);

    // 3. eeltail
    const eRes = applyNativeEnvProfile(env, 'eeltail');
    assert.ok(eRes && eRes.stageId === 'eeltail');
    assert.equal(env.byName.get('CitySkyline').visible, false);
    assert.equal(env.byName.get('Terrain:q3').visible, false);
    assert.equal(env.byName.get('Trees:1').visible, false);
    assert.equal(env.byName.get('Trees:3').visible, false);
    assert.equal(env.byName.get('Trees:4').visible, false);
    assert.equal(env.byName.get('Sea').visible, true);
    assert.equal(env.byName.get('Terrain').visible, true);
    assert.equal(env.byName.get('Terrain:q1').visible, true);
    assert.equal(env.byName.get('Terrain:q2').visible, true);
    assert.equal(env.byName.get('Trees').visible, true);
    assert.equal(env.byName.get('Trees:0').visible, true);
    assert.equal(env.byName.get('Trees:2').visible, true);

    // 4. direct switch eeltail -> brinewater (must restore eeltail-only hides first)
    applyNativeEnvProfile(env, 'brinewater');
    assert.equal(env.byName.get('Trees:1').visible, true, 'eeltail hide of Trees:1 restored on brinewater');
    assert.equal(env.byName.get('Trees:0').visible, false);
    assert.equal(env.byName.get('Terrain').visible, true);
    assert.equal(env.byName.get('Terrain:q1').visible, false);
    assert.equal(env.byName.get('Sea').visible, true);

    // 5. undertow
    applyNativeEnvProfile(env, 'undertow');
    assert.equal(env.byName.get('Terrain:q1').visible, true, 'brinewater hide of Terrain:q1 restored on undertow');
    assert.equal(env.byName.get('Trees').visible, false);
    assert.equal(env.byName.get('Sea').visible, true);
    assert.equal(env.byName.get('Sailboats').visible, false);

    // 6. umami -> clear via env._clearNativeEnvProfile()
    applyNativeEnvProfile(env, 'umami');
    assert.equal(env.byName.get('Sea').visible, false);
    env._clearNativeEnvProfile();
    assert.ok(allVisible(), 'zero leaked hidden flags after env._clearNativeEnvProfile()');
  });

  test('all four static profiles require explicit opt-in and the opt-out wins', async () => {
    for (const search of ['', '?nativePerfExperiment=rt2-r11f', '?nativePerfExperiment=no-env-profile',
      '?nativePerfExperiment=env-profile-suffix', '?nativePerfExperiment=env-profile,no-env-profile']) {
      const { NATIVE_STAGE_ENV_PROFILE, applyNativeEnvProfile } = await loadNativeWorldModule(search);
      for (const stage of Object.keys(NATIVE_STAGE_ENV_PROFILE)) {
        const env = makeMockEnv();
        assert.equal(applyNativeEnvProfile(env, stage), null, stage + ' ' + search);
        for (const o of env.byName.values()) assert.equal(o.visible, true);
        assert.equal(env._nativeEnvProfileState, null);
      }
    }
    const opts = '?nativePerfExperiment=rt2-r11f,env-profile';
    const { NATIVE_STAGE_ENV_PROFILE, applyNativeEnvProfile } = await loadNativeWorldModule(opts);
    for (const stage of Object.keys(NATIVE_STAGE_ENV_PROFILE)) {
      const env = makeMockEnv();
      assert.ok(applyNativeEnvProfile(env, stage).hiddenCount > 0);
    }
    assert.equal(applyNativeEnvProfile(makeMockEnv(), 'constructor'), null);
  });

  test('composed environment.js chunks Trees into 5 frustum-culled per-island InstancedMeshes and visibility-gates _animate()', () => {
    const raw = fs.readFileSync(
      new URL('../../../inkwave-public/src/world/environment.js', import.meta.url),
      'utf8',
    );
    const composed = adaptBuildSource('src/world/environment.js', raw);

    // Extract _chunkTreesByIsland
    const chunkStart = composed.indexOf('  _chunkTreesByIsland() {');
    const chunkEnd = composed.indexOf('\n  update(dt, camera) {', chunkStart);
    assert.ok(chunkStart > 0 && chunkEnd > chunkStart, '_chunkTreesByIsland present in composed environment.js');
    const chunkFn = vm.runInNewContext(
      `(${composed.slice(chunkStart, chunkEnd).trim().replace(/^_chunkTreesByIsland\(/, 'function(')})`,
      { THREE },
    );

    const geo = new THREE.BoxGeometry(1, 2, 1);
    const mat = new THREE.MeshBasicMaterial();
    const centers = [
      [-639.61, 22.34],
      [-167.76, -248.71],
      [235.0, -407.03],
      [-75.34, 1077.37],
      [-891.01, 453.99],
    ];
    const counts = [60, 14, 22, 26, 30];
    const total = counts.reduce((a, b) => a + b, 0);
    const trees = new THREE.InstancedMesh(geo, mat, total);
    trees.name = 'Trees';
    trees.renderOrder = 0.25;
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color('#79b86a');
    let idx = 0;
    for (let c = 0; c < centers.length; c++) {
      for (let k = 0; k < counts[c]; k++) {
        m4.makeTranslation(centers[c][0] + (k % 5) * 2, 10, centers[c][1] + Math.floor(k / 5) * 2);
        trees.setMatrixAt(idx, m4);
        trees.setColorAt(idx, col);
        idx++;
      }
    }
    const env = { trees, _treeChunks: null };
    const chunks = chunkFn.call(env);
    assert.equal(chunks.length, 5);
    assert.equal(trees.count, 0, 'parent Trees InstancedMesh has count=0 after chunking');
    assert.deepEqual(Array.from(chunks, (c) => c.name), ['Trees:0', 'Trees:1', 'Trees:2', 'Trees:3', 'Trees:4']);
    assert.deepEqual(Array.from(chunks, (c) => c.count), counts);
    for (const ch of chunks) {
      assert.equal(ch.frustumCulled, true);
      assert.equal(ch.renderOrder, 0.25);
      assert.ok(ch.boundingSphere && ch.boundingSphere.radius < 100, `${ch.name} has tight bounding sphere`);
    }

    // Extract _animate and verify visibility gating skips hidden life meshes
    const animStart = composed.indexOf('  _animate() {');
    const animEnd = composed.indexOf('\n  dispose() {', animStart);
    assert.ok(animStart > 0 && animEnd > animStart, '_animate present');
    const animateFn = vm.runInNewContext(
      `(${composed.slice(animStart, animEnd).trim().replace(/^_animate\(/, 'function(')})`,
      {
        _e: { set() {} },
        _m4: { compose() {} },
        _v: { set() { return {}; } },
        _q: { setFromEuler() { return {}; } },
        _s: { setScalar() { return {}; } },
        WATER_Y: -1.6,
        smooth: () => 0.5,
      },
    );

    const hiddenOwner = {
      time: 2.0,
      moored: [],
      sailboats: [{ a: 0, w: 1, d: 100, phase: 0, s: 1 }],
      sailInst: { visible: false, setMatrixAt() { throw new Error('should skip hidden sailboats'); }, instanceMatrix: { needsUpdate: false, array: new Float32Array(16), clearUpdateRanges() {}, addUpdateRange() {} } },
      buoys: [{ x: 10, z: 10, phase: 0, s: 1 }],
      buoyInst: { visible: false, setMatrixAt() { throw new Error('should skip hidden buoys'); }, instanceMatrix: { needsUpdate: false, array: new Float32Array(16), clearUpdateRanges() {}, addUpdateRange() {} } },
      gulls: [{ a0: 0, w: 1, cx: 0, cz: 0, r: 10, h: 10, s: 1 }],
      gullInst: { visible: false, setMatrixAt() { throw new Error('should skip hidden gulls'); }, instanceMatrix: { needsUpdate: false, array: new Float32Array(16), clearUpdateRanges() {}, addUpdateRange() {} } },
      ferris: { visible: false, rotation: { z: 0 } },
      lhBeam: { visible: false, rotation: { y: 0 } },
      waterHeightAt: () => -1.6,
    };
    animateFn.call(hiddenOwner);
    assert.equal(hiddenOwner.sailInst.instanceMatrix.needsUpdate, false);
    assert.equal(hiddenOwner.buoyInst.instanceMatrix.needsUpdate, false);
    assert.equal(hiddenOwner.gullInst.instanceMatrix.needsUpdate, false);
    assert.equal(hiddenOwner.ferris.rotation.z, 0);
    assert.equal(hiddenOwner.lhBeam.rotation.y, 0);
  });
}
