import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { adaptBuildSource } from '../inkwave-source-composition.mjs';
import { adaptSourceMotionTransport } from '../../patches/local-quality/source-motion-transport-adapter.mjs';
import { compactSourceMotion } from '../lib/inkwave-source-motion-transport.mjs';

const upstream = new URL('../../inkwave-public/', import.meta.url), source = new URL('assets/source-motion/', upstream);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-transport-')), assets = path.join(root, 'assets/source-motion');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
fs.cpSync(source, assets, { recursive: true });
const summary = await compactSourceMotion(assets);
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'))), catalog = JSON.parse(gunzipSync(fs.readFileSync(path.join(assets, 'catalog.json.gz'))));

// The production loader in the layout it has inside the built site.
async function loader(mutate = (name, bytes) => bytes) {
  const site = path.join(root, crypto.randomUUID()), put = (name, code) => { fs.mkdirSync(path.dirname(path.join(site, name)), { recursive: true }); fs.writeFileSync(path.join(site, name), code); };
  put('package.json', '{"type":"module"}');
  put('src/game/motion/source-bank.js', fs.readFileSync(new URL('src/game/motion/source-bank.js', upstream), 'utf8').replace("from 'three'", `from ${JSON.stringify(new URL('vendor/three/build/three.module.js', upstream).href)}`));
  for (const name of ['source-motion-loader.mjs', 'source-motion-transport.mjs']) put('patches/local-quality/' + name, fs.readFileSync(new URL('../../patches/local-quality/' + name, import.meta.url), 'utf8'));
  let active = 0, most = 0;
  const requests = [], original = globalThis.fetch;
  globalThis.fetch = async url => { const name = path.basename(new URL(url).pathname); requests.push(name); most = Math.max(most, ++active); await new Promise(r => setTimeout(r, 1)); active--; return new Response(mutate(name, fs.readFileSync(path.join(assets, name)))); };
  return { api: await import(path.join(site, 'patches/local-quality/source-motion-loader.mjs')), requests, most: () => most, restore() { globalThis.fetch = original; } };
}

test('both large banks shrink by more than half and the production loader rebuilds every byte', async () => {
  const { api, requests, most, restore } = await loader();
  try {
    for (const variant of ['Player00', 'Player01', 'Player_Squid']) {
      const first = api.loadSourceBank(variant); assert.equal(api.loadSourceBank(variant), first, 'concurrent callers share one load');
      const bank = await first, count = requests.length, meta = catalog.variants[variant];
      assert.equal(bank.data.byteLength, meta.byteLength); assert.equal(sha(new Uint8Array(bank.data.buffer)), meta.sha256, variant);
      assert.equal(await api.loadSourceBank(variant), bank); assert.equal(requests.length, count, 'a live bank is reused');
    }
    assert(most() <= 2, 'at most two parts in flight');
    await assert.rejects(api.loadSourceBank('unknown'), /Unknown source variant/);
    for (const { before, after } of Object.values(summary)) assert(after < before / 2, `${before} -> ${after}`);
    const old = JSON.parse(fs.readFileSync(new URL('manifest.json', source)));
    assert(manifest.variants.Player00.parts.length < old.variants.Player00.parts.length);
    assert.deepEqual(manifest.variants.Player_Squid, old.variants.Player_Squid); assert.deepEqual(manifest.catalog, old.catalog);
    assert.deepEqual(fs.readdirSync(assets).sort(), [...new Set(requests)].sort(), 'no unreferenced part ships');
  } finally { restore(); }
});

test('a damaged part and an unknown transport fail closed', async () => {
  let damage = true;
  let run = await loader((name, bytes) => { if (damage && name.startsWith('Player00')) { bytes = Buffer.from(bytes); bytes[100] ^= 1; } return bytes; });
  try { await assert.rejects(run.api.loadSourceBank('Player00'), /gzip hash mismatch/); damage = false; assert((await run.api.loadSourceBank('Player00')).data.length > 0, 'a failed load can retry'); } finally { run.restore(); }
  run = await loader((name, bytes) => name === 'manifest.json' ? Buffer.from(String(bytes).replaceAll('curves-v1', 'curves-v9')) : bytes);
  try { await assert.rejects(run.api.loadSourceBank('Player00'), /Unsupported source motion transport/); } finally { run.restore(); }
});

test('only the controller import changes; source-bank.js stays unmodified', () => {
  const read = name => fs.readFileSync(new URL('src/game/motion/' + name, upstream), 'utf8'), rel = 'src/game/motion/';
  const emit = name => adaptSourceMotionTransport(rel + name, adaptBuildSource(rel + name, read(name)));
  assert.equal(emit('source-bank.js'), read('source-bank.js'));
  const controller = emit('source-controller.js');
  assert.match(controller, /import \{loadSourceBank\} from '\.\.\/\.\.\/\.\.\/patches\/local-quality\/source-motion-loader\.mjs'/);
  assert.doesNotMatch(controller, /import \{[^}]*loadSourceBank[^}]*\} from '\.\/source-bank/);
});

test('the production build compacts the banks before revisioning', () => {
  const build = fs.readFileSync(new URL('../build-inkwave.mjs', import.meta.url), 'utf8'), at = build.indexOf('await compactSourceMotion(');
  assert(at > 0 && at < build.indexOf('const revision = sha256('));
  assert.match(build, /let code=adaptSourceMotionTransport\(rel,adaptBuildSource\(rel,source\)\)/);
  assert.match(build, /'lib\/inkwave-source-motion-transport\.mjs'/);
});
