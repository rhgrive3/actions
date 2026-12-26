// Shooter family models, group B (Splatoon 3 Ver.11.3.0 main weapons): Splattershot Pro, .96 Gal,
// Jet Squelcher, Splattershot Nova, L-3 Nozzlenose, H-3 Nozzlenose, Squeezer.
// Splattershot Pro and Jet Squelcher are solid models authored in metres from the official turntable
// videos (see their sections). The other five follow the official per-weapon 3D renders (Inkipedia
// "S3 Weapon Main <name> 3D", 400 px, muzzle to the right). Those renders are close perspective views, so each model traces the render's
// alpha silhouette (the IoU target) in the (z, y) plane, with the reference pixel frame of each render.
// Scale: the visible pistol handle below the receiver is 0.11 m, so s = 0.11 / handle length in
// reference pixels, with the handle centre at the origin. Internal model names come from Leanny/splat3
// ActorInfo (Fmdb). Everything is procedural geometry.
import { THREE, Pieces, M, V, at, box, lathe, zlathe, xlathe, ylathe, zcyl, xcyl, ycyl, ring, pipe, slab, topSlab, smoothOutline, rotateAbout,
  mirrored, pistolGrip, gripSpec, part, rebuild, TRIGGER_PIVOT } from './kit.mjs';

// Reference pixel -> weapon space for a side render: (gx, gy) = handle centre in the image, s = metres/pixel.
// Returns [z, y] so that slab / zlathe outlines take it directly.
const px = (gx, gy, s) => (x, y) => [(x - gx) * s, (gy - y) * s];
const PISTOL_RAKE = Math.atan2(0.25, 1);

/** A grip spec along an axis raked `rake` radians from vertical (top forward), through the origin. */
const rakedGrip = rake => gripSpec([0, 0, 0], [0, Math.cos(rake), Math.sin(rake)], [0, Math.sin(rake), -Math.cos(rake)]);
/** The native support-hand spec (fist round a handle, thumb up) tilted about X by `tilt`. */
function supportGrip(pos, tilt = 0) {
  const q = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), tilt);
  return gripSpec(pos, V(0, 1, -0.12).applyQuaternion(q), V(0.45, -0.05, -1).applyQuaternion(q));
}
/** Pistol grip raked `rake` radians (top forward) about the handle centre; returns the trigger pieces. */
const raked = (body, rake, opt) => pistolGrip(body, { ...opt, rake: rake - PISTOL_RAKE });
/** A tube lying in the side plane through reference pixels; sx places it across the weapon. */
const sideTube = (P, pts, r, sx = 0, seg = 2) => pipe(pts.map(([x, y]) => { const [z, yy] = P(x, y); return [sx, yy, z]; }), r, seg, 6);
/** A side-plane outline (reference pixels) extruded across the weapon; n > 0 smooths it. */
function side(P, pts, thick, n = 0) {
  const o = pts.map(([x, y]) => P(x, y));
  return slab(n ? smoothOutline(o, n) : o, thick, 0, 0.004);
}
/** Coaxial lathe closed at both ends: cap = [[radius px, x px], ...] (radius 0 at the back, front face last). */
function capLathe(P, s, cap, yAxis, seg = 24) {
  const Z = x => P(x, 0)[0];
  const prof = [[0, Z(cap[0][1])], ...cap.map(([r, x]) => [r * s, Z(x)]), [0, Z(cap[cap.length - 1][1])]];
  return zlathe(prof, 0, yAxis, 0, seg);
}

