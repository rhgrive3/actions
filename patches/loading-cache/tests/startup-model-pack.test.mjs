import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const root = new URL('../../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const startupPath = 'patches/loading-cache/runtime/startup.mjs';
const packPath = 'inkwave-public/local-hair/game-models.mjs';
const source = read(startupPath);

test('the optional pack is registration only, with no circular boot or eager assets', () => {
  const pack = read(packPath);
  assert.match(pack, /export function installGameModelPack\(\)/);
  assert.doesNotMatch(pack, /(?:await|import\().*startup\.mjs|await\s+loadLocalOctopusAsset/);
  assert.doesNotMatch(pack, /^import .*from ['"](?:three|.*mount\.mjs)['"]/m);
});

async function boot(mode) {
  const events = [];
  const timers = new Map();
  let releaseModel, settleData, failData, calls = 0, now = 0, actualBootAt;
  const optionalPath = '../../../local-hair/game-models.mjs';
  const bootstrapPath = '../../splatoon3/bootstrap.mjs';
  const install = () => {
    events.push('register');
    if (mode === 'installer error') throw Error('optional pack incompatible');
  };
  const Import = async path => {
    if (path === bootstrapPath) { actualBootAt = now; events.push('boot'); return {}; }
    assert.equal(path, optionalPath);
    events.push('request optional module');
    if (mode === 'offline') throw Error('offline optional module');
    if (mode === 'timeout') return new Promise(resolve => { releaseModel = () => resolve({installGameModelPack:install}); });
    return { installGameModelPack: install,
      ...(mode.startsWith('data-') ? { preloadProfileModelPack() {
        events.push('preload');
        if (mode === 'data-missing') return false;
        return new Promise((resolve, reject) => { settleData = resolve; failData = reject; });
      } } : {}),
    };
  };
  const context = {
    URLSearchParams, location: {search:''}, navigator: {}, window: {},
    document: {getElementById() {}, querySelector() {}, addEventListener() {}},
    MutationObserver: class {observe() {} disconnect() {}},
    performance: {now: () => now, mark() {}, getEntriesByName: () => []},
    console: {warn() {}, error(error) { throw error; }},
    addEventListener() {},
    requestAnimationFrame(cb) { queueMicrotask(() => { now += 16; cb(); }); },
    setTimeout(cb, ms) { const id = ++calls; timers.set(id, {cb, ms}); return id; },
    clearTimeout(id) { timers.delete(id); },
    Import,
  };
  const task = vm.runInNewContext('(async () => {' + source.replaceAll('import(', 'Import(') + '})()', context);
  if (mode === 'timeout') {
    assert.equal(typeof releaseModel, 'function', 'the optional module import must be running');
    const timer = [...timers.values()].find(timer => timer.ms > 100);
    assert.ok(timer && timer.ms <= 1000, 'optional module cannot hang boot');
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    now = timer.ms;
    timer.cb();
  }
  await task;
  if (mode.startsWith('data-')) {
    await new Promise(setImmediate);
    const { marks } = context.window.__inkwaveStartup.report;
    assert.equal(timers.size, 0, 'model data cannot add a startup deadline');
    assert.ok(marks['startup-model-data-start'] <= marks['bootstrap-import-start']);
    if (mode !== 'data-missing') {
      assert.equal(marks['startup-model-data-ready'], undefined);
      assert.equal(marks['startup-model-data-unavailable'], undefined);
      now += 80;
      if (mode === 'data-ready') settleData(true); else failData(Error('late asset failure'));
      await new Promise(setImmediate);
      const verdict = mode === 'data-ready' ? 'ready' : 'unavailable';
      assert.ok(marks['startup-model-data-' + verdict] > marks['bootstrap-import-start']);
    } else assert.ok('startup-model-data-unavailable' in marks);
  }
  releaseModel?.();
  await Promise.resolve();
  const {marks, errors} = context.window.__inkwaveStartup.report;
  assert.equal(errors.length,0);
  assert.equal(marks['bootstrap-import-start'],actualBootAt,'mark the actual bootstrap import');
  assert.equal(marks['optional-model-wait-end'],actualBootAt);
  assert.ok(marks['optional-model-wait-start'] > marks['shell-frame-proxy']);
  if (mode==='timeout') assert.ok(actualBootAt > marks['optional-model-wait-start']);
  assert.equal(timers.size, 0);
  return events;
}

test('installs the fast pack once and only before boot', async () => {
  assert.deepEqual(await boot('success'), ['request optional module', 'register', 'boot']);
});
test('offline, a slow import, and installer errors cannot block native boot', async () => {
  for (const scenario of ['offline', 'timeout', 'installer error']) {
    const want = ['request optional module', ...(scenario === 'installer error' ? ['register'] : []), 'boot'];
    assert.deepEqual(await boot(scenario), want);
  }
});

test('selected data never gates or restarts bootstrap, even when late or rejected', { timeout: 1000 }, async () => {
  for (const mode of ['data-ready', 'data-error', 'data-missing']) {
    const ev = await boot(mode);
    assert.deepEqual(ev.slice(0, 2), ['request optional module', 'register']);
    assert.deepEqual(ev.slice(2).sort(), ['boot', 'preload']);
  }
});

test('startup prefetch picks one saved pack and coalesces repeated calls', async () => {
  const { resolveStyle } = await import('../../../inkwave-public/src/game/character-style.js');
  const { hasLocalReferenceHair } = await import('../../../inkwave-public/src/game/octoling-local-model.js');
  const { NATIVE_PACK_HAIR_SLOTS } = await import('../../../inkwave-public/src/game/player-look-labels.js');
  for (const [style, species, slot] of [
    [{ species:'octoling',hair:3,referenceHairSpecies:'octoling',referenceHair:'007',referenceHairFallback:3 }, 'oct', '007'],
    [{ species:'inkling',hair:5,referenceHairSpecies:'octoling',referenceHair:'007' }, 'ink', '011'],
    [{ species:'octoling',hair:3,referenceHairSpecies:'octoling',referenceHair:'007',referenceHairFallback:2 }, 'oct', '004'],
  ]) {
    let finish, reads = 0;
    const held = new Promise(r => { finish = r; }), T = {}, called = [], specs = [];
    const Import = async spec => {
      specs.push(spec);
      if (spec === 'three') return T;
      if (spec === '../src/game/character-style.js') return { resolveStyle };
      assert.equal(spec, './mount.mjs');
      return { async preloadInkWaveModelData(three, opts) {
        assert.equal(three, T);
        called.push([opts.slot,opts.assetRoot.pathname,opts.packedHair]);
        await held;
      } };
    };
    const localStorage = { getItem(k) { reads++; assert.equal(k,'inkwave.profile'); return JSON.stringify({ name:'Player',style }); } };
    const url = new URL(packPath, root);
    const body = read(packPath).replace(/^import .+\n/gm, '').replaceAll('import.meta.url','url.href').replaceAll('import(','Import(').replace(/^export /gm,'');
    const preload = new Function('url','localStorage','Import','NATIVE_PACK_HAIR_SLOTS','hasLocalReferenceHair',body+'\nreturn preloadProfileModelPack;')(url,localStorage,Import,NATIVE_PACK_HAIR_SLOTS,hasLocalReferenceHair);
    const first = preload(); assert.equal(preload(), first);
    await new Promise(setImmediate);
    assert.equal(reads, 1);
    assert.deepEqual(specs, ['../src/game/character-style.js','three','./mount.mjs']);
    assert.deepEqual(called, [[slot,new URL('./'+species+'/',url).pathname,true]]);
    finish(); assert.equal(await first, true); assert.equal(preload(), first);
  }
});

test('Octoling archives load on visible swim, update the active rig and survive teardown', async () => {
  const character = read('inkwave-public/src/game/character.js');
  const start = character.indexOf('    this.squidRoot.visible = sU > 0.001;');
  const end = character.indexOf('\n  }', start);
  const makeUpdate = new Function('requestLocalOctopusAsset',
    'return function(sU) {\n' + character.slice(start, end) + '\n}');
  const applyStart=character.indexOf('  _applyOctopusAsset(asset) {');
  const applyEnd=character.indexOf('\n  }',applyStart)+4;
  assert.ok(applyStart>=0&&applyEnd>applyStart);
  const makeApply=new Function('createOctopusSwimMaterials','return ({'+character.slice(applyStart,applyEnd)+'})._applyOctopusAsset;');
  const parts = ['body', 'ghost', 'dark', 'eyes'];
  const material = part => ({ part, disposed: 0, dispose() { this.disposed++; } });
  const makeActor = species => {
    const old = Object.fromEntries(parts.map(part => [part, material(part)]));
    const squid = Object.fromEntries(parts.map(part => [part, {material: old[part]}]));
    const oldMeshes = {body: {material:old.body}, ghost: {material:old.ghost}};
    const rig = {oldMeshes, refreshes: 0, refreshGeometry() { this.refreshes++; }};
    const actor = {style: {species}, squidRoot: {}, squid, _ownMats: Object.values(old), sourceMotion: {squidRig: rig}};
    return {actor, old, rig};
  };
  const asset = { kind:'octopus-archive', body:{count:9510}, dark:{count:0}, eyes:{count:100} };
  let resolveArchive, requests = 0, madeMaterials = 0;
  const pending = new Promise(resolve => { resolveArchive = resolve; });
  const update = makeUpdate(() => { requests++; return pending; });
  const apply = makeApply(() => {
    madeMaterials++;
    return Object.fromEntries(parts.map(part => [part, material(part)]));
  });
  const { actor, old, rig } = makeActor('octoling');
  const disposed = makeActor('octoling');
  actor._applyOctopusAsset=disposed.actor._applyOctopusAsset=apply;
  update.call(makeActor('inkling').actor, 1);
  update.call(actor, 0);
  assert.equal(requests, 0, 'normal boot and non-Octoling swim should not request archive data');
  update.call(actor, 1);
  update.call(actor, 1);
  assert.equal(requests, 1, 'a single actor attaches a single handler while resources are pending');
  update.call(disposed.actor, 1);
  disposed.actor._sourceMotionDisposed = true;
  update.call(actor,0);
  resolveArchive(asset);
  await pending;
  assert.equal(madeMaterials,0,'resolution queues the archive, without touching meshes');
  assert.equal(actor._pendingOctopusAsset,asset);
  assert.equal(disposed.actor._pendingOctopusAsset,undefined);
  update.call(disposed.actor,1); update.call(actor,0);
  assert.equal(madeMaterials,0,'hidden and disposed actors are not upgraded');
  update.call(actor,1); update.call(actor,1);
  assert.equal(madeMaterials,1,'first visible swim tick applies the queued archive once');
  assert.equal(actor._pendingOctopusAsset,null);
  assert.equal(actor.squid.kind, 'octopus-archive');
  assert.equal(rig.refreshes, 1, 'retarget skin/eyes even if the actor has not changed LOD');
  for (const part of parts) {
    assert.equal(actor.squid[part].geometry, asset[part === 'ghost' ? 'body' : part]);
    assert.equal(old[part].disposed, 1);
    assert.ok(actor._ownMats.includes(actor.squid[part].material));
    if (rig.oldMeshes[part]) assert.equal(rig.oldMeshes[part].material, actor.squid[part].material);
  }
});
