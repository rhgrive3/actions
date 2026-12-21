import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { ensureSplatIndex, ensureTurfIndex, regionStatsFast } from '../ink-core-perf-runtime.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PAINT_SOURCE_PATH = path.join(ROOT, 'inkwave-public/src/world/paint.js');
const SHADING_SOURCE_PATH = path.join(ROOT, 'inkwave-public/src/world/inkShading.js');
const PAINT_RAW = fs.readFileSync(PAINT_SOURCE_PATH, 'utf8');
const SHADING_RAW = fs.readFileSync(SHADING_SOURCE_PATH, 'utf8');

async function loadComposedPaint(composeOptions = {}) {
  const composedPaint = adaptBuildSource('src/world/paint.js', PAINT_RAW, composeOptions);
  const ctx = vm.createContext({
    console,
    performance,
    URL,
    Math,
    Float32Array,
    Float64Array,
    Int32Array,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Map,
    Set,
    WeakMap,
    Array,
    Object,
    Number,
    Error,
    Symbol,
    window: { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1 },
    document: { createElement: () => ({ getContext: () => null }) },
  });

  const modules = new Map();
  const resolvePath = (specifier, refId) => {
    if (specifier === 'three') {
      return path.join(ROOT, 'inkwave-public/vendor/three/build/three.module.js');
    }
    if (specifier.startsWith('../../patches/')) {
      return path.join(ROOT, specifier.slice('../../'.length));
    }
    if (specifier.startsWith('../../../patches/')) {
      return path.join(ROOT, specifier.slice('../../../'.length));
    }
    const candidate = path.resolve(path.dirname(refId), specifier);
    if (fs.existsSync(candidate)) return candidate;
    // Handle relative imports between inkwave-public/src/* and patches/*
    const stripped = specifier.replace(/^(\.\.\/)+/, '');
    const fromRoot = path.resolve(ROOT, stripped);
    if (fs.existsSync(fromRoot)) return fromRoot;
    const fromPublic = path.resolve(ROOT, 'inkwave-public', stripped);
    if (fs.existsSync(fromPublic)) return fromPublic;
    return candidate;
  };

  const moduleFor = (id) => {
    if (modules.has(id)) return modules.get(id);
    let source;
    if (id === PAINT_SOURCE_PATH) {
      source = composedPaint;
    } else if (id.startsWith(path.join(ROOT, 'inkwave-public/src/'))) {
      const rel = path.relative(path.join(ROOT, 'inkwave-public'), id).replaceAll(path.sep, '/');
      source = adaptBuildSource(rel, fs.readFileSync(id, 'utf8'), composeOptions);
    } else {
      source = fs.readFileSync(id, 'utf8');
    }
    const mod = new vm.SourceTextModule(source, {
      context: ctx,
      identifier: id,
      initializeImportMeta(meta) {
        meta.url = pathToFileURL(id).href;
      },
    });
    modules.set(id, mod);
    return mod;
  };

  const entry = new vm.SourceTextModule(
    "export { PaintSystem } from './inkwave-public/src/world/paint.js'; export * as THREE from 'three';",
    { context: ctx, identifier: path.join(ROOT, 'ink-core-perf-parity-fixture.mjs') },
  );
  await entry.link((specifier, ref) => moduleFor(resolvePath(specifier, ref.identifier)));
  await entry.evaluate();
  vm.runInContext(
    'globalThis.__intChecks = 0; const __origIsInt = Number.isInteger; Number.isInteger = function(v) { globalThis.__intChecks++; return __origIsInt(v); };',
    ctx,
  );
  return { exports: entry.namespace, ctx, composedPaint };
}

class MockSpatialLevel {
  constructor(V3, { native = false } = {}) {
    this.native = native;
    this.hw = 6;
    this.hd = 6;
    this.cellSize = 8;
    this.hash = Array.from({ length: this.hw * this.hd }, () => []);
    this.blocks = [];
    this.faces = [];
    this.staticBlockCount = 0;
    this._V3 = V3;
  }

  _hxi(x) {
    return Math.max(0, Math.min(this.hw - 1, Math.floor((x + 16) / this.cellSize)));
  }

  _hzi(z) {
    return Math.max(0, Math.min(this.hd - 1, Math.floor((z + 16) / this.cellSize)));
  }

  _registerBlockInHash(bid, b) {
    const x0 = this._hxi(b.aabbMin.x);
    const x1 = this._hxi(b.aabbMax.x);
    const z0 = this._hzi(b.aabbMin.z);
    const z1 = this._hzi(b.aabbMax.z);
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        this.hash[cz * this.hw + cx].push(bid);
      }
    }
  }

  queryBlocks(minX, minZ, maxX, maxZ) {
    const x0 = this._hxi(minX);
    const x1 = this._hxi(maxX);
    const z0 = this._hzi(minZ);
    const z1 = this._hzi(maxZ);
    const seen = new Set();
    const out = [];
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const cell = this.hash[cz * this.hw + cx];
        for (let i = 0; i < cell.length; i++) {
          const bid = cell[i];
          if (!seen.has(bid)) {
            seen.add(bid);
            out.push(bid);
          }
        }
      }
    }
    return out;
  }

  addBlock({ aabbMin, aabbMax, faceSpecs, dynamic = false, tag = undefined, countAsStatic = true }) {
    const V3 = this._V3;
    const faceIds = [-1, -1, -1, -1, -1, -1];
    for (let i = 0; i < faceSpecs.length && i < 6; i++) {
      const spec = faceSpecs[i];
      const fid = this.faces.length;
      const f = {
        id: fid,
        atlas: spec.atlas === undefined ? { id: 0, ppm: 4 } : spec.atlas,
        turf: spec.turf ?? !spec.wall,
        wall: !!spec.wall,
        nativeEmpty: !!spec.nativeEmpty,
        origin: new V3(...spec.origin),
        n: new V3(...spec.n).normalize(),
        u: new V3(...spec.u).normalize(),
        v: new V3(...spec.v).normalize(),
        su: spec.su ?? 8,
        sv: spec.sv ?? 8,
        nu: spec.nu ?? 8,
        nv: spec.nv ?? 8,
        cu: spec.cu ?? 1,
        cv: spec.cv ?? 1,
        grid: spec.grid ?? 0,
      };
      this.faces.push(f);
      faceIds[i] = fid;
    }
    const bid = this.blocks.length;
    const block = {
      aabbMin: new V3(...aabbMin),
      aabbMax: new V3(...aabbMax),
      faces: faceIds,
      ...(dynamic ? { dynamic: true } : {}),
      ...(tag ? { tag } : {}),
    };
    this.blocks.push(block);
    if (countAsStatic) this.staticBlockCount = this.blocks.length;
    this._registerBlockInHash(bid, block);
    return { bid, block, faceIds };
  }
}

