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
    code = replaceOnce(
      code,
      '  _updateCursor(dt) {\n' +
      '    const C = this._cur, f = this._focus, layout = menuLayoutSample(this, f);\n' +
      '    // hide while the focused element is still popping in (staggered entrance keeps it transparent);\n' +
      '    // elements with their own focus ring (tilting cards) opt out with data-cur="own"\n' +
      '    // on touch, rows and tabs show their own selected state (tint / pill): no console-style ring after a tap\n' +
      "    const touchOwn = this._input === 'touch' && f && (f.dataset.nav === 'row' || f.dataset.nav === 'tab');\n" +
      "    const want = !!(f && f.isConnected && !touchOwn && !(this._scr && this._scr.noCursor) && f.dataset.cur !== 'own' && !f.closest('.is-leaving') && parseFloat(layout.opacity(f)) > 0.6);",
      '  _updateCursor(dt) {\n' +
      '    const C = this._cur, f = this._focus;\n' +
      '    // hide while the focused element is still popping in (staggered entrance keeps it transparent);\n' +
      '    // elements with their own focus ring (tilting cards) opt out with data-cur="own"\n' +
      '    // on touch, rows and tabs show their own selected state (tint / pill): no console-style ring after a tap\n' +
      "    const touchOwn = this._input === 'touch' && f && (f.dataset.nav === 'row' || f.dataset.nav === 'tab');\n" +
      "    const staticNoWant = !f || !f.isConnected || touchOwn || !!(this._scr && this._scr.noCursor) || f.dataset.cur === 'own' || !!f.closest('.is-leaving');\n" +
      '    if (staticNoWant && (!f || !f.isConnected || C.targetEl === f)) {\n' +
      "      if (C.on) { this.cursorEl.classList.remove('is-on'); C.on = false; }\n" +
      '      C.snapNext = true;\n' +
      '      return;\n' +
      '    }\n' +
      '    const layout = menuLayoutSample(this, f);\n' +
      '    const want = !staticNoWant && parseFloat(layout.opacity(f)) > 0.6;',
      'touch-menu-stability: skip 60Hz LayoutSample when cursor is hidden on static/own-ring focus'
    );
  }

  if (rel === 'src/ui/hud.js') {
    code = replaceOnce(
      code,
      "    this._restart(d.el, 'is-hit');",
      "    if (this._restartCssAnimation) this._restartCssAnimation(d.el, 'is-hit', d.el.firstElementChild, 'iw-dd-hit'); else this._restart(d.el, 'is-hit');",
      'perf: reflow-free WAAPI restart for damage direction indicator'
    );
    code = replaceOnce(
      code,
      "        this._restart(this.sp, 'is-gain');",
      "        this._spRim ||= this.sp.querySelector?.('.iw-sp__rim');\n" +
      "        if (this._restartCssAnimation && this._spRim) this._restartCssAnimation(this.sp, 'is-gain', this._spRim, 'iw-s3-sp-gain'); else this._restart(this.sp, 'is-gain');",
      'perf: reflow-free WAAPI restart for special gain rim pulse'
    );
    const oldFlash = "if (full !== L.full) { L.full = full; this.ret.classList.toggle('is-full', full); if (full) this._restart(this.ret, 'is-flash'); }";
    const newFlash = "if (full !== L.full) { L.full = full; this.ret.classList.toggle('is-full', full); if (full) { if (this._restartCssAnimation) this._restartCssAnimation(this.ret, 'is-flash', this.ret, 'iw-charge-flash'); else this._restart(this.ret, 'is-flash'); } }";
    const flashCount = code.split(oldFlash).length - 1;
    if (flashCount !== 2) throw new Error(`INKWAVE perf patch conflict (reflow-free charge flash): expected 2 matches, got ${flashCount}`);
    code = code.replaceAll(oldFlash, newFlash);
  }

  if (rel === 'src/world/environment.js') {
    code = replaceOnce(
      code,
      'uniform int uRectCount;',
      'uniform int uRectCount;\nuniform vec4 uDeckBounds;',
      'perf: declare uDeckBounds AABB uniform in GLSL_DECK'
    );
    code = replaceOnce(
      code,
      '      uRects: { value: Array.from({ length: MAX_RECTS }, () => new THREE.Vector4()) }, uRectCount: { value: 0 },',
      '      uRects: { value: Array.from({ length: MAX_RECTS }, () => new THREE.Vector4()) }, uRectCount: { value: 0 }, uDeckBounds: { value: new THREE.Vector4(1e5, 1e5, 1e5, 1e5) },',
      'perf: initialize uDeckBounds uniform'
    );
    code = replaceOnce(
      code,
      '    U.uRectCount.value = rects.length;\n  }',
      '    U.uRectCount.value = rects.length;\n' +
      '    if (U.uDeckBounds) {\n' +
      '      if (!rects.length) U.uDeckBounds.value.set(1e5, 1e5, 1e5, 1e5);\n' +
      '      else {\n' +
      '        let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;\n' +
      '        for (let i = 0; i < rects.length; i++) {\n' +
      '          const r = rects[i], ax = Math.abs(r.ax), az = Math.abs(r.az);\n' +
      '          const ex = ax * r.hx + az * r.hz, ez = az * r.hx + ax * r.hz;\n' +
      '          if (r.cx - ex < minX) minX = r.cx - ex; if (r.cx + ex > maxX) maxX = r.cx + ex;\n' +
      '          if (r.cz - ez < minZ) minZ = r.cz - ez; if (r.cz + ez > maxZ) maxZ = r.cz + ez;\n' +
      '        }\n' +
      '        U.uDeckBounds.value.set(minX, minZ, maxX, maxZ);\n' +
      '      }\n' +
      '    }\n  }',
      'perf: populate tight uDeckBounds AABB in _writeRects'
    );
    code = replaceOnce(
      code,
      '  float dEdge = sdDeck(p);',
      '  float dB = sdRect(p, uDeckBounds);\n  float dEdge = dB >= 8.0 ? dB : sdDeck(p);',
      'perf: guard non-marina SEA_FRAG sdDeck(p) with tight uDeckBounds AABB'
    );
    code = replaceOnce(
      code,
      '  float ash = smoothstep(-0.2, 0.45, sdDeck(q));',
      '  float ash = sdRect(q, uDeckBounds) >= 0.45 ? 1.0 : smoothstep(-0.2, 0.45, sdDeck(q));',
      'perf: guard non-marina SEA_FRAG sdDeck(q) with tight uDeckBounds AABB'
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
