import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { RENDER_FIRST_AUTO_SOURCE } from '../../patches/local-quality/render-first-adapter.mjs';

const source = readFileSync(new URL('../ab-inkwave-render-first.mjs', import.meta.url), 'utf8');
const policy = new Function(RENDER_FIRST_AUTO_SOURCE + '\nreturn { iwRenderFirstAutoState, iwRenderFirstAuto };')();

function measure(bMode, { warmupDecision = false } = {}) {
  // Execute the actual serialized page callback, with a deterministic fake RAF
  // and the real automatic policy. No browser, renderer, or web server needed.
  const match = source.match(/page\.evaluate\((async \(\{ blocks, blockMs, bMode \}\) => \{[\s\S]*?\n    \}), \{ blocks, blockMs, bMode \}\);/);
  assert.ok(match, 'locate the measurement callback');
  const cases = ['reject', 'keep', 'idle', 'reject', 'stale', 'keep', 'no-raf', 'reject'];
  let now = 0, blockIndex = -1;
  const G = { match: { state: 'playing' }, time: 0, actors: [], level: { native: true },
    renderer: { getPixelRatio: () => 1, getContext: () => ({ drawingBufferWidth: 160, drawingBufferHeight: 93 }) } };
  const g = G.game = {
    debug: { key() {}, fire() {} },
    _frame(dt) { G.time += dt; return this._iwPresent(); },
    _iwPresent() {},
    renderFirstMode(dt) {
      if (this.renderFirst !== 'auto') {
        this._iwRenderFirstAuto = null;
        return this.renderFirst === true;
      }
      return policy.iwRenderFirstAuto(this._iwRenderFirstAuto ??= policy.iwRenderFirstAutoState(), dt, 60);
    },
  };
  g.platform = { driver: {
    frame(dt) {
      now += dt * 1000;
      g._iwSplitCall = g.renderFirstMode(dt);
      try { g._frame(dt); } finally { g._iwSplitCall = false; }
    },
  } };
  function advance(ms) {
    if (ms === 500) blockIndex++;
    const caseName = cases[Math.floor(blockIndex / 2)];
    const bBlock = blockIndex % 2 === 1;
    // With no intervening A callbacks, B5 sees B4's already counted state.
    if ((!bBlock && caseName === 'stale') || (bBlock && caseName === 'no-raf')) { now += ms; return; }
    if (warmupDecision && ms === 500 && blockIndex === 1) {
      // Complete a pending rejected trial within the excluded warmup window.
      g._iwRenderFirstAuto = Object.assign(policy.iwRenderFirstAutoState(), { on: true, trial: 1.73, base: .02 });
    }
    const stop = now + ms;
    while (now < stop) {
      const state = g._iwRenderFirstAuto;
      const fast = caseName === 'idle' || (caseName === 'keep' && (state?.on || state?.kept));
      g.platform.driver.frame(fast ? .014 : .030);
    }
  }
  const context = vm.createContext({
    __G: G, performance: { now: () => now }, document: { visibilityState: 'visible' },
    window: { dispatchEvent() {} }, KeyboardEvent: class {},
    setInterval: () => 0, clearInterval() {},
    setTimeout(fn, ms) {
      if (ms === 500 || ms === 3000) queueMicrotask(() => { advance(ms); fn(); });
    },
  });
  return vm.runInContext('(' + match[1] + ')', context)({ blocks: 8, blockMs: 3000, bMode });
}

test('render-first A/B attributes decisions to every B without recounting a retained prior state', async () => {
  const result = await measure('auto');
  const auto = JSON.parse(JSON.stringify(result.diag.autoState));
  assert.equal(auto.kept, 2);
  assert.equal(auto.rejected, 3);
  assert.equal(auto.scope, 'all-b-blocks-including-warmup');
  assert.deepEqual(auto.blocks, [
    { block: 1, kept: 0, rejected: 1 }, { block: 2, kept: 1, rejected: 0 },
    { block: 3, kept: 0, rejected: 0 }, { block: 4, kept: 0, rejected: 1 },
    { block: 5, kept: 0, rejected: 0 }, { block: 6, kept: 1, rejected: 0 },
    { block: 7, kept: 0, rejected: 0 }, { block: 8, kept: 0, rejected: 1 },
  ]);
  assert.equal(auto.lastBlockState.rejected, 1);
  assert.equal(auto.lastBlockState.kept, 0);
});

test('render-first A/B labels warmup decisions and does not invent decisions for forced B', async () => {
  const auto = await measure('auto', { warmupDecision: true });
  assert.equal(auto.diag.autoState.blocks?.[0]?.rejected, 1);
  const forced = await measure('on');
  assert.equal(forced.diag.autoState, null);
});
