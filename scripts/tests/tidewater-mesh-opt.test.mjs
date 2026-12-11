import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE_DIR = path.join(ROOT, 'inkwave-public');

async function loadInkwaveModules({ captureTubes = false, adaptMap3Art = false, exposeInternals = false } = {}) {
  const capturedTubes = [];
  const context = vm.createContext({
    console,
    Math,
    Float32Array,
    Int32Array,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    ArrayBuffer,
    DataView,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Symbol,
    Map,
    Set,
    WeakMap,
    Error,
    TypeError,
    RangeError,
    __TUBE_CAPTURE__: captureTubes ? capturedTubes : null,
  });

  const { adaptBuildSource } = adaptMap3Art
    ? await import('../inkwave-source-composition.mjs')
    : { adaptBuildSource: null };

  const modules = new Map();
  const load = (requested) => {
    if (modules.has(requested)) return modules.get(requested);
    let src = fs.readFileSync(requested, 'utf8');
    if (requested.endsWith(path.join('stages', 'map3-art.js'))) {
      if (adaptMap3Art) {
        src = adaptBuildSource('src/world/stages/map3-art.js', src);
      }
      if (captureTubes) {
        const needle = 'this.add(mat, g, col); g.dispose();';
        assert.ok(src.includes(needle), 'ArtBuilder.tube capture anchor must exist in map3-art.js');
        src = src.replace(
          needle,
          'if (globalThis.__TUBE_CAPTURE__) globalThis.__TUBE_CAPTURE__.push({ stageId: this.stage.id, owner: this.owner?.id || null, constraint: this.owner?.constraint || null, points, radius, sides, curve, positions: new Float32Array(g.attributes.position.array), normals: new Float32Array(g.attributes.normal.array), indices: new Uint32Array(g.index.array), vertCount: g.attributes.position.count }); ' + needle
        );
      }
      if (exposeInternals) {
        src += '\nexport const __testInternals = { dedupCompactGeometry, buildAdaptiveTubeGeometry };\n';
      }
    }
    const mod = new vm.SourceTextModule(src, {
      context,
      identifier: requested,
      initializeImportMeta(meta) { meta.url = pathToFileURL(requested).href; },
    });
    modules.set(requested, mod);
    return mod;
  };

  const linker = (spec, from) => {
    if (spec === 'three') return load(path.join(SOURCE_DIR, 'vendor/three/build/three.module.js'));
    if (spec.startsWith('three/addons/')) {
      return load(path.join(SOURCE_DIR, 'vendor/three/jsm', spec.slice('three/addons/'.length)));
    }
    let resolved = path.resolve(path.dirname(from.identifier), spec).replace('/inkwave-public/patches/', '/patches/');
    if (resolved.startsWith(path.join(ROOT, 'src') + path.sep)) resolved = path.join(SOURCE_DIR, path.relative(ROOT, resolved));
    return load(resolved);
  };

  const artMod = load(path.join(SOURCE_DIR, 'src/world/stages/map3-art.js'));
  const stagesMod = load(path.join(SOURCE_DIR, 'src/world/stages/map3-layout.js'));
  const threeMod = load(path.join(SOURCE_DIR, 'vendor/three/build/three.module.js'));
  for (const mod of [threeMod, stagesMod, artMod]) {
    await mod.link(linker);
    await mod.evaluate();
  }
  return {
    THREE: threeMod.namespace,
    MAP3_LAYOUTS: stagesMod.namespace.MAP3_LAYOUTS,
    createMap3Art: artMod.namespace.createMap3Art,
    internals: artMod.namespace.__testInternals || null,
    capturedTubes,
  };
}

