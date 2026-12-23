import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { installMinimapDirty } from '../../splatoon3/runtime/minimap-dirty.mjs';
import { rememberLegacyProjection, reuseLegacyProjectionFlip } from '../legacy-minimap-projection.mjs';
import { MAP3_MINIMAP as IW_MAP3_MINIMAP } from '../../../inkwave-public/src/world/stages/map3-minimap.js';

const rel = 'src/game/minimap.js';
const raw = fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8');
const composed = new Map();
const stage = {
  W: 50, H: 88, nu: 200, nv: 352,
  face: { origin: { x: 0, y: 0, z: 0 }, n: { x: 0, y: 1, z: 0 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 0, z: 1 },
    su: 50, sv: 88, cu: 0.25, cv: 0.25, nu: 200, nv: 352, grid: 0, turf: true },
};
const byte = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

export function makeSparseMinimap({ mode = 'before', native = false, layer = false, checker = true } = {}) {
  const uploads = [];
  const mkCtx = () => new Proxy({
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
  }, { get: (t, k) => t[k] || (() => {}) });
  const G = { settings: { minimap: true }, match: { attract: false }, teamHex: ['#ff8a14', '#2f5bff'],
    game: { theme: 'day' }, projectiles: null };
  const context = vm.createContext({
    G, rememberLegacyProjection, reuseLegacyProjectionFlip, IW_MAP3_MINIMAP, Uint8Array, ArrayBuffer, Int8Array, Int16Array, Int32Array, Uint16Array, Float32Array, Uint8ClampedArray,
    location: { search: mode === 'off' ? '?foo=1&minimapSparse=0&bar=2' : '' },
    document: { createElement: () => ({ getContext: mkCtx }) },
    setTimeout: () => 0,
  });
  const enabled = mode !== 'before';
  if (!composed.has(enabled)) composed.set(enabled, adaptBuildSource(rel, raw, { sparseMinimap: enabled })
    .replace("import {rememberLegacyProjection,reuseLegacyProjectionFlip} from '../../patches/local-quality/legacy-minimap-projection.mjs';", '')
    .replace("import { buildNativeMinimap, buildNativeMinimapAsync } from '../../patches/native-stages/runtime/engine.mjs';", '')
    .replace("import { MAP3_MINIMAP as IW_MAP3_MINIMAP } from '../world/stages/map3-minimap.js';", '')
    .replace("import { G, on } from '../core/ctx.js';", 'const on = () => {};')
    .replace("import { SPECIALS, SUB } from '../config.js';", 'const SPECIALS = {}, SUB = {};')
    .replace('export class Minimap', 'class Minimap') + '\n;globalThis.Minimap = Minimap;');
  vm.runInContext(composed.get(enabled), context, { filename: rel });
  class Paint {}
  installMinimapDirty({ Minimap: context.Minimap, PaintSystem: Paint });
  const paint = Object.assign(new Paint(), { grid: new Uint8Array(stage.nu * stage.nv), paintFaces: [stage.face],
    cell: 0.25, version: 0, dead: new Uint8Array(stage.nu * stage.nv) });
  if (checker) for (let j = 0; j < stage.nv; j++) for (let i = 0; i < stage.nu; i++) {
    paint.grid[j * stage.nu + i] = ((i >> 2) + (j >> 2)) % 3;
  }
  const level = { bounds: { minX: 0, maxX: stage.W, minZ: 0, maxZ: stage.H },
    blocks: [], layout: layer ? { map3: true } : {}, native: false };
  const map = new context.Minimap(level, paint, 7, { deferActivation: true });
  map.ictx.putImageData = (_img, ...rect) => { uploads.push(['ink', ...rect]); };
  map.fctx.putImageData = (_img, ...rect) => { uploads.push(['flash', ...rect]); };
  let sparseCalls = 0;
  if (map._drawSparseInk) {
    const method = map._drawSparseInk;
    map._drawSparseInk = function (...args) { sparseCalls++; return method.apply(this, args); };
  }
  map.update(0.16, true);
  level.native = native; // exercise deployed native raster selection; real native setup has separate tests
  return { G, map, paint, uploads, sparseCalls: () => sparseCalls };
}

