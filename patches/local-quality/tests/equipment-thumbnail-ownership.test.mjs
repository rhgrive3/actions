import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const boardSource = read('weapon-board.mjs');
const art = read('menu-weapon-art.mjs');
const queueStart = art.indexOf('function trimWeaponThumbnails(');
const queueEnd = art.indexOf('// The original scoped Charger', queueStart);
const queueState = art.slice(art.indexOf('const WARM_THUMB_LIMIT = '), art.indexOf('\n\nconst keyOf ='));
assert.ok(queueStart >= 0 && queueEnd > queueStart && queueState.includes('let studio'));

class Element {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.style = {setProperty() {}};
    this.dataset = {}; this.tokens = new Set(); this.isConnected = true;
    this.classList = {
      contains: s => this.tokens.has(s), add: (...names) => { for (const s of names) this.tokens.add(s); },
      remove: (...names) => { for (const s of names) this.tokens.delete(s); },
      toggle: (s, enabled) => enabled ? this.tokens.add(s) : this.tokens.delete(s),
    };
  }
  get childElementCount() { return this.children.length; }
  set className(s) { this.tokens = new Set(s.split(' ')); }
  remove() {
    if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  removeAttribute(key) { delete this[key]; }
  setAttribute() {} addEventListener() {} removeEventListener() {}
  append(...nodes) { for (const node of nodes) this.insert(node, false); }
  prepend(node) { this.insert(node, true); }
  insert(node, front) {
    if (!(node instanceof Element)) return;
    if (node.parentNode) {
      const old = node.parentNode.children;
      old.splice(old.indexOf(node), 1);
    }
    node.parentNode = this;
    if (front) this.children.unshift(node); else this.children.push(node);
  }
  replaceChildren(...nodes) {
    for (const node of this.children) node.parentNode = null;
    this.children = []; this.append(...nodes);
  }
  querySelectorAll(selector) {
    if (!/^\.[a-z0-9_-]+$/i.test(selector)) return [];
    const out = [];
    const walk = el => { for (const child of el.children) {
      if (child.classList.contains(selector.slice(1))) out.push(child);
      walk(child);
    } };
    walk(this); return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function fixture() {
  const draws = [], reads = [], encodes = [], urls = [], frames = new Map(), pendingReads = [];
  let nextFrame = 0, label = '', observer;
  const make = (tag, cls) => Object.assign(new Element(tag), {className: cls});
  let root, grid, cards, equipped = 'shooter';
  const ids = ['shooter', 'roller', 'charger'], weapons = Object.fromEntries(ids.map(id => [id, {id,name:id}]));
  const document = {
    documentElement: {classList: {contains: () => false}},
    createElement(tag) {
      if (tag !== 'canvas') return new Element(tag);
      const model = label;
      return {
        getContext: () => ({
          createImageData: (w, h) => ({ data: new Uint8Array(w*h*4) }),
          putImageData(img) { assert.ok(img.data.length > 0); },
        }),
        toBlob(cb) { encodes.push([model, this.width, this.height]); cb({ model, width:this.width, height:this.height, size: 1024 }); },
      };
    },
  };
  const target = () => ({texture:{},setSize(w,h) { this.width=w;this.height=h; }});
  const renderer = {
    autoClear: true, getRenderTarget: () => null, getClearAlpha: () => 0, getClearColor() {}, setRenderTarget() {},
    setClearColor() {}, clear() {},
    render(scene) { draws.push([label, scene]); },
    readRenderTargetPixelsAsync(_, x, y, w, h, buf) {
      reads.push([label, w, h, buf.byteLength]);
      return new Promise(resolve => pendingReads.push(() => resolve(buf)));
    },
  };
  const artBindings = {
    G: {renderer, env: {}}, W: 192, H: 128, console, document, THREE: {Mesh: class {}},
    shownModelId: id => id, keyOf: (id, hex, scale) => id + '|' + hex + '|' + scale,
    inkColor: () => ({getHexString: () => 'aabbcc', clone() {return this;}}),
    Image: class extends Element {
      constructor() {super('img');}
      set src(url) {this._url = url; this.onload?.();}
      get src() {return this._url;}
    },
    getWeaponDef(id) {label=id;return {};}, frameWeapon: () => true,
    weaponPieces: () => [{geo:{}}], getPlasticMaterial: () => ({}), getInkMaterial: () => ({}),
    URL: {createObjectURL(blob) {
      const url = 'blob:' + blob.model + ':' + blob.width + 'x' + blob.height;
      urls.push(url);
      return url;
    }},
    buildStudio: () => ({rt:target(), rt8:target(), scene:'model', presScene:'resolve', pres:{uniforms:{tMap:{},uExposure:{}}},
      group:{add(){},remove(){}}, cam:{}, presCam:{}}),
    disposeStudio() {}, setTimeout() {}, clearTimeout() {},
    requestAnimationFrame(fn) { frames.set(++nextFrame, fn); return nextFrame; },
  };
  // Use the production render, readback, PNG enqueue and request/pump logic;
  // GPU commands, RAF and Canvas/PNG output are instrumented boundaries.
  const makeQueue = new Function(...Object.keys(artBindings),
    queueState + '\n' +
    art.slice(queueStart, queueEnd).replaceAll('export ', '') +
    art.slice(art.indexOf('const screenWeaponThumbnails = ')).replaceAll('export ', '') +
    '\nreturn { requestWeaponThumb, trackWeaponThumbnail };');
  const queue = makeQueue(...Object.values(artBindings));
  const requestThumb = (id, cb, scale) => queue.requestWeaponThumb(id, lease => {
    try { cb(lease?.url); } finally { lease?.release(); }
  }, scale);

  const bindings = {
    document, window: {addEventListener(){},removeEventListener(){}},
    Image: class extends Element { constructor(){super('img');} },
    MutationObserver: class { constructor(fn){observer=fn;} observe(){} disconnect(){observer=null;} },
    gearArt: () => '', tr: s => s, isJa: false, splatSVG: () => '', weaponIcon: () => '',
  };
  const board = new Function(...Object.keys(bindings),
    boardSource.replace(/^import .*\n/gm, '').replaceAll('export ', '') + '\nreturn installWeaponBoard;'
  )(...Object.values(bindings));
  const raf = () => {
    const entry = frames.entries().next().value;
    if (!entry) return;
    frames.delete(entry[0]); entry[1]();
  };
  const settle = async () => {
    const complete = pendingReads.shift(); assert.ok(complete);
    complete();
    for (let i=0;i<10;i++) await Promise.resolve();
  };
  const drain = async () => {
    for (let i=0;i<20 && (frames.size || pendingReads.length);i++) {
      if (pendingReads.length) await settle();
      if (frames.size) raf();
    }
    assert.equal(frames.size + pendingReads.length, 0);
  };
  return {
    reads, draws, encodes, urls, requestThumb, raf, settle, drain,
    mount() {
      root = make('div', 'iw-loadout');
      const body = make('div', 'iw-loadout__body');
      grid = make('div', 'iw-wgrid');
      cards = ids.map(id => Object.assign(make('button', 'iw-wcard'), {_wid:id}));
      root.append(body); body.append(grid); grid.append(...cards);
      cards.find(c => c._wid === equipped).classList.add('is-equipped');
      const scr = {el:root}, menus = {_scr:scr, _bind(){}, _hint: () => '', _lockerSlots: () => ({})};
      return board(menus, scr, weapons, {
        makeThumb: target => queue.trackWeaponThumbnail(scr.el, target, { scale: 2, replace: true }),
        refreshHero(){}, showTile(){}
      });
    },
    equip(id) {
      equipped = id;
      for (const card of cards) card.classList.toggle('is-equipped', card._wid === id);
      observer?.([{target:grid, type:'attributes', attributeName:'class'}]);
    },
    photo: () => root.querySelector('.iw-eqcard__pic')?.children[0]?.src,
  };
}

test('rapid equipment confirms during the preceding Home readback submit only the still-visible weapon photo', async () => {
  const r = fixture(), home = [];
  r.requestThumb('home', url => home.push(url)); r.raf();
  const close = r.mount(); r.raf(); r.equip('roller'); r.raf(); r.equip('charger');
  await r.drain();
  assert.deepEqual(home, ['blob:home:192x128']);
  assert.equal(r.photo(), 'blob:charger:384x256');
  assert.deepEqual(r.reads, [['home',192,128,98304], ['charger',384,256,393216]]);
  assert.deepEqual(r.draws, [['home','model'],['home','resolve'],['charger','model'],['charger','resolve']]);
  assert.deepEqual(r.encodes, [['home',192,128],['charger',384,256]]);
  close();
  const next = [];
  r.requestThumb('charger', url => next.push(url), 2);
  assert.deepEqual(next, ['blob:charger:384x256'], 'the final equipped photo is already warm for the next owner');
  r.requestThumb('charger', url => next.push(url));
  await r.drain();
  assert.deepEqual(r.reads.slice(2), [['charger',192,128,98304]], 'next Home only does its normal native-sized photo');
  assert.deepEqual(next, ['blob:charger:384x256','blob:charger:192x128']);
});


test('leaving the equipment screen keeps warm-revisit behavior', async () => {
  const r = fixture(), close = r.mount();
  close(); await r.drain();
  assert.deepEqual(r.reads, [['shooter',384,256,393216]],
    'a departing final selection keeps its original warmup');
  const closeAgain = r.mount();
  assert.equal(r.photo(), 'blob:shooter:384x256');
  await r.drain(); closeAgain();
  assert.deepEqual(r.reads, [['shooter',384,256,393216]]);
});

test('superseding a photo preserves a still-interested consumer of its queued key', async () => {
  const r = fixture(), close = r.mount(), shared = [];
  r.requestThumb('shooter', url => shared.push(url), 2);
  r.equip('charger'); await r.drain(); close();
  assert.equal(r.photo(), 'blob:charger:384x256');
  assert.deepEqual(shared, ['blob:shooter:384x256']);
  assert.deepEqual(r.reads, [['charger',384,256,393216], ['shooter',384,256,393216]]);
});

test('superseding an already submitted readback allows it to settle and stay warm', async () => {
  const r = fixture(), close = r.mount();
  r.raf(); r.equip('charger'); await r.drain();
  assert.equal(r.photo(), 'blob:charger:384x256');
  assert.deepEqual(r.reads, [['shooter',384,256,393216], ['charger',384,256,393216]]);
  r.equip('shooter');
  assert.equal(r.photo(), 'blob:shooter:384x256', 'even with no other subscriber, submitted work kept the original cache behavior');
  await r.drain(); close();
  assert.deepEqual(r.reads, [['shooter',384,256,393216], ['charger',384,256,393216]]);
});

test('ordinary visible equipment and a warm hit retain their usual photo', async () => {
  const r = fixture(), close = r.mount();
  await r.drain(); assert.equal(r.photo(), 'blob:shooter:384x256');
  r.equip('charger'); await r.drain();
  assert.equal(r.photo(), 'blob:charger:384x256');
  r.equip('shooter');
  assert.equal(r.photo(), 'blob:shooter:384x256', 'warm cache hit retains synchronous behavior');
  await r.drain(); close();
  assert.deepEqual(r.reads, [['shooter',384,256,393216], ['charger',384,256,393216]]);
});

test('A → B → A does not run a superseded B readback before the intended A photo', async () => {
  const r = fixture();
  r.requestThumb('home', () => {}); r.raf();
  r.mount(); r.equip('roller'); r.equip('shooter');
  await r.settle();
  r.raf(); await r.settle();
  assert.equal(r.photo(), 'blob:shooter:384x256', 'first available studio slot serves the current photo');
  assert.deepEqual(r.reads.map(row => row[0]), ['home','shooter']);
  await r.drain();
  assert.deepEqual(r.reads.map(row => row[0]), ['home','shooter']);
});

test('immediate revisit shares the already queued selected photo instead of making a redundant render', async () => {
  const r = fixture();
  r.mount()();
  const close = r.mount();
  await r.drain();
  assert.equal(r.photo(), 'blob:shooter:384x256');
  assert.deepEqual(r.reads, [['shooter',384,256,393216]]);
  close();
});


test('a skipped intermediate weapon remains on demand if actually equipped later', async () => {
  const r = fixture();
  r.requestThumb('home', () => {}); r.raf();
  const close = r.mount();
  r.equip('roller'); r.equip('charger'); await r.drain();
  assert.deepEqual(r.reads.map(row => row[0]), ['home','charger']);
  assert.equal(r.photo(), 'blob:charger:384x256');
  r.equip('roller'); // old incidental warmup used to make this specific future request a cache hit
  assert.equal(r.photo(), 'blob:charger:384x256', 'the committed photo remains until a genuinely cold replacement arrives');
  await r.drain(); close();
  assert.deepEqual(r.reads.map(row => row[0]), ['home','charger','roller']);
  assert.equal(r.photo(), 'blob:roller:384x256');
});
