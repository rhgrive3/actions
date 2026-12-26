import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptQualitySource } from '../adapter.mjs';

const raw = fs.readFileSync(new URL('../../../inkwave-public/src/ui/menus.js', import.meta.url), 'utf8');
const newsRaw = fs.readFileSync(new URL('../../../inkwave-public/src/ui/news.js', import.meta.url), 'utf8');
function methods(source, name, names, bindings) {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const cls = ast.body.map(n => n.declaration || n).find(n => n.type === 'ClassDeclaration' && n.id.name === name);
  assert.ok(cls, name);
  const selected = names.map(key => {
    const method = cls.body.body.find(n => n.key.name === key); assert.ok(method, key);
    return source.slice(method.start, method.end);
  });
  return new Function(...Object.keys(bindings), `return class {${selected.join('\n')}}`)(...Object.values(bindings));
}
const artRel = 'patches/local-quality/menu-weapon-art.mjs';
const artSource = adaptBuildSource(artRel, fs.readFileSync(new URL('../menu-weapon-art.mjs', import.meta.url), 'utf8'));
function thumbnailOwner(t) {
  const live = new Set(), revoked = [], detached = [], images = [], children = [{}, {}];
  const urlHost = { revokeObjectURL(url) {
    assert.ok(live.delete(url), 'revoke each locally-owned Blob once');
    revoked.push(url);
    URL.revokeObjectURL(url);
  } };
  t.after(() => { for (const url of live) URL.revokeObjectURL(url); });
  class PreviewImage {
    constructor() {
      this.complete = false;
      this.naturalWidth = 0;
      this.clears = 0;
      images.push(this);
    }
    remove() {
      assert.ok(!detached.includes(this), 'dispose the image once'); detached.push(this);
      if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
    }
    removeAttribute(name) { assert.equal(name, 'src'); this.clears++; this.src = ''; }
  }
  const needed = new Set(['WARM_THUMB_LIMIT', 'WARM_THUMB_BYTES', 'thumbnails', 'waiting', 'pending',
    'keyOf', 'shownModelId', 'inkColor', 'trimWeaponThumbnails', 'deliverThumbnail', 'requestWeaponThumb',
    'screenWeaponThumbnails', 'createWeaponThumbSlot', 'trackWeaponThumbnail', 'detachScreenWeaponThumbnails',
    'detachMenuWeaponThumbnails', 'kitWeaponThumb']);
  const art = parse(artSource, { ecmaVersion: 'latest', sourceType: 'module' }).body.flatMap(n => {
    const node = n.type === 'ExportNamedDeclaration' ? n.declaration : n;
    const names = node?.declarations?.map(d => d.id.name) ?? [node?.id?.name];
    return names.map(name => needed.delete(name)).some(Boolean) ? [artSource.slice(node.start, node.end)] : [];
  }).join('\n');
  assert.deepEqual([...needed], [], 'all real thumbnail ownership declarations must be present');
  // Seed the PNG boundary. No render, content load, or warm-up runs here.
  const owner = new Function('G', 'URL', 'Image', 'selectedWeaponAppearance', 'weaponDefaultAppearance', 'schedulePump',
    art + '\nreturn { thumbnails, kitWeaponThumb, detachMenuWeaponThumbnails };')
    ({ teamColors: [{ isColor: true, getHexString: () => 'ff8a14' }] }, urlHost, PreviewImage, id => id, id => id,
      () => assert.fail('synthetic cached URLs must not request a fresh render'));
  for (const id of ['active', 'outgoing', 'warm']) {
    const blob = new Blob([Uint8Array.of(1)], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    live.add(url);
    owner.thumbnails.set(id + '|#ff8a14|1', { url, users: 0, bytes: blob.size });
  }
  const tiles = children.map(() => ({ children: [], classList: { add() {}, remove() {} },
    appendChild(img) { this.children.push(img); img.parent = this; } }));
  owner.kitWeaponThumb(tiles[0], 'active', children[0]);
  owner.kitWeaponThumb(tiles[1], 'outgoing', children[1]);
  images[0].complete = true;
  images[0].naturalWidth = 192;
  images[0].onload();
  assert.deepEqual(tiles.map(x => x.children.length), [1, 0], 'retain a displayed and a still-decoding image');
  assert.deepEqual([...owner.thumbnails.values()].map(x => x.users).sort(), [0, 1, 1]);
  const decodeLater = images[1].onload;
  return { owner, layer: { children }, revoked, detached, images, live, tiles, decodeLater };
}
function fixture(source, t, withThumbnails = false) {
  const timers = new Set([10]), frames = new Set([20, 30, 40]), removed = [];
  const thumbs = withThumbnails ? thumbnailOwner(t) : null;
  if (thumbs) assert.match(source, /detachMenuWeaponThumbnails as zevantDisposeThumbs\s*\}\s*from\s*['"][^'"]*\/menu-weapon-art\.mjs['"]/);
  const env = { zevantDisposeThumbs: thumbs?.owner.detachMenuWeaponThumbnails, clearTimeout: id => timers.delete(id), cancelAnimationFrame: id => frames.delete(id),
    performance: { now: () => 100 }, clamp: (n, lo, hi) => Math.min(hi, Math.max(lo, n)),
    safeCall: fn => fn(), clearContinuation() {}, window: { removeEventListener() {} }, document: { fonts: { removeEventListener() {} } } };
  const News = methods(adaptBuildSource('src/ui/news.js', newsRaw), 'WhatsNew', ['constructor', '_cancelHeroWait', '_releaseTweenClock', 'dispose'], env);
  const Menu = methods(source, 'Menus', ['update', 'dispose'], env);
  const menu = new Menu();
  // Keep constructor-owned tween state and the real menu owner: dispose now
  // retires both pending tweens and the news overlay's modal ownership.
  const news = new News(menu); Object.assign(news, { _t: 10, _raf: 20, _pre: [{}], el: { remove: () => removed.push('news') } });
  news._tweens.push({});
  Object.assign(menu, { _news: news, _modal: news.el, _raf: 30, _fitQ: 40, _swapToken: 0,
    layer: thumbs?.layer, _cur: {}, _tick() {}, _cancelHeroWait() {}, wipe: { cancel() {} }, el: { remove: () => removed.push('menu') } });
  return { menu, news, timers, frames, removed, thumbs };
}

