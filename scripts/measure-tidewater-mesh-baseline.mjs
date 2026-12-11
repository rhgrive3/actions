#!/usr/bin/env node
// Reusable baseline & candidate mesh measurement script for INKWAVE Tidewater Plaza (MAP3).
// Runs:
//   1. Uninstrumented Node vm.SourceTextModule measurement of Level + createMap3Art (high & low quality),
//      exact GPU buffer bytes, duplicate vertex rates, degenerate triangles, indexed vs non-indexed savings,
//      deterministic gameplay/collider/layout parity hashes, and CPU build timing (p50/p95).
//   2. In-memory instrumented ArtBuilder measurement (no source files modified on disk) for exact
//      owner / constraint / helper-function / primitive triangle & vertex attribution.
//   3. Real Chromium (Playwright) browser render load & lossless PNG capture on the built site.
//
// Usage:
//   export PATH="/home/spark/node22/bin:$PATH"
//   node --experimental-vm-modules scripts/measure-tidewater-mesh-baseline.mjs \
//     --label baseline \
//     --out /dev/shm/tidewater-pr2101/reports/tidewater-mesh-opt/baseline-metrics.json \
//     --png-dir /tmp/tidewater-bench/baseline \
//     --site /tmp/tidewater-bench/site

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sourceDir = path.join(root, 'inkwave-public');

function argVal(flag, fallback) {
  const i = process.argv.indexOf(flag);
  if (i < 0) return fallback;
  const v = process.argv[i + 1];
  if (!v || v.startsWith('--')) throw new Error(`Missing value for ${flag}`);
  return v;
}
const hasFlag = flag => process.argv.includes(flag);

const LABEL = argVal('--label', 'baseline');
const OUT_PATH = path.resolve(argVal('--out', path.join(root, 'reports/tidewater-mesh-opt/baseline-metrics.json')));
const PNG_DIR = path.resolve(argVal('--png-dir', '/tmp/tidewater-bench/baseline'));
const SITE_DIR = path.resolve(argVal('--site', '/tmp/tidewater-bench/site'));
const TIMING_RUNS = Number(argVal('--runs', '25'));
const SKIP_BROWSER = hasFlag('--skip-browser');
const STAGE_ID = 'tidewater';

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const round = (n, d = 4) => (Number.isFinite(n) ? Number(n.toFixed(d)) : null);

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function summarizeTimings(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
  return {
    runs: sorted.length,
    minMs: round(sorted[0], 3),
    p50Ms: round(percentile(sorted, 0.5), 3),
    p95Ms: round(percentile(sorted, 0.95), 3),
    maxMs: round(sorted[sorted.length - 1], 3),
    meanMs: round(mean, 3),
  };
}

function getGitInfo() {
  const safe = cmd => {
    try { return execSync(cmd, { cwd: root, encoding: 'utf8' }).trim(); } catch { return null; }
  };
  return {
    headSha: safe('git rev-parse HEAD'),
    branch: safe('git rev-parse --abbrev-ref HEAD'),
    dirtyTracked: safe('git diff --stat') || '',
  };
}

