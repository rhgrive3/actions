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

  if (rel === 'src/world/texlib.js') {
    code = replaceOnce(
      code,
      '    dispose() { this.disposed = true; out.dispose(); },\n  };',
      '    rebake() {\n      if (this.disposed) return;\n' +
      '      const rGeo = new THREE.BufferGeometry();\n' +
      "      rGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));\n" +
      '      const rCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);\n' +
      '      const rUniforms = {\n' +
      '        uRes: { value: new THREE.Vector2(size, size) }, uScale: { value: 1 }, uMat: { value: 0 }, uOne: { value: 1 },\n' +
      '        uHRange: { value: new THREE.Vector2() }, uAO: { value: 0.5 },\n' +
      '      };\n' +
      '      const rProgs = groups.map((list) => {\n' +
      '        const fns = list.map(([m, i]) => `void prep${i}(${PREP_SIG}) {\\n  ${m.prep}\\n}\\nvoid surf${i}(${SURF_SIG}) {${m.surf}\\n}`).join(\'\\n\');\n' +
      "        const sw = (fn, args) => list.map(([, i], k) => `${k ? 'else ' : ''}if (uMat == ${i}) ${fn}${i}(${args});`).join('\\n  ');\n" +
      "        return raw(GEN_COMMON + fns + GEN_MAIN.replace('PREP_SWITCH', sw('prep', 'uv, P, f, w')).replace('SURF_SWITCH', sw('surf', 'uv, P, n, c, s')), rUniforms);\n" +
      '      });\n' +
      '      const rScene = new THREE.Scene();\n' +
      '      const rQuads = rProgs.map((p) => { const q = new THREE.Mesh(rGeo, p); q.frustumCulled = false; rScene.add(q); return q; });\n' +
      '      const pRT = renderer.getRenderTarget(), pAuto = renderer.autoClear, pXR = renderer.xr.enabled;\n' +
      '      try {\n' +
      '        renderer.autoClear = false; renderer.xr.enabled = false;\n' +
      '        renderer.initRenderTarget(out);\n' +
      '        for (const t of out.textures) t.generateMipmaps = false;\n' +
      '        for (let i = 0; i < L; i++) {\n' +
      '          const m = activeMaterials[i];\n' +
      '          rQuads.forEach((q, k) => { q.visible = k === groupOf.get(i); });\n' +
      '          rUniforms.uMat.value = i; rUniforms.uScale.value = m.scale;\n' +
      '          rUniforms.uHRange.value.set(m.hr[0], m.hr[1]); rUniforms.uAO.value = m.ao;\n' +
      '          if (i === L - 1) for (const t of out.textures) t.generateMipmaps = true;\n' +
      '          renderer.setRenderTarget(out, i); renderer.render(rScene, rCam);\n' +
      '        }\n' +
      '      } finally {\n' +
      '        renderer.setRenderTarget(pRT); renderer.autoClear = pAuto; renderer.xr.enabled = pXR;\n' +
      '        rProgs.forEach((p) => p.dispose()); rGeo.dispose();\n' +
      '      }\n' +
      '    },\n' +
      '    dispose() { this.disposed = true; out.dispose(); },\n  };',
      'touch-menu-stability: expose texlib.rebake() for non-battle WebGL context restoration'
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
      "    const startingMatch = G.net?.state === 'starting' ||\n" +
      '      !!(G.game?._matchFlow && (!G.match || G.match.attract) && G.game.menus?.current == null);\n' +
      '    const inLiveMatch = !!(G.match && !G.match.attract) || startingMatch;\n' +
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
      '    // Rebake GPU-only render targets (no CPU pixel backing) so restored\n' +
      '    // menus/attract/subsequent matches do not render pitch-black surfaces or IBL.\n' +
      '    try { G.game?.texlib?.rebake?.(); } catch (error) { console.warn(\'[inkwave] texlib rebake on context restore\', error); }\n' +
      '    try {\n' +
      '      if (G.env?.setTheme) {\n' +
      '        G.env.setTheme(G.env.theme);\n' +
      '        if (G.scene && G.env.envMap) G.scene.environment = G.env.envMap;\n' +
      '        if (G.game?.showcase?.scene && G.env.envMap) G.game.showcase.scene.environment = G.env.envMap;\n' +
      '      }\n' +
      "    } catch (error) { console.warn('[inkwave] env rebake on context restore', error); }\n" +
      '    try {\n' +
      '      const lob = G.game?.showcase?.lob;\n' +
      '      if (lob?.set?._rebakeEnv) {\n' +
      '        const lobbyEnv = lob.set._rebakeEnv() || lob.set.environment;\n' +
      '        if (lob.scene && lobbyEnv) lob.scene.environment = lobbyEnv;\n' +
      '      }\n' +
      "    } catch (error) { console.warn('[inkwave] lobby env rebake on context restore', error); }\n" +
      '    try { if (G.match?.attract) G.paint?.clear?.(); } catch {}\n' +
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
