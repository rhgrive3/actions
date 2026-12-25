import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { PaintDryRegions } from '../paint-dry-region-grid.mjs';
import { nativeFixture } from '../../native-stages/tests/fixture.mjs';
import { convertSource } from '../../native-stages/runtime/source-convert.mjs';

async function loadInstallPaintDryRegions() {
  const source = fs.readFileSync(new URL('../paint-dry-regions.mjs', import.meta.url), 'utf8');
  const context = vm.createContext({ console });
  const threeKeys = [
    'UnsignedByteType', 'RGBAFormat', 'NoColorSpace', 'Material',
    'CustomBlending', 'ReverseSubtractEquation', 'OneFactor',
    'AddEquation', 'ZeroFactor', 'BufferGeometry', 'BufferAttribute', 'DynamicDrawUsage',
  ];
  const threeMod = new vm.SyntheticModule(threeKeys, function () {
    for (const k of threeKeys) this.setExport(k, THREE[k]);
  }, { context });
  const gridMod = new vm.SyntheticModule(['PaintDryRegions'], function () {
    this.setExport('PaintDryRegions', PaintDryRegions);
  }, { context });
  const entry = new vm.SourceTextModule(source, { context });
  await entry.link(name => (name === 'three' ? threeMod : gridMod));
  await entry.evaluate();
  return entry.namespace.installPaintDryRegions;
}

const installPaintDryRegions = await loadInstallPaintDryRegions();

function dryGeometry(top = 1) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, top, 0, -1, top, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

function makeDryPaint({ size = 128, uDry = 2 / 255 } = {}) {
  class Paint {
    constructor() {
      this.level = { native: true };
      this.size = size;
      this.grid = new Uint8Array([1, 2, 0, 2]);
      this.counts = [1, 2];
      this._initGPU();
    }
    _initGPU() {
      this.rt = new THREE.WebGLRenderTarget(this.size, this.size, {
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat,
        depthBuffer: false,
        stencilBuffer: false,
      });
      this._dryU = { uDry: { value: uDry } };
      this.dryMesh = new THREE.Mesh(
        dryGeometry(1),
        new THREE.ShaderMaterial({
          uniforms: this._dryU,
          vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
          fragmentShader: 'precision highp float; uniform float uDry; void main() { gl_FragColor = vec4(0.0, uDry, 0.0, 0.0); }',
          transparent: true,
          depthTest: false,
          depthWrite: false,
          toneMapped: false,
          blending: THREE.CustomBlending,
          blendEquation: THREE.ReverseSubtractEquation,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneFactor,
          blendEquationAlpha: THREE.AddEquation,
          blendSrcAlpha: THREE.ZeroFactor,
          blendDstAlpha: THREE.OneFactor,
        })
      );
      this.dryMesh.visible = false;
      this.quads = 0;
      this.aPos = new Float32Array(8);
    }
    _drawQuads() {
      this.lastGeometry = this.dryMesh.geometry;
      this.quads = 0;
      this.dryMesh.visible = false;
      return 1;
    }
    clear() { this.quads = 0; this.dryMesh.visible = false; }
    dispose() { this.rt.dispose(); this.dryMesh.geometry.dispose(); this.dryMesh.material.dispose(); }
  }
  installPaintDryRegions(Paint);
  return new Paint();
}

test('dry expiry step k=2/255 expires in exactly 128 passes (6.4s at 20Hz), not 256 passes', () => {
  const p = makeDryPaint({ size: 128, uDry: 2 / 255 });
  const s = p._iwPaintDryRegions;
  assert.ok(s);

  // Stamp one quad
  p.aPos.set([-0.1, -0.1, 0.1, -0.1, 0.1, 0.1, -0.1, 0.1]);
  p.quads = 1;
  p._drawQuads();
  assert.ok(s.tracker.live > 0);

  // 127 dry passes: wetness is 256 - 127*2 = 2 > 0, so still live
  for (let i = 0; i < 127; i++) {
    p.dryMesh.visible = true;
    p._drawQuads();
  }
  assert.equal(s.tracker.credit, 254);
  assert.ok(s.tracker.live > 0, 'still live at pass 127 (credit 254)');

  // 128th dry pass: credit becomes 256 (after draw), next dry pass expires at credit >= 256
  p.dryMesh.visible = true;
  p._drawQuads();
  assert.equal(s.tracker.credit, 256);

  // 129th pass sees credit === 256 >= expiry(256) and expires all wet tiles
  p.dryMesh.visible = true;
  p._drawQuads();
  assert.equal(s.tracker.live, 0, 'all wet tiles expired after 128 dry steps (credit 256 = 6.4s)');
  assert.equal(s.geometry.drawRange.count, 0);

  p.dispose();
});