// ---------------------------------------------------------------------------
// Geometry Analyzer (exact GPU bytes, exact-bit vertex dedup, degenerates)
// ---------------------------------------------------------------------------
function analyzeGeometry(geometry, meta = {}) {
  const posAttr = geometry.attributes.position;
  const vertexCount = posAttr ? posAttr.count : 0;
  const indexAttr = geometry.index;
  const indexCount = indexAttr ? indexAttr.count : vertexCount;
  const triangles = Math.floor(indexCount / 3);
  const indexBytes = indexAttr ? indexAttr.array.byteLength : 0;
  const indexType = indexAttr ? indexAttr.array.constructor.name : 'none';

  const attrNames = Object.keys(geometry.attributes).sort();
  const attributes = {};
  let attributeBytes = 0;
  let vertexStrideBytes = 0;
  const attrReaders = [];

  for (const name of attrNames) {
    const attr = geometry.attributes[name];
    const arr = attr.array;
    const bpe = arr.BYTES_PER_ELEMENT;
    attributes[name] = {
      itemSize: attr.itemSize,
      arrayType: arr.constructor.name,
      count: attr.count,
      bytes: arr.byteLength,
    };
    attributeBytes += arr.byteLength;
    vertexStrideBytes += attr.itemSize * bpe;

    if (arr instanceof Float32Array) {
      const u32 = new Uint32Array(arr.buffer, arr.byteOffset, arr.length);
      attrReaders.push({ itemSize: attr.itemSize, isFloat32: true, u32 });
    } else {
      attrReaders.push({ itemSize: attr.itemSize, isFloat32: false, arr });
    }
  }

  // Exact-bit duplicate vertex check across all attributes (normalizing -0.0 to +0.0)
  const uniqueSet = new Set();
  for (let v = 0; v < vertexCount; v++) {
    let key = '';
    for (let a = 0; a < attrReaders.length; a++) {
      const r = attrReaders[a];
      const base = v * r.itemSize;
      if (r.isFloat32) {
        for (let k = 0; k < r.itemSize; k++) {
          let bits = r.u32[base + k];
          if (bits === 0x80000000) bits = 0;
          key += (a || k ? ',' : '') + bits;
        }
      } else {
        for (let k = 0; k < r.itemSize; k++) {
          key += (a || k ? ',' : '') + r.arr[base + k];
        }
      }
    }
    uniqueSet.add(key);
  }
  const uniqueVertices = uniqueSet.size;
  const duplicateVertices = vertexCount - uniqueVertices;
  const duplicateRate = vertexCount > 0 ? duplicateVertices / vertexCount : 0;

  // Referenced vertices & degenerate triangles
  const referenced = new Uint8Array(vertexCount);
  const idxArr = indexAttr ? indexAttr.array : null;
  const posArr = posAttr ? posAttr.array : null;
  let duplicateIndexTriangles = 0;
  let zeroAreaTriangles = 0;
  let tinyAreaTrianglesLt1e8 = 0;

  for (let t = 0; t < triangles; t++) {
    const i0 = idxArr ? idxArr[t * 3] : t * 3;
    const i1 = idxArr ? idxArr[t * 3 + 1] : t * 3 + 1;
    const i2 = idxArr ? idxArr[t * 3 + 2] : t * 3 + 2;
    if (i0 < vertexCount) referenced[i0] = 1;
    if (i1 < vertexCount) referenced[i1] = 1;
    if (i2 < vertexCount) referenced[i2] = 1;

    if (i0 === i1 || i1 === i2 || i2 === i0) {
      duplicateIndexTriangles++;
      zeroAreaTriangles++;
      tinyAreaTrianglesLt1e8++;
      continue;
    }
    const ax = posArr[i0 * 3], ay = posArr[i0 * 3 + 1], az = posArr[i0 * 3 + 2];
    const bx = posArr[i1 * 3] - ax, by = posArr[i1 * 3 + 1] - ay, bz = posArr[i1 * 3 + 2] - az;
    const cx = posArr[i2 * 3] - ax, cy = posArr[i2 * 3 + 1] - ay, cz = posArr[i2 * 3 + 2] - az;
    const nx = by * cz - bz * cy;
    const ny = bz * cx - bx * cz;
    const nz = bx * cy - by * cx;
    const area = 0.5 * Math.hypot(nx, ny, nz);
    if (area === 0) zeroAreaTriangles++;
    if (area < 1e-8) tinyAreaTrianglesLt1e8++;
  }
  let referencedVertices = 0;
  for (let v = 0; v < vertexCount; v++) if (referenced[v]) referencedVertices++;
  const unreferencedVertices = vertexCount - referencedVertices;

  const totalGpuBufferBytes = indexBytes + attributeBytes;
  const nonIndexedBytes = triangles * 3 * vertexStrideBytes;
  const dedupIndexBpe = uniqueVertices <= 65535 ? 2 : 4;
  const dedupedIndexedBytes = uniqueVertices * vertexStrideBytes + indexCount * dedupIndexBpe;

  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  if (!geometry.boundingBox) geometry.computeBoundingBox();

  return {
    ...meta,
    triangles,
    vertices: vertexCount,
    indexCount,
    indexType,
    indexBytes,
    attributeBytes,
    vertexStrideBytes,
    totalGpuBufferBytes,
    attributes,
    boundingSphere: geometry.boundingSphere ? {
      center: geometry.boundingSphere.center.toArray().map(v => round(v, 4)),
      radius: round(geometry.boundingSphere.radius, 4),
    } : null,
    boundingBox: geometry.boundingBox ? {
      min: geometry.boundingBox.min.toArray().map(v => round(v, 4)),
      max: geometry.boundingBox.max.toArray().map(v => round(v, 4)),
    } : null,
    vertexDeduplication: {
      totalVertices: vertexCount,
      uniqueVertices,
      duplicateVertices,
      duplicateRate: round(duplicateRate, 6),
      duplicatePct: round(duplicateRate * 100, 3),
      unreferencedVertices,
    },
    degenerateTriangles: {
      duplicateIndexTriangles,
      zeroAreaTriangles,
      tinyAreaTrianglesLt1e8,
    },
    indexingByteAnalysis: {
      actualGpuBytes: totalGpuBufferBytes,
      nonIndexedTheoreticalBytes: nonIndexedBytes,
      dedupedIndexedTheoreticalBytes: dedupedIndexedBytes,
      dedupIndexElementBytes: dedupIndexBpe,
      actualVsNonIndexedSavedBytes: nonIndexedBytes - totalGpuBufferBytes,
      actualVsNonIndexedSavedPct: nonIndexedBytes > 0 ? round(((nonIndexedBytes - totalGpuBufferBytes) / nonIndexedBytes) * 100, 3) : 0,
      dedupVsActualSavedBytes: totalGpuBufferBytes - dedupedIndexedBytes,
      dedupVsActualSavedPct: totalGpuBufferBytes > 0 ? round(((totalGpuBufferBytes - dedupedIndexedBytes) / totalGpuBufferBytes) * 100, 3) : 0,
      dedupVsNonIndexedSavedBytes: nonIndexedBytes - dedupedIndexedBytes,
      dedupVsNonIndexedSavedPct: nonIndexedBytes > 0 ? round(((nonIndexedBytes - dedupedIndexedBytes) / nonIndexedBytes) * 100, 3) : 0,
    },
  };
}

