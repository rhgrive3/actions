import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as nativeGpuBudget from '../runtime/native-gpu-budget.mjs';

if (!vm.SourceTextModule) {
  test('native world serialization and workers VM subprocess', () => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(
      process.execPath,
      ['--experimental-vm-modules', '--experimental-global-webcrypto', '--test', fileURLToPath(import.meta.url)],
      { env, stdio: 'pipe' }
    );
  });
} else {
  const worldSource = fs.readFileSync(new URL('../runtime/native-world.mjs', import.meta.url), 'utf8');
  const qualitySource = fs.readFileSync(new URL('../runtime/native-quality.mjs', import.meta.url), 'utf8');
  const loadSource = fs.readFileSync(new URL('../runtime/native-load.mjs', import.meta.url), 'utf8');

  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((a, b) => {
      resolve = a;
      reject = b;
    });
    return { promise, resolve, reject };
  };

  async function createWorldHarness(options = {}) {
    const events = [];
    const statusOpens = [];
    const statusCloses = [];
    const releaseWorkerCalls = [];
    const loadDataCalls = [];
    const loadTexCalls = [];
    const warms = [];
    const frames = [];

    const renderer = {
      domElement: { addEventListener() {} },
      capabilities: { maxTextureSize: 4096 },
      target: null,
      getRenderTarget() {
        return this.target;
      },
      setRenderTarget(x) {
        this.target = x;
      },
      compileAsync(_scene, _cam, target) {
        if (target) return Promise.resolve();
        if (options.manualWarm) {
          const d = deferred();
          warms.push(d);
          return d.promise;
        }
        return Promise.resolve();
      },
    };

    const G = {
      renderer,
      level: { native: false },
      scene: {
        add() {
          events.push('scene.add');
        },
        remove() {},
      },
      paint: {
        dispose() {
          events.push('oldPaint.dispose');
        },
      },
      teamColors: [],
    };

    const game = {
      settings: { quality: 'high' },
      mobile: { touch: true, ios: true },
      nativeWorld: {
        dispose() {
          events.push('oldWorld.dispose');
        },
      },
      _shadowRoots() {},
    };

    const makeData = (id) => ({
      id,
      manifest: { geometry: { vertices: 3, triangles: 1 } },
    });

    const modules = {
      three: { LinearFilter: 1 },
      ctx: { G },
      paint: {
        PaintSystem: class {
          constructor() {
            events.push('PaintSystem');
            this.texture = {};
            this.dryMesh = { visible: false };
            this.rt = {};
            this.scene = {};
            this.cam = {};
            this.grid = new Uint8Array(4);
            this.size = 32;
            this.ppm = 1;
          }
          dispose() {
            events.push('paint.dispose');
          }
        },
      },
      nav: {
        NavGraph: class {
          static async createNative() {
            return new this();
          }
        },
      },
      minimap: {
        Minimap: class {
          activate() {
            events.push('minimap.activate');
          }
          dispose() {
            events.push('minimap.dispose');
          }
        },
      },
      swimWake: {
        SwimWake: class {
          reset() {}
        },
      },
      'native-load': {
        async loadNativeData(id, signal) {
          loadDataCalls.push(id);
          events.push(`loadData:${id}`);
          if (options.onLoadData) return options.onLoadData(id, signal, makeData);
          return makeData(id);
        },
        async loadNativeTextures(id, data, r, q, signal) {
          loadTexCalls.push(id);
          events.push(`loadTextures:${id}`);
          if (options.onLoadTextures) return options.onLoadTextures(id, data, r, q, signal);
          const map = new Map();
          map._releaseWorkers = () => {
            events.push(`textures._releaseWorkers:${id}`);
          };
          return map;
        },
        releaseNativeTextureWorkers(r, idleOnly) {
          releaseWorkerCalls.push({ renderer: r, idleOnly });
          events.push(`releaseNativeTextureWorkers:${idleOnly}`);
          return true;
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
        nativeDisplay(data) {
          events.push(`nativeDisplay:${data.id}`);
          return {
            group: { id: data.id },
            dispose() {
              events.push(`display.dispose:${data.id}`);
            },
          };
        },
        nativeInkGeometry() {
          return { dispose() {} };
        },
        nativeInkMaterial() {
          return { dispose() {} };
        },
      },
      'native-ink-chunks': {
        NativeInkMesh: class {
          bindPaint() {
            return this;
          }
          dispose() {
            events.push('inkMesh.dispose');
          }
        },
      },
      'native-texture-budget': {
        nativeStageTextureCaps: () => ({ maxDimension: 1024, perRole: {} }),
      },
      'native-gpu-budget': { ...nativeGpuBudget },
      'native-env-cull': {
        collectEeltailOccluderTriangles: () => null,
        installEeltailEnvCull: () => null,
        clearEeltailEnvCull() {},
      },
      'source-menu': {
        showNativeWorldRecovery() {},
        sourceLoadingStatus(name) {
          statusOpens.push(name);
          events.push(`status.open:${name}`);
          return {
            update() {},
            close() {
              statusCloses.push(name);
              events.push(`status.close:${name}`);
            },
          };
        },
      },
    };

    const context = vm.createContext({
      AbortController,
      DOMException,
      performance,
      console: { warn() {} },
      requestAnimationFrame: (fn) => {
        if (options.manualFrames) frames.push(fn);
        else fn();
      },
    });
    const mod = new vm.SourceTextModule(worldSource, { context });
    await mod.link((spec) => {
      const key = spec === 'three' ? 'three' : spec.split('/').pop().replace(/\.(mjs|js)$/, '');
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
      statusOpens,
      statusCloses,
      releaseWorkerCalls,
      loadDataCalls,
      loadTexCalls,
      warms,
      frames,
      game,
      G,
      build: (id, name, current) => mod.namespace.buildNativeWorld(game, { id, name }, current),
    };
  }

  test('3 consecutive buildNativeWorld calls serialize via synchronous Promise chain, skip 2nd immediately, and avoid status.close() races', async () => {
    const firstTexGate = deferred();
    const h = await createWorldHarness({
      async onLoadTextures(id, _data, _r, _q, signal) {
        if (id === 'stage-1') {
          await firstTexGate.promise;
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        }
        const map = new Map();
        map._releaseWorkers = () => h.events.push(`textures._releaseWorkers:${id}`);
        return map;
      },
    });

    let gen = 0;
    const g1 = ++gen;
    const p1 = h.build('stage-1', 'Stage 1', () => gen === g1);
    assert.equal(h.game._nativeBuildPromise, p1, '1st build synchronously registered');
    await tick();
    assert.deepEqual(h.statusOpens, ['Stage 1']);
    assert.deepEqual(h.loadTexCalls, ['stage-1']);

    // Fire 2nd and 3rd builds synchronously back-to-back while 1st is still in-flight.
    const g2 = ++gen;
    const p2 = h.build('stage-2', 'Stage 2', () => gen === g2);
    assert.equal(h.game._nativeBuildPromise, p2, '2nd build synchronously chained');
    const g3 = ++gen;
    const p3 = h.build('stage-3', 'Stage 3', () => gen === g3);
    assert.equal(h.game._nativeBuildPromise, p3, '3rd build synchronously chained');

    await tick();
    // Neither 2nd nor 3rd may open loading status or start loading until 1st finishes cleanup.
    assert.deepEqual(h.statusOpens, ['Stage 1']);
    assert.deepEqual(h.loadDataCalls, ['stage-1']);

    // Release 1st build so it aborts and runs its finally cleanup.
    firstTexGate.resolve();
    await Promise.all([p1, p2, p3]);

    // 2nd build exited right after awaiting prev without ever opening status or loading data.
    assert.deepEqual(h.statusOpens, ['Stage 1', 'Stage 3']);
    assert.deepEqual(h.statusCloses, ['Stage 1', 'Stage 3']);
    assert.deepEqual(h.loadDataCalls, ['stage-1', 'stage-3']);
    assert.deepEqual(h.loadTexCalls, ['stage-1', 'stage-3']);

    // 1st build's finally cleanup (including status.close and worker release) strictly preceded 3rd build's start.
    const idxClose1 = h.events.indexOf('status.close:Stage 1');
    const idxOpen3 = h.events.indexOf('status.open:Stage 3');
    const idxWorkers1 = h.events.indexOf('releaseNativeTextureWorkers:false');
    assert.ok(idxClose1 >= 0 && idxOpen3 > idxClose1, 'Stage 1 status.close must precede Stage 3 status.open');
    assert.ok(idxWorkers1 >= 0 && idxWorkers1 < idxOpen3, 'Stage 1 worker release must precede Stage 3 start');

    // Final build published Stage 3 and cleared _nativeBuildPromise.
    assert.equal(h.game.layoutId, 'stage-3');
    assert.equal(h.game._nativeBuildPromise, null);
  });

  test('buildNativeWorld releases KTX2 workers in finally on loadNativeTextures failure and clears _nativeBuildPromise', async () => {
    const boom = new Error('ktx2 fetch failed');
    const h = await createWorldHarness({
      async onLoadTextures() {
        throw boom;
      },
    });

    await assert.rejects(() => h.build('stage-fail', 'Stage Fail', () => true), (err) => err === boom);
    assert.equal(h.releaseWorkerCalls.length, 1);
    assert.equal(h.releaseWorkerCalls[0].renderer, h.G.renderer);
    assert.equal(h.releaseWorkerCalls[0].idleOnly, false);
    assert.equal(h.game._nativeBuildPromise, null);
  });

  async function createQualityHarness({ updateTexturesImpl, releaseWorkersImpl } = {}) {
    const counts = { loads: 0, handoffs: 0, disposed: 0, workerReleases: 0 };
    const data = { manifest: { id: 'stage' } };
    const G = {
      paint: { texture: {}, size: 2048, ppm: 8 },
      renderer: { capabilities: { maxTextureSize: 4096 } },
      match: null,
    };
    const caps = (q) => ({ maxDimension: q === 'high' ? 1024 : 512, perRole: {} });
    const makeTextures = () => {
      const m = new Map([
        [
          'albedo.ktx2',
          {
            image: { close() {} },
            dispose() {
              counts.disposed++;
            },
          },
        ],
      ]);
      m._releaseWorkers = () => {
        counts.workerReleases++;
        if (releaseWorkersImpl) return releaseWorkersImpl();
      };
      return m;
    };
    const world = {
      level: { data, layout: { id: 'stage' } },
      metrics: {},
      textureProfile: { data, quality: 'high', caps: caps('high') },
      display: {
        updateTextures(textures, quality) {
          counts.handoffs++;
          if (updateTexturesImpl) return updateTexturesImpl(textures, quality);
        },
      },
    };
    const game = { nativeWorld: world, _nativeAbort: new AbortController() };
    const deps = {
      G,
      q: { paintAtlas: 2048, shadowSize: 2048, particles: 0.7 },
      updatePaintQuality() {},
      updateEnvironmentShadowQuality() {},
      updateFXQuality() {},
    };
    const context = vm.createContext({
      console: { warn() {} },
      AbortController,
      Promise,
      navigator: { deviceMemory: 4 },
    });
    const values = {
      three: { LinearFilter: 1 },
      './native-gpu-budget.mjs': { ...nativeGpuBudget },
      './native-texture-budget.mjs': { nativeStageTextureCaps: (_m, q) => caps(q) },
      './native-load.mjs': {
        loadNativeTextures: async () => {
          counts.loads++;
          return makeTextures();
        },
      },
    };
    const mod = new vm.SourceTextModule(qualitySource, { context });
    await mod.link((spec) => {
      const v = values[spec];
      assert.ok(v, spec);
      return new vm.SyntheticModule(
        Object.keys(v),
        function () {
          for (const k in v) this.setExport(k, v[k]);
        },
        { context }
      );
    });
    await mod.evaluate();
    return {
      counts,
      world,
      game,
      change: (q) => mod.namespace.applyNativeQuality(game, { quality: q }, { touch: false }, deps),
    };
  }

  test('applyNativeQuality releases KTX2 workers in finally after successful ownership transfer (textures = null)', async () => {
    const h = await createQualityHarness();
    await h.change('low');
    assert.equal(h.counts.loads, 1);
    assert.equal(h.counts.handoffs, 1);
    assert.equal(h.counts.disposed, 0, 'transferred textures must not be disposed');
    assert.equal(h.counts.workerReleases, 1, 'stashed releaseWorkers must run in finally after textures = null');
    assert.equal(h.world.qualityOperation, null);
  });

  test('applyNativeQuality releases KTX2 workers and disposes textures on updateTextures exception, even if releaseWorkers throws', async () => {
    const h = await createQualityHarness({
      updateTexturesImpl() {
        throw new Error('upload failure');
      },
      releaseWorkersImpl() {
        throw new Error('worker release failure');
      },
    });
    await h.change('low');
    assert.equal(h.counts.disposed, 1, 'untransferred textures disposed on exception');
    assert.equal(h.counts.workerReleases, 1, 'stashed releaseWorkers called on exception');
    assert.equal(h.world.metrics.qualityError, 'upload failure');
    assert.equal(h.world.qualityOperation, null, 'operation still cleared when releaseWorkers throws');
  });

  async function createLoadKtx2Harness({ parseImpl } = {}) {
    const calls = { disposedLoaders: 0, createdLoaders: 0 };
    class TestTexture extends EventTarget {
      constructor(image) {
        super();
        this.image = image;
        this.disposes = 0;
      }
      dispose() {
        this.disposes++;
        this.dispatchEvent(new Event('dispose'));
      }
    }
    class MockKTX2Loader {
      constructor() {
        calls.createdLoaders++;
      }
      setTranscoderPath() {
        return this;
      }
      detectSupport() {
        return this;
      }
      async init() {}
      parse(bytes, onLoad, onError) {
        parseImpl(bytes, onLoad, onError);
      }
      dispose() {
        calls.disposedLoaders++;
      }
    }
    const packBytes = new Uint8Array(64);
    const context = vm.createContext({
      console: { warn() {} },
      URL,
      DataView,
      Uint8Array,
      DOMException,
      AbortController,
      Date,
      Event,
      EventTarget,
      location: { href: 'https://example.invalid/' },
    });
    const make = (exports) =>
      new vm.SyntheticModule(
        Object.keys(exports),
        function () {
          for (const [k, v] of Object.entries(exports)) this.setExport(k, v);
        },
        { context }
      );
    const staticModules = {
      three: make({
        Texture: TestTexture,
        DataTexture: TestTexture,
        SRGBColorSpace: 'srgb',
        NoColorSpace: 'none',
        RepeatWrapping: 1000,
        RGBAFormat: 1023,
      }),
      './registry.mjs': make({ nativeStageURL: (id, file) => `https://example.invalid/${id}/${file}` }),
      './build-config.mjs': make({ nativeStageBuild: { mode: 'prebuilt' } }),
      './source-data.mjs': make({ loadBrowserSource() { throw new Error('unused'); } }),
      './source-cache.mjs': make({ sourceBytes() { throw new Error('unused'); } }),
    };
    const dynamicModules = {
      '../../../vendor/three/jsm/loaders/KTX2Loader.js': make({ KTX2Loader: MockKTX2Loader }),
      './prebuilt-load.mjs': make({
        async fetchVerified() {
          return packBytes.buffer;
        },
      }),
    };
    // Pre-evaluate shared mock imports: concurrent texture jobs must not see
    // a linked but not yet evaluated SyntheticModule namespace.
    for (const m of Object.values(dynamicModules)) {
      await m.link(() => {});
      await m.evaluate();
    }
    const mod = new vm.SourceTextModule(loadSource, {
      context,
      importModuleDynamically: async (spec) => {
        const m = dynamicModules[spec];
        assert.ok(m, `unexpected dynamic import: ${spec}`);
        return m.namespace;
      },
    });
    await mod.link((spec) => {
      const m = staticModules[spec];
      assert.ok(m, `unexpected static import: ${spec}`);
      return m;
    });
    await mod.evaluate();

    const data = {
      manifest: {
        materials: {
          m0: { albedo: 'a.png' },
          m1: { albedo: 'b.png' },
        },
        prebuiltTexturePacks: [{ file: 'pack.bin', bytes: 64, sha256: '0'.repeat(64) }],
        prebuiltTextures: {
          'a.png': { albedo: { pack: 'pack.bin', offset: 0, bytes: 32, width: 256, height: 256 } },
          'b.png': { albedo: { pack: 'pack.bin', offset: 32, bytes: 32, width: 256, height: 256 } },
        },
      },
      integrity: {},
    };
    const renderer = { capabilities: { getMaxAnisotropy: () => 4 } };
    const compressedTex = () =>
      Object.assign(new TestTexture({ width: 256, height: 256 }), {
        isCompressedTexture: true,
        format: 33776,
        mipmaps: [{ width: 256, height: 256, data: new Uint8Array(1) }],
      });

    return {
      calls,
      renderer,
      compressedTex,
      load: (signal, r = renderer) =>
        mod.namespace.loadNativeTextures('stage-ktx2', data, r, 'balanced', signal, { maxDimension: 1024 }),
    };
  }

  test('loadNativeTextures retires KTX2 workers on abort so they auto-dispose once pending parses settle', async () => {
    const pending = [];
    const h = await createLoadKtx2Harness({
      parseImpl(_bytes, onLoad, onError) {
        pending.push({ onLoad, onError });
      },
    });
    const controller = new AbortController();
    const p = h.load(controller.signal);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(pending.length, 2, 'two KTX2 parses in flight');

    controller.abort();
    await assert.rejects(p, { name: 'AbortError' });
    // Still pending callbacks -> not disposed yet, but already retired.
    assert.equal(h.calls.disposedLoaders, 0);

    // First callback settles -> still 1 pending.
    pending[0].onLoad(h.compressedTex());
    await Promise.resolve();
    assert.equal(h.calls.disposedLoaders, 0);

    // Final callback settles -> retired entry auto-disposes without any external release call.
    pending[1].onLoad(h.compressedTex());
    await Promise.resolve();
    assert.equal(h.calls.disposedLoaders, 1, 'retired KTX2 loader auto-disposed when pending reached 0');
  });

  test('loadNativeTextures does not retire KTX2 workers on abort while another load on the same renderer is active', async () => {
    const pending = [];
    const h = await createLoadKtx2Harness({
      parseImpl(_bytes, onLoad, onError) {
        pending.push({ onLoad, onError });
      },
    });
    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = h.load(c1.signal);
    const p2 = h.load(c2.signal);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(pending.length, 4);

    // Abort only the first load; second load on the same renderer is still active.
    c1.abort();
    await assert.rejects(p1, { name: 'AbortError' });

    // Settle first load's callbacks -> loader must NOT be disposed while p2 is active.
    pending[0].onLoad(h.compressedTex());
    pending[1].onLoad(h.compressedTex());
    await Promise.resolve();
    assert.equal(h.calls.disposedLoaders, 0, 'shared KTX2 loader must stay alive for active sibling load');

    // Now abort second load and settle its callbacks -> now remaining === 0, so it retires & auto-disposes.
    c2.abort();
    await assert.rejects(p2, { name: 'AbortError' });
    pending[2].onLoad(h.compressedTex());
    pending[3].onLoad(h.compressedTex());
    await Promise.resolve();
    assert.equal(h.calls.disposedLoaders, 1, 'KTX2 loader auto-disposes once last active load aborts and settles');
  });
}