test('7-11% fragmented wet area uses 2x2/4x4 coarse merge with full===false, non-overlapping rects, and UNORM8 bit-for-bit parity', () => {
  for (const pct of [0.075, 0.095, 0.11]) {
    const t = new PaintDryRegions(4096, 1);
    const n = t.axis; // 64
    const targetCells = Math.round(n * n * pct);

    // Build a maximally fragmented checkerboard-like pattern (>256 1x1 runs) at 7.5%-11% coverage
    let placed = 0;
    for (let y = 0; y < n && placed < targetCells; y += 2) {
      for (let x = 0; x < n && placed < targetCells; x += 2) {
        t.expiry[y * n + x] = 256;
        t.live++;
        placed++;
      }
    }
    for (let y = 1; y < n && placed < targetCells; y += 2) {
      for (let x = 1; x < n && placed < targetCells; x += 2) {
        t.expiry[y * n + x] = 256;
        t.live++;
        placed++;
      }
    }
    t.dirty = true;
    const rebuilt = t.rebuild();
    assert.equal(rebuilt, true);
    assert.equal(t.full, false, `must not fall back to full at ${(pct * 100).toFixed(1)}% coverage`);
    assert.ok(t.count > 0 && t.count <= 256, `rect count ${t.count} must be within (0, 256]`);

    // Verify pairwise non-overlap and exact single coverage of every wet cell
    const coverCount = new Uint8Array(n * n);
    for (let i = 0; i < t.count; i++) {
      const k = i * 4;
      const x0 = t.rects[k], y0 = t.rects[k + 1], x1 = t.rects[k + 2], y1 = t.rects[k + 3];
      assert.ok(x0 >= 0 && x0 < x1 && x1 <= n);
      assert.ok(y0 >= 0 && y0 < y1 && y1 <= n);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          coverCount[y * n + x]++;
          assert.equal(coverCount[y * n + x], 1, `double-dry overlap at (${x},${y})`);
        }
      }
    }
    for (let idx = 0; idx < n * n; idx++) {
      if (t.expiry[idx]) {
        assert.equal(coverCount[idx], 1, `wet cell ${idx} must be covered exactly once`);
      }
    }

    // UNORM8 bit-for-bit equivalence: simulate 64x64 UNORM8 atlas drying (k=2) for 128 passes
    const ref = new Uint8Array(n * n);
    const sparse = new Uint8Array(n * n);
    for (let idx = 0; idx < n * n; idx++) {
      if (t.expiry[idx]) {
        ref[idx] = 255;
        sparse[idx] = 255;
      }
    }
    for (let pass = 0; pass < 128; pass++) {
      for (let idx = 0; idx < n * n; idx++) {
        ref[idx] = Math.max(0, ref[idx] - 2);
      }
      for (let i = 0; i < t.count; i++) {
        const k = i * 4;
        for (let y = t.rects[k + 1]; y < t.rects[k + 3]; y++) {
          for (let x = t.rects[k]; x < t.rects[k + 2]; x++) {
            const idx = y * n + x;
            sparse[idx] = Math.max(0, sparse[idx] - 2);
          }
        }
      }
      assert.deepEqual(sparse, ref, `UNORM8 bit-for-bit mismatch at pass ${pass}`);
    }
  }

  // Verify >= 65% coverage falls back to full === true
  const dense = new PaintDryRegions(4096, 1);
  const total = dense.axis * dense.axis;
  const need65 = Math.ceil(total * 0.65);
  for (let i = 0; i < need65; i++) {
    dense.expiry[i] = 256;
    dense.live++;
  }
  dense.dirty = true;
  dense.rebuild();
  assert.equal(dense.full, true);
});

