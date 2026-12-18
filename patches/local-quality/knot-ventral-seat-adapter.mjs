// Bare Topknot only: keep the seat, tie, roots and skin weights independent
// of the silhouette adjustment on the two free returns.
const skip = `        if(d>=1)continue;
        // Both leaf soles`;
const displace = '        q.addScaledVector(n,(sd.knotLower?0.0013:0.0011)*lip-(sd.knotLower?0.0113:0.0105)*center);';
const plate = `
        if (sd.knotLower && tube.cs[i] < -0.30) {
          // Seat the cup on a sloping oval rather than raising the whole
          // belly. Roll into the stem more gradually on the proximal side.
          const t = tube.t[i], sn = tube.sn[i];
          const radius = Math.hypot((t - 0.607) / 0.176, sn / 0.786);
          const proximal = 1 - sstep(0.45, 0.57, t);
          const seat = 1 - sstep(0.68 - 0.13 * proximal, 1.13 + 0.05 * proximal, radius);
          const plane = 0.077 + 0.31 * (q.z - HEAD_C.z + 0.220) + 0.005 * proximal;
          const recess = 0.012 * (1 - sstep(0.04, 0.73, radius));
          q.x += 0.002 * sn * seat;
          q.y += (plane + recess - (q.y - HEAD_C.y)) * seat;
        }`;
const finish = '      tube.geo.computeVertexNormals();\n    }\n    addTube(B, tube,';
const profile = `      // Treat each return in head space. Thin the dorsal shoulder of the
      // lower blade independently of its seated cup; bend the free ends about
      // their own sloping axes, without rescaling the attachment or the head.
      const lower = !!sd.knotLower;
      const start = lower ? 0.286 : 0.180, end = lower ? 0.411 : 0.378;
      const centerX = lower ? 0.009 : -0.013;
      for (let i = 0; i < p.count; i++) {
        const t = tube.t[i], cs = tube.cs[i];
        q.fromBufferAttribute(p, i).sub(HEAD_C);
        const r = -q.z;
        if (r <= 0.13 || (lower && cs < -0.25 && t < 0.805)) continue;
        const s = clamp((r - start) / (end - start), 0, 1);
        const bend = s * s * (3 - 2 * s);
        const axis = lower ? 0.120 - 0.28 * (r - 0.300) : 0.296 - 0.26 * (r - 0.240);
        const height = q.y - axis;
        const lateral = lower ? sstep(0.18, 0.29, r) * sstep(-0.17, 0.28, cs) : sstep(0.178, 0.25, r);
        const theta = (lower ? 0.55 : 0.42) * bend;
        const inset = lower
          ? 0.032 * (sstep(-0.10, 0.96, cs) * sstep(0.13, 0.248, r)) * (1 - sstep(0.31, 0.391, r))
          : 0.24 * height * sstep(0.178, 0.245, r);
        q.x += (centerX - q.x) * (lower ? 0.16 : 0.10) * lateral;
        q.y = axis + height * Math.cos(theta) - (lower ? 0.043 : 0.037) * s * s - inset;
        q.z = -r + (lower ? 0.024 : 0.014) * bend - height * Math.sin(theta);
        if (lower && cs > 0) {
          // Ease the raised shoulder into the round end on one continuous
          // arc. Beyond the last section t is constant, so continue by depth.
          const v = (t - 0.688) / 0.312 + Math.max(0, r - 0.366) / 0.097;
          const weight = cs * cs * sstep(0.64, 0.813, t) * (1 - sstep(0.374, 0.406, r));
          q.z += weight * (-0.284 - 0.078 * v - q.z);
          q.y += weight * (0.176 - 0.039 * v - 0.041 * v * v - q.y);
        }
        // Round the terminal section, tapering the offset to zero before
        // the end pole so duplicated azimuths cannot open a seam.
        if (lower) {
          const cap = sstep(0.268, 0.374, r) * (1 - sstep(0.38, 0.414, r));
          q.y += cap * (0.025 * cs + 0.009);
        } else {
          const cap = sstep(0.255, 0.345, r) * (1 - sstep(0.34, 0.378, r));
          q.y += cap * (0.020 * cs + 0.007);
        }
        // Continue the underside beyond the cup rather than leaving a
        // scallop between the cup and the free tip. Mirror this softening
        // on the upper return, without extending either end.
        const depth = -q.z;
        if (lower) {
          const sole = sstep(0.801, 0.904, t) * (1 - sstep(0.307, 0.364, depth)) * sstep(0.02, 0.9, -cs);
          const back = sstep(0.262, 0.342, depth) * (1 - sstep(0.344, 0.391, depth)) * sstep(0.01, 0.9, cs);
          q.y -= 0.014 * sole + 0.010 * back;
        } else {
          q.y += 0.009 * sstep(0.244, 0.318, depth) * (1 - sstep(0.317, 0.36, depth)) * sstep(0, 0.94, -cs);
          q.x += (centerX - q.x) * 0.028 * sstep(0.13, 0.185, depth) * (1 - sstep(0.190, 0.267, depth));
        }
        q.add(HEAD_C);
        p.setXYZ(i, q.x, q.y, q.z);
      }
`;
const mark = '                vec2 knotFoot = fwidth(knotUV);';
const shade = `
                // A matte crease follows the physical lip. Reuse the existing
                // knot footprint before narrowing to the lower inside face.
                if (knotCloseTissue && vBindPos.y < 1.39 && cs < -0.20) {
                  float cupRadius = length(vec2((t - 0.607) / 0.176, vSinA / 0.786));
                  float cupFoot = max(knotFoot.x / 0.176, knotFoot.y / 0.786);
                  float cupAA = clamp(cupFoot, 0.04, 0.36);
                  float resolvedCup = (1.0 - smoothstep(0.30, 0.88, cupFoot)) * smoothstep(0.20, 0.46, -cs);
                  float recess = 1.0 - smoothstep(0.18, 0.60 + 0.25 * cupAA, cupRadius);
                  float rolled = 1.0 - smoothstep(0.035, 0.17 + 0.25 * cupAA, abs(cupRadius - 0.67));
                  float seat = 1.0 - smoothstep(0.00, 0.17 + 0.16 * cupAA, abs(cupRadius - 0.90));
                  diffuseColor.rgb *= 1.0 + resolvedCup * (0.39 * rolled - 0.27 * recess - 0.22 * seat);
                }`;

export function adaptKnotVentralSeat(rel, code, replaceOnce) {
  if (rel === 'src/game/character-geo.js') {
    code = replaceOnce(code, skip, skip.replace('d>=1', 'd>=1 && !sd.knotLower'), 'Knot lower seat extent');
    code = replaceOnce(code, finish, profile + finish, 'Knot free blade contours');
    return replaceOnce(code, displace, displace + plate, 'Knot lower seat form');
  }
  if (rel === 'src/game/character-mats.js') {
    return replaceOnce(code, mark, mark + shade, 'Knot lower seat shade');
  }
  return code;
}
