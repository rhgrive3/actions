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

test('convertCaterrrGLB splits quantized paintCharts buckets whose vertices exceed 0.005m plane error', () => {
  // Construct two triangles in the same object and same 8m centroid cell around x=80m.
  // Triangle 0 lies on y=0 (normal (0,1,0), distance=0).
  // Triangle 1 is tilted by ~0.00008 rad around Z so nx ~= -0.00008 (rounds to 0 in roundEven(nx*10000))
  // and passes through (80, 0.0064, 0) so distance = 80*(-0.00008) + 0.0064*1 ~= 0 (same k4=0!).
  // Standard paintCharts buckets both together and throws maxError (~0.0064) > 0.005.
  const glb = buildSyntheticGLB((g, bin) => {
    const posOff = g.bufferViews[0].byteOffset;
    const normOff = g.bufferViews[1].byteOffset;
    const idxOff = g.bufferViews[3].byteOffset;
    // Triangle 0: (80, 0, 0), (80, 0, 2), (82, 0, 0)
    // Triangle 1: (80, 0.0064, 2), (82, 0.00656, 2), (82, 0.00656, 0) -> slope dy/dx = 0.00008
    // Wait: make 6 vertices by using 2 separate triangles in mesh 0? buildSyntheticGLB has 4 verts in mesh 0.
    // Even simpler: use 4 vertices:
    // v0=(80, 0, 0), v1=(82, 0, 0), v2=(80, 0, 2) -> flat tri0 on y=0, n=(0,1,0), d=0
    // v3=(82, 0.00656, 2) -> tri1=(v1? no, needs own height). Let's check:
    // v0=(80, 0, 0), v1=(80, 0, 2), v2=(82, 0, 0), v3=(82, 0.0064, 2)
    // Tri0 = (v0, v1, v2): y=0 everywhere, n=(0,1,0), d=0.
    // Tri1 = (v2, v1, v3): edge v2->v1=(-2,0,2), v2->v3=(0,0.0064,2) => n = cross((-2,0,2),(0,0.0064,2))
    // That has too large a slope (0.0032). Instead, make a wide triangle spanning x=0..80!
    // v0=(0, 0, 0), v1=(0, 0, 4), v2=(80, 0, 0), v3=(80, 0.0064, 4) -> wait slope is 0.0064/4 = 0.0016.
    // If v0=(0, 0, 0), v1=(0, 0, 80), v2=(80, 0, 0), v3=(80, 0.0064, 80):
    // Tri0 = (v0, v1, v2): y=0, n=(0,1,0), d=0, centroid=(26.67, 0, 26.67) -> cell (3,0,3).
    // Tri1 = (v2, v1, v3): normal = normalize(cross((-80,0,80), (0,0.0064,80))) = normalize((-0.512, 6400, -0.512))
    // nx = -0.00008, ny = 1, nz = -0.00008! Both round to 0 in roundEven(n*10000)!
    // distance of Tri1 at v2=(80,0,0): 80*(-0.00008) = -0.0064 -> k4 = -6 != 0.
    // To make k4 = 0 as well, shift Tri1? No, just put v0=(-80,0,0), v1=(-80,0,80), v2=(0,0,0), v3=(0,0.0064,80)!
    // Wait: Tri0=(v0,v1,v2): y=0, n=(0,1,0), d=0, centroid=(-53.33, 0, 26.67) -> cell (-7,0,3).
    // Tri1=(v2,v1,v3): v2=(0,0,0), v1=(-80,0,80), v3=(0,0.0064,80).
    // centroid=(-26.67, 0, 53.33) -> different cell!
    // To have SAME 8m cell AND k4=0: shift both so centroids are within 1m of each other!
    // Tri0=(v0,v1,v2) with v0=(0,0,0), v1=(0,0,100), v2=(100,0,0) -> centroid=(33.3,0,33.3), cell=(4,0,4), d=0, n=(0,1,0).
    // Wait: Tri1=(v0,v2,v3) with v0=(0,0,0), v2=(100,0,0), v3=(0,0.0064,100) ->
    // centroid=(33.3, 0.002, 33.3) -> SAME cell=(4,0,4)!
    // Tri1 normal = normalize(cross((100,0,0), (0,0.0064,100))) = (0, 1, -0.000064)!
    // Wait: roundEven(-0.000064 * 10000) = roundEven(-0.64) = -1. Use 0.0049? No, use 120m span:
    // v0=(0,0,0), v1=(0,0,120), v2=(120,0,0), v3=(0,0.0058,120):
    // nz = -0.0058/120 = -0.00004833 -> roundEven(-0.4833) = 0!!
    // distance at v0=(0,0,0): d = 0 -> k4 = 0!!
    // centroid of Tri0 = (40,0,40) -> cell=(5,0,5); centroid of Tri1 = (40,0.0019,40) -> cell=(5,0,5)!!
    // plane error of v3 against Tri0 plane y=0 is 0.0058 > 0.005!!
    const pts = [
      0, 0, 0,
      0, 0, 120,
      120, 0, 0,
      0, 0.0058, 120,
    ];
    for (let i = 0; i < pts.length; i++) bin.writeFloatLE(pts[i], posOff + i * 4);
    for (let i = 0; i < 4; i++) {
      bin.writeFloatLE(0, normOff + i * 12);
      bin.writeFloatLE(1, normOff + i * 12 + 4);
      bin.writeFloatLE(0, normOff + i * 12 + 8);
    }
    [0, 1, 2, 0, 3, 2].forEach((idx, k) => bin.writeUInt16LE(idx, idxOff + k * 2));
  });
  const res = convertCaterrrGLB(glb, synthetic);
  assert.ok(res.data.manifest.chartMaxPlaneError < 0.005, `expected < 0.005, got ${res.data.manifest.chartMaxPlaneError}`);
  assert.ok(res.data.manifest.faces.length >= 2, 'expected split into >= 2 paint faces');
  assert.ok(res.data.triangleFace.every(f => f >= 0), 'every paintable triangle must remain assigned to a face');
});

