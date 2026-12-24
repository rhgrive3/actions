// Build-only main-loop change: touch Auto follows the display like desktop.
// The explicit 60 FPS choice stays as the way to save heat and battery.
// Opt-in ?profileRange=1 exposes an on-screen and console-accessible
// frame-time recorder, never changing gameplay or uploading measurements.
const once = (code, before, after, label) => {
  const i=code.indexOf(before);
  if(i<0 || code.indexOf(before,i+before.length)>=0)
    throw new Error('range-frame-pacing source anchor mismatch: '+label);
  return code.slice(0,i)+after+code.slice(i+before.length);
};
export function adaptRangeFramePacing(rel, code) {
  if(rel==='src/ui/menus.js') return once(code,
    "help: 'Auto caps touch devices at 60 FPS to reduce heat and battery use. Display uses the screen refresh rate.'",
    "help: 'Auto and Display use the screen refresh rate. 60 FPS limits drawing to reduce heat and battery use.'",
    'frame rate help');
  if(rel!=='src/main.js') return code;
  code = once(code,
    '  _loop() {\n    requestAnimationFrame(() => this._loop());\n    this.timer.update();\n    const rawDt = this.timer.getDelta();\n    if (this.frozen) return;',
    `  _loop() {
    requestAnimationFrame(() => this._loop());
    this.timer.update();
    const rawDt = this.timer.getDelta();
    // Cache URL flag once: diagnostics OFF has no repeated URL allocations.
    const probeEnabled = this.settings?.debugMode === true ||
      (this._iwProfilerQueryFlag ??= (typeof location !== 'undefined' &&
        new URLSearchParams(location.search).get('profileRange') === '1'));
    if (probeEnabled !== this._iwProfilerEnabled) {
      this._iwProfilerEnabled = probeEnabled;
      const epoch = this._iwProfilerEpoch = (this._iwProfilerEpoch || 0) + 1;
      this._rangeFrameProbe?.dispose?.();
      this._rangeFrameProbe = null;
      if (probeEnabled) import('../patches/local-quality/range-frame-profiler.mjs')
        .then(({ createFrameTimingProbe }) => {
          if (this._iwProfilerEnabled && this._iwProfilerEpoch === epoch)
            this._rangeFrameProbe = createFrameTimingProbe({ env: globalThis, game: this });
        })
        .catch(error => {
          if (this._iwProfilerEnabled && this._iwProfilerEpoch === epoch)
            console.warn('Optional range profiler unavailable:', error);
        });
    }
    this._rangeFrameProbe?.callback(rawDt);
    if (this.frozen) return;`,
    'frame loop diagnostic input');
  code = once(code,
    "    const capHz = fr === 'display' ? 0 : fr === 60 ? 60 : (this.mobile?.touch ? 60 : 0);",
    `    // Auto follows the display on touch devices too: an even divisor held a
    // 144 Hz phone at 48 fps. Only the explicit 60 FPS choice is a cap.
    const capHz = fr === 60 ? 60 : 0;
    // Probe raw requestAnimationFrame timing once, without a second RAF loop.
    if (fr === 'auto' && this.mobile?.touch) {
      this._iwRefreshProbe ||= createRefreshProbe();
      if (document.hidden) {
        if (!this._iwPacerHidden) this._iwRefreshProbe.reset();
        this._iwPacerHidden = true;
      } else {
        this._iwPacerHidden = false;
        this._iwRefreshProbe.sample(rawDt);
      }
    }
    if (capHz !== this._iwLastCap) {
      this._frameCapAcc = 0;
      this._frameCapElapsed = 0;
      this._iwLastCap = capHz;
    }`,
    'touch frame cap rate');
  code = once(code,
    '      if (this._frameCapAcc + 1e-6 < step) return;',
    '      if (this._frameCapAcc + 1e-6 < step) { this._rangeFrameProbe?.skipped(); return; }',
    'frame cap skipped callback');
  code = once(code,
    '    this._frame(dt);',
    `    const frameStart = this._rangeFrameProbe ? performance.now() : 0;
    this._frame(dt);
    if (this._rangeFrameProbe) this._rangeFrameProbe.record(frameStart, performance.now()-frameStart, {
      frameRateHz: capHz || this._iwRefreshProbe?.rate || 60,
      refreshHz: this._iwRefreshProbe?.rate || 0,
      scale: this.R?.dynScale || 1,
      phase: this.match?.range || this.match?.opts?.range ? 'practice' :
        this.match?.attract ? 'attract' : this.match ? 'battle' : 'menu',
      stages: this.perf,
    });`,
    'frame CPU recorder');
  code = once(code,
    '    const overloaded = avg > 1 / 50;\n    const headroom = avg < 1 / 58;',
    `    // Compare against the actually selected evenly paced Auto cap; otherwise
    // intentional 45Hz on a 90Hz panel is misdiagnosed as GPU overload and
    // permanently drops texture resolution to its minimum.
    const budget = dynamicResolutionBudget(this.settings.frameRate === 'auto'
      && this.mobile?.touch ? this._iwLastCap : 60);
    const overloaded = avg > budget.overloadFrameSeconds;
    const headroom = avg < budget.headroomFrameSeconds;`,
    'dynamic resolution respects touch cadence');
  return "import { createRefreshProbe, dynamicResolutionBudget } from '../patches/local-quality/range-frame-pacing.mjs';\n"+code;
}