function inspectGeometryIntegrity(geometry) {
  const posAttr = geometry.attributes.position;
  assert.ok(posAttr, 'geometry must have position attribute');
  const vertCount = posAttr.count;
  const indexAttr = geometry.index;
  assert.ok(indexAttr, 'merged geometry must be indexed');
  const idxArr = indexAttr.array;
  const triCount = Math.floor(idxArr.length / 3);

  const attrNames = Object.keys(geometry.attributes).sort();
  const readers = attrNames.map((name) => {
    const attr = geometry.attributes[name];
    const arr = attr.array;
    if (arr instanceof Float32Array) {
      return { itemSize: attr.itemSize, isF32: true, u32: new Uint32Array(arr.buffer, arr.byteOffset, arr.length) };
    }
    return { itemSize: attr.itemSize, isF32: false, arr };
  });

  const unique = new Set();
  for (let v = 0; v < vertCount; v++) {
    let key = '';
    for (let a = 0; a < readers.length; a++) {
      const r = readers[a];
      const base = v * r.itemSize;
      for (let k = 0; k < r.itemSize; k++) {
        let val = r.isF32 ? r.u32[base + k] : r.arr[base + k];
        if (r.isF32 && val === 0x80000000) val = 0;
        key += (a || k ? ',' : '') + val;
      }
    }
    unique.add(key);
  }

  const referenced = new Uint8Array(vertCount);
  const posArr = posAttr.array;
  let dupIndexTris = 0;
  let zeroAreaTris = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = idxArr[t * 3];
    const i1 = idxArr[t * 3 + 1];
    const i2 = idxArr[t * 3 + 2];
    referenced[i0] = 1;
    referenced[i1] = 1;
    referenced[i2] = 1;
    if (i0 === i1 || i1 === i2 || i2 === i0) {
      dupIndexTris++;
      zeroAreaTris++;
      continue;
    }
    const ax = posArr[i0 * 3], ay = posArr[i0 * 3 + 1], az = posArr[i0 * 3 + 2];
    const bx = posArr[i1 * 3] - ax, by = posArr[i1 * 3 + 1] - ay, bz = posArr[i1 * 3 + 2] - az;
    const cx = posArr[i2 * 3] - ax, cy = posArr[i2 * 3 + 1] - ay, cz = posArr[i2 * 3 + 2] - az;
    const area = 0.5 * Math.hypot(by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx);
    if (area === 0) zeroAreaTris++;
  }

  let refCount = 0;
  for (let v = 0; v < vertCount; v++) if (referenced[v]) refCount++;

  return {
    vertices: vertCount,
    triangles: triCount,
    duplicateVertices: vertCount - unique.size,
    unreferencedVertices: vertCount - refCount,
    duplicateIndexTriangles: dupIndexTris,
    zeroAreaTriangles: zeroAreaTris,
    indexArrayType: idxArr.constructor.name,
  };
}

function pointToSegmentDist(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  const apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;
  if (lenSq < 1e-14) return Math.hypot(apx, apy, apz);
  const s = Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / lenSq));
  return Math.hypot(apx - s * abx, apy - s * aby, apz - s * abz);
}

test('Tidewater High/Low: zero exact duplicate vertices, zero unreferenced vertices, zero degenerate triangles, and budget caps', async () => {
  const { THREE, MAP3_LAYOUTS, createMap3Art } = await loadInkwaveModules();
  const stage = MAP3_LAYOUTS.tidewater;

  for (const quality of ['high', 'low']) {
    const scene = new THREE.Scene();
    const art = createMap3Art(scene, { layout: stage }, { quality, time: 'day', castShadow: true });
    try {
      assert.ok(art.stats.draws <= 8, `tidewater ${quality} draws=${art.stats.draws} must be <= 8`);
      assert.ok(art.stats.triangles < 150000, `tidewater ${quality} triangles=${art.stats.triangles} must be < 150,000`);

      let meshCount = 0;
      for (const child of art.group.children) {
        if (!child.isMesh) continue;
        meshCount++;
        const stats = inspectGeometryIntegrity(child.geometry);
        assert.ok(stats.triangles > 0, `${child.name} (${quality}) must have > 0 triangles`);
        assert.equal(stats.duplicateVertices, 0, `${child.name} (${quality}) must have 0 exact duplicate vertices`);
        assert.equal(stats.unreferencedVertices, 0, `${child.name} (${quality}) must have 0 unreferenced vertices`);
        assert.equal(stats.duplicateIndexTriangles, 0, `${child.name} (${quality}) must have 0 duplicate-index triangles`);
        assert.equal(stats.zeroAreaTriangles, 0, `${child.name} (${quality}) must have 0 zero-area triangles`);
        assert.ok(child.geometry.boundingBox && child.geometry.boundingSphere, `${child.name} must retain valid bounds`);
        if (stats.vertices <= 65535) {
          assert.equal(stats.indexArrayType, 'Uint16Array', `${child.name} (${quality}) with <=65535 vertices must use Uint16Array index`);
        }
      }
      assert.equal(meshCount, art.stats.draws, `tidewater ${quality} mesh count must match stats.draws`);
    } finally {
      art.dispose();
    }
  }
});