function buildMixedStage(V3, { native = false } = {}) {
  const level = new MockSpatialLevel(V3, { native });
  let gridOffset = 0;
  const allocGrid = (nu, nv) => {
    const off = gridOffset;
    gridOffset += nu * nv;
    return off;
  };

  // Block 0 (static): main floor at y=0 + tall wall with DRIP_REACH + non-atlas face
  level.addBlock({
    aabbMin: [-4, -1, -4],
    aabbMax: [12, 6, 12],
    faceSpecs: [
      { origin: [0, 0, 0], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 8, sv: 8, nu: 8, nv: 8, cu: 1, cv: 1, turf: true, wall: false, grid: allocGrid(8, 8) },
      { origin: [0, 0, 4], n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], su: 8, sv: 5, nu: 8, nv: 5, cu: 1, cv: 1, turf: false, wall: true, grid: allocGrid(8, 5) },
      { origin: [0, 0, 0], n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 8, sv: 8, nu: 8, nv: 8, cu: 1, cv: 1, atlas: null, turf: false, wall: false, grid: allocGrid(8, 8) },
    ],
  });

  // Block 1 (static): steep slope (n.y < 0.45) + gentle slope (n.y >= 0.45) + nativeEmpty face
  level.addBlock({
    aabbMin: [2, -1, 2],
    aabbMax: [12, 5, 12],
    faceSpecs: [
      { origin: [4, 0.2, 4], n: [0.94, 0.34, 0], u: [0, 0, 1], v: [-0.34, 0.94, 0], su: 6, sv: 6, nu: 6, nv: 6, cu: 1, cv: 1, turf: false, wall: true, grid: allocGrid(6, 6) },
      { origin: [4, 0.2, 4], n: [0.6, 0.8, 0], u: [0, 0, 1], v: [0.8, -0.6, 0], su: 6, sv: 6, nu: 6, nv: 6, cu: 1, cv: 1, turf: true, wall: false, grid: allocGrid(6, 6) },
      { origin: [2, 0, 2], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 6, sv: 6, nu: 6, nv: 6, cu: 1, cv: 1, turf: true, wall: false, nativeEmpty: true, grid: allocGrid(6, 6) },
    ],
  });

  // Block 2 (static): elevated turf at y=2.49 (inside strict 2.5 threshold from y=0)
  level.addBlock({
    aabbMin: [-2, 2.4, -2],
    aabbMax: [6, 2.6, 6],
    faceSpecs: [
      { origin: [0, 2.49, 0], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 6, sv: 6, nu: 6, nv: 6, cu: 1, cv: 1, turf: true, wall: false, grid: allocGrid(6, 6) },
    ],
  });

  // Block 3 (static): elevated turf at y=2.51 (outside strict 2.5 threshold from y=0)
  level.addBlock({
    aabbMin: [-2, 2.5, -2],
    aabbMax: [6, 2.7, 6],
    faceSpecs: [
      { origin: [0, 2.51, 0], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 6, sv: 6, nu: 6, nv: 6, cu: 1, cv: 1, turf: true, wall: false, grid: allocGrid(6, 6) },
    ],
  });

  // Block 4 (dynamic via b.dynamic === true, within staticBlockCount)
  const dynFlag = level.addBlock({
    aabbMin: [1, -0.5, 1],
    aabbMax: [7, 1.5, 7],
    dynamic: true,
    faceSpecs: [
      { origin: [2, 0.5, 2], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 4, sv: 4, nu: 4, nv: 4, cu: 1, cv: 1, turf: true, wall: false, grid: allocGrid(4, 4) },
    ],
  });

  // Block 5 (dynamic via tag === 'ranked-tower', within staticBlockCount)
  const towerBlock = level.addBlock({
    aabbMin: [0, -0.5, 0],
    aabbMax: [6, 1.5, 6],
    tag: 'ranked-tower',
    faceSpecs: [
      { origin: [1, 0.3, 1], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 4, sv: 4, nu: 4, nv: 4, cu: 1, cv: 1, turf: true, wall: false, grid: allocGrid(4, 4) },
    ],
  });

  // Block 6 (appended after staticBlockCount -> bid >= staticBlockCount)
  const appendedDyn = level.addBlock({
    aabbMin: [0, -0.5, 0],
    aabbMax: [6, 1.5, 6],
    countAsStatic: false,
    faceSpecs: [
      { origin: [0.5, 0.1, 0.5], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 4, sv: 4, nu: 4, nv: 4, cu: 1, cv: 1, turf: true, wall: false, grid: allocGrid(4, 4) },
    ],
  });

  const grid = new Uint8Array(gridOffset);
  const dead = new Uint8Array(gridOffset);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = i % 3; // mix of 0 (empty), 1 (team 0), 2 (team 1)
    if (i % 17 === 0) dead[i] = 1;
  }

  return { level, grid, dead, dynFlag, towerBlock, appendedDyn };
}

function makePaintHarness(ns, level, grid, dead) {
  const cpuSplatCalls = [];
  const noopDispose = { dispose() {} };
  const paint = Object.assign(Object.create(ns.PaintSystem.prototype), {
    level,
    grid,
    dead,
    growing: [],
    _splatEntryPool: [],
    _growthTeams: [0, 0],
    _growthTrackedCount: 0,
    _growthUnknownCount: 0,
    _splatGrowthPool: [],
    _splatPoolsDisposed: false,
    _splatPoolStats: { entryArraysCreated: 0, entryArraysReused: 0, growthRecordsCreated: 0, growthRecordsReused: 0 },
    _wetUntil: 0,
    clock: 0,
    _layoutVersion: 1,
    rt: noopDispose,
    geo: noopDispose,
    mat: noopDispose,
    dryMesh: { geometry: noopDispose, material: noopDispose },
    _kind(k) {
      if (typeof k === 'number') return k;
      if (k === 'rollFloor') return 2;
      return 0;
    },
    _cpuSplat(f, lu, lv, rr, team, seed, sdu, sdv, sa, kind) {
      cpuSplatCalls.push([f.id, lu, lv, rr, team, seed, sdu, sdv, sa, kind]);
      return 1;
    },
    _rippledNear: () => true,
    _emitGrowth: () => {},
    ripple() {
      throw new Error('unexpected ripple');
    },
  });
  return { paint, cpuSplatCalls };
}

function normalizeEntries(growing) {
  return growing.map((g) => {
    const out = [];
    for (let i = 0; i < g.entries.length; i += 8) {
      out.push([
        g.entries[i].id,
        g.entries[i + 1],
        g.entries[i + 2],
        g.entries[i + 3],
        g.entries[i + 4],
        g.entries[i + 5],
        g.entries[i + 6],
        g.entries[i + 7],
      ]);
    }
    return out;
  });
}