test('native-paint-tick-batch tracks RT replacement and batches ranked mode names safely', async () => {
  const source = fs.readFileSync(new URL('../native-paint-tick-batch.mjs', import.meta.url), 'utf8');
  class Object3D {}
  Object3D.prototype.onBeforeRender = function () {};
  Object3D.prototype.onAfterRender = function () {};
  class Scene {}
  Scene.prototype.onBeforeRender = function () {};
  Scene.prototype.onAfterRender = function () {};
  class Material {}
  Material.prototype.onBeforeRender = function () {};
  Material.prototype.onBeforeCompile = function () {};
  const context = vm.createContext({ console, document: { hidden: false } });
  const three = new vm.SyntheticModule(['Object3D', 'Scene', 'Material'], function () {
    this.setExport('Object3D', Object3D);
    this.setExport('Scene', Scene);
    this.setExport('Material', Material);
  }, { context });
  const entry = new vm.SourceTextModule(source, { context });
  await entry.link(() => three);
  await entry.evaluate();

  for (const mode of ['turf', 'zones', 'tower', 'rainmaker', 'clams']) {
    const game = { s3Clock: { advancing: false, finalTick: true }, match: { mode, state: 'playing', ranked: false, paused: false } };
    const G = { mode: 'match', game, netm: { connected: true } };
    const material = Object.assign(new Material(), {
      vertexShader: 'v',
      fragmentShader: 'f',
      uniforms: {},
      onBeforeRender: Material.prototype.onBeforeRender,
      onBeforeCompile: Material.prototype.onBeforeCompile,
    });
    const geometry = {};
    const scene = Object.assign(new Scene(), { onBeforeRender: Scene.prototype.onBeforeRender, onAfterRender: Scene.prototype.onAfterRender });
    const mesh = Object.assign(new Object3D(), {
      geometry,
      material,
      onBeforeRender: Object3D.prototype.onBeforeRender,
      onAfterRender: Object3D.prototype.onAfterRender,
    });
    const draws = [];
    class Paint {
      constructor() {
        Object.assign(this, {
          level: { native: true },
          mat: material,
          mesh,
          geo: geometry,
          scene,
          cam: {},
          rt: { texture: { generateMipmaps: false } },
          dryMesh: { visible: false },
          aPos: new Float32Array(48000),
          quads: 0,
          clock: 0,
          _wetUntil: 100,
          _dryAcc: 0,
          _paintUsesFixedClock: true,
          _paintSimulationAccumulator: 0,
          _mipRequested: false,
          _paintRenderError: null,
        });
      }
      _initGPU() {}
      _pushQuad() { this.quads++; }
      _drawQuads() { if (!this.quads) return; draws.push({ rt: this.rt, quads: this.quads }); this.quads = 0; }
      advanceSimulation(dt) { this._paintSimulationAccumulator += dt; this._pushQuad(); this._drawQuads(); this._paintSimulationAccumulator -= dt; }
      flush() { this._drawQuads(); }
      clear() { this.quads = 0; }
      dispose() {}
    }
    entry.namespace.installNativePaintTickBatch(Paint, G);
    const paint = new Paint();
    G.paint = paint;
    paint._initGPU();

    // Replace RT before advancing
    const newRt = { texture: { generateMipmaps: false } };
    paint.rt = newRt;

    game.s3Clock.advancing = true;
    game.s3Clock.finalTick = false;
    paint.advanceSimulation(1 / 60);
    assert.equal(draws.length, 0, `${mode}: non-final tick should defer`);
    game.s3Clock.finalTick = true;
    paint.advanceSimulation(1 / 60);
    game.s3Clock.advancing = false;
    assert.equal(draws.length, 1, `${mode}: final tick should coalesce both quads`);
    assert.equal(draws[0].quads, 2);
    assert.equal(draws[0].rt, newRt, `${mode}: target should follow replaced RT`);
    paint.dispose();
  }
});

