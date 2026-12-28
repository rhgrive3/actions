import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../recovery.js', import.meta.url), 'utf8');
function fixture({ query = '?map=tidewater#play', offline = false, denied = false, recent = false, sw,
  caches, timer = setTimeout } = {}) {
  const listeners = new Map(), navigations = [], storage = new Map();
  const elements = Object.fromEntries(['inkwave-startup-shell', 'inkwave-startup-retry', 'inkwave-startup-status', 'boot-error']
    .map(id => [id, { hidden: true, style: {}, addEventListener(type, fn) { this[type] = fn; } }]));
  const location = { href: 'https://fixture.invalid/actions/' + query, replace(url) { navigations.push(url); } };
  const navigator = { onLine: !offline, ...(sw ? { serviceWorker: sw } : {}) };
  const sessionStorage = {
    getItem(key) { if (denied) throw Error('SecurityError'); return storage.get(key) || null; },
    setItem(key, value) { if (denied) throw Error('SecurityError'); storage.set(key, value); }
  };
  if (recent) storage.set('inkwave-startup-recovery:/actions/', String(Date.now()));
  const history = { state: { keep: 1 }, replaceState(state, _, url) { this.saved = { state, url }; } };
  const context = vm.createContext({ URL, Date, Promise, location, navigator, sessionStorage, history,
    ...(caches ? { caches } : {}), setTimeout: timer,
    window: { isSecureContext: true },
    document: { baseURI: 'https://fixture.invalid/actions/_versions/old/', getElementById: id => elements[id] },
    addEventListener(type, fn) { listeners.set(type, fn); }, removeEventListener(type) { listeners.delete(type); }
  });
  vm.runInContext(source, context);
  return { api: context.window.__inkwaveRecovery, elements, listeners, navigations, history, storage, navigator,
    entryError() { listeners.get('error')({ target: { tagName: 'SCRIPT', type: 'module', src: 'https://fixture.invalid/actions/_versions/old/patches/loading-cache/runtime/startup.mjs' } }); } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test('missing entry module recovers without any startup module, preserving routes and storage', async () => {
  const f = fixture(); f.entryError(); await tick();
  assert.equal(f.navigations.length, 1);
  const url = new URL(f.navigations[0]);
  assert.equal(url.pathname, '/actions/'); assert.equal(url.searchParams.get('map'), 'tidewater');
  assert(url.searchParams.has('__iw_recover')); assert.equal(url.hash, '#play');
  assert.equal(f.elements['inkwave-startup-shell'].hidden, false);
  assert.equal(f.elements['inkwave-startup-retry'].hidden, false);
});
test('storage denial and repeated errors cannot create a navigation loop', async () => {
  const f = fixture({ denied: true }); f.entryError(); f.entryError(); await tick();
  assert.equal(f.navigations.length, 1);
  const retry = fixture({ denied: true, query: '?map=cargo&__iw_recover=1' });
  retry.entryError(); await tick(); assert.equal(retry.navigations.length, 0);
  let prevented = false;
  retry.elements['inkwave-startup-retry'].click({ preventDefault() { prevented = true; } });
  await tick(); assert(prevented); assert.equal(retry.navigations.length, 1);
});
test('offline failure keeps retry available without deleting caches or reloading', async () => {
  const f = fixture({ offline: true }); f.entryError(); await tick();
  assert.equal(f.navigations.length, 0); assert.equal(f.elements['inkwave-startup-retry'].hidden, false);
  assert.match(f.elements['inkwave-startup-status'].textContent, /通信が戻って/);
});
test('Firefox, Safari and Chromium module failures retry; application exceptions do not', async () => {
  for (const error of ['TypeError: Failed to fetch dynamically imported module: old.js',
    'TypeError: error loading dynamically imported module', 'TypeError: Importing a module script failed.']) {
    const f = fixture(); f.api.fail(error); await tick(); assert.equal(f.navigations.length, 1, error);
  }
  const f = fixture(); f.api.fail(new Error('undefined property')); await tick();
  assert.equal(f.navigations.length, 0); assert.equal(f.elements['inkwave-startup-retry'].hidden, false);
});
test('worker update is attempted before failed-game navigation even when menu never mounted', async () => {
  const calls = [];
  const f = fixture({ sw: { async register(url, options) {
    calls.push({ url: String(url), options }); return { async update() { calls.push('update'); } };
  } } });
  f.entryError(); await tick(); assert.equal(f.navigations.length, 1);
  assert.equal(calls[0].url, 'https://fixture.invalid/actions/sw.js');
  assert.equal(calls[0].options.scope, '/actions/'); assert.equal(calls[0].options.updateViaCache, 'none');
  assert.equal(calls[1], 'update');
});
test('registration rejection does not strand startup recovery', async () => {
  const f = fixture({ sw: { register() { return Promise.reject(Error('storage denied')); } } });
  f.entryError(); await tick(); assert.equal(f.navigations.length, 1);
});
test('recent recovery is bounded across pages and successful boot cleans the internal parameter', async () => {
  const recent = fixture({ recent: true }); recent.entryError(); await tick(); assert.equal(recent.navigations.length, 0);
  const f = fixture({ query: '?skipTitle&__iw_recover=1#play' }); f.api.ready();
  assert.equal(f.history.saved.url, 'https://fixture.invalid/actions/?skipTitle=#play');
  assert.equal(f.listeners.size, 0); f.api.fail('Failed to fetch'); await tick();
  assert.equal(f.navigations.length, 0);
});
test('modulepreload and unrelated resource errors do not restart a healthy startup', async () => {
  const f = fixture();
  f.listeners.get('error')({ target: { tagName: 'LINK', rel: 'modulepreload' } });
  f.listeners.get('error')({ target: { tagName: 'IMG' } });
  await tick(); assert.equal(f.navigations.length, 0);
});
test('a corrupt 200 entry raises a window error and still recovers before the module can execute', async () => {
  const f = fixture();
  f.listeners.get('error')({ filename: 'https://fixture.invalid/actions/_versions/old/patches/loading-cache/runtime/startup.mjs', error: new SyntaxError('Unexpected token') });
  await tick(); assert.equal(f.navigations.length, 1);
  const unrelated = fixture();
  unrelated.listeners.get('error')({ filename: 'https://fixture.invalid/neighbor/app.js', error: new SyntaxError('Unexpected token') });
  await tick(); assert.equal(unrelated.navigations.length, 0);
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('startup reaching ready cancels a pending automatic SW registration', async () => {
  const registration = deferred();
  let updates = 0;
  const f = fixture({ sw: { register: () => registration.promise }, timer() {} });
  f.entryError();
  f.api.ready();
  registration.resolve({ async update() { updates++; } });
  await tick();
  assert.equal(f.listeners.size, 0);
  assert.deepEqual(f.navigations, []);
  assert.equal(updates, 0, 'ready retires even the late registration callback');
});

test('startup reaching ready while updating a worker does not reload', async () => {
  const update = deferred();
  let updates = 0;
  const f = fixture({ sw: { async register() {
    return { update() { updates++; return update.promise; } };
  } }, timer() {} });
  f.entryError();
  await tick();
  assert.equal(updates, 1);
  f.api.ready();
  update.resolve();
  await tick();
  assert.deepEqual(f.navigations, []);
});

test('ready retires late destructive continuations of a manual recovery', async () => {
  const update = deferred(), keys = deferred();
  let skipWaiting = 0, unregistered = 0, reads = 0;
  const deleted = [];
  const retry = f => f.elements['inkwave-startup-retry'].click({ preventDefault() {} });
  const sw = { async register() { return { update: () => update.promise,
    waiting: { postMessage() { skipWaiting++; } },
    async unregister() { unregistered++; },
  }; } };
  const caches = { keys() { reads++; return keys.promise; }, async delete(name) { deleted.push(name); } };
  const beforeUpdate = fixture({ query: '?__iw_recover=1', sw, caches, timer() {} });
  retry(beforeUpdate);
  await tick();
  beforeUpdate.api.ready();
  update.resolve();
  await tick();
  assert.deepEqual([skipWaiting, unregistered, reads], [0, 0, 0]);
  assert.deepEqual(beforeUpdate.navigations, []);

  const beforeKeys = fixture({ query: '?__iw_recover=1', sw, caches, timer() {} });
  retry(beforeKeys);
  await tick();
  assert.deepEqual([skipWaiting, unregistered, reads], [1, 1, 1]);
  beforeKeys.api.ready();
  keys.resolve(['inkwave-startup-v2:/actions/:revision', 'unrelated-cache']);
  await tick();
  assert.deepEqual(deleted, []);
  assert.deepEqual(beforeKeys.navigations, []);
});

test('a broken startup still gets one bounded navigation, ignoring work that settles after the deadline', async () => {
  const registration = deferred(), timers = [];
  let updates = 0;
  const f = fixture({ sw: { register: () => registration.promise }, timer: fn => timers.push(fn) });
  f.entryError();
  assert.equal(timers.length, 1);
  timers.shift()();
  await tick();
  assert.equal(f.navigations.length, 1);
  registration.resolve({ async update() { updates++; } });
  await tick();
  assert.equal(f.navigations.length, 1);
  assert.equal(updates, 0);
});

test('going offline during recovery does not navigate or disable retry after reconnect', async () => {
  const update = deferred();
  const f = fixture({ sw: { async register() { return { update: () => update.promise }; } }, timer() {} });
  f.entryError();
  await tick();
  f.navigator.onLine = false;
  update.resolve();
  await tick();
  assert.deepEqual(f.navigations, []);
  assert.match(f.elements['inkwave-startup-status'].textContent, /通信が戻って/);
  f.navigator.onLine = true;
  f.elements['inkwave-startup-retry'].click({ preventDefault() {} });
  await tick();
  assert.equal(f.navigations.length, 1);
  assert.match(f.navigations[0], /__iw_recover/);
});

test('a registration timeout revokes late update/skip/unregister before a manual cache phase ends', async () => {
  const reg = deferred(), keys = deferred(), timers = [], effects = [];
  const f = fixture({ query: '?map=cargo&__iw_recover=1#menu', sw: { register: () => reg.promise },
    caches: { keys() { effects.push('keys'); return keys.promise; }, async delete(key) { effects.push(key); } },
    timer: fn => timers.push(fn) });
  f.elements['inkwave-startup-retry'].click({ preventDefault() {} });
  timers.shift()();
  await tick();
  reg.resolve({
    async update() { effects.push('late update'); },
    waiting: { postMessage() { effects.push('late skipWaiting'); } },
    async unregister() { effects.push('late unregister'); },
  });
  await tick();
  assert.deepEqual(effects, ['keys']);
  keys.resolve(['inkwave-startup-v2:/actions/:rev', 'unrelated-cache']);
  await tick();
  assert.deepEqual(effects, ['keys', 'inkwave-startup-v2:/actions/:rev']);
  assert.equal(f.navigations.length, 1, 'still-broken manual retry can repair and navigate once');
});

test('a cache enumeration that settles at its phase deadline cannot start a late deletion', async () => {
  const keys = deferred(), timers = [], deleted = [];
  const f = fixture({ query: '?__iw_recover=1', caches: {
    keys: () => keys.promise, async delete(key) { deleted.push(key); },
  }, timer: fn => timers.push(fn) });
  f.elements['inkwave-startup-retry'].click({ preventDefault() {} });
  timers.shift()();
  keys.resolve(['inkwave-startup-v2:/actions/:rev']);
  await tick();
  assert.deepEqual(deleted, []);
  assert.equal(f.navigations.length, 1);
});


// A worker that dies mid-answer leaves a module request open without any error.
function stallFixture({ offline = false } = {}) {
  const queue = [], listeners = new Map(), navigations = []; let observe, reloads = 0;
  const elements = Object.fromEntries(['inkwave-startup-shell', 'inkwave-startup-retry', 'inkwave-startup-status', 'boot-error']
    .map(id => [id, { hidden: true, style: {}, textContent: '', addEventListener(type, fn) { this[type] = fn; } }]));
  const context = vm.createContext({ URL, Date, Promise, navigator: { onLine: !offline },
    location: { href: 'https://fixture.invalid/actions/', replace(url) { navigations.push(url); }, reload() { reloads++; } },
    sessionStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} }, window: { isSecureContext: true },
    PerformanceObserver: class { constructor(fn) { observe = fn; } observe() {} disconnect() { observe = null; } },
    setTimeout: fn => { queue.push(fn); return queue.length; }, clearTimeout: () => { queue.length = 0; },
    document: { baseURI: 'https://fixture.invalid/actions/_versions/old/', getElementById: id => elements[id] },
    addEventListener(type, fn) { listeners.set(type, fn); }, removeEventListener() {} });
  vm.runInContext(source, context);
  return { api: context.window.__inkwaveRecovery, retry: elements['inkwave-startup-retry'], status: elements['inkwave-startup-status'], navigations,
    get reloads() { return reloads; }, get waiting() { return queue.length; },
    arrive: (entryType = 'resource', name = 'a.js') => observe?.({ getEntries: () => [{ entryType, name }] }),
    seconds(n) { for (let i = 0; i < n; i++) queue.shift()?.(); } };
}
test('a silent stall offers the button after 20 quiet seconds and never navigates by itself', async () => {
  const f = stallFixture(); f.seconds(19); assert.equal(f.retry.hidden, true);
  f.arrive(); f.seconds(19); assert.equal(f.retry.hidden, true, 'every arrival restarts the wait');
  f.seconds(1); assert.equal(f.retry.hidden, false); assert.match(f.status.textContent, /止まっている/);
  await tick(); assert.equal(f.navigations.length + f.reloads, 0);
  f.retry.click({ preventDefault() {} }); await tick(); assert.equal(f.navigations.length, 1);
});
test('a stalled offline start opens the saved snapshot again; missing data still waits for the network', async () => {
  const f = stallFixture({ offline: true }); f.seconds(20); f.retry.click({ preventDefault() {} }); await tick();
  assert.equal(f.reloads, 1); assert.equal(f.navigations.length, 0);
  const missing = stallFixture({ offline: true }); missing.api.fail('TypeError: Failed to fetch dynamically imported module: a.js');
  missing.retry.click({ preventDefault() {} }); await tick(); assert.equal(missing.reloads + missing.navigations.length, 0);
});
test('a loaded module graph ends the watch, and a late arrival takes the button away', () => {
  const done = ['mark', 'inkwave:bootstrap-import-end'];
  const f = stallFixture(); f.seconds(5); f.arrive('mark', 'inkwave:other'); f.arrive(...done); assert.equal(f.waiting, 0);
  const late = stallFixture(); late.seconds(20); late.arrive('mark', 'inkwave:other'); assert.equal(late.retry.hidden, false, 'a mark is not loading'); late.arrive(...done); assert.equal(late.retry.hidden, true);
  const ready = stallFixture(); ready.api.ready(); assert.equal(ready.waiting, 0);
});
test('an arrival after the stall takes the advice back and keeps watching', () => {
  const f = stallFixture(); f.seconds(20); assert.equal(f.retry.hidden, false);
  f.arrive(); assert.equal(f.retry.hidden, true); assert.doesNotMatch(f.status.textContent, /止まっている/);
  f.arrive(); assert.equal(f.waiting, 1, 'one watch only'); f.seconds(19); assert.equal(f.retry.hidden, true);
  f.seconds(1); assert.equal(f.retry.hidden, false);
});
test('an error after an offline stall waits for the network, and a late arrival leaves its button', async () => {
  const f = stallFixture({ offline: true }); f.seconds(20);
  f.api.fail('TypeError: Failed to fetch dynamically imported module: a.js'); f.arrive();
  assert.equal(f.retry.hidden, false); assert.match(f.status.textContent, /通信が戻って/);
  f.retry.click({ preventDefault() {} }); await tick(); assert.equal(f.reloads + f.navigations.length, 0);
});
