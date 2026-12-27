import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { World, makeBuild, REV_A } from './worker-fixture.mjs';

const prefix = 'inkwave-startup-v2:/actions/:';
const asset = (revision, path = 'src/main.js') => `_versions/${revision}/${path}`;
const get = async (w, path, opts) => (await w.request(path, opts)).response;
const recoverySource = fs.readFileSync(new URL('../recovery.js', import.meta.url), 'utf8');
const startupSource = fs.readFileSync(new URL('../runtime/startup.mjs', import.meta.url), 'utf8');

test('INKWAVE_SKIP_WAITING message triggers skipWaiting while install never does', async () => {
  const world = new World();
  const build = makeBuild();
  world.serve(build);
  const worker = world.worker(build);
  await worker.install();
  assert.equal(worker.counts.skipWaiting, 0);
  await worker.message({ type: 'INKWAVE_SKIP_WAITING' });
  assert.equal(worker.counts.skipWaiting, 1);
});

test('populate deletes a corrupted existing entry and refetches verified bytes instead of aborting install', async () => {
  const world = new World();
  const build = makeBuild();
  world.serve(build);
  const cache = await world.caches.open(prefix + REV_A);
  await cache.put(world.url(asset(REV_A)), new Response('corrupted bytes'));
  const worker = world.worker(build);
  await worker.install();
  await worker.activate();
  assert.equal(await (await cache.match(world.url(asset(REV_A)))).text(), 'export const v=1;');
  assert.equal((await worker.status()).offlineReady, true);
});

test('boot recovery also repairs corrupted non-JS precache entries (e.g. JSON)', async () => {
  const world = new World();
  const build = makeBuild();
  world.serve(build);
  const worker = world.worker(build);
  await worker.install();
  await worker.activate();
  const jsonUrl = world.url(asset(REV_A, 'profile.json'));
  world.maps.get(prefix + REV_A).get(jsonUrl).body = Buffer.from('corrupt json');
  world.route('./?__iw_recover=1', 'fresh index', 200, { 'Content-Type': 'text/html' });
  const res = await get(worker, './?__iw_recover=1', { mode: 'navigate' });
  assert.equal(await res.text(), 'fresh index');
  assert.equal(world.maps.get(prefix + REV_A).has(jsonUrl), false);
});

test('manual retry after automatic recovery clears only scoped startup caches and unregisters SW', async () => {
  let replaced = null;
  let unregistered = 0;
  let skipWaitingSent = 0;
  const deletedCaches = [];
  const listeners = new Map();
  const retryEl = { hidden: true, href: '', addEventListener(t, fn) { listeners.set(t, fn); } };
  const statusEl = { textContent: '' };
  const shellEl = { hidden: false, style: {} };
  const sandbox = {
    URL,
    Date,
    Promise,
    setTimeout,
    clearTimeout,
    window: { isSecureContext: true },
    location: { href: 'https://example.test/inkwave/?__iw_recover=1', replace(u) { replaced = u; } },
    history: { state: null, replaceState() {} },
    navigator: {
      onLine: true,
      serviceWorker: {
        register: async () => ({
          update: async () => {},
          waiting: { postMessage(msg) { if (msg?.type === 'INKWAVE_SKIP_WAITING') skipWaitingSent++; } },
          unregister: async () => { unregistered++; return true; },
        }),
      },
    },
    caches: {
      keys: async () => ['inkwave-startup-v2:/inkwave/:rev1', 'inkwave-startup-v2:/inkwave/:state', 'other-app-cache'],
      delete: async k => { deletedCaches.push(k); return true; },
    },
    document: {
      baseURI: 'https://example.test/inkwave/',
      getElementById: id => ({ 'inkwave-startup-retry': retryEl, 'inkwave-startup-status': statusEl, 'inkwave-startup-shell': shellEl })[id] || null,
    },
    sessionStorage: { getItem: () => null, setItem() {} },
    addEventListener() {},
    removeEventListener() {},
  };
  vm.runInNewContext(recoverySource, sandbox);
  listeners.get('click')({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 30));
  assert.equal(skipWaitingSent, 1);
  assert.equal(unregistered, 1);
  assert.deepEqual(deletedCaches, ['inkwave-startup-v2:/inkwave/:rev1', 'inkwave-startup-v2:/inkwave/:state']);
  assert.ok(replaced && replaced.includes('__iw_recover='));
});