test('NativePaintDetail flush batches _uploadAttributes once, syncs uNativeDetailCount, uses target.scissor, and single-taps fine when trusted', async () => {
  const f = await nativeFixture({ renderOnly: true });
  const { THREE } = f;
  const rows = [];
  let vertex = 0;
  for (let tile = 0; tile < 6; tile++) {
    const x = tile * 16;
    rows.push('o Fld_Floor' + tile, 'usemtl Concrete00');
    for (const p of [[x, 0, 0], [x, 0, 8], [x + 8, 0, 0], [x + 8, 0, 8]]) {
      rows.push('v ' + p.join(' '), 'vn 0 1 0');
    }
    const [a, b, c, d] = [1, 2, 3, 4].map(i => `${vertex + i}//${vertex + i}`);
    rows.push(`f ${a} ${b} ${c}`, `f ${c} ${b} ${d}`);
    vertex += 4;
  }
  const data = convertSource(
    { id: 'detail_opt', bounds: { minX: 0, maxX: 100, minZ: 0, maxZ: 8 }, spawnPads: [[2, 0, 2], [90, 0, 2]], spawnBarrier: 0 },
    rows.join('\n'),
    'newmtl Concrete00\nKd 1 1 1\n',
    {}
  );
  f.G.level = new f.NativeLevel(data);
  f.G.netm = null;
  const state = { target: null, autoClear: true, scissorTest: false, color: new THREE.Color(), alpha: 1, draws: 0, vertices: 0, scissors: [], targetScissors: [] };
  const renderer = {
    getContext: () => ({}),
    initRenderTarget() {},
    getRenderTarget: () => state.target,
    setRenderTarget: v => { state.target = v; if (v?.scissorTest && v.scissor) state.targetScissors.push([v.scissor.x, v.scissor.y, v.scissor.z, v.scissor.w]); },
    getClearColor: o => o.copy(state.color),
    getClearAlpha: () => state.alpha,
    setClearColor: (c, a) => { state.color.set(c); state.alpha = a; },
    getViewport: o => o.set(0, 0, 400, 300),
    getScissor: o => o.set(0, 0, 400, 300),
    setViewport() {},
    setScissor(x, y, w, h) { state.scissors.push([x, y, w, h]); },
    getScissorTest: () => state.scissorTest,
    setScissorTest: v => { state.scissorTest = v; },
    clear() {},
    render(scene) {
      state.draws++;
      state.vertices += scene.children[0].geometry.drawRange.count;
    },
    get autoClear() { return state.autoClear; },
    set autoClear(v) { state.autoClear = v; },
  };
  class Paint extends f.PaintSystem {
    _initGPU() { this.mat = new THREE.ShaderMaterial(); this.texture = new THREE.Texture(); this.dryMesh = { visible: false }; this._dryU = { uDry: { value: 0 } }; }
    _pushQuad() {}
    _drawQuads() {}
    clear() { this.grid.fill(0); this.growing.length = 0; }
    dispose() { this.mat.dispose(); this.texture.dispose(); }
  }
  const paint = f.G.paint = new Paint(renderer, f.G.level, { atlasSize: 1024, maxDensity: 3.2768 });
  const material = f.nativeInkMaterial(paint, null, null);
  const detail = paint.nativeDetail;
  assert.ok(detail);
  assert.equal(detail.uniforms.uNativeDetailCount.value, 0);

  // Spy on _uploadAttributes and verify zero temp range object allocations
  let uploadCalls = 0;
  const origUpload = detail._uploadAttributes.bind(detail);
  detail._uploadAttributes = function (count) {
    uploadCalls++;
    return origUpload(count);
  };
  const initialRangeRefs = detail._uploadRanges.slice();

  // Stamp across 4 separate floor tiles so 4+ slots are dirty in one flush
  for (let tile = 0; tile < 4; tile++) {
    const x = tile * 16 + 4;
    const face = f.G.level.faces.find(fc => x > fc.bounds[0][0] && x < fc.bounds[1][0]);
    paint.splat(new THREE.Vector3(x, 0, 4), 1, 0, {
      face: face.id,
      kind: 'ink-contact',
      seed: (tile + 1) / 10,
      instant: true,
      stretch: new THREE.Vector3(0, 0, 1),
      stretchAmt: -0.2,
    });
  }

  paint.flush(0);

  assert.equal(uploadCalls, 1, 'all dirty slots must be uploaded in a single _uploadAttributes call');
  assert.ok(state.draws >= 4, 'each dirty slot still renders with its own scissor + drawRange');
  assert.equal(state.scissors.length, 0, 'renderer.setScissor must not be called (uses physical target.scissor to avoid DPR scaling)');
  assert.ok(state.targetScissors.length >= 4, 'each dirty slot must configure target.scissor with scissorTest=true');
  assert.ok(state.vertices > 0);
  for (let i = 0; i < initialRangeRefs.length; i++) {
    assert.equal(detail._uploadRanges[i], initialRangeRefs[i], 'pre-allocated updateRange objects must be reused');
  }
  const activeCount = detail.uniforms.uNativeDetailCount.value;
  assert.ok(activeCount >= 4 && activeCount <= 16, `uNativeDetailCount (${activeCount}) must track active slots`);

  // Verify GLSL contains uNativeDetailCount skip/break and one fine-atlas lookup per trusted sample
  const glsl = detail.decorate('uniform float uInkClock;\nvoid main() { gl_FragColor = texture2D(uPaint, vPaintUv); }');
  assert.match(glsl, /uniform int uNativeDetailCount;/);
  assert.match(glsl, /uNativeDetailCount>0/);
  assert.match(glsl, /if\(i>=uNativeDetailCount\)break;/);
  assert.match(glsl, /if\(!iwDetailActive\)return texture2D\(uPaint,uv\);\s*return texture2D\(uNativeDetailPaint,uv\);/);
  assert.doesNotMatch(glsl, /iwCombinePaint|uNativeDetailOverflow/);

  // Disabling or clearing resets uNativeDetailCount to 0
  detail.enabled = false;
  paint.flush(0);
  assert.equal(detail.uniforms.uNativeDetailCount.value, 0);
  detail.enabled = true;
  paint.clear();
  assert.equal(detail.uniforms.uNativeDetailCount.value, 0);

  paint.dispose();
  material.dispose();
});

