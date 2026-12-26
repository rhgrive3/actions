import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptRenderFirst, RENDER_FIRST_AUTO_SOURCE } from '../render-first-adapter.mjs';
import { replaceOnce } from '../adapter.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

// A minimal game with the exact anchors of src/main.js. The simulation and the
// presentation log what they do; the presentation logs the simulation step it
// shows, and ':nodraw' when the world draw is skipped (_skipRender).
const FAKE = String.raw`
const G = { level: 'L1', resets: 0, renderer: { info: { reset() { G.resets++; } }, getContext: () => ({ flush: () => log.push('flush') }) } };
function runSimulation(game, dt) { game.simN = (game.simN || 0) + 1; log.push('sim' + game.simN); }
class Game {
  _dynRes() { this.dynN = (this.dynN || 0) + 1; }
  _loop(rawDt) {
    this._rangeFrameProbe?.callback(rawDt);
    if (this.frozen) return;
    const capHz = 60;
    if (this.capSkip) { this._rangeFrameProbe?.skipped(); return; }
    let dt = rawDt;
    this._dynRes(dt);
    const frameStart = this._rangeFrameProbe ? performance.now() : 0;
    this._frame(dt);
    if (this._rangeFrameProbe) this._rangeFrameProbe.record(frameStart, performance.now()-frameStart, {
      x: 1,
    });
  }

  _frame(dt) {
    const titleDemo = { active: false }, portraitFrame = { offline: false, released: false };
    const setUp = false, measureCPU = false, tA = 0;
    G.renderer.info.reset();
    const m = this.match;
    if (!portraitFrame.offline) runSimulation(this, portraitFrame.released || (titleDemo.active && titleDemo.reduced) ? 0 : dt);
    log.push('present' + this.simN + ':' + m.id + ':' + dt + (this._skipRender ? ':nodraw' : ''));
    if (this.throwPresent) { this.throwPresent = false; throw new Error('present failed'); }
  }
}
`;
const build = (search = '') => {
  const code = adaptRenderFirst('src/main.js', FAKE, replaceOnce);
  const log = [], reported = [];
  const performance = { now: () => 0 };
  const { Game, G } = new Function('log', 'performance', 'queueMicrotask', 'location', `${code}\nreturn { Game, G };`)(log, performance, (fn) => { try { fn(); } catch (e) { reported.push(e.message); } }, { search });
  const game = new Game();
  game.match = { id: 'A' };
  return { game, G, log, reported };
};
const callbacks = (game, log, n, mode) => {
  const perCallback = [];
  game.renderFirst = mode;
  for (let i = 0; i < n; i++) { const start = log.length; game._loop(1 / 60 + i * 1e-4); perCallback.push(log.slice(start)); }
  return perCallback;
};

test('render-first keeps the operation order of the classic frame', () => {
  const classic = build(), split = build();
  callbacks(classic.game, classic.log, 6, false);
  callbacks(split.game, split.log, 6, true);
  split.game._loop(1 / 60 + 6e-4); // the seventh callback presents step 6 (and simulates step 7)
  const ops = (log) => log.filter((e) => e !== 'flush');
  assert.deepEqual(ops(split.log).slice(0, ops(classic.log).length), ops(classic.log));
  // Each presentation carries the dt of the step it shows.
  assert.ok(ops(split.log).includes('present3:A:' + (1 / 60 + 2e-4)));
});

test('a render-first callback presents the previous step, flushes, then simulates', () => {
  const { game, G, log } = build();
  const per = callbacks(game, log, 3, true);
  assert.deepEqual(per[0], ['sim1']);
  assert.deepEqual(per[1], ['present1:A:' + (1 / 60), 'flush', 'sim2']);
  assert.deepEqual(per[2], ['present2:A:' + (1 / 60 + 1e-4), 'flush', 'sim3']);
  assert.equal(G.resets, 3, 'one draw-counter reset per frame, before the pending presentation');
  // Switching back to classic runs the pending step's updates without a draw
  // (its image would be replaced in the same callback), then the classic frame.
  const back = callbacks(game, log, 1, false);
  assert.deepEqual(back[0], ['present3:A:' + (1 / 60 + 2e-4) + ':nodraw', 'sim4', 'present4:A:' + (1 / 60)]);
  assert.equal(game._skipRender, undefined, 'the draw flag is restored');
});