test('failed replacement preserves every previous file and a successful retry replaces the directory', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trial-replace-'));
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  const data = convertCaterrrGLB(buildSyntheticGLB(), synthetic);
  const {stageDir} = writeMinimalPrebuilt(tmp, synthetic, data);
  fs.writeFileSync(path.join(stageDir, 'obsolete.bin'), 'old');
  const snapshot = () => fs.readdirSync(stageDir).sort().map(f => [f, fs.readFileSync(path.join(stageDir, f))]);
  const before = snapshot();
  const invalid = {...data, data:{...data.data, extra:BigInt(1)}};
  assert.throws(() => writeMinimalPrebuilt(tmp, synthetic, invalid, {overwrite:true}), /BigInt/);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(fs.readdirSync(tmp), [synthetic.id]);
  writeMinimalPrebuilt(tmp, synthetic, data, {overwrite:true});
  assert.equal(fs.existsSync(path.join(stageDir, 'obsolete.bin')), false);
  assert.deepEqual(fs.readdirSync(tmp), [synthetic.id]);
});

test('trial output cannot overwrite production or put raw textures in the LFS tree', () => {
  const production = fileURLToPath(new URL('../../../native-prebuilt/', import.meta.url));
  const data = convertCaterrrGLB(buildSyntheticGLB(), synthetic);
  for (const dir of [production, path.join(production, 'mako'), path.join(production, 'packs'),
    path.join(production, 'caterrr', 'mako')]) {
    assert.throws(() => writeMinimalPrebuilt(dir, synthetic, data, {overwrite:true}), /cannot replace production/);
  }
  assert.throws(() => writeMinimalPrebuilt(path.join(production, 'caterrr'), synthetic, data,
    {extractTextures:true}), /Raw textures/);
});

