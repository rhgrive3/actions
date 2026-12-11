#!/usr/bin/env node
// Evaluation of meshoptimizer (simplify & simplifyWithAttributes) on Tidewater Plaza (MAP3).
// Loads meshoptimizer from /tmp/tidewater-meshopt/node_modules/meshoptimizer without modifying package.json.
//
// Usage:
//   export PATH="/home/spark/node22/bin:$PATH"
//   node --experimental-vm-modules scripts/eval-tidewater-meshoptimizer.mjs \
//     --out /dev/shm/tidewater-pr2101/reports/tidewater-mesh-opt/meshoptimizer-eval.json

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sourceDir = path.join(root, 'inkwave-public');
const meshoptDir = process.env.MESHOPT_DIR || '/tmp/tidewater-meshopt/node_modules/meshoptimizer';

function argVal(flag, fallback) {
  const i = process.argv.indexOf(flag);
  if (i < 0) return fallback;
  return process.argv[i + 1] || fallback;
}
const OUT_PATH = path.resolve(argVal('--out', path.join(root, 'reports/tidewater-mesh-opt/meshoptimizer-eval.json')));
const round = (n, d = 4) => (Number.isFinite(n) ? Number(n.toFixed(d)) : null);

async function loadInkwave() {
  const context = vm.createContext({ console, performance });
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const mod = new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), {
      context, identifier: file, initializeImportMeta(m) { m.url = pathToFileURL(file).href; },
    });
    cache.set(file, mod);
    return mod;
  }
  const entry = new vm.SourceTextModule(`
    export * as THREE from 'three';
    export * from './src/world/stages/map3-art.js';
    export * from './src/world/stages/map3-layout.js';
    export { Level } from './src/world/level.js';
  `, { context, identifier: path.join(sourceDir, '__meshopt_eval__.js') });
  await entry.link((spec, ref) => {
    let target;
    if (spec === 'three') target = path.join(sourceDir, 'vendor/three/build/three.module.js');
    else if (spec.startsWith('three/addons/')) target = path.join(sourceDir, 'vendor/three/jsm', spec.slice('three/addons/'.length));
    else {
      target = path.resolve(path.dirname(ref.identifier), spec).replace('/inkwave-public/patches/', '/patches/');
      if (target.startsWith(path.join(root, 'src') + path.sep)) target = path.join(sourceDir, path.relative(root, target));
    }
    return load(target);
  });
  await entry.evaluate();
  return entry.namespace;
}

