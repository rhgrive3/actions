import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptLoadingScreen, zevantWordmark } from '../loading-screen-adapter.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { LOADING_ART_PRECACHE } from '../../loading-cache/adapter.mjs';

const read = (rel) => fs.readFileSync(new URL('../../../' + rel, import.meta.url), 'utf8');
const loadingScreen = (code) => code.slice(code.indexOf('  _scr_loading() {'), code.indexOf('  // ================================================================ SCREEN: title'));

test('native loading screen keeps its tick/label/tip owners and drops the splat logo', () => {
  const raw = read('inkwave-public/src/ui/menus.js');
  const scr = loadingScreen(adaptBuildSource('src/ui/menus.js', raw));
  assert.match(scr, /const fill = h\('i', \{ class: 'iw-zl__fill' \}\);/);
  assert.match(scr, /const pctEl = h\('span', \{ class: 'iw-zl__pct' \}, '0%'\);/);
  assert.match(scr, /const label = h\('div', \{ class: 'iw-zl__label' \}, this\._loading\.label\);/);
  assert.match(scr, /const tipText = h\('div', \{ class: 'iw-tip__text' \}\);/);
  assert.match(scr, /h\('div', \{ class: 'iw-screen iw-loading iw-zl' \}/);
  assert.match(scr, /'aria-label': GAME_TITLE/);
  assert.ok(scr.includes(JSON.stringify(zevantWordmark('zvl'))));
  assert.doesNotMatch(scr, /logoMarkup|GAME_SUBTITLE|iw-bgblob/);
  // The (localized) version line survives verbatim apart from its entrance class.
  assert.match(scr, /h\('div', \{ class: 'iw-corner iw-corner--br' \}, tu\(`v\$\{this\._version\(\)\}`\)\)\);/);
  // The original progress/label/tip owners remain; repeated identical progress writes are coalesced.
  for (const owner of ["const transform = `translateX(${(-100 + p * 100).toFixed(2)}%)`", 'pctEl.textContent = pr', 'label.textContent = t', 'tipText.innerHTML = richText']) {
    assert.ok(scr.includes(owner), owner);
  }
  const once = adaptLoadingScreen('src/ui/menus.js', raw);
  assert.throws(() => adaptLoadingScreen('src/ui/menus.js', once), /loading screen layout/);
});

test('logo subtitle is removed everywhere the logo is drawn', () => {
  const config = adaptBuildSource('src/config.js', read('inkwave-public/src/config.js'));
  assert.match(config, /export const GAME_SUBTITLE = '';/);
  assert.match(config, /export const GAME_TITLE = 'ZEVANT';/);
});

test('loading stylesheet is appended once and only animates compositor properties', () => {
  const raw = read('inkwave-public/styles/ui.css');
  const out = adaptLoadingScreen('styles/ui.css', raw);
  assert.ok(out.startsWith(raw));
  assert.throws(() => adaptLoadingScreen('styles/ui.css', out), /applied twice/);
  const added = out.slice(raw.length);
  for (const [, body] of added.matchAll(/@keyframes iw-(?:zl|stage)-[\w-]+ \{([^@]*?)\}\n/g)) {
    for (const [, prop] of body.matchAll(/([a-z-]+):/g)) assert.ok(['transform', 'opacity'].includes(prop), prop);
  }
  assert.match(added, /prefers-reduced-motion: reduce/);
  assert.equal(adaptLoadingScreen('src/game/match.js', 'match=1;'), 'match=1;');
});