test('Composition & Upstream Lock Safety: paint.js, inkShading.js, and <= 1 Number.isInteger in splat', async () => {
  const composedPaint = adaptBuildSource('src/world/paint.js', PAINT_RAW);
  const baselinePaint = adaptBuildSource('src/world/paint.js', PAINT_RAW, { inkCorePerf: false });
  assert.ok(composedPaint.includes("import { ensureSplatIndex, regionStatsFast } from '../../patches/local-quality/ink-core-perf-runtime.mjs';"));
  assert.ok(!baselinePaint.includes('ink-core-perf-runtime.mjs'));

  const composedShading = adaptBuildSource('src/world/inkShading.js', SHADING_RAW);
  const baselineShading = adaptBuildSource('src/world/inkShading.js', SHADING_RAW, { inkCorePerf: false });
  assert.ok(composedShading.includes('    if (near > 0.0) {'), 'GPU #2 must gate l2 fetch strictly on near > 0.0');
  assert.ok(!composedShading.includes('    if (near > 0.0 || !(pnt.a > 0.002)) {'), 'GPU #2 must remove !(pnt.a > 0.002) clause');
  assert.ok(baselineShading.includes('    if (near > 0.0 || !(pnt.a > 0.002)) {'), 'inkCorePerf: false must leave inkShading.js untouched');

  // Verify zero added Number.isInteger calls (preserving paint-hotpath.test.mjs <= 1 constraint)
  const runtimeSrc = fs.readFileSync(path.join(ROOT, 'patches/local-quality/ink-core-perf-runtime.mjs'), 'utf8');
  assert.equal((runtimeSrc.match(/Number\.isInteger/g) || []).length, 0, 'ink-core-perf-runtime.mjs must not call Number.isInteger');
  assert.equal(
    (composedPaint.match(/Number\.isInteger/g) || []).length,
    (baselinePaint.match(/Number\.isInteger/g) || []).length,
    'inkCorePerf must not add Number.isInteger calls to paint.js',
  );
  const [base, opt] = await Promise.all([
    loadComposedPaint({ inkCorePerf: false }),
    loadComposedPaint({ inkCorePerf: true }),
  ]);
  const baseStage = buildMixedStage(base.exports.THREE.Vector3);
  const optStage = buildMixedStage(opt.exports.THREE.Vector3);
  const baseH = makePaintHarness(base.exports, baseStage.level, baseStage.grid, baseStage.dead);
  const optH = makePaintHarness(opt.exports, optStage.level, optStage.grid, optStage.dead);
  for (const faceOpt of [undefined, 0, 1, -1, 1.5, '1']) {
    base.ctx.__intChecks = 0;
    opt.ctx.__intChecks = 0;
    base.exports.PaintSystem.prototype.splat.call(baseH.paint, new base.exports.THREE.Vector3(3, 0.2, 3), 2.5, 0, { face: faceOpt, seed: 0.4 });
    opt.exports.PaintSystem.prototype.splat.call(optH.paint, new opt.exports.THREE.Vector3(3, 0.2, 3), 2.5, 0, { face: faceOpt, seed: 0.4 });
    assert.equal(opt.ctx.__intChecks, base.ctx.__intChecks, `inkCorePerf added Number.isInteger calls for face=${String(faceOpt)}`);
  }
});

