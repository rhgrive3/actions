// Optional integration test with hydrated native-prebuilt/airport from 5543770
// and meshoptimizer@1.3.0. See tools/experimental/optimize-display-mesh-v9.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { emitPrebuiltEeltailV9 } from '../tools/experimental/emit-prebuilt-eeltail-v9.mjs';

const baseDir = process.env.INKWAVE_AIRPORT_BASE;
const tool = fileURLToPath(new URL('../tools/experimental/optimize-display-mesh-v9.mjs', import.meta.url));
const sha = data => createHash('sha256').update(data).digest('hex');

test('Airport static pass changes only four reviewed display meshes', {
  skip: !baseDir && 'Set INKWAVE_AIRPORT_BASE to the hydrated base stage directory',
}, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airport-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const v9Dir = path.join(dir, 'v9'), outDir = path.join(dir, 'airport');
  const run = (input, output) => spawnSync(process.execPath, [tool, '--airport-static',
    '--stage-dir', input, '--out-dir', output], { encoding: 'utf8' });
  const result = run(baseDir, v9Dir);
  assert.equal(result.status, 0, result.stderr);
  emitPrebuiltEeltailV9({ baseDir, v9Dir, outDir });

  function load(root) {
    const stage = JSON.parse(fs.readFileSync(path.join(root, 'stage.json')));
    const data = {};
    for (const [name, array] of Object.entries(stage.arrays)) {
      data[name] = Buffer.concat(array.chunks.map(chunk => {
        const bytes = fs.readFileSync(path.join(root, chunk.file));
        assert.equal(bytes.length, chunk.bytes);
        assert.equal(sha(bytes), chunk.sha256);
        return bytes;
      }));
    }
    return { stage, data };
  }
  const before = load(baseDir), after = load(outDir);
  assert.deepEqual(before.stage.converter, after.stage.converter);
  assert.equal(after.stage.manifest.geometry.bakedDedup, true);
  const beforeTriangles = before.stage.manifest.geometry.triangles;
  const afterTriangles = after.stage.manifest.geometry.triangles;
  assert.ok(afterTriangles > 0 && afterTriangles < beforeTriangles);
  assert.equal(beforeTriangles, before.data.indices.byteLength / 12);
  assert.equal(afterTriangles, after.data.indices.byteLength / 12);
  for (const key of Object.keys(before.data)) {
    if (key !== 'indices' && key !== 'vertices') assert.ok(before.data[key].equals(after.data[key]), key);
  }
  const reviewed = [
    'Fld_Propeller00_HihgeB_low3_1__SideFloorParts00',
    'Fld_Propeller00_Prop_ConstructionSandbag_0_10__SandbagRubberMat',
    'Fld_Propeller00_Prop_Ruins03FireproofMortar_0_10__FireproofMortar',
    'Fld_Propeller00_sandBag01_low10_1__Props03',
  ];
  const changes = [];
  let removedIndices = 0;
  const part = (src, obj, kind) => kind === 'vertices'
    ? src.data.vertices.subarray(obj.vo * 32, (obj.vo + obj.vc) * 32)
    : src.data.indices.subarray(obj.io * 4, (obj.io + obj.ic) * 4);
  assert.equal(after.stage.manifest.objects.length, before.stage.manifest.objects.length);
  before.stage.manifest.objects.forEach((old, i) => {
    const next = after.stage.manifest.objects[i];
    assert.equal(old.name, next.name);
    assert.equal(old.material, next.material);
    if (old.ic !== next.ic) {
      assert.ok(next.ic > 0 && next.ic < old.ic, old.name);
      changes.push(old.name);
      removedIndices += old.ic - next.ic;
    } else {
      for (const key of ['vertices', 'indices']) assert.ok(part(before, old, key).equals(part(after, next, key)), old.name);
    }
  });
  assert.deepEqual(changes.sort(), reviewed.sort());
  assert.equal(removedIndices / 3, beforeTriangles - afterTriangles);

  const rejectedDir = path.join(dir, 'rejected-v9');
  const rejection = run(outDir, rejectedDir);
  assert.ifError(rejection.error);
  assert.equal(rejection.signal, null);
  assert.ok(Number.isInteger(rejection.status) && rejection.status > 0, 'reject a second optimization pass');
  assert.equal(fs.existsSync(rejectedDir), false, 'rejection must not write an output directory');
});
