import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptPaintMipmaps } from '../issue-190-adapter.mjs';
import { adaptSource } from '../../splatoon3/adapter.mjs';
import { installIssue264PaintOwnership, paintShapeSeed } from '../../splatoon3/runtime/paint-ownership.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SRC = path.resolve(process.env.INKWAVE_UPSTREAM_SOURCE || path.join(ROOT, 'inkwave-public'));

function instantiateAdaptedPaintSystem(code, { extraBindings = {} } = {}) {
  const stripped = code
    .replace(/^import\s+[^\n]+;\n/gm, '')
    .replace(/^export\s+function\s+/gm, 'function ')
    .replace(/^export\s+class\s+/gm, 'class ');
  const G = { netm: null };
  const names = ['THREE', 'G', ...Object.keys(extraBindings)];
  const values = [THREE, G, ...Object.values(extraBindings)];
  const factory = new Function(...names, `${stripped}\nreturn { PaintSystem };`);
  const { PaintSystem } = factory(...values);
  return { PaintSystem, G };
}

function createHarness(PaintSystem) {
  const v = (x, y, z) => new THREE.Vector3(x, y, z);
  const face = {
    paintable: true,
    turf: true,
    origin: v(0, 0, 0),
    u: v(1, 0, 0),
    v: v(0, 0, 1),
    n: v(0, 1, 0),
    su: 20,
    sv: 20,
    block: 0,
    wall: false,
  };
  const block = {
    aabbMin: v(-10, -5, -10),
    aabbMax: v(30, 5, 30),
    faces: [0, -1, -1, -1, -1, -1],
  };
  const level = {
    faces: [face],
    blocks: [block],
    pointInside: () => false,
    queryBlocks: () => [0],
  };

  let currentRenderTarget = null;
  let renderError = null;
  let clearError = null;
  let renderCalls = 0;
  const renderer = {
    capabilities: { getMaxAnisotropy: () => 8 },
    autoClear: true,
    getRenderTarget: () => currentRenderTarget,
    setRenderTarget: (rt) => { currentRenderTarget = rt; },
    getClearColor: (col) => col.set(0),
    getClearAlpha: () => 0,
    setClearColor: () => {},
    clear: () => {
      if (clearError) throw clearError;
    },
    render: () => {
      renderCalls++;
      if (renderError) throw renderError;
    },
  };

  const paint = new PaintSystem(renderer, level, { atlasSize: 1024 });
  return {
    paint,
    renderer,
    setRenderError: (err) => { renderError = err; },
    setClearError: (err) => { clearError = err; },
    getRenderCalls: () => renderCalls,
    resetRenderCalls: () => { renderCalls = 0; },
  };
}

