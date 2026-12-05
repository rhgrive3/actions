// Build-time adapter reducing touch-device menu GPU memory pressure and
// allowing non-battle WebGL context restoration without reducing visual quality.

export function adaptTouchMenuContextStability(rel, code, replaceOnce) {
  if (rel === 'src/game/showcase.js') {
    code = replaceOnce(
      code,
      '      this._prt = new THREE.WebGLRenderTarget(S, S, { type: THREE.HalfFloatType, samples: 4 });',
      '      const portraitSamples = (G.mobile?.touch || G.game?.mobile?.touch) ? 0 : 4;\n' +
      '      this._prt = new THREE.WebGLRenderTarget(S, S, { type: THREE.HalfFloatType, samples: portraitSamples });',
      'touch-menu-stability: disable portrait render target MSAA on touch devices'
    );
  }

  if (rel === 'src/ui/menus.js') {
    code = replaceOnce(
      code,
      '      if (prev && name && prev !== name && LIGHT.has(prev) && LIGHT.has(name) && opts.light !== false && !this.wipe.busy && !prefersReducedMotion() && !battlePauseMenu) {\n' +
      "        this._runWipe(null, 'light', opts.back ? -1 : 1);\n" +
      '      }',
      "      const touchMenu = document.documentElement.classList.contains('iw-touch');\n" +
      '      if (prev && name && prev !== name && LIGHT.has(prev) && LIGHT.has(name) && opts.light !== false && !this.wipe.busy && !prefersReducedMotion() && !battlePauseMenu && !touchMenu) {\n' +
      "        this._runWipe(null, 'light', opts.back ? -1 : 1);\n" +
      '      }',
      'touch-menu-stability: suppress full-viewport Canvas2D light wipe on touch menu navigation'
    );
  }

  if (rel === 'src/core/renderer.js') {
    const oldRecovery =
      '  _onContextLost(event) {\n' +
      '    event?.preventDefault?.(); // allow restoration notification on supporting browsers\n' +
      '    if (this._contextLost) return;\n' +
      '    this._contextLost = true;\n' +
      '    // The CPU turf grid may remain valid but the game-owned GPU atlas no\n' +
      '    // longer is. Freeze gameplay and stop sending divergent online updates.\n' +
      '    if (G.match) G.match.paused = true;\n' +
      '    if (G.net?.active) {\n' +
      "      try { G.net.leave(); } catch (error) { console.warn('[inkwave] relay leave on context loss',error); }\n" +
      '    }\n' +
      '    this._showContextRecovery();\n' +
      '  }\n' +
      '\n' +
      '  _onContextRestored() {\n' +
      '    // Deliberately do not call _buildComposer() and resume: the ink render\n' +
      "    // target's *contents* are gone. A clean reload rebuilds CPU and GPU from\n" +
      '    // one consistent match state rather than displaying incorrect turf.\n' +
      '    this._contextLost = true;\n' +
      '    this._showContextRecovery();\n' +
      '  }';

    const newRecovery =
      '  _onContextLost(event) {\n' +
      '    event?.preventDefault?.(); // allow restoration notification on supporting browsers\n' +
      '    if (this._contextLost) return;\n' +
      '    this._contextLost = true;\n' +
      '    const inLiveMatch = !!(G.match && !G.match.attract);\n' +
      '    this._contextLostInMatch = inLiveMatch;\n' +
      '    if (inLiveMatch) {\n' +
      '      // The CPU turf grid may remain valid but the game-owned GPU atlas no\n' +
      '      // longer is. Freeze gameplay and stop sending divergent online updates.\n' +
      '      if (G.match) G.match.paused = true;\n' +
      '      if (G.net?.active) {\n' +
      "        try { G.net.leave(); } catch (error) { console.warn('[inkwave] relay leave on context loss',error); }\n" +
      '      }\n' +
      '      this._showContextRecovery();\n' +
      '      return;\n' +
      '    }\n' +
      '    // Outside a live match (menu, loadout, locker, settings, or attract),\n' +
      '    // allow browser context restoration instead of forcing a reload modal.\n' +
      '    if (this._contextRestoreFallbackTimer != null) clearTimeout(this._contextRestoreFallbackTimer);\n' +
      "    if (typeof setTimeout === 'function') {\n" +
      '      this._contextRestoreFallbackTimer = setTimeout(() => {\n' +
      '        this._contextRestoreFallbackTimer = null;\n' +
      '        if (this._contextLost && !this._contextLostInMatch) this._showContextRecovery();\n' +
      '      }, 4000);\n' +
      '    }\n' +
      '  }\n' +
      '\n' +
      '  _onContextRestored() {\n' +
      '    if (this._contextRestoreFallbackTimer != null) {\n' +
      '      clearTimeout(this._contextRestoreFallbackTimer);\n' +
      '      this._contextRestoreFallbackTimer = null;\n' +
      '    }\n' +
      '    if (this._contextLostInMatch) {\n' +
      '      // Deliberately do not call _buildComposer() and resume: the ink render\n' +
      "      // target's *contents* are gone. A clean reload rebuilds CPU and GPU from\n" +
      '      // one consistent match state rather than displaying incorrect turf.\n' +
      '      this._contextLost = true;\n' +
      '      this._showContextRecovery();\n' +
      '      return;\n' +
      '    }\n' +
      '    this._contextLost = false;\n' +
      '    this._contextLostInMatch = false;\n' +
      '    if (this._contextRecoveryOverlay) {\n' +
      '      this._contextRecoveryOverlay.remove?.();\n' +
      '      this._contextRecoveryOverlay = null;\n' +
      '    }\n' +
      '    try { G.game?.showcase?._releasePortraitTargets?.(false); } catch {}\n' +
      '    if (this.scene && this.camera) {\n' +
      "      try { this._buildComposer(); } catch (error) { console.warn('[inkwave] composer rebuild on context restore', error); }\n" +
      '    }\n' +
      '    try { this.renderer?.resetState?.(); } catch {}\n' +
      '    try { this.resize?.(); } catch {}\n' +
      '  }';

    code = replaceOnce(
      code,
      oldRecovery,
      newRecovery,
      'touch-menu-stability: allow non-battle WebGL context restoration'
    );
  }

  return code;
}
