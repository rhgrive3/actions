// Offline only. Input is a hydrated stage at 063b946. Triangle numbers are
// global offsets in that stage's original display index buffer divided by 3.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { computeNormalCones } from './optimize-lossless-prebuilt.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const plans = JSON.parse(fs.readFileSync(new URL('enclosed-faces.json', import.meta.url)));

export function removeEnclosedFaces(base, out) {
  const raw = fs.readFileSync(path.join(base, 'stage.json'));
  const stage = JSON.parse(raw);
  const plan = plans[stage.id];
  assert.equal(sha(raw), plan?.sha256, 'Expected a reviewed stage before removal');
  const { manifest, arrays } = stage;
  function read(chunk) {
    const data = fs.readFileSync(path.join(base, chunk.file));
    assert.equal(sha(data), chunk.sha256, chunk.file);
    return data;
  }
  function load(info, Type) {
    assert.equal(info.chunks.length, 1);
    const bytes = read(info.chunks[0]);
    return new Type(bytes.buffer, bytes.byteOffset, info.length);
  }
  const vertices = load(arrays.vertices, Float32Array);
  const indices = load(arrays.indices, Uint32Array);
  const drop = new Set(plan.triangles);
  assert.equal(drop.size, plan.triangles.length);
  const vb = new Float32Array(vertices.length);
  const ib = new Uint32Array(indices.length);
  let vo = 0, io = 0;
  for (const o of manifest.objects) {
    const v = vertices.subarray(o.vo * 8, (o.vo + o.vc) * 8);
    const i = indices.subarray(o.io, o.io + o.ic);
    const kept = i.filter((_, k) => !drop.has(Math.floor((o.io + k) / 3)));
    o.vo = vo;
    o.io = io;
    if (kept.length === i.length) {
      vb.set(v, vo * 8);
      ib.set(i, io);
      vo += o.vc;
      io += o.ic;
      continue;
    }
    const mat = manifest.materials[o.material];
    assert.ok(o.active && kept.length && !o.ruleLayer && !o.dynamic && !o.animated && !o.movable &&
      !o.inkUnderlayMask && !o.grate && !o.glass && !/_Water$/.test(o.material) &&
      mat.hasAlpha === false && !mat.maps?.opacity, o.name);
    for (const n of [512, 2048, 4096]) assert.equal(kept.length >= n * 3, i.length >= n * 3, o.name);
    const before = computeNormalCones(v, i), after = computeNormalCones(v, kept);
    assert.ok(kept.every(j => before[j] === after[j]), o.name);
    // Preserve vertex order and the original conservative culling bounds.
    const remap = new Uint32Array(o.vc);
    for (const j of kept) remap[j] = 1;
    for (let j = 0; j < remap.length; j++) {
      if (!remap[j]) continue;
      remap[j] = vo - o.vo;
      vb.set(v.subarray(j * 8, j * 8 + 8), vo++ * 8);
    }
    for (const j of kept) ib[io++] = remap[j];
    o.ic = kept.length;
    o.vc = vo - o.vo;
  }
  assert.equal(indices.length - io, drop.size * 3);
  manifest.geometry.vertices = vo;
  manifest.geometry.triangles = io / 3;
  stage.extra.enclosedFaces = { baseStageSha256: plan.sha256, removed: drop.size };
  // Require a fresh directory so a failed or repeated pass cannot replace its input.
  fs.mkdirSync(out);
  for (const [name, info] of Object.entries(arrays)) {
    if (name !== 'vertices' && name !== 'indices') {
      for (const chunk of info.chunks) fs.writeFileSync(path.join(out, chunk.file), read(chunk));
      continue;
    }
    const data = name === 'vertices' ? vb.subarray(0, vo * 8) : ib.subarray(0, io);
    info.length = data.length;
    const chunk = info.chunks[0];
    chunk.bytes = data.byteLength;
    chunk.sha256 = sha(data);
    fs.writeFileSync(path.join(out, chunk.file), data);
  }
  fs.writeFileSync(path.join(out, 'stage.json'), JSON.stringify(stage));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  removeEnclosedFaces(process.argv[2], process.argv[3]);
}
