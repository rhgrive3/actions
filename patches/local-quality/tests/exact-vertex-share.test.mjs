import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const three = pathToFileURL(new URL('../../../inkwave-public/vendor/three/build/three.module.js', import.meta.url).pathname).href;
const source = fs.readFileSync(new URL('../exact-vertex-share.mjs', import.meta.url), 'utf8').replace("from 'three'", `from '${three}'`);
const { shareExactVertices } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

const bitsOf = g => Object.fromEntries(Object.entries(g.attributes).map(([k, a]) => {
  const out = [], raw = new Uint8Array(a.array.buffer), n = a.itemSize * a.array.BYTES_PER_ELEMENT;
  const total = g.index?.count ?? a.count;
  for (let i = 0; i < total; i++) { const v = g.index ? g.index.getX(i) : i; out.push(...raw.subarray(v * n, v * n + n)); }
  return [k, out];
}));

test('a box shares its four corners per face and expands to the same bits in the same order', () => {
  const g = new THREE.BoxGeometry(3, 2, 1).toNonIndexed();
  g.clearGroups();
  g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(36 * 3).fill(7), 3, true));
  const before = bitsOf(g);
  assert.equal(shareExactVertices(g), g);
  assert.equal(g.attributes.position.count, 24);
  assert.equal(g.index.count, 36);
  assert.equal(g.attributes.color.normalized, true);
  assert.deepEqual(bitsOf(g), before);
});

test('signed zero, one differing attribute and unsupported geometry stay separate', () => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, -0, 0, 0, 0, 0, 0]), 3));
  g.setAttribute('seed', new THREE.BufferAttribute(new Float32Array([1, 1, 2]), 1));
  shareExactVertices(g);
  assert.equal(g.index, null);
  assert.equal(g.attributes.position.count, 3);
  const indexed = new THREE.BoxGeometry(), index = indexed.index;
  assert.equal(shareExactVertices(indexed).index, index);
});