// ------------------------------------------------------------------------------------------ shared solid helpers
/** Fillet every corner of a closed 2D polygon [[a, b], ...] with radius r (n arc steps per corner). */
function roundPoly(pts, r, n = 3) {
  const out = [], m = pts.length;
  for (let i = 0; i < m; i++) {
    const p = pts[i], a = pts[(i - 1 + m) % m], b = pts[(i + 1) % m];
    const ua = [a[0] - p[0], a[1] - p[1]], ub = [b[0] - p[0], b[1] - p[1]];
    const la = Math.hypot(...ua), lb = Math.hypot(...ub), rr = Math.min(r, la * 0.45, lb * 0.45);
    if (rr < 1e-5) { out.push(p); continue; }
    const pa = [p[0] + ua[0] / la * rr, p[1] + ua[1] / la * rr], pb = [p[0] + ub[0] / lb * rr, p[1] + ub[1] / lb * rr];
    for (let k = 0; k <= n; k++) {   // quadratic Bézier through the corner
      const t = k / n, u = 1 - t;
      out.push([u * u * pa[0] + 2 * u * t * p[0] + t * t * pb[0], u * u * pa[1] + 2 * u * t * p[1] + t * t * pb[1]]);
    }
  }
  return out;
}
/** Side-profile solid: outline [[z, y], ...] with filleted corners, extruded `thick` across X about x. */
const sideSolid = (pts, thick, r = 0.004, bevel = 0.004, x = 0) => slab(roundPoly(pts, r, 2), thick, x, bevel);
/** Chamfered-rectangle loft along +Z: sections [{ z, y, w, h, c }] (full width / height, chamfer c). Flat facets. */
function chamferLoft(sections) {
  const ring = s => {
    const hw = s.w / 2, hh = s.h / 2, c = Math.min(s.c ?? 0.01, hw - 1e-4, hh - 1e-4), x0 = s.x ?? 0;
    return [[hw, hh - c], [hw - c, hh], [-hw + c, hh], [-hw, hh - c], [-hw, -hh + c], [-hw + c, -hh], [hw - c, -hh], [hw, -hh + c]]
      .map(([x, y]) => [x0 + x, s.y + y, s.z]);
  };
  const R = sections.map(ring), pos = [], idx = [];
  const quad = (a, b, c, d) => { const o = pos.length / 3; for (const v of [a, b, c, d]) pos.push(...v); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); };
  for (let k = 0; k < R.length - 1; k++) for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; quad(R[k][i], R[k][j], R[k + 1][j], R[k + 1][i]); }
  for (const [k, back] of [[0, true], [R.length - 1, false]]) {
    const o = pos.length / 3, s = sections[k]; pos.push(s.x ?? 0, s.y, s.z); for (const p of R[k]) pos.push(...p);
    for (let i = 0; i < 8; i++) { const a = o + 1 + i, b = o + 1 + (i + 1) % 8; back ? idx.push(o, b, a) : idx.push(o, a, b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** Flat-shaded triangles from vertex triples [[a, b, c], ...] (each a [x, y, z]); winding as given. */
function facets(tris) {
  const pos = [], idx = [];
  for (const t of tris) { const o = pos.length / 3; for (const v of t) pos.push(...v); idx.push(o, o + 1, o + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** Thin print decal lying on a side face (x = ±face) from a side outline [[z, y], ...]. */
const decal = (pts, sx, face) => slab(pts, 0.0008, sx * (face + 0.0004), 0);
/** A grip spec for a fore-grip along a horizontal tube (thumb toward the muzzle, wrist under and to the left). */
const tubeGrip = pos => gripSpec(pos, [0, 0, 1], [0.75, -0.62, -0.1]);

// ------------------------------------------------------------------------------------------ Splattershot Pro
// Wmn_Shooter_Expert. Proportions from the true-side frame of the official turntable "S3 Splattershot Pro
// FRZ-N model rotating.mp4" (same mesh, other kit; frame rotated so the barrel is level), colours and the
// ink parts from the base "S3 Weapon Main Splattershot Pro 3D" render (its pale tank is team ink, as on the
// Splattershot and in the S2/S3 promo art). Overall length ≈ 0.74 m (handle-scaled, image-estimated).
// Built as solids: a conical ink tank (wide at the back) with a navy collar and a domed rear, a thick red
// hose leaving the rear dome, looping round to the RIGHT flank only and running forward into the frame
// above the grip, a cream rail under the tank ending in a bracket with a navy knob, a faceted navy
// receiver with a swept sight crown and a thin blade on top, a silver wedge on each flank, an 8-sided
// nose cone with a red tip, a navy finned shroud (cream fins) under the receiver with a small red jet
// under the nose, and a raked navy grip with a red insert, red trigger and navy trigger guard.
function expert(d) {
  const C = { navy: '#2a4896', dnavy: '#1d3268', lnavy: '#3d62b8', cream: '#e7e3d6', silver: '#d6d3ca', red: '#e0262e',
    dred: '#a8151c', black: '#18191d' };
  const AX = 0.130, TY = 0.123, RAKE = 0.23;                    // barrel axis, tank axis, grip rake
  const body = new Pieces(), can = new Pieces(), trig = new Pieces();
  // ---- ink tank (team colour, pulses per shot): domed rear, cone forward, neck into the receiver
  const tr = z => 0.070 + (z + 0.20) * (0.044 - 0.070) / 0.296;
  can.add(zlathe([[0, -0.256], [0.045, -0.256], [0.055, -0.247], [0.063, -0.234], [0.0685, -0.218],
    [tr(-0.20), -0.20], [tr(0.0), 0.0], [tr(0.09), 0.09], [0.040, 0.10], [0.036, 0.106], [0.036, 0.165], [0, 0.165]], 0, TY, 0, 30), '#ecebe6');
  // navy collars: wide band at the shoulder, slim front band; a navy end cap closes the narrow back
  const band = (z0, z1, dr, col = C.navy) => body.add(zlathe([[0, z0], [tr(z0) + dr * 0.6, z0], [tr(z0) + dr, z0 + 0.004],
    [tr(z1) + dr, z1 - 0.004], [tr(z1) + dr * 0.6, z1], [0, z1]], 0, TY, 0, 30), col, M.gloss);
  band(-0.205, -0.163, 0.0065);
  band(0.083, 0.103, 0.006);
  body.add(zlathe([[0, -0.285], [0.030, -0.285], [0.042, -0.282], [0.0475, -0.275], [0.0485, -0.257], [0.046, -0.251], [0, -0.251]], 0, TY, 0, 30),
    C.navy, M.gloss);
  body.add(ring(0.0475, 0.0016, 0, TY, -0.268, 'z', 4, 30), C.dnavy, M.satin);
  // rear hose port: a grommet in the middle of the end cap
  body.add(zlathe([[0, -0.293], [0.016, -0.293], [0.0205, -0.289], [0.0205, -0.282], [0, -0.282]], 0, TY, 0, 18), C.lnavy, M.gloss);
  // ---- red hose: out of the rear end cap, a tight loop out to the right flank, forward and down into the frame
  const hose = [[0, TY, -0.284], [-0.003, TY, -0.302], [-0.019, TY - 0.003, -0.319], [-0.046, TY - 0.008, -0.325], [-0.071, TY - 0.015, -0.313],
    [-0.087, TY - 0.024, -0.286], [-0.093, TY - 0.033, -0.245], [-0.092, TY - 0.040, -0.17], [-0.087, TY - 0.046, -0.09],
    [-0.074, 0.074, -0.03], [-0.054, 0.069, 0.0], [-0.036, 0.066, 0.014]];
  body.add(pipe(hose, 0.0125, 56, 14), C.red, M.gloss);
  // navy clamp where the hose enters the frame, just above the grip
  body.add(sideSolid([[-0.022, 0.044], [0.03, 0.044], [0.03, 0.086], [-0.012, 0.086]], 0.026, 0.005, 0.004, -0.03), C.navy, M.gloss);
  // ---- cream rail under the tank, rear bracket with a navy knob
  body.add(sideSolid([[-0.218, 0.028], [-0.170, 0.030], [-0.165, 0.046], [0.0, 0.052], [0.12, 0.060], [0.15, 0.064], [0.15, 0.078],
    [0.0, 0.072], [-0.16, 0.064], [-0.17, 0.082], [-0.205, 0.082], [-0.222, 0.05]], 0.024, 0.006, 0.004), C.cream, M.satin);
  body.add(xlathe([[0, -0.024], [0.0115, -0.024], [0.0125, -0.02], [0.0125, 0.02], [0.0115, 0.024], [0, 0.024]], 0, 0.045, -0.196, 16), C.navy, M.gloss);
  for (const sx of [-1, 1]) body.add(xcyl(0.005, sx * 0.024, sx * 0.0262, 0.045, -0.196, 12), C.lnavy, M.gloss);
  // ---- receiver: faceted navy block from the tank neck to the nose flange
  body.add(chamferLoft([{ z: 0.138, y: AX - 0.002, w: 0.074, h: 0.086, c: 0.021 }, { z: 0.158, y: AX, w: 0.086, h: 0.098, c: 0.023 },
    { z: 0.262, y: AX, w: 0.090, h: 0.100, c: 0.024 }, { z: 0.268, y: AX, w: 0.100, h: 0.110, c: 0.027 }, { z: 0.282, y: AX, w: 0.100, h: 0.110, c: 0.027 }]),
    C.navy, M.gloss);
  // red mark on the exposed tank neck, dark panel line across the receiver flanks
  for (const sx of [-1, 1]) {
    body.add(box(0.003, 0.012, 0.016, sx * 0.0352, AX + 0.004, 0.122, 0.4, 6, 4), C.red, M.gloss);
    body.add(box(0.002, 0.05, 0.005, sx * 0.0452, AX - 0.004, 0.245, 0.3, 6, 4), C.dnavy, M.satin);
  }
  // nose cone: 8 facets with a lighter inset band, red tip with a dark bore
  body.add(at(lathe([[0, 0.278], [0.057, 0.278], [0.057, 0.292], [0.051, 0.302], [0.040, 0.34], [0.034, 0.362], [0.030, 0.368], [0, 0.368]], 8)
    .rotateY(Math.PI / 8).rotateX(Math.PI / 2), 0, AX, 0), C.navy, M.gloss);
  body.add(at(lathe([[0.0472, 0.312], [0.0482, 0.315], [0.0452, 0.329], [0.0442, 0.326]], 8).rotateY(Math.PI / 8).rotateX(Math.PI / 2), 0, AX, 0),
    C.lnavy, M.gloss);
  body.add(zlathe([[0, 0.363], [0.0205, 0.363], [0.0216, 0.372], [0.0208, 0.388], [0.0165, 0.398], [0.0078, 0.4015], [0.0066, 0.3965], [0, 0.3965]],
    0, AX, 0, 22), C.red, M.gloss);
  body.add(zcyl(0.0067, 0.393, 0.3968, 0, AX, 14), C.dred, M.satin);
  // silver wedges on both flanks: apex pointing back, ridge level with the barrel
  for (const sx of [-1, 1]) {
    const A = [sx * 0.040, AX, 0.150], T = [sx * 0.045, AX + 0.043, 0.276], O = [sx * 0.070, AX, 0.276], B = [sx * 0.045, AX - 0.041, 0.276];
    const tris = [[A, O, T], [A, B, O], [T, O, B]];
    body.add(facets(sx < 0 ? tris : tris.map(([a, b, c]) => [a, c, b])), C.silver, M.gloss);
  }
  // ---- sight crown on top: swept rear fin, raised block with a cross knob, thin blade behind the nose
  body.add(sideSolid([[0.032, 0.242], [0.052, 0.236], [0.078, 0.214], [0.104, 0.206], [0.11, 0.174], [0.07, 0.174], [0.05, 0.196]], 0.014, 0.004, 0.003),
    C.navy, M.gloss);
  body.add(sideSolid([[0.084, 0.174], [0.09, 0.206], [0.118, 0.224], [0.150, 0.231], [0.190, 0.231], [0.206, 0.218], [0.214, 0.198], [0.22, 0.174]],
    0.044, 0.005, 0.005), C.navy, M.gloss);
  for (const sx of [-1, 1]) body.add(decal(roundPoly([[0.122, 0.212], [0.188, 0.218], [0.199, 0.206], [0.13, 0.202]], 0.002), sx, 0.022), C.cream, M.print);
  body.add(xlathe([[0, -0.027], [0.0105, -0.027], [0.0115, -0.023], [0.0115, 0.023], [0.0105, 0.027], [0, 0.027]], 0, 0.226, 0.104, 16), C.dnavy, M.gloss);
  body.add(sideSolid([[0.254, 0.176], [0.282, 0.176], [0.274, 0.196], [0.270, 0.252], [0.263, 0.253], [0.260, 0.198]], 0.006, 0.002, 0.0015),
    C.silver, M.gloss);
  // ---- under the receiver: cream frame, navy finned shroud (cream fins in its slots), small red jet
  body.add(sideSolid([[-0.03, 0.046], [0.10, 0.050], [0.29, 0.066], [0.29, 0.086], [0.10, 0.086], [-0.03, 0.074]], 0.030, 0.004, 0.004), C.cream, M.satin);
  body.add(sideSolid([[0.118, 0.088], [0.288, 0.088], [0.300, 0.064], [0.290, 0.040], [0.262, 0.024], [0.160, 0.026], [0.130, 0.040]],
    0.064, 0.007, 0.006), C.navy, M.gloss);
  for (const sx of [-1, 1]) for (let k = 0; k < 4; k++) {
    const z = 0.168 + k * 0.03;
    body.add(rotateAbout(box(0.004, 0.044, 0.011, sx * 0.0322, 0.058, z, 0.3, 6, 4), [1, 0, 0], -0.42, [0, 0.058, z]), C.cream, M.satin);
  }
  body.add(zlathe([[0, 0.268], [0.0095, 0.268], [0.0095, 0.300], [0.0082, 0.306], [0.0042, 0.307], [0, 0.307]], 0, 0.056, 0, 16), C.red, M.gloss);
  // ---- raked navy grip (fist round the native handle axis), red insert, red trigger, navy guard
  const grip = new Pieces();
  grip.add(sideSolid([[-0.017, -0.050], [-0.023, -0.060], [0.018, -0.062], [0.020, -0.052], [0.0145, -0.03], [0.0155, 0.0], [0.0145, 0.03],
    [0.016, 0.056], [-0.018, 0.056], [-0.0165, 0.0]], 0.027, 0.006, 0.0065), C.navy, M.rubber);
  for (const sx of [-1, 1]) grip.add(decal(roundPoly([[0.004, 0.006], [0.0135, 0.006], [0.0135, 0.04], [0.004, 0.036]], 0.002), sx, 0.0135), C.red, M.gloss);
  body.merge(grip.transform(g => g.rotateX(RAKE)));
  trig.add(sideSolid([[0.025, 0.036], [0.033, 0.033], [0.037, 0.021], [0.035, 0.008], [0.029, 0.004], [0.030, 0.016], [0.027, 0.030]], 0.007, 0.002, 0.0015),
    C.red, M.gloss);
  body.add(sideSolid([[0.012, -0.004], [0.062, -0.006], [0.074, 0.004], [0.074, 0.05], [0.063, 0.05], [0.063, 0.011], [0.058, 0.006], [0.016, 0.006]],
    0.011, 0.003, 0.003), C.navy, M.gloss);
  return rebuild(d, {
    body, ink: new Pieces(),
    parts: { can: part(can, [0, TY, -0.07], 'ink'), trigger: part(trig, TRIGGER_PIVOT) },
    gripR: rakedGrip(RAKE),
    // S2/S3 promo art: the left palm sits under the finned shroud below the receiver
    gripL: supportGrip([0, 0.03, 0.205], 0),
    muzzle: [0, AX, 0.402],
  });
}

// ------------------------------------------------------------------------------------------ .96 Gal
function heavy(d) {
  // S3 standard .96 Gal. Measured on the 1280x720 Nintendo turntable at 7.50 s:
  // total 820 px; tank L=268 / D=214; purifier L=280; axis (786,326)-(1061,326).
  // Preserve the already-shipped muzzle, right-hand and support-hand frames.
  // 0.0006 m/px is a visual scale, not a claim about retail world units.
  const u = .0006, AX = .065, END = .38625;
  const Z = x => END + (x - 1061) * u, Y = y => AX + (326 - y) * u;
  const C = { black:'#27282b', edge:'#484a4b', pink:'#dc167f', metal:'#a7aaa9', rim:'#c6c8c2', quartz:'#babba7' };
  const body = new Pieces(), can = new Pieces(), label = new Pieces();
  const TY=Y(349); // measured bottle axis is 23 reference pixels below the purifier axis
  const sideAt = (points, width, x = 0, bevel=.0015, holes=[]) =>
    slab(points.map(([z,y])=>[Z(z),Y(y)]),width,x,bevel,holes.map(h=>h.map(([z,y])=>[Z(z),Y(y)])));
  const tubeAt = (points, radius, x=0) => pipe(points.map(([z,y])=>[x,Y(y),Z(z)]),radius,Math.max(8,points.length*3),6);
  // The water-cooler bottle has two broad end ribs and a recessed centre belt.
  const tankProfile = [[0,491],[91,491],[101,499],[107,512],[108,560],[104,575],
    [93,590],[91,606],[91,646],[96,660],[107,674],[108,739],[102,754],[88,765],[0,768]];
  can.add(zlathe(tankProfile.map(([r,z])=>[r*u,Z(z)]),0,TY,0,40),'#f4f1e7',M.gloss);
  // White maker mark on both flanks follows the native can animation through the
  // existing per-model animation callback. It is not a static floating decal.
  const tankRadius=z=>{for(let k=1;k<tankProfile.length;k++){const[a,x]=tankProfile[k-1],[b,y]=tankProfile[k];if(z<=y&&y>x)return(a+(b-a)*(z-x)/(y-x))*u;}return 91*u;};
  const mark=(points,r,sx)=>{
    const curve=new THREE.CatmullRomCurve3(points.map(([z,y])=>new THREE.Vector3(0,Y(y),Z(z)))),n=Math.max(10,points.length*2),pos=[],ii=[];
    for(let k=0;k<=n;k++){const p=curve.getPoint(k/n),t=curve.getTangent(k/n);for(const sign of[1,-1]){
      const yy=p.y+sign*t.z*r,zz=p.z-sign*t.y*r,rr=tankRadius(1061+(zz-END)/u);
      pos.push(sx*(Math.sqrt(Math.max(.00005,rr*rr-(yy-TY)*(yy-TY)))+.00065),yy,zz);
    }}
    for(let k=0;k<n;k++){const a=k*2;if(sx<0)ii.push(a,a+1,a+3,a,a+3,a+2);else ii.push(a,a+3,a+1,a,a+2,a+3);}
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geo.setIndex(ii);geo.computeVertexNormals();return geo;
  };
  for(const sx of[-1,1]){
    for(const yy of[292,303,314])label.add(mark([[603,yy],[596,yy+5],[595,yy+13],[601,yy+21],[621,yy+24],[635,yy+20],[638,yy+12]],.00165,sx),'#e8e6d7',M.print);
    label.add(mark([[639,290],[643,298],[639,307]],.0021,sx),'#e8e6d7',M.print);
    label.add(mark([[604,334],[628,334],[637,340],[637,349],[628,354],[604,354]],.0024,sx),'#e8e6d7',M.print);
    for(const zz of[604,612])label.add(mark([[zz,328],[zz,333]],.0016,sx),'#e8e6d7',M.print);
    label.add(mark([[604,364],[629,364],[641,370],[642,381]],.0023,sx),'#e8e6d7',M.print);
    label.add(mark([[631,386],[624,380],[614,380],[608,386],[610,393]],.0023,sx),'#e8e6d7',M.print);
    const oval=[];for(let k=0;k<=28;k++){const t=k*Math.PI*2/28;oval.push([621+17*Math.cos(t),410+13*Math.sin(t)]);}label.add(mark(oval,.0023,sx),'#e8e6d7',M.print);
    for(const yy of[335,349,365,380])label.add(mark([[653,yy],[657,yy+2],[657,yy+7],[651,yy+8]],.00075,sx),'#e8e6d7',M.print);
  }
  // Separate cast caps, two uprights and the top straps. The central gap stays open.
  for (const [a,b] of [[482,494],[763,782]]) {
    body.add(zlathe([[0,Z(a)],[103*u,Z(a)],[107*u,Z(a+3)],[107*u,Z(b-3)],[98*u,Z(b)],[0,Z(b)]],0,TY,0,32),C.black,M.satin);
  }
  for (const [a,b] of [[479,584],[662,756]]) {
    body.add(box(.037,19*u,(b-a)*u,0,Y(228),Z((a+b)/2),.16,8,4),C.black,M.satin);
    body.add(box(.038,21*u,9*u,0,Y(231),Z(b-3),.18,8,4),C.pink,M.gloss);
  }
  // Stock is an open triangular brace, with a thin curved butt and a vented upper pad.
  body.add(sideAt([[242,265],[392,233],[410,328],[304,369],[286,458],[273,452]],.044,0,.002,
    [[[307,350],[398,327],[310,409]]]),C.black,M.satin);
  body.add(sideAt([[240,264],[250,263],[293,456],[285,461]],.049,0,.001),C.edge,M.satin);
  body.add(sideAt([[395,254],[478,231],[481,250],[400,275]],.018),C.black,M.satin);
  for (const sx of [-1,1]) {
    for (const [x,y] of [[275,316],[305,310],[340,302],[283,331],[316,325],[349,318]])
      body.add(box(.001,7*u,22*u,sx*.0225,Y(y),Z(x),.2,4,4), '#101216',M.rubber);
    body.add(tubeAt([[470,224],[465,266],[480,280],[492,278]],.0024,sx*.019),C.metal,M.metal);
  }
  // Visible raked pistol and trigger retain their native attachment/recoil frame.
  const trig = raked(body,.40,{color:C.pink,triggerColor:C.black,guard:false,baseColor:C.black});
  body.add(sideAt([[382,361],[425,327],[472,303],[494,340],[491,393],[460,408],[451,383],[420,397]],.028),C.pink,M.gloss);
  // The long wire guard terminates at the tank's front saddle, not a loose V in space.
  for (const sx of [-1,1]) body.add(tubeAt([[359,479],[401,507],[617,506],[667,458],[746,458],[755,444]],.0022,sx*.013),C.metal,M.metal);
  body.add(sideAt([[666,459],[745,458],[751,471],[655,471]],.033),C.black,M.satin);
  // Upper sight is a pierced loop. Its side profile is broad only in the axial view.
  body.add(sideAt([[749,283],[761,246],[777,214],[791,176],[802,159],[817,157],[813,191],[801,241],[798,288]],.014,0,.002),C.black,M.satin);
  body.add(ring(.019,.0035,0,0,0,'z',6,28).rotateX(-.30).translate(0,Y(196),Z(794)),C.edge,M.satin);
  // Short neck, the long packed purifier and a separate circumferential front clamp.
  body.add(zcyl(50*u,Z(780),Z(853),0,AX,32),C.quartz,M.gloss);
  body.add(zlathe([[0,Z(780)],[56*u,Z(783)],[56*u,Z(800)],[48*u,Z(808)],[0,Z(808)]],0,AX,0,32),C.black,M.satin);
  body.add(zcyl(46*u,Z(808),Z(1021),0,AX,40),'#c6c3ac',M.gloss);
  // Deterministic faceted aggregate; no image texture or per-frame work.
  const pos=[],norm=[],col=[],mat=[],idx=[];
  const palette=['#e0d7bf','#b5af94','#ccc5a9','#8d917f','#e1dfc7'].map(c=>new THREE.Color(c));
  const sectors=42,rows=30;
  // 6-8 reference-pixel mineral granules, staggered and irregular rather than brick strips.
  for(let k=0;k<rows;k++)for(let j=0;j<sectors;j++){
    const seed=((k+3)*92821+(j+5)*68917)%997;
    const angle=(j+(k%2)*.5+(seed%13-6)*.019)*Math.PI*2/sectors;
    const zz=813+(1017-813)*(k+.5)/rows+(seed%7-3)*.27;
    const radius=(46.1+(seed%5)*.24)*u,c=palette[seed%palette.length];
    const points=[[angle,Z(zz)]];
    for(let e=0;e<6;e++){const t=e*Math.PI/3,sh=.83+((seed*(e+3))%19)*.013;
      points.push([angle+Math.cos(t)*(Math.PI/sectors)*sh,Z(zz+Math.sin(t)*3.6*sh)]);}
    const base=pos.length/3,shade=.91+(seed%13)*.007;
    for(let n=0;n<7;n++){const[t,z]=points[n],r=radius+(n===0?.4:0)*u;
      pos.push(Math.cos(t)*r,AX+Math.sin(t)*r,z);norm.push(Math.cos(t),Math.sin(t),0);
      col.push(c.r*shade,c.g*shade,c.b*shade);mat.push(M.satin);}
    for(let e=0;e<6;e++)idx.push(base,base+e+1,base+(e+1)%6+1);
  }

  const gravel=new THREE.BufferGeometry();gravel.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));gravel.setAttribute('normal',new THREE.Float32BufferAttribute(norm,3));gravel.setAttribute('color',new THREE.Float32BufferAttribute(col,3));gravel.setAttribute('aMat',new THREE.Float32BufferAttribute(mat,1));gravel.setIndex(idx);body.list.push(gravel);
  body.add(zlathe([[0,Z(837)],[53*u,Z(837)],[57*u,Z(845)],[57*u,Z(881)],[50*u,Z(889)],[0,Z(889)]],0,AX,0,32),C.black,M.satin);
  // Front clamp is a wide pierced paddle; its lower eye stays open in three-quarter views.
  body.add(sideAt([[851,358],[886,357],[899,404],[925,478],[926,501],[915,516],[901,507],[883,470],[866,415]],.016,0,.003,
    [[[903,467],[914,486],[914,501],[906,496]]]),C.black,M.satin);
  body.add(zlathe([[0,Z(1016)],[51*u,Z(1016)],[54*u,Z(1020)],[54*u,Z(1058)],[49*u,Z(1061)],
    [36*u,Z(1061)],[36*u,Z(1047)],[0,Z(1047)]],0,AX,0,40),C.rim,M.metal);
  body.add(zcyl(36*u,Z(1047.2),Z(1048),0,AX,32),'#202126',M.rubber);
  body.add(ring(42*u,3.2*u,0,AX,Z(1060),'z',6,36),C.pink,M.gloss);
  body.add(zlathe([[54.4*u,Z(1021)],[54.8*u,Z(1021)],[54.8*u,Z(1034)],[54.4*u,Z(1034)]],0,AX,0,40),'#c1a839',M.satin);
  for(let j=0;j<8;j++){const a=j*Math.PI/4;body.add(box(.005,.008,.004,Math.cos(a)*55.2*u,AX+Math.sin(a)*55.2*u,Z(1028),.2,4,4),j%2?C.pink:'#68645a',M.satin);}
  for(const sx of [-1,1]){
    body.add(xcyl(.004,sx*.015,sx*.018,Y(319),Z(468),10),C.metal,M.metal);
    body.add(xcyl(.004,sx*.012,sx*.015,Y(483),Z(909),10),C.metal,M.metal);
  }
  return rebuild(d,{body,ink:new Pieces(),parts:{can:part(can,[0,TY,(Z(491)+Z(768))/2],'ink'),canLabel:part(label,[0,TY,(Z(491)+Z(768))/2],'body'),trigger:part(trig,TRIGGER_PIVOT)},
    gripR:rakedGrip(.40),gripL:supportGrip([0,.01,.265],0),muzzle:[0,.065,.38625]});
}

// ------------------------------------------------------------------------------------------ Jet Squelcher
// Each station is [z, bottom y, top y, half width]. The chamfered section
// resizes along the length, so viewed from the front it is not a constant slab.
function jetShell(stations) {
  const oct=[[-.54,-1],[.54,-1],[1,-.68],[1,.60],[.58,1],[-.58,1],[-1,.60],[-1,-.68]];
  const vertices=[],index=[];
  for(const [z,b,t,w] of stations)for(const [x,y] of oct)vertices.push(w*x,(b+t)/2+(t-b)*y/2,z);
  for(let j=0;j+1<stations.length;j++)for(let k=0;k<8;k++){
    const n=(k+1)%8,a=j*8+k,b=j*8+n,c=a+8,e=b+8;index.push(a,b,e,a,e,c);
  }
  const last=8*(stations.length-1);
  for(let i=1;i<7;i++)index.push(0,i+1,i,last,last+i,last+i+1);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));g.setIndex(index);g.computeVertexNormals();return g;
}
function longJet(d) {
  const C = { teal: '#0d6366', dteal: '#0a4f52', core: '#2a2e30', black: '#151618', white: '#eceee8', red: '#c8312c', steel: '#8b9196' };
  const LY = 0.0627, RAKE = 0.28;                                // lance axis height, handle rake
  const body = new Pieces(), ink = new Pieces(), trig = new Pieces();
  // a +X-facing detail placed on side sx (mirrored with valid winding for the right side)
  const onSide = (g, sx, x, y, z) => { if (sx > 0) return at(g, x, y, z); const m = mirrored(g); g.dispose(); return at(m, -x, y, z); };
  // The stepped rear receiver, tapered forehousing and narrow tubular sleeve
  // are separate physical volumes. A low cutaway exposes the black spine.
  const NW=.049;
  body.add(jetShell([[-.139,.101,.157,.024],[-.127,.084,.185,.039],[-.094,.074,.186,.041],
    [-.028,.070,.174,.041],[.069,.064,.151,.034],[.144,.048,.128,.030],[.222,.043,.108,.026],
    [.268,.047,.100,.025],[.303,.047,.087,.021],[.322,.053,.078,.017]]),C.teal,M.satin);
  body.add(jetShell([[-.130,.083,.150,.025],[-.096,.063,.134,.033],[-.034,.048,.125,.032],
    [.068,.049,.102,.025],[.141,.044,.087,.022],[.224,.034,.082,.021],[.303,.050,.075,.014]]),C.core,M.rubber);
  body.add(jetShell([[-.144,.106,.159,.023],[-.138,.097,.171,.032],[-.124,.091,.174,.035],[-.117,.096,.173,.035]]),C.black,M.rubber);
  // Separately fitted near/far armor panels are visibly recessed in front,
  // not one thickness across receiver, sleeve and turn-adjuster.
  for(const sx of [-1,1])body.add(slab([[-.108,.162],[-.057,.165],[.036,.146],[.093,.131],
    [.095,.104],[.027,.090],[-.065,.093],[-.107,.119]],.009,sx*.036,.003),C.teal,M.satin);
  const FX=.041;
  for (const sx of [-1, 1]) {
    const along = (z0, z1, y0, h) => { const k = -0.165; return [[z0, y0 + k * z0], [z1, y0 + k * z1], [z1, y0 + h + k * z1], [z0, y0 + h + k * z0]]; };
    body.add(decal(along(-0.083, -0.012, 0.152, 0.011), sx, FX), C.white, M.print);
    body.add(decal(along(-0.068, -0.03, 0.1555, 0.0035), sx, FX + 0.0002), C.red, M.print);
    for (let k = 0; k < 6; k++) body.add(decal(along(-0.082, -0.018, 0.1425 - k * 0.0072, 0.0028), sx, FX), C.black, M.print);
    body.add(decal([[0.030, 0.104], [0.050, 0.104], [0.040, 0.121]], sx, FX), C.white, M.print);
    body.add(decal([[0.034, 0.1065], [0.046, 0.1065], [0.040, 0.117]], sx, FX + 0.0002), C.teal, M.print);
    body.add(decal(roundPoly([[0.057, 0.100], [0.073, 0.100], [0.073, 0.116], [0.057, 0.116]], 0.008, 2), sx, FX), C.white, M.print);
    body.add(decal(roundPoly([[0.080, 0.097], [0.091, 0.097], [0.091, 0.113], [0.080, 0.113]], 0.002), sx, FX), C.white, M.print);
    body.add(decal(along(0.026, 0.096, 0.101 - 0.0145, 0.0022), sx, FX), C.white, M.print);
    for (const [z,y] of [[-.072,.105],[.083,.111]]) {
      body.add(xcyl(.0042,sx*FX,sx*(FX+.0015),y,z,8),C.steel,M.metal);
      body.add(decal([[z-.002,y-.00055],[z+.002,y-.00055],[z+.002,y+.00055],[z-.002,y+.00055]],sx,FX+.0016),C.black,M.print);
    }
    // big eight-sided knob low on the neck, on a round washer
    const kz = .219, ky = .059, f = NW / 2 + .0015;
    body.add(onSide(xlathe([[0, 0], [0.027, 0], [0.027, 0.005], [0, 0.005]], 0, 0, 0, 24), sx, f, ky, kz), C.black, M.rubber);
    body.add(onSide(xlathe([[0, 0.004], [0.0305, 0.004], [0.034, 0.008], [0.034, 0.016], [0.028, 0.020], [0.015, 0.0215], [0, 0.022]], 0, 0, 0, 8)
      .rotateX(Math.PI / 8), sx, f, ky, kz), C.black, M.satin);
    body.add(onSide(xlathe([[0, 0.0212], [0.009, 0.0212], [0.0095, 0.0235], [0, 0.024]], 0, 0, 0, 16), sx, f, ky, kz), C.core, M.satin);
  }
  // small knurled button on the right cheek
  body.add(onSide(xlathe([[0, 0], [0.0085, 0], [0.0085, 0.008], [0.007, 0.0095], [0, 0.0095]], 0, 0, 0, 14), -1, FX - 0.001, 0.086, 0.158),
    C.black, M.rubber);
  // Broad grooved plug transitions abruptly to a slimmer lance. Its first
  // black cuff is in front of the armor, not buried inside an equal-width shell.
  body.add(zlathe([[0,.290],[.018,.290],[.025,.310],[.028,.329],[.028,.346],[.022,.358],
    [.022,.379],[.018,.387],[.013,.404],[.008,.410],[0,.410]],0,LY,0,19),C.black,M.rubber);
  for(let k=0;k<4;k++)body.add(ring(.0233,.0021,0,LY,.348+k*.009,'z',4,14),k%2?'#394544':'#465352',M.satin);
  body.add(zcyl(.0061,.401,.557,0,LY,14),C.black,M.metal);
  ink.add(zlathe([[0, 0.548], [0.0095, 0.548], [0.0105, 0.556], [0.019, 0.561], [0.0238, 0.569], [0.0238, 0.582], [0.0212, 0.585], [0.0212, 0.591],
    [0.0238, 0.594], [0.0238, 0.603], [0.0212, 0.606], [0.0212, 0.612], [0.0238, 0.615], [0.0232, 0.652], [0.0205, 0.661], [0.0085, 0.6635],
    [0.0045, 0.659], [0, 0.659]], 0, LY, 0, 26), '#cfe5de', M.gloss);
  // Recessed nozzle ring is separate from the two knurled collars; the
  // stock photo shows both the silver bead and its little dark central bore.
  body.add(zcyl(0.0046, 0.655, 0.6602, 0, LY, 12), C.black, M.satin);
  body.add(ring(.0134,.0011,0,LY,.658,'z',4,16),'#a2b5b1',M.metal);
  for(let i=0;i<4;i++){
    const k=i*Math.PI/2, r=.017;
    body.add(zcyl(.0027,.653,.659,Math.cos(k)*r,LY+Math.sin(k)*r,7),'#464f4f',M.satin);
  }
  // A pendant hose below the lance bridges the real open channel without
  // the old symmetrical loop projecting over the top silhouette.
  body.add(ycyl(.006,LY-.024,LY-.012,-.006,.372,11),C.black,M.rubber);
  body.add(pipe([[-.006,LY-.018,.372],[-.012,.029,.367],[-.020,.016,.356],[-.024,.003,.331],
    [-.027,-.021,.294],[-.022,-.046,.258],[-.014,-.052,.241]],.0037,23,6),C.black,M.rubber);
  // The pump keeps an air gap below the lance. The real leading case stops
  // at a cropped chamfer with a thick nose, not a pointed lower hook.
  body.add(jetShell([[-.132,-.147,-.049,.029],[-.088,-.154,-.041,.040],[-.008,-.151,-.031,.042],
    [.083,-.143,-.028,.039],[.146,-.124,-.031,.033],[.201,-.109,-.037,.029],
    [.247,-.104,-.039,.027],[.283,-.101,-.034,.026],[.304,-.098,-.039,.024],
    [.318,-.090,-.052,.020]]),C.teal,M.satin);
  body.add(jetShell([[.247,-.048,-.027,.020],[.280,-.059,-.025,.023],[.298,-.075,-.023,.025],
    [.313,-.081,-.026,.021],[.321,-.081,-.038,.017]]),C.core,M.satin);
  body.add(zlathe([[0,.301],[.010,.301],[.014,.306],[.017,.312],[.016,.319],[.014,.323],
    [.010,.324],[.006,.324],[0,.320]],0,-.053,0,14),C.steel,M.metal);
  const LX=.041;
  for(const sx of [-1,1]) {
    // Both rear arms flank a visible D void. They are not a filled silhouette.
    body.add(slab([[-.176,-.038],[-.143,-.039],[-.088,-.049],[-.101,-.064],[-.147,-.063],[-.171,-.059]],
      .012,sx*.022,.0028),C.teal,M.satin);
    body.add(slab([[-.170,-.131],[-.138,-.129],[-.106,-.115],[-.092,-.130],[-.119,-.151],
      [-.166,-.154],[-.178,-.147]],.013,sx*.022,.0028),C.teal,M.satin);
    body.add(slab([[-.108,-.093],[-.058,-.095],[.012,-.080],[.072,-.075],[.110,-.085],
      [.075,-.121],[.005,-.142],[-.080,-.151],[-.106,-.132]],.006,sx*.040,.0018),C.teal,M.satin);
    const plate=(pts,color=C.black)=>body.add(decal(pts,sx,LX+.003),color,M.print);
    for(let k=0;k<5;k++){const z=-.065+k*.021;plate([[z,-.139],[z+.007,-.137],[z+.014,-.112],[z+.007,-.114]]);}
    for(const [z,y] of [[-.070,-.080],[.050,-.097]])body.add(xcyl(.004,sx*(LX+.0004),sx*(LX+.004),y,z,9),C.steel,M.metal);
  }
  body.add(ylathe([[0,-.144],[.0095,-.144],[.0105,-.137],[.0105,-.064],[.0095,-.057],[0,-.057]],0,0,-.167,14),C.black,M.rubber);
  for(let k=0;k<7;k++)body.add(ring(.0105,.0022,0,-.132+k*.0105,-.167,'y',3,10),C.black,M.rubber);
  // Open upper tray and two metal sockets on the lower tip.
  body.add(topSlab([[-.029,.090],[.029,.090],[.026,.196],[.021,.247],[.018,.286],
    [.012,.299],[-.012,.299],[-.018,.286],[-.021,.247],[-.026,.196]],.008,-.042,.0023),C.core,M.rubber);
  body.add(ycyl(.009,-.050,-.041,-.012,.240,12),C.black,M.rubber);
  for(const z of [.136,.190,.224]) {
    body.add(ycyl(.0087,-.046,-.035,0,z,6),C.black,M.satin);
    body.add(ycyl(.0050,-.036,-.030,0,z,8),C.steel,M.metal);
  }
  // ---- raked teal handle between the two bodies (fist round the native axis), six side slots, dark trigger
  const handle = new Pieces();
  handle.add(sideSolid([[-0.025, -0.060], [0.021, -0.060], [0.025, -0.03], [0.026, 0.0], [0.024, 0.062], [-0.024, 0.062], [-0.027, 0.0]],
    0.034, 0.008, 0.008), C.teal, M.satin);
  for (const sx of [-1, 1]) for (let k = 0; k < 6; k++) {
    const y = -0.034 + k * 0.0115;
    handle.add(decal(roundPoly([[-0.014, y], [0.014, y + 0.002], [0.014, y + 0.0058], [-0.014, y + 0.0038]], 0.0014, 1), sx, 0.016), C.black, M.print);
  }
  body.merge(handle.transform(g => g.rotateX(RAKE)));
  trig.add(sideSolid([[0.024, 0.040], [0.033, 0.036], [0.037, 0.024], [0.035, 0.012], [0.029, 0.008], [0.030, 0.020], [0.026, 0.033]], 0.010, 0.002, 0.002),
    C.black, M.rubber);
  return rebuild(d, {
    body, ink,
    parts: { trigger: part(trig, TRIGGER_PIVOT) },
    gripR: rakedGrip(RAKE),
    // the support hand closes round the front of the gun neck, under the knobs (image-estimated)
    gripL: tubeGrip([0, 0.03, 0.26]),
    muzzle: [0, LY, 0.664],
  });
}

// ------------------------------------------------------------------------------------------ Splattershot Nova
function nova(d) {
  // S3 standard turntable, 7.50 s, upper shaft (842,335)->(962,353), roll +8.5308°.
  // Side widths: rear bottle426px / D182px, front bulb130px, complete silhouette719px.
  // Geometry records the visible upper mouth and closed lower pump. The previously shipped
  // gameplay muzzle remains unchanged until the separate firing-outlet review is resolved.
  const oldP=px(118,265,.11/66),muzzle=[0,oldP(0,237)[1],oldP(384,0)[0]];
  const u=.11/130,Z=x=>(x-439)*u,Y=y=>(475-y)*u,AX=Y(310);
  const C={frame:'#302936',edge:'#514856',white:'#e2e4dc',yellow:'#d5dc28',purple:'#5f479f',metal:'#a7ada9',dark:'#16171d'};
  const body=new Pieces(),can=new Pieces();
  const panel=(pts,width,x=0,holes=[])=>slab(pts.map(([z,y])=>[Z(z),Y(y)]),width,x,.002,holes.map(h=>h.map(([z,y])=>[Z(z),Y(y)])));
  const tube=(pts,r,x=0)=>pipe(pts.map(([z,y])=>[x,Y(y),Z(z)]),r,Math.max(10,pts.length*4),6);
  const rear=[[0,242],[44,250],[71,272],[87,302],[91,337],[91,453],[86,526],[78,588],[66,641],[42,666],[0,677]];
  can.add(zlathe(rear.map(([r,z])=>[r*u,Z(z)]),0,Y(291),0,40),C.white,M.gloss);
  can.add(zlathe([[0,Z(684)],[43*u,Z(697)],[62*u,Z(721)],[68*u,Z(753)],[66*u,Z(778)],[49*u,Z(807)],[0,Z(821)]],0,Y(288),0,36),C.white,M.gloss);
  // Two sculpted chassis cheeks reveal the lobed bottle and the lower teardrop window.
  const outline=[[281,376],[354,361],[413,327],[470,288],[493,288],[545,319],[580,322],[618,313],[643,291],[652,265],[646,235],
    [629,215],[596,206],[565,213],[538,238],[516,246],[505,241],[508,220],[503,207],[466,203],[442,211],[422,234],[402,245],
    [384,246],[374,236],[394,220],[402,197],[474,195],[540,195],[623,196],[657,205],[678,226],[693,245],[709,245],
    [686,280],[677,322],[685,353],[708,375],[760,379],[824,364],[838,387],[831,406],[727,410],[642,414],[432,414],[347,399],[286,386]];
  const window=[[473,380],[511,358],[563,350],[606,357],[625,370],[608,385],[545,396],[489,397]];
  // The chassis band sits ON the curved rear bottle. A flat cheek at x=.057 was
  // buried by its .077 m radius and left the maker strokes apparently floating.
  const coat=(g,sx)=>{const p=g.attributes.position;for(let i=0;i<p.count;i++){
    const z=p.getZ(i)/u+439,y=475-p.getY(i)/u;let radius=0;
    for(let j=1;j<rear.length;j++)if(z>=rear[j-1][1]&&z<=rear[j][1]){const [ra,za]=rear[j-1],[rb,zb]=rear[j];radius=ra+(rb-ra)*(z-za)/(zb-za);break;}
    const surface=Math.sqrt(Math.max(0,radius*radius-(y-291)*(y-291)))*u;
    p.setX(i,p.getX(i)+sx*Math.max(0,surface-.054));
  }p.needsUpdate=true;g.computeVertexNormals();return g;};
  for(const sx of[-1,1]){
    body.add(coat(panel(outline,.006,sx*.057,[window]),sx),C.frame,M.satin);
    body.add(panel([[642,364],[704,367],[719,401],[645,400]],.004,sx*.061),C.edge,M.satin);
    body.add(panel([[650,372],[699,375],[708,391],[651,392]],.004,sx*.064),C.dark,M.rubber);
    // Small angular white maker mark follows the broad diagonal band, authored as linework.
    for(const path of[[[455,350],[473,345],[469,336],[486,332],[493,345],[480,352],[486,363]],[[488,321],[503,311],[513,327],[531,324],[520,343],[538,349]],[[534,322],[550,326],[545,334],[561,340],[545,355],[526,359]],[[464,365],[481,370],[483,358]],[[553,363],[570,355],[583,354]]])
      body.add(coat(tube(path,.0018,sx*.061),sx),C.white,M.print);
  }
  body.add(panel([[419,398],[733,397],[820,390],[833,407],[794,425],[635,436],[595,418],[441,423]],.087),C.frame,M.satin);
  // Front bulb saddle and vented collar wrap around the upper barrel.
  body.add(zlathe([[0,Z(803)],[61*u,Z(803)],[67*u,Z(818)],[67*u,Z(874)],[55*u,Z(889)],[0,Z(889)]],0,AX,0,32),C.frame,M.satin);
  for(const sx of[-1,1]){
    body.add(panel([[819,226],[833,211],[860,213],[868,231],[876,243],[865,256],[817,249]],.014,sx*.027),C.frame,M.satin);
    body.add(xcyl(.004,sx*.035,sx*.038,Y(231),Z(846),12),C.metal,M.metal);
    body.add(panel([[820,348],[844,346],[861,369],[851,384],[826,379]],.011,sx*.048),C.frame,M.satin);
    body.add(xcyl(.004,sx*.052,sx*.055,Y(366),Z(839),12),C.metal,M.metal);
    for(const x of[836,848,860])for(const y of[284,297,310])body.add(xcyl(.0016,sx*.056,sx*.057,Y(y),Z(x),8),C.edge,M.satin);
  }
  body.add(panel([[792,190],[822,187],[907,199],[926,211],[925,228],[915,236],[905,220],[816,207],[789,205]],.048),C.frame,M.satin);
  body.add(panel([[800,196],[820,195],[910,207],[917,213],[915,225],[902,214],[814,205]],.049),C.white,M.satin);
  // Upper yellow round nozzle with its purple inner lip and a genuinely recessed dark opening.
  body.add(zlathe([[0,Z(873)],[44*u,Z(873)],[49*u,Z(881)],[49*u,Z(943)],[45*u,Z(956)],[27*u,Z(956)],[27*u,Z(942)],[0,Z(942)]],0,AX,0,36),C.yellow,M.gloss);
  for(const x of[890,928])body.add(ring(49*u,.0013,0,AX,Z(x),'z',5,32),'#acb228',M.satin);
  for(let k=0;k<6;k++){const a=k*Math.PI/3;const g=box(.008,.002,.024,0,0,0,.25,6,4).rotateZ(a).translate(Math.sin(a)*50*u,AX+Math.cos(a)*50*u,Z(910));body.add(g,'#b2b82b',M.satin);}
  body.add(zlathe([[0,Z(944)],[26*u,Z(947)],[29*u,Z(955)],[25*u,Z(965)],[13*u,Z(965)],[13*u,Z(954)],[0,Z(954)]],0,AX,0,32),C.purple,M.gloss);
  body.add(zcyl(13*u,Z(954.2),Z(955),0,AX,24),C.dark,M.rubber);
  // The lower yellow pump is closed at its rounded end, held by an ivory three-finger shoe.
  const PY=Y(424);
  body.add(zlathe([[0,Z(723)],[23*u,Z(727)],[26*u,Z(741)],[26*u,Z(941)],[23*u,Z(955)],[12*u,Z(963)],[0,Z(965)]],0,PY,0,30),C.yellow,M.gloss);
  for(let k=0;k<6;k++){const a=k*Math.PI/3;body.add(pipe([[Math.cos(a)*27*u,PY+Math.sin(a)*27*u,Z(862)],[Math.cos(a)*27*u,PY+Math.sin(a)*27*u,Z(941)]],.0013,10,5),'#b7be28',M.satin);}
  body.add(zlathe([[0,Z(704)],[36*u,Z(705)],[43*u,Z(723)],[43*u,Z(841)],[32*u,Z(853)],[0,Z(853)]],0,PY,0,32),C.white,M.gloss);
  for(const x of[741,782,820])body.add(ring(43*u,.0024,0,PY,Z(x),'z',6,28),'#bec3bf',M.satin);
  for(const sx of[-1,1]){
    body.add(panel([[698,401],[840,401],[854,414],[851,443],[837,464],[817,476],[731,474],[707,456],[694,431]],.005,sx*.026),C.white,M.gloss);
    for(const x of[716,835])body.add(xcyl(.003,sx*.029,sx*.032,Y(416),Z(x),10),C.metal,M.metal);
  }
  // Native grip and trigger frame stay exact; the two violet inserts are part of its cladding.
  const trig=raked(body,.42,{color:C.white,triggerColor:C.yellow,guardColor:C.frame});
  for(const sx of[-1,1]){
    for(const [y,z]of[[.022,.010],[-.010,-.004]])body.add(box(.003,.012,.030,sx*.014,y,z,.28,8,5).rotateX(0),C.purple,M.gloss);
    for(const[y,z]of[[.035,.016],[-.040,-.018]])body.add(xcyl(.003,sx*.014,sx*.018,y,z,10),C.metal,M.metal);
  }
  return rebuild(d,{body,ink:new Pieces(),parts:{can:part(can,[0,Y(291),Z(530)],'ink'),trigger:part(trig,TRIGGER_PIVOT)},
    gripR:rakedGrip(.42),gripL:supportGrip([0,oldP(0,256)[1],oldP(246,0)[0]],0),muzzle});
}

// ------------------------------------------------------------------------------------------ Nozzlenose (L-3 / H-3)
/** Shared Nozzlenose frame: a reel (blue flanges, ribbed core = the ink hose, pulses per shot), a black frame,
 *  a coupler, a collar and a big nozzle cap set higher than the reel axis. Per-model numbers in `o`. */
function nozzlenose(d, o) {
  // Measure S3 D / VIP-R turntables after 14.04 / 8.61 degree roll correction.
  // Use ONLY the common reel/frame/plumbing; base-variant finish comes from its S3 render.
  // No D logo/silver frame or VIP-R snake skin, straps or spikes are transferred.
  const h = o === H3;
  const q = h ? {end:1510,origin:480,axis:519,reelY:575,reel:[615,643,877,905],r:133,
    top:425,bottom:743,front:995,cap:[1270,1375,1510],collar:[1190,1280],scale:(388-36)*(0.11/84)/(1510-480)}
    : {end:976,origin:405,axis:310,reelY:354,reel:[459,484,680,706],r:112,
      top:239,bottom:484,front:777,cap:[842,918,976],collar:[779,844],scale:(377-60)*(0.11/100)/(976-405)};
  const oldP=px(o.gx,o.gy,o.s), muzzle=[0,oldP(0,o.nozY)[1],oldP(o.muzzleX,0)[0]],AX=muzzle[1];
  const u=q.scale,Z=x=>muzzle[2]+(x-q.end)*u,Y=y=>AX+(q.axis-y)*u;
  const C={blue:'#293b99',blueEdge:'#364cb2',black:'#202329',edge:'#363a3d',mint:'#87bbb0',metal:'#b9bfbc',hose:'#d8d6c9'};
  const body=new Pieces(),can=new Pieces(),[f0,f1,f2,f3]=q.reel,ry=Y(q.reelY),rr=q.r*u;
  // Record authored fixed frame surfaces before merging. Variants must not
  // guess a trailing grip vertex count after a base topology rebuild.
  const finishRanges = [];
  const fixed = (geo, color, mat) => {
    const start = body.list.reduce((n,g)=>n+g.attributes.position.count,0);
    body.add(geo,color,mat);finishRanges.push([start,start+body.list.at(-1).attributes.position.count]);
  };
  const panel=(points,width,x=0,bevel=.001)=>slab(points.map(([z,y])=>[Z(z),Y(y)]),width,x,bevel);
  const tube=(points,r,x=0)=>pipe(points.map(([z,y])=>[x,Y(y),Z(z)]),r,Math.max(10,points.length*3),6);
  // Broad reel flanges with recessed dishes, raised outer rim and a real axle.
  for(const [a,b]of[[f0,f1],[f2,f3]]){
    fixed(zlathe([[0,Z(a)],[rr*.77,Z(a)],[rr*.96,Z(a+3)],[rr,Z(a+8)],[rr,Z(b-5)],[rr*.9,Z(b)],[0,Z(b)]],0,ry,0,36),C.blue,M.gloss);
    body.add(ring(rr*.88,.0018,0,ry,Z((a+b)/2),'z',5,36),C.blueEdge,M.gloss);
    body.add(zcyl(rr*.19,Z(a-1),Z(b+1),0,ry,14),C.edge,M.satin);
  }
  body.add(zcyl(rr*.28,Z(f0-47),Z(f3+5),0,ry,14),C.metal,M.metal);
  // Four thick helical hose turns, rather than a solid cylinder with many fine rings.
  const coils=h?4:4.25, hoseR=(h?25:23)*u, major=rr-hoseR-3*u,points=[];
  const start=Z(f1)+hoseR*.8,end=Z(f2)-hoseR*.8;
  for(let k=0;k<=192;k++){const t=k/192,a=t*Math.PI*2*coils;points.push([Math.cos(a)*major,ry+Math.sin(a)*major,start+(end-start)*t]);}
  can.add(pipe(points,hoseR,192,8),C.hose,M.satin);
  // Fine raised tracer follows the hose, kept below the silhouette and in the same draw.
  const trace=[];for(let k=0;k<=192;k++){const t=k/192,a=t*Math.PI*2*coils;trace.push([Math.cos(a)*(major+hoseR*.94),ry+Math.sin(a)*(major+hoseR*.94),start+(end-start)*t]);}
  can.add(pipe(trace,.0008,192,4),'#aaaec0',M.satin);
  // Narrow top/bottom rails, a raked front foot and rear axle bridge leave the reel exposed.
  const frontTop=h?985:767,frontFoot=h?940:739,rearTop=h?633:483,rearFoot=h?594:442;
  fixed(panel([[rearTop,q.top],[frontTop,q.top-4],[frontTop+9,q.top+13],[rearTop-5,q.top+15]],.023),C.black,M.satin);
  fixed(panel([[rearFoot,q.bottom-9],[frontFoot,q.bottom+10],[frontFoot+8,q.bottom+29],[rearFoot-9,q.bottom+8]],.023),C.black,M.satin);
  fixed(panel([[f3-4,q.top+18],[frontTop+12,q.top+13],[frontTop+8,q.bottom-35],[frontFoot+7,q.bottom+29],[frontFoot-13,q.bottom+18],[f3+8,q.bottom-6]],.038),C.black,M.satin);
  fixed(panel([[rearTop-16,q.top+9],[f0+13,q.top+22],[f0-11,q.bottom-16],[rearFoot-7,q.bottom+12],[rearFoot-25,q.bottom-4]],.023),C.black,M.satin);
  // Revolver-like rear hammer/lever and narrow silver linkage are visible in both side views.
  const lever=h?[[467,447],[523,473],[493,505],[472,548],[475,603],[501,634]]:[[351,251],[398,270],[373,298],[360,344],[364,382],[391,407]];
  fixed(tube(lever,.0042),C.black,M.satin);
  const endLever=lever.at(-1),linkTarget=h?[539,676]:[423,451];
  body.add(tube([endLever,linkTarget],.003),C.metal,M.metal);
  fixed(panel(h?[[460,644],[516,661],[606,603],[619,706],[572,765],[480,740]]:[[361,415],[407,437],[449,402],[459,461],[432,511],[394,493]],.032),C.black,M.satin);
  const gripStart=body.list.reduce((n,g)=>n+g.attributes.position.count,0);
  const trig=raked(body,o.rake,{color:o.gripColor,triggerColor:C.black,guardColor:C.black,w:o.w});
  const gripEnd=body.list.reduce((n,g)=>n+g.attributes.position.count,0);
  for(const sx of[-1,1])body.add(xcyl(.004,sx*.016,sx*.019,h?Y(722):Y(475),h?Z(478):Z(409),10),C.metal,M.metal);
  // Standard H-3 has a prominent T-valve, forward hex union, lower bypass and top lever.
  if(h){
    body.add(zcyl(43*u,Z(996),Z(1194),0,AX,24),C.metal,M.metal);
    body.add(zcyl(70*u,Z(999),Z(1102),0,AX,6),C.metal,M.metal);
    body.add(zcyl(73*u,Z(1107),Z(1186),0,AX,6),'#a9b1b0',M.metal);
    body.add(zcyl(40*u,Z(1185),Z(1290),0,AX,24),C.metal,M.metal);
    body.add(ycyl(36*u,Y(495),Y(409),0,Z(1045),20),C.metal,M.metal);
    body.add(ycyl(52*u,Y(410),Y(387),0,Z(1045),24),'#a5adab',M.metal);
    body.add(panel([[675,319],[948,326],[995,363],[1090,376],[1110,394],[1019,420],[955,383],[680,358]],.022,0,.002),C.blue,M.gloss);
    body.add(panel([[977,367],[1033,377],[1092,377],[1110,394],[1020,410],[980,391]],.027),C.metal,M.metal);
    body.add(zcyl(16*u,Z(982),Z(1133),0,Y(619),16),C.metal,M.metal);
    body.add(zcyl(26*u,Z(1093),Z(1141),0,Y(619),18),C.black,M.satin);
    for(let k=0;k<4;k++)body.add(ring(25*u,.001,0,Y(619),Z(1101+k*9),'z',4,16),C.edge,M.satin);
  }else{
    body.add(zcyl(48*u,Z(706),Z(801),0,AX,24),C.black,M.satin);
    body.add(zcyl(17*u,Z(756),Z(801),0,Y(385),12),C.edge,M.satin);
  }
  const [ca,cb]=q.collar,[a,b,c]=q.cap;
  body.add(zlathe([[0,Z(ca)],[49*u,Z(ca)],[56*u,Z(ca+8)],[56*u,Z(cb-6)],[49*u,Z(cb)],[0,Z(cb)]],0,AX,0,32),h?C.blue:C.mint,M.gloss);
  for(const x of[ca+7,cb-7])body.add(ring(52*u,.0023,0,AX,Z(x),'z',5,28),C.blue,M.gloss);
  const capBack=h?40:65,capFront=h?111:89,capColor=h?'#292d2e':C.blue;
  // Concave neck + faceted knob; the face is recessed, with a central outlet and radial dial holes.
  fixed(zlathe([[0,Z(a)],[capBack*u,Z(a)],[capBack*u,Z(a+16)],[(capFront-12)*u,Z(b-7)],
    [capFront*u,Z(b)],[capFront*u,Z(c-8)],[(capFront-7)*u,Z(c)],[(capFront-25)*u,Z(c)],
    [(capFront-25)*u,Z(c-11)],[0,Z(c-11)]],0,AX,0,h?16:20),capColor,M.gloss);
  if(!h)body.add(zlathe([[65*u,Z(a)],[76*u,Z(a+35)],[89*u,Z(b)],[88*u,Z(b+2)]],0,AX,0,24),C.mint,M.satin);
  body.add(zcyl((capFront-28)*u,Z(c-13),Z(c-10),0,AX,32),'#17232b',M.rubber);
  body.add(ring((capFront-26)*u,.002,0,AX,Z(c-8),'z',5,32),h?C.blue:C.blueEdge,M.gloss);
  body.add(ring(17*u,4*u,0,AX,Z(c-8),'z',5,24),h?C.blue:C.mint,M.gloss);
  for(let j=0;j<(h?16:28);j++){
    const t=j*Math.PI*2/(h?16:28),r=(capFront+1)*u;
    const ridge=box(7*u,7*u,(c-b-4)*u,0,0,0,.2,4,4).rotateZ(t).translate(Math.cos(t)*r,AX+Math.sin(t)*r,Z((b+c)/2));body.add(ridge,capColor,M.satin);
  }
  for(let j=0;j<10;j++){const t=j*Math.PI/5,r=(capFront-37)*u;body.add(zcyl(5*u,Z(c-10),Z(c-8),Math.cos(t)*r,AX+Math.sin(t)*r,8),C.black,M.rubber);}
  d.nozzleFinishRanges=finishRanges;d.nozzleGripRange=[gripStart,gripEnd];
  return rebuild(d,{body,ink:new Pieces(),parts:{can:part(can,[0,ry,Z((f1+f2)/2)],'body'),trigger:part(trig,TRIGGER_PIVOT)},
    gripR:rakedGrip(o.rake),gripL:supportGrip([0,oldP(0,o.supY)[1],oldP(o.supX,0)[0]],0),muzzle});
}
const L3 = {
  s: 0.11 / 100, gx: 60, gy: 268, reelY: 181, nozY: 142, reel: [78, 98, 176, 196], reelR: 62, coreR: 50,
  coupler: [216, 252], couplerR: 22, collar: [252, 300], collarR: 27, collarColor: '#7ccfb8',
  cap: [[44, 300], [52, 312], [56, 336], [54, 360], [46, 372], [44, 376]], capColor: '#2a3ec2', muzzleX: 377,
  rake: 0.21, w: 0.014, gripColor: '#1e1f23', supY: 256, supX: 150, barColor: '#1e1f23',
  bar: [[96, 98], [236, 100], [240, 122], [104, 122]], front: [[196, 120], [216, 116], [222, 268], [204, 270]],
  rear: [[70, 126], [92, 124], [96, 262], [72, 262]],
};
const H3 = {
  s: 0.11 / 84, gx: 36, gy: 262, reelY: 187, nozY: 159, reel: [80, 100, 180, 200], reelR: 67, coreR: 49,
  coupler: [212, 256], couplerR: 25, collar: [256, 300], collarR: 22, collarColor: '#3b3d44',
  cap: [[20, 300], [32, 320], [45, 336], [53, 352], [53, 368], [46, 380], [44, 384]], capColor: '#26282d', muzzleX: 388,
  rake: 0.39, w: 0.0125, gripColor: '#2b43b8', supY: 262, supX: 170, barColor: '#2a3ec2',
  bar: [[64, 104], [192, 96], [196, 110], [72, 120]], front: [[200, 120], [216, 116], [222, 252], [206, 258]],
  rear: [[70, 124], [90, 124], [96, 252], [76, 252]],
};
const nozzleL3 = d => nozzlenose(d, L3);
const nozzleH3 = d => nozzlenose(d, H3);

// ------------------------------------------------------------------------------------------ Squeezer
function squeezer(d) {
  // S3 Foil turntable supplies the shared bottle/cage shape after 16.80° roll correction.
  // Standard S3 render supplies red/orange foil, white chevrons and SHORT cream cap.
  // Foil's green finish and long gold wrap are deliberately not imported.
  const P=px(36,274,.11/64),muzzle=[0,P(0,163)[1],P(392,0)[0]],AX=muzzle[1];
  const u=muzzle[2]/(1560-515),Z=x=>muzzle[2]+(x-1560)*u,Y=y=>AX+(540-y)*u;
  const C={red:'#b9401f',white:'#e6e7da',black:'#142323',metal:'#aab2ad',dark:'#454e4b',wood:'#a7582f'};
  const body=new Pieces(),can=new Pieces();
  const shape=[[0,608],[110,622],[166,651],[184,685],[186,770],[182,854],[171,929],[159,977],[145,1051],
    [124,1140],[100,1210],[78,1285],[65,1360],[60,1440],[59,1519]];
  const radius=x=>{for(let k=1;k<shape.length;k++)if(x<=shape[k][1]){const[a,z0]=shape[k-1],[b,z1]=shape[k];return(a+(b-a)*(x-z0)/(z1-z0))*u;}return shape.at(-1)[0]*u;};
  // Per-face painted foil patches keep hard white chevron edges, not a blank white bulb.
  const pos=[],nor=[],colors=[],materials=[],index=[],cols=64,rows=48;
  const red=new THREE.Color(C.red),white=new THREE.Color(C.white),black=new THREE.Color(C.black);
  for(let k=0;k<rows;k++)for(let j=0;j<cols;j++){
    const x0=608+(1519-608)*k/rows,x1=608+(1519-608)*(k+1)/rows,a=j*Math.PI*2/cols,b=(j+1)*Math.PI*2/cols;
    const xm=(x0+x1)/2,tm=(a+b)/2,zig=.085*Math.asin(Math.sin(tm*3))*2/Math.PI;
    const phase=(((xm-637)/238+tm/Math.PI*.56+zig)%1+1)%1;
    const whitePanel=false; // exact curved stripe boundaries are authored below
    const c=whitePanel?white:xm>1195?black:red, m=whitePanel?M.satin:xm>1195?M.gloss:M.metal;
    const start=pos.length/3;
    for(const[x,t]of[[x0,a],[x0,b],[x1,b],[x1,a]]){const r=radius(x);pos.push(Math.cos(t)*r,AX+Math.sin(t)*r,Z(x));nor.push(Math.cos(t),Math.sin(t),0);colors.push(c.r,c.g,c.b);materials.push(m);}
    index.push(start,start+1,start+2,start,start+2,start+3);
  }
  const bottle=new THREE.BufferGeometry();bottle.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));bottle.setAttribute('normal',new THREE.Float32BufferAttribute(nor,3));bottle.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));bottle.setAttribute('aMat',new THREE.Float32BufferAttribute(materials,1));bottle.setIndex(index);bottle.computeVertexNormals();can.list.push(bottle);
  // Paint boundaries follow the cylindrical surface exactly; no cell-centre colour
  // quantization or stair-stepped white edge. These share the bottle's can channel.
  const stripePos=[],stripeIdx=[];
  const edge=(t,k)=>637+238*(k-t/Math.PI*.56-.085*Math.asin(Math.sin(t*3))*2/Math.PI);
  for(let k=-1;k<7;k++)for(let j=0;j<112;j++){
    const a=j*Math.PI*2/112,b=(j+1)*Math.PI*2/112;
    for(let row=0;row<4;row++){
      const vals=[];
      for(const[t,v]of[[a,row/4],[b,row/4],[b,(row+1)/4],[a,(row+1)/4]]){
        const xx=Math.max(610,Math.min(1220,edge(t,k)+238*.31*v)),r=radius(xx)+.00045;
        vals.push(Math.cos(t)*r,AX+Math.sin(t)*r,Z(xx));
      }
      // Clipped-away cells have no triangles. Do not retain their four unused
      // vertices; every indexed value and triangle order stays bit-identical.
      if(Math.abs(vals[2]-vals[11])+Math.abs(vals[5]-vals[8])>1e-7){const base=stripePos.length/3;stripePos.push(...vals);stripeIdx.push(base,base+1,base+2,base,base+2,base+3);}
    }
  }
  const stripeGeo=new THREE.BufferGeometry();stripeGeo.setAttribute('position',new THREE.Float32BufferAttribute(stripePos,3));stripeGeo.setIndex(stripeIdx);stripeGeo.computeVertexNormals();can.add(stripeGeo,C.white,M.satin);
  // Broad stainless straps conform to the bottle's actual changing radius.
  for(const[a,b]of[[771,803],[951,989]]){
    const profile=[[radius(a)+.0009,Z(a)],[radius(a)+.0042,Z(a)],[radius(b)+.0042,Z(b)],[radius(b)+.0009,Z(b)]];
    can.add(zlathe(profile,0,AX,0,48),C.metal,M.metal);
    for(const x of[a,b])can.add(ring(radius(x)+.0043,.0015,0,AX,Z(x),'z',5,36),C.metal,M.metal);
  }
  // Eight slender retaining wires stretch from the front band to the cap; four join the rear cage.
  for(let j=0;j<8;j++){
    const a=(j+.5)*Math.PI/4,points=[];
    for(const x of[969,1040,1170,1320,1492,1544]){const r=x<1000?radius(x)+.008:x<1200?radius(x)+.012:radius(x)+.004;points.push([Math.cos(a)*r,AX+Math.sin(a)*r,Z(x)]);}
    can.add(pipe(points,.0017,18,5),C.metal,M.metal);
  }
  for(let j=0;j<4;j++){
    const a=(j+.5)*Math.PI/2,points=[];for(const x of[614,650,695,785]){const r=x<650?radius(x)+.016:radius(x)+.009;points.push([Math.cos(a)*r,AX+Math.sin(a)*r,Z(x)]);}can.add(pipe(points,.0016,16,5),C.metal,M.metal);
  }
  // Side saddle, rear vertical catch and real wood grip are separate from the round bottle.
  const panel=(points,width,x=0)=>slab(points.map(([z,y])=>[Z(z),Y(y)]),width,x,.0015);
  for(const sx of[-1,1]){
    body.add(panel([[604,688],[668,708],[979,710],[1006,731],[948,723],[652,728]],.005,sx*.032),C.metal,M.metal);
    body.add(panel([[542,419],[568,411],[602,480],[589,514],[615,568],[615,694],[638,722],[610,743],[564,717],[550,553],[558,504]],.009,sx*.023),C.dark,M.metal);
    for(const x of[784,972])body.add(box(.012,.007,.018,sx*.018,AX+radius(x)+.003,Z(x),.25,6,4),C.metal,M.metal);
  }
  // Native hand-frame fitting needs a continuous socket from the wood grip's
  // top to the rear saddle. The earlier candidate accidentally left this open.
  for(const sx of[-1,1]){
    const bridge=slab([[.013,.038],[.038,.031],[Z(639),Y(722)],[Z(604),Y(686)],[.040,.076]],.007,sx*.012,.0015);
    body.add(bridge,C.dark,M.metal);
    body.add(pipe([[sx*.017,.041,.023],[sx*.017,.062,.038],[sx*.017,Y(712),Z(617)]],.0022,10,5),C.metal,M.metal);
  }
  const trig=raked(body,.49,{color:C.wood,triggerColor:C.metal,guard:false,base:false,mat:M.satin});
  for(const sx of[-1,1])for(const[y,z]of[[.015,.006],[-.035,-.020]])body.add(xcyl(.0035,sx*.012,sx*.014,y,z,10),C.metal,M.metal);
  body.add(pipe([[0,.032,.031],[0,.011,.041],[0,-.017,.049],[0,-.043,.059]],.0032,14,6),C.metal,M.metal);
  // Standard cork-coloured collar and a short pale metal lip. The outlet is recessed.
  body.add(zcyl(59*u,Z(1492),Z(1531),0,AX,32),'#a58660',M.satin);
  body.add(zlathe([[0,Z(1529)],[65*u,Z(1529)],[68*u,Z(1537)],[68*u,Z(1558)],[60*u,Z(1560)],
    [35*u,Z(1560)],[35*u,Z(1546)],[0,Z(1546)]],0,AX,0,24),C.white,M.gloss);
  body.add(zcyl(35*u,Z(1544),Z(1547),0,AX,24),C.black,M.rubber);
  body.add(ring(48*u,.0018,0,AX,Z(1559),'z',5,28),C.metal,M.metal);
  return rebuild(d,{body,ink:new Pieces(),parts:{can:part(can,[0,AX,Z((608+1519)/2)],'body'),trigger:part(trig,TRIGGER_PIVOT)},
    gripR:rakedGrip(.49),gripL:supportGrip([0,P(0,214)[1],P(236,0)[0]],0),muzzle});
}

