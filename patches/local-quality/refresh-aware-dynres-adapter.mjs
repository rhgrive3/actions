// Build-time refinement of the existing Game._dynRes() 4-second controller.
// A display-limited rAF and an overloaded 60 Hz GPU can both present at 30 Hz.
// Never label one as the other using callback cadence alone. Instead, ask
// whether a bounded resolution trial improves delivered frame time, or fresh
// scene GPU time at the same delivered cadence. Restore rejected trials, trim
// isolated hitches, and retain the touch ladder [1, 0.875, 0.75, 0.6].
// Only the Low preset trades sharpness for speed. Recovery needs ~58 fps, so on
// Medium/High a phone running at 35 fps stayed at 0.6-0.75 for good, across
// matches, although the same device was no faster there (2026-12-25 report).
// The original CPU simulation, network and render driver are unchanged.
export function adaptRefreshAwareDynRes(rel, code, replaceOnce) {
  if (rel !== 'src/main.js') return code;
  code = replaceOnce(code,
    '  _dynRes(dt) {',
    `  _dynRes(dt) {
    // A preceding pause guard can return before any window bookkeeping.
    // Cancel the comparison now and restore on the first eligible frame.
    if (this._dyn?._resolutionTrial && this.match?.paused && !G.netm)
      this._dyn._resolutionTrial.invalid = true;`,
    'mark an offline-paused resolution trial invalid before idle admission');
  code = replaceOnce(code,
    '    if (dt <= 0 || dt > 0.25) return;',
    `    const actualDt = dt;
    // Native overload admission: isolated stalls remain excluded, but a
    // continuously overloaded native stage must still reach the controller.
    // Only this diagnostic sample is bounded; simulation keeps its real dt.
    if (Number.isFinite(dt) && dt > 0.25 && G.level?.native &&
        !document.hidden && this.match?.state === 'playing' &&
        !this.match.attract && !this.match.paused && this.settings.quality === 'low') {
      let slow = this._nativeSlowFrames;
      if (!slow || slow.match !== this.match || slow.level !== G.level || slow.quality !== this.settings.quality)
        slow = this._nativeSlowFrames = { match: this.match, level: G.level, quality: this.settings.quality, count: 0 };
      slow.count = Math.min(4, slow.count + 1);
      if (slow.count < 4) return;
      dt = Math.min(dt, 1);
    } else {
      this._nativeSlowFrames = null;
      if (!Number.isFinite(dt) || dt <= 0 || dt > 0.25) return;
    }
    // End native overload admission.`,
    'admit sustained native overload without counting isolated stalls');
  code = replaceOnce(code,
    '    if (d.match !== match || d.quality !== quality) {',
    `    // Never compare windows split by a pause, viewport/level/renderer change,
    // or a deliberate pacing change. Only undo a scale this trial still owns.
    const renderer = this.R, level = G.level, frameRate = this.settings.frameRate;
    const selectedCap = frameRate === 'auto' && this.mobile?.touch ? this._iwLastCap : 60;
    const active = quality === 'low' && !document.hidden && match?.state === 'playing' &&
      !match.attract && (!match.paused || G.netm) && !renderer._contextLost;
    const trialInFlight = d._resolutionTrial;
    const now = trialInFlight ? (globalThis.performance?.now?.() ?? 0) : null;
    const longGap = trialInFlight && (now < trialInFlight.lastFrameMs ||
      now - trialInFlight.lastFrameMs > Math.max(1000, actualDt * 1000 + 500));
    if (d.match !== match || d.quality !== quality || d._renderer !== renderer || d._level !== level ||
        d._frameRate !== frameRate || d._cap !== selectedCap || d._width !== renderer._w || d._height !== renderer._h ||
        !active || longGap || (trialInFlight && (trialInFlight.invalid || trialInFlight.activeScale !== renderer.dynScale))) {
      if (trialInFlight && d._renderer === renderer &&
          trialInFlight.activeScale === renderer.dynScale) {
        // No GL resize while lost. Defer rollback until the same live renderer
        // is available again; a new quality or renderer need not inherit it.
        if (renderer._contextLost) { trialInFlight.invalid = true; return; }
        renderer.setDynamicScale(trialInFlight.scale);
      }`,
    'invalidate a trial when any before/after comparison boundary changes');
  code = replaceOnce(code,
    '      d.match = match; d.quality = quality;',
    `      d.match = match; d.quality = quality;
      d._renderer = renderer; d._level = level; d._frameRate = frameRate; d._cap = selectedCap;
      d._width = renderer._w; d._height = renderer._h;
      d._epochStartedAtMs = now ?? globalThis.performance?.now?.() ?? 0;
      (d._dts ||= []).length = 0;
      d._resolutionTrial = null; d._rejectedResolution = null; d._noGainWindows = 0; d._noGainCount = 0;
      this._iwWorkAcc = 0; this._iwWorkN = 0;`,
    'reset resolution causal trial and sampled windows');
  code = replaceOnce(code,
    '    d.acc += dt; d.n++; d.t += dt;',
    `    if (!active) return;
    if (d._resolutionTrial) d._resolutionTrial.lastFrameMs = now;
    d.acc += dt; d.n++; d.t += dt;
    d._dts.push(dt);`,
    'record per-window frame samples for outlier trimming');
  code = replaceOnce(code,
    '    const avg = d.acc / Math.max(1, d.n);\n    d.acc = 0; d.n = 0; d.t = 0;',
    `    let avg = d.acc / Math.max(1, d.n);
    const dts = d._dts;
    if (dts.length >= 10) {
      let longCount = 0;
      for (let i = 0; i < dts.length; i++) if (dts[i] > 0.1) longCount++;
      // Exclude isolated >100ms hitches while preserving sustained overload.
      // Sort the private buffer in place; no shallow copy/filter each window.
      dts.sort((a, b) => a - b);
      const n = longCount <= 2 && longCount <= dts.length * 0.1 ? dts.length - longCount : dts.length;
      const trim = n >= 10 ? Math.floor(n * 0.1) : 0;
      let sum = 0;
      for (let i = trim; i < n - trim; i++) sum += dts[i];
      avg = sum / Math.max(1, n - 2 * trim);
    }
    const avgWork = this._iwWorkN > 0 ? this._iwWorkAcc / this._iwWorkN : 0;
    d.acc = 0; d.n = 0; d.t = 0;
    d._dts.length = 0;
    this._iwWorkAcc = 0; this._iwWorkN = 0;`,
    'sample trimmed frame time and reset frame CPU work accumulator on 4s window');
  code = replaceOnce(code,
    "    const budget = dynamicResolutionBudget(this.settings.frameRate === 'auto'\n      && this.mobile?.touch ? this._iwLastCap : 60);\n    const overloaded = avg > budget.overloadFrameSeconds;\n    const headroom = avg < budget.headroomFrameSeconds;",
    `    // A 30 Hz panel and 60 Hz VSync quantized to 30 fps look identical
    // in rAF. A lower scale is provisional until it demonstrably saves time.
    const budget = dynamicResolutionBudget(selectedCap);
    const cpuBound = avgWork > 0 && (avgWork >= avg * 0.65 || avgWork >= budget.overloadFrameSeconds);
    const stamp = now ?? globalThis.performance?.now?.() ?? 0;
    // Only the profiler's completed whole-scene sample can provide positive
    // GPU evidence. Paint/individual passes, zero, stale or cross-scale
    // samples are unknown, not evidence of a GPU-bound frame.
    const sampled = renderer._iwGpuSceneSample;
    const gpu = sampled?.match === match && sampled?.scale === s &&
      Number.isFinite(sampled.ms) && sampled.ms > 0 &&
      Number.isFinite(sampled.sampledAtMs) && sampled.sampledAtMs >= d._epochStartedAtMs &&
      sampled.sampledAtMs <= stamp &&
      stamp - sampled.sampledAtMs <= 2000 ? sampled : null;
    const gpuClearlyIdle = gpu !== null && gpu.ms < budget.overloadFrameSeconds * 1000 * 0.6;
    const stepDown = (cur) => {
      const next = Math.max(floor, cur - 0.125);
      return next - floor < 0.05 ? floor : next;
    };
    const stepUp = (cur) => (floor < 0.7 && cur < 0.65 ? 0.75 : Math.min(1, cur + 0.125));
    if (d._resolutionTrial) {
      const trial = d._resolutionTrial;
      const gain = trial.avg - avg;
      const rAFImproved = gain >= Math.max(0.002, trial.avg * 0.07);
      // GPU savings alone are useful only when the baseline scene was near
      // the budget and presentation did not become worse. Wait for a real
      // sample taken after this particular scale transition.
      const gpuImproved = gain >= -Math.max(0.0005, trial.avg * 0.03) &&
        trial.gpuMs >= budget.overloadFrameSeconds * 1000 * 0.85 &&
        gpu !== null && gpu.sampledAtMs > trial.changedAtMs &&
        trial.gpuMs - gpu.ms >= Math.max(0.5, trial.gpuMs * 0.07);
      if (rAFImproved || gpuImproved) {
        d._noGainCount = 0;
        d._noGainWindows = 0;
        d._resolutionTrial = null;
        d._rejectedResolution = null;
        d.good = 0;
        return;
      }
      // One extra provisional notch allows for crossing a VSync cliff.
      // It is never committed just because FPS is low or CPU time is small.
      if (trial.steps === 1 && s > floor + 0.01 && !cpuBound && !gpuClearlyIdle &&
          gain >= -Math.max(0.0005, trial.avg * 0.03) &&
          (avgWork > 0 || (gpu && gpu.ms >= budget.overloadFrameSeconds * 1000 * 0.85))) {
        trial.steps = 2;
        trial.changedAtMs = stamp;
        renderer.setDynamicScale(stepDown(s));
        trial.activeScale = renderer.dynScale;
        d._width = renderer._w; d._height = renderer._h;
        d.good = 0; d.probe = false;
        return;
      }
      renderer.setDynamicScale(trial.scale);
      d._width = renderer._w; d._height = renderer._h;
      d._resolutionTrial = null;
      d._rejectedResolution = { avg: trial.avg, work: trial.avgWork, gpuMs: trial.gpuMs, scale: trial.scale };
      d._noGainCount = Math.min(4, (d._noGainCount || 0) + 1);
      d._noGainWindows = Math.min(32, 1 << (d._noGainCount + 1));
      d.good = 0; d.probe = false;
      return;
    }
    if (d._noGainWindows > 0) d._noGainWindows--;
    const headroom = avg < budget.headroomFrameSeconds;
    if (headroom) d._rejectedResolution = null;
    const rejected = d._rejectedResolution;
    // No periodic blur on a stable 30 Hz display. Reopen only when there
    // is new cadence, CPU work or positive whole-scene GPU pressure, or a
    // lifecycle/cap/viewport change resets the epoch above.
    const sameRejectedRegime = rejected && s === rejected.scale &&
      Math.abs(avg - rejected.avg) < Math.max(0.002, rejected.avg * 0.07) &&
      Math.abs(avgWork - rejected.work) < Math.max(0.002, rejected.work * 0.25) &&
      !(gpu && gpu.ms >= budget.overloadFrameSeconds * 1000 * 0.85 &&
        gpu.ms - rejected.gpuMs >= Math.max(1, rejected.gpuMs * 0.15));
    const overloaded = avg > budget.overloadFrameSeconds && !cpuBound && !gpuClearlyIdle &&
      !sameRejectedRegime && !(d._noGainWindows > 0);`,
    'causal GPU-vs-vsync resolution trial');
  code = replaceOnce(code,
    '      this.R.setDynamicScale(Math.max(floor, s - 0.125));',
    `      const trial = d._resolutionTrial = {
        avg, scale: s, avgWork, gpuMs: gpu?.ms ?? 0, steps: 1, changedAtMs: stamp, lastFrameMs: stamp,
      };
      renderer.setDynamicScale(stepDown(s));
      trial.activeScale = renderer.dynScale;
      d._width = renderer._w; d._height = renderer._h;`,
    'record the prior real rAF cadence before one quality reduction');
  code = replaceOnce(code,
    '        this.R.setDynamicScale(Math.min(1, s + 0.125));',
    `        renderer.setDynamicScale(stepUp(s));
        d._width = renderer._w; d._height = renderer._h;`,
    'step up along the clean touch resolution ladder');
  return code;
}
