// Render-first frame pipelining (2026-12-19).
//
// A game frame is `simulation(dt)` followed by `presentation(dt)` (camera, FX,
// paint atlas, uniforms, the world draw and the HUD). The draw is submitted
// after simulation in the classic order. Earlier submission could overlap CPU
// simulation with GPU drawing, but any gain depends on the driver and device.
//
// In render-first mode one requestAnimationFrame callback runs the previous
// frame's presentation first, flushes it to the GPU, and then simulates the
// next frame while the GPU draws. The sequence of operations is unchanged
// (sim 1, present 1, sim 2, present 2, ...) is preserved for ordinary matched
// callbacks; a frame draw is issued one callback after its simulation.
//
// Classic is the shipping default. Offline only: ?renderFirst=1 forces it on,
// ?renderFirst=0 forces it off, and ?renderFirst=auto runs the experimental
// policy. `game.renderFirst` (true/false/'auto') overrides the query at run time;
// null restores the query or shipping default.
//
// Production frames come from PlatformFrameDriver (platform-game.mjs), which
// runs the pending presentation and sets the split flag around game._frame;
// the source _loop wiring below covers builds without the platform owner.
//
// The automatic policy (RENDER_FIRST_AUTO_SOURCE) is described there. Online
// matches stay classic (unverified with relay messages arriving between the
// halves).
// A classic `_frame(dt)` (a mode switch, a direct call from debug tools or
// loaders, a callback with a simulation-debt drain) first runs a pending
// presentation's updates without its draw, so the order never breaks and no
// image is drawn that the same callback would overwrite.
// Events handled between the halves (pause key, visibility) reach the pending
// presentation one callback later than in the classic order; they change only
// what that one image shows (HUD dt, FX), not the simulation.
// Input is not read between the halves: look deltas, button edges and movement
// are consumed by the simulation (input.endFrame), and the presentation only
// draws the state that simulation produced.

// Measured automatic policy. Render-first only pays off where the GPU can
// draw while the CPU simulates; where both share the limit (one busy core, a
// CPU-bound or a GPU-bound device) it only adds a callback of latency. So the
// policy measures instead of assuming:
//   - classic: after 1 s net of frames slower than 1.3x the target, the median
//     callback gap of that window is the classic baseline (a median, so one GC
//     or shader-compile hitch does not inflate it);
//   - trial: render-first runs 1.75 s; the median gap after a 0.25 s warm-up
//     must be at most 0.58x the baseline, else classic returns and the next
//     trial waits 10 s, doubling to 120 s. The 0.58 ratio is an experimental
//     threshold motivated by callback latency proxies (not a display/input
//     guarantee); the trial compares callback gaps, not physical latency.
//     Dynamic resolution waits during a trial (the loop checks s.trial);
//   - kept: every 60 s classic returns to re-measure the baseline under the
//     current load (firing, more actors, another view, a device that became
//     fast). Each mode switch costs one callback without a new image, so the
//     policy switches rarely.
// Long gaps and active platform debt are not trial measurements. An interrupted
// trial returns to classic and uses the usual rejection cooldown.
export const RENDER_FIRST_AUTO_SOURCE = String.raw`
function iwRenderFirstMedian(a, n) {
  const v = a.slice(0, Math.min(n, a.length)).sort();
  return v.length ? v[v.length >> 1] : 0;
}
function iwRejectRenderFirstTrial(s) {
  s.trial = -1; s.on = false; s.cool = s.retry; s.retry = Math.min(120, s.retry * 2); s.rejected++;
}
function iwRenderFirstAuto(s, dt, hz) {
  if (!(dt > 0) || dt > 0.25) return s.on;
  const target = 1 / (hz > 0 ? hz : 60);
  if (!s.on) {
    if (s.cool > 0) { s.cool -= dt; return false; }
    s.slow = dt > target * 1.3 ? s.slow + dt : Math.max(0, s.slow - dt);
    if (s.slow > 0) s.win[s.wn++ % s.win.length] = dt; else s.wn = 0;
    if (s.slow >= 1) {
      s.on = true; s.base = iwRenderFirstMedian(s.win, s.wn); s.trial = 0; s.tn = 0;
      s.slow = 0; s.wn = 0; s.age = 0;
    }
    return s.on;
  }
  if (s.trial >= 0) {
    s.trial += dt;
    if (s.trial > 0.25) s.tri[s.tn++ % s.tri.length] = dt;
    if (s.trial < 1.75) return true;
    s.trial = -1;
    if (s.tn && iwRenderFirstMedian(s.tri, s.tn) <= s.base * 0.58) { s.retry = 10; s.kept++; return true; }
    iwRejectRenderFirstTrial(s);
    return false;
  }
  s.age += dt;
  if (s.age >= 60) s.on = false;
  return s.on;
}
function iwRenderFirstAutoState() {
  return { on: false, slow: 0, win: new Float64Array(256), wn: 0, base: 0,
    trial: -1, tri: new Float64Array(256), tn: 0, age: 0, cool: 0, retry: 10, kept: 0, rejected: 0 };
}
`;
const RENDER_FIRST_HELPERS = String.raw`
const IW_RENDER_FIRST_AUTO = __AUTO__;
${RENDER_FIRST_AUTO_SOURCE}
function iwRenderFirstQuery() {
  const v = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('renderFirst') : null;
  return v === '1' ? true : v === '0' ? false : v === 'auto' ? 'auto' : null;
}
`;

