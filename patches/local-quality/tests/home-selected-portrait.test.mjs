import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { installPortraitWork } from '../portrait-work.mjs';
import { getPlatformLifecycle, PlatformFrameDriver } from '../platform-lifecycle.mjs';
import { hasLocalReferenceHair } from '../../../inkwave-public/src/game/octoling-local-model.js';
import { NATIVE_PACK_HAIR_SLOTS } from '../../../inkwave-public/src/game/player-look-labels.js';

const read = path => fs.readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
const homeSource = process.env.HOME_PORTRAIT_NEGATIVE_SOURCE
  ? fs.readFileSync(process.env.HOME_PORTRAIT_NEGATIVE_SOURCE, 'utf8')
  : read('patches/local-quality/menu-weapon-art.mjs');

async function fixture({ installer = true, touch = true, platformTiming = false, initiallyHidden = false, devicePixelRatio = 1 } = {}) {
  const timers = new Map(), surfaceEvents = new Map(), requests = [], toasts = [];
  let now = 0, id = 0, available = installer, hidden = initiallyHidden, frames = 0;
  const rafs = new Map(), documentEvents = new Map();
  const setTimeout = (f, ms) => { timers.set(++id, [now + ms, f]); return id; };
  const clearTimeout = key => timers.delete(key);
  const advance = async ms => {
    const deadline = now + ms;
    for (;;) {
      await Promise.resolve(); await Promise.resolve();
      const item = [...timers].filter(([, [t]]) => t <= deadline).sort((a, b) => a[1][0] - b[1][0])[0];
      if (!item) break;
      const [key, [when, f]] = item; timers.delete(key); now = when; f();
    }
    now = deadline;
    await Promise.resolve(); await Promise.resolve();
  };
  const surface = {
    addEventListener: (name, fn) => surfaceEvents.set(name, fn),
    removeEventListener: (name, fn) => { if (surfaceEvents.get(name) === fn) surfaceEvents.delete(name); },
  };
  const sc = {
    r: { domElement: surface },
    portrait(req, receive) {
      const entry = { req, receive, cancelled: false };
      requests.push(entry);
      return { cancel() { entry.cancelled = true; } };
    },
    _releasePortraitTargets() {},
  };
  const document = {
    get hidden() { return hidden; },
    addEventListener(name, fn) {
      let handlers = documentEvents.get(name);
      if (!handlers) documentEvents.set(name, (handlers = new Set()));
      handlers.add(fn);
    },
    removeEventListener(name, fn) { documentEvents.get(name)?.delete(fn); },
    documentElement: { classList: { contains: key => key === 'iw-touch' && touch } },
    createElement() { return { className: '', isConnected: true, dataset: {}, children: [], setAttribute() {},
      replaceChildren(...children) { this.children = children; } }; },
  };
  const performance = { now: () => now };
  if (platformTiming) {
    const env = { document, performance, Date: { now: performance.now }, setTimeout, clearTimeout,
      requestAnimationFrame(f) { rafs.set(++id, f); return id; },
      cancelAnimationFrame(key) { rafs.delete(key); },
    };
    const driver = new PlatformFrameDriver(getPlatformLifecycle(env), () => frames++);
    driver.start();
  }
  const setHidden = value => {
    hidden = value;
    for (const handler of [...(documentEvents.get('visibilitychange') || [])]) handler();
  };
  const frame = () => {
    const item = rafs.entries().next().value;
    if (!item) return false;
    rafs.delete(item[0]); item[1](now); return true;
  };
  const G = { game: { showcase: sc, R: { _contextLost: false } }, teamColors: [null, { getHexString: () => 'aaaaaa' }] };
  const bindings = {
    G, document, LANG:'ja', on() {}, shownModelId: id => id, figureKind: () => 'hero', setTimeout, clearTimeout,
    performance, globalThis: { devicePixelRatio }, ensureLoadoutPack: async () => available,
  };
  const entry = homeSource.indexOf('const isTouch = '), end = homeSource.indexOf('/** Home "current weapon" card');
  assert.ok(entry >= 0 && end > entry);
  const ops = new Function(...Object.keys(bindings),
    homeSource.slice(entry, end).replaceAll('\nexport function', '\nfunction')
    + '\nreturn { showHomeHero, releaseHomeFigure };')(...Object.values(bindings));

  function page(style = { species: 'inkling', hair: 2, outfit: 4, referenceHairSpecies: 'inkling', referenceHair: '005' },
    current = 'main', color = '#ff8a14', weapon = 'shooter') {
    const screen = {
      host: null, isConnected: true, querySelector: () => null,
      insertBefore(host) { this.host = host; },
    };
    const menus = { current, _scr: { el: screen }, _accent: () => [color], _style: () => style,
      toast: (message, options) => toasts.push({ message, options }) };
    ops.showHomeHero(menus, screen, weapon, current === 'online'
      ? { cls: 'iw-hub__hero', before: '.iw-head', touch: false } : undefined);
    return { menus, screen, leave() {
      menus.current = 'settings'; menus._scr.destroy?.();
      screen.isConnected = false;
      if (screen.host) {
        screen.host.isConnected = false;
        for (const child of screen.host.children) child.isConnected = false;
      }
    } };
  }
  const canvas = (size = touch ? 640 : 1024) => ({ width: size, height: size, isConnected: false });
  return { advance, page, canvas, surfaceEvents, requests, toasts, G, timers, release: ops.releaseHomeFigure,
    setInstaller: value => { available = value; }, setHidden, frame, frames: () => frames, documentEvents };
}

