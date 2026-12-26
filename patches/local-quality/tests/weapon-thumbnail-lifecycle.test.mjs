import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const read = path => fs.readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
const art = read('patches/local-quality/menu-weapon-art.mjs');
const board = read('patches/local-quality/weapon-board.mjs');
const menus = adaptBuildSource('src/ui/menus.js', read('inkwave-public/src/ui/menus.js'));
const cut = (src, start, end) => {
  const a = src.indexOf(start), b = src.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return src.slice(a, b);
};
const runtime = [
  cut(art, 'const W = 192', 'function buildStudio'),
  cut(art, 'function releaseStudio', '// Everything the held weapon'),
  cut(art, 'function trimWeaponThumbnails', 'function renderWeaponPng'),
  cut(art, 'function renderOne', '// The original scoped Charger'),
  art.slice(art.indexOf('const screenWeaponThumbnails')),
].join('\n').replaceAll('export function', 'function');
const showEquipped = cut(board, '  const showEquipped =', '  const gear =');
const swap = cut(menus, '  _swap(name, opts) {', "  /** mode: 'full'");
const dispose = cut(menus, '  dispose() {', '  // ================================================================ internals:');

function harness(t, { blobBytes = scale => scale * 1024 } = {}) {
  const urls = new Map(), raf = new Map(), timers = new Map(), images = [], bakes = [];
  const UI = { fail: false, defer: false, ended: 0 };
  let n = 0, unpinRender;
  class Elem {
    constructor() {
      const classes = new Set();
      this.classList = { add: key => classes.add(key), contains: key => classes.has(key),
        toggle: (key, flag) => flag ? classes.add(key) : classes.delete(key), remove: key => classes.delete(key) };
      this.children = []; this.dataset = {};
    }
    appendChild(node) { node.remove(); node.parentNode = this; this.children.push(node); }
    replaceChildren(...nodes) { for (const node of this.children.slice()) node.remove(); for (const node of nodes) this.appendChild(node); }
    remove() { if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; }
    querySelectorAll(selector) { assert.equal(selector, ':scope > .iw-screen.is-leaving'); return this.children.filter(el => el.classList.contains('is-leaving')); }
  }
  class MockImage extends Elem {
    set src(value) { this._src = value; images.push(this); }
    get src() { return this._src; }
    removeAttribute(name) { assert.equal(name, 'src'); this._src = ''; }
  }
  class Color {
    constructor(hex) { this.hex = hex; this.isColor = true; }
    getHexString() { return this.hex; }
    clone() { return new Color(this.hex); }
  }
  const G = { renderer: { readRenderTargetPixelsAsync() {} }, teamColors: [new Color('ff8a14')] };
  const asURL = {
    createObjectURL(blob) { const url = URL.createObjectURL(blob); urls.set(url, blob.size); return url; },
    revokeObjectURL(url) { assert.ok(urls.delete(url), 'revoke each URL once'); URL.revokeObjectURL(url); },
  };
  t.after(() => { for (const url of urls.keys()) URL.revokeObjectURL(url); });
  const requestAnimationFrame = fn => { raf.set(++n, fn); return n; };
  const setTimeout = (fn, ms) => { timers.set(++n, { fn, ms }); return n; };
  const clearTimeout = id => { timers.delete(id); };
  const buildStudio = () => {
    const resource = () => ({ dispose() { UI.ended++; } });
    return { rt: resource(), rt8: resource(), pres: resource(), quad: { geometry: resource() } };
  };
  const renderWeaponPng = (s, r, id, scale, color) => {
    bakes.push([id, scale, color.getHexString()]);
    const result = UI.fail ? null : new Blob([new Uint8Array(blobBytes(scale))], { type: 'image/png' });
    if (!UI.defer) return Promise.resolve(result);
    UI.defer = false;
    return new Promise(resolve => { unpinRender = () => resolve(result); });
  };
  const F = new Function('G', 'THREE', 'URL', 'Image', 'buildStudio', 'renderWeaponPng', 'requestAnimationFrame',
    'setTimeout', 'clearTimeout', 'selectedWeaponAppearance', 'weaponDefaultAppearance', 'console',
    runtime + '\nreturn { requestWeaponThumb, kitWeaponThumb, trackWeaponThumbnail, stopScreenWeaponThumbnails, detachScreenWeaponThumbnails, detachMenuWeaponThumbnails, thumbnails };');
  const api = F(G, { Color }, asURL, MockImage, buildStudio, renderWeaponPng, requestAnimationFrame,
    setTimeout, clearTimeout, id => id, id => id, { error() {}, warn() {} });
  const drainMicro = async () => { for (let j = 0; j < 8; j++) await Promise.resolve(); };
  const step = async () => {
    const [id, run] = raf.entries().next().value ?? [];
    if (id == null) return;
    raf.delete(id); run(); await drainMicro();
  };
  const drain = async () => {
    for (let i = 0; raf.size && i < 1000; i++) await step();
    assert.equal(raf.size, 0, 'pump settled');
  };
  const runTimers = max => {
    for (const [id, { fn, ms }] of [...timers]) if (ms <= max) { timers.delete(id); fn(); }
  };
  const load = () => { for (const image of images) image.onload?.(); };
  const screen = () => {
    const el = new Elem(), box = new Elem();
    el.classList.add('iw-screen'); el.appendChild(box);
    return { el, box };
  };
  const makeSwap = (layer, root, mobile = false) => {
    const headers = new Elem();
    if (mobile) headers.classList.add('iw-touch');
    const clearContinuation = () => {};
    const F = new Function('zevantStopThumbs', 'zevantDetachThumbs', 'zevantDisposeThumbs', 'safeCall',
      'setTimeout', 'clearTimeout', 'cancelAnimationFrame', 'clearContinuation', 'window', 'document',
      'return ({ ' + swap.trim() + ',' + dispose + '})');
    return Object.assign({ layer, el: root, _cur: {}, _stack: [], wipe: { cancel() {} }, _setFocus() {} },
      F(api.stopScreenWeaponThumbnails, api.detachScreenWeaponThumbnails, api.detachMenuWeaponThumbnails,
        fn => fn(), setTimeout, clearTimeout, () => {}, clearContinuation, { removeEventListener() {} }, { documentElement: headers }));
  };
  return { api, G, Color, Elem, UI, urls, bakes, images, step, drain, unpin: () => unpinRender(), runTimers, load, screen, makeSwap,
    bytes: () => [...urls.values()].reduce((a, b) => a + b, 0) };
}