test('CPU #2: paint.splat() packed Float64Array SoA matches baseline bit-for-bit across all geometry & dynamic cases', async () => {
  const [base, opt] = await Promise.all([
    loadComposedPaint({ inkCorePerf: false }),
    loadComposedPaint({ inkCorePerf: true }),
  ]);

  const cases = [
    // Floor + wall + slopes + dynamic blocks, dn in (0, radius]
    { native: false, center: [3.5, 0.35, 3.8], radius: 2.2, team: 0, opts: { seed: 0.31 } },
    // dn in [-0.12, 0] (just behind floor plane at y=0)
    { native: false, center: [3.5, -0.08, 3.5], radius: 2.0, team: 1, opts: { seed: 0.17 } },
    // dn < -0.12 (strictly behind floor plane at y=0 -> rejected on floor)
    { native: false, center: [3.5, -0.15, 3.5], radius: 2.0, team: 0, opts: { seed: 0.22 } },
    // Wall DRIP_REACH: center below wall bottom (lv < 0 but inside -ext - rr * DRIP_REACH)
    { native: false, center: [4.0, -0.8, 4.3], radius: 1.5, team: 0, opts: { seed: 0.5 } },
    // rollFloor: rejects steep slope (n.y = 0.34 < 0.45), accepts gentle slope (n.y = 0.8 >= 0.45) and floors
    { native: false, center: [4.5, 0.3, 4.5], radius: 2.4, team: 1, opts: { kind: 'rollFloor', seed: 0.6 } },
    // kind === 14 with positive and negative sAmt and stretch vector
    { native: false, center: [3.5, 0.25, 3.5], radius: 2.0, team: 0, opts: { kind: 14, stretch: [1, 0.2, 0.5], stretchAmt: 0.8, seed: 0.7 } },
    { native: false, center: [3.5, 0.25, 3.5], radius: 2.0, team: 0, opts: { kind: 14, stretch: [1, 0.2, 0.5], stretchAmt: -0.6, seed: 0.7 } },
    // nativeEmpty face on native stage: skips _cpuSplat but keeps entries
    { native: true, center: [3.5, 0.2, 3.5], radius: 2.2, team: 0, opts: { seed: 0.44 } },
    // opts.face integer filter (floor id 0, wall id 1, non-existent 999, invalid '1')
    { native: false, center: [3.5, 0.2, 3.8], radius: 2.5, team: 0, opts: { face: 0, seed: 0.11 } },
    { native: false, center: [3.5, 0.2, 3.8], radius: 2.5, team: 0, opts: { face: 1, seed: 0.11 } },
    { native: false, center: [3.5, 0.2, 3.8], radius: 2.5, team: 0, opts: { face: 999, seed: 0.11 } },
    { native: false, center: [3.5, 0.2, 3.8], radius: 2.5, team: 0, opts: { face: '1', seed: 0.11 } },
    // Cosmetic splat
    { native: false, center: [3.5, 0.2, 3.5], radius: 2.0, team: 1, opts: { cosmetic: true, seed: 0.9 } },
  ];

  for (let idx = 0; idx < cases.length; idx++) {
    const tc = cases[idx];
    const results = [];
    for (const realm of [base, opt]) {
      const V3 = realm.exports.THREE.Vector3;
      const { level, grid, dead } = buildMixedStage(V3, { native: tc.native });
      const { paint, cpuSplatCalls } = makePaintHarness(realm.exports, level, grid, dead);
      const opts = { ...tc.opts };
      if (opts.stretch) opts.stretch = new V3(...opts.stretch);
      const claimed = realm.exports.PaintSystem.prototype.splat.call(
        paint,
        new V3(...tc.center),
        tc.radius,
        tc.team,
        opts,
      );
      results.push({ claimed, cpuSplatCalls, entries: normalizeEntries(paint.growing) });
    }
    assert.equal(results[1].claimed, results[0].claimed, `case ${idx}: claimed mismatch`);
    assert.deepEqual(results[1].cpuSplatCalls, results[0].cpuSplatCalls, `case ${idx}: _cpuSplat calls mismatch`);
    assert.deepEqual(results[1].entries, results[0].entries, `case ${idx}: growing entries mismatch`);
  }

  // Dynamic block motion between splats: moving Ranked Tower & dynamic blocks must reflect live positions
  const baseStage = buildMixedStage(base.exports.THREE.Vector3);
  const optStage = buildMixedStage(opt.exports.THREE.Vector3);
  const baseH = makePaintHarness(base.exports, baseStage.level, baseStage.grid, baseStage.dead);
  const optH = makePaintHarness(opt.exports, optStage.level, optStage.grid, optStage.dead);

  // Warm the packed index with an initial splat
  base.exports.PaintSystem.prototype.splat.call(baseH.paint, new base.exports.THREE.Vector3(3, 0.4, 3), 2.0, 0, { seed: 0.1 });
  opt.exports.PaintSystem.prototype.splat.call(optH.paint, new opt.exports.THREE.Vector3(3, 0.4, 3), 2.0, 0, { seed: 0.1 });
  assert.ok(optH.paint._splatIdx, 'packed splat index must be populated');
  assert.equal(optH.paint._splatIdx.blockFaceCnt[optStage.dynFlag.bid], 0xFF);
  assert.equal(optH.paint._splatIdx.blockFaceCnt[optStage.towerBlock.bid], 0xFF);

  // Move towerBlock & dynFlag upward by +3.0 (without bumping _layoutVersion)
  for (const st of [baseStage, optStage]) {
    for (const moved of [st.dynFlag, st.towerBlock, st.appendedDyn]) {
      moved.block.aabbMin.y += 3.0;
      moved.block.aabbMax.y += 3.0;
      const fid = moved.faceIds[0];
      st.level.faces[fid].origin.y += 3.0;
    }
  }
  baseH.cpuSplatCalls.length = 0;
  optH.cpuSplatCalls.length = 0;
  baseH.paint.growing.length = 0;
  optH.paint.growing.length = 0;

  const baseMoved = base.exports.PaintSystem.prototype.splat.call(baseH.paint, new base.exports.THREE.Vector3(3, 3.4, 3), 1.5, 0, { seed: 0.2 });
  const optMoved = opt.exports.PaintSystem.prototype.splat.call(optH.paint, new opt.exports.THREE.Vector3(3, 3.4, 3), 1.5, 0, { seed: 0.2 });
  assert.equal(optMoved, baseMoved, 'moved dynamic blocks claimed mismatch');
  assert.ok(optMoved > 0, 'moved dynamic blocks must be hit at new altitude');
  assert.deepEqual(optH.cpuSplatCalls, baseH.cpuSplatCalls, 'moved dynamic blocks _cpuSplat mismatch');
  assert.deepEqual(normalizeEntries(optH.paint.growing), normalizeEntries(baseH.paint.growing), 'moved dynamic blocks entries mismatch');
});

test('CPU #2 & CPU #5: Cache invalidation on _layoutVersion, level array swaps, and dispose() cleanup', async () => {
  const opt = await loadComposedPaint({ inkCorePerf: true });
  const V3 = opt.exports.THREE.Vector3;
  const { level, grid, dead } = buildMixedStage(V3);
  const { paint } = makePaintHarness(opt.exports, level, grid, dead);

  const s1 = ensureSplatIndex(paint);
  const t1 = ensureTurfIndex(paint);
  assert.ok(s1 && t1);
  assert.strictEqual(ensureSplatIndex(paint), s1, 'splat index should be cached');
  assert.strictEqual(ensureTurfIndex(paint), t1, 'turf index should be cached');

  // _layoutVersion bump invalidates both caches
  paint._layoutVersion++;
  const s2 = ensureSplatIndex(paint);
  const t2 = ensureTurfIndex(paint);
  assert.notStrictEqual(s2, s1);
  assert.notStrictEqual(t2, t1);

  // level.blocks replacement invalidates both caches
  level.blocks = level.blocks.slice();
  const s3 = ensureSplatIndex(paint);
  const t3 = ensureTurfIndex(paint);
  assert.notStrictEqual(s3, s2);
  assert.notStrictEqual(t3, t2);

  // level.faces replacement invalidates both caches
  level.faces = level.faces.slice();
  const s4 = ensureSplatIndex(paint);
  const t4 = ensureTurfIndex(paint);
  assert.notStrictEqual(s4, s3);
  assert.notStrictEqual(t4, t3);

  // level.hash replacement invalidates both caches
  level.hash = level.hash.slice();
  const s5 = ensureSplatIndex(paint);
  const t5 = ensureTurfIndex(paint);
  assert.notStrictEqual(s5, s4);
  assert.notStrictEqual(t5, t4);

  // dispose() nulls both _splatIdx and _turfIdx
  opt.exports.PaintSystem.prototype.dispose.call(paint);
  assert.equal(paint._splatIdx, null);
  assert.equal(paint._turfIdx, null);
});