test('first Home uses the exact mounted pack and a matching warm revisit does not render again', async () => {
  const h = await fixture(), p = h.page();
  await h.advance(0);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].req.referenceHead, true);
  assert.equal(h.requests[0].req.style.referenceHair, '005');
  assert.equal(h.requests[0].req.style.outfit, 4);
  assert.equal(h.requests[0].req.size, 640);
  assert.equal(h.requests[0].receive.profilePortraitCurrent(), true);
  assert.equal(p.screen.host.dataset.portraitState, 'loading');
  const cv = h.canvas(); h.requests[0].receive(cv);
  assert.equal(p.screen.host.children[0], cv);
  assert.equal(p.screen.host.dataset.portraitState, 'ready');
  p.leave();
  const same = h.page(); await h.advance(0);
  assert.equal(h.requests.length, 1);
  assert.equal(same.screen.host.children[0], cv);
  assert.match(cv.className, /is-kept/);
});

test('high-DPI Home keeps one bounded figure and restores it before paint without more rendering', async () => {
  const h = await fixture({ devicePixelRatio: 3 });
  const first = h.page();
  await h.advance(0);
  assert.equal(h.requests[0].req.size, 896);
  const canvas = h.canvas(896);
  h.requests[0].receive(canvas);
  first.leave();
  for (let i = 0; i < 25; i++) {
    const next = h.page();
    assert.equal(next.screen.host.children[0], canvas, 'no timer or next frame required');
    assert.equal(next.screen.host.dataset.portraitState, 'ready');
    next.leave();
  }
  await h.advance(30000);
  assert.equal(h.requests.length, 1);
  assert.equal(h.timers.size, 0);
  assert.equal(h.surfaceEvents.size, 0);
  h.release();
  assert.equal(canvas.width, 0);
});

test('abandoned models retry promptly and a visible timeout cannot rejoin a stalled GPU read', async () => {
  const h = await fixture(), page = h.page();
  let releases = 0;
  h.G.game.showcase._releasePortraitTargets = final => { assert.equal(final, false); releases++; };
  await h.advance(0);
  h.requests[0].receive.profilePortraitAbandoned();
  await h.advance(350);
  assert.equal(h.requests.length, 2);
  assert.equal(releases, 1);
  await h.advance(15350);
  assert.equal(h.requests.length, 2);
  await h.advance(350);
  assert.equal(h.requests.length, 3);
  assert.notEqual(h.requests[2].req.homePortraitEpoch, h.requests[1].req.homePortraitEpoch);
  page.leave();
  assert.equal(releases, 3, 'a canceled submission does not need a callback for target cleanup');
  h.requests[2].receive.profilePortraitAbandoned();
  await h.advance(30000);
  assert.equal(h.requests.length, 3);
});