test('boot shell shows the same ZEVANT wordmark and classes as the native screen', () => {
  const css = adaptBuildSource('styles/ui.css', read('inkwave-public/styles/ui.css'));
  const shell = read('patches/loading-cache/shell.html');
  assert.doesNotMatch(shell, /INKWAVE(?![_-])|Turf Riot|TURF RIOT/);
  assert.ok(shell.includes('<h1 class="iw-zl__mark" aria-label="ZEVANT">' + zevantWordmark('zvs') + '</h1>'));
  for (const cls of ['iw-zl__art', 'iw-zl__shade', 'iw-zl__beam', 'iw-zl__c--tl', 'iw-zl__status', 'iw-zl__rule', 'iw-zl__label', 'iw-zl__bar', 'iw-zl__fill', 'iw-zl__shine']) {
    assert.ok(shell.includes(cls), cls);
    assert.ok(css.includes('.' + cls), cls);
  }
  // Arena backdrop is a locally hosted WebP resolved relative to styles/ui.css.
  assert.match(css, /url\('\.\.\/patches\/local-quality\/assets\/loading\/arena\.webp'\)/);
  const art = fs.readFileSync(new URL('../assets/loading/arena.webp', import.meta.url));
  assert.equal(art.subarray(8, 12).toString(), 'WEBP');
  assert.ok(art.length < 250000, 'compressed backdrop');
  // First launch: the shell preloads it and the offline precache carries it.
  assert.equal(LOADING_ART_PRECACHE, 'patches/local-quality/assets/loading/arena.webp');
  assert.ok(shell.includes('<link rel="preload" href="' + LOADING_ART_PRECACHE + '" as="image"'));
  assert.match(read('patches/loading-cache/adapter.mjs'), /'patches\/splatoon3\/profile\.json',LOADING_ART_PRECACHE,/);
  // Distinct gradient ids: the hidden shell's defs must not be what the native screen paints with.
  assert.notEqual(zevantWordmark('zvs'), zevantWordmark('zvl'));
});

function progressFixture(scr, normalize = value => value) {
  const elements = new Map();
  const h = (_tag, attrs = {}, ...children) => {
    let transform = ''; const writes = [];
    const style = { get transform() { return transform; }, set transform(value) { writes.push(value); transform = normalize(value); } };
    const el = { style, writes, textContent: typeof children[0] === 'string' ? children[0] : '', innerHTML: '' };
    elements.set(attrs.class, el); return el;
  };
  const create = new Function('h','GAME_TITLE','tu','TIPS','richText','restartAnim', 'return ({' + scr + '})._scr_loading;')(h,'ZEVANT',x=>x,['tip one','tip two'],x=>x,()=>{});
  const owner = {_loading:{shown:0,label:'Starting'},_version:()=> 'test'};
  const screen = create.call(owner), fill = elements.get('iw-zl__fill'), pct = elements.get('iw-zl__pct');
  return {screen,owner,fill,pct};
}
function assertProgressCoalesced(scr, normalize) {
  const {screen,owner,fill,pct}=progressFixture(scr,normalize);
  screen.tick(0); assert.equal(fill.style.transform,normalize('translateX(-100.00%)')); assert.equal(pct.textContent,'0%'); assert.equal(fill.writes.length,1);
  for(let i=0;i<20;i++)screen.tick(0);
  assert.equal(fill.writes.length,1,'unchanged progress must not write again');
  owner._loading.shown=.425; screen.tick(0); assert.equal(fill.style.transform,normalize('translateX(-57.50%)')); assert.equal(pct.textContent,'43%'); assert.equal(fill.writes.length,2);
  screen.tick(0); assert.equal(fill.writes.length,2);
  fill.style.transform='translateX(12%)'; screen.tick(0); assert.equal(fill.style.transform,normalize('translateX(-57.50%)')); assert.equal(fill.writes.length,4,'external overwrite is repaired once');
  screen.tick(0); assert.equal(fill.writes.length,4);
}
test('native loading progress coalesces authored and serialized values and repairs external writes',()=>{
  const scr=loadingScreen(adaptBuildSource('src/ui/menus.js',read('inkwave-public/src/ui/menus.js')));
  const identity=value=>value, serialized=value=>value.replace(/(-?\d+(?:\.\d+)?)%/g,(_,n)=>Number(n)+'%');
  assertProgressCoalesced(scr,identity); assertProgressCoalesced(scr,serialized);
  const guard='fill._iwMeterTransform !== transform || fill.style.transform !== fill._iwMeterActual';
  assert.equal(scr.split(guard).length,2,'unique actual progress write guard');
  assert.throws(()=>assertProgressCoalesced(scr.replace(guard,'true'),identity),/unchanged progress must not write again/);
});

