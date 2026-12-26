import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import * as continuation from '../result-continuation.mjs';
import { acceptOnlineContinuation, chooseOnlineContinuation } from '../../splatoon3/runtime/disconnect-fidelity.mjs';

const emit = rel => adaptBuildSource(rel, fs.readFileSync('inkwave-public/' + rel, 'utf8'));
const main = emit('src/main.js'), menusSrc = emit('src/ui/menus.js');
function section(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}

function rig({touch = false, host = true, peerReady = true} = {}) {
  let releaseFade, returning, now = 500;
  const fade = new Promise(resolve => { releaseFade = resolve; });
  const published = [], sent = [], equipment = [], toasts = [];
  const style = {hair: 3, skin: 2};
  const result = { online: true, mode: 'turf' };
  const match = { state: 'results', mode: 'turf', actors: [{owner: 'me'}, {owner: 'peer'}] };
  const G = { mode: 'match', match };
  const net = G.net = { state: 'match', tr: {}, _members: new Map([['peer', 'Peer']]),
    setMe(o) { equipment.push([o.weapon, o.style]); }, endMatch() { this.state = 'lobby'; return true; } };
  const nm = G.netm = net.match = {
    s: net, match, isHost: host, cfg: {id: 'old-battle'}, myId: 'me', _matchStateAPI: {G},
    _sendNow(d) { sent.push(d.choice); return true; },
    sendEnd() { sent.push('end'); },
  };
  const contains = name => touch && (name === 'iw-touch' || name === 'is-touch');
  const context = {
    ...continuation, G, chooseOnlineContinuation, clearTimeout,
    SCREENS: ['results', 'loadout', 'lobby'], LIGHT: new Set(), WIPES: new Set(),
    performance: { now: () => now }, prefersReducedMotion: () => false,
    document: { documentElement: { classList: {contains} } },
    safeCall: fn => fn(),
  };
  const Game = vm.runInNewContext(`class Game {
    ${section(main, '  _beginMatchFlow() {', '\n  async _startMenuMatch')}
    ${section(main, '  async netMatchEnd() {', '\n  // the room went away mid-match')}
    resultAPI() { const self = this; return ({
    ${section(main, '      netContinue: (choice) => {', '\n      quitMatch:')}
    }); }
  }; Game`, context);
  const Menus = vm.runInNewContext(`class Menus {
    ${section(menusSrc, '  show(name = null', '\n  setLoading(')}
    ${section(menusSrc, '  _go(name', '\n  _back()')}
  }; Menus`, context);
  const menus = new Menus(), game = G.game = new Game();
  Object.assign(game, { match, menus, input: {exitLock() {}}, showcase: {hide() {}},
    profile: {weapon: 'new-gear', style}, _startAttract() {}, _playMusic() {},
    _fade(target) { return target === 1 ? fade : Promise.resolve(); },
  });
  const end = game.netMatchEnd;
  game.netMatchEnd = function () { return (returning = end.call(this)); };
  Object.assign(menus, {
    current: 'results', _results: result, _stack: ['results'], _swapToken: 0, _focusMem: {},
    el: {classList: {contains}}, api: game.resultAPI(), wipe: {busy: false},
    toast: s => toasts.push(s), _btn: opts => ({ opts, disabled: false }),
    _runWipe(mid) { mid?.(); },
    _swap(name) {
      published.push(name);
      const box = {classList: {add() {}}, appendChild(b) { this.button = b; }};
      this._scr = { name, box, el: {querySelector: sel => sel === '.iw-loadout__look' ? box : null} };
      if (name === 'loadout') continuation.augmentContinuationLoadout(this, this._scr);
    },
  });
  if (peerReady) assert.equal(acceptOnlineContinuation(nm, 'peer', { m: nm.cfg.id, q: 1, choice: 'keep' }), true);
  continuation.resultChangeButton(menus, result).opts.accept();
  assert.equal(menus.current, 'loadout');
  assert.deepEqual(sent, ['change']);
  now += 200;
  return {menus, G, match, result, style, published, sent, equipment, toasts, releaseFade,
    accept: () => menus._scr.box.button.opts.accept(), returning: () => returning};
}

for (const touch of [false, true]) {
  test(`the last host confirming changed gear cannot reopen old results during the room fade (touch=${touch})`, async () => {
    const r = rig({touch});
    r.accept();
    try {
      assert.deepEqual(r.equipment, [['new-gear', r.style]]);
      assert.equal(r.equipment[0][1], r.style);
      assert.deepEqual(r.sent, ['change', 'keep', 'end']);
      assert.ok(r.returning(), 'real host continuation started its async return synchronously');
      assert.equal(r.menus.current, null);
      assert.equal(r.menus._onlineResultWaiting, null);
      assert.deepEqual(r.published, ['loadout', null]);
    } finally {
      r.releaseFade();
      await r.returning();
    }
    assert.deepEqual(r.published, ['loadout', null, 'lobby']);
    assert.equal(r.G.mode, 'menu');
    assert.deepEqual(r.toasts, []);
  });
}

for (const options of [{peerReady: false}, {host: false}]) {
  test(`accepted keep still opens waiting results without local room return: ${JSON.stringify(options)}`, () => {
    const r = rig(options);
    r.accept();
    assert.deepEqual(r.equipment, [['new-gear', r.style]]);
    assert.equal(r.equipment[0][1], r.style);
    assert.deepEqual(r.sent, ['change', 'keep']);
    assert.equal(r.returning(), undefined);
    assert.equal(r.menus.current, 'results');
    assert.equal(r.menus._onlineResultWaiting, r.result);
    assert.deepEqual(r.published, ['loadout', 'results']);
  });
}

test('refused keep retains the same loadout, enables retry and explains the failure', () => {
  const r = rig();
  const screen = r.menus._scr;
  r.match.state = 'playing';
  r.accept();
  assert.equal(r.menus._scr, screen);
  assert.equal(screen.box.button.disabled, false);
  assert.deepEqual(r.sent, ['change']);
  assert.deepEqual(r.equipment, []);
  assert.deepEqual(r.toasts, ['Could not start the match. Try again.']);
  assert.equal(r.returning(), undefined);
});