test('Tidewater adaptive tubes: 3D chord error < 0.010 WU, exact endpoints, outward winding, finite normals, and non-penetrating clearance', async () => {
  const { THREE, MAP3_LAYOUTS, createMap3Art, capturedTubes } = await loadInkwaveModules({ captureTubes: true });
  const stage = MAP3_LAYOUTS.tidewater;
  const scene = new THREE.Scene();
  const art = createMap3Art(scene, { layout: stage }, { quality: 'high', time: 'day', castShadow: true });
  try {
    const tidewaterTubes = capturedTubes.filter((t) => t.stageId === 'tidewater');
    assert.ok(tidewaterTubes.length >= 50, `expected >= 50 Tidewater tube primitives, got ${tidewaterTubes.length}`);

    const seenOwners = new Set();
    let globalMaxChordErr = 0;

    for (const tube of tidewaterTubes) {
      if (tube.owner) seenOwners.add(tube.owner);
      const ringStride = tube.sides + 1;
      assert.equal(tube.vertCount % ringStride, 0, 'tube vertex count must be a multiple of sides + 1');
      const ringCount = tube.vertCount / ringStride;
      assert.ok(ringCount >= 5, `adaptive tube must have at least 4 segments (5 rings), got ${ringCount}`);

      // Finite positions and unit normals
      for (let i = 0; i < tube.positions.length; i++) {
        assert.ok(Number.isFinite(tube.positions[i]), `tube ${tube.owner} position contains non-finite value`);
      }
      for (let v = 0; v < tube.vertCount; v++) {
        const nx = tube.normals[v * 3], ny = tube.normals[v * 3 + 1], nz = tube.normals[v * 3 + 2];
        const len = Math.hypot(nx, ny, nz);
        assert.ok(Number.isFinite(len) && Math.abs(len - 1) < 1e-3, `tube ${tube.owner} normal ${v} must be unit length, got ${len}`);
      }

      // Outward winding check: triangle face normal must agree with average vertex normal
      for (let t = 0; t < tube.indices.length; t += 3) {
        const i0 = tube.indices[t], i1 = tube.indices[t + 1], i2 = tube.indices[t + 2];
        const ax = tube.positions[i0 * 3], ay = tube.positions[i0 * 3 + 1], az = tube.positions[i0 * 3 + 2];
        const bx = tube.positions[i1 * 3] - ax, by = tube.positions[i1 * 3 + 1] - ay, bz = tube.positions[i1 * 3 + 2] - az;
        const cx = tube.positions[i2 * 3] - ax, cy = tube.positions[i2 * 3 + 1] - ay, cz = tube.positions[i2 * 3 + 2] - az;
        const fx = by * cz - bz * cy, fy = bz * cx - bx * cz, fz = bx * cy - by * cx;
        const anx = tube.normals[i0 * 3] + tube.normals[i1 * 3] + tube.normals[i2 * 3];
        const any = tube.normals[i0 * 3 + 1] + tube.normals[i1 * 3 + 1] + tube.normals[i2 * 3 + 1];
        const anz = tube.normals[i0 * 3 + 2] + tube.normals[i1 * 3 + 2] + tube.normals[i2 * 3 + 2];
        assert.ok(fx * anx + fy * any + fz * anz > 0, `tube ${tube.owner} triangle ${t / 3} has inverted winding`);
      }

      // Reconstruct ring centerlines from the sides unique ring vertices (0..sides-1)
      const centers = [];
      let minRingVertY = Infinity;
      for (let k = 0; k < ringCount; k++) {
        let sx = 0, sy = 0, sz = 0;
        for (let j = 0; j < tube.sides; j++) {
          const idx = (k * ringStride + j) * 3;
          const vx = tube.positions[idx];
          const vy = tube.positions[idx + 1];
          const vz = tube.positions[idx + 2];
          sx += vx; sy += vy; sz += vz;
          if (vy < minRingVertY) minRingVertY = vy;
        }
        centers.push({ x: sx / tube.sides, y: sy / tube.sides, z: sz / tube.sides });
      }

      // Endpoint preservation
      const pStart = tube.curve.getPointAt(0);
      const pEnd = tube.curve.getPointAt(1);
      const startErr = Math.hypot(centers[0].x - pStart.x, centers[0].y - pStart.y, centers[0].z - pStart.z);
      const endErr = Math.hypot(centers[ringCount - 1].x - pEnd.x, centers[ringCount - 1].y - pEnd.y, centers[ringCount - 1].z - pEnd.z);
      assert.ok(startErr < 1e-4, `tube ${tube.owner} start endpoint error=${startErr} must be < 1e-4 WU`);
      assert.ok(endErr < 1e-4, `tube ${tube.owner} end endpoint error=${endErr} must be < 1e-4 WU`);

      // Dense 3D chord error against exact CatmullRomCurve3 + vertical clearance check
      const denseN = 400;
      let tubeMaxErr = 0;
      let exactMinY = Infinity;
      for (let i = 0; i <= denseN; i++) {
        const p = tube.curve.getPointAt(i / denseN);
        if (p.y < exactMinY) exactMinY = p.y;
        let best = Infinity;
        for (let k = 0; k < ringCount - 1; k++) {
          const d = pointToSegmentDist(p, centers[k], centers[k + 1]);
          if (d < best) best = d;
        }
        if (best > tubeMaxErr) tubeMaxErr = best;
      }
      if (tubeMaxErr > globalMaxChordErr) globalMaxChordErr = tubeMaxErr;
      assert.ok(tubeMaxErr < 0.010, `tube ${tube.owner} max 3D chord error=${tubeMaxErr.toFixed(6)} WU must be < 0.010 WU`);

      // Clearance non-penetration: adaptive tube surface must not sag below exact curve clearance minus tolerance
      const exactMinSurfaceY = exactMinY - tube.radius;
      assert.ok(
        minRingVertY >= exactMinSurfaceY - 0.010,
        `tube ${tube.owner} lowest surface Y=${minRingVertY.toFixed(4)} penetrated clearance floor ${(exactMinSurfaceY - 0.010).toFixed(4)}`
      );
    }

    assert.ok(globalMaxChordErr < 0.010, `global max 3D chord error=${globalMaxChordErr} must be < 0.010 WU`);
    assert.ok(seenOwners.size > 0, 'captured Tidewater tubes must belong to named art owners');
  } finally {
    art.dispose();
  }
});