test('first engine-driven update preserves the pending news timer and active animation', t => {
  const f = fixture(adaptBuildSource('src/ui/menus.js', raw), t, true);
  for (let i = 0; i < 120; i++) f.menu.update(1 / 60);
  assert.deepEqual([...f.timers], [10]); assert.ok(f.frames.has(20));
  assert.equal(f.frames.has(30), false, 'engine still takes over the menu RAF');
  assert.deepEqual(f.removed, []); assert.ok(f.news.el);
  assert.equal(f.news._tweens.length, 1); assert.equal(f.menu._modal, f.news.el);
  assert.equal(f.thumbs.live.size, 3);
  assert.deepEqual([f.thumbs.revoked.length, f.thumbs.detached.length], [0, 0]);
});
for (const updated of [false, true]) test(`full-composition disposal releases news ${updated ? 'after' : 'before'} update`, t => {
  const f = fixture(adaptBuildSource('src/ui/menus.js', raw), t, true);
  if (updated) {
    f.menu.update(1 / 60);
    // News may be opened later when the title gives way to the main screen.
    f.news._t = 10; f.news._raf = 20; f.news._pre = [{}];
    f.news.el = { remove: () => f.removed.push('news') };
    f.menu._modal = f.news.el;
    f.timers.add(10); f.frames.add(20); f.removed.length = 0;
    // A failed decode can be complete with no natural dimensions before
    // its queued error is delivered. Dispose must still abort this source.
    f.thumbs.images[1].complete = true;
    assert.equal(f.thumbs.images[1].naturalWidth, 0);
  }
  const urls = [...f.thumbs.live];
  assert.equal(urls.length, 3, 'no preview released by the preceding update alone');
  const loadedSource = f.thumbs.images[0].src;
  assert.ok(loadedSource && f.thumbs.images[0].naturalWidth > 0);
  assert.equal(f.thumbs.images[1].complete, updated, 'exercise pending and failed completion separately');
  f.menu.dispose();
  const { owner, live, revoked, detached, images, tiles, decodeLater, layer } = f.thumbs;
  assert.equal(live.size, 0);
  assert.equal(owner.thumbnails.size, 0);
  assert.deepEqual([...revoked].sort(), urls.sort());
  assert.deepEqual(detached, images, 'displayed and still-decoding image each detached once');
  assert.deepEqual(images.map(img => [img.src, img.onload, img.onerror]), [[loadedSource, null, null], ['', null, null]],
    'keep the loaded detached image source; abort the pending or failed decode');
  assert.deepEqual(images.map(img => img.clears), [0, 1]);
  decodeLater();
  assert.deepEqual(tiles.map(tile => tile.children.length), [0, 0], 'a late decode cannot reattach a disposed preview');
  owner.detachMenuWeaponThumbnails(layer);
  assert.deepEqual([revoked.length, detached.length], [3, 2], 'a second cleanup has no effect');
  assert.equal(f.timers.size, 0); assert.equal(f.frames.size, 0);
  assert.equal(f.news.el, null); assert.equal(f.news._pre, null);
  assert.equal(f.news._tweens.length, 0); assert.equal(f.menu._modal, null);
  assert.deepEqual(f.removed, ['news', 'menu']);
});
test('direct quality composition also disposes news without depending on RAF formatting', () => {
  const f = fixture(adaptQualitySource('src/ui/menus.js', raw));
  f.menu.dispose(); assert.equal(f.timers.size, 0); assert.equal(f.frames.size, 0);
  assert.equal(f.news._tweens.length, 0); assert.equal(f.menu._modal, null);
  assert.deepEqual(f.removed, ['news', 'menu']);
});
