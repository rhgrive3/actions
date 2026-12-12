// Final bare Topknot treatment. Work on the underside of the lower return
// only; the tie, upper return, free tips and all skin weights are immutable.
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
    return replaceOnce(code, displace, displace + plate, 'Knot lower seat form');
  }
  if (rel === 'src/game/character-mats.js') {
    return replaceOnce(code, mark, mark + shade, 'Knot lower seat shade');
  }
  return code;
}