test('cold static Home warms once and renders the full-detail selected figure within idle deadlines', async t => {
  const original = globalThis.requestIdleCallback, tasks = [], updates = [];
  globalThis.requestIdleCallback = fn => tasks.push(fn);
  t.after(() => {
    if (original) globalThis.requestIdleCallback = original;
    else delete globalThis.requestIdleCallback;
  });
  const G = { env: {}, game: { mobile: { touch: true } } };
  let warms = 0, delivered;
  class Showcase {
    _warmup() { this._warmState = 'busy'; warms++; }
    _portraitStep() { throw Error('unexpected native portrait'); }
    _anim() { return {}; }
    _renderPortrait(req) {
      assert.equal(this._portraitActiveCharacter.tier, 'hero');
      assert.equal(this._portraitActiveCharacter.dance, 'weapon_display');
      assert.equal(this._portraitActiveCharacter.wDance, 1);
      return Promise.resolve({ width: req.size, height: req.size });
    }
  }
  installPortraitWork(Showcase, G, cv => ({ ...cv }), new Set());
  const sc = Object.assign(new Showcase(), {
    _pcache: new Map(), _pq: [], scene: { remove() {} },
    _c2: { set: () => ({ clone: () => ({}) }) },
    CharacterClass: class {
      _localOctolingHeadReady = Promise.resolve(true);
      setLod(tier) { this.tier = tier; }
      setDance(name) { this.dance = name; }
      update(dt, animation) { updates.push(animation.time); }
    },
  });
  const job = { key: 'home', req: { kind: 'hero', size: 896, referenceHead: true }, cbs: [] };
  sc._pq.push(job);
  sc._portraitStep();
  assert.equal(warms, 0, 'no subscribers');
  job.cbs.push(cv => { delivered = cv; });
  sc._portraitStep(); sc._portraitStep();
  assert.equal(warms, 1);
  sc._warmState = 'done'; sc._portraitStep();
  const tick = remaining => tasks.shift()({ timeRemaining: () => remaining });
  tick(10); await Promise.resolve(); tick(10);
  tick(0); assert.equal(updates.length, 1, 'a timeout advances just one step');
  tick(10); assert.equal(updates.length, 5, 'spare time is capped at four steps');
  while (tasks.length) tick(10);
  await Promise.resolve();
  assert.deepEqual(updates, Array.from({ length: 14 }, (_, i) => i / 30));
  assert.equal(delivered.width, 896);
  assert.equal(sc._pcache.size, 0);
  assert.equal(sc._lockerPortraitCharacter, null);
});

test('outfit, species, accent and weapon changes do not display or cache the previous selection', async () => {
  const h = await fixture({ touch: false });
  for (const [style, color, weapon] of [
    [{ species: 'inkling', hair: 2, outfit: 4 }, '#ff8a14', 'shooter'],
    [{ species: 'inkling', hair: 2, outfit: 5 }, '#ff8a14', 'shooter'],
    [{ species: 'octoling', hair: 2, outfit: 5 }, '#ff8a14', 'shooter'],
    [{ species: 'octoling', hair: 2, outfit: 5 }, '#00ff00', 'shooter'],
    [{ species: 'octoling', hair: 2, outfit: 5 }, '#00ff00', 'roller'],
  ]) {
    const p = h.page(style, 'main', color, weapon); await h.advance(0);
    assert.deepEqual(p.screen.host.children, []);
    const last = h.requests.at(-1);
    assert.deepEqual(last.req.style, style);
    assert.equal(last.req.color, color); assert.equal(last.req.weapon, weapon);
    const cv = h.canvas(); last.receive(cv);
    assert.equal(p.screen.host.children[0], cv); assert.equal(cv.width, 1024);
    p.leave();
  }
  assert.equal(h.requests.length, 5);
});

