import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const UPSTREAM = path.join(ROOT, 'inkwave-public');

async function loadMap3Realm() {
  const context = vm.createContext({ console });
  const cache = new Map();
  function load(file) {
    if (file.startsWith(path.join(ROOT, 'src') + path.sep)) {
      file = path.join(UPSTREAM, path.relative(ROOT, file));
    }
    if (cache.has(file)) return cache.get(file);
    const m = new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), { context, identifier: file });
    cache.set(file, m);
    return m;
  }
  const entry = new vm.SourceTextModule(
    `export * as THREE from 'three';
     export { G } from './src/core/ctx.js';
     export { Level } from './src/world/level.js';
     export * from './src/world/stages/map3-art.js';
     export * from './src/world/stages/map3-layout.js';`,
    { context, identifier: path.join(UPSTREAM, 'map3-kelpline-mesh-opt-entry.js') }
  );
  await entry.link((specifier, importer) => load(
    specifier === 'three'
      ? path.join(UPSTREAM, 'vendor/three/build/three.module.js')
      : specifier.startsWith('three/addons/')
        ? path.join(UPSTREAM, 'vendor/three/jsm', specifier.slice('three/addons/'.length))
        : path.resolve(path.dirname(importer.identifier), specifier).replace('/inkwave-public/patches/', '/patches/')
  ));
  await entry.evaluate();
  return entry.namespace;
}

const normZero = (u) => (u === 0x80000000 ? 0 : u);

function vertexBitKey(posU, normU, uvU, colU, i) {
  const i3 = i * 3, i2 = i * 2;
  return [
    normZero(posU[i3]), normZero(posU[i3 + 1]), normZero(posU[i3 + 2]),
    normZero(normU[i3]), normZero(normU[i3 + 1]), normZero(normU[i3 + 2]),
    normZero(uvU[i2]), normZero(uvU[i2 + 1]),
    normZero(colU[i3]), normZero(colU[i3 + 1]), normZero(colU[i3 + 2]),
  ].join(',');
}

function assertCleanKelplineMeshes(art, label) {
  for (const mesh of art.group.children) {
    const g = mesh.geometry;
    const posA = g.attributes.position.array;
    const normA = g.attributes.normal.array;
    const uvA = g.attributes.uv.array;
    const colA = g.attributes.color.array;
    const idxA = g.index.array;
    const vCount = g.attributes.position.count;

    const posU = new Uint32Array(posA.buffer, posA.byteOffset, posA.length);
    const normU = new Uint32Array(normA.buffer, normA.byteOffset, normA.length);
    const uvU = new Uint32Array(uvA.buffer, uvA.byteOffset, uvA.length);
    const colU = new Uint32Array(colA.buffer, colA.byteOffset, colA.length);

    const seenVerts = new Set();
    for (let i = 0; i < vCount; i++) {
      const k = vertexBitKey(posU, normU, uvU, colU, i);
      assert.ok(!seenVerts.has(k), `${label} ${mesh.name}: duplicate exact vertex at index ${i}`);
      seenVerts.add(k);

      const nx = normA[i * 3], ny = normA[i * 3 + 1], nz = normA[i * 3 + 2];
      const nLen = Math.hypot(nx, ny, nz);
      assert.ok(Number.isFinite(nLen) && Math.abs(nLen - 1) < 1e-3, `${label} ${mesh.name}: non-unit normal (${nLen}) at vertex ${i}`);
    }

    const seenTris = new Set();
    for (let i = 0; i < idxA.length; i += 3) {
      const a = idxA[i], b = idxA[i + 1], c = idxA[i + 2];
      assert.ok(a !== b && b !== c && c !== a, `${label} ${mesh.name}: degenerate index triangle at ${i}`);
      const ax = posA[a * 3], ay = posA[a * 3 + 1], az = posA[a * 3 + 2];
      const bx = posA[b * 3] - ax, by = posA[b * 3 + 1] - ay, bz = posA[b * 3 + 2] - az;
      const cx = posA[c * 3] - ax, cy = posA[c * 3 + 1] - ay, cz = posA[c * 3 + 2] - az;
      const fx = by * cz - bz * cy, fy = bz * cx - bx * cz, fz = bx * cy - by * cx;
      const area2 = Math.hypot(fx, fy, fz);
      assert.ok(area2 > 1e-10, `${label} ${mesh.name}: zero-area triangle at ${i}`);

      // Verify outward CCW face winding matches averaged vertex normals.
      const anX = normA[a * 3] + normA[b * 3] + normA[c * 3];
      const anY = normA[a * 3 + 1] + normA[b * 3 + 1] + normA[c * 3 + 1];
      const anZ = normA[a * 3 + 2] + normA[b * 3 + 2] + normA[c * 3 + 2];
      const dot = fx * anX + fy * anY + fz * anZ;
      assert.ok(dot > 0, `${label} ${mesh.name}: inverted triangle winding (dot=${dot}) at ${i}`);

      const triKey = [a, b, c].sort((x, y) => x - y).join(':');
      assert.ok(!seenTris.has(triKey), `${label} ${mesh.name}: exact duplicate triangle ${triKey}`);
      seenTris.add(triKey);
    }

    if (vCount <= 65535) {
      assert.equal(idxA.constructor.name, 'Uint16Array', `${label} ${mesh.name}: expected Uint16Array index for ${vCount} verts`);
    }
  }
}

