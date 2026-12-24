import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { compactVolumeAsset, encodeVolumeTransport } from '../lib/inkwave-volume-transport.mjs';
import { decodeVolumeBinary, loadVolumePack } from '../../patches/local-quality/ink-volume/pack.mjs';

const source = new URL('../../patches/local-quality/ink-volume/assets/roller/', import.meta.url);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const arrayBuffer = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-transport-'));
test.after(() => fs.rmSync(directory, { recursive: true, force: true }));
for (const name of ['manifest.json', 'volumes.bin.gz']) fs.copyFileSync(new URL(name, source), path.join(directory, name));
const originalManifest = JSON.parse(fs.readFileSync(new URL('manifest.json', source))), originalGzip = fs.readFileSync(new URL('volumes.bin.gz', source));
const summary = await compactVolumeAsset(directory);
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'))), compact = fs.readFileSync(path.join(directory, 'volumes.bin.gz'));

test('the boot volume ships in under 2 MB and rebuilds every original byte', async () => {
  assert.deepEqual(summary, { before: originalGzip.length, after: compact.length });
  assert(compact.length < 2 * 1024 * 1024, 'delivered bytes: ' + compact.length);
  const { transport, ...rest } = manifest;
  assert.deepEqual(rest, originalManifest, 'only the transport description is added');
  const rebuilt = new Uint8Array(await decodeVolumeBinary(manifest, arrayBuffer(compact)));
  assert.equal(rebuilt.length, manifest.byteLength); assert.equal(sha(rebuilt), originalManifest.binarySHA256);
  assert(transport.byteLength < manifest.byteLength);
});

test('a device that cached the earlier plain gzip keeps using it offline', async () => {
  assert.equal(sha(new Uint8Array(await decodeVolumeBinary(manifest, arrayBuffer(originalGzip)))), originalManifest.binarySHA256);
});

test('damaged or unknown transports are rejected', async () => {
  const raw = gunzipSync(compact);
  await assert.rejects(decodeVolumeBinary({ ...manifest, transport: { codec: 'mesh-v2', byteLength: raw.length } }, arrayBuffer(compact)), /Unsupported ink transport/);
  await assert.rejects(decodeVolumeBinary(manifest, arrayBuffer(gzipSync(raw.subarray(1), { level: 1 }))), /length/);
  const magic = Buffer.from(raw); magic[0] ^= 1;
  await assert.rejects(decodeVolumeBinary(manifest, arrayBuffer(gzipSync(magic, { level: 1 }))), /Invalid ink transport/);
  // Well-formed but altered geometry must stop at the pack's own SHA-256.
  const altered = Buffer.from(raw); altered[altered.length - 1] ^= 1;
  const originalFetch = globalThis.fetch, url = 'https://game.invalid/pack.json';
  globalThis.fetch = async target => { const response = new Response(String(target) === url ? JSON.stringify(manifest) : gzipSync(altered, { level: 1 })); Object.defineProperty(response, 'url', { value: String(target) }); return response; };
  try { await assert.rejects(loadVolumePack(url), /checksum/); } finally { globalThis.fetch = originalFetch; }
});

test('a pack without the reviewed structure is left alone', () => {
  const slot = new URL('../hissen-fallback/', source), other = JSON.parse(fs.readFileSync(new URL('manifest.json', slot)));
  assert.equal(encodeVolumeTransport(other, gunzipSync(fs.readFileSync(new URL('volumes.bin.gz', slot)))), null);
});

test('the production build compacts the pack before revisioning', () => {
  const build = fs.readFileSync(new URL('../build-inkwave.mjs', import.meta.url), 'utf8');
  const compactAt = build.indexOf('await compactVolumeAsset('), revisionAt = build.indexOf('const revision = sha256(');
  assert(compactAt > 0 && compactAt < revisionAt);
  assert.match(build, /'lib\/inkwave-volume-transport\.mjs'/, 'the encoder is part of the build identity');
});
