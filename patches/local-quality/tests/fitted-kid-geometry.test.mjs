import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import test from 'node:test';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

// The composed mount is served next to the original one, so both can be mounted
// on the same stock character and compared byte for byte.
const root = new URL('../../../inkwave-public/', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const imports = Object.fromEntries(Object.entries(JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports)
  .map(([key, url]) => [key, new URL(url, root).href]));
const mountURL = new URL('local-hair/mount.mjs', root).href;
const composed = adaptBuildSource('local-hair/mount.mjs', readFileSync(new URL(mountURL), 'utf8'));
register('data:text/javascript,' + encodeURIComponent(`
  const map = ${JSON.stringify(imports)}, root = ${JSON.stringify(root.href)}, repo = ${JSON.stringify(new URL('../../../', import.meta.url).href)};
  export async function resolve(spec, context, next) {
    if (Object.hasOwn(map, spec)) return {url:map[spec], shortCircuit:true};
    for (const [key, url] of Object.entries(map)) if (key.endsWith('/') && spec.startsWith(key)) return {url:url+spec.slice(key.length), shortCircuit:true};
    // The build places patches/ beside src/.
    if (context.parentURL?.startsWith(root) && spec.startsWith('../patches/')) return {url:repo+spec.slice(3), shortCircuit:true};
    return next(spec, context);
  }
  export async function load(url, context, next) {
    if (url === ${JSON.stringify(mountURL + '?composed')}) return {format:'module', source:${JSON.stringify(composed)}, shortCircuit:true};
    return next(url, context);
  }
`));
const THREE = await import(imports.three);
const { G } = await import(new URL('src/core/ctx.js', root));
const { Character } = await import(new URL('src/game/character.js', root));
const { BONE_INDEX } = await import(new URL('src/game/character-geo.js', root));
const original = await import(mountURL);
const fitted = await import(mountURL + '?composed');
const { cloneForFit, dropUnusedVertices } = await import(new URL('../fitted-kid-geometry.mjs', import.meta.url));

G.settings = { quality: 'medium', shadows: false };
globalThis.fetch = async (url) => new Response(readFileSync(new URL(url)));
THREE.TextureLoader.prototype.loadAsync = async () => new THREE.Texture();

const PARTS = ['skin', 'cloth', 'hair'];
async function mount(module, { species = 'inkling', hair = 0, hat = 0, tier = 'game' } = {}) {
  const octoling = species === 'octoling';
  const ch = new Character({ team: 0, style: { species, hair, hat }, isLocal: false });
  const model = await module.mountInkWaveModel(ch, { THREE, BONE_INDEX, style: species, octoling, slotOverride: '000', packedHair: true,
    assetRoot: new URL(`local-hair/${octoling ? 'oct' : 'ink'}/`, root) });
  ch.setLod(tier);
  return { ch, model };
}
/** Everything the GPU reads for each triangle corner, in draw order. */
function drawn(g) {
  const out = {};
  for (const [name, a] of Object.entries(g.attributes)) {
    const s = a.itemSize, array = new a.array.constructor(g.index.count * s);
    for (let i = 0; i < g.index.count; i++) for (let k = 0; k < s; k++) array[i * s + k] = a.array[g.index.array[i] * s + k];
    out[name] = { s, normalized: a.normalized, type: array.constructor.name, bytes: Buffer.from(array.buffer) };
  }
  return out;
}
const bytes = (g) => Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, g.index.array.byteLength);

test('every drawn corner of the fitted body, garment and hair keeps its exact bytes, order and bounds', async () => {
  let before = 0, after = 0;
  for (const options of [{}, { species: 'octoling' }, { hat: 1 }, { hat: 2, tier: 'far' }, { tier: 'far' }]) {
    const a = await mount(original, options), b = await mount(fitted, options);
    for (const part of PARTS) {
      const x = a.ch.meshes[part].geometry, y = b.ch.meshes[part].geometry, label = JSON.stringify(options) + part;
      assert.deepEqual(drawn(y), drawn(x), label);
      assert.deepEqual(y.boundingSphere, x.boundingSphere, label + ' bounds');
      assert.equal(new Set(y.index.array).size || 1, y.attributes.position.count, label + ' stores used vertices only');
      before += bytes(x); after += bytes(y);
    }
    a.model.unmount(); b.model.unmount(); a.ch.dispose(); b.ch.dispose();
  }
  assert.ok(after < before * 0.6, `${after} of ${before} bytes`);
});

