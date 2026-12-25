import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptEarlyFlush, EARLY_FLUSH_DEFAULT } from '../early-flush-adapter.mjs';

const main = fs.readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8');
const replaceOnce = (code, from, to, label) => {
  const i = code.indexOf(from);
  assert.ok(i >= 0 && code.indexOf(from, i + 1) < 0, label);
  return code.slice(0, i) + to + code.slice(i + from.length);
};

// The adapted tail of the presentation, executed with a fake GL context.
const FAKE = `
  present(measureCPU) {
    if (this.draw) {
      this.showcase.render();
    }
    if (measureCPU) {
    const tC = performance.now();
    }
    this.log.push('hud');
    if (pausedFrame.paused || resultsSuspended) G.renderer.shadowMap.needsUpdate = false;
  }
`;
function run({ query = '', earlyFlush, skipRender = false, hidden = false, calls = 3, def = EARLY_FLUSH_DEFAULT, mobile } = {}) {
  const src = adaptEarlyFlush('src/main.js', FAKE, replaceOnce, { enabledByDefault: def });
  const log = [];
  const gl = { flush() { log.push('flush'); } };
  const G = { renderer: { getContext: () => gl, shadowMap: {} }, mobile };
  const make = new Function('G', 'document', 'location', 'pausedFrame', 'resultsSuspended', `return new (class {${src}})();`);
  const o = make(G, { hidden }, { search: query }, { paused: false }, false);
  Object.assign(o, { draw: true, showcase: { render: () => log.push('draw') }, log, _skipRender: skipRender });
  if (earlyFlush !== undefined) o.earlyFlush = earlyFlush;
  for (let i = 0; i < calls; i++) o.present(false);
  return { log, flushes: o._iwEarlyFlushes || 0 };
}

const IPAD = { ios: true, touch: true };

test('early flush is off by default outside iOS touch devices and changes nothing there', () => {
  assert.equal(EARLY_FLUSH_DEFAULT, 'ios-touch');
  for (const mobile of [undefined, { ios: false, touch: true }, { ios: false, touch: false }, { ios: true, touch: false }]) {
    const r = run({ mobile });
    assert.deepEqual(r.log, ['draw', 'hud', 'draw', 'hud', 'draw', 'hud']);
    assert.equal(r.flushes, 0);
  }
  assert.equal(run({ mobile: IPAD, def: false }).flushes, 0);
});

test('iOS touch devices flush by default; the URL and the runtime switch turn it off', () => {
  const r = run({ mobile: IPAD });
  assert.deepEqual(r.log, ['draw', 'flush', 'hud', 'draw', 'flush', 'hud', 'draw', 'flush', 'hud']);
  assert.equal(r.flushes, 3);
  assert.equal(run({ mobile: IPAD, query: '?iwEarlyFlush=0' }).flushes, 0);
  assert.equal(run({ mobile: IPAD, earlyFlush: false }).flushes, 0);
  assert.equal(run({ mobile: IPAD, earlyFlush: null }).flushes, 3);
  assert.equal(run({ mobile: IPAD, skipRender: true }).flushes, 0);
  assert.equal(run({ mobile: IPAD, hidden: true }).flushes, 0);
});

test('?iwEarlyFlush=1 flushes once per drawn callback, after the draw and before the HUD', () => {
  const r = run({ query: '?iwEarlyFlush=1' });
  assert.deepEqual(r.log, ['draw', 'flush', 'hud', 'draw', 'flush', 'hud', 'draw', 'flush', 'hud']);
  assert.equal(r.flushes, 3);
  assert.deepEqual(run({ query: '?iwEarlyFlush=0', def: true }).log, ['draw', 'hud', 'draw', 'hud', 'draw', 'hud']);
});

test('runtime override wins; skipped or hidden frames never flush', () => {
  assert.equal(run({ query: '?iwEarlyFlush=1', earlyFlush: false }).flushes, 0);
  assert.equal(run({ earlyFlush: true }).flushes, 3);
  assert.equal(run({ earlyFlush: true, skipRender: true }).flushes, 0);
  assert.equal(run({ earlyFlush: true, hidden: true }).flushes, 0);
});

test('composed src/main.js carries the flush exactly once, before the profiler tail', () => {
  const code = adaptBuildSource('src/main.js', main);
  const at = code.indexOf("G.renderer?.getContext?.()?.flush?.();\n      this._iwEarlyFlushes");
  assert.ok(at > 0);
  assert.equal(code.split('this._iwEarlyFlushes = (this._iwEarlyFlushes || 0) + 1;').length - 1, 1);
  const present = code.indexOf('  _iwPresent(dt, titleDemo');
  assert.ok(present > 0 && at > present && at < code.indexOf('    const tC = performance.now();', present));
  assert.equal(code.split('  _iwEarlyFlushOn() {').length - 1, 1);
  assert.match(code, /this\._iwEarlyFlushQuery = v === '1' \? true : v === '0' \? false : !!\(G\.mobile\?\.ios && G\.mobile\.touch\);/);
  assert.equal(adaptBuildSource('src/main.js', main, { earlyFlush: false }).includes('_iwEarlyFlushes'), false);
});
