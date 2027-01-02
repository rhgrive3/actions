export function adaptChargerSightCache(rel, code, replaceOnce) {
  if (rel === 'src/game/weapons.js') {
    const sightStart = code.indexOf('// charger laser sights');
    const sightEnd = code.indexOf('// bomb/special throw arc preview', sightStart);
    if (sightStart < 0 || sightEnd < sightStart) throw new Error('INKWAVE patch conflict: charger sight loop boundary');
    let sight = code.slice(sightStart, sightEnd);
    if (!sight.includes('chargerSightRayRange(range)')) {
      const hitPattern = /const hit = G\.physics\.raycast\(m, dir, range, _hit(?:, true)?\);/g;
      const hits = sight.match(hitPattern) || [];
      if (hits.length !== 1) throw new Error('INKWAVE patch conflict (charger sight ray): expected exactly one charger sight raycast.');
      sight = sight.replace(hitPattern, 'const hit = G.physics.raycast(m, dir, chargerSightRayRange(range), _hit, true);');
      const lenPattern = /const len = hit\.hit \? hit\.dist : range;/g;
      const lens = sight.match(lenPattern) || [];
      if (lens.length !== 1) throw new Error('INKWAVE patch conflict (charger sight length): expected exactly one charger sight length.');
      sight = sight.replace(lenPattern, 'const len = hit.hit ? Math.min(hit.dist, range) : range;');
    }
    if (!sight.includes('cacheChargerSightDot(s, hit);')) sight = replaceOnce(sight,
      `        u.uCharge.value = ch; u.uLen.value = len; u.uT.value = G.time; u.uWidth.value = 0.014 + ch * 0.02;
        s.visible = true;`,
      `        u.uCharge.value = ch; u.uLen.value = len; u.uT.value = G.time; u.uWidth.value = 0.014 + ch * 0.02;
        cacheChargerSightDot(s, hit);
        s.visible = true;`,
      'charger sight caches hit inside extracted placement method');
    if (!sight.includes('clearChargerSightDot(s);')) sight = replaceOnce(sight,
      `      } else if (s) {
        s.visible = false;
      }`,
      `      } else if (s) {
        clearChargerSightDot(s);
        s.visible = false;
      }`,
      'charger sight clears laser-dot hit when hidden');
    code = code.slice(0, sightStart) + sight + code.slice(sightEnd);
    return "import { cacheChargerSightDot, clearChargerSightDot, chargerSightRayRange } from '../../patches/splatoon3/runtime/charger-sight-cache.mjs';\n" + code;
  }
  if (rel === 'src/fx/fx.js') {
    // The camera settles after FX.update. Append to this frame's draw buffer,
    // outside the persistent sprite pool and next frame's mark queue.
    const start = code.indexOf('  laserDot(pos, normal, color, k = 0.5) {');
    const end = code.indexOf('  beamImpact(', start);
    if (start < 0 || end < start) throw new Error('INKWAVE patch conflict: charger laser dot');
    return replaceOnce(code, code.slice(start, end), `  laserDot(pos, normal, color, k = 0.5) {
    const { geo, mesh } = this.rings;
    const i = geo.instanceCount, attrs = geo.attributes;
    if (i >= attrs.aPosR.count) return;
    const col = this._color(color, this._col).lerp(_white, 0.35);
    const pulse = 0.9 + 0.1 * Math.sin(this._time * 22);
    _v2.copy(pos).addScaledVector(normal, 0.03);
    attrs.aPosR.setXYZW(i, _v2.x, _v2.y, _v2.z, (0.12 + 0.12 * k) * pulse);
    attrs.aNrmT.setXYZW(i, normal.x, normal.y, normal.z, 0);
    attrs.aColA.setXYZW(i, col.r, col.g, col.b, 1);
    attrs.aMisc.setXYZW(i, 0.3, R_BLOT, 1, 0);
    geo.instanceCount = i + 1;
    markUpdated(geo, i + 1);
    mesh.visible = true;
  }
`, 'single current-frame laser mark');
  }
  if (rel === 'src/fx/fxHooks.js') {
    code = replaceOnce(code, '  _beams(P) {\n    const fx = this.fx;\n    if (P.sights)',
      `  drawSightDots() {
    const P = this.G.projectiles;
    if (!this.enabled || !this.fx || !P) return;
    if (P.sights)`, 'draw sight dots after final aim');
    code = replaceOnce(code, '    if (!P.beams) return;',
      '  }\n  _beams(P) {\n    const fx = this.fx;\n    if (!P.beams) return;', 'keep fired beam effects in FX update');
    code = replaceOnce(code,
      '      if (!s.visible || !a.alive || !this._near(s.position, 50)) return;',
      `      if (!s.visible || !a.alive) { clearChargerSightDot(s); return; }
      if (!this._near(s.position, 50)) return;`,
      'clear stale charger-dot hit when sight is hidden');
    code = replaceOnce(code,
      'const h = this.G.physics?.raycast(_v, _dir, 0.6, this.hit2, true);',
      'const h = cachedChargerSightDot(s) ?? this.G.physics?.raycast(_v, _dir, 0.6, this.hit2, true);',
      'reuse cached charger laser-dot hit');
    return "import { cachedChargerSightDot, clearChargerSightDot } from '../../patches/splatoon3/runtime/charger-sight-cache.mjs';\n" + code;
  }
  return code;
}
