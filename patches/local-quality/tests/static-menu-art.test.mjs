import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { qualityIdentity, replaceOnce, adaptQualitySource } from '../adapter.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptWeaponOpponentPreview } from '../../splatoon3/weapon-opponent-preview-adapter.mjs';
import { adaptStaticMenuArt } from '../static-menu-adapter.mjs';
import { prepareTitleDemoFrame, holdTitleDemoFrame } from '../title-demo-budget-adapter.mjs';
import { adaptRange } from '../../practice-range/adapter.mjs';
import { adaptSource } from '../../splatoon3/adapter.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptReliability } from '../../reliability/adapter.mjs';
import { adaptNetworkSource } from '../../network-replication/adapter.mjs';
const STATIC_MENU_SCREENS = ['main', 'mode', 'setup', 'loadout', 'locker', 'settings', 'howto', 'credits', 'online'];

const fromRepo = path => fs.readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
const rawGame = fromRepo('inkwave-public/src/main.js');
const rawStyle = fromRepo('inkwave-public/styles/ui.css');
const game = adaptBuildSource('src/main.js', rawGame);
const rawMenus = fromRepo('inkwave-public/src/ui/menus.js');
const menus = adaptBuildSource('src/ui/menus.js', rawMenus);
const css = adaptBuildSource('styles/ui.css', rawStyle);