test('direct _frame calls and cap-skipped callbacks never leave a step unpresented', () => {
  const { game, log } = build();
  callbacks(game, log, 1, true);
  const start = log.length; game._frame(0.02);
  assert.deepEqual(log.slice(start), ['present1:A:' + (1 / 60) + ':nodraw', 'sim2', 'present2:A:0.02']);
  callbacks(game, log, 1, true);
  game.capSkip = true;
  const skip = log.length; game._loop(1 / 120);
  assert.deepEqual(log.slice(skip), [], 'a cap-skipped callback runs nothing');
  game.capSkip = false;
  const next = log.length; game._loop(1 / 120);
  assert.deepEqual(log.slice(next), ['present3:A:' + (1 / 60), 'flush', 'sim4']);
});

test('a step whose match or stage was replaced before presentation is dropped', () => {
  for (const swap of ['match', 'level']) {
    const { game, G, log } = build();
    callbacks(game, log, 2, true);
    if (swap === 'match') game.match = { id: 'B' }; else G.level = 'L2';
    const start = log.length; game._loop(1 / 60);
    assert.deepEqual(log.slice(start), ['sim3'], swap);
    const after = log.length; game._loop(1 / 60);
    assert.deepEqual(log.slice(after), ['present3:' + (swap === 'match' ? 'B' : 'A') + ':' + (1 / 60), 'flush', 'sim4'], swap);
  }
});

test('a throwing presentation is reported and the simulation keeps its rate', () => {
  const { game, log, reported } = build();
  callbacks(game, log, 1, true);
  game.throwPresent = true;
  const start = log.length; game._loop(1 / 60);
  assert.deepEqual(log.slice(start), ['present1:A:' + (1 / 60), 'sim2'], 'sim 2 still runs, nothing flushed');
  assert.deepEqual(reported, ['present failed']);
  const next = log.length; game._loop(1 / 60);
  assert.deepEqual(log.slice(next), ['present2:A:' + (1 / 60), 'flush', 'sim3']);
});

test('the shipped default stays classic even in a sustained slow match', () => {
  for (const query of ['', '?renderFirst=invalid', '?renderFirst=0']) {
    const { game, log } = build(query);
    for (let i = 0; i < 160; i++) game._loop(.065);
    assert.equal(game.dynN, 160, query);
    assert.equal(game._iwPendingPresent, undefined, query);
    assert.ok(!log.includes('flush'), query);
    assert.ok(game._iwRenderFirstAuto == null, query);
  }
});

test('offline force and automatic experiment require explicit query or runtime opt-in', () => {
  const query = build('?renderFirst=1');
  const runtime = build('?renderFirst=0');
  runtime.game.renderFirst = true;
  for (const { game, log } of [query, runtime]) {
    game._loop(1 / 60); game._loop(1 / 60);
    assert.deepEqual(log, ['sim1', 'present1:A:' + (1 / 60), 'flush', 'sim2']);
    assert.ok(game._iwRenderFirstAuto == null);
  }
  const autoRuntime = build('?renderFirst=0');
  autoRuntime.game.renderFirst = 'auto';
  for (const { game, log } of [build('?renderFirst=auto'), autoRuntime]) {
    for (let i = 0; i < 17; i++) game._loop(.065);
    assert.ok(game.renderFirstTrialActive());
    assert.ok(log.includes('flush'));
    game.renderFirst = false;
    game._loop(.065);
    assert.equal(game._iwRenderFirstAuto, null);
    assert.equal(game.renderFirstTrialActive(), false);
  }
});

test('dynamic resolution waits while the opted-in automatic policy runs a trial', () => {
  const { game, log } = build();
  game.renderFirst = false; game._loop(1 / 60);
  assert.equal(game.dynN, 1);
  game.renderFirst = 'auto';
  game._iwRenderFirstAuto = { on: true, trial: 0.1 }; game._loop(1 / 60);
  assert.equal(game.dynN, 1, 'no resolution step during an active trial');
  game.renderFirst = false; game._loop(1 / 60);
  assert.equal(game.dynN, 2, 'forcing classic unfreezes resolution immediately');
});

