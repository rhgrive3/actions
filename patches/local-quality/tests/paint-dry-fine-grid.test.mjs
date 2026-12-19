import test from 'node:test';
import assert from 'node:assert/strict';
import { PaintDryRegions } from '../paint-dry-region-grid.mjs';

const rng = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
// Pixels a tracker's dry geometry covers (full quad, or its rectangles), rows below `top` only.
function coverMask(t) {
  const N = t.size, rows = Math.min(N, Math.ceil((t.top + 1) * 0.5 * N)), mask = new Uint8Array(N * N);
  if (t.full) { for (let y = 0; y < rows; y++) mask.fill(1, y * N, y * N + N); return mask; }
  for (let i = 0; i < t.count; i++) {
    const k = i * 4, x0 = t.rects[k] * t.tile, x1 = t.rects[k + 2] * t.tile;
    const y0 = t.rects[k + 1] * t.tile, y1 = Math.min(rows, t.rects[k + 3] * t.tile);
    for (let y = y0; y < y1; y++) mask.fill(1, y * N + x0, y * N + x1);
  }
  return mask;
}
const area = (mask) => mask.reduce((s, v) => s + v, 0);

test('fine dry cover contains every pixel a live splat can touch and dries less than the original grid', () => {
  for (const options of [{ fine: true }, { fine: true, axis: 128 }]) {
    const random = rng(11);
    for (const size of [512, 2048]) {
      const coarse = new PaintDryRegions(size, 0.83), fine = new PaintDryRegions(size, 0.83, options);
      assert.equal(fine.tile, size / (options.axis ?? 64)); assert.equal(coarse.tile, size / 64);
      const live = [];
      let fineArea = 0, coarseArea = 0;
      for (let pass = 0; pass < 60; pass++) {
        const quads = random() * 40 | 0, pos = new Float32Array(quads * 8);
        for (let q = 0; q < quads; q++) {
          const cx = random() * 2 - 1, cy = random() * 1.8 - 1, w = 0.002 + random() * 0.05, h = 0.002 + random() * 0.05;
          pos.set([cx - w, cy - h, cx + w, cy - h, cx + w, cy + h, cx - w, cy + h], q * 8);
          live.push({ ax: cx - w, bx: cx + w, ay: cy - h, by: cy + h, until: fine.credit + 12 + 255 });
        }
        for (const t of [coarse, fine]) { t.expire(); t.markPositions(pos, quads, t.credit + 12); t.rebuild(); }
        const mask = coverMask(fine), N = size, rows = Math.min(N, Math.ceil((fine.top + 1) * 0.5 * N));
        for (const s of live) {
          if (fine.credit + 12 > s.until) continue; // wetness of that splat is already zero
          const x0 = Math.max(0, Math.floor((s.ax + 1) * 0.5 * N)), x1 = Math.min(N - 1, Math.ceil((s.bx + 1) * 0.5 * N));
          const y0 = Math.max(0, Math.floor((s.ay + 1) * 0.5 * N)), y1 = Math.min(rows - 1, Math.ceil((s.by + 1) * 0.5 * N));
          for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) assert.equal(mask[y * N + x], 1, `size ${size} pass ${pass} pixel ${x},${y}`);
        }
        const fineCover = area(mask), coarseCover = area(coverMask(coarse));
        assert.ok(options.axis || fineCover <= coarseCover, `same tiles never dry more (pass ${pass})`);
        fineArea += fineCover; coarseArea += coarseCover;
        for (const t of [coarse, fine]) t.credit += 12;
      }
      assert.ok(fineArea < coarseArea * (options.axis ? 0.8 : 0.95), `fine ${fineArea} vs coarse ${coarseArea}`);
    }
  }
});