test('offline trial audit verifies hashed bytes and recomputes the mask even after rehashing', async t => {
  const {auditTrial} = await import('../tools/audit-caterrr-prebuilt.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trial-audit-'));
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  const glb = buildSyntheticGLB();
  const pin = {...synthetic, caterrrSource:synthetic.internal,
    glbSha256:createHash('sha256').update(glb).digest('hex'), glbBytes:glb.length};
  const {stageDir, stageJsonPath, record} = writeMinimalPrebuilt(tmp, pin, convertCaterrrGLB(glb, pin));
  assert.ok(auditTrial(tmp, pin).cells > 0);
  const chunk = record.arrays.mask.chunks[0], file = path.join(stageDir, chunk.file);
  const buf = fs.readFileSync(file);
  buf[0] ^= 1;
  fs.writeFileSync(file, buf);
  assert.throws(() => auditTrial(tmp, pin), /mask\.0\.bin/);
  chunk.sha256 = createHash('sha256').update(buf).digest('hex');
  fs.writeFileSync(stageJsonPath, JSON.stringify(record));
  assert.throws(() => auditTrial(tmp, pin), /Rebuild mismatch: mask/);
});

test('trial table packing preserves every slice and rejects inconsistent offsets', async t => {
  const {auditTrial} = await import('../tools/audit-caterrr-prebuilt.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trial-pack-'));
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  const glb = buildSyntheticGLB();
  const pin = {...synthetic, caterrrSource:synthetic.internal,
    glbSha256:createHash('sha256').update(glb).digest('hex'), glbBytes:glb.length};
  const input = convertCaterrrGLB(glb, pin);
  const before = writeMinimalPrebuilt(tmp, pin, input);
  const stats = auditTrial(tmp, pin);
  const {stageJsonPath, record} = writeMinimalPrebuilt(tmp, pin, input, {overwrite:true, packTables:true});
  assert.equal(record.schema, 'inkwave-caterrr-glb-prep-v2');
  assert.deepEqual(auditTrial(tmp, pin), stats);
  for (const [key, spec] of Object.entries(before.record.arrays)) {
    assert.deepEqual(record.arrays[key].chunks.map(c => c.sha256), spec.chunks.map(c => c.sha256));
  }
  record.arrays.order.chunks[0].offset += 4;
  fs.writeFileSync(stageJsonPath, JSON.stringify(record));
  assert.throws(() => auditTrial(tmp, pin), /order/);
});

test('long arena floors retain paint and support without admitting unrelated horizon meshes', async t => {
  const {auditTrial} = await import('../tools/audit-caterrr-prebuilt.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trial-decks-'));
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  for (const [id, root, leaf, scale, translation] of [
    ['hammerhead','Fld_Kaisou04_123','ConcreteFloorA_08_1__FloorA',[1,1,104],[0,0,-104]],
    ['urchin','Fld_Crank02_123','Asphalt_1__AsphaltBace',[103.5,1,1],[-103.5,0,0]],
  ]) {
    const glb = buildSyntheticGLB(g => {
      g.nodes[0].name = root;
      Object.assign(g.nodes[1], {name:leaf, scale, translation});
    });
    const pin = {id, internal:root, caterrrSource:root, glbBytes:glb.length,
      glbSha256:createHash('sha256').update(glb).digest('hex')};
    const data = convertCaterrrGLB(glb, pin);
    const [floor, horizon] = data.data.manifest.objects;
    assert.ok(floor.collidable && floor.paintable && !floor.background);
    assert.ok(horizon.background && !horizon.collidable);
    writeMinimalPrebuilt(tmp, pin, data, {packTables:true});
    const pads = id === 'hammerhead' ? [[1,0,-94],[1,0,94]] : [[90,0,1],[-90,0,1]];
    assert.equal(auditTrial(tmp, pin, pads).spawnProbes, 2);
    assert.throws(() => auditTrial(tmp, pin, [[0,25,0]]), /Missing paintable support/);
  }
});

