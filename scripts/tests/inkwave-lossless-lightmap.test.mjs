import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as zlib from 'node:zlib';
const { deflateSync, inflateSync } = zlib;
import { optimizeLightmapPng, decodeGrayLightmap, crc32 as fallbackCrc32 } from '../lib/inkwave-lossless-lightmap.mjs';
const crc32 = zlib.crc32 || fallbackCrc32;

const known = Object.freeze({
  'cargo.png': '56de109b4c842372020605b718ef84bfbcb605fff2509ab8caf26fd3c1c0b874',
  // Signal walk AO rebake (64 rays per texel, documented face hash 6be1b7ab).
  // Decoded source checksum recorded by CI 49245129867; keep exact pixel parity.
  'kelpline.png': '84b7a0a78dd47754a37e49249212dbdf459dae9391f66206dea4710c931f1f25',
  // Rebaked for the lowered basin; source and built pixels verified independently with Pillow.
  'tidewater.png': '27330d2e7399a3989057e0ea668e44c84aa3939456e9c2c7208e5aab079738de',
  'halyard.png': '5452532be3a23c4dd0383f2ad3ff54cf1554cc348c5cf378ca5633433ecb11ef',
});

test('production grayscale lightmaps keep independently Pillow-verified exact pixels while saving space', () => {
  let totalSaved = 0;
  for (const [name, checksum] of Object.entries(known)) {
    const source = fs.readFileSync(new URL('../../inkwave-public/assets/lightmaps/' + name, import.meta.url));
    const decoded = decodeGrayLightmap(source);
    assert.equal(crypto.createHash('sha256').update(decoded.pixels).digest('hex'), checksum, name + ' pinned input pixels');
    const optimized = optimizeLightmapPng(source);
    const again = decodeGrayLightmap(optimized);
    assert.equal(crypto.createHash('sha256').update(again.pixels).digest('hex'), checksum, name + ' optimized pixels');
    assert.equal(again.width, decoded.width);
    assert.equal(again.height, decoded.height);
    assert.ok(optimized.length < source.length, name + ' re-encoding must reduce bytes');
    totalSaved += source.length - optimized.length;
    assert.deepEqual(optimizeLightmapPng(optimized), optimized, name + ' repeat build is byte-stable');
  }
  assert.ok(totalSaved >= 20 * 1024, 'without losing offline data, saving must cover the precache overage');
});

test('lossless PNG optimization is fail-closed for unexpected bytes or bit-depth', () => {
  assert.throws(() => optimizeLightmapPng(Buffer.from('not a png')), /invalid PNG signature/);
  const good = fs.readFileSync(new URL('../../inkwave-public/assets/lightmaps/cargo.png', import.meta.url));
  const broken = Buffer.from(good);
  broken[broken.length - 6] ^= 1;
  assert.throws(() => optimizeLightmapPng(broken), /chunk checksum mismatch/);
});