test('missing pack never asks for a fallback; an installer installed later can still show the selection', async () => {
  const h = await fixture({ installer: false }), p = h.page();
  await h.advance(0); assert.equal(h.requests.length, 0);
  h.setInstaller(true); await h.advance(350);
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].req.referenceHead, true);
  const cv = h.canvas(); h.requests[0].receive(cv); assert.equal(p.screen.host.children[0], cv);
  p.leave();
  const miss = await fixture({ installer: false }), q = miss.page(); await miss.advance(10000);
  assert.equal(miss.requests.length, 0);
  assert.deepEqual(q.screen.host.children, []);
  assert.equal(q.screen.host.dataset.portraitState, 'unavailable');
  assert.equal(miss.toasts.length, 1);
  assert.match(miss.toasts[0].message, /ホームを開き直し、それでも出ない場合はページを再読み込み/);
  q.leave();
  miss.setInstaller(true);
  const returned = miss.page(); await miss.advance(0);
  assert.equal(miss.requests.length, 1);
  assert.equal(miss.requests[0].req.style.referenceHair, '005');
  const exact = miss.canvas(); miss.requests[0].receive(exact);
  assert.equal(returned.screen.host.children[0], exact);
  assert.equal(miss.toasts.length, 1, 'success must not repeat the earlier failure toast');
});

test('failed or malformed readback retries, old generation cannot replace a newer result, context restore can recover', async () => {
  const h = await fixture(), p = h.page(); await h.advance(0);
  const first = h.requests[0];
  first.receive(null);
  await h.advance(350);
  const second = h.requests[1]; assert.ok(second);
  const malformed = h.canvas(128); malformed.height = 256;
  second.receive(malformed);  // non-square output cannot become a durable hit
  assert.equal(malformed.width, 0);
  await h.advance(700);
  const third = h.requests[2]; assert.ok(third);
  h.G.game.R._contextLost = true; h.surfaceEvents.get('webglcontextlost')();
  assert.equal(third.cancelled, true);
  assert.equal(p.screen.host.dataset.portraitState, 'context-lost');
  const stale = h.canvas(); third.receive(stale);
  assert.equal(stale.width, 0);
  await h.advance(500); assert.equal(h.requests.length, 3);
  h.G.game.R._contextLost = false; h.surfaceEvents.get('webglcontextrestored')(); await h.advance(0);
  const fourth = h.requests[3]; assert.ok(fourth);
  assert.notEqual(fourth.req.homePortraitEpoch, third.req.homePortraitEpoch, 'restore cannot rejoin the previous GPU readback');
  const correct = h.canvas(); fourth.receive(correct);
  assert.equal(p.screen.host.children[0], correct);
  const late = h.canvas(); first.receive(late);
  assert.equal(late.width, 0); assert.equal(p.screen.host.children[0], correct);
  h.surfaceEvents.get('webglcontextlost')();
  assert.equal(p.screen.host.children[0].width, 640, 'a real CPU canvas survives later loss');
  p.leave(); assert.equal(h.surfaceEvents.size, 0);
});

test('retired Home does not consume a late result or seed a later Home visit', async () => {
  const h = await fixture(), p = h.page(); await h.advance(0);
  p.leave();
  const first = h.requests[0], stale = h.canvas();
  assert.equal(first.cancelled, true); assert.equal(first.receive.profilePortraitCurrent(), false);
  first.receive(stale); assert.equal(stale.width, 0);
  const q = h.page(); await h.advance(0);
  assert.equal(h.requests.length, 2);
  assert.deepEqual(q.screen.host.children, []);
});

