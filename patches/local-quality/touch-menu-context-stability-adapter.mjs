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
    code = replaceOnce(
      code,
      "    this.mode = 'results';\n" +
      "    this._lastMode = 'results';",
      "    this.mode = 'results';\n" +
      "    this._lastMode = 'results';\n" +
      '    this._iwResultsShadowN = 0;',
      'touch-menu-stability: reset results shadow pacing counter on showResults'
    );
    code = replaceOnce(
      code,
      '      const c = new this.CharacterClass({ color: color.clone(), weaponOpponentColor, weapon: st.weapon, style: st.style, name: st.name, isLocal: false });',
      '      const c = new this.CharacterClass({ color: color.clone(), weaponOpponentColor, weapon: st.weapon, style: st.style, name: st.name, isLocal: false });\n' +
      "      if ((G.game?.mobile ?? G.mobile)?.touch) c.setLod?.('game');",
      'touch-menu-stability: keep podium characters on game LOD on touch devices to avoid 4x T_HERO VRAM/RAM spike'
    );
    code = replaceOnce(
      code,
      '    const samples = locker || (G.post?.q?.msaa ?? 4) > 0 ? 4 : 0;',
      '    const samples = locker ? 4 : ((G.game?.mobile ?? G.mobile)?.touch ? 0 : ((G.post?.q?.msaa ?? 4) > 0 ? 4 : 0));',
      'touch-menu-stability: never allocate 4x MSAA showcase overlay target on touch devices'
    );
    code = replaceOnce(
      code,
      '      r.shadowMap.needsUpdate = true;',
      "      if (om === 'results' && _st) {\n" +
      '        const n = this._iwResultsShadowN || 0;\n' +
      '        this._iwResultsShadowN = n + 1;\n' +
      '        r.shadowMap.needsUpdate = n === 0 || (n & 1) === 0 || !!this.key?.shadow?.needsUpdate;\n' +
      '      } else r.shadowMap.needsUpdate = true;',
      'touch-menu-stability: pace touch results studio shadow pass to 30Hz while keeping desktop per-frame'
    );
  }

  if (rel === 'src/ui/menus.js') {
    code = replaceOnce(
      code,
      '    const wipe = battlePauseMenu ? false : (opts.wipe ?? WIPES.has(`${prev}>${name}`));',
      "    const touchResultsWipe = (prev === 'results' || name === 'results') &&\n" +
      "      (((typeof document !== 'undefined' && document.documentElement?.classList?.contains?.('iw-touch')) || this.el?.classList?.contains?.('is-touch')));\n" +
      '    const wipe = (battlePauseMenu || touchResultsWipe) ? false : (opts.wipe ?? WIPES.has(`${prev}>${name}`));',
      'touch-menu-stability: suppress full-viewport Canvas2D wipe on touch results transitions'
    );
    code = replaceOnce(
      code,
      '      if (prev && name && prev !== name && LIGHT.has(prev) && LIGHT.has(name) && opts.light !== false && !this.wipe.busy && !prefersReducedMotion() && !battlePauseMenu) {\n' +
      "        this._runWipe(null, 'light', opts.back ? -1 : 1);\n" +
      '      }',
      "      const touchMenu = !!(typeof document !== 'undefined' && document.documentElement?.classList?.contains?.('iw-touch'));\n" +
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
      '  _rebuildEnvMap() {\n',
      '  _rebuildEnvMap() {\n    this._envBakeTime = this.time;\n',
      'context resume: remember the cloud time of the baked sky'
    );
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
      '  _writeRects(rects = this.footprint) {\n' +
      '    const U = this.U;\n' +
      '    rects.forEach((r, i) => { U.uRects.value[i].set(r.cx, r.cz, r.hx, r.hz); U.uRectAx.value[i].set(r.ax, r.az); });\n' +
      '    U.uRectCount.value = rects.length;\n' +
      '  }',
      '  _writeRects(rects = this.footprint) {\n' +
      '    const U = this.U;\n' +
      '    const aa = [], ob = [];\n' +
      '    for (let i = 0; i < rects.length; i++) {\n' +
      '      const r = rects[i];\n' +
      '      const ax = r.ax ?? 1, az = r.az ?? 0;\n' +
      '      const quarterX = Math.abs(az) < 1e-7 && Math.abs(Math.abs(ax) - 1) < 1e-7;\n' +
      '      const quarterZ = Math.abs(ax) < 1e-7 && Math.abs(Math.abs(az) - 1) < 1e-7;\n' +
      '      if (r.aligned === true || quarterX || quarterZ) {\n' +
      '        const hx = quarterZ ? r.hz : r.hx, hz = quarterZ ? r.hx : r.hz;\n' +
      '        aa.push({ cx: r.cx, cz: r.cz, hx, hz, ax: 1, az: 0, minX: r.cx - hx, maxX: r.cx + hx, minZ: r.cz - hz, maxZ: r.cz + hz });\n' +
      '      } else {\n' +
      '        ob.push(r);\n' +
      '      }\n' +
      '    }\n' +
      '    const EPS = 1e-6;\n' +
      '    const comp = [];\n' +
      '    for (let i = 0; i < aa.length; i++) {\n' +
      '      const a = aa[i];\n' +
      '      let dominated = false;\n' +
      '      for (let j = 0; j < aa.length; j++) {\n' +
      '        if (i === j) continue;\n' +
      '        const b = aa[j];\n' +
      '        if (b.minX <= a.minX + EPS && b.maxX >= a.maxX - EPS && b.minZ <= a.minZ + EPS && b.maxZ >= a.maxZ - EPS) {\n' +
      '          const same = a.minX <= b.minX + EPS && a.maxX >= b.maxX - EPS && a.minZ <= b.minZ + EPS && a.maxZ >= b.maxZ - EPS;\n' +
      '          if (!same || j < i) { dominated = true; break; }\n' +
      '        }\n' +
      '      }\n' +
      '      if (!dominated) comp.push(a);\n' +
      '    }\n' +
      '    for (let i = 0; i < ob.length; i++) comp.push(ob[i]);\n' +
      '    const n = Math.min(comp.length, U.uRects.value.length);\n' +
      '    for (let i = 0; i < n; i++) {\n' +
      '      const r = comp[i];\n' +
      '      U.uRects.value[i].set(r.cx, r.cz, r.hx, r.hz);\n' +
      '      U.uRectAx.value[i].set(r.ax, r.az);\n' +
      '    }\n' +
      '    U.uRectCount.value = n;\n' +
      '    if (U.uDeckBounds) {\n' +
      '      if (!n) U.uDeckBounds.value.set(1e5, 1e5, 1e5, 1e5);\n' +
      '      else {\n' +
      '        let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;\n' +
      '        for (let i = 0; i < n; i++) {\n' +
      '          const r = comp[i], ax = Math.abs(r.ax), az = Math.abs(r.az);\n' +
      '          const ex = ax * r.hx + az * r.hz, ez = az * r.hx + ax * r.hz;\n' +
      '          if (r.cx - ex < minX) minX = r.cx - ex; if (r.cx + ex > maxX) maxX = r.cx + ex;\n' +
      '          if (r.cz - ez < minZ) minZ = r.cz - ez; if (r.cz + ez > maxZ) maxZ = r.cz + ez;\n' +
      '        }\n' +
      '        U.uDeckBounds.value.set(minX, minZ, maxX, maxZ);\n' +
      '      }\n' +
      '    }\n' +
      '  }',
      'perf: compress duplicate/contained axis-aligned rects and populate tight uDeckBounds AABB in _writeRects'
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
    code = replaceOnce(
      code,
      '  float sm = getShadowMask();',
      '  float sm = (dEdge > 45.0 || dist > 140.0) ? 1.0 : getShadowMask();',
      'perf: skip getShadowMask on distant non-marina sea fragments'
    );
    code = replaceOnce(
      code,
      '  float shadow = getShadowMask();',
      '  float shadow = (dA > 45.0 || dist > 140.0) ? 1.0 : getShadowMask();',
      'perf: skip getShadowMask on distant marina sea fragments'
    );
    code = replaceOnce(
      code,
      '  float dd = sdDeck(worldPosition.xz);',
      '  float dBv = sdRect(worldPosition.xz, uDeckBounds);\n  float dd = dBv >= 70.0 ? dBv : sdDeck(worldPosition.xz);',
      'perf: guard SEA_VERT sdDeck with tight uDeckBounds AABB'
    );
    code = replaceOnce(
      code,
      '    this.terrain = new THREE.Mesh(mergeGeometries(terrainParts), terrainMat);\n' +
      "    this.terrain.name = 'Terrain';\n" +
      '    this.terrain.frustumCulled = false;\n' +
      '    this.root.add(this.terrain);',
      '    {\n' +
      '      const qBuckets = [[], [], [], []];\n' +
      '      for (let i = 0; i < terrainParts.length; i++) {\n' +
      '        const g = terrainParts[i];\n' +
      '        g.computeBoundingBox();\n' +
      '        const bb = g.boundingBox;\n' +
      '        const cx = bb ? (bb.min.x + bb.max.x) * 0.5 : 0;\n' +
      '        const cz = bb ? (bb.min.z + bb.max.z) * 0.5 : 0;\n' +
      '        qBuckets[(cx >= 0 ? 1 : 0) | (cz >= 0 ? 2 : 0)].push(g);\n' +
      '      }\n' +
      '      const qMeshes = [];\n' +
      '      for (let q = 0; q < 4; q++) {\n' +
      '        if (!qBuckets[q].length) continue;\n' +
      '        const qGeo = mergeGeometries(qBuckets[q]);\n' +
      '        qGeo.computeBoundingSphere();\n' +
      '        if (qGeo.boundingSphere) qGeo.boundingSphere.radius += Math.max(1e-4, qGeo.boundingSphere.radius * 1e-6);\n' +
      '        const qMesh = new THREE.Mesh(qGeo, terrainMat);\n' +
      "        qMesh.name = qMeshes.length ? ('Terrain:q' + q) : 'Terrain';\n" +
      '        qMesh.renderOrder = 0.25;\n' +
      '        qMesh.frustumCulled = true;\n' +
      '        qMeshes.push(qMesh);\n' +
      '      }\n' +
      '      if (qMeshes.length) {\n' +
      '        this.terrain = qMeshes[0];\n' +
      '        for (let i = 1; i < qMeshes.length; i++) this.terrain.add(qMeshes[i]);\n' +
      '      } else {\n' +
      '        this.terrain = new THREE.Mesh(mergeGeometries(terrainParts), terrainMat);\n' +
      "        this.terrain.name = 'Terrain';\n" +
      '        this.terrain.renderOrder = 0.25;\n' +
      '        this.terrain.frustumCulled = true;\n' +
      '      }\n' +
      '    }\n' +
      '    this.root.add(this.terrain);',
      'perf: partition Terrain into 4 frustum-culled directional quadrants with renderOrder = 0.25'
    );
    code = replaceOnce(
      code,
      "    this.staticScenery.name = 'FarScenery';",
      "    this.staticScenery.name = 'FarScenery';\n    this.staticScenery.renderOrder = 0.25;",
      'perf: set FarScenery renderOrder = 0.25 for Early-Z rejection'
    );
    code = replaceOnce(
      code,
      "    this.city.name = 'CitySkyline';",
      "    this.city.name = 'CitySkyline';\n    this.city.renderOrder = 0.25;",
      'perf: set CitySkyline renderOrder = 0.25 for Early-Z rejection'
    );
    code = replaceOnce(
      code,
      '    this.trees = treeInst;',
      '    this.trees = treeInst;\n    this.trees.renderOrder = 0.25;',
      'perf: set Trees renderOrder = 0.25 for Early-Z rejection'
    );
  }

  if (rel === 'src/world/stages/map3-art.js') {
    code = replaceOnce(
      code,
      '    for (const [key, parts] of this.buckets) {\n' +
      '      const geometry = mergeGeometries(parts, false); parts.forEach(g => g.dispose());\n' +
      '      geometry.computeBoundingBox();\n' +
      '      const mesh = new THREE.Mesh(geometry, materials[key]); mesh.name = `map3:${this.stage.id}:${key}`;\n' +
      '      mesh.geometry.computeBoundingSphere(); mesh.frustumCulled = true;\n' +
      "      mesh.castShadow = castShadow && key !== 'glass' && key !== 'glow'; mesh.receiveShadow = key !== 'glow'; group.add(mesh);\n" +
      '    }',
      '    for (const [key, parts] of this.buckets) {\n' +
      "      const split4 = key === 'metal' || key === 'foliage';\n" +
      "      const split2 = key === 'stone' || key === 'wood';\n" +
      '      const groups = (split4 || split2) && parts.length > 1 ? (() => {\n' +
      '        const buckets = new Map();\n' +
      '        for (let i = 0; i < parts.length; i++) {\n' +
      '          const p = parts[i];\n' +
      '          p.computeBoundingBox();\n' +
      '          const bb = p.boundingBox;\n' +
      '          const cx = bb ? (bb.min.x + bb.max.x) * 0.5 : 0;\n' +
      '          const cz = bb ? (bb.min.z + bb.max.z) * 0.5 : 0;\n' +
      "          const tag = split4 ? ('q' + ((cx >= 0 ? 1 : 0) | (cz >= 0 ? 2 : 0))) : (cz >= 0 ? 's' : 'n');\n" +
      '          let arr = buckets.get(tag);\n' +
      '          if (!arr) { arr = []; buckets.set(tag, arr); }\n' +
      '          arr.push(p);\n' +
      '        }\n' +
      '        return [...buckets.entries()];\n' +
      "      })() : [['', parts]];\n" +
      '      for (const [tag, subParts] of groups) {\n' +
      '        const geometry = mergeGeometries(subParts, false); subParts.forEach(g => g.dispose());\n' +
      '        geometry.computeBoundingBox();\n' +
      '        const mesh = new THREE.Mesh(geometry, materials[key]); mesh.name = tag ? `map3:${this.stage.id}:${key}:${tag}` : `map3:${this.stage.id}:${key}`;\n' +
      '        mesh.geometry.computeBoundingSphere();\n' +
      '        if (mesh.geometry.boundingSphere) mesh.geometry.boundingSphere.radius += Math.max(1e-4, mesh.geometry.boundingSphere.radius * 1e-6);\n' +
      '        mesh.frustumCulled = true;\n' +
      "        mesh.castShadow = castShadow && key !== 'glass' && key !== 'glow'; mesh.receiveShadow = key !== 'glow'; group.add(mesh);\n" +
      '      }\n' +
      '    }',
      'perf: spatially partition heavy map3-art buckets for behind-camera frustum culling'
    );
    code = replaceOnce(
      code,
      "    b.box('stone', p.stone, x, top - 2.6, 0, width, 5.2, 158);\n" +
      "    b.box('stone', p.metal, x, top - 0.12, 0, width + 0.04, 0.24, 158);",
      "    b.box('stone', p.stone, x, top - 2.72, 0, width, 4.96, 158);\n" +
      "    b.box('stone', p.metal, x, top - 0.12, 0, width + 0.04, 0.24, 158);",
      'fix: seat waterfront quay body below coping cap to eliminate top-face Z-fighting'
    );
    code = replaceOnce(
      code,
      "    } else b.box('stone', p.stone, sign * 74, 0.5, 0, 22, 4.0, 158);",
      "    } else b.box('stone', p.stone, sign * 74.26, 0.5, 0, 21.48, 4.0, 158);",
      'fix: trim Kelpline outer apron X overlap with waterfront quay coping'
    );
    code = replaceOnce(
      code,
      "      b.chamfer('stone', p.stone, x, -0.6, zz, 9, 4, 9, 0.45);",
      "      b.chamfer('stone', p.stone, x, -0.72, zz, 9, 3.76, 9, 0.45);",
      'fix: seat Tidewater market-pavilion plinth below waterfront quay coping to eliminate Z-fighting'
    );
    code = replaceOnce(
      code,
      "      b.chamfer('stone', p.stone, x, 0, z, 14, 5, 32, 0.4);",
      "      b.chamfer('stone', p.stone, x, -0.12, z, 14, 4.76, 32, 0.4);",
      'fix: seat Kelpline ferry-terminal plinth below waterfront quay coping to eliminate Z-fighting'
    );
  }

  if (rel === 'src/core/shadowcache.js') {
    code = replaceOnce(
      code,
      '      try { orig.call(sm, lights, scene, camera); this._hasDynInMap = true; }\n' +
      '      finally { r.clear = clear; for (const s of this.static) s.o.castShadow = true; }',
      '      const swapped = this._swappedList || (this._swappedList = []);\n' +
      '      swapped.length = 0;\n' +
      '      const actors = G.actors;\n' +
      '      if (actors && actors.length) {\n' +
      '        for (let ai = 0; ai < actors.length; ai++) {\n' +
      '          const c = actors[ai]?.character;\n' +
      '          if (!c || !c.kid?.visible || !c.lod || c.lod.tier >= 2) continue;\n' +
      '          const farSet = c.lodSets?.[2];\n' +
      '          if (!farSet?.list?.length) continue;\n' +
      '          const curSet = c.lodSets[c.lod.tier];\n' +
      '          if (!curSet?.list?.length) continue;\n' +
      '          let anyCast = false;\n' +
      '          for (let mi = 0; mi < curSet.list.length; mi++) {\n' +
      '            const m = curSet.list[mi];\n' +
      '            if (m.visible && m.castShadow) { anyCast = true; break; }\n' +
      '          }\n' +
      '          if (!anyCast) continue;\n' +
      '          for (let mi = 0; mi < curSet.list.length; mi++) {\n' +
      '            const m = curSet.list[mi];\n' +
      '            if (m.visible) { swapped.push(m, true); m.visible = false; }\n' +
      '          }\n' +
      '          for (let mi = 0; mi < farSet.list.length; mi++) {\n' +
      '            const m = farSet.list[mi];\n' +
      '            if (!m.visible && m.castShadow) { swapped.push(m, false); m.visible = true; }\n' +
      '          }\n' +
      '        }\n' +
      '      }\n' +
      '      try { orig.call(sm, lights, scene, camera); this._hasDynInMap = true; }\n' +
      '      finally {\n' +
      '        for (let si = 0; si < swapped.length; si += 2) swapped[si].visible = swapped[si + 1];\n' +
      '        swapped.length = 0;\n' +
      '        r.clear = clear; for (const s of this.static) s.o.castShadow = true;\n' +
      '      }',
      'perf: use far-tier character silhouette in 2048 arena shadow pass'
    );
  }

  if (rel === 'src/world/levelMaterial.js') {
    code = replaceOnce(
      code,
      '  mat.alphaToCoverage = true;',
      '  mat.alphaToCoverage = false;',
      'perf: default levelMaterial alphaToCoverage off until MSAA render target is active'
    );
    code = replaceOnce(
      code,
      '    const rt = renderer.getRenderTarget();\n' +
      '    uniforms.uSeeA2C.value = rt && rt.samples > 0 ? 1 : 0;',
      '    const rt = renderer.getRenderTarget();\n' +
      '    const msaa = !!(rt && rt.samples > 0);\n' +
      '    mat.alphaToCoverage = msaa;\n' +
      '    uniforms.uSeeA2C.value = msaa ? 1 : 0;',
      'perf: enable alphaToCoverage on levelMaterial only when render target is multisampled'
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
      '          rQuads.forEach((q, k) => { q.visible = k === groupOf.get(sourceIndex[i]); });\n' +
      '          rUniforms.uMat.value = sourceIndex[i]; rUniforms.uScale.value = m.scale;\n' +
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
    code = "import { showCommittedContextResult, retireDetachedContextResult, resumeContextResultEnd } from '../../patches/local-quality/result-continuation.mjs';\nimport { turfPoints as contextResultTurfPoints } from '../../patches/splatoon3/runtime/special-paint-rate.mjs';\n" + code;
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

    const newRecovery = `  _stopContextRestoreTimer() {
    const timer = this._contextRestoreFallbackTimer;
    this._contextRestoreFallbackTimer = null;
    if (timer != null) clearTimeout(timer);
  }

  _clearContextRestoreWatch() {
    this._stopContextRestoreTimer();
    const watch = this._onContextRestoreVisibility;
    this._onContextRestoreVisibility = null;
    if (!watch) return;
    if (typeof document !== 'undefined') {
      document.removeEventListener?.('visibilitychange', watch);
      document.removeEventListener?.('resume', watch);
    }
    if (typeof window !== 'undefined') window.removeEventListener?.('pageshow', watch);
  }

  _retireContextRecovery() {
    retireDetachedContextResult(this, G);
    if (this._contextRestoreRetired) return;
    this._contextRestoreRetired = true;
    this._contextRestoreAcceptedBeforeRetire = this._contextRestorePending || this._contextRestoreWorking != null;
    this._contextRestoreEpoch = (this._contextRestoreEpoch || 0) + 1;
    this._contextRestorePending = false;
    this._contextRestoreWorking = null;
    this._clearContextRestoreWatch();
  }

  _reattachContextRecovery() {
    if (!this._contextRestoreRetired) return;
    this._contextRestoreRetired = false;
    const accepted = this._contextRestoreAcceptedBeforeRetire;
    this._contextRestoreAcceptedBeforeRetire = false;
    if (!this._contextRestoreOwnsCanvas() || !this._contextLost ||
        this._contextLostInMatch || this._contextRestoreFailed) return;
    // The UA will not dispatch another restored event just because a new
    // platform runtime binds the same healthy canvas. Reuse only the prior
    // accepted notification, not the retired platform's callbacks or epoch.
    if (accepted && !this.renderer?.getContext?.()?.isContextLost?.()) this._onContextRestored();
    else {
      this._watchContextRestore(this._contextRestoreEpoch);
      this._armContextRestoreFallback(this._contextRestoreEpoch);
    }
  }

  _contextRestoreOwnsCanvas() {
    return !this._contextRestoreRetired && this.renderer?.domElement?.isConnected !== false &&
      (!G.game?.R || G.game.R === this);
  }

  _contextRecoveryForeground() {
    if (typeof document !== 'undefined' && document.hidden) return false;
    const owner = G.game?.R === this ? G.game.platform?.owner : null;
    return !owner?.disposed && !['pagehide', 'freeze', 'hidden', 'dispose'].some(key => owner?.blockers?.has(key));
  }

  _watchContextRestore(epoch) {
    if (this._onContextRestoreVisibility) return;
    const watch = this._onContextRestoreVisibility = () => {
      if (this._onContextRestoreVisibility !== watch || this._contextRestoreEpoch !== epoch) return;
      if (!this._contextLost || this._contextLostInMatch || !this._contextRestoreOwnsCanvas()) {
        this._clearContextRestoreWatch();
        return;
      }
      if (!this._contextRecoveryForeground()) {
        this._stopContextRestoreTimer();
        return;
      }
      if (this._contextRestorePending) this._finishContextRestore(epoch);
      else this._armContextRestoreFallback(epoch);
    };
    if (typeof document !== 'undefined') {
      document.addEventListener?.('visibilitychange', watch);
      document.addEventListener?.('resume', watch);
    }
    if (typeof window !== 'undefined') window.addEventListener?.('pageshow', watch);
  }

  _armContextRestoreFallback(epoch = this._contextRestoreEpoch) {
    if (this._iwResultSheet || this._contextRestoreEpoch !== epoch || !this._contextLost || this._contextLostInMatch ||
        this._contextRestorePending || this._contextRestoreFailed || this._contextRestoreFallbackTimer != null) return;
    if (!this._contextRecoveryForeground() || typeof setTimeout !== 'function') return;
    const timer = setTimeout(() => {
      if (this._contextRestoreEpoch !== epoch || this._contextRestoreFallbackTimer !== timer) return;
      this._contextRestoreFallbackTimer = null;
      if (!this._contextRestoreOwnsCanvas()) { this._clearContextRestoreWatch(); return; }
      if (!this._contextRecoveryForeground()) return;
      if (this._contextLost && !this._contextLostInMatch && !this._contextRestorePending) this._showContextRecovery();
    }, 4000);
    this._contextRestoreFallbackTimer = timer;
  }

  _refreshContextResult() {
    if (!this._contextLost || this._contextLostInMatch || typeof document === 'undefined' || !G.match || G.match.attract || G.game?.match !== G.match) return false;
    return showCommittedContextResult(this, G, document, () => window.location.reload(), contextResultTurfPoints);
  }

  _onContextLost(event) {
    event?.preventDefault?.(); // allow restoration notification on supporting browsers
    if (!this._contextRestoreOwnsCanvas() || this._contextRestoreFailed) return;
    // Still lost while a match rebuilds its graphics: a new loss ends that.
    if (this._contextResuming) { G.game?._contextResume?.lostAgain(); return; }
    // An accepted UA restore awaiting foreground can itself be lost. Such a
    // cycle invalidates old callbacks; repeated notifications for the same
    // outstanding loss do not.
    if (this._contextLost && !this._contextRestorePending && this._contextRestoreWorking == null) return;
    this._clearContextRestoreWatch();
    const epoch = this._contextRestoreEpoch = (this._contextRestoreEpoch || 0) + 1;
    this._contextRestorePending = false;
    this._contextRestoreWorking = null;
    this._contextLost = true;
    const startingMatch = G.net?.state === 'starting' ||
      !!(G.game?._matchFlow && (!G.match || G.match.attract) && G.game.menus?.current == null);
    const postgame = !startingMatch && this._refreshContextResult();
    const inLiveMatch = !postgame && (!!(G.match && !G.match.attract && G.match.state !== 'results') || startingMatch);
    this._contextLostInMatch = inLiveMatch;
    // An offline native match keeps its state in its Worker and can go on.
    if (inLiveMatch && G.game?._contextResume?.lost(this)) return;
    if (inLiveMatch) {
      // Discard, never resume against a cleared authoritative GPU paint atlas.
      if (G.match) G.match.paused = true;
      if (G.net?.active) {
        try { G.net.leave(); } catch (error) { console.warn('[inkwave] relay leave on context loss',error); }
      }
      this._showContextRecovery();
      return;
    }
    this._watchContextRestore(epoch);
    this._armContextRestoreFallback(epoch);
  }

  _onContextRestored() {
    if (!this._contextLost) return; // duplicate/stale notification after recovery
    if (!this._contextRestoreOwnsCanvas()) { this._clearContextRestoreWatch(); return; }
    if (this._contextLostInMatch && G.game?._contextResume?.restored()) return;
    if (this._contextLostInMatch || this._contextRestoreFailed || G.game?._nativeWorldRecoveryFatal) {
      if (G.game?._iwContextResultEnd) delete G.game._iwContextResultEnd;
      this._showContextRecovery();
      return;
    }
    if (this.renderer?.getContext?.()?.isContextLost?.()) return;
    const epoch = this._contextRestoreEpoch;
    this._stopContextRestoreTimer();
    this._contextRestorePending = true;
    this._watchContextRestore(epoch);
    this._finishContextRestore(epoch);
  }

  // What only the GPU held, apart from ink and stage. False: another loss took over.
  _rebuildContextTargets(sameCycle = () => true, inMatch = false) {
    try { G.game?.showcase?._releasePortraitTargets?.(false); } catch {}
    if (!sameCycle()) return false;
    if (this.scene && this.camera) this._buildComposer();
    if (!sameCycle()) return false;
    this.renderer?.resetState?.();
    this.resize?.();
    if (!sameCycle()) return false;
    // These are GPU-owned; accepting the UA event alone cannot restore them.
    G.game?.texlib?.rebake?.();
    G.fx?.reloadInkVolumes?.(sameCycle, inMatch);
    if (!sameCycle()) return false;
    if (G.env?.setTheme) {
      G.env.setTheme(G.env.theme);
      if (G.scene && G.env.envMap) G.scene.environment = G.env.envMap;
      if (G.game?.showcase?.scene && G.env.envMap) G.game.showcase.scene.environment = G.env.envMap;
    }
    const lob = G.game?.showcase?.lob;
    if (lob?.set?._rebakeEnv) {
      const lobbyEnv = lob.set._rebakeEnv() || lob.set.environment;
      if (lob.scene && lobbyEnv) lob.scene.environment = lobbyEnv;
    }
    if (!sameCycle()) return false;
    G.paint?._resetPaintRenderError?.();
    return true;
  }

  _finishContextRestore(epoch) {
    const canvas = this.renderer?.domElement;
    if (this._contextRestoreEpoch !== epoch || !this._contextLost || !this._contextRestorePending ||
        this._contextRestoreWorking != null || this._contextLostInMatch || !this._contextRestoreOwnsCanvas()) return;
    if (!this._contextRecoveryForeground()) return;
    if (this.renderer?.getContext?.()?.isContextLost?.()) return;
    if (G.game?._nativeWorldRecoveryFatal) { this._showContextRecovery(); return; }
    this._contextRestoreWorking = epoch;
    const sameCycle = () => this._contextRestoreEpoch === epoch && this._contextRestoreOwnsCanvas() &&
      this.renderer?.domElement === canvas;
    try {
      if (!this._rebuildContextTargets(sameCycle)) return;
      if (!G.match || G.match.attract) G.paint?.clear?.();
      if (G.game?.showcase?.mode === 'results' && G.game.showcase.key?.shadow) G.game.showcase.key.shadow.needsUpdate = true;
    } catch (error) {
      if (sameCycle()) {
        this._contextRestorePending = false;
        this._contextRestoreFailed = true;
        console.warn('[inkwave] context restore reconstruction failed', error);
        this._showContextRecovery();
      }
      return;
    } finally {
      if (this._contextRestoreWorking === epoch) this._contextRestoreWorking = null;
    }
    if (!sameCycle()) return;
    if (this.renderer?.getContext?.()?.isContextLost?.()) {
      this._contextRestorePending = false;
      this._armContextRestoreFallback(epoch);
      return;
    }
    if (!this._contextRecoveryForeground()) return;
    this._contextRestorePending = false;
    this._contextLost = false;
    this._contextLostInMatch = false;
    this._clearContextRestoreWatch();
    if (this._contextRecoveryOverlay && this._contextRecoveryOverlay !== this._iwResultSheet?.node) {
      this._contextRecoveryOverlay.remove?.();
      this._contextRecoveryOverlay = null;
    }
    if (G.game?._iwContextResultEnd) resumeContextResultEnd(G.game, G);
    const EventType = canvas?.ownerDocument?.defaultView?.Event ?? globalThis.Event;
    if (canvas?.dispatchEvent && EventType) canvas.dispatchEvent(new EventType('inkwave:webgl-recovery-ready'));
  }`;
    code = replaceOnce(
      code,
      oldRecovery,
      newRecovery,
      'touch-menu-stability: allow non-battle WebGL context restoration'
    );
    code = replaceOnce(
      code,
      '  _showContextRecovery() {\n' +
      "    if (this._contextRecoveryOverlay || typeof document === 'undefined') return;",
      '  _showContextRecovery() {\n' +
      '    this._clearContextRestoreWatch?.();\n' +
      "    if (this._contextRecoveryOverlay || typeof document === 'undefined') return;",
      'touch-menu-stability: clear context restore watch when showing recovery modal'
    );
  }

  if (rel === 'src/game/match.js') {
    code = replaceOnce(
      code,
      "    if (!this.attract && !this.bossMode && (this.mode == null || this.mode === 'turf' || this.ranked) && (this.state === 'finish' || this.state === 'judge')) return;",
      "    if (!this.attract && !this.bossMode && (this.mode == null || this.mode === 'turf' || this.ranked) && (this.state === 'finish' || this.state === 'judge')) return;\n" +
      "    if (!this.attract && this.state === 'results') return;",
      'results-stability: stop background match actor and boss updates during results'
    );
  }

  if (rel === 'src/main.js') {
    code = "import { ownContextResultPad, deferContextResultEnd } from '../patches/local-quality/result-continuation.mjs';\n" + code;
    code = replaceOnce(code, '    let layoutOwnsPoll = false;',
      '    if (this.R?._iwResultSheet || this._iwResultPadNeutral) { ownContextResultPad(this, inp); return; }\n    let layoutOwnsPoll = false;',
      'keep gameplay pad input outside the visible results dialog');
    const roomEnd = code.indexOf('  async netMatchEnd() {');
    const roomEndStop = code.indexOf('  // the room went away',roomEnd);
    if (roomEnd < 0 || roomEndStop < 0) throw Error('results: missing room return path');
    let endCode = code.slice(roomEnd,roomEndStop);
    endCode = replaceOnce(endCode, '    const flow = this._beginMatchFlow();',
      '    const flow = this._beginMatchFlow(), activeFlow = this._matchFlow;', 'results: capture room return ownership');
    endCode = replaceOnce(endCode, '      if (!resultsCurrent() || !flow.current()) return;',
      '      if (!resultsCurrent() || !flow.current()) {\n        if (resultsCurrent() && this._matchFlow === activeFlow) this._deferContextResultEnd();\n        return;\n      }',
      'results: retain a room return interrupted during its fade');
    code = code.slice(0,roomEnd)+'  _deferContextResultEnd() { deferContextResultEnd(this, G); }\n'+endCode+code.slice(roomEndStop);
    code = replaceOnce(
      code,
      '    if (!worldHidden && (!halfRateShadow || (this._frameN & 1))) sm.needsUpdate = true;',
      '    if (!worldHidden && (!halfRateShadow || (this._frameN & 1))) sm.needsUpdate = true;\n' +
      "    if (m?.state === 'results') sm.needsUpdate = false;",
      'results-stability: stop background world shadow map updates during results'
    );
    code = replaceOnce(
      code,
      "      if (state === 'finish') {",
      "      if (state === 'finish' || state === 'judge') {\n" +
      '        if (this.input?.mobile?.editing) this.input.mobile._closeEditor?.(false);\n' +
      "        if (this.menus?.current === 'pause' || this.menus?._stack?.[0] === 'pause') {\n" +
      '          if (this.menus._modal) this.menus._closeModal?.(true);\n' +
      '          this.menus.show(null);\n' +
      '          G.audio?.duck?.(1, 0.01);\n' +
      '        }\n' +
      '      }\n' +
      "      if (state === 'finish') {",
      'results-stability: close pause menu, modal, and touch editor on finish/judge transition'
    );
    code = replaceOnce(
      code,
      '  resume() {\n' +
      '    if (!this.match) return;',
      '  resume() {\n' +
      "    if (this.match && (this.match.state === 'finish' || this.match.state === 'judge' || this.match.state === 'results')) return;\n" +
      '    if (!this.match) return;',
      'results-stability: prevent resume() from re-enabling controls after match termination'
    );
  }

  if (rel === 'src/net/netmatch.js') {
    code = replaceOnce(
      code,
      '    if (!m || this.isHost || m.result || !validResultPacket(d)) return;',
      "    if (!m || this.isHost || m.result || m.state === 'results' || !validResultPacket(d)) return;",
      'results-stability: ignore duplicate/late host result packets once match is in results'
    );
  }

  return code;
}
