import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { BASE_SOURCE_STAGES } from '../runtime/source-catalog.mjs';
import { POSTER_STAGES, stagePoster } from '../runtime/stage-posters.mjs';

const defined = readdirSync(new URL('../definitions/', import.meta.url)).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
const ids = [...BASE_SOURCE_STAGES.map(s => s.id), ...defined];

test('every stage fetched at run time has its own poster, by day and at dusk', () => {
  const seen = new Set();
  for (const id of ids) for (const time of ['day', 'dusk']) {
    const svg = stagePoster(id, time);
    assert.ok(svg, `${id} has a poster`);
    assert.doesNotMatch(svg, /undefined|NaN|\[object/, `${id} ${time}`);
    assert.doesNotMatch(svg, /<image|<script|href=|<text/i, `${id} ${time} is drawn, not embedded`);
    assert.ok(svg.length < 9000, `${id} ${time} stays small`);
    seen.add(svg);
  }
  assert.equal(seen.size, ids.length * 2);
  assert.deepEqual([...POSTER_STAGES].sort(), [...ids].sort());
});

test('stages without a poster fall back to the menu', () => {
  assert.equal(stagePoster('tidewater', 'day'), null);
  assert.equal(stagePoster('constructor', 'day'), null);
});

test('写真を優先し、取得に失敗したときだけ同じステージのポスターを使う', async () => {
  const { stagePhotoFallback } = await import('../runtime/source-menu.mjs');
  const image = { src: 'photo.webp', srcset: 'photo.webp 2x', removeAttribute(key) { delete this[key]; } };
  stagePhotoFallback(image, 'inkblot', 'dusk');
  assert.equal(image.src, 'photo.webp');
  image.onerror();
  assert.equal(image.onerror, null);
  assert.equal(image.srcset, undefined);
  assert.equal(decodeURIComponent(image.src.split(',')[1]), stagePoster('inkblot', 'dusk'));
});