test('CPU #5: paint.regionStats() CSR fast path matches baseline, enforces strict |oy-y|<=2.5, NaN y, and custom queryBlocks fallback', async () => {
  const [base, opt] = await Promise.all([
    loadComposedPaint({ inkCorePerf: false }),
    loadComposedPaint({ inkCorePerf: true }),
  ]);

  const queries = [
    // Normal query at y=0 with radius=12: includes y=2.49 (|2.49-0|<=2.5) and excludes y=2.51 (|2.51-0|>2.5)
    { native: false, x: 3, y: 0, z: 3, radius: 12, team: 0 },
    { native: false, x: 3, y: 0, z: 3, radius: 12, team: 1 },
    // Elevated query at y=5.0 with radius=12: excludes y=0, y=2.49 (|2.49-5|=2.51 > 2.5), includes y=2.51 (|2.51-5|=2.49 <= 2.5)
    { native: false, x: 3, y: 5.0, z: 3, radius: 12, team: 0 },
    // Native stage with nativeEmpty face
    { native: true, x: 3, y: 0, z: 3, radius: 12, team: 0 },
    // NaN y parity
    { native: false, x: 3, y: Number.NaN, z: 3, radius: 12, team: 0 },
    // Small radius query
    { native: false, x: 1.5, y: 0.2, z: 1.5, radius: 2.5, team: 0 },
  ];

  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    const outs = [];
    for (const realm of [base, opt]) {
      const { level, grid, dead } = buildMixedStage(realm.exports.THREE.Vector3, { native: q.native });
      const { paint } = makePaintHarness(realm.exports, level, grid, dead);
      const out = realm.exports.PaintSystem.prototype.regionStats.call(paint, q.x, q.y, q.z, q.radius, q.team);
      outs.push({ out, level, paint });
    }
    assert.deepEqual({ ...outs[1].out }, { ...outs[0].out }, `regionStats query ${i} mismatch`);
    // Dynamic blocks must never get _iwTurfFaces written onto them
    assert.equal('_iwTurfFaces' in outs[1].level.blocks[4], false);
    assert.equal('_iwTurfFaces' in outs[1].level.blocks[5], false);
    assert.equal('_iwTurfFaces' in outs[1].level.blocks[6], false);
  }

  // Explicitly verify strict Y-axis threshold (2.49 included vs 2.51 excluded even at radius=20)
  const optStage = buildMixedStage(opt.exports.THREE.Vector3);
  const optH = makePaintHarness(opt.exports, optStage.level, optStage.grid, optStage.dead);
  // At y = 5.0, only Block 3 (oy = 2.51, |2.51 - 5.0| = 2.49 <= 2.5) qualifies; Block 2 (oy = 2.49, |2.49 - 5.0| = 2.51 > 2.5) is excluded
  const highY = opt.exports.PaintSystem.prototype.regionStats.call(optH.paint, 3, 5.0, 3, 20, 0);
  assert.ok(highY.n > 0, 'y=2.51 face must be included at y=5.0');
  const higherY = opt.exports.PaintSystem.prototype.regionStats.call(optH.paint, 3, 5.02, 3, 20, 0);
  assert.equal(higherY.n, 0, 'y=2.51 face must be excluded at y=5.02 (|2.51 - 5.02| = 2.51 > 2.5) even with radius=20');

  // Custom queryBlocks / queryBlocksBand override fallback
  for (const overrideProp of ['queryBlocks', 'queryBlocksBand']) {
    const bStage = buildMixedStage(base.exports.THREE.Vector3);
    const oStage = buildMixedStage(opt.exports.THREE.Vector3);
    let customCalls = 0;
    const customFn = () => {
      customCalls++;
      return [0];
    };
    bStage.level[overrideProp] = customFn;
    oStage.level[overrideProp] = customFn;
    const bH = makePaintHarness(base.exports, bStage.level, bStage.grid, bStage.dead);
    const oH = makePaintHarness(opt.exports, oStage.level, oStage.grid, oStage.dead);
    assert.equal(regionStatsFast(oH.paint, 3, 0, 3, 12, 0, { own: 0, enemy: 0, empty: 0, n: 0 }), null);
    const bOut = base.exports.PaintSystem.prototype.regionStats.call(bH.paint, 3, 0, 3, 12, 0);
    const oOut = opt.exports.PaintSystem.prototype.regionStats.call(oH.paint, 3, 0, 3, 12, 0);
    assert.deepEqual({ ...oOut }, { ...bOut }, `fallback mismatch for ${overrideProp}`);
    if (overrideProp === 'queryBlocks') assert.ok(customCalls >= 2);
  }
});

test('CPU #7: paint.sample() early-zero guard skips containsFaceUV when grid[k] === 0 and preserves native checks when non-zero', async () => {
  const opt = await loadComposedPaint({ inkCorePerf: true });
  let containsCalls = 0;
  let containsResult = true;
  const f = { atlas: { id: 0 }, grid: 0, nu: 4, nv: 4, cu: 1, cv: 1 };
  const grid = new Uint8Array(16);
  const dead = new Uint8Array(16);
  grid[0] = 0; // empty cell
  grid[1] = 2; // painted live cell
  grid[2] = 1; // painted dead cell
  dead[2] = 1;

  const paint = {
    level: {
      native: true,
      faces: [f],
      containsFaceUV() {
        containsCalls++;
        return containsResult;
      },
    },
    grid,
    dead,
  };

  // grid[k] === 0 -> returns 0 immediately without calling containsFaceUV
  containsCalls = 0;
  assert.equal(opt.exports.PaintSystem.prototype.sample.call(paint, 0, 0.5, 0.5), 0);
  assert.equal(containsCalls, 0, 'grid[k] === 0 must skip level.containsFaceUV');

  // grid[k] === 2, live, containsFaceUV === true -> returns 2 and calls containsFaceUV once
  containsCalls = 0;
  containsResult = true;
  assert.equal(opt.exports.PaintSystem.prototype.sample.call(paint, 0, 1.5, 0.5), 2);
  assert.equal(containsCalls, 1, 'non-zero native cell must call level.containsFaceUV');

  // grid[k] === 2, live, containsFaceUV === false -> returns 0
  containsCalls = 0;
  containsResult = false;
  assert.equal(opt.exports.PaintSystem.prototype.sample.call(paint, 0, 1.5, 0.5), 0);
  assert.equal(containsCalls, 1, 'non-zero native cell must reject when containsFaceUV is false');

  // grid[k] === 1, dead[k] === 1 -> returns 0 without calling containsFaceUV
  containsCalls = 0;
  containsResult = true;
  assert.equal(opt.exports.PaintSystem.prototype.sample.call(paint, 0, 2.5, 0.5), 0);
  assert.equal(containsCalls, 0, 'dead cell short-circuits before containsFaceUV');

  // Non-native stage -> returns grid[k] directly without calling containsFaceUV
  paint.level.native = false;
  containsCalls = 0;
  assert.equal(opt.exports.PaintSystem.prototype.sample.call(paint, 0, 1.5, 0.5), 2);
  assert.equal(containsCalls, 0);
});

