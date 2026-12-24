import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import * as nativeWork from '../runtime/native-work.mjs';
import * as nativeZFighting from '../runtime/native-zfighting.mjs';
import { adaptReflSkip } from '../../local-quality/refl-skip-adapter.mjs';
import { adaptNativeEnvOverdrawSource } from '../../local-quality/native-env-overdraw-adapter.mjs';
import { emitPrebuiltEeltailV9 } from '../tools/experimental/emit-prebuilt-eeltail-v9.mjs';

if (!vm.SourceTextModule) {
  test('eeltail experiments regression subprocess', () => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(
      process.execPath,
      ['--experimental-vm-modules', '--test', fileURLToPath(import.meta.url)],
      { env, stdio: 'pipe' },
    );
  });
} else {
  async function loadRuntimeModules(search = '') {
    const context = vm.createContext({
      console,
      URLSearchParams,
      location: { search },
      performance,
      Float32Array,
      Float64Array,
      Uint32Array,
      Uint16Array,
      Int32Array,
      Map,
      Set,
      Promise,
    });
    const make = (values) =>
      new vm.SyntheticModule(
        Object.keys(values),
        function () {
          for (const [k, v] of Object.entries(values)) this.setExport(k, v);
        },
        { context },
      );

    const deps = {
      three: make(THREE),
      './native-work.mjs': make(nativeWork),
      '../../../src/world/levelMaterial.js': make({
        createLevelMaterial() {
          throw new Error('unused');
        },
      }),
      './native-paint-detail.mjs': make({
        enableNativePaintDetail() {},
      }),
      './native-zfighting.mjs': make(nativeZFighting),
    };

    const renderMod = new vm.SourceTextModule(
      fs.readFileSync(new URL('../runtime/native-render.mjs', import.meta.url), 'utf8'),
      { context },
    );
    await renderMod.link((spec) => {
      assert.ok(deps[spec], `unexpected native-render dep: ${spec}`);
      return deps[spec];
    });
    await renderMod.evaluate();
    deps['./native-render.mjs'] = renderMod;

    const envCullMod = new vm.SourceTextModule(
      fs.readFileSync(new URL('../runtime/native-env-cull.mjs', import.meta.url), 'utf8'),
      { context },
    );
    await envCullMod.link((spec) => {
      assert.ok(deps[spec], `unexpected native-env-cull dep: ${spec}`);
      return deps[spec];
    });
    await envCullMod.evaluate();

    return { render: renderMod.namespace, envCull: envCullMod.namespace };
  }

  function makeVertex(x, y, z, nx = 0, ny = 1, nz = 0, u = 0, v = 0) {
    return [x, y, z, nx, ny, nz, u, v];
  }

  function packStage(stageId, materials, objectSpecs) {
    const verts = [];
    const idx = [];
    const objects = [];
    for (const spec of objectSpecs) {
      const vo = verts.length / 8;
      const io = idx.length;
      for (const v of spec.verts) verts.push(...v);
      for (const i of spec.indices) idx.push(i);
      objects.push({
        name: spec.name,
        material: spec.material,
        active: true,
        vo,
        vc: spec.verts.length,
        io,
        ic: spec.indices.length,
        ...(spec.extra || {}),
      });
    }
    return {
      manifest: {
        id: stageId,
        materials,
        objects,
      },
      vertices: new Float32Array(verts),
      indices: new Uint32Array(idx),
    };
  }

  function findMeshByObjectName(group, name) {
    for (const child of group.children) {
      if (child?.userData?.nativeObject?.name === name) return child;
      const batched = child?.userData?.nativeBatchedObjects;
      if (Array.isArray(batched) && batched.some((o) => o?.name === name)) return child;
    }
    return null;
  }

  test('rebuildForArena preserves #581 invalidation -> marina -> clearNativeEnvCull order and call counts', () => {
    const src = fs.readFileSync(
      new URL('../../../inkwave-public/src/world/environment.js', import.meta.url),
      'utf8',
    );
    const replace = (code, before, after, label) => {
      const idx = code.indexOf(before);
      assert.notEqual(idx, -1, `anchor missing for ${label}`);
      return code.slice(0, idx) + after + code.slice(idx + before.length);
    };
    const adapted = adaptNativeEnvOverdrawSource(
      'src/world/environment.js',
      adaptReflSkip('src/world/environment.js', src, replace),
      replace,
    );
    const match = adapted.match(/rebuildForArena\(bounds, rects\)\s*\{[\s\S]*?\n  \}/);
    assert.ok(match, 'rebuildForArena body found');
    const body = match[0];
    const invIdx = body.indexOf('this._invalidateReflSkips();');
    const marinaIdx = body.indexOf('this._marina = this._stageMarina();');
    const clearIdx = body.indexOf('this._clearNativeEnvCull?.();');
    const boundsIdx = body.indexOf('this.bounds = { ...bounds };');
    assert.ok(invIdx > 0 && marinaIdx > invIdx && clearIdx > marinaIdx && boundsIdx > clearIdx);
    assert.equal(body.match(/_invalidateReflSkips\(\)/g)?.length, 1);
    assert.equal(body.match(/_clearNativeEnvCull\?\.\(\)/g)?.length, 1);
  });

  test('eeltail-env-cull excludes dynamic Buoys and FerrisWheel while culling occluded static meshes', async () => {
    const defaultOff = await loadRuntimeModules('');
    assert.equal(defaultOff.envCull.installNativeEnvCull({ root: new THREE.Group() }, new THREE.Group(), 'inkblot'), null, 'native-env-cull must be default OFF');
    const { envCull } = await loadRuntimeModules('?nativePerfExperiment=native-env-cull');

    // Large static opaque occluder wall at z = -10 spanning x in [-20, 20], y in [-10, 10]
    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [-20, -10, -10, 20, -10, -10, 20, 10, -10, -20, 10, -10],
        3,
      ),
    );
    wallGeo.setIndex([0, 1, 2, 0, 2, 3]);
    const wallMat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.userData.nativeObject = { name: 'Wall', dynamic: false };
    const displayGroup = new THREE.Group();
    displayGroup.add(wall);

    const envRoot = new THREE.Group();

    // Dynamic Buoys InstancedMesh initialized at identity/origin before update() sets real coords
    const buoyGeo = new THREE.BoxGeometry(1, 1, 1);
    const buoys = new THREE.InstancedMesh(buoyGeo, new THREE.MeshStandardMaterial(), 1);
    buoys.name = 'Buoys';
    buoys.setMatrixAt(0, new THREE.Matrix4()); // identity at install time
    envRoot.add(buoys);

    // Dynamic rotating FerrisWheel
    const ferrisGeo = new THREE.BoxGeometry(2, 2, 2);
    const ferris = new THREE.Mesh(ferrisGeo, new THREE.MeshStandardMaterial());
    ferris.name = 'FerrisWheel';
    ferris.position.set(0, 0, -25);
    envRoot.add(ferris);

    // Static FarScenery mesh tucked behind the occluder wall at z = -25
    const farGeo = new THREE.BoxGeometry(2, 2, 2);
    const far = new THREE.Mesh(farGeo, new THREE.MeshStandardMaterial());
    far.name = 'FarScenery';
    far.position.set(0, 0, -25);
    envRoot.add(far);

    const env = { root: envRoot };
    const metrics = envCull.installNativeEnvCull(env, displayGroup, 'inkblot');
    assert.ok(metrics, 'env cull installed on eeltail');
    assert.ok(metrics.hookedMeshes.includes('FarScenery'));
    assert.equal(metrics.hookedMeshes.includes('Buoys'), false, 'Buoys must not be static-bounds hooked');
    assert.equal(metrics.hookedMeshes.includes('FerrisWheel'), false, 'FerrisWheel must not be static-bounds hooked');

    // Now move Buoys into center view (just like Environment.update() does after construction)
    buoys.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, -5));
    buoys.instanceMatrix.needsUpdate = true;

    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 500);
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, -10);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    const renderer = {
      getDrawingBufferSize(out) {
        return out.set(1280, 720);
      },
    };
    const scene = new THREE.Scene();

    // Dynamic Buoys and FerrisWheel remain completely unculled
    buoys.onBeforeRender(renderer, scene, camera, buoyGeo, buoys.material, null);
    assert.equal(buoys.count, 1, 'Buoys count must remain 1 after post-install matrix update');
    ferris.onBeforeRender(renderer, scene, camera, ferrisGeo, ferris.material, null);
    assert.equal(ferrisGeo.drawRange.count, Infinity, 'FerrisWheel drawRange must remain untouched');

    // Static FarScenery behind the wall is culled onBeforeRender and restored onAfterRender
    far.onBeforeRender(renderer, scene, camera, farGeo, far.material, null);
    assert.equal(farGeo.drawRange.count, 0, 'Occluded static FarScenery should be culled');
    far.onAfterRender(renderer, scene, camera, farGeo, far.material, null);
    assert.equal(farGeo.drawRange.count, Infinity, 'FarScenery drawRange restored after render');

    envCull.clearNativeEnvCull(env);
    assert.equal(env._nativeEnvCullState, null);

    const offMod = await loadRuntimeModules('');
    assert.equal(offMod.envCull.installNativeEnvCull(env, displayGroup, 'inkblot'), null);
  });

  test('eeltail-dedup and eeltail-dedup-alpha preserve winding, UV, normal, cone, rule boundaries, and >=512 tile culler', async () => {
    const { render } = await loadRuntimeModules('?nativePerfExperiment=eeltail-dedup,eeltail-dedup-alpha');
    const materials = {
      opaqueMat: { color: [0.8, 0.8, 0.8] },
      // Its own tint keeps this mesh out of the opaqueMat batch.
      treeMat: { color: [0.8, 0.8, 0.8], tint: '#c0c0c0' },
      alphaMat: { color: [0.8, 0.8, 0.8], hasAlpha: true },
      glassMat: { color: [0.8, 0.9, 1.0], transparent: true, opacity: 0.4 },
    };

    const triA = [
      makeVertex(0, 0, 0, 0, 1, 0, 0, 0),
      makeVertex(1, 0, 0, 0, 1, 0, 1, 0),
      makeVertex(0, 0, 1, 0, 1, 0, 0, 1),
    ];
    const triB = [
      makeVertex(5, 0, 0, 0, 1, 0, 0, 0),
      makeVertex(6, 0, 0, 0, 1, 0, 1, 0),
      makeVertex(5, 0, 1, 0, 1, 0, 0, 1),
    ];
    // Same pos/normal as triA, different UV on vertex 2
    const triADiffUV = [
      makeVertex(0, 0, 0, 0, 1, 0, 0, 0),
      makeVertex(1, 0, 0, 0, 1, 0, 1, 0),
      makeVertex(0, 0, 1, 0, 1, 0, 0, 0.5),
    ];
    // Same pos/UV as triA, different normal
    const triADiffNorm = [
      makeVertex(0, 0, 0, 0, -1, 0, 0, 0),
      makeVertex(1, 0, 0, 0, -1, 0, 1, 0),
      makeVertex(0, 0, 1, 0, -1, 0, 0, 1),
    ];

    // Large opaque mesh: 300 unique triangles + 300 exact duplicates = 600 pre-dedup (>=512), 300 post-dedup
    const treeVerts = [];
    const treeIdx = [];
    for (let i = 0; i < 300; i++) {
      const base = treeVerts.length;
      const x = i * 2;
      treeVerts.push(
        makeVertex(x, 0, 0, 0, 1, 0, 0, 0),
        makeVertex(x + 1, 0, 0, 0, 1, 0, 1, 0),
        makeVertex(x, 0, 1, 0, 1, 0, 0, 1),
      );
      treeIdx.push(base, base + 1, base + 2);
      treeIdx.push(base + 1, base + 2, base); // cyclic same-winding duplicate
    }

    const stageData = packStage('eeltail', materials, [
      {
        name: 'OpaqueOrderAndDup',
        material: 'opaqueMat',
        // triA, triB, cyclic duplicate of triA (should drop only the 3rd tri, preserving triA then triB)
        verts: [...triA, ...triB],
        indices: [0, 1, 2, 3, 4, 5, 1, 2, 0],
      },
      {
        name: 'AlphaEdgeCases',
        material: 'alphaMat',
        // 0..2: triA
        // 3..5: triADiffUV (diff UV -> keep)
        // 6..8: triADiffNorm (diff normal -> keep)
        // plus reversed-winding triA (0, 2, 1 -> keep) and exact same-winding dup (1, 2, 0 -> drop)
        verts: [...triA, ...triADiffUV, ...triADiffNorm],
        indices: [0, 1, 2, 0, 2, 1, 3, 4, 5, 6, 7, 8, 1, 2, 0],
      },
      {
        name: 'UnderlaySkip',
        material: 'opaqueMat',
        verts: [...triA],
        indices: [0, 1, 2, 0, 1, 2],
        extra: { inkUnderlayMask: new Uint8Array([1, 1]) },
      },
      {
        name: 'GlassSkip',
        material: 'glassMat',
        verts: [...triA],
        indices: [0, 1, 2, 0, 1, 2],
        extra: { glass: true },
      },
      {
        name: 'TreeSlipBodyLike',
        material: 'treeMat',
        verts: treeVerts,
        indices: treeIdx,
      },
    ]);

    const display = render.nativeDisplay(stageData, new Map(), 'high');
    const metrics = display.group.userData.nativePerfMetrics;
    assert.equal(metrics.dedupOpaque, true);
    assert.equal(metrics.dedupAlpha, true);
    assert.equal(metrics.dedupAlphaRemoved, 1, 'only exact same-winding alphaTest duplicate removed');
    assert.equal(metrics.dedupOpaqueRemoved, 301, '1 from OpaqueOrderAndDup + 300 from TreeSlipBodyLike');

    // Verify AlphaEdgeCases kept 4 triangles (original, reversed-winding, diff-UV, diff-normal)
    const alphaMesh = findMeshByObjectName(display.group, 'AlphaEdgeCases');
    assert.ok(alphaMesh);
    assert.equal(alphaMesh.geometry.index.count, 12, '4 triangles kept in AlphaEdgeCases');

    // Verify Underlay and Glass were NOT deduplicated
    const underlayMesh = findMeshByObjectName(display.group, 'UnderlaySkip');
    assert.ok(underlayMesh);
    assert.equal(underlayMesh.geometry.index.count, 6, 'underlay duplicates untouched');

    const glassMesh = findMeshByObjectName(display.group, 'GlassSkip');
    assert.ok(glassMesh);
    assert.equal(glassMesh.geometry.index.count, 6, 'glass duplicates untouched');

    // Verify TreeSlipBodyLike kept 300 triangles AND retained its tile-culler hook (pre-dedup >= 512)
    const treeMesh = findMeshByObjectName(display.group, 'TreeSlipBodyLike');
    assert.ok(treeMesh);
    assert.equal(treeMesh.geometry.index.count, 900);
    assert.notEqual(
      treeMesh.onBeforeRender,
      THREE.Object3D.prototype.onBeforeRender,
      'pre-dedup >= 512 mesh retains tile-culling hook after shrinking below 512',
    );

    display.dispose();

    // Non-eeltail native stages also run dedup by default
    const otherStage = packStage('inkblot', materials, [
      {
        name: 'OpaqueOrderAndDup',
        material: 'opaqueMat',
        verts: [...triA],
        indices: [0, 1, 2, 0, 1, 2],
      },
    ]);
    const defaultMod = await loadRuntimeModules('');
    const otherDisplay = defaultMod.render.nativeDisplay(otherStage, new Map(), 'high');
    assert.equal(otherDisplay.group.userData.nativePerfMetrics.dedupRemovedTriangles, 1);
    otherDisplay.dispose();

    // Prebuilt stages marked bakedDedup: true skip redundant load-time JS dedup
    const bakedStage = packStage('eeltail', materials, [
      {
        name: 'OpaqueOrderAndDup',
        material: 'opaqueMat',
        verts: [...triA],
        indices: [0, 1, 2, 0, 1, 2],
      },
    ]);
    bakedStage.manifest.geometry = { vertices: 3, triangles: 2, bakedDedup: true };
    const bakedDisplay = defaultMod.render.nativeDisplay(bakedStage, new Map(), 'high');
    assert.equal(bakedDisplay.group.userData.nativePerfMetrics.dedupOpaque, false);
    assert.equal(bakedDisplay.group.userData.nativePerfMetrics.dedupAlpha, false);
    assert.equal(bakedDisplay.group.userData.nativePerfMetrics.dedupRemovedTriangles, 0);
    bakedDisplay.dispose();

    // Explicit opt-out via nativePerfDisable disables dedup completely
    const off = await loadRuntimeModules('?nativePerfDisable=native-dedup,native-dedup-alpha');
    const offDisplay = off.render.nativeDisplay(stageData, new Map(), 'high');
    assert.equal(offDisplay.group.userData.nativePerfMetrics.dedupRemovedTriangles, 0);
    offDisplay.dispose();
  });

  test('emit-prebuilt-eeltail-v9 validates inputs strictly and records original + experimental provenance', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eeltail-v9-test-'));
    try {
      const baseDir = path.join(tmpRoot, 'base');
      const v9Dir = path.join(tmpRoot, 'v9');
      const outDir = path.join(tmpRoot, 'out');
      fs.mkdirSync(baseDir, { recursive: true });
      fs.mkdirSync(v9Dir, { recursive: true });

      const dummyCol = Buffer.from([1, 2, 3, 4]);
      fs.writeFileSync(path.join(baseDir, 'collision.0.bin'), dummyCol);

      const baseStage = {
        converter: { name: 'orig-converter', version: '1.2.3' },
        manifest: {
          id: 'eeltail',
          geometry: { vertices: 3, triangles: 1 },
          objects: [{ name: 'ObjA', material: 'matA', active: true, vo: 0, vc: 3, io: 0, ic: 3 }],
        },
        arrays: {
          vertices: { type: 'Float32Array', length: 24, chunks: [] },
          indices: { type: 'Uint32Array', length: 3, chunks: [] },
          collision: { type: 'Uint8Array', length: 4, chunks: [{ file: 'collision.0.bin', bytes: 4, sha256: 'x' }] },
        },
      };
      fs.writeFileSync(path.join(baseDir, 'stage.json'), JSON.stringify(baseStage));

      const writeV9 = (vertsArr, idxArr, objs, rawVertsBuf = null, rawIdxBuf = null) => {
        fs.writeFileSync(
          path.join(v9Dir, 'vertices_v9.bin'),
          rawVertsBuf ?? Buffer.from(new Float32Array(vertsArr).buffer),
        );
        fs.writeFileSync(
          path.join(v9Dir, 'indices_v9.bin'),
          rawIdxBuf ?? Buffer.from(new Uint32Array(idxArr).buffer),
        );
        fs.writeFileSync(path.join(v9Dir, 'objects_v9.json'), JSON.stringify(objs));
      };

      const validVerts = [
        ...makeVertex(0, 0, 0, 0, 1, 0, 0, 0),
        ...makeVertex(2, 0, 0, 0, 1, 0, 1, 0),
        ...makeVertex(0, 0, 2, 0, 1, 0, 0, 1),
      ];
      const validObjs = [{ name: 'ObjA', material: 'matA', io: 0, ic: 3 }];
      writeV9(validVerts, [0, 1, 2], validObjs);

      // 1. Overlapping input/output paths must be rejected
      assert.throws(() => emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir: baseDir }), /overlap baseDir/);
      assert.throws(() => emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir: v9Dir }), /overlap v9Dir/);

      // 2. Misaligned buffers must be rejected
      writeV9(validVerts, [0, 1, 2], validObjs, Buffer.alloc(30), null);
      assert.throws(() => emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir }), /multiple of 32/);

      writeV9(validVerts, [0, 1, 2], validObjs, null, Buffer.alloc(6));
      assert.throws(() => emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir }), /multiple of 4/);

      // 3. Name/order mismatch must be rejected
      writeV9(validVerts, [0, 1, 2], [{ name: 'ObjB', material: 'matA', io: 0, ic: 3 }]);
      assert.throws(() => emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir }), /name\/order mismatch/);

      // 4. Material mismatch must be rejected
      writeV9(validVerts, [0, 1, 2], [{ name: 'ObjA', material: 'matB', io: 0, ic: 3 }]);
      assert.throws(() => emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir }), /material mismatch/);

      // 5. Non-multiple-of-3 ic must be rejected
      writeV9(validVerts, [0, 1, 2, 0], [{ name: 'ObjA', material: 'matA', io: 0, ic: 4 }]);
      assert.throws(() => emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir }), /multiple of 3/);

      // 6. Out-of-bounds index slice must be rejected
      writeV9(validVerts, [0, 1, 2], [{ name: 'ObjA', material: 'matA', io: 3, ic: 3 }]);
      assert.throws(() => emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir }), /exceeds indices_v9 length/);

      // 7. Out-of-range vertex index must be rejected
      writeV9(validVerts, [0, 1, 99], validObjs);
      assert.throws(() => emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir }), /out-of-range vertex/);

      // 8. Non-finite float value must be rejected
      const nanVerts = [...validVerts];
      nanVerts[1] = Number.NaN;
      writeV9(nanVerts, [0, 1, 2], validObjs);
      assert.throws(() => emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir }), /non-finite/);

      // 9. Valid input succeeds and records both original converter and experimental provenance
      writeV9(validVerts, [0, 1, 2], validObjs);
      const res = emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir });
      assert.equal(res.vertices, 3);
      assert.equal(res.triangles, 1);
      const emitted = JSON.parse(fs.readFileSync(path.join(outDir, 'stage.json'), 'utf8'));
      assert.deepEqual(emitted.converter, { name: 'orig-converter', version: '1.2.3' });
      assert.equal(emitted.extra.experimentalOptimization.variant, 'eeltail-v9-experimental');
      assert.deepEqual(emitted.extra.experimentalOptimization.baseConverter, { name: 'orig-converter', version: '1.2.3' });
      assert.match(emitted.extra.experimentalOptimization.baseStageSha256, /^[0-9a-f]{64}$/);
      assert.match(emitted.extra.experimentalOptimization.inputs.verticesV9Sha256, /^[0-9a-f]{64}$/);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('eeltail-dedup preserves triangles whose vertices differ only in nativeNormalCone', async () => {
    const { render } = await loadRuntimeModules('?nativePerfExperiment=eeltail-dedup');
    const materials = { opaqueMat: { color: [0.8, 0.8, 0.8] } };
    // Vertices 0,1,2 form a horizontal tri; vertex 0 also shares a steep vertical face (0,1,6) so its cone < 1.
    // Vertices 3,4,5 have identical pos/normal/uv to 0,1,2 but only belong to the flat tri so their cone === 1.
    const stageData = packStage('eeltail', materials, [
      {
        name: 'ConeDiffMesh',
        material: 'opaqueMat',
        verts: [
          makeVertex(0, 0, 0, 0, 1, 0, 0, 0),
          makeVertex(1, 0, 0, 0, 1, 0, 1, 0),
          makeVertex(0, 0, 1, 0, 1, 0, 0, 1),
          makeVertex(0, 0, 0, 0, 1, 0, 0, 0),
          makeVertex(1, 0, 0, 0, 1, 0, 1, 0),
          makeVertex(0, 0, 1, 0, 1, 0, 0, 1),
          makeVertex(0, 1, 0, 0, 1, 0, 0, 0),
        ],
        indices: [0, 2, 1, 0, 6, 1, 3, 5, 4],
      },
    ]);
    const display = render.nativeDisplay(stageData, new Map(), 'high');
    const metrics = display.group.userData.nativePerfMetrics;
    assert.equal(metrics.dedupRemovedTriangles, 0, 'triangles with differing nativeNormalCone must not be deduplicated');
    const mesh = findMeshByObjectName(display.group, 'ConeDiffMesh');
    assert.equal(mesh.geometry.index.count, 9);
    display.dispose();
  });

  test('native-world loads real native-env-cull implementation when eeltail-env-cull is enabled and clears on release', async () => {
    const context = vm.createContext({
      console,
      AbortController,
      DOMException,
      URLSearchParams,
      location: { search: '?nativePerfExperiment=native-env-cull' },
      performance,
      Float32Array,
      Float64Array,
      Uint32Array,
      Uint16Array,
      Int32Array,
      Map,
      Set,
      Promise,
      requestAnimationFrame: (fn) => fn(),
    });
    const make = (values) =>
      new vm.SyntheticModule(
        Object.keys(values),
        function () {
          for (const [k, v] of Object.entries(values)) this.setExport(k, v);
        },
        { context },
      );

    const envRoot = new THREE.Group();
    const far = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial());
    far.name = 'FarScenery';
    envRoot.add(far);
    const buoys = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial(), 1);
    buoys.name = 'Buoys';
    envRoot.add(buoys);

    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-20, -10, -10, 20, -10, -10, 20, 10, -10, -20, 10, -10], 3),
    );
    wallGeo.setIndex([0, 1, 2, 0, 2, 3]);
    const wall = new THREE.Mesh(wallGeo, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }));
    wall.userData.nativeObject = { name: 'Wall', dynamic: false };
    const displayGroup = new THREE.Group();
    displayGroup.add(wall);

    const env = { root: envRoot, rebuildForArena() {} };
    const G = {
      env,
      teamColors: [],
      scene: { add() {}, remove() {} },
      renderer: {
        capabilities: { maxTextureSize: 4096 },
        getRenderTarget() { return null; },
        setRenderTarget() {},
        compileAsync() { return Promise.resolve(); },
      },
    };
    const game = { settings: { quality: 'high' }, mobile: { touch: false }, _shadowRoots() {}, _setPalette() {}, _pickPalette() {}, _footprint() { return {}; }, nativeWorld: null };

    const deps = {
      three: make(THREE),
      '../../../src/core/ctx.js': make({ G }),
      '../../../src/world/paint.js': make({ PaintSystem: class { constructor() { this.texture = {}; this.dryMesh = { visible: false }; this.grid = new Uint8Array(4); this.size = 64; this.ppm = 1; } dispose() {} } }),
      '../../../src/game/nav.js': make({ NavGraph: class { static async createNative() { return new this(); } } }),
      '../../../src/game/minimap.js': make({ Minimap: class { activate() {} } }),
      '../../../src/fx/swimWake.js': make({ SwimWake: class { reset() {} } }),
      '../../../src/world/levelMaterial.js': make({ createLevelMaterial() { throw new Error('unused'); } }),
      './native-work.mjs': make(nativeWork),
      './native-paint-detail.mjs': make({ enableNativePaintDetail() {} }), './native-zfighting.mjs': make(nativeZFighting),
      './native-load.mjs': make({ loadNativeData: async () => ({ manifest: { id: 'eeltail', geometry: { vertices: 4, triangles: 2 }, materials: {}, objects: [] } }), loadNativeTextures: async () => new Map() }),
      './native-level.mjs': make({ NativeLevel: class { constructor() { this.native = true; this.faces = []; this.bounds = { minX: 0, maxX: 10, minZ: 0, maxZ: 10 }; } releaseFaceUVIndex() { return { faces: 0, bytes: 0 }; } } }),
      './native-physics.mjs': make({ NativePhysics: class {} }),
      './native-ink-chunks.mjs': make({ NativeInkMesh: class { bindPaint() { return this; } dispose() {} } }),
      './native-texture-budget.mjs': make({ nativeStageTextureCaps: () => ({ maxDimension: 1024, perRole: {} }) }),
      './native-gpu-budget.mjs': make(await import('../runtime/native-gpu-budget.mjs')),
      './source-menu.mjs': make({ sourceLoadingStatus: () => ({ update() {}, close() {} }), showNativeWorldRecovery() {} }),
    };

    const loadMod = async (file) => {
      const m = new vm.SourceTextModule(fs.readFileSync(new URL('../runtime/' + file, import.meta.url), 'utf8'), { context });
      await m.link((spec) => { assert.ok(deps[spec], `unexpected dep ${spec}`); return deps[spec]; });
      await m.evaluate();
      return m;
    };

    const renderMod = await loadMod('native-render.mjs');
    deps['./native-render.mjs'] = make({
      ...Object.fromEntries(Object.keys(renderMod.namespace).map((k) => [k, renderMod.namespace[k]])),
      nativeDisplay: () => ({ group: displayGroup, dispose() {}, updateTextures() {} }),
      nativeInkGeometry: () => ({ dispose() {} }),
      nativeInkMaterial: () => ({ dispose() {} }),
    });
    const envCullMod = await loadMod('native-env-cull.mjs');
    deps['./native-env-cull.mjs'] = envCullMod;
    const worldMod = await loadMod('native-world.mjs');

    await worldMod.namespace.buildNativeWorld(game, { id: 'eeltail', name: 'Eeltail Alley' }, () => true);
    assert.ok(env._nativeEnvCullState, 'real native-env-cull installed during buildNativeWorld');
    assert.deepEqual([...env._nativeEnvCullState.metrics.hookedMeshes], ['FarScenery']);

    worldMod.namespace.releaseNativeWorld(game);
    assert.equal(env._nativeEnvCullState, null, 'releaseNativeWorld clears real native-env-cull state');
  });
}