// ---------------------------------------------------------------------------
// VM Module Loader (clean or in-memory instrumented)
// ---------------------------------------------------------------------------
async function loadInkwaveModules({ instrumentArt = false } = {}) {
  const traceRecords = [];
  const culledRecords = [];
  const context = vm.createContext({
    console,
    performance,
    __ART_TRACE__: instrumentArt ? {
      reset() { traceRecords.length = 0; culledRecords.length = 0; },
      record(entry) { traceRecords.push(entry); },
      recordCulled(entry) { culledRecords.push(entry); },
    } : null,
  });
  const cache = new Map();
  const artPath = path.join(sourceDir, 'src/world/stages/map3-art.js');

  function loadModule(file) {
    if (cache.has(file)) return cache.get(file);
    let code = fs.readFileSync(file, 'utf8');
    if (instrumentArt && file === artPath) {
      // Instrument ArtBuilder in-memory only; never touches disk.
      const helperAnchor = `  box(mat, col, x, y, z, w, h, d, ry = 0) { this.add(mat, box, col, [x, y, z], [w, h, d], [0, ry, 0]); }`;
      assert.ok(code.includes(helperAnchor), 'ArtBuilder.box anchor not found');

      // Track active helper method around add()
      code = code
        .replace(
          `box(mat, col, x, y, z, w, h, d, ry = 0) { this.add(mat, box, col, [x, y, z], [w, h, d], [0, ry, 0]); }`,
          `box(mat, col, x, y, z, w, h, d, ry = 0) { const _p = this._h; this._h = 'box'; try { this.add(mat, box, col, [x, y, z], [w, h, d], [0, ry, 0]); } finally { this._h = _p; } }`
        )
        .replace(
          `cylinder(mat, col, x, y, z, radius, height, rotation = null) { this.add(mat, cylinder, col, [x, y, z], [radius, height, radius], rotation); }`,
          `cylinder(mat, col, x, y, z, radius, height, rotation = null) { const _p = this._h; this._h = 'cylinder'; try { this.add(mat, cylinder, col, [x, y, z], [radius, height, radius], rotation); } finally { this._h = _p; } }`
        )
        .replace(
          `decal(tile, position, width, height, rotation = [0, 0, 0]) {`,
          `decal(tile, position, width, height, rotation = [0, 0, 0]) { const _p = this._h; this._h = 'decal'; try {`
        )
        .replace(
          `this.add('signage', g, '#ffffff', position, [1, 1, 1], rotation); g.dispose();\n  }`,
          `this.add('signage', g, '#ffffff', position, [1, 1, 1], rotation); g.dispose(); } finally { this._h = _p; }\n  }`
        )
        .replace(
          `beam(mat, col, a, b, width = 0.12, depth = width) {`,
          `beam(mat, col, a, b, width = 0.12, depth = width) { const _p = this._h; this._h = 'beam'; try {`
        )
        .replace(
          `this.add(mat, box, col, a.map((v, i) => (v + b[i]) / 2), [width, length, depth], q);\n  }`,
          `this.add(mat, box, col, a.map((v, i) => (v + b[i]) / 2), [width, length, depth], q); } finally { this._h = _p; }\n  }`
        )
        .replace(
          `tube(mat, col, points, radius = 0.065, sides = 6) {`,
          `tube(mat, col, points, radius = 0.065, sides = 6) { const _p = this._h; this._h = 'tube'; try {`
        )
        .replace(
          `this.add(mat, g, col); g.dispose();\n  }`,
          `this.add(mat, g, col); g.dispose(); } finally { this._h = _p; }\n  }`
        )
        .replace(
          `chamfer(mat, col, x, y, z, w, h, d, radius = 0.16) {`,
          `chamfer(mat, col, x, y, z, w, h, d, radius = 0.16) { const _p = this._h; this._h = 'chamfer'; try {`
        )
        .replace(
          `g.rotateX(-Math.PI / 2); this.add(mat, g, col, [x, y - h / 2, z]); g.dispose();\n  }`,
          `g.rotateX(-Math.PI / 2); this.add(mat, g, col, [x, y - h / 2, z]); g.dispose(); } finally { this._h = _p; }\n  }`
        );

      const cullAnchor = `        g.dispose();\n        return;\n      }`;
      assert.ok(code.includes(cullAnchor), 'low-quality cull anchor not found');
      code = code.replace(
        cullAnchor,
        `        __ART_TRACE__.recordCulled({ ownerId: this.owner?.id || '<none>', constraint: this.owner?.constraint || '<none>', material, helper: this._h || 'direct-add', geometryType: geometry.type, triangles: (g.index ? g.index.count : g.attributes.position.count) / 3, vertices: g.attributes.position.count });\n        g.dispose();\n        return;\n      }`
      );

      const pushAnchor = `this.buckets.get(material).push(g);`;
      assert.ok(code.includes(pushAnchor), 'buckets.push anchor not found');
      code = code.replace(
        pushAnchor,
        `this.buckets.get(material).push(g);\n    __ART_TRACE__.record({ ownerId: this.owner?.id || '<none>', constraint: this.owner?.constraint || '<none>', material, helper: this._h || 'direct-add', geometryType: geometry.type, triangles: g.index.count / 3, vertices: g.attributes.position.count, stack: (new Error()).stack });`
      );
    }
    const mod = new vm.SourceTextModule(code, { context, identifier: file, initializeImportMeta(meta) { meta.url = pathToFileURL(file).href; } });
    cache.set(file, mod);
    return mod;
  }

  const entryCode = `
    export * as THREE from 'three';
    export * from './src/world/stages/map3-art.js';
    export * from './src/world/stages/map3-layout.js';
    export { Level } from './src/world/level.js';
  `;
  const entry = new vm.SourceTextModule(entryCode, {
    context,
    identifier: path.join(sourceDir, '__measure_entry__.js'),
  });
  await entry.link((specifier, referencingModule) => {
    let target;
    if (specifier === 'three') {
      target = path.join(sourceDir, 'vendor/three/build/three.module.js');
    } else if (specifier.startsWith('three/addons/')) {
      target = path.join(sourceDir, 'vendor/three/jsm', specifier.slice('three/addons/'.length));
    } else {
      target = path.resolve(path.dirname(referencingModule.identifier), specifier).replace('/inkwave-public/patches/', '/patches/');
      if (target.startsWith(path.join(root, 'src') + path.sep)) target = path.join(sourceDir, path.relative(root, target));
    }
    return loadModule(target);
  });
  await entry.evaluate();
  return { ns: entry.namespace, traceRecords, culledRecords, resetTrace: () => context.__ART_TRACE__?.reset() };
}

// Parse JS stack frames from stages/ to extract immediateCaller & componentCaller
const LOW_LEVEL_WRAPPERS = new Set([
  'add', 'box', 'cylinder', 'decal', 'beam', 'tube', 'chamfer', 'scope',
  'panel', 'band', 'faceFrame', 'roundBadge', 'sheet', 'quad', 'faceLine', 'faceBand',
  'wallMotif', 'plate', 'indexed', 'stick', 'disc', 'ring', 'tri', 'cut', 'W', 'P',
  'rect', 'layer', 'stock', 'slat', 'strip', 'corners', 'ribbons', 'at', 'point',
  'faceStrip', 'createMap3Art',
]);

function parseStageCallers(stack) {
  const lines = String(stack || '').split('\n').slice(1);
  const stageFrames = [];
  for (const line of lines) {
    if (!line.includes('/world/stages/')) continue;
    const m = line.match(/at\s+(?:Object\.)?([A-Za-z0-9_$.<>]+)\s+\(([^)]+)\)/);
    if (!m) continue;
    const fn = m[1];
    const fileMatch = m[2].match(/stages\/([^:]+)/);
    const file = fileMatch ? fileMatch[1] : '';
    if (fn.startsWith('ArtBuilder.')) continue;
    stageFrames.push({ fn, file });
  }
  const immediate = stageFrames[0] ? `${stageFrames[0].fn} (${stageFrames[0].file})` : '<unknown>';
  const componentFrame = stageFrames.find(f => !LOW_LEVEL_WRAPPERS.has(f.fn)) || stageFrames[0];
  const component = componentFrame ? `${componentFrame.fn} (${componentFrame.file})` : '<unknown>';
  return { immediate, component, chain: stageFrames.map(f => f.fn) };
}

