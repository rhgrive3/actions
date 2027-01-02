import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { adaptSource, replaceOnce } from '../adapter.mjs';
import { adaptIssueBatch1171 } from '../issue-batch-1171-adapter.mjs';
// Kept in this file: one more *.test.mjs renumbers every CI shard after it.
import './match-worker-body-quads.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const UPSTREAM = path.join(ROOT, 'inkwave-public');
const PAINT_FILE = path.join(UPSTREAM, 'src/world/paint.js');
const RENDER_FILE = fileURLToPath(new URL('../runtime/render.mjs', import.meta.url));
const PAINT_SOURCE = fs.readFileSync(PAINT_FILE, 'utf8');
const BAND = PAINT_SOURCE.match(/const BAND_L = ([\d.]+), BAND_W = ([\d.]+), BAND_R = ([\d.]+);/);
assert.ok(BAND, 'native roller band constants remain available');
const BAND_L = Number(BAND[1]), BAND_R = Number(BAND[3]);

function loadInstallIssue570PaintPresentation() {
  const src = fs.readFileSync(RENDER_FILE, 'utf8')
    .replace(/^import \{ CameraRig \} from ['"][^'"]+['"];\r?\n/, '')
    .replace(/^export function /gm, 'function ');
  return new Function('CameraRig', `${src}\nreturn installIssue570PaintPresentation;`)(null);
}

const installIssue570PaintPresentation = loadInstallIssue570PaintPresentation();

async function loadPaint(adapt) {
  const context = vm.createContext({ console, performance });
  const modules = new Map();
  function resolve(specifier, from) {
    if (specifier === 'three') return path.join(UPSTREAM, 'vendor/three/build/three.module.js');
    let file = path.resolve(path.dirname(from), specifier);
    if (file.startsWith(path.join(UPSTREAM, 'patches') + path.sep)) {
      file = path.join(ROOT, 'patches', path.relative(path.join(UPSTREAM, 'patches'), file));
    } else if (file.startsWith(path.join(ROOT, 'inkwave-public') + path.sep)) {
      file = path.join(UPSTREAM, path.relative(path.join(ROOT, 'inkwave-public'), file));
    }
    if (file.startsWith(path.join(ROOT, 'src/'))) file = path.join(UPSTREAM, path.relative(ROOT, file));
    return file;
  }
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    let source = fs.readFileSync(file, 'utf8');
    // This A/B isolates first-frame presentation. Keep the separately fixed
    // #1165 permanent ownership geometry equal on both sides of that control.
    if (!adapt && file === PAINT_FILE) source = adaptIssueBatch1171('src/world/paint.js', source, replaceOnce);
    if (file.startsWith(UPSTREAM + path.sep) && adapt) source = adaptSource(path.relative(UPSTREAM, file), source);
    const module = new vm.SourceTextModule(source, { context, identifier: file });
    modules.set(file, module);
    return module;
  }
  const entry = new vm.SourceTextModule(`
    export { PaintSystem } from './inkwave-public/src/world/paint.js';
    export * as THREE from 'three';
  `, { context, identifier: path.join(ROOT, 'issue-570-fixture-entry.mjs') });
  await entry.link((specifier, referencing) => load(resolve(specifier, referencing.identifier)));
  await entry.evaluate();
  return entry.namespace;
}