// Keep the pipeline opt-in until device performance and input latency are validated.
export const RENDER_FIRST_AUTO_DEFAULT = false;

export function adaptRenderFirst(rel, code, replaceOnce, { auto = RENDER_FIRST_AUTO_DEFAULT } = {}) {
  if (rel !== 'src/main.js') return code;
  // The native-stage fence (#1723) stays the first statement of _frame: while
  // an outgoing GPU world is disposed nothing may draw. A step left pending
  // there is dropped by _iwRunPendingPresent once the new level is published.
  const fenced = code.match(/  _frame\(dt\) \{\n    if \(this\._nativeStageSwitchPending\) \{\n[\s\S]*?\n      return;\n    \}\n/);
  const frameHead = fenced ? fenced[0] : '  _frame(dt) {\n';
  code = replaceOnce(code,
    frameHead,
    frameHead +
    '    // Render-first: present the step the previous call simulated, inside this\n' +
    '    // frame (the presentation random stream, the recovery guard, profilers\n' +
    '    // and GPU timers all wrap _frame), then simulate.\n' +
    '    this._iwPresented = false;\n' +
    '    if (this._iwPendingPresent) this._iwDrainPending(this._iwSplitCall && this._iwRenderFirstPermitted());\n',
    'render-first: a frame first presents the pending step');
  // The frame's draw counters start before the pending presentation in split
  // mode, so profilers read this callback's draws, not the simulation's zero.
  // The line keeps its leading `G.renderer.info.reset` so source slices that
  // end there still find it.
  code = replaceOnce(code,
    '    G.renderer.info.reset();\n    const m = this.match;\n',
    '    G.renderer.info.reset && !this._iwPresented && G.renderer.info.reset();\n    const m = this.match;\n',
    'render-first: draw counters include the pending presentation');
  code = replaceOnce(code,
    '    if (!portraitFrame.offline) runSimulation(this, portraitFrame.released || (titleDemo.active && titleDemo.reduced) ? 0 : dt);\n',
    '    if (!portraitFrame.offline) runSimulation(this, portraitFrame.released || (titleDemo.active && titleDemo.reduced) ? 0 : dt);\n' +
    '    if (this._iwSplitCall && this._iwRenderFirstPermitted()) {\n' +
    '      this._iwPendingPresent = { dt, titleDemo, m, setUp, measureCPU, simMs: measureCPU ? performance.now() - tA : 0, match: this.match, level: G.level };\n' +
    '      return;\n' +
    '    }\n' +
    '    this._iwPresent(dt, titleDemo, tA, m, setUp, measureCPU);\n' +
    '  }\n\n' +
    '  _iwRenderFirstOverride() {\n' +
    '    if (typeof this.renderFirst === \'boolean\' || this.renderFirst === \'auto\') return this.renderFirst;\n' +
    '    if (this._iwRenderFirstQuery === undefined) this._iwRenderFirstQuery = iwRenderFirstQuery();\n' +
    '    return this._iwRenderFirstQuery;\n' +
    '  }\n\n' +
    '  _iwRenderFirstPermitted() {\n' +
    '    // An authoritative Worker can apply a reply between callbacks. Its\n' +
    '    // mutable world does not belong to the previous split step. Verify\n' +
    '    // still simulates on this thread, so it needs no additional guard.\n' +
    '    return !this.match?._simulationOwner?.ownsJumpAim && !G.netm && G.net?.state !== \'match\';\n' +
    '  }\n\n' +
    '  renderFirstTrialActive() {\n' +
    '    if (!(this._iwRenderFirstAuto?.trial >= 0) || !this._iwRenderFirstPermitted()) return false;\n' +
    '    const mode = this._iwRenderFirstOverride();\n' +
    '    return mode === \'auto\' || (mode === null && IW_RENDER_FIRST_AUTO);\n' +
    '  }\n\n' +
    '  cancelRenderFirstTrial() {\n' +
    '    if (!this.renderFirstTrialActive()) return false;\n' +
    '    iwRejectRenderFirstTrial(this._iwRenderFirstAuto);\n' +
    '    return true;\n' +
    '  }\n\n' +
    '  renderFirstMode(dt = 0, hz = 60) {\n' +
    '    // Live relay events between frame halves have not been validated, even for a forced offline diagnostic.\n' +
    '    if (!this._iwRenderFirstPermitted()) { this._iwRenderFirstAuto = null; return false; }\n' +
    '    const mode = this._iwRenderFirstOverride();\n' +
    '    if (mode !== \'auto\' && !(mode === null && IW_RENDER_FIRST_AUTO)) {\n' +
    '      this._iwRenderFirstAuto = null;\n' +
    '      return mode === true;\n' +
    '    }\n' +
    '    return iwRenderFirstAuto(this._iwRenderFirstAuto || (this._iwRenderFirstAuto = iwRenderFirstAutoState()), dt, hz);\n' +
    '  }\n\n' +
    '  _iwDrainPending(split) {\n' +
    '    // Split: draw the pending step and hand it to the GPU before simulating.\n' +
    '    // Classic (a mode switch, a debt drain, a direct call): run its updates\n' +
    '    // (paint flush, FX, HUD) without the draw; the classic presentation of\n' +
    '    // this call replaces that image before the browser could show it.\n' +
    '    const skip = this._skipRender;\n' +
    '    if (split) G.renderer.info.reset(); else this._skipRender = true;\n' +
    '    let presented = false;\n' +
    '    try { presented = this._iwRunPendingPresent(); }\n' +
    '    catch (error) {\n' +
    '      // The classic order has already simulated when its presentation throws;\n' +
    '      // keep simulating here too and report the error instead of losing ticks.\n' +
    '      queueMicrotask(() => { throw error; });\n' +
    '    } finally { if (!split) this._skipRender = skip; }\n' +
    '    if (presented && split) { G.renderer?.getContext?.()?.flush?.(); this._iwPresented = true; }\n' +
    '    return presented;\n' +
    '  }\n\n' +
    '  _iwRunPendingPresent() {\n' +
    '    const p = this._iwPendingPresent; this._iwPendingPresent = null;\n' +
    '    // A stage or match switch that settled between the two halves owns the\n' +
    '    // world now; the old frame has nothing left to show (its paint queue was\n' +
    '    // cleared with the old stage), so it is dropped instead of drawn stale.\n' +
    '    if (p.match !== this.match || p.level !== G.level) return false;\n' +
    '    this._iwPresent(p.dt, p.titleDemo, p.measureCPU ? performance.now() - p.simMs : 0, p.m, p.setUp, p.measureCPU);\n' +
    '    return true;\n' +
    '  }\n\n' +
    '  _iwPresent(dt, titleDemo, tA, m, setUp, measureCPU) {\n',
    'render-first: split simulation from presentation');
  // Source RAF loop (builds without the platform frame owner): only the split
  // flag; _frame itself presents the pending step first. The dynamic
  // resolution controller waits during a render-first trial, so a resolution
  // change is not credited to render-first.
  code = replaceOnce(code,
    '    this._dynRes(dt);\n    const frameStart = this._rangeFrameProbe ? performance.now() : 0;\n    this._frame(dt);\n',
    '    const trialInterrupted = dt > 0.25 && this.cancelRenderFirstTrial();\n' +
    '    if (!this.renderFirstTrialActive()) this._dynRes(dt);\n' +
    '    const frameStart = this._rangeFrameProbe ? performance.now() : 0;\n' +
    '    this._iwSplitCall = !trialInterrupted && this.renderFirstMode(dt, capHz || this._iwRefreshProbe?.rate || 60);\n' +
    '    try { this._frame(dt); } finally { this._iwSplitCall = false; }\n',
    'render-first: RAF loop sets the split flag');
  return code + RENDER_FIRST_HELPERS.replace('__AUTO__', auto ? 'true' : 'false');
}
