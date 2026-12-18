// Pure build-time adapter. Caller supplies the repository's fail-closed anchor
// verifier. No code outside the main-projectile paths is replaced.
export function adaptWeaponsFidelity(code,replaceOnce) {
  const patch=(before,after,label)=>{code=replaceOnce(code,before,after,'weapons fidelity: '+label);};
  patch('const t = this.chargeT, curve = t < 0.2 ? t * 1.25 : 0.25 + (t - 0.2) * 0.9375;',
    'const curve = this.chargeT; // #961: one authoritative linear charge for pose, sound and release',
    'linear Charger charge presentation');
  patch('  constructor(scene) {\n    this.scene = scene;',
    '  constructor(scene) {\n    configureFidelityInkFlight(this, { profileFor, launchSpeed, correctInkAim, referenceReach });\n    this.scene = scene;',
    'Inject native InkFlight helpers once per Projectiles instance');
  patch('  _aimFrom(a, from, out) {\n    out.copy(a.aimPoint).sub(from);',
    '  _aimFrom(a, from, out, target = a.aimPoint) {\n    out.copy(target).sub(from);',
    'Dualies per-hand aim target');
  patch(`  _fireRound(a, w, spreadDeg, m, look, snd, sndVol, pitch) {\n    const dir = this._aimFrom(a, m, _dir);\n    const inkProfile = profileFor(w);\n    const inkSpeed = inkProfile ? launchSpeed(inkProfile, (a.weaponRunner?.charge || 0) * (w.chargeTime || 0)) : w.projSpeed;\n    if (inkProfile) correctInkAim(inkProfile, m, dir, a.aimPoint, inkSpeed, Math.min(w.range, referenceReach(inkProfile, (a.weaponRunner?.charge || 0) * (w.chargeTime || 0))));\n    else this._ballistic(m, dir, a.aimPoint, w.projSpeed, w.straightTime, 28, 0.8, w.range);`,
    `  _fireRound(a, w, spreadDeg, m, look, snd, sndVol, pitch, hand = null) {\n    const aimTarget = w.kind === 'dualies' && hand != null\n      ? fidelityDualiesAimTarget(this, a, m, hand)\n      : a.aimPoint;\n    const dir = this._aimFrom(a, m, _dir, aimTarget);\n    const dualiesLaunch = w.kind === 'dualies' && hand != null\n      ? fidelityDualiesLaunchPlan(this, a, w, m, aimTarget, dir)\n      : null;\n    const inkProfile = dualiesLaunch?.profile ?? profileFor(w);\n    const chargeSeconds = dualiesLaunch?.chargeSeconds ?? ((a.weaponRunner?.charge || 0) * (w.chargeTime || 0));\n    const inkSpeed = dualiesLaunch?.speed ?? (inkProfile ? launchSpeed(inkProfile, chargeSeconds) : w.projSpeed);\n    if (!dualiesLaunch && inkProfile) correctInkAim(inkProfile, m, dir, a.aimPoint, inkSpeed, Math.min(w.range, referenceReach(inkProfile, chargeSeconds)));\n    else if (!inkProfile) this._ballistic(m, dir, a.aimPoint, w.projSpeed, w.straightTime, 28, 0.8, w.range);`,
    'Dualies live fire and guide share the production launch plan');
  patch(`    const dir = this._fireRound(a, w, spreadDeg, m, hand ? LOOK_DUAL_L : LOOK_DUAL_R, 'shoot_dualies', 0.5, hand ? 1.05 : 0.97);`,
    `    const dir = this._fireRound(a, w, spreadDeg, m, hand ? LOOK_DUAL_L : LOOK_DUAL_R, 'shoot_dualies', 0.5, hand ? 1.05 : 0.97, hand);`,
    'native fireDualies hand index');
  patch(`      p.age += dt;
      p.prev.copy(p.pos);
      if (p.age > p.straight) p.vel.y -= p.grav * dt;
      if (p.drag) p.vel.multiplyScalar(1 - p.drag * dt * (p.age > p.straight ? 1 : 0));
      p.pos.addScaledVector(p.vel, dt);`,
    '      const fidelityWallDropDone = advanceFidelityWallDrop(this, p, dt);\n      if (fidelityWallDropDone === null) {\n      advanceFidelityProjectile(p, dt);\n      }','staged projectile integration');
  patch('      // actors\n      for (const e of G.actors) {',
    '      // Earliest enemy before the first solid obstruction.\n      for (const e of fidelityProjectileTargets(this, p)) {','collision chronology');
  patch('        if (e.team === p.team || !e.alive) continue;\n        const h = e.form === \'squid\' ? PLAYER.squidHeight : PLAYER.height;',
    '        // Membership, liveness and the per-family friendly pass-through window are solved in fidelityProjectileTargets.','team membership solved by fidelity solver');
  patch('        if (Math.abs(e.pos.x - p.pos.x) > 3 || Math.abs(e.pos.z - p.pos.z) > 3) continue;',
    '        // Swept broad phase was already checked by fidelityProjectileTargets.','swept broad phase');
  patch('          if (p.vol) { if (p.vol.hits.includes(e)) dmg = 0; else p.vol.hits.push(e); }',
    '          dmg = fidelityVolleyDamage(p, e, dmg);','volley maximum');
  patch("      this.applyHit(p.owner, e, w.splashDamage, p.wid || 'slosher');",
    '      applyFidelitySlosherSplash(this, p, e, w.splashDamage);','splash shares volley maximum');
  patch('          if (p.type === \'slosh\' && p.head) this._sloshSplash(p, _v, e);',
    '          if (p.type === \'slosh\' && p.head && e.team !== p.team) this._sloshSplash(p, _v, e);','ally-consumed slosh never splashes');
  patch('          if (dmg > 0) applyProjectileHit(this, p, e, dmg, _v);',
    '          if (dmg > 0) applyFidelityProjectileHit(this, p, e, dmg, _v);','roller damage envelope');
  patch('        const bh = G.boss.segHit(p.prev, p.pos, p.size * 0.6);',
    '        const bh = fidelityBossHit(this, p);','solid obstruction before boss');
  patch('        const hit = G.physics.segment(p.prev, p.pos, _hit, true);',
    '        const hit = fidelityWorldHit(this, p);','reuse terrain query');
  patch('          this._impact(p, hit);\n          dead = true;',
    '          if (beginFidelityWallDrop(this, p, hit)) return false;\n          this._impact(p, hit);\n          dead = true;','wall impact enters sourced wall-drop state');
  patch('      let dead = false;',
    '      let dead = fidelityWallDropDone === true;\n      if (fidelityWallDropDone === false) return false;','retained wall-drop lifecycle');
  patch('      if (!dead && p.age > p.life) {','      if (!dead && p.age + WEAPONS_FIDELITY_EPSILON >= p.life) {','exact lifetime boundary');
  patch('      p.vel.set(Math.sin(ang) * cu * sp, Math.sin(up) * sp, Math.cos(ang) * cu * sp);',
    '      p.vel.set(Math.sin(ang) * cu * sp, Math.sin(up) * sp, Math.cos(ang) * cu * sp);\n      configureFidelityFlick(p, a, w, i, ang, sp);','flick layers; retain random draw ordering');
  patch('        Physics.segmentCapsuleDist(p.prev, p.pos, hitBase(e), PLAYER.radius, h, _res);',
    '        // Continuous capsule entry was already solved by fidelityProjectileTargets.', 'remove sampled closest-point retest');
  patch('        if (_res.dist < PLAYER.radius * 0.95 + p.size) {',
    '        if (p.fidelityImpactActor === e) {', 'continuous actor entry');
  patch('          _v.copy(p.prev).lerp(p.pos, _res.t);',
    '          _v.copy(p.prev).lerp(p.pos, p.fidelityImpactT);', 'true impact point');
  patch('      if (p.delay > 0) { p.delay -= dt; if (p.delay > 0) continue; }   // poured waves: later globs leave a beat later',
    '      const elapsed = Math.max(0, dt - Math.max(0, p.delay || 0));\n      p.delay = Math.max(0, (p.delay || 0) - dt);\n      if (elapsed <= 1e-10) continue;', 'delayed projectile active fraction');
  patch('try { if (this._step(p, dt))', 'try { if (this._step(p, elapsed))', 'delayed movement duration');
  patch('      if (!dead && p.trailEvery) {','      if (!dead && !p.ghost && p.trailEvery) {','ghost trails never score paint');
  patch('p.trailRadius * (0.8 + Math.random() * 0.4)', 'fidelityFlightPaintRadius(p)', 'source-bound Shooter intermediate paint width');
  patch(`          const g = G.physics.raycast(p.pos, DOWN, 4, _hit2, true);
          if (g.hit) p.owner.addTurf(G.paint.splat(_v.copy(g.point).addScaledVector(g.normal, 0.1), fidelityFlightPaintRadius(p), p.team, { seed: Math.random() }));`,
    `          if (!applyFidelityBlasterFlightPaint(this, p)) {
            const maxDrops = p.dropSplashMax ?? (p.s3Weapon?.kind === 'shooter' || (!p.s3Weapon && p.type === 'shot') ? 2 : Infinity);
            p.dropSplashCount = (p.dropSplashCount || 0);
            if (p.dropSplashCount < maxDrops) {
              p.dropSplashCount++;
              const g = G.physics.raycast(p.pos, DOWN, 4, _hit2, true);
              if (g.hit) p.owner.addTurf(G.paint.splat(_v.copy(g.point).addScaledVector(g.normal, 0.1), fidelityFlightPaintRadius(p), p.team, { seed: Math.random() }));
            }
          }`, 'Blaster source-backed flight splash paint');
  // #1034: current-S3 Blaster ordinary projectile PaintParam is zero.
  // Keep dedicated burst/wall/splash paint, but suppress the legacy generic impact splat.
  patch(`    let area;
    if (p.type === 'slosh') {
      // the wave lands as a thick stripe along its travel: stretched along the horizontal heading
      _dir.y = 0; if (_dir.lengthSq() < 1e-4) _dir.set(0, 0, 1); _dir.normalize();
      area = G.paint.splat(_v, rad * 1.12, p.team, { seed: p.seed, stretch: _dir, stretchAmt: 1.25 });
      if (p.head) this._sloshSplash(p, hit.point, null);
    } else area = G.paint.splat(_v, rad, p.team, { seed: p.seed, stretch: _dir, stretchAmt: 0.7 });
    p.owner.addTurf(area);`,
    `    let area = null;
    if (p.type === 'slosh') {
      // Source first/after unit PaintParam owns each terrain-impact footprint.
      _dir.y = 0; if (_dir.lengthSq() < 1e-4) _dir.set(0, 0, 1); _dir.normalize();
      const paint = fidelitySlosherImpactPaint(p, hit.point);
      area = G.paint.splat(_v, paint?.radius ?? rad * 1.12, p.team,
        { seed: p.seed, kind: paint ? SOURCE_SHOT_PAINT_KIND : undefined, stretch: _dir, stretchAmt: paint?.stretchAmt ?? 1.25 });
      if (p.head) this._sloshSplash(p, hit.point, null);
    } else if (!(p.type === 'blast' && p.s3Weapon?.kind === 'blaster')) {
      area = G.paint.splat(_v, rad, p.team, { seed: p.seed, stretch: _dir, stretchAmt: 0.7 });
    }
    if (area != null) p.owner.addTurf(area);`,
    'Blaster zero ordinary impact paint');

  // #740: use the selected vertical unit's source rates in the actual instanced
  // projectile renderer. The rates stay render-only and are read from the already
  // reconstructed unit on both owners and ghosts; no packet fields are added.
  patch('        attribute vec4 aShape;\n        vec3 iwP;',
    '        attribute vec4 aShape;\n        attribute vec2 aFourPetals;\n        vec3 iwP;', 'FourPetals shader attribute');
  patch('          iwP = vec3(p.xy * tau, p.z * fz);',
    `          iwP = vec3(p.xy * tau, p.z * fz);
          float iwFPTotal = aFourPetals.x + aFourPetals.y;
          if (iwFPTotal > 0.0) {
            float iwFPPetal = max(0.0, cos(4.0 * atan(p.y, p.x)));
            float iwFPRadius = (aFourPetals.x + aFourPetals.y * iwFPPetal) / iwFPTotal;
            iwP.xy *= iwFPRadius;
          }`, 'FourPetals shader profile');
  patch("    geo.setAttribute('aShape', this.blobShape);\n    this.blobs =",
    "    geo.setAttribute('aShape', this.blobShape);\n    this.blobFourPetals = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BLOBS * 2), 2);\n    this.blobFourPetals.setUsage(THREE.DynamicDrawUsage);\n    geo.setAttribute('aFourPetals', this.blobFourPetals);\n    this.blobs =",
    'FourPetals instanced geometry');
  patch("  mat.customProgramCacheKey = () => 'iw-blob-3';",
    "  mat.customProgramCacheKey = () => 'iw-blob-4-four-petals';", 'FourPetals shader cache identity');
  patch('    const B = this.blobs, shp = this.blobShape.array;',
    '    const B = this.blobs, shp = this.blobShape.array, fourPetals = this.blobFourPetals.array;',
    'FourPetals per-instance buffer');
  patch('      let o = n * 4; shp[o] = tail; shp[o + 1] = wob; shp[o + 2] = ph; shp[o + 3] = p.nose || 0;\n      n++;',
    `      let o = n * 4; shp[o] = tail; shp[o + 1] = wob; shp[o + 2] = ph; shp[o + 3] = p.nose || 0;
      const unit = p.fidelityMode === 'vertical' ? p.fidelityRollerUnit : null;
      const center = unit?.FourPetalsCenterRadiusRate, petal = unit?.FourPetalsPetalRadiusRate;
      const hasFourPetals = Number.isFinite(center) && Number.isFinite(petal) && center >= 0 && petal >= 0 && center + petal > 0;
      fourPetals[n * 2] = hasFourPetals ? center : 0;
      fourPetals[n * 2 + 1] = hasFourPetals ? petal : 0;
      n++;`, 'FourPetals rates reach rendered projectile');
  patch('        o = n * 4; shp[o] = 1.3 + 0.25 * spk; shp[o + 1] = 0.05; shp[o + 2] = sph * 3; shp[o + 3] = 0;\n        n++;',
    '        o = n * 4; shp[o] = 1.3 + 0.25 * spk; shp[o + 1] = 0.05; shp[o + 2] = sph * 3; shp[o + 3] = 0;\n        fourPetals[n * 2] = 0; fourPetals[n * 2 + 1] = 0;\n        n++;', 'FourPetals satellites clear shape');
  patch('    this.blobShape.needsUpdate = true;\n  }',
    `    this.blobShape.needsUpdate = true;
    const fr = this._blobFourPetalsRange || (this._blobFourPetalsRange = { start: 0, count: 0 });
    fr.count = n * this.blobFourPetals.itemSize;
    this.blobFourPetals.updateRanges.length = 0; this.blobFourPetals.updateRanges.push(fr);
    this.blobFourPetals.needsUpdate = true;
  }`, 'FourPetals instance upload');
  // Airborne ink silhouette: ragged spikes and a flattened (vertical-thin)
  // cross-section per projectile kind; see INK_LOOK in weapons-fidelity.mjs.
  patch('        attribute vec2 aFourPetals;\n        vec3 iwP;',
    '        attribute vec2 aFourPetals;\n        attribute vec4 aInkLook;\n        vec3 iwP;', 'ink look shader attribute');
  patch('          iwP += n * wob * (1.0 - 0.5 * back * u);',
    `          iwP += n * wob * (1.0 - 0.5 * back * u);
          if (aInkLook.y < 0.0 && back > 0.5) {
            // rod: constant cross-section behind the head, rounded end cap
            float iwL = length(p.xy);
            vec2 iwD = iwL > 1e-4 ? p.xy / iwL : vec2(0.0);
            float iwCap = u < 0.85 ? 1.0 : sqrt(max(0.0, 1.0 - pow((u - 0.85) / 0.15, 2.0)));
            iwP.xy = iwD * iwCap * (1.0 - 0.12 * u);
            if (u < 0.85 && iwL > 1e-4) objectNormal = vec3(iwD, 0.0);
          }
          if (aInkLook.x > 0.0) {
            float iwAng = atan(p.y, p.x), iwRing = sqrt(max(0.0, 1.0 - p.z * p.z)), iwK = max(abs(aInkLook.y), 1.0);
            float iwS = 0.62 * pow(max(0.0, sin(iwAng * iwK + aInkLook.w + 1.7 * p.z)), 8.0)
              + 0.48 * pow(max(0.0, sin(iwAng * (iwK * 1.618 + 1.0) - 1.3 * aInkLook.w + 3.1 * p.z)), 14.0);
            iwP.xy *= 1.0 + aInkLook.x * iwS * (iwRing + 0.6 * back * u);
            iwP.z *= 1.0 + 0.35 * aInkLook.x * iwS * (1.0 - iwRing);
            float iwRl = length(p.xy);
            if (iwRl > 1e-4) objectNormal = normalize(objectNormal + vec3(p.xy / iwRl, 0.0) * min(1.0, aInkLook.x * iwS));
          }
          if (aInkLook.z > 0.0 && aInkLook.z < 0.999) {
            vec3 iwUp = transpose(mat3(instanceMatrix)) * vec3(0.0, 1.0, 0.0);
            float iwTl = length(iwUp.xy);
            vec2 iwT = iwTl > 1e-4 ? iwUp.xy / iwTl : vec2(0.0, 1.0);
            iwP.xy += iwT * dot(iwP.xy, iwT) * (aInkLook.z - 1.0);
            objectNormal.xy += iwT * dot(objectNormal.xy, iwT) * (1.0 / aInkLook.z - 1.0);
            objectNormal = normalize(objectNormal);
          }`, 'ink look shader profile');
  // These two buckets stay alive across match transitions and Settings changes.
  // Keep the original material and let per-round distance/shape select geometry.
  patch('    const geo = new THREE.SphereGeometry(1, 14, 12).rotateX(Math.PI / 2);',
    '    const geo = new THREE.SphereGeometry(1, 40, 18).rotateX(Math.PI / 2);', 'ink look silhouette resolution');
  patch("    geo.setAttribute('aFourPetals', this.blobFourPetals);",
    "    geo.setAttribute('aFourPetals', this.blobFourPetals);\n    this.blobInkLook = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BLOBS * 4), 4);\n    this.blobInkLook.setUsage(THREE.DynamicDrawUsage);\n    geo.setAttribute('aInkLook', this.blobInkLook);",
    'ink look instanced geometry');
  patch('    this.blobs.count = 0;\n    scene.add(this.blobs);',
    `    const _blobShadowsOn = G?.renderer?.shadowMap ? (!!G.renderer.shadowMap.enabled && G?.settings?.shadows !== false) : (G?.settings?.shadows !== false);
    this.blobs.castShadow = _blobShadowsOn;
    this.blobs.visible = false;
    const geoLow = new THREE.SphereGeometry(1, 12, 8).rotateX(Math.PI / 2);
    this.blobShapeLow = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BLOBS * 4), 4);
    this.blobShapeLow.setUsage(THREE.DynamicDrawUsage);
    geoLow.setAttribute('aShape', this.blobShapeLow);
    this.blobFourPetalsLow = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BLOBS * 2), 2);
    this.blobFourPetalsLow.setUsage(THREE.DynamicDrawUsage);
    geoLow.setAttribute('aFourPetals', this.blobFourPetalsLow);
    this.blobInkLookLow = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BLOBS * 4), 4);
    this.blobInkLookLow.setUsage(THREE.DynamicDrawUsage);
    geoLow.setAttribute('aInkLook', this.blobInkLookLow);
    this.blobsLow = new THREE.InstancedMesh(geoLow, this.blobs.material, MAX_BLOBS);
    this.blobsLow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blobsLow.setColorAt(0, new THREE.Color());
    this.blobsLow.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.blobsLow.frustumCulled = false;
    this.blobsLow.castShadow = _blobShadowsOn;
    this.blobsLow.count = 0;
    this.blobsLow.visible = false;
    scene.add(this.blobsLow);
    this.blobs.count = 0;
    scene.add(this.blobs);`,
    'low-detail sibling blobsLow bucket and shadow gating');
  patch('    this.blobs.count = 0;\n  }',
    '    this.blobs.count = 0;\n    this.blobs.visible = false;\n    if (this.blobsLow) { this.blobsLow.count = 0; this.blobsLow.visible = false; }\n  }',
    'clear hides both blob detail buckets');
  patch("  mat.customProgramCacheKey = () => 'iw-blob-4-four-petals';",
    "  mat.customProgramCacheKey = () => 'iw-blob-5-ink-look';", 'ink look shader cache identity');
  // adapter.mjs has already installed the source-backed legacy Slosher visual
  // radius. Compose with that transformed anchor, not the obsolete raw source.
  patch('      let vis = p.fidelitySloshDraw ? fidelitySlosherDrawRadius(p) : (p.vis || p.size) * g * (1 + 0.3 * Math.sin(g * Math.PI));',
    '      let vis = p.catalogVisual ? p.vis * g * (1 + 0.3 * Math.sin(g * Math.PI)) : p.fidelitySloshDraw ? fidelitySlosherDrawRadius(p) : (p.vis || p.size) * g * (1 + 0.3 * Math.sin(g * Math.PI));\n      if (p.catalogVisual && vis <= 0) continue;',
    'catalog source-size zero-visibility presentation');
  patch('fourPetals = this.blobFourPetals.array;',
    'fourPetals = this.blobFourPetals.array, inkLook = this.blobInkLook.array;', 'ink look per-instance buffer');
  patch('      _s.setScalar(vis);\n      _m.compose(p.pos, _q, _s);',
    '      _s.setScalar(vis);\n      _m.compose(p.pos, _q, _s);\n      const look = fidelityInkLook(p);\n      if (look[4] !== 1) _m.scale(_s.setScalar(look[4]));', 'ink look drawn width');
  patch('      let o = n * 4; shp[o] = tail; shp[o + 1] = wob; shp[o + 2] = ph; shp[o + 3] = p.nose || 0;\n      const unit = p.fidelityMode',
    '      writeInkLook(inkLook, n, look, p.seed);\n      let o = n * 4; shp[o] = fidelityInkTail(p, tail, vis * look[4], look); shp[o + 1] = wob; shp[o + 2] = ph; shp[o + 3] = p.nose || 0;\n      const unit = p.fidelityMode',
    'ink look reaches rendered projectile');
  patch('      const ns = p.sats || 0;', '      const ns = look[5] ? p.sats || 0 : 0;', 'ink look trailing beads');
  patch('        fourPetals[n * 2] = 0; fourPetals[n * 2 + 1] = 0;\n        n++;',
    '        fourPetals[n * 2] = 0; fourPetals[n * 2 + 1] = 0;\n        writeInkLook(inkLook, n, INK_LOOK.satellite, p.seed + i * 0.37);\n        n++;',
    'ink look satellites');
  const dropAnchor = code.includes('    n = this.inkFlight.draw(B, shp, n, MAX_BLOBS - reserve);')
    ? '    n = this.inkFlight.draw(B, shp, n, MAX_BLOBS - reserve);'
    : '    n = this.inkFlight.draw(B, shp, n, MAX_BLOBS);';
  patch(dropAnchor,
    '    const inkDrop0 = n;\n' + dropAnchor +
    '\n    for (let i = inkDrop0; i < n; i++) {\n' +
    '      writeInkLook(inkLook, i, INK_LOOK.droplet, i * 0.618);\n' +
    '      B.getMatrixAt(i, _m); _m.scale(_s.setScalar(INK_LOOK.droplet[4])); B.setMatrixAt(i, _m);\n' +
    '      shp[i * 4] *= INK_LOOK.droplet[3];\n    }',
    'ink look detached droplets');
  if (code.includes('    const chargerDrawStart = n;')) {
    patch('    B.count = n;',
      '    for (let i = chargerDrawStart; i < n; i++) {\n' +
      '      writeInkLook(inkLook, i, INK_LOOK.droplet, this.chargerDrops[i - chargerDrawStart]?.seed ?? i * 0.618);\n' +
      '      fourPetals[i * 2] = 0; fourPetals[i * 2 + 1] = 0;\n    }\n    B.count = n;',
      'charger falling beads set their own droplet attributes');
  }
  patch('    B.count = n;',
    '    n = appendSourcedSplashVisuals(this, B, shp, inkLook, fourPetals, n, MAX_BLOBS, _m, _q, _s, _dir, ZAX, G.camera?.position);\n    n = appendS3ShapeBlobs(this, B, shp, inkLook, fourPetals, n, MAX_BLOBS, _m, _q, _s, _dir, ZAX);\n    B.count = n;',
    'sourced falling ink draws from authoritative 60Hz state');
  // S3 silhouettes (s3-projectile-shapes.mjs) own Shooter/Brella/Stringer/
  // Splatana/Machine/Explosher/Bloblobber rounds; the generic teardrop and its
  // beads must not draw a second, mismatched body for them.
  patch('      _q.setFromUnitVectors(ZAX, _dir);\n      const g = Math.min(1, p.age * 20);',
    '      if (p.s3Shape) continue;\n      _q.setFromUnitVectors(ZAX, _dir);\n      const g = Math.min(1, p.age * 20);', 'S3 shape-owned rounds skip the generic teardrop');
  patch('    // count=0 already suppresses the draw; do not upload unchanged backing buffers.\n    if (!n) return;',
    `    // count=0 already suppresses the draw; do not upload unchanged backing buffers.
    const BL = this.blobsLow;
    const _blobShadowsOn = G?.renderer?.shadowMap ? (!!G.renderer.shadowMap.enabled && G?.settings?.shadows !== false) : (G?.settings?.shadows !== false);
    B.castShadow = _blobShadowsOn;
    if (BL) BL.castShadow = _blobShadowsOn;
    if (!n) {
      B.visible = false;
      if (BL) { BL.count = 0; BL.visible = false; }
      return;
    }
    let nHi = n, nLo = 0;
    if (BL) {
      const cam = G?.camera?.position;
      const ma = B.instanceMatrix.array, ca = B.instanceColor?.array;
      const lma = BL.instanceMatrix.array, lca = BL.instanceColor?.array;
      const lshp = this.blobShapeLow.array, lfp = this.blobFourPetalsLow.array, lil = this.blobInkLookLow.array;
      nHi = 0;
      for (let i = 0; i < n; i++) {
        const m0 = i * 16, o4 = i * 4, o2 = i * 2;
        const sp0 = inkLook[o4], lb0 = inkLook[o4 + 1], fl0 = inkLook[o4 + 2];
        const isLowKind = (sp0 <= 0) || (lb0 === 4 && ((sp0 === 0.5 && fl0 === 1) || (Math.abs(sp0 - 0.12) < 1e-4 && Math.abs(fl0 - 0.9) < 1e-4)));
        let isHero = false;
        if (!isLowKind) {
          let near = true;
          if (cam) {
            const dx = ma[m0 + 12] - cam.x, dy = ma[m0 + 13] - cam.y, dz = ma[m0 + 14] - cam.z;
            near = (dx * dx + dy * dy + dz * dz) < 324;
          }
          if (near) {
            const r2 = ma[m0] * ma[m0] + ma[m0 + 1] * ma[m0 + 1] + ma[m0 + 2] * ma[m0 + 2];
            isHero = lb0 >= 6 || fl0 < 0.6 || r2 >= 0.0196 || (fourPetals[o2] + fourPetals[o2 + 1]) > 0;
          }
        }
        if (isHero) {
          if (nHi !== i) {
            ma.copyWithin(nHi * 16, m0, m0 + 16);
            if (ca) ca.copyWithin(nHi * 3, i * 3, i * 3 + 3);
            shp.copyWithin(nHi * 4, o4, o4 + 4);
            fourPetals.copyWithin(nHi * 2, o2, o2 + 2);
            inkLook.copyWithin(nHi * 4, o4, o4 + 4);
          }
          nHi++;
        } else {
          const lm0 = nLo * 16, lo4 = nLo * 4, lo2 = nLo * 2;
          for (let k = 0; k < 16; k++) lma[lm0 + k] = ma[m0 + k];
          if (ca && lca) { const lc0 = nLo * 3, c0 = i * 3; lca[lc0] = ca[c0]; lca[lc0 + 1] = ca[c0 + 1]; lca[lc0 + 2] = ca[c0 + 2]; }
          lshp[lo4] = shp[o4]; lshp[lo4 + 1] = shp[o4 + 1]; lshp[lo4 + 2] = shp[o4 + 2]; lshp[lo4 + 3] = shp[o4 + 3];
          lfp[lo2] = fourPetals[o2]; lfp[lo2 + 1] = fourPetals[o2 + 1];
          lil[lo4] = sp0; lil[lo4 + 1] = lb0; lil[lo4 + 2] = fl0; lil[lo4 + 3] = inkLook[o4 + 3];
          nLo++;
        }
      }
      B.count = nHi;
      BL.count = nLo;
      BL.visible = nLo > 0;
      if (nLo > 0) {
        const lmr = this._blobLowMatrixRange || (this._blobLowMatrixRange = { start: 0, count: 0 });
        lmr.count = nLo * BL.instanceMatrix.itemSize;
        BL.instanceMatrix.updateRanges.length = 0; BL.instanceMatrix.updateRanges.push(lmr);
        BL.instanceMatrix.needsUpdate = true;
        if (BL.instanceColor) {
          const lcr = this._blobLowColorRange || (this._blobLowColorRange = { start: 0, count: 0 });
          lcr.count = nLo * BL.instanceColor.itemSize;
          BL.instanceColor.updateRanges.length = 0; BL.instanceColor.updateRanges.push(lcr);
          BL.instanceColor.needsUpdate = true;
        }
        const lsr = this._blobLowShapeRange || (this._blobLowShapeRange = { start: 0, count: 0 });
        lsr.count = nLo * this.blobShapeLow.itemSize;
        this.blobShapeLow.updateRanges.length = 0; this.blobShapeLow.updateRanges.push(lsr);
        this.blobShapeLow.needsUpdate = true;
        const lfr = this._blobLowFourPetalsRange || (this._blobLowFourPetalsRange = { start: 0, count: 0 });
        lfr.count = nLo * this.blobFourPetalsLow.itemSize;
        this.blobFourPetalsLow.updateRanges.length = 0; this.blobFourPetalsLow.updateRanges.push(lfr);
        this.blobFourPetalsLow.needsUpdate = true;
        const llr = this._blobLowInkLookRange || (this._blobLowInkLookRange = { start: 0, count: 0 });
        llr.count = nLo * this.blobInkLookLow.itemSize;
        this.blobInkLookLow.updateRanges.length = 0; this.blobInkLookLow.updateRanges.push(llr);
        this.blobInkLookLow.needsUpdate = true;
      }
    }
    B.visible = nHi > 0;
    if (!nHi) return;
    n = nHi;`,
    'two-bucket blob detail split with partial updateRanges and visibility gating');
  patch('    this.blobFourPetals.needsUpdate = true;\n  }',
    `    this.blobFourPetals.needsUpdate = true;
    const lr = this._blobInkLookRange || (this._blobInkLookRange = { start: 0, count: 0 });
    lr.count = n * this.blobInkLook.itemSize;
    this.blobInkLook.updateRanges.length = 0; this.blobInkLook.updateRanges.push(lr);
    this.blobInkLook.needsUpdate = true;
  }`, 'ink look instance upload');
  if (code.includes('    const inkProfile = profileFor(w);')) {
    patch("import { profileFor, launchSpeed, correctInkAim, referenceReach } from './inkFlight.js';",
      "import { profileFor, launchSpeed, correctInkAim, referenceReach, advanceInkFrame, INK_MODEL, INK_LENGTH_SCALE } from './inkFlight.js';",
      'share canonical InkFlight predictor with HUD');
    patch('  _configureInkRound(p, actor, weapon) {', `  _nominalInkGuide(p, actor, weapon, from, dir, target, speed) {
    const profile = profileFor(weapon);
    if (!profile) { p.inkProfile = null; return false; }
    const runner = actor.weaponRunner;
    const charge = runner?.streaming ? (runner.fidelitySplatlingCharge ?? runner.charge ?? 0) : (runner?.charge ?? 0);
    correctInkAim(profile, from, dir, target, speed,
      Math.min(weapon.range, referenceReach(profile, charge * (weapon.chargeTime || 0))));
    p.inkProfile=profile; p.inkFrame=0; p.inkPhase=0; p.age=0; p.life=INK_MODEL.headLife;
    p.pos.copy(from); p.prev.copy(from); (p.start ||= new THREE.Vector3()).copy(from); p.vel.copy(dir).multiplyScalar(speed);
    return true;
  }
  _advanceInkGuide(p) { p.prev.copy(p.pos); advanceInkFrame(p, p.inkProfile); }
  _inkGuideContact(p, hit) { return this.inkFlight.world(p.prev, p.pos, p.inkProfile.collision.field * INK_LENGTH_SCALE, hit); }
  _nominalInkReach(weapon, charge) {
    const profile=profileFor(weapon); if(!profile)return null;
    const speed=launchSpeed(profile,(charge || 0)*(weapon.chargeTime || 0));
    const p=this._inkReachProbe || (this._inkReachProbe={pos:new THREE.Vector3(),vel:new THREE.Vector3()});
    if(p.profile===profile && p.speed===speed)return p.reach;
    p.pos.set(0,0,0);p.vel.set(0,0,speed);p.inkFrame=0;p.inkPhase=0;
    for(let frame=0;frame<Math.round(INK_MODEL.headLife*60);frame++)advanceInkFrame(p,profile);
    p.profile=profile;p.speed=speed;p.reach=p.pos.z;return p.reach;
  }

  _configureInkRound(p, actor, weapon) {`, 'read-only canonical InkFlight guide owner');

    patch('this.inkFlight.configure(p, key, sequence, p.seed, runner.lockT > 0);',
      'this.inkFlight.configure(p, key, sequence, p.seed, !!runner.s3Turret || runner.lockT > 0);',
      'source-guided turret collider persists after roll recovery');
    // #1082 source-guided ink flight owns Shooter-family launch speed and aim
    // correction. Preserve it; only compose the existing fallback and Dualies
    // per-hand target into that source path.
    const shooterStart = code.indexOf('  fireShooter(a, w, spreadDeg) {');
    const shooterEnd = code.indexOf('\n  // Left-hand muzzle', shooterStart);
    if (shooterStart < 0 || shooterEnd < shooterStart) throw new Error('INKWAVE patch conflict: source-guided Shooter flight');
    let shooter = code.slice(shooterStart, shooterEnd);
    shooter = replaceOnce(shooter,
      '    else this._ballistic(m, dir, a.aimPoint, w.projSpeed, w.straightTime, 28, 0.8, w.range);',
      '    else fidelityAimConvergence(m, dir, a.aimPoint, w, w.projSpeed);',
      'weapons fidelity: shooter centerline convergence');
    code = code.slice(0, shooterStart) + shooter + code.slice(shooterEnd);

    const roundStart = code.indexOf('  _fireRound(a, w, spreadDeg, m, look, snd, sndVol, pitch, hand = null) {');
    const roundEnd = code.indexOf('\n  fireDualies(', roundStart);
    if (roundStart < 0 || roundEnd < roundStart) throw new Error('INKWAVE patch conflict: source-guided Dualies/Splatling flight');
    let round = code.slice(roundStart, roundEnd);
    // The dedicated Splatling wrapper has already resolved charge and sampled
    // the source speed envelope. Native InkFlight must consume that result.
    round = replaceOnce(round,
      '    const inkSpeed = dualiesLaunch?.speed ?? (inkProfile ? launchSpeed(inkProfile, chargeSeconds) : w.projSpeed);',
      "    const inkSpeed = dualiesLaunch?.speed ?? (w.kind === 'splatling' ? w.projSpeed : inkProfile ? launchSpeed(inkProfile, chargeSeconds) : w.projSpeed);",
      'weapons fidelity: keep sampled Splatling source launch speed');

    round = replaceOnce(round,
      '    if (!dualiesLaunch && inkProfile) correctInkAim(inkProfile, m, dir, a.aimPoint, inkSpeed, Math.min(w.range, referenceReach(inkProfile, chargeSeconds)));',
      '    if (!dualiesLaunch && inkProfile) correctInkAim(inkProfile, m, dir, aimTarget, inkSpeed, Math.min(w.range, referenceReach(inkProfile, chargeSeconds)));',
      'weapons fidelity: non-Dualies source-guided aim target');
    round = replaceOnce(round,
      '    else if (!inkProfile) this._ballistic(m, dir, a.aimPoint, w.projSpeed, w.straightTime, 28, 0.8, w.range);',
      '    else if (!inkProfile) fidelityAimConvergence(m, dir, aimTarget, w, w.projSpeed);',
      'weapons fidelity: Dualies/Splatling centerline convergence');
    code = code.slice(0, roundStart) + round + code.slice(roundEnd);
  } else {
    patch(`    this._ballistic(m, dir, a.aimPoint, w.projSpeed, w.straightTime, 28, 0.8, w.range);
    spreadWeaponRound(this, dir, a, w, spreadDeg);
    const p = this._new();
    // trail starts ~2.5 m out`,
      `    fidelityAimConvergence(m, dir, a.aimPoint, w, w.projSpeed);
    spreadWeaponRound(this, dir, a, w, spreadDeg);
    const p = this._new();
    // trail starts ~2.5 m out`, 'shooter centerline convergence');
    patch(`    this._ballistic(m, dir, a.aimPoint, w.projSpeed, w.straightTime, 28, 0.8, w.range);
    spreadWeaponRound(this, dir, a, w, spreadDeg);
    const p = this._new();
    Object.assign(p, { type: 'shot', wid: w.id`,
      `    fidelityAimConvergence(m, dir, aimTarget, w, w.projSpeed);
    spreadWeaponRound(this, dir, a, w, spreadDeg);
    const p = this._new();
    Object.assign(p, { type: 'shot', wid: w.id`, 'dualies/splatling centerline convergence');
  }
  patch('    if (!victim.alive || victim.team === attacker.team) return;',
    "    if (!victim.alive || victim.team === attacker.team || !(dmg > 0)) return 'rejected';", 'hit pre-admission');
  patch('    if (route === \'drop\') return;', "    if (route === 'drop') return 'rejected';", 'dropped hit result');
  patch("    if (route === 'send') nm.sendHit(attacker, victim, dmg, weaponId);   // the kill confirm arrives with their splat\n    else killed = victim.damage(dmg, attacker, weaponId);",
    "    if (route === 'send') {\n      if (victim.invuln > 0) return 'rejected-invulnerable';\n      if (!nm.sendHit(attacker, victim, dmg, weaponId)) return 'rejected';\n      return 'pending';\n    }\n    const hpBefore = victim.hp;\n    killed = victim.damage(dmg, attacker, weaponId);\n    if (!(victim.hp < hpBefore)) return victim.invuln > 0 || slamProtected(victim) ? 'rejected-invulnerable' : 'rejected';", 'accepted damage admission');
  patch('    if (attacker.isLocal) rumble(attacker, killed ? 0.35 : 0.06, killed ? 0.4 : 0.16, killed ? 150 : 45);',
    "    if (attacker.isLocal) rumble(attacker, killed ? 0.35 : 0.06, killed ? 0.4 : 0.16, killed ? 150 : 45);\n    return killed ? 'killed' : 'accepted';", 'accepted feedback result');
  patch('const last = this.rollHits.get(e) || -9;',
    'const last = this.rollHits.get(e) ?? -Infinity;', 'Roller contact timestamp zero');
  patch('if (G.time - last > 0.5)',
    'if (G.time - last + 1e-10 >= w.rollContactInterval)', 'Roller same-target contact interval');
  patch('G.time - (this.rollHits.get(key) || -9) > 0.5',
    'G.time - (this.rollHits.get(key) ?? -Infinity) + 1e-10 >= w.rollContactInterval', 'Roller Boss contact interval');
  // Real held rollers queue a single continuous floor band for the final pose.
  // Retain the analytical path for model-free fixtures and reduced installers.
  patch('    const moved = a.pos.distanceTo(this.lastRollPos);',
    '    const contactQueued = fidelityRollerContactPaint(this,w,dt);\n    const moved = a.pos.distanceTo(this.lastRollPos);', 'queue physical Roller paint before distance batching');
  patch('      area += G.paint.splat(_v, 0.62, a.team,',
    '      if (!contactQueued) area += G.paint.splat(_v, 0.62, a.team,', 'one physical paint owner');
  patch('const off = i * w.rollWidth * 0.33;', 'const off = i * w.rollWidth * 0.33 * 0.3;', 'calibrated rolling core offsets');
  patch('area += G.paint.splat(_v, 0.62, a.team,', 'area += G.paint.splat(_v, Math.hypot(Math.sqrt(0.62 ** 2 - 0.35 ** 2) * 0.3, 0.35), a.team,', 'calibrated rolling core sphere at drum height');
  patch("    a.addTurf(area);\n    emit('weapon:impact', { pos: _v.set(a.pos.x + fx * 0.75", "    if (!contactQueued) area += fidelityRollerMaximumPaint(this,w,fx,fz);\n    a.addTurf(area);\n    emit('weapon:impact', { pos: _v.set(a.pos.x + fx * 0.75", 'source maximum Roller floor width');
  return "import { SOURCE_SHOT_PAINT_KIND } from '../../patches/splatoon3/runtime/source-shot-footprint.mjs';\n" + "import { appendSourcedSplashVisuals } from '../../patches/splatoon3/runtime/projectile-presentation.mjs';\nimport { appendS3ShapeBlobs } from '../../patches/splatoon3/runtime/s3-projectile-shapes.mjs';\n" + "import { slamProtected } from '../../patches/splatoon3/runtime/tidal-slam-gauge.mjs';\nimport { EPSILON as WEAPONS_FIDELITY_EPSILON, advanceFidelityProjectile, advanceFidelityWallDrop, beginFidelityWallDrop, configureFidelityFlick, configureFidelityInkFlight, fidelityProjectileTargets, fidelityPlayerCollisionRadius, fidelityVolleyDamage, fidelityBossHit, fidelityWorldHit, applyFidelityProjectileHit, applyFidelitySlosherSplash, fidelityAimConvergence, fidelityDualiesAimTarget, fidelityDualiesLaunchPlan, fidelityFlightPaintRadius, fidelityRollerContactPaint, fidelityRollerMaximumPaint, fidelitySlosherImpactPaint, applyFidelityBlasterFlightPaint, applyFidelityBlasterBurstPaint, INK_LOOK, fidelityInkLook, fidelityInkTail, writeInkLook } from '../../patches/splatoon3/runtime/weapons-fidelity.mjs';\n"+code;
}