function aggregateBy(records, totalTris, keyFn) {
  const map = new Map();
  for (const r of records) {
    const k = keyFn(r);
    let item = map.get(k);
    if (!item) {
      item = { key: k, calls: 0, triangles: 0, vertices: 0 };
      map.set(k, item);
    }
    item.calls++;
    item.triangles += r.triangles;
    item.vertices += r.vertices;
  }
  return [...map.values()]
    .map(item => ({
      ...item,
      sharePct: totalTris > 0 ? round((item.triangles / totalTris) * 100, 3) : 0,
    }))
    .sort((a, b) => b.triangles - a.triangles);
}

// ---------------------------------------------------------------------------
// Part 1: Static & Structural Geometry + Build Timing
// ---------------------------------------------------------------------------
async function runStaticMeasurement() {
  console.log('[1/3] Running uninstrumented Node static & structural geometry measurement...');
  const clean = await loadInkwaveModules({ instrumentArt: false });
  const { THREE, MAP3_LAYOUTS, map3ArtColliders, createMap3Art, Level } = clean.ns;
  const layout = MAP3_LAYOUTS[STAGE_ID];
  assert.ok(layout, 'tidewater layout missing');

  const artColliders = map3ArtColliders(layout);

  // Measure Level + buildGeometry timing
  const levelTimings = [];
  let level, levelGeo, grateGeo;
  for (let i = 0; i < 12; i++) {
    const t0 = performance.now();
    const lv = new Level(layout, artColliders);
    const lg = lv.buildGeometry(4096);
    const gg = lv.buildGeometry(4096, b => b.grate);
    const dt = performance.now() - t0;
    if (i >= 2) levelTimings.push(dt);
    if (i === 11) {
      level = lv;
      levelGeo = lg;
      grateGeo = gg;
    } else {
      lg.dispose();
      gg.dispose();
    }
  }

  const levelMeshStats = analyzeGeometry(levelGeo, { name: 'level:terrain', materialKey: 'level-solid' });
  const grateMeshStats = analyzeGeometry(grateGeo, { name: 'level:grate', materialKey: 'level-grate' });
  const levelDrawCalls = (levelMeshStats.triangles > 0 ? 1 : 0) + (grateMeshStats.triangles > 0 ? 1 : 0);

  // Deterministic parity hashes for gameplay logic / colliders / layout
  const layoutHash = sha256(JSON.stringify(layout));
  const artCollidersHash = sha256(JSON.stringify(artColliders));
  const blocksCanonical = level.blocks.map(b => ({
    id: b.id,
    center: b.center.toArray().map(v => round(v, 5)),
    half: b.half.toArray().map(v => round(v, 5)),
    axes: b.axes.map(a => a.toArray().map(v => round(v, 5))),
    aabbMin: b.aabbMin.toArray().map(v => round(v, 5)),
    aabbMax: b.aabbMax.toArray().map(v => round(v, 5)),
    paint: b.paint, solid: b.solid, grate: b.grate, roof: b.roof,
    perch: b.perch, noNav: b.noNav, rail: b.rail, hidden: b.hidden,
    bevel: b.bevel ?? null, tag: b.tag,
  }));
  const levelBlocksHash = sha256(JSON.stringify(blocksCanonical));

  const facesCanonical = level.faces.map(f => ({
    blockId: f.blockId,
    n: f.n.toArray().map(v => round(v, 5)),
    u: f.u.toArray().map(v => round(v, 5)),
    v: f.v.toArray().map(v => round(v, 5)),
    origin: f.origin.toArray().map(v => round(v, 5)),
    su: round(f.su, 5), sv: round(f.sv, 5),
    paint: f.paint, wall: f.wall, mural: f.mural,
  }));
  const levelFacesHash = sha256(JSON.stringify(facesCanonical));

  const groundSamples = [];
  for (let x = Math.ceil(level.bounds.minX); x <= Math.floor(level.bounds.maxX); x += 2) {
    for (let z = Math.ceil(level.bounds.minZ); z <= Math.floor(level.bounds.maxZ); z += 2) {
      const y = level.groundHeight(x, z);
      groundSamples.push(Number.isFinite(y) ? round(y, 4) : null);
    }
  }
  const groundHeightGridHash = sha256(JSON.stringify(groundSamples));

  const levelSummary = {
    bevelConfig: { SEG: 2, NC: 3 },
    blockCount: level.blocks.length,
    faceCount: level.faces.length,
    artColliderCount: artColliders.length,
    drawCalls: levelDrawCalls,
    totals: {
      triangles: levelMeshStats.triangles + grateMeshStats.triangles,
      vertices: levelMeshStats.vertices + grateMeshStats.vertices,
      indexBytes: levelMeshStats.indexBytes + grateMeshStats.indexBytes,
      attributeBytes: levelMeshStats.attributeBytes + grateMeshStats.attributeBytes,
      totalGpuBufferBytes: levelMeshStats.totalGpuBufferBytes + grateMeshStats.totalGpuBufferBytes,
    },
    meshes: [levelMeshStats, grateMeshStats],
    buildTiming: summarizeTimings(levelTimings),
    parityHashes: {
      layoutSha256: layoutHash,
      artCollidersSha256: artCollidersHash,
      levelBlocksSha256: levelBlocksHash,
      levelFacesSha256: levelFacesHash,
      groundHeightGridSha256: groundHeightGridHash,
      groundHeightSampleCount: groundSamples.length,
    },
  };

  // Measure createMap3Art (uninstrumented) for both 'high' and 'low' quality
  const artQualities = {};
  for (const quality of ['high', 'low']) {
    const timings = [];
    const warmup = 3;
    let finalArt = null;
    for (let i = 0; i < warmup + TIMING_RUNS; i++) {
      const scene = new THREE.Scene();
      const t0 = performance.now();
      const art = createMap3Art(scene, level, { castShadow: true, quality });
      const dt = performance.now() - t0;
      if (i >= warmup) timings.push(dt);
      if (i === warmup + TIMING_RUNS - 1) {
        finalArt = art;
      } else {
        art.dispose();
      }
    }

    const meshes = finalArt.group.children.map(mesh => {
      const matKey = mesh.name.split(':').at(-1);
      return analyzeGeometry(mesh.geometry, {
        name: mesh.name,
        materialKey: matKey,
        materialType: mesh.material.type,
        side: mesh.material.side === THREE.DoubleSide ? 'DoubleSide' : 'FrontSide',
        transparent: !!mesh.material.transparent,
        depthWrite: mesh.material.depthWrite,
        castShadow: mesh.castShadow,
        receiveShadow: mesh.receiveShadow,
      });
    });

    const totals = meshes.reduce((acc, m) => {
      acc.drawCalls += 1;
      acc.triangles += m.triangles;
      acc.vertices += m.vertices;
      acc.indexCount += m.indexCount;
      acc.indexBytes += m.indexBytes;
      acc.attributeBytes += m.attributeBytes;
      acc.totalGpuBufferBytes += m.totalGpuBufferBytes;
      acc.uniqueVertices += m.vertexDeduplication.uniqueVertices;
      acc.duplicateVertices += m.vertexDeduplication.duplicateVertices;
      acc.unreferencedVertices += m.vertexDeduplication.unreferencedVertices;
      acc.duplicateIndexTriangles += m.degenerateTriangles.duplicateIndexTriangles;
      acc.zeroAreaTriangles += m.degenerateTriangles.zeroAreaTriangles;
      acc.tinyAreaTrianglesLt1e8 += m.degenerateTriangles.tinyAreaTrianglesLt1e8;
      acc.nonIndexedTheoreticalBytes += m.indexingByteAnalysis.nonIndexedTheoreticalBytes;
      acc.dedupedIndexedTheoreticalBytes += m.indexingByteAnalysis.dedupedIndexedTheoreticalBytes;
      return acc;
    }, {
      drawCalls: 0, triangles: 0, vertices: 0, indexCount: 0,
      indexBytes: 0, attributeBytes: 0, totalGpuBufferBytes: 0,
      uniqueVertices: 0, duplicateVertices: 0, unreferencedVertices: 0,
      duplicateIndexTriangles: 0, zeroAreaTriangles: 0, tinyAreaTrianglesLt1e8: 0,
      nonIndexedTheoreticalBytes: 0, dedupedIndexedTheoreticalBytes: 0,
    });
    totals.duplicateRate = totals.vertices > 0 ? round(totals.duplicateVertices / totals.vertices, 6) : 0;
    totals.duplicatePct = totals.vertices > 0 ? round((totals.duplicateVertices / totals.vertices) * 100, 3) : 0;
    totals.actualVsNonIndexedSavedBytes = totals.nonIndexedTheoreticalBytes - totals.totalGpuBufferBytes;
    totals.actualVsNonIndexedSavedPct = totals.nonIndexedTheoreticalBytes > 0
      ? round((totals.actualVsNonIndexedSavedBytes / totals.nonIndexedTheoreticalBytes) * 100, 3) : 0;
    totals.dedupVsActualSavedBytes = totals.totalGpuBufferBytes - totals.dedupedIndexedTheoreticalBytes;
    totals.dedupVsActualSavedPct = totals.totalGpuBufferBytes > 0
      ? round((totals.dedupVsActualSavedBytes / totals.totalGpuBufferBytes) * 100, 3) : 0;
    totals.dedupVsNonIndexedSavedBytes = totals.nonIndexedTheoreticalBytes - totals.dedupedIndexedTheoreticalBytes;
    totals.dedupVsNonIndexedSavedPct = totals.nonIndexedTheoreticalBytes > 0
      ? round((totals.dedupVsNonIndexedSavedBytes / totals.nonIndexedTheoreticalBytes) * 100, 3) : 0;

    artQualities[quality] = {
      quality,
      reportedStats: finalArt.stats,
      buildTiming: summarizeTimings(timings),
      totals,
      meshes,
    };
    finalArt.dispose();
  }

  levelGeo.dispose();
  grateGeo.dispose();

  // Pass B: Instrumented ArtBuilder for exact per-owner / per-helper / per-primitive attribution
  console.log('[2/3] Running in-memory instrumented ArtBuilder attribution (high & low)...');
  const inst = await loadInkwaveModules({ instrumentArt: true });
  const iLayout = inst.ns.MAP3_LAYOUTS[STAGE_ID];
  const iLevel = new inst.ns.Level(iLayout, inst.ns.map3ArtColliders(iLayout));

  for (const quality of ['high', 'low']) {
    inst.resetTrace();
    const scene = new inst.ns.THREE.Scene();
    const art = inst.ns.createMap3Art(scene, iLevel, { castShadow: true, quality });
    const enriched = inst.traceRecords.map(r => {
      const callers = parseStageCallers(r.stack);
      return {
        ownerId: r.ownerId,
        constraint: r.constraint,
        material: r.material,
        helper: r.helper,
        geometryType: r.geometryType,
        triangles: r.triangles,
        vertices: r.vertices,
        immediateCaller: callers.immediate,
        componentCaller: callers.component,
        callChain: callers.chain,
      };
    });

    const sumTris = enriched.reduce((s, r) => s + r.triangles, 0);
    const sumVerts = enriched.reduce((s, r) => s + r.vertices, 0);
    assert.ok(sumTris >= artQualities[quality].totals.triangles, `Instrumented triangles (${sumTris}) < final (${artQualities[quality].totals.triangles}) (${quality})`);
    assert.ok(sumVerts >= artQualities[quality].totals.vertices, `Instrumented vertices (${sumVerts}) < final (${artQualities[quality].totals.vertices}) (${quality})`);

    const byPrimitive = aggregateBy(enriched, sumTris, r => r.helper);
    const byGeometryType = aggregateBy(enriched, sumTris, r => r.geometryType);
    const byConstraint = aggregateBy(enriched, sumTris, r => r.constraint);
    const byComponentCaller = aggregateBy(enriched, sumTris, r => r.componentCaller);
    const byImmediateCaller = aggregateBy(enriched, sumTris, r => r.immediateCaller);
    const byOwner = aggregateBy(enriched, sumTris, r => r.ownerId);

    // Hotspot verification: canopy, tidal-arch, sag, drapedNet, etc.
    const canopyAll = enriched.filter(r => r.callChain.includes('canopy'));
    const canopyTubes = canopyAll.filter(r => r.helper === 'tube');
    const canopyCloth = canopyAll.filter(r => r.helper === 'direct-add');
    const canopyPosts = canopyAll.filter(r => r.helper === 'cylinder');
    const canopyBeams = canopyAll.filter(r => r.helper === 'beam');

    const tidalArchAll = enriched.filter(r => r.ownerId.startsWith('tidal-arch-'));
    const tidalArchTubes = tidalArchAll.filter(r => r.helper === 'tube');
    const tidalArchBeams = tidalArchAll.filter(r => r.helper === 'beam');
    const tidalArchChamfers = tidalArchAll.filter(r => r.helper === 'chamfer');

    const sagAll = enriched.filter(r => r.callChain.includes('sag'));
    const sagMarketString = sagAll.filter(r => r.callChain.includes('marketString'));
    const sagGalleryCables = sagAll.filter(r => r.callChain.includes('galleryCables'));

    const drapedNetAll = enriched.filter(r => r.callChain.includes('drapedNet'));
    const handholdAll = enriched.filter(r => r.callChain.includes('handhold'));
    const bridgeTransferAll = enriched.filter(r => r.callChain.includes('bridgeTransferFrame'));
    const marketCofferAll = enriched.filter(r => r.callChain.includes('marketCofferFrame'));
    const exteriorPlanterAll = enriched.filter(r => r.callChain.includes('exteriorPlanter'));
    const lampAll = enriched.filter(r => r.callChain.includes('lamp'));

    const sum = arr => ({
      calls: arr.length,
      triangles: arr.reduce((s, r) => s + r.triangles, 0),
      vertices: arr.reduce((s, r) => s + r.vertices, 0),
      sharePct: sumTris > 0 ? round((arr.reduce((s, r) => s + r.triangles, 0) / sumTris) * 100, 3) : 0,
    });

    artQualities[quality].attribution = {
      verifiedExactMatch: sumTris === artQualities[quality].totals.triangles && sumVerts === artQualities[quality].totals.vertices,
      postMergeDedupRemovedTriangles: sumTris - artQualities[quality].totals.triangles,
      postMergeDedupRemovedVertices: sumVerts - artQualities[quality].totals.vertices,
      totalCalls: enriched.length,
      culledLowQualityCalls: inst.culledRecords.length,
      culledLowQualityTriangles: inst.culledRecords.reduce((s, r) => s + r.triangles, 0),
      byPrimitive,
      byGeometryType,
      byConstraint,
      byComponentCaller,
      byImmediateCaller,
      topOwners: byOwner.slice(0, 35),
      totalOwnerCount: byOwner.length,
      hotspotVerification: {
        canopy: {
          total: sum(canopyAll),
          tubes: {
            ...sum(canopyTubes),
            theoreticalTriangles: 12960,
            formula: '9 pts * 3 = 27 tubularSegs * 6 radialSegs * 2 tris/quad * 5 tubes/canopy * 8 canopies = 12,960',
            matchesTheory: sum(canopyTubes).triangles === 12960,
          },
          cloth: sum(canopyCloth),
          posts: sum(canopyPosts),
          beams: sum(canopyBeams),
        },
        tidalArch: {
          total: sum(tidalArchAll),
          tubes: {
            ...sum(tidalArchTubes),
            theoreticalTriangles: 3264,
            formula: '17 pts * 3 = 51 tubularSegs * 8 radialSegs * 2 tris/quad * 2 arches/side * 2 sides = 3,264',
            matchesTheory: sum(tidalArchTubes).triangles === 3264,
          },
          beams: sum(tidalArchBeams),
          chamfers: sum(tidalArchChamfers),
        },
        sag: {
          total: sum(sagAll),
          marketString: sum(sagMarketString),
          galleryCables: sum(sagGalleryCables),
        },
        drapedNet: sum(drapedNetAll),
        handhold: sum(handholdAll),
        bridgeTransferFrame: sum(bridgeTransferAll),
        marketCofferFrame: sum(marketCofferAll),
        exteriorPlanter: sum(exteriorPlanterAll),
        lamp: sum(lampAll),
      },
    };
    art.dispose();
  }

  return { level: levelSummary, map3Art: artQualities };
}