test('Wahoo static deck and bridges support players without turning lift decor into floors', () => {
  for (const [id, actor, material, collidable, paintable] of [
    ['wahoo', 'CircleFloorMove', 'GroundRotationPlate', true, true],
    ['wahoo', 'BridgeMoveA', 'PassageFramePlate', true, true],
    ['wahoo', 'BridgeMoveB', 'EdgePartsSet_np', true, false],
    ['wahoo', 'BridgeMoveA', 'GraffitiPaintedSet', false, false],
    ['wahoo', 'SignboardA', 'SignboardBody', false, false],
    ['airport', 'CircleFloorMove', 'GroundRotationPlate', false, false],
  ]) {
    const root = 'Lft_Carousel' + actor + '_123';
    const glb = buildSyntheticGLB(g => {
      g.nodes[0].name = root + '.001';
      g.nodes[1].name = 'deck__' + material;
      g.materials.push({...g.materials[0], name:material + '.001'});
      g.meshes.push({primitives:[{...g.meshes[0].primitives[0], material:1}]});
      g.nodes[1].mesh = 1;
    });
    const [o] = convertCaterrrGLB(glb, {id}).data.manifest.objects;
    assert.equal(o.name, root + '__deck__' + material);
    assert.equal(o.collidable, collidable);
    assert.equal(o.paintable, paintable);
  }
});

test('full caterrr records have their own GLB identity and two bounded local spawns', async () => {
  const {resolveStageMetadata, buildProductionRecord, caterrrStageIntegrity} =
    await import('../tools/caterrr-ktx2-pack.mjs');
  const catalog = loadCaterrrCatalog();
  for (const pin of catalog.stages) {
    const meta = resolveStageMetadata(pin);
    const m = {id:pin.id, sourceSha256:pin.glbSha256, sourceBytes:pin.glbBytes};
    const record = buildProductionRecord(meta, m, {}, {});
    assert.equal(record.sourceSha256, pin.glbSha256);
    assert.equal(record.sourceCommit, catalog.commit);
    assert.notEqual(record.stageIntegritySha256, caterrrStageIntegrity({...meta, spawnPads:[]}));
    assert.throws(() => buildProductionRecord(meta, {...m, sourceBytes:0}, {}, {}), /Invalid caterrr/);
    assert.equal(meta.spawnPads.length, 2);
    const b = meta.bounds;
    for (const [x,y,z] of meta.spawnPads) {
      assert.ok(x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && Number.isFinite(y), pin.id);
    }
  }
});

