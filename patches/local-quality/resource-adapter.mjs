import { discardNativeShadowColor } from './resource-budget.mjs';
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
      '    if (!this.attract && !this.opts?.range) this.events.push({ t: this.duration - this.time, victim, attacker, cause });', 'finite battle history');
    patch('    this.unsubs?.forEach((u) => u());', '    this.unsubs?.forEach((u) => u());\n    this.events.length = 0;', 'history lifetime');
  }
  if (rel === 'src/game/showcase.js') {
    code = "import { cachePortrait, releasePortrait, installPortraitBudget } from '../../patches/local-quality/resource-budget.mjs';\nimport { installPortraitWork } from '../../patches/local-quality/portrait-work.mjs';\nimport { compileForTarget, holdResultsUntilLinked, installResultsWarmHold } from '../../patches/local-quality/showcase-shader-warm.mjs';\n" + code;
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
      "      // render() draws the podium into an HDR target: compile for a target\n" +
      "      // (showcase-shader-warm.mjs). The first update moves menu-tier kids to\n" +
      "      // their menu LOD tier; do it now so the drawn tier is the one compiled.\n" +
      "      for (const c of this.chars) c?._updateLod?.(0);\n" +
      "      try {\n" +
      "        const p = compileForTarget(this.r, this.scene, this.camera, THREE);\n" +
      "        p?.catch?.(() => {});\n" +
      "        holdResultsUntilLinked(this, p);\n" +
      "      } finally {\n" +
      "        for (const root of hiddenRoots) root.visible = false;\n" +
      "        for (const [mesh, visible, count] of savedMeshes) { mesh.visible = visible; mesh.count = count; }\n" +
      "      }\n" +
      "    } else holdResultsUntilLinked(this);",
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
      "    c = this._portraitActiveCharacter || new this.CharacterClass({ color: col.clone(), weapon: req.weapon || 'shooter', style: { ...req.style }, name: 'portrait', isLocal: false });\n    pooled = c === this._portraitActiveCharacter;\n    const a = this._anim();\n    if (!pooled) c.setDance(kind === 'body' ? 'lobby_pose' : 'menu_idle');\n    this.scene.add(c.root);\n    if (!pooled) for (let i = 0; i < 14; i++) { a.time = i / 30; c.update(1 / 30, a); }", 'reuse prepared portrait character');
    const hidePortraitScene = '    for (const o of this.scene.children) if (o.visible && !o.isLight) { o.visible = false; hidden.push(o); }';
    patch(hidePortraitScene, '', 'hide studio only in the protected portrait scope');
    patch('    const keepCol = new THREE.Color().copy(keep);', `    const keepCol = new THREE.Color().copy(keep);
    let c, pooled = false, read, buf, prior, submitted = false;
    try {
  ${hidePortraitScene}`, 'start portrait drawing transaction');
    patch(`    // render → resolve → read back
    const prevRT = r.getRenderTarget(), prevAuto = r.autoClear, prevAlpha = r.getClearAlpha();
    r.getClearColor(this._clr);
    r.autoClear = false;`, `    // render → resolve → read back
    r.getClearColor(this._clr);
    prior = {
      target: r.getRenderTarget(), face: r.getActiveCubeFace?.() ?? 0, mip: r.getActiveMipmapLevel?.() ?? 0,
      auto: r.autoClear, alpha: r.getClearAlpha(),
      environment: this.scene.environment, intensity: this.scene.environmentIntensity,
      map: this._pres.uniforms.tMap.value, exposure: this._pres.uniforms.uExposure.value,
    };
    r.autoClear = false;`, 'save portrait render owner and temporary uniforms');
    patch('    const buf = new Uint8Array(S * S * 4);\n    const read = r.readRenderTargetPixelsAsync',
      '    buf = new Uint8Array(S * S * 4);\n    read = r.readRenderTargetPixelsAsync', 'keep asynchronous read outside the transaction');
    patch(`    this._pres.uniforms.tMap.value = null;
    r.setRenderTarget(prevRT);
    r.setClearColor(this._clr, prevAlpha);
    r.autoClear = prevAuto;
    r.shadowMap.needsUpdate = true; // the pedestal render after us needs its own shadow pass
    // restore
    this.scene.remove(c.root); c.dispose?.();
    for (const o of hidden) o.visible = true;
    if (idle) this._setColor(keepCol);`, `    submitted = true;
    } finally {
      try {
        if (prior) {
          r.autoClear = prior.auto;
          this.scene.environment = prior.environment;
          this.scene.environmentIntensity = prior.intensity;
          this._pres.uniforms.tMap.value = prior.map;
          this._pres.uniforms.uExposure.value = prior.exposure;
          // The later studio shadow adapter keeps the pedestal check for non-idle draws.
          if (!submitted && idle) r.shadowMap.needsUpdate = true;
          r.shadowMap.needsUpdate = true; // the pedestal render after us needs its own shadow pass
          try { r.setRenderTarget(prior.target, prior.face, prior.mip); }
          finally { r.setClearColor(this._clr, prior.alpha); }
        }
      } finally {
        for (const o of hidden) o.visible = true;
        try { if (c) { this.scene.remove(c.root); if (!pooled) c.dispose?.(); } }
        finally { if (idle) this._setColor(keepCol); }
      }
    }`, 'restore renderer, studio and rig even after portrait failure');
    patch("    return read.then(() => {\n      const cv = document.createElement('canvas');",
      "    return read.then(() => {\n" +
      "      if (req.referenceHead === true && kind.startsWith('hero')) {\n" +
      "        if (r.getContext().isContextLost()) return null;\n" +
      "        let i = 3; while (i < buf.length && buf[i] === 0) i += 4;\n" +
      "        if (i >= buf.length) return null;\n" +
      "      }\n" +
      "      const cv = document.createElement('canvas');", 'do not cache an empty selected character readback');
    patch("      const c = (this._warmChar = new this.CharacterClass({ color: this.color.clone(), weapon: 'shooter', style: G.menus?._style?.() ?? this._profileStyle(), name: 'warm', isLocal: false }));",
      "      const c = (this._warmChar = new this.CharacterClass({ color: this.color.clone(), weapon: 'shooter', style: G.menus?._style?.() ?? this._profileStyle(), name: 'portrait', isLocal: false }));", 'seed native portrait pool');
    patch('        if (this._warmChar) { this.scene.remove(this._warmChar.root); this._warmChar.dispose?.(); this._warmChar = null; }',
      '        if (this._warmChar) { this.scene.remove(this._warmChar.root); this._portraitCharacter = this._warmChar; this._warmChar = null; this._portraitCharacter.preparePortraitReuse?.(); }', 'retain warmed portrait character');
    code += "\nShowcase.prototype._createPortraitCharacter = function _createPortraitCharacter(style = this._profileStyle()) {\n" +
      "  if (typeof this.CharacterClass !== 'function') return null;\n" +
      "  const c = new this.CharacterClass({ color: this.color.clone(), weapon: 'shooter', style, name: 'portrait', isLocal: false });\n" +
      "  c.preparePortraitReuse?.();\n" +
      "  return c;\n" +
      "};\n";
    code += '\ninstallPortraitBudget(Showcase, G);\n';
    code += '\ninstallPortraitWork(Showcase, G, copyCanvas, OVERLAY);\n';
    code += '\ninstallResultsWarmHold(Showcase);\n';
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
      if(G.level?.native){
        this._nativeReflectionRenderCount=(this._nativeReflectionRenderCount||0)+1;
        if(discardNativeReflectionDepth(renderer,rt,U.uReflTex.value))this._nativeReflectionDiscardCount=(this._nativeReflectionDiscardCount||0)+1;
      }`, 'last-use reflection depth discard experiment');
    // The generator keeps its blur scratch (768x1024 RGBA16F) between bakes that
    // are one theme change apart. The object stays; Three reallocates it then.
    patch('    this._envRT = this._pmrem.fromScene(this._envScene, 0, 0.1, 100, { size: 256 });',
      '    this._envRT = this._pmrem.fromScene(this._envScene, 0, 0.1, 100, { size: 256 });\n    this._pmrem._pingPongRenderTarget?.dispose();', 'free the PMREM blur scratch between bakes');
    patch('    U.uReflOn.value = 1;', '    this._reflPolicy = this._reflPendingPolicy; this._reflRenderedFrame = this._frameId;\n    U.uReflOn.value = 1;', 'commit successful reflection');
  }
  if (rel === 'vendor/three/jsm/postprocessing/UnrealBloomPass.js') {
    // The first horizontal blur is the last reader of the bright extraction.
    // Both bloom paths then write the same-size first vertical mip from h0.
    // Keep one owner for resize/disposal and release the high-pass shader too.
    patch('const renderTargetVertical = new WebGLRenderTarget( resx, resy, { type: HalfFloatType, depthBuffer: false } );',
      'const renderTargetVertical = i === 0 ? this.renderTargetBright : new WebGLRenderTarget( resx, resy, { type: HalfFloatType, depthBuffer: false } );',
      'reuse bloom extraction for the first vertical mip');
    patch('\t\tthis.renderTargetBright.setSize( resx, resy );\n\n', '', 'size shared bloom texture once');
    patch('this.renderTargetBright.dispose();', 'this.materialHighPassFilter.dispose();', 'dispose shared bloom texture once and release high-pass shader');
  }
  if (rel === 'vendor/three/jsm/utils/BufferGeometryUtils.js') {
    // Every weapon, body and hairstyle passes through here while a match loads.
    patch('function mergeVertices( geometry, tolerance = 1e-4 ) {\n\n\ttolerance = Math.max( tolerance, Number.EPSILON );\n',
      mergePlainVertices.toString() + '\n\nfunction mergeVertices( geometry, tolerance = 1e-4 ) {\n\n\ttolerance = Math.max( tolerance, Number.EPSILON );\n' +
      '\tconst merged = mergePlainVertices( geometry, tolerance, BufferAttribute, BufferGeometry );\n\tif ( merged !== null ) return merged;\n', 'vertex merge without string keys');
  }
  if (rel === 'vendor/three/build/three.module.js') {
    // Count cache misses, not frames. Never keep a mesh, geometry or name
    // alive for diagnostics. Three recreates info on context restoration.
    patch('info.memory.geometries ++;', `info.memory.geometries ++;
      const totals = info._iwGeometryTotals || (info._iwGeometryTotals = {
        roller: 0, sharedModel: 0, swim: 0, character: 0, other: 0, disposed: 0
      });
      let category = 'other';
      if (object?.name?.startsWith('InkVolume:roller:')) category = 'roller';
      else if (geometry.userData?.s3Shared) category = 'sharedModel';
      else if (object?.name?.startsWith('s3-flow-') || object?.name === 'InkSwimFilm') category = 'swim';
      else {
        let owner = object;
        while (owner && !owner.name?.startsWith('squidkid:')) owner = owner.parent;
        if (owner || object?.isSkinnedMesh) category = 'character';
      }
      totals[category]++;
      gl.canvas?.__nativeGpuWatch?.trace?.geometry(geometry, category);`, 'geometry registration categories');
    patch('info.memory.geometries --;', `info.memory.geometries --;
      info._iwGeometryTotals.disposed++;
      gl.canvas?.__nativeGpuWatch?.trace?.geometry(geometry, null);`, 'geometry disposal count');
    // Thirteen passes over every shader copied its whole source up to thirteen
    // times: 100 MB while a match loads. No name is made by another's number,
    // so one pass gives the same text.
    const lightCounts = [['NUM_SUN_LIGHTS', 'parameters.numSunLights'], ['NUM_DIR_LIGHTS', 'parameters.numDirLights'],
      ['NUM_SPOT_LIGHTS', 'parameters.numSpotLights'], ['NUM_SPOT_LIGHT_MAPS', 'parameters.numSpotLightMaps'],
      ['NUM_SPOT_LIGHT_COORDS', 'numSpotLightCoords'], ['NUM_RECT_AREA_LIGHTS', 'parameters.numRectAreaLights'],
      ['NUM_POINT_LIGHTS', 'parameters.numPointLights'], ['NUM_HEMI_LIGHTS', 'parameters.numHemiLights'],
      ['NUM_SUN_LIGHT_SHADOWS', 'parameters.numSunLightShadows'], ['NUM_DIR_LIGHT_SHADOWS', 'parameters.numDirLightShadows'],
      ['NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS', 'parameters.numSpotLightShadowsWithMaps'],
      ['NUM_SPOT_LIGHT_SHADOWS', 'parameters.numSpotLightShadows'], ['NUM_POINT_LIGHT_SHADOWS', 'parameters.numPointLightShadows']];
    patch('\treturn string\n' + lightCounts.map(([name, value]) => `\t\t.replace( /${name}/g, ${value} )`).join('\n') + ';',
      `\tconst counts = { ${lightCounts.map(([name, value]) => `${name}: ${value}`).join(', ')} };\n\n` +
      `\treturn string.replace( /${lightCounts.map(([name]) => name).join('|')}/g, name => counts[ name ] );`, 'light counts in one pass');
    // A texture that changes every frame (bones, weapon poses) joined fourteen
    // settings into a key each time, only to find the key it already had.
    const keyFields = ['wrapS', 'wrapT', 'wrapR', 'magFilter', 'minFilter', 'anisotropy', 'internalFormat', 'format', 'type',
      'generateMipmaps', 'premultiplyAlpha', 'flipY', 'unpackAlignment', 'colorSpace'];
    patch('\t\tconst textureCacheKey = getTextureCacheKey( texture );\n',
      `\t\tconst known = textureProperties.__iwCacheFields;\n\t\tconst textureCacheKey = known !== undefined && ${
        keyFields.map((name, i) => `known[ ${i} ] === texture.${name}`).join(' && ')
      } ? textureProperties.__cacheKey : getTextureCacheKey( texture );\n`, 'texture key without a string');
    patch('\t\t\ttextureProperties.__cacheKey = textureCacheKey;\n',
      `\t\t\ttextureProperties.__cacheKey = textureCacheKey;\n\t\t\ttextureProperties.__iwCacheFields = [ ${
        keyFields.map(name => 'texture.' + name).join(', ')} ];\n`, 'texture key fields');
    // A deleted shader lives on while it is attached or referenced: about 65 kB of
    // source for every program, kept by the page and, with its translation, by the
    // graphics process.
    // A linked program needs neither. Three left them attached for iOS 9 and 10,
    // which have no WebGL 2.
    patch('gl.deleteShader( glVertexShader );\n\t\tgl.deleteShader( glFragmentShader );',
      'gl.detachShader( program, glVertexShader );\n\t\tgl.detachShader( program, glFragmentShader );\n' +
      '\t\tgl.deleteShader( glVertexShader );\n\t\tgl.deleteShader( glFragmentShader );\n\t\tself.vertexShader = self.fragmentShader = glVertexShader = glFragmentShader = null;', 'free the shader sources of linked programs');
    for (const name of ['glVertexShader', 'glFragmentShader'])
      patch(`const ${name} = WebGLShader(`, `let ${name} = WebGLShader(`, 'shader held only until it is linked');
    // portrait-work.mjs keeps the programs of one portrait for the next.
    patch('\t\t\tinfo.programs = programCache.programs;', '\t\t\tinfo.programs = programCache.programs;\n\t\t\tinfo._iwReleaseProgram = programCache.releaseProgram;',
      'release a held program');
    // Upload through Three's own caches so disposal, first draw and context
    // replacement share ownership. An index upload must not edit a live VAO.
    const textureDoc = '/**\n\t\t * Initializes the given texture.';
    patch(textureDoc, `this._iwInitInkBatch = function ( mesh ) {
      bindingStates.reset();
      objects.update( mesh );
      attributes.update( mesh.geometry.index, _gl.ELEMENT_ARRAY_BUFFER );
      _gl.bindBuffer( _gl.ELEMENT_ARRAY_BUFFER, null );
    };

    ${textureDoc}`, 'incremental ink geometry upload');
    // With a separate MSAA framebuffer the depth renderbuffer is already
    // attached there. A color-only blit needs no second depth allocation.
    // Keep the bound-depth bookkeeping above this check for subsequent binds.
    const depthSetup = '\t\tif ( renderTarget.depthTexture && ! renderTargetProperties.__autoAllocateDepthBuffer ) {';
    patch(depthSetup,
      '\t\tif ( renderTarget._iwSceneColorOnlyResolve === true && renderTargetProperties.__webglDepthRenderbuffer &&\n' +
      '\t\t\t! renderTarget.depthTexture && ! renderTarget.resolveDepthBuffer && ! renderTarget.resolveStencilBuffer ) return;\n\n' + depthSetup,
      'omit unused single-sample scene depth');
    // WebGLLights samples only the depth texture for PCF. Keep an R8 color
    // attachment for Three's normal draw/clear path. VSM needs both RG channels.
    const shadowTarget = 'shadow.map = new WebGLRenderTarget( _shadowMapSize.x, _shadowMapSize.y );';
    patch(shadowTarget, shadowTarget + '\n\t\t\t\t\t\tif ( this.type === PCFShadowMap && light.isDirectionalLight === true ) shadow.map.texture.format = RedFormat;',
      'single-channel directional PCF scratch color');
    // RenderPass clears its target before Three draws the shadow maps, so a
    // tile GPU stores the freshly cleared colour+depth and loads them back.
    // A pass can hand that one clear to the background step, which runs after
    // the shadow maps. Matching the target keeps nested renders (reflection,
    // transmission) from consuming it.
    patch('function WebGLBackground( renderer, environments, state, objects, alpha, premultipliedAlpha ) {',
      'function WebGLBackground( renderer, environments, state, objects, alpha, premultipliedAlpha ) {\n\n\trenderer._iwDeferredClearTarget = null;', 'deferred scene-pass clear slot');
    patch('\t\tif ( renderer.autoClear || forceClear ) {',
      '\t\tconst deferredClear = renderer._iwDeferredClearTarget !== null && renderer._iwDeferredClearTarget === renderer.getRenderTarget();\n\t\tif ( deferredClear ) renderer._iwDeferredClearTarget = null;\n\n\t\tif ( renderer.autoClear || forceClear || deferredClear ) {', 'scene-pass clear after shadow maps');
    // deferred-programs.mjs decides; without it every draw waits as before.
    patch('\t\t\tconst p_uniforms = program.getUniforms(),\n\t\t\t\tm_uniforms = materialProperties.uniforms;',
      '\t\t\tif ( _this._iwProgramPending !== undefined && _this._iwProgramPending( program, scene, object ) === true ) return null;\n\n\t\t\tconst p_uniforms = program.getUniforms(),\n\t\t\t\tm_uniforms = materialProperties.uniforms;', 'leave out an object whose program is still building');
    patch('\t\t\tconst program = setProgram( camera, scene, geometry, material, object );\n\n\t\t\tstate.setMaterial( material, frontFaceCW );',
      '\t\t\tconst program = setProgram( camera, scene, geometry, material, object );\n\t\t\tif ( program === null ) return;\n\n\t\t\tstate.setMaterial( material, frontFaceCW );', 'skip the draw of a pending program');
    // Metal copies whole 4-byte words. Safari writes anything else, such as an
    // odd number of 16-bit indices, on the CPU, and first waits until the GPU
    // has finished every frame that uses the buffer. Send the neighbour too:
    // the array already holds its value.
    patch('\t\t\t\tconst range = updateRanges[ i ];\n\n\t\t\t\tgl.bufferSubData( bufferType, range.start * array.BYTES_PER_ELEMENT,\n\t\t\t\t\tarray, range.start, range.count );',
      '\t\t\t\tconst range = updateRanges[ i ];\n\t\t\t\tconst word = array.BYTES_PER_ELEMENT < 4 ? 4 / array.BYTES_PER_ELEMENT - 1 : 0;\n\t\t\t\tconst start = range.start & ~ word;\n\t\t\t\tconst end = Math.min( array.length, ( range.start + range.count + word ) & ~ word );\n\n\t\t\t\tgl.bufferSubData( bufferType, start * array.BYTES_PER_ELEMENT,\n\t\t\t\t\tarray, start, end - start );',
      'whole-word partial buffer uploads');
    // Record the actual submitted ranges (including Metal alignment). No GL
    // method replacement, query or extra timing calls outside diagnostics.
    patch('function WebGLAttributes( gl ) {', 'function WebGLAttributes( gl ) {\n\tconst iwCanvas = gl.canvas;', 'attribute trace canvas');
    for (const [method, args, bytes] of [
      ['bufferData', 'bufferType, array, usage', 'size'],
      ['bufferSubData', 'bufferType, 0, array', 'array.byteLength'],
      ['bufferSubData', 'bufferType, start * array.BYTES_PER_ELEMENT,\n\t\t\t\t\tarray, start, end - start', '(end - start) * array.BYTES_PER_ELEMENT'],
    ]) {
      const call = `gl.${method}( ${args} );`;
      patch(call, `{
        const trace = iwCanvas?.__nativeGpuWatch?.trace;
        const at = trace?.timing ? trace.now() : null;
        ${call}
        trace?.upload('${method}', ${bytes}, at);
      }`, 'record ' + method + ' bytes');
    }
    patch('webglTextures[ textureCacheKey ].usedTimes ++;', `_gl.canvas?.__nativeGpuWatch?.trace?.texture(webglTextures[ textureCacheKey ].texture, texture.id, forceUpload ? 'register' : 'reuse');
      webglTextures[ textureCacheKey ].usedTimes ++;`, 'observe texture allocations and shared sources');
    patch('_gl.deleteTexture( textureProperties.__webglTexture );', `_gl.deleteTexture( textureProperties.__webglTexture );
      _gl.canvas?.__nativeGpuWatch?.trace?.texture(textureProperties.__webglTexture, texture.id, 'dispose');`, 'observe texture disposal');
    // Both the full source and the partial update path live in WebGLTextures.
    // The two mipmap upload sites have identical arguments.
    let sites = 0;
    code = code.replace(/state\.texSubImage2D\( _gl\.TEXTURE_2D, [^;\n]+ \);/g, call => {
      const args = call.slice(call.indexOf('( ') + 2, -3).split(', ');
      const [w, h] = args.length === 9 ? args.slice(4, 6) : [args[6] + '.width', args[6] + '.height'];
      sites++;
      return `{
        const trace = _gl.canvas?.__nativeGpuWatch?.trace;
        const at = trace?.timing ? trace.now() : null;
        ${call}
        trace?.textureUpload(texture.id, ${w}, ${h}, glFormat, glType, at);
      }`;
    });
    if (sites !== 6) throw Error('resource: unexpected Three texSubImage2D sites ' + sites);
    // At the true last use, before Three switches to another framebuffer.
    // The native ShadowCache transaction alone authorizes this experiment.
    patch('function WebGLShadowMap( renderer, objects, capabilities ) {',
      discardNativeShadowColor.toString() + '\n\nfunction WebGLShadowMap( renderer, objects, capabilities ) {', 'shadow color discard helper');
    patch('\t\t\t// do blur pass for VSM',
      '\t\t\tif ( renderer._iwNativeShadowColorDiscard === true && lights.length === 1 && light.isDirectionalLight === true && this.type === PCFShadowMap && ( shadow.map.texture.format === RedFormat || shadow.map.texture.format === RGBAFormat ) && discardNativeShadowColor( renderer, shadow.map, true ) ) {\n\t\t\t\trenderer._nativeShadowColorDiscards = ( renderer._nativeShadowColorDiscards || 0 ) + 1;\n\t\t\t}\n\n\t\t\t// do blur pass for VSM',
      'last use of unused PCF shadow color');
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
   if(!G.level?.native || scene!==G.scene || sm.type!==THREE.PCFShadowMap)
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

// Build-only text for BufferGeometryUtils.js. Three identifies a vertex by a
// string of its rounded components, 150 MB of short-lived text per match load.
// This compares the same rounded numbers instead: the first vertex of each
// group, the order and every copied value are the same. Anything but plain
// numeric attributes returns null and keeps Three's own loop.
function mergePlainVertices(geometry, tolerance, BufferAttribute, BufferGeometry) {
  const names = Object.keys(geometry.attributes), indices = geometry.getIndex();
  const plain = a => a.getX === BufferAttribute.prototype.getX && a.normalized === false && a.itemSize >= 1 && a.itemSize <= 4;
  if (Object.keys(geometry.morphAttributes).length || (indices && !plain(indices)) || !geometry.attributes.position ||
    !names.every(name => plain(geometry.attributes[name]))) return null;
  const vertexCount = indices ? indices.count : geometry.attributes.position.count;
  const multiplier = Math.pow(10, Math.log10(1 / tolerance)), additive = tolerance * 0.5 * multiplier;
  const arrays = names.map(name => geometry.attributes[name].array), sizes = names.map(name => geometry.attributes[name].itemSize);
  const width = sizes.reduce((n, size) => n + size, 0), key = new Float64Array(width);
  let slots = 16;
  while (slots < vertexCount * 2) slots *= 2;
  const table = new Int32Array(slots).fill(-1), newIndices = [];
  let first = new Int32Array(1024), next = 0; // the source vertex each new vertex was taken from
  const same = (source) => {
    for (let j = 0, at = 0; j < arrays.length; j++) for (let k = 0, size = sizes[j]; k < size; k++, at++) {
      const v = Math.trunc(arrays[j][source * size + k] * multiplier + additive);
      if (v !== key[at] && (v === v || key[at] === key[at])) return false;
    }
    return true;
  };
  for (let i = 0; i < vertexCount; i++) {
    const index = indices ? indices.array[i] : i;
    let hash = 0;
    for (let j = 0, at = 0; j < arrays.length; j++) for (let k = 0, size = sizes[j]; k < size; k++, at++) {
      const v = key[at] = Math.trunc(arrays[j][index * size + k] * multiplier + additive);
      hash = Math.imul(hash ^ v, 0x9e3779b1); hash ^= hash >>> 15;
    }
    let slot = hash & (slots - 1);
    while (table[slot] >= 0 && !same(first[table[slot]])) slot = (slot + 1) & (slots - 1);
    if (table[slot] < 0) {
      if (next === first.length) { const more = new Int32Array(next * 2); more.set(first); first = more; }
      first[next] = index;
      table[slot] = next++;
    }
    newIndices.push(table[slot]);
  }
  // Everything clone() keeps, without copying the arrays replaced below and
  // without building a second default sphere or tube only to empty it.
  const result = Reflect.construct(BufferGeometry, [], geometry.constructor);
  result.type = geometry.type;
  result.copy(Object.create(geometry, { attributes: { value: {} }, index: { value: null } }));
  names.forEach((name, j) => {
    const source = arrays[j], size = sizes[j], array = new source.constructor(next * size), attribute = geometry.attributes[name];
    for (let v = 0; v < next; v++) for (let k = 0; k < size; k++) array[v * size + k] = source[first[v] * size + k];
    result.setAttribute(name, new attribute.constructor(array, size, false));
  });
  result.setIndex(newIndices);
  return result;
}
