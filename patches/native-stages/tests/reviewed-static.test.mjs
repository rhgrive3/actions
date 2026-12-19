// Rebuild the reviewed display buffers from a hydrated pre-change native-prebuilt directory.
// Meshoptimizer 1.3.0 is needed only when INKWAVE_NATIVE_STATIC_BASE is set.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { emitPrebuiltEeltailV9 } from '../tools/experimental/emit-prebuilt-eeltail-v9.mjs';
import { computeNormalCones } from '../tools/experimental/optimize-lossless-prebuilt.mjs';

const root = process.env.INKWAVE_NATIVE_STATIC_BASE;
const tools = new URL('../tools/experimental/', import.meta.url);
const plans = JSON.parse(fs.readFileSync(new URL('reviewed-static.json', tools)));
const tool = fileURLToPath(new URL('optimize-display-mesh-v9.mjs', tools));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function readStage(dir) {
  const stage = JSON.parse(fs.readFileSync(path.join(dir, 'stage.json')));
  const arrays = {};
  for (const [name, info] of Object.entries(stage.arrays)) {
    arrays[name] = Buffer.concat(info.chunks.map(chunk => {
      const bytes = fs.readFileSync(path.join(dir, chunk.file));
      assert.equal(bytes.length, chunk.bytes);
      assert.equal(sha(bytes), chunk.sha256);
      return bytes;
    }));
  }
  const { vertices, indices } = arrays;
  assert.equal(stage.manifest.geometry.triangles, indices.length / 12);
  assert.equal(stage.manifest.geometry.vertices, vertices.length / 32);
  function mesh(name) {
    const o = stage.manifest.objects.find(obj => obj.name === name);
    return {
      o, vb: vertices.subarray(o.vo * 32, (o.vo + o.vc) * 32),
      ib: indices.subarray(o.io * 4, (o.io + o.ic) * 4),
    };
  }
  return { stage, arrays, mesh };
}

// Compare the union of both exports independent of face and vertex ordering.
// Only cyclic rotations are equivalent. Opposite winding stays distinct.
function orientedFaces(stage, names) {
  const faces = new Set();
  for (const name of names) {
    const { vb, ib } = stage.mesh(name);
    const indices = new Uint32Array(ib.buffer, ib.byteOffset, ib.length / 4);
    const cones = computeNormalCones(new Float32Array(vb.buffer, vb.byteOffset, vb.length / 4), indices);
    const vertex = i => vb.toString('base64', 32 * i, 32 * (i + 1)) + ':' + cones[i];
    for (let i = 0; i < indices.length; i += 3) {
      const keys = Array.from(indices.subarray(i, i + 3), vertex);
      const rotations = keys.map((_, j) => keys.slice(j).concat(keys.slice(0, j)).join('|'));
      faces.add(rotations.sort()[0]);
    }
  }
  return faces;
}

for (const [id, plan] of Object.entries(plans)) {
  test('reviewed static geometry: ' + id, { skip: !root }, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-static-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const baseDir = path.join(root, id), v9Dir = path.join(dir, 'v9'), outDir = path.join(dir, id);
    execFileSync(process.execPath, [tool, '--reviewed-static', '--stage-dir', baseDir, '--out-dir', v9Dir]);
    emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir });
    const a = readStage(baseDir), b = readStage(outDir);
    assert.deepEqual(a.stage.converter, b.stage.converter);
    assert.deepEqual(a.stage.manifest.materials, b.stage.manifest.materials);
    assert.equal(a.stage.stageIntegritySha256, b.stage.stageIntegritySha256);
    assert.equal(b.stage.manifest.geometry.bakedDedup, true);
    assert.ok(b.arrays.indices.length < a.arrays.indices.length);
    for (const key of Object.keys(a.arrays)) {
      if (key !== 'vertices' && key !== 'indices') assert.ok(a.arrays[key].equals(b.arrays[key]), key);
    }
    const paired = new Set(plan.duplicates.flat());
    const before = a.stage.manifest.objects, after = b.stage.manifest.objects;
    assert.equal(before.length, after.length);
    before.forEach((o, i) => {
      const next = after[i];
      assert.equal(next.name, o.name);
      assert.equal(next.material, o.material);
      if (paired.has(o.name)) return;
      assert.equal(next.active, o.active);
      if (plan.simplify.includes(o.name)) {
        assert.ok(next.ic > 0 && next.ic < o.ic);
        for (const n of [512, 2048, 4096]) assert.equal(next.ic >= n * 3, o.ic >= n * 3);
      } else {
        const old = a.mesh(o.name), fresh = b.mesh(o.name);
        assert.ok(old.vb.equals(fresh.vb) && old.ib.equals(fresh.ib), o.name);
      }
    });
    for (const [keep, drop] of plan.duplicates) {
      assert.equal(b.mesh(drop).o.active, false);
      assert.equal(b.mesh(drop).ib.length, 0);
      assert.deepEqual(orientedFaces(a, [keep, drop]), orientedFaces(b, [keep]));
    }
  });
}