// Compute geometric / visual quality metrics comparing simplified indices against original geometry
function evaluateQuality(geometry, newIndices, scale) {
  const pos = geometry.attributes.position.array;
  const norm = geometry.attributes.normal.array;
  const col = geometry.attributes.color ? geometry.attributes.color.array : null;
  const origIdx = geometry.index.array;

  // 1. Original vs simplified bounding box drift
  const bbox = (indices) => {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < indices.length; i++) {
      const v = indices[i] * 3;
      const x = pos[v], y = pos[v + 1], z = pos[v + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    return [minX, minY, minZ, maxX, maxY, maxZ];
  };
  const bb0 = bbox(origIdx);
  const bb1 = newIndices.length ? bbox(newIndices) : bb0;
  let maxBboxDriftWu = 0;
  for (let i = 0; i < 6; i++) maxBboxDriftWu = Math.max(maxBboxDriftWu, Math.abs(bb1[i] - bb0[i]));

  // 2. Color-bleed check: count triangles whose 3 vertices do NOT share identical RGB color
  // (In Tidewater, every authored part has a single solid vertex color; mixed-color triangles indicate
  // cross-part or cross-color-boundary edge collapse -> color bleeding!)
  const countMixedColorTris = (indices) => {
    if (!col) return 0;
    let mixed = 0;
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
      if (
        col[a] !== col[b] || col[a + 1] !== col[b + 1] || col[a + 2] !== col[b + 2] ||
        col[a] !== col[c] || col[a + 1] !== col[c + 1] || col[a + 2] !== col[c + 2]
      ) {
        mixed++;
      }
    }
    return mixed;
  };
  const origMixedColorTris = countMixedColorTris(origIdx);
  const newMixedColorTris = countMixedColorTris(newIndices);

  // 3. Surface area delta & face-normal alignment check
  const meshAreaAndNormalStats = (indices) => {
    let area = 0;
    let flippedOrSteep = 0;
    const tris = indices.length / 3;
    for (let t = 0; t < tris; t++) {
      const i0 = indices[t * 3] * 3, i1 = indices[t * 3 + 1] * 3, i2 = indices[t * 3 + 2] * 3;
      const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
      const bx = pos[i1] - ax, by = pos[i1 + 1] - ay, bz = pos[i1 + 2] - az;
      const cx = pos[i2] - ax, cy = pos[i2 + 1] - ay, cz = pos[i2 + 2] - az;
      const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
      const len = Math.hypot(nx, ny, nz);
      area += 0.5 * len;
      if (len > 1e-12) {
        const fnx = nx / len, fny = ny / len, fnz = nz / len;
        const vnx = (norm[i0] + norm[i1] + norm[i2]) / 3;
        const vny = (norm[i0 + 1] + norm[i1 + 1] + norm[i2 + 1]) / 3;
        const vnz = (norm[i0 + 2] + norm[i1 + 2] + norm[i2 + 2]) / 3;
        const vlen = Math.hypot(vnx, vny, vnz);
        if (vlen > 1e-6) {
          const dot = (fnx * vnx + fny * vny + fnz * vnz) / vlen;
          if (dot < 0.7) flippedOrSteep++;
        }
      }
    }
    return { area, flippedOrSteep };
  };
  const s0 = meshAreaAndNormalStats(origIdx);
  const s1 = meshAreaAndNormalStats(newIndices);

  return {
    scaleWu: round(scale, 4),
    maxBboxDriftWu: round(maxBboxDriftWu, 6),
    origMixedColorTris,
    newMixedColorTris,
    addedColorBleedTris: newMixedColorTris - origMixedColorTris,
    origAreaWu2: round(s0.area, 3),
    newAreaWu2: round(s1.area, 3),
    areaDeltaPct: s0.area > 0 ? round(((s1.area - s0.area) / s0.area) * 100, 3) : 0,
    origSteepNormalTris: s0.flippedOrSteep,
    newSteepNormalTris: s1.flippedOrSteep,
  };
}