function makePaint(PaintSystem, THREE) {
  const face = {
    atlas: { x: 0, y: 0, w: 512, h: 512, pad: 8, ppm: 20 },
    origin: new THREE.Vector3(0, 0, 0), n: new THREE.Vector3(0, 1, 0),
    u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, 1),
    su: 10, sv: 10, wall: false, turf: true, nu: 400, nv: 400, cu: 0.025, cv: 0.025, grid: 0,
  };
  const paint = Object.create(PaintSystem.prototype);
  paint.level = {
    blocks: [{
      aabbMin: new THREE.Vector3(0, -1, 0), aabbMax: new THREE.Vector3(10, 1, 10),
      faces: [0, -1, -1, -1, -1, -1],
    }],
    faces: [face],
    queryBlocks: () => [0],
  };
  paint.growing = [];
  if (paint._takeSplatEntries) Object.assign(paint, { _splatEntryPool: [], _splatGrowthPool: [], _splatPoolsDisposed: false,
    _splatPoolStats: { entryArraysCreated: 0, entryArraysReused: 0, growthRecordsCreated: 0, growthRecordsReused: 0 } });
  paint.grid = new Uint8Array(face.nu * face.nv);
  paint.dead = new Uint8Array(face.nu * face.nv);
  paint.counts = [0, 0];
  paint.version = 0;
  paint.clock = 0;
  paint.frame = 0;
  paint._wetUntil = 0;
  paint._dryAcc = 0;
  paint.size = 1024;
  paint.quads = 0;
  paint.aPos = new Float32Array(6000 * 4 * 2);
  paint.aLocal = new Float32Array(6000 * 4 * 3);
  paint.aSplat = new Float32Array(6000 * 4 * 4);
  paint.aStretch = new Float32Array(6000 * 4 * 3);
  paint.aGrow = new Float32Array(6000 * 4 * 4);
  paint.dryMesh = { visible: false };
  paint._dryU = { uDry: { value: 0 } };
  paint._rippledNear = () => false;
  paint.ripple = () => {};
  paint._drawQuads = function drawIntoNoRenderer() { this.quads = 0; };

  const submitted = [];
  const pushQuad = paint._pushQuad;
  paint._pushQuad = function recordNativeQuad(...args) {
    const first = this.quads;
    const result = pushQuad.apply(this, args);
    for (let q = first; q < this.quads; q++) {
      const grow = q * 16;
      submitted.push({ tn: this.aGrow[grow], dT: this.aGrow[grow + 1], mode: this.aGrow[grow + 2], team: this.aSplat[grow + 1] });
    }
    return result;
  };
  return { paint, face, submitted };
}

function roll(paint, THREE) {
  const center = new THREE.Vector3(5.0125, 0, 5.0125);
  const point = new THREE.Vector3(center.x + 0.62 * 0.58, 0, center.z);
  const claimed = paint.splat(center, 0.62, 0, {
    kind: 'roll', stretch: new THREE.Vector3(1, 0, 0), seed: 0.25,
  });
  return { claimed, point, team: paint.sampleWorld(0, point) };
}