test('lossless PNG optimization preserves pixels from all five input row filters', () => {
  const width = 320, height = 100;
  const pixels = Buffer.alloc(width * height);
  const scanlines = Buffer.alloc((width + 1) * height);
  const paeth = (left, up, upperLeft) => {
    const estimate = left + up - upperLeft;
    const leftDistance = Math.abs(estimate - left);
    const upDistance = Math.abs(estimate - up);
    const upperLeftDistance = Math.abs(estimate - upperLeft);
    return leftDistance <= upDistance && leftDistance <= upperLeftDistance ? left
      : upDistance <= upperLeftDistance ? up : upperLeft;
  };
  const predictor = (filter, left, up, upperLeft) => filter === 1 ? left : filter === 2 ? up
    : filter === 3 ? Math.floor((left + up) / 2) : filter === 4 ? paeth(left, up, upperLeft) : 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    pixels[y * width + x] = y < 4 ? [0, 255, 127, 128][y]
      : (Math.floor(x / 19) * 23 + y * 7 + (x % 19) * 3) & 255;
  }
  const inputFilters = [];
  for (let y = 0; y < height; y++) {
    const filter = (y + 2) % 5, row = y * width, scanline = y * (width + 1);
    inputFilters.push(filter);
    scanlines[scanline] = filter;
    for (let x = 0; x < width; x++) {
      const left = x ? pixels[row + x - 1] : 0;
      const up = y ? pixels[row - width + x] : 0;
      const upperLeft = y && x ? pixels[row - width + x - 1] : 0;
      scanlines[scanline + 1 + x] = (pixels[row + x] - predictor(filter, left, up, upperLeft)) & 255;
    }
  }
  const pngChunk = (type, payload) => {
    const chunk = Buffer.alloc(payload.length + 12);
    chunk.writeUInt32BE(payload.length, 0);
    chunk.write(type, 4, 'ascii');
    payload.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + payload.length)), 8 + payload.length);
    return chunk;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const firstMetadata = pngChunk('tEXt', Buffer.from('Description\0filter fixture'));
  const secondMetadata = pngChunk('pHYs', Buffer.from([0, 0, 14, 196, 0, 0, 14, 196, 1]));
  const original = Buffer.concat([signature, pngChunk('IHDR', ihdr), firstMetadata,
    pngChunk('IDAT', deflateSync(scanlines)), secondMetadata, pngChunk('IEND', Buffer.alloc(0))]);
  const compacted = optimizeLightmapPng(original);
  const before = decodeGrayLightmap(original), after = decodeGrayLightmap(compacted);
  assert.equal(inputFilters[0], 2, 'first-row Up uses a zero preceding row');
  assert.deepEqual([...new Set(inputFilters)].sort(), [0, 1, 2, 3, 4], 'fixture includes None, Sub, Up, Average and Paeth rows');
  assert.equal(after.width, before.width);
  assert.equal(after.height, before.height);
  assert(after.ihdr.equals(before.ihdr), 'all image header metadata stays byte-identical');
  assert(after.pixels.equals(before.pixels), 'every decoded pixel remains identical');
  assert.deepEqual(after.chunks.filter(chunk => chunk.kind !== 'IDAT').map(chunk => chunk.bytes),
    before.chunks.filter(chunk => chunk.kind !== 'IDAT').map(chunk => chunk.bytes), 'all non-IDAT chunk bytes remain identical');
  assert(compacted.length <= original.length, 'lossless re-encoding never grows the fixture');
  // An exhaustive PNG-spec oracle scores all complete candidates. Flat rows
  // exercise ties (including zero); later rows force scratch buffers to be
  // overwritten after losing partial candidates and changing the winner.
  const expected = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = pixels.subarray(y * width, (y + 1) * width);
    const candidates = Array.from({ length: 5 }, (_, filter) => Uint8Array.from(row, (pixel, x) =>
      (pixel - predictor(filter, x ? row[x - 1] : 0,
        y ? pixels[(y - 1) * width + x] : 0,
        y && x ? pixels[(y - 1) * width + x - 1] : 0)) & 255));
    const scores = candidates.map(values => values.reduce((sum, value) => sum + Math.min(value, 256 - value), 0));
    const winner = scores.indexOf(Math.min(...scores));
    expected[y * (width + 1)] = winner;
    expected.set(candidates[winner], y * (width + 1) + 1);
  }
  const encoded = Buffer.concat(after.chunks.filter(chunk => chunk.kind === 'IDAT')
    .map(chunk => chunk.bytes.subarray(8, -4)));
  assert.deepEqual(inflateSync(encoded), expected, 'earliest minimum filter and every filtered byte match the exhaustive oracle');
});

test('exported crc32 helper matches IEEE 802.3 checksum across Node 18..22 runtimes', () => {
  const sample = Buffer.from('IHDR-INKWAVE-LIGHTMAP-CRC32-CHECK', 'ascii');
  assert.equal(fallbackCrc32(sample) >>> 0, 0x7703788f);
  assert.equal(fallbackCrc32(Buffer.from('123456789', 'ascii')) >>> 0, 0xcbf43926);
  if (typeof crc32 === 'function') {
    assert.equal(fallbackCrc32(sample) >>> 0, crc32(sample) >>> 0);
  }
});