function verifyRecoveryLifecycle(PaintSystem) {
  const h = createHarness(PaintSystem);
  const { paint } = h;

  assert.equal(paint._paintRenderError, null, 'initial _paintRenderError must be null');
  assert.equal(typeof paint._resetPaintRenderError, 'function');

  // 1. Trigger a paint render failure (simulating WebGL context loss mid-draw)
  const lostErr = new Error('webgl context lost during paint draw');
  h.setRenderError(lostErr);
  h.resetRenderCalls();

  paint.splat(new THREE.Vector3(5, 0, 5), 0.5, 0, { instant: true, seed: 0.25 });
  assert.throws(() => paint.flush(1 / 60), (err) => err === lostErr);
  assert.equal(paint._paintRenderError, lostErr, 'error must be latched after failed draw');
  assert.equal(h.getRenderCalls(), 1);

  // Subsequent draw stays fail-closed without invoking renderer.render again
  h.setRenderError(null);
  paint.splat(new THREE.Vector3(6, 0, 6), 0.5, 1, { instant: true, seed: 0.5 });
  assert.throws(() => paint.flush(1 / 60), (err) => err === lostErr);
  assert.equal(h.getRenderCalls(), 1, 'latched error must block render until explicitly reset');

  // 2. Recovery via _resetPaintRenderError()
  paint._resetPaintRenderError();
  assert.equal(paint._paintRenderError, null);
  paint.flush(1 / 60);
  assert.ok(h.getRenderCalls() >= 2, 'painting must resume after _resetPaintRenderError()');

  // 3. Latch again, then recover via clear()
  const lostErr2 = new Error('second paint failure');
  h.setRenderError(lostErr2);
  paint.splat(new THREE.Vector3(7, 0, 7), 0.5, 0, { instant: true, seed: 0.75 });
  assert.throws(() => paint.flush(1 / 60), (err) => err === lostErr2);
  assert.equal(paint._paintRenderError, lostErr2);

  // Even if clear() throws during renderer.clear(), _paintRenderError was already reset at clear() entry
  const clearBoom = new Error('clear transient failure');
  h.setClearError(clearBoom);
  assert.throws(() => paint.clear(), (err) => err === clearBoom);
  assert.equal(paint._paintRenderError, null, 'clear() must reset _paintRenderError at method entry');

  // Normal clear() + subsequent paint draw succeeds
  h.setClearError(null);
  h.setRenderError(null);
  h.resetRenderCalls();
  paint.clear();
  assert.equal(paint._paintRenderError, null);
  paint.splat(new THREE.Vector3(8, 0, 8), 0.5, 1, { instant: true, seed: 0.1 });
  paint.flush(1 / 60);
  assert.ok(h.getRenderCalls() >= 1, 'painting must resume after clear()');

  // 4. Latch again, then recover via _initGPU()
  const lostErr3 = new Error('third paint failure');
  h.setRenderError(lostErr3);
  paint.splat(new THREE.Vector3(9, 0, 9), 0.5, 0, { instant: true, seed: 0.3 });
  assert.throws(() => paint.flush(1 / 60), (err) => err === lostErr3);
  assert.equal(paint._paintRenderError, lostErr3);

  h.setRenderError(null);
  h.resetRenderCalls();
  paint._initGPU();
  assert.equal(paint._paintRenderError, null, '_initGPU() must reset _paintRenderError at entry');
  paint.splat(new THREE.Vector3(10, 0, 10), 0.5, 1, { instant: true, seed: 0.6 });
  paint.flush(1 / 60);
  assert.ok(h.getRenderCalls() >= 1, 'painting must resume after _initGPU()');
}

test('adaptPaintMipmaps inserts _paintRenderError resets in _initGPU and clear and adds _resetPaintRenderError', () => {
  const raw = fs.readFileSync(path.join(SRC, 'src/world/paint.js'), 'utf8');
  const direct = adaptPaintMipmaps('src/world/paint.js', raw);
  const composed = adaptBuildSource('src/world/paint.js', raw);

  for (const [label, code] of [['direct', direct], ['composed', composed]]) {
    assert.ok(
      code.includes('  _initGPU() {\n    this._paintRenderError = null;\n    const S = this.size;'),
      `${label}: _initGPU() must reset _paintRenderError at entry`
    );
    assert.ok(
      code.includes('  clear() {\n    this._paintRenderError = null;\n    const r = this.renderer;\n    const prev = r.getRenderTarget();'),
      `${label}: clear() must reset _paintRenderError at entry`
    );
    assert.ok(
      code.includes('  _resetPaintRenderError() {\n    this._paintRenderError = null;\n  }'),
      `${label}: _resetPaintRenderError() helper must be present`
    );
  }
  assert.throws(() => adaptPaintMipmaps('src/world/paint.js', direct), /INKWAVE paint mipmap patch conflict/);
});

test('_paintRenderError latches on draw failure and recovers via _resetPaintRenderError, clear, and _initGPU (direct issue-190 adapter)', () => {
  const raw = fs.readFileSync(path.join(SRC, 'src/world/paint.js'), 'utf8');
  const adapted = adaptPaintMipmaps('src/world/paint.js', raw);
  const { PaintSystem } = instantiateAdaptedPaintSystem(adapted);
  verifyRecoveryLifecycle(PaintSystem);
});

test('_paintRenderError latches and recovers when composed after splatoon3 adaptSource (paint-ownership-adapter)', () => {
  const raw = fs.readFileSync(path.join(SRC, 'src/world/paint.js'), 'utf8');
  const withS3 = adaptSource('src/world/paint.js', raw);
  const adapted = adaptPaintMipmaps('src/world/paint.js', withS3);

  const { PaintSystem } = instantiateAdaptedPaintSystem(adapted, {
    extraBindings: {
      installIssue570PaintPresentation: () => {},
      installIssue264PaintOwnership,
      notePaintMutation: () => {},
      paintShapeSeed,
    },
  });

  verifyRecoveryLifecycle(PaintSystem);
});
