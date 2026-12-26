import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptSource } from '../../splatoon3/adapter.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptReliability } from '../../reliability/adapter.mjs';
import { adaptQualitySource } from '../adapter.mjs';
import { viabilityFixture } from './gyro-viability-fixture.mjs';

const src = file => readFileSync(new URL('../../../inkwave-public/' + file, import.meta.url), 'utf8');
const composed = rel => adaptQualitySource(rel, adaptReliability(rel, adaptTouchLayout(rel, adaptSource(rel, src(rel)))));
function pick(code, start, end) {
  const a = code.indexOf(start), b = code.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return code.slice(a, b);
}
const page = composed('src/main.js');
const menus = composed('src/ui/menus.js');
const ownerSrc = readFileSync(new URL('../platform-game.mjs', import.meta.url), 'utf8');
const eligibility = /if \(game\.input\?\.mobile\) game\.input\.mobile\._platformCanRun = \(\) =>[^\n]+;/.exec(ownerSrc)?.[0];
assert.ok(eligibility, 'use the real runtime sensor eligibility binding');
const gameMethods =
  pick(page, '  pause() {', '\n  async quitToMenu() {') + '\n' +
  pick(page, '  _onScreen(s) {', '\n  _playMusic(');
// Screen swaps are synchronous here: the actual WIPES table does not
// include pause -> null. Keep real show() and onScreenChange, stub DOM swap.
const show = pick(menus, '  show(name = null, opts = {}) {', '\n  setLoading(');
const wipeConfig = /const WIPES = new Set\([^\n]+\);/.exec(menus)?.[0];
const lightConfig = /const LIGHT = new Set\([^\n]+\);/.exec(menus)?.[0];
assert.ok(wipeConfig && lightConfig);
async function boot(t, { online = false } = {}) {
  const h = await viabilityFixture({ permission: 'deferred' });
  t.after(h.close);
  h.env.document.documentElement.classList.add('iw-touch');
  const G = { mode:'match', netm: online ? {} : null };
  const trace = [];
  const { game, view } = vm.runInNewContext(`
    ${wipeConfig}
    ${lightConfig}
    class Game { ${gameMethods} }
    class Menus { ${show} }
    const game = new Game(), view = new Menus();
    view.current = null; view._stack = []; view._swapToken = 0; view._focus = null;
    view._swap = () => {};
    view.wipe = { cancel() {} };
    view.api = { onScreenChange(next) { trace.push([next,game.match.paused]); game._onScreen(next); } };
    view._runWipe = () => { throw Error('ordinary Pause/Resume should never wait for a wipe'); };
    Object.assign(game, { menus:view, match:{ state:'playing', paused:false, controller:{enabled:true} }, input:{
      mobile:mobile, exitLock(){}, requestLock(){},
    } });
    ${eligibility}
    ({ game, view });
    `, {
      G, mobile:h.m, trace, SCREENS:['pause'], safeCall:f=>f(), prefersReducedMotion:()=>false,
      document:h.env.document, performance, continuationNavigation() {},
    });
  const enable = async () => {
    const going = h.m.setGyro(true);
    assert.equal(h.prompts.length,1);
    h.answers.shift()('granted');
    assert.equal(await going,true);
    assert.equal(h.listenerCount('deviceorientation'),1);
  };
  return {...h, game, view, trace, enable};
}

test('ordinary offline Pause → Resume restores already-granted touch gyro without another permission prompt', async t => {
  const h = await boot(t);
  await h.enable();
  for (let i=0; i<2; i++) {
    h.game.pause();
    assert.equal(h.view.current,'pause');
    assert.equal(h.listenerCount('deviceorientation'),0);
    assert.equal(h.m.gyro.enabled,false);
    h.game.resume();
    assert.equal(h.view.current,null);
    assert.equal(h.game.match.paused,false);
    assert.equal(h.listenerCount('deviceorientation'),1,'first visible touch frame already has the previously granted gyro');
    assert.equal(h.m.gyro.enabled,true);
  }
  assert.equal(h.prompts.length,1);
  assert.equal(JSON.stringify(h.trace), JSON.stringify([['pause',true],[null,false],['pause',true],[null,false]]));
});

test('online menu remains unpaused and resumes normally; existing OFF is never implicitly enabled', async t => {
  const h = await boot(t,{online:true});
  await h.enable();
  h.game.pause();
  assert.equal(h.game.match.paused,false);
  assert.equal(h.game.match.controller.enabled,false);
  assert.equal(h.listenerCount('deviceorientation'),0);
  h.game.resume();
  assert.equal(h.game.match.controller.enabled,true);
  assert.equal(h.listenerCount('deviceorientation'),1);
  const off = await boot(t);
  off.game.pause(); off.game.resume();
  assert.equal(off.listenerCount('deviceorientation'),0);
  assert.equal(off.prompts.length,0);
  assert.equal(off.m.gyro.enabled,false);
});

test('lifecycle still withholds listeners if the app is hidden during Resume', async t => {
  const h = await boot(t);
  await h.enable();
  h.game.pause(); h.hide(true);
  h.game.resume();
  assert.equal(h.listenerCount('deviceorientation'),0);
  h.hide(false);
  assert.equal(h.listenerCount('deviceorientation'),1);
  assert.equal(h.prompts.length,1);
});

test('closing-menu failure keeps the old paused state; stale Resume cannot activate a replacement match', async t => {
  const failing = await boot(t);
  await failing.enable();
  failing.game.pause();
  let locks = 0;
  failing.game.input.requestLock = () => { locks++; };
  failing.view.show = () => { throw Error('screen swap failed'); };
  assert.throws(() => failing.game.resume(), /screen swap failed/);
  assert.equal(failing.game.match.paused,true);
  assert.equal(failing.view.current,'pause');
  assert.equal(failing.listenerCount('deviceorientation'),0);
  assert.equal(locks,0);
  const h = await boot(t);
  h.game.pause();
  const next = { state:'playing', paused:true, controller:{enabled:false} };
  h.view.api.onScreenChange = () => { h.game.match=next; };
  h.game.input.requestLock = () => { locks++; };
  h.game.resume();
  assert.equal(h.game.match,next);
  assert.equal(next.paused,true);
  assert.equal(next.controller.enabled,false);
  assert.equal(locks,0);
});