test('KTX2 output checks the target before encoding or writing shared packs', async t => {
  const {encodeKtx2ForStage} = await import('../tools/caterrr-ktx2-pack.mjs');
  const production = fileURLToPath(new URL('../../../native-prebuilt/', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caterrr-path-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const link = path.join(dir, 'link');
  fs.symlinkSync(production, link, 'dir');
  for (const p of [production, link, path.join(link, 'unexpected')]) {
    await assert.rejects(encodeKtx2ForStage(p, 'synthetic', {}, []), /cannot replace production/);
  }
});

test('full audit rejects missing texture variants, corrupt packs and invalid KTX2 payloads', async t => {
  const {auditKtx2} = await import('../tools/audit-caterrr-prebuilt.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caterrr-pack-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  fs.mkdirSync(path.join(dir, 'packs'));
  const bytes = Buffer.alloc(160);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const file = 'packs/' + sha256.slice(0,32) + '.bin';
  const m = {objects:[{active:true, material:'m'}], materials:{m:{albedo:'a'}}, textureIntegrity:{a:{}},
    prebuiltTextures:{}, prebuiltTexturePacks:[{group:'color',file,sha256,bytes:bytes.length}]};
  fs.writeFileSync(path.join(dir, file), bytes);
  assert.throws(() => auditKtx2(dir, m), /a albedo/);
  m.prebuiltTextures.a = {albedo:{pack:file, offset:0, bytes:bytes.length, sha256}};
  assert.throws(() => auditKtx2(dir, m), /ab4b5458203230bb0d0a1a0a/);
  bytes[0]++;
  fs.writeFileSync(path.join(dir, file), bytes);
  assert.throws(() => auditKtx2(dir, m), /packs\//);
});

test('offline trial audit validates all extracted textures and rejects unexpected files', async t => {
  const {auditTrial} = await import('../tools/audit-caterrr-prebuilt.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trial-textures-'));
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  const glb = buildSyntheticGLB();
  const pin = {...synthetic, caterrrSource:synthetic.internal,
    glbSha256:createHash('sha256').update(glb).digest('hex'), glbBytes:glb.length};
  for (const packTables of [false, true]) {
    const data = convertCaterrrGLB(glb, pin);
    const {stageDir} = writeMinimalPrebuilt(tmp, pin, data, {extractTextures:true, packTables, overwrite:true});
    assert.ok(auditTrial(tmp, pin).cells > 0);
    const file = path.join(stageDir, data.usedImages[0].file);
    fs.writeFileSync(file + '.extra', 'unexpected');
    assert.throws(() => auditTrial(tmp, pin), /extra/);
    fs.unlinkSync(file + '.extra');
    const pixels = fs.readFileSync(file);
    pixels[0] ^= 1;
    fs.writeFileSync(file, pixels);
    assert.throws(() => auditTrial(tmp, pin), /textures\//);
    fs.writeFileSync(file, pixels.subarray(1));
    assert.throws(() => auditTrial(tmp, pin), /textures\//);
  }
});

test('static deck elevation translates display, collision, BVH and paint charts exactly once', () => {
  const glb=buildSyntheticGLB();
  const base=convertCaterrrGLB(glb,synthetic).data;
  for(const dy of [3,-10]){
    const current=convertCaterrrGLB(glb,{...synthetic,worldOffsetY:dy}).data;
    for(const [key,stride,yColumns] of [['vertices',8,[1]],['triangles',3,[1]],['nodes',8,[1,4]]]){
      const expected=base[key].map((v,i)=>yColumns.includes(i%stride)?v+dy:v);
      assert.deepEqual(current[key],expected,key);
    }
    for(const key of ['normals','indices','triangleFace','mask','order'])assert.deepEqual(current[key],base[key]);
    for(const list of ['faces','objects']){
      for(const [i,before] of base.manifest[list].entries()){
        const after=current.manifest[list][i];
        for(const attr of ['bounds','origin']){
          if(!before[attr])continue;
          const moved=v=>[v[0],v[1]+dy,v[2]];
          assert.deepEqual(after[attr],attr==='bounds'?before.bounds.map(moved):moved(before.origin));
        }
      }
    }
  }
});

test('archived trials and full comparison records retain source-height pads independently of deployed decks', async () => {
  const {resolveStageMetadata,resolveDeckMetadata,caterrrStageIntegrity}=await import('../tools/caterrr-ktx2-pack.mjs');
  for(const [id,sourceY,deckY] of [['lemuria',3.83,6.83],['mahi',19.58,9.58]]){
    const pin=loadCaterrrCatalog().stages.find(s=>s.id===id);
    const archive=resolveStageMetadata(pin), deck=resolveDeckMetadata(pin);
    assert.equal(archive.worldOffsetY,undefined);
    assert.deepEqual(archive.spawnPads.map(p=>p[1]),[sourceY,sourceY]);
    assert.deepEqual(deck.spawnPads.map(p=>p[1]),[deckY,deckY]);
    assert.notEqual(caterrrStageIntegrity(archive),caterrrStageIntegrity(deck));
    assert.deepEqual(resolveStageMetadata(pin),archive);
  }
});
