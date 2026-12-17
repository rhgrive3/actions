import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (!vm.SourceTextModule) {
  test('native-world VRAM order and ios propagation VM subprocess', () => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(
      process.execPath,
      ['--experimental-vm-modules', '--test', fileURLToPath(import.meta.url)],
      { env, stdio: 'pipe' }
    );
  });
} else {
  const source = fs.readFileSync(
    new URL('../runtime/native-world.mjs', import.meta.url),
    'utf8'
  );

  async function createHarness(options = {}) {
    const events = [];
    const profileCalls = [];
    const stageCapsCalls = [];
    const inkMaterialCalls = [];
    const retireArgs = [];
    let current = true;

    const oldWorld = {
      dispose() {
        events.push('oldWorld.dispose');
      },
    };
    const oldPaint = {
      dispose() {
        events.push('oldPaint.dispose');
      },
    };

    const G = {
      scene: {
        add() {
          events.push('scene.add');
        },
        remove() {},
      },
      renderer: {
        domElement: { addEventListener() {} },
        capabilities: { maxTextureSize: options.maxTextureSize ?? 4096 },
        getRenderTarget() {
          return null;
        },
        setRenderTarget() {},
        compileAsync() {
          return Promise.resolve();
        },
      },
      post: {
        composer: {
          releaseInactiveTargets() {
            events.push('releaseInactiveTargets');
          },
        },
      },
      level: { native: false },
      paint: oldPaint,
      teamColors: [],
    };

    const texlib = { id: 'texlib-marker' };
    const murals = { id: 'murals-should-not-be-passed' };

    const game = {
      settings: { quality: options.quality ?? 'high' },
      mobile: options.mobile ?? { touch: true, ios: true },
      murals,
      texlib,
      nativeWorld: oldWorld,
      R: {
        releasePausedFrame() {
          events.push('releasePausedFrame');
        },
      },
      showcase: {
        retireHiddenStudio(dt) {
          retireArgs.push(dt);
          events.push('retireHiddenStudio');
        },
      },
      _shadowRoots() {},
    };

    const data = {
      manifest: {
        geometry: { vertices: 3, triangles: 1 },
      },
    };

    let workerReleases = 0;
    let textureDisposes = 0;
    let textureCloses = 0;

    const createTextures = () => {
      const tex = {
        image: {
          close() {
            textureCloses++;
          },
        },
        dispose() {
          textureDisposes++;
        },
      };
      const map = new Map([['albedo.ktx2', tex]]);
      map._releaseWorkers = () => {
        workerReleases++;
        events.push('releaseWorkers');
        if (options.throwOnReleaseWorkers) {
          throw new Error('worker release error');
        }
      };
      return map;
    };

    const modules = {
      three: { LinearFilter: 1 },
      ctx: { G },
      paint: {
        PaintSystem: class {
          constructor() {
            events.push('PaintSystem');
            this.rt = {};
            this.texture = {};
            this.dryMesh = { visible: false };
            this.scene = {};
            this.cam = {};
            this.grid = new Uint8Array(4);
            this.size = 32;
            this.ppm = 1;
          }
          dispose() {
            events.push('newPaint.dispose');
          }
        },
      },
      nav: {
        NavGraph: class {
          static async createNative() {
            events.push('NavGraph');
            return new this();
          }
        },
      },
      minimap: {
        Minimap: class {
          activate() {
            events.push('minimap.activate');
          }
          dispose() {}
        },
      },
      swimWake: {
        SwimWake: class {
          reset() {}
        },
      },
      'native-load': {
        async loadNativeData() {
          events.push('loadNativeData');
          return data;
        },
        async loadNativeTextures() {
          events.push('loadNativeTextures');
          return createTextures();
        },
      },
      'native-level': {
        NativeLevel: class {
          constructor() {
            this.native = true;
            this.faces = [];
            this.bounds = { minX: 0, maxX: 10, minZ: 0, maxZ: 10 };
          }
        },
      },
      'native-physics': { NativePhysics: class {} },
      'native-render': {
        nativeDisplay: options.displayImpl
          ? Object.assign(
              (...args) => options.displayImpl(events, ...args),
              options.displayCreate
                ? { create: (...args) => options.displayCreate(events, ...args) }
                : {}
            )
          : () => {
              events.push('nativeDisplay');
              return {
                group: {},
                dispose() {
                  events.push('newDisplay.dispose');
                },
              };
            },
        nativeInkGeometry() {
          return { dispose() {} };
        },
        nativeInkMaterial(paint, passedMurals, passedTexlib) {
          inkMaterialCalls.push({ paint, murals: passedMurals, texlib: passedTexlib });
          return { dispose() {} };
        },
      },
      'native-ink-chunks': {
        NativeInkMesh: class {
          bindPaint() {
            return this;
          }
          dispose() {}
        },
      },
      'native-texture-budget': {
        nativeStageTextureCaps(manifest, q, opts) {
          stageCapsCalls.push({ manifest, q, opts });
          return { maxDimension: 1024, perRole: {} };
        },
      },
      'native-gpu-budget': {
        nativeGpuTier: () => 0,
        nativeRenderCaps: () => ({}),
        nativeCompressedTextureSupport: () => false,
        applyNativeGpuBudget() {},
        watchNativeContextLoss() {},
        nativeTextureProfile(args) {
          profileCalls.push(args);
          const caps =
            options.stageCapsExtra !== undefined
              ? args.stageCaps('high', options.stageCapsExtra)
              : args.stageCaps('high');
          return { quality: 'high', caps };
        },
      },
      'native-env-cull': {
        collectEeltailOccluderTriangles: () => null,
        installEeltailEnvCull: () => null,
        clearEeltailEnvCull() {},
      },
      'source-menu': {
        sourceLoadingStatus: () => ({ update() {}, close() {} }),
        showNativeWorldRecovery() {},
      },
    };

    const globals = {
      AbortController,
      DOMException,
      performance,
      console: { warn() {} },
      requestAnimationFrame: (fn) => fn(),
    };
    if (options.navigator !== undefined) {
      globals.navigator = options.navigator;
    }

    const context = vm.createContext(globals);
    const mod = new vm.SourceTextModule(source, { context });
    await mod.link((spec) => {
      const key =
        spec === 'three'
          ? 'three'
          : spec.split('/').pop().replace(/\.(mjs|js)$/, '');
      const values = modules[key];
      assert.ok(values, `unexpected dependency: ${spec}`);
      return new vm.SyntheticModule(
        Object.keys(values),
        function () {
          for (const [k, v] of Object.entries(values)) this.setExport(k, v);
        },
        { context }
      );
    });
    await mod.evaluate();

    return {
      events,
      profileCalls,
      stageCapsCalls,
      inkMaterialCalls,
      retireArgs,
      game,
      G,
      texlib,
      get workerReleases() {
        return workerReleases;
      },
      get textureDisposes() {
        return textureDisposes;
      },
      get textureCloses() {
        return textureCloses;
      },
      setCurrent(v) {
        current = v;
      },
      run() {
        return mod.namespace.buildNativeWorld(
          game,
          { id: 'stage-u7', name: 'Stage U7' },
          () => current
        );
      },
    };
  }

  test('releases non-authoritative caches before loadNativeTextures, releases workers immediately after display build, and passes null murals', async () => {
    const h = await createHarness({
      mobile: { touch: true, ios: true },
      navigator: { deviceMemory: 4 },
    });
    await h.run();

    // Non-authoritative caches are released strictly before loadNativeTextures
    const idxLoadTex = h.events.indexOf('loadNativeTextures');
    const idxInactive = h.events.indexOf('releaseInactiveTargets');
    const idxPaused = h.events.indexOf('releasePausedFrame');
    const idxStudio = h.events.indexOf('retireHiddenStudio');
    assert.ok(idxInactive >= 0 && idxInactive < idxLoadTex, 'releaseInactiveTargets before loadNativeTextures');
    assert.ok(idxPaused >= 0 && idxPaused < idxLoadTex, 'releasePausedFrame before loadNativeTextures');
    assert.ok(idxStudio >= 0 && idxStudio < idxLoadTex, 'retireHiddenStudio before loadNativeTextures');
    assert.deepEqual(h.retireArgs, [0], 'retireHiddenStudio called with dt=0');

    // Workers are released right after nativeDisplay and before PaintSystem / publication
    const idxDisplay = h.events.indexOf('nativeDisplay');
    const idxWorkers = h.events.indexOf('releaseWorkers');
    const idxPaint = h.events.indexOf('PaintSystem');
    const idxPublish = h.events.indexOf('scene.add');
    const idxOldDispose = h.events.indexOf('oldWorld.dispose');
    assert.ok(idxDisplay >= 0 && idxWorkers > idxDisplay, 'releaseWorkers after nativeDisplay');
    assert.ok(idxWorkers < idxPaint, 'releaseWorkers before PaintSystem');
    assert.ok(idxPublish < idxOldDispose, 'old world disposed only after publication');
    assert.equal(h.workerReleases, 1);

    // nativeInkMaterial receives null instead of game.murals, while preserving game.texlib
    assert.equal(h.inkMaterialCalls.length, 1);
    assert.equal(h.inkMaterialCalls[0].murals, null);
    assert.equal(h.inkMaterialCalls[0].texlib, h.texlib);
  });

  test('releases KTX2 workers in finally on display assembly exception while preserving original error and old world', async () => {
    const boom = new Error('display assembly failed');
    const h = await createHarness({
      displayImpl(events) {
        events.push('nativeDisplay-throw');
        throw boom;
      },
    });

    await assert.rejects(() => h.run(), (err) => err === boom);
    assert.equal(h.workerReleases, 1, 'workers released on display error');
    assert.equal(h.textureDisposes, 1, 'pending textures disposed on display error');
    assert.equal(h.textureCloses, 1, 'pending images closed on display error');
    assert.equal(h.events.includes('oldWorld.dispose'), false, 'old world untouched on error');
  });

  test('releases KTX2 workers in finally on async display cancellation and tolerates _releaseWorkers error', async () => {
    const h = await createHarness({
      throwOnReleaseWorkers: true,
      displayImpl() {
        throw new Error('sync path unused');
      },
      async displayCreate(events) {
        events.push('nativeDisplay.create-abort');
        throw new DOMException('Aborted', 'AbortError');
      },
    });

    await h.run();
    assert.equal(h.workerReleases, 1, 'workers released on async display abort');
    assert.equal(h.textureDisposes, 1, 'pending textures disposed on abort');
    assert.equal(h.events.includes('oldWorld.dispose'), false, 'old world untouched on abort');
  });

  test('propagates ios flag to nativeTextureProfile and stageCaps with extra override and fallback', async () => {
    // 1. iOS touch device, 1-arg stageCaps fallback (no extra) and undefined navigator (Safari/VM)
    const hIos = await createHarness({
      mobile: { touch: true, ios: true },
      maxTextureSize: 8192,
    });
    await hIos.run();
    assert.equal(hIos.profileCalls.length, 1);
    assert.equal(hIos.profileCalls[0].ios, true);
    assert.equal(hIos.profileCalls[0].touch, true);
    assert.equal(hIos.stageCapsCalls.length, 1);
    assert.deepEqual({ ...hIos.stageCapsCalls[0].opts }, {
      mobile: true,
      ios: true,
      deviceMemoryGB: undefined,
      maxTextureSize: 8192,
    });

    // 2. extra.ios takes precedence when passed by nativeTextureProfile
    const hOverride = await createHarness({
      mobile: { touch: true, ios: true },
      stageCapsExtra: { ios: false },
      navigator: { deviceMemory: 8 },
    });
    await hOverride.run();
    assert.equal(hOverride.stageCapsCalls[0].opts.ios, false);
    assert.equal(hOverride.stageCapsCalls[0].opts.deviceMemoryGB, 8);

    // 3. Non-iOS desktop device propagates ios: false
    const hDesktop = await createHarness({
      mobile: { touch: false, ios: false },
      navigator: { deviceMemory: 16 },
    });
    await hDesktop.run();
    assert.equal(hDesktop.profileCalls[0].ios, false);
    assert.equal(hDesktop.stageCapsCalls[0].opts.ios, false);
    assert.equal(hDesktop.stageCapsCalls[0].opts.mobile, false);
  });
}