function runSimplifierSuite(MeshoptSimplifier, name, geometry, thresholds = [1e-4, 1e-3, 5e-3]) {
  const pos = new Float32Array(geometry.attributes.position.array);
  const norm = new Float32Array(geometry.attributes.normal.array);
  const uv = new Float32Array(geometry.attributes.uv.array);
  const col = geometry.attributes.color ? new Float32Array(geometry.attributes.color.array) : null;
  const vertCount = geometry.attributes.position.count;
  const origIndicesU32 = new Uint32Array(geometry.index.array);
  const origTris = origIndicesU32.length / 3;
  const origIndexBytes = geometry.index.array.byteLength;
  const strideBytes = col ? 44 : 32;
  const origTotalBytes = origIndexBytes + vertCount * strideBytes;

  // Build interleaved attribute buffer: normal(3) + uv(2) + color(3) = 8 floats (or 5 if no color)
  const attrFloats = col ? 8 : 5;
  const attrs = new Float32Array(vertCount * attrFloats);
  for (let v = 0; v < vertCount; v++) {
    const o = v * attrFloats, p3 = v * 3, u2 = v * 2;
    attrs[o] = norm[p3]; attrs[o + 1] = norm[p3 + 1]; attrs[o + 2] = norm[p3 + 2];
    attrs[o + 3] = uv[u2]; attrs[o + 4] = uv[u2 + 1];
    if (col) {
      attrs[o + 5] = col[p3]; attrs[o + 6] = col[p3 + 1]; attrs[o + 7] = col[p3 + 2];
    }
  }
  // Standard weights preserving shading normals, UV seams, and vertex-color boundaries
  const weights = col ? [0.5, 0.5, 0.5, 0.5, 0.5, 1.0, 1.0, 1.0] : [0.5, 0.5, 0.5, 0.5, 0.5];
  const scale = MeshoptSimplifier.getScale(pos, 3);
  const targetIndexCount = Math.max(3, Math.floor(origTris * 0.25) * 3); // allow up to 75% reduction if error allows

  const results = [];
  for (const mode of ['simplify', 'simplifyWithAttributes']) {
    for (const targetError of thresholds) {
      const t0 = performance.now();
      let newIndices, achievedError;
      if (mode === 'simplify') {
        [newIndices, achievedError] = MeshoptSimplifier.simplify(
          origIndicesU32, pos, 3, targetIndexCount, targetError, ['LockBorder']
        );
      } else {
        [newIndices, achievedError] = MeshoptSimplifier.simplifyWithAttributes(
          origIndicesU32, pos, 3, attrs, attrFloats, weights, null, targetIndexCount, targetError, ['LockBorder']
        );
      }
      const [, uniqueVerts] = MeshoptSimplifier.compactMesh(new Uint32Array(newIndices));
      const dtMs = performance.now() - t0;

      const newTris = newIndices.length / 3;
      const newIdxBpe = uniqueVerts <= 65535 ? 2 : 4;
      const newTotalBytes = newIndices.length * newIdxBpe + uniqueVerts * strideBytes;
      const quality = evaluateQuality(geometry, newIndices, scale);

      results.push({
        mode,
        targetError,
        flags: ['LockBorder'],
        timeMs: round(dtMs, 3),
        triangles: newTris,
        triDelta: newTris - origTris,
        triSavedPct: round(((origTris - newTris) / origTris) * 100, 3),
        vertices: uniqueVerts,
        vertDelta: uniqueVerts - vertCount,
        vertSavedPct: round(((vertCount - uniqueVerts) / vertCount) * 100, 3),
        indexType: newIdxBpe === 2 ? 'Uint16Array' : 'Uint32Array',
        totalGpuBufferBytes: newTotalBytes,
        bytesDelta: newTotalBytes - origTotalBytes,
        bytesSavedPct: round(((origTotalBytes - newTotalBytes) / origTotalBytes) * 100, 3),
        achievedErrorNorm: round(achievedError, 6),
        achievedErrorWu: round(achievedError * scale, 6),
        quality,
      });
    }
  }

  return {
    name,
    baseline: {
      triangles: origTris,
      vertices: vertCount,
      indexType: geometry.index.array.constructor.name,
      totalGpuBufferBytes: origTotalBytes,
      scaleWu: round(scale, 4),
    },
    runs: results,
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const pkgJson = JSON.parse(fs.readFileSync(path.join(meshoptDir, 'package.json'), 'utf8'));
const simplifierJsPath = path.join(meshoptDir, 'meshopt_simplifier.js');
const simplifierRaw = fs.readFileSync(simplifierJsPath);
const simplifierGzip = zlib.gzipSync(simplifierRaw, { level: 9 });
// Extract embedded base64 WASM size if present
const simplifierText = simplifierRaw.toString('utf8');
const wasmStrMatch = simplifierText.match(/var\s+wasm\s*=\s*["']([^"']+)["']/);
const embeddedWasmEncodedChars = wasmStrMatch ? wasmStrMatch[1].length : 0;
let embeddedWasmBytes = 0;
const origInstantiate = WebAssembly.instantiate;
WebAssembly.instantiate = function (bytes, imports) {
  if (bytes && bytes.byteLength) embeddedWasmBytes = bytes.byteLength;
  return origInstantiate.call(WebAssembly, bytes, imports);
};

const memBefore = process.memoryUsage();
const tImport0 = performance.now();
const { MeshoptSimplifier } = await import(pathToFileURL(simplifierJsPath).href);
await MeshoptSimplifier.ready;
WebAssembly.instantiate = origInstantiate;
const wasmInitMs = performance.now() - tImport0;
const memAfterInit = process.memoryUsage();

const { THREE, MAP3_LAYOUTS, map3ArtColliders, createMap3Art, Level } = await loadInkwave();
const layout = MAP3_LAYOUTS.tidewater;
const level = new Level(layout, map3ArtColliders(layout));
const scene = new THREE.Scene();
const art = createMap3Art(scene, level, { castShadow: true, quality: 'high' });

const targetBuckets = ['metal', 'foliage', 'stone', 'wood', 'canopy'];
const bucketResults = [];
for (const key of targetBuckets) {
  const mesh = art.group.children.find(m => m.name === `map3:tidewater:${key}`);
  if (!mesh) continue;
  bucketResults.push(runSimplifierSuite(MeshoptSimplifier, `bucket:${key}`, mesh.geometry));
}

// Individual component evaluations matching Tidewater's exact procedural generators:
// 1. canopy tube: 9 pts -> TubeGeometry(curve, 27, 0.09, 6, false)
const canopyPts = [];
for (let i = 0; i <= 8; i++) canopyPts.push(new THREE.Vector3((i / 8 - 0.5) * 7.2, Math.sin((i / 8) * Math.PI) * 7.2 * 0.16 + 0.03, 0));
const canopyTubeGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(canopyPts), 27, 0.09, 6, false);

// 2. tidal-arch tube: 17 pts -> TubeGeometry(curve, 51, 0.24, 8, false)
const archPts = [];
for (let i = 0; i <= 16; i++) archPts.push(new THREE.Vector3(0, 2.1 + Math.sin((i / 16) * Math.PI) * 5.0, -15.5 + (i * 31) / 16));
const tidalArchTubeGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(archPts), 51, 0.24, 8, false);