test('Home and Online keep separate portraits and release both when a match begins', async () => {
  const h = await fixture({ touch: false });
  const home = h.page(); await h.advance(0);
  const selected = h.canvas(); h.requests[0].receive(selected);
  assert.equal(home.screen.host.children[0], selected);
  home.leave();

  const online = h.page(undefined, 'online'); await h.advance(0);
  assert.equal(online.screen.host.className, 'iw-hub__hero');
  assert.deepEqual(online.screen.host.children, [], 'Online must not display the selected Home figure while waiting');
  assert.notEqual(h.requests[1].req.referenceHead, true);
  const hubFigure = h.canvas(); h.requests[1].receive(hubFigure);
  assert.equal(online.screen.host.children[0], hubFigure);
  assert.equal(selected.width, 1024, 'Online must not dispose the Home figure');
  online.leave();

  const returnHome = h.page(); await h.advance(0);
  assert.equal(returnHome.screen.host.children[0], selected);
  returnHome.leave();
  const returnOnline = h.page(undefined, 'online'); await h.advance(0);
  assert.equal(returnOnline.screen.host.children[0], hubFigure);
  assert.equal(h.requests.length, 2, 'both screens independently reuse their own successful readback');
  returnOnline.leave();
  h.release();
  assert.equal(selected.width, 0); assert.equal(hubFigure.width, 0);
});


test('hidden Home retires the old portrait at the existing deadline, then requests once on return', async () => {
  const h = await fixture({ platformTiming: true }), p = h.page();
  await h.advance(0); await h.advance(5000);
  assert.equal(h.frame(), true);
  const first = h.requests[0];
  assert.equal(first.req.size, 640);
  h.setHidden(true);
  assert.equal(h.frame(), false, 'actual platform frame driver suspends despite wall timers still running');
  await h.advance(9999);
  assert.equal(first.cancelled, false);
  await h.advance(1);
  assert.equal(first.cancelled, true, 'unchanged 15 s wall-clock deadline retires an already submitted job');
  assert.equal(first.receive.profilePortraitCurrent(), false, 'staged and late-mounted Character work no longer has this subscriber');
  const late = h.canvas(); first.receive(late);
  assert.equal(late.width, 0, 'retired generation cannot install or retain a completed late canvas');
  await h.advance(80000);
  assert.equal(h.frames(), 1);
  assert.equal(h.requests.length, 1, 'no additional jobs while hidden');
  assert.equal(h.timers.size, 0, 'an indefinitely hidden tab has no outstanding Home portrait timer');
  assert.equal(h.toasts.length, 0);

  h.setHidden(false); h.setHidden(false);
  assert.equal(h.frame(), true, 'portrait rendering can run again on the next foreground frame');
  await h.advance(0);
  assert.equal(h.requests.length, 2);
  const {homePortraitEpoch: previousEpoch, ...previous} = first.req;
  const {homePortraitEpoch: nextEpoch, ...next} = h.requests[1].req;
  assert.notEqual(nextEpoch, previousEpoch, 'resume cannot join stale in-flight readback');
  assert.deepEqual(next, previous, 'the timing fix does not change selected art or request size');
  const cv = h.canvas(); h.requests[1].receive(cv);
  assert.equal(p.screen.host.children[0], cv);
  await h.advance(60000);
  assert.equal(h.toasts.length, 0);
  assert.equal(h.requests.length, 2);
});

test('Home hidden before its first request waits and starts once on foreground without changing desktop quality', async () => {
  const h = await fixture({ platformTiming: true, initiallyHidden: true, touch: false });
  const p = h.page(); await h.advance(80000);
  assert.equal(h.frame(), false);
  assert.equal(h.requests.length, 0);
  assert.equal(h.toasts.length, 0);
  h.setHidden(false);
  await h.advance(0);
  assert.equal(h.frame(), true);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].req.size, 1024);
  const cv = h.canvas();
  h.requests[0].receive(cv);
  assert.equal(p.screen.host.children[0], cv);
  p.leave();
  assert.equal(h.documentEvents.get('visibilitychange').size, 1, 'only the actual platform owner remains');
});