export const MODELS = {
  's3-shooter-expert': { sourceModel: 'Wmn_Shooter_Expert', build: expert },
  // The support hand closes on the front bracket ~0.27 m ahead of the grip: hold the gun closer to the
  // chest (stock against the shoulder) so the left arm reaches it (image-estimated, not measured).
  's3-shooter-heavy': { sourceModel: 'Wmn_Shooter_Heavy', build: heavy,
    animate(w) { const can=w.parts.can,label=w.parts.canLabel;if(can&&label){label.position.copy(can.position);label.quaternion.copy(can.quaternion);label.scale.copy(can.scale);} },
    hold: { aim: { p: [-0.04, -0.06, 0.13] }, carry: { p: [-0.16, 0.8, 0.02], r: [0.5, 0.15, -0.12] }, run: { p: [-0.16, 0.82, 0.06] } } },
  // The support hand closes round the front of the gun body ~0.26 m ahead of the handle: hold the gun a
  // little closer to the chest so the left arm reaches it (image-estimated, not measured).
  's3-shooter-long': { sourceModel: 'Wmn_Shooter_Long', build: longJet,
    hold: { aim: { p: [-0.03, -0.06, 0.16] }, carry: { p: [-0.16, 0.78, 0.02], r: [0.5, 0.15, -0.1] }, run: { p: [-0.16, 0.8, 0.06] } } },
  's3-shooter-quicklong': { sourceModel: 'Wmn_Shooter_QuickLong', build: nova },
  's3-shooter-triplequick': { sourceModel: 'Wmn_Shooter_TripleQuick', build: nozzleL3 },
  's3-shooter-triplemiddle': { sourceModel: 'Wmn_Shooter_TripleMiddle', build: nozzleH3 },
  's3-shooter-flash': { sourceModel: 'Wmn_Shooter_Flash', build: squeezer,
    // the bottle's fore-grip is far forward: carry it closer so the support hand still reaches (image-estimated)
    hold: { carry: { p: [-0.17, 0.79, 0.05], r: [0.45, 0.14, -0.14] }, run: { p: [-0.16, 0.81, 0.09] }, aim: { p: [-0.04, -0.07, 0.15] } } },
};