test('a sustained source-loop gap interrupts an opted-in trial and reopens dynamic resolution', () => {
  const { game, log } = build('?renderFirst=auto');
  for (let i = 0; i < 17; i++) game._loop(.065);
  assert.equal(game.renderFirstTrialActive(), true);
  const before = game.dynN, at = log.length;
  for (let i = 0; i < 80; i++) game._loop(.4);
  assert.equal(game.dynN - before, 80, 'dynamic resolution sampled every classic callback');
  assert.equal(game.renderFirstTrialActive(), false);
  assert.equal(game._iwRenderFirstAuto.rejected, 1);
  assert.equal(game._iwRenderFirstAuto.tn, 0, 'long gaps were not samples');
  assert.equal(game._iwPendingPresent, null);
  assert.match(log[at], /^present.*:nodraw$/);
  assert.ok(!log.slice(at).includes('flush'));
  for (let i = 0; i < 10; i++) game._loop(.065);
  assert.equal(game.renderFirstTrialActive(), false, 'no immediate retry after the stall');
  for (let i = 0; i < 160 && !game.renderFirstTrialActive(); i++) game._loop(.065);
  assert.equal(game.renderFirstTrialActive(), true, 'explicit auto can start a fresh trial later');
  assert.equal(game._iwRenderFirstAuto.tn, 0, 'the new trial starts with a new sample window');
});

test('composed src/main.js carries the opt-in render-first split with auto default off', () => {
  const main = fs.readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8');
  const code = adaptBuildSource('src/main.js', main);
  for (const needle of ['_iwRunPendingPresent() {', '_iwDrainPending(split) {', '_iwPresent(dt, titleDemo, tA, m, setUp, measureCPU) {',
    'this._iwSplitCall = !trialInterrupted && this.renderFirstMode(dt, capHz || this._iwRefreshProbe?.rate || 60);', 'function iwRenderFirstQuery()',
    'if (p.match !== this.match || p.level !== G.level) return false;', '    G.renderer.info.reset && !this._iwPresented && G.renderer.info.reset();',
    'if (!this.renderFirstTrialActive()) this._dynRes(dt);'])
    assert.equal(code.split(needle).length - 1, 1, needle);
  assert.match(code, /const IW_RENDER_FIRST_AUTO = false;/);
  assert.equal(adaptBuildSource('src/main.js', main, { renderFirst: false }).includes('_iwPresent('), false);
});

test('automatic policy: tries render-first only on slow frames and keeps it only where it measurably helps', () => {
  const auto = new Function(`${RENDER_FIRST_AUTO_SOURCE}\nreturn iwRenderFirstAuto;`)();
  const fresh = new Function(`${RENDER_FIRST_AUTO_SOURCE}\nreturn iwRenderFirstAutoState;`)();
  // A device model: the callback gap depends on the mode the policy chose.
  const run = (s, gap, seconds) => {
    let t = 0, on = s.on, i = 0; const log = [];
    while (t < seconds) { const dt = gap(on, i++); on = auto(s, dt, 60); t += dt; log.push(on); }
    return log;
  };
  const fast = () => 1 / 60;
  let s = fresh();
  assert.ok(run(s, fast, 10).every(on => !on), 'a device at 60 fps keeps the classic order');
  assert.ok(run(s, () => 1 / 50, 5).every(on => !on), '50 fps (1.2x) is within the tolerance');

  // Overlap helps (the phone case: CPU 27 ms + GPU 30 ms serial, 65 ms gaps -> ~33 ms).
  s = fresh();
  const helps = on => on ? 0.033 : 0.065;
  let log = run(s, helps, 0.95);
  assert.ok(log.every(on => !on), 'switching needs 1 s of slow frames');
  run(s, helps, 3);
  assert.equal(s.on, true); assert.equal(s.kept, 1); assert.equal(s.trial, -1);
  assert.ok(Math.abs(s.base - 0.065) < 1e-9, 'the classic baseline is the measured window');
  log = run(s, helps, 56);
  assert.ok(log.every(on => on), 'kept until the periodic re-measure');
  run(s, helps, 7);
  assert.equal(s.kept, 2, 're-measured under the current load and kept again');

  // Hitches do not move the baseline: a 200 ms frame every 15 frames of 50 ms.
  s = fresh();
  run(s, (on, i) => on ? 0.025 : (i % 15 === 14 ? 0.2 : 0.05), 3);
  assert.ok(Math.abs(s.base - 0.05) < 1e-9, 'median baseline');

  // A device that became fast while render-first was kept returns to classic
  // at the re-measure and stays there (no hold-exit flapping before that).
  s = fresh();
  run(s, helps, 3);
  log = run(s, fast, 59);
  assert.ok(log.every(on => on), 'no switch before the re-measure');
  run(s, fast, 2);
  assert.equal(s.on, false);
  assert.ok(run(s, fast, 30).every(on => !on));

  // No overlap (the GPU and the CPU share the limit): only latency would grow.
  s = fresh();
  const same = () => 0.060;
  run(s, same, 3.0);
  assert.equal(s.on, false); assert.equal(s.rejected, 1); assert.equal(s.cool > 0, true);
  log = run(s, same, 9.5);
  assert.ok(log.every(on => !on), 'no retry during the 10 s cool-down');
  run(s, same, 3.5);
  assert.equal(s.rejected, 2); assert.equal(s.retry, 40, 'the retry interval doubles');
  for (let i = 0; i < 8; i++) run(s, same, s.cool + 3);
  assert.equal(s.retry, 120, 'retry interval is capped');
  const share = run(s, same, 600);
  const onShare = share.filter(Boolean).length / share.length;
  assert.ok(onShare < 0.02, `render-first runs ${(onShare * 100).toFixed(2)}% of callbacks where it cannot help`);

  // A smaller gain (here -25%, as measured on SwiftShader) would raise the
  // input-to-display latency (2.4 x 45 ms > 1.4 x 60 ms): classic stays.
  s = fresh();
  run(s, on => on ? 0.045 : 0.060, 3);
  assert.equal(s.on, false); assert.equal(s.rejected, 1);

  const before = { ...s };
  assert.equal(auto(s, 2, 60), before.on, 'a paused tab (dt > 0.25 s) changes nothing');
  assert.deepEqual(s, before);
  const edge = fresh(); edge.slow = 0.99; edge.wn = 1; edge.win[0] = 0.02;
  assert.equal(auto(edge, 1 / 100, 0), false, 'uncapped rate uses a 60 Hz target');
});

