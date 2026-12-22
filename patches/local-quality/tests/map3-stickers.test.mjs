import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

const api = fixture({ productionComposition: true, fullRuntime: true, extraExports: `
  export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
  export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
  export { drawTidewaterStickers } from './inkwave-public/src/world/stages/tidewater/map3-stickers.js';
  export { drawKelplineStickers, kelplineStripPlacements } from './inkwave-public/src/world/stages/kelpline/map3-stickers.js';
` });

test('MAP3 artwork is assigned only to its paired real inkable surfaces and stays within every face', async () => {
  const { Level, Physics, Hit, MAP_LAYOUTS, map3ArtColliders, drawTidewaterStickers, drawKelplineStickers, kelplineStripPlacements } = await api;
  // Canvas artwork is sampled on the real browser; this verifies the atlas
  // table and authored placement against the runtime faces without a GPU.
  const ctx = new Proxy({}, {get: () => () => {}});
  const region = { x:0, y:1040, w:2048, h:240 };
  const seenIds = new Map();
  for (const [id, draw, max] of [
    ['tidewater', drawTidewaterStickers, 11], ['kelpline',drawKelplineStickers, 11],
  ]) {
    const layout = MAP_LAYOUTS[id], level = new Level(layout, map3ArtColliders(layout));
    const physics = new Physics(level), rows = draw(ctx, region);
    for (const [a,row] of rows.entries()) {
      assert.ok(row.x >= 0 && row.x + row.w <= region.w && row.y >= region.y &&
        row.y + row.h <= region.y + region.h && row.w > 150 && row.h > 145);
      for (const prev of rows.slice(0,a)) assert.ok(
        row.x >= prev.x + prev.w || row.x + row.w <= prev.x || row.y >= prev.y + prev.h || row.y + row.h <= prev.y,
        'print atlas rows must not overlap');
      const {place:[u,w,v,h]} = row;
      const mark = id === 'tidewater' && row.id === 11 ? 13 : row.id;
      const faces = level.faces.filter(f => f.mural === mark);
      const expected = id === 'kelpline' ? ({4:4,5:2,6:2,7:2,8:6,9:14,10:6,11:4})[mark]
        : mark === 13 ? 1 : mark === 4 ? 4 : 2;
      assert.equal(faces.length, expected, id + '/' + mark);
      for (const f of faces) {
        if (id === 'kelpline') {
          // A face count alone would let duplicate stickers on the same
          // approach pass. Require the actual half-turn on the opposite deck.
          const centre = q => q.origin.clone().addScaledVector(q.u,u+w/2).addScaledVector(q.v,v+h/2);
          const flip = v => v.set(-v.x,v.y,-v.z);
          const wanted = flip(centre(f)), normal = flip(f.n.clone());
          assert.ok(faces.some(q => q !== f && q.n.dot(normal) > .99999 && centre(q).distanceTo(wanted) < 1e-5),
            'missing paired Kelpline face: ' + level.blocks[f.block].tag + '/' + mark);
        }
        assert.ok(f.paintable && (mark === 13 ? f.turf : f.wall), id + '/' + mark);
        const clear = [.25,.5,.75].flatMap(x => [.25,.5,.75].map(y => {
          const p = f.origin.clone().addScaledVector(f.u,u+w*x).addScaledVector(f.v,v+h*y);
          const hit = physics.raycast(p.addScaledVector(f.n,.65), f.n.clone().negate(), .72, new Hit());
          return hit.hit && hit.face === f.id;
        })).filter(Boolean).length;
        assert.ok(clear >= 6, `${id}/${mark}/${level.blocks[f.block].tag}: print mostly hidden by adjacent terrain (${clear}/9)`);
        assert.ok(u > .10 && u+w < f.su-.10 && v > .10 && v+h < f.sv-.10, id + '/' + mark);
      }
      if (mark === 13) assert.equal(level.blocks[faces[0].block].tag, 'C_basin');
    }
    const ids = Array.from({length:max-3},(_,i) => i+4);
    if (id === 'tidewater') ids.unshift(0,3);
    assert.deepEqual(Array.from(rows, x => x.id).sort((a,b) => a-b), ids);
    seenIds.set(id, level.faces.filter(f => f.mural === 12 || f.mural === 13).map(f => f.mural));
  }
  // The freight wordmark is one whole crop of shared atlas row 3, on wall that
  // the departure ramp does not cover, for both faces of both terraces.
  const layout = MAP_LAYOUTS.kelpline, level = new Level(layout, map3ArtColliders(layout)), physics = new Physics(level);
  assert.equal(kelplineStripPlacements.length, 1);
  const [{ id, x, y, w, h, place: [u, len, v, high] }] = kelplineStripPlacements;
  assert.equal(id, 3); assert.ok(x >= 0 && x + w <= 1024 && y >= 768 && y + h <= 1024);
  assert.ok(Math.abs(w / h - len / high) < .02, 'wordmark keeps its aspect');
  const walls = level.faces.filter(f => f.mural === 3);
  assert.equal(walls.length, 4);
  for (const f of walls) {
    assert.ok(u > .1 && u + len < f.su - .1 && v > .1 && v + high < f.sv - .1);
    for (const a of [0, .25, .5, .75, 1]) for (const c of [0, .5, 1]) {
      const p = f.origin.clone().addScaledVector(f.u, u + len * a).addScaledVector(f.v, v + high * c);
      const hit = physics.raycast(p.addScaledVector(f.n, .65), f.n.clone().negate(), .72, new Hit());
      assert.ok(hit.hit && hit.face === f.id, 'terrain hides the wordmark');
    }
  }
  assert.deepEqual(Array.from(seenIds.get('tidewater')), [13]);
  assert.deepEqual(Array.from(seenIds.get('kelpline')), [12,12]);
});