function write(h, x, y, r, team) {
  const { paint } = h;
  for (let j = Math.max(0, y - r); j <= Math.min(stage.nv - 1, y + r); j++) {
    for (let i = Math.max(0, x - r); i <= Math.min(stage.nu - 1, x + r); i++) {
      const k = j * stage.nu + i;
      if (paint.grid[k] !== team) {
        paint.grid[k] = team;
        paint._inkMark(stage.face, i, j);
      }
    }
  }
}
export function sparseWrites(h, i, type = 'wide') {
  if (type === 'local') write(h, 90 + i % 11, 143 + i % 17, 2, i % 3);
  else {
    // One near a diagonal shared by band edges; outer stamps bound a wide update.
    const stamps = [[2, 2], [195, 348], [96, 117], [170, 219]];
    for (let j = 0; j < stamps.length; j++) {
      const [x, y] = stamps[j];
      write(h, x + i % 5, y + i % 3, type === 'dense' ? 35 : 3, (i + j) % 3);
    }
  }
  h.paint.version++;
}
function compare(a, b) {
  const x = a.map, y = b.map;
  for (const k of ['_alpha', '_tm', '_tt', 'owner']) assert.equal(Buffer.compare(byte(x[k]), byte(y[k])), 0, k);
  for (const k of ['inkImg', 'flashImg']) assert.equal(Buffer.compare(byte(x[k].data), byte(y[k].data)), 0, k);
  for (const k of ['_band', 'flashT', '_inkGen', '_lastFlashBox', 'version', '_composeAcc', '_animatedLast']) {
    assert.equal(JSON.stringify(x[k]), JSON.stringify(y[k]), k);
  }
  assert.deepEqual(a.uploads, b.uploads);
  a.uploads.length = b.uploads.length = 0;
}
function frames(a, b, mutate, n = 3) {
  for (const h of [a, b]) mutate(h);
  for (let f = 0; f < n; f++) {
    for (const h of [a, b]) h.map.update(f ? 0.016 : 0.16);
    compare(a, b);
  }
}

test('production update matches owner, tint, emboss, flashes and uploads across interleaved sparse bands', () => {
  const a = makeSparseMinimap(), b = makeSparseMinimap({ mode: 'after' });
  compare(a, b);
  // Include a steady period after the last reset and longer re-admission.
  for (let i = 0; i < 26; i++) {
    if (i === 8) frames(a, b, h => sparseWrites(h, i, 'local'), 1);
    if (i === 10) for (const h of [a, b]) { h.G.teamHex = ['#010203', '#c0c1c2']; h.G.teamColors = [{ r: 0.1, g: 0.2, b: 0.7 }, { r: 0.9, g: 0.5, b: 0.2 }]; }
    if (i === 14) for (const h of [a, b]) h.map.setViewerTeam(1);
    if (i === 15) for (const h of [a, b]) h.paint.grid = h.paint.grid.slice();
    frames(a, b, h => sparseWrites(h, i));
  }
  assert.ok(b.sparseCalls() >= 25, 'exercise the real fast path repeatedly');
  assert.equal(b.map._inkSparseRaster.keys.byteLength, 350 * 616);
  assert.equal(b.map.dispose(), true);
  assert.equal(b.map._inkSparseRaster, null);
});

