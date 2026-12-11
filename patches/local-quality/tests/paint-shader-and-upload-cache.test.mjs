import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { profileShaderSources } from '../paint-profile-shader.mjs';
import { markPaintAttributeRange } from '../paint-attribute-upload-cache.mjs';
import { PaintDryRegions } from '../paint-dry-region-grid.mjs';

function loadInstallPaintDryRegions() {
  const src = fs
    .readFileSync(new URL('../paint-dry-regions.mjs', import.meta.url), 'utf8')
    .replace(/^import\s+.*?;\s*$/gm, '')
    .replace(/^export\s+function\s+installPaintDryRegions/m, 'function installPaintDryRegions');
  return new Function('THREE', 'PaintDryRegions', `${src}\nreturn installPaintDryRegions;`)(THREE, PaintDryRegions);
}

const installPaintDryRegions = loadInstallPaintDryRegions();

function fnv1a(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

test('P-1: profileShaderSources admits runtime-expanded composed PAINT_VS/PAINT_FS and rejects mutated shaders', () => {
  const raw = fs.readFileSync(new URL('../../../inkwave-public/src/world/paint.js', import.meta.url), 'utf8');
  const composed = adaptBuildSource('src/world/paint.js', raw);
  const vsMatch = composed.match(/const PAINT_VS = \/\* glsl \*\/`([\s\S]*?)`;/);
  const fsMatch = composed.match(/const PAINT_FS = \/\* glsl \*\/`([\s\S]*?)`;/);
  assert.ok(vsMatch && fsMatch, 'composed src/world/paint.js must define PAINT_VS and PAINT_FS');

  const vertexShader = vsMatch[1];
  const fragmentShader = fsMatch[1]
    .replaceAll('${BAND_L}', '0.55')
    .replaceAll('${BAND_W}', '0.62')
    .replaceAll('${BAND_R}', '0.1');

  assert.equal(vertexShader.length, 325);
  assert.equal(fnv1a(vertexShader), 1558068951);
  assert.equal(fragmentShader.length, 10478);
  assert.equal(fnv1a(fragmentShader), 3335599542);

  const sources = profileShaderSources({ vertexShader, fragmentShader });
  assert.ok(sources, 'profileShaderSources must accept the composed runtime shader');
  assert.ok(sources.vertex.includes('tnc2 = tnc * tnc;'));
  assert.ok(sources.vertex.includes('float tb = 1.0 - tnc2 * tnc2;'));
  assert.ok(sources.fragment.includes('float mainInkDistance('));
  assert.ok(sources.fragment.includes('gl_FragColor = vec4(vProfileState.w, 1.0, vProfileParameters.y, a);'));

  // Mutated or mismatched shaders must fall back cleanly to null
  assert.equal(profileShaderSources({ vertexShader: vertexShader + ' ', fragmentShader }), null);
  assert.equal(profileShaderSources({ vertexShader, fragmentShader: fragmentShader + ' ' }), null);
  assert.equal(profileShaderSources({ vertexShader: 'custom', fragmentShader: 'custom' }), null);
  assert.equal(profileShaderSources(null), null);
});

test('P-2: markPaintAttributeRange skips getOwnPropertyDescriptor on hot path while preserving bit-exact invalidation', () => {
  const attr = new THREE.BufferAttribute(new Float32Array(32), 4);
  for (let i = 0; i < 16; i++) attr.array[i] = i * 0.25;

  // Cold call initializes reusable snapshot and full Uint32Array view
  assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), true);
  attr.clearUpdateRanges();

  const origGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  let descriptorCalls = 0;
  Object.getOwnPropertyDescriptor = function (...args) {
    descriptorCalls++;
    return origGetOwnPropertyDescriptor.apply(this, args);
  };
  try {
    // Hot-path cache hit: zero descriptor allocations
    assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), false);
    assert.equal(descriptorCalls, 0, 'steady-state cache hit must not allocate property descriptors');

    // Hot-path cache miss (e.g. aGrow changing every frame): still zero descriptor allocations
    attr.array[0] = 99.5;
    assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), true);
    assert.equal(descriptorCalls, 0, 'steady-state cache miss must not allocate property descriptors');
    attr.clearUpdateRanges();

    // Repeat hit with new value
    assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), false);
    assert.equal(descriptorCalls, 0);

    // Signed zero vs +0 must trigger upload
    attr.array[0] = -0;
    assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), true);
    attr.clearUpdateRanges();
    attr.array[0] = 0;
    assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), true);
    attr.clearUpdateRanges();

    // External version bump must trigger upload
    attr.needsUpdate = true;
    assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), true);
    attr.clearUpdateRanges();

    // External pending updateRange must trigger upload
    attr.addUpdateRange(8, 4);
    assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), true);
    attr.clearUpdateRanges();
  } finally {
    Object.getOwnPropertyDescriptor = origGetOwnPropertyDescriptor;
  }

  // Replacing array or installing custom onUpload falls back cleanly
  attr.array = attr.array.slice();
  assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), true);
  attr.clearUpdateRanges();
  assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), false);

  attr.onUpload(() => {});
  assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), true);
  attr.clearUpdateRanges();
  assert.equal(markPaintAttributeRange(attr, 4, THREE.BufferAttribute), true);
});

