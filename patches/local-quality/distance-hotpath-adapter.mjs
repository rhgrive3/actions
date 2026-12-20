// Build-only exact-result distance broad phases. Boundary cases retain the
// original Math.hypot and footprint tests; gameplay thresholds never change.
export function adaptDistanceHotpath(rel, code, once) {
  if (rel === 'src/world/paint.js') {
    if (code.includes('const outer2 = outer * outer, inner2 = inner * inner;')) {
      throw new Error('INKWAVE quality patch conflict (paint distance bounds): already applied');
    }
    // r > .02 on this path. Squaring cannot underflow the thresholds. Overflow
    // and NaN comparisons fall through to the original scaled hypot. The 1e-12
    // relative margins are much larger than rounding in the few multiplies/adds.
    code = once(code, '    const cellA = f.cu * f.cv;',
      `    const cellA = f.cu * f.cv;
    const outer = r * (sourced ? 1 : WOB_MAX) * (1 + 1e-12);
    const inner = r * (sourced ? 1 - 1e-12 : 0.68 - 1e-12);
    const outer2 = outer * outer, inner2 = inner * inner;`, 'paint squared-distance bounds');
    code += `\n// Large explosion stamps can visit thousands of cells with the same seed.
// Rotate the unit vector instead of evaluating atan2 + seven trig functions
// per cell. Use the existing contour test for either numerical boundary.
let phaseSeed = NaN;
const phase = new Float64Array(14);
function outsideLargeBlob(px, py, r, seed) {
  const d = Math.sqrt(px*px + py*py);
  if (!(d > r*.68 && d < r*(WOB_MAX-1e-8))) {
    const exact = Math.hypot(px, py);
    return exact > r*WOB_MAX || (exact >= r*.68 && exact/(r*blobWobble(Math.atan2(py,px),seed)) > 1);
  }
  if (phaseSeed !== seed) {
    const angles = [seed*6.2831, seed*17, seed*41, seed*73, seed*29, seed*37.7, seed*53.3+2.1];
    for (let i=0; i<7; i++) {
      phase[2*i] = Math.cos(angles[i]);
      phase[2*i+1] = Math.sin(angles[i]);
    }
    phaseSeed = seed;
  }
  const x=px/d, y=py/d;
  const c2=x*x-y*y, s2=2*x*y;
  const c3=c2*x-s2*y, s3=s2*x+c2*y;
  const c5=c3*c2-s3*s2, s5=s3*c2+c3*s2;
  const c7=c5*c2-s5*s2, s7=s5*c2+c5*s2;
  const c6=c3*c3-s3*s3, s6=2*c3*s3;
  const c11=c6*c5-s6*s5, s11=s6*c5+c6*s5;
  const c17=c11*c6-s11*s6, s17=s11*c6+c11*s6;
  const a=Math.max(0,x*phase[10]+y*phase[11]), b=Math.max(0,x*phase[12]+y*phase[13]);
  const a4=a*a*a*a, a8=a4*a4, b4=b*b*b*b, b8=b4*b4, b16=b8*b8;
  const w=1 + .12*(s3*phase[0]+c3*phase[1]) + .08*(s5*phase[2]+c5*phase[3])
    + .05*(s7*phase[4]+c7*phase[5]) + .03*(s11*phase[6]+c11*phase[7])
    + .018*(s17*phase[8]+c17*phase[9]) + .17*a8*a8*a8*a4 + .12*b16*b16*b4;
  // The input is finite and normalized, seed is in [0,1]. Even the 36th
  // power multiplies rounding error far less than this relative guard.
  if (Math.abs(d-r*w) <= r*1e-8) return Math.hypot(px,py)/(r*blobWobble(Math.atan2(py,px),seed)) > 1;
  return d > r*w;
}
`;
    const original = `          const d = Math.hypot(px, py);
          if (d > r * (sourced ? 1 : WOB_MAX)) continue;
          if (sourced && d > r) continue;
          if (!sourced) {
          if (d >= r * 0.68 && d / (r * blobWobble(Math.atan2(py, px), seed)) > 1) continue; // PR1188: GPU body zero crossing
          }`;
    code = once(code, original,
      `          const d2 = px * px + py * py;
          if (d2 > outer2) continue;
          if (!(d2 < inner2)) {
            if (!sourced && r >= 1.5 && r <= 4 && seed >= 0 && seed <= 1 && typeof seed === 'number') {
              if (outsideLargeBlob(px, py, r, seed)) continue;
            } else {
${original}
            }
          }`, 'paint retain exact footprint near boundary');
  }

  return code;
}