test('CPU #5 regionStatsFast enforces hash-cell membership for dynamic blocks and prototype override fallback', async () => {
  const { ensureTurfIndex, regionStatsFast } = await import('../ink-core-perf-runtime.mjs');
  class BaseLevel {
    _hxi(x) { return Math.max(0, Math.min(this.hw - 1, Math.floor((x + 10) / 5))); }
    _hzi(z) { return Math.max(0, Math.min(this.hd - 1, Math.floor((z + 10) / 5))); }
    queryBlocks() { return []; }
    queryBlocksBand() { return []; }
  }
  class SubBand extends BaseLevel { queryBlocksBand() { return []; } }
  class SubHxi extends BaseLevel { _hxi() { return 0; } }
  class SubHzi extends BaseLevel { _hzi() { return 0; } }
  for (const Cls of [SubBand, SubHxi, SubHzi]) {
    const lv = new Cls();
    lv.hw = 4; lv.hd = 4; lv.hash = Array.from({ length: 16 }, () => []);
    lv.blocks = []; lv.faces = []; lv.staticBlockCount = 0;
    assert.equal(ensureTurfIndex({ level: lv }), null, `${Cls.name} prototype override must fall back`);
  }

  // Unregistered dynamic block (not in queried level.hash cells) must NOT be counted
  const lv = new BaseLevel();
  lv.hw = 4; lv.hd = 4; lv.native = false;
  lv.hash = Array.from({ length: 16 }, () => []);
  const f = {
    id: 0, origin: { x: 0, y: 0, z: 0 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 0, z: 1 },
    cu: 0.5, cv: 0.5, nu: 4, nv: 4, grid: 0, turf: true, atlas: { x: 0, y: 0, pad: 1, ppm: 2 },
  };
  lv.faces = [f];
  lv.blocks = [{ dynamic: true, aabbMin: { x: 0, y: 0, z: 0 }, aabbMax: { x: 2, y: 1, z: 2 }, faces: [0, -1, -1, -1, -1, -1] }];
  lv.staticBlockCount = 0;
  const paint = { level: lv, grid: new Uint8Array(16).fill(1), dead: new Uint8Array(16) };
  const outUnreg = { own: 0, enemy: 0, empty: 0, n: 0 };
  regionStatsFast(paint, 1, 0, 1, 2, 0, outUnreg);
  assert.equal(outUnreg.n, 0, 'unregistered dynamic block must not be counted');

  // Register block 0 in the queried cell -> must now be counted exactly once (even if duplicated in cell)
  const cx = lv._hxi(1), cz = lv._hzi(1);
  lv.hash[cz * lv.hw + cx].push(0, 0);
  const outReg = { own: 0, enemy: 0, empty: 0, n: 0 };
  regionStatsFast(paint, 1, 0, 1, 2, 0, outReg);
  assert.ok(outReg.n > 0 && outReg.own === 1, 'registered dynamic block is counted and deduplicated');
});

test('CPU #2: paint.splat() reads face.nativeEmpty live when mutated without _layout/_initGrid', async () => {
  const [base, opt] = await Promise.all([
    loadComposedPaint({ inkCorePerf: false }),
    loadComposedPaint({ inkCorePerf: true }),
  ]);
  const baseStage = buildMixedStage(base.exports.THREE.Vector3, { native: true });
  const optStage = buildMixedStage(opt.exports.THREE.Vector3, { native: true });
  const baseH = makePaintHarness(base.exports, baseStage.level, baseStage.grid, baseStage.dead);
  const optH = makePaintHarness(opt.exports, optStage.level, optStage.grid, optStage.dead);

  const floorId = 0;
  const runToggle = (emptyVal) => {
    baseStage.level.faces[floorId].nativeEmpty = emptyVal;
    optStage.level.faces[floorId].nativeEmpty = emptyVal;
    baseH.cpuSplatCalls.length = 0;
    optH.cpuSplatCalls.length = 0;
    const bc = base.exports.PaintSystem.prototype.splat.call(
      baseH.paint,
      new base.exports.THREE.Vector3(3, 0.2, 3),
      1.5,
      0,
      { face: floorId, seed: 0.5 },
    );
    const oc = opt.exports.PaintSystem.prototype.splat.call(
      optH.paint,
      new opt.exports.THREE.Vector3(3, 0.2, 3),
      1.5,
      0,
      { face: floorId, seed: 0.5 },
    );
    assert.equal(oc, bc, `claimed mismatch for nativeEmpty=${emptyVal}`);
    assert.deepEqual(optH.cpuSplatCalls, baseH.cpuSplatCalls, `_cpuSplat calls mismatch for nativeEmpty=${emptyVal}`);
  };

  const floorCalls = () => optH.cpuSplatCalls.filter((c) => c[0] === floorId).length;
  runToggle(true);
  assert.equal(floorCalls(), 0, 'nativeEmpty=true must skip _cpuSplat on that face');
  runToggle(false);
  assert.equal(floorCalls(), 1, 'nativeEmpty toggled true->false must resume _cpuSplat immediately');
  runToggle(true);
  assert.equal(floorCalls(), 0, 'nativeEmpty toggled false->true must skip _cpuSplat immediately');
});