// ---------------------------------------------------------------------------
// Part 2: Real Browser Render Load & Lossless PNG Baseline Capture
// ---------------------------------------------------------------------------
const BROWSER_CAMERAS = [
  { id: 'close-canopy-market', title: 'Close-up: waterfront market pavilion & canopy', position: [-39, 7.5, -1], look: [-49, 4.3, -11], time: 'day', paint: false, shadows: true, benchFrames: 8 },
  { id: 'close-tidal-arch', title: 'Close-up: exterior tidal-arch bridge', position: [-44, 10.5, -16], look: [-58, 4.5, 5], time: 'day', paint: false, shadows: true, benchFrames: 8 },
  { id: 'close-market-stall', title: 'Close-up: upper market stall & props', position: [-25, 7.6, -8], look: [-33, 6.4, -14.5], time: 'day', paint: false, shadows: true, benchFrames: 0 },
  { id: 'far-overview', title: 'Far overview: full Tidewater Plaza', position: [83, 85, -103], look: [0, 1, 0], time: 'day', paint: false, shadows: true, benchFrames: 8 },
  { id: 'teamA-view', title: 'Team A side looking toward mid', position: [0, 8.5, -52], look: [0, 2.0, -5], time: 'day', paint: false, shadows: true, benchFrames: 8 },
  { id: 'teamB-view', title: 'Team B side looking toward mid', position: [0, 8.5, 52], look: [0, 2.0, 5], time: 'day', paint: false, shadows: true, benchFrames: 0 },
  { id: 'bridge-context-unpainted', title: 'Bridge & market context (day, shadows ON, no paint)', position: [-47, 19, -30], look: [-18, 3, -6], time: 'day', paint: false, shadows: true, benchFrames: 0 },
  { id: 'bridge-context-shadows-off', title: 'Bridge & market context (day, shadows OFF, no paint)', position: [-47, 19, -30], look: [-18, 3, -6], time: 'day', paint: false, shadows: false, benchFrames: 0 },
  { id: 'bridge-context-painted', title: 'Bridge & market context (day, shadows ON, painted)', position: [-47, 19, -30], look: [-18, 3, -6], time: 'day', paint: true, shadows: true, benchFrames: 0 },
  { id: 'bridge-context-dusk', title: 'Bridge & market context (dusk, shadows ON, no paint)', position: [-47, 19, -30], look: [-18, 3, -6], time: 'dusk', paint: false, shadows: true, benchFrames: 0 },
];