test('online handoff discards a previous auto trial even with offline force enabled', () => {
  for (const [gate, override] of [['session', 'auto'], ['match', 'auto'], ['session', true], ['match', true]]) {
    const { game, G, log } = build();
    game.renderFirst = 'auto';
    game._iwRenderFirstAuto = { on: true, trial: .1 };
    game._loop(1 / 60);
    assert.equal(game.dynN, undefined, 'offline active trial suppresses dynamic scaling');
    const at = log.length;
    if (gate === 'session') G.net = { state: 'match' }; else G.netm = {};
    game.renderFirst = override;
    game._loop(1 / 60);
    assert.equal(game.dynN, 1, 'online dynamic resolution proceeds on the first callback');
    assert.equal(game._iwRenderFirstAuto, null);
    assert.deepEqual(log.slice(at), ['present1:A:' + (1 / 60) + ':nodraw', 'sim2', 'present2:A:' + (1 / 60)]);
    game.renderFirst = null;
    G.net = G.netm = null;
    assert.equal(game.renderFirstMode(1 / 60), false, 'the stale offline trial does not resume');
  }
  for (const query of ['?renderFirst=1', '?renderFirst=auto']) {
    const { game, G } = build(query);
    G.netm = {};
    assert.equal(game.renderFirstMode(.065), false, 'the URL cannot enable online splitting');
    assert.equal(game.renderFirstTrialActive(), false);
  }
});


test('authoritative replies from the match Worker cannot land between render-first halves', () => {
  for (const query of ['?renderFirst=1', '?renderFirst=auto']) {
    const { game, log } = build(query);
    game.match._simulationOwner = { ownsJumpAim: true };
    game._iwRenderFirstAuto = { on: true, trial: .1 };
    game._loop(1 / 60);
    assert.deepEqual(log, ['sim1', 'present1:A:' + (1 / 60)], query);
    assert.equal(game.dynN, 1, 'no Worker trial holds dynamic resolution');
    assert.equal(game._iwRenderFirstAuto, null);
    assert.ok(!game._iwPendingPresent);
  }
});
test('an existing local split drains once without drawing on Worker handoff; Verify remains local', () => {
  const { game, log } = build('?renderFirst=1');
  game._loop(1 / 60);
  assert.deepEqual(log, ['sim1']);
  game.match._simulationOwner = { ownsJumpAim: true };
  game._loop(1 / 60);
  assert.deepEqual(log.slice(1), ['present1:A:' + (1 / 60) + ':nodraw', 'sim2', 'present2:A:' + (1 / 60)]);
  game.match._simulationOwner = { ownsJumpAim: false };
  const at = log.length;
  game._loop(1 / 60); game._loop(1 / 60);
  assert.deepEqual(log.slice(at), ['sim3', 'present3:A:' + (1 / 60), 'flush', 'sim4']);
});