test('stage screen follows the selected map, skips cached steps and detaches on close', () => {
  const source = read('patches/native-stages/runtime/source-menu.mjs')
    .replace(/^import [^;]+;/gm, '').replaceAll('export function', 'function');
  const create = new Function('nativeStageBuild', 'document', 'globalThis', source + '\nreturn sourceLoadingStatus;');
  const stage = { id: 'inkblot', name: '海女美術大学' };
  const build = { mode: 'browser-direct', stages: [stage] };
  const nodes = [];
  function createElement() {
    const node = {
      attrs: {}, children: [], textContent: '',
      setAttribute(key, value) { this.attrs[key] = value; },
      append(...children) { this.children.push(...children); },
      remove() { this.removed = true; },
    };
    nodes.push(node);
    return node;
  }
  const doc = { body: createElement(), createElement };
  const events = new EventTarget();
  const progress = detail => events.dispatchEvent(new CustomEvent('inkwave:native-source-progress', { detail }));
  const part = name => nodes.find(node => node.className === 'iw-stage-load__' + name);
  create(build, undefined, events)(stage.name).close();
  create(null, doc, events)(stage.name).close();
  assert.equal(doc.body.children.length, 0);

  const load = create(build, doc, events);
  const status = load(stage.name);
  const root = doc.body.children[0];
  assert.equal(root.attrs.role, 'status');
  assert.equal(root.attrs['aria-live'], 'polite');
  assert.equal(part('word').textContent, stage.name);
  progress({ id: 'other', phase: 'ready' });
  assert.equal(part('count').textContent, '01');
  progress({ id: stage.id, phase: 'download', bytes: 1572864 });
  assert.equal(part('size').textContent, '1.5 MB');
  progress({ id: stage.id, phase: 'download', bytes: 1572864, total: 3145728 });
  assert.equal(part('size').textContent, '1.5 / 3.0 MB');
  progress({ id: stage.id, phase: 'BVH' });
  assert.equal(part('size').textContent, '');
  assert.equal(part('label').textContent, '地形を準備しています');
  progress({ id: stage.id, phase: 'ready' });
  assert.equal(part('label').textContent, '画像を読み込んでいます');
  status.update('navigation');
  assert.equal(part('label').textContent, '対戦を準備しています');
  assert.deepEqual(part('track').children.map(node => node.attrs['data-state']), ['done', 'done', 'done', 'active']);
  status.close();
  assert.ok(root.removed);
  const cached = load(stage.name);
  cached.update('textures');
  assert.equal(nodes.findLast(node => node.className === 'iw-stage-load__count').textContent, '03');
  progress({ id: stage.id, phase: 'download' });
  assert.equal(part('count').textContent, '04', 'closed screen ignores later events');
  cached.close();
});

test('home, credits, title and loading draw one ZEVANT logo', async () => {
  const { zevantLogoSVG, zevantLogoArt } = await import('../zevant-logo.mjs');
  const icons = adaptBuildSource('src/ui/ui-icons.js', read('inkwave-public/src/ui/ui-icons.js'));
  assert.ok(icons.includes(zevantLogoSVG));
  assert.match(icons, /iw-logo--mark notranslate" translate="no" role="img" aria-label="ZEVANT"/);
  const letters = (svg) => [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(letters(zevantWordmark('zvs')), letters(zevantLogoSVG));
  assert.ok(adaptBuildSource('patches/splatoon3/ui.css', read('patches/splatoon3/ui.css')).includes(encodeURIComponent(zevantLogoArt({ ink: '#d4fb50' }))));
});
