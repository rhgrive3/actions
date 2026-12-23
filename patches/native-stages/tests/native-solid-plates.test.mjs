import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';
import { unpackFaces } from '../runtime/prebuilt-format.mjs';
import { restoreSolidPlates, isOpaquePlate } from '../runtime/native-solid-plates.mjs';

// One 1 x 1 m floor quad per object (two triangles), side by side on X.
function stage(objects, materials = {}) {
  const n = objects.length, triangles = new Float32Array(n * 18), normals = new Float32Array(n * 6);
  objects.forEach((o, i) => {
    triangles.set([i, 0, 0, i, 0, 1, i + 1, 0, 1, i, 0, 0, i + 1, 0, 1, i + 1, 0, 0], i * 18);
    normals.set([0, 1, 0, 0, 1, 0], i * 6);
  });
  return { manifest: { objects, materials, faces: [], gridCells: 0 }, triangles, normals, flags: new Uint32Array(n * 2).fill(5),
    objectIds: Uint32Array.from({ length: n * 2 }, (_, i) => i >> 1), triangleFace: new Int32Array(n * 2).fill(-1), mask: new Uint8Array() };
}
const plate = (material, extra = {}) => ({ name: material, material, collidable: true, active: true, grate: true, paintable: false, ...extra });

test('opaque checker plate becomes solid paintable floor; nets, cutouts and _np plate do not', () => {
  const data = stage([plate('Fld_WaffledPlate00'), plate('ChainLink00'), plate('WaffledPlate_np'), plate('WaffledPlate_cut')],
    { WaffledPlate_cut: { maps: { opacity: 'x.png' } } });
  assert.equal(restoreSolidPlates(data), 2);
  const { objects, faces, gridCells } = data.manifest;
  assert.deepEqual([...data.flags], [3, 3, 5, 5, 1, 1, 5, 5], 'collision stays, grate leaves, only the inkable plate gains paint');
  assert.deepEqual(objects.map(o => [o.grate, o.paintable]), [[false, true], [true, false], [false, false], [true, false]]);
  assert.equal(faces.length, 1); assert.deepEqual([...data.triangleFace], [0, 0, -1, -1, -1, -1, -1, -1]);
  assert.equal(gridCells, 16); assert.equal(data.mask.length, 16); assert.ok(data.mask.every(v => v === 1));
  assert.equal(data.manifest.sourceNavigation.wallClimb, true);
  assert.ok(Math.abs(faces[0].area - 1) < 1e-6); assert.deepEqual(faces[0].n, [0, 1, 0]);
  const before = structuredClone({ flags: data.flags, mask: data.mask, faces });
  assert.equal(restoreSolidPlates(data), 0, 'the worker sees corrected data: a second pass is a no-op');
  assert.deepEqual({ flags: data.flags, mask: data.mask, faces: data.manifest.faces }, before);
});

test('a stage without checker plate keeps its arrays by identity', () => {
  const data = stage([plate('ChainLink00')]), { flags, mask, triangleFace } = data;
  assert.equal(isOpaquePlate(data.manifest.objects[0]), false);
  assert.equal(restoreSolidPlates(data), 0);
  assert.equal(data.manifest.sourceNavigation, undefined);
  assert.equal(data.flags, flags); assert.equal(data.mask, mask); assert.equal(data.triangleFace, triangleFace);
});

const DIR = fileURLToPath(new URL('../../../native-prebuilt/scorch', import.meta.url));
const TYPES = { Float32Array, Float64Array, Int32Array, Uint32Array, Uint8Array };
const ready = fs.existsSync(path.join(DIR, 'vertices.0.bin')) && fs.statSync(path.join(DIR, 'vertices.0.bin')).size > 1024;
test('Scorch Gorge: the ramp left of the pad and the central floor hold squids and take ink', { skip: !ready && 'needs git lfs pull' }, async () => {
  const f = await fixture({ fullRuntime: true, extraExports: `
    export { NavGraph } from './inkwave-public/src/game/nav.js';
    export { NativeLevel, NativePhysics } from './patches/native-stages/runtime/engine.mjs';` });
  const record = JSON.parse(fs.readFileSync(path.join(DIR, 'stage.json'), 'utf8')), data = { ...record.extra, manifest: structuredClone(record.manifest) };
  for (const [name, spec] of Object.entries(record.arrays)) {
    const b = Buffer.concat(spec.chunks.map(c => fs.readFileSync(path.join(DIR, c.file))));
    data[name] = new TYPES[spec.type](b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  }
  data.manifest.faces = unpackFaces(data.faceF64, data.faceI32, data.faceTriangleOffsets, data.faceTriangles);
  const level = new f.NativeLevel(data), world = level.triangleWorld, down = new f.THREE.Vector3(0, -1, 0);
  // Both sides of the map, by its half-turn symmetry.
  for (const s of [1, -1]) for (const [x, y, z, name] of [[21.7, 8.5, -50, 'ramp'], [0, 3.5, 0, 'centre']]) {
    const h = world.ray(new f.THREE.Vector3(x * s, y, z * s), down, 6);
    assert.ok(h, `${name}: ground`); assert.equal(world.flags[h.triangle] & 6, 2, `${name}: solid and paintable`);
    assert.ok(data.triangleFace[h.triangle] >= 0, `${name}: has an ink chart`);
  }
  // Bots: every floor a bot can enter leads back to the main route, and the two bases connect.
  f.G.level = level; const physics = f.G.physics = new f.NativePhysics(level), nav = new f.NavGraph(level, physics);
  const out = nav.nodes.map(n => n.nb.map(e => e.to)), back = nav.nodes.map(() => []);
  out.forEach((list, i) => list.forEach(j => back[j].push(i)));
  const reach = (start, edges) => { const seen = new Set([start]), queue = [start]; while (queue.length) for (const j of edges[queue.pop()]) if (!seen.has(j)) { seen.add(j); queue.push(j); } return seen; };
  const [a, b] = nav.nativeSpawnNodeIds.map(id => reach(id, out)), centre = [...a].find(i => nav.nodes[i].y < 1 && b.has(i));
  const toCentre = reach(centre, back), fromCentre = reach(centre, out);
  for (const from of [a, b]) for (const i of from) assert.ok(toCentre.has(i), `node ${i} can reach the centre`);
  assert.ok(fromCentre.size > nav.validIds.length * .8, `the centre is not a one-way pit: ${fromCentre.size}/${nav.validIds.length}`);
});
