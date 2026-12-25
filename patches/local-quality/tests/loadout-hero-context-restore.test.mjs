import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const runtime = fs.readFileSync(new URL('../menu-weapon-art.mjs', import.meta.url), 'utf8');
const showcase = adaptBuildSource('src/game/showcase.js', fs.readFileSync('inkwave-public/src/game/showcase.js', 'utf8'));
function section(source, a, b) {
  const i = source.indexOf(a), j = source.indexOf(b, i + a.length);
  assert.ok(i >= 0 && j > i, a);
  return source.slice(i, j);
}
const portrait = new Function('copyCanvas', 'return ({'
  + section(showcase, '  portrait(req, cb) {', '\n  _portraitStep()') + '}).portrait')(cv => cv);
const finishRead = new Function('read', 'r', 'kind', 'req', 'buf', 'S', 'document',
  section(showcase, '    return read.then(() => {', '\n    });') + '\n    });');

function fixture(touch = true) {
  const trace = [], timers = new Map(), events = new Map(), classSet = new Set(['iw-loadout']);
  let next = 0, now = 0, hidden = false, host, lost = false;
  const classes = set => ({ contains: name => set.has(name), add: name => set.add(name), remove: name => set.delete(name),
    toggle: (name, enabled) => enabled ? set.add(name) : set.delete(name) });
  const surface = {
    addEventListener(name, listener) { events.set(name, listener); },
    removeEventListener(name, listener) { if (events.get(name) === listener) events.delete(name); },
  };
  const sc = { r: {domElement: surface}, _pcache: new Map(), _pq: [],
    CharacterClass: { requireWeaponOpponentPalette() { return false; } },
    _c2: {set: () => ({getHexString: () => 'ffaa33'})},
    portrait(req, callback) { trace.push(req); return portrait.call(this, req, callback); },
  };
  const G = { game: {showcase: sc, R: {_contextLost: false}}, teamColors: [null, {teamColor: 'purple'}] };
  const style = {species: 'octoling', referenceHair: '006', outfit: 3};
  const screen = {
    isConnected: true, matches: s => s === '.iw-loadout', classList: classes(classSet),
    querySelector: name => name === '.iw-loadout__hero' ? host : null,
    insertBefore(element) { host = element; },
  };
  const scr = {el: screen, destroy() { screen.isConnected = false; if (host) host.isConnected = false; }};
  const menus = {current: 'loadout', _scr: scr, _style: () => style, _accent: () => ['#ffaa33']};
  const document = {
    documentElement: {classList: {contains: name => touch && name === 'iw-touch'}},
    get hidden() { return hidden; },
    createElement(tag) {
      if (tag === 'canvas') return { getContext: () => ({ createImageData: () => ({data: new Uint8Array(4)}), putImageData() {} }) };
      return {isConnected: true, children: [], dataset: {}, classList: classes(new Set()),
        setAttribute() {}, appendChild(cv) { this.children.push(cv); }, querySelector() { return this.children[0]; },
        querySelectorAll() { return [...this.children]; }};
    },
  };
  const api = {
    G, document, queueMicrotask, on() {},
    setTimeout(fn, delay) { timers.set(++next, {fn, at: now + delay}); return next; },
    clearTimeout(token) { timers.delete(token); },
    installClassPictures() {}, installWeaponSort() {}, installWeaponBoard: () => {},
    requestWeaponThumb() {}, refreshTileThumb() {},
    hasLocalReferenceHeadInstaller: () => true,
    shownModelId: id => id, figureKind: id => id === 'roller' ? 'heroRoller' : 'hero',
  };
  // The declarations are exported by the real module; evaluate those same bodies with local DOM/renderer boundaries.
  const captured = new Function(...Object.keys(api),
    (section(runtime, 'export function mountWeaponScreen(', '\n/** The player changed how') +
     section(runtime, 'let loadoutPack;', '\n/**\n * Home:')).replaceAll('export function', 'function') +
    '\nreturn { mountWeaponScreen, showLoadoutHero };')(...Object.values(api));
  captured.mountWeaponScreen(menus, [], {}, 'roller');
  return {
    trace, G, style, menus, events,
    host: () => host,
    focus: id => captured.showLoadoutHero(menus, id),
    changeVisibility(value) { hidden = value; },
    lose() { lost = true; G.game.R._contextLost = true; events.get('webglcontextlost')?.(); },
    restore() { lost = false; G.game.R._contextLost = false; events.get('webglcontextrestored')?.(); },
    leave() { scr.destroy(); menus.current = 'main'; menus._scr = {}; },
    advance: async elapsed => {
      const deadline = now + elapsed;
      for (;;) {
        await Promise.resolve(); await Promise.resolve();
        const item = [...timers].find(([, task]) => task.at <= deadline);
        if (!item) break;
        timers.delete(item[0]); now = item[1].at; item[1].fn();
      }
      now = deadline;
    },
    take() {
      const job = sc._pq.shift();
      assert.ok(job, 'submitted portrait');
      sc._portraitInFlight ??= new Map();
      sc._portraitInFlight.set(job.key, job.cbs);
      return job;
    },
    async complete(job, alpha = 0) {
      const cv = await finishRead(Promise.resolve(), {getContext: () => ({isContextLost: () => lost})},
        job.req.kind, job.req, new Uint8Array([100, 50, 25, alpha]), 1, document);
      sc._portraitInFlight.delete(job.key);
      for (const cb of [...job.cbs]) cb(cv);
      await Promise.resolve();
      return cv;
    },
  };
}