test('characters with the same stock part share one fit until the last one leaves', async () => {
  const a = await mount(fitted), b = await mount(fitted), disposed = new Map();
  for (const tier of ['game', 'far']) {
    a.ch.setLod(tier); b.ch.setLod(tier);
    for (const part of PARTS) {
      const g = a.ch.meshes[part].geometry;
      assert.equal(b.ch.meshes[part].geometry, g, tier + ' ' + part + ' is shared');
      if (!disposed.has(g)) { disposed.set(g, 0); g.addEventListener('dispose', () => disposed.set(g, disposed.get(g) + 1)); }
    }
  }
  const stock = b.ch.lodSets[1].meshes.skin;
  // A quality change retires a's tiers; b keeps drawing the same fits.
  G.settings.quality = 'high'; a.ch._updateLod(0); G.settings.quality = 'medium'; a.ch._updateLod(0);
  assert.ok([...disposed.values()].every((n) => n === 0));
  a.model.unmount(); a.ch.dispose();
  assert.ok([...disposed.values()].every((n) => n === 0), 'b still uses every fit');
  const live = stock.geometry;
  b.model.unmount();
  assert.ok([...disposed.values()].every((n) => n === 1), 'the last user disposes each fit once');
  assert.notEqual(stock.geometry, live, 'the stock geometry is back');
  b.ch.dispose();
  const c = await mount(fitted);
  assert.equal(disposed.has(c.ch.meshes.skin.geometry), false, 'a disposed fit is never handed out again');
  c.model.unmount(); c.ch.dispose();
});

test('compaction keeps order and leaves fully used or unsupported geometry alone', () => {
  const make = (index) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0, 4, 0, 0], 3));
    return g.setIndex(index);
  };
  const g = dropUnusedVertices(THREE, make([4, 1, 3, 3, 1, 4]));
  assert.deepEqual([...g.index.array], [2, 0, 1, 1, 0, 2]);
  assert.deepEqual([...g.attributes.position.array], [1, 0, 0, 3, 0, 0, 4, 0, 0]);
  const full = make([0, 1, 2, 2, 3, 4]), position = full.attributes.position;
  assert.equal(dropUnusedVertices(THREE, full).attributes.position, position);
  const grouped = make([0, 1, 2]); grouped.addGroup(0, 3, 0);
  assert.equal(dropUnusedVertices(THREE, grouped).attributes.position.count, 5);
});

test('a fit reads unchanged stock arrays through its own attributes and leaves the stock bytes alone', async () => {
  const hash = (g) => Object.entries({ ...g.attributes, index: g.index }).map(([name, a]) => [name, Buffer.from(a.array.slice().buffer).toString('base64')]);
  const plain = await mount(original), stocks = [];
  for (const set of plain.ch.lodSets) if (set) for (const part of PARTS) stocks.push(set.meshes[part]);
  plain.model.unmount();
  const before = stocks.map((mesh) => [mesh.geometry, hash(mesh.geometry)]);
  const { ch, model } = await mount(fitted);
  let shared = 0;
  {
    const fit = ch.meshes.cloth.geometry;
    const stock = before.map(([g]) => g).find((g) => g.attributes.aCloth?.array === fit.attributes.aCloth?.array);
    assert.ok(stock, 'the garment shares its unchanged arrays');
    for (const [name, a] of Object.entries(fit.attributes)) {
      assert.notEqual(a, stock.attributes[name], name + ' has its own GL buffer');
      const same = a.array === stock.attributes[name].array;
      assert.equal(same, !['position', 'normal'].includes(name), name);
      if (same) shared += a.array.byteLength;
    }
    assert.equal(fit.index.array, stock.index.array);
    assert.notEqual(fit.index, stock.index);
  }
  assert.ok(shared > 100000, String(shared));
  assert.deepEqual(before.map(([g]) => hash(g)), before.map(([, h]) => h));
  model.unmount(); ch.dispose();
  assert.deepEqual(before.map(([g]) => hash(g)), before.map(([, h]) => h));
  plain.ch.dispose();
});
test('compaction gives back only the private whole copies', () => {
  const stock = new THREE.BufferGeometry();
  stock.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0], 3));
  stock.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 1, 2, 2, 3, 3], 2));
  stock.setIndex([0, 1, 2, 1, 2, 3]);
  const fit = cloneForFit(THREE, stock, ['position']), whole = fit.attributes.position.array;
  assert.equal(fit.attributes.uv.array, stock.attributes.uv.array);
  fit.setIndex([1, 2, 3]);
  dropUnusedVertices(THREE, fit);
  assert.equal(whole.byteLength, 0);
  assert.equal(stock.attributes.position.count, 4);
  assert.deepEqual([...stock.attributes.uv.array], [0, 0, 1, 1, 2, 2, 3, 3]);
  assert.deepEqual([...stock.index.array], [0, 1, 2, 1, 2, 3]);
  assert.deepEqual([...fit.attributes.uv.array], [1, 1, 2, 2, 3, 3]);
});