test('Home and Online cards still use the composed thumbnail owner and board uses the 2x slot', () => {
  assert.match(menus, /zevantKitThumb\(zevantKitIcon, W.id \|\| lo.weapon, el\)/);
  assert.match(menus, /zevantOnlineThumb\(wChip.children\[0\], W.id \|\| lo.weapon, el\)/);
  assert.match(art, /makeThumb: target => trackWeaponThumbnail\(scr.el, target, \{ scale: 2, replace: true \}\)/);
  assert.match(board, /thumb\.stop\(\); watch\.disconnect/);
});

test('many closed screens keep at most 16 recent Blob URLs; ordinary same-kit revisits reuse both scales', async t => {
  const h = harness(t);
  for (let i = 0; i < 32; i++) {
    const s = h.screen(), b = h.screen();
    h.api.kitWeaponThumb(s.box, 'kit-' + i, s.el);
    const slot = h.api.trackWeaponThumbnail(b.el, b.box, { scale: 2, replace: true });
    slot.set('kit-' + i);
    await h.drain(); h.load();
    assert.equal(s.box.children.length, 1);
    assert.equal(b.box.children.length, 1);
    h.api.detachScreenWeaponThumbnails(s.el);
    h.api.detachScreenWeaponThumbnails(b.el);
    h.runTimers(4000);
  }
  assert.equal(h.bakes.length, 64);
  assert.equal(h.urls.size, 16);
  assert.equal(h.bytes(), 24 * 1024);
  for (let i = 0; i < 30; i++) {
    const s = h.screen(), b = h.screen();
    h.api.kitWeaponThumb(s.box, 'kit-31', s.el);
    h.api.trackWeaponThumbnail(b.el, b.box, { scale: 2, replace: true }).set('kit-31');
    h.load();
    h.api.detachScreenWeaponThumbnails(s.el);
    h.api.detachScreenWeaponThumbnails(b.el);
  }
  assert.equal(h.bakes.length, 64);
  assert.equal(h.urls.size, 16);
});

test('budget does not revoke active unique or shared URLs, then enforces the encoded byte cap', async t => {
  const h = harness(t, { blobBytes: () => 1024 * 1024 });
  const live = [];
  for (let i = 0; i < 22; i++) h.api.requestWeaponThumb('live-' + i, lease => live.push(lease));
  let shared;
  h.api.requestWeaponThumb('live-0', lease => { shared = lease; });
  await h.drain();
  assert.equal(h.bakes.length, 22);
  assert.equal(h.urls.size, 22, 'more than 16 visible consumers can coexist');
  assert.equal(h.bytes(), 22 * 1024 * 1024);
  for (const lease of live) assert.equal((await fetch(lease.url)).status, 200);
  const url = shared.url, one = live.find(x => x.url === url);
  one.release(); one.release();
  assert.equal((await fetch(url)).status, 200, 'second consumer still owns the URL');
  for (const lease of live) if (lease !== one) lease.release();
  assert.equal(h.urls.size, 5, '4 MiB warm budget plus one live item');
  assert.equal((await fetch(url)).status, 200);
  shared.release();
  assert.equal(h.urls.size, 4);
  assert.equal(h.bytes(), 4 * 1024 * 1024);
});

