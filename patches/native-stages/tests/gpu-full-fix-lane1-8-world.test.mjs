import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import {Texture as TestTexture} from '../../../inkwave-public/vendor/three/build/three.module.js';
import {admitPrebuiltTextures, prebuiltConverterIdentity} from '../../../scripts/lib/inkwave-native-prebuilt.mjs';
import {PREBUILT_SCHEMA} from '../runtime/prebuilt-format.mjs';
import * as nativeGpuBudget from '../runtime/native-gpu-budget.mjs';

const sha = b => crypto.createHash('sha256').update(b).digest('hex');

if (!vm.SourceTextModule) {
  test('gpu-full-fix lane 1 & 8 subprocess', () => {
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ['--experimental-vm-modules', '--test', fileURLToPath(import.meta.url)], {env, stdio: 'pipe'});
  });
} else {
  function makeStageFixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iw-lane1-8-'));
    const pack = Buffer.from('COLORPACK-0123456789');
    fs.mkdirSync(path.join(root, 'packs'));
    fs.mkdirSync(path.join(root, 'stage'));
    fs.writeFileSync(path.join(root, 'packs/c.bin'), pack);
    const identity = prebuiltConverterIdentity();
    const files = {...identity.files, 'patches/native-stages/runtime/source-convert.mjs': 'stale'};
    const record = {
      schema: PREBUILT_SCHEMA,
      id: 'stage',
      sourceSha256: 'src-sha',
      converter: {files, sha256: 'x'},
      arrays: {},
      manifest: {
        materials: {
          matOpaque: {albedo: 'a.png', hasAlpha: false, maps: {}, channels: {}},
          matCutout: {albedo: 'b.png', hasAlpha: true, maps: {opacity: 'o.png'}, channels: {opacity: 'r'}},
          matGreenOpacity: {albedo: 'b.png', hasAlpha: true, maps: {opacity: 'o2.png'}, channels: {opacity: 'g'}},
        },
        prebuiltTexturePacks: [{file: 'packs/c.bin', group: 'color', bytes: pack.length, sha256: sha(pack)}],
        prebuiltTextures: {
          'a.png': {albedo: {pack: 'packs/c.bin', offset: 0, bytes: 5, width: 4, height: 4}},
          'b.png': {albedo: {pack: 'packs/c.bin', offset: 5, bytes: 5, width: 4, height: 4}},
          'o.png': {opacity: {pack: 'packs/c.bin', offset: 10, bytes: 4, width: 4, height: 4}},
        },
      },
    };
    fs.writeFileSync(path.join(root, 'stage/stage.json'), JSON.stringify(record));
    return root;
  }

  test('Lane 1: admitPrebuiltTextures emits materialAlpha and opacityChannels and attachPrebuiltTextures forwards them', async () => {
    const root = makeStageFixture();
    const {textures} = admitPrebuiltTextures([{id: 'stage', sourceSha256: 'src-sha'}], new Set(), root);
    const entry = textures.stage;
    assert.ok(entry);
    const table = JSON.parse(entry.json);
    assert.deepEqual(table.materialAlpha, {matOpaque: false, matCutout: true, matGreenOpacity: true});
    assert.deepEqual(table.opacityChannels, {matCutout: 'r', matGreenOpacity: 'g'});

    const files = {'https://game.test/native-prebuilt/stage/textures.json': entry.json};
    const context = vm.createContext({
      URL, AbortController, DOMException, TextDecoder, ArrayBuffer, Uint8Array,
      Float32Array, Float64Array, Int32Array, Uint32Array,
      crypto: globalThis.crypto, JSON, Error, Promise, location: {href: 'https://game.test/_versions/r/index.html'},
      fetch: async url => {
        const body = files[url];
        return body ? {ok: true, status: 200, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)} : {ok: false, status: 404};
      },
    });
    const make = values => new vm.SyntheticModule(Object.keys(values), function () { for (const [k, v] of Object.entries(values)) this.setExport(k, v); }, {context});
    const runtimeModule = name => new vm.SourceTextModule(fs.readFileSync(new URL('../runtime/' + name, import.meta.url), 'utf8'), {context, identifier: name});
    const prebuiltLoad = runtimeModule('prebuilt-load.mjs');
    await prebuiltLoad.link((spec, importer) => {
      if (importer === prebuiltLoad) {
        if (spec === './prebuilt-format.mjs') return runtimeModule('prebuilt-format.mjs');
        if (spec === './turf-precompute.mjs') return runtimeModule('turf-precompute.mjs');
        if (spec === './build-config.mjs') {
          return make({nativeStageBuild: {prebuilt: {baseURL: '../../native-prebuilt/', textures: {stage: {file: entry.file, bytes: entry.bytes, sha256: entry.sha256}}}}});
        }
      }
      throw new Error(`Unexpected import ${spec} from ${importer.identifier}`);
    });
    await prebuiltLoad.evaluate();

    const data = {manifest: {sourceSha256: 'src-sha', materials: {}}};
    const attached = await prebuiltLoad.namespace.attachPrebuiltTextures('stage', data);
    assert.equal(attached, true);
    assert.equal(data.manifest.prebuiltTexturesOnly, true);
    assert.deepEqual(data.manifest.prebuiltMaterialAlpha, {matOpaque: false, matCutout: true, matGreenOpacity: true});
    assert.deepEqual(data.manifest.prebuiltOpacityChannels, {matCutout: 'r', matGreenOpacity: 'g'});
  });

  async function buildNativeLoadEnv({
    ktx2Parser,
    initTextureImpl = null,
    contextLost = false,
    pngAlphaByte = 255,
  } = {}) {
    const stats = {
      loadersCreated: 0,
      workerLimits: [],
      disposedLoaders: [],
      initTextureCalls: 0,
      initializedTextures: [],
      bitmaps: 0,
    };
    class Texture extends TestTexture {
      dispose() { this.disposed = true; super.dispose(); }
    }
    const context = vm.createContext({
      Date, Map, WeakMap, WeakSet, Set, Blob, Uint8Array, DataView, ArrayBuffer, DOMException, AbortController, URL, Object, JSON, Error, Promise,
      location: {href: 'https://game.test/_versions/r/index.html'},
      console: {warn() {}},
      createImageBitmap: async () => {
        stats.bitmaps++;
        return {width: 4, height: 4, close() {}};
      },
      OffscreenCanvas: class {
        getContext() {
          return {
            drawImage() {},
            getImageData: (_x, _y, w, h) => {
              const data = new Uint8ClampedArray(w * h * 4).fill(0);
              for (let i = 3; i < data.length; i += 4) data[i] = pngAlphaByte;
              return {data};
            },
          };
        }
      },
    });
    const make = values => new vm.SyntheticModule(Object.keys(values), function () { for (const [k, v] of Object.entries(values)) this.setExport(k, v); }, {context});
    const ready = async m => { await m.link(() => { throw Error('unexpected'); }); await m.evaluate(); return m; };

    class KTX2Loader {
      constructor() {
        stats.loadersCreated++;
        this.workerConfig = {astcSupported: true, etc2Supported: true};
      }
      init() { return Promise.resolve(); }
      setTranscoderPath() { return this; }
      detectSupport() { return this; }
      setWorkerLimit(n) { stats.workerLimits.push(n); return this; }
      dispose() { stats.disposedLoaders.push(this.workerConfig.astcSupported ? "base" : "rgba"); }
      parse(bytes, onLoad, onError) {
        ktx2Parser(this, bytes, onLoad, onError, Texture);
      }
    }

    const packBytes = new Uint8Array(64);
    const dynamic = {
      '../../../vendor/three/jsm/loaders/KTX2Loader.js': {KTX2Loader},
      './prebuilt-load.mjs': {fetchVerified: async () => packBytes.buffer},
    };
    const mods = {
      three: {
        Texture,
        DataTexture: Texture,
        SRGBColorSpace: 'srgb',
        NoColorSpace: '',
        RepeatWrapping: 1000,
        RGBAFormat: 1023,
        RGBA_BPTC_Format: 36492,
      },
      './registry.mjs': {nativeStageURL: () => ''},
      './build-config.mjs': {nativeStageBuild: {mode: 'browser-direct'}},
      './source-data.mjs': {loadBrowserSource: () => {}},
      './source-cache.mjs': {sourceBytes: async () => {
        const png = new Uint8Array(32);
        png[25] = 6; // RGBA PNG color type
        return png.buffer;
      }},
    };
    const mod = new vm.SourceTextModule(fs.readFileSync(new URL('../runtime/native-load.mjs', import.meta.url), 'utf8'), {
      context,
      importModuleDynamically: async spec => ready(make(dynamic[spec])),
    });
    await mod.link(async name => make(mods[name]));
    await mod.evaluate();

    const renderer = {
      capabilities: {getMaxAnisotropy: () => 16},
      getContext: () => ({isContextLost: () => contextLost}),
      ...(initTextureImpl === false ? {} : {
        initTexture(t) {
          stats.initTextureCalls++;
          stats.initializedTextures.push(t);
          if (typeof initTextureImpl === 'function') initTextureImpl(t);
        },
      }),
    };
    return {mod, renderer, stats, Texture};
  }

  test('deferred uploads keep all compressed mips until use and still upload PNGs immediately', async () => {
    const env = await buildNativeLoadEnv({
      ktx2Parser(_loader, _bytes, onLoad, _onError, Texture) {
        onLoad(Object.assign(new Texture({width: 512, height: 512}), {
          isCompressedTexture: true, format: 36492,
          mipmaps: [512, 256, 128].map(size => ({width: size, height: size, data: new Uint8Array([42])})),
        }));
      },
    });
    const data = {integrity: {}, manifest: {
      sourceMode: 'browser-direct',
      materials: {a: {albedo: 'a.png'}, b: {albedo: 'b.png'}},
      prebuiltTextures: {'a.png': {albedo: {pack: 'pack', offset: 0, bytes: 16, width: 512, height: 512}}},
      prebuiltTexturePacks: [{file: 'pack', bytes: 64}],
    }};
    const caps = {maxDimension: 1024, deferCompressedUpload: true, fallback: {quality: 'balanced', maxDimension: 1024}};
    const textures = await env.mod.namespace.loadNativeTextures('stage', data, env.renderer, 'balanced', new AbortController().signal, caps);
    assert.deepEqual(env.stats.initializedTextures, [textures.get('b.png')]);
    const t = textures.get('a.png');
    assert.deepEqual(t.mipmaps.map(m => [m.width, m.data[0]]), [[512,42], [256,42], [128,42]]);
    assert.equal(t._iwUploadPending, true);
    assert.equal(t._iwNativeSize.width, 512);
    const uploaded = t.mipmaps.map(m => m.data);
    t.onUpdate(t);
    assert.ok(uploaded.every(d => d.byteLength === 0), 'uploaded mips are freed at once');
    assert.equal(t._iwUploadPending, false);
    assert.ok(t.mipmaps.every(m => m.data === null));
    assert.equal(t.onUpdate, null);
  });

  test('Lane 1: KTX2 applies materialAlpha/opacityChannels, preserves unknown materials, falls back to PNG on KTX2 error, and runs initTexture safely', async () => {
    const env = await buildNativeLoadEnv({
      ktx2Parser(_loader, bytes, onLoad, onError, Texture) {
        const tag = new Uint8Array(bytes)[0];
        if (tag === 99) return onError(Error('broken ktx2'));
        onLoad(Object.assign(new Texture({width: 512, height: 512}), {
          isCompressedTexture: true,
          format: 36492,
          mipmaps: [{width: 512, height: 512, data: new Uint8Array(1)}],
        }));
      },
    });
    const data = {
      manifest: {
        sourceMode: 'browser-direct',
        materials: {
          knownOpaque: {albedo: 'a.png', hasAlpha: true, maps: {opacity: 'o.png'}, channels: {}},
          unknownMat: {albedo: 'u.png', hasAlpha: true, maps: {}, channels: {}},
          fallbackPng: {albedo: 'f.png', hasAlpha: true, maps: {}, channels: {}},
        },
        prebuiltMaterialAlpha: {knownOpaque: false},
        prebuiltOpacityChannels: {knownOpaque: 'r'},
        prebuiltTextures: {
          'a.png': {albedo: {pack: 'packs/c.bin', offset: 0, bytes: 16, width: 512, height: 512}},
          'o.png': {opacity: {pack: 'packs/c.bin', offset: 16, bytes: 16, width: 512, height: 512}},
          'u.png': {albedo: {pack: 'packs/c.bin', offset: 32, bytes: 16, width: 512, height: 512}},
          'f.png': {albedo: {pack: 'packs/c.bin', offset: 48, bytes: 16, width: 512, height: 512}},
        },
        prebuiltTexturePacks: [{file: 'packs/c.bin', group: 'color', bytes: 64, sha256: 'x'}],
      },
      integrity: {},
    };
    // Make 'f.png' fail KTX2 by tagging offset 48 via a custom pack byte? Instead override fetchVerified?
    // Even simpler: test fallback in a second call or via custom offset; here all 4 succeed KTX2 except let's verify PNG fallback separately.
    const textures = await env.mod.namespace.loadNativeTextures('stage', data, env.renderer, 'balanced', new AbortController().signal, {maxDimension: 1024, perRole: {}});
    assert.equal(data.manifest.materials.knownOpaque.hasAlpha, false, 'known material alpha repaired from textures.json');
    assert.equal(data.manifest.materials.knownOpaque.channels.opacity, 'r', 'known material opacity channel repaired from textures.json');
    assert.equal(data.manifest.materials.unknownMat.hasAlpha, true, 'unknown material keeps safe original hasAlpha');
    assert.equal(env.stats.initTextureCalls, 4, 'initTexture called once per newly decoded texture');
    assert.equal(textures.size, 4);

    // Now verify initTexture resilience on throw / contextLost / missing initTexture, and PNG fallback
    const envThrow = await buildNativeLoadEnv({
      initTextureImpl: () => { throw Error('initTexture boom'); },
      ktx2Parser(_loader, _bytes, _onLoad, onError) { onError(Error('ktx2 fail')); },
      pngAlphaByte: 255,
    });
    const data2 = {
      manifest: {
        sourceMode: 'browser-direct',
        materials: {m: {albedo: 'a.png', hasAlpha: true, maps: {}, channels: {}}},
        prebuiltMaterialAlpha: {m: true},
        prebuiltTextures: {'a.png': {albedo: {pack: 'packs/c.bin', offset: 0, bytes: 16, width: 512, height: 512}}},
        prebuiltTexturePacks: [{file: 'packs/c.bin', group: 'color', bytes: 64, sha256: 'x'}],
      },
      integrity: {},
    };
    const res2 = await envThrow.mod.namespace.loadNativeTextures('stage', data2, envThrow.renderer, 'balanced', new AbortController().signal, {maxDimension: 1024, perRole: {}});
    assert.equal(envThrow.stats.bitmaps, 1, 'falls back to PNG on KTX2 failure');
    assert.equal(data2.manifest.materials.m.hasAlpha, false, 'PNG inference sets hasAlpha=false for opaque pixels');
    assert.equal(envThrow.stats.initTextureCalls, 1, 'initTexture attempted and exception swallowed');
    assert.equal(res2.size, 1);

    const envLost = await buildNativeLoadEnv({
      contextLost: true,
      ktx2Parser(_loader, _bytes, onLoad, _onError, Texture) {
        onLoad(Object.assign(new Texture({width: 512, height: 512}), {isCompressedTexture: true, format: 36492, mipmaps: [{width: 512, height: 512, data: new Uint8Array(1)}]}));
      },
    });
    await envLost.mod.namespace.loadNativeTextures('stage', data2, envLost.renderer, 'balanced', new AbortController().signal, {maxDimension: 1024, perRole: {}});
    assert.equal(envLost.stats.initTextureCalls, 0, 'initTexture skipped when context is lost');
  });

  test('Lane 1: needsExactMipRgba shares one workerLimit:1 RGBA32 loader per load and disposes it once (including on abort)', async () => {
    const env = await buildNativeLoadEnv({
      ktx2Parser(loader, _bytes, onLoad, _onError, Texture) {
        const isRgbaLoader = loader.workerConfig.astcSupported === false;
        if (!isRgbaLoader) {
          onLoad(Object.assign(new Texture({width: 800, height: 60}), {
            isCompressedTexture: true,
            format: 36492, // BLOCK4_FORMATS
            mipmaps: [
              {width: 800, height: 60, data: new Uint8Array(1)},
              {width: 400, height: 30, data: new Uint8Array(1)}, // 30 % 4 !== 0 -> triggers needsExactMipRgba
            ],
          }));
        } else {
          onLoad(Object.assign(new Texture({width: 800, height: 60}), {
            isCompressedTexture: true,
            format: 1023, // RGBAFormat
            mipmaps: [
              {width: 800, height: 60, data: new Uint8Array(1)},
              {width: 400, height: 30, data: new Uint8Array(1)},
            ],
          }));
        }
      },
    });
    const data = {
      manifest: {
        materials: {
          m1: {albedo: 'a.png', maps: {}, channels: {}},
          m2: {albedo: 'b.png', maps: {}, channels: {}},
          m3: {albedo: 'c.png', maps: {}, channels: {}},
        },
        prebuiltTextures: {
          'a.png': {albedo: {pack: 'packs/c.bin', offset: 0, bytes: 48, width: 800, height: 60}},
          'b.png': {albedo: {pack: 'packs/c.bin', offset: 0, bytes: 48, width: 800, height: 60}},
          'c.png': {albedo: {pack: 'packs/c.bin', offset: 0, bytes: 48, width: 800, height: 60}},
        },
        prebuiltTexturePacks: [{file: 'packs/c.bin', group: 'color', bytes: 64, sha256: 'x'}],
      },
      integrity: {},
    };
    const textures = await env.mod.namespace.loadNativeTextures('stage', data, env.renderer, 'balanced', new AbortController().signal, {maxDimension: 512, perRole: {}});
    assert.equal(textures.size, 3);
    // 1 main KTX2Loader + 1 shared RGBA KTX2Loader = 2 total (NOT 1 + 3 = 4)
    assert.equal(env.stats.loadersCreated, 2, 'shares one RGBA loader across all needsExactMipRgba textures');
    assert.deepEqual(env.stats.workerLimits, [1], 'shared RGBA loader sets workerLimit: 1');
    assert.deepEqual(env.stats.disposedLoaders, ['rgba'], 'successful load retains the base worker and disposes RGBA once');

    // Abort mid-RGBA-parse still disposes the pooled RGBA loader once
    const pendingRgba = [];
    const envAbort = await buildNativeLoadEnv({
      ktx2Parser(loader, _bytes, onLoad, _onError, Texture) {
        if (loader.workerConfig.astcSupported !== false) {
          onLoad(Object.assign(new Texture({width: 800, height: 60}), {
            isCompressedTexture: true,
            format: 36492,
            mipmaps: [{width: 800, height: 60, data: new Uint8Array(1)}, {width: 400, height: 30, data: new Uint8Array(1)}],
          }));
        } else {
          pendingRgba.push(() => onLoad(Object.assign(new Texture({width: 800, height: 60}), {
            isCompressedTexture: true,
            format: 1023,
            mipmaps: [{width: 800, height: 60, data: new Uint8Array(1)}, {width: 400, height: 30, data: new Uint8Array(1)}],
          })));
        }
      },
    });
    const ac = new AbortController();
    const p = envAbort.mod.namespace.loadNativeTextures('stage', data, envAbort.renderer, 'balanced', ac.signal, {maxDimension: 512, perRole: {}});
    await new Promise(r => setTimeout(r, 10));
    assert.ok(pendingRgba.length > 0);
    ac.abort();
    await assert.rejects(p, {name: 'AbortError'});
    assert.deepEqual(envAbort.stats.disposedLoaders, ['base'], 'abort retires the idle base worker but preserves pending RGBA callbacks');
    for (const fn of pendingRgba) fn();
    await Promise.resolve();
    assert.deepEqual(envAbort.stats.disposedLoaders, ['base', 'rgba'], 'each worker disposes exactly once');
  });

  test('Lane 8: native-gpu-budget does not mark real Three.js materials needsUpdate on ao/msaa change', () => {
    const mat = new THREE.MeshStandardMaterial();
    const initialVersion = mat.version;
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    const scene = new THREE.Scene();
    scene.add(mesh);
    const R = {
      q: {pixelRatio: 1.5, shadowSize: 4096, msaa: 4, bloom: true, ao: true, paintAtlas: 4096, particles: 1},
      scene,
      builds: 0,
      dynScale: 1,
      _buildComposer() { this.builds++; },
    };
    const changed = nativeGpuBudget.setNativeRenderBudget(R, nativeGpuBudget.nativeRenderCaps({tier: 0}));
    assert.equal(changed, true);
    assert.equal(R.builds, 1);
    assert.equal(mat.version, initialVersion, 'real Three.js Material is not forced to recompile on ao/msaa change');
    mesh.geometry.dispose();
    mat.dispose();
  });

  test('Lane 1 & 8: native-world cleans prebuilt metadata on uncompressed GPU and runs 1-tri shadow prewarm without leaks', async () => {
    async function runWorld({compressedSupport, shadowEnabled, contextLost = false}) {
      const disposed = {geos: 0, mats: 0, shadowRenders: 0};
      const data = {
        manifest: {
          geometry: {vertices: 3, triangles: 1},
          materials: {m: {albedo: 'a.png', hasAlpha: true, maps: {}, channels: {}}},
          prebuiltTextures: {'a.png': {albedo: {pack: 'packs/c.bin', offset: 0, bytes: 5}}},
          prebuiltTexturePacks: [{file: 'packs/c.bin', group: 'color', bytes: 5, sha256: 'x'}],
          prebuiltTexturesOnly: true,
          prebuiltMaterialAlpha: {m: false},
          prebuiltOpacityChannels: {m: 'r'},
        },
        id: 'test',
      };
      const extensions = new Set(compressedSupport ? ['WEBGL_compressed_texture_astc'] : []);
      const G = {
        teamColors: [],
        scene: {add() {}, remove() {}},
        camera: {isCamera: true},
        env: {sun: {castShadow: true}},
        renderer: {
          capabilities: {maxTextureSize: 4096},
          extensions: {has: name => extensions.has(name)},
          getContext: () => ({isContextLost: () => contextLost}),
          getRenderTarget() { return null; },
          setRenderTarget() {},
          compileAsync() { return Promise.resolve(); },
          shadowMap: {
            enabled: shadowEnabled,
            autoUpdate: false,
            needsUpdate: false,
            render(lights, scene) {
              disposed.shadowRenders++;
              assert.equal(lights.length, 1);
              assert.equal(scene.children.length, 1);
            },
          },
        },
      };
      const game = {settings: {quality: 'high'}, mobile: {touch: false}, _shadowRoots() {}, _setPalette() {}, _pickPalette() {}, _footprint() { return {}; }, nativeWorld: null};
      class Paint {
        constructor(_r, _l, o) { this.texture = {}; this.dryMesh = {visible: false}; this.grid = new Uint8Array(4); this.size = o.atlasSize; this.ppm = o.maxDensity; }
        dispose() {}
      }
      class Level { constructor(d) { this.data = d; this.layout = {id: 'test'}; this.bounds = {minX: 0, maxX: 20, minZ: 0, maxZ: 20}; this.faces = []; } }
      class Mesh { bindPaint() { return this; } dispose() {} }
      const threeMock = {
        LinearFilter: 1,
        BufferGeometry: class {
          setAttribute() {}
          dispose() { disposed.geos++; }
        },
        BufferAttribute: class {},
        MeshBasicMaterial: class { dispose() { disposed.mats++; } },
        Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; } },
        Scene: class {
          constructor() { this.children = []; }
          add(o) { this.children.push(o); }
          clear() { this.children.length = 0; }
        },
      };
      const context = vm.createContext({console, AbortController, DOMException, performance, Float32Array, requestAnimationFrame: fn => fn()});
      const make = values => new vm.SyntheticModule(Object.keys(values), function () { for (const [k, v] of Object.entries(values)) this.setExport(k, v); }, {context});
      const links = {
        three: make(threeMock),
        '../../../src/core/ctx.js': make({G}),
        '../../../src/world/paint.js': make({PaintSystem: Paint}),
        '../../../src/game/nav.js': make({NavGraph: class { static async createNative() { return new this(); } }}),
        '../../../src/game/minimap.js': make({Minimap: class { activate() {} }}),
        '../../../src/fx/swimWake.js': make({SwimWake: class { reset() {} }}),
        './native-load.mjs': make({loadNativeData: async () => data, loadNativeTextures: async () => new Map()}),
        './native-level.mjs': make({NativeLevel: Level}),
        './native-physics.mjs': make({NativePhysics: class {}}),
        './native-ink-chunks.mjs': make({NativeInkMesh: Mesh}),
        './native-texture-budget.mjs': make({nativeStageTextureCaps: () => ({maxDimension: 1024, perRole: {}})}),
        './native-gpu-budget.mjs': make({...nativeGpuBudget}),
        './native-env-cull.mjs': make({collectEeltailOccluderTriangles: () => null, installEeltailEnvCull: () => null, clearEeltailEnvCull() {}}),
        './source-menu.mjs': make({sourceLoadingStatus: () => ({update() {}, close() {}}), showNativeWorldRecovery() {}}),
        './native-render.mjs': make({nativeDisplay: () => ({group: {}, dispose() {}, updateTextures() {}}), nativeInkGeometry: () => ({}), nativeInkMaterial: () => ({dispose() {}})}),
      };
      const mod = new vm.SourceTextModule(fs.readFileSync(new URL('../runtime/native-world.mjs', import.meta.url), 'utf8') + '\nexport {prewarmShadowDepth};', {context});
      await mod.link(s => links[s]);
      await mod.evaluate();
      const build = mod.namespace.buildNativeWorld(game, {id: 'test', name: 'Test'}, () => true);
      if (contextLost) {
        await assert.rejects(build, /renderer changed during loading/);
        assert.equal(game.nativeWorld, null, 'lost context cannot publish a stage');
        // Admission now stops before shadow warmup. Exercise its own loss guard too.
        assert.equal(mod.namespace.prewarmShadowDepth(G.renderer, G.env, G.camera), false);
      } else {
        await build;
        assert.ok(game.nativeWorld);
      }
      return {data, disposed};
    }

    const uncompressed = await runWorld({compressedSupport: false, shadowEnabled: true});
    assert.equal(uncompressed.data.manifest.prebuiltTextures, undefined);
    assert.equal(uncompressed.data.manifest.prebuiltTexturesOnly, undefined);
    assert.equal(uncompressed.data.manifest.prebuiltMaterialAlpha, undefined, 'prebuiltMaterialAlpha cleaned up on uncompressed GPU');
    assert.equal(uncompressed.data.manifest.prebuiltOpacityChannels, undefined, 'prebuiltOpacityChannels cleaned up on uncompressed GPU');
    assert.deepEqual(uncompressed.disposed, {geos: 1, mats: 1, shadowRenders: 1}, '1-tri shadow prewarm rendered and disposed temporary resources');

    const lost = await runWorld({compressedSupport: true, shadowEnabled: true, contextLost: true});
    assert.equal(lost.disposed.shadowRenders, 0, '1-tri shadow prewarm skipped when context is lost');

    const noShadow = await runWorld({compressedSupport: true, shadowEnabled: false});
    assert.equal(noShadow.data.manifest.prebuiltMaterialAlpha.m, false, 'compressed GPU retains prebuiltMaterialAlpha');
    assert.equal(noShadow.disposed.shadowRenders, 0, '1-tri shadow prewarm skipped when shadowMap is disabled');
  });

  test('Lane 8: native-quality precompiles offscreen HDR RT after quality switch with safe fallback', async () => {
    async function runQuality({compileAsyncImpl, contextLost = false}) {
      const hdrRt = {id: 'hdr-rt'}, prevRt = {id: 'prev-rt'};
      let currentRt = prevRt, compiledTarget = null, compileCalls = 0;
      const data = {manifest: {id: 'stage'}};
      const G = {
        paint: {texture: {}, size: 2048, ppm: 8},
        camera: {id: 'cam'},
        scene: {id: 'scene'},
        post: {composer: {renderTarget1: hdrRt}},
        renderer: {
          capabilities: {maxTextureSize: 4096},
          getContext: () => ({isContextLost: () => contextLost}),
          getRenderTarget: () => currentRt,
          setRenderTarget(t) { currentRt = t; },
          compileAsync: compileAsyncImpl ? (obj, cam, scene) => {
            compileCalls++;
            compiledTarget = currentRt;
            return compileAsyncImpl(obj, cam, scene);
          } : undefined,
        },
        match: null,
      };
      const caps = q => ({maxDimension: q === 'high' ? 1024 : 512, perRole: {}});
      const world = {
        level: {data, layout: {id: 'stage'}},
        metrics: {},
        textureProfile: {data, quality: 'high', caps: caps('high')},
        display: {group: {id: 'display-group'}, updateTextures() {}},
      };
      const game = {nativeWorld: world};
      const deps = {G, q: {paintAtlas: 2048, shadowSize: 2048, particles: 0.7}, updatePaintQuality() {}, updateEnvironmentShadowQuality() {}, updateFXQuality() {}};
      const context = vm.createContext({console: {warn() {}}, AbortController, Promise, navigator: {deviceMemory: 4}});
      const values = {
        three: {LinearFilter: 1},
        './native-gpu-budget.mjs': {...nativeGpuBudget},
        './native-texture-budget.mjs': {nativeStageTextureCaps: (_m, q) => caps(q)},
        './native-load.mjs': {loadNativeTextures: async () => new Map([['a', {dispose() {}}]])},
      };
      const mod = new vm.SourceTextModule(fs.readFileSync(new URL('../runtime/native-quality.mjs', import.meta.url), 'utf8'), {context});
      await mod.link(spec => new vm.SyntheticModule(Object.keys(values[spec]), function () {
        for (const k in values[spec]) this.setExport(k, values[spec][k]);
      }, {context}));
      await mod.evaluate();
      await mod.namespace.applyNativeQuality(game, {quality: 'low'}, {touch: false}, deps);
      return {compileCalls, compiledTarget, currentRt, prevRt, hdrRt, world};
    }

    const ok = await runQuality({compileAsyncImpl: () => Promise.resolve()});
    assert.equal(ok.compileCalls, 1);
    assert.equal(ok.compiledTarget, ok.hdrRt, 'compileAsync ran against offscreen HDR RT');
    assert.equal(ok.currentRt, ok.prevRt, 'previous render target restored');
    assert.equal(ok.world.metrics.qualityError, undefined);

    const rejected = await runQuality({compileAsyncImpl: () => Promise.reject(Error('compileAsync failed'))});
    assert.equal(rejected.compileCalls, 1);
    assert.equal(rejected.currentRt, rejected.prevRt);
    assert.equal(rejected.world.metrics.qualityError, undefined, 'compileAsync failure falls back cleanly without failing quality switch');

    const lost = await runQuality({compileAsyncImpl: () => Promise.resolve(), contextLost: true});
    assert.equal(lost.compileCalls, 0, 'compileAsync skipped when context is lost');
  });
}