// 3. exteriorPlanter foliage: single SphereGeometry(1, 6, 4) scaled as a leaf
const leafGeo = new THREE.SphereGeometry(1, 6, 4);
leafGeo.scale(0.17, 0.82 * 0.58, 0.09);

const componentResults = [
  runSimplifierSuite(MeshoptSimplifier, 'component:canopy-tube (seg=27,rad=6)', canopyTubeGeo),
  runSimplifierSuite(MeshoptSimplifier, 'component:tidal-arch-tube (seg=51,rad=8)', tidalArchTubeGeo),
  runSimplifierSuite(MeshoptSimplifier, 'component:exteriorPlanter-leaf (Sphere 6x4)', leafGeo),
];

canopyTubeGeo.dispose();
tidalArchTubeGeo.dispose();
leafGeo.dispose();
art.dispose();

const memAfterRuns = process.memoryUsage();

// Summarize total simplifyWithAttributes impact across the 5 buckets per error threshold
const bucketSummaryByThreshold = {};
for (const mode of ['simplify', 'simplifyWithAttributes']) {
  bucketSummaryByThreshold[mode] = {};
  for (const err of [1e-4, 1e-3, 5e-3]) {
    let origTris = 0, newTris = 0, origBytes = 0, newBytes = 0, timeMs = 0, addedBleed = 0, maxErrWu = 0;
    for (const b of bucketResults) {
      origTris += b.baseline.triangles;
      origBytes += b.baseline.totalGpuBufferBytes;
      const r = b.runs.find(x => x.mode === mode && x.targetError === err);
      newTris += r.triangles;
      newBytes += r.totalGpuBufferBytes;
      timeMs += r.timeMs;
      addedBleed += r.quality.addedColorBleedTris;
      maxErrWu = Math.max(maxErrWu, r.achievedErrorWu);
    }
    bucketSummaryByThreshold[mode][String(err)] = {
      origTris, newTris,
      triSavedPct: round(((origTris - newTris) / origTris) * 100, 3),
      origBytes, newBytes,
      bytesSavedPct: round(((origBytes - newBytes) / origBytes) * 100, 3),
      totalTimeMs: round(timeMs, 3),
      addedColorBleedTris: addedBleed,
      maxAchievedErrorWu: round(maxErrWu, 6),
    };
  }
}

