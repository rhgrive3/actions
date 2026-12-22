import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const source = fs.readFileSync(new URL('../weapon-gauges.mjs', import.meta.url), 'utf8');
const load = (ja) => import('data:text/javascript,' + encodeURIComponent(
  source.replace("import { isJa } from '../../src/i18n.js';", `const isJa = ${ja};`)));

test('every class lists its own three gauges, named for the current language', async () => {
  const { weaponGauges } = await load(true);
  const names = (id) => weaponGauges(id).map((g) => g.label);
  assert.deepEqual(names('shooter'), ['射程', '攻撃力', '連射力']);
  assert.deepEqual(names('roller'), ['射程', '塗り進み速度', '軽さ']);
  assert.deepEqual(names('blaster'), ['射程', '爆発力', '連射力']);
  assert.deepEqual(names('charger'), ['射程', 'チャージ速度', '機動性']);
  assert.deepEqual(names('s3-shelter-normal'), ['射程', '攻撃力', '耐久力']);
  assert.deepEqual((await load(false)).weaponGauges('roller').map((g) => g.label), ['Range', 'Ink speed', 'Handling']);
});

test('values are 0-1, variants share the base row, unknown ids stay empty', async () => {
  const { weaponGauges } = await load(true);
  assert.deepEqual(weaponGauges('shooter').map((g) => g.value), [0.52, 0.47, 0.6]);
  assert.deepEqual(weaponGauges('shooter-02'), weaponGauges('shooter'));
  assert.deepEqual(weaponGauges('s3-roller-wide-01'), weaponGauges('s3-roller-wide'));
  assert.deepEqual(weaponGauges('nope'), []);
  const ids = [...source.matchAll(/^  '?([\w-]+)'?: \['\w+', \d+, \d+, \d+\],$/gm)].map((m) => m[1]);
  assert.equal(ids.length, 66);
  for (const id of ids) {
    const gauges = weaponGauges(id);
    assert.equal(gauges.length, 3, id);
    for (const g of gauges) assert(g.value >= 0 && g.value <= 1, id + ' ' + g.key);
  }
});