test('P-3: paint-dry-regions dispose() retires stashed original geometry when dryMesh.geometry was swapped by quality change', () => {
  function dryGeometry(top = 1) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, top, 0, -1, top, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    return g;
  }

  class FakePaint {
    constructor() {
      this.level = { native: false };
      this.size = 128;
      this._initGPU();
    }
    _initGPU() {
      this.rt = new THREE.WebGLRenderTarget(this.size, this.size, {
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat,
        depthBuffer: false,
        stencilBuffer: false,
      });
      this._dryU = { uDry: { value: 12 / 255 } };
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
      this.quads = 0;
      this.dryMesh.visible = false;
    }
    clear() {
      this.quads = 0;
      this.dryMesh.visible = false;
    }
    dispose() {
      this.rt.dispose();
      this.dryMesh.geometry.dispose();
      this.dryMesh.material.dispose();
    }
  }

  installPaintDryRegions(FakePaint);

  // Case 1: sparse dry pass -> world-quality swaps dryMesh.geometry -> dispose() before next _drawQuads()
  const paint = new FakePaint();
  const state = paint._iwPaintDryRegions;
  assert.ok(state, 'paint-dry-regions must initialize');
  paint.aPos.set([-0.1, -0.1, 0.1, -0.1, 0.1, 0.1, -0.1, 0.1]);
  paint.quads = 1;
  paint._drawQuads();
  paint.dryMesh.visible = true;
  paint._drawQuads();
  assert.equal(paint.dryMesh.geometry, state.geometry, 'sparse dry pass must bind state.geometry');

  let originalDisposed = 0;
  let sparseDisposed = 0;
  let swappedDisposed = 0;
  state.original.addEventListener('dispose', () => { originalDisposed++; });
  state.geometry.addEventListener('dispose', () => { sparseDisposed++; });

  // Simulate world-quality.mjs:358-362 replacing dryMesh.geometry
  paint.dryMesh.geometry.dispose();
  const swapped = dryGeometry(0.75);
  swapped.addEventListener('dispose', () => { swappedDisposed++; });
  paint.dryMesh.geometry = swapped;

  paint.dispose();
  assert.equal(originalDisposed, 1, 'stashed state.original must be disposed on paint.dispose()');
  assert.equal(swappedDisposed, 1, 'swapped dryMesh.geometry must be disposed on paint.dispose()');
  assert.ok(sparseDisposed >= 1, 'sparse geometry must be disposed');
  assert.equal(paint._iwPaintDryRegions, undefined);

  // Case 2: normal lifecycle without quality swap still disposes original exactly once
  const normal = new FakePaint();
  const normalState = normal._iwPaintDryRegions;
  normal.aPos.set([-0.1, -0.1, 0.1, -0.1, 0.1, 0.1, -0.1, 0.1]);
  normal.quads = 1;
  normal._drawQuads();
  normal.dryMesh.visible = true;
  normal._drawQuads();
  let normalOriginalDisposed = 0;
  let normalSparseDisposed = 0;
  normalState.original.addEventListener('dispose', () => { normalOriginalDisposed++; });
  normalState.geometry.addEventListener('dispose', () => { normalSparseDisposed++; });
  normal.dispose();
  assert.equal(normalOriginalDisposed, 1, 'normal dispose must dispose original exactly once');
  assert.equal(normalSparseDisposed, 1, 'normal dispose must dispose sparse geometry exactly once');
});