test('CPU #2/#5: ranked-tower-grate is treated as dynamic and Float32Array blockAabb uses conservative outward padding with zero false negatives', async () => {
  const [base, opt] = await Promise.all([
    loadComposedPaint({ inkCorePerf: false }),
    loadComposedPaint({ inkCorePerf: true }),
  ]);

  const makeStageWithGrateAndFractionalAabb = (V3) => {
    const st = buildMixedStage(V3);
    // Add a ranked-tower-grate block inside staticBlockCount
    const grateBlock = st.level.addBlock({
      aabbMin: [1, -0.5, 1],
      aabbMax: [5, 1.0, 5],
      tag: 'ranked-tower-grate',
      faceSpecs: [
        { origin: [1.5, 0.2, 1.5], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 3, sv: 3, nu: 3, nv: 3, cu: 1, cv: 1, turf: true, wall: false, grid: 0 },
      ],
    });
    // Add a static block with non-exact Float32 coordinates (including large-magnitude coordinate)
    const fracBlock = st.level.addBlock({
      aabbMin: [0.10000000149011612 + 1e-7, -3.141592653589793, 12.345678901234567],
      aabbMax: [4.299999998509884 - 1e-7, 2.718281828459045, 16.987654321098765],
      faceSpecs: [
        { origin: [0.10000000149011612 + 1e-7, 0.0, 12.345678901234567], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 4, sv: 4, nu: 4, nv: 4, cu: 1, cv: 1, turf: true, wall: false, grid: 0 },
      ],
    });
    const hugeBlock = st.level.addBlock({
      aabbMin: [100000.01, -100000.01, 50000.03],
      aabbMax: [100004.09, -99995.99, 50004.07],
      faceSpecs: [
        { origin: [100000.01, -100000.01, 50000.03], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 4, sv: 4, nu: 4, nv: 4, cu: 1, cv: 1, turf: true, wall: false, grid: 0 },
      ],
    });
    return { ...st, grateBlock, fracBlock, hugeBlock };
  };

  const baseStage = makeStageWithGrateAndFractionalAabb(base.exports.THREE.Vector3);
  const optStage = makeStageWithGrateAndFractionalAabb(opt.exports.THREE.Vector3);
  const baseH = makePaintHarness(base.exports, baseStage.level, baseStage.grid, baseStage.dead);
  const optH = makePaintHarness(opt.exports, optStage.level, optStage.grid, optStage.dead);

  const sIdx = ensureSplatIndex(optH.paint);
  const tIdx = ensureTurfIndex(optH.paint);
  assert.ok(sIdx.blockAabb instanceof Float32Array, 'blockAabb must be Float32Array');
  assert.ok(sIdx.faceGeom instanceof Float64Array, 'faceGeom must remain Float64Array for exact geometry math');
  assert.equal(sIdx.blockFaceCnt[optStage.grateBlock.bid], 0xFF, 'ranked-tower-grate must be marked dynamic in splat index');
  assert.equal(tIdx.dynamicMask[optStage.grateBlock.bid], 1, 'ranked-tower-grate must be marked dynamic in turf index');

  // Verify strict outward conservative padding for both normal and huge coordinates
  for (const blk of [optStage.fracBlock, optStage.hugeBlock]) {
    const off = blk.bid * 6;
    assert.ok(sIdx.blockAabb[off] <= blk.block.aabbMin.x, 'padded min.x must be <= exact aabbMin.x');
    assert.ok(sIdx.blockAabb[off + 1] <= blk.block.aabbMin.y, 'padded min.y must be <= exact aabbMin.y');
    assert.ok(sIdx.blockAabb[off + 2] <= blk.block.aabbMin.z, 'padded min.z must be <= exact aabbMin.z');
    assert.ok(sIdx.blockAabb[off + 3] >= blk.block.aabbMax.x, 'padded max.x must be >= exact aabbMax.x');
    assert.ok(sIdx.blockAabb[off + 4] >= blk.block.aabbMax.y, 'padded max.y must be >= exact aabbMax.y');
    assert.ok(sIdx.blockAabb[off + 5] >= blk.block.aabbMax.z, 'padded max.z must be >= exact aabbMax.z');
  }

  // Move ranked-tower-grate block upward and verify splat & regionStats parity
  for (const st of [baseStage, optStage]) {
    st.grateBlock.block.aabbMin.y += 4.0;
    st.grateBlock.block.aabbMax.y += 4.0;
    st.level.faces[st.grateBlock.faceIds[0]].origin.y += 4.0;
  }
  const bc = base.exports.PaintSystem.prototype.splat.call(baseH.paint, new base.exports.THREE.Vector3(2.5, 4.3, 2.5), 1.5, 0, { seed: 0.3 });
  const oc = opt.exports.PaintSystem.prototype.splat.call(optH.paint, new opt.exports.THREE.Vector3(2.5, 4.3, 2.5), 1.5, 0, { seed: 0.3 });
  assert.equal(oc, bc, 'moved ranked-tower-grate splat claimed mismatch');
  assert.ok(oc > 0, 'moved ranked-tower-grate must be hit at new altitude');
  assert.deepEqual(optH.cpuSplatCalls, baseH.cpuSplatCalls, 'moved ranked-tower-grate _cpuSplat parity');

  const bReg = base.exports.PaintSystem.prototype.regionStats.call(baseH.paint, 2.5, 4.2, 2.5, 4.0, 0);
  const oReg = opt.exports.PaintSystem.prototype.regionStats.call(optH.paint, 2.5, 4.2, 2.5, 4.0, 0);
  assert.deepEqual({ ...oReg }, { ...bReg }, 'moved ranked-tower-grate regionStats parity');

  // Boundary splat right at fracBlock edge must have zero false negatives vs baseline
  baseH.cpuSplatCalls.length = 0;
  optH.cpuSplatCalls.length = 0;
  const edgeX = optStage.fracBlock.block.aabbMin.x - 0.5;
  const edgeZ = optStage.fracBlock.block.aabbMin.z + 1.0;
  const bEdge = base.exports.PaintSystem.prototype.splat.call(baseH.paint, new base.exports.THREE.Vector3(edgeX, 0.1, edgeZ), 0.55, 0, { seed: 0.5 });
  const oEdge = opt.exports.PaintSystem.prototype.splat.call(optH.paint, new opt.exports.THREE.Vector3(edgeX, 0.1, edgeZ), 0.55, 0, { seed: 0.5 });
  assert.equal(oEdge, bEdge, 'fractional AABB boundary splat claimed parity');
  assert.deepEqual(optH.cpuSplatCalls, baseH.cpuSplatCalls, 'fractional AABB boundary splat _cpuSplat parity');
});

