// Early GPU submission (default on iPhone/iPad WebKit, opt-in elsewhere).
//
// A WebGL frame's draw commands sit in the browser's command buffer until it is
// flushed: when it fills, at a synchronous call, or when the task ends. The
// classic frame draws the world and then updates the HUD, menus and minimap in
// the same callback, so the tail of the frame's commands can wait behind that
// CPU work. Flushing right after the world draw lets the GPU start on it while
// the CPU finishes the callback.
//
// The image, the order of GL commands and the simulation are unchanged, and the
// frame is still shown at the end of the same callback: no added input latency.
//
// Default (2026-12-25): on for touch iOS/iPadOS, off elsewhere. An iPhone/iPad
// Safari capture showed callbacks arriving only about 1 ms after CPU + GPU time
// had both passed, i.e. they ran back to back. In WebKit's Metal backend
// (ANGLE ContextMtl) the commands encoded so far are committed by gl.flush(), by
// 16 render passes or a draw-call limit, or when the page is prepared for
// display after the callback, so the HUD work can delay the GPU start there.
// The gain is at most the CPU time between this flush and that point, and it has
// not been measured on a device yet: compare ?iwEarlyFlush=0 and =1. Other
// browsers keep the previous default until they are measured.
//   ?iwEarlyFlush=1 (on) / ?iwEarlyFlush=0 (off), or game.earlyFlush = true/false
// at run time (null returns to the URL/default). Counted in game._iwEarlyFlushes.

// true, false, or 'ios-touch' (decided per device at run time).
export const EARLY_FLUSH_DEFAULT = 'ios-touch';

export function adaptEarlyFlush(rel, code, replaceOnce, { enabledByDefault = EARLY_FLUSH_DEFAULT } = {}) {
  if (rel !== 'src/main.js') return code;
  const fallback = enabledByDefault === 'ios-touch' ? '!!(G.mobile?.ios && G.mobile.touch)' : enabledByDefault ? 'true' : 'false';
  // The world draw (or showcase draw) has been issued; the HUD/menu updates
  // and the profiler bookkeeping follow.
  code = replaceOnce(code,
    '      this.showcase.render();\n    }\n    if (measureCPU) {\n    const tC',
    '      this.showcase.render();\n    }\n' +
    '    if (!this._skipRender && !document.hidden && this._iwEarlyFlushOn()) {\n' +
    '      G.renderer?.getContext?.()?.flush?.();\n' +
    '      this._iwEarlyFlushes = (this._iwEarlyFlushes || 0) + 1;\n' +
    '    }\n' +
    '    if (measureCPU) {\n    const tC',
    'early-flush: submit the world draw before HUD/menu work');
  // The mode lives on the class (no module helper), next to the presentation,
  // so tests that execute the extracted frame methods see it.
  code = replaceOnce(code,
    '    if (pausedFrame.paused || resultsSuspended) G.renderer.shadowMap.needsUpdate = false;\n  }\n',
    '    if (pausedFrame.paused || resultsSuspended) G.renderer.shadowMap.needsUpdate = false;\n  }\n\n' +
    '  // Early GPU submission (patches/local-quality/early-flush-adapter.mjs).\n' +
    '  _iwEarlyFlushOn() {\n' +
    '    if (typeof this.earlyFlush === \'boolean\') return this.earlyFlush;\n' +
    '    if (this._iwEarlyFlushQuery === undefined) {\n' +
    '      const v = typeof location !== \'undefined\' ? new URLSearchParams(location.search).get(\'iwEarlyFlush\') : null;\n' +
    `      this._iwEarlyFlushQuery = v === '1' ? true : v === '0' ? false : ${fallback};\n` +
    '    }\n' +
    '    return this._iwEarlyFlushQuery;\n' +
    '  }\n',
    'early-flush: mode selection');
  return code;
}