test('a timely portrait completed after hiding is kept without another request on resume', async () => {
  const h = await fixture({ platformTiming: true }), p = h.page();
  await h.advance(0);
  h.setHidden(true); await h.advance(1000);
  const cv = h.canvas(); h.requests[0].receive(cv);
  assert.equal(p.screen.host.children[0], cv, 'independent CPU canvas from the same current profile remains usable');
  h.setHidden(false); await h.advance(80000);
  assert.equal(h.requests.length, 1);
  assert.equal(h.toasts.length, 0);
});

test('a true readback failure while hidden releases the request without starting its replacement', async () => {
  const h = await fixture({ platformTiming: true }), p = h.page();
  await h.advance(0);
  h.setHidden(true);
  const first = h.requests[0]; first.receive(null);
  assert.equal(first.cancelled, true, 'readback failure keeps original cancellation timing');
  await h.advance(30000);
  assert.equal(h.requests.length, 1);
  assert.equal(h.timers.size, 0);
  h.setHidden(false); await h.advance(0);
  assert.equal(h.requests.length, 2);
  const cv = h.canvas(); h.requests[1].receive(cv);
  assert.equal(p.screen.host.children[0], cv);
});

test('leaving Home while hidden or waiting for foreground retires its request and listener', async () => {
  for (const elapsed of [200, 80000]) {
    const h = await fixture({ platformTiming: true }), p = h.page();
    await h.advance(0); h.setHidden(true); await h.advance(elapsed);
    p.leave();
    assert.equal(h.requests[0].cancelled, true);
    assert.equal(h.requests[0].receive.profilePortraitCurrent(), false);
    assert.equal(h.documentEvents.get('visibilitychange')?.size, 1, 'only the actual platform owner remains');
    h.setHidden(false); await h.advance(60000);
    assert.equal(h.requests.length, 1);
    assert.equal(h.timers.size, 0);
  }
});

test('a context restore while hidden cannot race the viewport back into two Home requests', async () => {
  const h = await fixture({ platformTiming: true }), p = h.page();
  await h.advance(0); h.setHidden(true);
  h.G.game.R._contextLost = true; h.surfaceEvents.get('webglcontextlost')();
  h.G.game.R._contextLost = false; h.surfaceEvents.get('webglcontextrestored')();
  await h.advance(100);
  assert.equal(h.requests.length, 1);
  h.setHidden(false); h.setHidden(false); await h.advance(0);
  assert.equal(h.requests.length, 2);
  const cv = h.canvas(); h.requests[1].receive(cv);
  assert.equal(p.screen.host.children[0], cv);
});

test('Home waits for graphics resources after a hidden UA restore and never revives a closed screen', async () => {
  for (const leaveBeforeReady of [false, true]) {
    const h = await fixture(), p = h.page(); await h.advance(0);
    const first = h.requests[0]; assert.ok(first);
    h.G.game.R._contextLost = true;
    h.surfaceEvents.get('webglcontextlost')();
    h.surfaceEvents.get('webglcontextrestored')();
    await h.advance(0); // Native restore arrives before application-owned targets are usable.
    assert.equal(h.requests.length, 1);
    assert.equal(first.cancelled, true);
    assert.equal(p.screen.host.dataset.portraitState, 'context-lost');

    h.G.game.R._contextLost = false;
    const ready = h.surfaceEvents.get('inkwave:webgl-recovery-ready');
    if (leaveBeforeReady) {
      p.leave();
      assert.equal(h.surfaceEvents.size, 0);
      ready?.(); // even a delivery already queued before teardown cannot draw
      await h.advance(0);
      assert.equal(h.requests.length, 1);
      continue;
    }
    ready?.(); await h.advance(0);
    assert.equal(h.requests.length, 2, 'retry exactly once when graphics resources become ready');
    const second = h.requests[1];
    assert.notEqual(second.req.homePortraitEpoch, first.req.homePortraitEpoch);
    const stale = h.canvas(); first.receive(stale); assert.equal(stale.width, 0);
    const current = h.canvas(); second.receive(current);
    assert.equal(p.screen.host.children[0], current);
    assert.equal(p.screen.host.dataset.portraitState, 'ready');
    ready?.(); await h.advance(0);
    assert.equal(h.requests.length, 2, 'ready notifications do not redraw a completed Home portrait');
  }
});

