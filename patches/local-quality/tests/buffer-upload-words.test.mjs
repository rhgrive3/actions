import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { canvasStandIn, quiet, webglStandIn } from './webgl-stand-in.fixture.mjs';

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

test('a texture reaches WebGL as before, whichever of its settings changes, and an unchanged one builds no key', async () => {
  const core = new URL('../../../inkwave-public/vendor/three/build/three.core.js', import.meta.url).href;
  const own = await import('data:text/javascript;base64,' + Buffer.from(source.replaceAll("'./three.core.js'", `'${core}'`)).toString('base64'));
  const world = ({ WebGLRenderer }) => {
    const log = [], stand = webglStandIn().gl;
    const gl = new Proxy(stand, { get(target, key) {
      const value = target[key];
      if (typeof value !== 'function' || !/tex|pixelStore/i.test(String(key))) return value;
      return (...args) => { const out = value(...args); log.push([key, ...args.map(a => a?.tag?.replace(/\d+/, '') ?? (ArrayBuffer.isView(a) ? [...a].join() : a))]); return out; };
    } });
    const renderer = new WebGLRenderer({ canvas: canvasStandIn(), context: gl });
    const make = () => { const t = new THREE.DataTexture(new Uint8Array(16).fill(7), 2, 2); t.needsUpdate = true; return t; };
    const first = make(), shared = first.clone();
    return { log, renderer, list: [first, shared, make()], info: () => ({ ...renderer.info.memory }) };
  };
  quiet(() => {
    const a = world(THREE), b = world(own);
    const same = label => {
      for (const w of [a, b]) for (const t of w.list) { t.needsUpdate = true; w.renderer.initTexture(t); }
      assert.deepEqual(b.log, a.log, label); assert.deepEqual(b.info(), a.info(), label);
      assert.ok(a.log.some(row => row[0].startsWith('tex')), label);
      a.log.length = b.log.length = 0;
    };
    same('first'); same('again');
    const values = { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, magFilter: THREE.LinearFilter,
      minFilter: THREE.LinearFilter, anisotropy: 4, internalFormat: 'RGBA8', format: THREE.RGBAIntegerFormat, type: THREE.ByteType, generateMipmaps: true,
      premultiplyAlpha: true, flipY: true, unpackAlignment: 4, colorSpace: THREE.SRGBColorSpace };
    for (const [name, value] of Object.entries(values)) {
      const before = a.list[0][name];
      for (const w of [a, b]) w.list[0][name] = value;
      same(name); same(name + ' kept');
      for (const w of [a, b]) w.list[0][name] = before;
      same(name + ' back');
    }
    for (const w of [a, b]) w.list[0].dispose();
    same('disposed');
    const { join } = Array.prototype;
    let joins = 0;
    Array.prototype.join = function (...args) { if (this.length === 14) joins++; return join.apply(this, args); };
    try { for (const t of b.list) { t.needsUpdate = true; b.renderer.initTexture(t); } } finally { Array.prototype.join = join; }
    assert.equal(joins, 0);
  });
});
