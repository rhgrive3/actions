import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadCaterrrCatalog,
  caterrrGlbUrl,
  convertCaterrrGLB,
  writeMinimalPrebuilt,
  normalizeCaterrrObjectName,
} from '../tools/caterrr-glb-convert.mjs';
import {nativeStageCatalog} from '../../../scripts/lib/inkwave-native-stages.mjs';

function buildSyntheticGLB(edit) {
  // 1x1 transparent PNG
  const pngBytes = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
  );
  // 4-vertex horizontal floor quad (2x2m)
  const pos = new Float32Array([
    0, 0, 0,
    2, 0, 0,
    2, 0, 2,
    0, 0, 2,
  ]);
  const norm = new Float32Array([
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
  ]);
  const uv = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ]);
  const idx = new Uint16Array([0, 2, 1, 0, 3, 2]);

  const parts = [
    Buffer.from(pos.buffer),
    Buffer.from(norm.buffer),
    Buffer.from(uv.buffer),
    Buffer.from(idx.buffer),
    pngBytes,
  ];
  const offsets = [];
  let cursor = 0;
  for (const p of parts) {
    offsets.push(cursor);
    cursor += p.length;
    const pad = (4 - (cursor % 4)) % 4;
    if (pad) cursor += pad;
  }
  const bin = Buffer.alloc(cursor);
  parts.forEach((p, i) => p.copy(bin, offsets[i]));

  const gltf = {
    asset: {version: '2.0'},
    scene: 0,
    scenes: [{nodes: [0, 2, 4]}],
    nodes: [
      {name: 'Fld_Test00_123.001', children: [1, 5]},
      {name: '_polySurface1__GroundCement.001', mesh: 0},
      {name: 'Lft_FldObj_TestFloor00_456.001', translation: [4, 1, 0], children: [3]},
      {name: '_polySurface2__FloorConcrete.001', mesh: 0},
      {name: 'NpcVsJerry_General_01_789.001', translation: [10, 0, 0], mesh: 0},
      {name: '_farHorizon__OuterGround.001', scale: [200, 1, 200], mesh: 0},
    ],
    meshes: [{
      name: 'QuadMesh',
      primitives: [{
        mode: 4,
        attributes: {POSITION: 0, NORMAL: 1, TEXCOORD_0: 2},
        indices: 3,
        material: 0,
      }],
    }],
    materials: [{
      name: 'GroundCement',
      pbrMetallicRoughness: {baseColorTexture: {index: 0}, baseColorFactor: [1, 1, 1, 1]},
    }],
    textures: [{source: 0}],
    images: [{name: 'GroundCement_Alb', bufferView: 4, mimeType: 'image/png'}],
    bufferViews: [
      {buffer: 0, byteOffset: offsets[0], byteLength: parts[0].length},
      {buffer: 0, byteOffset: offsets[1], byteLength: parts[1].length},
      {buffer: 0, byteOffset: offsets[2], byteLength: parts[2].length},
      {buffer: 0, byteOffset: offsets[3], byteLength: parts[3].length},
      {buffer: 0, byteOffset: offsets[4], byteLength: parts[4].length},
    ],
    accessors: [
      {bufferView: 0, componentType: 5126, count: 4, type: 'VEC3'},
      {bufferView: 1, componentType: 5126, count: 4, type: 'VEC3'},
      {bufferView: 2, componentType: 5126, count: 4, type: 'VEC2'},
      {bufferView: 3, componentType: 5123, count: 6, type: 'SCALAR'},
    ],
    buffers: [{byteLength: bin.length}],
  };

  edit?.(gltf, bin);
  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + bin.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4);

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(bin.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4);

  return Buffer.concat([header, jsonHdr, jsonBuf, binHdr, bin]);
}