let showcaseSource;
const composedShowcase = () => showcaseSource ??= adaptBuildSource('src/game/showcase.js', read('inkwave-public/src/game/showcase.js'));

function composedPortraitReadback() {
  const s = composedShowcase();
  const from = s.indexOf('  _renderPortraitRun(req, S, kind, r) {');
  const start = s.indexOf('    return read.then(() => {', from);
  const end = s.indexOf('\n    });', start);
  assert.ok(from >= 0 && start > from && end > start);
  let canvases = 0;
  const doc = { createElement() {
    canvases++;
    return { getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8Array(w*h*4) }), putImageData() {} }) };
  } };
  const copy = new Function('read', 'r', 'kind', 'req', 'buf', 'S', 'document', s.slice(start, end) + '\n    });');
  const run = async ({ alpha, lost = false, req = { referenceHead: true }, size = 1 }) => {
    const buf = new Uint8Array(size*size*4);
    buf.set([26, 8, 3, alpha], buf.length - 4);
    return copy(Promise.resolve(), { getContext: () => ({ isContextLost: () => lost }) }, req.kind ?? 'hero',
      req, buf, size, doc);
  };
  return { run, allocations: () => canvases };
}

test('actual composed Showcase rejects transparent or lost selected full-figure readback before allocating canvas', async () => {
  const { run, allocations } = composedPortraitReadback();
  assert.equal(await run({ alpha: 0 }), null); assert.equal(allocations(), 0);
  assert.equal(await run({ alpha: 255, lost: true }), null); assert.equal(allocations(), 0);
  const canvas = await run({ alpha: 135 });
  assert.equal(canvas.width, 1); assert.equal(allocations(), 1);
  assert.equal((await run({ alpha: 0, req: { referenceHead: false } })).height, 1,
    'unrelated callers still use their original behavior');
});

test('a constrained renderer can return an opaque 512px selected figure at either UI size and Home reuses it', async () => {
  const s = composedShowcase();
  const from = s.indexOf('  _renderPortrait(req) {'), to = s.indexOf('  _renderPortraitSetup(S)', from);
  assert.ok(from >= 0 && to > from);
  const { _renderPortrait: render } = new Function('return {' + s.slice(from, to).trim() + '}')();
  const { run, allocations } = composedPortraitReadback();
  for (const touch of [true, false]) {
    const h = await fixture({ touch }), page = h.page(); await h.advance(0);
    const request = h.requests[0];
    assert.equal(request.req.size, touch ? 640 : 1024);
    let effective, alpha = 0;
    const constrained = {
      r: {}, CharacterClass: { requireWeaponOpponentPalette() {} },
      _renderPortraitSetup(size) { effective = size; },
      _renderPortraitRun(req, size) { return run({ alpha, req, size }); },
    };
    const draw = ({ req }) => render.call(constrained, { ...req, size: Math.min(req.size, 512) });
    const priorAllocations = allocations();
    request.receive(await draw(request)); await h.advance(350);
    assert.equal(allocations(), priorAllocations, 'a transparent sub-size target is still rejected');
    assert.equal(h.requests.length, 2);
    assert.deepEqual(page.screen.host.children, []);
    alpha = 157;
    const canvas = await draw(h.requests[1]);
    assert.equal(effective, 512);
    assert.equal(canvas.width, 512); assert.equal(canvas.height, 512);
    h.requests[1].receive(canvas);
    await h.advance(16000);
    assert.equal(page.screen.host.children[0], canvas);
    assert.equal(page.screen.host.dataset.portraitState, 'ready');
    assert.equal(h.toasts.length, 0);
    page.leave();
    const again = h.page(); await h.advance(0);
    assert.equal(h.requests.length, 2);
    assert.equal(again.screen.host.children[0], canvas);
    assert.match(canvas.className, /is-kept/);
  }
});