for (const touch of [true, false]) {
  test(`loadout keeps the selected character after a rejected current GPU readback (touch=${touch})`, async () => {
    const r = fixture(touch); await r.advance(0);
    const lost = r.take(); r.lose(); r.changeVisibility(true);
    if (touch) assert.equal(await r.complete(lost, 255), null);
    r.changeVisibility(false); r.restore(); r.restore();
    if (!touch) {
      await r.advance(250);
      assert.equal(r.trace.length, 1, 'do not rejoin an unresolved readback');
      assert.equal(await r.complete(lost, 0), null);
    }
    await r.advance(250);
    assert.equal(r.trace.length, 2);
    assert.equal(r.trace[0].size, touch ? 640 : 1024);
    assert.deepEqual(r.trace[1], r.trace[0], 'no alternative portrait, size, appearance or weapon handed to Showcase');
    const cv = await r.complete(r.take(), 255);
    assert.equal(r.host().children[0], cv);
    assert.equal(r.host().classList.contains('has-hero'), true);
    r.lose(); r.restore(); await r.advance(250);
    assert.equal(r.trace.length, 2, 'a working CPU canvas survives the next loss and restore');
  });
}

test('ordinary failure has no speculative retry; the normal selection stays unchanged', async () => {
  const r = fixture(); await r.advance(0);
  assert.equal(await r.complete(r.take()), null);
  await r.advance(5000);
  assert.equal(r.trace.length, 1);
  r.focus('shooter'); await r.advance(250);
  const current = r.take(), cv = await r.complete(current, 255);
  assert.equal(r.host().children[0], cv);
  assert.equal(r.trace[1].weapon, 'shooter');
});

test('retired weapon screen cannot request a portrait on restoration', async () => {
  const r = fixture(); await r.advance(0); const job = r.take(); r.lose(); r.leave(); r.restore();
  assert.equal(r.events.size, 0);
  await r.complete(job, 0); await r.advance(250);
  assert.equal(r.trace.length, 1);
  assert.deepEqual(r.host().children, []);
});

test('restoration recovers only the latest weapon selection, not the initially equipped one', async () => {
  const r = fixture(); await r.advance(0); const stale = r.take();
  r.focus('shooter'); await r.advance(250);
  const newest = r.take(); r.lose();
  await r.complete(stale, 255); await r.complete(newest, 255);
  r.restore(); await r.advance(250);
  assert.deepEqual(r.trace.map(q => q.weapon), ['roller', 'shooter', 'shooter']);
  assert.deepEqual(r.trace[2], r.trace[1]);
});

test('a restore followed by logical departure during a wipe cannot reopen the old request', async () => {
  const r = fixture(); await r.advance(0); const job = r.take();
  r.lose(); r.restore();
  r.menus.current = 'locker'; // A wipe publishes the destination before retiring the old mounted screen.
  await r.complete(job, 0); await r.advance(250);
  assert.equal(r.trace.length, 1);
});

test('a recovery attempt that also fails does not spin retries', async () => {
  const r = fixture(); await r.advance(0); const job = r.take();
  r.lose(); assert.equal(await r.complete(job, 255), null);
  r.restore(); r.restore(); await r.advance(250);
  assert.equal(r.trace.length, 2);
  r.restore();
  await r.complete(r.take(), 0); await r.advance(5000);
  assert.equal(r.trace.length, 2);
});