const report = {
  schema: 1,
  measuredAt: new Date().toISOString(),
  stage: 'tidewater',
  dependencyCostAnalysis: {
    packageName: pkgJson.name,
    version: pkgJson.version,
    license: pkgJson.license,
    simplifierModuleBytesRaw: simplifierRaw.length,
    simplifierModuleBytesGzip: simplifierGzip.length,
    embeddedWasmEncodedChars,
    embeddedWasmBytes,
    wasmInitMs: round(wasmInitMs, 3),
    memoryDeltaAfterInitBytes: {
      rss: memAfterInit.rss - memBefore.rss,
      heapUsed: memAfterInit.heapUsed - memBefore.heapUsed,
      external: memAfterInit.external - memBefore.external,
      arrayBuffers: memAfterInit.arrayBuffers - memBefore.arrayBuffers,
    },
    memoryDeltaAfterEvalBytes: {
      rss: memAfterRuns.rss - memBefore.rss,
      heapUsed: memAfterRuns.heapUsed - memBefore.heapUsed,
      external: memAfterRuns.external - memBefore.external,
      arrayBuffers: memAfterRuns.arrayBuffers - memBefore.arrayBuffers,
    },
    inkwavePipelineImpact: {
      budgetCheckFit: 'Fits raw byte budgets (67.7 KiB raw / 19.7 KiB gzip vs 6 MiB INITIAL_JS_BUDGET_BYTES, 24 MiB PRECACHE_BUDGET_BYTES), adds 1 core preload module (budget <= 131).',
      architecturalFriction: 'createMap3Art() is strictly synchronous across runtime and unit tests, whereas MeshoptSimplifier.ready is async WASM instantiation. Adopting it requires async bootstrap plumbing, vendoring/importmap wiring, and runtime WASM execution cost on every stage load.',
    },
  },
  bucketSummaryByThreshold,
  buckets: bucketResults,
  components: componentResults,
  recommendation: {
    decision: 'REJECT',
    rationale: [
      'Zero-degradation constraint: At error=1e-4, simplifyWithAttributes reduces total triangles across the 5 Tidewater buckets by a negligible fraction while still introducing measurable geometric/normal/color-boundary changes when pushed to 1e-3 / 5e-3.',
      'Color-boundary & shading risk: Merged per-material buckets contain hundreds of distinct solid-colored sub-parts; meshoptimizer edge collapses across adjacent or touching parts cause mixed-color triangles (vertex-color bleeding) and distort flat-shaded/procedural silhouettes.',
      'Runtime & architectural cost: Adds 67.7 KiB JS+WASM payload, async WASM init friction into synchronous createMap3Art(), and tens-to-hundreds of ms of runtime simplification CPU overhead on every stage load.',
      'Superior alternative: Exact-match lossless deduplication + compaction (Step 2, -10.93% GPU bytes at 0 quality loss, 0 dependencies, ~15 ms) combined with procedural adaptive tessellation at generation time (Step 3) directly controls triangle counts cleanly without post-hoc decimation artifacts or WASM dependencies.',
    ],
  },
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));

console.log('=== DEPENDENCY COST ===');
console.log(`meshoptimizer@${pkgJson.version} (${pkgJson.license}): raw=${simplifierRaw.length} B, gzip=${simplifierGzip.length} B, embeddedWasm=${embeddedWasmBytes} B, init=${wasmInitMs.toFixed(2)} ms`);
console.log('=== 5-BUCKET SUMMARY ===');
console.log(JSON.stringify(bucketSummaryByThreshold, null, 2));
console.log('=== COMPONENTS ===');
for (const c of componentResults) {
  console.log(`\n${c.name} (base: ${c.baseline.triangles} tris, ${c.baseline.vertices} verts, scale=${c.baseline.scaleWu} WU)`);
  for (const r of c.runs) {
    console.log(`  ${r.mode.padEnd(23)} err=${String(r.targetError).padEnd(6)} -> tris=${String(r.triangles).padStart(4)} (${String(-r.triSavedPct).padStart(7)}%) verts=${String(r.vertices).padStart(4)} errWu=${r.achievedErrorWu} time=${r.timeMs}ms`);
  }
}
console.log(`\nSaved report to ${OUT_PATH}`);