async function startupUpdateFixture({ failSend = false, clock = Date, monotonic } = {}) {
  const sends = [], reloads = [], swListeners = new Map(), docListeners = new Map(), listeners = new Map();
  const timers = new Map(), observers = [], idle = [];
  let timerID = 0, updateCalls = 0, buttonClick = null;
  const badge = {
    hidden: true, textContent: '', classList: { toggle() {}, remove() {} },
    appendChild(child) { buttonClick = child.click; },
  };
  const ui = { dataset: { screen: 'title' } };
  const old = {};
  const waiting = { postMessage(msg) {
    sends.push(msg.type);
    if (failSend) throw Error('waiting worker disappeared');
  } };
  const registration = {
    waiting, installing: null, active: old,
    addEventListener() {}, update: async () => { updateCalls++; },
  };
  const sw = {
    controller: old, ready: Promise.resolve(registration), register: async () => registration,
    addEventListener(type, fn) { swListeners.set(type, fn); },
  };
  const G = { mode: 'menu' }, navigator = { onLine: true, serviceWorker: sw };
  const body = startupSource
    .replace("import('../../../local-hair/game-models.mjs')", 'Promise.resolve(null)')
    .replace("await import('../../splatoon3/bootstrap.mjs');", '/* stubbed bootstrap */');
  const document = {
    visibilityState: 'visible', body: {},
    getElementById: id => id === 'inkwave-cache-status' ? badge : null,
    querySelector: sel => sel === '.iw-ui' ? ui : null,
    createElement: () => ({ addEventListener(type, fn) { this[type] = fn; } }),
    addEventListener(type, fn) { docListeners.set(type, fn); },
  };
  const sandbox = {
    URL, URLSearchParams, Date: clock, WeakMap, WeakSet, Promise,
    setTimeout(fn, delay) { timers.set(++timerID, { fn, delay }); return timerID; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame: fn => queueMicrotask(fn), requestIdleCallback: fn => idle.push(fn),
    performance: { now: () => 1, mark() {}, getEntriesByName: () => [] },
    console,
    MutationObserver: class { constructor(fn) { observers.push(fn); } observe() {} disconnect() {} },
    window: { isSecureContext: true, __G: G },
    location: { href: 'https://example.test/inkwave/', search: '',
      reload() { reloads.push([ui.dataset.screen, G.mode, document.visibilityState, navigator.onLine]); } },
    navigator, document, addEventListener(type, fn) { listeners.set(type, fn); },
  };
  await vm.runInNewContext(`(async () => {\n${body}\n})()`, sandbox);
  if (monotonic) sandbox.performance.now = monotonic;
  sandbox.window.__inkwaveStartup.engineReady({ bootMs: 10 });
  assert.equal(idle.length, 1);
  await idle.shift()();
  assert.equal(typeof buttonClick, 'function', 'update apply button should be mounted');
  return {
    sends, reloads, waiting, registration, badge, navigator, document,
    get updateCalls() { return updateCalls; },
    click() { buttonClick(); },
    changeScreen(screen, mode) { ui.dataset.screen = screen; G.mode = mode; observers[0](); },
    activate(controller = waiting) {
      if (registration.waiting === controller) registration.waiting = null;
      sw.controller = controller;
      registration.active = controller;
      swListeners.get('controllerchange')();
    },
    expire() {
      const rows = [...timers.entries()].filter(([, timer]) => timer.delay === 30000);
      assert.equal(rows.length, 1, 'one bounded activation wait');
      const [[id, timer]] = rows;
      timers.delete(id); timer.fn();
    },
    visibility(value) { document.visibilityState = value; docListeners.get('visibilitychange')(); },
    online(value) { navigator.onLine = value; listeners.get(value ? 'online' : 'offline')(); },
  };
}

test('update applies once when its selected worker claims a visible, safe menu', async () => {
  const f = await startupUpdateFixture();
  f.click(); f.click();
  assert.deepEqual(f.sends, ['INKWAVE_SKIP_WAITING']);
  assert.deepEqual(f.reloads, []);
  f.activate(); f.activate();
  f.changeScreen('main', 'menu');
  assert.deepEqual(f.reloads, [['title', 'menu', 'visible', true]]);
  assert.equal(f.updateCalls, 0);
});

test('activation during startup or gameplay waits until the genuine safe menu', async () => {
  for (const [screen, mode] of [['loading', 'menu'], ['', 'menu'], ['', 'match'], ['pause', 'match'], ['results', 'match'], ['main', 'match']]) {
    const f = await startupUpdateFixture();
    f.click();
    f.changeScreen(screen, mode);
    f.activate();
    assert.deepEqual(f.reloads, [], screen);
    f.changeScreen('results', 'match');
    assert.deepEqual(f.reloads, [], screen);
    f.changeScreen('main', 'menu');
    assert.deepEqual(f.reloads, [['main', 'menu', 'visible', true]], screen);
  }
});

test('an old or unrelated controller cannot consume the explicit update intent', async () => {
  const f = await startupUpdateFixture();
  f.click();
  f.activate({});
  assert.deepEqual(f.reloads, []);
  f.activate();
  assert.deepEqual(f.reloads, [['title', 'menu', 'visible', true]]);
  const noClick = await startupUpdateFixture();
  noClick.activate(); noClick.changeScreen('main', 'menu');
  assert.deepEqual(noClick.reloads, []);
});

test('hidden or offline menus finish the explicit update on foreground reconnect', async () => {
  const f = await startupUpdateFixture();
  f.click(); f.visibility('hidden'); f.online(false);
  f.activate();
  assert.deepEqual(f.reloads, []);
  f.visibility('visible');
  assert.deepEqual(f.reloads, []);
  f.online(true);
  assert.deepEqual(f.reloads, [['title', 'menu', 'visible', true]]);
});

test('activation timeout does not authorize a later surprise reload, and a stuck worker can be retried', async () => {
  const late = await startupUpdateFixture();
  late.click(); late.expire(); late.activate();
  assert.deepEqual(late.reloads, []);
  late.changeScreen('main', 'menu');
  assert.deepEqual(late.reloads, []);

  const retry = await startupUpdateFixture();
  retry.click(); retry.expire(); retry.click();
  assert.deepEqual(retry.sends, ['INKWAVE_SKIP_WAITING', 'INKWAVE_SKIP_WAITING']);
  retry.activate();
  assert.deepEqual(retry.reloads, [['title', 'menu', 'visible', true]]);
});

test('fallbacks keep an explicit menu click, never reload from a detached match button', async () => {
  const stale = await startupUpdateFixture();
  stale.registration.waiting = null;
  stale.changeScreen('pause', 'match');
  stale.click();
  assert.deepEqual(stale.reloads, []);
  stale.changeScreen('main', 'menu');
  stale.click();
  assert.deepEqual(stale.reloads, [['main', 'menu', 'visible', true]]);
  const failure = await startupUpdateFixture({ failSend: true });
  failure.click();
  assert.deepEqual(failure.reloads, [['title', 'menu', 'visible', true]]);
});

test('an acknowledged update cannot reload once an unrelated worker has taken over', async () => {
  const f = await startupUpdateFixture();
  f.click(); f.changeScreen('results', 'match'); f.activate();
  f.activate({ other: true }); f.changeScreen('main', 'menu');
  assert.deepEqual(f.reloads, []);
  f.activate(); // even a later event for the retired target needs a new click
  assert.deepEqual(f.reloads, []);
});

test('controllerchange may precede an expired timeout task after tab suspension', async () => {
  let now = 100000;
  const clock = class extends Date { static now() { return now; } };
  const f = await startupUpdateFixture({ clock });
  f.click(); f.visibility('hidden'); now += 61000;
  f.activate(); f.visibility('visible');
  assert.deepEqual(f.reloads, []);
});

test('monotonic expiry guards clock rollback but does not expire an acknowledged long match', async () => {
  let wall = 100000, elapsed = 10;
  const clock = class extends Date { static now() { return wall; } };
  const f = await startupUpdateFixture({ clock, monotonic: () => elapsed });
  f.click(); wall -= 1000; elapsed += 31000; f.activate();
  assert.deepEqual(f.reloads, []);

  const during = await startupUpdateFixture({ clock, monotonic: () => elapsed });
  during.click(); during.changeScreen('loading', 'menu'); during.activate();
  during.changeScreen('', 'match'); wall += 300000; elapsed += 300000;
  during.changeScreen('results', 'match');
  assert.deepEqual(during.reloads, []);
  during.changeScreen('main', 'menu');
  assert.deepEqual(during.reloads, [['main', 'menu', 'visible', true]]);
});
