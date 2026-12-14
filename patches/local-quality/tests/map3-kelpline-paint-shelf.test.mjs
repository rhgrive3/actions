import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

const api = await fixture({ fullRuntime: true, productionComposition: true, extraExports: `
  export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
  export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
` });
const { G, THREE, MAP_LAYOUTS, map3ArtColliders } = api;
const levelFor = (id, legacy = false) => {
  const base = MAP_LAYOUTS[id], layout = legacy ? { ...base, paintAtlasRetryPacking: false } : base;
  return new api.Level(layout, map3ArtColliders(layout));
};
const pack = (level, size) => {
  const paint = Object.assign(Object.create(api.PaintSystem.prototype), { level, size, pad: 8, retries: 0 });
  const original = paint._tryPack;
  paint._tryPack = function (...args) { if (args[4]) this.retries++; return original.apply(this, args); };
  paint._layout(size === 2048 ? 18 : 30);
  return paint;
};
const atlasDigest = paint => createHash('sha256')
  .update(JSON.stringify(paint.paintFaces.map(f => f.atlas))).digest('hex');

test('Kelpline repack is deterministic, keeps every padded rectangle disjoint, and leaves existing paths unchanged', () => {
  for (const [stage, size] of [['kelpline', 4096], ['tidewater', 2048], ['tidewater', 4096], ['cargo', 2048]]) {
    const previous = pack(levelFor(stage, true), size), chosen = pack(levelFor(stage), size);
    assert.equal(chosen.retries, 0, stage + ' must retain its established packer');
    assert.equal(atlasDigest(chosen), atlasDigest(previous), stage + ' atlas coordinates and density');
  }
  const before = pack(levelFor('kelpline', true), 2048), after = pack(levelFor('kelpline'), 2048);
  assert.ok(before.ppm < 9, 'negative control retains the original shelf failure');
  assert.ok(after.ppm >= 9.2378, 'rebuild preserves the 2K texel density');
  assert.equal(after.retries, 1);
  assert.equal(atlasDigest(after), atlasDigest(pack(levelFor('kelpline'), 2048)));
  const seen = new Uint8Array(2048 * 2048);
  for (const { atlas: r } of after.paintFaces) {
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 2048 && r.y + r.h <= 2048);
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      assert.equal(seen[y*2048+x]++, 0, 'paint rectangle including gutter must remain independent');
    }
  }
});

test('repacked UVs and real splat draw addresses match, while each 2K/4K profile replays the same turf with or without opt-in', () => {
  class Instrumented extends api.PaintSystem {
    _initGPU() {
      this.quads = 0; this.dryMesh = { visible: false }; this._dryU = { uDry: { value: 0 } };
      for (const [key, width] of Object.entries({ aPos: 2, aLocal: 3, aSplat: 4, aStretch: 3, aGrow: 4 }))
        this[key] = new Float32Array(4096 * 4 * width);
    }
    _drawQuads() { this.quads = 0; }
  }
  const choices = [[2048, false], [2048, true], [4096, false], [4096, true]].map(([size, legacy]) => {
    const level = levelFor('kelpline', legacy);
    return { level, paint: new Instrumented(null, level, { atlasSize: size, maxDensity: size === 2048 ? 18 : 30, cell: .25 }) };
  });
  const tag = 'A_boarding_signal_walk';
  const members = new Map([['peer', { id: 'peer' }], ['local', { id: 'local' }]]);
  const cfg = { id: 'kelpline-shelf-replay' };
  const aLevel = choices[0].level;
  const originFace = aLevel.blocks.find(b => b.tag === tag).faces.map(id => aLevel.faces[id]).find(f => f?.n.y > .99);
  const origin = originFace.origin.clone().addScaledVector(originFace.u, originFace.su/2)
    .addScaledVector(originFace.v, originFace.sv/2);
  const sender = new api.NetMatch({ myId: 'peer', hostId: 'peer', _members: members }, cfg);
  const owner = { owner: 'peer', team: 1, nid: 1, alive: true, remote: false };
  sender.byNid.set(1, owner);
  G.time = 0;
  assert.ok(sender.recSplat(origin, .30, 1, { seed: .35, kind: 'shot', face: originFace.id, claimOwner: owner }));
  const data = sender.out[0];
  for (const { level, paint } of choices) {
    G.level = level; G.paint = paint;
    const block = level.blocks.find(b => b.tag === tag);
    const face = block.faces.map(id => level.faces[id]).find(f => f?.n.y > .99);
    const pos = new THREE.Vector3(), rel = new THREE.Vector3();
    const geometry = level.buildGeometry(paint.size, b => b.id === block.id);
    const { position, normal, paintUv } = geometry.attributes;
    let vertices = 0;
    for (let i = 0; i < position.count; i++) if (normal.getY(i) > .999) {
      pos.fromBufferAttribute(position, i); rel.copy(pos).sub(face.origin);
      const u = (face.atlas.x + face.atlas.pad + rel.dot(face.u) * paint.ppm) / paint.size;
      const v = (face.atlas.y + face.atlas.pad + rel.dot(face.v) * paint.ppm) / paint.size;
      assert.ok(Math.abs(u - paintUv.getX(i)) < 1e-6 && Math.abs(v - paintUv.getY(i)) < 1e-6);
      vertices++;
    }
    assert.ok(vertices >= 4, 'terrain geometry maps a live top face');
    geometry.dispose();
    const center = face.origin.clone().addScaledVector(face.u, face.su/2).addScaledVector(face.v, face.sv/2);
    const expected = face.atlas;
    const uv = { u: face.su/2, v: face.sv/2 };
    const hit = paint.splat(center, .24, 0, { seed: .25, kind: 'shot', face: face.id, instant: true });
    assert.ok(hit > 0 && paint.quads > 0);
    for (let i = 0; i < paint.quads * 4; i++) {
      const x = (paint.aPos[i*2] + 1)*paint.size*.5, y = (paint.aPos[i*2+1] + 1)*paint.size*.5;
      assert.ok(x >= expected.x && x < expected.x + expected.w && y >= expected.y && y < expected.y + expected.h,
        'real writer must address the same padded texture tile the geometry reads');
    }
    assert.equal(paint.sample(face.id, uv.u, uv.v), 1, 'local turf claim painted this face');
    const parsed = JSON.parse(JSON.stringify(data));
    parsed._netSeq = data._netSeq;
    parsed._netTick = data._netTick;
    G.time = 0;
    const receiver = new api.NetMatch({ myId: 'local', hostId: 'peer', _members: members }, cfg);
    receiver.byNid.set(1, { ...owner, remote: true });
    G.netm = receiver;
    receiver._peer('peer');
    receiver._play('peer', parsed);
    G.netm = null;
    assert.equal(paint.sample(face.id, uv.u, uv.v), 2, 'real remote replay recolors the same face');
    for (let i = 0; i < 180; i++) { G.time += 1/60; paint.flush(1/60); }
    assert.equal(paint.growing.length, 0, 'compare settled paint, not partial growth');
  }
  const [a2, b2, a4, b4] = choices.map(v => v.paint);
  for (const [a, b] of [[a2, b2], [a4, b4]]) {
    assert.equal(a.turfTotal, b.turfTotal);
    assert.deepEqual(a.dead, b.dead);
    assert.deepEqual(a.grid, b.grid);
    assert.deepEqual(a.coverage(), b.coverage());
  }
  G.netm = null;
});