test('native roller CPU ownership and first-frame shader body disagree before the adapter, then body-only mode closes the gap', async () => {
  const raw = await loadPaint(false);
  const installed = await loadPaint(true);
  const generated = adaptSource('src/world/paint.js', PAINT_SOURCE);
  assert.match(generated, /installIssue570PaintPresentation\(PaintSystem\)/);
  assert.match(generated, /bool bodyOnly = vGrow\.z > 1\.5/);
  assert.match(generated, /if \(vGrow\.z < 0\.5 \|\| bodyOnly\)/);
  assert.match(generated, /if \(!bodyOnly && isWall > 0\.5/);
  assert.match(PAINT_SOURCE, /float grow = mix\(0\.4, 1\.0, tb\)/);

  const frameIntervals = [1 / 30, 1 / 60, 1 / 120];
  for (const dt of frameIntervals) {
    const baseline = makePaint(raw.PaintSystem, raw.THREE);
    const original = roll(baseline.paint, raw.THREE);
    const cpuCounts = [...baseline.paint.counts];
    assert.ok(original.claimed > 0);
    assert.equal(original.team, 1);
    assert.equal(baseline.submitted.length, 0, 'native non-instant splat queues no landing-frame body draw');

    baseline.paint.flush(dt);
    const firstNativeDraw = baseline.submitted[0];
    assert.ok(firstNativeDraw, 'first flush submits native paint geometry');
    assert.equal(firstNativeDraw.mode, 0, 'native shader receives its growing-body mode');
    const tn = Math.min(firstNativeDraw.tn, 1);
    const growth = 0.4 + 0.6 * (1 - (1 - tn) ** 4);
    const bodyReach = 0.62 * (BAND_R + BAND_L * growth);
    const cellCenterU = (Math.floor(original.point.x / baseline.face.cu) + 0.5) * baseline.face.cu;
    const cpuOwnedOffset = Math.abs(cellCenterU - 5.0125);
    assert.ok(bodyReach < cpuOwnedOffset,
      `at dt=${dt}, submitted roller body reaches ${bodyReach.toFixed(4)}m but CPU-owned cell center is ${cpuOwnedOffset.toFixed(4)}m away`);

    const fixed = makePaint(installed.PaintSystem, installed.THREE);
    const accepted = roll(fixed.paint, installed.THREE);
    assert.equal(accepted.claimed, original.claimed, 'visual fix preserves the native claimed-area result');
    assert.deepEqual([...fixed.paint.counts], cpuCounts, 'visual fix preserves native turf ownership counts');
    assert.equal(accepted.team, original.team, 'visual fix preserves the native point query');
    assert.equal(fixed.submitted.length, 1, 'the landing call submits one native body-only quad');
    assert.equal(fixed.submitted[0].mode, 2, 'body-only shader mode is encoded in native quad attributes');
    assert.equal(fixed.submitted[0].tn, 3, 'the native body reaches its full shape on the landing call');
    const fullBodyReach = 0.62 * (BAND_R + BAND_L);
    assert.ok(fullBodyReach > cpuOwnedOffset, 'the full roller body reaches the CPU-owned sample');

    fixed.paint.flush(dt);
    assert.equal(fixed.submitted[0].mode, 2, 'later growth does not replace the immediate full-body submission');
    assert.equal(fixed.submitted[1].mode, 0, 'native growth, including its existing later effects, remains scheduled');
  }
});

test('paint adapter fails closed if the native body shape connection changes', () => {
  const pooledAppendShape = PAINT_SOURCE.replace('else this.growing.push(g);', 'else { this.growing.push(g); }');
  assert.throws(() => adaptSource('src/world/paint.js', pooledAppendShape), /return or retain growth lease/,
    'the installed pool layer rejects unknown native append shapes before the presentation layer');
  assert.throws(() => adaptSource('src/world/paint.js', PAINT_SOURCE.replace('float grow = mix(0.4, 1.0, tb);', 'float grow = 1.0;')),
    /paint native body growth/);
  assert.throws(() => adaptSource('src/world/paint.js', PAINT_SOURCE.replace('this.growing.push(g);', 'this._other.push(g);')),
    /return or retain growth lease|paint deferred growth record/);
});

test('CPU #1b fast path uses _issue570BodyOnlyDepth without attaching or deleting own _pushQuad', () => {
  const seen = [];
  class FakePaint {
    constructor() { this.growing = []; }
    splat() { return 0; }
    _emitGrowth(g, tn, dT, dripOnly) {
      this._pushQuad(g.face, 0, 1, 0, 1, 0.5, 0.5, 0, 1, 0, 0.25, 0, 1, 0, 0, tn, dT, dripOnly ? 1 : 0);
    }
    _pushQuad(f, u0, u1, v0, v1, lu, lv, dn, R, team, seed, kind, sdu, sdv, sa, tn, dT, mode) {
      seen.push({ mode, hadOwn: Object.prototype.hasOwnProperty.call(this, '_pushQuad') });
    }
  }
  assert.equal(installIssue570PaintPresentation(FakePaint), true);
  assert.equal(FakePaint.prototype._pushQuad._iwIssue570Aware, true);

  // 1) Standard instance using issue570ProtoPushQuad directly.
  const p = new FakePaint();
  p._emitGrowth({ face: {} }, 3, 0, false, true);
  assert.deepEqual(seen, [{ mode: 2, hadOwn: false }]);
  assert.equal(Object.prototype.hasOwnProperty.call(p, '_pushQuad'), false, 'fast path must never install own _pushQuad');
  assert.equal(p._issue570BodyOnlyDepth, 0, 'depth counter must return to 0');

  // 2) Wrapper tagged _iwIssue570Aware (e.g. native-ink-chunks / native-paint-tick-batch).
  seen.length = 0;
  const prev = FakePaint.prototype._pushQuad;
  const wrapped = function awareWrapper(f, u0, u1, v0, v1, lu, lv, dn, R, team, seed, kind, sdu, sdv, sa, tn, dT, mode) {
    assert.equal(this._pushQuad, wrapped, 'aware wrapper must not be swapped or shadowed during bodyOnly emit');
    return prev.call(this, f, u0, u1, v0, v1, lu, lv, dn, R, team, seed, kind, sdu, sdv, sa, tn, dT, mode);
  };
  wrapped._iwIssue570Aware = true;
  FakePaint.prototype._pushQuad = wrapped;

  const p2 = new FakePaint();
  p2._emitGrowth({ face: {} }, 3, 0, false, true);
  assert.deepEqual(seen, [{ mode: 2, hadOwn: false }]);
  assert.equal(Object.prototype.hasOwnProperty.call(p2, '_pushQuad'), false);
  assert.equal(p2._issue570BodyOnlyDepth, 0);
});

test('CPU #1b throws when mode !== 0 during bodyOnly=true and resets _issue570BodyOnlyDepth', () => {
  class FakePaint {
    splat() { return 0; }
    _emitGrowth(g, tn, dT, dripOnly) {
      this._pushQuad(g.face, 0, 1, 0, 1, 0.5, 0.5, 0, 1, 0, 0.25, 0, 1, 0, 0, tn, dT, dripOnly ? 1 : 0);
    }
    _pushQuad() {}
  }
  installIssue570PaintPresentation(FakePaint);

  const p = new FakePaint();
  assert.throws(
    () => p._emitGrowth({ face: {} }, 3, 0, true, true),
    /Issue #570 body-only draw expected a native body quad/
  );
  assert.equal(p._issue570BodyOnlyDepth, 0, 'depth counter must unwind on throw');
  assert.equal(Object.prototype.hasOwnProperty.call(p, '_pushQuad'), false);
});

test('CPU #1b fallback path preserves custom instance _pushQuad spies without _iwIssue570Aware', () => {
  class FakePaint {
    splat() { return 0; }
    _emitGrowth(g, tn, dT, dripOnly) {
      this._pushQuad(g.face, 0, 1, 0, 1, 0.5, 0.5, 0, 1, 0, 0.25, 0, 1, 0, 0, tn, dT, dripOnly ? 1 : 0);
    }
    _pushQuad() {}
  }
  installIssue570PaintPresentation(FakePaint);

  // Own-property spy that does not delegate to proto._pushQuad.
  const p = new FakePaint();
  const captured = [];
  const spy = function customSpy(f, u0, u1, v0, v1, lu, lv, dn, R, team, seed, kind, sdu, sdv, sa, tn, dT, mode) {
    captured.push(mode);
  };
  p._pushQuad = spy;

  p._emitGrowth({ face: {} }, 3, 0, false, true);
  assert.deepEqual(captured, [2], 'fallback path must rewrite mode 0 -> 2 for custom spies');
  assert.equal(Object.prototype.hasOwnProperty.call(p, '_pushQuad'), true, 'own spy must remain an own property');
  assert.equal(p._pushQuad, spy, 'original spy reference must be restored');

  assert.throws(
    () => p._emitGrowth({ face: {} }, 3, 0, true, true),
    /Issue #570 body-only draw expected a native body quad/
  );
  assert.equal(p._pushQuad, spy, 'original spy reference must be restored after throw');
});

test('instant catalogue repaint cannot inherit the preceding growth lease’s emitted body', async () => {
  const { PaintSystem, THREE } = await loadPaint(true);
  for (const firstTeam of [0, 1]) {
    const { paint, submitted } = makePaint(PaintSystem, THREE);
    const center = new THREE.Vector3(5.0125, 0, 5.0125);
    const olderOnly = center.clone().add(new THREE.Vector3(.85, 0, 0));
    const newTeam = 1 - firstTeam;
    paint.splat(center, 1.2, firstTeam, { kind: 'source-shot', seed: .337 });
    assert.equal(paint.growing[0]._iwBodyEmitted, true, 'only the active lease suppresses the repeated body');
    assert.equal(paint.sampleWorld(0, olderOnly), firstTeam + 1);
    paint.flush(1 / 60);
    assert.equal(submitted.filter(q => q.mode === 2).length, 1);
    assert.equal(submitted.filter(q => q.mode === 0).length, 0, 'ordinary repeated catalogue body stays suppressed');

    const before = submitted.length;
    paint.splat(center, .40, newTeam, { kind: 'source-shot', seed: .577, instant: true });
    paint.flush(0);
    assert.equal(paint._splatPoolStats.growthRecordsCreated, 1);
    assert.equal(paint._splatPoolStats.growthRecordsReused, 1, 'repaint used the exact released record');
    assert.equal(paint.sampleWorld(0, center), newTeam + 1, 'score keeps the newer team');
    assert.equal(paint.sampleWorld(0, olderOnly), firstTeam + 1, 'do not erase original ink beyond the overlap');
    assert.deepEqual(submitted.slice(before).map(q => [q.team, q.mode]), [[newTeam, 0]],
      'new instant body is drawn, while the completed old body is not redrawn');
  }
});

test('completed local source stamps retain lifetime without repeating ownership or drawing', async () => {
  const { PaintSystem, THREE } = await loadPaint(true);
  const { paint } = makePaint(PaintSystem, THREE);
  paint.splat(new THREE.Vector3(5, 0, 5), 1.2, 0, { kind: 'source-shot', seed: .337 });
  const g = paint.growing[0], calls = [];
  for (const method of ['_advanceSplatOwnership', '_emitGrowth', '_finishSplatOwnership']) {
    const original = paint[method];
    paint[method] = function (...args) {
      calls.push(method);
      return original.apply(this, args);
    };
  }
  for (let i = 0; i < 8; i++) paint.flush(g.dur / 8);
  assert.deepEqual(calls, []);
  assert.equal(paint.growing[0], g);
  assert.ok(Math.abs(g.age - g.dur) < 1e-10);
  paint.flush(g.dur);
  assert.equal(paint.growing.length, 0);
  assert.deepEqual(calls, ['_finishSplatOwnership', '_emitGrowth']);
});
