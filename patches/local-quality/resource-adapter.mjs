import { beginNativeShadowColorOmission, configureNativeShadowDrawBuffers, finishNativeShadowColorOmission } from './resource-budget.mjs';
// Source connections stay strict and compose after the existing gameplay layers.
export function adaptResourceSource(rel, code, replace) {
  const patch = (before, after, label) => { code = replace(code, before, after, 'resource: ' + label); };
  if (rel === 'src/core/renderer.js') {
    code = "import { scaledGtaoDimension, installHalfResGtao, installGtaoOccluderFilter } from '../../patches/local-quality/gtao-budget.mjs';\n" +
      "import { setupGradeOutputFusion, disposeGradeOutputFusion } from '../../patches/local-quality/grade-output-fusion.mjs';\n" + code;
    patch('const ao = (this.gtao = new GTAOPass(this.scene, this.camera, w, h));',
      'const ao = (this.gtao = new GTAOPass(this.scene, this.camera, scaledGtaoDimension(w * pr), scaledGtaoDimension(h * pr)));', 'half-res gtao construction');
    patch('ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });\n      comp.addPass(ao);',
      'ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });\n      installHalfResGtao(ao, { basePdRadius: 6 });\n      installGtaoOccluderFilter(ao, G);\n      comp.addPass(ao);', 'half-res gtao resize and occluder filter');
    patch('    this.renderPass = this.gtao = this.bloom = this.grade = this.fxaa = null;',
      '    disposeGradeOutputFusion(this, { gradeDisposed: true });\n    this.renderPass = this.gtao = this.bloom = this.grade = this.outputPass = this.fxaa = null;', 'grade-output fusion disposal');
    patch('    comp.addPass(new OutputPass());',
      '    this.outputPass = new OutputPass();\n    comp.addPass(this.outputPass);\n    setupGradeOutputFusion(this);', 'grade-output fusion setup');
    patch('      if (this.bloom) { this.bloom.strength = bl[0]; this.bloom.radius = bl[1]; this.bloom.threshold = bl[2]; }\n    }',
      '      if (this.bloom) { this.bloom.strength = bl[0]; this.bloom.radius = bl[1]; this.bloom.threshold = bl[2]; }\n    }\n    this._syncGradeOutputFusion?.();\n    G.env?.prepareReflection?.(this.renderer, this.scene, this.camera);', 'grade-output fusion per-frame sync');
  }
  if (rel === 'src/game/character.js') {
    code = "import { installPortraitCharacterReuse } from '../../patches/local-quality/portrait-work.mjs';\n" + code;
    code += `\ninstallPortraitCharacterReuse(Character, { THREE, STYLE, resolveStyle, mulberry, getHairStyle, getRestPositions, getBoneInverses, BONE_NAMES, BONE_PARENT, HAIR_MAX, HAIR_SEGS, T_GAME, SKIN_TONES, makeSkinMaterial, HEAD_CTR, TAU, ...(typeof s3ProportionRest === 'function' ? { s3ProportionRest } : {}), ...(typeof getHairAnatomy483 === 'function' ? { REST, HEAD_C483, HAIR_NATIVE_483, getHairAnatomy483, releaseHairAnatomy483, releaseHairKey483 } : {}) });\n`;
  }
  if (rel === 'src/game/match.js') {
    patch('    this.events.push({ t: this.duration - this.time, victim, attacker, cause });',
      '    if (!this.attract) this.events.push({ t: this.duration - this.time, victim, attacker, cause });', 'attract history');
    patch('    this.unsubs?.forEach((u) => u());', '    this.unsubs?.forEach((u) => u());\n    this.events.length = 0;', 'history lifetime');
  }
  if (rel === 'src/game/showcase.js') {
    code = "import { cachePortrait, releasePortrait, installPortraitBudget } from '../../patches/local-quality/resource-budget.mjs';\nimport { installPortraitWork } from '../../patches/local-quality/portrait-work.mjs';\n" + code;
    patch(
      "    this.events = { cannon: 0, bombs: 0 };\n    this._aimLights(this._tgt.set(0.55, 1.25, 0), 2.6, this.won ? 'win' : 'lose');\n    this.ui.next = 0;",
      "    this.events = { cannon: 0, bombs: 0 };\n    this._aimLights(this._tgt.set(0.55, 1.25, 0), 2.6, this.won ? 'win' : 'lose');\n    this.ui.next = 0;\n" +
      "    if (typeof this.r?.compileAsync === 'function') {\n" +
      "      const hiddenRoots = [];\n" +
      "      for (const c of this.chars) { if (c?.root && !c.root.visible) { hiddenRoots.push(c.root); c.root.visible = true; } }\n" +
      "      const savedMeshes = [];\n" +
      "      for (const mesh of [this.confetti?.paper, this.confetti?.foil, this.sparks?.mesh]) {\n" +
      "        if (!mesh) continue;\n" +
      "        savedMeshes.push([mesh, mesh.visible, mesh.count]);\n" +
      "        mesh.visible = true;\n" +
      "        if (mesh.count === 0) mesh.count = 1;\n" +
      "      }\n" +
      "      try {\n" +
      "        const p = this.r.compileAsync(this.scene, this.camera);\n" +
      "        p?.catch?.(() => {});\n" +
      "      } finally {\n" +
      "        for (const root of hiddenRoots) root.visible = false;\n" +
      "        for (const [mesh, visible, count] of savedMeshes) { mesh.visible = visible; mesh.count = count; }\n" +
      "      }\n" +
      "    }",
      'async shader warm-up on results entry',
    );
    patch(
      "    let q = this._pq.find((x) => x.key === key);\n    if (q) q.cbs.push(cb); else this._pq.push((q = { key, req: { ...req, style: { ...(req.style || {}) } }, cbs: [cb] }));\n    // handle: cancel() drops this request (a job nobody waits for any more is skipped, never rendered)\n    return { cancel: () => { const i = q.cbs.indexOf(cb); if (i >= 0) q.cbs.splice(i, 1); } };",
      "    const active = this._portraitJob?.key === key ? this._portraitJob.cbs : this._portraitInFlight?.get(key);\n" +
      "    let cbs;\n" +
      "    if (active) {\n" +
      "      cbs = active;\n" +
      "      cbs.push(cb);\n" +
      "    } else {\n" +
      "      let q = this._pq.find((x) => x.key === key);\n" +
      "      if (q) q.cbs.push(cb); else this._pq.push((q = { key, req: { ...req, style: { ...(req.style || {}) } }, cbs: [cb] }));\n" +
      "      cbs = q.cbs;\n" +
      "    }\n" +
      "    // handle: cancel() drops this request (a job nobody waits for any more is skipped, never rendered)\n" +
      "    return { cancel: () => { const i = cbs.indexOf(cb); if (i >= 0) cbs.splice(i, 1); } };",
      'deduplicate active and in-flight portrait requests',
    );
    patch('    const t0 = performance.now();\n    let read = null;', '    const t0 = performance.now();\n    const cacheEpoch = this._portraitCacheEpoch || 0;\n    let read = null;', 'portrait request epoch');
    patch('      if (cv) { this._pcache.set(job.key, cv); if (this._pcache.size > 96) this._pcache.delete(this._pcache.keys().next().value); }',
      '', 'portrait pixel cap');
    const cbs = "      for (const cb of job.cbs) { try { cb(cv ? copyCanvas(cv) : null); } catch (e) { console.error('[showcase] portrait cb', e); } }";
    patch(cbs, cbs + '\n      const retained = cv && cachePortrait(this, job.key, cv, !!G.game?.mobile?.touch, cacheEpoch);\n      if (cv && !retained) releasePortrait(cv);', 'release uncached source after independent UI copies');
    patch("    const c = new this.CharacterClass({ color: col.clone(), weapon: req.weapon || 'shooter', style: { ...req.style }, name: 'portrait', isLocal: false });\n    const a = this._anim();\n    c.setDance(kind === 'body' ? 'lobby_pose' : 'menu_idle');\n    this.scene.add(c.root);\n    for (let i = 0; i < 14; i++) { a.time = i / 30; c.update(1 / 30, a); }",
      "    const c = this._portraitActiveCharacter || new this.CharacterClass({ color: col.clone(), weapon: req.weapon || 'shooter', style: { ...req.style }, name: 'portrait', isLocal: false });\n    const pooled = c === this._portraitCharacter;\n    const a = this._anim();\n    if (!pooled) c.setDance(kind === 'body' ? 'lobby_pose' : 'menu_idle');\n    this.scene.add(c.root);\n    if (!pooled) for (let i = 0; i < 14; i++) { a.time = i / 30; c.update(1 / 30, a); }", 'reuse prepared portrait character');
    patch('    this.scene.remove(c.root); c.dispose?.();', '    this.scene.remove(c.root); if (!pooled) c.dispose?.();', 'retain portrait character pool');
    patch("      const c = (this._warmChar = new this.CharacterClass({ color: this.color.clone(), weapon: 'shooter', style: this._profileStyle(), name: 'warm', isLocal: false }));",
      "      const c = (this._warmChar = new this.CharacterClass({ color: this.color.clone(), weapon: 'shooter', style: this._profileStyle(), name: 'portrait', isLocal: false }));", 'seed native portrait pool');
    patch('        if (this._warmChar) { this.scene.remove(this._warmChar.root); this._warmChar.dispose?.(); this._warmChar = null; }',
      '        if (this._warmChar) { this.scene.remove(this._warmChar.root); this._portraitCharacter = this._warmChar; this._warmChar = null; this._portraitCharacter.preparePortraitReuse?.(); }', 'retain warmed portrait character');
    code += "\nShowcase.prototype._createPortraitCharacter = function _createPortraitCharacter() {\n" +
      "  if (typeof this.CharacterClass !== 'function') return null;\n" +
      "  const c = new this.CharacterClass({ color: this.color.clone(), weapon: 'shooter', style: this._profileStyle(), name: 'portrait', isLocal: false });\n" +
      "  c.preparePortraitReuse?.();\n" +
      "  return c;\n" +
      "};\n";
    code += '\ninstallPortraitBudget(Showcase, G);\n';
    code += '\ninstallPortraitWork(Showcase, G, copyCanvas, OVERLAY);\n';
  }
  if (rel === 'src/config.js') {
    for (const [name, scale] of [['low', 0], ['medium', .28], ['high', .4], ['ultra', .5]]) {
      const prefix = new RegExp('  ' + name + ': +\\{ pixelRatio:').exec(code)?.[0];
      if (!prefix) throw Error('INKWAVE quality patch conflict: preset missing ' + name);
      patch(prefix, prefix.replace('pixelRatio:', `reflectionScale: ${scale}, reflectionInterval: 1, reflectionActors: ${name === 'ultra'}, pixelRatio:`), name + ' reflection policy');
    }
    patch('      paintAtlas: Math.min(base.paintAtlas, 2048),',
      '      reflectionScale: Math.min(base.reflectionScale, 0.2),\n      reflectionInterval: 2,\n      reflectionActors: false,\n      paintAtlas: Math.min(base.paintAtlas, 2048),', 'touch reflection budget');
  }
  if (rel === 'src/world/environment.js') {
    patch("import { PLAYER } from '../config.js';", "import { PLAYER, effectiveQuality } from '../config.js';\nimport { reflectionDue, discardNativeReflectionDepth } from '../../patches/local-quality/resource-budget.mjs';", 'effective reflection import');
    patch("    const q = G.settings?.quality || 'high';\n    const scale = !this.reflections || q === 'low' ? 0 : (q === 'medium' ? 0.28 : q === 'ultra' ? 0.5 : 0.4) * (this.reflScale ?? 1);",
      '    const q = G.level?.native && G.game?.R?.q || effectiveQuality(G.settings, G.game?.mobile);\n    const scale = this.reflections ? q.reflectionScale * (this.reflScale ?? 1) : 0;', 'authoritative reflection quality including native render limits');
    patch('    if (!this._marina || this._reflBusy || scene.overrideMaterial || this._reflFrame === this._frameId) return;',
      '    if (!this._marina) { U.uReflOn.value = 0; return; }\n    if (this._reflBusy || scene.overrideMaterial || this._reflFrame === this._frameId) return;', 'non-marina stop');
    const size = '    renderer.getDrawingBufferSize(_rv2);\n    const w = Math.max(64, Math.round(_rv2.x * scale)), h = Math.max(64, Math.round(_rv2.y * scale));';
    patch(size, '', 'move size decision before cadence');
    patch('    if (!this._reflRT) {', size + '\n    if (!reflectionDue(this, q, w, h, scale)) return;\n    if (!this._reflRT) {', 'reflection cadence');
    patch("    if (q !== 'ultra') {", '    if (!q.reflectionActors) {', 'effective actor reflection');
    patch('      renderer.render(scene, rc);', `      renderer.render(scene, rc);
      if(G.level?.native&&typeof location!=='undefined'&&/[?&]nativePerfExperiment=framebuffer(?:&|$)/.test(location.search)){
        this._nativeReflectionRenderCount=(this._nativeReflectionRenderCount||0)+1;
        if(discardNativeReflectionDepth(renderer,rt,U.uReflTex.value))this._nativeReflectionDiscardCount=(this._nativeReflectionDiscardCount||0)+1;
      }`, 'last-use reflection depth discard experiment');
    patch('    U.uReflOn.value = 1;', '    this._reflPolicy = this._reflPendingPolicy; this._reflRenderedFrame = this._frameId;\n    U.uReflOn.value = 1;', 'commit successful reflection');
  }
  if (rel === 'vendor/three/build/three.module.js') {
    // Use Three's own cached draw-buffer state. The unused PCF color
    // attachment is not a draw destination; retain sampled depth.
    patch('function WebGLShadowMap( renderer, objects, capabilities ) {',
      [beginNativeShadowColorOmission,configureNativeShadowDrawBuffers,finishNativeShadowColorOmission].map(fn=>fn.toString()).join('\n\n') + '\n\nfunction WebGLShadowMap( renderer, objects, capabilities ) {', 'shadow color omission helpers');
    patch('\t\t\tfor ( let face = 0; face < faceCount; face ++ ) {',
      '\t\t\tconst nativeColorToken = beginNativeShadowColorOmission( renderer, shadow.map, renderer._iwNativeShadowColorDiscard === true && lights.length === 1 && light.isDirectionalLight === true && this.type === PCFShadowMap && shadow.map.texture.format === RGBAFormat );\n\t\t\tlet nativeColorCompleted = false;\n\t\t\ttry {\n\t\t\tfor ( let face = 0; face < faceCount; face ++ ) {',
      'scope unused PCF color omission to the shadow draw');
    patch('\t\t\t\t\t\trenderer.setRenderTarget( shadow.map );\n\t\t\t\t\t\trenderer.clear();',
      '\t\t\t\t\t\trenderer.setRenderTarget( shadow.map );\n\t\t\t\t\t\tif ( nativeColorToken ) {\n\t\t\t\t\t\t\trenderer.clear( false, true, true );\n\t\t\t\t\t\t\trenderer._nativeShadowColorOmissions = ( renderer._nativeShadowColorOmissions || 0 ) + 1;\n\t\t\t\t\t\t} else {\n\t\t\t\t\t\t\trenderer.clear();\n\t\t\t\t\t\t}',
      'skip unused color clear while keeping depth and stencil behavior');
    patch('\t\t\t// do blur pass for VSM',
      '\t\t\t\tnativeColorCompleted = true;\n\t\t\t} finally {\n\t\t\t\tfinishNativeShadowColorOmission( renderer, shadow.map, nativeColorToken, nativeColorCompleted );\n\t\t\t}\n\n\t\t\t// do blur pass for VSM',
      'close scoped shadow color omission');
    patch('\t\t\tconst textures = renderTarget.textures;\n\n\t\t\tif ( drawBuffers.length !== textures.length || drawBuffers[ 0 ] !== gl.COLOR_ATTACHMENT0 ) {',
      '\t\t\tconst textures = renderTarget.textures;\n\t\t\tconst nativeColorUpdate = configureNativeShadowDrawBuffers( renderTarget, drawBuffers, gl.NONE );\n\t\t\tif ( nativeColorUpdate !== null ) {\n\t\t\t\tneedsUpdate = nativeColorUpdate;\n\t\t\t} else if ( drawBuffers.length !== textures.length || drawBuffers[ 0 ] !== gl.COLOR_ATTACHMENT0 ) {',
      'cache NONE draw buffer only for the authorized shadow framebuffer');
    patch('\t\t\tif ( framebufferBound ) {\n\n\t\t\t\tstate.drawBuffers( renderTarget, framebuffer );',
      '\t\t\tif ( framebufferBound || renderTarget?._iwNativeShadowColorOmission === true ) {\n\n\t\t\t\tstate.drawBuffers( renderTarget, framebuffer );',
      'restore ordinary color attachment on later non-shadow binding');
  }
  if (rel === 'src/core/shadowcache.js') {
    code = "import { beginShadowVisibilityPass, shadowVisibleForPass } from '../../patches/local-quality/shadow-visibility-pass.mjs';\n" + code;
    patch('  _checkMoved() {\n    let moved = false;', '  _checkMoved() {\n    const visibility = beginShadowVisibilityPass(this);\n    let moved = false;', 'pass-scoped ancestor visibility epoch');
    patch('s.vis !== this._visible(o)', 's.vis !== shadowVisibleForPass(o, visibility)', 'shared ancestor visibility within one validation pass');
    code = "import { installDepthOnlyShadowCache, attachDepthCacheLifecycle } from '../../patches/local-quality/depth-cache.mjs';\n" + code;
    patch('      return self._render(this, lights, scene, camera);\n    };',
      '      return self._render(this, lights, scene, camera);\n    };\n    attachDepthCacheLifecycle(this, G);', 'depth lifecycle');
    patch('        this._ensureCache(w, hh);', '        this._ensureCache(w, hh, sh.map.depthTexture?.type);', 'match native depth format');
    // The authored owner now restores exact prior caster values itself. Keep a
    // strict connection to that transaction rather than applying a second guard.
    const casterTransaction = `        try {
          scene.traverse((o) => {
            if (o.castShadow && (o.isMesh || o.isInstancedMesh) && !stat.has(o)) {
              dyn.push([o, o.castShadow]); o.castShadow = false;
            }
          });
          sm.needsUpdate = true;
          orig.call(sm, lights, scene, camera);
        } finally {
          for (const [o, wasCasting] of dyn) o.castShadow = wasCasting;
        }`;
    patch(casterTransaction, casterTransaction, 'validate authored first-pass caster restoration');
    code += '\ninstallDepthOnlyShadowCache(ShadowCache);\n';
    code += `
// Scope the authorization to the real native game's ShadowCache call,
// including its static rebuild. Restore it even on an exceptional render.
{
 const renderNativeShadow = ShadowCache.prototype._render;
 ShadowCache.prototype._render = function(sm, lights, scene, camera) {
   if(!G.level?.native || scene!==G.scene || sm.type!==THREE.PCFShadowMap ||
      new URLSearchParams(globalThis.location?.search || '').get('nativePerfExperiment')!=='framebuffer')
     return renderNativeShadow.call(this,sm,lights,scene,camera);
   const renderer=this.renderer,previous=renderer._iwNativeShadowColorDiscard;
   renderer._iwNativeShadowColorDiscard=true;
   try { return renderNativeShadow.call(this,sm,lights,scene,camera); }
   finally {
     if(previous===undefined)delete renderer._iwNativeShadowColorDiscard;
     else renderer._iwNativeShadowColorDiscard=previous;
   }
 };
}
`;
  }
  return code;
}