test('CPU #2: bodyExt pre-filter skips _cpuSplat outside body bounds in packed & fallback paths while preserving grid, claimed, orderState, and entries parity', async () => {
  const [base, opt] = await Promise.all([
    loadComposedPaint({ inkCorePerf: false }),
    loadComposedPaint({ inkCorePerf: true }),
  ]);

  const makeWallAndFloorStage = (V3, { dynamic = false } = {}) => {
    const level = new MockSpatialLevel(V3, { native: false });
    let off = 0;
    const alloc = (nu, nv) => { const g = off; off += nu * nv; return g; };
    // Face 0: wall at z=0 facing +z, spanning u in [0,6], v (y) in [0,4]
    level.addBlock({
      aabbMin: [-2, -2, -2],
      aabbMax: [8, 6, 2],
      dynamic,
      faceSpecs: [
        { origin: [0, 0, 0], n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], su: 6, sv: 4, nu: 12, nv: 8, cu: 0.5, cv: 0.5, turf: false, wall: true, grid: alloc(12, 8) },
      ],
    });
    // Face 1: horizontal floor at y=0, spanning u (x) in [0,6], v (z) in [0,6]
    level.addBlock({
      aabbMin: [-2, -1, -2],
      aabbMax: [8, 1, 8],
      dynamic,
      faceSpecs: [
        { origin: [0, 0, 0], n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], su: 6, sv: 6, nu: 12, nv: 12, cu: 0.5, cv: 0.5, turf: true, wall: false, grid: alloc(12, 12) },
      ],
    });
    const grid = new Uint8Array(off);
    const dead = new Uint8Array(off);
    return { level, grid, dead };
  };

  const makeRealCpuPaint = (ns, level, grid, dead) => {
    const noopDispose = { dispose() {} };
    const cpuSplatCalls = [];
    const origCpuSplat = ns.PaintSystem.prototype._cpuSplat;
    const paint = Object.assign(Object.create(ns.PaintSystem.prototype), {
      level,
      grid,
      dead,
      counts: [0, 0],
      version: 0,
      growing: [],
      _splatEntryPool: [],
      _growthTeams: [0, 0],
      _growthTrackedCount: 0,
      _growthUnknownCount: 0,
      _splatGrowthPool: [],
      _splatPoolsDisposed: false,
      _splatPoolStats: { entryArraysCreated: 0, entryArraysReused: 0, growthRecordsCreated: 0, growthRecordsReused: 0 },
      _wetUntil: 0,
      clock: 0,
      _layoutVersion: 1,
      rt: noopDispose,
      geo: noopDispose,
      mat: noopDispose,
      dryMesh: { geometry: noopDispose, material: noopDispose },
      _paintCurrentOrder: 0,
      _preparePaintOwnership() {},
      _paintClaimPreparedCell() { return true; },
      _markDryDirty() {},
      _rippledNear: () => true,
      _emitGrowth: () => {},
      _kind(opts, r, st, sAmt) {
        if (typeof opts.kind === 'number') return opts.kind;
        return ns.PaintSystem.prototype._kind.call(this, opts, r, st, sAmt);
      },
      ripple() { throw new Error('unexpected ripple'); },
      _cpuSplat(...args) {
        cpuSplatCalls.push([args[0].id, args[1], args[2], args[3], args[9]]);
        return origCpuSplat.apply(this, args);
      },
    });
    return { paint, cpuSplatCalls };
  };

  // Both packed (dynamic=false) and fallback (dynamic=true) paths
  for (const dynamic of [false, true]) {
    const mode = dynamic ? 'fallback' : 'packed';
    const cases = [
      // 1. Wall DRIP_REACH zone: center at y = -2.2, radius = 1.0, dn = 0.0 -> rr = 1.0
      //    bodyExt = 1.0 * 1.5 = 1.5 -> lv = -2.2 < -1.5 (skip _cpuSplat)
      //    broad ext + DRIP_REACH = 1.0 * (REACH + 3.9) -> inside entries!
      { name: 'wall drip-only skip', center: [3, -2.2, 0.0], radius: 1.0, team: 0, opts: { seed: 0.25 }, expectSkipFace: 0 },
      // 2. Floor outer-ancillary zone: center at x = -1.7, radius = 1.0, dn = 0.1 -> rr = sqrt(0.99) ≈ 0.995
      //    bodyExt ≈ 1.492 -> lu = -1.7 < -1.492 (skip _cpuSplat on floor face 1), while inside broad ext
      { name: 'floor ancillary-only skip', center: [-1.7, 0.1, 3.0], radius: 1.0, team: 1, opts: { seed: 0.42 }, expectSkipFace: 1 },
      // 3. K_ROLL just inside composed bodyExt (Math.hypot(0.65, 0.84) ≈ 1.0621) but outside upstream (0.9788)
      { name: 'roll composed bodyExt boundary include', center: [-1.02, 0.0, 3.0], radius: 1.0, team: 0, opts: { seed: 0.3, kind: 'roll', stretch: [0, 0, 1] }, expectHitFace: 1 },
      // 4. Stencil kind 14 with negative stretchAmt: center inside Math.max(1,1+sa)*1.42*rr
      { name: 'stencil kind 14 negative stretch', center: [-1.3, 0.0, 3.0], radius: 1.0, team: 0, opts: { seed: 0.5, kind: 14, stretch: [1, 0, 0], stretchAmt: -0.5 }, expectHitFace: 1 },
    ];

    for (const tc of cases) {
      const bSt = makeWallAndFloorStage(base.exports.THREE.Vector3, { dynamic });
      const oSt = makeWallAndFloorStage(opt.exports.THREE.Vector3, { dynamic });
      const bH = makeRealCpuPaint(base.exports, bSt.level, bSt.grid, bSt.dead);
      const oH = makeRealCpuPaint(opt.exports, oSt.level, oSt.grid, oSt.dead);
      const mkOpts = (V3) => {
        const o = { ...tc.opts };
        if (o.stretch) o.stretch = new V3(...o.stretch);
        return o;
      };
      const bc = base.exports.PaintSystem.prototype.splat.call(bH.paint, new base.exports.THREE.Vector3(...tc.center), tc.radius, tc.team, mkOpts(base.exports.THREE.Vector3));
      const oc = opt.exports.PaintSystem.prototype.splat.call(oH.paint, new opt.exports.THREE.Vector3(...tc.center), tc.radius, tc.team, mkOpts(opt.exports.THREE.Vector3));

      assert.equal(oc, bc, `${mode} ${tc.name}: claimed mismatch`);
      assert.deepEqual(oSt.grid, bSt.grid, `${mode} ${tc.name}: grid mismatch`);
      assert.deepEqual(oH.paint.counts, bH.paint.counts, `${mode} ${tc.name}: counts mismatch`);
      assert.equal(oH.paint.version, bH.paint.version, `${mode} ${tc.name}: version mismatch`);
      assert.deepEqual(normalizeEntries(oH.paint.growing), normalizeEntries(bH.paint.growing), `${mode} ${tc.name}: entries mismatch`);

      if (tc.expectSkipFace !== undefined) {
        assert.ok(bH.cpuSplatCalls.some((c) => c[0] === tc.expectSkipFace), `${mode} ${tc.name}: baseline should have called _cpuSplat on face ${tc.expectSkipFace}`);
        assert.ok(!oH.cpuSplatCalls.some((c) => c[0] === tc.expectSkipFace), `${mode} ${tc.name}: optimized must skip _cpuSplat on face ${tc.expectSkipFace}`);
        assert.ok(normalizeEntries(oH.paint.growing).some((arr) => arr.some((e) => e[0] === tc.expectSkipFace)), `${mode} ${tc.name}: entries must still include face ${tc.expectSkipFace}`);
      }
      if (tc.expectHitFace !== undefined) {
        assert.ok(oH.cpuSplatCalls.some((c) => c[0] === tc.expectHitFace), `${mode} ${tc.name}: optimized must still call _cpuSplat on face ${tc.expectHitFace}`);
      }
    }
  }

  // Verify rr <= 0.02 WITH active orderState still marks orderState.accepted = true
  const oStOrder = makeWallAndFloorStage(opt.exports.THREE.Vector3, { dynamic: false });
  const oHOrder = makeRealCpuPaint(opt.exports, oStOrder.level, oStOrder.grid, oStOrder.dead);
  oHOrder.paint._paintCurrentOrder = 42;
  let capturedAccepted = null;
  const origFn = oHOrder.paint._cpuSplat;
  oHOrder.paint._cpuSplat = function (...args) {
    const r = origFn.apply(this, args);
    if (args[11]) capturedAccepted = args[11].accepted;
    return r;
  };
  const cOrder = opt.exports.PaintSystem.prototype.splat.call(oHOrder.paint, new opt.exports.THREE.Vector3(3.0, 0.9999, 3.0), 1.0, 0, { seed: 0.1 });
  assert.equal(cOrder, 0);
  assert.equal(capturedAccepted, true, 'rr <= 0.02 with active orderState must still call _cpuSplat and set orderState.accepted = true');
});

