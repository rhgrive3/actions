// Static presentation only: the existing deck, paint face, route and colliders
// remain owned by RankedWorld. No actor, rule state or per-frame allocation.
// Silhouette reference: Splatoon 3 Tower Control (wide overhanging perforated
// metal grate rim with 4 bright silver chamfered corner caps & underside
// diagonal struts, deeply inset neutral slate pedestal with bright white
// segmented upward-arrow panels, undercarriage rail bogie, and thick bright
// matte cool-grey cylindrical pole with off-white base collar & open dark
// pyramid antenna frame).
export function createTowerModel(THREE, halfWidth, halfLength) {
  const positions = [], normals = [], colors = [];
  const brightCap = new THREE.Color(0xe2e8ed);
  const silverRim = new THREE.Color(0xc2ccd4);
  const poleLight = new THREE.Color(0xb4bec6);
  const poleBody = new THREE.Color(0x9ea8b0);
  const pedPanel = new THREE.Color(0x68737d);
  const grateVoid = new THREE.Color(0x3e4750);
  const darkSteel = new THREE.Color(0x2d343b);
  const arrowWhite = new THREE.Color(0xf4f8fc);
  const apexAccent = new THREE.Color(0x2ce6d8);

  function append(geometry, tint) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      colors.push(tint.r, tint.g, tint.b);
    }
    if (g !== geometry) g.dispose();
    geometry.dispose();
  }
  function box(x, y, z, sx, sy, sz, tint) {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    g.translate(x, y, z); append(g, tint);
  }
  function cyl(x, y, z, rTop, rBot, h, segs, tint) {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    g.translate(x, y, z); append(g, tint);
  }
  function tri(a, b, c, tint) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (const pt of [a, b, c]) {
      positions.push(pt[0], pt[1], pt[2]);
      normals.push(nx, ny, nz);
      colors.push(tint.r, tint.g, tint.b);
    }
  }
  function quad(a, b, c, d, tint) {
    tri(a, b, c, tint);
    tri(a, c, d, tint);
  }
  function bar(a, b, radius, tint, radialSegments = 4) {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const direction = end.clone().sub(start);
    const len = direction.length();
    if (!(len > 1e-6)) return;
    const g = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
    g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    append(g, tint);
  }

  // Scale mast slightly on compact native towers (halfWidth < 1.1) while keeping |x|,|z| <= 0.28.
  const s = Math.max(0.7, Math.min(1, Math.min(halfWidth, halfLength) / 1.1));

  // === 1. Central Splatoon 3 Pole (Thick Bright Cool-Grey Octagonal Pillar + Open Pyramid Frame) ===
  // Bright off-white chamfered base collar grounded near deck: y = 0.002 .. 0.142
  cyl(0, 0.036, 0, 0.242 * s, 0.268 * s, 0.068, 8, brightCap);
  cyl(0, 0.106, 0, 0.214 * s, 0.242 * s, 0.072, 8, silverRim);
  // Thick smooth 8-sided matte cool-grey main pole shaft: y = 0.142 .. 1.660
  cyl(0, 0.901, 0, 0.204 * s, 0.214 * s, 1.518, 8, poleBody);
  // Subtle dark recessed seam band near upper collar: y = 1.545 .. 1.577
  cyl(0, 1.561, 0, 0.210 * s, 0.210 * s, 0.032, 8, darkSteel);
  // Clean bevelled upper metal cap: y = 1.660 .. 1.748
  cyl(0, 1.695, 0, 0.184 * s, 0.210 * s, 0.070, 8, poleLight);
  cyl(0, 1.739, 0, 0.164 * s, 0.178 * s, 0.018, 8, darkSteel);
  // Open 4-strut slender dark-metal pyramidal antenna frame: y = 1.742 .. 1.976
  const cBase = 0.138 * s, cTop = 0.034 * s;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    bar([sx * cBase, 1.742, sz * cBase], [sx * cTop, 1.976, sz * cTop], 0.014 * s, darkSteel, 4);
  }
  // Clean dark apex cap + tiny bright indicator tip: y = 1.970 .. 1.998
  box(0, 1.978, 0, 0.088 * s, 0.016, 0.088 * s, darkSteel);
  box(0, 1.992, 0, 0.052 * s, 0.012, 0.052 * s, apexAccent);

  // === 2. Wide Overhanging Perforated Metal Grate Rim & 4 Bright Silver Corner Caps ===
  const rimWidth = Math.min(0.38, halfWidth * 0.27);
  const cornerSz = Math.min(0.28, halfWidth * 0.22);
  const cxOff = halfWidth - cornerSz * 0.5;
  const czOff = halfLength - cornerSz * 0.5;

  // 4 Bright Silver-White Metallic Corner Caps (y = -0.070 .. +0.003) + dark center bolt (+0.0038)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    box(sx * cxOff, -0.0335, sz * czOff, cornerSz, 0.073, cornerSz, brightCap);
    box(sx * cxOff, 0.0035, sz * czOff, cornerSz * 0.30, 0.0008, cornerSz * 0.30, darkSteel);
  }

  // Outer & inner metallic perimeter rails framing the wide grate channel (top at y = +0.003)
  const rimGap = 0.004;
  const spanX = Math.max(0.1, (halfWidth - cornerSz - rimGap) * 2);
  const spanZ = Math.max(0.1, (halfLength - cornerSz - rimGap) * 2);
  const railT = 0.044;
  const innerX = halfWidth - rimWidth;
  const innerZ = halfLength - rimWidth;
  const innerSpanX = Math.max(0.1, (innerX + railT * 0.5) * 2);
  const innerSpanZ = Math.max(0.1, (innerZ - railT * 0.5) * 2);
  const grateSpan = Math.max(0.06, rimWidth - railT - 0.006);
  const grateMidZ = halfLength - railT - grateSpan * 0.5 - 0.003;
  const grateMidX = halfWidth - railT - grateSpan * 0.5 - 0.003;

  for (const side of [-1, 1]) {
    // Outer metallic bumper rail
    box(0, -0.0325, side * (halfLength - railT * 0.5), spanX, 0.071, railT, silverRim);
    box(side * (halfWidth - railT * 0.5), -0.0325, 0, railT, 0.071, spanZ, silverRim);
    // Crisp bright inner curb separating paintable deck from perforated grate
    box(0, -0.025, side * innerZ, innerSpanX, 0.056, railT * 0.86, brightCap);
    box(side * innerX, -0.025, 0, railT * 0.86, 0.056, innerSpanZ, brightCap);
    // Mid-dark cool metallic shadow plate under the grate openings (never pure black)
    box(0, -0.048, side * grateMidZ, spanX, 0.032, grateSpan - 0.004, grateVoid);
    box(side * grateMidX, -0.048, 0, grateSpan - 0.004, 0.032, spanZ, grateVoid);
    // Longitudinal mid-bar creating a true 2-row perforated mesh grid around all 4 sides
    box(0, -0.009, side * grateMidZ, spanX, 0.024, 0.024, silverRim);
    box(side * grateMidX, -0.009, 0, 0.024, 0.024, spanZ, silverRim);
  }

  // Thin crisp cross-ribs spanning the wide grate channel (top strictly at y = +0.003)
  const ribCountX = Math.max(4, Math.min(5, Math.round(spanX / 0.36)));
  const ribStepX = spanX / (ribCountX + 1);
  for (let i = 1; i <= ribCountX; i++) {
    const x = -spanX * 0.5 + i * ribStepX;
    box(x, -0.009, grateMidZ, 0.024, 0.024, grateSpan, silverRim);
    box(x, -0.009, -grateMidZ, 0.024, 0.024, grateSpan, silverRim);
  }
  const ribCountZ = Math.max(4, Math.min(5, Math.round(spanZ / 0.36)));
  const ribStepZ = spanZ / (ribCountZ + 1);
  for (let i = 1; i <= ribCountZ; i++) {
    const z = -spanZ * 0.5 + i * ribStepZ;
    box(grateMidX, -0.009, z, grateSpan, 0.024, 0.024, silverRim);
    box(-grateMidX, -0.009, z, grateSpan, 0.024, 0.024, silverRim);
  }

  // === 3. Deeply Inset Neutral Pedestal + 4 Underside Diagonal Struts + Segmented White Arrows ===
  // Pedestal is deeply inset underneath the inner deck so the wide grate visibly overhangs!
  const pedHalfX = Math.max(0.45, innerX - 0.01);
  const pedHalfZ = Math.max(0.45, innerZ - 0.01);
  // Dark structural chassis core: y = -0.340 .. -0.068
  box(0, -0.204, 0, pedHalfX * 2, 0.272, pedHalfZ * 2, darkSteel);
  // Bright metallic top & bottom horizontal pedestal trim bands
  box(0, -0.080, 0, (pedHalfX + 0.008) * 2, 0.024, (pedHalfZ + 0.008) * 2, silverRim);
  box(0, -0.328, 0, (pedHalfX + 0.008) * 2, 0.024, (pedHalfZ + 0.008) * 2, silverRim);

  // 4 Diagonal Underside Support Struts (from lower pedestal corners up to overhanging corner caps)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    bar(
      [sx * (halfWidth - 0.10), -0.066, sz * (halfLength - 0.10)],
      [sx * (pedHalfX - 0.02), -0.305, sz * (pedHalfZ - 0.02)],
      0.022,
      darkSteel,
      4,
    );
  }

  // Neutral cool slate-grey side panels (flat outward quads — zero wasted depth tris)
  const panelMargin = 0.065;
  const pTop = -0.096, pBot = -0.312;
  const pxW = Math.max(0.2, pedHalfX - panelMargin);
  const pzW = Math.max(0.2, pedHalfZ - panelMargin);
  const pOff = 0.005;
  quad([-pxW, pBot, pedHalfZ + pOff], [pxW, pBot, pedHalfZ + pOff], [pxW, pTop, pedHalfZ + pOff], [-pxW, pTop, pedHalfZ + pOff], pedPanel);
  quad([pxW, pBot, -(pedHalfZ + pOff)], [-pxW, pBot, -(pedHalfZ + pOff)], [-pxW, pTop, -(pedHalfZ + pOff)], [pxW, pTop, -(pedHalfZ + pOff)], pedPanel);
  quad([pedHalfX + pOff, pBot, pzW], [pedHalfX + pOff, pBot, -pzW], [pedHalfX + pOff, pTop, -pzW], [pedHalfX + pOff, pTop, pzW], pedPanel);
  quad([-(pedHalfX + pOff), pBot, -pzW], [-(pedHalfX + pOff), pBot, pzW], [-(pedHalfX + pOff), pTop, pzW], [-(pedHalfX + pOff), pTop, -pzW], pedPanel);

  // Crisp bright-white segmented LED-style upward arrows (3 per side, 5 tris each)
  const arrowCount = 3;
  const panelY = (pTop + pBot) * 0.5;
  const headTop = panelY + 0.088, headBase = panelY + 0.008;
  const seg1Top = panelY - 0.008, seg1Bot = panelY - 0.042;
  const seg2Top = panelY - 0.056, seg2Bot = panelY - 0.086;
  const headHW = 0.082, stemHW = 0.036;
  const aOff = 0.011;
  for (let i = 0; i < arrowCount; i++) {
    const tx = (i - (arrowCount - 1) * 0.5) * (pxW * 0.62);
    // +Z face
    const pzP = pedHalfZ + aOff;
    tri([tx - headHW, headBase, pzP], [tx + headHW, headBase, pzP], [tx, headTop, pzP], arrowWhite);
    quad([tx - stemHW, seg1Bot, pzP], [tx + stemHW, seg1Bot, pzP], [tx + stemHW, seg1Top, pzP], [tx - stemHW, seg1Top, pzP], arrowWhite);
    quad([tx - stemHW, seg2Bot, pzP], [tx + stemHW, seg2Bot, pzP], [tx + stemHW, seg2Top, pzP], [tx - stemHW, seg2Top, pzP], arrowWhite);
    // -Z face
    const pzN = -(pedHalfZ + aOff);
    tri([tx + headHW, headBase, pzN], [tx - headHW, headBase, pzN], [tx, headTop, pzN], arrowWhite);
    quad([tx + stemHW, seg1Bot, pzN], [tx - stemHW, seg1Bot, pzN], [tx - stemHW, seg1Top, pzN], [tx + stemHW, seg1Top, pzN], arrowWhite);
    quad([tx + stemHW, seg2Bot, pzN], [tx - stemHW, seg2Bot, pzN], [tx - stemHW, seg2Top, pzN], [tx + stemHW, seg2Top, pzN], arrowWhite);

    const tz = (i - (arrowCount - 1) * 0.5) * (pzW * 0.62);
    // +X face
    const pxP = pedHalfX + aOff;
    tri([pxP, headBase, tz + headHW], [pxP, headBase, tz - headHW], [pxP, headTop, tz], arrowWhite);
    quad([pxP, seg1Bot, tz + stemHW], [pxP, seg1Bot, tz - stemHW], [pxP, seg1Top, tz - stemHW], [pxP, seg1Top, tz + stemHW], arrowWhite);
    quad([pxP, seg2Bot, tz + stemHW], [pxP, seg2Bot, tz - stemHW], [pxP, seg2Top, tz - stemHW], [pxP, seg2Top, tz + stemHW], arrowWhite);
    // -X face
    const pxN = -(pedHalfX + aOff);
    tri([pxN, headBase, tz - headHW], [pxN, headBase, tz + headHW], [pxN, headTop, tz], arrowWhite);
    quad([pxN, seg1Bot, tz - stemHW], [pxN, seg1Bot, tz + stemHW], [pxN, seg1Top, tz + stemHW], [pxN, seg1Top, tz - stemHW], arrowWhite);
    quad([pxN, seg2Bot, tz - stemHW], [pxN, seg2Bot, tz + stemHW], [pxN, seg2Top, tz + stemHW], [pxN, seg2Top, tz - stemHW], arrowWhite);
  }

  // === 4. Undercarriage Rail Bogie / Guide Runner (Spans travel axis at y = -0.354) ===
  const bogieL = Math.max(pedHalfZ * 1.85, (halfLength - 0.14) * 2);
  box(0, -0.352, 0, 0.42 * s, 0.028, bogieL, darkSteel);
  for (const sx of [-1, 1]) {
    box(sx * 0.14 * s, -0.358, 0, 0.06 * s, 0.020, bogieL * 0.92, silverRim);
  }

  // Index identical position/normal/color tuples: single static draw.
  const unique = new Map(), indices = [], p = [], n = [], c = [];
  for (let i = 0; i < positions.length; i += 3) {
    const key = [positions[i], positions[i + 1], positions[i + 2], normals[i], normals[i + 1], normals[i + 2], colors[i], colors[i + 1], colors[i + 2]].join(',');
    let index = unique.get(key);
    if (index === undefined) {
      index = p.length / 3; unique.set(key, index);
      p.push(...positions.slice(i, i + 3)); n.push(...normals.slice(i, i + 3)); c.push(...colors.slice(i, i + 3));
    }
    indices.push(index);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.28, roughness: 0.48 }));
  mesh.name = 'tower-pole';
  return mesh;
}
