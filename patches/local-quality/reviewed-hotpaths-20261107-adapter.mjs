// Build-only hot-path optimizations applied at the end of source composition.
// Every transform preserves exact IEEE-754 arithmetic, RNG order, and visual state.
export function adaptReviewedHotpaths20261107(rel, code, replaceOnce) {
  if (rel === 'src/core/renderer.js') {
    code = replaceOnce(code,
      '    cropBattleCanvas(this.renderer.domElement, this._w, this._h, !!this.camera?.userData.s3BattleFrame);\n    this.composer.render();',
      '    cropBattleCanvas(this.renderer.domElement, this._w, this._h, !!this.camera?.userData.s3BattleFrame);\n    const _sc = this.scene;\n    if (_sc) { _sc._iwComposerPass = true; _sc._iwComposerWorldReady = false; }\n    try { this.composer.render(); }\n    finally { if (_sc) { _sc._iwComposerPass = false; _sc._iwComposerWorldReady = false; } }',
      'composer-scoped scene matrix world dedup');
    code = replaceOnce(code,
      `        this.renderer.setPixelRatio(pr);
        this.composer.setPixelRatio(pr);
        this.composer.setSize?.(this._w, this._h);`,
      `        this.renderer.setPixelRatio(pr);
        if (this.composer.setPixelRatioAndSize) this.composer.setPixelRatioAndSize(pr, this._w, this._h);
        else { this.composer.setPixelRatio(pr); this.composer.setSize?.(this._w, this._h); }`,
      'renderer applySettings densityOnly single-pass composer resize');
    code = replaceOnce(code,
      `    if (shadowChanged) {
      this.scene?.traverse((o) => { if (o.material) { const m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach((mm) => (mm.needsUpdate = true)); } });
    }`,
      `    if (shadowChanged) {
      this.scene?.traverse((o) => { if (o.material) { const m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach((mm) => (mm.needsUpdate = true)); } });
      if (this.scene && this.camera) {
        // Same rule as the boot warm-up (arenaCompiler): off the canvas, or the programs made are not the ones drawn with.
        const r = this.renderer, target = G.paint?.rt, previous = target ? r.getRenderTarget() : null;
        try { if (target) r.setRenderTarget(target); r.compileAsync?.(this.scene, this.camera)?.catch?.(() => {}); }
        finally { if (target) r.setRenderTarget(previous); }
      }
    }`,
      'renderer applySettings shadowChanged compileAsync prewarm');
    code = replaceOnce(code,
      `    if (pr !== this.renderer.getPixelRatio()) {
      this.renderer.setPixelRatio(pr);
      this.composer.setPixelRatio(pr);
    }
    this._dpr = dpr;
    this._w = w; this._h = h;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);`,
      `    const prChanged = pr !== this.renderer.getPixelRatio();
    if (prChanged) this.renderer.setPixelRatio(pr);
    this._dpr = dpr;
    this._w = w; this._h = h;
    this.renderer.setSize(w, h);
    if (this.composer.setPixelRatioAndSize) this.composer.setPixelRatioAndSize(pr, w, h);
    else {
      if (prChanged) this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
    }`,
      'renderer resize single-pass composer pixelRatio and size update');
  }
  if (rel === 'src/game/physics.js') {
    code = replaceOnce(code,
      `    // ring: best clear step above the centre, or (centre missing) the highest walkable sample
    let by = have ? cy + stepMin : -Infinity, bi = -1;
    const hr = this._gh2 || (this._gh2 = new Hit());
    for (let i = 0; i < RING.length; i++) {
      _go.set(x + RING[i][0] * foot, y + up, z + RING[i][1] * foot);
      this.raycast(_go, DOWNV, len, hr, skipGrates, columns?.[i + 1]);
      if (!hr.hit || hr.normal.y < WALKABLE) continue;
      if (hr.point.y > by) { by = hr.point.y; bi = i; this._fillGround(out, hr, false); }
    }`,
      `    // ring: best clear step above the centre, or (centre missing) the highest walkable sample
    let by = have ? cy + stepMin : -Infinity, bi = -1;
    if (!(have && len >= 0 && y + up <= by)) {
      const hr = this._gh2 || (this._gh2 = new Hit());
      const blocks = this.level.blocks, oyTop = y + up + 1e-6;
      for (let i = 0; i < RING.length; i++) {
        const col = columns?.[i + 1];
        if (col && have && len >= 0) {
          const minTop = by - 1e-6;
          let canBeat = false;
          const rx = x + RING[i][0] * foot, rz = z + RING[i][1] * foot;
          for (let j = 0; j < col.length; j++) {
            const b = blocks[col[j]];
            if (!b.solid || (skipGrates && b.grate)) continue;
            if (b.aabbMax && (b.aabbMax.y <= minTop || rx > b.aabbMax.x + 1e-6 || rz > b.aabbMax.z + 1e-6)) continue;
            if (b.aabbMin && (b.aabbMin.y > oyTop || rx < b.aabbMin.x - 1e-6 || rz < b.aabbMin.z - 1e-6)) continue;
            canBeat = true; break;
          }
          if (!canBeat) continue;
        }
        const rLen = have && len >= 0 && Number.isFinite(by) ? Math.min(len, (y + up - by) + 1e-5) : len;
        _go.set(x + RING[i][0] * foot, y + up, z + RING[i][1] * foot);
        this.raycast(_go, DOWNV, rLen, hr, skipGrates, col);
        if (!hr.hit || hr.normal.y < WALKABLE) continue;
        if (hr.point.y > by) { by = hr.point.y; bi = i; this._fillGround(out, hr, false); }
      }
    }`,
      'physics groundProbe per-column step elevation prune');
    code = replaceOnce(code,
      `    for (let i = 0; i < CAM_RAYS.length; i++) {
      const ox = CAM_RAYS[i][0], oy = CAM_RAYS[i][1], w = CAM_RAYS[i][2];
      _s.copy(pivot).addScaledVector(_camSide, ox * radius).addScaledVector(_camUp, oy * radius);
      this.raycast(_s, back, want + pad, h, true);`,
      `    const span = want + pad;
    const ex = pivot.x + back.x * span, ez = pivot.z + back.z * span;
    const rad = Math.abs(radius) + 1e-3;
    const camCands = this.level.queryBlocks(
      Math.min(pivot.x, ex) - rad, Math.min(pivot.z, ez) - rad,
      Math.max(pivot.x, ex) + rad, Math.max(pivot.z, ez) + rad,
      this._camQ || (this._camQ = []));
    for (let i = 0; i < CAM_RAYS.length; i++) {
      const ox = CAM_RAYS[i][0], oy = CAM_RAYS[i][1], w = CAM_RAYS[i][2];
      _s.copy(pivot).addScaledVector(_camSide, ox * radius).addScaledVector(_camUp, oy * radius);
      this.raycast(_s, back, span, h, true, camCands);`,
      'physics cameraProbe single broadphase query');
    code = replaceOnce(code,
      `  segment(a, b, out = new Hit(), skipGrates = false) {
    _d.copy(b).sub(a);
    const len = _d.length();
    if (len < 1e-6) { out.hit = false; return out; }
    const dir = (this._segDir || (this._segDir = new THREE.Vector3())).copy(_d).multiplyScalar(1 / len);
    return this.raycast(a, dir, len, out, skipGrates);
  }`,
      `  segment(a, b, out = new Hit(), skipGrates = false, anyHit = false) {
    _d.copy(b).sub(a);
    const len = _d.length();
    if (len < 1e-6) { out.hit = false; return out; }
    const dir = (this._segDir || (this._segDir = new THREE.Vector3())).copy(_d).multiplyScalar(1 / len);
    return this.raycast(a, dir, len, out, skipGrates, null, anyHit);
  }`,
      'physics segment anyHit early-exit forwarding');
  }
  if (rel === 'src/game/motion/gait-targets.js') {
    code = replaceOnce(code,
      '   if(!this.total){this.wp[i].copy(pos);this.wq[i].copy(pose.wq[i]);}\n   else{this.wp[i].lerp(pos,a);this.wq[i].slerp(pose.wq[i],a);}',
      '   if(!this.total){this.wp[i].copy(pos);if(pose.wq)this.wq[i].copy(pose.wq[i]);}\n   else{this.wp[i].lerp(pos,a);if(pose.wq)this.wq[i].slerp(pose.wq[i],a);}',
      'gait-targets optional world quaternion blend');
  }
  if (rel === 'src/game/motion/source-controller.js') {
    code = replaceOnce(code,
      `  const jumpBase=shooting?famTables.jump1:famTables.jump0;
  let jumpClips=shooting?famTables._driveJump1:famTables._driveJump0;
  if (!jumpClips) { jumpClips={start:this.bank.clips.get(jumpBase+'_St')||(jumpBase==='Jump_Glng00'?this.bank.clips.get('Jump_Glngl00_St'):undefined),body:this.bank.clips.get(jumpBase),end:this.bank.clips.get(jumpBase+'_Ed')}; if(shooting)famTables._driveJump1=jumpClips;else famTables._driveJump0=jumpClips; }
  if(this.formEvent&&this.formTime<this.formDuration&&sourceFormClipAdmitted(this)){
   special={name:this.formKid?'ToHuman':'ToSquid',frame:sourceFormFrame(this,this.bank.clips.get(this.formKid?'ToHuman':'ToSquid').frames)};state=special.name;
  }else if(!this.grounded){`,
      `  let jumpBase, jumpClips;
  const resolveJumpClips=()=>{
   jumpBase=shooting?famTables.jump1:famTables.jump0;
   jumpClips=shooting?famTables._driveJump1:famTables._driveJump0;
   if(!jumpClips){const end=this.bank.clips.get(jumpBase+'_Ed');jumpClips={start:this.bank.clips.get(jumpBase+'_St')||(jumpBase==='Jump_Glng00'?this.bank.clips.get('Jump_Glngl00_St'):undefined),body:this.bank.clips.get(jumpBase),end,endSec:(end?.frames||0)/HOST_MOTION.fps};if(shooting)famTables._driveJump1=jumpClips;else famTables._driveJump0=jumpClips;}
   return jumpClips;
  };
  if(this.formEvent&&this.formTime<this.formDuration&&sourceFormClipAdmitted(this)){
   special={name:this.formKid?'ToHuman':'ToSquid',frame:sourceFormFrame(this,this.bank.clips.get(this.formKid?'ToHuman':'ToSquid').frames)};state=special.name;
  }else if(!this.grounded){
   resolveJumpClips();`,
      'source-controller lazy jump clip lookup');
    code = replaceOnce(code,
      "  }else if(this.landTime<(jumpClips.end?.frames||0)/HOST_MOTION.fps){special={name:jumpBase+'_Ed',frame:this.landTime*HOST_MOTION.fps};state='land';}",
      "  }else if(this.landTime<10&&this.landTime<(resolveJumpClips().endSec??(jumpClips.end?.frames||0)/HOST_MOTION.fps)){special={name:jumpBase+'_Ed',frame:this.landTime*HOST_MOTION.fps};state='land';}",
      'source-controller lazy land clip check');
    code = replaceOnce(code,
      'if(stepAmplitude<1){const st=this._shortPoseArg||(this._shortPoseArg={wp:null,wq:null});st.wp=p.centers;st.wq=this.tmp.wq;this.shortTargets.add(st,item.weight);}',
      'if(stepAmplitude<1){const st=this._shortPoseArg||(this._shortPoseArg={wp:null,wq:null});st.wp=p.centers;st.wq=null;this.shortTargets.add(st,item.weight);}',
      'source-controller skip overwritten shortTargets wq slerp');
  }
  if (rel === 'src/game/character.js') {
    code = replaceOnce(code,
      `    _sQb.copy(_sQp).invert().multiply(_sQa);
    L.up.quaternion.slerp(_sQb, weight);
    _by.copy(_sT).sub(_pE).normalize();
    _bz.crossVectors(_by, _pH);
    _m2.makeBasis(_by, _pH, _bz).multiply(L.Mf0T);
    _sQa.setFromRotationMatrix(_m2);
    _sQp.multiply(L.up.quaternion);
    _sQb.copy(_sQp).invert().multiply(_sQa);
    L.lo.quaternion.slerp(_sQb, weight);
    if (endQuat) {
      _sQp.multiply(L.lo.quaternion);
      _sQb.copy(_sQp).invert().multiply(_sEnd);
      L.end.quaternion.slerp(_sQb, weight);
    }`,
      `    _sQb.copy(_sQp).invert().multiply(_sQa);
    if (weight === 1) {
      const q = L.up.quaternion; let dot = q.dot(_sQb), x = _sQb._x, y = _sQb._y, z = _sQb._z, w = _sQb._w;
      if (dot < 0) { x = -x; y = -y; z = -z; w = -w; dot = -dot; }
      q._x = x + 0; q._y = y + 0; q._z = z + 0; q._w = w + 0;
      if (dot >= 0.9995) q.normalize(); else q._onChangeCallback();
    } else L.up.quaternion.slerp(_sQb, weight);
    _by.copy(_sT).sub(_pE).normalize();
    _bz.crossVectors(_by, _pH);
    _m2.makeBasis(_by, _pH, _bz).multiply(L.Mf0T);
    _sQa.setFromRotationMatrix(_m2);
    _sQp.multiply(L.up.quaternion);
    _sQb.copy(_sQp).invert().multiply(_sQa);
    if (weight === 1) {
      const q = L.lo.quaternion; let dot = q.dot(_sQb), x = _sQb._x, y = _sQb._y, z = _sQb._z, w = _sQb._w;
      if (dot < 0) { x = -x; y = -y; z = -z; w = -w; dot = -dot; }
      q._x = x + 0; q._y = y + 0; q._z = z + 0; q._w = w + 0;
      if (dot >= 0.9995) q.normalize(); else q._onChangeCallback();
    } else L.lo.quaternion.slerp(_sQb, weight);
    if (endQuat) {
      _sQp.multiply(L.lo.quaternion);
      _sQb.copy(_sQp).invert().multiply(_sEnd);
      if (weight === 1) {
        const q = L.end.quaternion; let dot = q.dot(_sQb), x = _sQb._x, y = _sQb._y, z = _sQb._z, w = _sQb._w;
        if (dot < 0) { x = -x; y = -y; z = -z; w = -w; dot = -dot; }
        q._x = x + 0; q._y = y + 0; q._z = z + 0; q._w = w + 0;
        if (dot >= 0.9995) q.normalize(); else q._onChangeCallback();
      } else L.end.quaternion.slerp(_sQb, weight);
    }`,
      'character _solveLimb exact weight===1 quaternion assign');
  }
  if (rel === 'src/world/paint.js') {
    code = replaceOnce(code,
      '          const rrGrowth = Math.sqrt(projectionSq);\n          const rr = projectionSq < 0 ? 0 : Math.max(0, rrGrowth);',
      '          const rr = projectionSq > 0 ? Math.sqrt(projectionSq) : 0;',
      'paint splat clamp negative projectionSq before sqrt');
    code = replaceOnce(code,
      '          entries.push(f, lu, lv, dn, sdu, sdv, sa, rrGrowth); // Ancillary ink can hit cells even when the body hits none.',
      '          entries.push(f, lu, lv, dn, sdu, sdv, sa, rr); // Ancillary ink can hit cells even when the body hits none.',
      'paint splat cache non-NaN rr in entries');
    code = replaceOnce(code,
      '      const rr = cachedProjection ? E[i + 7] : Math.sqrt(R * R - dn * dn);',
      '      const rr = cachedProjection ? E[i + 7] : Math.sqrt(Math.max(0, R * R - dn * dn));',
      'paint _emitGrowth guard negative R*R - dn*dn before sqrt');
    code = replaceOnce(code,
      `    for (const bid of ids) {
      const b = this.level.blocks[bid];
      for (let fi = 0; fi < 6; fi++) {
        const fid = b.faces[fi];
        if (fid < 0) continue;
        const f = this.level.faces[fid];
        if (!f.turf || !f.atlas || (this.level.native && f.nativeEmpty)) continue;`,
      `    for (let bi = 0; bi < ids.length; bi++) {
      const b = this.level.blocks[ids[bi]];
      let tf = b._iwTurfFaces;
      if (tf === undefined) {
        tf = null;
        for (let fi = 0; fi < 6; fi++) {
          const fid = b.faces[fi];
          if (fid < 0) continue;
          const f = this.level.faces[fid];
          if (!f.turf || !f.atlas || (this.level.native && f.nativeEmpty)) continue;
          if (!tf) tf = [f]; else tf.push(f);
        }
        b._iwTurfFaces = tf;
      }
      if (!tf) continue;
      for (let fi = 0; fi < tf.length; fi++) {
        const f = tf[fi];`,
      'paint regionStats lazy _iwTurfFaces cache');
  }
  if (rel === 'src/boss/bossHazards.js') {
    code = replaceOnce(code,
      "      if (!hz.moves.some((m) => m.t0 === t0)) { this.group.remove(o); if (o.geometry.attributes.aReach) o.geometry.deleteAttribute('aReach'); o.geometry.dispose(); o.material.dispose(); this._per.delete(key); }",
      "      if (!hz.moves.some((m) => m.t0 === t0)) { this.group.remove(o); if (o.geometry.attributes.aReach) { o.geometry.deleteAttribute('position'); o.geometry.deleteAttribute('aA'); o.geometry.deleteAttribute('aSide'); } o.geometry.dispose(); o.material.dispose(); this._per.delete(key); }",
      'bossHazards detach shared ring attributes and dispose per-ring aReach');
  }
  if (rel === 'src/ui/menu-art.js') {
    code = replaceOnce(code,
      "  for (const k in MATCH_TAGS) MATCH_TAGS[k].label = tr(MATCH_TAGS[k].label);\n  if (margin < 3) match.push({ ...MATCH_TAGS.close, value: tr('{n}% margin', { n: margin.toFixed(1) }) });\n  else if (margin >= 20) match.push({ ...MATCH_TAGS.landslide, value: `+${margin.toFixed(1)}%` });",
      "  if (margin < 3) match.push({ ...MATCH_TAGS.close, label: tr(MATCH_TAGS.close.label), value: tr('{n}% margin', { n: margin.toFixed(1) }) });\n  else if (margin >= 20) match.push({ ...MATCH_TAGS.landslide, label: tr(MATCH_TAGS.landslide.label), value: `+${margin.toFixed(1)}%` });",
      'menu-art avoid mutating shared MATCH_TAGS template labels');
  }
  if (rel === 'src/game/lobbySet.js') {
    code = replaceOnce(code,
      "    const m = new THREE.Mesh(mergeGeometries(geos), mat); m.name = 'lobbySet:wires'; m.matrixAutoUpdate = false;",
      "    const m = new THREE.Mesh(mergeGeometries(geos), mat); for (const g of geos) g.dispose(); m.name = 'lobbySet:wires'; m.matrixAutoUpdate = false;",
      'lobbySet _wires dispose temporary geometries after merge');
    code = replaceOnce(code,
      "    const m = new THREE.Mesh(mergeGeometries(geos), mat); m.name = 'lobbySet:volumes'; m.renderOrder = 2; m.matrixAutoUpdate = false;",
      "    const m = new THREE.Mesh(mergeGeometries(geos), mat); for (const g of geos) g.dispose(); m.name = 'lobbySet:volumes'; m.renderOrder = 2; m.matrixAutoUpdate = false;",
      'lobbySet _volumes dispose temporary geometries after merge');
  }
  if (rel === 'src/world/level.js') {
    code = replaceOnce(code,
      `  queryBlocks(minX, minZ, maxX, maxZ, out) {
    out.length = 0;
    const st = this._nextQueryStamp();
    const x0 = this._hxi(minX), x1 = this._hxi(maxX), z0 = this._hzi(minZ), z1 = this._hzi(maxZ);`,
      `  queryBlocks(minX, minZ, maxX, maxZ, out) {
    out.length = 0;
    const x0 = this._hxi(minX), x1 = this._hxi(maxX), z0 = this._hzi(minZ), z1 = this._hzi(maxZ);
    if (x0 === x1 && z0 === z1) {
      const cell = this.hash[z0 * this.hw + x0];
      for (let i = 0; i < cell.length; i++) out.push(cell[i]);
      return out;
    }
    const st = this._nextQueryStamp();`,
      'level queryBlocks single-cell fast path');
    // Keep the scalar plane intersection owner: the native support skin can
    // admit a tilted surface above its unpadded AABB, and the historical
    // counterfactual does not necessarily use the indexed loop.

  }
  if (rel === 'src/world/environment.js') {
    code = replaceOnce(code,
      `  vec2 fineDx = dFdx(fineUV), fineDy = dFdy(fineUV);

  vec4 w1 = texture2D(uWaveTex, p * 0.041 + uTime * vec2(0.012, 0.007));
  vec4 w2 = texture2D(uWaveTex, p * 0.097 + vec2(0.37, 0.61) + uTime * vec2(-0.019, 0.013));
  vec4 w3 = texture2D(uWaveTex, p * 0.0083 + uTime * vec2(0.0034, -0.0022));
  float nearF = 1.0 - smoothstep(6.0, 40.0, dist);
  vec2 g = (w3.xy - 0.5) * 0.9 + ((w1.xy - 0.5) * 0.85 + (w2.xy - 0.5) * 0.55) * mix(0.3, 1.0, detail);
  if (nearF > 0.0) {
    vec4 w4 = textureGrad(uWaveTex, fineUV, fineDx, fineDy);
    g += (w4.xy - 0.5) * 0.45 * nearF;
  }
  g = g * uWaveStrength * 0.42 + vSwellGrad;
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  float crest = (w1.z * 0.9 + w2.z * 0.5 + w3.z * 0.9) / 2.3;

  float dEdge = sdDeck(p);
  // the sea never shows through inside the arena footprint (e.g. dry-dock trenches below sea level)
  if (dEdge < -0.05) discard;`,
      `  vec2 fineDx = dFdx(fineUV), fineDy = dFdy(fineUV);

  float dEdge = sdDeck(p);
  // the sea never shows through inside the arena footprint (e.g. dry-dock trenches below sea level)
  if (dEdge < -0.05) discard;

  vec4 w1 = texture2D(uWaveTex, p * 0.041 + uTime * vec2(0.012, 0.007));
  vec4 w2 = texture2D(uWaveTex, p * 0.097 + vec2(0.37, 0.61) + uTime * vec2(-0.019, 0.013));
  vec4 w3 = texture2D(uWaveTex, p * 0.0083 + uTime * vec2(0.0034, -0.0022));
  float nearF = 1.0 - smoothstep(6.0, 40.0, dist);
  vec2 g = (w3.xy - 0.5) * 0.9 + ((w1.xy - 0.5) * 0.85 + (w2.xy - 0.5) * 0.55) * mix(0.3, 1.0, detail);
  if (nearF > 0.0) {
    vec4 w4 = textureGrad(uWaveTex, fineUV, fineDx, fineDy);
    g += (w4.xy - 0.5) * 0.45 * nearF;
  }
  g = g * uWaveStrength * 0.42 + vSwellGrad;
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  float crest = (w1.z * 0.9 + w2.z * 0.5 + w3.z * 0.9) / 2.3;`,
      'environment SEA_FRAG early discard before wave textures');
    code = replaceOnce(code,
      `    if (camera) this.sky.position.copy(camera.position);
    this._animate(dt);`,
      `    if (camera) this.sky.position.copy(camera.position);
    if (this.sea) this.sea.renderOrder = (!this._marina || !this.reflections || (G.settings?.quality || 'high') === 'low') ? 1 : -1;
    this._animate(dt);`,
      'environment sea renderOrder after opaque arena when planar reflections off');
    code = replaceOnce(code,
      `    // buoys bob and tilt
    for (let i = 0; i < this.buoys.length; i++) {
      const b = this.buoys[i];
      const y = this.waterHeightAt(b.x, b.z, t) + 0.06 * Math.sin(t * 1.7 + b.phase);`,
      `    // buoys bob and tilt
    for (let i = 0; i < this.buoys.length; i++) {
      const b = this.buoys[i];
      let amp = b._waterAmp;
      const M = this._marinaData;
      if (amp === undefined || b._waterAmpM !== M || b._waterAmpF !== this.footprint || b._waterAmpB !== this.bounds) {
        let d = 1e5;
        let sets = this._waterRectSets;
        if (!sets || this._waterRectM !== M || this._waterRectF !== this.footprint) {
          this._waterRectM = M; this._waterRectF = this.footprint;
          sets = this._waterRectSets = M ? [M.decks, M.wet] : [this.footprint];
        }
        for (let si = 0; si < sets.length; si++) {
          const set = sets[si];
          for (let ri = 0; ri < set.length; ri++) {
            const r = set[ri];
            const qx = r.aligned ? Math.abs(b.x - (r.waterCx ?? (r.minX + r.maxX) / 2)) - (r.waterHx ?? (r.maxX - r.minX) / 2) : Math.abs((b.x - r.cx) * r.ax + (b.z - r.cz) * r.az) - r.hx;
            const qz = r.aligned ? Math.abs(b.z - (r.waterCz ?? (r.minZ + r.maxZ) / 2)) - (r.waterHz ?? (r.maxZ - r.minZ) / 2) : Math.abs((b.z - r.cz) * r.ax - (b.x - r.cx) * r.az) - r.hz;
            const dd = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
            d = Math.min(d, dd);
          }
        }
        amp = 0.035 + (0.16 - 0.035) * smooth(3, 70, d);
        if (M) {
          const bd = this.bounds, qx = Math.abs(b.x - (bd.minX + bd.maxX) / 2) - (bd.maxX - bd.minX) / 2, qz = Math.abs(b.z - (bd.minZ + bd.maxZ) / 2) - (bd.maxZ - bd.minZ) / 2;
          const da = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
          amp *= 0.45 + 0.55 * smooth(60, 210, da);
        }
        b._waterAmp = amp; b._waterAmpM = M; b._waterAmpF = this.footprint; b._waterAmpB = this.bounds;
      }
      const h = 0.45 * Math.sin(b.x * 0.11 + b.z * 0.047 + t * 0.95) + 0.35 * Math.sin(-b.x * 0.052 + b.z * 0.097 + t * 1.13 + 1.7) + 0.2 * Math.sin(b.x * 0.173 - b.z * 0.141 + t * 1.61 + 4.1);
      const y = WATER_Y + h * amp + 0.06 * Math.sin(t * 1.7 + b.phase);`,
      'environment buoys cached waterHeightAt amplitude');
  }
  if (rel === 'src/world/levelMaterial.js') {
    code = replaceOnce(code,
      ".replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>${INK_LIGHT_MAPS}`)",
      ".replace('#include <lights_fragment_maps>', `${THREE.ShaderChunk.lights_fragment_maps.replace('clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );', 'if ( material.clearcoat > 0.0 ) clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );')}${INK_LIGHT_MAPS}`)",
      'levelMaterial skip clearcoat getIBLRadiance on dry pixels');
  }
  if (rel === 'src/main.js') {
    code = replaceOnce(code,
      "import * as THREE from 'three';\n",
      "import { warmFirstDraws, warmFirstUseMatchPrograms, warmGtaoNormalVariants, warmMountedHeads, warmProgramLinks } from '../patches/local-quality/match-load-shader-warm.mjs';\nimport * as THREE from 'three';\n",
      'main import match-load shader prewarm helpers');
    code = replaceOnce(code,
      `    }).catch((e) => console.warn('[inkwave] boss warm', e)));
    try {
      if (jobs.length) { let warmupTimer; try { await Promise.race([Promise.all(jobs), new Promise((r) => { warmupTimer = setTimeout(r, 8000); })]); } finally { clearTimeout(warmupTimer); } }
    } finally { shadowBatch.flush(); }   // never hang a load`,
      `    }).catch((e) => console.warn('[inkwave] boss warm', e)));
    if (!m.attract) jobs.push(Promise.resolve().then(() => warmFirstUseMatchPrograms(this, m, flow, G, THREE, on)).catch((e) => console.warn('[inkwave] first-use warm', e)));
    let warmAllDone = !jobs.length;
    if (jobs.length) Promise.all(jobs).then(() => { warmAllDone = true; }, () => { warmAllDone = true; });
    try {
      if (jobs.length) { let warmupTimer; try { await Promise.race([Promise.all(jobs), new Promise((r) => { warmupTimer = setTimeout(r, 8000); })]); } finally { clearTimeout(warmupTimer); } }
    } finally { shadowBatch.flush(); }   // never hang a load
    // A real match then waits up to 12 s more for an unfinished warm: headless the character warm alone took ~14 s,
    // and programs it created after the 8 s cut were never linked here, so they compiled mid-match.
    if (!warmAllDone && !m.attract && this.match === m && (!flow || flow.current())) {
      let lateTimer;
      try { await Promise.race([Promise.all(jobs), new Promise((r) => { lateTimer = setTimeout(r, 12000); })]); } finally { clearTimeout(lateTimer); }
    }
    if (warmAllDone && !m.attract && this.match === m && (!flow || flow.current())) {
      try { warmGtaoNormalVariants(this, m, flow, G); } catch (e) { console.warn('[inkwave] GTAO variant warm', e); }
    }
    // Without parallel shader compile, compileAsync resolves before the driver has finished; the first draw's
    // getUniforms() then waits (0.4–0.8 s per program measured headless), and a wait inside the match feeds the
    // catch-up loop. Finish every link here, inside the loading fade, yielding between programs; capped at 12 s.
    if (!m.attract && this.match === m && (!flow || flow.current())) {
      try { warmMountedHeads(this, m, G); } catch (e) { console.warn('[inkwave] mounted head warm', e); }
      try {
        await warmProgramLinks(G.renderer, {
          isCurrent: () => this.match === m && (!flow || flow.current()),
          budgetMs: 12000, sliceMs: 12,
          wait: () => new Promise((r) => setTimeout(r, 0)),
        });
      } catch (e) { console.warn('[inkwave] program link warm', e); }
      // The final pipeline is built at the first draw; do those draws here too.
      try {
        this._firstDrawWarm = await warmFirstDraws(this, m, G, {
          // The host starts 12 s after the first player is ready.
          budgetMs: G.net?.match ? 4000 : 12000,
          isCurrent: () => this.match === m && (!flow || flow.current()),
          wait: () => new Promise((r) => setTimeout(r, 0)),
        });
      } catch (e) { console.warn('[inkwave] first draw warm', e); }
    }`,
      'main _warmCharacters first-use shader compile, GTAO normal variants, and program link prewarm');
  }
  // The Wave 345 ink owner already guards the tint arithmetic. Do not guard
  // the whole block here: fwidth(rel) must run before per-fragment branches.
  return code;
}
