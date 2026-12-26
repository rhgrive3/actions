import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { MAIN_WEAPON_CATALOG } from '../runtime/main-weapon-catalog-data.mjs';
import { mainInkFootprint, inkFootprintContains, INK_FOOTPRINT_KINDS } from '../runtime/main-ink-footprints.mjs';
import { SPATTER_FOOTPRINT, SPATTER_VOLLEY_FOOTPRINT, INK_SPRAY_KIND, INK_DRIP_KIND, INK_MASK_REACH, INK_MASK_VALUES, INK_MASK_BYTES,
  INK_MASK_ALONG, INK_MASK_ACROSS, INK_MASK_SHAPES, INK_SPRAY_STRETCH, inkMaskContains, spatterInkKind } from '../runtime/ink-spatter-masks.mjs';

const N = 256;
// Samples of one outline over the box [-reach, reach]^2, row = along.
function raster(contains, reach = INK_MASK_REACH) {
  const bits = new Uint8Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++)
    bits[i * N + j] = contains(((i + .5) / N * 2 - 1) * reach, ((j + .5) / N * 2 - 1) * reach) ? 1 : 0;
  return bits;
}
const area = bits => bits.reduce((a, b) => a + b, 0) * (2 * INK_MASK_REACH / N) ** 2;
function pieces(bits) {
  const seen = new Uint8Array(bits.length), sizes = [];
  for (let k = 0; k < bits.length; k++) {
    if (!bits[k] || seen[k]) continue;
    const stack = [k]; let size = 0; seen[k] = 1;
    while (stack.length) {
      const at = stack.pop(), i = at / N | 0, j = at % N; size++;
      for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
        const n = a * N + b;
        if (a >= 0 && b >= 0 && a < N && b < N && bits[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
      }
    }
    sizes.push(size);
  }
  return sizes.sort((a, b) => b - a);
}
const masks = [INK_SPRAY_KIND, INK_DRIP_KIND].flatMap(kind => [0, 1, 2, 3].map(shape =>
  ({ kind, shape, bits: raster((x, y) => inkMaskContains(x, y, kind, shape * 2)) })));

test('only Shooter, Dualies and Splatling select the spatter masks', () => {
  const chosen = { shooter: SPATTER_FOOTPRINT, dualies: SPATTER_FOOTPRINT, splatling: SPATTER_VOLLEY_FOOTPRINT };
  for (const r of MAIN_WEAPON_CATALOG.records) {
    const footprint = mainInkFootprint(r);
    assert.equal(String(footprint).startsWith('ink-spatter') ? footprint : undefined, chosen[r.family], r.id);
  }
  assert.equal(INK_FOOTPRINT_KINDS[INK_SPRAY_KIND - 10], 'ink-spray');
  assert.equal(INK_FOOTPRINT_KINDS[INK_DRIP_KIND - 10], 'ink-drip');
});

test('a grazing impact tears forward; steep impacts, feet and flight drops do not', () => {
  assert.equal(spatterInkKind('source-shot', INK_SPRAY_STRETCH), 'ink-spray');
  assert.equal(spatterInkKind('source-shot', INK_SPRAY_STRETCH - .01), 'ink-drip');
  for (const stretch of [0, 1.5, undefined, NaN]) assert.equal(spatterInkKind('source-splash', stretch), 'ink-drip');
  for (const stretch of [undefined, NaN]) assert.equal(spatterInkKind('source-shot', stretch), 'ink-drip');
});

test('every shape keeps the area of the earlier shot outline and a swimmable body with loose dots', () => {
  const before = area(raster((x, y) => inkFootprintContains(x, y, 10, 0)));
  let sprayDots = 0;
  for (const { kind, shape, bits } of masks) {
    const ratio = area(bits) / before, [body, ...loose] = pieces(bits), label = `${kind}/${shape}`;
    assert.ok(ratio > .93 && ratio < 1.04, `${label} area ${ratio}`);
    assert.ok(body / (body + loose.reduce((a, b) => a + b, 0)) > .85, label + ' one main body');
    if (kind === INK_DRIP_KIND) assert.ok(loose.length >= 1, label + ' has loose dots'); else sprayDots += loose.length;
    for (let j = -4; j <= 4; j++) assert.ok(bits[(N / 2) * N + N / 2 + j], label + ' centre is inked');
    for (let k = 0; k < N; k++) assert.ok(!bits[k] && !bits[(N - 1) * N + k] && !bits[k * N] && !bits[k * N + N - 1], label + ' stays inside its box');
  }
  assert.ok(sprayDots >= 3, 'torn pieces fly ahead of most sprays');
});

test('the seed word mirrors and picks four different shapes', () => {
  for (const kind of [INK_SPRAY_KIND, INK_DRIP_KIND]) {
    const own = masks.filter(m => m.kind === kind);
    for (let a = 0; a < 4; a++) {
      const mirror = raster((x, y) => inkMaskContains(x, -y, kind, a * 2 + 1));
      assert.deepEqual(mirror, own[a].bits);
      assert.deepEqual(raster((x, y) => inkMaskContains(x, y, kind, a * 2 + 8)), own[a].bits);
      for (let b = a + 1; b < 4; b++) {
        let differ = 0; for (let k = 0; k < N * N; k++) differ += own[a].bits[k] ^ own[b].bits[k];
        assert.ok(differ / own[a].bits.reduce((x, y) => x + y, 0) > .1, `${kind}: ${a} and ${b}`);
      }
    }
  }
});

test('one GPU texel packs the four corners that the CPU interpolates', () => {
  assert.equal(INK_MASK_VALUES.length, INK_MASK_ALONG * INK_MASK_ACROSS * INK_MASK_SHAPES);
  assert.equal(INK_MASK_BYTES.length, INK_MASK_VALUES.length * 4);
  for (let s = 0; s < INK_MASK_SHAPES; s++) for (let j = 0; j < INK_MASK_ACROSS; j += 7) for (let i = 0; i < INK_MASK_ALONG; i += 5) {
    const at = (a, c) => INK_MASK_VALUES[(s * INK_MASK_ACROSS + Math.min(c, INK_MASK_ACROSS - 1)) * INK_MASK_ALONG + Math.min(a, INK_MASK_ALONG - 1)];
    const k = ((s * INK_MASK_ACROSS + j) * INK_MASK_ALONG + i) * 4;
    assert.deepEqual([...INK_MASK_BYTES.subarray(k, k + 4)], [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)]);
  }
});

test('the decoded masks are the reviewed bytes on every peer', () => {
  assert.equal(crypto.createHash('sha256').update(INK_MASK_VALUES).digest('hex').slice(0, 16), '8cc6efa391764c90');
});