test('caterrr-source-catalog covers all 25 INKWAVE stages with valid SHA-256 hashes', () => {
  const catalog = loadCaterrrCatalog();
  const {stages, unavailableStages} = nativeStageCatalog();
  const expectedIds = [...stages, ...unavailableStages].map(s => s.id).sort();

  assert.equal(catalog.schema, 1);
  assert.equal(catalog.repository, 'caterrr/spl3-xiaoyu-resources-pack');
  assert.match(catalog.commit, /^[a-f0-9]{40}$/);
  assert.match(catalog.cdnBase, /^https:\/\//);

  const actualIds = catalog.stages.map(s => s.id).sort();
  assert.deepEqual(actualIds, expectedIds);
  assert.equal(catalog.stages.length, 25);

  for (const s of catalog.stages) {
    assert.match(s.internal, /^Vss_[A-Za-z0-9]+$/);
    assert.match(s.caterrrSource, /^Vss_[A-Za-z0-9]+$/);
    assert.match(s.glb, /^\/library\/v1\/maps-Vss_[A-Za-z0-9]+\/[a-f0-9]{16}\.glb$/);
    assert.ok(Number.isSafeInteger(s.glbBytes) && s.glbBytes > 1000000);
    assert.match(s.glbSha256, /^[a-f0-9]{64}$/);
    assert.ok(caterrrGlbUrl(catalog, s).startsWith('https://'));
  }
});

test('normalizeCaterrrObjectName strips Lft_ prefix on FldObj_ actors', () => {
  assert.equal(
    normalizeCaterrrObjectName('Lft_FldObj_WaveFloor00_1490.001', '_polySurface1__Ground.001'),
    'FldObj_WaveFloor00_1490___polySurface1__Ground'
  );
  assert.equal(
    normalizeCaterrrObjectName('Fld_Wave03_7391.001', '_pCube1__Wall.001'),
    'Fld_Wave03_7391___pCube1__Wall'
  );
});

test('convertCaterrrGLB converts synthetic GLB into collision, BVH, paintCharts, and 16 MiB chunks', () => {
  const glb = buildSyntheticGLB();
  const stageMeta = {id: 'test-stage', internal: 'Vss_Test00', caterrrSource: 'Vss_Test00', name: 'Test'};
  const converted = convertCaterrrGLB(glb, stageMeta, {excludeNpc: true});
  const {data, usedImages} = converted;
  const m = data.manifest;

  assert.equal(m.skippedNpcNodes, 1);
  assert.equal(m.demotedOversizedBg, 1);
  // Display keeps all 3 non-NPC quads (6 tris), collision/paint keeps only the 2 arena quads (4 tris).
  assert.equal(m.geometry.triangles, 6);
  assert.equal(m.geometry.collisionTriangles, 4);
  assert.ok(m.geometry.bvhNodes >= 1);
  assert.ok(m.geometry.paintFaces >= 2);
  assert.ok(m.gridCells > 0);
  assert.equal(usedImages.length, 1);
  assert.match(usedImages[0].sha256, /^[a-f0-9]{64}$/);

  const fldObj = m.objects.find(o => o.name.startsWith('FldObj_TestFloor00'));
  assert.ok(fldObj && fldObj.collidable && fldObj.paintable);
  assert.equal(fldObj.bounds[0][0], 4);
  assert.equal(fldObj.bounds[0][1], 1);

  const horizon = m.objects.find(o => o.name.includes('_farHorizon__OuterGround'));
  assert.ok(horizon && horizon.background && !horizon.collidable && !horizon.paintable);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caterrr-test-'));
  try {
    const {stageJsonPath, record} = writeMinimalPrebuilt(tmpDir, stageMeta, converted, {extractTextures: true});
    assert.ok(fs.existsSync(stageJsonPath));
    assert.equal(record.schema, 'inkwave-caterrr-glb-prep-v1');
    assert.ok(record.arrays.vertices.chunks.length === 1);
    assert.match(record.arrays.vertices.chunks[0].sha256, /^[a-f0-9]{64}$/);
    assert.ok(fs.existsSync(path.join(tmpDir, 'test-stage', usedImages[0].file)));
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

const synthetic = {id: 'test', internal: 'Vss_Test00'};

test('nested rotation, nonuniform scale and reflection preserve normals and winding', () => {
  const glb = buildSyntheticGLB(g => {
    g.nodes[0].children = [1];
    g.nodes[0].translation = [7, 3, 1];
    g.nodes[0].scale = [-2, 4, 3];
    g.nodes[1].rotation = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)];
  });
  const {data: {vertices, indices, normals}} = convertCaterrrGLB(glb, synthetic);
  assert.deepEqual([...vertices.slice(0, 3)], [7, 3, 1]);
  assert.deepEqual([...indices.slice(0, 6)], [0, 1, 2, 0, 2, 3]);
  // The reflected diagonal has tangent (-2, 4, 0) and unit normal (2, 1, 0)/sqrt(5).
  for (const normal of [vertices.subarray(3, 6), normals.subarray(0, 3)]) {
    assert.ok(Math.abs(normal[0] - 2 / Math.sqrt(5)) < 1e-6);
    assert.ok(Math.abs(normal[1] - 1 / Math.sqrt(5)) < 1e-6);
    assert.equal(Math.abs(normal[2]), 0);
  }
});

test('same-name materials retain their roles after Blender numbering and key disambiguation', () => {
  for (const name of ['Ground_np', 'Ground_op', 'Ground_np_cp', 'GroundNoPaint', 'WindowGlass', 'CopperNet', 'Lake_Water']) {
    const glb = buildSyntheticGLB(g => {
      g.materials.push({name}, {name: name + '.001'});
      const primitive = g.meshes[0].primitives[0];
      g.meshes[0].primitives.push({...primitive, material: 1}, {...primitive, material: 2});
    });
    const {objects} = convertCaterrrGLB(glb, synthetic).data.manifest;
    const [base, first, second] = objects;
    assert.equal(base.paintable, true);
    assert.notEqual(first.material, second.material);
    for (const o of [first, second]) {
      assert.ok(o.material.endsWith(name));
      assert.equal(o.paintable, false, name);
      assert.equal(o.collidable, name !== 'Lake_Water');
      assert.equal(o.grate, name === 'CopperNet');
      assert.equal(o.glass, name === 'WindowGlass');
      assert.ok(!o.name.includes('.001'));
    }
  }
});

test('pinned source verification also covers local files and the recorded metadata', t => {
  const bytes = buildSyntheticGLB();
  const pin = {...synthetic, glbBytes: bytes.length, glbSha256: createHash('sha256').update(bytes).digest('hex')};
  const converted = convertCaterrrGLB(bytes, pin);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'native-glb-pin-'));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const file = path.join(tmp, 'test.glb');
  fs.writeFileSync(file, bytes);
  const {record} = writeMinimalPrebuilt(tmp, pin, converted);
  assert.equal(record.glbBytes, bytes.length);
  assert.equal(record.glbSha256, pin.glbSha256);
  assert.throws(() => convertCaterrrGLB(bytes, {...pin, glbBytes: bytes.length + 1}), /Pinned GLB mismatch/);
  const wrong = {...pin, glbSha256: '0'.repeat(64)};
  assert.throws(() => convertCaterrrGLB(bytes, wrong), /Pinned GLB mismatch/);
  assert.throws(() => writeMinimalPrebuilt(tmp, wrong, converted), /Inconsistent GLB/);
  const cli = fileURLToPath(new URL('../tools/caterrr-glb-convert.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'airport', '--glb', file, '--out', tmp], {encoding: 'utf8'});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Pinned GLB mismatch/);
  assert.equal(fs.existsSync(path.join(tmp, 'airport')), false);
});

test('rejects invalid geometry before it reaches collision or paint processing', () => {
  for (const [edit, error] of [
    [g => {g.nodes[1].scale = [1, 0, 1];}, /Singular/],
    [g => {g.bufferViews[0].byteLength -= 4;}, /accessor range/],
    [(g, b) => b.writeFloatLE(NaN, 0), /Non-finite attribute/],
    [(g, b) => b.writeUInt16LE(4, g.bufferViews[3].byteOffset), /Index outside/],
    [g => {g.accessors[3].count = 5;}, /triangle primitive/],
  ]) assert.throws(() => convertCaterrrGLB(buildSyntheticGLB(edit), synthetic), error);
});

test('preparation removes unused vertices, welds complete tuples and rebuilds display bounds only', t => {
  const glb = buildSyntheticGLB((g, bin) => {
    // The second triangle uses a copy of the first. Both index streams remain
    // present in the collision input, while display welding compacts the quad.
    for (const [view, bytes] of [[0, 12], [1, 12], [2, 8]]) {
      const offset = g.bufferViews[view].byteOffset;
      bin.copy(bin, offset + 3 * bytes, offset, offset + bytes);
    }
    const start = g.bufferViews[3].byteOffset;
    [0, 2, 1, 3, 2, 1].forEach((index, k) => bin.writeUInt16LE(index, start + k * 2));
  });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glb-weld-'));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const input = convertCaterrrGLB(glb, synthetic);
  const {record, stageDir, stageJsonPath} = writeMinimalPrebuilt(tmp, synthetic, input);
  assert.deepEqual(record, JSON.parse(fs.readFileSync(stageJsonPath, 'utf8')));
  assert.equal(record.manifest.geometry.bakedDedup, true);
  assert.equal(record.manifest.geometry.vertices, 9);
  assert.equal(record.manifest.geometry.triangles, 3);
  assert.equal(record.manifest.geometry.collisionTriangles, input.data.manifest.geometry.collisionTriangles);
  for (const o of record.manifest.objects) {
    assert.equal(o.vc, 3);
    assert.equal(o.ic, 3);
    assert.ok(o.boundingSphere.radius > 0 && Number.isFinite(o.boundingSphere.radius));
  }
  for (const [key, array] of Object.entries(record.arrays)) {
    const parts = array.chunks.map(chunk => {
      const bytes = fs.readFileSync(path.join(stageDir, chunk.file));
      assert.equal(bytes.length, chunk.bytes);
      assert.ok(bytes.length <= 16 * 1024 * 1024);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), chunk.sha256);
      return bytes;
    });
    if (!['vertices', 'indices'].includes(key) && ArrayBuffer.isView(input.data[key])) {
      const a = input.data[key];
      assert.deepEqual(Buffer.concat(parts), Buffer.from(a.buffer, a.byteOffset, a.byteLength));
    }
  }
  assert.throws(() => writeMinimalPrebuilt(tmp, synthetic, input), {code: 'EEXIST'});
});