test('dense tracked and unexpected writes retain the original raster; non-ternary values still match', () => {
  const a = makeSparseMinimap(), b = makeSparseMinimap({ mode: 'after' });
  for (let i = 0; i < 6; i++) frames(a, b, h => sparseWrites(h, i));
  const prior = b.sparseCalls();
  frames(a, b, h => sparseWrites(h, 4, 'dense'));
  assert.equal(b.sparseCalls(), prior, 'known dense skip');
  frames(a, b, h => {
    h.paint.grid.fill(2); h.paint.version++; h.paint.inkDirty.full = true;
  }, 1);
  assert.equal(b.map._inkSparseRaster, null);
  for (let i = 0; i < 6; i++) frames(a, b, h => sparseWrites(h, i));
  const beforeUnknown = b.sparseCalls();
  assert.ok(beforeUnknown > prior, 'dense detection is tested on a warmed cache');
  frames(a, b, h => {
    for (let k = 0; k < h.paint.grid.length; k++) h.paint.grid[k] = (h.paint.grid[k] + 1) % 3;
    sparseWrites(h, 6);
  });
  assert.equal(b.sparseCalls(), beforeUnknown, 'dense untracked changes detected before entering sparse loop');
  for (let i = 0; i < 6; i++) frames(a, b, h => {
    h.paint.grid[195 + 348 * stage.nu] = i % 2 ? 255 : 3;
    sparseWrites(h, i + 9);
  });
});

test('opt-out, native, layers and unknown projection stay on the original path', () => {
  for (const opts of [{ mode: 'off' }, { mode: 'after', native: true }, { mode: 'after', layer: true }]) {
    const a = makeSparseMinimap({ ...opts, mode: 'before' }), b = makeSparseMinimap(opts);
    for (let i = 0; i < 4; i++) frames(a, b, h => sparseWrites(h, i));
    assert.equal(b.map._inkSparseRaster, null);
    assert.equal(b.sparseCalls(), 0);
  }
  const a = makeSparseMinimap(), b = makeSparseMinimap({ mode: 'after' });
  for (let i = 0; i < 6; i++) frames(a, b, h => sparseWrites(h, i));
  const calls = b.sparseCalls();
  assert.ok(calls > 0, 'unsupported transition starts from active reuse');
  for (const h of [a, b]) {
    h.map.level.layout.minimapProjection = { update(map) { map.pixCell[38] = 111; }, drawLabel() {} };
  }
  frames(a, b, h => sparseWrites(h, 8));
  assert.equal(b.sparseCalls(), calls);
  assert.equal(b.map._inkSparseRaster, null);
});

test('an isolated wide refresh, heavy tracked churn and hidden reset do not seed the default cache', () => {
  const a = makeSparseMinimap(), b = makeSparseMinimap({ mode: 'after' });
  frames(a, b, h => sparseWrites(h, 1));
  assert.equal(b.map._inkSparseRaster, null, 'one wide refresh never allocates');
  for (const h of [a, b]) h.map.update(0.8);
  compare(a, b);
  frames(a, b, h => sparseWrites(h, 2));
  assert.equal(b.map._inkSparseRaster, null, 'old wide sample expires');
  frames(a, b, h => sparseWrites(h, 3));
  frames(a, b, h => sparseWrites(h, 4));
  assert.equal(b.map._inkSparseRaster, null, 'three wide sweeps never seed');
  frames(a, b, h => sparseWrites(h, 5));
  assert.ok(b.map._inkSparseRaster, 'the repeating workload can pay to seed');
  frames(a, b, h => sparseWrites(h, 6));
  const fast = b.sparseCalls();
  assert.ok(fast > 0);
  for (let i = 7; i < 11; i++) {
    frames(a, b, h => sparseWrites(h, i, 'dense'));
    assert.equal(b.map._inkSparseRaster, null, 'known dense sweeps release the cache');
  }
  assert.equal(b.sparseCalls(), fast);
  frames(a, b, h => sparseWrites(h, 9));
  for (const h of [a, b]) h.map.tickHidden(0.8);
  frames(a, b, h => sparseWrites(h, 10));
  assert.equal(b.map._inkSparseRaster, null);
});

test('repeated three-wide, local, dense cycles never pay to seed', () => {
  const a = makeSparseMinimap(), b = makeSparseMinimap({ mode: 'after' });
  for (let i = 0; i < 20; i++) {
    const kind = i % 5 === 3 ? 'local' : i % 5 === 4 ? 'dense' : 'wide';
    frames(a, b, h => sparseWrites(h, i, kind));
    assert.equal(b.map._inkSparseRaster, null);
  }
  assert.equal(b.sparseCalls(), 0);
});
