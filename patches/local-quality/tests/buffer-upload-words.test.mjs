import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const source = adaptBuildSource('vendor/three/build/three.module.js',
  readFileSync(new URL('../../../inkwave-public/vendor/three/build/three.module.js', import.meta.url), 'utf8'));
const begin = source.indexOf('function WebGLAttributes( gl ) {'), end = source.indexOf('\n}\n', begin) + 2;
const WebGLAttributes = new Function(source.slice(begin, end) + '\nreturn WebGLAttributes;')();

function run(Type, length, ranges) {
  const calls = [], store = new Type(length), array = Type.from({ length }, (_, i) => i + 1);
  const gl = { FLOAT: 1, UNSIGNED_SHORT: 2, UNSIGNED_INT: 3, UNSIGNED_BYTE: 4, createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    bufferSubData(_, byte, from, start = 0, count = from.length) {
      calls.push([byte, count * from.BYTES_PER_ELEMENT]);
      assert.ok(byte + count * from.BYTES_PER_ELEMENT <= store.byteLength);
      store.set(from.subarray(start, start + count), byte / from.BYTES_PER_ELEMENT);
    } };
  const attribute = { array, usage: 0, version: 0, updateRanges: [], onUploadCallback() {}, clearUpdateRanges() { this.updateRanges.length = 0; } };
  const attributes = WebGLAttributes(gl);
  attributes.update(attribute, 9);
  attribute.version++; attribute.updateRanges.push(...ranges.map(([start, count]) => ({ start, count })));
  attributes.update(attribute, 9);
  assert.equal(attribute.updateRanges.length, 0);
  return { calls, store, array };
}

test('partial uploads of 8 and 16-bit data cover the request in whole 4-byte words', () => {
  for (const Type of [Uint16Array, Uint8Array]) for (let start = 0; start < 9; start++) for (let count = 1; count < 12; count++) {
    const { calls, store, array } = run(Type, 32, [[start, count]]);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].every(bytes => bytes % 4 === 0), Type.name + ' ' + start + '+' + count);
    assert.ok(calls[0][1] < (count + 8) * Type.BYTES_PER_ELEMENT);
    for (let i = start; i < start + count; i++) assert.equal(store[i], array[i]);
    store.forEach((value, i) => assert.ok(value === 0 || value === array[i]));
  }
});

test('separate ranges stay separate and never pass the end of the array', () => {
  assert.deepEqual(run(Uint16Array, 40, [[3, 3], [21, 3]]).calls, [[4, 8], [40, 8]]);
  assert.deepEqual(run(Uint16Array, 9, [[6, 3]]).calls, [[12, 6]], 'an odd total length ends where the array ends');
});

test('32-bit data is sent exactly as requested', () => {
  for (const Type of [Float32Array, Uint32Array]) assert.deepEqual(run(Type, 32, [[3, 5]]).calls, [[12, 20]]);
});