test('cancelled queued and in-flight work cannot deliver or register a Blob; capture uses its original palette', async t => {
  const h = harness(t);
  const canceled = h.api.requestWeaponThumb('queued', () => assert.fail('detached callback'));
  canceled(); await h.drain();
  assert.equal(h.bakes.length, 0);
  h.UI.defer = true;
  const still = h.screen();
  h.api.kitWeaponThumb(still.box, 'in-flight', still.el);
  h.G.teamColors[0] = new h.Color('7f19ef');
  await h.step();
  assert.deepEqual(h.bakes, [['in-flight', 1, 'ff8a14']]);
  h.api.stopScreenWeaponThumbnails(still.el);
  h.api.detachScreenWeaponThumbnails(still.el);
  h.unpin(); await h.drain();
  assert.equal(h.urls.size, 0);
  assert.equal(h.images.length, 0);
});

test('forced same-ID Board refresh cannot display stale decode; failures keep the old leased image and unequip releases it', async t => {
  const h = harness(t), s = h.screen(), picture = new h.Elem();
  s.el.appendChild(picture);
  const thumb = h.api.trackWeaponThumbnail(s.el, picture, { scale: 2, replace: true });
  const F = new Function('cards', 'main', 'thumb', 'equippedMarks', 'scr', 'weapons', 'L',
    'let equipped=null;\n' + showEquipped + '\nreturn showEquipped;');
  const cards = [{ classList: { contains: () => true }, _wid: 'same-kit' }];
  const equip = F(cards, { foot: new h.Elem(), setAttribute() {} }, thumb, () => null, {}, {}, en => en);
  equip(); await h.drain(); h.load();
  const original = picture.children[0];
  h.G.teamColors[0] = new h.Color('a01bfa');
  equip(true); await h.drain();
  const obsolete = h.images.at(-1), obsoleteLoad = obsolete.onload;
  assert.ok(obsoleteLoad);
  h.G.teamColors[0] = new h.Color('196aff');
  equip(true); await h.drain();
  const failed = h.images.at(-1);
  obsoleteLoad();
  assert.equal(picture.children[0], original);
  failed.onerror();
  assert.equal(picture.children[0], original);
  assert.equal((await fetch(original.src)).status, 200);
  cards.length = 0; equip();
  assert.equal(picture.children.length, 0);
  h.api.detachScreenWeaponThumbnails(s.el);
  h.api.detachMenuWeaponThumbnails(new h.Elem());
  assert.equal(h.urls.size, 0);
});

test('composed delayed, rapid-stale, touch-immediate and final-root exits release only after DOM detach', async t => {
  const h = harness(t), layer = new h.Elem(), root = new h.Elem();
  root.appendChild(layer);
  const m = h.makeSwap(layer, root, true);
  const add = async (id, name) => {
    const s = h.screen();
    layer.appendChild(s.el);
    h.api.kitWeaponThumb(s.box, id, s.el);
    await h.drain(); h.load();
    const url = s.box.children[0].src;
    m._scr = { el: s.el, name };
    return { ...s, url };
  };
  const first = await add('a', 'main');
  m._swap(null, {});
  assert.equal(first.el.parentNode, layer);
  assert.equal((await fetch(first.url)).status, 200);
  h.api.detachMenuWeaponThumbnails(new h.Elem()); // purge idle only, not live outgoing
  assert.equal((await fetch(first.url)).status, 200);
  const second = await add('b', 'main');
  m._swap(null, {});
  assert.equal(first.el.parentNode, null);
  assert.equal(second.el.parentNode, layer);
  h.runTimers(340);
  assert.equal(second.el.parentNode, null);
  const touch = await add('c', 'loadout');
  m._swap(null, {});
  assert.equal(touch.el.parentNode, null, 'heavy touch screen was removed synchronously');
  const leaving = await add('d', 'main');
  m._swap(null, {});
  const current = await add('e', 'main');
  m.dispose();
  assert.equal(h.urls.size, 0, 'final root disposal clears current + still-leaving owners');
  await assert.rejects(fetch(leaving.url));
  await assert.rejects(fetch(current.url));
  h.runTimers(340); // older timers are harmless and cannot release twice
});

test('retiring home releases the lease without starting a broken-image load for a decoded thumbnail', async t => {
  const h = harness(t);
  for (const complete of [true, false]) {
    const s = h.screen();
    h.api.kitWeaponThumb(s.box, 'same-weapon', s.el);
    await h.drain();
    const img = h.images.at(-1), url = img.src;
    if (complete) { img.complete = true; img.naturalWidth = 192; img.onload(); }
    h.api.detachScreenWeaponThumbnails(s.el);
    assert.equal(img.src, complete ? url : '');
    assert.equal(img.onload, null);
    assert.equal(s.box.children.length, 0);
    assert.equal([...h.api.thumbnails.values()][0].users, 0);
  }
});
