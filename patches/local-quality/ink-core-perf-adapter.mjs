// Build-only source adapter for INKWAVE ink core CPU (#2, #5, #7) and GPU (#2)
// load reductions. Runs after all prior paint.js and inkShading.js adapters so
// upstream SHA-256 locks remain byte-for-byte untouched.

export function adaptInkCorePerf(rel, code, replaceOnce) {
  if (rel === 'src/world/paint.js') {
    code = `import { ensureSplatIndex, regionStatsFast } from '../../patches/local-quality/ink-core-perf-runtime.mjs';\n` + code;

    // Track layout/grid rebuilds so packed CPU #2 / CPU #5 indices stay synced.
    code = replaceOnce(
      code,
      `  _layout(maxDensity) {\n    if (this.level.native) return layoutNativePaint(this, maxDensity);`,
      `  _layout(maxDensity) {\n    this._layoutVersion = (this._layoutVersion || 0) + 1;\n    if (this.level.native) return layoutNativePaint(this, maxDensity);`,
      'ink-core-perf _layout version bump',
    );
    code = replaceOnce(
      code,
      `  _initGrid() {\n    if (this.level.native) return initNativeGrid(this);`,
      `  _initGrid() {\n    this._layoutVersion = (this._layoutVersion || 0) + 1;\n    if (this.level.native) return initNativeGrid(this);`,
      'ink-core-perf _initGrid version bump',
    );

    // CPU #2: Packed Float64Array SoA block/face filter in paint.splat().
    code = replaceOnce(
      code,
      `      for (const bid of ids) {
        const b = this.level.blocks[bid];
        // quick reject by AABB distance
        if (center.x < b.aabbMin.x - reach || center.x > b.aabbMax.x + reach ||
            center.y < b.aabbMin.y - reach || center.y > b.aabbMax.y + reach ||
            center.z < b.aabbMin.z - reach || center.z > b.aabbMax.z + reach) continue;
        for (let fi = 0; fi < 6; fi++) {
          const fid = b.faces[fi];
          if (fid < 0 || (!contactFace && !lockFace && faceOnly >= 0 && fid !== faceOnly)) continue;
          const f = this.level.faces[fid];
          if (!f.atlas || (contactFace && !nativeContactCoplanar(contactFace, f, center)) || (lockFace && !nativeFaceLockCoplanar(lockFace, f, center))) continue;
          if (opts.kind === 'rollFloor' && f.n.y < .45) continue; // lateral Roller splash cannot paint adjacent walls
          _rel.copy(center).sub(f.origin);
          const dn = _rel.dot(f.n);
          if (dn > radius || dn < -0.12) continue;
          const lu = _rel.dot(f.u), lv = _rel.dot(f.v);
          const projectionSq = radius * radius - dn * dn;
          const rr = projectionSq > 0 ? Math.sqrt(projectionSq) : 0;
          const ext = rr * (numericStretch?faceExtentFactor:reachK+1.4*(kind===14?Math.max(0,sAmt):sAmt));
          if (lu < -ext || lu > f.su + ext || lv < -ext - (f.wall ? rr * DRIP_REACH : 0) || lv > f.sv + ext) continue;
          // stretch / band direction projected into face space
          let sdu = 0, sdv = 0, sa = 0;
          if (st) {
            sdu = st.dot(f.u); sdv = st.dot(f.v);
            const l = Math.hypot(sdu, sdv);
            if (l > 0.2) { sdu /= l; sdv /= l; sa = sAmt * l; } else if (kind === K_ROLL) { sdu = 1; sdv = 0; } else { sdu = sdv = 0; }
          }
          if (!cosmetic && (!this.level.native || !f.nativeEmpty)) claimed += this._cpuSplat(f, lu, lv, rr, team, seed, sdu, sdv, sa, kind, ownerOrder, orderState);
          entries.push(f, lu, lv, dn, sdu, sdv, sa, rr); // Ancillary ink can hit cells even when the body hits none.
          if (f.wall && rr > radius * 0.3) wall = true;
        }
      }`,
      `      const _sIdx = ensureSplatIndex(this);
      const _cx = center.x, _cy = center.y, _cz = center.z;
      const _rSq = radius * radius;
      const _isRollFloor = opts.kind === 'rollFloor';
      const _filterFaceOnly = !contactFace && !lockFace && faceOnly >= 0;
      const _extMult = numericStretch ? faceExtentFactor : reachK + 1.4 * (kind === 14 ? Math.max(0, sAmt) : sAmt);
      const _isRollKind = kind === K_ROLL;
      const _isStencilKind = kind >= 10 && kind <= 21;
      const _bodyMultBase = _isRollKind
        ? Math.hypot(BAND_L + BAND_R, BAND_W + BAND_R + 0.12)
        : (kind >= 20 ? 1.74 : _isStencilKind ? 1.42 : WOB_MAX);
      const _stX = st ? st.x : 0, _stY = st ? st.y : 0, _stZ = st ? st.z : 0;
      const _ba = _sIdx ? _sIdx.blockAabb : null;
      const _bfOff = _sIdx ? _sIdx.blockFaceOff : null;
      const _bfCnt = _sIdx ? _sIdx.blockFaceCnt : null;
      const _fg = _sIdx ? _sIdx.faceGeom : null;
      const _fFlags = _sIdx ? _sIdx.faceFlags : null;
      const _fRefs = _sIdx ? _sIdx.faceRef : null;
      const _staticLimit = _sIdx ? _sIdx.staticLimit : 0;
      for (let _bi = 0; _bi < ids.length; _bi++) {
        const bid = ids[_bi];
        if (_sIdx && !_filterFaceOnly && bid < _staticLimit) {
          const cnt = _bfCnt[bid];
          if (cnt === 0) continue;
          if (cnt !== 0xFF) {
            const aOff = bid * 6;
            if (_cx < _ba[aOff] - reach || _cx > _ba[aOff + 3] + reach ||
                _cy < _ba[aOff + 1] - reach || _cy > _ba[aOff + 4] + reach ||
                _cz < _ba[aOff + 2] - reach || _cz > _ba[aOff + 5] + reach) continue;
            for (let p = _bfOff[bid], pEnd = p + cnt; p < pEnd; p++) {
              const o = p * 14;
              if (_isRollFloor && _fg[o + 4] < .45) continue;
              const rx = _cx - _fg[o], ry = _cy - _fg[o + 1], rz = _cz - _fg[o + 2];
              const dn = rx * _fg[o + 3] + ry * _fg[o + 4] + rz * _fg[o + 5];
              if (dn > radius || dn < -0.12) continue;
              const lu = rx * _fg[o + 6] + ry * _fg[o + 7] + rz * _fg[o + 8];
              const lv = rx * _fg[o + 9] + ry * _fg[o + 10] + rz * _fg[o + 11];
              const projectionSq = _rSq - dn * dn;
              const rr = projectionSq > 0 ? Math.sqrt(projectionSq) : 0;
              const ext = rr * _extMult;
              const flags = _fFlags[p], isWall = (flags & 1) !== 0;
              if (lu < -ext || lu > _fg[o + 12] + ext || lv < -ext - (isWall ? rr * DRIP_REACH : 0) || lv > _fg[o + 13] + ext) continue;
              const f = _fRefs[p];
              if ((contactFace && !nativeContactCoplanar(contactFace, f, center)) || (lockFace && !nativeFaceLockCoplanar(lockFace, f, center))) continue;
              let sdu = 0, sdv = 0, sa = 0;
              if (st) {
                sdu = _stX * _fg[o + 6] + _stY * _fg[o + 7] + _stZ * _fg[o + 8];
                sdv = _stX * _fg[o + 9] + _stY * _fg[o + 10] + _stZ * _fg[o + 11];
                const l = Math.hypot(sdu, sdv);
                if (l > 0.2) { sdu /= l; sdv /= l; sa = sAmt * l; } else if (kind === K_ROLL) { sdu = 1; sdv = 0; } else { sdu = sdv = 0; }
              }
              if (!cosmetic && (!this.level.native || !f.nativeEmpty)) {
                const _bodyExt = rr * (_isRollKind ? _bodyMultBase : (_isStencilKind ? Math.max(1, 1 + sa) * _bodyMultBase : (1 + sa) * _bodyMultBase));
                if (rr > 0.02 ? (lu >= -_bodyExt && lu <= _fg[o + 12] + _bodyExt && lv >= -_bodyExt && lv <= _fg[o + 13] + _bodyExt) : !!orderState) {
                  claimed += this._cpuSplat(f, lu, lv, rr, team, seed, sdu, sdv, sa, kind, ownerOrder, orderState);
                }
              }
              entries.push(f, lu, lv, dn, sdu, sdv, sa, rr);
              if (isWall && rr > radius * 0.3) wall = true;
            }
            continue;
          }
        }
        const b = this.level.blocks[bid];
        // quick reject by AABB distance
        if (center.x < b.aabbMin.x - reach || center.x > b.aabbMax.x + reach ||
            center.y < b.aabbMin.y - reach || center.y > b.aabbMax.y + reach ||
            center.z < b.aabbMin.z - reach || center.z > b.aabbMax.z + reach) continue;
        for (let fi = 0; fi < 6; fi++) {
          const fid = b.faces[fi];
          if (fid < 0 || (!contactFace && !lockFace && faceOnly >= 0 && fid !== faceOnly)) continue;
          const f = this.level.faces[fid];
          if (!f.atlas || (contactFace && !nativeContactCoplanar(contactFace, f, center)) || (lockFace && !nativeFaceLockCoplanar(lockFace, f, center))) continue;
          if (opts.kind === 'rollFloor' && f.n.y < .45) continue; // lateral Roller splash cannot paint adjacent walls
          _rel.copy(center).sub(f.origin);
          const dn = _rel.dot(f.n);
          if (dn > radius || dn < -0.12) continue;
          const lu = _rel.dot(f.u), lv = _rel.dot(f.v);
          const projectionSq = radius * radius - dn * dn;
          const rr = projectionSq > 0 ? Math.sqrt(projectionSq) : 0;
          const ext = rr * (numericStretch?faceExtentFactor:reachK+1.4*(kind===14?Math.max(0,sAmt):sAmt));
          if (lu < -ext || lu > f.su + ext || lv < -ext - (f.wall ? rr * DRIP_REACH : 0) || lv > f.sv + ext) continue;
          // stretch / band direction projected into face space
          let sdu = 0, sdv = 0, sa = 0;
          if (st) {
            sdu = st.dot(f.u); sdv = st.dot(f.v);
            const l = Math.hypot(sdu, sdv);
            if (l > 0.2) { sdu /= l; sdv /= l; sa = sAmt * l; } else if (kind === K_ROLL) { sdu = 1; sdv = 0; } else { sdu = sdv = 0; }
          }
          if (!cosmetic && (!this.level.native || !f.nativeEmpty)) {
            const _bodyExt = rr * (_isRollKind ? _bodyMultBase : (_isStencilKind ? Math.max(1, 1 + sa) * _bodyMultBase : (1 + sa) * _bodyMultBase));
            if (rr > 0.02 ? (lu >= -_bodyExt && lu <= f.su + _bodyExt && lv >= -_bodyExt && lv <= f.sv + _bodyExt) : !!orderState) {
              claimed += this._cpuSplat(f, lu, lv, rr, team, seed, sdu, sdv, sa, kind, ownerOrder, orderState);
            }
          }
          entries.push(f, lu, lv, dn, sdu, sdv, sa, rr); // Ancillary ink can hit cells even when the body hits none.
          if (f.wall && rr > radius * 0.3) wall = true;
        }
      }`,
      'ink-core-perf CPU #2 packed Float64Array splat filter',
    );

    // Only the unmodified, local Splashdown stamp is eligible. A miss
    // traverses the usual block list and still uses the same growth path.
    code = "import { prepareSlamStamp, takeSlamStamp, applySlamStamp } from '../../patches/local-quality/ink-core-perf-runtime.mjs';\n" + code;
    code = replaceOnce(code, '  splat(center, radius, team, opts = {}) {',
      `  _prepareSlamStamp(center, seed) {
    if (typeof outsideLargeBlob !== 'function' || WOB_MAX !== 1.5) return;
    prepareSlamStamp(this, center, seed, 3.74, REACH[K_BOMB], DRIP_REACH, outsideLargeBlob);
  }

  splat(center, radius, team, opts = {}) {`, 'prepare stationary splashdown');
    code = replaceOnce(code, '    const ids = faceIds ||',
      `    const slam = radius === 3.74 && kind === K_BOMB && !cosmetic && !st &&
      opts.face == null && !nm && this.level.native && takeSlamStamp(this, center, seed);
    const ids = slam ? null : faceIds ||`, 'consume stationary splashdown');
    code = replaceOnce(code, '    let entries = this._takeSplatEntries();',
      '    let entries = slam ? slam.entries : this._takeSplatEntries();', 'preserve splashdown growth entries');
    code = replaceOnce(code, '      const _sIdx = ensureSplatIndex(this);',
      `      if (slam) {
        wall = slam.wall;
        claimed = applySlamStamp(this, slam, team, ownerOrder, orderState, notePaintMutation);
      } else {
      const _sIdx = ensureSplatIndex(this);`, 'apply splashdown at impact');
    code = replaceOnce(code, '      if (entries.length) {\n        // an older splat',
      '      }\n      if (entries.length) {\n        // an older splat', 'resume normal splat growth');

    // CPU #7: Strict early-zero guard in paint.sample() before containsFaceUV().
    code = replaceOnce(
      code,
      `    const k = f.grid + j * f.nu + i;\n    if (this.level.native && (this.dead[k] || !this.level.containsFaceUV(f,u,v))) return 0;\n    return this.grid[k];`,
      `    const k = f.grid + j * f.nu + i;\n    const g = this.grid[k];\n    if (g === 0) return 0;\n    if (this.level.native && (this.dead[k] || !this.level.containsFaceUV(f,u,v))) return 0;\n    return g;`,
      'ink-core-perf CPU #7 sample early-zero guard',
    );

    // CPU #5: Static turf-only CSR spatial index in paint.regionStats().
    code = replaceOnce(
      code,
      `  regionStats(x, y, z, radius, team, out = { own: 0, enemy: 0, empty: 0, n: 0 }) {\n    out.own = out.enemy = out.empty = out.n = 0;`,
      `  regionStats(x, y, z, radius, team, out = { own: 0, enemy: 0, empty: 0, n: 0 }) {\n    const _fast = regionStatsFast(this, x, y, z, radius, team, out);\n    if (_fast) return _fast;\n    out.own = out.enemy = out.empty = out.n = 0;`,
      'ink-core-perf CPU #5 regionStats turf-only CSR fast path',
    );

    // delete turns the pooled growth record into a slow dictionary object that
    // every later paint tick then reads. The release test only asks for undefined.
    code = replaceOnce(code, 'delete g._growthTrackedTeam;', 'g._growthTrackedTeam = undefined;', 'keep pooled growth records fast');

    // Release packed index references on dispose().
    code = replaceOnce(
      code,
      `  dispose() { this._disposeSplatPools();`,
      `  dispose() { this._splatIdx = null; this._turfIdx = null; this._disposeSplatPools();`,
      'ink-core-perf dispose packed indices',
    );

    return code;
  }

  if (rel === 'src/world/inkShading.js') {
    // GPU #2: Gate redundant l2 (LOD 2.0) fetch strictly on near > 0.0.
    code = replaceOnce(
      code,
      `    if (near > 0.0 || !(pnt.a > 0.002)) {`,
      `    if (near > 0.0) {`,
      'ink-core-perf GPU #2 gate l2 fetch strictly on near > 0.0',
    );
    return code;
  }

  return code;
}