test('non-native quality transfer (world-quality atlas resize) reallocates sparse drying for both wet and dry atlases', () => {
  // 1. Mid-match resize with wet ink: conservatively dries full resampled atlas, then resumes sparse drying
  const wet = makeDryPaint({ size: 128, uDry: 12 / 255 });
  wet.level.native = false;
  wet.aPos.set([-0.1, -0.1, 0.1, -0.1, 0.1, 0.1, -0.1, 0.1]);
  wet.quads = 1; wet._drawQuads();
  wet.dryMesh.visible = true; wet._drawQuads();
  const oldWet = wet._iwPaintDryRegions;

  wet.size = 256;
  wet.rt = new THREE.WebGLRenderTarget(256, 256, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat });
  const dg1 = new THREE.BufferGeometry();
  dg1.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 0.75, 0, -1, 0.75, 0]), 3));
  dg1.setIndex([0, 1, 2, 0, 2, 3]);
  wet.dryMesh.geometry.dispose();
  wet.dryMesh.geometry = dg1;
  wet.dryMesh.visible = true; wet._drawQuads();

  const sWet = wet._iwPaintDryRegions;
  assert.ok(sWet && sWet !== oldWet, 'non-native transfer must reallocate _iwPaintDryRegions');
  assert.equal(sWet.tracker.size, 256);
  assert.equal(sWet.counters.fullPasses, 1);
  // 21 more passes at 12/255 => 22 * 12 = 264 >= 256, so the 23rd pass expires and becomes sparse
  for (let i = 0; i < 21; i++) { wet.dryMesh.visible = true; wet._drawQuads(); }
  assert.equal(sWet.counters.fullPasses, 22);
  wet.dryMesh.visible = true; wet._drawQuads();
  assert.equal(sWet.tracker.live, 0);
  assert.equal(sWet.counters.sparsePasses, 1);
  wet.dispose();

  // 2. Boot-time resize before any ink is painted: starts sparse immediately without full-atlas drying
  const boot = makeDryPaint({ size: 128, uDry: 2 / 255 });
  boot.level.native = false;
  const oldBoot = boot._iwPaintDryRegions;
  boot.size = 256;
  boot.rt = new THREE.WebGLRenderTarget(256, 256, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat });
  const dg2 = new THREE.BufferGeometry();
  dg2.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 0.75, 0, -1, 0.75, 0]), 3));
  dg2.setIndex([0, 1, 2, 0, 2, 3]);
  boot.dryMesh.geometry.dispose();
  boot.dryMesh.geometry = dg2;
  boot.aPos.set([-0.1, -0.1, 0.1, -0.1, 0.1, 0.1, -0.1, 0.1]);
  boot.quads = 1; boot._drawQuads();
  boot.dryMesh.visible = true; boot._drawQuads();

  const sBoot = boot._iwPaintDryRegions;
  assert.ok(sBoot && sBoot !== oldBoot, 'boot-time non-native transfer must reallocate _iwPaintDryRegions');
  assert.equal(sBoot.tracker.size, 256);
  assert.equal(sBoot.counters.fullPasses, 0);
  assert.equal(sBoot.counters.sparsePasses, 1);
  assert.equal(boot.lastGeometry, sBoot.geometry);
  boot.dispose();
});