async function runBrowserMeasurement() {
  console.log('[3/3] Running real browser render load & lossless PNG capture...');
  if (!fs.existsSync(path.join(SITE_DIR, 'inkwave-build.json'))) {
    throw new Error(`Built site not found at ${SITE_DIR}. Run: node scripts/build-inkwave.mjs inkwave-public ${SITE_DIR}`);
  }
  const manifestBytes = fs.readFileSync(path.join(SITE_DIR, 'inkwave-build.json'));
  const manifest = JSON.parse(manifestBytes);
  fs.mkdirSync(PNG_DIR, { recursive: true });

  const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2',
    '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  };
  const server = http.createServer((req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1) || 'index.html';
      const file = path.resolve(SITE_DIR, rel);
      assert.ok(file.startsWith(SITE_DIR + path.sep));
      const bytes = fs.readFileSync(file);
      const headers = { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store', 'accept-ranges': 'bytes' };
      const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      if (range) {
        const start = Number(range[1]);
        const end = Math.min(bytes.length - 1, range[2] ? Number(range[2]) : bytes.length - 1);
        res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${bytes.length}`, 'content-length': end - start + 1 });
        res.end(bytes.subarray(start, end + 1));
      } else {
        res.writeHead(200, { ...headers, 'content-length': bytes.length });
        res.end(bytes);
      }
    } catch {
      res.writeHead(404);
      res.end('Unavailable');
    }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { chromium } = await import(process.env.INKWAVE_PLAYWRIGHT_MODULE || 'playwright');
  const executablePath = process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  let browser, page;
  const errors = [];
  const warnings = [];
  const badResponses = [];

  try {
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--host-resolver-rules=MAP inkwave.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=http://inkwave.test:${server.address().port}`],
    });
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await page.addInitScript(() => {
      let state = 1985;
      Math.random = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
      };
    });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => {
      if (m.type() === 'error') errors.push(m.text());
      if (m.type() === 'warning') warnings.push(m.text());
    });
    page.on('response', r => { if (r.status() >= 400) badResponses.push({ url: r.url(), status: r.status() }); });

    await page.goto(`http://inkwave.test:${server.address().port}/?map=tidewater&debug=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__G?.game?.debug || document.querySelector('#boot-error')?.textContent, null, { timeout: 240000 });
    assert.equal(await page.locator('#boot-error').textContent(), '');

    async function step(frames) {
      for (let i = 0; i < frames; i += 60) {
        await page.evaluate(n => {
          const game = __G.game, prev = game._skipRender;
          game._skipRender = true;
          try { for (let j = 0; j < n; j++) game._frame(1 / 60); } finally { game._skipRender = prev; }
        }, Math.min(60, frames - i));
      }
    }

    async function startStage(time) {
      await page.evaluate(async t => {
        const game = __G.game;
        game.debug.freeze();
        game.menus.wipe?.cancel();
        game.api.setSettings({ minimap: false });
        await game.startMatch({ mapId: 'tidewater', mode: 'turf', time: t, difficulty: 'easy', duration: 180 });
        game.debug.freezeBots();
      }, time);
      await step(600);
      for (let attempt = 0; attempt < 9; attempt++) {
        const landed = await page.evaluate(() => {
          const a = __G.game.match.local;
          return !a.s3?.squidSpawn?.phase && a.grounded && !!a.ground?.hit;
        });
        if (landed) break;
        await step(60);
      }
    }

    await startStage('day');

    const rendererInfo = await page.evaluate(() => {
      const gl = __G.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const timerExt2 = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const timerExt1 = gl.getExtension('EXT_disjoint_timer_query');
      const unmaskedRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null;
      const unmaskedVendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : null;
      const rendererStr = gl.getParameter(gl.RENDERER);
      const vendorStr = gl.getParameter(gl.VENDOR);
      const versionStr = gl.getParameter(gl.VERSION);
      const isSwiftShader = /swiftshader/i.test(String(unmaskedRenderer || '') + ' ' + String(rendererStr || ''));
      return {
        webglVersion: versionStr,
        vendor: vendorStr,
        renderer: rendererStr,
        unmaskedVendor,
        unmaskedRenderer,
        isSwiftShader,
        gpuTimerQueryWebGL2Available: !!timerExt2,
        gpuTimerQueryWebGL1Available: !!timerExt1,
        qualitySetting: __G.settings?.quality ?? 'unknown',
        pixelRatio: __G.renderer.getPixelRatio(),
        drawingBufferWidth: gl.drawingBufferWidth,
        drawingBufferHeight: gl.drawingBufferHeight,
        honestCaveat: isSwiftShader
          ? 'SwiftShaderソフトウェアレンダラ計測であり実機GPUではない。フレーム時間およびGPU時間は実機GPU性能を代表しない。'
          : 'Hardware WebGL renderer detected.',
      };
    });

    const captures = [];
    let currentTime = 'day';

    for (const cam of BROWSER_CAMERAS) {
      if (cam.time !== currentTime) {
        await startStage(cam.time);
        currentTime = cam.time;
      }

      if (cam.paint) {
        await page.evaluate(() => {
          const G = __G, game = G.game, actor = game.match.local;
          actor.pos.set(0, -0.98, -5);
          actor.vel.set(0, 0, 0);
          actor.invuln = 0;
          game.rig.yaw = 0;
          game.rig.pitch = -0.42;
          G.paint.clear();
          game.debug.fire(true);
        });
        await step(90);
        await page.evaluate(() => __G.game.debug.fire(false));
        await step(30);
      } else {
        await page.evaluate(() => { __G.paint.clear(); });
      }

      await page.evaluate(({ cam }) => {
        const G = __G, game = G.game;
        document.querySelector('#ui-root').style.visibility = 'hidden';
        G.renderer.shadowMap.enabled = !!cam.shadows;
        if (cam.shadows) G.renderer.shadowMap.needsUpdate = true;
        G.camera.position.set(...cam.position);
        G.camera.lookAt(...cam.look);
        G.camera.updateMatrixWorld();
        G.renderer.info.reset();
        game.R.render();
      }, { cam });

      // Optional multi-frame render timing benchmark (CPU/JS render time + real rAF interval)
      let frameBench = null;
      if (cam.benchFrames > 0) {
        frameBench = await page.evaluate(async nFrames => {
          const G = __G, game = G.game;
          const renderMs = [];
          const rafDeltas = [];
          const callSamples = [];
          const triSamples = [];
          // 3 warmup frames
          for (let w = 0; w < 2; w++) {
            await new Promise(r => requestAnimationFrame(r));
            G.renderer.info.reset();
            game.R.render();
          }
          let prevT = performance.now();
          for (let i = 0; i < nFrames; i++) {
            await new Promise(r => requestAnimationFrame(r));
            const now = performance.now();
            rafDeltas.push(now - prevT);
            prevT = now;
            G.renderer.info.reset();
            const t0 = performance.now();
            game.R.render();
            const dt = performance.now() - t0;
            renderMs.push(dt);
            callSamples.push(G.renderer.info.render.calls);
            triSamples.push(G.renderer.info.render.triangles);
          }
          const mem = performance.memory ? {
            usedJSHeapSize: performance.memory.usedJSHeapSize,
            totalJSHeapSize: performance.memory.totalJSHeapSize,
            jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
          } : null;
          return {
            renderMs,
            rafDeltas,
            calls: callSamples,
            triangles: triSamples,
            geometries: G.renderer.info.memory.geometries,
            textures: G.renderer.info.memory.textures,
            programs: G.renderer.info.programs?.length ?? null,
            jsHeap: mem,
          };
        }, cam.benchFrames);

        frameBench = {
          framesMeasured: cam.benchFrames,
          cpuRenderMs: summarizeTimings(frameBench.renderMs),
          rafIntervalMs: summarizeTimings(frameBench.rafDeltas),
          drawCalls: summarizeTimings(frameBench.calls),
          triangles: summarizeTimings(frameBench.triangles),
          memory: {
            geometries: frameBench.geometries,
            textures: frameBench.textures,
            programs: frameBench.programs,
            jsHeap: frameBench.jsHeap,
          },
          gpuTimeMs: null,
          gpuTimeStatus: rendererInfo.isSwiftShader
            ? 'unmeasured (SwiftShader software renderer)'
            : (rendererInfo.gpuTimerQueryWebGL2Available ? 'not-queried' : 'unmeasured (EXT_disjoint_timer_query_webgl2 unavailable)'),
        };
      }

      const snapStats = await page.evaluate(() => {
        const G = __G, game = G.game;
        G.renderer.info.reset();
        game.R.render();
        return {
          calls: G.renderer.info.render.calls,
          triangles: G.renderer.info.render.triangles,
          geometries: G.renderer.info.memory.geometries,
          textures: G.renderer.info.memory.textures,
          programs: G.renderer.info.programs?.length ?? null,
          paintCounts: G.paint.counts.slice(),
          artStats: game.decor.stageArt?.stats ?? null,
        };
      });

      const file = `${cam.id}.png`;
      const fullPath = path.join(PNG_DIR, file);
      await page.screenshot({ path: fullPath, type: 'png', timeout: 120000, animations: 'disabled' });
      const pngBytes = fs.readFileSync(fullPath);

      captures.push({
        id: cam.id,
        title: cam.title,
        file: fullPath,
        bytes: pngBytes.length,
        sha256: sha256(pngBytes),
        camera: { position: cam.position, look: cam.look },
        time: cam.time,
        shadows: cam.shadows,
        paint: cam.paint,
        renderStats: snapStats,
        frameBenchmark: frameBench,
      });
      console.log(`  captured ${file} (${(pngBytes.length / 1024).toFixed(1)} KB): calls=${snapStats.calls}, tris=${snapStats.triangles}`);
    }

    return {
      status: 'passed',
      buildRevision: manifest.build?.revision || null,
      contentHash: manifest.contentHash || null,
      viewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
      seed: 1985,
      executablePath: executablePath || 'playwright-bundled',
      rendererInfo,
      errors,
      warnings,
      badResponses,
      captures,
    };
  } finally {
    if (browser) await browser.close();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const startedAt = new Date().toISOString();
const staticResults = await runStaticMeasurement();
let browserResults = { status: 'skipped' };
if (!SKIP_BROWSER) {
  browserResults = await runBrowserMeasurement();
}

const report = {
  schema: 1,
  label: LABEL,
  stage: STAGE_ID,
  measuredAt: startedAt,
  nodeVersion: process.version,
  git: getGitInfo(),
  staticGeometry: staticResults,
  browser: browserResults,
  unmeasuredItems: [
    ...(browserResults?.rendererInfo?.isSwiftShader
      ? ['実機GPUフレーム時間・実機GPUシェーダ/ラスタライズ負荷（Chromium SwiftShaderソフトウェアWebGLでの計測のため）']
      : []),
    ...(!browserResults?.rendererInfo?.gpuTimerQueryWebGL2Available || browserResults?.rendererInfo?.isSwiftShader
      ? ['GPU時間クエリ（EXT_disjoint_timer_query_webgl2 未計測 / SwiftShader環境）']
      : []),
  ],
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2) + '\n');
console.log(`Saved measurement receipt to ${OUT_PATH}`);