test('Kelpline isolation: unaffected by Tidewater-only dedup or adaptive tubes and matches baseline counts', async () => {
  const { THREE, MAP3_LAYOUTS, createMap3Art, capturedTubes } = await loadInkwaveModules({ captureTubes: true });
  const stage = MAP3_LAYOUTS.kelpline;

  const expectedMetal = {
    high: { vertices: 176662, triangles: 102412, indexType: 'Uint32Array' },
    low: { triangles: 100132, indexType: 'Uint32Array' },
  };

  for (const quality of ['high', 'low']) {
    capturedTubes.length = 0;
    const scene = new THREE.Scene();
    const art = createMap3Art(scene, { layout: stage }, { quality, time: 'day', castShadow: true });
    try {
      assert.ok(art.stats.draws <= 8, `kelpline ${quality} draws=${art.stats.draws} must be <= 8`);
      assert.ok(art.stats.triangles <= 175000, `kelpline ${quality} triangles=${art.stats.triangles} must stay within existing cap`);
      assert.ok(art.stats.parts > 0, `kelpline ${quality} must build art parts`);

      // Every Kelpline tube must keep standard uniform TubeGeometry segmentation: Math.max(8, points.length * 3)
      for (const tube of capturedTubes) {
        assert.equal(tube.stageId, 'kelpline');
        const expectedSegs = Math.max(8, tube.points.length * 3);
        const expectedVerts = (expectedSegs + 1) * (tube.sides + 1);
        assert.equal(
          tube.vertCount,
          expectedVerts,
          `kelpline tube (${tube.owner}) must retain standard uniform segments=${expectedSegs} (not Tidewater adaptive)`
        );
      }

      // Non-vacuous isolation check: Kelpline metal mesh must retain exact un-deduped baseline geometry
      const metalMesh = art.group.children.find((c) => c.name === 'map3:kelpline:metal');
      assert.ok(metalMesh, `kelpline ${quality} must contain map3:kelpline:metal`);
      const metalStats = inspectGeometryIntegrity(metalMesh.geometry);
      assert.ok(
        metalStats.duplicateVertices > 0,
        `kelpline ${quality} metal must remain untouched by Tidewater-only dedupCompactGeometry`
      );
      if (expectedMetal[quality].vertices) {
        assert.equal(metalStats.vertices, expectedMetal[quality].vertices);
      }
      assert.equal(metalStats.triangles, expectedMetal[quality].triangles);
      assert.equal(metalStats.indexArrayType, expectedMetal[quality].indexType);
    } finally {
      art.dispose();
    }
  }
});