test('fine mode expires on the same credit as the 32 px grid', () => {
  const coarse = new PaintDryRegions(2048, 1), fine = new PaintDryRegions(2048, 1, { fine: true });
  const pos = new Float32Array([-.1, -.1, .1, -.1, .1, .1, -.1, .1]);
  for (const t of [coarse, fine]) { t.markPositions(pos, 1, 12); t.rebuild(); }
  for (let credit = 12; credit <= 12 + 256 + 12; credit += 12) {
    for (const t of [coarse, fine]) { t.credit = credit; t.expire(); t.rebuild(); }
    assert.equal(fine.live > 0, coarse.live > 0, `credit ${credit}`);
  }
  assert.equal(fine.live, 0);
});

test('fine mode keeps scattered splats sparse where the 32 px grid fell back to the full atlas', () => {
  const random = rng(5), coarse = new PaintDryRegions(2048, 1), fine = new PaintDryRegions(2048, 1, { fine: true });
  // 800 small splats scattered uniformly (harsher than a match, where ink clusters).
  const quads = 800, pos = new Float32Array(quads * 8);
  for (let q = 0; q < quads; q++) {
    const cx = random() * 1.9 - .95, cy = random() * 1.9 - .95, r = 0.004 + random() * 0.01;
    pos.set([cx - r, cy - r, cx + r, cy - r, cx + r, cy + r, cx - r, cy + r], q * 8);
  }
  for (const t of [coarse, fine]) { t.markPositions(pos, quads, 12); t.rebuild(); }
  assert.equal(coarse.full, true);
  assert.equal(fine.full, false);
  assert.ok(fine.count > 0 && fine.count <= fine.maxRects);
  assert.ok(area(coverMask(fine)) < 2048 * 2048 * 0.5);
});

test('fine mode still uses the single full quad for dense ink', () => {
  const fine = new PaintDryRegions(2048, 1, { fine: true }), n = fine.axis;
  for (let i = 0; i < Math.ceil(n * n * 0.65); i++) { fine.expiry[i] = 256; fine.live++; }
  fine.dirty = true; fine.rebuild();
  assert.equal(fine.full, true);
  const checker = new PaintDryRegions(2048, 1, { fine: true });
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (((x + y) & 1) === 0) { checker.expiry[y * n + x] = 256; checker.live++; }
  checker.dirty = true; checker.rebuild();
  assert.equal(checker.full, true, 'a fragmented half-wet atlas merges into blocks that cover it, then the full quad');
});

test('fine-mode bit scans give the same rectangles, expiry and live count as a full tile scan', () => {
  const random = rng(23);
  for (const [size, axis] of [[100, undefined], [512, undefined], [2048, undefined], [2048, 128], [1000, 80]]) {
    const bits = new PaintDryRegions(size, 0.7, { fine: true, axis }), scan = new PaintDryRegions(size, 0.7, { fine: true, axis });
    scan.mask = null; // the tile-by-tile path of the same fine grid
    for (let pass = 0; pass < 80; pass++) {
      const quads = random() * 60 | 0, pos = new Float32Array(quads * 8);
      for (let q = 0; q < quads; q++) {
        const cx = random() * 2 - 1, cy = random() * 2 - 1, w = random() * 0.08, h = random() * 0.08;
        pos.set([cx - w, cy - h, cx + w, cy - h, cx + w, cy + h, cx - w, cy + h], q * 8);
      }
      if (pass === 40) { // a direct write, as tests and the non-finite path do
        const k = scan.expiry.findIndex((e) => !e);
        for (const t of [bits, scan]) { t.expiry[k] = t.credit + 300; t.live++; t.dirty = true; }
      }
      for (const t of [bits, scan]) { t.expire(); t.markPositions(pos, quads, t.credit + 12); t.rebuild(); }
      assert.equal(bits.live, scan.live, `live ${size}/${pass}`);
      assert.equal(bits.full, scan.full, `full ${size}/${pass}`);
      assert.equal(bits.count, scan.count, `count ${size}/${pass}`);
      assert.deepEqual(bits.rects.subarray(0, bits.count * 4), scan.rects.subarray(0, scan.count * 4), `rects ${size}/${pass}`);
      assert.deepEqual(bits.expiry, scan.expiry);
      for (const t of [bits, scan]) t.credit += 12;
    }
  }
});