function checkedStaticMenuCss(code) {
  const marker = '/* INKWAVE generated static menu backdrops: no live attract/composer rendering. */';
  const start = code.indexOf(marker);
  assert.ok(start >= 0, 'generated menu CSS has its ownership marker');
  assert.equal(code.lastIndexOf(marker), start, 'one generated menu CSS block');
  const inherited = code.slice(0, start), generated = code.slice(start);
  for (const screen of ['title', 'lobby', 'pause', 'results', 'loading']) {
    assert.equal(generated.includes('data-screen="' + screen + '"'), false, screen + ' stays unchanged');
  }
  // Online room cursors and toast rules already belong to the native sheet;
  // they must survive, even though the new background block excludes lobby.
  const lobbyRules = rawStyle.match(/[^{}]*\[data-screen="lobby"\][^{]*\{[^{}]*\}/g);
  assert.ok(lobbyRules?.length, 'native sheet contains actual online-room rules');
  for (const rule of lobbyRules) assert.ok(inherited.includes(rule.trim()), 'existing lobby CSS remains intact');
  return generated;
}

function framePrefix(code) {
  const from = code.indexOf('  _frame(dt) {');
  const to = code.indexOf('    const measureCPU =', from);
  assert.ok(from >= 0 && to > from, 'game preserves original frame entry');
  return code.slice(from + '  _frame(dt) {'.length, to);
}

function runGate(screen, overrides = {}) {
  const calls = [];
  const G = { mode: overrides.mode || 'menu', time: 5, net: { update: dt => calls.push('net') } };
  const menus = { current: screen, _scr: { name: screen }, update: dt => calls.push('menu') };
  if (overrides.mismatch) menus.current = overrides.mismatch;
  const showcase = { _pq: overrides.portrait ? [{}] : [], _portraitStep: () => calls.push('portrait') };
  const gameState = {
    menus,
    showcase,
    match: { attract: overrides.attract ?? true },
    input: { pollPad: () => calls.push('pad'), endFrame: () => calls.push('end') },
    _padMenus: () => calls.push('navigation'),
  };
  const gate = new Function('G', 'INKWAVE_ART_MENU_SCREENS', 'prepareTitleDemoFrame', 'holdTitleDemoFrame',
    'return function(dt) {' + framePrefix(game) + '\nthrow new Error("full-world-frame");\n}')(
    G, new Set(STATIC_MENU_SCREENS), prepareTitleDemoFrame, holdTitleDemoFrame);
  let full = false;
  try { gate.call(gameState, 1 / 60); } catch (e) {
    if (e.message !== 'full-world-frame') throw e;
    full = true;
  }
  return { calls, full, game: gameState, G };
}

test('title -> main and weapon/locker panels show still art with zero attract updates or screen render', () => {
  for (const name of STATIC_MENU_SCREENS) {
    const out = runGate(name);
    assert.equal(out.full, false, name);
    assert.deepEqual(out.calls, ['pad', 'navigation', 'net', 'menu', 'end'], name);
    assert.equal(out.G.time, 5 + 1 / 60, name);
  }
});

test('requested portrait previews retain on-demand offscreen generation, not a continuous render', () => {
  const requested = runGate('locker', { portrait: true });
  assert.deepEqual(requested.calls, ['pad', 'navigation', 'net', 'portrait', 'menu', 'end']);
  assert.equal(runGate('locker').calls.includes('portrait'), false);
});

test('only the locker draws its art and live pedestal kid into the canvas', () => {
  const draw = (screen) => {
    const G = { mode: 'menu', time: 0, renderer: {} }, calls = [];
    const menus = { current: screen, _scr: { name: screen }, update: () => calls.push('menu') };
    const owner = { menus, showcase: { _pq: [] }, match: { attract: true }, input: { pollPad() {}, endFrame: () => calls.push('end') }, _padMenus() {} };
    const gate = new Function('G', 'INKWAVE_ART_MENU_SCREENS', 'renderInkwaveLockerStage', 'prepareTitleDemoFrame', 'holdTitleDemoFrame',
      'return function(dt) {' + framePrefix(game) + '\nthrow new Error("full-world-frame");\n}')(
      G, new Set(STATIC_MENU_SCREENS), (who, g, dt) => calls.push(['stage', who === owner, g === G, dt]), prepareTitleDemoFrame, holdTitleDemoFrame);
    gate.call(owner, 1 / 60);
    return calls;
  };
  assert.deepEqual(draw('locker'), [['stage', true, true, 1 / 60], 'menu', 'end']);
  for (const name of STATIC_MENU_SCREENS.filter((s) => s !== 'locker')) assert.deepEqual(draw(name), ['menu', 'end'], name);
  assert.match(game, /import \{ renderLockerStage as renderInkwaveLockerStage \} from '\.\.\/patches\/local-quality\/locker-stage\.mjs';/);
  assert.ok(qualityIdentity()['locker-stage.mjs']);
});

test('title, real match, room, pause and results preserve the original 3D/game frame', () => {
  for (const screen of ['loading', 'title', 'lobby', 'pause', 'results', null]) {
    const r = runGate(screen);
    assert.equal(r.full, true, String(screen));
    assert.deepEqual(r.calls, [], String(screen));
  }
  assert.equal(runGate('main', { attract: false }).full, true, 'real match');
  assert.equal(runGate('main', { mode: 'match' }).full, true, 'match startup');
  for (const from of ['loading', 'title', 'lobby']) {
    assert.equal(runGate(from, { mismatch: 'main' }).full, true, from + ' stays drawn until the wipe swaps in the art');
  }
  assert.equal(runGate('main', { mismatch: 'lobby' }).full, true, 'room set takes over as soon as it is current');
});

test('a wipe between two art screens never draws the demo world in between', () => {
  for (const [from, to] of [['main', 'settings'], ['settings', 'main'], ['main', 'locker'], ['locker', 'main'], ['setup', 'loadout']]) {
    const r = runGate(from, { mismatch: to });
    assert.equal(r.full, false, from + ' -> ' + to);
  }
});

test('the demo canvas is hidden behind art screens and shown again before any world frame', () => {
  const frame = (screen, owner) => {
    const canvas = { style: { visibility: '' } };
    const G = { mode: 'menu', time: 0, renderer: { domElement: canvas } };
    const self = owner || { showcase: { _pq: [] }, match: { attract: true }, input: { pollPad() {}, endFrame() {} }, _padMenus() {} };
    self.menus = { current: screen, _scr: { name: screen }, update() {} };
    const gate = new Function('G', 'INKWAVE_ART_MENU_SCREENS', 'renderInkwaveLockerStage', 'prepareTitleDemoFrame', 'holdTitleDemoFrame',
      'return function(dt) {' + framePrefix(game) + '\nthrow new Error("full-world-frame");\n}')(
      G, new Set(STATIC_MENU_SCREENS), () => {}, prepareTitleDemoFrame, holdTitleDemoFrame);
    let full = false;
    try { gate.call(self, 1 / 60); } catch (e) { if (e.message !== 'full-world-frame') throw e; full = true; }
    return { self, canvas, full };
  };
  const settings = frame('settings');
  assert.equal(settings.canvas.style.visibility, 'hidden');
  assert.equal(frame('locker').canvas.style.visibility, '', 'locker draws its pedestal kid into the canvas');
  // the next real 3D frame (title, room, match) unhides before it renders
  const title = frame('title', settings.self);
  assert.equal(title.full, true);
  assert.equal(title.canvas.style.visibility, '');
  assert.equal(settings.self._artCanvasHidden, false);
});

test('static screens do not construct hidden 3D loadout or Online hub showcases', () => {
  assert.match(rawGame, /if \(s === 'loadout'\) this\.showcase\.showLoadout\(/);
  assert.doesNotMatch(game, /if \(s === 'loadout'\) this\.showcase\.showLoadout\(/);
  assert.match(game, /if \(s === 'loadout'\) this\.showcase\.hide\(\);/);
  assert.match(rawMenus, /if \(sc && sc\.showHub\)/);
  assert.doesNotMatch(menus, /if \(sc && sc\.showHub\)/);
  assert.match(menus, /if \(sc && sc\.showLocker\)/, 'locker keeps its visible pedestal kid');
  assert.equal((menus.match(/if \(sc\) safeCall\(\(\) => sc\.hide\?\.\(\)\);/g) || []).length, 1);
  assert.match(menus, /if \(sc && sc\.showLobby\)/, 'actual network room still has its showcase');
  assert.match(menus, /this\._portraitInto\(lookAv, \{ kind: 'head', size: 128 \}\)/);
});

test('CSS maps exactly three generated locally hosted WebP backgrounds to the correct menu screens', () => {
  assert.equal((css.match(/INKWAVE generated static menu backdrops/g) || []).length, 1);
  const generated = checkedStaticMenuCss(css);
  for (const name of ['weapon', 'lobby', 'locker']) {
    const url = `../patches/local-quality/assets/menu/${name}.webp`;
    // The locker image is drawn under the canvas kid by locker-stage.mjs instead.
    if (name === 'locker') assert.ok(!generated.includes(url) && fromRepo('patches/local-quality/locker-stage.mjs').includes("'./assets/menu/locker.webp'"));
    else assert.match(generated, new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const file = new URL('../assets/menu/' + name + '.webp', import.meta.url);
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.subarray(0, 4).toString(), 'RIFF', name);
    assert.equal(bytes.subarray(8, 12).toString(), 'WEBP', name);
    assert.ok(bytes.length < 250000, 'mobile image compressed: ' + name);
    assert.ok(qualityIdentity()['assets/menu/' + name + '.webp'], name + ' has a build identity');
  }
  assert.ok(generated.includes('data-screen="main"'));
  assert.ok(generated.includes('data-screen="loadout"'));
  assert.ok(generated.includes('data-screen="locker"'));
  assert.match(generated, /background-size: cover/);
  const blurOff = generated.match(/\.iw-ui\.is-active:is\(([^)]*)\) \* \{\n  -webkit-backdrop-filter: none;\n  backdrop-filter: none;\n\}/);
  assert.ok(blurOff, 'art screens drop the per-frame backdrop blur');
  assert.deepEqual(blurOff[1].match(/data-screen="([a-z]+)"/g).map((x) => x.slice(13, -1)), STATIC_MENU_SCREENS);
  assert.ok(qualityIdentity()['static-menu-adapter.mjs']);
});

test('CSS ownership rejects a new static lobby background and loss of existing room rules', () => {
  const injected = css + '\n.iw-ui.is-active[data-screen="lobby"] { background-image: url("lobby.webp"); }';
  assert.throws(() => checkedStaticMenuCss(injected), /lobby stays unchanged/);
  const nativeToast = rawStyle.match(/\.iw-ui\[data-screen="lobby"\] \.iw-toasts \{[^{}]*\}/)?.[0];
  assert.ok(nativeToast, 'negative control removes a real native room rule');
  const missingRoomRule = css.replace(nativeToast, '');
  assert.notEqual(missingRoomRule, css);
  assert.throws(() => checkedStaticMenuCss(missingRoomRule), /existing lobby CSS remains intact/);
});

test('source transform is strict, idempotence fails closed, and unrelated source is unchanged', () => {
  // Range owns the attract noBots expression and depends on installGame from
  // S3. Apply its real production predecessors before the final static pass.
  let preview = rawGame;
  for (const adapt of [adaptSource, adaptTouchLayout, adaptReliability, adaptQualitySource, adaptNetworkSource, adaptRange, adaptWeaponOpponentPreview])
    preview = adapt('src/main.js', preview);
  const changed = adaptStaticMenuArt('src/main.js', preview, replaceOnce);
  assert.match(changed, /INKWAVE_ART_MENU_SCREENS/);
  assert.throws(() => adaptStaticMenuArt('src/main.js', changed, replaceOnce), /expected exactly one connection/);
  const changedStyle = adaptStaticMenuArt('styles/ui.css', rawStyle, replaceOnce);
  assert.throws(() => adaptStaticMenuArt('styles/ui.css', changedStyle, replaceOnce), /applied twice/);
  assert.equal(adaptStaticMenuArt('src/game/match.js', 'match=1;', replaceOnce), 'match=1;');
});


test('composed main and stage-select portraits keep warm, cold and retired DOM ownership', () => {
  const slice=(a,b)=>{
    const lo = menus.indexOf(a), hi = menus.indexOf(b, lo + a.length);
    assert.ok(lo>=0&&hi>lo);
    return menus.slice(lo, hi).trimEnd();
  };
  const owners=slice('const menuPortraitRequests = ', '\nexport class Menus');
  const portrait=slice('  _portraitInto(host,','\n  /** The player\'s look');
  const swap=slice('  _swap(name, opts) {','\n  /** mode:');
  const main=slice('  _scr_main() {','\n  _scr_mode() {');
  const setup=slice('  _scr_setup() {','  _portraitInto(host,');
  assert.doesNotMatch(main, /this\._portraitInto\(avatar/, 'the refreshed layout hides the avatar');
  assert.match(main, /afterMount: \(\) => zevantHomeHero\(this, el, W.id \|\| lo.weapon\)/);
  const standardMenus = adaptBuildSource('src/ui/menus.js', rawMenus, { designRefresh: false });
  assert.match(standardMenus, /this\._portraitInto\(avatar, \{ kind: 'head', size: 160/);
  assert.match(setup,/this\._portraitInto\(lookAv, \{ kind: 'head', size: 128/);
  const configs = { main: { kind: 'head', size: 160 }, setup: { kind: 'head', size: 128 } };
  function portraitNode(tag,cls='') {
    const children=[],attributes=new Map(),classes=new Set(cls.split(' ').filter(Boolean));
    const n={tag,children,parent:null,connectedRoot:false,dataset:{},addEventListener(){},classList:{
      add(...args){for(const x of args)classes.add(x);},contains:(x)=>classes.has(x),toggle(k,v){v?classes.add(k):classes.delete(k);},
    }};
    Object.defineProperty(n,'isConnected',{get:()=>n.connectedRoot||!!n.parent?.isConnected});
    n.contains=(host)=>{for(let p=host;p;p=p.parent)if(p===n)return true;return false;};
    n.closest=(s)=>{for(let p=n;p;p=p.parent)if(p.classList.contains(s.slice(1)))return p;return null;};
    n.appendChild=(x)=>{children.push(x); x.parent=n; return x;};n.prepend=(x)=>n.appendChild(x);
    n.remove=()=>{if(n.parent){n.parent.children.splice(n.parent.children.indexOf(n),1); n.parent=null;}};
    n.setAttribute=(k,v)=>attributes.set(k,v); n.removeAttribute=k=>attributes.delete(k); n.hasAttribute=k=>attributes.has(k);
    n.querySelectorAll=(s)=>children.flatMap(c=>[
      ...(s[0]==='.'&&c.classList.contains(s.slice(1))||s[0]==='['&&c.hasAttribute(s.slice(1,-1))?[c]:[]),
      ...c.querySelectorAll(s),
    ]);
    n.querySelector=(s)=>n.querySelectorAll(s)[0]??null;
    return n;
  }
  function menuPortraitFixture({hasInstaller=true,behavior='async',touch=false}={}) {
    const requests=[],pending=[],cancelled=[],timers=[],micro=[],counters=[];
    const showcase={portrait(req,cb){requests.push(req);
      if(behavior==='sync')cb(Object.assign(portraitNode('canvas'),{token:requests.length}));
      else if(behavior==='async') { pending.push(cb); return {cancel:()=>cancelled.push(cb)}; }
      else cb(null);
    }};
    const teamColor={isColor:true}, G={game:{showcase},teamColors:[null,teamColor]};
    const document={documentElement:portraitNode('html',touch?'iw-touch':'')};
    const make=new Function('zevantStopThumbs','zevantDetachThumbs','G','safeCall','h','queueMicrotask','setTimeout','document','hasLocalReferenceHeadInstaller',
      `${owners}\nreturn { ${portrait}, ${swap} };`);
    const self=Object.assign(make(()=>{},()=>{},G,(fn)=>fn(),(t,a)=>portraitNode(t,a.class),(fn)=>micro.push(fn),(fn)=>timers.push(fn),document,
      (species)=>{counters.push(species);return hasInstaller;}),{
      _stack:[],_focusMem:{},_news:{maybeShow(){}},_setFocus(){},
      el:portraitNode('menus'),layer:portraitNode('layer'),makeStyle:{species:'octoling',hair:19,eye:7},
      _style(){return this.makeStyle;},_accent(){return ['#abc','#def'];},_loadout(){return {weapon:'roller'};},
      _scr_main(){return this.screen('main');},_scr_setup(){return this.screen('setup');},
      screen(name){const el=portraitNode('screen'),host=portraitNode('host',name==='main'?'iw-profile__avatar':'iw-lchip__av');
        el.appendChild(host); this._portraitInto(host,configs[name]); return {el,host};},
    });
    self.layer.connectedRoot=true;
    return {self, requests,pending,cancelled,timers,counters,G,teamColor,micro,drain:()=>{while(micro.length)micro.shift()();},
      open:mode=>{self._swap(mode,{});return self._scr.host;}};
  }
  for(const screen of ['main','setup']) {
    const f=menuPortraitFixture({behavior:'sync'});
    const host=f.open(screen);
    f.drain();
    assert.ok(host.classList.contains('has-portrait'),screen+' cached portrait accepted after mount');
    assert.equal(host.querySelector('.iw-portrait')?.children[0]?.token,1,screen);
    assert.equal(f.requests[0].referenceHead,true,screen+' uses mounted reference head when installer exists');
    assert.deepEqual(f.requests[0].style,{species:'octoling',hair:19,eye:7});
    assert.equal(f.requests[0].color,'#abc');
    assert.equal(f.requests[0].weapon,'roller');
    assert.equal(f.requests[0].weaponOpponentColor,f.teamColor);
    assert.equal(f.requests[0].size,configs[screen].size);
  }
  {
    const f=menuPortraitFixture({hasInstaller:false,behavior:'sync'}), host=f.open('main');
    f.drain();
    assert.equal(f.requests[0].referenceHead,undefined,'no installer keeps normal render path');
    assert.ok(host.classList.contains('has-portrait'),'no installer still shows native portrait');
  }
  {
    const f=menuPortraitFixture({behavior:'bad'}),host=f.open('main'); f.drain();
    assert.equal(host.querySelector('.iw-portrait'),null,'null delivery keeps glyph');
  }
  for (const touch of [false,true]) {
    const f=menuPortraitFixture({touch}), oldHost=f.open('main'), newHost=f.open('setup');
    assert.ok(oldHost.parent.classList.contains('is-leaving'),'outgoing screen is retired before delivery');
    assert.equal(oldHost.isConnected,!touch,'desktop retains fading DOM; heavy touch transition removes it');
    assert.deepEqual(f.cancelled,touch?[f.pending[0]]:[],'only a physically detached screen cancels its pending request');
    f.pending[0](Object.assign(portraitNode('canvas'),{token:1}));
    f.pending[1](Object.assign(portraitNode('canvas'),{token:2}));f.drain();
    assert.equal(oldHost.querySelector('.iw-portrait'),null,'retiring screen must ignore stale mounts');
    assert.equal(newHost.querySelector('.iw-portrait').children[0].token,2);
  }
  {
    const f=menuPortraitFixture(), host=f.open('main');
    f.self.makeStyle={species:'inkling',hair:7,eye:3};f.self._portraitInto(host,configs.main);
    assert.deepEqual(f.cancelled,[f.pending[0]],'superseded same-host request unsubscribed');
    f.pending[1](Object.assign(portraitNode('canvas'),{token:2}));
    f.pending[0](Object.assign(portraitNode('canvas'),{token:1}));f.drain();
    assert.equal(host.querySelector('.iw-portrait').children[0].token,2,'latest request wins same-host callback race');
  }
  {
    const f = menuPortraitFixture({ behavior: 'sync' });
    const host = f.open('main');
    f.self.el.dataset.screen = 'lobby';
    f.self._portraitInto(host, configs.main);
    f.drain();
    assert.equal(f.requests[1].referenceHead, undefined, 'unrelated screens keep their normal portrait path');
  }
  assert.match(css, /\.iw-profile__avatar\.has-portrait \.iw-profile__squid \{ opacity: 0; \}/);
});

test('mounted profile, native and locker portrait requests cannot share a cached head', () => {
  const code = adaptBuildSource('src/game/showcase.js', fromRepo('inkwave-public/src/game/showcase.js'));
  const from = code.indexOf('  portrait(req, cb) {'), to = code.indexOf('  _portraitStep()', from);
  assert.ok(from >= 0 && to > from);
  const methods = new Function('copyCanvas', 'return {' + code.slice(from, to).trim() + '}')(cv => ({ ...cv }));
  const sc = Object.assign(methods, {
    CharacterClass: { requireWeaponOpponentPalette: () => false }, _lockerPortraitKey: () => 'locker:look',
    _c2: { set: () => ({ getHexString: () => 'abcabc' }) }, _pcache: new Map(), _pq: [],
  });
  const req = { style: { species: 'octoling', hair: 7, eye: 3 }, size: 128, weapon: 'roller' };
  sc.portrait(req, () => {});
  const nativeKey = sc._pq.shift().key;
  sc._pcache.set(nativeKey, { owner: 'native' });
  const draws = [];
  const record = cv => draws.push(cv.owner);
  sc.portrait({ ...req, referenceHead: true }, record);
  sc.portrait({ ...req, referenceHead: true }, record);
  sc.portrait({ ...req, locker: true }, record);
  assert.deepEqual(draws, [], 'warm native canvas must not satisfy either mounted request');
  assert.equal(sc._pq.length, 2, 'same mounted mode deduplicates, but Locker is distinct');
  assert.deepEqual(sc._pq.map(x => x.cbs.length), [2, 1]);
  assert.equal(new Set([nativeKey, ...sc._pq.map(x => x.key)]).size, 3);
  sc.portrait(req, record);
  assert.deepEqual(draws, ['native'], 'native always keeps its own cache hit');
});