test('context-restored Home cannot rejoin an in-flight prior render in actual composed Showcase', () => {
  const s = composedShowcase();
  const from = s.indexOf('  portrait(req, cb) {'), to = s.indexOf('  _portraitStep()', from);
  assert.ok(from >= 0 && to > from);
  const methods = new Function('copyCanvas', 'return {' + s.slice(from, to).trim() + '}')(cv => cv);
  const sc = Object.assign(methods, {
    CharacterClass: { requireWeaponOpponentPalette: () => false }, _c2: { set: () => ({ getHexString: () => 'abcabc' }) },
    _pcache: new Map(), _pq: [],
  });
  const req = { style: { species: 'octoling', hair: 7 }, size: 640, weapon: 'roller', kind: 'hero', referenceHead: true };
  sc.portrait({ ...req, homePortraitEpoch: 0 }, () => {});
  const prior = sc._pq.shift();
  sc._portraitInFlight = new Map([[prior.key, prior.cbs]]);
  sc.portrait({ ...req, homePortraitEpoch: 1 }, () => {});
  assert.equal(sc._pq.length, 1);
  assert.notEqual(sc._pq[0].key, prior.key);
  assert.equal(prior.cbs.length, 1);
});

test('actual local pack slot selection names shipped Inkling and Octoling files', () => {
  const path = '../../../inkwave-public/local-hair/game-models.mjs', loaderURL = new URL(path, import.meta.url);
  const code = fs.readFileSync(loaderURL, 'utf8');
  const start = code.indexOf('function modelOptions(style, species)'), end = code.indexOf('\nasync function mount', start);
  assert.ok(start >= 0 && end > start);
  const options = new Function('hasLocalReferenceHair', 'NATIVE_PACK_HAIR_SLOTS', 'loaderURL',
    code.slice(start, end).replace('import.meta.url', 'loaderURL') + '\nreturn modelOptions;')
    (hasLocalReferenceHair, NATIVE_PACK_HAIR_SLOTS, loaderURL);
  for (const [species, localDir, hair, slot] of [['inkling', 'ink', 2, '005'], ['octoling', 'oct', 7, '006']]) {
    const config = options({ species, hair, referenceHair: slot, referenceHairSpecies: species }, localDir);
    assert.equal(config.slotOverride, slot);
    const mesh = JSON.parse(fs.readFileSync(new URL('hair/' + slot + '/mesh.json', config.assetRoot), 'utf8'));
    assert.ok(mesh.some(record => record.mode === 'hair' && record.positions.length > 300));
    for (const name of ['face.png', 'hair/' + slot + '/hair-pattern.png']) {
      assert.equal(fs.readFileSync(new URL(name, config.assetRoot)).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    }
  }
});

test('a failed exact profile installer import is document-cached, so retry guidance includes reloading', async () => {
  const a = homeSource.indexOf('let loadoutPack;'), b = homeSource.indexOf('/** Only the player', a);
  assert.ok(a >= 0 && b > a);
  const expression = "import('../../local-hair/game-models.mjs')";
  const segment = homeSource.slice(a, b);
  assert.ok(segment.includes(expression));
  let imports = 0, available = false;
  const ensure = new Function('hasLocalReferenceHeadInstaller', 'loadModule',
    segment.replace(expression, 'loadModule()') + '\nreturn ensureLoadoutPack;')(
    () => available, () => { imports++; return Promise.reject(new Error('fixture failed import')); });
  assert.equal(await ensure('inkling'), false);
  assert.equal(await ensure('inkling'), false, 'reopening can reuse the failed import in this page');
  assert.equal(imports, 1);
  available = true;
  assert.equal(await ensure('inkling'), true, 'an installer already supplied independently is still accepted');
  assert.equal(imports, 1);
});