test('Edge-case guards: degenerate curves return null and extra-attribute geometries are skipped safely', async () => {
  const { THREE, internals } = await loadInkwaveModules({ exposeInternals: true });
  const { dedupCompactGeometry, buildAdaptiveTubeGeometry } = internals;

  // Coincident control points (zero-length curve) must return null rather than exploding to 256 segs / zero normals
  const degenerateCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(1, 2, 3), new THREE.Vector3(1, 2, 3)]);
  assert.equal(buildAdaptiveTubeGeometry(degenerateCurve, 0.05, 6), null);
  assert.equal(buildAdaptiveTubeGeometry(degenerateCurve, 0, 6), null);

  // Extra attribute (uv1) must cause dedupCompactGeometry to bail out without desynchronizing buffer lengths
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const count = geo.attributes.position.count;
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  dedupCompactGeometry(geo);
  assert.equal(geo.attributes.position.count, count);
  assert.equal(geo.attributes.uv1.count, count);
  geo.dispose();
});

test('Production build adapter compatibility: adapted map3-art.js executes cleanly on all 15 Tidewater spatial submeshes', async () => {
  const { THREE, MAP3_LAYOUTS, createMap3Art } = await loadInkwaveModules({ adaptMap3Art: true });
  const stage = MAP3_LAYOUTS.tidewater;
  const scene = new THREE.Scene();
  const art = createMap3Art(scene, { layout: stage }, { quality: 'high', time: 'day', castShadow: true });
  try {
    assert.equal(art.stats.draws, 15, `adapted Tidewater high build should produce 15 spatially partitioned meshes, got ${art.stats.draws}`);
    assert.ok(art.stats.triangles < 150000, `adapted Tidewater triangles=${art.stats.triangles} must be < 150,000`);
    for (const child of art.group.children) {
      if (!child.isMesh) continue;
      const stats = inspectGeometryIntegrity(child.geometry);
      assert.ok(stats.triangles > 0, `${child.name} must have > 0 triangles`);
      assert.equal(stats.duplicateVertices, 0, `${child.name} must have 0 duplicate vertices after adaptation`);
      assert.equal(stats.unreferencedVertices, 0, `${child.name} must have 0 unreferenced vertices after adaptation`);
      assert.equal(stats.duplicateIndexTriangles, 0, `${child.name} must have 0 degenerate triangles`);
      assert.equal(stats.zeroAreaTriangles, 0, `${child.name} must have 0 zero-area triangles`);
      if (stats.vertices <= 65535) {
        assert.equal(stats.indexArrayType, 'Uint16Array', `${child.name} (verts=${stats.vertices}) must downgrade to Uint16Array`);
      }
      assert.ok(child.geometry.boundingSphere && child.geometry.boundingSphere.radius > 0, `${child.name} must have valid boundingSphere`);
    }
  } finally {
    art.dispose();
  }
});