test('kelpline mesh optimization leaves Tidewater Plaza geometry 100% unchanged', async () => {
  const { THREE, G, MAP3_LAYOUTS, createMap3Art } = await loadMap3Realm();
  G.settings = null;
  const sHigh = new THREE.Scene(), sLow = new THREE.Scene();
  const twHigh = createMap3Art(sHigh, { layout: MAP3_LAYOUTS.tidewater }, { quality: 'high' });
  const twLow = createMap3Art(sLow, { layout: MAP3_LAYOUTS.tidewater }, { quality: 'low' });
  try {
    assert.equal(twHigh.stats.triangles, 146708, 'Tidewater high triangles must remain unchanged');
    assert.equal(twHigh.stats.parts, 7354, 'Tidewater high parts must remain unchanged');
    assert.equal(twHigh.stats.draws, 7, 'Tidewater high draws must remain 7');
    assert.equal(twLow.stats.triangles, 135188, 'Tidewater low triangles must remain unchanged');
    assert.equal(twLow.stats.parts, 6934, 'Tidewater low parts must remain unchanged');
    assert.equal(twLow.stats.draws, 7, 'Tidewater low draws must remain 7');
  } finally {
    twHigh.dispose();
    twLow.dispose();
  }
});

test('kelpline merged meshes have zero exact-duplicate vertices, zero degenerate/duplicate tris, valid unit normals, and outward winding', async () => {
  const { THREE, G, MAP3_LAYOUTS, createMap3Art } = await loadMap3Realm();
  G.settings = null;
  const sceneHigh = new THREE.Scene(), sceneLow = new THREE.Scene();
  const artHigh = createMap3Art(sceneHigh, { layout: MAP3_LAYOUTS.kelpline }, { quality: 'high' });
  const artLow = createMap3Art(sceneLow, { layout: MAP3_LAYOUTS.kelpline }, { quality: 'low' });

  try {
    assert.ok(artHigh.stats.draws <= 8, `Kelpline high draws <= 8 (got ${artHigh.stats.draws})`);
    assert.ok(artLow.stats.draws <= 8, `Kelpline low draws <= 8 (got ${artLow.stats.draws})`);
    assert.ok(artHigh.stats.triangles < 150000, `Kelpline high triangles < 150000 (got ${artHigh.stats.triangles})`);
    assert.ok(artHigh.stats.triangles < 130864, `Kelpline high triangles must improve over 130864 baseline (got ${artHigh.stats.triangles})`);
    assert.ok(artLow.stats.triangles < artHigh.stats.triangles, 'Kelpline low triangles < high triangles');

    assertCleanKelplineMeshes(artHigh, 'raw-high');
    assertCleanKelplineMeshes(artLow, 'raw-low');
  } finally {
    artHigh.dispose();
    artLow.dispose();
  }
});

test('kelpline production-composed spatial-split meshes satisfy exact dedup, outward winding, and Uint16 index bounds', async () => {
  const f = await fixture({
    productionComposition: true,
    extraExports: `
      export { G } from './inkwave-public/src/core/ctx.js';
      export { createMap3Art } from './inkwave-public/src/world/stages/map3-art.js';
      export { MAP3_LAYOUTS } from './inkwave-public/src/world/stages/map3-layout.js';
    `,
  });
  f.G.settings = null;
  const scene = new f.THREE.Scene();
  const art = f.createMap3Art(scene, { layout: f.MAP3_LAYOUTS.kelpline }, { quality: 'high' });
  try {
    assert.ok(art.stats.draws >= 8, `composed spatial-split should produce >= 8 sub-meshes (got ${art.stats.draws})`);
    assert.ok(art.stats.triangles < 130864, `composed Kelpline triangles must improve over 130864 (got ${art.stats.triangles})`);
    assertCleanKelplineMeshes(art, 'composed-high');
  } finally {
    art.dispose();
  }
});

test('kelpline optimization preserves exact colliders, terrain faces, and Level layoutHash', async () => {
  const { Level, MAP3_LAYOUTS, map3ArtColliders } = await loadMap3Realm();
  const layout = MAP3_LAYOUTS.kelpline;
  const colliders = map3ArtColliders(layout);
  const level = new Level(layout, colliders);
  const meta = JSON.parse(fs.readFileSync(path.join(UPSTREAM, 'assets/lightmaps/kelpline.json'), 'utf8'));
  assert.ok(level.layoutLightmap(meta.ppm, meta.size), 'layoutLightmap must succeed');
  assert.equal(level.layoutHash, meta.hash, 'Kelpline Level layoutHash must remain identical to baked AO');
  assert.equal(colliders.length, meta.structuralColliders, 'Kelpline collider count must remain unchanged');
});
