// Early GPU submission (opt-in experiment).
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
// Whether it helps depends on the browser's command-buffer flushing and the GPU
// (tile-based phones/tablets), so it stays off until measured on devices:
//   ?iwEarlyFlush=1 (on) / ?iwEarlyFlush=0 (off), or game.earlyFlush = true/false
// at run time (null returns to the URL/default). Counted in game._iwEarlyFlushes.

export const EARLY_FLUSH_DEFAULT = false;

export function adaptEarlyFlush(rel, code, replaceOnce, { enabledByDefault = EARLY_FLUSH_DEFAULT } = {}) {
  if (rel !== 'src/main.js') return code;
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
    `      this._iwEarlyFlushQuery = v === '1' ? true : v === '0' ? false : ${enabledByDefault ? 'true' : 'false'};\n` +
    '    }\n' +
    '    return this._iwEarlyFlushQuery;\n' +
    '  }\n',
    'early-flush: mode selection');
  return code;
}
