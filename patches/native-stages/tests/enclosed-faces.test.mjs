import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepareNativeZFightingPlan } from '../runtime/native-zfighting.mjs';
import { computeNormalCones } from '../tools/experimental/optimize-lossless-prebuilt.mjs';
import { plans, removeEnclosedFaces } from '../tools/experimental/remove-enclosed-faces.mjs';

const root = process.env.INKWAVE_ENCLOSED_BASE;
function load(dir) {
  const stage = JSON.parse(fs.readFileSync(path.join(dir, 'stage.json')));
  const { manifest, arrays } = stage;
  function buffer(name, Type) {
    const info = arrays[name], [chunk] = info.chunks;
    const data = fs.readFileSync(path.join(dir, chunk.file));
    assert.equal(data.length, info.length * Type.BYTES_PER_ELEMENT);
    assert.equal(data.length, chunk.bytes);
    assert.equal(createHash('sha256').update(data).digest('hex'), chunk.sha256);
    return new Type(data.buffer, data.byteOffset, info.length);
  }
  const v = buffer('vertices', Float32Array), i = buffer('indices', Uint32Array);
  assert.equal(v.length, manifest.geometry.vertices * 8);
  assert.equal(i.length, manifest.geometry.triangles * 3);
  const zf = prepareNativeZFightingPlan(manifest, v, i);
  function mesh(o, adjusted) {
    const override = adjusted && zf.overrideByObject.get(o.name);
    return override || { vb: v.subarray(o.vo * 8, (o.vo + o.vc) * 8), ib: i.subarray(o.io, o.io + o.ic) };
  }
  return { stage, manifest, mesh };
}

test('enclosed face selections are nonempty, ordered and pinned', () => {
  for (const { triangles, sha256 } of Object.values(plans)) {
    assert.match(sha256, /^[a-f0-9]{64}$/);
    assert.ok(triangles.length);
    assert.ok(triangles.every((t, i) => Number.isSafeInteger(t) && t > (triangles[i - 1] ?? -1)));
  }
});

test('Airport keeps known gameplay bounds and base display assets out of the enclosure pass', () => {
  assert.equal(plans.airport, undefined);
  // A prior display-only trial accidentally changed collidable cover bounds.
  // Accept both a source checkout with pointers and a hydrated build checkout.
  for (const [file, size, oid, baseSize, baseOid] of [
    ['stage.json', 301514, '0ce6c86d2c25051dee5e10c7cb47f1cb44ec88deb5ff751d79a8651096fc49fb', 262909, '198ced7192d608850b04a7b68d9e033f012dff38b3bebe0c6767bd46017f08e4'],
    ['indices.0.bin', 2127132, '3ac41fbd25a8fb3fb40b039e59791f6564ae51129d36df00314eda84502e8ee7', 1912380, 'c914d7f77a9cf2653c62333044c859e99dc92db0790ed33013d0002179249369'],
    ['vertices.0.bin', 6972864, '19a0935bc24c16a2b6d91fbc195a4e821be7683b43eb71b3c86278c173a1261b', 6185472, '63fc809ffe9ed51eb35e42fda9cf33e823185015e83c02724e5d4e48a51f09fe'],
  ]) {
    const asset = `native-prebuilt/airport/${file}`;
    const repo = new URL('../../../', import.meta.url);
    let data;
    try {
      data = fs.readFileSync(new URL(asset, repo));
    } catch (error) {
      // The patch-test job intentionally excludes native-prebuilt from its
      // working tree. Check the committed LFS pointer without requiring LFS.
      if (error.code !== 'ENOENT') throw error;
      data = execFileSync('git', ['show', `HEAD:${asset}`], { cwd: fileURLToPath(repo) });
    }
    if (data.length < 200) {
      assert.equal(data.toString(), `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${size}\n`, file);
    } else {
      // The placed propellers and cover are appended after the entire original mesh.
      if (file === 'stage.json') {
        const {manifest, extra} = JSON.parse(data);
        assert.equal(extra.placedObjects.base, baseOid);
        const original = manifest.objects.slice(0, 239);
        const bounds = JSON.stringify([manifest.bounds, manifest.spawnPads, original]);
        assert.equal(createHash('sha256').update(bounds).digest('hex'), 'cd5b83341d807f08be1a432bcd665055d87d72325050d394d4d08f70ce8c30ea');
      } else {
        assert.equal(createHash('sha256').update(data.subarray(0, baseSize)).digest('hex'), baseOid);
      }
      assert.equal(data.length, size, file);
      assert.equal(createHash('sha256').update(data).digest('hex'), oid, file);
    }
  }
});

for (const [id, plan] of Object.entries(plans)) {
  test('enclosed faces: ' + id, { skip: !root }, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enclosed-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const base = path.join(root, id), out = path.join(dir, id);
    removeEnclosedFaces(base, out);
    const a = load(base), b = load(out);
    assert.throws(() => removeEnclosedFaces(out, path.join(dir, 'again')), /reviewed stage/);
    assert.equal(a.manifest.geometry.triangles - b.manifest.geometry.triangles, plan.triangles.length);
    assert.equal(a.stage.stageIntegritySha256, b.stage.stageIntegritySha256);
    assert.deepEqual(a.manifest.materials, b.manifest.materials);
    for (const [name, info] of Object.entries(a.stage.arrays)) {
      if (name === 'vertices' || name === 'indices') continue;
      assert.deepEqual(b.stage.arrays[name], info);
      for (const { file } of info.chunks) {
        assert.ok(fs.readFileSync(path.join(base, file)).equals(fs.readFileSync(path.join(out, file))), file);
      }
    }
    const drop = new Set(plan.triangles);
    assert.equal(a.manifest.objects.length, b.manifest.objects.length);
    for (const [idx, o] of a.manifest.objects.entries()) {
      const next = b.manifest.objects[idx];
      const { vo, vc, io, ic } = next;
      assert.deepEqual(next, { ...o, vo, vc, io, ic });
      if (ic === o.ic) {
        assert.deepEqual(a.mesh(o), b.mesh(next));
        continue;
      }
      // Compare every surviving corner in draw order, including runtime depth corrections.
      for (const adjusted of [false, true]) {
        const old = a.mesh(o, adjusted), fresh = b.mesh(next, adjusted);
        const cones = computeNormalCones(old.vb, old.ib), after = computeNormalCones(fresh.vb, fresh.ib);
        const label = id + ' object ' + idx + ' adjusted=' + adjusted;
        assert.equal(old.ib.length, o.ic, label);
        assert.equal(fresh.ib.length, ic, label);
        let k = 0;
        for (let j = 0; j < old.ib.length; j++) {
          if (drop.has(Math.floor((o.io + j) / 3))) continue;
          const u = old.ib[j], v = fresh.ib[k++];
          assert.equal(cones[u], after[v], label);
          for (let f = 0; f < 8; f++) assert.equal(old.vb[u * 8 + f], fresh.vb[v * 8 + f], label);
        }
        assert.equal(k, ic, label);
      }
    }
  });
}
